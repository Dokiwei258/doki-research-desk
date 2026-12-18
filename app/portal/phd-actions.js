import {el,box,row,field,sub,input,check,select,button,grow,sheet,flash,shortTime} from './ui.js'
import {request,refresh} from './client.js'

const api='/api/desk/phd/'
const ref=d=>({id:d.id,rev:d.rev})
const suffix=name=>name.split('.').pop().toLowerCase()
const group=name=>suffix(name)==='doc'?'docx':suffix(name)
export const current=d=>d.versions.find(v=>v.n===d.head)
export const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B'
export const stageOptions=db=>(db.order||Object.keys(db.stages)).map(k=>[k,db.stages[k]])
export function fileLink(d,v,preview=false){
  const a=el('a',preview?'soft':'',''+(preview?'预览 PDF':'下载'))
  a.href=api+'file?'+new URLSearchParams({id:d.id,v:v.n,view:preview?'1':'0'})
  if(preview){a.target='_blank';a.rel='noopener'}else a.download=v.name
  a.title=v.name+' · V'+v.n
  return a
}

async function save(action,data){
  try{return await request(api+action,data,action.startsWith('upload')?600000:160000)}
  catch(e){
    if(!e.status)throw Error('尚未收到主机确认，请先刷新核对文件和版本。')
    throw e
  }finally{refresh()}
}
function taskSheet(name,body,run,label='保存'){
  let running=false
  const message=sub('')
  const submit=button(label,async()=>{
    if(running)return
    running=submit.disabled=true
    close.disabled=true
    message.className=''
    message.textContent='处理中…'
    try{
      await run(dialog,message)
    }catch(e){
      message.className='red'
      message.textContent=e.message
    }finally{running=submit.disabled=close.disabled=false}
  },'solid')
  submit.dataset.save=''
  body.append(row(message,grow(),submit))
  const dialog=sheet(name,body,()=>{},'phdSheet')
  const close=dialog.querySelector('.icon')
  dialog.oncancel=e=>{if(running)e.preventDefault()}
  return dialog
}

export function chooseFiles(ctx,d=null){
  const picker=input('file','','选择博士材料')
  picker.accept=ctx.db.extensions.map(x=>'.'+x).join(',')
  picker.multiple=true
  picker.hidden=true
  ctx.root.append(picker)
  picker.oncancel=()=>picker.remove()
  picker.onchange=()=>{
    const files=[...picker.files]
    picker.remove()
    if(files.length)importFiles(ctx,files,d)
  }
  picker.click()
}

export function importFiles(ctx,files,target=null){
  if(!files.length)return
  const db=ctx.db
  const stage=select(stageOptions(db),target?.stage||ctx.stage,'存放阶段')
  const shelf=select(Object.entries(db.shelves),target?.shelf||ctx.shelf,'存放区域')
  const controls=row(field('阶段',stage),field('位置',shelf))
  controls.hidden=!!target
  const [groupLabel,grouped]=check('合成同一份文件的多个版本',!!target)
  groupLabel.hidden=!!target||files.length<2
  const title=input('text',target?.title||files[0].name,'这组版本的共同标题',160)
  const name=field('文件标题',title)
  name.hidden=!!target||files.length>1
  grouped.onchange=()=>name.hidden=!grouped.checked
  const note=input('text','','版本说明，如导师批注、学院盖章版（选填）',120)
  const [active,activate]=check('把本批最新的新增版本设为当前稿',false)
  active.hidden=!target
  const list=box('phdQueue')
  const records=files.map(file=>{
    const info=sub(size(file.size))
    list.append(row(el('span','',file.name),info))
    return {file,info}
  }).sort((a,b)=>a.file.lastModified-b.file.lastModified)
  const hint=sub('同名材料追加版本，同一区域内内容重复会跳过。不同文件名可勾选合并。默认按文件修改时间选当前稿，已指定当前稿或标记过状态的材料会保留当前版。')
  const body=box('stack',target?el('strong','',target.title):null,controls,list,groupLabel,name,note,active,hint,
    sub('单个文件上限 200 MB。仅导入你选中的文件，所有版本都会进入 Google 云盘备份目录。'))
  let linked=target,added=0,skipped=0
  taskSheet(target?'追加版本':'整理 '+files.length+' 个文件',body,async(dialog,message)=>{
    const groupedBatch=!!target||grouped.checked
    if(!name.hidden&&!title.value.trim())throw Error('请输入文件标题。')
    if(groupedBatch&&records.some(r=>group(r.file.name)!==group(target?.original||files[0].name)))
      throw Error('同一组版本应为相同文件格式。可以分别导入不同格式。')
    const invalid=records.find(({file:f})=>!db.extensions.includes(suffix(f.name))||!f.size||f.size>db.limit)
    if(invalid)throw Error('请移除空文件、超限或不支持的文件后重选。请检查 '+invalid.file.name)
    for(const n of [stage,shelf,grouped,title,note,activate])n.disabled=true
    const errors=[]
    for(const [i,r] of records.entries()){
      if(r.done)continue
      const f=r.file
      message.textContent='保存中 '+(i+1)+' / '+records.length
      r.info.className=''
      r.info.textContent='上传中…'
      const args={stage:stage.value,shelf:shelf.value,name:f.name,modified:f.lastModified,note:note.value,
        current:activate.checked?'1':'0',title:name.hidden?f.name:title.value.trim()}
      if(groupedBatch&&linked)Object.assign(args,ref(linked))
      try{
        const result=await save('upload?'+new URLSearchParams(args),f)
        if(result.elsewhere&&groupedBatch){
          r.info.textContent='已在「'+result.doc.title+'」'
          skipped++
        }else{
          if(groupedBatch)linked=result.doc
          if(result.duplicate){skipped++;r.info.textContent='重复，已跳过'}
          else{added++;r.info.textContent=result.current?'当前版':'历史版'}
        }
        r.done=true
      }catch(e){
        r.info.textContent=e.message
        r.info.className='red'
        errors.push(e.message)
        if(groupedBatch)break
      }
    }
    await ctx.show(stage.value,shelf.value)
    if(errors.length)throw Error('已保存 '+added+' 份。'+errors[0])
    dialog.close()
    flash('已存入 '+added+' 个版本'+(skipped?'，跳过 '+skipped+' 个重复文件':''))
  },'确认存入')
}

export function copyFile(ctx,d){
  const stage=select(stageOptions(ctx.db),d.stage,'复制到阶段')
  const shelf=select(Object.entries(ctx.db.shelves),d.shelf==='template'?'mine':'template','复制到区域')
  const title=input('text',d.title,'新文件标题',160)
  const body=box('stack',sub('只复制当前版 V'+d.head+'。后续编辑与原件分开保存。'),
    field('新文件标题',title),row(field('阶段',stage),field('位置',shelf)))
  taskSheet(d.shelf==='template'?'用模板创建副本':'复制到其他位置',body,async dialog=>{
    await save('copy',{...ref(d),stage:stage.value,shelf:shelf.value,title:title.value})
    dialog.close()
    await ctx.show(stage.value,shelf.value)
    flash('已创建独立副本')
  },'创建副本')
}

function editFile(ctx,d){
  const title=input('text',d.title,'文件标题',160)
  const note=input('textarea',d.note,'例如提交要求、导师意见或材料用途',2000)
  const status=select(ctx.db.states.map(x=>[x,x]),d.state,'材料状态')
  const [archive,archived]=check('归档，仍保留全部版本和备份',d.archived)
  const body=box('stack',field('文件标题',title),field('备注',note),
    d.shelf==='mine'?field('材料状态',status):null,archive)
  taskSheet('整理文件',body,async dialog=>{
    await save('edit',{...ref(d),title:title.value,note:note.value,state:status.value,archived:archived.checked})
    dialog.close()
    await ctx.load()
    flash(archived.checked?'文件已归档':'文件信息已保存')
  })
}

function editVersion(ctx,d,v){
  const note=input('text',v.note,'版本说明',120)
  taskSheet('标注 V'+v.n,box('stack',sub(v.name),field('版本说明',note)),async dialog=>{
    await save('edit',{...ref(d),version:v.n,caption:note.value})
    dialog.close()
    await ctx.load()
    flash('版本说明已保存')
  })
}

function setCurrent(ctx,d,v){
  const body=box('stack',el('strong','',v.name),sub('将 V'+v.n+' 设为当前稿并保留其他版本。自动导入旧材料时不再切换当前稿。'+
    (d.shelf==='mine'?'文件状态将重置为草稿。':'')+
    (d.project?'关联的编辑项目不会被改写。':'')))
  taskSheet('切换当前版',body,async dialog=>{
    await save('edit',{...ref(d),head:v.n})
    dialog.close()
    await ctx.load()
    flash('已切换至 V'+v.n)
  },'设为当前版')
}

function openWorkspace(ctx,d,snapshot=false){
  const zip=suffix(current(d).name)==='zip'
  const fieldInput=input('text','',snapshot?'如导师修改后第二稿（选填）':'如 main.tex，只有多个主文件时需要',snapshot?120:190)
  const message=snapshot?'请先在编辑器保存修改。将工作稿作为新版本存入，旧版仍可下载。相同内容会跳过。新版本的状态为草稿。':
    '将在「我的论文」新建独立的'+(zip?' LaTeX 工程':' Word 项目')+'。只打开可信文件。编辑后回这里点「存回新版本」，原存档和模板都不会被改写。'
  const body=box('stack',el('strong','',d.title+' · V'+d.head),sub(message),
    snapshot||zip?field(snapshot?'版本说明':'主文件路径',fieldInput):null)
  taskSheet(snapshot?'存回文件台':'创建编辑项目',body,async(dialog,msg)=>{
    const result=await save('project',{...ref(d),action:snapshot?'snapshot':'create',
      [snapshot?'note':'main']:fieldInput.value})
    await ctx.load()
    if(snapshot){
      dialog.close()
      flash(result.duplicate?'内容与 V'+result.existing+' 相同，未重复存档':'已存回 V'+result.doc.head)
    }else{
      const next=box('stack',sub('编辑项目已创建。保存后请回文件台存档。'))
      if(result.ignored?.length)next.append(sub('工程导入时已跳过 '+result.ignored.slice(0,8).join('、')+'，原 ZIP 仍然保留。'))
      next.append(projectLink(result.doc))
      body.replaceChildren(next)
    }
  },snapshot?'确认存回':'创建项目')
}

function projectLink(d){
  const a=el('a','solid','打开编辑器 ↗')
  a.href='/p/'+encodeURIComponent(d.project.id)+'/'
  a.target='_blank'
  a.rel='noopener'
  return a
}
export function primary(ctx,d){
  if(d.archived)return button('整理',()=>editFile(ctx,d),'soft')
  if(d.shelf==='template')return button('使用模板',()=>copyFile(ctx,d),'soft')
  const v=current(d)
  if(d.project?.base===d.head)return projectLink(d)
  if(['doc','docx','zip'].includes(suffix(v.name)))
    return button(suffix(v.name)==='zip'?'转入 LaTeX':'转入 Word',()=>openWorkspace(ctx,d),'soft')
  if(suffix(v.name)==='pdf')return fileLink(d,v,true)
  return fileLink(d,v)
}

export function detail(ctx,d){
  const body=box('stack phdDetail')
  const area=sheet('文件与版本',body,()=>{},'phdSheet')
  function leave(fn){return ()=>{area.close();return fn()}}
  const v=current(d)
  const tools=row(fileLink(d,v))
  if(suffix(v.name)==='pdf')tools.append(fileLink(d,v,true))
  if(!d.archived){
    tools.append(button('追加版本',leave(()=>chooseFiles(ctx,d)),'soft'),
      button(d.shelf==='template'?'使用模板':'复制到…',leave(()=>copyFile(ctx,d)),'soft'))
  }
  tools.append(button('整理',leave(()=>editFile(ctx,d))))
  body.append(el('h3','',d.title),sub(ctx.db.stages[d.stage]+' / '+ctx.db.shelves[d.shelf]+' · 当前 V'+d.head+' · '+size(v.size)),
    d.note?el('p','',d.note):sub(v.name),tools)
  if(d.shelf==='mine'&&!d.archived){
    const editor=box('phdWorkspace')
    if(d.project?.base===d.head){
      editor.append(row(projectLink(d),button('存回新版本',leave(()=>openWorkspace(ctx,d,true)),'soft')),
        sub('编辑器中保存后回这里存档。文件台当前版只在存回时更新。'))
    }else if(['doc','docx','zip'].includes(suffix(v.name))){
      editor.append(row(button('从当前版创建编辑项目',leave(()=>openWorkspace(ctx,d)),'soft')),
        sub(d.project?'上一份编辑项目来自 V'+d.project.base+'，仍保留在「我的论文」。':'Word 文档与 LaTeX ZIP 可以转入工作台编辑。'))
    }else editor.append(sub('请下载后用本地软件修改，完成后在这里追加版本。'))
    body.append(editor)
  }
  body.append(el('h3','','全部版本 · '+d.versions.length))
  for(const entry of [...d.versions].reverse()){
    const active=entry.n===d.head
    const actions=row(fileLink(d,entry),button('标注',leave(()=>editVersion(ctx,d,entry))))
    if(!active&&!d.archived)actions.append(button('设为当前版',leave(()=>setCurrent(ctx,d,entry)),'soft'))
    const block=box('phdRevision'+(active?' isCurrent':''),el('strong','','V'+entry.n+(active?' · 当前版　':'　')+entry.name),
      sub('原修改时间 '+shortTime(entry.sourceTime)+' · '+size(entry.size)+' · 存入 '+shortTime(entry.added)),
      entry.note?el('p','',entry.note):null,actions)
    body.append(block)
  }
}
