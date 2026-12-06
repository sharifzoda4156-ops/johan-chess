// Stable JSON-in/JSON-out interface for external AI agents. Node 20+.
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {Chess} from 'chess.js';
const require=createRequire(import.meta.url);
const UCI=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const uci=m=>m.from+m.to+(m.promotion||'');
function play(board,move){
  if(typeof move!=='string'||move.length>20)throw Error('Invalid move');
  return board.move(UCI.test(move)?{from:move.slice(0,2),to:move.slice(2,4),...(move.length===5?{promotion:move[4]}:{})}:move,{strict:true});
}
function bounded(x,min,max,def){
  if(x===undefined)return def;
  if(!Number.isInteger(x)||x<min||x>max)throw Error('Numeric argument out of range: '+min+'..'+max);
  return x;
}
function position(r){
  if(r.fen!==undefined&&(typeof r.fen!=='string'||r.fen.length>120||/[\r\n]/.test(r.fen)))throw Error('Invalid FEN');
  const b=new Chess(r.fen==='startpos'?undefined:r.fen);
  if(r.moves!==undefined&&(!Array.isArray(r.moves)||r.moves.length>160))throw Error('moves must be an array of at most 160 SAN/UCI moves');
  for(const m of r.moves||[])play(b,m);
  return b;
}
function status(b){
  return {fen:b.fen(),turn:b.turn()==='w'?'white':'black',check:b.isCheck(),checkmate:b.isCheckmate(),draw:b.isDraw(),game_over:b.isGameOver()};
}
function engineSearch(b,depth,multipv){
  return new Promise((resolve,reject)=>{
    const js=require.resolve('stockfish/bin/stockfish-18-lite-single.js');
    const p=spawn(process.execPath,[js],{stdio:['pipe','pipe','pipe']});
    let buf='',settled=false,phase='uci',lines=new Map();
    const timer=setTimeout(()=>finish(Error('Stockfish timeout')),45000);
    function finish(err,result){if(settled)return;settled=true;clearTimeout(timer);p.kill();err?reject(err):resolve(result);}
    function send(s){p.stdin.write(s+'\n');}
    p.on('error',finish);p.stdin.on('error',finish);
    p.on('exit',()=>finish(Error('Stockfish exited before bestmove')));
    p.stderr.resume();
    function line(l){
      if(phase==='uci'&&l==='uciok'){
        phase='ready';send('setoption name Threads value 1');send('setoption name Hash value 32');
        send('setoption name MultiPV value '+multipv);send('isready');return;
      }
      if(phase==='ready'&&l==='readyok'){
        phase='search';
        const history=b.history({verbose:true}), initial=history[0]?.before||b.fen();
        send('position fen '+initial+(history.length?' moves '+history.map(uci).join(' '):''));
        send('go depth '+depth+' nodes 1000000');return;
      }
      if(phase!=='search')return;
      if(l.startsWith('info ')&&!/\b(?:lowerbound|upperbound)\b/.test(l)){
        const d=/\bdepth (\d+)/.exec(l),s=/\bscore (cp|mate) (-?\d+)/.exec(l),pv=/\bpv (.+)$/.exec(l);
        const rank=Number(/\bmultipv (\d+)/.exec(l)?.[1]||1);
        if(d&&s&&pv&&rank<=multipv){
          const board=new Chess(b.fen()),moves=[];
          try{for(const m of pv[1].trim().split(/\s+/).slice(0,12)){if(!UCI.test(m))throw Error('Invalid PV');const move=play(board,m);moves.push({uci:uci(move),san:move.san});}}
          catch{return;}
          if(moves.length)lines.set(rank,{rank,depth:Number(d[1]),score:{type:s[1],value:Number(s[2]),perspective:'side_to_move'},pv:moves});
        }
      }
      const best=/^bestmove (\S+)/.exec(l);
      if(best){
        try{
          const move=play(new Chess(b.fen()),best[1]);
          const first=lines.get(1);
          // Never attach a stale score/PV to a different best move.
          if(!first||first.pv[0].uci!==uci(move))throw Error('No verified scored PV for bestmove');
          const variations=[...lines.values()].filter(x=>x.depth===first.depth).sort((a,b)=>a.rank-b.rank);
          finish(null,{best_move:{uci:uci(move),san:move.san},variations});
        }catch(e){finish(e);}
      }
    }
    p.stdout.on('data',chunk=>{try{buf+=chunk;let i;while((i=buf.indexOf('\n'))>=0){const l=buf.slice(0,i).trim();buf=buf.slice(i+1);line(l);}}catch(e){finish(e);}});
    send('uci');
  });
}
export async function execute(r){
  if(!r||typeof r!=='object'||Array.isArray(r))throw Error('Expected JSON object');
  if(!['analyze','legal_moves','play'].includes(r.op))throw Error('Unknown op');
  if(!['study','completed_game','vs_computer'].includes(r.context))throw Error('context must be study, completed_game or vs_computer; no live human games');
  const b=position(r);
  if(r.op==='play'){
    if(b.isGameOver())throw Error('Game is over');
    const m=play(b,r.move);return {...status(b),played:{uci:uci(m),san:m.san}};
  }
  if(r.op==='legal_moves')return {...status(b),legal_moves:b.isGameOver()?[]:b.moves({verbose:true}).map(m=>({uci:uci(m),san:m.san}))};
  const depth=bounded(r.depth,1,18,12),multipv=bounded(r.multipv,1,3,1);
  if(b.isGameOver())return {...status(b),best_move:null,variations:[]};
  return {...status(b),engine:'Stockfish 18 Lite Single',...(await engineSearch(b,depth,multipv))};
}
async function main(){
  try{
    const raw=process.argv[2]||await new Promise((resolve,reject)=>{let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>{s+=c;if(s.length>12000)reject(Error('Request too large'));});process.stdin.on('end',()=>resolve(s));process.stdin.on('error',reject);});
    if(raw.length>12000)throw Error('Request too large');
    // GitHub issue transport: use raw JSON or a single fenced JSON block.
    const request=JSON.parse(raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1'));
    console.log(JSON.stringify({version:1,ok:true,...await execute(request)}));
  }catch(e){console.log(JSON.stringify({version:1,ok:false,error:String(e.message||e).slice(0,300)}));process.exitCode=1;}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main();
