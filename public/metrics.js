// Transparent Game Review metrics inspired by Chess.com Classification V2 (Expected Points + Sacrifice/MultiPV detection).
export const MOVE_CLASSES=Object.freeze([
 {kind:'brilliant',symbol:'!!',label:'Блестящий'},
 {kind:'great',symbol:'!',label:'Отличный ход'},
 {kind:'best',symbol:'★',label:'Лучший'},
 {kind:'excellent',symbol:'👍',label:'Прекрасный'},
 {kind:'good',symbol:'✓',label:'Хороший'},
 {kind:'book',symbol:'📖',label:'Книга'},
 {kind:'inaccuracy',symbol:'?!',label:'Неточность'},
 {kind:'mistake',symbol:'?',label:'Ошибка'},
 {kind:'miss',symbol:'✖',label:'Упущение'},
 {kind:'blunder',symbol:'??',label:'Зевок'}
]);
export const MOVE_CLASS_MAP=Object.freeze(Object.fromEntries(MOVE_CLASSES.map(c=>[c.kind,c])));
export const isKeyClass=kind=>['brilliant','great','mistake','miss','blunder'].includes(kind);

const PIECE_VALUES={p:1,n:3,b:3,r:5,q:9,k:0};

export function scoreValue(s){return s.kind==='mate'?(s.value===0?-100000:Math.sign(s.value)*(100000-Math.min(Math.abs(s.value),999))):s.value;}
const LICHESS_K=0.00368208;
export function winChance(s){if(s.kind==='mate')return scoreValue(s)>0?100:0;return 100/(1+Math.exp(-LICHESS_K*s.value));}

// Рейтинг, который считаем по умолчанию, когда он неизвестен (PGN без Elo, позиция без игроков).
export const DEFAULT_RATING=1800;
export function normalizeRating(r){const n=Number(r);return Number.isFinite(n)&&n>=100&&n<=3500?n:null;}
// Ожидаемые очки (в процентах, 0–100) с учётом рейтинга игрока: слабее игрок — тот же перевес
// реализует хуже, поэтому кривая положе. Для 2400+ совпадает с формулой Lichess.
export function expectedPoints(s,rating=null){
 if(s.kind==='mate')return scoreValue(s)>0?100:0;
 const r=normalizeRating(rating)??DEFAULT_RATING;
 const k=LICHESS_K*(0.6+0.4*Math.min(1,Math.max(0,(r-400)/2000)));
 return 100/(1+Math.exp(-k*s.value));
}
// Пороги Chess.com в ожидаемых очках (0..1): потеря ≤ порога → класс.
const LOSS_LIMITS=Object.freeze({excellent:2,good:5,inaccuracy:10,mistake:20});

function materialBalance(chess,color){
 let mine=0,theirs=0;
 for(const row of chess.board()){
  for(const p of row){
   if(!p)continue;
   const v=PIECE_VALUES[p.type]||0;
   if(p.color===color)mine+=v;else theirs+=v;
  }
 }
 return mine-theirs;
}

// Largest material loss `color` can suffer from one opponent capture followed by one recapture on that square.
function captureDrop(chess,color,reference,Chess){
 let maxDrop=0;
 for(const rep of chess.moves({verbose:true})){
  if(!rep.captured)continue;
  const probe=new Chess(chess.fen());
  probe.move(rep);
  let best=materialBalance(probe,color);
  for(const rec of probe.moves({verbose:true}).filter(r=>r.to===rep.to)){
   const p2=new Chess(probe.fen());
   p2.move(rec);
   best=Math.max(best,materialBalance(p2,color));
  }
  maxDrop=Math.max(maxDrop,reference-best);
 }
 return maxDrop;
}
// Material the opponent could already win before the move (null-move probe). A piece that was
// hanging anyway is not a sacrifice when the mover leaves it en prise.
function existingThreat(before,color,reference,Chess){
 if(before.isCheck())return 0;
 const f=before.fen().split(' ');
 f[1]=color==='w'?'b':'w';f[3]='-';
 try{return captureDrop(new Chess(f.join(' ')),color,reference,Chess);}catch{return 0;}
}

// Detect a genuine piece or exchange sacrifice (>= 2 material points offered) that holds up under engine evaluation.
export function isSacrificeMove({beforeFen,move,pv=[],Chess}){
 if(!Chess||!beforeFen||!move||move.promotion)return false;
 try{
  const before=new Chess(beforeFen);
  const color=move.color||before.turn();
  const matBefore=materialBalance(before,color);
  const after=new Chess(beforeFen);
  const played=after.move({from:move.from,to:move.to,...(move.promotion?{promotion:move.promotion}:{})});
  if(!played)return false;
  const movedVal=PIECE_VALUES[played.piece]||0;
  const capturedVal=PIECE_VALUES[played.captured]||0;
  const baseline=existingThreat(before,color,matBefore,Chess);
  // Check 1: the opponent can win >= 2 points more than they already could (with our best recapture).
  const offered=captureDrop(after,color,matBefore,Chess)-baseline;
  if(offered>=2&&(movedVal>=3||offered>=3))return true;
  // Check 2: follow the principal variation a few plies to catch quiet/intermediate-move sacrifices.
  if(Array.isArray(pv)&&pv.length>=2&&movedVal>=3&&capturedVal<movedVal){
   const line=new Chess(beforeFen);
   let worst=0;
   for(const u of pv.slice(0,4)){
    if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u))break;
    if(!line.move({from:u.slice(0,2),to:u.slice(2,4),...(u.length===5?{promotion:u[4]}:{})}))break;
    worst=Math.max(worst,matBefore-materialBalance(line,color));
   }
   if(worst-baseline>=2)return true;
  }
  return false;
 }catch{return false;}
}

export function classifyMove({best,actual,second=null,isBest=false,isBook=false,isSacrifice=false,rating=null,opponentLoss=null}){
 // Точность — по формуле Lichess (стандартная кривая), классы — по ожидаемым очкам с учётом рейтинга.
 const bestWin=winChance(best);
 const actualWin=isBest?bestWin:winChance(actual);
 const accLoss=isBest?0:Math.max(0,bestWin-actualWin);
 const accuracy=isBook?100:Math.min(100,Math.max(0,103.1668*Math.exp(-0.04354*accLoss)-3.1668));
 const bestEp=expectedPoints(best,rating);
 const actualEp=isBest?bestEp:expectedPoints(actual,rating);
 const loss=isBest?0:Math.max(0,bestEp-actualEp);
 const secondEp=second?expectedPoints(second,rating):null;
 const gap=secondEp===null?0:Math.max(0,bestEp-secondEp);
 // Для слабых игроков (≤1600) критерии «Блестящего» и «Великого» мягче.
 const r=normalizeRating(rating)??DEFAULT_RATING,soft=Math.min(1,Math.max(0,(1600-r)/1200));
 const swing=secondEp!==null&&((secondEp<35&&bestEp>=45)||(secondEp<55&&bestEp>=75)); // проигрыш→равенство или равенство→выигрыш

 let kind='good';
 if(isBook&&loss<8){
  kind='book';
 }else if(isSacrifice&&(isBest||loss<=1.5+soft)&&actualEp>=42-6*soft&&(secondEp===null||secondEp<88)&&(gap>=3-soft||actualEp>=52-6*soft)){
  kind='brilliant';
 }else if((isBest||loss<=1.0)&&secondEp!==null&&actualEp>=40&&secondEp<82&&(gap>=12-4*soft||(swing&&gap>=8-2*soft))){
  kind='great';
 }else if(isBest||loss<0.1){
  kind='best';
 }else if(loss<=LOSS_LIMITS.excellent){
  kind='excellent';
 }else if(loss<=LOSS_LIMITS.good){
  kind='good';
 }else if(loss<=LOSS_LIMITS.inaccuracy){
  kind='inaccuracy';
 }else if(loss<=LOSS_LIMITS.mistake){
  kind='mistake';
 }else{
  kind='blunder';
 }
 // «Пропуск»: соперник только что ошибся (потеря ≥ 10 п.), а мы не воспользовались — ход хуже «Хорошего», но не зевок.
 if(!isBook&&!isBest&&kind!=='blunder'&&Number.isFinite(opponentLoss)&&opponentLoss>=LOSS_LIMITS.inaccuracy&&loss>LOSS_LIMITS.good&&bestEp>=60)kind='miss';
 // Forced mates: walking into mate is always a blunder; dropping a forced win down to a level game is at least a miss.
 const bestMateFor=best.kind==='mate'&&scoreValue(best)>0,bestMateAgainst=best.kind==='mate'&&scoreValue(best)<0;
 const actualMateFor=!isBest&&actual.kind==='mate'&&scoreValue(actual)>0,actualMateAgainst=!isBest&&actual.kind==='mate'&&scoreValue(actual)<0;
 if(!isBook&&!isBest){
  if(actualMateAgainst&&!bestMateAgainst)kind='blunder';
  else if(bestMateFor&&!actualMateFor&&scoreValue(actual)<300&&['best','excellent','good','inaccuracy','mistake'].includes(kind))kind=loss>20?'blunder':'miss';
 }
 const meta=MOVE_CLASS_MAP[kind];
 return {kind:meta.kind,symbol:meta.symbol,label:meta.label,loss:isBook&&loss<8?0:loss,accuracy};
}

// Score of the position after a move, seen from the side that made the move (engine scores are for the side to move).
export function negateScore(s){return s?{kind:s.kind,value:s.kind==='mate'&&s.value===0?0:-s.value}:null;}

// Lichess-style game accuracy: mean of a volatility-weighted mean and a harmonic mean of per-move accuracies.
// `results` need color, bestScore (mover's view, before the move) and accuracy; `endScore` is the mover-view score after the last move.
export function gameAccuracy(results,color,endScore=null){
 const n=results.length;
 if(!n)return null;
 const wc=results.map(r=>{const w=winChance(r.bestScore);return r.color==='w'?w:100-w;});
 const last=results[n-1],lw=endScore?winChance(endScore):winChance(last.playedScore||last.bestScore);
 wc.push(last.color==='w'?lw:100-lw);
 const size=Math.max(2,Math.min(8,Math.floor((n+1)/10))),sd=a=>{const m=a.reduce((x,y)=>x+y,0)/a.length;return Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/a.length);};
 let wsum=0,asum=0,hsum=0,cnt=0;
 results.forEach((r,i)=>{
  if(r.color!==color)return;
  const win=wc.slice(Math.min(i,Math.max(0,wc.length-size)),Math.min(i,Math.max(0,wc.length-size))+size);
  const weight=Math.max(0.5,Math.min(12,sd(win)));
  const acc=Math.max(1,r.accuracy);
  wsum+=weight;asum+=acc*weight;hsum+=1/acc;cnt++;
 });
 return cnt?(asum/wsum+cnt/hsum)/2:null;
}

export function estimateGameRating(accuracy,outcome=0){
 if(!Number.isFinite(accuracy))return null;
 // Smooth Chess.com-style performance curve: 50% -> ~800, 75% -> ~1450, 90% -> ~2050, 98% -> ~2650.
 const clamped=Math.max(0,Math.min(100,accuracy));
 const base=450+Math.pow(clamped/100,2.15)*2250+outcome*80;
 return Math.round(Math.max(400,Math.min(2900,base))/10)*10;
}

export function parseInfo(line){
 if(!line.startsWith('info ')||/\b(?:upperbound|lowerbound)\b/.test(line))return null;
 const score=line.match(/\bscore (cp|mate) (-?\d+)/),depth=line.match(/\bdepth (\d+)/),pv=line.match(/\bpv (.+)$/);
 return score&&depth&&pv?{score:{kind:score[1],value:Number(score[2])},depth:Number(depth[1]),pv:pv[1].trim().split(/\s+/)}:null;
}

export function parseMultiInfo(line){
 const base=parseInfo(line);
 if(!base)return null;
 const mpv=line.match(/\bmultipv (\d+)/);
 return {...base,multipv:mpv?Number(mpv[1]):1};
}

// Engine scores are from the side to move; convert to White's point of view for bars, charts and lists.
export function whitePov(score,side){return score?{kind:score.kind,value:score.value*(side==='w'?1:-1)}:null;}

export function displayScore(s){if(!s)return '—';return s.kind==='mate'?(s.value===0?'Мат':(s.value>0?'+':'−')+'M'+Math.abs(s.value)):(s.value>0?'+':'')+(s.value/100).toFixed(2);}
