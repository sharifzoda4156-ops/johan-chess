import {Chess} from './chess.js';
import {memoryKey,loadMemory,saveMemory,normalizeMemory,shouldCompact,coachHistory,createMemoryUpdate} from './coach-memory.js';
import {getPuzzleTraining} from './puzzles.js';
import {snapshotBoards,renderCoachContent} from './coach-board.js';
import {confirmDialog} from './dialog.js';
import {askCoach,getToken,setToken,tokenOk,resolveCoachAccount} from './coach-client.js';
import {normalizeCoachStats} from './coach-training-stats.js';
import {explainMove,explainPosition,explainGame,coachIntent} from './engine-coach.js';
import {gameAccuracy} from './metrics.js';
const $=id=>document.getElementById(id);
const CONSENT_KEY='jc-coach-public-consent-v2:',MODEL='qwen3.5-9b';
let localHistory=[],active=false,connected=false,pendingQuestion='', history=[], contextProvider=null,toolOptions=null,account='',scopeKey=null,visibleMessages=20,memory=normalizeMemory(null,Chess);
const consentGiven=id=>{try{return !!id&&localStorage.getItem(CONSENT_KEY+id)==='1';}catch{return false;}};
const setConsent=v=>{if(!account)return false;try{v?localStorage.setItem(CONSENT_KEY+account,'1'):localStorage.removeItem(CONSENT_KEY+account);return true;}catch{return false;}};
function migrateLegacyAccount(legacyKey,stableKey,user){
 if(!legacyKey||!stableKey||legacyKey===stableKey)return;
 try{
  if(!consentGiven(stableKey)&&consentGiven(legacyKey))localStorage.setItem(CONSENT_KEY+stableKey,'1');
  const from=memoryKey(legacyKey,user),to=memoryKey(stableKey,user);
  if(from&&to&&!localStorage.getItem(to)&&localStorage.getItem(from))localStorage.setItem(to,localStorage.getItem(from));
 }catch{}
}
function say(text){$('aiStatus').textContent=text;}
function sayAccount(text){$('aiAccountStatus').textContent=text;}
function ready(){return active&&!!scopeKey&&$('aiModel').options.length>0;}
// Built-in Stockfish coach: instant answers from the review data on the device, no token or network.
export const coachIsLocal=()=>!ready();
function localAnswer(question){
 const ctx=contextProvider?.()||{},g=ctx.game,intent=coachIntent(question);
 if(intent==='opening'){
  const m=/Lichess (\S+) (.+?): (.+?)\. Не придумывай/.exec(question);
  if(m){try{const c=new Chess();c.loadPgn(m[3]);return explainPosition(c.fen(),{Chess,title:`Дебют ${m[2]} (${m[1]}), ходы ${m[3]}`});}catch{}}
  return {parts:[{text:'Не удалось разобрать линию дебюта.'}]};
 }
 if(!g)return {parts:[{text:'Открой партию или позицию в разборе — и я объясню ход, угрозы и ошибки. Работаю прямо на устройстве, без токена.'}]};
 const analysed=Array.isArray(g.analysis)&&g.analysis.length>0;
 if(intent==='game')return explainGame({analysis:g.analysis,startFen:g.startFen,moves:g.moves,color:g.color,white:g.white,black:g.black,result:g.result,historical:!!g.historical},Chess);
 const c=new Chess(g.startFen),fens=[g.startFen];
 for(const san of g.moves){try{c.move(san);fens.push(c.fen());}catch{break;}}
 const r=analysed&&g.cursor>0?g.analysis[g.cursor-1]:null;
 if(r&&fens[g.cursor]===g.position&&r.move&&r.best)return explainMove(r,{beforeFen:fens[g.cursor-1],Chess,orientation:g.color==='b'?'b':'w',historical:!!g.historical});
 return explainPosition(g.position||g.startFen,{Chess});
}
function localAsk(question){
 if(!question)return;
 let a;try{a=localAnswer(question);}catch{a={parts:[{text:'Не получилось разобрать эту позицию.'}]};}
 const content=a.parts.filter(p=>p.text).map(p=>p.text).join('\n');
 localHistory.push({role:'user',content:question},{role:'assistant',content,parts:a.parts});localHistory=localHistory.slice(-40);
 $('aiQuestion').value='';pendingQuestion='';showHistory();say('');
}
function syncChat(){const ok=ready();$('aiSetup').hidden=ok;$('aiChat').hidden=false;$('aiSetupText').textContent=!connected?'Это встроенный тренер Stockfish: работает на устройстве, без токена и интернета. Хочешь свободный диалог с ИИ — подключи расширенного тренера в настройках ⚙ (необязательно).':!active?'Разреши отправку данных в GitHub Actions в настройках, чтобы включить ИИ-тренера.':'ИИ-тренер пока недоступен. Проверь настройки.';for(const id of ['aiContinue','aiMakePlan'])$(id).hidden=!ok;for(const id of ['aiLocalMove','aiLocalGame'])$(id).hidden=ok;$('aiAsk').disabled=busy;if(!busy)showHistory();}
function key(user){return 'jc-coach-games:'+String(user||'').toLowerCase().trim();}
function getGames(user){try{return JSON.parse(localStorage.getItem(key(user))||'[]');}catch{return [];}}
export function rememberGame(context){
 if(context?.game?.source==='historical'||!context?.game||!context.user||!context.game.complete||!['1-0','0-1','1/2-1/2'].includes(context.game.result))return;
 const g=context.game, own=g.color;if(!['w','b'].includes(own))return;
 const rs=(g.analysis||[]).filter(r=>r.color===own);
 const fingerprint=g.white+'|'+g.black+'|'+g.date+'|'+g.startFen+'|'+g.moves.join(' ');
 const record={id:fingerprint,source:g.source||'import',date:g.date,white:g.white,black:g.black,result:g.result,color:own,depth:g.depth,accuracy:rs.length?gameAccuracy(g.analysis,own):null,errors:rs.filter(r=>r.loss>=5).sort((a,b)=>b.loss-a.loss).slice(0,5).map(r=>({index:r.index,san:r.san,best:r.bestSan,loss:r.loss,label:r.label,pv:r.pv}))};
 try{const saved=getGames(context.user).filter(r=>r.id!==fingerprint);localStorage.setItem(key(context.user),JSON.stringify([record,...saved].slice(0,30)));}catch{}
}
function updateStudyFields(){
 $('aiSummary').value=memory.summary;$('aiNotes').value=memory.notes;$('aiGoal').value=memory.goal;$('aiFocus').value=memory.focus;$('aiMinutes').value=String(memory.minutes);$('aiPlan').value=memory.plan;$('aiShareHistory').checked=memory.shareHistory;$('aiShare').checked=memory.shareGames;
 $('aiMemoryStatus').textContent=scopeKey?'Локальная память · '+history.length/2+' диалогов':'Добавь токен GitHub, чтобы сохранять занятия.';
 for(const id of ['aiSummary','aiNotes','aiGoal','aiFocus','aiMinutes','aiPlan','aiClear','aiDeleteStudy','aiContinue','aiMakePlan','aiShareHistory','aiShare','aiDeleteMemory'])$(id).disabled=busy||!scopeKey;
}
function switchMemory(force=false){
 const next=memoryKey(account,contextProvider?.().user);
 if(next===scopeKey&&!force)return;
 $('aiCacheStatus').textContent='';scopeKey=next;memory=loadMemory(localStorage,scopeKey,Chess);history=memory.history;visibleMessages=20;
 $('aiQuestion').value='';pendingQuestion='';updateStudyFields();showHistory();
}
function persist(){
 if(!scopeKey)return false;
 const result=saveMemory(localStorage,scopeKey,{...memory,history},Chess);
 memory=result.memory;history=memory.history;
 $('aiMemoryStatus').textContent=result.saved?'Локальная память · '+history.length/2+' диалогов':'Не удалось сохранить память на устройстве.';
 return result.saved;
}
function showHistory(){
 const list=$('aiHistory');list.replaceChildren();
 const shown=ready()?history:localHistory;
 $('aiOlder').hidden=shown.length<=visibleMessages;
 for(const m of shown.slice(-visibleMessages)){const el=document.createElement('div');el.className='ai-message '+m.role;const name=document.createElement('b');name.textContent=m.role==='assistant'?'Тренер':'Ты';const body=document.createElement('div');renderCoachContent(body,m);el.append(name,body);list.append(el);}
 if(pendingQuestion){const el=document.createElement('div');el.className='ai-message user';el.textContent=pendingQuestion;list.append(el);}
 list.scrollTop=list.scrollHeight;$('aiEmpty').hidden=shown.length>0||!!pendingQuestion;
}
function syncStatus(s){
  connected=!!s.connected;active=connected&&Boolean(s.sharing);account=connected?s.account:'';switchMemory();
  document.dispatchEvent(new CustomEvent('jc-account',{detail:{connected,sharing:!!s.sharing,name:connected?'GitHub':''}}));
  $('aiAccount').textContent=connected?'GitHub токен сохранён':'Не подключён';
  $('aiLogin').textContent=connected?'Заменить токен':'Сохранить токен';$('aiLogin').hidden=false;$('aiModelRow').hidden=true;
  $('aiConsent').hidden=!connected||s.sharing;
  $('aiLogout').hidden=!connected;
  $('aiForget').hidden=true;
   $('aiModel').replaceChildren();
   if(active){const o=document.createElement('option');o.value=MODEL;o.textContent='Qwen3.5-4B (GitHub Actions)';$('aiModel').append(o);}
   $('aiModel').disabled=true;$('aiAsk').disabled=false;
   sayAccount(active?'Расширенный ИИ-тренер подключён.':connected?'Токен сохранён. Разреши отправку данных в GitHub Actions.':'Токен не нужен: встроенный тренер Stockfish работает без него.');syncChat();
}
async function refresh(){
  const t=getToken();
  let resolved={account:'',legacyKey:''};
  try{resolved=await resolveCoachAccount(t);}catch(e){syncStatus({connected:false,sharing:false,account:''});throw e;}
  migrateLegacyAccount(resolved.legacyKey,resolved.account,contextProvider?.().user);
  syncStatus({connected:!!resolved.account,sharing:consentGiven(resolved.account),account:resolved.account});
}
let busy=false;
export const coachBusy=()=>busy;
async function action(fn,settings=false){
 if(busy)return;busy=true;
 const controls=['aiLogin','aiConsent','aiLogout','aiForget','aiRefresh','aiAsk','aiClear','aiDeleteStudy','aiDeleteMemory','aiContinue','aiMakePlan','aiSummary','aiNotes','aiGoal','aiFocus','aiMinutes','aiPlan','aiShareHistory','aiShare','aiModel'];
 for(const id of controls)$(id).disabled=true;
 try{await fn();}catch(e){(settings?sayAccount:say)(e.message||'Ошибка подключения.');}
 finally{if(pendingQuestion){pendingQuestion='';showHistory();}busy=false;for(const id of controls)$(id).disabled=false;switchMemory();updateStudyFields();$('aiModel').disabled=!active||!$('aiModel').options.length;syncChat();}
}
export function initCoach(provider,options){
  contextProvider=provider;toolOptions=options;
  $('coachUnavailable').hidden=true;$('aiPanel').hidden=false;$('aiCancelLogin').hidden=true;
  $('aiLogin').onclick=()=>action(async()=>{const t=$('aiToken').value.trim();if(!tokenOk(t))throw Error('Неверный формат токена (github_pat_… или ghp_…).');const prev=getToken();if(!setToken(t))throw Error('Не удалось сохранить токен.');try{await refresh();$('aiToken').value='';}catch(e){setToken(prev);await refresh().catch(()=>{});throw e;}},true);
  $('aiConsent').onclick=()=>action(async()=>{
   if(!await confirmDialog({title:'Публичный GitHub Actions',message:'Вопросы, переданные данные и ответы могут быть доступны всем в публичных запусках GitHub. Не отправляй личные или конфиденциальные данные. Локальное удаление диалога не удаляет записи GitHub.',confirmText:'Понимаю, разрешить'}))return;
   if(!setConsent(true))throw Error('Не удалось сохранить разрешение');await refresh();
  },true);
  $('aiRefresh').onclick=()=>action(refresh,true);
  $('aiLogout').onclick=()=>action(async()=>{setToken('');setConsent(false);await refresh();},true);
 $('aiModel').onchange=()=>{if(account)try{localStorage.setItem('jc-coach-model:'+account,$('aiModel').value);}catch{}};
 $('aiClear').onclick=async()=>{const currentScope=scopeKey;if(busy||!currentScope)return;if(!await confirmDialog({title:'Очистить диалог?',message:'Удалить сохранённый диалог и краткую сводку? План и заметки останутся.',confirmText:'Очистить',danger:true}))return;if(busy||scopeKey!==currentScope)return;history=[];memory.summary='';memory.summaryPending=0;persist();updateStudyFields();showHistory();};
 $('aiDeleteStudy').onclick=async()=>{const currentScope=scopeKey;if(busy||!currentScope)return;if(!await confirmDialog({title:'Удалить память учёбы?',message:'Удалить диалог, мини-доски, сводку, план и заметки для текущего аккаунта и ника?',confirmText:'Удалить',danger:true}))return;if(busy||scopeKey!==currentScope)return;try{localStorage.removeItem(currentScope);switchMemory(true);}catch{say('Не удалось удалить память.');}};
 $('aiLocalMove').onclick=()=>{$('aiQuestion').value='Разбери текущий ход или позицию.';$('aiAsk').click();};
 $('aiLocalGame').onclick=()=>{$('aiQuestion').value='Разбери мою партию: главные ошибки.';$('aiAsk').click();};
 $('aiOlder').onclick=()=>{visibleMessages+=20;showHistory();};
 $('aiShare').onchange=()=>{if(!scopeKey||busy)return;memory.shareGames=$('aiShare').checked;persist();};
 $('aiShareHistory').onchange=()=>{if(!scopeKey||busy)return;memory.shareHistory=$('aiShareHistory').checked;persist();};
 $('aiContinue').onclick=()=>{if(busy||!scopeKey)return;$('aiQuestion').value='Продолжим обучение. На основе доступного плана, прошлых занятий и статистики предложи один следующий шаг. Если контекста недостаточно, уточни.';$('aiQuestion').focus();};
 $('aiMakePlan').onclick=()=>{if(busy||!scopeKey)return;$('aiQuestion').value='Составь индивидуальный план на неделю по моим целям, времени и доступной статистике. Используй проверенные учебные источники и существующие задачи Lichess; не создавай новые шахматные позиции.';$('aiQuestion').focus();};
 $('aiDeleteMemory').onclick=async()=>{const currentScope=scopeKey;if(busy||!currentScope)return;if(!await confirmDialog({title:'Очистить историю анализа?',message:'Удалить локальную историю проанализированных партий этого игрока?',confirmText:'Очистить',danger:true}))return;if(busy||scopeKey!==currentScope)return;try{localStorage.removeItem(key(contextProvider().user));say('История анализа очищена.');}catch{say('Не удалось очистить историю.');}};
  $('aiAsk').onclick=()=>action(async()=>{
   if(toolOptions?.onlineLocked?.())throw Error('Тренер недоступен во время онлайн-партии');
   switchMemory();const requestKey=scopeKey;
   const question=$('aiQuestion').value.trim();if(!ready()){localAsk(question);return;}
   if(!question||!requestKey||!active)return;
   $('aiQuestion').value='';pendingQuestion=question;showHistory();
   const ctx=contextProvider();
   const include=$('aiShare').checked&&!!toolOptions?.canAnalyze();
   const g=include&&ctx.game&&['1-0','0-1','1/2-1/2'].includes(ctx.game.result)&&Array.isArray(ctx.game.moves)&&ctx.game.moves.length?ctx.game:null;
   const gamePayload=g?{white:g.white,black:g.black,result:g.result,startFen:g.startFen,moves:g.moves,color:g.color}:null;
   const position=include&&typeof ctx.game?.position==='string'&&ctx.game.position.trim()?ctx.game.position.trim().slice(0,128):null;
   const stats=include?normalizeCoachStats({games:toolOptions?.trainingStats?.(ctx.user),puzzles:getPuzzleTraining(ctx.user)}):null;
   const profile={goal:memory.goal,focus:memory.focus,notes:memory.notes,summary:memory.shareHistory?memory.summary:''};
   const compact=shouldCompact(memory,history),previous=coachHistory(memory,history),memoryAllowed=memory.shareHistory;
   const sameProfile=()=>requestKey===memoryKey(account,contextProvider().user);
   const requestToken=getToken();
   const memoryUpdate=createMemoryUpdate(memory,()=>memoryAllowed&&$('aiShareHistory').checked&&sameProfile()&&getToken()===requestToken);
   $('aiCacheStatus').textContent='';
   const startedAt=Date.now();
   let stage='Отправляю запрос тренеру…';
   const fmtElapsed=()=>{const s=Math.max(0,Math.floor((Date.now()-startedAt)/1000));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');};
   const updateLiveStatus=()=>say(`${stage} (${fmtElapsed()} · обычно ~45–90 с)`);
   updateLiveStatus();
   const ticker=setInterval(updateLiveStatus,1000);
   let result;
   try{
    result=await askCoach({question,history:previous.map(m=>({role:m.role,content:m.content})),game:gamePayload,...(position?{position}:{}),profile,stats,memoryUpdate:compact&&memoryAllowed},{token:requestToken,onStatus:s=>{stage=s;updateLiveStatus();},isCancelled:()=>!!toolOptions?.onlineLocked?.()});
   }catch(e){
    if(!$('aiQuestion').value)$('aiQuestion').value=question;
    throw e;
   }finally{clearInterval(ticker);}
   if(toolOptions?.onlineLocked?.())throw Error('Ответ отменён: онлайн-партия');
   const answer=typeof result.answer==='string'?result.answer.trim():'';if(!answer)throw Error('Пустой ответ');
   if(getToken()!==requestToken)throw Error('Ответ отменён: токен изменился');
   const pair=[{role:'user',content:question},{role:'assistant',content:answer,parts:snapshotBoards(answer,g,result.boards)}];
  if(requestKey!==memoryKey(account,contextProvider().user)){const saved=loadMemory(localStorage,requestKey,Chess);const stored=saveMemory(localStorage,requestKey,{...saved,history:[...saved.history,...pair]},Chess);switchMemory();say(stored.saved?'Ответ сохранён в предыдущем профиле.':'Не удалось сохранить ответ предыдущего профиля.');return;}
  if(compact&&memoryAllowed&&!result.degraded&&result.memoryUpdate)memoryUpdate.execute(result.memoryUpdate);
  memory=memoryUpdate.finish(memory);pendingQuestion='';history.push(...pair);const saved=persist();$('aiSummary').value=memory.summary;showHistory();say(!saved?'Ответ получен, но сохранение не удалось.':result.degraded?'Ответ получен в безопасном режиме (только проверенные данные Stockfish).':'Ответ получен.');
 });
 for(const [id,k] of [['aiSummary','summary'],['aiNotes','notes'],['aiGoal','goal'],['aiFocus','focus'],['aiMinutes','minutes'],['aiPlan','plan']])$(id).onchange=()=>{if(!scopeKey||busy)return;memory[k]=k==='minutes'?Number($(id).value):$(id).value;persist();};
 document.addEventListener('jc-screen',e=>{if(['coach','account'].includes(e.detail)&&!busy){switchMemory();syncChat();}});
 document.addEventListener('jc-profile-user',()=>{if(!busy){switchMemory();syncChat();}});
 updateStudyFields();
 syncChat();action(refresh,true);
}