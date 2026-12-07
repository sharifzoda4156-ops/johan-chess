import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {createOpeningBook} from '../public/opening-book.js';
import {pvToSan,formatSanLine} from '../public/pv-san.js';

const START='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('opening book names the longest matching opening and loads once',async()=>{
 let calls=0;
 const book=createOpeningBook({fetchText:async url=>{calls++;return url.endsWith('c.tsv')?'eco\tname\tpgn\nC20\tKing\'s Pawn Game\t1. e4 e5\nC40\tKing\'s Knight Opening\t1. e4 e5 2. Nf3\n':'eco\tname\tpgn\n';}});
 assert.equal(book.match([{san:'e4'}]),null,'nothing before loading');
 await book.load();await book.load();
 assert.equal(calls,5);
 const hit=book.match([{san:'e4'},{san:'e5'},{san:'Nf3'},{san:'a6'}]);
 assert.equal(hit.eco,'C40');assert.equal(hit.ply,3);
 assert.equal(book.match([{san:'d4'}]),null);
});
test('pvToSan converts UCI to SAN and stops at illegal moves',()=>{
 const items=pvToSan(Chess,START,['e2e4','e7e5','g1f3','zzzz','b8c6']);
 assert.deepEqual(items.map(i=>i.san),['e4','e5','Nf3']);
 assert.equal(formatSanLine(items),'1. e4 e5 2. Nf3');
 assert.equal(formatSanLine(pvToSan(Chess,'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',['e7e5'])),'1... e5');
 assert.deepEqual(pvToSan(Chess,START,['e2e5']),[]);
});
