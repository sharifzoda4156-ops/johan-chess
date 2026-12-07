// Turns an engine principal variation (UCI moves) into readable SAN with move numbers.

// `Chess` is the chess.js class (injected so this module also runs under plain Node tests).
export function pvToSan(Chess,fen,pvUci,limit=8){
 const c=new Chess(fen),out=[];
 for(const u of (pvUci||[]).slice(0,limit)){
  if(typeof u!=='string'||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u))break;
  try{
   const fields=c.fen().split(' '),m=c.move({from:u.slice(0,2),to:u.slice(2,4),...(u.length===5?{promotion:u[4]}:{})});
   if(!m)break;
   out.push({san:m.san,uci:u,moveNo:fields[5],color:fields[1]});
  }catch{break;}
 }
 return out;
}

export function formatSanLine(items){
 return items.map((m,i)=>(m.color==='w'?m.moveNo+'. ':i===0?m.moveNo+'... ':'')+m.san).join(' ');
}
