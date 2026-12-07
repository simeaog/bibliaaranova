/* Pesquisa local e gerenciamento de conteúdo offline. Sem dependências externas. */
(() => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const normal=s=>String(s).normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR');
  const escRE=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const verseCache=new Map();
  let searchInitialized=false, searchRun=0, results=[], displayed=0, resultQuery='', resultExact=true;
  const bookSections=()=>window.__BIBLIA_CATALOGO.sections.filter(s=>/^livro_\d+_/.test(s.href));
  function queryRegExp(q,exact,global=false){
    const literal=escRE(normal(q).trim()).replace(/\s+/g,'\\s+');
    return new RegExp(exact?'(?<![\\p{L}\\p{N}])'+literal+'(?![\\p{L}\\p{N}])':literal,global?'gu':'u');
  }
  async function bookVerses(section){
    if(verseCache.has(section.href))return verseCache.get(section.href);
    const rec=await readJson(section.path);
    if(rec.href!==section.href)throw new Error('Arquivo incompatível: '+section.path);
    const t=document.createElement('template');t.innerHTML=rec.content;
    const verses=[];
    for(const node of t.content.querySelectorAll('.versiculo[id]')){
      const m=/^cap_(\d+)_v_(\d+)$/.exec(node.id);if(!m)continue;
      node.querySelectorAll('.num-vers,.ref-marker,.study-note-marker,.inline-ref-marker').forEach(n=>n.remove());
      const text=node.textContent.replace(/\s+/g,' ').trim();
      verses.push({href:section.href+'#'+node.id,label:`${section.title} ${m[1]}:${m[2]}`,text,norm:normal(text)});
    }
    verseCache.set(section.href,verses);return verses;
  }
  function markedText(text,q,exact){
    // Relaciona índices normalizados ao texto original, mantendo acentos e pontuação.
    let norm='',map=[],offset=0;
    for(const ch of text){const n=normal(ch);for(let k=0;k<n.length;k++)map.push([offset,offset+ch.length]);norm+=n;offset+=ch.length;}
    const frag=document.createDocumentFragment();let from=0;
    for(const match of norm.matchAll(queryRegExp(q,exact,true))){
      const start=map[match.index]?.[0],end=map[match.index+match[0].length-1]?.[1];if(start==null||end==null||start<from)continue;
      frag.append(document.createTextNode(text.slice(from,start)));const mark=document.createElement('mark');mark.textContent=text.slice(start,end);frag.append(mark);from=end;
    }
    frag.append(document.createTextNode(text.slice(from)));return frag;
  }
  function appendResults(){
    const wrap=byId('bibleSearchResults');const fragment=document.createDocumentFragment();
    for(const row of results.slice(displayed,displayed+50)){
      const b=document.createElement('button');b.type='button';b.className='search-result';b.dataset.href=row.href;
      const heading=document.createElement('strong');heading.textContent=row.label;
      const text=document.createElement('p');text.append(markedText(row.text,resultQuery,resultExact));b.append(heading,text);fragment.append(b);
    }
    displayed=Math.min(results.length,displayed+50);wrap.append(fragment);
    const more=byId('bibleSearchMore');more.hidden=displayed>=results.length;more.textContent=`Mostrar mais (${displayed} de ${results.length})`;
  }
  async function search(event){
    event.preventDefault();const run=++searchRun;
    const q=byId('bibleSearchInput').value.trim(),exact=byId('bibleSearchExact').checked,scope=byId('bibleSearchScope').value;
    if(normal(q).trim().length<2){byId('bibleSearchStatus').textContent='Digite pelo menos dois caracteres.';return;}
    const regex=queryRegExp(q,exact);results=[];displayed=0;resultQuery=q;resultExact=exact;
    byId('bibleSearchResults').replaceChildren();byId('bibleSearchMore').hidden=true;
    const books=bookSections().filter(s=>scope==='all'||(scope==='ot'&&Number(s.href.slice(6,8))<=39)||(scope==='nt'&&Number(s.href.slice(6,8))>=40)||s.href===scope);
    const found=[],missing=[];
    for(let i=0;i<books.length;i++){
      if(run!==searchRun)return;
      byId('bibleSearchStatus').textContent=`Buscando em ${books[i].title} (${i+1}/${books.length})…`;
      try{for(const verse of await bookVerses(books[i]))if(regex.test(verse.norm))found.push(verse);}catch(e){missing.push(books[i].title);console.warn(e);}
      // Permite pintura e nova consulta durante a varredura.
      await new Promise(r=>setTimeout(r,0));
    }
    if(run!==searchRun)return;
    results=found;
    byId('bibleSearchStatus').textContent=`${results.length.toLocaleString('pt-BR')} ${results.length===1?'resultado':'resultados'} · ${books.length-missing.length}/${books.length} livros consultados.`+(missing.length?` Busca parcial: ${missing.join(', ')} indisponível(is). Conecte-se ou faça o download offline.`:'');
    appendResults();
  }
  window.initBibleSearch=()=>{
    if(searchInitialized)return;searchInitialized=true;
    const select=byId('bibleSearchScope');
    for(const s of bookSections()){const o=document.createElement('option');o.value=s.href;o.textContent=s.title;select.append(o);}
    byId('bibleSearchForm').addEventListener('submit',search);
    byId('bibleSearchMore').addEventListener('click',appendResults);
    byId('bibleSearchResults').addEventListener('click',event=>{const b=event.target.closest('[data-href]');if(b)navigateToReference(b.dataset.href);});
  };
  const PREF='biblia-offline-choice-v1';
  const offlineRevision='rc66-func-01';
  let manifest=null,busy=false,offerPending=false;
  const formatMB=n=>(n/1e6).toLocaleString('pt-BR',{maximumFractionDigits:1})+' MB';
  function readPref(){try{return localStorage.getItem(PREF);}catch(e){return null;}}
  function savePref(v){try{localStorage.setItem(PREF,v);}catch(e){}}
  async function getManifest(){if(!manifest){const r=await fetch('./offline-manifest.json',{cache:'no-cache'});if(!r.ok)throw new Error('Manifesto indisponível');const next=await r.json();if(next.version!==offlineRevision)throw new Error('A versão está sendo atualizada. Recarregue o leitor para gerenciar o novo pacote.');manifest=next;}return manifest;}
  let downloadWorker=null;
  async function workerChoices(){
    if(!('serviceWorker' in navigator)||!window.isSecureContext)throw new Error('O download offline exige HTTPS ou localhost.');
    const registration=await navigator.serviceWorker.getRegistration(location.href);
    const controller=navigator.serviceWorker.controller;
    return [...new Set([registration?.active,controller].filter(w=>w&&w.state!=='redundant'))];
  }
  function workerMessage(worker,type,onMessage,timeout=90000){
    return new Promise((resolve,reject)=>{
      const channel=new MessageChannel();let timer;
      const finish=(fn,value)=>{clearTimeout(timer);channel.port1.close();fn(value);};
      const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>finish(reject,new Error('Sem resposta do gerenciador offline.')),timeout);};
      channel.port1.onmessage=event=>{
        reset();const m=event.data;
        onMessage?.(m);
        if(m.type==='done'){
          if(m.revision===offlineRevision)finish(resolve,m);
          else finish(reject,new Error('Versão anterior ainda ativa.'));
        }else if(m.type==='error')finish(reject,new Error(m.message));
      };
      try{reset();worker.postMessage({type},[channel.port2]);}catch(e){finish(reject,e);}
    });
  }
  async function offlineStatus(){
    for(let attempt=0;attempt<3;attempt++){
      const workers=await workerChoices();
      try{
        if(workers.length)return await Promise.any(workers.map(async worker=>({worker,result:await workerMessage(worker,'BIBLE_OFFLINE_STATUS',null,2400)})));
      }catch(e){if(attempt===2)console.warn('Gerenciador offline:',e);}
      await new Promise(r=>setTimeout(r,350));
    }
    throw new Error('A versão está sendo atualizada. Aguarde e reabra o leitor para gerenciar o pacote.');
  }
  function renderStatus(m){
    const desc=m.complete?'Conteúdo completo disponível offline.':`${m.cached||0} de ${m.total||0} arquivos armazenados.`+(m.cached===m.total?' A integridade do pacote ainda não foi confirmada; atualize o download.':'');
    byId('offlineStatus').textContent=desc;
    byId('offlineSummary').textContent=desc+(Number.isFinite(m.bytes)?` Aproximadamente ${formatMB(m.bytes)} armazenados.`:'')+(manifest?` Conteúdo completo: aproximadamente ${formatMB(manifest.totalBytes)}.`:'');
    byId('offlineDownload').textContent=m.complete?'Download concluído':m.cached?'Completar download':'Baixar tudo';
    byId('offlineDownload').disabled=m.complete;
  }
  async function refreshOffline(){
    try{const m=await getManifest();byId('offlineSize').textContent=`Conteúdo completo: aproximadamente ${formatMB(m.totalBytes)} (${m.files.length} arquivos).`;byId('offlineSummary').textContent=`Conteúdo completo: aproximadamente ${formatMB(m.totalBytes)}. Download opcional.`;
      if(navigator.storage?.estimate)navigator.storage.estimate().then(e=>{if(Number.isFinite(e.quota)&&Number.isFinite(e.usage))byId('offlineSpace').textContent=`Armazenamento deste site: ${formatMB(e.usage)}. Cota disponível estimada: ${formatMB(Math.max(0,e.quota-e.usage))}. O navegador pode exigir espaço adicional.`;}).catch(()=>{});
      if(window.isSecureContext&&'serviceWorker' in navigator){const {result}=await offlineStatus();if(!busy)renderStatus(result);}
      else{byId('offlineStatus').textContent='Download offline disponível em HTTPS ou localhost.';byId('offlineDownload').disabled=true;}
    }catch(e){if(!busy)byId('offlineStatus').textContent=e.message;}
  }
  function showOffline(){const dlg=byId('offlineDialog');if(!dlg||dlg.open)return;dlg.showModal();refreshOffline();}
  window.offerBibleOffline=()=>{if(readPref())return;if(document.readyState==='loading'){offerPending=true;return;}showOffline();};
  // Registra cedo, mesmo antes de o leitor carregar o catálogo.
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();window.__bibleInstallPrompt=event;const b=byId('installBibleButton');if(b)b.textContent='Instalar Bíblia de Estudo';});
  // Captura instalação inclusive quando a aplicação é instalada pelo menu do navegador.
  window.addEventListener('appinstalled',()=>window.offerBibleOffline());
  function later(){if(busy)return;savePref('later');byId('offlineDialog').close();}
  async function download(){
    if(busy)return;busy=true;savePref('download');
    const dl=byId('offlineDownload'),laterButton=byId('offlineLater'),close=byId('offlineClose'),cancel=byId('offlineCancel'),progress=byId('offlineProgress');
    dl.disabled=true;laterButton.disabled=true;close.disabled=true;cancel.hidden=false;progress.hidden=false;progress.value=0;
    byId('offlineStatus').textContent='Preparando download…';
    try{
      await getManifest();
      const {worker,result:ready}=await offlineStatus();
      if(ready.complete){renderStatus(ready);return;}
      downloadWorker=worker;
      // Persistência é uma solicitação: o navegador pode negar.
      if(navigator.storage?.persist)try{await navigator.storage.persist();}catch(e){}
      const status=await workerMessage(worker,'BEFR_OFFLINE_DOWNLOAD',m=>{
        if(m.type!=='progress')return;progress.max=m.total;progress.value=m.finished;
        byId('offlineStatus').textContent=`${m.finished}/${m.total} arquivos · ${formatMB(m.bytes)} de ${formatMB(manifest.totalBytes)}${m.failed?` · ${m.failed} falha(s)`:''}`;
      });
      renderStatus(status);
      if(status.cancelled)byId('offlineStatus').textContent='Download interrompido. Os arquivos concluídos continuam no cache.';
      else if(!status.complete)byId('offlineStatus').textContent=`Download incompleto (${status.cached}/${status.total}). ${status.failed||0} arquivo(s) não puderam ser validados. Os demais foram preservados; tente completar com conexão.`;
    }catch(e){byId('offlineStatus').textContent=e.message;}
    finally{busy=false;downloadWorker=null;dl.disabled=byId('offlineStatus').textContent.startsWith('Conteúdo completo');laterButton.disabled=false;close.disabled=false;cancel.hidden=true;progress.hidden=true;}
  }
  function setup(){
    byId('offlineSettingsButton').addEventListener('click',showOffline);
    document.addEventListener('befr:worker-change',()=>{manifest=null;if(byId('offlineDialog').open&&!busy)refreshOffline();});
    byId('offlineLater').addEventListener('click',later);byId('offlineClose').addEventListener('click',later);
    byId('offlineDialog').addEventListener('cancel',event=>{event.preventDefault();later();});
    byId('offlineDownload').addEventListener('click',download);
    byId('offlineCancel').addEventListener('click',async()=>{try{if(downloadWorker){downloadWorker.postMessage({type:'BEFR_OFFLINE_CANCEL'});byId('offlineStatus').textContent='Cancelando…';}}catch(e){byId('offlineStatus').textContent=e.message;}});
    getManifest().then(m=>{byId('offlineSummary').textContent=`Conteúdo completo: aproximadamente ${formatMB(m.totalBytes)}. Download opcional.`;}).catch(()=>{});
    if(offerPending||window.matchMedia('(display-mode: standalone)').matches||navigator.standalone)window.offerBibleOffline();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup,{once:true});else setup();
})();
