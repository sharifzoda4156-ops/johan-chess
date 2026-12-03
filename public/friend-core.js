// Pure helpers + WebRTC P2P & MQTT-WSS hybrid room transport for zero-login Play with a Friend.
import {CONTROLS} from './training-core.js';
import {connectMqttWs,DEFAULT_BROKERS} from './mqtt-ws.js';

const ROOM_ALPHABET='23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ROOM_RE=/^[A-Za-z0-9]{8,20}$/;

export function generateRoomId(){
 const buf=new Uint8Array(12);
 if(globalThis.crypto?.getRandomValues)globalThis.crypto.getRandomValues(buf);
 else for(let i=0;i<12;i++)buf[i]=Math.floor(Math.random()*256);
 return [...buf].map(b=>ROOM_ALPHABET[b%ROOM_ALPHABET.length]).join('');
}

export function normalizeRoomControl(tc){
 return Object.hasOwn(CONTROLS,tc)?tc:'10+0';
}

export function buildFriendInviteUrl(baseUrl,{roomId,control='10+0',hostColor='w'}){
 const u=new URL(baseUrl);
 u.search='';u.hash='';
 u.searchParams.set('friend',roomId);
 u.searchParams.set('tc',normalizeRoomControl(control));
 u.searchParams.set('hc',hostColor==='b'?'b':'w');
 return u.toString();
}

export function parseFriendInvite(raw){
 const text=String(raw||'').trim();
 if(!text)return null;
 // Direct room code
 if(ROOM_RE.test(text))return {roomId:text,control:'10+0',hostColor:null};
 try{
  const u=new URL(text);
  const id=u.searchParams.get('friend')||'';
  if(!ROOM_RE.test(id))return null;
  const tc=u.searchParams.get('tc')||'10+0';
  const hc=u.searchParams.get('hc');
  return {roomId:id,control:normalizeRoomControl(tc),hostColor:hc==='w'||hc==='b'?hc:null};
 }catch{return null;}
}

const ICE_SERVERS=[
 {urls:'stun:stun.cloudflare.com:3478'},
 {urls:'stun:stun.l.google.com:19302'},
 {urls:'stun:stun1.l.google.com:19302'},
];

// Hybrid transport: uses MQTT-over-WSS for zero-server signaling AND NAT-proof relay,
// while upgrading to a direct WebRTC RTCDataChannel P2P connection whenever ICE succeeds.
export function createFriendTransport({
 roomId,
 peerId,
 isHost,
 brokers=DEFAULT_BROKERS,
 WebSocketImpl=globalThis.WebSocket,
 RTCPeerConnectionImpl=globalThis.RTCPeerConnection,
 onPacket=()=>{},
 onTransportState=()=>{},
}){
 const topic='jc/f/v1/'+roomId;
 const seenIds=new Set();
 let pc=null,dc=null,closed=false,seq=0,p2pOpen=false,remoteOfferApplied=false;
 const clientId=('jc_'+peerId.slice(0,12)+'_'+Math.random().toString(36).slice(2,6)).slice(0,22);

 function deliver(pkt){
  if(closed||!pkt||typeof pkt!=='object'||pkt.from===peerId)return;
  if(pkt.mid){
   if(seenIds.has(pkt.mid))return;
   seenIds.add(pkt.mid);
   if(seenIds.size>600){const first=seenIds.values().next().value;seenIds.delete(first);}
  }
  onPacket(pkt);
 }

 function attachDc(channel){
  dc=channel;
  dc.onopen=()=>{
   p2pOpen=true;
   onTransportState('p2p');
  };
  dc.onclose=()=>{
   p2pOpen=false;
   if(!closed&&mqtt.isConnected())onTransportState('relay');
  };
  dc.onmessage=ev=>{
   try{deliver(JSON.parse(String(ev.data||'')));}catch{}
  };
 }

 function ensurePc(){
  if(pc||!RTCPeerConnectionImpl||closed)return pc;
  try{
   pc=new RTCPeerConnectionImpl({iceServers:ICE_SERVERS});
   pc.onicecandidate=ev=>{
    if(ev.candidate&&!closed)mqtt.publish({t:'sig_ice',from:peerId,cand:ev.candidate.toJSON?ev.candidate.toJSON():ev.candidate});
   };
   pc.ondatachannel=ev=>{if(ev.channel)attachDc(ev.channel);};
   pc.onconnectionstatechange=()=>{
    if(pc?.connectionState==='failed'||pc?.connectionState==='disconnected'){
     p2pOpen=false;
     if(!closed&&mqtt.isConnected())onTransportState('relay');
    }
   };
  }catch{pc=null;}
  return pc;
 }

 async function startWebRtcOffer(){
  const conn=ensurePc();if(!conn||closed)return;
  try{
   if(!dc)attachDc(conn.createDataChannel('chess',{ordered:true}));
   const offer=await conn.createOffer();
   await conn.setLocalDescription(offer);
   mqtt.publish({t:'sig_offer',from:peerId,sdp:offer.sdp,type:offer.type});
  }catch{}
 }

 async function handleSignal(pkt){
  if(pkt.t==='sig_offer'&&!isHost){
   const conn=ensurePc();if(!conn||remoteOfferApplied)return;
   remoteOfferApplied=true;
   try{
    await conn.setRemoteDescription({type:pkt.type||'offer',sdp:pkt.sdp});
    const answer=await conn.createAnswer();
    await conn.setLocalDescription(answer);
    mqtt.publish({t:'sig_answer',from:peerId,sdp:answer.sdp,type:answer.type});
   }catch{}
  }else if(pkt.t==='sig_answer'&&isHost&&pc){
   try{await pc.setRemoteDescription({type:pkt.type||'answer',sdp:pkt.sdp});}catch{}
  }else if(pkt.t==='sig_ice'&&pc&&pkt.cand){
   try{await pc.addIceCandidate(pkt.cand);}catch{}
  }
 }

 const mqtt=connectMqttWs({
  topic,clientId,brokers,WebSocketImpl,
  onState:(st,info)=>{
   if(closed)return;
   if(st==='connected')onTransportState(p2pOpen?'p2p':'relay',info);
   else if(st==='disconnected')onTransportState(p2pOpen?'p2p':'reconnecting',info);
   else if(st==='error')onTransportState('error',info);
  },
  onMessage:raw=>{
   let pkt=null;try{pkt=JSON.parse(raw);}catch{return;}
   if(!pkt||pkt.from===peerId)return;
   if(pkt.t==='sig_offer'||pkt.t==='sig_answer'||pkt.t==='sig_ice'){handleSignal(pkt);return;}
   deliver(pkt);
  }
 });

 return {
  ready:mqtt.ready,
  initiateP2P:startWebRtcOffer,
  mode:()=>p2pOpen?'p2p':mqtt.isConnected()?'relay':'offline',
  send(data){
   if(closed)return false;
   const pkt={...data,from:peerId,mid:peerId.slice(0,6)+'-'+(++seq)};
   const text=JSON.stringify(pkt);
   let sent=false;
   if(p2pOpen&&dc?.readyState==='open'){try{dc.send(text);sent=true;}catch{}}
   // Also publish on WSS relay while P2P isn't open (or for critical handshake packets)
   if(!sent||data.t==='hello'||data.t==='start'||data.t==='sync'||data.t==='rematch'){
    if(mqtt.publish(text))sent=true;
   }
   return sent;
  },
  close(){
   closed=true;p2pOpen=false;
   if(dc){try{dc.close();}catch{}dc=null;}
   if(pc){try{pc.close();}catch{}pc=null;}
   mqtt.close();
  }
 };
}
