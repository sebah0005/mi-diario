// Todo lo del diario vive en este teléfono (IndexedDB). Este archivo da a app.js
// guardado, fotos, dictado, Claude y archivos, con la misma forma que usaba dentro de Claude.
{
const abierta=new Promise((ok,mal)=>{
  const r=indexedDB.open('mi-diario',1);
  r.onupgradeneeded=()=>{for(const n of ['dias','fotos','ajustes'])r.result.createObjectStore(n)};
  r.onsuccess=()=>ok(r.result);r.onerror=()=>mal(r.error);
});
abierta.catch(()=>{});
const tx=async(n,modo,f)=>{
  const db=await abierta;
  return new Promise((ok,mal)=>{
    const t=db.transaction(n,modo),q=f(t.objectStore(n));
    t.oncomplete=()=>ok(q?.result);
    t.onerror=t.onabort=()=>mal(t.error?.name==='QuotaExceededError'?{code:'quota_exceeded'}:{code:'unavailable'});
  });
};
const lee=(n,k)=>tx(n,'readonly',s=>s.get(k)),pon=(n,k,v)=>tx(n,'readwrite',s=>s.put(v,k)),quita=(n,k)=>tx(n,'readwrite',s=>s.delete(k));
const todos=async n=>{
  const db=await abierta;
  return new Promise((ok,mal)=>{const o=[],t=db.transaction(n);t.objectStore(n).openCursor().onsuccess=e=>{const c=e.target.result;if(c){o.push([c.key,c.value]);c.continue()}};t.oncomplete=()=>ok(o);t.onerror=()=>mal(t.error)});
};
const leeFoto=id=>lee('fotos',id);

// ----- guardado -----
const col={
  doc:k=>({set:async v=>{await pon('dias',k,v);navigator.storage?.persist?.().catch(()=>{})},delete:()=>quita('dias',k)}),
  orderBy(){return this},limit(){return this},
  onSnapshot(f,mal){todos('dias').then(d=>f({docs:d.map(([id,v])=>({id,data:()=>v})),metadata:{fromCache:false}})).catch(e=>mal?.(e))},
};
const assets={
  async upload(b){const id=[...crypto.getRandomValues(new Uint8Array(12))].map(x=>x.toString(16).padStart(2,'0')).join('');await pon('fotos',id,b);return{id,url:URL.createObjectURL(b)}},
  delete:id=>quita('fotos',id),
};

// ----- dictado con el micrófono del teléfono -----
let dictation=null;
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(SR){
  let parcial=()=>{},final=()=>{},estado=()=>{},quiere=false,r=null,mudo=0,fin=null,motivo=null;
  const LANG=/^es/i.test(navigator.language)?navigator.language:'es-MX';
  const acaba=m=>{quiere=false;r=null;estado({state:'idle',reason:m});fin?.();fin=null};
  // Frases cortas encadenadas: en Android el modo continuo repite lo ya dicho.
  const oye=()=>new Promise((ok,mal)=>{
    let abrio=false;motivo=null;
    r=new SR();r.lang=LANG;r.interimResults=true;r.continuous=false;
    r.onstart=()=>{abrio=true;estado({state:'listening'});ok()};
    r.onresult=e=>{let p='';for(let i=e.resultIndex;i<e.results.length;i++){const t=e.results[i][0].transcript;if(e.results[i].isFinal){mudo=0;if(t.trim())final({text:t})}else p+=t}parcial({text:p})};
    r.onerror=e=>{motivo=({'not-allowed':'not_granted','service-not-allowed':'unavailable','language-not-supported':'unavailable','audio-capture':'not_granted',network:'upstream_error'})[e.error]||null;if(e.error==='no-speech')mudo++};
    r.onend=()=>{
      parcial({text:''});
      if(motivo){const m=motivo;acaba(m);if(!abrio)mal({code:m});return}
      if(quiere&&mudo<4)oye().catch(()=>{});else acaba('stopped');
      ok();
    };
    try{r.start()}catch{acaba('upstream_error');mal({code:'upstream_error'})}
  });
  dictation={
    start(){quiere=true;mudo=0;estado({state:'starting'});return oye()},
    stop(){if(!r)return Promise.resolve();quiere=false;estado({state:'finishing'});return new Promise(ok=>{fin=ok;try{r.stop()}catch{acaba('stopped')}setTimeout(()=>{if(fin===ok)acaba('stopped')},4000)})},
    onPartial:f=>parcial=f,onFinal:f=>final=f,onState:f=>estado=f,
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&r){motivo='hidden';quiere=false;try{r.abort()}catch{}}});
}

// ----- Claude, con la clave de la propia persona -----
const sample=async(p,o)=>{
  const clave=await lee('ajustes','clave');
  if(!clave)throw{code:'clave'};
  if(!window.pideAClaude)throw{code:'otro'};
  return window.pideAClaude(clave,p,o);
};

// ----- compartir o guardar un archivo -----
const downloads={save({filename,data}){
  const d=document.getElementById('listo'),q=i=>document.getElementById(i);
  const f=new File([data],filename,{type:data.type||'application/pdf'});
  q('lisn').textContent=filename;
  q('lisc').hidden=!navigator.canShare?.({files:[f]});
  return new Promise((ok,mal)=>{
    let hecho=false;
    q('lisc').onclick=async()=>{try{await navigator.share({files:[f]});hecho=true;d.close()}catch(e){if(e.name!=='AbortError')q('lisc').hidden=true}};
    q('lisg').onclick=()=>{const a=document.createElement('a'),u=URL.createObjectURL(f);a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);hecho=true;d.close()};
    q('lisx').onclick=()=>d.close();
    d.onclose=()=>hecho?ok({status:'saved'}):mal({code:'declined'});
    d.showModal();
  });
}};

// ----- copia de seguridad -----
const a64=b=>new Promise((ok,mal)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=mal;r.readAsDataURL(b)});
async function copia(){
  const p=['{"app":"mi-diario","version":1,"dias":',JSON.stringify((await todos('dias')).map(([,v])=>v)),',"fotos":{'];
  let n=0;
  for(const[id,b]of await todos('fotos'))p.push((n++?',':'')+JSON.stringify(id)+':"'+await a64(b)+'"');
  p.push('}}');
  return new Blob(p,{type:'application/json'});
}
async function restaura(f){
  const j=JSON.parse(await f.text());
  if(j.app!=='mi-diario'||!Array.isArray(j.dias))throw 0;
  for(const[id,b]of Object.entries(j.fotos||{}))if(/^[\w-]+$/.test(id))await pon('fotos',id,new Blob([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],{type:'image/jpeg'}));
  let n=0;
  for(const v of j.dias){
    if(!/^\d{4}-\d\d-\d\d$/.test(v?.date))continue;
    const ya=await lee('dias',v.date);
    if(!ya||(v.updated||0)>(ya.updated||0)){await pon('dias',v.date,v);n++}
  }
  return n;
}

// ----- lo que llega de la versión de Claude -----
// Nunca pisa lo escrito aquí: si el día cambió en los dos lados, se queda todo.
async function recibe(j){
  const antes=await lee('ajustes','recibido')||{},cambios=[],txt=x=>typeof x==='string'?x:'';
  for(const v of j.dias){
    const k=v?.date;if(!/^(19|20)\d\d-\d\d-\d\d$/.test(k))continue;
    const y=await lee('dias',k)||{date:k,title:'',text:'',limpio:'',photos:[],updated:0},r=antes[k]||{text:'',fotos:[]};
    const nuevo=txt(v.text),d={...y,photos:[...y.photos]};
    if(nuevo!==r.text&&nuevo.trim()&&!y.text.includes(nuevo.trim())){
      if(!y.text.trim()){d.text=nuevo;d.limpio=txt(v.limpio)}
      // Lo recibido antes sigue al principio: se cambia por su versión nueva y se conserva lo añadido aquí.
      else if(r.text&&y.text.startsWith(r.text)){d.text=nuevo+y.text.slice(r.text.length);d.limpio=txt(v.limpio)}
      else d.text=y.text.trimEnd()+'\n\n'+nuevo.trim();
    }
    if(!y.title.trim())d.title=txt(v.title).slice(0,140);
    const vistas=[...r.fotos];
    for(const p of Array.isArray(v.photos)?v.photos:[]){
      const b=j.fotos?.[p?.id];
      if(!/^[\w-]{1,100}$/.test(p?.id)||typeof b!=='string'||vistas.includes(p.id)||d.photos.some(q=>q.id===p.id))continue;
      await pon('fotos',p.id,new Blob([Uint8Array.from(atob(b),c=>c.charCodeAt(0))],{type:'image/jpeg'}));
      d.photos.push({id:p.id,w:+p.w||4,h:+p.h||3,cap:txt(p.cap).slice(0,200)});vistas.push(p.id);
    }
    if(d.text!==y.text||d.title!==y.title||d.photos.length!==y.photos.length){d.updated=Date.now();await pon('dias',k,d);cambios.push(d)}
    antes[k]={text:nuevo,fotos:vistas};await pon('ajustes','recibido',antes);
  }
  return cambios;
}

const caps={db:{collection:()=>col},user:{id:async()=>{await abierta;return 'yo'}},assets,sample,downloads,dictation};
window.claude={use:async n=>caps[n]||null};
window.almacen={lee,pon,quita,leeFoto,copia,restaura,recibe};
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
}
