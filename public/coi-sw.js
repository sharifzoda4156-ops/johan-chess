// Включает изоляцию страницы (COOP/COEP), без которой браузер не даёт многопоточный WebAssembly.
// Регистрируется только когда пользователь выбрал «Сильный движок» на ПК; на GitHub Pages заголовки иначе не задать.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const r=e.request;
 if(r.cache==='only-if-cached'&&r.mode!=='same-origin')return;
 if(new URL(r.url).origin!==self.location.origin)return;
 e.respondWith(fetch(r).then(res=>{
  if(!res||res.status===0||res.type==='opaque')return res;
  const h=new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy','same-origin');
  h.set('Cross-Origin-Embedder-Policy','credentialless');
  h.set('Cross-Origin-Resource-Policy','cross-origin');
  return new Response(res.body,{status:res.status,statusText:res.statusText,headers:h});
 }).catch(()=>fetch(r)));
});
