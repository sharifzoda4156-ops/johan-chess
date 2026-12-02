// Automated quality benchmark for Johan Chess AI Coach.
// Usage:
//   node scripts/coach-eval.mjs [--out out/eval-report.json] [--depth 10] [--live-llama http://127.0.0.1:8080]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {createRequire} from 'node:module';
import {Chess} from 'chess.js';
import {positionFeatures} from '../public/position-features.js';
import {classify,decodePayload,parseStartFenMeta,buildMessages,criticalPositionFacts} from '../lib/coach-runner-core.mjs';
import {createSearchCollector,verifiedSearchLine} from '../lib/coach-stockfish-line.mjs';
import {createAnswerVerifier,ANSWER_RULES,hasMoveNotation} from '../lib/coach-answer-verifier.mjs';
import {createMemoryTool} from '../lib/coach-memory-tool.mjs';
import {createGameTools,runCoachAgent,GAME_TOOLS} from '../lib/coach-agent.mjs';

const require=createRequire(import.meta.url);
const args=process.argv.slice(2);
const flag=(name,def=null)=>{const i=args.indexOf(name);return i>=0&&args[i+1]?args[i+1]:def;};
const outPath=flag('--out',null);
const depth=Number(flag('--depth','10'));
const liveLlamaUrl=flag('--live-llama',null);

const suite=JSON.parse(readFileSync(new URL('../test/coach-eval-suite.json',import.meta.url),'utf8'));

class EvalStockfish{
  constructor(){
    const js=require.resolve('stockfish/bin/stockfish-18-lite-single.js');
    this.p=spawn(process.execPath,[js],{stdio:['pipe','pipe','inherit']});
    this.buf='';this.waiter=null;
    this.p.stdout.on('data',d=>{this.buf+=d;let i;while((i=this.buf.indexOf('\n'))>=0){const l=this.buf.slice(0,i).trim();this.buf=this.buf.slice(i+1);this.waiter?.(l);}});
  }
  send(s){this.p.stdin.write(s+'\n');}
  wait(pred,ms=45000){return new Promise((res,rej)=>{const t=setTimeout(()=>{this.waiter=null;rej(Error('Stockfish timeout'));},ms);this.waiter=l=>{const r=pred(l);if(r!==undefined){clearTimeout(t);this.waiter=null;res(r);}};});}
  async init(){this.send('uci');await this.wait(l=>l==='uciok'?true:undefined);this.send('isready');await this.wait(l=>l==='readyok'?true:undefined);}
  async eval(fen,d){
    this.send('position fen '+fen);this.send('go depth '+d);
    const col=createSearchCollector();
    return this.wait(l=>col.push(l));
  }
  close(){try{this.send('quit');}catch{}this.p.kill();}
}

async function callLiveLlama(urlStr,messages,tools){
  const payload=JSON.stringify({messages,...(tools?{tools,tool_choice:'auto'}:{}),temperature:0.4,max_tokens:700,chat_template_kwargs:{enable_thinking:false}});
  const url=new URL('/v1/chat/completions',urlStr);
  const mod=url.protocol==='https:'?await import('node:https'):await import('node:http');
  return new Promise((resolve,reject)=>{
    const req=mod.request(url,{method:'POST',headers:{'content-type':'application/json','content-length':Buffer.byteLength(payload)},timeout:600000},res=>{
      let body='';res.setEncoding('utf8');
      res.on('data',c=>{body+=c;});
      res.on('end',()=>{
        if(res.statusCode<200||res.statusCode>=300)return reject(Error('llama-server '+res.statusCode));
        try{resolve(JSON.parse(body));}catch(e){reject(e);}
      });
    });
    req.on('timeout',()=>req.destroy(Error('llama-server timeout')));
    req.on('error',reject);
    req.end(payload);
  });
}

const report={
  suiteVersion:suite.version,
  depth,
  liveLlamaUrl:liveLlamaUrl||null,
  categories:{},
  failures:[],
};

function recordCategory(name,passed,total,details=[]){
  report.categories[name]={passed,total,rate:total?Number((passed/total).toFixed(4)):1,details};
}

const sf=new EvalStockfish();
await sf.init();

try{
  // 1. Blunder detection + Stockfish PV legality
  let blunderPass=0,legalPvTotal=0,legalPvPass=0;
  const blunderDetails=[];
  for(const item of suite.blunder_detection){
    try{
      const c=new Chess(item.startFen||undefined),fens=[c.fen()],sans=[];
      for(const san of item.moves){const m=c.move(san);assert.ok(m,'Illegal fixture move '+san);sans.push(m.san);fens.push(c.fen());}
      const evals=[],searchLines=[];
      for(let i=0;i<fens.length;i++){
        const pos=new Chess(fens[i]);
        if(pos.isGameOver()){evals.push(pos.isCheckmate()?-2000:0);searchLines.push(null);}
        else{
          const search=await sf.eval(fens[i],depth);
          evals.push(search.score);
          const verified=verifiedSearchLine(fens[i],search,Chess);
          legalPvTotal++;
          if(verified&&verified.pvSan.length>0)legalPvPass++;
          searchLines.push(verified);
        }
      }
      const {startColor,startMoveNo}=parseStartFenMeta(fens[0]);
      const rows=classify(evals,sans,startColor,startMoveNo);
      const target=rows[item.expectedBlunderPly];
      const ok=Boolean(target&&target.loss>=item.minLossCp&&searchLines[item.expectedBlunderPly]?.bestSan);
      if(ok)blunderPass++;
      else report.failures.push(`blunder_detection/${item.id}: ply ${item.expectedBlunderPly} loss=${target?.loss} < ${item.minLossCp}`);
      blunderDetails.push({id:item.id,ok,loss:target?.loss??null,label:target?.label??null,bestSan:searchLines[item.expectedBlunderPly]?.bestSan??null});
    }catch(err){
      report.failures.push(`blunder_detection/${item.id}: ${err.message}`);
      blunderDetails.push({id:item.id,ok:false,error:err.message});
    }
  }
  recordCategory('blunder_detection',blunderPass,suite.blunder_detection.length,blunderDetails);
  recordCategory('stockfish_pv_legality',legalPvPass,legalPvTotal);

  // 2. Deterministic position_facts
  let factPass=0;
  for(const item of suite.position_facts){
    try{
      const feats=positionFeatures(new Chess(item.fen));
      if(item.expectSideToMove)assert.equal(feats.sideToMove,item.expectSideToMove);
      if(item.expectChecker)assert.ok(feats.checkers.includes(item.expectChecker),`missing checker ${item.expectChecker}`);
      if(item.expectPin)assert.ok(feats.pins.some(p=>p.pinned===item.expectPin.pinned&&p.by===item.expectPin.by),`missing pin ${JSON.stringify(item.expectPin)}`);
      if(item.expectIsolatedWhite)assert.ok(feats.pawnStructure.w.isolated.includes(item.expectIsolatedWhite));
      if(item.expectIsolatedBlack)assert.ok(feats.pawnStructure.b.isolated.includes(item.expectIsolatedBlack));
      if(item.expectDoubledWhite)assert.ok(feats.pawnStructure.w.doubled.includes(item.expectDoubledWhite));
      if(item.expectPassedWhite)assert.ok(feats.pawnStructure.w.passed.includes(item.expectPassedWhite));
      if(item.expectOpenFile)assert.ok(feats.openFiles.includes(item.expectOpenFile));
      if(item.expectAttackedUndefended)assert.ok(feats.attackedUndefended.some(a=>a.square===item.expectAttackedUndefended));
      factPass++;
    }catch(err){
      report.failures.push(`position_facts/${item.id}: ${err.message}`);
    }
  }
  recordCategory('position_facts',factPass,suite.position_facts.length);

  // 3. Verifier & Fallback regression cases
  let verPass=0;
  for(const item of suite.verifier_cases){
    try{
      const c=new Chess(item.startFen||undefined),fens=[c.fen()];
      for(const san of item.moves){c.move(san);fens.push(c.fen());}
      const v=createAnswerVerifier({game:{result:'1-0',moves:item.moves,startFen:item.startFen},fens,Chess});
      if(Number.isInteger(item.recordPvPly)){
        v.record('stockfish_move',{ok:true,data:{ply:item.recordPvPly,fen:fens[item.recordPvPly],pvSan:item.recordPvSan,bestSan:item.recordPvSan[0],depth:12}});
      }
      const candidate=item.testFallback?v.fallback():item.answer;
      const verdict=v.verify(candidate);
      assert.equal(verdict.ok,item.expectOk,`${item.id}: expected ok=${item.expectOk}, got ${verdict.ok}`);
      if(item.expectContains)assert.ok(verdict.answer.includes(item.expectContains),`${item.id}: missing ${item.expectContains}`);
      verPass++;
    }catch(err){
      report.failures.push(`verifier_cases/${item.id}: ${err.message}`);
    }
  }
  recordCategory('verifier_cases',verPass,suite.verifier_cases.length);

  // 4. Memory safety & Fair Play guards
  let guardPass=0;
  for(const item of suite.memory_and_fairplay){
    try{
      if(item.kind==='memory'){
        const tool=createMemoryTool({due:true,currentSummary:''},{validateSummary:s=>!hasMoveNotation(s)});
        const res=tool.execute(JSON.stringify(item.args));
        assert.equal(res.ok,item.expectOk,`${item.id}: expected ok=${item.expectOk}`);
      }else if(item.kind==='fairplay'){
        const b64=Buffer.from(JSON.stringify(item.payload)).toString('base64');
        const decoded=decodePayload(b64);
        assert.equal(decoded.game===null,Boolean(item.expectGameNull),`${item.id}: expected game===null to be ${item.expectGameNull}`);
      }
      guardPass++;
    }catch(err){
      report.failures.push(`memory_and_fairplay/${item.id}: ${err.message}`);
    }
  }
  recordCategory('memory_and_fairplay',guardPass,suite.memory_and_fairplay.length);

  // 5. Optional live GGUF model evaluation (when --live-llama is passed)
  if(liveLlamaUrl){
    const liveSamples=suite.blunder_detection.slice(0,2);
    let livePass=0;
    const liveDetails=[];
    for(const item of liveSamples){
      try{
        const c=new Chess(item.startFen||undefined),fens=[c.fen()],sans=[];
        for(const san of item.moves){const m=c.move(san);sans.push(m.san);fens.push(c.fen());}
        const evals=[],searchLines=[];
        for(let i=0;i<fens.length;i++){
          const pos=new Chess(fens[i]);
          if(pos.isGameOver()){evals.push(pos.isCheckmate()?-2000:0);searchLines.push(null);}
          else{const s=await sf.eval(fens[i],depth);evals.push(s.score);searchLines.push(verifiedSearchLine(fens[i],s,Chess));}
        }
        const {startColor,startMoveNo}=parseStartFenMeta(fens[0]);
        const rows=classify(evals,sans,startColor,startMoveNo);
        const facts=criticalPositionFacts(rows,fens,item.color,Chess);
        const game={white:'Student',black:'Opponent',result:item.result,color:item.color,moves:sans,startFen:item.startFen};
        const verifier=createAnswerVerifier({game,fens,Chess});
        for(const f of facts){
          const s=searchLines[f.ply];
          if(s&&fens[f.ply])verifier.record('stockfish_move',{ok:true,data:{ply:f.ply,fen:fens[f.ply],bestSan:s.bestSan,pvSan:s.pvSan,depth:s.depth}});
        }
        const tools=createGameTools({game,rows,fens,searchLines,Chess});
        const messages=buildMessages({question:'Разбери главную ошибку и покажи лучший ход с мини-доской.',history:[],game},rows,facts);
        messages[0]={...messages[0],content:messages[0].content+'\n'+ANSWER_RULES};
        const res=await runCoachAgent({
          messages,
          request:(m,t)=>callLiveLlama(liveLlamaUrl,m,t),
          execute:(name,a)=>verifier.record(name,tools(name,a)),
          schemas:GAME_TOOLS,
          verifyAnswer:verifier.verify,
          fallbackAnswer:verifier.fallback,
        });
        assert.ok(res.answer&&res.answer.length>15);
        livePass++;
        liveDetails.push({id:item.id,ok:true,degraded:!!res.degraded,chars:res.answer.length});
      }catch(err){
        report.failures.push(`live_model/${item.id}: ${err.message}`);
        liveDetails.push({id:item.id,ok:false,error:err.message});
      }
    }
    recordCategory('live_model',livePass,liveSamples.length,liveDetails);
  }
}finally{
  sf.close();
}

const summaryLines=Object.entries(report.categories).map(([k,v])=>`  ${k}: ${v.passed}/${v.total} (${Math.round(v.rate*100)}%)`);
console.log('Johan Chess Coach Eval Summary:\n'+summaryLines.join('\n'));

if(outPath){
  mkdirSync(dirname(outPath),{recursive:true});
  writeFileSync(outPath,JSON.stringify(report,null,2));
  console.log('Saved eval report ->',outPath);
}

const blunderRate=report.categories.blunder_detection?.rate??0;
const pvRate=report.categories.stockfish_pv_legality?.rate??0;
if(report.failures.length||blunderRate<0.95||pvRate<1){
  console.error('Eval failures:\n - '+report.failures.join('\n - '));
  process.exit(1);
}
