/* Bíblia de Estudo ARA: cache por escopo, íntegro e migrável. */
const REVISION='rc66-func-01';
const SCOPE=self.registration.scope;
const scopeURL=path=>new URL(path,SCOPE).href;
const PREFIX='befr:'+SCOPE+':';
const CACHE_NAME=PREFIX+REVISION;
const LEGACY=new Set(['biblia-ara-v19-perf-local-01','biblia-ara-v19-rc66-03-l42-avisos']);
const CORE=['index.html','css/leitor.css','js/bootstrap.js','js/leitor.js','js/estudo.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png','service-worker.js','dados/catalogo.json'];
const OPTIONAL=['dados/notas/indice_geral.json','dados/biblia/livro_01_Gn.json','dados/notas/fe-reformada/Gn.json','dados/referencias/fe-reformada/marcadores_Gn.json'];
const VERSIONED=new Set(CORE.filter(p=>/^(js|css)\//.test(p)).map(scopeURL));
const MANIFEST=scopeURL('offline-manifest.json'), COMPLETE=scopeURL('__offline_complete__');
let activeDownload=null;
async function getManifest(cache,response){
  const res=response||await cache.match(MANIFEST);
  if(!res?.ok)throw Error('Inventário offline indisponível. Recarregue com internet.');
  const m=await res.json();
  if(m.version!==REVISION||!Array.isArray(m.files)||!m.files.length)throw Error('Inventário incompatível com esta versão.');
  const byURL=new Map();
  for(const f of m.files){
    const url=scopeURL(f.path);
    if(!url.startsWith(SCOPE)||new URL(url).search||new URL(url).hash||!Number.isSafeInteger(f.bytes)||f.bytes<0||!/^[a-f0-9]{64}$/.test(f.sha256)||byURL.has(url))throw Error('Entrada inválida no inventário.');
    byURL.set(url,f);
  }
  return {...m,byURL};
}
async function verified(response,file){
  if(!response?.ok||!file)return false;
  const data=await response.clone().arrayBuffer();
  if(data.byteLength!==file.bytes)return false;
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),v=>v.toString(16).padStart(2,'0')).join('');
  return hash===file.sha256;
}
async function previousCaches(){
  const keys=(await caches.keys()).reverse().filter(k=>k!==CACHE_NAME&&(k.startsWith(PREFIX)||LEGACY.has(k)));
  return Promise.all(keys.map(async k=>({k,cache:await caches.open(k)})));
}
async function fill(cache,m,file,previous,network,signal){
  const url=scopeURL(file.path);
  if(await verified(await cache.match(url),file))return true;
  for(const old of previous){
    const response=await old.cache.match(url);
    if(await verified(response,file)){
      await cache.put(url,response);
      return true;
    }
  }
  if(!network||signal?.aborted)return false;
  const res=await fetch(new Request(url,{cache:'reload',signal}));
  if(!res.ok)throw Error('HTTP '+res.status);
  if(!await verified(res,file))throw Error('Arquivo diferente do inventário: '+file.path);
  await cache.put(url,res);
  return true;
}
async function removePrevious(previous){
  for(const old of previous){
    const keys=await old.cache.keys();
    if(keys.length&&keys.every(r=>r.url.startsWith(SCOPE)))await caches.delete(old.k);
  }
}
async function transfer(cache,m,previous,{network=false,signal,send=()=>{},cleanup=false}={}){
  let next=0,finished=0,failed=0,bytes=0,verifiedCount=0;
  const task=async()=>{
    while(next<m.files.length&&!signal?.aborted){
      const file=m.files[next++];
      try{
        if(await fill(cache,m,file,previous,network,signal)){bytes+=file.bytes;verifiedCount++;}
        else if(network&&!signal?.aborted)failed++;
      }catch(e){
        if(!signal?.aborted){failed++;console.warn('Offline:',file.path,e);}
      }
      finished++;send({type:'progress',finished,total:m.files.length,bytes,failed});
    }
  };
  await Promise.all(Array.from({length:4},task));
  if(verifiedCount===m.files.length&&!signal?.aborted){
    await cache.put(COMPLETE,new Response(m.version));
    if(cleanup)try{await removePrevious(previous);}catch(e){console.warn('Cache antigo preservado:',e);}
  }
  return {failed,cancelled:Boolean(signal?.aborted)};
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE_NAME);
  const response=await fetch(MANIFEST,{cache:'reload'});
  const m=await getManifest(cache,response.clone());
  const previous=await previousCaches();
  await cache.put(MANIFEST,response);
  // Sem a interface completa a versão antiga continua ativa; não retire o cache dela.
  for(const path of CORE){
    const file=m.byURL.get(scopeURL(path));if(!file)throw Error('Arquivo obrigatório fora do inventário: '+path);
    await fill(cache,m,file,previous,true);
  }
  // Migra somente bytes que o inventário novo confirma. Não baixa todo o pacote sem pedido.
  if(previous.length)await transfer(cache,m,previous);
  await Promise.allSettled(OPTIONAL.map(path=>{const file=m.byURL.get(scopeURL(path));return file&&fill(cache,m,file,previous,true);}));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await self.clients.claim();
  try{const cache=await caches.open(CACHE_NAME);if(await cache.match(COMPLETE))await removePrevious(await previousCaches());}
  catch(e){console.warn('Cache antigo preservado:',e);}
})()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET'||!req.url.startsWith(SCOPE)||req.headers.has('range'))return;
  const url=new URL(req.url);
  const canonical=new URL(req.url);canonical.search='';canonical.hash='';
  const shell=req.mode==='navigate'&&(url.pathname===new URL(SCOPE).pathname||url.pathname===new URL(scopeURL('index.html')).pathname);
  if(url.search&&!(VERSIONED.has(canonical.href)&&url.searchParams.get('v')===REVISION)&&!shell)return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE_NAME);
    if(shell){const saved=await cache.match(scopeURL('index.html'));if(saved)return saved;return fetch(req);}
    const key=canonical.href;
    const saved=await cache.match(key);if(saved)return saved;
    const res=await fetch(req);
    if(res.ok){
      try{const m=await getManifest(cache);if(await verified(res,m.byURL.get(key)))await cache.put(key,res.clone());}
      catch(e){console.warn('Não foi possível guardar',url.pathname,e);}
    }
    return res;
  })());
});
async function status(cache,m){
  const keys=new Set((await cache.keys()).map(r=>r.url));
  const files=m.files.filter(f=>keys.has(scopeURL(f.path)));
  const marker=await cache.match(COMPLETE);
  return {type:'done',cached:files.length,revision:m.version,total:m.files.length,bytes:files.reduce((a,f)=>a+f.bytes,0),
    complete:files.length===m.files.length&&Boolean(marker)&&await marker.text()===m.version};
}
self.addEventListener('message',event=>{
  const type=event.data?.type,port=event.ports[0];
  if(type==='BEFR_WORKER_VERSION'&&port){port.postMessage(REVISION);return;}
  if(type==='BEFR_OFFLINE_CANCEL'){activeDownload?.abort();return;}
  if(!port||!['BIBLE_OFFLINE_STATUS','BEFR_OFFLINE_DOWNLOAD'].includes(type))return;
  const send=m=>{try{port.postMessage(m);}catch{}};
  event.waitUntil((async()=>{
    let controller;
    try{
      if(type==='BEFR_OFFLINE_DOWNLOAD'){
        if(activeDownload){send({type:'error',message:'Já existe um download em andamento.'});return;}
        activeDownload=controller=new AbortController();
      }
      const cache=await caches.open(CACHE_NAME),m=await getManifest(cache);
      if(!controller){send(await status(cache,m));return;}
      const before=await status(cache,m);
      if(before.complete){send({...before,cancelled:false,failed:0});return;}
      const work=await transfer(cache,m,await previousCaches(),{network:true,signal:controller.signal,send,cleanup:true});
      send({...await status(cache,m),...work});
    }catch(e){send({type:'error',message:e.message||'Falha no download offline.'});}
    finally{if(controller===activeDownload)activeDownload=null;}
  })());
});
