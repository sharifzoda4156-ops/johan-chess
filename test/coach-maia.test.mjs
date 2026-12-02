import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {createMaiaTool,MAIA_TOOL} from '../lib/coach-maia.mjs';
import {createAnswerVerifier} from '../lib/coach-answer-verifier.mjs';
import {runCoachAgent} from '../lib/coach-agent.mjs';
function fixture(){
 const c=new Chess(),moves=['e4','e5','Nf3'],fens=[c.fen()];
 for(const san of moves){c.move(san);fens.push(c.fen());}
 return {game:{moves,result:'1-0'},fens,Chess,python:'test-python'};
}
const args=(ply=2,selfElo=1500,oppoElo=1600)=>JSON.stringify({ply,selfElo,oppoElo});
test('Maia receives full actual prefix, validates independent legal candidates and caches identical queries',async()=>{
 const f=fixture(),calls=[];
 const tool=createMaiaTool({...f,query:async(p,input)=>{calls.push(input);return {moves:['g1f3','f1c4','d2d4']};}});
 const r=await tool(args());
 assert.equal(r.ok,true,r.error);
 assert.deepEqual(calls[0],{startFen:f.fens[0],moves:['e2e4','e7e5'],selfElo:1500,oppoElo:1600});
 assert.deepEqual(r.data.candidates.map(c=>c.san),['Nf3','Bc4','d4']);
 assert.equal(r.data.actualMoveRank,1);assert.equal(r.data.fen,f.fens[2]);
 assert.deepEqual(await tool(args()),r);assert.equal(calls.length,1);
 assert.equal((await tool(args(2,1700))).ok,true);
 assert.equal((await tool(args(2,1800))).ok,false);assert.equal(calls.length,2);
});
test('disabled Maia, unfinished games, incorrect snapshots and invalid parameters cannot invoke engine',async()=>{
 const f=fixture();let calls=0;const query=async()=>{calls++;return {moves:['g1f3']};};
 assert.equal(createMaiaTool({...f,python:'',query}),null);
 assert.equal(createMaiaTool({...f,game:{...f.game,result:'*'},query}),null);
 assert.equal(createMaiaTool({...f,fens:[...f.fens.slice(0,3),f.fens[0]],query}),null);
 const tool=createMaiaTool({...f,query});
 for(const a of [args(-1),args(3),args(1,799),args(1,1500,2501),'{}','null','{"ply":2,"selfElo":1500,"oppoElo":1500,"fen":"x"}'])assert.equal((await tool(a)).ok,false);
 assert.equal(calls,0);
});
test('invalid, repeated or unavailable engine moves are never exposed',async()=>{
 const f=fixture();
 for(const moves of [['e7e5'],['g1f3','g1f3'],['g1f3','a1a9'],[],['g1f3','d2d4','f1c4','b1c3']]){
  const tool=createMaiaTool({...f,query:async()=>({moves})});assert.equal((await tool(args())).ok,false);
 }
 const unavailable=createMaiaTool({...f,query:async()=>{throw Error('not installed');}});
 assert.equal((await unavailable(args())).ok,false);
});
test('Maia result references resolve independently, without presenting them as Stockfish variants',async()=>{
 const f=fixture(),v=createAnswerVerifier(f),tool=createMaiaTool({...f,query:async()=>({moves:['g1f3','f1c4']})});
 assert.equal(v.verify('[[maia:0]]').ok,false);
 const result=v.record('maia_predict',await tool(args()));
 assert.equal(result.data.candidates[0].lineRef,'[[maia:0]]');
 assert.equal(result.data.candidates[1].lineRef,'[[maia:1]]');
 assert.deepEqual(v.verify('Maia: [[maia:0]], [[maia:1]]'),{ok:true,answer:'Maia: 2. Nf3, 2. Bc4'});
 assert.equal(v.verify('[[pv:0]]').ok,false);
 assert.equal(v.verify('[[maia:99]]').ok,false);
});
test('agent can request Maia and publish verified candidates with existing protocol',async()=>{
 const f=fixture(),v=createAnswerVerifier(f),tool=createMaiaTool({...f,query:async()=>({moves:['g1f3']})});let calls=0;
 const result=await runCoachAgent({messages:[],schemas:[MAIA_TOOL],execute:async(name,raw)=>v.record(name,await tool(raw)),verifyAnswer:v.verify,request:async(messages,schemas)=>{
  assert.deepEqual(schemas,[MAIA_TOOL]);if(++calls===1)return {choices:[{message:{tool_calls:[{id:'m',type:'function',function:{name:'maia_predict',arguments:args()}}]}}]};
  assert.equal(JSON.parse(messages.at(-1).content).data.candidates[0].lineRef,'[[maia:0]]');
  return {choices:[{message:{content:'Вероятный ход: [[maia:0]]'}}]};
 }});
 assert.equal(result.answer,'Вероятный ход: 2. Nf3');
});

test('combined verifier preserves Maia references and safely falls back to Stockfish only',async()=>{
 const f=fixture(),v=createAnswerVerifier(f),tool=createMaiaTool({...f,query:async()=>({moves:['g1f3','f1c4']})});
 v.record('maia_predict',await tool(args()));
 assert.match(v.verify('Qh5').error,/\[\[maia:0\]\]/);
 assert.equal(v.fallback(),null);
 v.record('stockfish_move',{ok:true,data:{ply:2,fen:f.fens[2],bestSan:'Nf3',pvSan:['Nf3','Nc6'],depth:12}});
 assert.deepEqual(v.verify('Maia: [[maia:1]], Stockfish: [[pv:2]]'),{ok:true,answer:'Maia: 2. Bc4, Stockfish: 2. Nf3 Nc6'});
 const checked=v.verify(v.fallback());
 assert.equal(checked.ok,true);
 assert.match(checked.answer,/2\. Nf3 Nc6/);
 assert.ok(!checked.answer.includes('Bc4'));
});
