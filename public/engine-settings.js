import {ENGINE_MODE_KEY,STRONG_DIR,STRONG_SIZE_MB,normalizeMode,strongPlan,strongLabel,engineConfig,depthOptions,clampDepth} from './engine-modes.js';
import {confirmDialog} from './dialog.js';
import {serviceWorkerUrl} from './offline.js';

const CACHE_NAME='jc-stockfish-v19',COI_TRY='jc-coi-tried';
// null — выбор ещё не делали: на компьютере предложим полный движок, на телефоне остаётся лёгкий.
const read=()=>{try{const v=localStorage.getItem(ENGINE_MODE_KEY);return v===null?null:normalizeMode(v);}catch{return 'lite';}};
const write=m=>{try{localStorage.setItem(ENGINE_MODE_KEY,m);}catch{}};
const canIsolate=()=>!!globalThis.isSecureContext&&'serviceWorker' in navigator&&typeof HTMLIFrameElement==='function'&&'credentialless' in HTMLIFrameElement.prototype;

function environment(){
 const conn=navigator.connection||{};
 return {native:!!globalThis.JohanNative,coarse:!(globalThis.matchMedia?.('(pointer: fine)').matches&&globalThis.matchMedia?.('(min-width: 900px)').matches),saveData:!!conn.saveData,cellular:conn.type==='cellular',
  memoryGb:navigator.deviceMemory,cores:navigator.hardwareConcurrency,isolated:!!globalThis.crossOriginIsolated,canIsolate:canIsolate()};
}
async function strongAvailable(plan){
 try{const r=await fetch(new URL(STRONG_DIR+plan.file.replace('.js','.wasm'),location.href),{method:'HEAD'});return r.ok;}catch{return false;}
}
async function strongCached(plan){
 try{if(typeof caches==='undefined')return false;return !!(await (await caches.open(CACHE_NAME)).match(new URL(STRONG_DIR+plan.file.replace('.js','.wasm'),location.href).href));}catch{return false;}
}
async function enableIsolation(){
 try{
  const reg=await navigator.serviceWorker.register(serviceWorkerUrl({strong:true}));
  if(!reg)return false;
  await Promise.race([navigator.serviceWorker.ready,new Promise((_,no)=>setTimeout(no,5000))]);
  if(sessionStorage.getItem(COI_TRY))return false;
  sessionStorage.setItem(COI_TRY,'1');location.reload();return true;
 }catch{return false;}
}

// $ — getElementById; litePath — путь к лёгкому движку; apply({path,options,strong,mode}) переключает общий движок.
export function initEngineSettings({$,litePath,apply,onDepthList}){
 const sel=$('engineMode'),label=$('engineModeLabel'),note=$('engineModeNote'),depth=$('depth');
 let mode='lite',plan=null,offered=false;
 const fillDepth=()=>{
  const prev=depth.value;depth.textContent='';
  const list=depthOptions(mode);
  for(const o of list){const op=document.createElement('option');op.value=String(o.value);op.textContent=o.label;depth.append(op);}
  const want=clampDepth(mode,prev);depth.value=String(want);if(depth.value!==String(want))depth.value=String(list[Math.min(1,list.length-1)].value);
  onDepthList?.(mode);
 };
 let baseNote='';
 const setNote=text=>{baseNote=text;note.textContent=text;note.hidden=!text;};
 const activate=(next,notice)=>{
  mode=next;sel.value=next;write(next);
  const cfg=engineConfig(next,plan,litePath);
  fillDepth();apply({...cfg,mode:next});
  setNote(next==='strong'?strongLabel({...plan,threads:cfg.options.threads,hash:cfg.options.hash})+(notice?' · '+notice:''):'');
 };
 sel.addEventListener('change',async()=>{
  const want=normalizeMode(sel.value);
  if(want==='lite'||!plan?.eligible){activate('lite');return;}
  if(!await strongCached(plan)){
   const ok=await confirmDialog({title:'Сильный движок',message:'Загрузится полная сеть Stockfish 19 (~'+STRONG_SIZE_MB+' МБ). Это разово, дальше она хранится в браузере и работает без интернета.'+(plan.blockedDownload?'\n\nСейчас включена экономия трафика или мобильная сеть — лучше загружать по Wi-Fi.':''),confirmText:'Загрузить',cancelText:'Не сейчас'});
   if(!ok){sel.value=mode;return;}
  }
  write('strong');
  if(plan.wantsIsolation&&await enableIsolation())return;
  activate('strong');
 });
 (async()=>{
  plan=strongPlan(environment());
  if(!plan.eligible||!await strongAvailable(plan)){write('lite');return;}
  label.hidden=false;
  const saved=read();
  if(saved==='strong'){
   if(plan.wantsIsolation&&await enableIsolation())return;
   const notice=plan.wantsIsolation?'браузер не включил изоляцию страницы':'';
   activate('strong',notice);
  }
 })();
 // Первый разбор на компьютере: разово предлагаем полную сеть Stockfish 19 (без окна при запуске приложения).
 const offerStrong=async()=>{
  if(offered||read()!==null||!plan?.eligible||mode==='strong')return;
  offered=true;
  if(plan.blockedDownload&&!await strongCached(plan))return;
  if(!await strongAvailable(plan))return;
  const turnOn=async()=>{write('strong');if(plan.wantsIsolation&&await enableIsolation())return;activate('strong');};
  if(await strongCached(plan)){await turnOn();return;}
  const ok=await confirmDialog({title:'Полный движок для разбора',message:'Для точного разбора партий на компьютере нужна полная сеть Stockfish 19 (~'+STRONG_SIZE_MB+' МБ). Загрузится один раз и сохранится в браузере. Включить?',confirmText:'Включить',cancelText:'Оставить лёгкий'});
  if(!ok){write('lite');return;}
  await turnOn();
 };
 return {offerStrong,mode:()=>mode,progress:text=>{if(mode==='strong'){note.textContent=text;note.hidden=false;}},refreshNote:()=>{if(note.textContent!==baseNote){note.textContent=baseNote;note.hidden=!baseNote;}}};
}
