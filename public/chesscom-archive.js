// Shared Chess.com archive logic: used by server.mjs (Node) and platform-api.js (browser/Pages).
// `get(suffix)` must return parsed JSON of https://api.chess.com/pub/player/<user>/<suffix>.
export const NICK_RE=/^[a-z0-9_-]{1,40}$/;
export const playerBase='https://api.chess.com/pub/player/';
const monthsOf=archives=>(Array.isArray(archives)?archives:[]).slice(-3).reverse().map(a=>/\/(\d{4})\/(\d{2})$/.exec(a)).filter(Boolean).map(m=>'games/'+m[1]+'/'+m[2]);
export const normalizeGame=g=>({pgn:g.pgn,white:g.white?.username,black:g.black?.username,whiteRating:g.white?.rating,blackRating:g.black?.rating,result:g.white?.result,ended:g.end_time,timeClass:g.time_class,url:g.url});
export async function listGames(get,limit=30){
 const {archives}=await get('games/archives'),games=[];
 for(const path of monthsOf(archives)){
  const result=await get(path);
  games.push(...(result.games||[]).filter(g=>g.rules==='chess'&&g.pgn).map(normalizeGame));
  if(games.length>=limit)break;
 }
 return games.sort((a,b)=>b.ended-a.ended).slice(0,limit);
}
export async function findGamePgn(get,kind,id){
 const urlPattern=new RegExp('^https://(?:www\\.)?chess\\.com/game/'+kind+'/'+id+'/?$');
 const {archives}=await get('games/archives');
 for(const path of monthsOf(archives)){
  const result=await get(path);
  const match=(result.games||[]).find(g=>g.rules==='chess'&&g.pgn&&urlPattern.test(g.url||''));
  if(match)return match.pgn;
 }
 return null;
}
