import test from 'node:test';
import assert from 'node:assert/strict';
import {strongPlan,engineConfig,depthOptions,clampDepth,normalizeMode,strongLabel,STRONG_DIR} from '../public/engine-modes.js';
import {EngineHub} from '../public/engine.js';

const pc={cores:8,memoryGb:8,isolated:true};
test('на телефоне и в Android сильный движок недоступен',()=>{
 assert.equal(strongPlan({...pc,coarse:true}).eligible,false);
 assert.equal(strongPlan({...pc,native:true}).eligible,false);
 assert.equal(strongPlan({...pc,memoryGb:2}).eligible,false);
});
test('ПК с изоляцией страницы получает многопоточный движок, без неё — один поток',()=>{
 const multi=strongPlan(pc);
 assert.deepEqual([multi.kind,multi.file,multi.threads,multi.hash],['multi','stockfish-18.js',7,512]);
 const single=strongPlan({...pc,isolated:false,canIsolate:false});
 assert.deepEqual([single.kind,single.file,single.threads,single.wantsIsolation],['single','stockfish-18-single.js',1,false]);
 assert.equal(strongPlan({...pc,isolated:false,canIsolate:true}).wantsIsolation,true);
 assert.equal(strongPlan({cores:2,isolated:true}).kind,'single');
 assert.equal(strongPlan({cores:64,isolated:true,memoryGb:4}).threads,8);
 assert.equal(strongPlan({cores:64,isolated:true,memoryGb:4}).hash,256);
});
test('экономия трафика и мобильная сеть требуют подтверждения загрузки',()=>{
 assert.equal(strongPlan({...pc,saveData:true}).blockedDownload,true);
 assert.equal(strongPlan(pc).blockedDownload,false);
});
test('конфигурация: по умолчанию лёгкий движок, сильный только если доступен',()=>{
 const lite=engineConfig('lite',strongPlan(pc),'./engine/l.js');
 assert.deepEqual([lite.path,lite.strong,lite.options.threads,lite.options.hash],['./engine/l.js',false,1,32]);
 const strong=engineConfig('strong',strongPlan(pc),'./engine/l.js');
 assert.deepEqual([strong.path,strong.strong],[STRONG_DIR+'stockfish-18.js',true]);
 assert.equal(engineConfig('strong',strongPlan({...pc,coarse:true}),'./engine/l.js').strong,false);
 assert.equal(normalizeMode('что-то'),'lite');
 assert.match(strongLabel(strongPlan(pc)),/7 потока.*512/);
});
test('глубины: 10/13/16 для лёгкого, 18/20/22 для сильного',()=>{
 assert.deepEqual(depthOptions('lite').map(o=>o.value),[10,13,16]);
 assert.deepEqual(depthOptions('strong').map(o=>o.value),[18,20,22]);
 assert.equal(clampDepth('strong',13),18);assert.equal(clampDepth('strong',20),20);
 assert.equal(clampDepth('lite',22),13);assert.equal(clampDepth('lite',10),10);
});
test('EngineHub.configure пересоздаёт движок только при смене настроек',()=>{
 const made=[];
 const hub=new EngineHub('a.js',{create:(p,o)=>{const e={p,o,closed:false,init:async()=>{},close(){this.closed=true;}};made.push(e);return e;}});
 assert.equal(hub.configure('a.js',{}),false);
 return hub.ensure().then(()=>{
  assert.equal(hub.configure('b.js',{threads:4,hash:256}),true);
  assert.equal(made[0].closed,true);
  return hub.ensure();
 }).then(()=>{assert.deepEqual([made[1].p,made[1].o.threads,made[1].o.hash],['b.js',4,256]);});
});
