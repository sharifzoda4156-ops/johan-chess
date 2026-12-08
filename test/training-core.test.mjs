import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {makeClock,remaining,nextClock,clockText,liveClockText,terminal,flagResult,adaptiveElo,botStrength,normalizeElo,eloTitle,legacyLevelToElo,parseUci} from '../public/training-core.js';
test('clock charges moving side, gives increment only on legal move and detects flag',()=>{
 const c=makeClock('15+10','w',1000);
 assert.deepEqual(remaining(c,3000),{w:898000,b:900000});
 const n=nextClock(c,3000);assert.equal(n.w,908000);assert.equal(n.turn,'b');assert.equal(remaining(n,5000).b,898000);
 assert.equal(nextClock(makeClock('10+0','b',0),600000),null);assert.equal(clockText(1),'0:01');
 assert.equal(liveClockText(null),'∞');assert.equal(liveClockText(25000),'0:25');assert.equal(liveClockText(14150),'0:14.2');assert.equal(liveClockText(0),'0:00.0');
 assert.equal(nextClock(makeClock('free','b',0),100000000).b,null);
 assert.deepEqual(remaining(makeClock('3+2','w',0),1000),{w:179000,b:180000});
 assert.equal(nextClock(makeClock('2+1','w',0),1000).w,120000);
 assert.equal(makeClock('1+0','w',0).w,60000);
 assert.equal(makeClock('5+3','w',0).increment,3000);
 assert.equal(makeClock('10+5','w',0).increment,5000);
});
test('checkmate, stalemate and repetition use full game history',()=>{
 const g=new Chess();for(const m of ['f3','e5','g4','Qh4#'])g.move(m);
 assert.equal(terminal(g).result,'0-1');
 const s=new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');assert.equal(terminal(s).reason,'Пат');
 const r=new Chess();for(let i=0;i<2;i++)for(const m of ['Nf3','Nf6','Ng1','Ng8'])r.move(m);assert.equal(terminal(r).result,'1/2-1/2');
});
test('timeout with bare king is draw; ordinary timeout loses',()=>{
 assert.equal(flagResult(new Chess(),'w').result,'0-1');
 assert.equal(flagResult(new Chess('7k/8/8/8/8/8/P7/K7 w - - 0 1'),'w').result,'1/2-1/2');
});
test('adaptive Elo moves by 100 within 400..3000',()=>{
 assert.equal(adaptiveElo(400,'0-1','w'),400);assert.equal(adaptiveElo(3000,'1-0','w'),3000);
 assert.equal(adaptiveElo(1000,'0-1','b'),1100);assert.equal(adaptiveElo(1000,'1-0','b'),900);assert.equal(adaptiveElo(1000,'1/2-1/2','b'),1000);
 assert.equal(legacyLevelToElo(10),1600);assert.equal(legacyLevelToElo(7),1200);
});
test('botStrength maps Elo to engine options',()=>{
 assert.deepEqual(botStrength(1400),{elo:1400,limit:true,uciElo:1400,skill:20,depth:null,movetime:null});
 assert.equal(botStrength(3000).uciElo,3000);
 assert.deepEqual(botStrength(9999),{elo:3050,limit:false,uciElo:null,skill:20,depth:null,movetime:null});assert.equal(adaptiveElo(3000,'1-0','w'),3000);assert.equal(adaptiveElo(3050,'0-1','w'),2950);
assert.equal(normalizeElo(1234),1250);assert.equal(normalizeElo('x'),1200);
 const lo=botStrength(400),hi=botStrength(1300),mid=botStrength(1300);
 assert.equal(lo.limit,false);assert.equal(lo.skill,0);assert.equal(lo.depth,1);assert.equal(hi.skill,5);assert.equal(hi.depth,6);assert.equal(mid.limit,false);assert.ok(lo.movetime<=300);
 assert.equal(botStrength(1350).limit,true);assert.equal(eloTitle(1200),'Любитель');
});
test('UCI moves and underpromotion parse strictly',()=>{
 assert.deepEqual(parseUci('a7a8n'),{from:'a7',to:'a8',promotion:'n'});assert.deepEqual(parseUci('e2e4'),{from:'e2',to:'e4'});assert.throws(()=>parseUci('(none)'));
});
