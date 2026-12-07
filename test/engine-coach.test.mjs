import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {explainMove,explainPosition,explainGame,coachIntent} from '../public/engine-coach.js';
const text=r=>r.parts.filter(p=>p.text).map(p=>p.text).join('\n');
const rec=(fen,san,best,o={})=>{const c=new Chess(fen),m=c.move(san);return {index:0,color:fen.split(' ')[1],san,move:m.from+m.to+(m.promotion||''),best,bestSan:new Chess(fen).move({from:best.slice(0,2),to:best.slice(2,4)}).san,pv:[],bestScore:{kind:'cp',value:30},playedScore:{kind:'cp',value:-400},kind:'blunder',label:'Зевок',loss:35,accuracy:10,...o};};
test('hung piece: names the undefended piece and shows a board',()=>{
 const fen='rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
 const r=rec(fen,'Nxh4','f3h4',{kind:'best',label:'Лучший',loss:0,playedScore:{kind:'cp',value:30}});
 assert.match(text(explainMove(r,{beforeFen:fen,Chess})),/лучший ход/i);
 const fen2='rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
 const bad=rec(fen2,'Qh5','d1h5',{kind:'blunder'});
 const x=explainMove({...bad,san:'Ke2',move:'e1e2',best:'g1f3',bestSan:'Nf3'},{beforeFen:fen2,Chess});
 assert.match(text(x),/Зевок/);assert.match(text(x),/Лучше было Nf3/);assert.ok(x.parts.some(p=>p.board));
});
test('missed mate and allowed mate are reported',()=>{
 const fen='6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
 const r=rec(fen,'Kh1','a1a8',{bestScore:{kind:'mate',value:1},playedScore:{kind:'cp',value:0},kind:'blunder'});
 assert.match(text(explainMove(r,{beforeFen:fen,Chess})),/мат в 1/);
 const r2=rec(fen,'Kh1','a1a8',{bestScore:{kind:'cp',value:0},playedScore:{kind:'mate',value:-2}});
 assert.match(text(explainMove(r2,{beforeFen:fen,Chess})),/ставит мат в 2/);
});
test('hanging piece after move and missed capture are explained',()=>{
 const fen='4k3/8/8/3q4/8/8/4N3/4K3 w - - 0 1';
 const r=rec(fen,'Nd4','e1f1',{bestScore:{kind:'cp',value:0},kind:'mistake',label:'Ошибка'});
 const t=text(explainMove(r,{beforeFen:fen,Chess}));
 assert.match(t,/под ударом|без защиты/);
});
test('book and great moves get positive text',()=>{
 const fen=new Chess().fen();
 assert.match(text(explainMove(rec(fen,'e4','e2e4',{kind:'book',label:'Книга',loss:0}),{beforeFen:fen,Chess})),/книг/);
 assert.match(text(explainMove(rec(fen,'e4','e2e4',{kind:'brilliant',label:'Блестящий',loss:0}),{beforeFen:fen,Chess})),/Жертва/);
});
test('position facts: pin, hanging queen, passed pawn',()=>{
 const t=text(explainPosition('4k3/4r3/8/8/8/8/P3R3/4K3 w - - 0 1',{Chess}));
 assert.match(t,/Связка/);assert.match(t,/проходная пешка/);
 assert.match(text(explainPosition('rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',{Chess,score:{kind:'cp',value:300},pv:['f3h4']})),/Nxh4/);
});
test('game summary lists key mistakes and handles missing analysis',()=>{
 const start=new Chess().fen();
 const a=[{...rec(start,'e4','d2d4',{kind:'mistake',label:'Ошибка',loss:12}),index:0}];
 const r=explainGame({analysis:a,startFen:start,moves:['e4'],color:'w',result:'*'},Chess);
 assert.match(text(r),/точность/);assert.ok(r.parts.some(p=>p.board));
 assert.match(text(explainGame({analysis:[],startFen:start,moves:[]},Chess)),/запусти анализ/);
});
test('intent routing',()=>{
 assert.equal(coachIntent('Разбери мою партию по данным Stockfish'),'game');
 assert.equal(coachIntent('Разбери ход 3. e4 (Ошибка)'),'current');
 assert.equal(coachIntent('Объясни идеи дебютной линии Lichess C50'),'opening');
});
test('game summary uses the same Lichess accuracy as the review screen',async()=>{
 const {gameAccuracy}=await import('../public/metrics.js');
 const start=new Chess().fen();
 const a=[{...rec(start,'e4','d2d4',{kind:'mistake',label:'Ошибка',loss:12,accuracy:30}),index:0},{...rec(start,'e4','d2d4',{kind:'best',label:'Лучший',loss:0,accuracy:95}),index:2}];
 const expected=Math.round(gameAccuracy(a,'w'));
 assert.notEqual(expected,63,'differs from the old plain average, so the test is meaningful');
 assert.match(text(explainGame({analysis:a,startFen:start,moves:['e4'],color:'w',result:'*'},Chess)),new RegExp('точность '+expected+'%'));
});
