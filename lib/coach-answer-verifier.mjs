// Ground explicit move notation in server-side references. Not a general natural-language fact checker.
const FINISHED=['1-0','0-1','1/2-1/2'];
const MAX_LINES=32;
const MAX_REFS=12;
const MAX_BOARDS=3;
const REF=/\[\[(played|pv|opening|maia):(0|[1-9]\d{0,3})\]\]/g;
const BOARD_REF=/\[\[board:(0|[1-9]\d{0,3})\]\]/g;
// Bare squares (e4) are ambiguous: allow positional prose, but reject explicit unreferenced moves.
// Case-sensitive piece SAN; bare coordinate references alone are not classified as moves.
const PIECE_MOVE=/(?:^|[^\p{L}\p{N}_])[KQRBN][a-h1-8]{0,2}x?[a-h][1-8][+#]?(?![\p{L}\p{N}_])/u;
const OTHER_MOVE=/(?:^|[^\p{L}\p{N}_])(?:[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][18]=[QRBN][+#]?|[a-h][1-8][+#]|[a-h][1-8][a-h][1-8][qrbn]?|[O0]-[O0](?:-[O0])?[+#]?|\d+\s*\.(?:\s*\.\.)?\s*[a-h][1-8](?:=[QRBN])?|(?:ход(?:ом|а|ы)?|сыграть|играть|сыграл[аи]?|ответить|play|move)\s+[`*_«"“]*[a-h][1-8](?:=[QRBN])?)(?![\p{L}\p{N}_])/iu;
const RUSSIAN_MOVE=/(?:^|[^\p{L}\p{N}_])(?:Кр|Ф|Л|С|К)[a-h1-8]{0,2}[xх:]?[a-h][1-8][+#]?(?![\p{L}\p{N}_])/u;
// Catch the exact before/after confusion where the model says "после [[played:N]] лучше было [[pv:N]]" for the same ply N.
const AFTER_PLAYED_SAME_PV=/после\s+(?:хода\s+)?[`*_«"“]*\[\[played:(0|[1-9]\d{0,3})\]\](?:[^.!?\n]{0,80}?)(?:лучш|сильне|следовало|нужно|стоило|вариант)[^.!?\n]{0,40}?\[\[pv:\1\]\]/iu;
const illegal=()=>({ok:false,error:'Используй только доступные ссылки [[played:N]], [[pv:N]], [[opening:N]], [[maia:N]] вместо самостоятельной записи ходов. Не придумывай номера; запроси инструмент при необходимости.'});

export function hasMoveNotation(text){
  if(typeof text!=='string'||!text)return false;
  return text.includes('[[')||PIECE_MOVE.test(text)||OTHER_MOVE.test(text)||RUSSIAN_MOVE.test(text);
}

function replay(Chess,fen,moves,max){
  if(!Array.isArray(moves)||!moves.length||moves.length>max)return null;
  try{
    const c=new Chess(fen),out=[];
    for(const san of moves){
      if(typeof san!=='string'||san.length>16)return null;
      const before=c.fen().split(' '),m=c.move(san,{strict:true});
      if(!m)return null;
      out.push({san:m.san,number:before[5],color:before[1]});
    }
    return out;
  }catch{return null;}
}
function notation(moves){
  return moves.map((m,i)=>(m.color==='w'?m.number+'. ':i===0?m.number+'... ':'')+m.san).join(' ');
}

export const ANSWER_RULES='Для конкретных ходов используй только ссылки [[played:N]] (сыгранный полуход с индексом N от нуля), [[pv:N]] (альтернативный вариант Stockfish ВМЕСТО хода [[played:N]], из позиции ДО полухода N), [[opening:N]] (ссылка из opening_search), [[maia:N]] (вероятный человеческий ход из maia_predict). Важно: [[pv:N]] играется ВМЕСТО [[played:N]], а НЕ после него — пиши «вместо [[played:N]] лучше было [[pv:N]]», никогда не пиши «после [[played:N]] следовало [[pv:N]]». Для разбора завершённой партии можно вставить до 3 мини-досок [[board:N]] для ключевых полуходов. Код сам подставит проверенную нотацию. Не записывай SAN/UCI вручную, не выдумывай ссылки. Названия полей в обычных объяснениях допустимы. Не используй ссылки на сыгранные ходы или мини-доски без переданной завершённой партии.';

export function createAnswerVerifier({game,fens=[],extraSlots=[],Chess}){
  const played=new Map(),pv=new Map(),openings=new Map(),maia=new Map();
  const extra=new Set(Array.isArray(extraSlots)?extraSlots.filter(i=>Number.isInteger(i)&&i>=0&&typeof fens[i]==='string'):[]);
  const stockfishMeta=new Map();
  if(FINISHED.includes(game?.result)&&Array.isArray(game.moves)&&fens.length>=game.moves.length+1){
    for(let i=0;i<game.moves.length;i++){
      const line=replay(Chess,fens[i],[game.moves[i]],1);
      if(line)played.set(i,notation(line));
    }
  }
  function availableSuffix(){
    const available=[...played.keys()].slice(0,12).map(i=>'[[played:'+i+']]').concat(
      [...pv.keys()].map(i=>'[[pv:'+i+']]'),
      [...openings.keys()].slice(0,8).map(i=>'[[opening:'+i+']]'),
      [...maia.keys()].slice(0,6).map(i=>'[[maia:'+i+']]')
    );
    return available.length?' Доступные ссылки: '+available.join(', '):' Проверенных ссылок пока нет.';
  }
  // Only successful tool results from this turn may register references.
  function record(name,result){
    if(!result?.ok)return result;
    if(name==='stockfish_move'){
      const d=result.data,i=d?.ply;
      if((!played.has(i)&&!extra.has(i))||d.fen!==fens[i])return result;
      const line=replay(Chess,fens[i],d.pvSan,8);
      if(!line||line[0].san!==d.bestSan)return result;
      pv.set(i,notation(line));
      stockfishMeta.set(i,Number.isInteger(d.depth)&&d.depth>0&&d.depth<=100?d.depth:null);
      return {...result,data:{...d,...(played.has(i)?{actualRef:'[[played:'+i+']]',relation:'alternative_instead_of_played_move'}:{relation:'position_best_line'}),lineRef:'[[pv:'+i+']]'}};
    }
    if(name==='maia_predict'){
      const d=result.data,i=d?.ply;
      if(!played.has(i)||d.fen!==fens[i]||!Array.isArray(d.candidates)||d.candidates.length>3)return result;
      return {...result,data:{...d,candidates:d.candidates.map(candidate=>{
        const line=replay(Chess,fens[i],[candidate.san],1);
        if(!line||maia.size>=MAX_LINES)return candidate;
        const n=maia.size;maia.set(n,notation(line));
        return {...candidate,lineRef:'[[maia:'+n+']]'};
      })}};
    }
    if(name==='opening_search'&&Array.isArray(result.data?.results)){
      return {...result,data:{...result.data,results:result.data.results.map(d=>{
        const line=replay(Chess,undefined,d.moves,32);
        if(!line||openings.size>=MAX_LINES)return d;
        const i=openings.size;openings.set(i,notation(line));
        return {...d,lineRef:'[[opening:'+i+']]'};
      })}};
    }
    return result;
  }
  function verify(answer){
    if(typeof answer!=='string'||!answer.trim())return {...illegal(),error:illegal().error+availableSuffix()};
    if(AFTER_PLAYED_SAME_PV.test(answer)){
      return {ok:false,error:'Ошибка времени хода: [[pv:N]] — это альтернативный вариант ВМЕСТО хода [[played:N]] (из позиции ДО него), а не после него. Напиши «вместо [[played:N]] лучше было [[pv:N]]».'+availableSuffix()};
    }
    let bad=false,count=0,boards=0;
    const maps={played,pv,opening:openings,maia};
    let template=answer.replace(REF,(_,kind,n)=>{
      count++;if(count>MAX_REFS||!maps[kind].has(Number(n)))bad=true;
      return ' ';
    });
    template=template.replace(BOARD_REF,(_,n)=>{
      boards++;if(boards>MAX_BOARDS||!played.has(Number(n)))bad=true;
      return ' ';
    });
    // Reject malformed references and raw unverified move notation.
    if(bad||/\[\[\s*(?:played|pv|opening|maia|board)\b/i.test(template)||PIECE_MOVE.test(template)||OTHER_MOVE.test(template)||RUSSIAN_MOVE.test(template)){
      const base=illegal();return {...base,error:base.error+availableSuffix()};
    }
    return {ok:true,answer:answer.replace(REF,(_,kind,n)=>maps[kind].get(Number(n)))};
  }
  // Only registered tool facts may appear in a degraded answer.
  // No model prose, guessed evaluations, or unsupported claims survive.
  function fallback(){
    const sections=[];
    for(const [i,depth] of [...stockfishMeta].slice(0,4)){
      if(played.has(i))sections.push('Сыграно: [[played:'+i+']]. Вариант Stockfish из позиции ДО этого хода'+(depth?' (глубина '+depth+')':'')+': [[pv:'+i+']].');
      else sections.push('Проверенная линия Stockfish для позиции'+(depth?' (глубина '+depth+')':'')+': [[pv:'+i+']].');
    }
    if(!sections.length)return null;
    return 'Не удалось проверить объяснение модели. Ниже только проверенные данные Stockfish.\n\n'+sections.join('\n\n');
  }
  return {record,verify,fallback};
}
