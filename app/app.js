'use strict';
(()=>{
const $=id=>document.getElementById(id), q=(s,root=document)=>Array.from(root.querySelectorAll(s));
const el=(tag,cls='',txt='')=>{const x=document.createElement(tag);x.className=cls;x.textContent=txt;return x};
const btn=(txt,fn,cls='')=>{const x=el('button',cls,txt);x.type='button';x.onclick=fn;return x};
const link=(txt,url)=>{let x=el('a','choice',txt);x.href=url;x.target='_blank';x.rel='noopener';return x};
const pref=(k,v)=>{try{return v===undefined?localStorage.getItem('library.'+location.pathname+k):localStorage.setItem('library.'+location.pathname+k,String(v))}catch{}};
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const nl=s=>(s.match(/\n/g)||[]).length;
const cut=(s,a,b,val)=>s.slice(0,a)+val+s.slice(b);
const pages=$('pages'),editor=$('editor'),modal=$('modal'),mb=$('modalBody'),nav=$('nav');
let db,model,src=null,sourceFile=MAIN,sec='front',current='',field=null,navKind='sections',pos=1,zoom=1,follow=pref('follow')!=='0';
let gen=0,saved=0,saving=null,building=false,queued=false,stale=false,fail=null,locked=false,ready=false,stopped=false;
let saveTimer,buildTimer,toastTimer,io,disconnected=false,problem=null;
const tagFor={para:'¶',item:'¶',title:'T',author:'A',abstract:'A',keywords:'K',heading:'§',figure:'Fig',table:'Tab',equation:'ƒ',highlight:'H',entry:'@',code:'{ }'};
const files=()=>src?{...src}:model.build();
const section=()=>model.sections.find(x=>x.id===sec)||model.sections[0];
const block=()=>model.all.find(x=>x.key===current)||section().blocks[0];
const pdf=()=>db?.preview;
const storageKey='library.draft.'+location.host+location.pathname;
function toast(msg){clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,3400)}
function dialog(title,...items){$('modalTitle').textContent=title;mb.replaceChildren(...items);mb.scrollTop=0;if(!modal.open)modal.showModal();return mb}
function close(){modal.close()}
$('close').onclick=close;
const text=t=>el('p','',t);
const row=(...items)=>{let x=el('div','row');x.append(...items);return x};
function download(name,s){
 const a=el('a');a.href=URL.createObjectURL(new Blob([s],{type:'text/plain;charset=utf-8'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
}
function draftExport(f=files()){
 dialog('下载当前草稿',text('逐个下载以下文件，可以保留浏览器中的内容，包括尚未写入磁盘的改动。'),...Object.keys(f).map(k=>btn(k+' ↓',()=>download(k,f[k]),'choice')))
}
async function api(path,data,blob){
 let r;
 try{
  r=await fetch('api/'+path,data===undefined?{cache:'no-store'}:{method:'POST',headers:{'X-Desk-Editor':'1','Content-Type':blob?'application/octet-stream':'application/json'},body:blob?data:JSON.stringify({version:db.version,...data})})
 }catch{throw Error(location.hostname==='127.0.0.1'?'连接中断。请双击「启动论文工作台」后在此页重试保存。':'与主机的连接已中断。请保留本页，检查两台电脑的 Tailscale 和主机工作台，恢复后重试保存。')}
 let x=await r.json().catch(()=>({error:'请求失败 '+r.status}));
 if(!r.ok){const e=Error(x.error||'请求失败');e.status=r.status;throw e}return x
}
function notice(msg,...acts){$('alert').hidden=!msg;$('alert').replaceChildren(msg||'',...acts)}
function issue(err){
 problem=err;
 if(err.status===409)locked=true;
 if(locked){
  notice(err.message,btn('下载草稿',()=>draftExport()),btn('比较磁盘稿',compareDisk),btn('重新载入',()=>{if(confirm('放弃本页未保存的更改，载入磁盘稿？')){saved=gen;clearDraft();location.reload()}}))
 }else{
  disconnected=true;notice(err.message,btn('重试保存',()=>save(true)),btn('下载草稿',()=>draftExport()))
 }
 badge()
}
async function compareDisk(){
 try{
 const disk=await api('state'),local=files();
 const view=el('div','comparison');
 function show(k){view.replaceChildren();for(const [nm,data] of [['本页草稿',local],['磁盘稿',disk]]){let ta=el('textarea','historyText');ta.readOnly=true;ta.value=data[k];const x=el('div');x.append(text(nm),ta);view.append(x)}}
 show(MAIN);dialog('稿件发生冲突',row(...Object.keys(local).map(k=>btn(k,()=>show(k),'secondary'))),view,btn('下载本页草稿',()=>draftExport(local),'primary'))
 }catch(e){toast(e.message)}
}
let net={},connectionLost=false;
function badge(){
 const dirty=gen!==saved;
 $('saveBadge').className='status '+(problem?'bad':dirty?'busy':'');
 $('saveBadge').textContent=stopped?'已停止':locked?'版本冲突':problem?'保存异常':saving?'保存中…':dirty?'等待保存':(net.remote?'已保存到主机':'已保存到本机');
 $('compile').textContent=building?'编译中…':'▶　编译';
 $('compile').disabled=building||stopped||locked||!ready;
 const p=pdf(), old=!p||p.tex!==db?.tex||stale;
 $('buildState').textContent=building?'正在编译全文…':fail?'编译失败 · 查看日志':!p?'尚未编译':old?'待编译 · 上次成功的 PDF':(p.warnings.length?p.warnings.length+' 条提醒 · ':'已编译 · ')+p.sizes.length+' 页 · '+p.seconds+' 秒';
 $('buildState').className=fail?'bad':'';
 $('savePDF').textContent=old&&p?'下载上次 PDF ↓':'下载 PDF ↓';
 $('savePDF').hidden=$('pop').hidden=!p;
}
function keepDraft(){
 try{sessionStorage.setItem(storageKey,JSON.stringify({base:db.version,files:files(),when:new Date().toLocaleString()}))}catch{}
}
function clearDraft(){try{sessionStorage.removeItem(storageKey)}catch{}}
function changed(k){
 compare.refresh();gen++;if(k!==HI){stale=true;clearTimeout(buildTimer);if($('auto').checked&&!locked)buildTimer=setTimeout(()=>{buildTimer=null;build(false)},2100)}
 keepDraft();badge();clearTimeout(saveTimer);if(!locked)saveTimer=setTimeout(()=>save(),650);
}
async function save(force=false){
 clearTimeout(saveTimer);
 if(!ready||stopped||locked)return false;
 if(saving){if(!await saving)return false;return saved===gen||save(force)}
 if(saved===gen&&!force&&!problem)return true;
 saving=(async()=>{
  try{
   do{
    const n=gen,f=files(),res=await api('save',{files:f});
    saved=n;db.files=f;Object.assign(db,res);
    if(gen===saved){clearDraft();stale=false}else keepDraft();
    if(disconnected){problem=null;disconnected=false;notice('')}
   }while(gen!==saved);
   return true
  }catch(e){issue(e);return false}
 })();badge();
 try{return await saving}finally{saving=null;badge()}
}
async function build(manual=true){
 if(!ready||stopped||locked)return;
 if(building){queued=true;return}
 clearTimeout(buildTimer);buildTimer=null;building=true;badge();
 try{
  if(!await save())return;
  const rev=db.tex;
  if(!manual&&rev===pdf()?.tex&&!stale){fail=null;notice('');return}
  const res=await api('build',{});
  if(res.stale||rev!==db.tex||stale){
   if(res.stale&&rev===db.tex&&!stale)await save(true);
   if($('auto').checked&&!locked&&!buildTimer)queued=true;return
  }
  if(res.ok){
   db.preview=res.preview;fail=null;if(!problem)notice('');renderPages();refreshLocations();
   if(manual&&pdf().warnings.length)toast('编译完成，点击右下方状态查看提醒。')
  }else{
   fail=res;const acts=[btn('日志',showLog),btn('版本',versions)];
   if(res.line)acts.unshift(btn('定位第 '+res.line+' 行',()=>sourceMode(MAIN,res.line)));
   if(!problem)notice('编译失败 · '+res.message+'　已保留上次成功的 PDF。',...acts)
  }
 }catch(e){issue(e)}
 finally{building=false;badge();if(queued){queued=false;build(false)}}
}
function showLog(){
 const p=pdf(),r=fail||p;
 if(!r)return toast('请先编译。');
 const a=[text(r.message||p.when+'　·　'+p.sizes.length+' 页　·　'+p.seconds+' 秒')];
 if(r.line)a.push(btn('打开第 '+r.line+' 行',()=>{close();sourceMode(MAIN,r.line)},'primary'));
 if(r.warnings?.length)a.push(el('pre','',r.warnings.join('\n')));
 a.push(el('pre','',r.log||''),link('完整日志 ↗','api/log'));
 dialog(fail?'编译失败':'编译记录',...a)
}
function offsetOf(b){
 let start=b.start,line=b.line;
 for(const x of model.ordered[b.file]){
  if(x===b)break;
  if(x.raw!==x.initial){start+=x.raw.length-x.initial.length;line+=nl(x.raw)-nl(x.initial)}
 }
 return {start,line,end:start+b.raw.length}
}
function closestBlock(file,line){
 let score=Infinity,out=null;
 for(let x of model.ordered[file]){
  const l=offsetOf(x).line,d=line<l?l-line:Math.max(0,line-l-nl(x.raw));
  if(d<score){score=d;out=x}if(!d)break
 }return out
}
function where(b){$('where').textContent=b?b.file+'  ·  L'+offsetOf(b).line+(b.label?'  ·  '+b.label:''):''}
function jumpSourceLine(line){
 let x=$('sourceArea');if(!x)return;
 let n=clamp(Number(line)||1,1,nl(x.value)+1),a=0;
 for(let i=1;i<n;i++)a=x.value.indexOf('\n',a)+1;
 let b=x.value.indexOf('\n',a);if(b<0)b=x.value.length;
 x.focus();x.setSelectionRange(a,b);
 const mirror=el('div','sourceArea');Object.assign(mirror.style,{position:'fixed',width:x.clientWidth+'px',height:'auto',minHeight:'0',visibility:'hidden',overflowWrap:'break-word',border:'none'});
 mirror.textContent=x.value.slice(0,a)+'|';document.body.append(mirror);x.scrollTop=Math.max(0,mirror.offsetHeight-x.clientHeight*.28-23);mirror.remove();
 $('where').textContent=sourceFile+'  ·  L'+n
}
function parse(f){try{model=scan(f);return true}catch(e){toast(e.message);return false}}
function sourceMode(file,line){
 if(compare.visible)compare.hide();
 if(!src)src=model.build();
 sourceFile=file&&Object.hasOwn(src,file)?file:MAIN;editor.replaceChildren();editor.className='full';switchUI();
 const tabs=el('div','fileTabs');
 for(let k of Object.keys(src))tabs.append(btn(k,()=>sourceMode(k,1),k===sourceFile?'on':''));
 const goto=btn('跳行',()=>{const n=prompt('输入行号');if(n)jumpSourceLine(n)});
 tabs.append(goto);
 const x=el('textarea','sourceArea');x.id='sourceArea';x.value=src[sourceFile];x.spellcheck=false;x.setAttribute('aria-label',sourceFile);
 x.oninput=()=>{src[sourceFile]=x.value;changed(sourceFile);readPos()};
 function readPos(){const l=1+nl(x.value.slice(0,x.selectionStart));$('where').textContent=sourceFile+'  ·  L'+l;return l}
 x.onkeyup=readPos;x.onclick=()=>{const l=readPos();if(follow&&sourceFile===MAIN)showLocation(findLine(l))};
 x.onfocus=()=>field=x;editor.append(tabs,x);field=x;jumpSourceLine(line||1)
}
function leaveSource(atCursor=false){
 if(!src)return true;
 const l=1+nl($('sourceArea').value.slice(0,$('sourceArea').selectionStart));
 if(!parse(src))return false;
 src=null;if(atCursor){const b=closestBlock(sourceFile,l);if(b){current=b.key;sec=b.sec}}
 return true
}
function switchUI(){
 $('visual').classList.toggle('on',!src);$('source').classList.toggle('on',!!src);
 $('addBtn').disabled=!!src;
 let i=model.sections.indexOf(section());
 $('prevSec').disabled=i===0;$('nextSec').disabled=i===model.sections.length-1;
}
function sectionName(s){return (/^\d/.test(s.id)?s.id+'　':'')+s.cn}
function renderNav(reveal=false){
 let savedTop=nav.scrollTop;nav.replaceChildren();
 let keyword=$('search').value.trim().toLowerCase();
 q('#navTabs button').forEach(x=>x.classList.toggle('on',!keyword&&x.dataset.kind===navKind));
 let c=model.counter;$('counts').textContent=(c.figure||0)+' 图　·　'+(c.table||0)+' 表　·　'+(c.equation||0)+' 公式';
 let active;
 if(!keyword&&navKind==='sections'){
  for(let s of model.sections){
   if(s.id==='1'||s.id==='hi')nav.append(el('div','kind',s.id==='1'?'论 文 正 文':'投 稿 与 排 版'));
   let b=btn('',()=>go(s.id),s.level?'sub':'major');b.dataset.sec=s.id;
   if(/^\d/.test(s.id))b.append(el('i','',s.id));
   b.append(el('span','',s.cn));b.title=s.title;if(s.id===sec){b.classList.add('on');active=b}
   nav.append(b)
  }
 }else{
  let blocks=model.all.filter(x=>keyword?[x.raw,x.name,x.label||''].join(' ').toLowerCase().includes(keyword):x.kind===navKind);
  if(keyword)nav.append(el('div','kind',blocks.length+' 个匹配区块'));
  for(let x of blocks){
   const s=model.sections.find(s=>s.id===x.sec);
   let b=btn(x.name,()=>go(x.sec,x.key,true,keyword),'result');
   b.append(el('small','',sectionName(s)));
   if(keyword){const i=Math.max(0,x.raw.toLowerCase().indexOf(keyword));b.append(el('small','',(i>14?'…':'')+x.raw.slice(Math.max(0,i-14),i+38)+'…'))}
   if(x.key===current){b.classList.add('on');active=b}
   b.title=x.label||x.name;nav.append(b)
  }
 }
 nav.scrollTop=savedTop;
 if(active&&reveal)active.scrollIntoView({block:'nearest'})
}
function go(id,key='',sync=true,term=''){
 if(!leaveSource())return;
 sec=id;sec=section().id;
 const b=section().blocks.find(x=>x.key===key)||section().blocks[0];
 current=b?.key||'';field=null;pref('sec',sec);document.body.classList.remove('nav-open','mobile-pdf');
 renderNav(true);renderEditor();where(b);compare.sectionChanged();
 if(key&&b){
  let card=document.getElementById(b.key);card?.classList.add('active');
  if(card){if(card.classList.contains('authorFold'))card.querySelector('button:not(.pageBtn)')?.click();fitAll();editor.scrollTop=card.getBoundingClientRect().top-editor.getBoundingClientRect().top+editor.scrollTop-14;
   if(term){const x=q('textarea,input',card).find(x=>x.value.toLowerCase().includes(term));if(x){const a=x.value.toLowerCase().indexOf(term);x.focus({preventScroll:true});x.setSelectionRange(a,a+term.length)}}
  }
 }
 if(sync&&follow&&b)locate(b);
}
function step(d){
 if(!leaveSource())return;
 let x=model.sections[model.sections.indexOf(section())+d];if(x)go(x.id)
}


function fit(t){if(!t.clientWidth)return;t.style.height='auto';t.style.height=(t.scrollHeight+3)+'px'}
function fitAll(){q('.card textarea',editor).forEach(fit)}
function labelRange(b){
 const s=b.raw;
 if(['title','heading','author'].includes(b.kind))return braces(s,0);
 if(b.kind==='abstract')return trimRange(s,16,s.lastIndexOf('\\end{abstract}'));
 if(b.kind==='keywords')return trimRange(s,s.indexOf('Keywords:}')+10,s.length-1);
 if(b.kind==='highlight'&&s.startsWith('- '))return trimRange(s,2,s.length);
 if(b.kind==='item')return trimRange(s,5,s.length);
 if(b.kind==='equation'){
  let a=s.indexOf('}')+1,end=s.lastIndexOf('\\end{'),p=s.indexOf('\\label{');
  if(p>=a&&p<end){let k=braces(s,p);if(k&&!s.slice(k.b+1,end).trim())end=p;else if(k&&!s.slice(a,p).trim())a=k.b+1}
  return trimRange(s,a,end)
 }
 return {a:0,b:s.length,text:s}
}
function encodeText(s){return s.replace(/(?<!\\)([%&])/g,'\\$1')}
function activate(b,x){
 if(current!==b.key){q('.card.active').forEach(e=>e.classList.remove('active'));current=b.key}
 field=x;where(b);if(compare.visible)compare.focus(b);else if(follow)locate(b,true);
}
function makeCard(b,raw=false){
 const base=b.raw,card=el('article','card'),top=el('div','cardTop'),inner=el('div','inner'),edits=new Map();
 card.id=b.key;card.dataset.kind=b.kind;card.append(top,inner);
 const line=el('span','line','L'+offsetOf(b).line);
 top.append(el('span','tag',tagFor[b.kind]||'¶'),el('span','caption',b.name),el('div','grow'),line);
 const page=btn('',()=>{openPDF(b)},'pageBtn');top.append(page);updateLocation(b,page);
 const special=['code','entry'].includes(b.kind);
 function replaceCard(mode){let fresh=makeCard(b,mode);card.replaceWith(fresh);field=null;fitAll()}
 if(b.kind==='author'&&!raw){
  card.classList.add('authorFold');
  const open=btn('展开',()=>{card.classList.toggle('authorFold');open.textContent=card.classList.contains('authorFold')?'展开':'收起';fitAll()});
  top.insertBefore(el('span','authText',braces(b.raw,0)?.text.split('\\\\')[0].replace(/\$\^\{.*?\}\$/g,'')||''),line);
  top.append(open)
 }
 if(!raw&&studioTools.valid(b))top.append(btn('AI',()=>studioTools.open(b),'blockAI'));
 if(!special)top.append(btn(raw?'分块':'TeX',()=>replaceCard(!raw),raw?'on':''));
 if(['para','item','entry','highlight','equation','figure','table'].includes(b.kind)){
  const del=btn('×',()=>{
   dialog('删除'+b.name+'？',text('这会从工作稿中删除当前区块。历史版本和原始图件仍会保留。删除前请检查相应引用。'),el('pre','',b.raw.slice(0,350)),row(btn('取消',close,'secondary'),btn('确认删除',()=>{
    const f=files(),p=offsetOf(b),adj=section().blocks.indexOf(b);
    f[b.file]=cut(f[b.file],p.start,p.end,'');
    if(parse(f)){close();changed(b.file);go(sec,section().blocks[Math.max(0,adj-1)]?.key,false)}
   },'primary')))
  },'del');del.title='删除这个区块';del.setAttribute('aria-label','删除'+b.name);top.append(del)
 }
 function patch(r,v){
  edits.set(r.a,{...r,v});
  let s=base;
  for(let a of [...edits.values()].sort((a,b)=>b.a-a.a))s=cut(s,a.a,a.b,a.v);
  b.raw=s;changed(b.file);
  if(b.kind==='heading'&&!raw&&sec!=='end'){section().cn=v;editor.querySelector('h1').textContent=v;renderNav()}
  if(raw){
   if(b.kind==='figure'){b.label=figureInfo(s).key;b.image=figureInfo(s).path}
   else if(['equation','table'].includes(b.kind))b.label=command(s,'label')?.text
  }
 }
 function area(r,cls='',name=b.name){
  if(!r||r.a<0||r.b<r.a)r={a:0,b:base.length,text:base};
  const x=el('textarea',cls),plain=cls!=='code'&&b.file.endsWith('.tex')&&!/(?<!\\)%/.test(r.text);
  x.value=plain?r.text.replace(/\\%/g,'%'):r.text;x.rows=1;x.spellcheck=false;x.setAttribute('aria-label',name);
  x.onfocus=()=>activate(b,x);
  const stat=el('div','words');
  function count(){
   if(b.kind==='highlight'){let n=Array.from(x.value).length;stat.textContent=n+' / 85 字符';stat.classList.toggle('bad',n>85)}
   else stat.textContent=(x.value.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g)||[]).length+' 词'
  }
  x.oninput=()=>{patch(r,plain?encodeText(x.value):x.value);fit(x);count()};
  inner.append(x);
  if(!raw&&['abstract','para','item','highlight'].includes(b.kind)){count();inner.append(stat)}
  return x
 }
 if(raw||special){area(null,'code');return card}
 if(b.kind==='table'){
  const grid=dataGrid(base),cap=command(base,'caption');
  if(!grid||!cap){area(null,'code');return card}
  inner.append(el('label','field','表题'));area(cap,'','表题');
  const wrap=el('div','gridWrap'),table=el('table'),head=el('tr');
  for(let t of grid.head)head.append(el('th','',t));
  table.append(head);
  const widths=grid.head.map((h,i)=>clamp(Math.max(...grid.rows.map(r=>r[i].text.length))*7+21,55,280));
  grid.rows.forEach((cells,i)=>{
   const tr=el('tr');cells.forEach((cell,j)=>{
    const td=el('td'),x=el('input',cell.bold?'bold':'');x.disabled=cell.locked;x.value=cell.text;x.spellcheck=false;
    x.setAttribute('aria-label','第 '+(i+1)+' 行 '+grid.head[j]);x.title=cell.text;x.style.minWidth=widths[j]+'px';
    x.onfocus=()=>activate(b,x);x.oninput=()=>{patch(cell,encodeText(x.value));x.title=x.value};
    x.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();table.rows[i+2]?.cells[j].firstChild.focus()}};
    td.append(x);tr.append(td)
   });table.append(tr)
  });wrap.append(table);inner.append(wrap,el('div','words','可直接编辑数据格 · 表头为简写，原表头和加粗格式在 TeX 中修改'));
 }else if(b.kind==='figure'){
  const info=figureInfo(base);
  if(!info.file||!info.cap){area(null,'code');return card}
  const img=el('img'),file=el('input'),name=el('span','filename',info.path);
  const url=(path,w)=>'api/image?file='+encodeURIComponent(path)+'&w='+w;
  img.alt=b.name;img.loading='lazy';img.src=url(info.path,1080);
  img.onclick=()=>{const big=el('img');big.src=url(name.textContent,2000);big.alt=b.name;dialog(b.name,big,text(name.textContent))};
  file.type='file';file.accept='.png,.jpg,.jpeg,.pdf';file.hidden=true;
  const change=btn('替换图片',()=>file.click(),'secondary mini');
  function adoptFigure(filename){
   const path='figures/original/'+filename;
   patch(info.file,info.real?filename:path);b.image=path;name.textContent=path;img.src=url(path,1080)
  }
  const editText=PaperUI.btn('AI 改图内文字',async()=>{
   if(!await save())return toast('请先保存当前稿件。');
   const version=db.version,old=name.textContent;
   function check(){
    if(!card.isConnected||name.textContent!==old||db.version!==version||gen!==saved||locked||stopped)throw Error('稿件或图件已变化，请重新打开。')
   }
   check();
   await editPlotText({name:old,version,check,data:()=>$('dataBtn').click(),apply:async r=>{
    check();close();adoptFigure(r.name);
    if(!await save())return toast('新图已保存，正文引用尚未同步，请检查保存状态。');
    toast('已保留原图，正在编译新版。');await build()
   }})
  },'secondary mini plotEdit');
  file.onchange=async()=>{
   const f=file.files[0];if(!f)return;
   if(f.size>32*1024*1024)return toast('图件请控制在 32 MB 以内。');
   change.disabled=true;
   try{
    const data=await api('figure?type='+encodeURIComponent(f.name.split('.').pop().toLowerCase()),f,true);
    if(!card.isConnected)return toast('已离开这个区块，未更换原图。');
    adoptFigure(data.name);
    toast('图片已替换，原文件仍保留在工作台。')
   }catch(e){toast(e.message)}finally{change.disabled=false;file.value=''}
  };
  inner.append(img,row(name,file,editText,change),el('label','field','图注'));area(info.cap,'','图注')
 }else{
  area(labelRange(b),({title:'title',heading:'head',author:'code',equation:'code'})[b.kind]||'');
  if(b.kind==='equation'&&b.label)inner.append(el('div','words',b.label))
 }
 return card
}
function renderEditor(){
 editor.className='';editor.replaceChildren();editor.scrollTop=0;switchUI();
 const s=section(),head=el('div','secHead'),h=el('div');
 let group=/^\d/.test(s.id)?'SECTION  '+s.id:s.id.startsWith('file:')?'CHAPTER FILE':s.id==='body'?'MAIN TEXT':s.id==='front'?'FRONT MATTER':s.id==='settings'?'LAYOUT':'END MATTER';
 h.append(el('small','',group),el('h1','',s.cn),el('p','subline',s.title));head.append(h);editor.append(head);
 const tips={hi:'单独保存为 highlights.txt，不进入正文 PDF。每一条含空格建议不超过 85 个字符。',bib:'在这里编辑参考文献库。正文中的「文献」可按标题或键名插入引用。',settings:'这里的内容影响全文排版。建议在改动前用「版本」存档。',end:'投稿前请核实每位作者的贡献、利益声明、数据可用性和资助信息。'};
 if(tips[s.id])editor.append(el('p','hint',tips[s.id]));
 for(const b of s.blocks)editor.append(makeCard(b));
 if(!['front','settings'].includes(sec))editor.append(btn(sec==='bib'?'＋ 添加文献':sec==='hi'?'＋ 添加亮点':'＋ 在本节末尾添加内容',()=>insertDialog(true),'addRow'));
 fitAll()
}
function applyInsertion(k,at,part){
 const f=model.build(),prefix=f[k].slice(0,at),tail=f[k].slice(at),sep=k===HI?'\n':'\n\n';
 const content=part.trim();if(!content)return toast('请填写内容。');
 f[k]=prefix+sep+content+sep+tail;
 if(!parse(f))return;
 const b=model.ordered[k].find(x=>x.start>=at+sep.length);
 close();changed(k);go(b?.sec||sec,b?.key,false)
}
function insertDialog(end=false){
 if(src||!ready)return;
 if(['front','settings'].includes(sec))return toast('在正文章节可添加新段落、公式或小节。');
 let anchor=end?section().blocks.at(-1):block();
 const file=anchor?.file||(sec==='bib'?BIB:sec==='hi'?HI:sec.startsWith('file:')?sec.slice(5).split(':')[0]:MAIN);
 let at=anchor?offsetOf(anchor).end:(section().at??files()[file].length);
 if(anchor?.kind==='heading'){let m=files()[file].slice(at).match(/^\s*\\label\{[^}]+\}/);if(m)at+=m[0].length}
 const select=el('select'),input=el('textarea','historyText'),key=el('input');key.placeholder='可选标签，如 eq:new-length';
 const kinds=file===HI?{highlight:'亮点'}:file===BIB?{entry:'BibTeX 文献'}:anchor?.kind==='item'?{item:'结论条目'}:{para:'正文段落',equation:'独立公式',section:'新章节',subsection:'小节标题',raw:'LaTeX 源码'};
 for(let [k,v] of Object.entries(kinds)){let o=el('option','',v);o.value=k;select.append(o)}
 select.onchange=()=>{key.hidden=!['equation','subsection','section'].includes(select.value);input.placeholder=({equation:'L = x_R - x_S',subsection:'输入英文小节标题，后续小节将自动重新编号。',entry:'@article{key, ...}',para:'输入英文正文，行内公式用 $...$ 包围。'})[select.value]||'输入内容'};select.onchange();
 dialog('添加内容',text('插入位置为'+(anchor?anchor.name+'之后。':file+'末尾。')),row(select),input,key,row(btn('插入',()=>{
  let s=input.value.trim();if(!s)return input.focus();
  const k=select.value,id=key.value.trim();
  if(!key.hidden&&id&&(!/^[\w:.-]+$/.test(id)||model.all.some(x=>x.label===id)))return alert('标签须唯一，仅限英文、数字、冒号、点、横线或下划线。');
  let label=id?'\n\\label{'+id+'}':'';
  if(k==='entry'&&!/^@\w+\s*\{/.test(s))return alert('请输入完整 BibTeX 条目。');
  if(k==='highlight')s='- '+s.replace(/\n/g,' ');
  if(k==='item')s='\\item\n'+encodeText(s);
  if(k==='para')s=encodeText(s);
  if(k==='equation')s='\\begin{equation}\n'+s+label+'\n\\end{equation}';
  if(k==='section'||k==='subsection')s='\\'+k+'{'+encodeText(s)+'}'+label;
  applyInsertion(file,at,s)
 },'primary'),btn('取消',close)));input.focus()
}
function insertText(pre,post=''){
 if(!field?.isConnected||field.disabled)return toast('请先把光标放在要编辑的位置。');
 const x=field,i=x.selectionStart,j=x.selectionEnd,selection=x.value.slice(i,j);
 x.focus({preventScroll:true});let value=pre+(post?selection:'')+post;
 if(!document.execCommand('insertText',false,value)){
  x.setRangeText(value,i,j,'end');x.dispatchEvent(new Event('input',{bubbles:true}))
 }
 if(post)x.setSelectionRange(i+pre.length,i+pre.length+selection.length)
}
function references(bib){
 if(!field?.isConnected)return toast('请先在正文或图注中放置光标。');
 let m;try{m=scan(files())}catch(e){return toast(e.message)}
 const find=el('input'),list=el('div');find.placeholder='输入标题、标签或关键词';
 const entries=m.all.filter(b=>bib?b.kind==='entry':b.label&&['table','figure','equation','heading'].includes(b.kind));
 function results(){
  list.replaceChildren();
  for(let x of entries){
   let key=bib?x.name:x.label;
   if(![x.raw,x.name,key].join(' ').toLowerCase().includes(find.value.toLowerCase()))continue;
   let title=bib?x.raw.match(/\btitle\s*=\s*[\{"](.+?)["}]\s*,?\s*(?:\n|$)/i)?.[1]||x.name:x.kind==='heading'?braces(x.raw,0).text:x.name;
   const label=bib?pdf()?.cites?.[key]:pdf()?.labels?.[key]?.[0];
   const opt=btn((label?'['+label+']  ':'')+title,()=>{close();insertText((bib?'\\cite':x.kind==='equation'?'\\eqref':'\\ref')+'{'+key+'}')},'choice');
   opt.append(el('small','',key));list.append(opt)
  }if(!list.children.length)list.append(text('未找到匹配项。'))
 }
 find.oninput=results;results();dialog(bib?'插入文献引用':'插入交叉引用',text(bib?'选择条目后插入引用。':'插入编号引用，Fig.、Table 等前缀由你决定。'),find,list);find.focus()
}


function findLine(line,page=0,span=24){
 let p=pdf();if(!p)return;
 for(let k=0;k<=span;k++)for(const n of [line+k,line-k]){
  let r=p.lines[n];if(r&&(!page||r[0]===page))return r
 }
}
function locationOf(b){
 if(!b||!pdf()||b.file!==MAIN||b.sec==='settings')return;
 if(b.kind==='title')return [1,146];
 if(b.kind==='author')return [1,213];
 let line=offsetOf(b).line+(b.kind==='abstract'?1:0);
 let page=pdf().labels[b.label]?.[1];
 if(page){
  if(b.kind==='figure'||b.kind==='table'){
   const ys=Object.entries(pdf().lines).filter(([k,v])=>+k>=line&&+k<=line+nl(b.raw)&&v[0]===page).map(([,v])=>v[1]);
   return [page,ys.length?Math.max(65,Math.min(...ys)-(b.kind==='figure'?155:0)):null]
  }
  return findLine(line,page,nl(b.raw)+1)||[page,null]
 }
 return findLine(line)
}
function updateLocation(b,x){
 const l=locationOf(b);x.hidden=!l;
 if(l){x.textContent='第 '+l[0]+' 页';x.title='在 PDF 中定位'}
}
function refreshLocations(){
 if(src)return;
 for(const b of section().blocks){const card=$(b.key);if(card){updateLocation(b,card.querySelector('.pageBtn'));card.querySelector('.line').textContent='L'+offsetOf(b).line}}
}
function showLocation(l,soft=false){
 if(!l||!pages.clientHeight)return;
 const [page,y]=l,sheet=pages.children[page-1];if(!sheet)return;
 const rel=y?y/pdf().sizes[page-1][1]:0,point=sheet.offsetTop+rel*sheet.offsetHeight;
 if(soft&&point>pages.scrollTop+15&&point<pages.scrollTop+pages.clientHeight-35)return;
 pages.scrollTop=Math.max(0,point-(y?pages.clientHeight*.25:12));
 if(y&&!soft){
  q('.guide',pages).forEach(g=>g.remove());
  const bar=el('div','guide');bar.style.top='calc('+(rel*100)+'% - 12px)';sheet.append(bar);setTimeout(()=>bar.remove(),3300)
 }
}
function locate(b,soft=false){showLocation(locationOf(b),soft)}
function reverse(page,y){
 if(!pdf())return;
 let rank=Infinity,line;
 for(const [n,[p,py]] of Object.entries(pdf().lines)){
  if(p===page&&Math.abs(y-py)<rank&&+n>=42){line=+n;rank=Math.abs(y-py)}
 }
 if(page===1&&y<280)line=y<190?34:36;
 if(!line){if(page>=pdf().sizes.length-1)go('bib','',false);else toast('此处没有源文位置。');return}
 if(src){sourceMode(MAIN,line);document.body.classList.remove('mobile-pdf');return}
 const b=closestBlock(MAIN,line);if(b)go(b.sec,b.key,false)
}
function pg(n){
 if(!pdf())return;pos=clamp(Math.floor(n)||1,1,pdf().sizes.length);$('page').value=pos;
 const s=pages.children[pos-1];if(s){pages.scrollTop=s.offsetTop-14;rememberView()}
}
function setZoom(z){
 zoom=clamp(Math.round(z*100)/100,.6,2.4);$('zoom').textContent=Math.round(zoom*100)+'%';
 if(pdf())renderPages()
}
function renderPages(){
 const p=pdf();io?.disconnect();
 const old=pages.children[pos-1],frac=old?.offsetHeight?(pages.scrollTop-old.offsetTop)/old.offsetHeight:-.022;
 let left=pages.scrollLeft;
 pages.replaceChildren();
 if(!p){pages.append(el('div','empty','点击「编译」生成第一页预览。'));return}
 $('page').max=p.sizes.length;$('maxPage').textContent='/ '+p.sizes.length;
 io=new IntersectionObserver(entries=>{
  for(const e of entries){
   if(!e.isIntersecting||!e.target.isConnected)continue;
   const sheet=e.target,idx=sheet.dataset.page;
   let img=el('img');img.alt='论文第 '+idx+' 页';img.draggable=false;
   img.onload=()=>sheet.classList.add('loaded');img.onerror=()=>{sheet.dataset.msg='页面载入失败，点击重试';img.remove();sheet.onclick=()=>{sheet.onclick=null;io.observe(sheet)}};
   img.src='api/page?p='+idx+'&w='+clamp(Math.round(sheet.clientWidth*Math.max(devicePixelRatio,1.65)/100)*100,1000,2400)+'&v='+p.id;
   sheet.prepend(img);io.unobserve(sheet)
  }
 },{root:pages,rootMargin:'500px 0px'});
 p.sizes.forEach(([w,h],i)=>{
  const s=el('div','sheet');s.style.width=(zoom*100)+'%';s.style.aspectRatio=w+' / '+h;
  s.dataset.msg='第 '+(i+1)+' 页 · 加载中';s.dataset.page=i+1;s.title='双击跳回附近的源文区块';
  s.ondblclick=e=>{const r=s.getBoundingClientRect();reverse(i+1,h*(e.clientY-r.top)/r.height)};
  pages.append(s);io.observe(s)
 });
 pos=Math.min(pos,p.sizes.length);let s=pages.children[pos-1];
 pages.scrollTop=Math.max(0,s.offsetTop+frac*s.offsetHeight);pages.scrollLeft=left;$('page').value=pos;rememberView();
}
let scrolling=false,lastView={width:0,page:1,frac:0};
function rememberView(){
 const sheet=pages.children[pos-1];
 if(sheet?.offsetHeight&&pages.clientWidth)lastView={width:pages.clientWidth,page:pos,frac:(pages.scrollTop-sheet.offsetTop)/sheet.offsetHeight};
}
new ResizeObserver(()=>{
 const w=pages.clientWidth;
 if(!w||!pdf()||!pages.children.length)return;
 if(lastView.width&&w!==lastView.width){
  const s=pages.children[lastView.page-1];
  if(s){pos=lastView.page;pages.scrollTop=s.offsetTop+lastView.frac*s.offsetHeight;$('page').value=pos}
 }
 rememberView()
}).observe(pages);
pages.onscroll=()=>{if(scrolling)return;scrolling=true;requestAnimationFrame(()=>{
 scrolling=false;if(!pdf()||!pages.clientHeight||(lastView.width&&pages.clientWidth!==lastView.width))return;
 const mark=pages.scrollTop+pages.clientHeight*.33;
 for(const s of pages.children){if(s.offsetTop<=mark)pos=+s.dataset.page;else break}
 if(document.activeElement!==$('page'))$('page').value=pos;rememberView()
})};
function openPDF(target){
 if(compare.visible)compare.hide();
 document.body.classList.remove('hide-pdf','nav-open');
 if(innerWidth<=820)document.body.classList.add('mobile-pdf');
 requestAnimationFrame(()=>{if(target)locate(target);else if(follow&&!src)locate(block());else pg(pos)})
}
function hidePDF(){document.body.classList.remove('mobile-pdf');document.body.classList.add('hide-pdf')}
$('closepdf').onclick=hidePDF;$('pdfToggle').onclick=()=>document.body.classList.contains('mobile-pdf')?hidePDF():openPDF();
$('pageUp').onclick=()=>pg(pos-1);$('pageDown').onclick=()=>pg(pos+1);
$('page').onchange=e=>pg(+e.target.value);$('page').onkeydown=e=>{if(e.key==='Enter')e.target.blur()};
$('minus').onclick=()=>setZoom(zoom-.15);$('plus').onclick=()=>setZoom(zoom+.15);$('zoom').onclick=()=>setZoom(1);
$('follow').classList.toggle('on',follow);$('follow').onclick=()=>{follow=!follow;pref('follow',follow?1:0);$('follow').classList.toggle('on',follow);if(follow)locate(block());toast(follow?'已开启编辑定位':'已关闭编辑定位')};
$('split').onpointerdown=e=>{
 e.preventDefault();let x=$('split');x.setPointerCapture(e.pointerId);document.body.style.userSelect='none';
 let page=pos;
 x.onpointermove=e=>{let w=clamp(innerWidth-e.clientX,310,Math.max(320,innerWidth-$('outline').offsetWidth-425));document.body.style.setProperty('--pdf',w+'px')};
 x.onlostpointercapture=()=>{x.onpointermove=null;document.body.style.userSelect='';pg(page)}
};
function versionPreview(snap){
 const a=el('textarea','historyText');a.value=snap.files[MAIN];a.readOnly=true;
 dialog(snap.name,text(snap.when+'　·　只读预览'),row(...Object.keys(snap.files).map(k=>btn(k,()=>a.value=snap.files[k],'secondary'))),a,
 row(btn('返回列表',versions,'secondary'),btn('按节对照',()=>{close();compare.open(snap.id)},'secondary'),btn('恢复并重新编译',async()=>{
  if(!confirm('将用这个版本恢复正文、文献和投稿亮点。当前稿会先自动备份。确定恢复吗？'))return;
  if(!await save())return;
  try{
   clearTimeout(buildTimer);let fresh=await api('restore',{id:snap.id});
   close();loadState(fresh);toast('稿件已恢复，正在编译。');build()
  }catch(e){close();issue(e)}
 },'primary')))
}
async function versions(){
 if(!ready)return;
 try{
  let items=await api('history');const name=el('input');name.placeholder='为当前稿命名，例如，投稿前定稿';name.maxLength=90;
  const list=el('div'),filter=el('select');
  for(const [k,v] of [['key','手动存档与初始稿'],['success','编译成功'],['auto','自动保存前'],['all','全部版本']]){let op=el('option','',v);op.value=k;filter.append(op)}
  const mark=btn('保存版本',async()=>{
   if(!await save()){close();return}
   try{await api('mark',{name:name.value.trim()||'手动存档'});versions()}catch(e){close();issue(e)}
  },'primary');
  name.onkeydown=e=>{if(e.key==='Enter')mark.click()};
  function show(){
   list.replaceChildren();
   for(const item of items.filter(v=>filter.value==='all'||(filter.value==='key'?['manual','restore','initial','legacy'].includes(v.role):v.role===filter.value))){
    let x=btn(item.name,async()=>{try{versionPreview(await api('version/'+item.id))}catch(e){alert(e.message)}},'choice');
    x.append(el('small','',item.when+(item.version===db.version&&gen===saved?'　·　当前稿':'')+'　·　查看与恢复 ›'));list.append(x)
   }
   if(!list.children.length)list.append(text('暂无此类版本。'))
  }
  filter.onchange=show;show();let bar=row(name,mark);name.style.flex='1';
  dialog('版本历史',bar,text('自动保留最近 70 次保存前的稿件和 25 份编译成功的稿件。手动命名版本及初始稿长期保留。'),filter,list)
 }catch(e){toast(e.message)}
}
async function downloads(){
 if(!ready)return;
 if(locked)return draftExport();
 if(!await save(true))return;
 const a=[link('LaTeX 工程 ZIP　↓','api/zip')];
 if(pdf())a.unshift(link((pdf().tex===db.tex?'当前 PDF':'上次编译成功的 PDF')+'　↓','api/pdf?save=1'));
 for(const k of Object.keys(files()))a.push(btn(k+'　↓',()=>download(k,files()[k]),'choice'));
 dialog('导出稿件',text('ZIP 包含正文、图件、参考文献和投稿亮点。'+(db.tex!==pdf()?.tex?'当前稿与上次 PDF 不一致，请编译后再导出 PDF。':'')),...a)
}
const studioTools=initStudioTools({$,q,el,btn,api,toast,dialog,modal,mb,text,row,close,link,files,save,block,section,sectionName,offsetOf,labelRange,encodeText,
 reviewPair:(a,b)=>compare.reviewPair(a,b),ready:()=>ready&&!locked&&!stopped,source:()=>!!src,field:()=>field,rev:()=>db.version,unsaved:()=>saved!==gen,refresh:async(fresh)=>{
 const key=block()?.key,at=editor.scrollTop;clearTimeout(buildTimer);clearDraft();loadState(fresh);
 if(key&&section().blocks.some(b=>b.key===key))go(sec,key,false);
 editor.scrollTop=at;
 if(fresh.tex!==pdf()?.tex)await build();
 }});
const compare=revisionPanel({$,q,el,btn,api,toast,pref,modal,dialog,text,labelRange,go,block,section,editor,sectionName,openPDF,hidePDF,visual:()=>{if(!ready)return false;if(src){if(!leaveSource(true))return false;go(sec,current,false)}return true}});
function help(){
 dialog(PaperUI.brand()+' · 论文编辑',el('h3','','按章节写作'),text('在左侧选择章节、图、表或公式，或搜索英文关键词。正文框保留行内公式和引用。输入百分号和 & 会自动转义。点击卡片的 TeX 可编辑完整环境。图件支持单页 PDF、PNG、JPG。'),
 el('h3','','保存与编译'),text('Ctrl + S 保存。Ctrl + Enter 编译。默认停止输入约两秒后编译，关闭自动编译仍会自动保存。点击页码定位，双击 PDF 跳回相近区块。拖动分隔线可调整栏宽。'),
 el('h3','','版本与导出'),text('大改前可在「版本」中手动存档。出错后点击定位按钮或恢复历史。完整恢复包另含研究数据。关闭标签页前请确认显示已保存。'),
 el('h3','','AI 改稿'),text('在分块编辑中选好文字，点「AI 改稿」检查发送范围，或点卡片上的「AI」。主机上的 AI 会把预览片段和要求发给所选模型。核对并采纳后才会写入，修改前的稿件可从「版本」恢复。从我的论文的 AI 设置中管理独立连接。'),
 el('h3','','云备份'),text('「云备份」可查看打包时间、立即备份或下载恢复包。主机将工作稿、图件、研究数据、现有版本和上次成功编译的 PDF 打包写入 Google 云端硬盘。上传进度请看桌面版的同步活动。'),
 el('h3','','本机文件'),text(db.root+'\\paper'),text('点「对照」选旧稿，右侧按节显示差异。点「跨设备」查看专网地址及连接状态。稿件保存在这台主机上，切换电脑前请等待保存完成。'),
 row(btn('查看编译日志',showLog,'secondary'),net.remote?btn('跨设备',syncDialog,'secondary'):btn('停止本地服务',async()=>{
  if(building)return alert('请等这次编译完成。');
  if(!confirm('确认已关闭其他编辑页面并停止本地工作台？'))return;
  if(!await save(true)){close();return}
  try{await api('stop',{});stopped=true;ready=false;badge();close();$('desk').inert=true;$('appbar').inert=true;notice('已经保存并停止服务。请关闭此页面。下次双击「启动论文工作台」即可。')}catch(e){close();issue(e)}
 },'secondary')))
}
function loadState(data){
 db=data;MAIN=data.info.main;BIB=data.info.bib;
 PaperUI.setTitle(data.info.title);$('projectTitle').textContent=data.info.title;$('projectTitle').title=data.info.title;
 gen=saved=0;stale=false;fail=problem=null;locked=disconnected=false;
 src=null;field=null;ready=true;notice('');renderPages();badge();
 const f=data.files;
 if(parse(f)){go(pref('sec')||'front','',false);if(sec!=='front'&&follow)locate(block())}
 else{model=scan({[MAIN]:'',[HI]:'',[BIB]:''});src={...f};sourceMode(MAIN,1);notice('请在源码中检查未闭合或重叠的 LaTeX 环境。')}
}
function recover(){
 let record;try{record=JSON.parse(sessionStorage.getItem(storageKey))}catch{}
 if(!record||!record.files)return;
 let f=record.files;
 if(Object.keys(db.files).every(k=>db.files[k]===f[k]))return clearDraft();
 dialog('找到未保存的草稿',text(record.when+' 有一份浏览器草稿，磁盘稿尚未改动。'),
 row(btn('下载草稿',()=>draftExport(f),'secondary'),btn('使用磁盘稿',()=>{clearDraft();close()},'secondary'),btn('载入草稿',()=>{
  if(record.base!==db.version&&!confirm('磁盘已有其他更改。确认用草稿替换磁盘稿？当前磁盘稿会先备份。'))return;
  close();if(parse(f)){src=null;go(sec)}else{src=f;sourceMode(MAIN,1)}changed(MAIN)
 },'primary')))
}
$('source').onclick=()=>{if(!src&&ready){const b=block();sourceMode(b?.file||MAIN,b?offsetOf(b).line:1)}};
$('visual').onclick=()=>{if(ready&&src&&leaveSource(true))go(sec,current,false)};
$('navToggle').onclick=()=>document.body.classList.toggle(innerWidth<=1080?'nav-open':'hide-nav');
$('navTabs').onclick=e=>{if(!e.target.dataset.kind||!ready)return;navKind=e.target.dataset.kind;$('search').value='';nav.scrollTop=0;renderNav(true)};
$('search').oninput=()=>{if(ready){nav.scrollTop=0;renderNav()}};
$('prevSec').onclick=()=>step(-1);$('nextSec').onclick=()=>step(1);
$('compile').onclick=()=>build();$('saveBtn').onclick=async()=>{if(await save(true))toast(net.remote?'已保存到主机':'已保存到本机')};
$('historyBtn').onclick=versions;$('downloadBtn').onclick=downloads;$('buildState').onclick=showLog;$('helpBtn').onclick=()=>{if(ready)help()};
$('auto').checked=pref('auto')!=='0';$('auto').onchange=()=>{pref('auto',$('auto').checked?1:0);clearTimeout(buildTimer);if($('auto').checked)build(false)};
$('addBtn').onclick=()=>insertDialog();$('refBtn').onclick=()=>references(false);$('citeBtn').onclick=()=>references(true);
q('.fmt').forEach(b=>b.onclick=()=>b.dataset.fmt==='math'?insertText('$','$'):insertText('\\'+b.dataset.fmt+'{','}'));
document.addEventListener('keydown',e=>{
 if(!ready||e.isComposing||!(e.ctrlKey||e.metaKey))return;
 if(e.key.toLowerCase()==='s'){e.preventDefault();$('saveBtn').click()}
 if(e.key==='Enter'&&!modal.open){e.preventDefault();build()}
});
window.addEventListener('beforeunload',e=>{if(gen!==saved){keepDraft();e.preventDefault();e.returnValue=''}});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&gen!==saved)save()});
let checking=false;
function showNetwork(x){
 net=x;const b=$('syncBtn');b.className=x.online?'online':x.enabled?'off':'';
 b.title=x.message+' · 查看地址与同步状态';b.textContent=x.remote?'远程写作':'跨设备';badge()
}
async function readNetwork(){
 try{showNetwork(await api('remote'))}catch{}
}
async function syncDialog(){
 if(!ready)return;
 await readNetwork();
 const url=el('input','networkURL');url.readOnly=true;url.value=net.url?net.url+location.pathname.slice(1):'';url.onclick=()=>url.select();
 const copy=btn('复制专网地址',async()=>{
  try{await navigator.clipboard.writeText(url.value);copy.textContent='已复制'}
  catch{url.select();copy.textContent=document.execCommand('copy')?'已复制':'按 Ctrl + C 复制'}
 },'primary');
 const info=el('div','hint',net.message||'主机连接中断');
 const actions=[btn('检查同步',()=>{close();checkDisk(true)},'secondary')];
 if(!net.remote&&location.hostname==='127.0.0.1'){
  const toggle=btn(net.enabled?'关闭远程入口':'开启远程入口',async()=>{
   if(net.enabled&&!confirm('关闭远程入口会让其他电脑暂时无法保存。请确保那边已保存完毕。确定关闭吗？'))return;
   toggle.disabled=true;
   try{showNetwork(await api('remote',{enabled:!net.enabled}));await new Promise(r=>setTimeout(r,1050));if(modal.open)syncDialog()}
   catch(e){info.textContent=e.message;toggle.disabled=false}
  },'secondary');actions.push(toggle)
 }
 dialog('跨设备写作',info,el('h3','','在另一台电脑上继续'),text('使用主机所属的 Tailscale 账号连接专网，在浏览器里打开下方地址。主机需保持开机、联网，并运行工作台。'),url,row(copy),el('h3','','共用一份工作稿'),text('正文、图件、参考文献、编译结果和历史版本都保存在主机。切换设备前，请等待顶部出现已保存提示，再到另一台电脑打开或检查同步。'),text('空闲页面会自动接收新版本。有未保存的改动时会保留本页内容并提示冲突。断线时请保持页面打开，必要时下载草稿。'),row(...actions));
 mb.lastChild.classList.add('netActions')
}
$('syncBtn').onclick=syncDialog;
async function checkDisk(manual=false){
 if(!ready||stopped||locked||checking||document.hidden||modal.open)return;
 if(saving||building||gen!==saved){if(manual)toast('请先等待保存和编译完成。');return}
 const base=db.version,stamp=gen;
 const safe=()=>db.version===base&&gen===stamp&&gen===saved&&!saving&&!building&&!modal.open&&!stopped&&!locked;
 checking=true;
 try{
  const status=await api('changes');
  if(!safe())return;
  showNetwork(status.network);
  if(connectionLost){connectionLost=false;if(!problem)notice('')}
  if(status.version===base&&status.preview===(pdf()?.id||null)){if(!problem&&!fail&&$('alert').textContent.startsWith('主机上有更新'))notice('');if(manual===true)toast('已与主机同步');return}
  const latest=await api('state');
  if(!safe())return;
  if(latest.version===base){
   if(latest.preview?.id!==pdf()?.id){db.preview=latest.preview;renderPages();refreshLocations();badge()}
   if(manual===true)toast('编译结果已同步。');return
  }
  function accept(){
   if(!safe()){toast('请先处理本页改动，再检查同步。');return}
   const top=editor.scrollTop,focus=block()?.key;
   clearTimeout(buildTimer);clearDraft();loadState(latest);
   if(focus&&section().blocks.some(b=>b.key===focus))current=focus;
   editor.scrollTop=top;if(compare.visible)compare.sectionChanged();toast('已载入其他设备或程序保存的新稿。');
  }
  const writing=src||editor.contains(document.activeElement)||window.getSelection()?.toString();
  if(!writing||manual===true){accept();return}
  notice('主机上有更新。当前内容保留在此页。',btn('载入新稿',()=>checkDisk(true)),btn('对比',compareDisk));
 }catch{
  if(!problem&&safe()){
   connectionLost=true;showNetwork({...net,online:false,message:'主机暂时无法连接'});
   notice('与主机的连接已中断。请保留此页，恢复连接后会自动检查版本。',btn('重试',()=>checkDisk(true)),btn('下载草稿',()=>draftExport()))
  }
 }finally{checking=false}
}
window.addEventListener('focus',()=>checkDisk());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkDisk()});
setInterval(checkDisk,5000);

let lastWidth=0;
new ResizeObserver(()=>{if(lastWidth!==editor.clientWidth){lastWidth=editor.clientWidth;fitAll()}}).observe(editor);
$('library').onclick=async()=>{if(await save())location.assign('/')};
$('dataBtn').onclick=()=>showData({insert:code=>{
 if(src){
  const x=$('sourceArea');if(!sourceFile.endsWith('.tex'))return alert('请切换到 TeX 文件。');
  const at=x.selectionEnd;
  if(!confirm('在 '+sourceFile+' 的光标或选区末尾插入图表？现有内容将保留。'))return;
  close();x.setRangeText('\n'+code+'\n',at,at,'end');x.dispatchEvent(new Event('input'));x.focus();return
 }
 let b=block();
 if(!b||['front','hi','settings','bib'].includes(sec)||!b.file.endsWith('.tex')){
  const dest=model.sections.find(s=>(s.id==='body'||/^\d/.test(s.id))&&s.blocks.length);
  if(!dest)return alert('请先在正文添加章节，或从源码模式插入。');
  if(!confirm('当前区域不能放置图表。插入到「'+dest.cn+'」开头？'))return;
  b=dest.blocks[0]
 }
 let at=offsetOf(b).end;
 if(b.kind==='heading')at+=files()[b.file].slice(at).match(/^\s*\\label\{[^}]+\}/)?.[0].length||0;
 if(!confirm('将图表插入「'+b.name+'」之后？'))return;
 applyInsertion(b.file,at,code)
}});
const outside=externalPanel({
 save:async()=>{if(!await save())throw Error('请先解决本页的保存问题。')},
 clean:()=>ready&&!stopped&&!locked&&!building&&!saving&&gen===saved,
 version:()=>db.version,notify:toast,compare:id=>compare.open(id),
 apply:async r=>{
  const latest=await api('state');
  if(gen!==saved||saving||building)throw Error('改稿已保存到主机，本页仍有编辑。请先保留本页草稿。');
  const at=editor.scrollTop;clearTimeout(buildTimer);clearDraft();loadState(latest);editor.scrollTop=at;
  if(compare.visible)compare.open(r.before)
 }
});
api('state').then(data=>{loadState(data);readNetwork();studioTools.start();recover();if(!modal.open){
 const qp=new URLSearchParams(location.search);
 if(qp.has('external')){history.replaceState(null,'',location.pathname);outside.open(qp.get('external'));return}
 if(qp.has('compare'))compare.open();
 if(qp.has('data'))$('dataBtn').click();
 if(qp.has('backup'))$('backupBtn').click()
 }if(!modal.open&&(!pdf()||($('auto').checked&&data.tex!==pdf().tex)))build()}).catch(e=>{notice(e.message,btn('重新打开',()=>location.reload()));$('saveBadge').textContent='未连接';$('saveBadge').className='status bad';console.error(e)});
})();
