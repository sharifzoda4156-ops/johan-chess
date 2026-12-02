// Real installed model, exact same Node -> Python -> upstream UCI path as production.
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {createMaiaTool} from '../lib/coach-maia.mjs';
import {createAnswerVerifier} from '../lib/coach-answer-verifier.mjs';
const c=new Chess(),moves=['e4','e5','Nf3','Nc6'],fens=[c.fen()];
for(const san of moves){c.move(san);fens.push(c.fen());}
const fixture={game:{moves,result:'1-0'},fens,Chess};
const tool=createMaiaTool(fixture);assert.ok(tool,'Maia not installed');
const verifier=createAnswerVerifier(fixture);
for(const selfElo of [1000,2000]){
 const t=performance.now();
 const result=verifier.record('maia_predict',await tool(JSON.stringify({ply:2,selfElo,oppoElo:selfElo})));
 assert.equal(result.ok,true,result.error);
 assert.ok(result.data.candidates.length>0);
 assert.equal(result.data.selfElo,selfElo);
 for(const candidate of result.data.candidates){
  const board=new Chess(fens[2]);assert.ok(board.move(candidate.san,{strict:true}));
  assert.equal(verifier.verify(candidate.lineRef).ok,true);
 }
 console.log(JSON.stringify({selfElo,elapsedMs:Math.round(performance.now()-t),candidates:result.data.candidates}));
}
