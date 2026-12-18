'use strict';
function initStudioTools(ctx){
 const {$,q,el,btn,api,toast,dialog,modal,mb,text,row,close,link,files,save,block,section,sectionName,offsetOf,labelRange,encodeText}=ctx;
 const isLocal=location.hostname==='127.0.0.1';
 let job=null,anchor=null,options={},resultTimer=null,backupTimer=null,working=false;
 const valid=b=>b&&['title','abstract','keywords','heading','para','item','figure','table','highlight'].includes(b.kind);
 const aiButton=$('aiBtn'),cloud=$('backupBtn');
 function show(title,...items){
  dialog(title,...items);
  modal.classList.add('workTools')
 }
 modal.addEventListener('close',()=>{modal.classList.remove('workTools');clearTimeout(backupTimer)});
 function form(label,input){
  const wrap=el('label','setting');wrap.append(el('span','',label),input);return wrap
 }
 function select(id,values){
  const x=el('select');x.id=id;
  for(const [v,t] of values){const op=el('option','',t);op.value=v;x.append(op)}return x
 }
 function input(placeholder,value=''){
  const x=el('input');x.autocomplete='off';x.spellcheck=false;x.placeholder=placeholder;x.value=value;return x
 }
 async function checkBackup(open=false){
  try{
   const v=await api('backup/status');cloud.title=v.message;cloud.className=(v.auto&&v.online&&v.exists&&!v.queued&&!v.busy&&v.version===ctx.rev()&&!ctx.unsaved()&&v.message.startsWith('已写入'))?'synced':'pending';
   if(!open||open==='refresh'&&(!modal.open||!$('backupInfo')))return;
   const status=el('div','backupNote');status.append(el('strong','',v.message),el('small','',v.folder||'正在等待 Google 云端硬盘'));
   const stats=el('div','bakStats');
   for(const [k,n] of [['工作稿图件',v.figures],['数据文件',v.datasets],['历史版本',v.history],['备份大小',v.size?(v.size/1048576).toFixed(1)+' MB':null]]){
    const cell=el('div');cell.append(el('small','',k),el('b','',n??'—'));stats.append(cell)
   }
   const run=btn(v.busy?'备份中…':'立即备份',async()=>{
    run.disabled=true;
    try{
     if(!await save(true)){close();return}
     await api('backup/run',{});run.textContent='备份中…';scheduleBackup(450)
    }catch(e){alert(e.message);run.disabled=false}
   },'primary');run.id='runBackup';run.disabled=v.busy;
   const tools=row(run);
   if(v.exists)tools.append(link('下载恢复包 ↓','api/backup/download'));
   if(isLocal){
    const toggle=btn(v.auto?'暂停自动备份':'开启自动备份',async()=>{
     try{await api('backup/settings',{auto:!v.auto});checkBackup(true)}catch(e){alert(e.message)}
    },'secondary');tools.append(toggle)
   }
   const d=el('div','backupInfo');d.id='backupInfo';
   d.append(text('最近本地打包　'+(v.localAt||'尚未完成')),text('最近写入云盘　'+(v.cloudAt||'等待首次写入')),text('云盘文件　　　'+(v.cloudFile||'—')));
   if(v.exists&&!v.pdfMatches)d.append(el('p','bad','包中的 PDF 是上一次成功编译结果，正文已包含保存的修改。'));
   if(v.version&&v.version!==ctx.rev()||ctx.unsaved())d.append(el('p','bad','当前稿有更新，建议先保存再点击「立即备份」。'));
   const tips=el('div','toolNote','备份内容包括论文、参考文献、投稿亮点、工程资源、研究数据、全部现存版本和最后一次编译的 PDF。首次自动备份后，文件变动停止约一分钟再备份，间隔至少 5 分钟。每天保留一个 ZIP。');
   show('Google 云端硬盘备份',status,stats,d,tools,tips,el('small','','工作台验证云盘目录中的文件，最终上传状态以 Google Drive 桌面版为准。'));
   if(v.busy||v.queued)scheduleBackup(v.busy?1500:7000)
  }catch(e){if(open)alert(e.message)}
 }
 function scheduleBackup(ms){clearTimeout(backupTimer);backupTimer=setTimeout(()=>{if(modal.open&&$('backupInfo'))checkBackup('refresh')},ms)}
 cloud.onclick=()=>checkBackup(true);
 function getRange(b){
  if(!valid(b))return;
  let z=b.kind==='table'?command(b.raw,'caption'):b.kind==='figure'?figureInfo(b.raw).cap:labelRange(b);
  if(!z||!z.text.trim())return;
  const start=offsetOf(b).start+z.a;
  return {start,end:start+z.text.length,text:z.text,title:b.name}
 }
 function capture(b){
  const full=getRange(b),x=ctx.field();
  if(!full||!x?.isConnected||!$(b.key)?.contains(x)||x.tagName!=='TEXTAREA'||x.selectionStart===x.selectionEnd||x.classList.contains('code'))return;
  const encode=b.file.endsWith('.tex')?encodeText:s=>s;
  if(encode(x.value)!==full.text)return;
  const start=full.start+encode(x.value.slice(0,x.selectionStart)).length;
  const end=full.start+encode(x.value.slice(0,x.selectionEnd)).length;
  const t=files()[b.file].slice(start,end);
  if(t.trim())return {start,end,text:t,title:b.name+' · 选区'}
 }
 function clearJob(){
  job=null;working=false;clearTimeout(resultTimer);aiButton.textContent='AI 改稿';
  try{sessionStorage.removeItem('paper.advice.'+location.pathname)}catch{}
 }
 function waiting(){
  const status=el('div','backupNote');status.id='aiWait';
  status.append(el('strong','','主机 AI 正在生成建议…'),el('small','','可暂时关闭窗口。点击「AI 处理中」重新查看。若稿件有新改动，需重新生成建议。'));
  show('AI 改稿',status,row(btn('返回编辑',close,'secondary')))
 }
 function showResult(){
  const j=job;if(!j)return;
  const stale=ctx.unsaved()||ctx.rev()!==j.version;
  let body=el('div','aiReview'),summary=el('div','toolNote',stale?'稿件已发生变化。可以复制建议，重新生成后才能应用。':'勾选准备采用的修改。数字、公式或引用发生变化时会单独提示，默认不勾选。');
  const choose=[];
  for(const x of j.rows){
   const item=el('div','aiChoice'),check=el('input');check.type='checkbox';
   const same=x.text===x.after;check.disabled=same||stale;check.checked=!check.disabled&&!x.issues.length;
   let head=el('label','aiChoiceTitle');head.append(check,el('strong','',x.title),el('small','',same?'无改动':x.issues.length?'请核对':'建议修改'));item.append(head);
   const grid=el('div','aiTexts');
   const [before,after]=ctx.reviewPair(x.text,x.after);
   for(const [title,content] of [['修改前',before],['建议稿',after]]){
    const col=el('div');col.append(el('small','',title),content);grid.append(col)
   }
   item.append(grid,el('div','aiReason',x.note));
   if(x.issues.length)item.append(el('div','bad',x.issues.join('　·　')));
   choose.push([check,x]);body.append(item)
  }
  const apply=btn('采纳所选修改',async()=>{
   const chosen=choose.filter(([c])=>c.checked).map(([,x])=>x);
   if(!chosen.length)return alert('请先勾选修改。');
   if(ctx.rev()!==j.version||ctx.unsaved())return alert('稿件已更新，请重新生成。');
   if(chosen.some(x=>x.issues.length)&&!confirm('所选建议包含需要核对的数字、符号或其他变化。已确认这些变化正确，继续应用吗？'))return;
   apply.disabled=true;
   try{
    const fresh=await api('ai/apply',{id:j.id,selected:chosen.map(x=>x.id),confirm:true});
    clearJob();close();await ctx.refresh(fresh);toast('已应用建议。可在「版本」恢复 AI 修改前的稿件。')
   }catch(e){alert(e.message);apply.disabled=false}
  },'primary');apply.id='aiApply';apply.disabled=stale||!choose.some(([c])=>!c.disabled);
  const bottom=row(apply,btn('调整要求',()=>{clearJob();open(anchor)},'secondary'),btn('放弃建议',()=>{clearJob();close()}));bottom.classList.add('aiBottom');
  show('核对 AI 修改',summary,body,bottom)
 }
 async function poll(){
  if(!job)return;
  const id=job.id;
  try{
   const data=await api('ai/result?id='+encodeURIComponent(id));if(job?.id!==id)return;
   if(data.state==='running'){resultTimer=setTimeout(poll,1250);return}
   if(data.state==='error')throw Error(data.message);
   job=data;working=false;aiButton.textContent='查看建议';
   if(modal.open&&$('aiWait'))showResult();else toast('AI 建议已就绪，请点「查看建议」。')
  }catch(e){
   if(!e.status&&job&&job.state==='running'&&String(e.message).includes('连接')){resultTimer=setTimeout(poll,4000);return}
   clearJob();
   if(modal.open&&$('aiWait'))show('未能生成建议',text(e.message),row(btn('返回修改要求',()=>open(anchor),'secondary')));
   else toast(e.message)
  }
 }
 async function open(b){
  if(!ctx.ready())return;
  if(job)return working?waiting():showResult();
  if(ctx.source())return toast('请切回分块编辑，选择正文、图注、表题或亮点。');
  if(!b||!section().blocks.includes(b))b=section().blocks.find(valid);
  if(!valid(b))return toast('当前区块不支持 AI 改稿。请选择正文、图注、表题或亮点。');
  anchor=b;
  const selection=capture(b),single=getRange(b),all=section().blocks.map(getRange).filter(Boolean);
  const these=[];
  if(selection)these.push(['selection','已选文字']);
  if(single)these.push(['single',b.name+(b.kind==='figure'?' · 图注':b.kind==='table'?' · 表题':'')]);
  if(all.length)these.push(['section','本节全部文字 · '+all.length+' 个区块']);
  if(!these.length)return toast('找不到可编辑文字。');
  try{
   const settings=await api('ai/status');
   const scope=select('aiScope',these),style=select('aiStyle',[['polish','学术英文润色'],['short','精简表达'],['clarify','改善逻辑衔接'],['proof','只改语法和拼写'],['custom','按自定义要求修改']]);
   const provider=select('aiProvider',PaperUI.providers(settings));
   provider.value=options.provider&&settings.profiles.some(x=>x.id===options.provider)?options.provider:settings.default;
   if(options.style)style.value=options.style;
   const instruction=el('textarea','aiInstruction');instruction.id='aiRequest';instruction.maxLength=2400;instruction.placeholder='例如：用简洁的学术英文说明方法的局限，保留全部实验数据和引用。';instruction.value=options.instruction||'';
   const preview=el('div','aiExtract');
   const chosen=()=>scope.value==='selection'?[selection]:scope.value==='single'?[single]:all;
   scope.onchange=()=>{preview.textContent=chosen().map(x=>x.text).join('\n\n')};scope.onchange();
   const edit=btn('生成修改建议',async()=>{
    edit.disabled=true;
    try{
     if(!await save(true)){close();return}
     const source=files()[b.file],items=chosen().map(x=>({...x,start:Array.from(source.slice(0,x.start)).length,end:Array.from(source.slice(0,x.end)).length}));
     options={style:style.value,instruction:instruction.value,provider:provider.value};
     const start=await api('ai/start',{...options,file:b.file,items});
     job={id:start.id,state:'running'};working=true;try{sessionStorage.setItem('paper.advice.'+location.pathname,start.id)}catch{}
     aiButton.textContent='AI 处理中';waiting();poll()
    }catch(e){alert(e.message);edit.disabled=false}
   },'primary');edit.id='aiGenerate';
   const fields=row(form('修改范围',scope),form('修改方式',style));fields.classList.add('aiForm');
   const providerRow=row(form('由主机运行',provider));providerRow.classList.add('aiForm');
   const figureButton=b.kind==='figure'&&document.getElementById(b.key)?.querySelector('.plotEdit');
   if(figureButton)providerRow.prepend(btn('改图内文字',()=>figureButton.click(),'secondary'));
   providerRow.append(btn('AI 设置',()=>PaperUI.profiles(()=>open(b)),'secondary'));
   show('AI 改稿 · '+sectionName(section()),fields,preview,form('补充要求（可选）',instruction),providerRow,el('div','toolNote',(figureButton?'当前修改范围为图注等正文。修改坐标轴、图例或标注，请点「改图内文字」。':'')+'上方片段和要求将发给所选模型服务。AI 先生成建议，采纳前不会改稿。采纳时先存档，正文改动会触发编译。'),row(edit,btn('取消',close)))
  }catch(e){alert(e.message)}
 }
 aiButton.onclick=()=>open(block());
 function start(){
  checkBackup();setInterval(()=>{if(!document.hidden)checkBackup()},20000);
  try{const id=sessionStorage.getItem('paper.advice.'+location.pathname);if(id){job={id,state:'running'};working=true;aiButton.textContent='AI 处理中';poll()}}catch{}
 }
 return {start,valid,open}
}
