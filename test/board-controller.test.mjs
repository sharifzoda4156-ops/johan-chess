import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '../public/chess.js';
import {createMoveInput,bindPromotionButtons} from '../public/board-controller.js';

function setup(fen,extra={}){
 const chess=new Chess(fen),played=[];let redraws=0;
 const input=createMoveInput({chess:()=>chess,onMove:(m,via)=>played.push([m.from+m.to+(m.promotion||''),via]),onChange:()=>redraws++,...extra});
 return {input,played,redraws:()=>redraws};
}

test('tap selects own piece, shows targets, then plays the move',()=>{
 const {input,played}=setup();
 input.click('e2');assert.equal(input.selected,'e2');assert.deepEqual(input.targets().sort(),['e3','e4']);
 input.click('e4');assert.deepEqual(played,[['e2e4','tap']]);assert.equal(input.selected,null);
});
test('tapping an enemy or empty square without a selection selects nothing',()=>{
 const {input}=setup();input.click('e7');assert.equal(input.selected,null);input.click('e4');assert.equal(input.selected,null);
});
test('tapping the selected piece again deselects it',()=>{
 const {input}=setup();input.click('e2');input.click('e2');assert.equal(input.selected,null);
});
test('tapping another own piece changes the selection',()=>{
 const {input}=setup();input.click('e2');input.click('d2');assert.equal(input.selected,'d2');
});
test('drag plays a legal move and ignores an illegal one',()=>{
 const {input,played}=setup();input.drop('e2','e5');assert.equal(played.length,0);input.drop('g1','f3');assert.deepEqual(played,[['g1f3','drag']]);
});
test('promotion opens the picker; pick plays the chosen piece; cancel closes it',()=>{
 const {input,played}=setup('8/P7/8/8/8/8/7k/K7 w - - 0 1');
 input.drop('a7','a8');assert.equal(input.promotions.length,4);assert.equal(played.length,0);
 input.click('b1');assert.equal(input.selected,null,'input is blocked while the picker is open');
 assert.equal(input.pick('n'),true);assert.deepEqual(played,[['a7a8n','tap']]);assert.equal(input.promotions.length,0);
 input.drop('a7','a8');input.cancel();assert.equal(input.promotions.length,0);
 assert.equal(input.pick('q'),false);
});
test('canMove blocks input and ownColor limits selection',()=>{
 let allowed=false;const a=setup(undefined,{canMove:()=>allowed});
 a.input.click('e2');assert.equal(a.input.selected,null);allowed=true;a.input.click('e2');assert.equal(a.input.selected,'e2');
 const b=setup(undefined,{ownColor:()=>'b'});b.input.click('e2');assert.equal(b.input.selected,null);b.input.click('e7');assert.equal(b.input.selected,'e7');
});
test('beforeSelect runs only when a tap falls through to selection; reset clears state',()=>{
 let n=0;const {input,played}=setup(undefined,{beforeSelect:()=>n++});
 input.click('e2');assert.equal(n,1);input.click('e4');assert.equal(n,1);assert.equal(played.length,1);
 input.click('d2');input.reset();assert.equal(input.selected,null);
});
test('bindPromotionButtons wires four buttons and cancel',()=>{
 const {input,played}=setup('8/P7/8/8/8/8/7k/K7 w - - 0 1');const els={};
 const byId=id=>els[id]??={};
 bindPromotionButtons(byId,'p-','p-cancel',input);
 input.drop('a7','a8');els['p-r'].onclick();assert.deepEqual(played,[['a7a8r','tap']]);
 input.drop('a7','a8');els['p-cancel'].onclick();assert.equal(input.promotions.length,0);
});
