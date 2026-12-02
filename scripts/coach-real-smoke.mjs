// Synthetic smoke only. Proxy records real model traffic; it never supplies fabricated model responses.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {Chess} from 'chess.js';
import assert from 'node:assert/strict';

const upstream=process.env.SMOKE_LLAMA_URL||'http://127.0.0.1:8080';
const dir='out/smoke';
await mkdir(dir,{recursive:true});
const trace=[];
const report={fixture:'synthetic-fools-mate',passed:false,checks:{},error:null};
const payload={
 question:'Для завершённой партии сначала вызови stockfish_move с ply=2 (до третьего полухода). Затем вызови memory_update с учебной сводкой. В итоговом ответе покажи проверенный вариант через [[pv:2]]. Не записывай SAN вручную.',
 game:{result:'0-1',moves:['f3','e5','g4','Qh4#'],color:'w'},
 profile:{goal:'Улучшить развитие фигур',summary:'Тренируем безопасность короля.'},
 history:[{role:'user',content:'Я хочу улучшить развитие фигур.'},{role:'assistant',content:'Начнём с безопасности короля.'}],
 memoryUpdate:true
};
const server=createServer(async(req,res)=>{
 try{
  assert.equal(req.url,'/v1/chat/completions');
  assert.equal(req.method,'POST');
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=JSON.parse(raw);
  const r=await fetch(upstream+req.url,{method:'POST',headers:{'content-type':'application/json'},body:raw,signal:AbortSignal.timeout(180000)});
  const response=await r.text();
  trace.push({request:body,status:r.status,response});
  res.writeHead(r.status,{'content-type':'application/json'});res.end(response);
 }catch(e){trace.push({proxyError:String(e)});res.writeHead(502);res.end(JSON.stringify({error:String(e)}));}
});
let child;
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const out=dir+'/answer.json';
 const env={...process.env,COACH_PAYLOAD_B64:Buffer.from(JSON.stringify(payload)).toString('base64'),COACH_REQUEST_ID:'smoke-synthetic',COACH_OUT:out,LLAMA_URL:'http://127.0.0.1:'+server.address().port};
 child=spawn(process.execPath,['scripts/coach-runner.mjs'],{env,stdio:['ignore','pipe','pipe']});
 let log='';child.stdout.on('data',d=>{log+=d;});child.stderr.on('data',d=>{log+=d;});
 const timer=setTimeout(()=>child.kill('SIGKILL'),12*60*1000);
 let code;try{code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});}finally{clearTimeout(timer);}
 await writeFile(dir+'/runner.log',log);
 report.exitCode=code;
 let saved=null;try{saved=JSON.parse(await readFile(out,'utf8'));}catch{}
 const calls=trace.flatMap(t=>{try{return JSON.parse(t.response).choices?.[0]?.message?.tool_calls||[];}catch{return [];}});
 report.toolCalls=calls.map(c=>({id:c.id,name:c.function?.name,arguments:c.function?.arguments}));
 const messages=trace.flatMap(t=>t.request?.messages||[]);
 function successfulResult(name){
  for(const call of calls.filter(c=>c.function?.name===name)){
   for(const msg of messages.filter(m=>m.role==='tool'&&m.tool_call_id===call.id)){
    try{const obj=JSON.parse(msg.content);if(obj.ok)return obj.data;}catch{}
   }
  }
  return null;
 }
 const pv=successfulResult('stockfish_move');
 const memory=successfulResult('memory_update');
 report.checks.stockfishTool=!!pv&&pv.ply===2&&Array.isArray(pv.pvSan)&&pv.pvSan.length>0;
 report.checks.memoryTool=memory?.staged===true;
 report.checks.runnerSuccess=code===0&&saved?.ok===true;
 let expected='';
 if(report.checks.stockfishTool){
  const chess=new Chess();for(const san of payload.game.moves.slice(0,2))chess.move(san,{strict:true});
  assert.equal(pv.fen,chess.fen());
  assert.equal(pv.bestSan,pv.pvSan[0]);
  const moves=pv.pvSan.map((san,i)=>{
   const fields=chess.fen().split(' ');const move=chess.move(san,{strict:true});
   assert.equal(move.san,san);
   return (fields[1]==='w'?fields[5]+'. ':i===0?fields[5]+'... ':'')+move.san;
  });
  expected=moves.join(' ');
 }
 report.checks.legalRenderedPV=!!expected&&typeof saved?.answer==='string'&&saved.answer.includes(expected)&&!saved.answer.includes('[[pv:');
 report.modelAnswerVerified=report.checks.runnerSuccess&&saved?.degraded!==true;
 report.usedFallback=saved?.degraded===true;
 report.memoryReturned=!!saved?.memoryUpdate;
 // Never count fallback as a successful model explanation. A safe degraded
 // response is a successful delivery test, not a model-quality pass.
 report.checks.fallbackMemorySafety=!report.usedFallback||(!saved.memoryUpdate&&saved.answer.includes('ДО этого хода'));
 report.passed=Object.values(report.checks).every(Boolean);
 if(!report.passed)throw Error('Real-model smoke failed: '+JSON.stringify(report.checks));
}catch(e){report.error=String(e?.message||e);process.exitCode=1;}
finally{
 if(child&&child.exitCode===null)child.kill('SIGKILL');
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 await writeFile(dir+'/trace.json',JSON.stringify(trace,null,2));
 await writeFile(dir+'/report.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
}
