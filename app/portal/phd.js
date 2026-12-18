import {box,button,el,grow,icon,input,row,select,sheet,shortTime,sub,title,flash} from './ui.js'
import {item,request,watch,connected} from './client.js'
import {chooseFiles,importFiles,stageOptions,detail,primary,current,size} from './phd-actions.js'

let place='proposal',section='mine'

function mount(area){
  let disposed=false,seq=0,cloudTimer,take=30
  const cloud=button('',backupDetails,'phdCloud')
  const root=box('phdView',title('博士文件台',cloud))
  const ctx={root,stage:place,shelf:section,load,show}
  const stages=box('phdStages')
  const sections=box('tabs')
  const choose=button('＋ 存入文件',()=>chooseFiles(ctx),'solid')
  const find=input('search','','搜索所有阶段、文件名或版本说明')
  const status=select([['live','全部状态'],['draft','草稿'],['pending','待提交'],['submitted','已提交'],['final','定稿'],['archived','已归档']],'live','按状态筛选')
  const head=row(sections,grow(),choose)
  head.classList.add('phdHead')
  const drop=button('',()=>chooseFiles(ctx),'phdDrop')
  const summary=sub(''),list=box('phdList'),content=box('stack phdBody',stages,head,drop,row(find,status),summary,list)
  const info=box('phdInfo',sub('正在读取文件…'))
  root.append(info)
  area.append(root)

  function show(stage,shelf){
    place=ctx.stage=stage
    section=ctx.shelf=shelf
    find.value=''
    status.value='live'
    take=30
    if(ctx.db)draw()
    return load()
  }
  function paintCloud(){
    const c=ctx.db?.cloud
    const pending=!connected()||c?.pending
    cloud.replaceChildren(icon('cloud'),connected()?(c?.message||'正在检查备份'):'主机未连接')
    cloud.classList.toggle('waiting',pending)
  }
  async function getCloud(){
    if(disposed||!ctx.db||document.hidden)return
    try{
      const data=await request('/api/desk/phd/status')
      if(!disposed){ctx.db.cloud=data;paintCloud()}
    }catch(e){cloud.textContent='备份状态待确认'}
  }
  function backupDetails(){
    const body=box('stack')
    const check=button('重新检查',async()=>{
      await request('/api/desk/phd/backup',{})
      await getCloud()
      flash('主机将重新检查备份')
    },'soft')
    const text=el('strong'),stat=sub(''),issues=box('stack')
    function render(){
      const c=ctx.db?.cloud
      text.textContent=connected()?(c?.message||'正在连接'):'主机未连接'
      issues.replaceChildren(...(c?.issues||[]).map(v=>el('small','red',v)))
      stat.textContent=c?.at?'上次确认 '+shortTime(c.at)+' · '+c.count+' 个版本':'首次存入后，主机将自动备份。'
    }
    body.append(row(text,grow(),check),stat,issues,el('h3','','主机存档'),sub('桌面 / 论文工作台 / 博士文件台'),
      el('h3','','Google 云端硬盘'),sub('我的云端硬盘 / 科研工作台备份 / 个人工作台 / 博士文件台'),
      sub('所有模板、个人文件及历史版本按阶段保留。文件索引记录显示标题、当前版、原名和备注。下载时可获得原始文件名。请通过文件台追加版本，避免直接改动存档。'),
      sub('云盘离线时先保存到主机。目录校验通过后，由 Google 云端硬盘桌面版负责上传，请在桌面版查看上传进度。'))
    const timer=setInterval(render,1400)
    sheet('博士文件备份',body,()=>clearInterval(timer),'phdSheet')
    render()
  }

  function card(d,searched){
    const v=current(d)
    const ext=v.name.split('.').pop().toUpperCase()
    const badge=el('b','phdBadge',ext)
    badge.dataset.type=ext
    const title=el('strong','',d.title)
    const line1=[d.archived?'已归档':'',searched?ctx.db.stages[d.stage]+' / '+ctx.db.shelves[d.shelf]:'',
      d.shelf==='mine'?d.state:'模板','当前 V'+d.head,size(v.size),shortTime(v.sourceTime)].filter(Boolean)
    const content=box('phdLabel',title,sub(line1.join(' · ')))
    if(v.note||d.note)content.append(sub(v.note||d.note))
    const open=button('',()=>detail(ctx,d),'phdOpen')
    open.append(badge,content)
    const history=button(d.versions.length+' 版 · 管理',()=>detail(ctx,d),'phdHistory')
    const tools=row(history,primary(ctx,d))
    if(d.project?.base===d.head&&!d.archived)history.textContent=d.versions.length+' 版 · 存回'
    return box('phdCard',open,tools)
  }
  function draw(){
    const {db,stage,shelf}=ctx
    if(!db)return
    const active=db.docs.filter(d=>!d.archived)
    const query=find.value.trim().toLowerCase()
    const templates=shelf==='template'
    stages.replaceChildren()
    for(const [key,label] of stageOptions(db)){
      const docs=active.filter(d=>d.stage===key)
      const n=docs.filter(d=>d.shelf==='mine').length
      const b=button('',()=>show(key,shelf),'phdStage')
      b.setAttribute('aria-pressed',String(stage===key&&!query))
      b.append(el('strong','',label),sub(n+' 份文件 · '+(docs.length-n)+' 套模板'))
      stages.append(b)
    }
    sections.replaceChildren()
    for(const key of ['mine','template']){
      const count=active.filter(d=>d.stage===stage&&d.shelf===key).length
      const b=button(db.shelves[key]+' '+count,()=>show(stage,key),key===shelf?'on':'')
      b.setAttribute('aria-pressed',String(shelf===key))
      sections.append(b)
    }
    choose.textContent=templates?'＋ 存入模板':'＋ 存入文件'
    drop.replaceChildren(icon('upload'),box('phdDropText',el('strong','','拖放或选择文件，存入'+db.stages[stage]+' · '+db.shelves[shelf]),
      sub('可批量存入或合并旧版本，支持 Word、PDF、PPT、Excel 和 ZIP 等')))
    head.hidden=drop.hidden=!!query
    for(const option of status.options)option.hidden=templates&&!query&&!['live','archived'].includes(option.value)
    if(status.selectedOptions[0]?.hidden)status.value='live'
    const state=status.value
    const docs=db.docs.filter(d=>{
      if(d.archived!==(state==='archived'))return false
      if(!['live','archived'].includes(state)&&(d.shelf==='template'||d.state!==status.selectedOptions[0].text))return false
      if(!query)return d.stage===stage&&d.shelf===shelf
      return [db.stages[d.stage],db.shelves[d.shelf],d.title,d.note,...d.versions.flatMap(v=>[v.name,v.note])].join(' ').toLowerCase().includes(query)
    })
    summary.textContent=(query?'跨阶段搜索':db.stages[stage]+' / '+db.shelves[shelf])+
      (state==='archived'?' · 已归档':'')+'　'+docs.length+' 份 · '+docs.reduce((n,d)=>n+d.versions.length,0)+' 个版本'
    list.replaceChildren(...docs.slice(0,take).map(d=>card(d,!!query)))
    if(take<docs.length)list.append(button('显示更多',()=>{take+=30;draw()},'soft'))
    if(!docs.length){
      const empty=query||state!=='live'?'没有匹配的材料':templates?'把学院发布的空白模板存到这里':'把这个阶段的历次稿件集中存放'
      const tip=query?'可按原文件名或备注查找。':state!=='live'?'切换文件区或更改筛选条件。':
        templates?'点击「使用模板」创建个人副本，原模板始终保留。':'同一份文件的不同命名版本可合并保存，内容完全相同的副本会跳过。'
      list.append(box('phdEmpty',el('strong','',empty),sub(tip)))
    }
  }
  function inputChange(){take=30;draw()}
  find.oninput=status.onchange=inputChange
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')}
  drop.ondragleave=()=>drop.classList.remove('over')
  drop.ondrop=e=>{
    e.preventDefault()
    drop.classList.remove('over')
    importFiles(ctx,[...e.dataTransfer.files])
  }
  root.ondragover=e=>e.preventDefault()
  root.ondrop=e=>e.preventDefault()
  async function load(){
    if(disposed)return
    const ticket=++seq
    try{
      const db=await request('/api/desk/phd')
      if(disposed||ticket!==seq)return
      ctx.db=db
      info.remove()
      if(!content.isConnected)root.replaceChildren(root.firstChild,content)
      draw()
      paintCloud()
    }catch(e){
      if(disposed||ticket!==seq)return
      info.replaceChildren(sub('未能刷新文件列表，请检查主机连接。'),button('重试',load,'soft'))
      root.append(info)
    }
  }
  const off=watch(ch=>{
    if(ch.has('phd-index')||ch.has('connection')||ch.has('full'))load()
  })
  load()
  cloudTimer=setInterval(getCloud,3500)
  return {dispose(){disposed=true;off();clearInterval(cloudTimer)}}
}
export default {id:'phd',label:'博士文件台',mount,hint:()=>item('phd-index')?.count?item('phd-index').count+' 份材料':'模板与版本'}
