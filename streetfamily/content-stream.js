/* Street Family web package: virtual ranged ZIP built from small static files.
 * Compatible with hosts that do not implement HTTP Range on large archives.
 * Only the virtual content.zip URL is intercepted; every other fetch is native.
 */
(() => {
  "use strict";
  const meta = window.SF_CONTENT;
  const nativeFetch = window.fetch.bind(window);
  const target = new URL("content.zip", document.baseURI).href;
  const cache = new Map(), pending = new Map();
  const maxCached = 6;
  async function part(i) {
    if (cache.has(i)) {
      const b=cache.get(i); cache.delete(i); cache.set(i,b); return b;
    }
    if (pending.has(i)) return pending.get(i);
    const info=meta.parts[i];
    if (!info) throw Error("Fragmento inexistente: "+i);
    const task=(async()=>{
      const r=await nativeFetch(new URL(info.name,document.baseURI).href);
      if(!r.ok) throw Error("No se pudo descargar "+info.name+" (HTTP "+r.status+")");
      const data=new Uint8Array(await r.arrayBuffer());
      if(data.length!==info.size) throw Error("Fragmento incompleto: "+info.name);
      cache.set(i,data);
      while(cache.size>maxCached) cache.delete(cache.keys().next().value);
      return data;
    })();
    pending.set(i,task);
    try{return await task;}finally{pending.delete(i);}
  }
  async function ranged(start,end) {
    const out=new Uint8Array(end-start+1);
    let at=start;
    while(at<=end) {
      const i=Math.floor(at/meta.chunkSize);
      const b=await part(i);
      const offset=at-i*meta.chunkSize;
      const n=Math.min(end-at+1,b.length-offset);
      if(n<=0) throw Error("Fragmento incompleto: "+i);
      out.set(b.subarray(offset,offset+n),at-start);
      at+=n;
    }
    return out;
  }
  window.fetch=async function(input,init) {
    const u=typeof input==="string" || input instanceof URL ? new URL(input,document.baseURI).href : input.url;
    if (u!==target) return nativeFetch(input,init);
    const headers=new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    const range=headers.get("Range");
    const common={"Content-Type":"application/zip","Accept-Ranges":"bytes","ETag":'"'+meta.sha256+'"'};
    if(!range) {
      let i=0;
      const body=new ReadableStream({async pull(controller){
        if(i>=meta.parts.length) {controller.close(); return;}
        try{controller.enqueue(await part(i++));}catch(e){controller.error(e);}
      }});
      return new Response(body,{status:200,headers:{...common,"Content-Length":String(meta.size)}});
    }
    const match=/^bytes=(\d*)-(\d*)$/.exec(range);
    let lo,hi;
    if(match&&match[1]) {lo=Number(match[1]);hi=match[2]?Math.min(Number(match[2]),meta.size-1):meta.size-1;}
    else if(match&&match[2]) {lo=Math.max(0,meta.size-Number(match[2]));hi=meta.size-1;}
    if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||lo<0||lo>hi||hi>=meta.size)
      return new Response(null,{status:416,headers:{...common,"Content-Range":"bytes */"+meta.size}});
    const body=await ranged(lo,hi);
    return new Response(body,{status:206,headers:{...common,"Content-Range":`bytes ${lo}-${hi}/${meta.size}`,"Content-Length":String(body.length)}});
  };
})();
