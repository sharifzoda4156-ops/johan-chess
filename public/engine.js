import {parseInfo,parseMultiInfo} from './metrics.js';
const running=new Set();let onlineBlocked=false;
const WASM_CACHE_NAME='jc-stockfish-v18';

export function setEngineOnlineLock(value){onlineBlocked=!!value;if(onlineBlocked)for(const engine of [...running])engine.close();}

export function formatEngineProgress(p){
 if(!p||typeof p!=='object')return 'Запускаю Stockfish…';
 if(p.fallback==='asm')return 'Запускаю Stockfish (режим совместимости)…';
 if(p.cached)return 'Запускаю Stockfish…';
 if(Number(p.percent)>=100)return 'Компилирую Stockfish…';
 const pct=Math.max(0,Math.min(99,Math.round(Number(p.percent)||0)));
 const loadedMb=(Number(p.loaded)||0)/1048576;
 const totalMb=Math.max(loadedMb,(Number(p.total)||0)/1048576);
 return totalMb>0
  ?`Загружаю Stockfish · ${pct}% (${loadedMb.toFixed(1)} / ${totalMb.toFixed(1)} МБ)…`
  :`Загружаю Stockfish · ${pct}%…`;
}

function resolveWorkerUrl(path){
 if(typeof location!=='object'||!location?.href||typeof path!=='string'||!/\.js(?:[?#].*)?$/i.test(path))return path;
 try{
  const jsUrl=new URL(path,location.href).href;
  const wasmUrl=jsUrl.replace(/\.js(?:[?#].*)?$/i,'.wasm');
  const isPages=typeof document==='object'&&document?.documentElement?.dataset?.hosting==='pages';
  const asmUrl=isPages?new URL('./engine/stockfish-18-asm.js',location.href).href:'';
  const loaderUrl=new URL('./engine-worker.js',import.meta.url).href;
  return `${loaderUrl}#${encodeURIComponent(wasmUrl)},${encodeURIComponent(jsUrl)},${encodeURIComponent(asmUrl)}`;
 }catch{return path;}
}

let warmed=false;
export function warmEngineCache(path){
 if(warmed||onlineBlocked||typeof caches==='undefined'||typeof location!=='object'||typeof fetch!=='function')return;
 if(globalThis.JohanNative)return;
 if(globalThis.navigator?.connection?.saveData)return;
 warmed=true;
 try{
  const wasmUrl=new URL(path,location.href).href.replace(/\.js(?:[?#].*)?$/i,'.wasm');
  caches.open(WASM_CACHE_NAME).then(async cache=>{
   if(onlineBlocked||await cache.match(wasmUrl))return;
   const res=await fetch(wasmUrl,{credentials:'same-origin'});
   if(res.ok&&!onlineBlocked)await cache.put(wasmUrl,res);
  }).catch(()=>{});
 }catch{}
}

export class Engine{
 constructor(path,{onProgress,threads=1,hash=32}={}){
  if(onlineBlocked)throw Error('Stockfish недоступен во время онлайн-партии');
  this.closed=false;this.multiPv=1;this.threads=Math.max(1,Math.floor(threads)||1);this.hash=Math.max(16,Math.floor(hash)||32);this.bootError=null;this.onProgress=typeof onProgress==='function'?onProgress:null;
  this.worker=new Worker(resolveWorkerUrl(path));
  running.add(this);this.waiter=null;
  this.worker.onmessage=e=>{
   const payload=e?.data;
   if(payload&&typeof payload==='object'){
    if(payload.__jcError){
     const err=Error(String(payload.__jcError));
     this.bootError=err;
     this.waiter?.fail(err);
     return;
    }
    if(payload.__jcProgress){
     this.waiter?.touch?.();
     try{this.onProgress?.(payload.__jcProgress);}catch{}
     return;
    }
    return;
   }
   for(const l of String(payload).split('\n'))this.waiter?.line(l.trim());
  };
  this.worker.onerror=e=>{
   const err=Error(e?.message||'Ошибка запуска Stockfish');
   this.bootError=err;
   this.waiter?.fail(err);
  };
 }
 wait(command,predicate,ms=45000,onInfo=()=>{}){
  if(this.closed||onlineBlocked)throw Error('Stockfish отключён');
  if(this.bootError)return Promise.reject(this.bootError);
  if(this.waiter)throw Error('Stockfish занят');
  return new Promise((resolve,reject)=>{
   let timer;
   const arm=()=>{clearTimeout(timer);timer=setTimeout(()=>end(Error('Stockfish не ответил')),ms);};
   const end=(err,val)=>{clearTimeout(timer);this.waiter=null;err?reject(err):resolve(val);};
   this.waiter={line:l=>{onInfo(l);if(predicate(l))end(null,l);},fail:e=>end(e),touch:arm};
   arm();
   try{this.worker.postMessage(command);}catch(e){end(e);}
  });
 }
 async init(onProgress){
  if(typeof onProgress==='function')this.onProgress=onProgress;
  await this.wait('uci',l=>l==='uciok',60000);
  if(this.threads>1)this.worker.postMessage('setoption name Threads value '+this.threads);
  this.worker.postMessage('setoption name Hash value '+this.hash);
  this.worker.postMessage('setoption name MultiPV value 1');
  this.multiPv=1;
  await this.wait('isready',l=>l==='readyok');
 }
 async setSkill(level){if(!Number.isInteger(level)||level<0||level>20)throw Error('Некорректная сложность');this.worker.postMessage('setoption name UCI_LimitStrength value false');this.worker.postMessage('setoption name Skill Level value '+level);await this.wait('isready',l=>l==='readyok');}
 async setStrength(st){this.worker.postMessage('setoption name UCI_LimitStrength value '+(st.limit?'true':'false'));if(st.limit)this.worker.postMessage('setoption name UCI_Elo value '+st.uciElo);else this.worker.postMessage('setoption name Skill Level value '+st.skill);await this.wait('isready',l=>l==='readyok');}
 async setMultiPv(count){const n=Math.max(1,Math.min(5,Number(count)||1));if(this.multiPv===n)return;this.worker.postMessage('setoption name MultiPV value '+n);this.multiPv=n;await this.wait('isready',l=>l==='readyok');}
 async choose(fen,moves,milliseconds,depth){await this.setMultiPv(1);this.worker.postMessage('position fen '+fen+(moves.length?' moves '+moves.join(' '):''));const line=await this.wait('go '+(depth?'depth '+depth+' ':'')+'movetime '+Math.max(1,Math.floor(milliseconds)),l=>l.startsWith('bestmove '),30000);return line.split(/\s+/)[1];}
 async search(fen,moves,depth,only){await this.setMultiPv(1);let info=null;this.worker.postMessage('position fen '+fen+(moves.length?' moves '+moves.join(' '):''));const line=await this.wait('go depth '+depth+(only?' searchmoves '+only:''),l=>l.startsWith('bestmove '),120000,l=>{const x=parseInfo(l);if(x&&(!info||x.depth>=info.depth))info=x;});if(!info)throw Error('Нет оценки движка: '+line);return {...info,best:line.split(/\s+/)[1]};}
 async searchMulti(fen,moves,depth,count=2){
  await this.setMultiPv(count);
  const byRank=new Map();
  this.worker.postMessage('position fen '+fen+(moves.length?' moves '+moves.join(' '):''));
  const line=await this.wait('go depth '+depth,l=>l.startsWith('bestmove '),120000,l=>{
   const x=parseMultiInfo(l);
   if(!x)return;
   const prev=byRank.get(x.multipv);
   if(!prev||x.depth>=prev.depth)byRank.set(x.multipv,x);
  });
  const lines=[...byRank.entries()].sort((a,b)=>a[0]-b[0]).map(([,v])=>({move:v.pv[0]||'',score:v.score,depth:v.depth,pv:v.pv}));
  if(!lines.length)throw Error('Нет оценки движка: '+line);
  const top=lines[0];
  return {...top,best:line.split(/\s+/)[1]||top.move,lines};
 }
 stopSearch(){if(this.closed||!this.waiter)return;try{this.worker.postMessage('stop');}catch{}}
 close(){if(this.closed)return;this.closed=true;running.delete(this);this.waiter?.fail(Error('Анализ остановлен'));this.worker.terminate();}
}


// One long-lived Stockfish shared by review analysis, hints and live analysis.
// Jobs run one at a time, highest priority first; the background live search
// (lowest priority, `go depth`) is interrupted with `stop` whenever a job arrives
// and resumes afterwards. A failed or online-locked engine is dropped and
// re-created on the next request.
export const ENGINE_PRIORITY=Object.freeze({live:0,analysis:1,hint:2});
const abortError=()=>Object.assign(Error('Анализ остановлен'),{name:'AbortError'});
// Newest line per MultiPV rank, best first; depth is the depth of the top line.
export function liveSnapshot(byRank){
 const lines=[...byRank.values()].sort((a,b)=>a.multipv-b.multipv);
 return lines.length?{depth:lines[0].depth,lines:lines.map(l=>({move:l.pv[0]||'',score:l.score,depth:l.depth,pv:l.pv}))}:null;
}
export class EngineHub{
 constructor(path,{create,liveDelay=0,engineOptions={}}={}){
  this.path=path;this.engineOptions=engineOptions;this.create=create||((p,o)=>new Engine(p,o));this.liveDelay=liveDelay;
  this.engine=null;this.booting=null;this.queue=[];this.active=null;this.live=null;this.liveTimer=null;this.progress=new Set();
 }
 get ready(){return !!this.engine&&!this.engine.closed&&!this.engine.bootError&&!this.booting;}
 onProgress(fn){this.progress.add(fn);return ()=>this.progress.delete(fn);}
 // Смена движка (лёгкий/сильный): текущий экземпляр закрывается, следующий запрос создаст новый.
 configure(path,engineOptions={}){if(this.path===path&&JSON.stringify(this.engineOptions)===JSON.stringify(engineOptions))return false;this.path=path;this.engineOptions=engineOptions;this.reset();return true;}
 ensure(){
  if(this.ready)return Promise.resolve(this.engine);
  if(this.engine&&!this.booting)this.reset();
  if(!this.booting){
   const engine=this.create(this.path,{...this.engineOptions,onProgress:p=>{for(const fn of this.progress){try{fn(p);}catch{}}}});
   this.engine=engine;
   this.booting=engine.init().then(()=>engine,err=>{this.drop(engine);throw err;}).finally(()=>{this.booting=null;});
  }
  return this.booting;
 }
 drop(engine){if(this.engine===engine)this.engine=null;try{engine.close();}catch{}}
 reset(){const e=this.engine;this.engine=null;this.booting=null;if(e)try{e.close();}catch{}}
 run(task,{priority=ENGINE_PRIORITY.analysis,signal}={}){
  return new Promise((resolve,reject)=>{
   if(signal?.aborted){reject(abortError());return;}
   const job={task,priority,signal,resolve,reject};
   job.onAbort=()=>{
    const i=this.queue.indexOf(job);
    if(i>=0){this.queue.splice(i,1);reject(abortError());}
    else if(this.active===job)this.engine?.stopSearch();
   };
   signal?.addEventListener?.('abort',job.onAbort,{once:true});
   let at=this.queue.findIndex(j=>j.priority<priority);if(at<0)at=this.queue.length;
   this.queue.splice(at,0,job);
   if(this.active?.live){this.active.preempted=true;this.engine?.stopSearch();}
   this.pump();
  });
 }
 // spec: {fen, multiPv, depth, onUpdate(snapshot), onDone(snapshot), onError(err)} or null to stop.
 setLive(spec){
  const prev=this.live;
  this.live=spec||null;
  if(prev&&prev!==spec&&this.active===prev)this.engine?.stopSearch();
  this.pump();
 }
 newGame(){if(this.engine&&!this.booting)this.run(async e=>{e.worker.postMessage('ucinewgame');await e.wait('isready',l=>l==='readyok');},{priority:ENGINE_PRIORITY.hint}).catch(()=>{});}
 pump(){
  if(this.active)return;
  const job=this.queue.shift();
  if(job){this.exec(job);return;}
  const spec=this.live;
  if(!spec||spec.done||spec.failed||this.liveTimer)return;
  this.liveTimer=setTimeout(()=>{this.liveTimer=null;if(!this.active&&!this.queue.length&&this.live===spec)this.exec(spec);else this.pump();},this.liveDelay);
 }
 async exec(job){
  const isLive=job===this.live;
  this.active=job;
  if(isLive){job.live=true;job.preempted=false;}
  let engine=null;
  try{
   engine=await this.ensure();
   if(isLive)await this.searchLive(engine,job);
   else{
    if(job.signal?.aborted)throw abortError();
    job.resolve(await job.task(engine,job.signal));
   }
  }catch(err){
   if(engine&&(engine.closed||engine.bootError||/не ответил|занят/.test(err?.message||'')))this.drop(engine);
   if(isLive){if(this.live===job&&!job.preempted){job.failed=true;try{job.onError?.(err);}catch{}}}
   else job.reject(err);
  }finally{
   if(!isLive)job.signal?.removeEventListener?.('abort',job.onAbort);
   this.active=null;
   this.pump();
  }
 }
 async searchLive(engine,spec){
  const count=Math.max(1,Math.min(5,Number(spec.multiPv)||1));
  const stale=()=>this.live!==spec||spec.preempted;
  await engine.setMultiPv(count);
  if(stale())return;
  const byRank=new Map();let last=null;
  engine.worker.postMessage('position fen '+spec.fen);
  await engine.wait('go depth '+Math.max(1,Number(spec.depth)||20),l=>l.startsWith('bestmove '),600000,l=>{
   const x=parseMultiInfo(l);
   if(!x||x.multipv>count)return;
   byRank.set(x.multipv,x);
   const snap=liveSnapshot(byRank);
   // Emit once per finished iteration (last rank arrived) or when the top line changes.
   if(!snap||(last&&x.multipv!==count&&snap.depth===last.depth&&snap.lines[0].move===last.lines[0].move))return;
   last=snap;
   if(!stale())try{spec.onUpdate?.(snap);}catch{}
  });
  if(!stale()){spec.done=true;try{spec.onDone?.(last);}catch{}}
 }
}
