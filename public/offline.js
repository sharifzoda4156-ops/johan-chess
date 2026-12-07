// Registers the service worker that makes the web version open offline and load faster on repeat visits.
import {ENGINE_MODE_KEY,normalizeMode} from './engine-modes.js';

export function serviceWorkerUrl({strong=false}={}){return './sw.js'+(strong?'?coi=1':'');}

const supported=()=>typeof navigator==='object'&&'serviceWorker' in navigator&&!!globalThis.isSecureContext&&!globalThis.JohanNative&&/^https?:$/.test(globalThis.location?.protocol||'');
const strongChosen=()=>{try{return normalizeMode(localStorage.getItem(ENGINE_MODE_KEY))==='strong';}catch{return false;}};

/** Called once after the first screen is ready, so registration never competes with startup work. */
export function registerOffline(){
 if(!supported())return;
 const start=()=>navigator.serviceWorker.register(serviceWorkerUrl({strong:strongChosen()})).catch(()=>{});
 if(document.readyState==='complete')start();else addEventListener('load',start,{once:true});
}
