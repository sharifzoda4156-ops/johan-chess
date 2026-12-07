// Offline + speed for the web version (GitHub Pages / browser). Not used inside the Android app.
// - versioned app files (?v=hash) are cached forever, the page itself is network-first with an offline fallback
// - data (openings, pieces, puzzles) is served from cache and refreshed in the background
// - the lite Stockfish files are cached once; the big "strong" engine has its own cache and is never touched here
// - registered as sw.js?coi=1 when the strong engine needs cross-origin isolation (COOP/COEP headers)
// `VERSION` and `PRECACHE` are filled in by scripts/build-pages.mjs; in development both stay empty.
const VERSION='dev',PRECACHE=[];
const COI=new URL(self.location.href).searchParams.get('coi')==='1';
const APP='jc-app-'+VERSION,ENGINE='jc-engine-v1',DATA='jc-data-v1';
const NAV_TIMEOUT_MS=3500;

self.addEventListener('install',e=>{
 self.skipWaiting();
 e.waitUntil(caches.open(APP).then(cache=>Promise.all(PRECACHE.map(url=>cache.add(new Request(url,{cache:'reload'})).catch(()=>{})))));
});
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const name of await caches.keys())if(name.startsWith('jc-app-')&&name!==APP)await caches.delete(name);
 await self.clients.claim();
})()));

const withIsolation=res=>{
 if(!COI||!res||res.status===0||res.type==='opaque')return res;
 const h=new Headers(res.headers);
 h.set('Cross-Origin-Opener-Policy','same-origin');
 h.set('Cross-Origin-Embedder-Policy','credentialless');
 h.set('Cross-Origin-Resource-Policy','cross-origin');
 return new Response(res.body,{status:res.status,statusText:res.statusText,headers:h});
};
const store=async(name,request,res)=>{if(res&&res.ok&&res.type!=='opaque')await (await caches.open(name)).put(request,res.clone());return res;};
const cacheFirst=async(name,request)=>(await (await caches.open(name)).match(request))||store(name,request,await fetch(request));
async function staleWhileRevalidate(name,request){
 const hit=await (await caches.open(name)).match(request);
 const refresh=fetch(request).then(res=>store(name,request,res)).catch(()=>null);
 return hit||(await refresh)||Response.error();
}
async function networkFirst(name,request,{timeout=0,fallbackUrl=null}={}){
 const cache=await caches.open(name);
 const find=()=>cache.match(request,{ignoreSearch:request.mode==='navigate'}).then(r=>r||(fallbackUrl&&cache.match(fallbackUrl,{ignoreSearch:true})));
 const network=fetch(request).then(res=>store(name,request,res));
 if(!timeout)return network.catch(async()=>(await find())||Response.error());
 const timer=new Promise(resolve=>setTimeout(resolve,timeout,null));
 try{
  const first=await Promise.race([network.then(res=>res,()=>null),timer.then(()=>find())]);
  if(first)return first;
  return (await find())||await network;
 }catch{return (await find())||Response.error();}
}

function strategy(request,url){
 const path=url.pathname;
 if(path.includes('/engine-strong/'))return null;
 if(path.includes('/engine/'))return ()=>cacheFirst(ENGINE,request);
 if(request.mode==='navigate'||path.endsWith('/')||path.endsWith('/index.html'))return ()=>networkFirst(APP,request,{timeout:NAV_TIMEOUT_MS,fallbackUrl:'./'});
 if(url.searchParams.has('v')&&/\.(?:js|css|svg)$/.test(path))return ()=>cacheFirst(APP,request);
 if(/\.(?:json|tsv|svg|webmanifest|png|webp|jpg|woff2?)$/.test(path)||/\/(?:pieces|awards|openings)\//.test(path))return ()=>staleWhileRevalidate(DATA,request);
 return ()=>networkFirst(APP,request);
}

self.addEventListener('fetch',e=>{
 const request=e.request;
 if(request.method!=='GET'||request.headers.has('range'))return;
 if(request.cache==='only-if-cached'&&request.mode!=='same-origin')return;
 const url=new URL(request.url);
 if(url.origin!==self.location.origin)return;
 const handler=strategy(request,url);
 if(!handler){if(COI)e.respondWith(fetch(request).then(withIsolation));return;}
 e.respondWith(handler().then(withIsolation).catch(()=>fetch(request)));
});
