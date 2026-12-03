import test from 'node:test';
import assert from 'node:assert/strict';
import {askCoach,tokenOk,encodePayload,decodeAnswer,newRequestId,ANSWER_PREFIX,coachAccountKey,resolveCoachAccount} from '../public/coach-client.js';
const TOKEN='github_pat_'+'A'.repeat(30);
const b64=o=>ANSWER_PREFIX+Buffer.from(JSON.stringify(o)).toString('base64');
const res=(data,status=200)=>({ok:status<400,status,json:async()=>data});

test('tokenOk',()=>{assert.ok(tokenOk(TOKEN));assert.ok(tokenOk('ghp_'+'a'.repeat(30)));assert.ok(!tokenOk('abc'));assert.ok(!tokenOk(''));});
test('encodePayload round-trips unicode',()=>{
  const e=encodePayload({question:'Привет ♟'});assert.deepEqual(JSON.parse(Buffer.from(e,'base64').toString()),{question:'Привет ♟'});
  assert.throws(()=>encodePayload({q:'x'.repeat(70000)}));
});
test('decodeAnswer',()=>{assert.equal(decodeAnswer(b64({answer:'Привет'})).answer,'Привет');assert.equal(decodeAnswer('other'),null);});
test('askCoach full flow',async()=>{
  const id=newRequestId();const calls=[];let polls=0;
  const fetcher=async(url,init={})=>{
    calls.push((init.method||'GET')+' '+url.replace('https://api.github.com/repos/o/r',''));
    assert.equal(init.cache,'no-store');
    assert.equal(init.headers.authorization,'Bearer '+TOKEN);
    if(url.endsWith('/dispatches')){const body=JSON.parse(init.body);assert.equal(body.inputs.request_id,id);assert.equal(body.ref,'main');return res(null,204);}
    if(url.includes('/workflows/coach-runner.yml/runs'))return res({workflow_runs:[{id:1,display_title:'other'},{id:7,display_title:'coach '+id,html_url:'u'}]});
    if(url.endsWith('/actions/runs/7'))return res({status:++polls<2?'queued':'completed',conclusion:'success',html_url:'u'});
    if(url.endsWith('/runs/7/jobs'))return res({jobs:[{id:99}]});
    if(url.includes('/check-runs/99/annotations'))return res([{message:'noise'},{message:b64({request_id:id,ok:true,answer:'Ответ',boards:[{index:0,move:'e2e4',best:'d2d4'}]})}]);
    throw Error('unexpected '+url);
  };
  const st=[];const r=await askCoach({question:'q'},{token:TOKEN,fetcher,repo:'o/r',id,sleeper:async()=>{},onStatus:s=>st.push(s)});
  assert.equal(r.answer,'Ответ');assert.equal(r.degraded,false);assert.equal(r.boards.length,1);assert.ok(st.length>=3);assert.match(calls[0],/^POST .*dispatches$/);
});
test('askCoach errors and pre-dispatch cancellation',async()=>{
  await assert.rejects(askCoach({question:'q'},{token:'bad'}),/токен/);
  await assert.rejects(askCoach({question:'q'},{token:TOKEN,repo:'o/r',sleeper:async()=>{},fetcher:async()=>res({},401)}),/отклонил/);
  let dispatched=0;
  await assert.rejects(askCoach({question:'q'},{token:TOKEN,repo:'o/r',isCancelled:()=>true,fetcher:async()=>{dispatched++;return res(null,204);}}),/отменён/);
  assert.equal(dispatched,0);
  const id='abc123';
  const f=async url=>url.includes('/runs?')?res({workflow_runs:[{id:1,display_title:'coach '+id}]}):url.endsWith('/runs/1')?res({status:'completed',conclusion:'failure'}):url.endsWith('/jobs')?res({jobs:[{id:2}]}):url.includes('annotations')?res([{message:b64({request_id:id,ok:false,error:'boom'})}]):res(null,204);
  await assert.rejects(askCoach({question:'q'},{token:TOKEN,repo:'o/r',id,sleeper:async()=>{},fetcher:f}),/boom/);
});

test('token-scoped account key matches the existing local-memory format and isolates tokens',async()=>{
 const {webcrypto}=await import('node:crypto');
 const a=await coachAccountKey(TOKEN,webcrypto.subtle);
 assert.match(a,/^[a-f0-9]{64}$/);
 assert.equal(await coachAccountKey(' '+TOKEN+' ',webcrypto.subtle),a);
 assert.notEqual(await coachAccountKey('github_pat_'+'B'.repeat(30),webcrypto.subtle),a);
 assert.equal(await coachAccountKey('',webcrypto.subtle),'');
 assert.ok(!a.includes(TOKEN));
 const {memoryKey}=await import('../public/coach-memory.js');
 assert.ok(memoryKey(a,'Johan'));assert.notEqual(memoryKey(a,'Johan'),memoryKey(a,'Other'));
});

test('resolveCoachAccount uses stable GitHub user ID across PAT rotation, caches offline, and rejects 401',async()=>{
 const {webcrypto,createHash}=await import('node:crypto');
 const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
 const expected=createHash('sha256').update('github-user:12345').digest('hex');
 const r1=await resolveCoachAccount(TOKEN,{subtle:webcrypto.subtle,storage,fetcher:async(url,init)=>{assert.equal(url,'https://api.github.com/user');assert.equal(init.headers.authorization,'Bearer '+TOKEN);return res({id:12345,login:'u1'});}});
 assert.equal(r1.account,expected);
 // Rotated token for the same GitHub user resolves to the exact same account key
 const r2=await resolveCoachAccount('github_pat_'+'B'.repeat(30),{subtle:webcrypto.subtle,storage,fetcher:async()=>res({id:12345,login:'renamed'})});
 assert.equal(r2.account,expected);
 // Offline fallback uses cached mapping for first token
 const rOffline=await resolveCoachAccount(TOKEN,{subtle:webcrypto.subtle,storage,fetcher:async()=>{throw Error('offline');}});
 assert.equal(rOffline.account,expected);
 // 401 rejects invalid token
 await assert.rejects(resolveCoachAccount(TOKEN,{subtle:webcrypto.subtle,storage,fetcher:async()=>res({},401)}),/отклонил/);
 // 403 falls back gracefully without breaking token
 const r403=await resolveCoachAccount('github_pat_'+'C'.repeat(30),{subtle:webcrypto.subtle,storage,fetcher:async()=>res({},403)});
 assert.equal(r403.account,r403.legacyKey);
});

test('memory proposal travels only on an opted-in non-degraded successful workflow response',async()=>{
 const id='mem123',proposal={action:'replace',summary:'Нужно тренировать эндшпиль'};
 for(const [permission,conclusion,degraded,update,expected] of [[true,'success',false,proposal,proposal],[true,'success',true,proposal,null],[false,'success',false,proposal,null],[true,'failure',false,proposal,null],[true,'success',false,{...proposal,goal:'bad'},null]]){
   const f=async url=>url.includes('/runs?')?res({workflow_runs:[{id:1,display_title:'coach '+id}]}):url.endsWith('/runs/1')?res({status:'completed',conclusion}):url.endsWith('/jobs')?res({jobs:[{id:2}]}):url.includes('annotations')?res([{message:b64({request_id:id,ok:true,answer:'Ответ',...(degraded?{degraded:true}:{}),memoryUpdate:update})}]):res(null,204);
   const r=await askCoach({question:'q',memoryUpdate:permission},{token:TOKEN,repo:'o/r',id,sleeper:async()=>{},fetcher:f});
   assert.deepEqual(r.memoryUpdate,expected);
 }
});
