// ECO opening book: loads the five TSV files once and names the opening of a game's first plies.
import {parseOpenings} from './study-core.js';

const stripMoveNumbers=text=>String(text||'').replace(/\d+\.+/g,'').trim().replace(/\s+/g,' ');

export function createOpeningBook({fetchText=url=>fetch(url).then(r=>r.ok?r.text():'').catch(()=>''),base='./openings/',maxPlies=16}={}){
 let map=null,promise=null;
 return {
  isLoaded:()=>!!map,
  load(){
   if(map)return Promise.resolve(map);
   promise??=Promise.all(['a','b','c','d','e'].map(k=>fetchText(base+k+'.tsv'))).then(texts=>{
    const book=new Map();
    for(const row of texts.flatMap(parseOpenings)){
     const seq=stripMoveNumbers(row.pgn);
     if(seq&&!book.has(seq))book.set(seq,{eco:row.eco,name:row.name,ply:seq.split(' ').length});
    }
    return map=book;
   }).catch(()=>new Map());
   return promise;
  },
  /** Longest known opening among the first plies of `moveList` (objects with `.san`), or null. */
  match(moveList){
   if(!map||!moveList.length)return null;
   let found=null,seq='';
   for(let i=0;i<Math.min(moveList.length,maxPlies);i++){
    seq=i?seq+' '+moveList[i].san:moveList[i].san;
    found=map.get(seq)||found;
   }
   return found;
  }
 };
}
