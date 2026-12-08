import {test} from 'node:test';import assert from 'node:assert/strict';import {Chess} from 'chess.js';import {winChance,scoreValue,parseInfo,parseMultiInfo,classifyMove,isSacrificeMove,estimateGameRating} from '../public/metrics.js';
const cp=value=>({kind:'cp',value}),mate=value=>({kind:'mate',value});
test('best move accuracy',()=>{assert.equal(classifyMove({best:cp(50),actual:cp(50),isBest:true}).accuracy,100)});
test('large loss is blunder',()=>{assert.equal(classifyMove({best:cp(100),actual:cp(-500)}).kind,'blunder')});
test('winning position remains winning',()=>{assert.ok(classifyMove({best:cp(1500),actual:cp(1000)}).loss<3)});
test('mate sign',()=>{assert.equal(winChance(mate(1)),100);assert.equal(winChance(mate(-1)),0);assert.ok(scoreValue(mate(1))>scoreValue(mate(3)))});
test('UCI exact score only',()=>{assert.equal(parseInfo('info depth 10 score cp 22 upperbound pv e2e4'),null);assert.deepEqual(parseInfo('info depth 13 score mate -3 nodes 200 pv e2e4 e7e5'),{score:mate(-3),depth:13,pv:['e2e4','e7e5']})});
test('parseMultiInfo extracts multipv index while preserving exact-score filtering',()=>{
 assert.equal(parseMultiInfo('info depth 10 multipv 2 score cp 15 lowerbound pv g1f3'),null);
 assert.deepEqual(parseMultiInfo('info depth 12 multipv 2 score cp -45 pv d2d4 d7d5'),{score:cp(-45),depth:12,pv:['d2d4','d7d5'],multipv:2});
 assert.equal(parseMultiInfo('info depth 12 score cp 30 pv e2e4').multipv,1);
});
test('classifyMove distinguishes book, brilliant, great, best, miss and blunder',()=>{
 assert.equal(classifyMove({best:cp(30),actual:cp(25),isBook:true}).kind,'book');
 assert.equal(classifyMove({best:cp(260),actual:cp(260),second:cp(20),isBest:true,isSacrifice:true}).kind,'brilliant');
 assert.equal(classifyMove({best:cp(260),actual:cp(260),second:cp(20),isBest:true,isSacrifice:true}).symbol,'!!');
 assert.equal(classifyMove({best:cp(240),actual:cp(240),second:cp(-20),isBest:true,isSacrifice:false}).kind,'great');
 assert.equal(classifyMove({best:cp(40),actual:cp(40),second:cp(35),isBest:true}).kind,'best');
 assert.equal(classifyMove({best:cp(300),actual:cp(120),isBest:false,opponentLoss:20}).kind,'miss');
 assert.equal(classifyMove({best:cp(300),actual:cp(120),isBest:false}).kind,'mistake');
 assert.equal(classifyMove({best:cp(80),actual:cp(-450),isBest:false}).kind,'blunder');
});
test('isSacrificeMove detects genuine piece sacrifices and rejects normal captures',()=>{
 // Legal's Mate queen sacrifice 5. Nxe5 (offering Qd1 to Bg4)
 const legalGame=new Chess();
 for(const m of ['e4','e5','Nf3','d6','Bc4','Bg4','Nc3','g6'])legalGame.move(m);
 const beforeLegal=legalGame.fen();
 const sacMove=legalGame.move('Nxe5');
 assert.equal(isSacrificeMove({beforeFen:beforeLegal,move:sacMove,pv:['f3e5','g4d1','c4f7','e8e7'],Chess}),true);
 // Ordinary central pawn capture 2. exd5 in Scandinavian is NOT a sacrifice
 const scand=new Chess();
 for(const m of ['e4','d5'])scand.move(m);
 const beforeScand=scand.fen();
 const ordinary=scand.move('exd5');
 assert.equal(isSacrificeMove({beforeFen:beforeScand,move:ordinary,pv:['e4d5','d8d5'],Chess}),false);
 // Grabbing a pawn while a rook was already hanging is not a sacrifice (Blackburne-Kostić: 5...Qxg2).
 const bk=new Chess();
 for(const m of ['e4','e5','Nf3','Nc6','Bc4','Nd4','Nxe5','Qg5','Nxf7'])bk.move(m);
 const beforeBk=bk.fen();
 const grab=bk.move('Qxg2');
 assert.equal(isSacrificeMove({beforeFen:beforeBk,move:grab,pv:['g5g2','h1f1','g2e4','d1e2'],Chess}),false);
});
test('estimateGameRating maps accuracy monotonically within chess ELO range',()=>{
 const low=estimateGameRating(45,-1),mid=estimateGameRating(75,0),high=estimateGameRating(96,1);
 assert.ok(low>=400&&low<mid&&mid<high&&high<=2900);
 assert.equal(estimateGameRating(NaN),null);
});

import {readFileSync} from 'node:fs';import {negateScore,gameAccuracy} from '../public/metrics.js';
test('эталонные классы ходов (test/fixtures/classification.json)',()=>{
 const cases=JSON.parse(readFileSync(new URL('./fixtures/classification.json',import.meta.url),'utf8'));
 for(const c of cases)assert.equal(classifyMove(c).kind,c.expect,c.name);
});
test('negateScore flips the side and keeps mate 0',()=>{
 assert.deepEqual(negateScore(cp(50)),cp(-50));assert.deepEqual(negateScore(mate(3)),mate(-3));assert.deepEqual(negateScore(mate(0)),mate(0));assert.equal(negateScore(null),null);
});
test('gameAccuracy: perfect play is ~100, errors lower it, harmonic part punishes blunders',()=>{
 const mk=(accs)=>accs.map((a,i)=>({color:i%2?'b':'w',bestScore:cp(i%2?-20:20),playedScore:cp(i%2?-20:20),accuracy:a}));
 const perfect=gameAccuracy(mk(Array(20).fill(100)),'w'),flawed=gameAccuracy(mk([100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100,100].map((a,i)=>i===6?5:a)),'w');
 assert.ok(perfect>99.5&&perfect<=100.01);
 assert.ok(flawed<perfect-3);
 assert.equal(gameAccuracy([],'w'),null);
});
import {expectedPoints,normalizeRating,DEFAULT_RATING} from '../public/metrics.js';
test('expectedPoints: слабый рейтинг даёт более пологую кривую, мат и неизвестный рейтинг обрабатываются',()=>{
 assert.ok(expectedPoints(cp(200),600)<expectedPoints(cp(200),2600));
 assert.equal(expectedPoints(cp(200),null),expectedPoints(cp(200),DEFAULT_RATING));
 assert.equal(expectedPoints(mate(2),1200),100);assert.equal(expectedPoints(mate(-2),1200),0);
 assert.equal(normalizeRating('abc'),null);assert.equal(normalizeRating('1500'),1500);
});
