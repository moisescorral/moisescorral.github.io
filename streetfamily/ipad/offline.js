"use strict";
(async()=>{
 const $=id=>document.getElementById(id);
 const C=globalThis.SF_IPAD_OFFLINE,core=globalThis.SFOfflineCore;
 const scope=new URL("./",document.baseURI).href;
 let cache,cancelled=false,busy=false;
 const standalone=navigator.standalone===true||matchMedia("(display-mode: standalone)").matches;
 $("install").hidden=standalone;
 const mb=n=>(n/1e6).toFixed(1)+" MB";
 function show(st) {
  $("progress").value=st.bytes/st.total;
  $("detail").textContent=mb(st.bytes)+" / "+mb(st.total)+" · "+st.count+"/"+C.downloadAssets.length+" archivos";
  $("state").textContent=st.complete?"Juego completo guardado. Ya puedes probar el modo avión.":busy?"Descargando y verificando recursos…":st.count?"Descarga parcial guardada. Puedes continuar.":"Listo para descargar el juego completo.";
  $("state").classList.toggle("good",st.complete);
  $("download").hidden=st.complete; $("download").disabled=busy;
  $("download").textContent=st.count?"Continuar descarga":"Descargar juego completo";
  $("pause").hidden=!busy;
  $("play").hidden=!st.complete; $("safe").hidden=!st.complete;
  $("note").textContent=st.complete?"Si iPadOS elimina los datos del sitio por falta de espacio, vuelve a descargar el juego con conexión.":"Mantén esta pantalla abierta durante la descarga. Puedes pausarla o continuar más tarde.";
 }
 async function refresh(){show(await core.status(cache,scope));}
 function error(e){$("error").hidden=false;$("error").textContent=String(e?.message||e);}
 async function waitForControl(){
  if(navigator.serviceWorker.controller)return;
  await new Promise((resolve,reject)=>{
   let timeout=setTimeout(()=>reject(Error("No se activó el modo sin conexión. Recarga la página con Internet.")),15000);
   navigator.serviceWorker.addEventListener("controllerchange",()=>{clearTimeout(timeout);resolve();},{once:true});
   if(navigator.serviceWorker.controller){clearTimeout(timeout);resolve();}
  });
 }
 try{
  if(!isSecureContext||!("serviceWorker" in navigator)||!("caches" in globalThis)||!crypto.subtle)throw Error("Abre esta dirección por HTTPS en Safari actualizado.");
  // Do not attempt a network update when reopening the installed app offline.
  let registration=await navigator.serviceWorker.getRegistration(scope);
  if(!registration || registration.scope!==scope)registration=await navigator.serviceWorker.register("sw.js",{scope:"./",updateViaCache:"none"});
  await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error("No se pudo instalar el servicio sin conexión. Comprueba que Street Family 1.1 Web está publicada y recarga.")),30000))]);
  await waitForControl();
  cache=await caches.open(core.cacheName(scope));
  await refresh();
  $("download").addEventListener("click",async()=>{
   if(busy)return;
   busy=true;cancelled=false;$("error").hidden=true;
   // Request persistence inside a user gesture, when available. It is not guaranteed.
   if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{});
   try{
    await refresh();
    const st=await core.status(cache,scope);
    if(navigator.storage?.estimate){
     const est=await navigator.storage.estimate();
     if(Number.isFinite(est.quota)&&Number.isFinite(est.usage)&&est.quota-est.usage<st.total-st.bytes+10e6)throw Error("No hay suficiente espacio disponible. Libera almacenamiento y vuelve a intentarlo.");
    }
    await core.download(cache,scope,show,()=>cancelled);
   }catch(e){error(e);}
   finally{busy=false;await refresh();}
  });
  $("pause").addEventListener("click",()=>{cancelled=true;$("state").textContent="Pausando al terminar el archivo actual…";});
  window.addEventListener("pageshow",()=>{if(!busy)refresh().catch(error);});
 }catch(e){error(e);$("state").textContent="No se pudo preparar la edición sin conexión.";}
})();
