<script>(function(){
if(window.__prefillPortalBridge)return;
window.__prefillPortalBridge=true;
const base=location.pathname.match(/^(\/code\/portal\/[^/]+\/\d+|\/portal\/[^/]+\/\d+)/)?.[0]||'';
const send=(type,data={})=>parent.postMessage({type:'prefill-portal-'+type,...data},location.origin);
const clean=v=>String(v??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,500);
const route=()=>location.pathname.slice(base.length)||'/';
const reportRoute=()=>{send('route',{path:route()+location.search+location.hash});send('title',{title:clean(document.title)});};
for(const method of ['log','warn','error','info','debug']){
 const original=console[method];
 console[method]=function(...args){
  try{send('console',{level:method,message:clean(args.map(v=>typeof v==='string'?v:JSON.stringify(v)).join(' '))});}catch{}
  return original.apply(this,args);
 };
}
addEventListener('error',e=>send('console',{level:'error',message:clean(e.message)}));
addEventListener('unhandledrejection',e=>send('console',{level:'error',message:clean(e.reason)}));
const safeUrl=u=>{try{const x=new URL(String(u),location.href);return x.origin===location.origin?x.pathname.replace(base,'')||'/':x.origin+x.pathname;}catch{return '';}};
const fetchOriginal=window.fetch;
if(fetchOriginal)window.fetch=async function(input,init){
 const url=safeUrl(input instanceof Request?input.url:input);
 const start=performance.now();
 try{const res=await fetchOriginal.call(this,input,init);send('network',{url,status:res.status,ms:Math.round(performance.now()-start)});return res;}
 catch(e){send('network',{url,status:0,ms:Math.round(performance.now()-start)});throw e;}
};
const xhrOpen=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(method,url,...rest){
 const start=performance.now();
 this.addEventListener('loadend',()=>send('network',{url:safeUrl(url),status:this.status,ms:Math.round(performance.now()-start)}),{once:true});
 return xhrOpen.call(this,method,url,...rest);
};
for(const method of ['pushState','replaceState']){
 const original=history[method];
 history[method]=function(...args){const result=original.apply(this,args);reportRoute();return result;};
}
addEventListener('popstate',reportRoute);addEventListener('hashchange',reportRoute);
let annotate=false;
let hover=null,hoverTarget=null;
const selected=new Map();
let elementId=0;
function outline(rect,color){
 const box=document.createElement('div');
 box.dataset.prefillOverlay='true';
 box.style.cssText='all:initial!important;position:fixed!important;pointer-events:none!important;z-index:2147483647!important;box-sizing:border-box!important;';
 box.style.setProperty('border','2px solid '+color,'important');
 for(const [key,value] of Object.entries({left:rect.left,top:rect.top,width:rect.width,height:rect.height}))box.style.setProperty(key,value+'px','important');
 document.documentElement.appendChild(box);
 return box;
}
function clearHover(){if(hover){hover.remove();hover=null;}hoverTarget=null;}
function clearSelection(){clearHover();for(const item of selected.values())item.box.remove();selected.clear();}
document.addEventListener('pointermove',e=>{
 if(!annotate)return;
 const el=e.target;if(!(el instanceof Element)||el.closest('[data-prefill-overlay]'))return;
 if(el===hoverTarget)return;
 clearHover();hoverTarget=el;hover=outline(el.getBoundingClientRect(),'#4385f5');
},true);
document.addEventListener('pointerleave',clearHover,true);
let repositionPending=false;
function reposition(){
 if(repositionPending)return;repositionPending=true;
 requestAnimationFrame(()=>{
  repositionPending=false;
  function place(box,el){
   const r=el.getBoundingClientRect();
   for(const [key,value] of Object.entries({left:r.left,top:r.top,width:r.width,height:r.height}))box.style.setProperty(key,value+'px','important');
  }
  if(hover&&hoverTarget&&hoverTarget.isConnected)place(hover,hoverTarget);else clearHover();
  for(const [id,item] of selected){
   if(!item.el.isConnected){item.box.remove();selected.delete(id);send('element-remove',{elementId:id});}
   else place(item.box,item.el);
  }
 });
}
addEventListener('scroll',reposition,true);addEventListener('resize',reposition);
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&annotate){annotate=false;clearSelection();send('annotation-mode',{enabled:false});}
},true);
function selector(el){
 if(el.id)return '#'+CSS.escape(el.id);
 let parts=[];
 while(el&&el.nodeType===1&&parts.length<4){
  let part=el.tagName.toLowerCase();
  if(el.parentElement){const peers=[...el.parentElement.children].filter(x=>x.tagName===el.tagName);if(peers.length>1)part+=':nth-of-type('+(peers.indexOf(el)+1)+')';}
  parts.unshift(part);el=el.parentElement;
 }
 return parts.join(' > ');
}
async function snapshot(){
 const width=Math.min(innerWidth,2400),height=Math.min(innerHeight,1800);
 const clone=document.documentElement.cloneNode(true);
 const source=[document.documentElement,...document.documentElement.querySelectorAll('*')];
 const dest=[clone,...clone.querySelectorAll('*')];
 if(source.length>6000)throw Error('Page is too large to capture');
 const props=['display','position','top','left','right','bottom','width','height','box-sizing','color','background-color','font-family','font-size','font-weight','line-height','text-align','border','border-radius','padding','margin','flex','flex-direction','justify-content','align-items','gap','overflow','opacity','transform','white-space'];
 source.forEach((el,i)=>{
  const d=dest[i];if(!d)return;
  if(el.hasAttribute('data-prefill-overlay')||['SCRIPT','LINK','STYLE','IFRAME','VIDEO'].includes(el.tagName)){d.remove();return;}
  for(const attr of [...d.attributes])if(attr.name!=='style')d.removeAttribute(attr.name);
  const style=getComputedStyle(el);
  d.setAttribute('style',props.map(p=>p+':'+style.getPropertyValue(p)).join(';'));
  if(el instanceof HTMLInputElement){d.removeAttribute('value');d.setAttribute('value','');}
  if(el instanceof HTMLTextAreaElement)d.textContent='';
  if(el.tagName==='IMG'||el.tagName==='CANVAS')d.remove();
 });
 clone.setAttribute('xmlns','http://www.w3.org/1999/xhtml');
 const xml=new XMLSerializer().serializeToString(clone);
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><foreignObject width="100%" height="100%">'+xml+'</foreignObject></svg>';
 const image=new Image();
 await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('Snapshot unavailable'));image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);});
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 canvas.getContext('2d').drawImage(image,0,0);
 return canvas.toDataURL('image/png');
}
addEventListener('message',async e=>{
 if(e.source!==parent||e.origin!==location.origin||e.data?.type!=='prefill-portal-command')return;
 const {command,id}=e.data;
 if(command==='annotate'){annotate=!!e.data.enabled;if(!annotate)clearSelection();}
 if(command==='deselect'){const box=selected.get(e.data.elementId);if(box)box.box.remove();selected.delete(e.data.elementId);}
 if(command==='clear-selection')clearSelection();
 if(command==='back')history.back();
 if(command==='forward')history.forward();
 if(command==='reload')location.reload();
 if(command==='navigate'){
  const path=e.data.path;
  if(typeof path==='string'&&path.startsWith('/')&&!path.startsWith('//')&&!path.includes('..'))location.href=base+path;
 }
 if(command==='snapshot'){
  try{send('snapshot',{id,image:await snapshot()});}catch(err){send('snapshot',{id,error:clean(err.message)});}
 }
});
document.addEventListener('click',e=>{
 if(!annotate)return;
 const el=e.target;if(!(el instanceof Element))return;
 e.preventDefault();e.stopImmediatePropagation();clearHover();
 for(const [id,item] of selected){
  if(item.el===el){item.box.remove();selected.delete(id);send('element-remove',{elementId:id});return;}
 }
 const id=++elementId;selected.set(id,{el,box:outline(el.getBoundingClientRect(),'#4385f5')});
 const rect=el.getBoundingClientRect();
 const sensitive=!!el.closest('input,textarea,[contenteditable], [type=password]');
 const css=getComputedStyle(el);
 const styles=['display','position','color','background-color','font-size','font-family','padding','margin','border'].map(k=>k+': '+css.getPropertyValue(k)).join('; ').slice(0,350);
 const source=el.closest('[data-source-file]');
 const context={elementId:id,source:source?.getAttribute('data-source-file')||'',line:Number(source?.getAttribute('data-source-line'))||undefined,viewport:{width:innerWidth,height:innerHeight},styles,selector:selector(el),tag:el.tagName.toLowerCase(),role:el.getAttribute('role')||'',label:el.getAttribute('aria-label')||'',text:sensitive?'':clean(el.innerText||'').slice(0,120),path:route(),rect:{x:Math.round(rect.x),y:Math.round(rect.y),width:Math.round(rect.width),height:Math.round(rect.height)}};
 send('element',context);
},true);
addEventListener('DOMContentLoaded',()=>{
 reportRoute();send('ready');
 let lastTitle=document.title;
 if(document.head)new MutationObserver(()=>{
  if(lastTitle!==document.title){lastTitle=document.title;send('title',{title:clean(lastTitle)});}
 }).observe(document.head,{childList:true,subtree:true,characterData:true});
});
})();</script>
