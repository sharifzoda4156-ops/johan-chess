// Zero-login Play with a Friend controller: Guest ID + local SVG QR code + WebRTC P2P/WSS live board.
import {Chess} from './chess.js';
import {renderBoardView,clearBoardView,decoratePromotionButtons,getBoardMotion,setBoardMotion} from './board-view.js';
import {findKingSquare,renderMaterial} from './material.js';
import {playSound,soundForMove,isSoundEnabled,saveSoundEnabled} from './sound.js';
import {confirmDialog} from './dialog.js';
import {CONTROLS,opposite,resultFor,clockText,liveClockText,makeClock,remaining,nextClock,terminal,flagResult,parseUci} from './training-core.js';
import {getGuestIdentitySync,loadGuestIdentity,setGuestName} from './guest-id.js';
import {qrToSvg} from './qr-svg.js';
import {generateRoomId,normalizeRoomControl,buildFriendInviteUrl,parseFriendInvite,createFriendTransport} from './friend-core.js';

const $=id=>document.getElementById(id);

export function initFriendGame({canStart,lock,unlock,review,goHome,onOpenFriend}){
 let guest=getGuestIdentitySync();
 let transport=null,room=null,session=null,timer=null,helloTimer=null,selected=null,promotions=[],optionsOpen=false,chatOpen=false,incomingDraw=false;
 const status=t=>{if($('friendStatus'))$('friendStatus').textContent=t;if($('friendTurn'))$('friendTurn').textContent=t;};

 function syncGuestUI(){
  if($('friendGuestCode'))$('friendGuestCode').textContent='ID: '+guest.code;
  if($('friendGuestName')&&document.activeElement!==$('friendGuestName'))$('friendGuestName').value=guest.name;
  if($('profileGuestBadge'))$('profileGuestBadge').textContent='Гостевой ID: '+guest.code+' · работает без входа';
 }

 function syncColorButtons(){
  const v=$('friendColor')?.value||'random';
  for(const b of document.querySelectorAll('#friendColorGroup button'))b.setAttribute('aria-pressed',String(b.dataset.color===v));
 }

 function syncSheetPrefs(){
  if($('friendSoundToggle'))$('friendSoundToggle').checked=isSoundEnabled();
  if($('friendMotionSelect'))$('friendMotionSelect').value=getBoardMotion();
 }

 function setOptionsOpen(open){
  optionsOpen=!!open;
  if(optionsOpen){chatOpen=false;if($('friendChatSheet'))$('friendChatSheet').hidden=true;syncSheetPrefs();}
  if($('friendOptionsSheet'))$('friendOptionsSheet').hidden=!optionsOpen;
 }

 function setChatOpen(open){
  chatOpen=!!open;
  if(chatOpen){
   optionsOpen=false;
   if($('friendOptionsSheet'))$('friendOptionsSheet').hidden=true;
   if($('friendChatBadge'))$('friendChatBadge').hidden=true;
   renderChat();
  }
  if($('friendChatSheet'))$('friendChatSheet').hidden=!chatOpen;
 }

 function renderChat(){
  const box=$('friendChatLog'),s=session;
  if(!box||!s)return;
  const frag=document.createDocumentFragment();
  for(const msg of s.chat){
   const b=document.createElement('div');
   b.className='chat-bubble '+(msg.mine?'mine':'theirs');
   const who=document.createElement('small');who.textContent=msg.who;
   const body=document.createElement('div');body.textContent=msg.text;
   b.append(who,body);frag.append(b);
  }
  if(!frag.childNodes.length){
   const empty=document.createElement('p');empty.className='chat-empty';empty.textContent='Чат с другом во время партии.';
   frag.append(empty);
  }
  box.replaceChildren(frag);box.scrollTop=box.scrollHeight;
 }

 function pushChat(who,text,mine=false){
  if(!session||!text)return;
  session.chat=[...session.chat,{who,text:String(text).slice(0,140),mine}].slice(-60);
  renderChat();
  if(!mine&&!chatOpen&&$('friendChatBadge'))$('friendChatBadge').hidden=false;
 }

 function cleanupTransport(){
  if(helloTimer){clearInterval(helloTimer);helloTimer=null;}
  if(transport){transport.close();transport=null;}
 }

 function stopClock(){if(timer){clearInterval(timer);timer=null;}}

 function renderClock(){
  const s=session;if(!s?.clock)return;
  const r=s.done?{w:s.clock.w,b:s.clock.b}:remaining(s.clock,performance.now());
  const topColor=s.flipped?s.color:opposite(s.color),bottomColor=opposite(topColor);
  for(const [id,c] of [['friendTopClock',topColor],['friendBottomClock',bottomColor]]){
   const el=$(id);if(!el)continue;
   const text=liveClockText(r[c]);
   if(el.textContent!==text)el.textContent=text;
   el.classList.toggle('running',!s.done&&s.game.turn()===c);
   el.classList.toggle('low-time',r[c]!==null&&r[c]>0&&r[c]<20000);
  }
 }

 function syncMoveStrip(){
  const s=session,strip=$('friendMoveStrip');
  if(!s||!strip)return;
  const total=s.sans.length;
  if(strip.children.length!==total){
   const frag=document.createDocumentFragment();
   for(let i=0;i<total;i++){
    const b=document.createElement('button');b.type='button';
    b.textContent=(i%2===0?(Math.floor(i/2)+1)+'. ':'')+s.sans[i];
    b.onclick=()=>jumpPly(i+1);
    frag.append(b);
   }
   strip.replaceChildren(frag);
  }
  const activePly=s.viewPly===null?total:s.viewPly;
  const prev=strip.querySelector('[aria-current="step"]');if(prev)prev.removeAttribute('aria-current');
  const cur=activePly>0?strip.children[activePly-1]:null;
  if(cur){cur.setAttribute('aria-current','step');strip.scrollLeft=Math.max(0,cur.offsetLeft-strip.offsetLeft-(strip.clientWidth-cur.offsetWidth)/2);}
  else strip.scrollLeft=0;
 }

 function jumpPly(n){
  const s=session;if(!s)return;
  const clamped=Math.max(0,Math.min(s.frames.length-1,n));
  s.viewPly=clamped>=s.frames.length-1?null:clamped;
  if(s.viewPly===null)s.hasUnreadMove=false;
  selected=null;promotions=[];
  draw();
 }

 function draw(animateMoves=[]){
  const s=session;if(!s)return;
  const viewing=s.viewPly!==null&&s.viewPly<s.frames.length-1;
  const frame=viewing?s.frames[s.viewPly]:s.frames.at(-1);
  const displayGame=viewing?new Chess(frame.fen):s.game;
  const rows=displayGame.board(),flip=(s.color==='b')!==s.flipped;
  const myTurn=!viewing&&!s.done&&s.game.turn()===s.color;
  const targets=myTurn&&selected&&!promotions.length?s.game.moves({square:selected,verbose:true}).map(m=>m.to):[];
  renderBoardView($('friendBoard'),{
   rows,flip,interactive:true,disabled:viewing||s.done||!myTurn||!!promotions.length,
   onClick:click,onDrop:drop,selected:myTurn?selected:null,targets,last:frame.last,
   checkSquare:displayGame.isCheck()?findKingSquare(rows,displayGame.turn()):null,
   animateMoves:viewing?[]:animateMoves,
  });
  const topColor=flip?'w':'b',bottomColor=opposite(topColor);
  $('friendTop').textContent=(topColor===s.color?s.myName:s.oppName)+' ('+(topColor==='w'?'Белые':'Чёрные')+')';
  $('friendBottom').textContent=(bottomColor===s.color?s.myName:s.oppName)+' ('+(bottomColor==='w'?'Белые':'Чёрные')+')';
  renderMaterial($('friendTopMat'),rows,topColor);renderMaterial($('friendBottomMat'),rows,bottomColor);
  if(promotions.length)decoratePromotionButtons($('friendPromotion'),s.color,'friendPromote');
  if($('friendPromotion'))$('friendPromotion').hidden=!promotions.length;
  if($('friendLivePill'))$('friendLivePill').hidden=!viewing;
  if($('friendDrawBanner'))$('friendDrawBanner').hidden=!incomingDraw||s.done;
  const total=s.frames.length-1,curPly=viewing?s.viewPly:total;
  if($('friendPrevMove'))$('friendPrevMove').disabled=curPly<=0;
  if($('friendNextMove'))$('friendNextMove').disabled=curPly>=total;
  if($('friendLiveDot'))$('friendLiveDot').hidden=!s.hasUnreadMove;
  if($('friendReviewGame'))$('friendReviewGame').hidden=!s.done||!s.sans.length;
  if($('friendDrawBtn'))$('friendDrawBtn').disabled=s.done;
  if($('friendResignBtn'))$('friendResignBtn').disabled=s.done;
  if($('friendRematchSheet'))$('friendRematchSheet').hidden=!s.done;
  syncMoveStrip();renderClock();
 }

 function finish(end,{notifyPeer=false}={}){
  const s=session;if(!s||s.done)return;
  s.done=true;s.end=end;incomingDraw=false;selected=null;promotions=[];
  stopClock();
  s.game.setHeader('Result',end.result);
  const pgn=s.game.pgn();
  s.pgn=pgn;
  if(notifyPeer)transport?.send({t:'end',result:end.result,reason:end.reason});
  playSound('end');
  const title=end.result==='1/2-1/2'?'Ничья':end.result===resultFor(s.color)?'Победа!':'Поражение';
  if($('friendResultTitle'))$('friendResultTitle').textContent=title;
  if($('friendResultSub'))$('friendResultSub').textContent=end.reason+' · '+end.result;
  if($('friendResultReview'))$('friendResultReview').hidden=!s.sans.length;
  if($('friendResultCard'))$('friendResultCard').hidden=false;
  status(title+' · '+end.reason);
  draw();
 }

 function tick(){
  const s=session;if(!s||s.done||!s.clock)return;
  renderClock();
  const r=remaining(s.clock,performance.now()),turn=s.game.turn();
  if(r[turn]===0)finish(flagResult(s.game,turn),{notifyPeer:true});
 }

 function applyMove(m,{local=false,via='tap',remoteClock=null}={}){
  const s=session;if(!s||s.done)return false;
  const now=performance.now();
  const played=s.game.move({from:m.from,to:m.to,...(m.promotion?{promotion:m.promotion}:{})});
  if(!played)return false;
  if(s.clock){
   if(remoteClock&&Number.isFinite(remoteClock.w)&&Number.isFinite(remoteClock.b)){
    s.clock={...s.clock,w:remoteClock.w,b:remoteClock.b,turn:s.game.turn(),since:now};
   }else{
    const nc=nextClock(s.clock,now);
    if(!nc){finish(flagResult(s.game,played.color),{notifyPeer:local});return true;}
    s.clock=nc;
   }
  }
  s.sans.push(played.san);
  s.ucis.push(played.from+played.to+(played.promotion||''));
  s.frames.push({fen:s.game.fen(),last:played});
  selected=null;promotions=[];incomingDraw=false;
  if(s.viewPly!==null)s.hasUnreadMove=true;
  playSound(soundForMove(played,s.game));
  if(local){
   transport?.send({
    t:'move',ply:s.sans.length,uci:played.from+played.to+(played.promotion||''),
    clock:s.clock?{w:s.clock.w,b:s.clock.b}:null
   });
  }
  const end=terminal(s.game);
  if(end){finish(end,{notifyPeer:false});return true;}
  status(s.game.turn()===s.color?(s.game.isCheck()?'Твой ход · шах!':'Твой ход'):'Ход друга…');
  draw([{...played,dragged:local&&via==='drag'}]);
  return true;
 }

 function drop(from,to){
  const s=session;if(!s||s.done||s.game.turn()!==s.color||promotions.length)return;
  const ms=s.game.moves({square:from,verbose:true}).filter(m=>m.to===to);
  if(ms.length>1){promotions=ms;draw();return;}
  if(ms.length===1)applyMove(ms[0],{local:true,via:'drag'});
 }

 function click(sq){
  const s=session;if(!s||s.done||s.game.turn()!==s.color||promotions.length)return;
  if(selected){
   const ms=s.game.moves({square:selected,verbose:true}).filter(m=>m.to===sq);
   if(ms.length>1){promotions=ms;draw();return;}
   if(ms.length===1){applyMove(ms[0],{local:true,via:'tap'});return;}
  }
  const p=s.game.get(sq);
  selected=p?.color===s.color&&selected!==sq?sq:null;
  draw();
 }

 function beginMatch({myColor,myName,oppName,control}){
  if(helloTimer){clearInterval(helloTimer);helloTimer=null;}
  stopClock();
  const g=new Chess();
  g.setHeader('Event','Johan Chess · партия с другом');
  g.setHeader('Site','Johan Chess');
  g.setHeader('Date',new Date().toISOString().slice(0,10).replaceAll('-','.'));
  g.setHeader('White',myColor==='w'?myName:oppName);
  g.setHeader('Black',myColor==='b'?myName:oppName);
  g.setHeader('Result','*');
  const cSpec=CONTROLS[control]||CONTROLS['10+0'];
  g.setHeader('TimeControl',control==='free'?'-':String(cSpec.base/1000)+'+'+String(cSpec.increment/1000));
  const clock=makeClock(control,'w',performance.now());
  session={
   game:g,color:myColor,myName,oppName,control,flipped:false,clock,
   sans:[],ucis:[],frames:[{fen:g.fen(),last:null}],viewPly:null,hasUnreadMove:false,
   done:false,end:null,pgn:'',chat:[]
  };
  selected=null;promotions=[];incomingDraw=false;
  setOptionsOpen(false);setChatOpen(false);
  if($('friendChatBadge'))$('friendChatBadge').hidden=true;
  if($('friendResultCard'))$('friendResultCard').hidden=true;
  if($('friendLobby'))$('friendLobby').hidden=true;
  if($('friendGame'))$('friendGame').hidden=false;
  clearBoardView($('friendBoard'));
  lock();
  timer=setInterval(tick,100);
  status(myColor==='w'?'Партия началась · твой ход!':'Партия началась · ход друга…');
  playSound('move');
  draw();
 }

 function exitMatch(toHome=false){
  stopClock();cleanupTransport();
  session=null;room=null;selected=null;promotions=[];incomingDraw=false;
  setOptionsOpen(false);setChatOpen(false);
  if($('friendGame'))$('friendGame').hidden=true;
  if($('friendLobby'))$('friendLobby').hidden=false;
  if($('friendResultCard'))$('friendResultCard').hidden=true;
  if($('friendInvite'))$('friendInvite').hidden=true;
  unlock();
  if(toHome)goHome?.();
 }

 function updateNetBadge(mode){
  const el=$('friendNetBadge'),sig=$('friendSignal');
  const txt=mode==='p2p'?'P2P напрямую · готово':mode==='relay'?'Канал WSS готов · ждём друга':mode==='reconnecting'?'Переподключение…':mode==='error'?'Нет связи с каналом':'Подключаюсь…';
  if(el)el.textContent=txt;
  if(sig)sig.classList.toggle('offline',mode==='error'||mode==='reconnecting');
 }

 function handlePacket(pkt){
  if(!room)return;
  if(pkt.t==='hello'&&room.isHost){
   if(!session){
    const oppName=String(pkt.name||'Друг').slice(0,24);
    const hostColor=room.hostColor;
    transport?.send({t:'start',hostColor,hostName:guest.name,guestName:oppName,control:room.control});
    transport?.initiateP2P();
    beginMatch({myColor:hostColor,myName:guest.name,oppName,control:room.control});
   }else if(!session.done&&session.sans.length===0){
    transport?.send({t:'start',hostColor:session.color,hostName:session.myName,guestName:session.oppName,control:session.control});
   }
  }else if(pkt.t==='start'&&!room.isHost&&!session){
   const hostColor=pkt.hostColor==='b'?'b':'w';
   const myColor=opposite(hostColor);
   const control=normalizeRoomControl(pkt.control||room.control);
   const oppName=String(pkt.hostName||'Друг').slice(0,24);
   beginMatch({myColor,myName:guest.name,oppName,control});
  }else if(pkt.t==='move'&&session&&!session.done){
   if(pkt.ply!==session.sans.length+1)return;
   try{applyMove(parseUci(pkt.uci),{local:false,remoteClock:pkt.clock});}catch{}
  }else if(pkt.t==='chat'&&session){
   pushChat(session.oppName,pkt.text,false);
  }else if(pkt.t==='draw_offer'&&session&&!session.done){
   incomingDraw=true;draw();
  }else if(pkt.t==='draw_accept'&&session&&!session.done){
   finish({result:'1/2-1/2',reason:'Ничья по соглашению'});
  }else if(pkt.t==='draw_decline'&&session&&!session.done){
   status('Друг отклонил предложение ничьей.');
  }else if(pkt.t==='resign'&&session&&!session.done){
   finish({result:resultFor(session.color),reason:'Друг сдался'});
  }else if(pkt.t==='end'&&session&&!session.done&&['1-0','0-1','1/2-1/2'].includes(pkt.result)){
   finish({result:pkt.result,reason:String(pkt.reason||'Партия завершена').slice(0,80)});
  }else if(pkt.t==='rematch'&&session&&session.done){
   const nextColor=opposite(session.color);
   beginMatch({myColor:nextColor,myName:session.myName,oppName:session.oppName,control:session.control});
  }
 }

 function createInvite(){
  if(session&&!session.done)return;
  if(!canStart()){status('Дождись окончания текущей партии или анализа.');return;}
  cleanupTransport();
  const control=normalizeRoomControl($('friendTime')?.value||'10+0');
  const rawColor=$('friendColor')?.value||'random';
  const hostColor=rawColor==='random'?(Math.random()<.5?'w':'b'):rawColor;
  const roomId=generateRoomId();
  const url=buildFriendInviteUrl(location.href,{roomId,control,hostColor});
  room={roomId,control,hostColor,isHost:true,url};
  if($('friendInvite'))$('friendInvite').hidden=false;
  if($('friendInviteUrl'))$('friendInviteUrl').value=url;
  if($('friendQr'))$('friendQr').innerHTML=qrToSvg(url);
  if($('friendInviteMeta'))$('friendInviteMeta').textContent=`${control==='free'?'Без часов':control} · Вы играете: ${hostColor==='w'?'Белыми':'Чёрными'}`;
  updateNetBadge('connecting');
  status('Отправь ссылку или покажи QR-код другу — партия начнётся сразу.');
  transport=createFriendTransport({
   roomId,peerId:guest.id,isHost:true,
   onPacket:handlePacket,
   onTransportState:mode=>updateNetBadge(mode),
  });
  transport.ready.catch(()=>status('Не удалось подключиться к каналу связи. Проверь интернет и попробуй «Новая ссылка».'));
 }

 function joinInvite(raw){
  const parsed=parseFriendInvite(raw);
  if(!parsed){status('Некорректная ссылка или код комнаты.');return false;}
  if(session&&!session.done)return false;
  if(!canStart()){status('Заверши текущую партию перед входом по приглашению.');return false;}
  cleanupTransport();
  room={roomId:parsed.roomId,control:parsed.control,hostColor:parsed.hostColor||'w',isHost:false,url:''};
  if($('friendInvite'))$('friendInvite').hidden=true;
  status('Подключаюсь к партии друга…');
  updateNetBadge('connecting');
  transport=createFriendTransport({
   roomId:parsed.roomId,peerId:guest.id,isHost:false,
   onPacket:handlePacket,
   onTransportState:mode=>updateNetBadge(mode),
  });
  transport.ready.then(()=>{
   const sendHello=()=>transport?.send({t:'hello',name:guest.name,code:guest.code});
   sendHello();
   helloTimer=setInterval(()=>{if(session||!room){clearInterval(helloTimer);helloTimer=null;return;}sendHello();},2500);
  }).catch(()=>status('Не удалось подключиться к другу. Проверь интернет и попробуй снова.'));
  return true;
 }

 // Wire controls
 if($('friendGuestName')){
  $('friendGuestName').onchange=()=>{guest=setGuestName($('friendGuestName').value);syncGuestUI();};
 }
 for(const b of document.querySelectorAll('#friendColorGroup button')){
  b.onclick=()=>{if($('friendColor'))$('friendColor').value=b.dataset.color;syncColorButtons();if(room?.isHost&&!session)createInvite();};
 }
 if($('friendTime'))$('friendTime').onchange=()=>{if(room?.isHost&&!session)createInvite();};
 if($('friendCreate'))$('friendCreate').onclick=()=>createInvite();
 if($('friendCopyLink'))$('friendCopyLink').onclick=async()=>{
  const url=room?.url||$('friendInviteUrl')?.value||'';if(!url)return;
  try{await navigator.clipboard.writeText(url);status('Ссылка скопирована — отправь другу!');}
  catch{$('friendInviteUrl')?.select();status('Скопируй ссылку из поля выше.');}
 };
 if($('friendShareLink'))$('friendShareLink').onclick=async()=>{
  const url=room?.url||$('friendInviteUrl')?.value||'';if(!url)return;
  if(navigator.share){try{await navigator.share({title:'Johan Chess · Партия с другом',text:'Сыграем в шахматы без регистрации!',url});return;}catch(e){if(e?.name==='AbortError')return;}}
  $('friendCopyLink')?.click();
 };
 if($('friendJoinBtn'))$('friendJoinBtn').onclick=()=>{
  const val=$('friendJoinInput')?.value||'';
  if(joinInvite(val)&&$('friendJoinInput'))$('friendJoinInput').value='';
 };
 if($('friendBackBtn'))$('friendBackBtn').onclick=async()=>{
  if(!session)return exitMatch(false);
  if(session.done)return exitMatch(true);
  if(await confirmDialog({title:'Выйти из партии?',message:'Партия с другом завершится вашим поражением.',confirmText:'Сдаться и выйти',danger:true})){
   transport?.send({t:'resign'});
   exitMatch(true);
  }
 };
 if($('friendOptionsBtn'))$('friendOptionsBtn').onclick=()=>setOptionsOpen(true);
 if($('friendOptionsClose'))$('friendOptionsClose').onclick=()=>setOptionsOpen(false);
 if($('friendOptionsSheet'))$('friendOptionsSheet').onclick=e=>{if(e.target===$('friendOptionsSheet'))setOptionsOpen(false);};
 if($('friendChatBtn'))$('friendChatBtn').onclick=()=>setChatOpen(true);
 if($('friendChatClose'))$('friendChatClose').onclick=()=>setChatOpen(false);
 if($('friendChatSheet'))$('friendChatSheet').onclick=e=>{if(e.target===$('friendChatSheet'))setChatOpen(false);};
 for(const b of document.querySelectorAll('#friendChatQuick button'))b.onclick=()=>{
  if(!session)return;
  const text=b.dataset.msg;if(!text)return;
  pushChat(session.myName,text,true);transport?.send({t:'chat',text});
 };
 if($('friendChatForm'))$('friendChatForm').onsubmit=e=>{
  e.preventDefault();if(!session)return;
  const inp=$('friendChatInput'),text=inp.value.trim();if(!text)return;
  inp.value='';pushChat(session.myName,text,true);transport?.send({t:'chat',text});
 };
 if($('friendFlipToggle'))$('friendFlipToggle').onclick=()=>{if(!session)return;session.flipped=!session.flipped;setOptionsOpen(false);draw();};
 if($('friendSoundToggle'))$('friendSoundToggle').onchange=e=>{saveSoundEnabled(e.target.checked);const p=$('soundEnabled');if(p)p.checked=e.target.checked;if(e.target.checked)playSound('move');};
 if($('friendMotionSelect'))$('friendMotionSelect').onchange=e=>setBoardMotion(e.target.value);
 if($('friendDrawBtn'))$('friendDrawBtn').onclick=()=>{if(!session||session.done)return;setOptionsOpen(false);transport?.send({t:'draw_offer'});status('Предложение ничьей отправлено другу.');};
 if($('friendDrawAccept'))$('friendDrawAccept').onclick=()=>{if(!session||session.done)return;incomingDraw=false;transport?.send({t:'draw_accept'});finish({result:'1/2-1/2',reason:'Ничья по соглашению'});};
 if($('friendDrawNo'))$('friendDrawNo').onclick=()=>{if(!session||session.done)return;incomingDraw=false;transport?.send({t:'draw_decline'});draw();};
 if($('friendResignBtn'))$('friendResignBtn').onclick=async()=>{
  if(!session||session.done)return;setOptionsOpen(false);
  if(await confirmDialog({title:'Сдаться?',message:'Завершить партию с другом поражением?',confirmText:'Сдаться',danger:true})&&session&&!session.done){
   transport?.send({t:'resign'});finish({result:resultFor(opposite(session.color)),reason:'Вы сдались'});
  }
 };
 if($('friendPrevMove'))$('friendPrevMove').onclick=()=>{const s=session;if(!s)return;const cur=s.viewPly===null?s.frames.length-1:s.viewPly;jumpPly(cur-1);};
 if($('friendNextMove'))$('friendNextMove').onclick=()=>{const s=session;if(!s)return;const cur=s.viewPly===null?s.frames.length-1:s.viewPly;jumpPly(cur+1);};
 if($('friendLivePill'))$('friendLivePill').onclick=()=>{if(session)jumpPly(session.frames.length-1);};
 for(const p of ['q','r','b','n']){
  const b=$('friendPromote'+p);
  if(b)b.onclick=()=>{const m=promotions.find(x=>x.promotion===p);if(m)applyMove(m,{local:true,via:'tap'});};
 }
 if($('friendPromotionCancel'))$('friendPromotionCancel').onclick=()=>{promotions=[];draw();};
 const openReview=()=>{
  const pgn=session?.pgn,myName=session?.myName;
  if(!pgn)return;
  exitMatch(false);review(pgn,true,myName);
 };
 if($('friendReviewGame'))$('friendReviewGame').onclick=openReview;
 if($('friendResultReview'))$('friendResultReview').onclick=openReview;
 if($('friendResultClose'))$('friendResultClose').onclick=()=>{if($('friendResultCard'))$('friendResultCard').hidden=true;};
 const doRematch=()=>{
  if(!session||!session.done)return;
  setOptionsOpen(false);
  transport?.send({t:'rematch'});
  beginMatch({myColor:opposite(session.color),myName:session.myName,oppName:session.oppName,control:session.control});
 };
 if($('friendResultRematch'))$('friendResultRematch').onclick=doRematch;
 if($('friendRematchSheet'))$('friendRematchSheet').onclick=doRematch;

 document.addEventListener('jc-screen',e=>{
  if(e.detail==='friend'&&!session&&!room)createInvite();
  if(e.detail!=='friend'&&!session&&room){cleanupTransport();room=null;}
 });

 syncColorButtons();syncGuestUI();
 loadGuestIdentity().then(g=>{guest=g;syncGuestUI();});

 // Auto-join if opened via ?friend=<roomId> link / QR scan
 const incomingUrl=location.href;
 const incoming=parseFriendInvite(incomingUrl);
 if(incoming){
  try{const u=new URL(incomingUrl);u.searchParams.delete('friend');u.searchParams.delete('tc');u.searchParams.delete('hc');history.replaceState(null,'',u.toString());}catch{}
  queueMicrotask(()=>{joinInvite(incomingUrl);onOpenFriend?.();});
 }

 return {
  active:()=>!!session&&!session.done,
  guest:()=>({...guest}),
  handleBack:()=>{
   if(optionsOpen){setOptionsOpen(false);return true;}
   if(chatOpen){setChatOpen(false);return true;}
   if(session){
    if(session.done){exitMatch(true);return true;}
    $('friendBackBtn')?.click();
    return true;
   }
   return false;
  },
  interrupt:()=>{if(session)exitMatch(false);}
 };
}
