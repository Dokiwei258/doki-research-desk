'use strict';
(()=>{
 const {$,el,btn,link,row,input,field,select,message,call,close,show,profiles,copy,modal}=PaperUI;
 let list=[],net={},filter='all',last='';
 const path=p=>'/p/'+p.id+'/';
 async function load(){
  try{
   const d=await call('/api/library');net=d.network;
   $('host').textContent=net.online?(net.remote?'远程写作':'专网已连接'):'主机 · '+net.message;$('host').classList.toggle('online',net.online);
   $('warnings').textContent=d.errors.join('\n');$('warnings').hidden=!d.errors.length;
   const now=JSON.stringify(d.items);if(last===now)return;last=now;list=d.items;
   const active=list.filter(x=>!x.archived);$('number').textContent=active.length;
   $('summary').textContent='共 '+active.reduce((n,p)=>n+p.data,0)+' 份研究数据　·　'+active.reduce((n,p)=>n+p.history,0)+' 个历史版本';
   $('cloud').textContent='Google 云端硬盘目录　'+list.filter(x=>x.backup.online&&!x.backup.queued&&!x.backup.busy&&x.backup.message.startsWith('已写入')).length+' / '+list.length+' 已写入';
   draw()
  }catch(e){$('warnings').hidden=false;$('warnings').textContent='暂时无法读取项目，请确认主机在线。'+e.message}
 }
 const change=async(p,b)=>{await call(path(p)+'api/settings',b);await load()};
 function draw(){
  const box=$('cards');box.replaceChildren();const sort=$('sort').value;
  const filtered=list.filter(p=>(filter==='archive'?p.archived:!p.archived&&(filter!=='stars'||p.starred)&&(filter!=='word'||p.kind==='word'))&&p.title.toLowerCase().includes($('search').value.trim().toLowerCase()));
  filtered.sort((a,b)=>sort==='title'?a.title.localeCompare(b.title,'zh-CN'):b[sort].localeCompare(a[sort]));
  if(!filtered.length){const blank=el('div','blank');blank.append(el('h3','',list.length?'这里暂无匹配的论文':'开始你的第一篇论文'),el('p','',list.length?'试试其他关键词或分类。':'新建文档，或拖入 Word 文件和 LaTeX 工程 ZIP。'));box.append(blank)}
  for(const p of filtered){
   const a=el('article','paper'),url=path(p),thumb=link('',url,'thumb');thumb.setAttribute('aria-label','编辑 '+p.title);
   if(p.preview){const img=el('img');img.loading='lazy';img.alt='';img.src=url+'api/page?p=1&w=400&v='+p.preview;thumb.append(img)}
   else thumb.append(el('div','emptyPaper',p.title));
   if(p.kind==='word'){a.classList.add('wordCard');thumb.append(el('strong','wordBadge','W　Word'))}
   thumb.append(el('small','',p.pages?p.pages+' 页':p.kind==='word'?'待预览':'待编译'));
   const body=el('div','paperbody'),head=el('div','paperhead');
   const star=btn(p.starred?'★':'☆',()=>change(p,{starred:!p.starred}),p.starred?'gold':'');star.title=p.starred?'取消收藏':'收藏';head.append(link(p.title,url),star);
   const stats=el('div','paperfoot'),ok=p.backup.online&&!p.backup.queued&&!p.backup.busy&&p.backup.message.startsWith('已写入');
   let status=el('span','cloudstate'+(ok?' ok':''),ok?'已写入云盘':p.backup.busy?'正在备份':p.backup.auto?'等待备份':'自动备份暂停');status.title=p.backup.message;
   stats.append(status,el('span','',p.figures+' 图件'),el('span','',p.data+' 数据'),el('span','',p.history+' 版本'));
   const ext=link('外部改稿',url+'?external=1','extCardLink');
   if(p.pending||p.direct){ext.classList.add('hasReview');ext.append(el('b','',p.pending?String(p.pending):'!'))}
   const foot=el('div','papertools');foot.append(link('继续编辑　→',url,'enter'),link('数据',url+'?data=1'),link('对照',url+'?compare=1'),ext,el('div','grow'),btn('管理',()=>manage(p)));
   body.append(head,el('div','meta','修改于 '+p.modified.slice(0,16)+'　·　'+p.main),stats,foot);
   a.append(thumb,body);box.append(a)
  }
 }
 function manage(p){
  const name=input('论文名称',p.title);const controls=row(btn('保存名称',async()=>{await change(p,{title:name.value});close()},'primary'),btn(p.archived?'移回我的论文':'归档',async()=>{await change(p,{archived:!p.archived});close()},'secondary'));
  const base=path(p),back=p.backup;
  let links=row(p.kind==='word'?link('下载 DOCX',base+'api/word/download','secondary'):link('导出工程 ZIP',base+'api/zip','secondary'),link('查看云备份',base+'?backup=1','secondary'));if(back.exists)links.append(link('下载恢复包',base+'api/backup/download','secondary'));
  const enable=el('input');enable.type='checkbox';enable.checked=p.packages;
  const allow=el('label','checkPref');allow.append(enable,' 允许 Tectonic 在编译时下载缺少的宏包');enable.onchange=async()=>{try{await change(p,{packages:enable.checked})}catch(e){alert(e.message);enable.checked=!enable.checked}};
  show('管理论文',field('论文名称',name),controls,...(p.kind==='word'?[]:[allow]),message('本机项目目录　workspace\\projects\\'+p.id+'\n'+back.message+'　'+(back.cloudAt||'')),links,el('small','','归档后仍会备份，随时可以移回。单独导出不含研究数据和历史版本，完整迁移请使用恢复包。'))
 }
 function create(type,file=null){
  const isZip=type!=='new',restore=type==='recover',name=input(restore?'留空沿用原名':'输入论文名称',file?.name.replace(/\.zip$/i,'')||'');
  const main=input('自动识别，例如 main.tex'),lang=select([['en','英文 · Article'],['zh','中文 · XeLaTeX 字体']]);
  const upload=el('input');upload.type='file';upload.accept='.zip';let picked=file;
  const area=el('div','drop'),filename=el('div','smallMsg',file?.name||'点击选择文件，或把 ZIP 拖到这里');
  const pick=f=>{if(!f)return;picked=f;filename.textContent=f.name;if(!restore&&!name.value)name.value=f.name.replace(/\.zip$/i,'')};
  area.append(upload,filename);upload.onchange=()=>pick(upload.files[0]);area.ondragover=e=>{e.preventDefault();area.classList.add('drag')};area.ondragleave=()=>area.classList.remove('drag');area.ondrop=e=>{e.preventDefault();area.classList.remove('drag');pick(e.dataTransfer.files[0])};
  const codePick=el('input'),codeOpt=el('label','checkPref');codePick.type='checkbox';
  codeOpt.append(codePick,el('span','','将包内的 .py、.m、.R 脚本另存到数据区并随论文备份。主机不会运行脚本。'));
  const msg=message(restore?'恢复为独立副本，包含工作稿、数据和版本。原项目保持不变。':isZip?'支持 UTF-8 或 GB18030 编码的 LaTeX 工程，限 180 MB。多个主文件时请指定路径。':'自动创建可编译的文章骨架、参考文献、投稿亮点与专属数据目录。');
  const submit=btn(restore?'恢复为新论文':isZip?'导入并打开':'新建并打开',async()=>{
   if(!name.value.trim()&&!restore){name.focus();return}
   if(isZip&&!picked)return upload.click();
   msg.textContent='正在主机上创建项目，请稍候…';
   try{
    const result=isZip?await call('/api/'+type+'?'+new URLSearchParams({name:name.value,main:main.value,plots:codePick.checked?'1':'0'}),picked,true):await call('/api/create',{name:name.value,language:lang.value});
    if(result.ignored?.length)alert('已导入。以下非工程文件已跳过，可单独加入数据区。\n'+result.ignored.slice(0,10).join('\n'));
    location.assign(path(result))
   }catch(e){msg.textContent=e.message}
  },'primary');
  show(restore?'从恢复包新建论文':isZip?'导入 LaTeX 工程':'新建空白论文',...(isZip?[area]:[]),field('论文名称',name),...(restore?[]:isZip?[field('主文件路径（选填）',main),codeOpt]:[field('文档语言',lang)]),msg,row(submit,btn('取消',close)));if(!isZip)name.focus()
 }
 const isWord=f=>f&&/\.(docx|doc)$/i.test(f.name);
 function word(picked=null){
  const name=input('输入文档名称'),file=el('input'),drop=el('div','wordDrop'),title=el('strong','','拖入 Word 文件，或点击选择'),note=message('导入时保留一份原件，日常编辑保存为 DOCX。请只导入可信文件。');
  file.type='file';file.accept='.docx,.doc';file.hidden=true;
  const toggle=el('div','tabs wordTabs'),panel=el('div','wordPanel'),inbox=el('div'),next=btn('导入并打开',submit,'primary');
  let source='upload',chosen=null,selected=null;
  const choose=f=>{
   if(!f)return;
   if(!isWord(f)||f.size>100*1024**2||!f.size){note.textContent='请选择 100 MB 以内的 DOCX 或 DOC 文件。';return}
   chosen=f;name.value=f.name.replace(/\.docx?$/i,'').slice(0,180);title.textContent=f.name+'　·　'+(f.size/1024/1024).toFixed(2)+' MB';note.textContent='原文件保留在项目中。导入后将自动打开编辑页并调用主机 WPS 排版。';
  };
  file.onchange=()=>choose(file.files[0]);drop.append(file,el('div','wIcon','W'),title,el('span','','DOCX / DOC　·　单个最大 100 MB　·　也可复制文件后粘贴'));
  drop.tabIndex=0;drop.setAttribute('role','button');drop.onclick=e=>{if(e.target!==file)file.click()};drop.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();file.click()}};
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')};drop.ondragleave=()=>drop.classList.remove('drag');drop.ondrop=e=>{e.preventDefault();e.stopPropagation();drop.classList.remove('drag');choose(e.dataTransfer.files[0])};
  async function submit(){
   if(source==='upload'&&!chosen)return file.click();
   if(source==='inbox'&&!selected){note.textContent='请先选择文件。';return}
   if(!name.value.trim())return name.focus();
   note.textContent='正在导入主机，请稍候…';
   try{
    const p=source==='upload'?await call('/api/word/import?'+new URLSearchParams({name:name.value,ext:chosen.name.split('.').pop().toLowerCase()}),chosen,true):await call('/api/word/'+(source==='blank'?'create':'inbox'),{name:name.value,file:selected});
    location.assign(path(p))
   }catch(e){note.textContent=e.message}
  }
  async function render(key){
   source=key;for(const b of toggle.children)b.classList.toggle('on',b.dataset.key===key);
   next.textContent=key==='blank'?'新建并打开':'导入并打开';name.value='';
   note.textContent=key==='blank'?'新文档带有标题和一个可编辑的正文段落。标题和我的论文名称可以分别修改。':'导入时保留一份原件，日常编辑保存为 DOCX。请只导入可信文件。';
   panel.replaceChildren();
   if(key==='upload'){panel.append(drop);choose(chosen)}
   if(key==='inbox'){
    selected=null;panel.append(inbox);inbox.textContent='正在读取主机目录…';
    const d=await call('/api/word/inbox');if(source!==key)return;
    const c=btn('复制路径',()=>copy(d.folder,c),'secondary');
    const list=el('div','wordFiles');inbox.replaceChildren(row(el('span','grow smallMsg wrap',d.folder),c,btn('刷新',()=>render(key))),list);
    for(const fn of d.files){
     const opt=btn(fn,()=>{selected=fn;name.value=fn.replace(/\.docx?$/i,'').slice(0,180);for(const b of list.children)b.classList.toggle('on',b===opt)},'choice');list.append(opt)
    }
    if(!d.files.length)list.append(el('p','empty','把 DOCX 或 DOC 复制到上面的文件夹，然后点「刷新」。'));
    note.textContent='选择一个文件导入副本。文件夹里的原件会留在原处，后续修改保存在工作台里。'
   }
   if(key==='blank')name.focus()
  }
  for(const [k,t] of [['upload','导入文件'],['blank','空白文档'],...(!net.remote?[['inbox','主机待导入']]:[])]){
   const a=btn(t,()=>render(k));a.dataset.key=k;toggle.append(a)
  }
  show('Word 文档',toggle,panel,field('文档名称',name),note,row(next,btn('取消',close)));
  render('upload')
 }
 $('wordNew').onclick=()=>word();
 $('new').onclick=()=>create('new');$('import').onclick=()=>create('import');$('recover').onclick=()=>create('recover');
 $('profiles').onclick=()=>profiles().catch(e=>alert(e.message));
 $('host').onclick=()=>{
  const url=input('',net.url);url.readOnly=true;
  const act=row(btn('复制地址',()=>copy(url.value),'primary'));
  if(!net.remote)act.append(btn(net.enabled?'停用专网入口':'启用专网入口',async()=>{if(net.enabled&&!confirm('请确认其他设备已经保存。停用新版工作台的专网入口？'))return;await call('/api/remote',{enabled:!net.enabled});close();await load()},'secondary'));
  show('跨设备写作',message(net.message),field('Tailscale 专网我的论文',url),act,el('p','','在其他电脑连接同一账号的 Tailscale 后打开上方地址。主机需要开机并运行工作台。'))
 };
 $('search').oninput=draw;$('sort').onchange=draw;
 for(const b of $('filters').children)b.onclick=()=>{for(const k of $('filters').children)k.classList.toggle('on',b===k);filter=b.dataset.view;draw()};
 addEventListener('dragover',e=>e.preventDefault());addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(!modal.open&&f){if(isWord(f))word(f);else create('import',f)}});
 addEventListener('paste',e=>{const f=e.clipboardData?.files[0];if(isWord(f)&&(!modal.open||modal.querySelector('.wordPanel'))){e.preventDefault();word(f)}});
 load().then(()=>{if(new URLSearchParams(location.search).has('word')){history.replaceState(null,'','/');word()}});setInterval(()=>{if(!modal.open&&!document.hidden)load()},12000);addEventListener('pageshow',load)
})();
