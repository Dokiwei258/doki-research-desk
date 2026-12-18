'use strict';
(()=>{
const {$,el,btn,link,row,input,field,select,message,call,close,show,profiles,providers,copy,modal}=PaperUI;
const api=(route,b)=>call('api/'+route,b), enc=encodeURIComponent;
const key='word-draft:'+location.pathname, body=document.body;
const pick=(id,fn)=>{$(id).onclick=async()=>{try{await fn()}catch(e){notify(e.message)}}};
const small=()=>matchMedia('(max-width:870px)').matches;
const flatten=rows=>rows.flatMap(r=>r.kind==='p'?[r]:r.kind==='table'?r.rows.flatMap(rr=>rr.flatMap(c=>c.paras)):[]);
const names={title:'文档标题',normal:'正文',h1:'标题 1',h2:'标题 2',h3:'标题 3',h4:'标题 4',h5:'标题 5',h6:'标题 6',h7:'标题 7',h8:'标题 8',h9:'标题 9'};
let state,net={},records=[],current='0',view=new Map(),edits={},saving,blocking=false,conflict=false,watching=false;
let backupRefresh,composing=false,saveTimer,buildTimer,building=false,basePreview,zoom=1,flashTimer,storageWarn=false,oldDraft=null;
const dirty=()=>Object.keys(edits).length>0;
const rec=()=>records[Number(current)];
const value=r=>edits[r.id]??r.text;
function notify(s){$('toast').textContent=s;$('toast').hidden=false;clearTimeout(flashTimer);flashTimer=setTimeout(()=>$('toast').hidden=true,4200)}
function status(s,cls=''){$('saveState').textContent=s;$('saveState').className='status '+cls}
function saved(){status(state.busy?'WPS 占用':'已保存 '+state.when.slice(11,16),state.busy?'busy':'')}
function cache(){
 try{if(oldDraft)return;if(!dirty())sessionStorage.removeItem(key);else sessionStorage.setItem(key,JSON.stringify({version:state.version,edits}))}
 catch{if(!storageWarn){storageWarn=true;notify('浏览器无法暂存草稿，请确保主机已保存后再离开。')}}
}
function exportDraft(){
 const text=oldDraft?Object.entries(oldDraft.edits).map(([k,v])=>'第 '+(+k+1)+' 段\n'+v).join('\n\n'):records.map(value).join('\n\n');
 const u=URL.createObjectURL(new Blob(['\uFEFF'+text],{type:'text/plain;charset=utf-8'}));const a=link('',u);a.download=state.info.title+'_未合并文字.txt';a.click();setTimeout(()=>URL.revokeObjectURL(u),3000)
}
function warning(s='',hard=false){
 const box=$('warn');box.hidden=!s;box.replaceChildren();if(!s)return;
 if(hard)conflict=true;box.append(el('span','',s));
 if(dirty()||oldDraft)box.append(btn('下载草稿',exportDraft));
 if(!conflict&&dirty())box.append(btn('重试保存',flush));
 box.append(btn('载入主机稿',()=>{
  if((dirty()||oldDraft)&&!confirm('本页尚有未合并的内容，请先下载草稿。确定放弃本页草稿并重新载入？'))return;
  edits={};oldDraft=null;cache();location.reload()
 }))
}
function occupied(){
 if(conflict||dirty())return;
 warning(state.busy?'主机 WPS 正在编辑这份文档。保存并关闭后，网页会重新读取。':'');
 for(const {x} of view.values())if(x)x.readOnly=!!state.busy
}
function later(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>{if(!composing&&!conflict)flush().catch(()=>{})},1000)}
function update(r,x){
 if(x.value===r.text&&!saving)delete edits[r.id];else edits[r.id]=x.value;
 cache();resize(x);status(conflict?'有冲突':dirty()?'待保存':'已保存',conflict?'bad':dirty()?'busy':'');
 if(!composing)later();previewLabel()
}
async function flush(){
 clearTimeout(saveTimer);
 if(conflict)throw Error('请先下载保留草稿，再重新载入主机版本。');
 if(composing)throw Error('请先完成当前输入。');
 if(saving){await saving;if(dirty())return flush();return}
 if(!dirty())return;
 const batch={...edits},version=state.version;
 status('正在保存','busy');
 saving=(async()=>{
  try{
   const d=await api('save',{version,edits:batch});
   Object.assign(state,d);
   for(const [id,txt] of Object.entries(batch)){
    const r=records[+id];r.text=txt;
    delete r.runs;if(d.updated?.[id])Object.assign(r,d.updated[id]);
    if(edits[id]===txt)delete edits[id];
    const v=view.get(id);if(v?.x&&document.activeElement!==v.x)rich(r,v)
   }
   cache();warning();if(dirty())status('待保存','busy');else saved();
   outline();statistics();queueProof()
  }catch(e){status('尚未保存','bad');warning('尚未保存。'+e.message,e.status===409&&!e.message.includes('占用')&&!e.message.includes('正在主机 WPS'));throw e}
 })();
 try{await saving}finally{saving=null}
}
function queueProof(ms=2000){
 clearTimeout(buildTimer);previewLabel();
 if($('auto').checked&&!conflict&&state.preview?.tex!==state.version)buildTimer=setTimeout(()=>proof(false).catch(e=>notify(e.message)),ms)
}
function previewLabel(){
 if(!state)return;
 const q=state.preview,stale=dirty()||q?.tex!==state.version;
 $('wPage').textContent=(q?q.sizes.length+' 页 · ':'')+(building||state.building?'正在排版…':state.error?'排版失败':stale?(q?'上次预览':'待排版'):'已更新 '+q.when.slice(11,16));
 $('wStatus').textContent=state.error||((building||state.building)?'主机 WPS 正在排版':stale?'等待 WPS 更新':'WPS 预览已同步');$('wStatus').title=state.error||'';$('wPage').title=state.error||'';
 $('wPage').classList.toggle('bad',!!state.error);$('refresh').disabled=!!(building||state.building)
}
function renderProof(){
 const q=state.preview;previewLabel();
 if(state.error&&!q){$('wProof').replaceChildren(message(state.error));return}
 if(!q){$('wProof').replaceChildren(el('p','empty','等待主机排版…'));return}
 if(basePreview===q.id)return;
 basePreview=q.id;const box=$('wProof'),scroll=box.scrollTop;
 const frag=document.createDocumentFragment();
 q.sizes.forEach(([w,h],i)=>{
  const sheet=el('div','wSheet');sheet.style.aspectRatio=w+'/'+h;sheet.style.width=zoom*100+'%';
  const img=el('img');img.alt='WPS 排版 · 第 '+(i+1)+' 页';img.loading='lazy';
  img.src='api/page?p='+(i+1)+'&w=1320&v='+q.id;sheet.append(img);frag.append(sheet)
 });
 box.replaceChildren(frag);box.scrollTop=scroll
}
async function proof(force=true){
 if(building||blocking||conflict||composing||(!force&&(dirty()||state.busy)))return;
 if(force)await flush();if(building)return;
 const version=state.version;
 building=true;previewLabel();
 try{
  const d=await api('build',{version,force});
  if(d.version===state.version){state.preview=d.preview;state.error=d.error;state.building=d.building;renderProof();if(d.error)notify(d.error)}
 }catch(e){if(e.status!==409)notify('排版请求未完成，已保存的工作稿仍在主机。')}
 finally{building=false;previewLabel();if(version!==state.version)queueProof()}
}
function selectLine(id){
 if(!view.has(id))return;
 view.get(current)?.line.classList.remove('focused');current=id;view.get(id).line.classList.add('focused');
 const r=rec();$('pos').textContent=(r.cell?'表格 · ':'')+'第 '+(+id+1)+' 段 / '+records.length+(r.locked?' · 复杂对象':'');
 $('styleSelect').value=r.level===null?'normal':r.level?'h'+r.level:'title';$('alignSelect').value=r.align;
 for(const k of ['styleSelect','alignSelect','ai'])$(k).disabled=r.locked;
 for(const k of ['bold','italic','underline','plain'])$(k).disabled=!r.simple;
 $('remove').disabled=!r.simple||r.cell;
 for(const x of $('wList').children)x.classList.toggle('current',x.dataset.id===current)
}
function go(id,focus=true,at){
 const v=view.get(id);if(!v)return;selectLine(id);
 if(focus&&v.x){v.x.hidden=false;v.x.focus({preventScroll:true});if(at!=null)v.x.setSelectionRange(at,at)}
 v.line.scrollIntoView({block:'center'});body.classList.remove('openAside')
}
function outline(){
 const list=$('wList'),s=$('find').value.trim().toLowerCase(),frag=document.createDocumentFragment();
 const add=(id,t,cls='')=>{
  const a=btn(t,()=>{go(id);if(s){const x=view.get(id)?.x;if(x){const i=x.value.toLowerCase().indexOf(s);if(i>=0)x.setSelectionRange(i,i+s.length)}}},cls);
  a.dataset.id=id;a.classList.toggle('current',current===id);frag.append(a)
 };
 if(s){
  let count=0;for(const r of records){const t=value(r),i=t.toLowerCase().indexOf(s);if(i<0)continue;add(r.id,(+r.id+1)+' · '+t.slice(Math.max(0,i-12),i+41));if(++count>=150)break}
  if(!count)frag.append(el('p','empty','没有匹配的段落'))
 }else{
  let tab=0,fig=0;
  for(const item of state.rows){
   if(item.kind==='table'){const id=item.rows.flat().flatMap(x=>x.paras)[0]?.id;if(id!=null)add(id,'表格 '+(++tab)+'　·　'+item.rows.length+' 行','sub')}
   else if(item.kind==='p'){
    if(item.level!=null||item.id==='0')add(item.id,value(item).slice(0,85)||'文档开头',item.level>1?'sub':'major');
    if(item.images.length)add(item.id,'图片 '+(++fig),'sub')
   }
  }
  if(frag.childNodes.length<2&&records.length>3)for(let j=1;j<records.length;j+=Math.max(1,Math.ceil(records.length/22))){const r=records[j];if(value(r).trim()&&!r.cell)add(r.id,(j+1)+' · '+value(r).slice(0,38),'sub')}
 }
 list.replaceChildren(frag)
}
function statistics(){
 const count=records.reduce((n,r)=>n+value(r).replace(/\s/g,'').length,0),tables=state.rows.filter(r=>r.kind==='table').length;
 $('stats').textContent=records.length+' 段 · '+count.toLocaleString()+' 字符';$('wDetail').textContent=state.figures+' 张图片　·　'+tables+' 个表格'
}
const nativeSize=CSS.supports('field-sizing','content');
function resize(x){if(!nativeSize&&x&&!x.hidden){x.style.height='auto';x.style.height=x.scrollHeight+'px'}}
function rich(r,v){
 const {x,line}=v;if(!x)return;
 v.face?.remove();v.face=null;x.hidden=false;
 if(!r.runs||value(r)!==r.text||!r.text||document.activeElement===x){resize(x);return}
 const face=el('div','formatted');for(const [t,flags] of r.runs){
  let e=el('span','',t);for(const c of flags){const wrap=el(c);wrap.append(e);e=wrap}face.append(e)
 }
 face.onclick=()=>{x.hidden=false;x.focus()};v.face=face;x.hidden=true;line.append(face)
}
const range=x=>({a:Array.from(x.value.slice(0,x.selectionStart)).length,b:Array.from(x.value.slice(0,x.selectionEnd)).length});
function paragraph(r){
 const line=el('div','wLine'+(r.level!=null?' heading':'')+(r.level===0?' title':'')+(r.locked?' locked':''));
 line.dataset.n=String(+r.id+1);line.style.textAlign=r.align==='both'?'justify':r.align;
 line.onclick=()=>selectLine(r.id);const v={line};view.set(r.id,v);
 if(r.locked){
  if(r.text.trim())line.append(el('div','read',r.text));
  for(const id of r.images){const img=el('img');img.alt='嵌入图片 · 详见 WPS 预览';img.loading='lazy';img.src='api/word/media?id='+enc(id)+'&v='+state.version;line.append(img)}
  line.append(el('small','',r.images.length?'嵌入图片 · WPS 编辑':r.text==='\n'?'分页或分栏':'复杂对象 · WPS 编辑'))
 }else{
  const x=el('textarea');v.x=x;x.rows=1;x.value=value(r);x.placeholder=r.cell?'':'在此输入…';x.setAttribute('aria-label','第 '+(+r.id+1)+' 段');x.spellcheck=false;x.style.textAlign='inherit';
  x.onfocus=()=>{v.face?.remove();v.face=null;selectLine(r.id);resize(x)};x.onblur=()=>rich(r,v);
  x.oncompositionstart=()=>{composing=true};x.oncompositionend=()=>{composing=false;update(r,x)};
  x.oninput=()=>update(r,x);
  x.onkeydown=e=>{
   if(e.isComposing||composing||e.keyCode===229)return;
   if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&r.simple&&!r.cell&&!x.value.includes('\n')){
    e.preventDefault();doOp({kind:'split',...range(x)},r.id).catch(e=>notify(e.message))
   }
   if((e.ctrlKey||e.metaKey)&&['b','i','u'].includes(e.key.toLowerCase())){e.preventDefault();format(e.key.toLowerCase()).catch(e=>notify(e.message))}
  };
  line.append(x);rich(r,v)
 }
 return line
}
function render(d,keep=current){
 const scroll=$('wCanvas').scrollTop;state=d;records=flatten(d.rows);view.clear();
 $('docTitle').textContent=d.info.title;$('docTitle').title=d.info.title;PaperUI.setTitle(d.info.title+' · Word');
 const styles=$('styleSelect');styles.replaceChildren();
 for(const [k,t] of Object.entries(names))if(k==='normal'||d.roles.includes(k))styles.add(new Option(t,k));
 const frag=document.createDocumentFragment();
 for(const item of d.rows){
  if(item.kind==='p')frag.append(paragraph(item));
  else if(item.kind==='table'){
   const wrap=el('div','docTable'),tbl=el('table');
   for(const cells of item.rows){const tr=el('tr');for(const cell of cells){const td=el('td');td.colSpan=cell.span;for(const r of cell.paras)td.append(paragraph(r));if(cell.nested)td.append(el('small','docObject','嵌套表格 · WPS 编辑'));tr.append(td)}tbl.append(tr)}
   wrap.append(tbl);frag.append(wrap)
  }else frag.append(el('div','docObject',item.text+' · WPS 编辑'))
 }
 $('paper').replaceChildren(frag);if(!nativeSize)for(const v of view.values())resize(v.x);
 $('wCanvas').scrollTop=scroll;outline();statistics();selectLine(view.has(keep)?keep:records[0].id);
 if(!conflict){saved();occupied()}renderProof();queueProof(300)
}

async function mutate(route,b,target=current,at){
 if(conflict)throw Error('请先处理版本冲突。');
 if(blocking||state.busy)throw Error('请等待主机释放文档。');
 blocking=true;$('paper').inert=true;
 try{
  await flush();status('正在处理','busy');
  const d=await api(route,{...b,version:state.version});
  if(modal.open)close();render(d,target);cache();if(at==null)selectLine(current)
 }catch(e){if(e.status===409){warning(e.message,dirty());status('状态已变','bad')}else if(!dirty())saved();throw e}
 finally{blocking=false;$('paper').inert=false;if(at!=null&&view.has(target))go(target,true,at)}
}
async function doOp(op,id=current){
 const next=['split','insert','image','table'].includes(op.kind);
 let base=+id;
 if(next&&records[base].cell){
  const tab=state.rows.find(t=>t.kind==='table'&&t.rows.flat().some(c=>c.paras.some(p=>p.id===id)));
  base=+tab.rows.flat().flatMap(c=>c.paras).at(-1).id
 }
 const target=String(next?base+1:op.kind==='remove'?Math.max(0,base-1):base);
 await mutate('word/action',{op:{id,...op}},target,next?0:undefined)
}
async function format(prop){
 const x=view.get(current)?.x;if(!x||!rec().simple)throw Error('请在普通正文段落中选择文字。');
 const {a,b}=range(x);if(a===b)throw Error('请先拖选要调整的文字。');
 let offset=0,has=true;
 if(rec().runs&&!dirty()){
  for(const [t,flags] of rec().runs){if(offset<b&&offset+t.length>a&&!flags.includes(prop))has=false;offset+=t.length}
 }else has=false;
 await doOp({kind:'format',prop,a,b,on:!has});notify('格式已保存，排版效果见 WPS 预览。')
}
function paragraphs(){
 const area=el('textarea','wordInput');area.placeholder='输入或粘贴多个段落，每行新建一段。留空可加一个空白段落。';
 const styles=select(Object.entries(names).filter(([k])=>k==='normal'||state.roles.includes(k)),'normal');
 show('插入段落',field('段落样式',styles),area,message(rec().cell?'将插在当前表格的下方。':'插在第 '+(+current+1)+' 段后。普通正文中按 Enter 也可分段，Shift + Enter 只换行。'),row(btn('插入段落',()=>doOp({kind:'insert',text:area.value,style:styles.value}),'primary'),btn('取消',close)));area.focus()
}
function table(){
 const area=el('textarea','wordInput');area.placeholder='也可以直接粘贴从 Excel 或 WPS 表格复制的单元格。';
 const a=input('行数','3'),b=input('列数','3');a.type=b.type='number';a.min=b.min=1;a.max=150;b.max=24;
 show('插入 Word 表格',row(field('行数',a),field('列数',b)),field('粘贴表格数据（可选）',area),message('粘贴数据时，以制表符分列、换行分行。插入后可以修改每个单元格。'),row(btn('插入表格',()=>{
  if(!area.value&&(!a.checkValidity()||!b.checkValidity()||!a.value||!b.value))throw Error('请输入 1–150 行、1–24 列。');
  const rows=area.value?area.value.replace(/\n$/,'').split('\n').map(t=>t.split('\t')):Array.from({length:+a.value},()=>Array(+b.value).fill(''));
  return doOp({kind:'table',rows})
 },'primary'),btn('从数据生成',data)))
}
function picture(){
 const f=el('input');f.type='file';f.accept='.png,.jpg,.jpeg';const cap=input('可留空');
 let uploaded;f.onchange=()=>uploaded=null;
 show('插入图片',field('选择 PNG 或 JPEG（32 MB 以内）',f),field('图注',cap),message('图片原件存进这篇论文的数据目录，并将副本嵌入 DOCX。'),row(btn('上传并插入',async()=>{
  const file=f.files[0];if(!file||file.size>32*1024**2||!/\.(png|jpe?g)$/i.test(file.name))throw Error('请选择 32 MB 以内的 PNG 或 JPEG。');
  if(!uploaded){await call('api/data/upload?name='+enc(file.name),file,true);uploaded=file.name}
  await doOp({kind:'image',file:uploaded,caption:cap.value})
 },'primary'),btn('从数据选择',data)))
}
function data(){return showData({word:true,insert:op=>doOp(op)})}
async function replacement(){
 await flush();const find=input('输入要查找的原文',$('find').value),sub=input('留空将删除匹配文字'),note=message('');
 function scan(){
  const n=find.value?records.reduce((sum,r)=>sum+r.text.split(find.value).length-1,0):0;
  note.textContent='正文和表格共匹配 '+n+' 处，区分大小写。主机 WPS 会在副本上替换，校验通过后才写回，并保留替换前版本。';return n
 }
 find.oninput=scan;scan();show('WPS 查找与替换',field('查找',find),field('替换为',sub),note,row(btn('全部替换',async()=>{
  const n=scan();if(!n)return find.focus();if(!confirm('将 '+n+' 处「'+find.value+'」'+(sub.value?'替换为「'+sub.value+'」':'删除')+'？'))return;
  note.textContent='主机 WPS 正在替换并核验结果…';
  try{await mutate('word/replace',{find:find.value,sub:sub.value});notify('已替换 '+n+' 处。')}catch(e){note.textContent=e.message}
 },'primary'),btn('取消',close)));find.focus()
}
async function versions(preferred){
 await flush();const list=await api('history'),name=input('例如，返修前定稿'),box=el('div');
 const choice=select(list.map(v=>[v.id,v.when+'　'+v.name+(v.version===state.version?' · 当前':'')]),preferred||list.find(x=>x.version!==state.version)?.id||list[0].id);
 async function compare(){
  const id=choice.value;box.replaceChildren(message('正在对比文档…'));
  const d=await api('word/version?id='+enc(id)+'&compare='+state.version);if(id!==choice.value)return;
  const view=el('div'),old=flatten(d.rows),now=records;
  const head=el('div','wDiff');head.append(el('strong','','所选版本'),el('strong','','当前稿件'));view.append(head);
  const edits=d.diff||[['replace',0,old.length,0,now.length]];let hits=0;
  for(const [kind,i0,i1,j0,j1] of edits){
   if(kind==='equal')continue;
   for(let i=0;i<Math.max(i1-i0,j1-j0);i++){
    if(++hits>300)break;
    const a=i0+i<i1?old[i0+i]:null,b=j0+i<j1?now[j0+i]:null;
    const line=el('div','wDiff');
    const label=x=>x?(x.cell?'单元格 ':'段落 ')+(+x.id+1)+'\n'+(x.text|| (x.images.length?'[图片]':'[空行]')):'—';
    line.append(el('div','old',label(a)),el('div','new',label(b)));view.append(line)
   }
   if(hits>300)break
  }
  if(!hits)view.append(message('段落文字和基本样式一致。图片内容、公式和精确排版请下载 DOCX 核对。'));
  if(hits>300)view.append(message('显示前 300 项变化，完整内容见下载文件。'));
  const download=link('下载所选 DOCX','api/word/download?id='+enc(id),'secondary');
  const restore=btn('恢复此版本',async()=>{if(confirm('将当前稿件另存一个版本，然后恢复所选 DOCX。确定继续？'))await mutate('restore',{id},'0',0)},'secondary');
  restore.disabled=list.find(v=>v.id===id).version===state.version;
  box.replaceChildren(row(download,restore),view)
 }
 choice.onchange=()=>compare().catch(e=>box.replaceChildren(message(e.message)));
 show('历史版本 · '+list.length,row(field('命名存档',name),btn('保存版本',async()=>{await api('mark',{version:state.version,name:name.value});await versions()},'primary')),field('对照版本',choice),box);
 await compare()
}
async function backup(){
 await flush();const box=el('div');
 async function refresh(){
  clearTimeout(backupRefresh);const d=await api('backup/status');if(!box.isConnected)return;
  const controls=row(btn('立即备份',async()=>{await api('backup/run',{});await refresh()},'primary'));
  if(d.exists)controls.append(link('下载恢复包','api/backup/download','secondary'));
  if(!net.remote)controls.append(btn(d.auto?'暂停自动备份':'开启自动备份',async()=>{await api('backup/settings',{auto:!d.auto});await refresh()}));
  box.replaceChildren(message(d.message),el('p','','本机恢复包　'+(d.localAt||'准备中')+(d.exists&&d.version!==state.version?' · 等待更新':'')),el('p','','写入云盘目录　'+(d.cloudAt||'尚未写入')),el('p','',d.folder||'请在主机登录 Google 云端硬盘桌面版。'),controls,el('small','','包含工作稿、导入原件、历史版本、数据和最近的预览。云端上传进度以 Google 云端硬盘桌面版为准。'));
  if(d.busy||d.queued&&d.online)backupRefresh=setTimeout(()=>{if(box.isConnected&&modal.open)refresh().catch(()=>{})},2200)
 }
 show('云备份',box);await refresh()
}
async function download(){
 await flush();const links=el('div');links.append(link('下载当前工作稿　.docx','api/word/download','wDownload'),link('下载导入原件　.'+state.info.original,'api/word/original','wDownload'));
 if(state.preview?.tex===state.version)links.append(link('下载 WPS 排版稿　.pdf','api/pdf?save=1','wDownload'));
 else links.append(btn('生成当前版本的 PDF',async()=>{await proof();await download()},'secondary'));
 show('导出文档',links,message('工作稿保存在主机的 projects\\'+state.info.id+'\\paper\\document.docx。版本和数据可从「云备份」下载。'),row(btn('云备份',backup),btn('完成',close)))
}
async function advice(){
 await flush();const r=rec(),version=state.version;
 if(!r||r.locked||!r.text.trim())throw Error('请先点选一个有内容的普通段落。');
 const p=await api('ai/status'),provider=select(providers(p),p.default),style=select([['polish','学术润色'],['short','精简'],['clarify','梳理逻辑'],['proof','语法校对'],['custom','按要求修改']]);
 const req=input('例如，保留专业术语，精简重复表达'),out=el('div');
 const send=btn('生成建议',async()=>{
  out.replaceChildren(message('正在请求主机模型…'));
  try{
   const d=await api('word/advice',{version,id:r.id,provider:provider.value,style:style.value,instruction:req.value});
   const text=el('textarea','wordInput');text.value=d.text;
   out.replaceChildren(field('建议稿，可继续编辑',text),message((d.numbers?'数字发生变化，请逐项核对。\n':'')+d.note),btn('采纳到此段',async()=>{
    if(state.version!==version||dirty())throw Error('当前稿件已改变，请重新生成。');
    await api('mark',{version,name:'AI 修改前'});const x=view.get(r.id).x;x.value=text.value;update(r,x);await flush();close();go(r.id);notify('已保存，并保留了修改前的版本。')
   },'primary'));out.scrollIntoView({block:'nearest'})
  }catch(e){out.replaceChildren(message(e.message))}
 },'primary');
 show('AI 改稿 · 第 '+(+r.id+1)+' 段',row(field('模型连接',provider),field('方式',style)),field('修改要求',req),message('只有点击「生成建议」才会向所选模型发送以下段落和要求。'),el('p','',r.text),row(send,btn('连接设置',()=>profiles(advice))),out)
}
function remote(){
 const a=input('',net.url?net.url.replace(/\/$/,'')+location.pathname:'');a.readOnly=true;
 show('跨设备写作',message(net.message),field('此文档的 Tailscale 地址',a),row(btn('复制链接',()=>copy(a.value),'primary')),el('p','','远端和主机共用一份工作稿。离开前等到「已保存」，再用另一台设备打开链接。请保持主机开机并运行工作台。'))
}
function help(){
 show('使用 Word 工作台',el('p','','点选正文或表格单元格即可修改。普通段落按 Enter 分段，Shift + Enter 换行。也可以点「＋ 段落」插入多段文字。'),el('p','','Ctrl + S 保存。选中文字后可加粗、倾斜或加下划线，重复点击取消相应格式。段落编辑框显示纯文字，移开焦点后显示基本格式。'),el('p','','右侧预览由主机 WPS 生成。公式、分页、图文混排、域、页眉页脚及复杂修订请在主机 WPS 中处理，保存并关闭后网页会同步。'),message('纸张布局、字体、表格合并及页码以 WPS 排版为准。切换设备前请等待保存完成。'),row(btn('跨设备写作',remote),btn('版本对照',versions),link('完整说明','/manual')))
}
function bind(){
 pick('save',async()=>{await flush();notify('已保存到主机。')});pick('back',async()=>{if(blocking)return;await flush();location.assign('/')});
 pick('history',versions);pick('backup',backup);pick('data',data);pick('ai',advice);pick('network',remote);pick('help',help);
 pick('download',download);pick('insert',paragraphs);pick('table',table);pick('image',picture);pick('replace',replacement);
 pick('moreText',()=>doOp({kind:'insert'},records.at(-1).id));
 pick('remove',()=>{if(confirm('删除第 '+(+current+1)+' 段？'))return doOp({kind:'remove'})});
 pick('desktop',async()=>{
  if(!confirm('在主机 WPS 中打开这份工作稿？编辑结束后请保存并关闭该文件，网页会同步更新。'))return;
  await flush();const r=await api('word/local',{version:state.version});notify(r.message)
 });
 for(const [id,prop] of Object.entries({bold:'b',italic:'i',underline:'u',plain:'plain'}))pick(id,()=>format(prop));
 for(const [id,kind] of [['styleSelect','style'],['alignSelect','align']])$(id).onchange=()=>doOp({kind,value:$(id).value}).catch(e=>{selectLine(current);notify(e.message)});
 $('find').oninput=outline;
 $('wPage').onclick=()=>{if(state.error)show('WPS 排版提示',message(state.error),btn('重新排版',()=>{close();return proof(true)},'primary'))};
 pick('outlineSwitch',()=>body.classList.toggle(matchMedia('(max-width:1120px)').matches?'openAside':'noAside'));
 pick('outlineClose',()=>{body.classList.remove('openAside');body.classList.add('noAside')});
 pick('previewSwitch',()=>{if(small()){body.classList.toggle('mobilePreview');body.classList.remove('openAside')}else body.classList.toggle('noPreview')});
 pick('closePreview',()=>{body.classList.remove('mobilePreview');if(!small())body.classList.add('noPreview')});
 $('wCanvas').addEventListener('pointerdown',()=>body.classList.remove('openAside'));
 pick('refresh',()=>proof(true));$('auto').onchange=()=>{if($('auto').checked)queueProof(20);else clearTimeout(buildTimer)};
 function scale(n){zoom=Math.min(2.8,Math.max(.5,n));$('scale').textContent=Math.round(zoom*100)+'%';for(const p of $('wProof').children)p.style.width=100*zoom+'%'}
 pick('plus',()=>scale(zoom+.2));pick('minus',()=>scale(zoom-.2));pick('scale',()=>scale(1));
 if(!nativeSize)new ResizeObserver(()=>{for(const v of view.values())resize(v.x)}).observe($('paper'));
 addEventListener('keydown',e=>{
  if(e.key.toLowerCase()==='s'&&(e.ctrlKey||e.metaKey)){e.preventDefault();$('save').click()}
  if(e.key==='Escape'&&!modal.open)body.classList.remove('openAside','mobilePreview')
 });
 addEventListener('beforeunload',e=>{if(dirty()||blocking||saving||oldDraft){cache();e.preventDefault();e.returnValue=''}});
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&dirty()&&!conflict&&!composing)flush().catch(()=>{});else if(!document.hidden)watch()});
 addEventListener('online',()=>{if(dirty()&&!conflict)flush().catch(()=>{});else watch()})
}
async function watch(){
 if(!state||watching||saving||blocking||conflict||document.hidden||composing)return;
 watching=true;
 try{
  const initial=state.version,d=await api('changes');if(initial!==state.version)return;
  if(saving||blocking||conflict||composing)return;
  net=d.network;
  if(d.version!==state.version){
   if(dirty()){status('版本冲突','bad');warning('另一端已更新文档。请下载这边的草稿，再载入主机稿合并。',true);return}
   if(modal.open)return;
   const latest=await api('state');
   if(initial!==state.version||dirty()||saving||blocking||composing||modal.open)return;
   render(latest);notify('已同步主机上的新版本。')
  }else{
   const was=state.busy;Object.assign(state,d);
   if(was!==state.busy)occupied();
   if(!dirty()){saved();if(!state.busy)warning()}
   renderProof();if(!state.busy&&!state.error&&!state.building&&!building&&!dirty()&&state.preview?.tex!==state.version&&!modal.open)queueProof(1800)
  }
 }catch(e){status('主机离线','bad');warning('无法读取主机，已输入的内容请保留在本页。'+e.message)}
 finally{watching=false}
}
const outside=externalPanel({
 save:flush,clean:()=>state&&!blocking&&!conflict&&!dirty()&&!saving&&!composing,
 version:()=>state.version,notify,compare:id=>versions(id).catch(e=>notify(e.message)),
 apply:async()=>{const latest=await api('state');if(dirty()||saving||blocking)throw Error('新稿已保存到主机，请先保留本页草稿。');render(latest)}
});
async function start(){
 let d;[d,net]=await Promise.all([api('state'),api('remote')]);
 $('desktop').hidden=net.remote;
 let stored;try{stored=JSON.parse(sessionStorage.getItem(key))}catch{}
 if(stored?.edits){
  if(stored.version===d.version)edits=stored.edits;
  else{oldDraft=stored;conflict=true}
 }
 render(d);bind();setInterval(watch,4500);
 if(oldDraft){warning('上次断开时留有未合并的草稿，主机上已有其他版本。请先下载文字备查。',true);$('paper').inert=true;status('待合并','bad');return}
 if(dirty()){status('待确认','busy');warning('已找回本页未保存的输入。请核对后点击保存。');return}
 const q=new URLSearchParams(location.search);if(q.size)history.replaceState(null,'',location.pathname);
 if(q.has('external'))await outside.open(q.get('external'));else if(q.has('compare'))await versions();else if(q.has('data'))await data();else if(q.has('backup'))await backup()
}
start().catch(e=>{warning('未能打开文档。'+e.message);status('打开失败','bad');$('back').onclick=()=>location.assign('/')})
})();
