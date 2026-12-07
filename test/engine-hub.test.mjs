import test from 'node:test';
import assert from 'node:assert/strict';
import {EngineHub,ENGINE_PRIORITY,setEngineOnlineLock,liveSnapshot} from '../public/engine.js';

// Fake Stockfish: `go depth N` streams one iteration every 3 ms until N or `stop`.
function installWorker(){
 const original=globalThis.Worker,log={created:0,commands:[],workers:[]};
 globalThis.Worker=class{
  constructor(){log.created++;log.workers.push(this);this.closed=false;this.multi=1;this.timer=null;}
  send(data){queueMicrotask(()=>{if(!this.closed)this.onmessage?.({data});});}
  finish(){clearInterval(this.timer);this.timer=null;this.send('bestmove '+(this.best||'e2e4'));}
  postMessage(cmd){
   log.commands.push(cmd);
   if(cmd==='uci')this.send('uciok');
   else if(cmd==='isready')this.send('readyok');
   else if(cmd.startsWith('setoption name MultiPV value '))this.multi=Number(cmd.split(' ').pop());
   else if(cmd==='stop'){if(this.timer)this.finish();}
   else if(cmd.startsWith('go movetime'))setTimeout(()=>this.send('bestmove g1f3'),3);
   else if(cmd.startsWith('go depth')){
    const max=Number(cmd.split(' ')[2]);let d=0;
    this.timer=setInterval(()=>{
     d++;
     for(let r=1;r<=this.multi;r++)this.send(`info depth ${d} multipv ${r} score cp ${100-r*10+d} pv ${['e2e4','d2d4','c2c4'][r-1]} e7e5`);
     if(d>=max)this.finish();
    },3);
   }
  }
  terminate(){this.closed=true;clearInterval(this.timer);}
 };
 return {log,restore(){globalThis.Worker=original;}};
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));

test('liveSnapshot orders ranks and reports the top line depth',()=>{
 const m=new Map([[2,{multipv:2,depth:9,score:{kind:'cp',value:5},pv:['d2d4']}],[1,{multipv:1,depth:10,score:{kind:'cp',value:30},pv:['e2e4','e7e5']}]]);
 const s=liveSnapshot(m);
 assert.equal(s.depth,10);assert.deepEqual(s.lines.map(l=>l.move),['e2e4','d2d4']);
 assert.equal(liveSnapshot(new Map()),null);
});

test('hub reuses one worker for consecutive jobs',async()=>{
 const {log,restore}=installWorker();const hub=new EngineHub('fake');
 try{
  assert.equal(await hub.run(e=>e.choose('fen1',[],10),{priority:ENGINE_PRIORITY.hint}),'g1f3');
  assert.ok(hub.ready);
  assert.equal(await hub.run(e=>e.choose('fen2',[],10),{priority:ENGINE_PRIORITY.hint}),'g1f3');
  const r=await hub.run(e=>e.searchMulti('fen3',[],4,2));
  assert.equal(r.lines.length,2);
  assert.equal(log.created,1);
  assert.equal(log.commands.filter(c=>c==='uci').length,1);
 }finally{hub.reset();restore();}
});

test('higher-priority jobs run first; aborting a queued job rejects it without running',async()=>{
 const {restore}=installWorker();const hub=new EngineHub('fake'),order=[];
 try{
  const first=hub.run(async e=>{await e.search('f',[],3);order.push('a1');});
  const low=hub.run(async()=>{order.push('a2');});
  const hint=hub.run(async()=>{order.push('hint');},{priority:ENGINE_PRIORITY.hint});
  const ac=new AbortController();const dropped=hub.run(async()=>{order.push('dropped');},{signal:ac.signal});ac.abort();
  await assert.rejects(dropped,/остановлен/);
  await Promise.all([first,low,hint]);
  assert.deepEqual(order,['a1','hint','a2']);
 }finally{hub.reset();restore();}
});

test('aborting the running job sends stop and resolves early',async()=>{
 const {log,restore}=installWorker();const hub=new EngineHub('fake');
 try{
  const ac=new AbortController();
  const p=hub.run(e=>e.search('f',[],1000),{signal:ac.signal});
  await wait(30);ac.abort();
  const res=await p;
  assert.ok(res.depth<1000);assert.ok(log.commands.includes('stop'));
 }finally{hub.reset();restore();}
});

test('live analysis streams deepening lines, restarts on new position and yields to jobs',async()=>{
 const {log,restore}=installWorker();const hub=new EngineHub('fake');const seen=[];let done=null;
 try{
  hub.setLive({fen:'pos-a',multiPv:3,depth:1000,onUpdate:s=>seen.push(['a',s.depth,s.lines.length])});
  await wait(40);
  assert.ok(seen.length>2,'updates arrive');assert.ok(seen.at(-1)[1]>seen[0][1],'depth grows');assert.equal(seen.at(-1)[2],3);
  assert.ok(log.commands.includes('setoption name MultiPV value 3'));
  // A hint interrupts the live search, then live resumes on the same position.
  const before=seen.length;
  assert.equal(await hub.run(e=>e.choose('pos-a',[],10),{priority:ENGINE_PRIORITY.hint}),'g1f3');
  await wait(30);
  assert.ok(seen.length>before,'live resumed after the hint');
  // Switching position stops the old search; old position no longer reports.
  hub.setLive({fen:'pos-b',multiPv:1,depth:4,onUpdate:s=>seen.push(['b',s.depth,s.lines.length]),onDone:s=>{done=s;}});
  const mark=seen.length;
  await wait(60);
  assert.ok(seen.slice(mark).every(x=>x[0]==='b'));
  assert.equal(done?.depth,4);
  assert.ok(log.commands.includes('position fen pos-b'));
  assert.equal(log.created,1,'still a single worker');
  hub.setLive(null);
 }finally{hub.reset();restore();}
});

test('online lock kills the shared engine; hub recovers after unlock',async()=>{
 const {log,restore}=installWorker();const hub=new EngineHub('fake');let error=null;
 try{
  hub.setLive({fen:'x',multiPv:1,depth:1000,onUpdate(){},onError:e=>{error=e;}});
  await wait(20);
  setEngineOnlineLock(true);
  await wait(5);
  assert.ok(error,'live search reports the interruption');
  assert.ok(log.workers[0].closed);
  await assert.rejects(hub.run(e=>e.choose('x',[],5)),/недоступен/);
  setEngineOnlineLock(false);
  assert.equal(await hub.run(e=>e.choose('x',[],5)),'g1f3');
  assert.equal(log.created,2);
 }finally{setEngineOnlineLock(false);hub.reset();restore();}
});
