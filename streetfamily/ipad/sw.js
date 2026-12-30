"use strict";
importScripts("./offline-assets.js","./offline-core.js");
const cfg=globalThis.SF_IPAD_OFFLINE,core=globalThis.SFOfflineCore;
const scope=self.registration.scope;
const name=core.cacheName(scope);
const rel=new Map();
for(const path of cfg.shell)rel.set(new URL(path,scope).pathname,core.abs(path,scope));
for(const file of [...cfg.shellAssets,...cfg.downloadAssets])rel.set(new URL(file.url,scope).pathname,core.abs(file.url,scope));
rel.set(new URL(scope).pathname,core.abs("index.html",scope));
self.addEventListener("install",event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(name);
  // Cache only small boot shell; the player explicitly downloads the game.
  for(const path of cfg.shell){
   const url=core.abs(path,scope);
   const response=await fetch(url,{cache:"reload"});
   if(!response.ok)throw Error("Missing offline shell "+path);
   await cache.put(url,response);
  }
  for(const asset of cfg.shellAssets)await core.cacheAsset(cache,asset,scope);
  await self.skipWaiting();
 })());
});
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{
 const req=event.request,u=new URL(req.url);
 if(req.method!=="GET"||u.origin!==new URL(scope).origin)return;
 const key=rel.get(u.pathname);
 if(!key)return;
 event.respondWith((async()=>{
  // Manual verified downloads must come from the network, not stale cache.
  if(req.cache==="no-store")return fetch(req);
  const cache=await caches.open(name);
  const cached=await cache.match(key);
  if(cached)return cached;
  try{return await fetch(req);}
  catch(e){return new Response("Street Family: recurso no disponible sin conexión.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});}
 })());
});
