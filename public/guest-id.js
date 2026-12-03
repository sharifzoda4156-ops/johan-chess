// Persistent guest identity without registration (localStorage + IndexedDB mirror).
const STORAGE_KEY='jc-guest-identity-v1';
const IDB_NAME='johan-chess-identity';
const IDB_STORE='kv';
const ALPHABET='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function randomBytes(n){
 const buf=new Uint8Array(n);
 if(globalThis.crypto?.getRandomValues)globalThis.crypto.getRandomValues(buf);
 else for(let i=0;i<n;i++)buf[i]=Math.floor(Math.random()*256);
 return buf;
}

export function generateGuestId(){
 const bytes=randomBytes(16);
 const id=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
 let code='';
 for(let i=0;i<4;i++)code+=ALPHABET[bytes[i]%ALPHABET.length];
 return {id,code,name:'Гость-'+code,createdAt:Date.now()};
}

export function normalizeGuest(raw){
 if(!raw||typeof raw!=='object')return null;
 const id=typeof raw.id==='string'&&/^[a-f0-9]{16,64}$/i.test(raw.id)?raw.id.toLowerCase():'';
 const code=typeof raw.code==='string'&&/^[A-Z0-9]{4,8}$/.test(raw.code)?raw.code:'';
 if(!id||!code)return null;
 const name=typeof raw.name==='string'&&raw.name.trim()?raw.name.trim().slice(0,24):'Гость-'+code;
 const createdAt=Number.isFinite(raw.createdAt)?raw.createdAt:Date.now();
 return {id,code,name,createdAt};
}

function readLocal(storage){
 try{return normalizeGuest(JSON.parse(storage?.getItem(STORAGE_KEY)||'null'));}catch{return null;}
}
function writeLocal(storage,guest){
 try{storage?.setItem(STORAGE_KEY,JSON.stringify(guest));return true;}catch{return false;}
}

function openIdb(idb=globalThis.indexedDB){
 if(!idb)return Promise.resolve(null);
 return new Promise(resolve=>{
  try{
   const req=idb.open(IDB_NAME,1);
   req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(IDB_STORE))req.result.createObjectStore(IDB_STORE);};
   req.onsuccess=()=>resolve(req.result);
   req.onerror=()=>resolve(null);
  }catch{resolve(null);}
 });
}

async function readIdb(idb=globalThis.indexedDB){
 const db=await openIdb(idb);if(!db)return null;
 return new Promise(resolve=>{
  try{
   const tx=db.transaction(IDB_STORE,'readonly');
   const req=tx.objectStore(IDB_STORE).get(STORAGE_KEY);
   req.onsuccess=()=>{db.close();resolve(normalizeGuest(req.result));};
   req.onerror=()=>{db.close();resolve(null);};
  }catch{try{db.close();}catch{}resolve(null);}
 });
}

async function writeIdb(guest,idb=globalThis.indexedDB){
 const db=await openIdb(idb);if(!db)return false;
 return new Promise(resolve=>{
  try{
   const tx=db.transaction(IDB_STORE,'readwrite');
   tx.objectStore(IDB_STORE).put(guest,STORAGE_KEY);
   tx.oncomplete=()=>{db.close();resolve(true);};
   tx.onerror=()=>{db.close();resolve(false);};
  }catch{try{db.close();}catch{}resolve(false);}
 });
}

let cachedGuest=null;

export function getGuestIdentitySync(storage=globalThis.localStorage){
 if(cachedGuest)return {...cachedGuest};
 const existing=readLocal(storage);
 if(existing){cachedGuest=existing;return {...existing};}
 const created=generateGuestId();
 cachedGuest=created;
 writeLocal(storage,created);
 return {...created};
}

export async function loadGuestIdentity({storage=globalThis.localStorage,idb=globalThis.indexedDB}={}){
 const local=readLocal(storage);
 if(local){
  cachedGuest=local;
  writeIdb(local,idb).catch(()=>{});
  return {...local};
 }
 const restored=await readIdb(idb);
 if(restored){
  cachedGuest=restored;
  writeLocal(storage,restored);
  return {...restored};
 }
 const created=cachedGuest||generateGuestId();
 cachedGuest=created;
 writeLocal(storage,created);
 writeIdb(created,idb).catch(()=>{});
 return {...created};
}

export function setGuestName(nextName,{storage=globalThis.localStorage,idb=globalThis.indexedDB}={}){
 const cur=getGuestIdentitySync(storage);
 const cleaned=String(nextName||'').trim().replace(/\s+/g,' ').slice(0,24);
 const updated={...cur,name:cleaned||'Гость-'+cur.code};
 cachedGuest=updated;
 writeLocal(storage,updated);
 writeIdb(updated,idb).catch(()=>{});
 return {...updated};
}
