/* O catálogo é essencial; notas e marcadores não bloqueiam a leitura. */
(() => {
  const retry=document.getElementById('startupRetry');
  const status=document.getElementById('startupMessage');
  let busy=false;
  async function bootstrap(){
    if(busy)return;
    busy=true;retry.hidden=true;status.textContent='Carregando o leitor…';
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),12000);
    try{
      const res=await fetch('./dados/catalogo.json',{signal:controller.signal});
      if(!res.ok)throw Error('Catálogo indisponível');
      const catalog=await res.json();
      if(!Array.isArray(catalog.sections)||!catalog.sections.length)throw Error('Catálogo inválido');
      window.__BIBLIA_CATALOGO=catalog;
      await new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src='./js/leitor.js?v=rc66-func-01';
        script.onload=()=>typeof window.showView==='function'?resolve():reject(Error('Leitor não inicializado'));
        script.onerror=()=>{script.remove();reject(Error('Leitor indisponível'));};
        document.body.appendChild(script);
      });
      document.querySelectorAll('[data-reader-gate]').forEach(el=>el.removeAttribute('inert'));
    }catch(error){
      console.warn('Inicialização:',error);
      status.textContent='Não foi possível iniciar o leitor. Verifique sua conexão ou o download offline e tente novamente.';
      retry.hidden=false;
    }finally{clearTimeout(timeout);busy=false;}
  }
  retry.addEventListener('click',bootstrap);
  bootstrap();
})();
if('serviceWorker' in navigator&&window.isSecureContext){
  window.addEventListener('load',()=>{
    const startedWithController=Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange',()=>{
      document.dispatchEvent(new Event('befr:worker-change'));
      if(startedWithController)document.getElementById('appUpdateNotice').hidden=false;
    });
    navigator.serviceWorker.register('./service-worker.js',{updateViaCache:'none'}).catch(console.warn);
  });
}
