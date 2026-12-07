// Manual position editor: place pieces on a board, pick side to move, send the FEN to the review screen.
import {renderBoardView} from './board-view.js';
import {pieceGraphic} from './piece-art.js';
import {START_PLACEMENT,EMPTY_PLACEMENT,PALETTE,parsePlacement,setSquare,squareName,buildFen,allowedCastling,validatePosition} from './editor-core.js';

export function initPositionEditor({Chess,readFen,openFen}){
 const $=id=>document.getElementById(id);
 const root=$('editorSource'),boardEl=$('editorBoard');
 if(!root||!boardEl)return {};
 let rows=parsePlacement(START_PLACEMENT),tool='wK',flip=false,turn='w';
 const castling={K:true,Q:true,k:true,q:true};
 const buttons=new Map();
 const palette=$('editorPalette');
 for(const key of [...PALETTE,'erase']){
  const b=document.createElement('button');b.type='button';b.className='editor-tool';b.dataset.tool=key;
  if(key==='erase'){b.textContent='✕';b.setAttribute('aria-label','Стереть фигуру');b.title='Стереть';}
  else{b.append(pieceGraphic({color:key[0],type:key[1].toLowerCase()}));b.setAttribute('aria-label',(key[0]==='w'?'Белые ':'Чёрные ')+key[1]);}
  b.onclick=()=>{tool=key;syncTools();};
  buttons.set(key,b);palette.append(b);
 }
 function syncTools(){for(const [k,b]of buttons){b.setAttribute('aria-pressed',String(k===tool));b.classList.toggle('is-active',k===tool);}}
 function message(text,bad=false){const el=$('editorStatus');el.textContent=text;el.classList.toggle('is-error',bad);}
 function syncControls(){
  const ok=allowedCastling(rows);
  for(const k of ['K','Q','k','q']){const cb=$('editorCastle'+k);cb.disabled=!ok[k];cb.checked=!!(ok[k]&&castling[k]);}
  for(const b of root.querySelectorAll('[data-editor-turn]'))b.setAttribute('aria-pressed',String(b.dataset.editorTurn===turn));
 }
 function render(){
  const grid=rows.map((row,r)=>row.map((p,f)=>p?{...p,square:squareName(r,f)}:null));
  renderBoardView(boardEl,{rows:grid,flip,interactive:true,onClick:onSquare,onDrop:null});
  syncControls();
 }
 let lastTap={sq:'',at:0};
 function onSquare(sq){
  // board-view reports a tap on a piece twice (pointerdown, then click): count it once
  const now=Date.now();if(lastTap.sq===sq&&now-lastTap.at<300)return;lastTap={sq,at:now};
  const f='abcdefgh'.indexOf(sq[0]),r=8-Number(sq[1]),cur=rows[r][f];
  if(tool==='erase')rows=setSquare(rows,sq,null);
  else{
   const piece={color:tool[0],type:tool[1].toLowerCase()};
   rows=setSquare(rows,sq,cur&&cur.color===piece.color&&cur.type===piece.type?null:piece);
  }
  message('');render();
 }
 function load(fen){
  const parts=String(fen).trim().split(/\s+/);
  const parsed=parsePlacement(parts[0]);
  if(!parsed)return false;
  rows=parsed;turn=parts[1]==='b'?'b':'w';
  const c=parts[2]||'-';
  for(const k of ['K','Q','k','q'])castling[k]=c.includes(k);
  return true;
 }
 root.addEventListener('toggle',()=>{
  if(!root.open)return;
  const text=readFen();
  if(text&&/^[pnbrqkPNBRQK1-8]+(\/[pnbrqkPNBRQK1-8]+){7}\s/.test(text.trim()))load(text);
  syncTools();render();
 });
 root.querySelectorAll('[data-editor-turn]').forEach(b=>b.onclick=()=>{turn=b.dataset.editorTurn;syncControls();});
 for(const k of ['K','Q','k','q'])$('editorCastle'+k).onchange=e=>{castling[k]=e.target.checked;};
 $('editorStart').onclick=()=>{load(START_PLACEMENT+' w KQkq - 0 1');message('');render();};
 $('editorClear').onclick=()=>{rows=parsePlacement(EMPTY_PLACEMENT);message('');render();};
 $('editorFlip').onclick=()=>{flip=!flip;render();};
 $('editorOpen').onclick=()=>{
  const err=validatePosition(rows,turn,f=>new Chess(f));
  if(err){message(err,true);return;}
  message('');openFen(buildFen(rows,{turn,castling}));
 };
 syncTools();
 return {render};
}
