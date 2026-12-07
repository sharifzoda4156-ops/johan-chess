// Built-in "Stockfish coach": explains moves, positions and whole games from data that is already on the device
// (engine review records + deterministic board facts). No network, no token. Pure functions; Chess is injected.
import {positionFeatures} from './position-features.js';
import {MOVE_CLASS_MAP,displayScore,winChance} from './metrics.js';

const NAME={p:'пешка',n:'конь',b:'слон',r:'ладья',q:'ферзь',k:'король'};
const NAME_ACC={p:'пешку',n:'коня',b:'слона',r:'ладью',q:'ферзя',k:'короля'};
const VALUE={p:1,n:3,b:3,r:5,q:9,k:0};
const SIDE={w:'белых',b:'чёрных'};
const WHO={w:'Белые',b:'Чёрные'};
const BAD=['inaccuracy','mistake','miss','blunder'];
const opp=c=>c==='w'?'b':'w';
const pieceAt=(chess,sq)=>{const p=chess.get(sq);return p?NAME[p.type]+' на '+sq:'';};
const uciMove=(c,u)=>c.move({from:u.slice(0,2),to:u.slice(2,4),...(u.length>4?{promotion:u[4]}:{})});
const moveNo=(fen,san)=>{const f=fen.split(' ');return f[5]+(f[1]==='w'?'. ':'… ')+san;};
const pct=x=>Math.round(x)+'%';

function playLine(Chess,fen,ucis,max=6){
  const c=new Chess(fen),out=[];
  for(const u of ucis.slice(0,max)){try{out.push(uciMove(c,u).san);}catch{break;}}
  return out;
}
function boardCard(Chess,fen,r,orientation,historical=false){
  const before=new Chess(fen),played=uciMove(before,r.move);
  const playedCard={fen:before.fen(),from:played.from,to:played.to,san:played.san};
  const b2=new Chess(fen),best=uciMove(b2,r.best);
  const f=fen.split(' ');
  return {fen,played:playedCard,best:{fen:b2.fen(),from:best.from,to:best.to,san:best.san},label:f[5]+(f[1]==='w'?'. ':'... ')+played.san,orientation,classification:r.label||'',historical};
}
function mateIn(s){return s&&s.kind==='mate'?s.value:null;}
// Why the move was weaker than the engine's choice, strictly from facts we can verify.
function reasons(Chess,fen,r){
  const out=[],mover=r.color,c=new Chess(fen),m=uciMove(c,r.move),after=c.fen();
  const bm=mateIn(r.bestScore),pm=mateIn(r.playedScore);
  if(bm!==null&&bm>0&&!(pm!==null&&pm>0))out.push(`Был форсированный мат в ${bm}: ${(playLine(Chess,fen,[r.best],1)[0]||r.bestSan)}… и дальше по линии движка.`);
  if(pm!==null&&pm<0)out.push(`После этого хода соперник ставит мат в ${Math.abs(pm)}.`);
  try{
    const f=positionFeatures(new Chess(after));
    const hang=f.attackedUndefended.filter(h=>h.piece[0]===mover&&VALUE[h.piece[1]]>=3&&c.turn()===opp(mover));
    for(const h of hang.slice(0,2)){
      const same=h.square===m.to;
      out.push(`${same?'Сходившая':'Остаётся под ударом'} ${NAME[h.piece[1]]} на ${h.square} без защиты: её может взять ${h.attackers.map(s=>pieceAt(new Chess(after),s)||s).slice(0,2).join(' или ')}.`);
    }
    const pin=f.pins.find(p=>c.get(p.pinned)?.color===mover&&p.pinned===m.to);
    if(pin)out.push(`Фигура на ${pin.pinned} связана: за ней стоит король на ${pin.king}, и ходить ею нельзя.`);
  }catch{}
  const bc=new Chess(fen),bmv=uciMove(bc,r.best);
  if(bmv.captured&&!m.captured)out.push(`Лучший ход выигрывал ${NAME_ACC[bmv.captured]} на ${bmv.to}, а сыгранный — нет.`);
  else if(bmv.san.includes('+')&&!m.san.includes('+')&&!out.length)out.push('Лучший ход давал шах с инициативой.');
  return out;
}
function evalSwing(r){
  const a=displayScore(r.bestScore),b=displayScore(r.playedScore);
  return `Оценка для ${SIDE[r.color]}: после лучшего хода ${a}, после сыгранного ${b}.`;
}

// Explanation of one analysed move. record = result item from the review. Returns {parts:[{text}|{board}]}.
export function explainMove(r,{beforeFen,Chess,orientation='w',historical=false}){
  const meta=MOVE_CLASS_MAP[r.kind]||{symbol:'',label:r.label||''};
  const head=`${moveNo(beforeFen,r.san)} — ${meta.label} ${meta.symbol}`.trim();
  const lines=[head];
  const bestLine=r.pv&&r.pv.length?r.pv.join(' '):r.bestSan;
  if(r.kind==='book')lines.push('Это теоретический ход: так играют в дебютной книге, ничего менять не нужно.');
  else if(r.kind==='brilliant')lines.push('Жертва материала, которая оправдывается: движок подтверждает, что позиция остаётся сильной. Такие ходы легко пропустить — ты нашёл идею, где нужно платить сейчас ради позиции.');
  else if(r.kind==='great')lines.push('Сильный ход в позиции, где почти все остальные продолжения заметно хуже. Здесь важно было выбрать именно его.');
  else if(r.kind==='best')lines.push(`Это лучший ход по Stockfish${r.pv?.length>1?`. Идея продолжается так: ${bestLine}`:''}.`);
  else if(r.kind==='excellent'||r.kind==='good')lines.push(`Хороший ход, почти без потерь. Stockfish предпочёл бы ${r.bestSan}, но разница небольшая (${pct(r.loss)} шансов).`);
  else if(BAD.includes(r.kind)){
    lines.push(`Лучше было ${r.bestSan}${bestLine&&bestLine!==r.bestSan?': '+bestLine:''}. Сыгранный ход отдаёт около ${pct(r.loss)} шансов на успех.`);
    const why=reasons(Chess,beforeFen,r);
    if(why.length)lines.push('Почему так: '+why.join(' '));
    else lines.push('Ничего не повисло напрямую — ход слабее позиционно: он упускает инициативу или ухудшает расположение фигур.');
    lines.push(evalSwing(r));
    lines.push(r.kind==='blunder'?'Как не повторить: перед ходом проверь, какие фигуры соперника бьют твои и что ответит на ход сильнейшая угроза.':'Привычка, которая помогает: сравни 2–3 хода-кандидата и посмотри ответ соперника на каждый.');
  }
  const parts=[{text:lines.join('\n\n')}];
  if(BAD.includes(r.kind)||r.kind==='brilliant'||r.kind==='great')parts.push({board:boardCard(Chess,beforeFen,r,orientation,historical)});
  return {parts};
}

// Facts about a position without engine analysis.
export function explainPosition(fen,{Chess,score=null,pv=[],title=''}){
  const c=new Chess(fen),f=positionFeatures(c),side=c.turn();
  const lines=[(title?title+'. ':'')+`Ход ${SIDE[side]}.`];
  let w=0,b=0;for(const row of c.board())for(const p of row)if(p){(p.color==='w'?(w+=VALUE[p.type]):(b+=VALUE[p.type]));}
  lines.push(w===b?'Материал равный.':`Материальное преимущество у ${w>b?'белых':'чёрных'}: ${Math.abs(w-b)} в пешечном эквиваленте.`);
  if(c.isCheckmate())return {parts:[{text:`Мат: ${WHO[opp(side)]} победили.`}]};
  if(c.isStalemate())return {parts:[{text:'Пат — ничья.'}]};
  if(f.checkers.length)lines.push(`Королю ${SIDE[side]} шах — нужно срочно защищаться.`);
  const hang=f.attackedUndefended.filter(h=>VALUE[h.piece[1]]>=3);
  for(const h of hang.slice(0,3))lines.push(`${NAME[h.piece[1]][0].toUpperCase()+NAME[h.piece[1]].slice(1)} ${h.piece[0]==='w'?'белых':'чёрных'} на ${h.square} атакована и не защищена.`);
  for(const p of f.pins.slice(0,2))lines.push(`Связка: фигура на ${p.pinned} прикрывает короля на ${p.king} от ${pieceAt(c,p.by)||p.by}.`);
  for(const col of ['w','b']){const pp=f.pawnStructure[col].passed;if(pp.length)lines.push(`У ${SIDE[col]} есть проходная пешка: ${pp.join(', ')} — её продвижение главный план.`);}
  if(f.openFiles.length)lines.push(`Открытые вертикали: ${f.openFiles.join(', ')} — для ладей.`);
  if(score){lines.push(`Оценка Stockfish для ${SIDE[side]}: ${displayScore(score)}.`);}
  if(pv.length){const s=playLine(Chess,fen,pv,5);if(s.length)lines.push('Лучшая линия: '+s.join(' ')+'.');}
  else if(!hang.length&&!f.pins.length&&!f.checkers.length)lines.push('Острых тактических угроз нет: играй на улучшение позиции — выведи фигуры, защити короля, займи центр.');
  return {parts:[{text:lines.join('\n\n')}]};
}

// Summary of a fully analysed game with up to three key mistakes shown on mini-boards.
export function explainGame({analysis,startFen,moves,color=null,white='Белые',black='Чёрные',result='*',historical=false},Chess){
  const rows=(analysis||[]).filter(r=>color?r.color===color:true);
  if(!rows.length)return {parts:[{text:'Сначала запусти анализ партии — тогда я смогу разобрать ошибки.'}]};
  const fens=[startFen];{const c=new Chess(startFen);for(const san of moves){c.move(san);fens.push(c.fen());}}
  const sides=color?[color]:['w','b'];
  const lines=[`Партия: ${white} — ${black}, результат ${result}.`];
  for(const s of sides){
    const rs=rows.filter(r=>r.color===s);if(!rs.length)continue;
    const acc=rs.reduce((a,r)=>a+r.accuracy,0)/rs.length,n=k=>rs.filter(r=>r.kind===k).length;
    const bits=[['blunder','зевков'],['mistake','ошибок'],['miss','упущений'],['inaccuracy','неточностей'],['brilliant','блестящих'],['great','отличных']].map(([k,l])=>n(k)?`${n(k)} ${l}`:'').filter(Boolean);
    lines.push(`${WHO[s]}${color?' (ты)':''}: точность ${Math.round(acc)}%${bits.length?' · '+bits.join(', '):' · без грубых промахов'}.`);
  }
  const worst=rows.filter(r=>BAD.includes(r.kind)&&r.loss>=5).sort((a,b)=>b.loss-a.loss).slice(0,3).sort((a,b)=>a.index-b.index);
  const parts=[{text:lines.join('\n')}];
  if(worst.length){
    parts.push({text:'Главные моменты, на которых решилась партия:'});
    for(const r of worst){const e=explainMove(r,{beforeFen:fens[r.index],Chess,orientation:color==='b'?'b':'w',historical});parts.push(...e.parts);}
    parts.push({text:'Тренировка: разбери эти позиции кнопкой «Исправить» в разборе партии — повтори верные ходы без подсказки.'});
  }else parts.push({text:'Серьёзных ошибок нет — партия сыграна ровно. Для роста посмотри ходы с пометкой «Неточность» и найди в них общую тему.'});
  return {parts};
}

// Free text -> coach intent. Works without any network.
export function coachIntent(question){
  const q=String(question||'').toLowerCase();
  if(/дебютной линии lichess/.test(q))return 'opening';
  if(/партию|итог|все ошибки|главные ошибки|ошибки/.test(q)&&!/разбери ход|позици[юи] после/.test(q))return 'game';
  return 'current';
}
export const winPercent=s=>pct(winChance(s));
