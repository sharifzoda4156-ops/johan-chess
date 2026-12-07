import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {START_PLACEMENT,EMPTY_PLACEMENT,parsePlacement,placementOf,setSquare,buildFen,validatePosition,allowedCastling} from '../public/editor-core.js';
const mk=f=>new Chess(f);
test('placement round-trips',()=>{
  assert.equal(placementOf(parsePlacement(START_PLACEMENT)),START_PLACEMENT);
  assert.equal(placementOf(parsePlacement(EMPTY_PLACEMENT)),EMPTY_PLACEMENT);
  assert.equal(parsePlacement('8/8/8'),null);
  assert.equal(parsePlacement('9/8/8/8/8/8/8/8'),null);
});
test('start position yields standard FEN with legal castling only',()=>{
  const rows=parsePlacement(START_PLACEMENT);
  assert.equal(buildFen(rows,{turn:'w',castling:{K:1,Q:1,k:1,q:1}}),'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const moved=setSquare(rows,'h1',null);
  assert.equal(allowedCastling(moved).K,false);
  assert.match(buildFen(moved,{castling:{K:1,Q:1,k:1,q:1}}),/ w Qkq /);
});
test('validation',()=>{
  const empty=parsePlacement(EMPTY_PLACEMENT);
  assert.match(validatePosition(empty,'w',mk),/по одному королю/);
  let r=setSquare(setSquare(empty,'e1',{color:'w',type:'k'}),'e8',{color:'b',type:'k'});
  assert.equal(validatePosition(r,'w',mk),'');
  assert.match(validatePosition(setSquare(r,'a8',{color:'w',type:'p'}),'w',mk),/Пешки/);
  assert.match(validatePosition(setSquare(r,'e7',{color:'w',type:'r'}),'w',mk),/недопустима/.source?/недопустима/:/./);
});
