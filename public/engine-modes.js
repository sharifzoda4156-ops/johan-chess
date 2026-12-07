// "Сильный движок" для ПК: полная сеть Stockfish 18 (~113 МБ), по возможности в нескольких потоках.
// Чистые функции без обращения к браузеру — их проверяют unit-тесты.
export const ENGINE_MODE_KEY='jc-engine-mode-v1';
export const STRONG_DIR='./engine-strong/';
export const STRONG_SIZE_MB=113;
export const LITE_DEPTHS=[10,13,16];
export const STRONG_DEPTHS=[18,20,22];
export const LITE_LIVE_DEPTH=22,STRONG_LIVE_DEPTH=40;
export const normalizeMode=v=>v==='strong'?'strong':'lite';

// env: {native, coarse, saveData, cellular, memoryGb, cores, isolated, canIsolate}
export function strongPlan(env={}){
 const cores=Math.max(1,Math.floor(Number(env.cores))||1);
 const memory=Number(env.memoryGb)||0; // 0 = браузер не сообщает
 let reason='';
 if(env.native)reason='В приложении для Android доступен только лёгкий движок.';
 else if(env.coarse)reason='Сильный движок рассчитан на компьютер: на телефоне остаётся лёгкий.';
 else if(memory&&memory<4)reason='Для сильного движка нужно минимум 4 ГБ памяти.';
 if(reason)return {eligible:false,reason};
 const multi=!!env.isolated&&cores>=3;
 const threads=multi?Math.min(cores-1,8):1;
 const hash=multi&&(!memory||memory>=8)?512:256;
 // Без изоляции страницы многопоточный движок не запустится: при canIsolate включим её сами.
 const wantsIsolation=!env.isolated&&!!env.canIsolate&&cores>=3;
 return {eligible:true,kind:multi?'multi':'single',file:multi?'stockfish-18.js':'stockfish-18-single.js',threads,hash,wantsIsolation,
  blockedDownload:!!env.saveData||!!env.cellular};
}

export function strongLabel(plan){
 if(!plan?.eligible)return '';
 return 'Stockfish 18 · полная сеть · '+(plan.threads>1?plan.threads+' потока':'1 поток')+' · Hash '+plan.hash+' МБ';
}

// Параметры для Engine/EngineHub: путь к скрипту и опции UCI.
export function engineConfig(mode,plan,litePath){
 if(normalizeMode(mode)==='strong'&&plan?.eligible)return {path:STRONG_DIR+plan.file,options:{threads:plan.threads,hash:plan.hash},strong:true};
 return {path:litePath,options:{threads:1,hash:32},strong:false};
}

export function depthOptions(mode){
 const strong=normalizeMode(mode)==='strong';
 return strong?STRONG_DEPTHS.map(d=>({value:d,label:d+(d===18?' · сильно':d===20?' · глубоко':' · максимум')})):
  [{value:10,label:'10 · быстро'},{value:13,label:'13 · стандарт'},{value:16,label:'16 · подробно'}];
}
// Глубина из выбранного режима: при смене режима берём ближайшую допустимую.
export function clampDepth(mode,depth){
 const list=normalizeMode(mode)==='strong'?STRONG_DEPTHS:LITE_DEPTHS,d=Number(depth);
 if(list.includes(d))return d;
 return normalizeMode(mode)==='strong'?(d>=16?18:18):13;
}
