'use strict';
// The paper editor owns the caption and TeX reference. This dialog only proposes a new asset.
async function editPlotText(ctx,linked=''){
 const {el,row,input,btn,select,field,link,message,providers,call,show,close,modal}=PaperUI;
 const request=(op,body)=>call('api/figtext/'+op,body);
 const download=(name,title='下载绘图代码')=>link(title,'api/data/download?name='+encodeURIComponent(name),'secondary');
 const ref={area:ctx.apply?'paper':'data',name:ctx.name,link:linked};
 const dataBtn=()=>btn('打开数据区',ctx.data,'secondary');
 const pending=message('正在本机检查文字层与绘图代码…');
 const showPanel=(title,...items)=>{
  const panel=el('div','plotPanel');panel.append(...items);show(title,panel)
 };
 showPanel('AI 改图内文字',pending);
 let src,settings;
 try{
  [src,settings]=await Promise.all([request('inspect',{ref}),call('api/ai/status').catch(()=>({profiles:[]}))])
 }catch(e){
  if(pending.isConnected)pending.replaceChildren(el('p','',e.message),row(dataBtn(),btn('返回',close)));
  return
 }
 if(!pending.isConnected||!modal.open)return;
 const base={ref,key:src.key,version:ctx.version};
 const script=src.mode==='script',chart=src.mode==='chart';
 const root=el('div','plotPanel'),head=el('div','plotHead');
 head.append(el('strong','',chart?'按原数据重绘':script?'修改绘图源码':'编辑 PDF 文字层'),el('span','',ctx.name));
 const note=chart?'数据来源 · '+src.source+'。主机使用生成时保存的数值重绘，原始数据和旧图不变。':
  script?'仅替换可识别的静态标签，另存源码副本。主机不会运行上传的脚本。请在原环境重绘，核对后再替换图片。':
  '这里只改图内文字，保留图注和原图。公式、转曲文字和位图可能无法选择。请检查新字体、上下标和位置。';
 root.append(head,el('p','plotNote',note));
 if(src.code)root.append(row(download(src.code,'下载原代码'),el('span','smallMsg wrap',src.code)));
 if(src.candidate&&!linked){
  const found=src.candidate,box=message('发现与此 PDF 校验值匹配的候选源码 · '+found.name.split('/').pop()+' / '+found.scope+'()。'+(found.ready?'已存入数据区。':'导入后整份脚本将随工程备份。')+' 重绘依赖原项目的其他文件。');
  box.append(row(btn(found.ready?'关联这份源码':'导入并关联源码',async()=>{
   if(items.some(t=>t.edit.value!==t.label.text)&&!confirm('关联脚本将重置输入框，继续吗？'))return;
   const v=found.ready?found:await request('import',{...base,hash:found.hash});
   if(box.isConnected&&modal.open)await editPlotText(ctx,v.name)
  },'secondary')));root.append(box)
 }
 if(src.scripts?.length){
  const source=select([['','仅修改 PDF'],...[...new Set([linked,...src.scripts].filter(Boolean))].map(n=>[n,n])],linked);
  source.onchange=()=>{if(items.some(t=>t.edit.value!==t.label.text)&&!confirm('切换绘图脚本将重置当前建议，继续吗？')){source.value=linked;return}editPlotText(ctx,source.value)};
  root.append(field('同时另存一份修改后的绘图脚本（可选，匹配静态标签或公式前的完整短语）',source))
 }
 if(!src.labels.length){
  root.append(message(script?'没有识别到可独立修改的静态标签。暂不解析变量拼接或动态表达式。':'图内没有识别到可编辑的文字。请在数据区上传原绘图代码。'),row(dataBtn(),btn('关闭',close)));
  show('AI 改图内文字',root);return
 }
 function photo(data,alt){
  const wrap=el('div','plotPhoto'),img=el('img');img.src=data;img.alt=alt;wrap.append(img);return wrap
 }
 const grid=el('div','plotGrid'),list=el('div','plotLabels'),items=[];
 let original,highlight;
 if(src.image){
  original=photo(src.image,'修改前的图件');highlight=el('div','plotBox');highlight.hidden=true;original.append(highlight);
  const preview=el('div','plotOriginal');preview.append(original,el('span','plotHint',chart?'原图':'点击图中文字定位右侧标签'));
  grid.append(preview);
  original.onclick=e=>{
   const bounds=original.getBoundingClientRect(),x=(e.clientX-bounds.left)/bounds.width,y=(e.clientY-bounds.top)/bounds.height;
   const found=items.find(t=>{const b=t.label.box;return b&&x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3]});
   if(found){search.value='';search.oninput();found.edit.focus();found.edit.scrollIntoView({block:'nearest'})}
  }
 }else grid.classList.add('scriptOnly');
 const right=el('div','plotRight'),count=el('span','smallMsg'),search=input('筛选原文字或位置');
 search.type='search';
 const selected=()=>items.filter(t=>t.check.checked);
 function refresh(){
  const changed=items.filter(t=>t.edit.value!==t.label.text);
  count.textContent='AI 已选 '+selected().length+' / '+items.length+'　·　已改 '+changed.length+' 处';
  for(const t of items)t.line.classList.toggle('modified',changed.includes(t))
 }
 function focus(label){
  if(!highlight||!label.box)return;
  const [x,y,r,b]=label.box;highlight.hidden=false;
  Object.assign(highlight.style,{left:x*100+'%',top:y*100+'%',width:(r-x)*100+'%',height:(b-y)*100+'%'})
 }
 function choose(on){for(const t of items)if(!t.line.hidden)t.check.checked=on;refresh()}
 const pick=row(btn('全选所示',()=>choose(true)),btn('取消所示',()=>choose(false)),count);
 if(!chart)right.append(search);
 right.append(pick,list);
 for(const label of src.labels){
  const line=el('div','plotLabel'),check=el('input'),edit=input('输入新文字',label.text),undo=btn('还原',()=>{edit.value=label.text;refresh()});
  const matched=!linked||src.matches?.includes(label.id);
  check.type='checkbox';check.checked=matched&&src.labels.length<=60;
  check.setAttribute('aria-label','发给 AI · '+label.where);edit.maxLength=180;edit.setAttribute('aria-label','新文字 · '+label.where);
  const old=el('div','plotOld');old.append(el('small','',label.where+(matched?'':' · 未匹配')),el('span','',label.text||'（空）'));
  old.onclick=()=>edit.focus();edit.onfocus=()=>focus(label);line.onmouseenter=()=>focus(label);
  edit.oninput=refresh;check.onchange=refresh;line.append(check,old,edit,undo);list.append(line);
  items.push({label,line,check,edit})
 }
 search.oninput=()=>{const q=search.value.toLowerCase().trim();for(const t of items)t.line.hidden=!(t.label.text+' '+t.label.where).toLowerCase().includes(q)};
 refresh();grid.append(right);root.append(grid);
 const task=el('textarea','plotTask');task.rows=2;task.maxLength=1600;
 task.placeholder='例如，将图例中的 Uncontrolled 改成 Baseline，只改图例，保留坐标轴和单位。';
 const model=select(providers(settings),settings.default);
 const status=el('div','plotStatus');status.setAttribute('role','status');
 const busy=async(text,run)=>{
  const controls=[...root.querySelectorAll('input,textarea,button,select')].filter(c=>!c.disabled);
  controls.forEach(c=>c.disabled=true);status.textContent=text;
  try{await run()}catch(e){status.textContent=e.message}finally{controls.forEach(c=>c.disabled=false)}
 };
 const ask=btn('生成 AI 建议',()=>busy('正在请求模型，仅发送勾选的原文字、位置编号和要求…',async()=>{
  const ids=selected().map(t=>t.label.id);
  const proposal=await request('suggest',{...base,task:task.value,provider:model.value,ids});
  if(!root.isConnected||!modal.open)return;
  if(proposal.edits.some(v=>{const t=items.find(x=>x.label.id===v.id);return t.edit.value!==t.label.text})&&!confirm('建议涉及你已修改的输入框。用新建议替换这些内容？')){status.textContent='已保留当前修改。';return}
  for(const e of proposal.edits)items.find(t=>t.label.id===e.id).edit.value=e.text;
  search.value='';search.oninput();refresh();
  const first=items.find(t=>t.edit.value!==t.label.text);
  if(first){first.edit.focus({preventScroll:true});first.line.scrollIntoView({block:'nearest'})}
  status.textContent=proposal.edits.length?'收到 '+proposal.edits.length+' 条建议，可手动调整或逐条还原。':'没有符合要求的改动，可调整要求或手动输入。'
 }),'secondary');
 ask.disabled=!settings.profiles.length;
 const ai=el('div','plotAI');ai.append(task,row(model,ask));
 root.append(ai,el('div','plotNote','勾选决定发给 AI 的范围。预览包含所有改过的输入框，可直接手改。不会发送图片、脚本、表格或正文。'),status);
 const preview=btn(script?'对照源码修改':'预览修改前后',()=>busy('正在主机生成对照…',async()=>{
  const edits=items.filter(t=>t.edit.value!==t.label.text).map(t=>({id:t.label.id,text:t.edit.value}));
  const result=await request('preview',{...base,edits});
  if(!root.isConnected||!modal.open)return;
  status.textContent='';review(result)
 }),'primary');
 const actions=row(preview,dataBtn(),btn('取消',close));actions.classList.add('plotActions');root.append(actions);
 function open(){show('AI 改图内文字',root)}
 function review(result){
  const panel=el('div','plotPanel'),compare=el('div','plotCompare');
  if(result.image){
   for(const [title,img] of [['原图',src.image],['修改预览',result.image]]){
    const part=el('div');part.append(el('strong','',title),photo(img,title));compare.append(part)
   }
   const zoom=btn('放大核对',()=>{zoom.textContent=compare.classList.toggle('large')?'并排对照':'放大核对'});
   panel.append(compare,row(zoom))
  }
  for(const change of result.changes){
   const diff=el('div','plotDiff');
   diff.append(el('small','',change.where),el('del','',change.old||'（空）'),el('ins','',change.text||'（空）'));panel.append(diff)
  }
  if(result.lines.length)panel.append(message('同时另存脚本 · '+result.lines.join('、')+'。请在原环境中核对重绘结果。'));
  if(result.warnings.length)panel.append(message(result.warnings.join('　')));
  const fine=script?'原脚本保留。新脚本需在自己的绘图环境运行。':ctx.apply?'确认后存档原稿，仅替换当前图件引用，保存并编译。请检查图例、字号和单位。':'新图与代码副本存入数据区，当前正文保持不变。';
  const back=btn('继续调整',open,'secondary');
  const accept=btn(ctx.apply?'确认替换并编译':script?'保存代码副本':'保存新版到数据区',async()=>{
   back.disabled=true;
   try{
    if(ctx.check)ctx.check();
    const r=await request('apply',{ticket:result.ticket});
    if(ctx.apply){await ctx.apply(r);return}
    const act=row(btn('返回数据区',ctx.data,'primary'));
    if(r.name)act.append(download(r.name,'下载新图'));
    if(r.code)act.append(download(r.code));
    showPanel('已保存新版本',message([r.name,r.code,r.record].filter(Boolean).join('\n')),act)
   }finally{back.disabled=false}
  },'primary');
  const actions=row(accept,back);actions.classList.add('plotActions');panel.append(message(fine),actions);show('核对 '+result.changes.length+' 处改动',panel)
 }
 open()
}
