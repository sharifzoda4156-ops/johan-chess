import test from 'node:test';
import assert from 'node:assert/strict';
import {generateGuestId,normalizeGuest,getGuestIdentitySync,loadGuestIdentity,setGuestName} from '../public/guest-id.js';
import {encodeQrMatrix,qrToSvg} from '../public/qr-svg.js';
import {encodeRemainingLength,decodeRemainingLength,buildConnectPacket,buildSubscribePacket,buildPublishPacket,parsePackets,connectMqttWs} from '../public/mqtt-ws.js';
import {generateRoomId,normalizeRoomControl,buildFriendInviteUrl,parseFriendInvite,createFriendTransport} from '../public/friend-core.js';
import {normalizeScreen,parentTab} from '../public/navigation.js';

function memoryStorage(){
 const map=new Map();
 return {
  getItem:k=>map.has(k)?map.get(k):null,
  setItem:(k,v)=>{map.set(k,String(v));},
  removeItem:k=>{map.delete(k);},
 };
}

function memoryIdb(){
 const store=new Map();
 return {
  open(){
   const req={onupgradeneeded:null,onsuccess:null,onerror:null,result:null};
   queueMicrotask(()=>{
    const db={
     objectStoreNames:{contains:()=>true},
     createObjectStore(){},
     close(){},
     transaction(){
      const tx={
       oncomplete:null,onerror:null,
       objectStore(){
        return {
         get(k){
          const r={onsuccess:null,onerror:null,result:store.get(k)};
          queueMicrotask(()=>r.onsuccess?.());
          return r;
         },
         put(v,k){
          store.set(k,v);
          queueMicrotask(()=>tx.oncomplete?.());
         }
        };
       }
      };
      return tx;
     }
    };
    req.result=db;
    req.onupgradeneeded?.();
    req.onsuccess?.();
   });
   return req;
  }
 };
}

test('guest-id generates valid identity, persists, recovers from IndexedDB, and updates name',async()=>{
 const g=generateGuestId();
 assert.match(g.id,/^[a-f0-9]{32}$/);
 assert.match(g.code,/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
 assert.equal(g.name,'Гость-'+g.code);
 assert.equal(normalizeGuest(null),null);
 assert.equal(normalizeGuest({id:'bad',code:'1234'}),null);

 const storage=memoryStorage();
 const idb=memoryIdb();
 const first=await loadGuestIdentity({storage,idb});
 assert.match(first.code,/^[A-Z0-9]{4}$/);
 const updated=setGuestName('  Алишер   К.  ',{storage,idb});
 assert.equal(updated.id,first.id);
 assert.equal(updated.name,'Алишер К.');

 // Clear localStorage and verify IndexedDB restores exact same guest identity + name
 const freshStorage=memoryStorage();
 await new Promise(r=>setTimeout(r,10));
 const restored=await loadGuestIdentity({storage:freshStorage,idb});
 assert.equal(restored.id,first.id);
 assert.equal(restored.code,first.code);
 assert.equal(restored.name,'Алишер К.');

 const fallbackName=setGuestName('   ',{storage:freshStorage,idb});
 assert.equal(fallbackName.name,'Гость-'+first.code);
 const sync=getGuestIdentitySync(freshStorage);
 assert.equal(sync.id,first.id);
});

test('qr-svg encodes valid ISO QR matrices and crisp SVG for invite URLs',()=>{
 const short=encodeQrMatrix('HELLO');
 assert.equal(short.version,1);
 assert.equal(short.size,21);
 // Top-left 7x7 finder outer border must be dark (1)
 for(let i=0;i<7;i++){
  assert.equal(short.matrix[0][i],1);
  assert.equal(short.matrix[6][i],1);
  assert.equal(short.matrix[i][0],1);
  assert.equal(short.matrix[i][6],1);
 }
 // Dark module at (size-8, 8)
 assert.equal(short.matrix[short.size-8][8],1);

 const invite='https://sharifzoda4156-ops.github.io/johan-chess/?friend=AbCd1234EfGh&tc=10%2B0&hc=w';
 const svg=qrToSvg(invite);
 assert.match(svg,/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/);
 assert.ok(svg.includes('<path d="M'));
 assert.throws(()=>encodeQrMatrix('x'.repeat(500)),/слишком длинный/);
});

test('mqtt-ws encodes/decodes packets including multi-byte lengths and split chunks',()=>{
 for(const len of [0,1,127,128,16383,16384,200000]){
  const enc=encodeRemainingLength(len);
  const dec=decodeRemainingLength(new Uint8Array(enc),0);
  assert.equal(dec.length,len);
  assert.equal(dec.next,enc.length);
 }
 const conn=buildConnectPacket('jc_test_1',40);
 assert.equal(conn[0],0x10);
 const sub=buildSubscribePacket(7,'jc/f/v1/testroom');
 assert.equal(sub[0],0x82);

 const pub=buildPublishPacket('jc/f/v1/room1',JSON.stringify({t:'move',uci:'e2e4'}));
 const connack=new Uint8Array([0x20,0x02,0x00,0x00]);
 const combined=new Uint8Array(connack.length+pub.length);
 combined.set(connack,0);combined.set(pub,connack.length);

 // Split mid-packet to test streaming reassembly
 const firstHalf=parsePackets(combined.subarray(0,connack.length+5));
 assert.equal(firstHalf.packets.length,1);
 assert.equal(firstHalf.packets[0].type,'connack');
 const rem=new Uint8Array(firstHalf.rest.length+(combined.length-(connack.length+5)));
 rem.set(firstHalf.rest,0);
 rem.set(combined.subarray(connack.length+5),firstHalf.rest.length);
 const secondHalf=parsePackets(rem);
 assert.equal(secondHalf.packets.length,1);
 assert.equal(secondHalf.packets[0].type,'publish');
 assert.equal(secondHalf.packets[0].topic,'jc/f/v1/room1');
 assert.deepEqual(JSON.parse(secondHalf.packets[0].text),{t:'move',uci:'e2e4'});
});

// In-memory MQTT broker mock for failover and 2-peer room transport tests
function createMockBrokerHub(failingUrls=new Set()){
 const topics=new Map(); // topic -> Set<sock>
 class MockWebSocket{
  constructor(url){
   this.url=url;
   this.readyState=0;
   this.binaryType='arraybuffer';
   queueMicrotask(()=>{
    if(failingUrls.has(url)){
     this.readyState=3;
     this.onerror?.();
     this.onclose?.();
     return;
    }
    this.readyState=1;
    this.onopen?.();
   });
  }
  send(data){
   const buf=new Uint8Array(data);
   const type=buf[0]>>4;
   if(type===1){ // CONNECT -> CONNACK 0
    queueMicrotask(()=>this.onmessage?.({data:new Uint8Array([0x20,0x02,0x00,0x00])}));
   }else if(type===8){ // SUBSCRIBE
    const rl=decodeRemainingLength(buf,1);
    const p=buf.subarray(rl.next,rl.next+rl.length);
    const tLen=(p[2]<<8)|p[3];
    const topic=new TextDecoder().decode(p.subarray(4,4+tLen));
    if(!topics.has(topic))topics.set(topic,new Set());
    topics.get(topic).add(this);
    queueMicrotask(()=>this.onmessage?.({data:new Uint8Array([0x90,0x03,p[0],p[1],0x00])}));
   }else if(type===3){ // PUBLISH -> fan out to all subscribers of topic
    const {packets}=parsePackets(buf);
    for(const pkt of packets){
     if(pkt.type!=='publish')continue;
     const subs=topics.get(pkt.topic)||new Set();
     const frame=buildPublishPacket(pkt.topic,pkt.text);
     for(const s of subs){
      if(s.readyState===1)queueMicrotask(()=>s.onmessage?.({data:frame}));
     }
    }
   }
  }
  close(){
   this.readyState=3;
   for(const set of topics.values())set.delete(this);
   this.onclose?.();
  }
 }
 return MockWebSocket;
}

test('mqtt-ws fails over to backup broker when primary fails',async()=>{
 const MockWS=createMockBrokerHub(new Set(['wss://dead.example/mqtt']));
 const received=[];
 const client=connectMqttWs({
  topic:'jc/f/v1/failover',
  clientId:'jc_failover',
  brokers:['wss://dead.example/mqtt','wss://live.example/mqtt'],
  WebSocketImpl:MockWS,
  onMessage:t=>received.push(t),
  timeoutMs:500,
 });
 const chosen=await client.ready;
 assert.equal(chosen,'wss://live.example/mqtt');
 assert.equal(client.isConnected(),true);
 client.publish({ok:true});
 await new Promise(r=>setTimeout(r,20));
 assert.equal(received.length,1);
 assert.deepEqual(JSON.parse(received[0]),{ok:true});
 client.close();
});

test('friend-core invite URL builder/parser and two-peer room transport with deduplication',async()=>{
 const roomId=generateRoomId();
 assert.match(roomId,/^[A-Za-z0-9]{12}$/);
 assert.equal(normalizeRoomControl('5+0'),'5+0');
 assert.equal(normalizeRoomControl('bogus'),'10+0');

 const url=buildFriendInviteUrl('https://sharifzoda4156-ops.github.io/johan-chess/?old=1#hash',{roomId,control:'5+0',hostColor:'b'});
 const parsed=parseFriendInvite(url);
 assert.deepEqual(parsed,{roomId,control:'5+0',hostColor:'b'});
 assert.deepEqual(parseFriendInvite(roomId),{roomId,control:'10+0',hostColor:null});
 assert.equal(parseFriendInvite('https://example.com/?friend=bad'),null);
 assert.equal(parseFriendInvite(''),null);

 const MockWS=createMockBrokerHub();
 const hostRx=[],guestRx=[];
 const host=createFriendTransport({
  roomId,peerId:'host00001111',isHost:true,
  brokers:['wss://mock.local/mqtt'],WebSocketImpl:MockWS,RTCPeerConnectionImpl:null,
  onPacket:p=>hostRx.push(p),
 });
 const guest=createFriendTransport({
  roomId,peerId:'guest99998888',isHost:false,
  brokers:['wss://mock.local/mqtt'],WebSocketImpl:MockWS,RTCPeerConnectionImpl:null,
  onPacket:p=>guestRx.push(p),
 });
 await Promise.all([host.ready,guest.ready]);
 await new Promise(r=>setTimeout(r,20));

 guest.send({t:'hello',name:'Гость-B2C3'});
 await new Promise(r=>setTimeout(r,20));
 assert.equal(hostRx.length,1);
 assert.equal(hostRx[0].t,'hello');
 assert.equal(guestRx.length,0); // own packets must not echo back

 host.send({t:'move',uci:'e2e4',ply:1});
 await new Promise(r=>setTimeout(r,20));
 assert.equal(guestRx.length,1);
 assert.equal(guestRx[0].uci,'e2e4');

 host.close();
 guest.close();
});

test('navigation recognizes friend screen under home parent tab',()=>{
 assert.equal(normalizeScreen('friend',false),'friend');
 assert.equal(normalizeScreen('friend',true),'play');
 assert.equal(parentTab('friend'),'home');
});
