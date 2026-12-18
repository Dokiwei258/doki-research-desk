'use strict';
function revisionPanel(ctx){
 const {$,q,el,btn,api,toast,pref,modal,dialog,text,labelRange,go,block,section,editor,sectionName}=ctx;
 const body=$('oldBlocks'),select=$('baseline'),panel=$('comparing');
 let snap=null,old=null,visible=false,mode=pref('diffMode')||'old',pending=0,typing,activeKey='',filter=$('diffOnly');
 function tidy(s){return (s||'').replace(/\s+/g,' ').trim()}
 function representation(b){
  if(!b)return '';
  const s=b.raw;
  if(b.kind==='table')return command(s,'caption')?.text??s;
  if(b.kind==='figure')return figureInfo(s).cap?.text??s;
  return labelRange(b)?.text??s
 }
 function display(b){
  let s=representation(b);
  if(b&&!['author','equation','entry','code'].includes(b.kind))s=s.replace(/\\%/g,'%');
  return s
 }
 function pairCost(a,b){
  if(a.kind!==b.kind)return -Infinity;
  if(a.label||b.label)return a.label===b.label?18:-Infinity;
  if(a.kind==='entry')return a.name===b.name?18:-Infinity;
  if(tidy(a.raw)===tidy(b.raw))return 13;
  if(!['item','para','highlight','heading'].includes(a.kind))return 3;
  const terms=s=>new Set(s.toLowerCase().match(/[a-z]{3,}|\d+(?:\.\d+)?/g)||[]);
  const x=terms(a.raw),y=terms(b.raw);let same=0;
  for(const word of x)if(y.has(word))same++;
  return .3+7*same*2/(x.size+y.size+1)
 }
 function align(a,b){
  let n=a.length,m=b.length;
  if(n*m>65000)return [...a.map(x=>[x,null]),...b.map(x=>[null,x])];
  let score=Array.from({length:n+1},()=>new Float64Array(m+1)),how=score.map(()=>new Uint8Array(m+1));
  for(let i=1;i<=n;i++)for(let j=1;j<=m;j++){
   const skipA=score[i-1][j],skipB=score[i][j-1],both=score[i-1][j-1]+pairCost(a[i-1],b[j-1]);
   score[i][j]=Math.max(skipA,skipB,both);how[i][j]=both>=Math.max(skipA,skipB)?3:skipA>=skipB?1:2;
  }
  let pairs=[];
  while(n||m){
   const k=!n?2:!m?1:how[n][m];
   pairs.push([k===2?null:a[--n],k===1?null:b[--m]])
  }
  return pairs.reverse();
 }
 function marked(a,b,showBoth){
  const split=s=>s.match(/\\[a-zA-Z]+|[A-Za-z]+(?:['-][A-Za-z]+)*|\d+(?:\.\d+)?|\s+|./gu)||[];
  const x=split(a),y=split(b),node=document.createDocumentFragment();
  if(a===b){node.append(a);return node}
  let prev='';
  function push(tag,t){
   if(tag==='ins'&&!showBoth)return;
   if(prev===tag&&node.lastChild){node.lastChild.appendData?node.lastChild.appendData(t):node.lastChild.lastChild.appendData(t)}
   else node.append(tag?el(tag,'',t):document.createTextNode(t));
   prev=tag
  }
  if(x.length*y.length>900000||x.length+y.length>4500){push('del',a);if(showBoth){node.append(el('br'));push('ins',b)}return node}
  let d=Array.from({length:x.length+1},()=>new Uint32Array(y.length+1));
  for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)d[i][j]=x[i]===y[j]?d[i+1][j+1]+(x[i].trim()?4:1):Math.max(d[i+1][j],d[i][j+1]);
  if((x.length+y.length)>16&&d[0][0]<.87*(x.length+y.length)){
   if(showBoth){
    const old=el('div','wholeOld'),cur=el('div','wholeNew');
    old.append(el('small','','旧稿'),el('del','',a));cur.append(el('small','','当前稿'),el('ins','',b));node.append(old,cur)
   }else node.append(a);
   return node
  }
  let i=0,j=0;
  while(i<x.length||j<y.length){
   if(i<x.length&&j<y.length&&x[i]===y[j]){push('',x[i++]);j++}
   else if(i<x.length&&(j===y.length||d[i+1][j]>=d[i][j+1]))push('del',x[i++]);
   else push('ins',y[j++])
  }
  return node
 }
 function grid(s){
  if(!s)return;
  let t=s.replace(/(?<!\\\\)(?<!\\midrule)\n[ \t]*&/g,' &');
  return dataGrid(t)
 }
 function table(x,y){
  let box=el('div'),g=grid(x.raw),cur=grid(y?.raw);
  if(!g){box.append(el('pre','oldRaw',x.raw));return box}
  const same=cur&&cur.rows.length===g.rows.length&&cur.head.join('|')===g.head.join('|');
  if(cur&&!same)box.append(el('div','shapeNote','表结构已变。旧稿 '+g.head.length+' 列，当前 '+cur.head.length+' 列，按各版表头阅读。'));
  const wrap=el('div','gridWrap'),tab=el('table'),head=el('tr');g.head.forEach(t=>head.append(el('th','',t)));tab.append(head);
  g.rows.forEach((r,i)=>{
   const tr=el('tr');
   r.forEach((v,j)=>{
    const z=same&&cur.rows[i][j],changed=z&&tidy(v.text)!==tidy(z.text),td=el('td',v.bold?'bld':'');
    if(changed){td.append(el('del','',v.text));td.title='当前稿 '+z.text;if(mode==='diff')td.append(el('ins','',z.text))}
    else td.textContent=v.text;
    tr.append(td)
   });tab.append(tr)
  });
  wrap.append(tab);box.append(wrap);return box
 }
 function imgChanged(x,y){
  return x?.kind==='figure'&&y&&(x.image!==figureInfo(y.raw).path||(snap.changedImages||[]).includes(x.image))
 }
 function showPair([x,y],i){
  const changed=!x||!y||tidy(x.raw)!==tidy(y.raw)||!!imgChanged(x,y);
  const c=el('article','oldBlock'+(changed?' changed':''));
  c.dataset.current=y?.key||'';c.dataset.ordinal=i;c.hidden=filter.checked&&!changed;
  const title=el('div','cardTop'),state=!x?'新增':!y?'旧稿独有':changed?'有改动':'相同';
  title.append(el('span','diffState '+(!x?'newOnly':!y?'oldOnly':changed?'altered':''),state),el('span','caption',x?.name||y?.name),el('div','grow'));
  if(y)title.append(btn('定位当前稿',()=>focusEditor(y),'toEditor'));
  c.append(title);
  if(x?.kind==='figure'&&x.image){
   let img=el('img','oldFig');img.alt=x.name;img.loading='lazy';
   img.src='api/image?file='+encodeURIComponent(x.image)+'&w=1000';
   img.onclick=()=>{const big=el('img');big.src=img.src.replace('w=1000','w=2000');dialog('旧稿 · '+x.name,big)};
   c.append(img);
   if(imgChanged(x,y))c.append(el('div','shapeNote','图件内容已更换'))
  }
  const a=display(x),b=display(y),code=['equation','entry','author','code'].includes((x||y).kind);
  const content=el('div','oldBody'+(code?' oldRaw':''));
  if(!x&&mode==='old')content.append(el('span','addNote','此段在当前稿中新增，所选版本没有对应内容。'));
  else if(!y||!x)content.append(el(!y?'del':'ins','',a||b));
  else content.append(marked(a,b,mode==='diff'));
  c.append(content);
  if(x?.kind==='table')c.append(table(x,y));
  if(x){
   const details=el('details','oldSource');details.append(el('summary','','查看旧版 TeX'),el('pre','oldRaw',x.raw));
   if(y&&changed&&a===b&&x.kind!=='table'&&!imgChanged(x,y))details.open=true;
   c.append(details)
  }
  return c
 }
 function focusEditor(y){
  if(innerWidth<=820)document.body.classList.remove('mobile-pdf');
  const card=$(y.key);if(!card)return;
  card.scrollIntoView({block:'start'});const area=card.querySelector('textarea');
  if(area?.clientWidth)area.focus({preventScroll:true});
  q('.card.active',editor).forEach(n=>n.classList.remove('active'));card.classList.add('active');focus(y,true)
 }
 function focus(y,force=false){
  if(!visible||!y)return;
  const card=q('.oldBlock',body).find(x=>x.dataset.current===y.key);if(!card)return;
  activeKey=y.key;
  if(force&&card.hidden){filter.checked=false;applyFilter()}
  q('.oldBlock.picked',body).forEach(n=>n.classList.remove('picked'));card.classList.add('picked');
  const r=card.getBoundingClientRect(),p=body.getBoundingClientRect();
  if(force||r.top<p.top||r.top>p.bottom-Math.min(310,p.height*.5))body.scrollTop+=r.top-p.top-12
 }
 function jump(d){
  const changes=q('.oldBlock.changed',body);if(!changes.length)return;
  const r=body.getBoundingClientRect().top+22;
  let x=d>0?changes.find(e=>e.getBoundingClientRect().top>r):changes.slice().reverse().find(e=>e.getBoundingClientRect().top<r-15);
  x=x||(d>0?changes[0]:changes.at(-1));
  const y=section().blocks.find(b=>b.key===x.dataset.current);if(y)focusEditor(y);
  body.scrollTop+=x.getBoundingClientRect().top-body.getBoundingClientRect().top-12
 }
 function applyFilter(){
  q('.oldBlock',body).forEach(x=>x.hidden=filter.checked&&!x.classList.contains('changed'));
  const z=body.querySelector('.noDiff');if(z)z.hidden=!filter.checked
 }
 function draw(keep=false){
  if(!visible||!old||!snap)return;
  const prev=body.scrollTop,s=section(),label=s.blocks.find(b=>b.kind==='heading')?.label;
  const historic=label?old.sections.find(t=>t.blocks.some(b=>b.kind==='heading'&&b.label===label)):old.sections.find(t=>t.id===s.id);
  const current=s.blocks,prior=historic?.blocks||[];
  const pairs=align(prior,current);
  const blocks=pairs.map(showPair),n=blocks.filter(b=>b.classList.contains('changed')).length;
  const h=el('div','compareHead');
  h.append(el('span','',sectionName(s)),el('span','',n+' 处变化'));
  const desc=el('div','compareDesc');desc.append(el('span','',snap.name+' · '+snap.when),el('div','grow'),el('del','','旧稿差异'));
  if(mode==='diff')desc.append(el('ins','','当前新增'));
  body.classList.toggle('both',mode==='diff');
  body.replaceChildren(h,desc);
  if(!n){const emp=el('p','empty noDiff','本节与所选版本一致。');emp.hidden=!filter.checked;body.append(emp)}
  body.append(...blocks);
  for(const id of ['priorChange','nextChange'])$(id).disabled=!n;
  $('oldMode').classList.toggle('on',mode==='old');$('diffMode').classList.toggle('on',mode==='diff');
  body.scrollTop=keep?prev:0;
  if(keep){const card=q('.oldBlock',body).find(x=>x.dataset.current===activeKey);card?.classList.add('picked')}
  else if(block()&&block()!==s.blocks[0])focus(block())
 }
 function refresh(){clearTimeout(typing);if(visible)typing=setTimeout(()=>draw(true),420)}
 function sectionChanged(){if(!visible)return;activeKey='';draw()}
 async function choose(id){
  let serial=++pending;
  body.replaceChildren(el('p','empty','正在读取对照版本…'));old=null;
  try{
   let snap0=await api('version/'+encodeURIComponent(id));if(serial!==pending)return;
   let m=scan(snap0.files);old=m;snap=snap0;pref('baseline',id);draw()
  }catch(e){if(serial===pending)body.replaceChildren(el('div','empty','无法读取该版本，请刷新版本列表。'+e.message))}
 }
 async function list(id){
  const before=select.value;
  try{
   const items=await api('history');
   const op=(s,v)=>{const o=el('option','',s);o.value=v;return o};
   if(!visible)return;
   const picked=select.value!==before?select.value:null;
   select.replaceChildren();
   for(const [title,roles] of [['初始稿与手动存档',['initial','manual','restore','legacy']],['编译成功',['success']],['自动保存前',['auto']]]){
    const g=el('optgroup');g.label=title;
    for(const v of items.filter(i=>roles.includes(i.role)))g.append(op(v.name+' · '+v.when,v.id));
    if(g.children.length)select.append(g)
   }
   const first=items.find(x=>x.role==='initial')?.id||items.at(-1)?.id;select.value=picked||id||pref('baseline')||first;if(!select.value)select.value=first;
   return choose(select.value)
  }catch(e){toast(e.message)}
 }
 function open(id){
  if(!ctx.visual())return;
  visible=true;panel.hidden=false;$('reader').classList.add('readingOld');$('compareBtn').classList.add('on');document.body.classList.remove('hide-pdf','nav-open');
  if(innerWidth<=820)document.body.classList.add('mobile-pdf');
  list(id)
 }
 function hide(){
  visible=false;panel.hidden=true;$('reader').classList.remove('readingOld');$('compareBtn').classList.remove('on')
 }
 select.onchange=()=>choose(select.value);$('refreshList').onclick=()=>list(select.value);
 $('priorChange').onclick=()=>jump(-1);$('nextChange').onclick=()=>jump(1);
 $('compareBtn').onclick=()=>{if(!visible||innerWidth<=820&&!document.body.classList.contains('mobile-pdf'))open();else{hide();ctx.openPDF()}};
 $('toPDF').onclick=()=>{hide();ctx.openPDF()};$('closeCompare').onclick=()=>{hide();ctx.hidePDF()};
 filter.onchange=()=>{applyFilter();body.scrollTop=0};
 for(const k of ['old','diff'])$(k+'Mode').onclick=()=>{mode=k;pref('diffMode',k);draw(true);if(activeKey)focus(block())};
 function reviewPair(a,b){
  const both=marked(a,b,true),left=el('div'),right=el('div');
  for(const part of Array.from(both.childNodes)){
   if(part.nodeType===3){left.append(part.data);right.append(part.data)}
   else if(part.tagName==='DEL')left.append(part);
   else if(part.tagName==='INS')right.append(part)
  }
  // Keep the exact text when a major rewrite cannot be safely aligned word by word.
  if(left.textContent!==a||right.textContent!==b){left.textContent=a;right.textContent=b}
  return [left,right]
 }
 return {open,hide,focus,sectionChanged,refresh,reviewPair,get visible(){return visible}}
}
