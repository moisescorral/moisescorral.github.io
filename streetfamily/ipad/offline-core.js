"use strict";
(() => {
  const config=globalThis.SF_IPAD_OFFLINE;
  const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
  const digest=async bytes=>hex(await crypto.subtle.digest("SHA-256",bytes));
  const abs=(name,scope)=>new URL(name,scope).href;
  const cacheName=scope=>config.version+"@"+new URL(scope).pathname;
  async function verified(cache,asset,scope) {
    const hit=await cache.match(abs(asset.url,scope));
    return !!hit && hit.headers.get("X-SF-Verified")===asset.sha256;
  }
  async function cacheAsset(cache,asset,scope) {
    if(await verified(cache,asset,scope))return false;
    const url=abs(asset.url,scope);
    const response=await fetch(url,{cache:"no-store"});
    if(!response.ok)throw Error("HTTP "+response.status+" — "+asset.url);
    const bytes=await response.arrayBuffer();
    const hash=await digest(bytes);
    const valid=bytes.byteLength===asset.size&&hash===asset.sha256;
    const alternate=asset.alternate&&bytes.byteLength===asset.alternate.size&&hash===asset.alternate.sha256;
    if(!valid&&!alternate)throw Error("Archivo incompleto o de otra versión: "+asset.url);
    const headers=new Headers();
    headers.set("Content-Type",alternate?"application/wasm":response.headers.get("Content-Type")||"application/octet-stream");
    headers.set("X-SF-Verified",asset.sha256);
    // Browser may transparently decode Content-Encoding. Store decoded bytes
    // without the original transport headers to avoid a second decompression.
    await cache.put(url,new Response(bytes,{status:200,headers}));
    return true;
  }
  async function status(cache,scope) {
    let count=0,bytes=0;
    for(const a of config.downloadAssets)if(await verified(cache,a,scope)){count++;bytes+=a.size;}
    return {count,bytes,total:config.total,complete:count===config.downloadAssets.length};
  }
  async function download(cache,scope,onProgress,isCancelled=()=>false) {
    let state=await status(cache,scope);
    onProgress(state);
    for(const asset of config.downloadAssets){
      if(isCancelled())return await status(cache,scope);
      if(await cacheAsset(cache,asset,scope)){state.count++;state.bytes+=asset.size;onProgress({...state,complete:false});}
    }
    return await status(cache,scope);
  }
  globalThis.SFOfflineCore={abs,cacheName,verified,cacheAsset,status,download,digest};
})();
