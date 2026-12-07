import {platformFetch} from './platform-api.js';
import {initStudyLibrary} from './study-library.js';
import {parseOpenings} from './study-core.js';
import {TOPICS} from './puzzle-training.js';
import {initPuzzles,getPuzzleProgress,getPuzzleTraining} from './puzzles.js';
import {displayName,profileStats} from './profile-core.js';
import {initProfileDashboard} from './profile-dashboard.js';
import {initThemes} from './piece-art.js';
import {initPositionEditor} from './position-editor.js';
import {renderBoardView,scrollBehavior,initBoardMotion,decoratePromotionButtons} from './board-view.js';
import {findKingSquare,renderMaterial} from './material.js';
import {initSoundSetting,playSound,soundForMove} from './sound.js';
import {initNavigation} from './navigation.js';
import {initTraining} from './training.js';
import {initOnline} from './online.js';
import {initFriendGame} from './friend-game.js';
import {initGameShare,saveNativeFile} from './game-share.js';
import {parseFenInput} from './share-core.js';
import {hasOpenDialog,closeOpenDialog} from './dialog.js';
import {initCoach,rememberGame,coachBusy,coachIsLocal} from './android-coach.js';
const autoAsk=()=>{if(coachIsLocal())$('aiAsk').click();};
import {Chess} from './chess.js';
import {normalizePgn,splitPgn,buildPgn} from './pgn.js';
import {Engine,EngineHub,ENGINE_PRIORITY,setEngineOnlineLock,formatEngineProgress,warmEngineCache} from './engine.js';
import {enginePath} from './engine-path.js';
import {LITE_LIVE_DEPTH,STRONG_LIVE_DEPTH} from './engine-modes.js';
import {initEngineSettings} from './engine-settings.js';
import {MOVE_CLASSES,MOVE_CLASS_MAP,classifyMove,negateScore,gameAccuracy,isSacrificeMove,estimateGameRating,isKeyClass,winChance,displayScore,scoreValue,whitePov} from './metrics.js';
const $=id=>document.getElementById(id), status=t=>{$('status').textContent=t;$('reviewBoardStatus').textContent=t;};
const STANDARD_FEN=new Chess().fen();
let training=null,onlineUI=null,friendUI=null,gameShare=null,lastLoadedInput='',importing=false,analysisDepth=null,game=null, moves=[], positions=[], results=[], positionEval=null, cursor=0, flipped=false, analysisAbort=null, busy=false, runId=0, imported=[], startFen='', pgn='', historical=null,onlineLocked=false,onlineReviewName='',sideFilter='both';
let openingMap=null,openingPromise=null,detectedOpening=null;
let explore=null,exploreSelected=null,explorePromo=[],retryTarget=null,reviewHint=null,reviewHintBusy=false,hintAbort=null;
// One Stockfish for review analysis, hints and live analysis; progress only fires while it boots.
const engineHub=new EngineHub(enginePath);let engineStatus=null;
engineHub.onProgress(p=>engineStatus?.(formatEngineProgress(p)));
function engineRun(task,priority,signal,onStatus){engineStatus=onStatus||null;return engineHub.run(task,{priority,signal}).finally(()=>{if(engineStatus===onStatus)engineStatus=null;});}
// Live analysis: while the review board is on screen Stockfish keeps thinking about the shown position.
let liveDepth=LITE_LIVE_DEPTH,engineSettings=null;const LIVE_BRUSHES=['best','line2','line3'],LIVE_LINES=3,LIVE_KEY='jc-live-analysis-v1';
let liveOn=(()=>{try{return localStorage.getItem(LIVE_KEY)!=='off';}catch{return true;}})(),live=null,liveFrame=0,liveArrow=null;
initThemes();initBoardMotion();initSoundSetting();
const navigation=initNavigation();
const isDesktop=()=>globalThis.matchMedia?.('(min-width: 900px)').matches===true;
let reviewFocus=false,reviewStripMoves=null;
function syncReviewFocus(){const visible=!document.querySelector('[data-screen="review"]').hidden;const focus=!!(visible&&reviewFocus&&game&&!onlineLocked&&!training?.active()&&!isDesktop());document.body.classList.toggle('review-board-focus',focus);$('reviewOpenBoard').hidden=!game||isDesktop();syncLive();}
function openReviewBoard(value){reviewFocus=!!value;syncReviewFocus();if(!isDesktop())window.scrollTo({top:0,behavior:'auto'});}
document.addEventListener('jc-screen',syncReviewFocus);
globalThis.matchMedia?.('(min-width: 900px)').addEventListener?.('change',syncReviewFocus);
globalThis.JohanHandleBack=()=>{
 if(hasOpenDialog()){closeOpenDialog();return true;}
 if(onlineUI?.handleBack?.())return true;
 if(friendUI?.handleBack?.())return true;
 if(onlineLocked)return true;
 if(training?.handleBack?.())return true;
 if(document.body.classList.contains('review-board-focus')){openReviewBoard(false);return true;}
 const puzzlesScreen=document.querySelector('[data-screen="puzzles"]');
 if(puzzlesScreen&&!puzzlesScreen.hidden&&$('puzzleReview')&&!$('puzzleReview').hidden){$('reviewPuzzleClose')?.click();return true;}
 if(document.body.classList.contains('puzzle-focus')){$('journeyBack')?.click();return true;}
 const cur=navigation.current();
 if(cur==='account'){navigation.show('profile');return true;}
 if(cur==='library'){navigation.show('coach');return true;}
 if(cur!=='home'){navigation.show('home');return true;}
 return false;
};
$('reviewOpenBoard').onclick=()=>openReviewBoard(true);$('reviewCloseBoard').onclick=()=>openReviewBoard(false);$('reviewAnalyze').onclick=()=>{if(busy)$('stop').click();else $('analyze').click();};
// PGN uses "?" for unknown players (and chess.js fills it for FEN-only input); show a readable side name instead.
const player=c=>{const name=String(game?.getHeaders()[c==='w'?'White':'Black']||'').trim();return name&&!/^\?+$/.test(name)?name:(c==='w'?'Белые':'Чёрные');};
const matchedSide=()=>{const nick=(onlineReviewName||$('user').value.trim()).toLowerCase();if(!nick)return null;if(player('w').toLowerCase()===nick)return 'w';if(player('b').toLowerCase()===nick)return 'b';return null;};
const own=()=>matchedSide()||'w';
function matchesSideFilter(r){if(sideFilter==='both')return true;if(sideFilter==='w'||sideFilter==='b')return r.color===sideFilter;const m=matchedSide();return m?r.color===m:true;}
function syncSideFilterUI(){const box=$('reviewSideFilter');if(!box)return;for(const btn of box.querySelectorAll('button[data-side]'))btn.setAttribute('aria-pressed',String(btn.dataset.side===sideFilter));}
if($('reviewSideFilter'))for(const btn of $('reviewSideFilter').querySelectorAll('button[data-side]'))btn.onclick=()=>{sideFilter=btn.dataset.side;syncSideFilterUI();renderReport();renderBoard();};
const uci=m=>m.from+m.to+(m.promotion||'');

function stripMoveNumbers(text){return String(text||'').replace(/\d+\.+/g,'').trim().replace(/\s+/g,' ');}
function loadOpeningBook(){
 if(openingMap)return Promise.resolve(openingMap);
 if(!openingPromise){
  openingPromise=Promise.all(['a','b','c','d','e'].map(k=>fetch('./openings/'+k+'.tsv').then(r=>r.ok?r.text():'').catch(()=>'')))
   .then(texts=>{
    const map=new Map();
    for(const row of texts.flatMap(parseOpenings)){
     const seq=stripMoveNumbers(row.pgn);
     if(seq&&!map.has(seq))map.set(seq,{eco:row.eco,name:row.name,ply:seq.split(' ').length});
    }
    openingMap=map;
    return map;
   }).catch(()=>new Map());
 }
 return openingPromise;
}
function matchOpening(moveList){
 if(!openingMap||!moveList.length||startFen!==STANDARD_FEN)return null;
 let found=null,seq='';
 const limit=Math.min(moveList.length,16);
 for(let i=0;i<limit;i++){
  seq=i?seq+' '+moveList[i].san:moveList[i].san;
  const hit=openingMap.get(seq);
  if(hit)found=hit;
 }
 return found;
}
let variations=[];
function exploreVariation(){
 if(!explore||explore.frames.length<2)return null;
 const sans=explore.frames.slice(1).map(f=>f.last?.san).filter(Boolean);
 return sans.length?{ply:explore.baseCursor,fen:explore.frames[0].fen,sans}:null;
}
function saveExploreVariation(){
 const v=exploreVariation();
 if(!v||v.ply>=moves.length)return;
 const key=x=>x.ply+'|'+x.sans.join(' ');
 variations=variations.filter(x=>!(x.ply===v.ply&&v.sans.join(' ').startsWith(x.sans.join(' '))));
 if(!variations.some(x=>key(x)===key(v)))variations.push(v);
}
function clearExplore(keepRetry=false){
 saveExploreVariation();
 hintAbort?.abort();hintAbort=null;
 explore=null;exploreSelected=null;explorePromo=[];reviewHint=null;reviewHintBusy=false;
 if(!keepRetry)retryTarget=null;
}
function reviewBoardVisible(){
 if(!game||document.hidden)return false;
 const screen=document.querySelector('[data-screen="review"]');
 return !!screen&&!screen.hidden&&!$('review').hidden&&(isDesktop()||document.body.classList.contains('review-board-focus'));
}
function syncLive(){
 const c=game?currentDisplayChess():null;
 const want=liveOn&&!onlineLocked&&!busy&&!training?.active()&&reviewBoardVisible()&&!!c&&!c.isGameOver();
 if(!want){
  if(engineHub.live)engineHub.setLive(null);
  if(live?.running)live=null;
  renderLivePanel();return;
 }
 const fen=c.fen();
 if(live?.fen===fen&&!live.error&&(engineHub.live?.fen===fen||!live.running)){renderLivePanel();return;}
 const state=live={fen,side:c.turn(),depth:0,lines:[],running:true,error:false};
 engineHub.setLive({fen,multiPv:Math.min(LIVE_LINES,c.moves().length),depth:liveDepth,
  onUpdate:snap=>{if(live!==state)return;state.depth=snap.depth;state.lines=snap.lines;scheduleLiveRender();},
  onDone:()=>{if(live===state){state.running=false;scheduleLiveRender();}},
  onError:()=>{if(live===state){state.running=false;state.error=true;scheduleLiveRender();}}});
 renderLivePanel();
}
function liveFor(fen){return liveOn&&live&&live.fen===fen&&live.lines.length?live:null;}
function scheduleLiveRender(){engineSettings?.refreshNote();
 if(liveFrame)return;
 const run=()=>{liveFrame=0;const c=game?currentDisplayChess():null;const lv=c?liveFor(c.fen()):null;const best=lv?lv.lines.slice(0,LIVE_LINES).map(l=>l.move).join(' '):'';if(best!==liveArrow)renderBoard();else{renderEvalBar();renderLivePanel();}};
 liveFrame=typeof requestAnimationFrame==='function'&&!document.hidden?requestAnimationFrame(run):setTimeout(run,60);
}
function liveTokens(fen,pv){
 return pvToSan(fen,pv,8).map((m,i)=>({uci:m.uci,text:(m.color==='w'?m.moveNo+'. ':i===0?m.moveNo+'… ':'')+m.san}));
}
function playLiveLine(fen,ucis){
 for(const [i,u] of ucis.entries()){
  const c=currentDisplayChess();if(!c||(i===0&&c.fen()!==fen))return;
  const m=c.moves({verbose:true}).find(x=>x.from+x.to+(x.promotion||'')===u);
  if(!m)return;
  applyExploreMove(m,'tap',i<ucis.length-1);
 }
}
function renderLivePanel(){
 const panel=$('reviewLive'),toggle=$('reviewLiveToggle');
 if(toggle){toggle.setAttribute('aria-pressed',String(liveOn));toggle.classList.toggle('is-on',liveOn);toggle.disabled=onlineLocked;}
 const show=liveOn&&!!game&&!onlineLocked;
 document.body.classList.toggle('review-live',show);
 if(!panel)return;
 panel.hidden=!show;
 if(!show)return;
 const c=currentDisplayChess(),fen=c?.fen(),data=fen&&live?.fen===fen?live:null;
 const rows=[];
 if(c?.isGameOver())rows.push(elem('p',c.isCheckmate()?'Мат — партия окончена':'Ничья — партия окончена','review-live-note'));
 else if(busy)rows.push(elem('p','Пауза: идёт полный анализ партии','review-live-note'));
 else if(!data||!data.lines.length)rows.push(elem('p',data?.error?'Stockfish недоступен':engineHub.ready?'Stockfish считает…':'Запускаю Stockfish…','review-live-note'));
 else for(const [idx,l] of data.lines.entries()){
  const btn=elem('button',undefined,'review-live-line line-'+(idx+1)+(idx===0?' is-best':''));btn.type='button';
  const ws=whitePov(l.score,data.side);
  btn.append(elem('span',displayScore(ws),'review-live-score '+(ws&&(ws.kind==='mate'?ws.value>0:ws.value>=0)?'is-white':'is-black')));
  const pv=elem('span',undefined,'review-live-pv');
  for(const [i,t] of liveTokens(data.fen,l.pv).entries()){const tok=elem('span',t.text,'review-live-move');tok.dataset.i=String(i);pv.append(tok,' ');}
  btn.append(pv);
  btn.onclick=e=>{const upto=Number(e.target?.closest?.('[data-i]')?.dataset.i||0);playLiveLine(data.fen,(l.pv||[]).slice(0,upto+1));};
  btn.title='Сыграть линию на доске';
  rows.push(btn);
 }
 $('reviewLiveLines').replaceChildren(...rows);
 const depthEl=$('reviewEvalDepth');
 if(depthEl){depthEl.hidden=!data?.depth;depthEl.textContent=data?.depth?'глубина '+data.depth:'';depthEl.title=data?.running?'Stockfish продолжает считать':'Анализ завершён';}
}
function currentDisplayChess(){
 if(explore)return explore.chess;
 return game?new Chess(positions[cursor]):null;
}
function renderEvalBar(){
 const fill=$('reviewEvalFill'),txt=$('reviewEvalText');
 if(!fill||!txt)return;
 const cur=currentDisplayChess();
 if(cur?.isCheckmate()){fill.style.width=cur.turn()==='w'?'0%':'100%';txt.textContent=cur.turn()==='w'?'0-1':'1-0';return;}
 if(cur?.isDraw()){fill.style.width='50%';txt.textContent='½-½';return;}
 let whiteScore=null;
 const curFen=cur?.fen();
 const liveData=curFen?liveFor(curFen):null;
 if(liveData){
  whiteScore=whitePov(liveData.lines[0].score,liveData.side);
 }else if(positionEval&&curFen&&positionEval.fen===curFen&&positionEval.score){
  whiteScore=whitePov(positionEval.score,positionEval.side);
 }else if(!explore&&results.length){
  if(cursor>0&&results[cursor-1])whiteScore=whitePov(results[cursor-1].playedScore,results[cursor-1].color);
  else if(cursor===0&&results[0])whiteScore=whitePov(results[0].bestScore,results[0].color);
 }
 // No evaluation for this position (e.g. a trial line): show a neutral bar instead of a fake 0.00.
 if(!whiteScore){fill.style.width='50%';txt.textContent='—';return;}
 const pct=Math.max(4,Math.min(96,Math.round(winChance(whiteScore))));
 fill.style.width=pct+'%';
 txt.textContent=displayScore(whiteScore);
}
function openLoadedFen(c,rawSource){
 clearExplore();variations=[];historical=null;onlineReviewName='';game=c;moves=[];startFen=c.fen();positions=[startFen];pgn=rawSource||startFen;results=[];positionEval=null;analysisDepth=null;cursor=0;live=null;engineHub.newGame();detectedOpening=null;
 sideFilter='both';syncSideFilterUI();flipped=c.turn()==='b';
 $('review').hidden=false;lastLoadedInput=normalizePgn($('pgn')?.value||'');syncAnalyzeButton();$('export').disabled=true;$('progress').hidden=true;
 if(isDesktop()&&$('importSource'))$('importSource').open=false;
 openReviewBoard(true);render();
 if(isDesktop())$('review').scrollIntoView({behavior:'auto',block:'start'});
 status('Позиция FEN загружена ('+(c.turn()==='w'?'ход белых':'ход чёрных')+'). Нажми «Анализировать».');
 return true;
}
function load(text,study=null){
 if(busy||onlineLocked||training?.active())return false;
 const normalized=normalizePgn(text);
 const fenCandidate=parseFenInput(normalized);
 if(fenCandidate){
  try{return openLoadedFen(new Chess(fenCandidate),fenCandidate);}
  catch(e){status('Некорректный FEN: '+e.message);return false;}
 }
 try{const c=new Chess();c.loadPgn(normalized);const h=c.history({verbose:true});
 if(!h.length){
  if(c.getHeaders().FEN)return openLoadedFen(c,normalized);
  throw Error('В PGN нет ходов. Вставь полную партию или позицию FEN.');
 }
 clearExplore();variations=[];historical=study;onlineReviewName='';game=c;moves=h;startFen=h[0].before;positions=[startFen,...h.map(m=>m.after)];pgn=text;results=[];positionEval=null;analysisDepth=null;cursor=0;live=null;engineHub.newGame();
 detectedOpening=matchOpening(moves);
 if(!openingMap&&startFen===STANDARD_FEN)loadOpeningBook().then(()=>{if(game===c){detectedOpening=matchOpening(moves);renderCoach();renderReport();}});
 const mine=historical?null:matchedSide();sideFilter=mine?'mine':'both';syncSideFilterUI();flipped=historical?historical.result==='0-1':mine==='b';$('review').hidden=false;lastLoadedInput=normalizePgn($('pgn')?.value||'');syncAnalyzeButton();$('export').disabled=true;$('progress').hidden=true;if(isDesktop()&&$('importSource'))$('importSource').open=false;openReviewBoard(true);render();if(isDesktop())$('review').scrollIntoView({behavior:'auto',block:'start'});status((historical?historical.title+' · '+historical.year:'Партия загружена')+': '+h.length+' полуходов.');return true;
 }catch(e){status('Не удалось прочитать PGN или FEN: '+e.message);return false;}
}
function loadText(text){
  if(importing)return false;
  const normalized=normalizePgn(text);
  if(parseFenInput(normalized)){imported=[];$('games').hidden=true;return load(normalized);}
  const list=splitPgn(normalized);
  if(list.length>1){
    imported=list.map(g=>({pgn:g}));const select=$('games');select.replaceChildren();
    list.forEach((g,i)=>{const t=n=>(g.match(new RegExp('\\[' +n+ '\\s+"([^"]*)"'))||[])[1]||'?';const o=document.createElement('option');o.value=i;o.textContent=`${i+1}. ${t('White')} — ${t('Black')} · ${t('Date')}`;select.append(o);});
    select.value='0';select.hidden=false;
    if(!load(list[0]))return false;
    status(`Найдено партий: ${list.length}. Выбери партию в списке.`);return true;
  }
  imported=[];$('games').hidden=true;return load(normalized);
}
initPositionEditor({Chess,readFen:()=>$('pgn')?.value||'',openFen:fen=>{if(busy||importing||training?.active())return;$('pgn').value=fen;if(loadText(fen)){lastLoadedInput=normalizePgn(fen);syncAnalyzeButton();$('editorSource').open=false;openReviewBoard(true);}}});
$('pgnFile').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f||importing)return;if(f.size>5*1024*1024){status('Файл больше 5 МБ.');return;}try{loadText(await f.text());}catch(err){status('Не удалось прочитать файл: '+err.message);}};
function currentPgn(){
 const extra=exploreVariation();
 const list=extra&&extra.ply<moves.length?[...variations,extra]:variations;
 return buildPgn({headers:game.getHeaders(),moves,results,depth:analysisDepth??Number($('depth').value),variations:list});
}
function syncPgnButtons(){$('exportPgn').disabled=!moves.length||!results.length;$('copyPgn').disabled=!game;$('copyPgn').textContent=moves.length?'Копировать PGN':'Копировать FEN';for(const id of ['sharePgnFile','sharePgnText'])$(id).disabled=!game||!moves.length||onlineLocked||!['1-0','0-1','1/2-1/2'].includes(game.getHeaders().Result);}
async function downloadOrSave(filename,mime,content){
 if(globalThis.JohanShare){
  try{const r=await saveNativeFile({filename,mime,content});if(r?.saved)status('Файл сохранён: '+filename);}catch(e){status(e.message||'Не удалось сохранить файл');}
  return;
 }
 const url=URL.createObjectURL(new Blob([content],{type:mime}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('exportPgn').onclick=()=>{if(!game||!moves.length||!results.length)return;downloadOrSave('johan-chess-analysis.pgn','application/x-chess-pgn',currentPgn());};
$('copyPgn').onclick=async()=>{if(!game)return;const isFen=!moves.length;const text=isFen?(currentDisplayChess()?.fen()||startFen):currentPgn();try{await navigator.clipboard.writeText(text);status(isFen?'FEN скопирован.':'PGN скопирован.');}catch{$('pgn').value=text;$('importSource').open=true;status('Буфер обмена недоступен: '+(isFen?'FEN':'PGN')+' помещён в поле ввода.');}};
$('fetch').onclick=async()=>{if(busy||importing||training?.active())return;importing=true;for(const id of ['fetch','load','games','user'])$(id).disabled=true;syncAnalyzeButton();status('Загружаю завершённые партии…');try{const r=await platformFetch('/api/games?user='+encodeURIComponent($('user').value.trim()));const data=await r.json();if(!r.ok)throw Error(data.error);imported=data.games||[];if(!imported.length)throw Error('Партии не найдены');const select=$('games');select.replaceChildren();imported.forEach((g,i)=>{const o=document.createElement('option');o.value=i;o.textContent=`${g.white} — ${g.black} · ${g.timeClass||''} · ${new Date(g.ended*1000).toLocaleDateString('ru')}`;select.append(o);});select.hidden=false;load(imported[0].pgn);}catch(e){status(e.message);$('importSource').open=true;}finally{importing=false;for(const id of ['fetch','load','games','user'])$(id).disabled=busy||!!training?.active();syncAnalyzeButton();}};
$('games').onchange=()=>{if(importing)return;const g=imported[Number($('games').value)];if(g)load(g.pgn);};
function syncAnalyzeButton(){
 const hasInput=!!$('pgn')?.value.trim();
 $('analyze').disabled=busy||importing||onlineLocked||!!training?.active()||(!game&&!hasInput);
}
$('pgn').addEventListener('input',syncAnalyzeButton);
$('pgn').addEventListener('change',syncAnalyzeButton);
function setBusy(v){busy=v;if(!v)engineSettings?.refreshNote();for(const id of ['fetch','load','games','user','depth','engineMode'])$(id).disabled=v;$('analyze').hidden=v;$('stop').hidden=!v;syncAnalyzeButton();$('reviewAnalyze').setAttribute('aria-label',v?'Остановить анализ':'Анализ партии');$('reviewAnalyze').classList.toggle('running',v);syncLive();}
function pvToSan(fen,pvUci,limit=8){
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
function formatSanLine(items){
 return items.map((m,i)=>(m.color==='w'?m.moveNo+'. ':i===0?m.moveNo+'... ':'')+m.san).join(' ');
}
$('analyze').onclick=async()=>{
 if(busy||onlineLocked||training?.active()||importing)return;
 const rawInput=normalizePgn($('pgn')?.value||'');
 if((!game||(rawInput&&rawInput!==lastLoadedInput))&&rawInput&&gameShare){
  const ok=await gameShare.loadInput();
  if(!ok||!game)return;
 }
 if(!game)return;
 const id=++runId,depth=Number($('depth').value);analysisDepth=depth;
 // Single-position (FEN) analysis mode when no moves are present.
 if(!moves.length){
  const targetChess=currentDisplayChess();
  if(!targetChess)return;
  if(targetChess.isGameOver()){
   positionEval=null;
   status(targetChess.isCheckmate()?'В этой позиции уже мат.':targetChess.isStalemate()?'В этой позиции пат.':'Партия в этой позиции уже завершена.');
   render();return;
  }
  const targetFen=targetChess.fen();
  setBusy(true);positionEval=null;render();$('export').disabled=true;
  const progress=$('progress');progress.hidden=false;progress.max=1;progress.value=0;
  try{
   const ac=analysisAbort=new AbortController();
   status(engineHub.ready?'Stockfish анализирует позицию (глубина '+depth+')…':'Запускаю Stockfish для позиции…');
   const multi=await engineRun(e=>{if(id===runId)status('Stockfish анализирует позицию (глубина '+depth+')…');return e.searchMulti(targetFen,[],depth,3);},ENGINE_PRIORITY.analysis,ac.signal,t=>{if(id===runId)status(t);});
   if(id!==runId)return;
   const lines=(multi.lines||[]).slice(0,3).map(l=>{
    const items=pvToSan(targetFen,l.pv?.length?l.pv:[l.move],8);
    return {move:l.move,score:l.score,depth:l.depth||depth,san:items[0]?.san||l.move,line:formatSanLine(items),items};
   }).filter(l=>l.move);
   positionEval={fen:targetFen,depth,side:targetChess.turn(),best:multi.best||lines[0]?.move||null,score:multi.score||lines[0]?.score||null,lines};
   progress.value=1;
   status('Позиция проанализирована (глубина '+depth+').');
   $('export').disabled=false;
  }catch(e){if(id===runId)status('Анализ прерван: '+e.message);}
  finally{if(id===runId){analysisAbort=null;setBusy(false);render();$('export').disabled=!(results.length||positionEval);}}
  return;
 }
 clearExplore();setBusy(true);results=[];positionEval=null;render();$('export').disabled=true;const progress=$('progress');progress.hidden=false;progress.max=moves.length;progress.value=0;const ac=analysisAbort=new AbortController();
 try{
  if(startFen===STANDARD_FEN)await loadOpeningBook();
  if(id!==runId)return;
  detectedOpening=startFen===STANDARD_FEN?matchOpening(moves):null;
  const bookPlies=detectedOpening?Math.min(detectedOpening.ply,12):0;
  if(!engineHub.ready)status('Запускаю Stockfish…');const prefix=[],onStatus=t=>{if(id===runId)status(t);};
  // One search per position: the score of the move played comes from the next position's search (sign flipped).
  let prev=null;
  for(let i=0;i<=moves.length;i++){
   if(id!==runId)return;
   const terminal=i===moves.length?new Chess(moves[i-1].after).isGameOver():false;
   let cur=null;
   if(!terminal){
    status(i<moves.length?`Анализ ${i+1} / ${moves.length} · ${moves[i].san}`:'Анализ · итоговая позиция');
    cur=await engineRun(e=>e.searchMulti(startFen,prefix,depth,i<moves.length?2:1),ENGINE_PRIORITY.analysis,ac.signal,onStatus);
    if(id!==runId)return;
   }
   if(prev){
    const k=i-1,m=moves[k],actualMove=uci(m),multi=prev;
    const isBest=multi.best===actualMove;
    const secondLine=multi.lines.find(l=>l.move&&l.move!==multi.best)||null;
    let playedScore,playedPv;
    if(isBest){playedScore=multi.score;playedPv=multi.pv;}
    else if(cur){playedScore=negateScore(cur.score);playedPv=[actualMove,...(cur.pv||[])];}
    else{const mated=new Chess(m.after).isCheckmate();playedScore=mated?{kind:'mate',value:1}:{kind:'cp',value:0};playedPv=[actualMove];}
    const isBook=k<bookPlies;
    const sacrifice=!isBook&&isSacrificeMove({beforeFen:m.before,move:m,pv:playedPv,Chess});
    const metrics=classifyMove({best:multi.score,actual:playedScore,second:secondLine?.score||null,isBest,isBook,isSacrifice:sacrifice});
    const bestLine=pvToSan(m.before,multi.pv?.[0]===multi.best?multi.pv:[multi.best],6);
    const bestSan=bestLine[0]?.san||multi.best,pv=bestLine.map(x=>x.san);
    results.push({index:k,color:m.color,san:m.san,move:actualMove,best:multi.best,bestSan,pv,bestScore:multi.score,playedScore,...metrics});
    progress.value=i;renderReport();renderCoach();renderBoard();
   }
   if(i<moves.length)prefix.push(uci(moves[i]));
   prev=cur;
  }
  const completedContext=coachContext();if(!historical){rememberGame(completedContext);refreshProfile();}
  status('Анализ завершён · выбери ключевой момент.');$('export').disabled=false;
 }catch(e){if(id===runId)status('Анализ прерван: '+e.message);}
 finally{if(id===runId){analysisAbort=null;setBusy(false);render();$('export').disabled=!(results.length||positionEval);}}
};
$('stop').onclick=()=>{runId++;analysisAbort?.abort();analysisAbort=null;setBusy(false);status('Анализ остановлен. Частичный отчёт сохранён на экране.');$('export').disabled=!(results.length||positionEval);render();};
function render(){if(!game)return;syncPgnButtons();renderBoard();renderCoach();renderReport();}
function applyExploreMove(move,via='tap',quiet=false){
 if(!game)return;
 const base=explore?explore.chess:new Chess(positions[cursor]);
 const next=new Chess(base.fen());
 const played=next.move({from:move.from,to:move.to,...(move.promotion?{promotion:move.promotion}:{})});
 if(!played)return;
 if(!explore)explore={baseCursor:cursor,chess:next,frames:[{fen:positions[cursor],last:moves[cursor-1]||null},{fen:next.fen(),last:played}]};
 else{explore.chess=next;explore.frames.push({fen:next.fen(),last:played});}
 exploreSelected=null;explorePromo=[];reviewHint=null;
 if(quiet)return;
 playSound(soundForMove(played,next));
 // Check if user was retrying a mistake from this position
 if(retryTarget&&retryTarget.ply===explore.baseCursor&&explore.frames.length===2){
  const playedUci=uci(played);
  if(playedUci===retryTarget.best){
   retryTarget={...retryTarget,solved:true};
   playSound('end');
  }else{
   retryTarget={...retryTarget,tried:played.san};
  }
 }
 renderBoard([{...played,dragged:via==='drag'}]);
 renderCoach();
 if(!moves.length)renderReport();
}
// Returns true when the from→to pair was a legal move (played, or a promotion picker was opened).
function tryExploreMove(c,from,to,via){
 const options=c.moves({square:from,verbose:true}).filter(m=>m.to===to);
 if(options.length>1){explorePromo=options;renderBoard();return true;}
 if(options.length===1){applyExploreMove(options[0],via);return true;}
 return false;
}
function reviewBoardDrop(from,to){
 if(!game||explorePromo.length)return;
 const c=currentDisplayChess();if(c)tryExploreMove(c,from,to,'drag');
}
function reviewBoardClick(sq){
 if(!game||explorePromo.length)return;
 const c=currentDisplayChess();if(!c)return;
 if(exploreSelected&&tryExploreMove(c,exploreSelected,sq,'tap'))return;
 const p=c.get(sq);
 exploreSelected=p&&p.color===c.turn()&&exploreSelected!==sq?sq:null;
 renderBoard();
}
async function requestReviewHint(){
 if(!game||reviewHintBusy||onlineLocked||explorePromo.length)return;
 const c=currentDisplayChess();if(!c||c.isGameOver())return;
 const fen=c.fen();
 if(reviewHint&&reviewHint.fen===fen){
  if(reviewHint.step===1){reviewHint={...reviewHint,step:2};renderBoard();renderCoach();}
  return;
 }
 // Fast path: if on main line and move at `cursor` was already analyzed, use its top Stockfish move immediately.
 if(!explore&&results[cursor]?.best){
  const u=results[cursor].best;
  reviewHint={fen,from:u.slice(0,2),to:u.slice(2,4),step:1};
  renderBoard();renderCoach();
  return;
 }
 // Live analysis already knows a reasonably deep best move for this position.
 const liveBest=liveFor(fen);
 if(liveBest&&liveBest.depth>=10&&liveBest.lines[0].move){
  const u=liveBest.lines[0].move;
  reviewHint={fen,from:u.slice(0,2),to:u.slice(2,4),step:1};
  renderBoard();renderCoach();
  return;
 }
 if(busy)return;
 reviewHintBusy=true;exploreSelected=null;
 status('Stockfish ищет лучшую подсказку…');renderBoard();
 try{
  hintAbort?.abort();const ac=hintAbort=new AbortController();
  const best=await engineRun(e=>e.choose(fen,[],550),ENGINE_PRIORITY.hint,ac.signal,t=>{if(hintAbort===ac)status(t);});
  if(hintAbort===ac)hintAbort=null;
  if(!ac.signal.aborted&&currentDisplayChess()?.fen()===fen&&/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(best)){
   reviewHint={fen,from:best.slice(0,2),to:best.slice(2,4),step:1};
   status('Подсказка: ходи подсвеченной фигурой (нажми ещё раз для хода)');
  }
 }catch(e){
  if(e?.name!=='AbortError')status('Не удалось получить подсказку');
 }finally{
  reviewHintBusy=false;renderBoard();renderCoach();
 }
}
function undoReviewExplore(){
 if(!explore)return;
 reviewHint=null;exploreSelected=null;explorePromo=[];
 if(explore.frames.length>2){
  explore.frames.pop();
  explore.chess=new Chess(explore.frames.at(-1).fen);
 }else{
  explore=null;
  if(retryTarget)retryTarget={...retryTarget,solved:false,tried:null};
 }
 renderBoard();renderCoach();
 if(!moves.length)renderReport();
}
function jumpNextKeyMove(){
 if(!results.length)return;
 const keyPlies=results.filter(r=>matchesSideFilter(r)&&isKeyClass(r.kind)).map(r=>r.index+1);
 if(!keyPlies.length)return;
 const nextPly=keyPlies.find(p=>p>cursor)??keyPlies[0];
 go(nextPly);
}
function renderBoard(animateMoves=[]){
 const c=currentDisplayChess();if(!c)return;
 const rows=c.board();
 const targets=exploreSelected&&!explorePromo.length?c.moves({square:exploreSelected,verbose:true}).map(m=>m.to):[];
 const lastMove=explore?explore.frames.at(-1).last:moves[cursor-1]||null;
 const curResult=!explore&&cursor>0?results[cursor-1]:null;
 const activeHint=reviewHint&&reviewHint.fen===c.fen()?reviewHint:null;
 const hintSquare=activeHint?activeHint.from:null;
 const hintTarget=activeHint&&activeHint.step>=2?activeHint.to:null;
 let arrows=[];
 if(activeHint&&activeHint.step>=2){
  arrows=[{from:activeHint.from,to:activeHint.to,brush:'hint'}];
 }else if(curResult&&curResult.best&&curResult.best!==curResult.move&&curResult.loss>=2&&!retryTarget){
  arrows=[{from:curResult.best.slice(0,2),to:curResult.best.slice(2,4),brush:'best'}];
 }else if(positionEval&&positionEval.fen===c.fen()&&positionEval.best){
  arrows=[{from:positionEval.best.slice(0,2),to:positionEval.best.slice(2,4),brush:'best'}];
 }
 const liveData=liveFor(c.fen());
 liveArrow=liveData?liveData.lines.slice(0,LIVE_LINES).map(l=>l.move).join(' '):'';
 if(!arrows.length&&liveData)arrows=liveData.lines.slice(0,LIVE_LINES).map((l,i)=>l.move&&{from:l.move.slice(0,2),to:l.move.slice(2,4),brush:LIVE_BRUSHES[i]}).filter(Boolean).reverse();
 const badge=curResult&&lastMove?{square:lastMove.to,symbol:curResult.symbol,kind:curResult.kind}:null;
 renderBoardView($('board'),{
  rows,flip:flipped,interactive:true,disabled:explorePromo.length>0,
  onClick:reviewBoardClick,onDrop:reviewBoardDrop,
  selected:exploreSelected,targets,last:lastMove,
  checkSquare:c.isCheck()?findKingSquare(rows,c.turn()):null,
  hintSquare,hintTarget,arrows,badge,animateMoves
 });
 if(explorePromo.length)decoratePromotionButtons($('reviewPromotion'),c.turn(),'reviewPromote');
 if($('reviewPromotion'))$('reviewPromotion').hidden=!explorePromo.length;
 if($('reviewExplorePill'))$('reviewExplorePill').hidden=!explore;
 $('top').textContent=player(flipped?'w':'b');$('bottom').textContent=player(flipped?'b':'w');
 renderMaterial($('reviewTopMat'),rows,flipped?'w':'b');renderMaterial($('reviewBottomMat'),rows,flipped?'b':'w');
 $('moveNumber').textContent=explore?'Пробный вариант':cursor?label(cursor-1):moves.length?'Старт':'Позиция FEN';
 syncReviewStrip();
 renderEvalBar();
 $('first').disabled=!explore&&cursor===0;$('back').disabled=!explore&&cursor===0;
 $('next').disabled=!explore&&cursor===moves.length;$('last').disabled=!explore&&cursor===moves.length;
 if($('reviewUndo'))$('reviewUndo').disabled=!explore;
 if($('reviewHint')){
  $('reviewHint').disabled=reviewHintBusy||onlineLocked||c.isGameOver()||(busy&&(!results[cursor]||!!explore));
  $('reviewHint').classList.toggle('is-active',!!activeHint);
 }
 if($('reviewKeyMove'))$('reviewKeyMove').disabled=!results.some(r=>matchesSideFilter(r)&&isKeyClass(r.kind));
 syncLive();
}
function syncReviewStrip(){
 const strip=$('reviewMoveStrip');
 if(reviewStripMoves!==moves){
  reviewStripMoves=moves;
  const frag=document.createDocumentFragment();
  for(let i=0;i<moves.length;i++){
   const b=document.createElement('button');b.type='button';b.dataset.ply=String(i+1);b.onclick=()=>go(i+1);
   b.append(elem('span',label(i),'strip-san'));
   frag.append(b);
  }
  strip.replaceChildren(frag);
 }
 for(let i=0;i<strip.children.length;i++){
  const btn=strip.children[i],r=results[i],want=r?r.kind:'';
  if(btn.dataset.kind===want)continue;
  btn.dataset.kind=want;
  const old=btn.querySelector('.strip-badge');if(old)old.remove();
  if(r)btn.append(elem('span',r.symbol,'strip-badge badge-'+r.kind));
 }
 const previous=strip.querySelector('[aria-current="step"]');if(previous)previous.removeAttribute('aria-current');const current=cursor>0?strip.children[cursor-1]:null;
 if(current){current.setAttribute('aria-current','step');strip.scrollLeft=Math.max(0,current.offsetLeft-strip.offsetLeft-(strip.clientWidth-current.offsetWidth)/2);}else strip.scrollLeft=0;
}
function label(i){const m=moves[i];return m.before.split(' ')[5]+(m.color==='w'?'. ':'... ')+m.san;}
function go(n){
 const previous=cursor,wasExploring=!!explore;
 clearExplore();
 cursor=Math.max(0,Math.min(n,moves.length));
 if(cursor===previous&&!wasExploring)return;
 const step=!wasExploring&&cursor===previous+1?[moves[previous]]:[];
 renderBoard(step);if(step.length)playSound(soundForMove(step[0]));renderCoach();updateActiveMove();chart();
}
$('first').onclick=()=>go(0);$('back').onclick=()=>explore?undoReviewExplore():go(cursor-1);$('next').onclick=()=>explore?(clearExplore(),renderBoard(),renderCoach()):go(cursor+1);$('last').onclick=()=>go(moves.length);$('flip').onclick=()=>{flipped=!flipped;renderBoard();};
if($('reviewHint'))$('reviewHint').onclick=()=>requestReviewHint();
if($('reviewLiveToggle'))$('reviewLiveToggle').onclick=()=>{liveOn=!liveOn;try{localStorage.setItem(LIVE_KEY,liveOn?'on':'off');}catch{}if(!liveOn)live=null;syncLive();renderBoard();};
document.addEventListener('visibilitychange',syncLive);
if($('reviewUndo'))$('reviewUndo').onclick=()=>undoReviewExplore();
if($('reviewKeyMove'))$('reviewKeyMove').onclick=()=>jumpNextKeyMove();
if($('reviewExplorePill'))$('reviewExplorePill').onclick=()=>{clearExplore();renderBoard();renderCoach();};
for(const type of ['q','r','b','n']){const b=$('reviewPromote'+type);if(b)b.onclick=()=>{const m=explorePromo.find(x=>x.promotion===type);if(m)applyExploreMove(m,'tap');};}
if($('reviewPromotionCancel'))$('reviewPromotionCancel').onclick=()=>{explorePromo=[];renderBoard();};

function elem(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function badgePill(kind,symbol){return elem('span',symbol,'gr-badge-pill badge-'+kind);}
function fullGameCoachPrompt(){
 return historical?'Разбери историческую партию '+historical.title+'. Объясни ключевые идеи, сильные ходы и критические ошибки обеих сторон по анализу Stockfish. Покажи мини-доски и выводы для моей игры.':'Разбери мою партию по данным Stockfish. Выдели главные ошибки, объясни их причины и предложи конкретную тренировку. Задай мне вопрос о том, что я рассчитывал в критической позиции.';
}
function buildReviewCoachPrompt(){
 const curChess=currentDisplayChess();
 const fen=curChess?.fen()||'';
 if(retryTarget){
  const moveText=retryTarget.ply<moves.length?label(retryTarget.ply):'этой позиции';
  return `Я пробую исправить ошибку перед ходом ${moveText} (лучший ход Stockfish: ${retryTarget.bestSan}). Объясни простыми словами, в чём идея ${retryTarget.bestSan} и почему мой вариант хуже.`;
 }
 if(explore){
  const last=explore.frames.at(-1)?.last;
  return `Объясни позицию после пробного хода ${last?.san||''} (FEN: ${fen}). Какие здесь главные идеи, планы и угрозы?`;
 }
 if(!moves.length&&curChess){
  return `Разбери позицию FEN (${fen}). Какие главные планы, угрозы и лучший ход за ${curChess.turn()==='w'?'белых':'чёрных'}?`;
 }
 if(cursor>0&&results[cursor-1]){
  const r=results[cursor-1];
  return `Разбери ход ${label(cursor-1)} (${r.label}) в этой партии. Объясни, в чём плюсы и минусы этого хода и идею линии Stockfish (${r.bestSan}).`;
 }
 if(cursor>0){
  return `Объясни позицию после хода ${label(cursor-1)} в этой партии: главные планы и угрозы обеих сторон.`;
 }
 return fullGameCoachPrompt();
}
function askCoachFromReview(){
 if(onlineLocked||!game||training?.active())return;
 const prompt=buildReviewCoachPrompt();
 openReviewBoard(false);
 navigation.show('coach');
 if($('aiQuestion')){
  $('aiQuestion').value=prompt;
  $('aiQuestion').dispatchEvent(new Event('input'));
  $('aiQuestion').focus();
  autoAsk();
 }
 $('aiPanel')?.scrollIntoView({behavior:scrollBehavior()});
}
if($('reviewAskCoach'))$('reviewAskCoach').onclick=askCoachFromReview;
function makeCoachAskButton(){
 const btn=elem('button','Тренер','coach-ask-btn');
 btn.type='button';
 btn.onclick=askCoachFromReview;
 return btn;
}
function renderCoach(){
 const el=$('coach');el.replaceChildren();
 const curChess=currentDisplayChess();
 const matchingPosEval=positionEval&&curChess&&positionEval.fen===curChess.fen()?positionEval:null;
 const info=elem('div',undefined,'coach-tag-info');
 const actions=elem('div',undefined,'coach-actions');
 if(retryTarget){
  if(retryTarget.solved){
   info.append(badgePill('best','★'),elem('b','Верно · '+retryTarget.bestSan));
  }else{
   info.append(badgePill('mistake','?'),elem('b',retryTarget.tried?retryTarget.tried+' — не лучший':'Найди лучший ход'));
  }
 }else if(!moves.length&&matchingPosEval){
  const whiteScore=whitePov(matchingPosEval.score,matchingPosEval.side);
  const topLine=matchingPosEval.lines?.[0]?.san||'';
  info.append(badgePill('best','★'),elem('b',(whiteScore?displayScore(whiteScore):'—')+(topLine?' · '+topLine:'')));
 }else if(explore){
  const last=explore.frames.at(-1)?.last;
  info.append(badgePill('great','★'),elem('b','Пробный'+(last?' · '+last.san:'')));
 }else if(!moves.length){
  info.append(elem('span','Позиция FEN · '+(curChess?.turn()==='b'?'ход чёрных':'ход белых'),'coach-tag-muted'));
 }else if(!cursor){
  info.append(detectedOpening?badgePill('book','📖'):elem('span','♟','coach-tag-muted'),elem('span',detectedOpening?`${detectedOpening.eco} · ${detectedOpening.name}`:'Начало партии','coach-tag-muted'));
 }else if(!results[cursor-1]){
  info.append(elem('b',label(cursor-1)),elem('span','· без оценки','coach-tag-muted'));
 }else{
  const r=results[cursor-1];
  const needsBest=['inaccuracy','miss','mistake','blunder'].includes(r.kind)&&r.bestSan&&r.bestSan!==r.san;
  info.append(badgePill(r.kind,r.symbol),elem('b',r.label),elem('span',needsBest?'· лучше '+r.bestSan:'· '+label(cursor-1),'coach-tag-muted'));
  if(['mistake','miss','blunder'].includes(r.kind)){
   const retryBtn=elem('button','Исправить','primary');
   retryBtn.type='button';
   retryBtn.onclick=()=>{
    const targetPly=r.index;
    go(targetPly);
    retryTarget={ply:targetPly,best:r.best,bestSan:r.bestSan,solved:false,tried:null};
    renderBoard();renderCoach();
   };
   actions.append(retryBtn);
  }
 }
 actions.append(makeCoachAskButton());
 el.append(info,actions);
}
let renderedMoves=null,moveRows=[];
function updateActiveMove(){
 const list=$('moves'),active=list.querySelector('.move.active'),next=cursor?moveRows[cursor-1]?.button:null;
 if(active&&active!==next){active.classList.remove('active');active.removeAttribute('aria-current');}
 if(next&&active!==next){next.classList.add('active');next.setAttribute('aria-current','step');}
}
function renderMoveList(){
 const list=$('moves');
 if(renderedMoves!==moves){
  renderedMoves=moves;moveRows=[];const frag=document.createDocumentFragment();
  moves.forEach((m,i)=>{
   const button=elem('button',undefined,'move'),kindCell=elem('span',undefined,'move-class-cell'),score=elem('span','—');
   kindCell.append(elem('span','—','neutral'));
   button.append(elem('span',label(i)),kindCell,score);button.onclick=()=>{go(i+1);openReviewBoard(true);};
   moveRows.push({button,kindCell,score,result:undefined});frag.append(button);
  });list.replaceChildren(frag);
 }
 for(const [i,row] of moveRows.entries()){
  const r=results[i];if(row.result===r)continue;row.result=r;
  row.kindCell.replaceChildren();
  if(r){
   row.kindCell.append(badgePill(r.kind,r.symbol),elem('span',r.label,r.kind));
   row.score.textContent=displayScore(whitePov(r.playedScore,r.color));
  }else{
   row.kindCell.append(elem('span','—','neutral'));
   row.score.textContent='—';
  }
 }
 updateActiveMove();
}
function renderReport(){
 const sum=$('summary');sum.replaceChildren();
 if(!moves.length){
  const curChess=currentDisplayChess(),curFen=curChess?.fen()||startFen;
  const sideText=curChess?.turn()==='b'?'Ход чёрных':'Ход белых';
  const box=elem('div',undefined,'fen-report');
  const title=elem('div',`Позиция FEN · ${sideText}`,'gr-opening-pill');
  box.append(title);
  if(positionEval&&positionEval.fen===curFen&&positionEval.lines.length){
   const list=elem('div',undefined,'fen-lines');
   for(const [idx,l] of positionEval.lines.entries()){
    const btn=elem('button',undefined,'fen-line-btn');btn.type='button';
    const whiteScore=whitePov(l.score,positionEval.side);
    btn.append(elem('strong',whiteScore?displayScore(whiteScore):'—','fen-line-score'),elem('span',l.line,'fen-line-pv'));
    btn.onclick=()=>{
     const u=l.move;
     if(!u||u.length<4)return;
     const m=new Chess(curFen).move({from:u.slice(0,2),to:u.slice(2,4),...(u.length===5?{promotion:u[4]}:{})});
     if(m){applyExploreMove(m,'tap');openReviewBoard(true);}
    };
    if(idx===0)btn.classList.add('is-best');
    list.append(btn);
   }
   box.append(list);
  }else{
   box.append(elem('p','Нажми «Анализировать», чтобы увидеть топ-3 линии Stockfish для этой позиции.','muted'));
  }
  const playBtn=elem('button','Играть с этой позиции со Stockfish','primary wide');
  playBtn.type='button';
  playBtn.onclick=()=>{if(!busy&&!importing&&!training?.active()&&curChess&&!curChess.isGameOver())training.startReplay(curFen,curChess.turn());};
  playBtn.disabled=busy||!curChess||curChess.isGameOver();
  box.append(playBtn);
  sum.append(box);
  renderMoveList();chart();
  $('askReview').hidden=false;$('askReview').disabled=true;
  const t=$('training');t.replaceChildren();
  t.textContent='В режиме позиции FEN доступны оценка Stockfish, топ-3 линии и тренировка с этой позиции.';
  return;
 }
 if(detectedOpening){
  sum.append(elem('div',`📖 ${detectedOpening.eco} · ${detectedOpening.name}`,'gr-opening-pill'));
 }
 const scores=elem('div',undefined,'scores');
 const resTag=game?.getHeaders().Result;
 for(const c of ['w','b']){
  const rs=results.filter(r=>r.color===c),box=elem('div',undefined,'score');
  const avg=rs.length?gameAccuracy(results,c):null;
  const outcome=resTag==='1-0'?(c==='w'?1:-1):resTag==='0-1'?(c==='b'?1:-1):0;
  const elo=avg!==null?estimateGameRating(avg,outcome):null;
  box.append(elem('span',player(c)),elem('strong',avg!==null?avg.toFixed(1)+'%':'—'),elem('span','Точность · '+rs.length+' ходов'));
  if(elo!==null)box.append(elem('span','Оценка игры ~'+elo,'gr-elo'));
  scores.append(box);
 }
 sum.append(scores);
 if(results.length){
  const table=elem('div',undefined,'gr-table');
  for(const cls of MOVE_CLASSES){
   const wList=results.filter(r=>r.color==='w'&&r.kind===cls.kind);
   const bList=results.filter(r=>r.color==='b'&&r.kind===cls.kind);
   const alwaysShow=['brilliant','great','best','inaccuracy','mistake','miss','blunder'].includes(cls.kind);
   if(!alwaysShow&&!wList.length&&!bList.length)continue;
   const row=elem('button',undefined,'gr-row');
   row.type='button';
   row.disabled=!wList.length&&!bList.length;
   const mid=elem('span',undefined,'gr-row-mid');
   mid.append(badgePill(cls.kind,cls.symbol),elem('span',cls.label));
   row.append(
    elem('span',String(wList.length),'gr-count'+(wList.length?' '+cls.kind:' zero')),
    mid,
    elem('span',String(bList.length),'gr-count'+(bList.length?' '+cls.kind:' zero'))
   );
   row.onclick=()=>{
    const pool=results.filter(r=>matchesSideFilter(r)&&r.kind===cls.kind);
    const list=pool.length?pool:[...wList,...bList].sort((a,b)=>a.index-b.index);
    if(!list.length)return;
    const target=list.find(r=>r.index+1>cursor)||list[0];
    go(target.index+1);openReviewBoard(true);
   };
   table.append(row);
  }
  sum.append(table);
 }
 renderMoveList();chart();
 $('askReview').hidden=false;$('askReview').disabled=!results.length;
 const t=$('training');t.replaceChildren();
 const errors=results.filter(r=>matchesSideFilter(r)&&r.loss>=5).sort((a,b)=>b.loss-a.loss).slice(0,5);
 if(!errors.length)t.textContent=results.length?'Существенных ошибок в выбранной стороне не найдено!':'После анализа здесь появятся самые важные ошибки.';
 else for(const r of errors){
  const d=elem('div',undefined,'training-row');
  const titleRow=elem('div',undefined,'coach-head');
  titleRow.append(badgePill(r.kind,r.symbol),elem('b',label(r.index)+' · '+r.label),elem('span','−'+r.loss.toFixed(1)+' п.п.','muted'));
  d.append(titleRow);
  const b=elem('button','Исправить на доске','primary');
  b.onclick=()=>{go(r.index);retryTarget={ply:r.index,best:r.best,bestSan:r.bestSan,solved:false,tried:null};renderBoard();renderCoach();openReviewBoard(true);};
  d.append(b);
  const replay=elem('button','Переиграть со Stockfish');
  replay.onclick=()=>{if(!busy&&!importing&&!training?.active())training.startReplay(positions[r.index],r.color);};
  replay.disabled=busy;d.append(replay);t.append(d);
 }
}
const CHART_MARKER_COLORS={brilliant:'#1bada6',great:'#3b82f6',inaccuracy:'#eab308',mistake:'#f97316',miss:'#fb7185',blunder:'#ef4444'};
function chart(){
 const canvas=$('chart'),ctx=canvas.getContext('2d');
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
  const col=CHART_MARKER_COLORS[r.kind];
  if(!col)continue;
  const px=x(r.index+1),py=y(vals[r.index+1]);
  ctx.fillStyle=col;
  ctx.beginPath();ctx.arc(px,py,['brilliant','blunder'].includes(r.kind)?4.5:3.3,0,Math.PI*2);ctx.fill();
 }
 const cx=x(Math.min(cursor,vals.length-1)),cy=y(vals[Math.min(cursor,vals.length-1)]);
 ctx.strokeStyle='rgba(248,250,252,.75)';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(cx,0);ctx.lineTo(cx,h);ctx.stroke();
 ctx.fillStyle='#f8fafc';ctx.beginPath();ctx.arc(cx,cy,4,0,Math.PI*2);ctx.fill();
}
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(game)chart();}).observe($('chart'));
function chartIndexAt(e){const r=$('chart').getBoundingClientRect();return Math.max(0,Math.min(moves.length,Math.round((e.clientX-r.left-8)/Math.max(1,r.width-16)*moves.length)));}
function showChartTip(e){
 const tip=$('chartTip');if(!tip||!moves.length||!results.length){if(tip)tip.hidden=true;return;}
 const i=chartIndexAt(e),r=results[i-1];
 if(i===0||!r){tip.hidden=false;tip.replaceChildren('Начальная позиция');}
 else{
  const cls=MOVE_CLASS_MAP[r.kind];
  const small=elem('small',displayScore(whitePov(r.playedScore,r.color))+(cls?' · '+cls.label:''));
  tip.hidden=false;tip.replaceChildren(label(i-1),small);
 }
 const box=$('chart').getBoundingClientRect();
 const x=Math.max(0,Math.min(box.width-tip.offsetWidth,(e.clientX-box.left)-tip.offsetWidth/2));
 tip.style.left=x+'px';
}
$('chart').addEventListener('pointermove',showChartTip);
$('chart').addEventListener('pointerdown',showChartTip);
$('chart').addEventListener('pointerleave',()=>{if($('chartTip'))$('chartTip').hidden=true;});
$('chart').onclick=e=>{if(!moves.length)return;const r=$('chart').getBoundingClientRect();go(chartIndexAt(e));openReviewBoard(true);};
$('export').onclick=()=>{downloadOrSave('johan-chess-review.json','application/json',JSON.stringify({version:'0.3.1',opening:detectedOpening,pgn,startFen,user:$('user').value,depth:analysisDepth??Number($('depth').value),complete:moves.length?results.length===moves.length:!!positionEval,results,positionEval},null,2));};
document.addEventListener('keydown',e=>{
 if(e.metaKey||e.ctrlKey||e.altKey||hasOpenDialog())return;
 const tag=e.target?.tagName;if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||e.target?.isContentEditable)return;
 const reviewVisible=!document.querySelector('[data-screen="review"]').hidden;
 if(reviewVisible&&game){
  if(e.key==='ArrowLeft'){e.preventDefault();explore?undoReviewExplore():go(cursor-1);}
  else if(e.key==='ArrowRight'){e.preventDefault();explore?(clearExplore(),renderBoard(),renderCoach()):go(cursor+1);}
  else if(e.key==='Home'){e.preventDefault();go(0);}
  else if(e.key==='End'){e.preventDefault();go(moves.length);}
  else if(e.key==='f'||e.key==='F'){e.preventDefault();flipped=!flipped;renderBoard();}
  return;
 }
 const puzzleReviewVisible=!document.querySelector('[data-screen="puzzles"]').hidden&&!$('puzzleReview').hidden;
 if(puzzleReviewVisible){
  if(e.key==='ArrowLeft'){e.preventDefault();$('reviewPuzzlePrev').click();}
  else if(e.key==='ArrowRight'){e.preventDefault();$('reviewPuzzleNext').click();}
  return;
 }
 const libraryVisible=!document.querySelector('[data-screen="library"]').hidden&&!$('studyOpeningArea').hidden;
 if(libraryVisible){
  if(e.key==='ArrowLeft'){e.preventDefault();$('studyPrevious').click();}
  else if(e.key==='ArrowRight'){e.preventDefault();$('studyNext').click();}
  else if(e.key==='f'||e.key==='F'){e.preventDefault();$('studyFlip').click();}
 }
});

function coachContext(){
 const user=$('user').value.trim();
 if(!game||onlineLocked||training?.active())return {user,game:null};
 const h=game.getHeaders();
 const playerName=(onlineReviewName||user).toLowerCase();
 const color=historical?null:h.White?.toLowerCase()===playerName?'w':h.Black?.toLowerCase()===playerName?'b':null;
 return {user,game:{source:historical?'historical':onlineReviewName?'lichess':h.Site==='Johan Chess'?'training':'import',historical:historical?{id:historical.id,title:historical.title,year:historical.year,source:historical.source}:null,termination:h.Termination||'',timeControl:h.TimeControl||'',white:player('w'),black:player('b'),date:h.Date||'',result:h.Result||'*',color,startFen,position:explore?explore.chess.fen():positions[cursor],cursor,moves:moves.map(m=>m.san),depth:analysisDepth??Number($('depth').value),complete:results.length===moves.length,analysis:results}};
}
$('coachUnavailable').hidden=true;
if($('libraryCoachNote'))$('libraryCoachNote').hidden=true;
if($('libraryBack'))$('libraryBack').hidden=false;
let accountStatus=null;
try{const nick=localStorage.getItem('jc-profile-nick');if(/^[a-zA-Z0-9_-]{1,40}$/.test(nick||''))$('user').value=nick;}catch{}
const dashboard=initProfileDashboard({Chess,getUser:()=>$('user').value.trim(),setUser:nick=>{if(busy||importing||training?.active())return false;$('user').value=nick;imported=[];$('games').hidden=true;$('review').hidden=true;game=null;pgn='';lastLoadedInput='';historical=null;results=[];clearExplore();openReviewBoard(false);syncAnalyzeButton();try{localStorage.setItem('jc-profile-nick',nick);}catch{}refreshProfile();document.dispatchEvent(new CustomEvent('jc-profile-user',{detail:nick}));return true;},openGame:text=>{if(busy||importing||training?.active())return false;navigation.show('review');if(!load(text))return false;$('games').hidden=true;openReviewBoard(true);return true;},canSync:()=>!busy&&!importing&&!training?.active()});
function readLocal(key){try{const rows=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(rows)?rows:[];}catch{return [];}}
function refreshProfile(){
 const user=$('user').value.trim(),nick=user.toLowerCase();
 const local=readLocal('jc-training-history-v1'),reviews=readLocal('jc-coach-games:'+nick);
 const s=profileStats(local,reviews,user,Chess);
 const tactics=getPuzzleTraining(user);
 $('profilePuzzleTarget').textContent=String(tactics.target);$('profilePuzzleAttempts').textContent=String(tactics.attempts);$('profilePuzzleSkipped').textContent=String(tactics.skipped);$('profilePuzzleAccuracy').textContent=tactics.accuracy===null?'—':tactics.accuracy+'%';
 const topicList=$('profilePuzzleTopics');topicList.replaceChildren();
 for(const [tag,label] of Object.entries(TOPICS)){const stat=tactics.topics[tag],row=elem('div',undefined,'topic-row');row.append(elem('span',label),elem('strong',stat.attempts?stat.clean+'/'+stat.attempts+(stat.attempts<5?' · мало данных':''):'—'));topicList.append(row);}
 const puzzles=getPuzzleProgress(user);$('profilePuzzleSolved').textContent=String(puzzles.solved.length);$('profilePuzzleStreak').textContent=String(puzzles.bestStreak);
 $('homePlayed').textContent=String(s.played);$('homeReviewed').textContent=String(s.reviewed);
 const name=displayName(accountStatus,user);
 $('profileName').textContent=name;$('profileAvatar').textContent=Array.from(name.trim())[0]?.toUpperCase()||'♟';
 $('profileNick').textContent=user?'Chess.com · '+user:'';
 $('profileConnection').textContent=accountStatus?.connected?(accountStatus.sharing?'Тренер подключён':'Тренер · нужно разрешение'):'Тренер не подключён';
 $('profileChatLink').textContent=accountStatus?.connected?(accountStatus.sharing?'Подключён':'Нужно разрешение'):'Подключить';
 $('profileConnect').hidden=false;
 $('profilePlayed').textContent=String(s.played);$('profileReviewed').textContent=String(s.reviewed);
 $('profileAccuracy').textContent=s.accuracy===null?'—':s.accuracy.toFixed(1)+'%';
 for(const [id,n] of [['Wins',s.wins],['Draws',s.draws],['Losses',s.losses]])$('profile'+id).textContent=String(n);
 for(const [id,n] of [['Win',s.wins],['Draw',s.draws],['Loss',s.losses]])$('profile'+id+'Bar').style.width=(s.played?100*n/s.played:0)+'%';
 dashboard.update({local,reviews,stats:s,puzzles});
}
document.addEventListener('jc-screen',e=>{if(['home','profile'].includes(e.detail))refreshProfile();});
document.addEventListener('jc-puzzle-progress',refreshProfile);
document.addEventListener('jc-account',e=>{accountStatus=e.detail;refreshProfile();});
$('profileConnect').onclick=()=>{if(onlineLocked)return;navigation.show('account');};
refreshProfile();
const puzzleUI=initPuzzles(()=>$('user').value.trim());
engineSettings=initEngineSettings({$,litePath:enginePath,apply:cfg=>{engineHub.setLive(null);live=null;liveDepth=cfg.strong?STRONG_LIVE_DEPTH:LITE_LIVE_DEPTH;engineHub.configure(cfg.path,cfg.options);syncLive();}});
engineHub.onProgress(p=>{if(!engineHub.ready)engineSettings.progress(formatEngineProgress(p));});
initCoach(coachContext,{Engine,enginePath,onlineLocked:()=>onlineLocked,canAnalyze:()=>!onlineLocked&&!busy&&!importing&&!training?.active(),trainingStats:user=>profileStats(readLocal('jc-training-history-v1'),readLocal('jc-coach-games:'+String(user||'').trim().toLowerCase()),user,Chess)});
training=initTraining({
 canStart:()=>!onlineLocked&&!busy&&!importing,
 getUser:()=>$('user').value.trim(),
 lock:()=>{navigation.setPlaying(true);$('importPanel').hidden=true;$('review').hidden=true;$('aiPanel').hidden=true;},
 unlock:()=>{navigation.setPlaying(false);$('importPanel').hidden=false;$('review').hidden=!game;$('aiPanel').hidden=false;},
 review:(text,auto,user)=>{navigation.show('review');if(user)$('user').value=user;if(pgn!==text||!game){if(!load(text))return;}openReviewBoard(true);if(auto&&results.length!==moves.length)$('analyze').click();},
 goHome:()=>navigation.show('home'),
 goOnline:({friend}={})=>{navigation.show(friend?'friend':'online');}
});
onlineUI=initOnline({
 canStart:()=>!onlineLocked&&!busy&&!importing&&!training?.active()&&!coachBusy(),
 lock:value=>{onlineLocked=value;setEngineOnlineLock(value);if(value){if(busy)$('stop').click();training?.interrupt();}navigation.setOnline(value);},
 review:(text,nick)=>{if(onlineLocked||busy||importing||training?.active())return;navigation.show('review');if(load(text)){onlineReviewName=nick;flipped=own()==='b';render();$('games').hidden=true;$('analyze').click();}},
 openOnline:()=>navigation.show('online')
});
friendUI=initFriendGame({
 canStart:()=>!onlineLocked&&!busy&&!importing&&!training?.active()&&!coachBusy(),
 lock:()=>{onlineLocked=true;setEngineOnlineLock(true);if(busy)$('stop').click();training?.interrupt();navigation.setFriend(true);},
 unlock:()=>{onlineLocked=false;setEngineOnlineLock(false);navigation.setFriend(false);},
 review:(text,auto,name)=>{if(onlineLocked||busy||importing||training?.active())return;navigation.show('review');if(load(text)){onlineReviewName=name||'';flipped=own()==='b';render();$('games').hidden=true;openReviewBoard(true);if(auto&&results.length!==moves.length)$('analyze').click();}},
 goHome:()=>navigation.show('home'),
 onOpenFriend:()=>navigation.show('friend')
});
gameShare=initGameShare({Chess,canUse:()=>!onlineLocked&&!busy&&!importing&&!training?.active(),user:()=>$('user').value,open:text=>{navigation.show('review');const ok=loadText(text);if(ok)lastLoadedInput=normalizePgn($('pgn')?.value||'');return ok;},exportPgn:()=>game?currentPgn():null,notice:t=>{navigation.show('review');status(t);}});
initStudyLibrary({
 openGame:(pgn,row)=>{if(busy||importing||training?.active()){$('studyLibraryStatus').textContent='Дождись завершения текущей игры или анализа.';return;}navigation.show('review');if(load(pgn,row))openReviewBoard(true);},
 practiceEndgame:theme=>{puzzleUI.selectTheme(theme);navigation.show('puzzles');},
 askOpening:row=>{navigation.show('coach');$('aiQuestion').value='Объясни идеи и типичные планы дебютной линии Lichess '+row.eco+' '+row.name+': '+row.pgn+'. Не придумывай дополнительные проверенные варианты.';$('aiQuestion').focus();autoAsk();},
 playOpening:(fen,color)=>{if(!busy&&!importing&&!training?.active())training.startReplay(fen,color);else $('studyLibraryStatus').textContent='Дождись окончания текущей работы.';}
});
$('askReview').onclick=()=>{
 if(onlineLocked||!game||training.active()||!results.length)return;
 navigation.show('coach');
 $('aiQuestion').value=fullGameCoachPrompt();
 $('aiPanel').scrollIntoView({behavior:scrollBehavior()});$('aiQuestion').focus();autoAsk();
};
if(!globalThis.JohanNative)setTimeout(()=>{if(!onlineLocked)warmEngineCache(enginePath);},1500);

