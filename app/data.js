'use strict';
async function showData(ctx){
 const {$,el,btn,link,row,input,field,select,message,call,close,show,copy,providers,modal}=PaperUI;
 const route='api/data',enc=encodeURIComponent;
 const view=async()=>{
  const resp=await call(route);
  const text=message(ctx.word?'此目录随文档一起备份。选择图片或生成图表后，可插入当前段落下方。':'每篇论文单独存放。研究数据进入恢复包，普通 LaTeX 工程 ZIP 不含此目录。可将下方主机路径提供给你在本机使用的其他 AI。');
  const path=el('div','dataHead'),dir=el('span','grow smallMsg wrap',resp.folder);
  const c=btn('复制目录',()=>copy(resp.folder,c),'secondary');path.append(dir,c);
  const group=el('div'),files=el('input');files.type='file';files.multiple=true;files.hidden=true;
  const add=btn('↑　上传数据',()=>files.click(),'primary');
  async function upload(arr){
   add.disabled=true;const failed=[];
   try{
    for(const f of arr){
     text.textContent='正在上传 '+f.name;
     try{await call(route+'/upload?name='+enc(f.name),f,true)}catch(e){failed.push(f.name+'　'+e.message)}
    }
    if(failed.length)alert(failed.join('\n'));if(modal.open&&text.isConnected)await view()
   }finally{add.disabled=false}
  }
  files.onchange=()=>upload([...files.files]);
  const drop=el('div','drop');drop.append(files,row(add,btn('刷新文件',view,'secondary'),el('span','smallMsg','支持绘图脚本 .py / .m / .R · 拖放上传 · 单个最大 256 MB')));
  drop.ondragover=e=>e.preventDefault();drop.ondrop=e=>{e.preventDefault();upload([...e.dataTransfer.files])};
  for(const f of resp.files){
   const d=el('div','dataRow'),s=el('div','grow');
   s.append(el('strong','',f.name),el('small','',(f.size/1024**2>=1?(f.size/1024**2).toFixed(1)+' MB':(f.size/1024).toFixed(1)+' KB')+'　·　'+f.when.slice(0,16)));
   d.append(s);
   if(f.script||(!ctx.word&&/\.pdf$/i.test(f.name)))d.append(btn('AI 改图内文字',()=>editPlotText({name:f.name,data:view}),'secondary'));
   if(f.readable&&!f.name.startsWith('绘图记录/'))d.append(btn('预览与图表',()=>sample(f),'secondary'));
   if((ctx.word?/\.(png|jpe?g)$/i:/\.(png|jpe?g|pdf)$/i).test(f.name))d.append(btn('用作插图',async()=>{
    const d=await call(route+'/generate',{name:f.name,kind:'image'});
    const output=el('div');show(f.name,output,btn('返回数据',view));renderOutput(output,d)
   },'secondary'));
   const fileCopy=btn('复制路径',()=>copy(resp.folder+'\\'+f.name.replaceAll('/','\\'),fileCopy));d.append(fileCopy,link('下载',route+'/download?name='+enc(f.name)));
   group.append(d)
  }
  if(!resp.files.length)group.append(el('p','empty','上传表格可生成图表与绘图代码。已有图可从图片卡片点「AI 改图内文字」，或上传绘图脚本修改静态标签。'));
  show('研究数据 · '+resp.files.length+' 个文件',path,text,drop,group,el('small','',ctx.word?'PNG 和 JPEG 可直接插入。CSV、XLSX 等数据可生成可编辑的 Word 表格和图件。':'支持保存 MAT、H5、NPY、ZIP、图件和其他常用研究文件。外部程序生成的单页 PDF、PNG 和 JPEG 可直接用作插图。'))
 };
 function renderOutput(output,d){
  function plotTools(){
   if(d.code)output.append(row(btn('AI 改图内文字',()=>editPlotText({name:d.code,data:view}),'secondary'),link('下载绘图代码',route+'/download?name='+enc(d.code))))
  }
  if(ctx.word){
   output.replaceChildren(message(d.detail));const caption=input('可留空');
   if(d.file){const i=el('img','samplePic');i.alt='待插入图片';i.src=route+'/preview?name='+enc(d.file);output.append(i,field('图注',caption))}
   const action=btn('插入当前段落后',()=>ctx.insert(d.rows?{kind:'table',rows:d.rows}:{kind:'image',file:d.file,caption:caption.value}),'primary');
   output.append(row(action));plotTools();action.scrollIntoView({block:'nearest'});return
  }
  const code=el('textarea','codeout');code.value=d.tex;code.readOnly=true;
  const c=btn('复制 LaTeX',()=>copy(code.value,c),'secondary');
  const actions=row(c,btn('插入正文',()=>ctx.insert(code.value),'primary'));
  output.replaceChildren(message(d.detail));
  if(d.figure){
   const img=el('img','samplePic');img.alt='本机生成的预览';img.onload=()=>actions.scrollIntoView({block:'nearest'});img.src='api/image?file='+enc(d.figure)+'&w=1100';output.append(img)
  }
  output.append(code,actions);plotTools();actions.scrollIntoView({block:'nearest'})
 }
 async function sample(f){
  const [s,profile]=await Promise.all([call(route+'/sample?name='+enc(f.name)),call('api/ai/status')]);
  const wrap=el('div','sheetView'),table=el('table');
  for(const [i,r] of [s.columns,...s.rows].entries()){
   const tr=el('tr');for(const cell of r)tr.append(el(i?'td':'th','',cell));table.append(tr)
  }
  wrap.append(table);
  const kinds=select([['line','折线图'],['scatter','散点图'],['bar','柱状图'],['table',ctx.word?'Word 表格':'LaTeX 表格']]);
  const cols=s.columns.map((v,i)=>[i,(i+1)+' · '+v]);const x=select(cols,0),y=select(cols,cols.length>1?1:0);
  const n=input('1 至 100','10');n.type='number';n.min=1;n.max=100;
  const xf=field('横坐标',x),yf=field('纵坐标',y),nf=field('取前几行',n);
  kinds.onchange=()=>{xf.hidden=yf.hidden=kinds.value==='table';nf.hidden=!xf.hidden};kinds.onchange();
  const provider=select(providers(profile),profile.default);
  const task=input('例如，比较不同时间段的平均测量值');
  const ai=el('details'),note=message('仅将文件名、上方预览、列名和要求发给所选模型。主机根据建议选列，用完整数据绘图。');
  const ask=btn('请 AI 推荐图表',async()=>{
   note.textContent='正在请求建议…';
   try{const d=await call(route+'/plan',{name:f.name,task:task.value,provider:provider.value,checksum:s.checksum});output.replaceChildren();kinds.value=d.kind;x.value=d.x;y.value=d.y;kinds.onchange();note.textContent=d.note+'　可调整选列后点击「本机生成」。'}catch(e){note.textContent=e.message}
  },'secondary');
  ai.append(el('summary','','AI 辅助选择图表与坐标轴'),field('主机连接',provider),field('绘图目的',task),note,ask);
  const output=el('div');for(const ctl of [kinds,x,y,n])ctl.addEventListener('change',()=>output.replaceChildren());
  const make=btn('本机生成',async()=>{
   const d=await call(route+'/generate',{name:f.name,kind:kinds.value,x:x.value,y:y.value,n:n.value});
   renderOutput(output,d)
  },'primary');
  show(f.name,el('small','','首行为列名，显示前 8 行与最多 70 列，Excel 读取首张工作表。'),wrap,row(field('输出类型',kinds),xf,yf,nf),ai,row(make,btn('返回数据',view)),output)
 }
 try{await view()}catch(e){alert(e.message)}
}
