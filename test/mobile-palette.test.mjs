import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BOARD_THEMES,PIECE_SETS} from '../public/piece-art.js';
// Design tokens live once in style.css :root; mobile-ui.css only uses them.
const css=readFileSync(new URL('../public/style.css',import.meta.url),'utf8')+readFileSync(new URL('../public/mobile-ui.css',import.meta.url),'utf8');
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const token=n=>css.match(new RegExp('--'+n+':(#[0-9a-f]{6})[;}]','i'))?.[1];
function lum(hex){const [r,g,b]=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b;}
function contrast(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
test('brand palette keeps accessible text and action contrast',()=>{
 for(const [a,b] of [['ink','surface'],['muted','surface'],['accent','surface'],['on-accent','accent'],['success','surface'],['danger','surface']]){
  assert.ok(token(a)&&token(b),a+' / '+b);
  assert.ok(contrast(token(a),token(b))>=4.5,a+' / '+b+' contrast='+contrast(token(a),token(b)).toFixed(2));
 }
 assert.ok(html.includes('name="theme-color" content="'+token('app-bg')+'"'));
});
test('board palettes and piece sets are independent of brand chrome',()=>{
 assert.deepEqual(Object.keys(BOARD_THEMES),['emerald','walnut','ice','obsidian']);
 assert.deepEqual(Object.keys(PIECE_SETS),['maestro','staunty','merida','cburnett','spatial']);
 assert.notEqual(BOARD_THEMES.emerald.dark,token('accent'));
});
