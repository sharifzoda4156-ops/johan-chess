// Pure helpers for the manual position editor: board <-> FEN and validation.
export const START_PLACEMENT='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
export const EMPTY_PLACEMENT='8/8/8/8/8/8/8/8';
export const PALETTE=['wK','wQ','wR','wB','wN','wP','bK','bQ','bR','bB','bN','bP'];

// 8 rows (rank 8 first) of {color,type}|null.
export function parsePlacement(placement){
  const rows=String(placement).split('/');
  if(rows.length!==8)return null;
  const out=[];
  for(const row of rows){
    const cells=[];
    for(const ch of row){
      if(/[1-8]/.test(ch)){for(let i=0;i<Number(ch);i++)cells.push(null);}
      else if(/[pnbrqkPNBRQK]/.test(ch))cells.push({color:ch===ch.toUpperCase()?'w':'b',type:ch.toLowerCase()});
      else return null;
    }
    if(cells.length!==8)return null;
    out.push(cells);
  }
  return out;
}
export function placementOf(rows){
  return rows.map(row=>{
    let s='',gap=0;
    for(const p of row){
      if(!p)gap++;
      else{if(gap){s+=gap;gap=0;}s+=p.color==='w'?p.type.toUpperCase():p.type;}
    }
    return s+(gap||'');
  }).join('/');
}
export function setSquare(rows,sq,piece){
  const f='abcdefgh'.indexOf(sq[0]),r=8-Number(sq[1]);
  const next=rows.map(row=>row.slice());
  next[r][f]=piece?{color:piece.color,type:piece.type}:null;
  return next;
}
export function squareName(r,f){return 'abcdefgh'[f]+(8-r);}
// Castling rights that are physically possible with the current placement.
export function allowedCastling(rows){
  const at=(r,f)=>rows[r][f];
  const is=(p,c,t)=>!!p&&p.color===c&&p.type===t;
  return {
    K:is(at(7,4),'w','k')&&is(at(7,7),'w','r'),
    Q:is(at(7,4),'w','k')&&is(at(7,0),'w','r'),
    k:is(at(0,4),'b','k')&&is(at(0,7),'b','r'),
    q:is(at(0,4),'b','k')&&is(at(0,0),'b','r')
  };
}
export function buildFen(rows,{turn='w',castling={}}={}){
  const ok=allowedCastling(rows);
  const c=['K','Q','k','q'].filter(k=>castling[k]&&ok[k]).join('')||'-';
  return `${placementOf(rows)} ${turn==='b'?'b':'w'} ${c} - 0 1`;
}
// Returns a Russian error message or '' when the position can be analysed.
export function validatePosition(rows,turn,makeChess){
  let wk=0,bk=0,bad=0;
  rows.forEach((row,r)=>row.forEach(p=>{
    if(!p)return;
    if(p.type==='k'){p.color==='w'?wk++:bk++;}
    if(p.type==='p'&&(r===0||r===7))bad++;
  }));
  if(wk!==1||bk!==1)return 'Нужно ровно по одному королю каждого цвета.';
  if(bad)return 'Пешки не могут стоять на первой и последней горизонтали.';
  const msg='Позиция недопустима: король под шахом при чужом ходе или короли стоят рядом.';
  try{
    makeChess(buildFen(rows,{turn,castling:{}}));
    // the side that is NOT to move must not be in check
    if(makeChess(buildFen(rows,{turn:turn==='w'?'b':'w',castling:{}})).isCheck())return msg;
  }catch{return msg;}
  return '';
}
