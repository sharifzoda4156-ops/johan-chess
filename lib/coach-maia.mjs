// Independent Maia-3 UCI subprocess; never treats human move predictions as engine evaluations.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec=promisify(execFile);
const helper=fileURLToPath(new URL('../scripts/coach-maia.py',import.meta.url));
const FINISHED=['1-0','0-1','1/2-1/2'];
export const MAIA_TOOL={type:'function',function:{name:'maia_predict',description:'Maia-3 5M: три наиболее вероятных человеческих хода ДО указанного полухода завершённой партии. Рейтинг задаёт сценарий Lichess, не фактический рейтинг ученика. Не оценка Stockfish, не вероятность ошибки. Запрашивай только при необходимости.',parameters:{type:'object',properties:{ply:{type:'integer',minimum:0},selfElo:{type:'integer',minimum:800,maximum:2500},oppoElo:{type:'integer',minimum:800,maximum:2500}},required:['ply','selfElo','oppoElo'],additionalProperties:false}}};
export async function queryMaia(python,input){
  const {stdout}=await exec(python,[helper,JSON.stringify(input)],{timeout:95000,maxBuffer:65536,windowsHide:true,env:{...process.env,OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1'}});
  return JSON.parse(stdout);
}
export function createMaiaTool({game,fens,Chess,python=process.env.COACH_MAIA_PYTHON,query=queryMaia}){
  if(!python||!FINISHED.includes(game?.result)||!Array.isArray(game.moves)||!game.moves.length||!Array.isArray(fens)||fens.length!==game.moves.length+1)return null;
  const cache=new Map();let searches=0;
  const chess=new Chess(game.startFen||undefined),startFen=chess.fen(),moves=[];
  if(startFen!==fens[0])return null;
  try{
    for(const [i,san] of game.moves.entries()){
      const m=chess.move(san);moves.push(m.from+m.to+(m.promotion||''));
      if(chess.fen()!==fens[i+1])return null;
    }
  }catch{return null;}
  return async raw=>{
    try{
      if(typeof raw!=='string'||raw.length>2048)throw Error('Неверные аргументы Maia');
      const a=JSON.parse(raw),elo=n=>Number.isInteger(n)&&n>=800&&n<=2500;
      if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).sort().join(',')!=='oppoElo,ply,selfElo'||!Number.isInteger(a.ply)||a.ply<0||a.ply>=moves.length||!elo(a.selfElo)||!elo(a.oppoElo))throw Error('Неверный индекс или рейтинг Maia');
      const key=JSON.stringify([a.ply,a.selfElo,a.oppoElo]);
      if(cache.has(key))return cache.get(key);
      if(searches>=2)throw Error('Лимит Maia: два прогноза за запрос');
      const fen=fens[a.ply],position=new Chess(fen);
      if(position.isGameOver())throw Error('Позиция завершена');
      searches++;
      let result;
      try{result=await query(python,{startFen,moves:moves.slice(0,a.ply),selfElo:a.selfElo,oppoElo:a.oppoElo});}
      catch{return {ok:false,error:'Maia-3 недоступна или истёк таймаут'};}
      if(!Array.isArray(result?.moves)||!result.moves.length||result.moves.length>3||new Set(result.moves).size!==result.moves.length)throw Error('Неверный ответ Maia');
      const candidates=result.moves.map((uci,i)=>{
        if(typeof uci!=='string'||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))throw Error('Неверный ход Maia');
        const c=new Chess(fen),m=c.move({from:uci.slice(0,2),to:uci.slice(2,4),...(uci.length===5?{promotion:uci[4]}:{})});
        if(!m)throw Error('Нелегальный ход Maia');
        return {rank:i+1,uci,san:m.san};
      });
      const data={ok:true,data:{source:'Maia-3 5M',ply:a.ply,fen,selfElo:a.selfElo,oppoElo:a.oppoElo,ratingType:'Lichess scenario',actualMoveRank:candidates.find(c=>c.uci===moves[a.ply])?.rank??null,candidates}};
      cache.set(key,data);return data;
    }catch(e){return {ok:false,error:String(e?.message||e).slice(0,180)};}
  };
}
