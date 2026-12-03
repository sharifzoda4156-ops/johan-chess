// Minimal zero-dependency OASIS MQTT 3.1.1 client over WebSocket (WSS) with multi-broker failover.
// Used for serverless WebRTC signaling + automatic NAT-proof move relay fallback.

const enc=new TextEncoder(),dec=new TextDecoder();

export function encodeRemainingLength(len){
 const out=[];
 do{let b=len%128;len=Math.floor(len/128);if(len>0)b|=128;out.push(b);}while(len>0);
 return out;
}

export function decodeRemainingLength(buf,offset){
 let mult=1,val=0,pos=offset;
 for(let i=0;i<4;i++){
  if(pos>=buf.length)return null;
  const b=buf[pos++];
  val+=(b&127)*mult;
  if((b&128)===0)return {length:val,next:pos};
  mult*=128;
 }
 throw Error('Invalid MQTT remaining length');
}

function encodeUtf8(str){
 const b=enc.encode(str);
 return new Uint8Array([(b.length>>8)&0xff,b.length&0xff,...b]);
}

export function buildConnectPacket(clientId,keepAlive=40){
 const proto=encodeUtf8('MQTT');
 const cid=encodeUtf8(clientId);
 const body=new Uint8Array(proto.length+4+cid.length);
 let o=0;
 body.set(proto,o);o+=proto.length;
 body[o++]=4; // MQTT 3.1.1
 body[o++]=2; // Clean session
 body[o++]=(keepAlive>>8)&0xff;body[o++]=keepAlive&0xff;
 body.set(cid,o);
 const rl=encodeRemainingLength(body.length);
 const pkt=new Uint8Array(1+rl.length+body.length);
 pkt[0]=0x10;pkt.set(rl,1);pkt.set(body,1+rl.length);
 return pkt;
}

export function buildSubscribePacket(packetId,topic){
 const t=encodeUtf8(topic);
 const body=new Uint8Array(2+t.length+1);
 body[0]=(packetId>>8)&0xff;body[1]=packetId&0xff;
 body.set(t,2);body[2+t.length]=0; // QoS 0
 const rl=encodeRemainingLength(body.length);
 const pkt=new Uint8Array(1+rl.length+body.length);
 pkt[0]=0x82;pkt.set(rl,1);pkt.set(body,1+rl.length);
 return pkt;
}

export function buildPublishPacket(topic,payload){
 const t=encodeUtf8(topic);
 const p=typeof payload==='string'?enc.encode(payload):payload;
 const body=new Uint8Array(t.length+p.length);
 body.set(t,0);body.set(p,t.length);
 const rl=encodeRemainingLength(body.length);
 const pkt=new Uint8Array(1+rl.length+body.length);
 pkt[0]=0x30;pkt.set(rl,1);pkt.set(body,1+rl.length);
 return pkt;
}

export function parsePackets(buffer){
 const packets=[];let off=0;
 while(off<buffer.length){
  const header=buffer[off];
  const rl=decodeRemainingLength(buffer,off+1);
  if(!rl||rl.next+rl.length>buffer.length)break;
  const type=header>>4;
  const payload=buffer.subarray(rl.next,rl.next+rl.length);
  if(type===2){ // CONNACK
   packets.push({type:'connack',code:payload[1]});
  }else if(type===3){ // PUBLISH
   const qos=(header>>1)&3;
   const tLen=(payload[0]<<8)|payload[1];
   const topic=dec.decode(payload.subarray(2,2+tLen));
   const pStart=2+tLen+(qos>0?2:0);
   const text=dec.decode(payload.subarray(pStart));
   packets.push({type:'publish',topic,text});
  }else if(type===9){ // SUBACK
   packets.push({type:'suback'});
  }else if(type===13){ // PINGRESP
   packets.push({type:'pingresp'});
  }
  off=rl.next+rl.length;
 }
 return {packets,rest:buffer.subarray(off)};
}

export const DEFAULT_BROKERS=[
 'wss://broker.emqx.io:8084/mqtt',
 'wss://broker.hivemq.com:8884/mqtt',
 'wss://test.mosquitto.org:8081/mqtt',
];

export function connectMqttWs({topic,clientId,brokers=DEFAULT_BROKERS,WebSocketImpl=globalThis.WebSocket,onMessage=()=>{},onState=()=>{},timeoutMs=7000}){
 let ws=null,closed=false,pingTimer=null,pktId=1,rx=new Uint8Array(0),connected=false;

 function appendRx(chunk){
  const arr=new Uint8Array(chunk);
  const merged=new Uint8Array(rx.length+arr.length);
  merged.set(rx,0);merged.set(arr,rx.length);
  const {packets,rest}=parsePackets(merged);
  rx=rest;
  return packets;
 }

 function tryBroker(url){
  return new Promise((resolve,reject)=>{
   if(closed)return reject(Error('closed'));
   let settled=false;
   const timer=setTimeout(()=>{if(!settled){settled=true;try{sock.close();}catch{}reject(Error('timeout'));}},timeoutMs);
   let sock;
   try{sock=new WebSocketImpl(url,'mqtt');}catch(e){clearTimeout(timer);return reject(e);}
   sock.binaryType='arraybuffer';
   sock.onopen=()=>{if(!closed)sock.send(buildConnectPacket(clientId,40));};
   sock.onmessage=ev=>{
    const pkts=appendRx(ev.data);
    for(const p of pkts){
     if(p.type==='connack'&&!settled){
      if(p.code===0){
       settled=true;clearTimeout(timer);
       ws=sock;connected=true;
       sock.send(buildSubscribePacket(pktId++,topic));
       pingTimer=setInterval(()=>{if(ws&&ws.readyState===1)ws.send(new Uint8Array([0xc0,0x00]));},25000);
       onState('connected',url);
       resolve(url);
      }else{
       settled=true;clearTimeout(timer);try{sock.close();}catch{}reject(Error('connack '+p.code));
      }
     }else if(p.type==='publish'&&p.topic===topic){
      onMessage(p.text);
     }
    }
   };
   sock.onerror=()=>{if(!settled){settled=true;clearTimeout(timer);reject(Error('ws error'));}};
   sock.onclose=()=>{
    if(!settled){settled=true;clearTimeout(timer);reject(Error('ws closed'));return;}
    if(ws===sock){connected=false;clearInterval(pingTimer);pingTimer=null;if(!closed)onState('disconnected',url);}
   };
  });
 }

 const ready=(async()=>{
  let lastErr=null;
  for(const url of brokers){
   if(closed)throw Error('closed');
   try{return await tryBroker(url);}catch(e){lastErr=e;rx=new Uint8Array(0);}
  }
  onState('error',String(lastErr?.message||'failed'));
  throw lastErr||Error('Не удалось подключиться к каналу связи');
 })();

 return {
  ready,
  isConnected:()=>connected&&ws?.readyState===1,
  publish(obj){
   if(!connected||ws?.readyState!==1)return false;
   try{ws.send(buildPublishPacket(topic,typeof obj==='string'?obj:JSON.stringify(obj)));return true;}catch{return false;}
  },
  close(){
   closed=true;connected=false;
   if(pingTimer){clearInterval(pingTimer);pingTimer=null;}
   if(ws){try{if(ws.readyState===1)ws.send(new Uint8Array([0xe0,0x00]));ws.close();}catch{}ws=null;}
  }
 };
}
