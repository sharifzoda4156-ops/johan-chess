import test from 'node:test';import assert from 'node:assert/strict';import {Chess} from 'chess.js';import {sharedInput,validatedSharedPgn,parseFenInput} from '../public/share-core.js';
const pgn='[Event "Test"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 1-0';
test('shared URL normalization is restricted to public game IDs',()=>{
 assert.deepEqual(sharedInput('Look https://lichess.org/AbCd1234abcd/black#25'),{type:'lichess',gameId:'AbCd1234'});
 assert.deepEqual(sharedInput('https://www.chess.com/analysis/game/live/1234?tab=review'),{type:'chesscom',kind:'live',gameId:'1234'});
 for(const u of ['https://lichess.org.evil.com/AbCd1234','https://lichess.org@evil.com/AbCd1234','http://lichess.org/AbCd1234','https://chess.com/game/live/abc','https://lichess.org/study/AbCd1234'])assert.throws(()=>sharedInput(u));
 assert.equal(sharedInput('[Site "https://lichess.org/AbCd1234"]\n'+pgn).type,'pgn');
});
test('FEN positions (1-6 fields, quotes, [FEN "..."], FEN: prefix, and editor URLs) are recognized cleanly',()=>{
 const fen6='r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
 assert.equal(parseFenInput(fen6),fen6);
 assert.deepEqual(sharedInput('FEN: '+fen6),{type:'fen',text:fen6});
 assert.deepEqual(sharedInput(`[FEN "${fen6}"]`),{type:'fen',text:fen6});
 assert.equal(parseFenInput(`"${fen6}"`),fen6);
 const fen4='8/8/8/8/8/5k2/4p3/4K3 w - -';
 assert.equal(parseFenInput(fen4),fen4+' 0 1');
 assert.deepEqual(sharedInput(fen4),{type:'fen',text:fen4+' 0 1'});
 // Board-only (1-field), 2-field, and fullmove=0 FENs
 assert.equal(parseFenInput('8/8/8/8/8/5k2/4p3/4K3'),'8/8/8/8/8/5k2/4p3/4K3 w - - 0 1');
 assert.equal(parseFenInput('8/8/8/8/8/5k2/4p3/4K3 b'),'8/8/8/8/8/5k2/4p3/4K3 b - - 0 1');
 assert.equal(parseFenInput('8/8/8/8/8/5k2/4p3/4K3 w - - 0 0'),'8/8/8/8/8/5k2/4p3/4K3 w - - 0 1');
 // Lichess editor & Chess.com analysis ?fen= URLs
 assert.equal(parseFenInput('https://lichess.org/editor/r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R_b_KQkq_-_3_3'),fen6);
 assert.equal(parseFenInput('https://www.chess.com/analysis?fen='+encodeURIComponent(fen6)),fen6);
 assert.equal(parseFenInput('not a fen'),null);
 assert.equal(parseFenInput('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1'),null);
});
test('only finished legal standard PGNs, mixed files skip invalid games',()=>{
 assert.equal(validatedSharedPgn(pgn,Chess).count,1);
 assert.throws(()=>validatedSharedPgn(pgn.replaceAll('1-0','*'),Chess));
 assert.throws(()=>validatedSharedPgn(pgn.replace('e4 e5','e5 e4'),Chess));
 const mixed=validatedSharedPgn(pgn+'\n\n'+pgn.replaceAll('1-0','*'),Chess);assert.equal(mixed.count,1);assert.equal(mixed.skipped,1);
});
