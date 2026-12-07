// Evaluation graph of the reviewed game: curve, move-quality markers, cursor and hover tooltip.
import {MOVE_CLASS_MAP,displayScore,scoreValue,whitePov} from './metrics.js';

const MARKER_COLORS={brilliant:'#1bada6',great:'#3b82f6',inaccuracy:'#eab308',mistake:'#f97316',miss:'#fb7185',blunder:'#ef4444'};

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {HTMLElement|null} o.tip
 * @param {()=>{results:object[],moves:object[],cursor:number,active:boolean}} o.state
 * @param {(ply:number)=>string} o.label   text for a move ("12. Nf3")
 * @param {(ply:number)=>void} o.onSeek    click on the graph
 */
export function createEvalChart({canvas,tip,state,label,onSeek}){
 const indexAt=e=>{const {moves}=state(),r=canvas.getBoundingClientRect();return Math.max(0,Math.min(moves.length,Math.round((e.clientX-r.left-8)/Math.max(1,r.width-16)*moves.length)));};
 function draw(){
  const {results,moves,cursor}=state(),ctx=canvas.getContext('2d');
  const rect=canvas.getBoundingClientRect(),dpr=Math.min(globalThis.devicePixelRatio||1,2);
  const w=Math.max(240,Math.round(rect.width||680)),h=Math.max(100,Math.round(rect.height||128));
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const mid=h/2,padX=8,padY=10;
  ctx.strokeStyle='rgba(148,163,184,.28)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,mid);ctx.lineTo(w,mid);ctx.stroke();
  if(!results.length)return;
  const y=s=>mid-Math.max(-1,Math.min(1,s/600))*(mid-padY);
  const x=i=>padX+(i/Math.max(1,moves.length))*(w-padX*2);
  const vals=[scoreValue(whitePov(results[0].bestScore,results[0].color)),...results.map(r=>scoreValue(whitePov(r.playedScore,r.color)))];
  ctx.save();
  ctx.beginPath();ctx.moveTo(x(0),mid);vals.forEach((v,i)=>ctx.lineTo(x(i),y(v)));ctx.lineTo(x(vals.length-1),mid);ctx.closePath();
  const grad=ctx.createLinearGradient(0,0,0,h);
  grad.addColorStop(0,'rgba(248,250,252,.22)');grad.addColorStop(.5,'rgba(248,250,252,.04)');
  grad.addColorStop(.5,'rgba(15,23,42,.42)');grad.addColorStop(1,'rgba(2,6,23,.65)');
  ctx.fillStyle=grad;ctx.fill();ctx.restore();
  ctx.strokeStyle='#22c55e';ctx.lineWidth=2.25;ctx.lineJoin='round';ctx.beginPath();
  vals.forEach((v,i)=>i?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v)));ctx.stroke();
  for(const r of results){
   const col=MARKER_COLORS[r.kind];
   if(!col)continue;
   ctx.fillStyle=col;
   ctx.beginPath();ctx.arc(x(r.index+1),y(vals[r.index+1]),['brilliant','blunder'].includes(r.kind)?4.5:3.3,0,Math.PI*2);ctx.fill();
  }
  const at=Math.min(cursor,vals.length-1),cx=x(at),cy=y(vals[at]);
  ctx.strokeStyle='rgba(248,250,252,.75)';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(cx,0);ctx.lineTo(cx,h);ctx.stroke();
  ctx.fillStyle='#f8fafc';ctx.beginPath();ctx.arc(cx,cy,4,0,Math.PI*2);ctx.fill();
 }
 function showTip(e){
  const {results,moves}=state();
  if(!tip)return;
  if(!moves.length||!results.length){tip.hidden=true;return;}
  const i=indexAt(e),r=results[i-1];
  if(i===0||!r){tip.hidden=false;tip.replaceChildren('Начальная позиция');}
  else{
   const cls=MOVE_CLASS_MAP[r.kind],small=document.createElement('small');
   small.textContent=displayScore(whitePov(r.playedScore,r.color))+(cls?' · '+cls.label:'');
   tip.hidden=false;tip.replaceChildren(label(i-1),small);
  }
  const box=canvas.getBoundingClientRect();
  tip.style.left=Math.max(0,Math.min(box.width-tip.offsetWidth,(e.clientX-box.left)-tip.offsetWidth/2))+'px';
 }
 canvas.addEventListener('pointermove',showTip);
 canvas.addEventListener('pointerdown',showTip);
 canvas.addEventListener('pointerleave',()=>{if(tip)tip.hidden=true;});
 canvas.addEventListener('click',e=>{if(state().moves.length)onSeek(indexAt(e));});
 if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(state().active)draw();}).observe(canvas);
 return {draw};
}
