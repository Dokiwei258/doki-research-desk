import {el,box,row,title,button,sub,input,select,check,grow,flash,shortTime,sheet} from './ui.js'
import {all,item,post,request,watch} from './client.js'
import {openPaper,exportBib,pdfLink} from './paper-detail.js'

const stages={plan:'解析研究需求',search:'检索学术来源',rank:'筛选与分类',files:'保存公开全文'}
const jobs=()=>all('paper-job').sort((a,b)=>b.created.localeCompare(a.created))
const running=()=>jobs().find(x=>stages[x.phase])
const draft={prompt:'',provider:'',limit:5,download:true}
const progress=j=>stages[j.phase]?stages[j.phase]+'…':j.phase==='error'?'未完成':
  j.candidates+' 条候选 · 新增 '+j.added+' 篇 · 已有 '+(j.ids.length-j.added)+' 篇 · '+j.saved+' 份 PDF'
const sourceText=r=>[r.year,r.authors.slice(0,2).join(', ')+(r.authors.length>2?' 等':''),r.venue].filter(Boolean).join(' · ')

function mount(area){
  let rows=[],selected=running()?.id||'',disposed=false,loading=true,busy=false,serial=0,take=25,filtered=[]
  const root=box('reader papersView')
  const head=title('论文库',button('检索记录',history),button('新检索',()=>compose(),'soft'))
  const composer=box('stack composer')
  const prompt=input('textarea',draft.prompt,'写下研究方向、年份和筛选要求，例如优先实验研究，按研究方法分类…',1200)
  prompt.rows=3
  prompt.oninput=()=>draft.prompt=prompt.value
  const examples=box('chips')
  for(const [name,value] of [
    ['生态监测','寻找基于遥感影像的森林覆盖变化研究，优先有公开全文的论文，按方法分类。'],
    ['储能材料','检索近五年关于钠离子电池材料的论文，按材料类型分类。'],
    ['机器翻译','检索 Transformer 机器翻译中的注意力机制研究，优先有公开全文的论文，按方法分类。']
  ])examples.append(button(name,()=>{prompt.value=draft.prompt=value;prompt.focus()}))
  const model=select([['','默认 AI'],['keywords','仅关键词 · 不用 AI']],'','选择检索模型')
  request('/api/ai/status').then(data=>{
    model.options[0].text='默认 · '+(data.profiles.find(x=>x.id===data.default)?.label||'工作台 AI')
    for(const p of data.profiles)model.add(new Option(p.label+(p.model?' · '+p.model:''),p.id))
    model.value=draft.provider
    if(model.selectedIndex<0)model.value=draft.provider=''
  }).catch(()=>{})
  const caution=sub('')
  function mode(){
    caution.textContent=model.value==='keywords'?'直接把关键词发给学术数据库，结果归入「待筛选」。建议使用英文主题词。':
      '所选 AI 读取需求和公开题录，生成检索词并筛选，可能消耗模型额度。请勿填写敏感信息。'
  }
  model.onchange=()=>{draft.provider=model.value;mode()}
  const limit=select([3,5,10,15].map(n=>[n,'最多 '+n+' 篇']),draft.limit,'最多收录篇数')
  limit.onchange=()=>draft.limit=Number(limit.value)
  const [dl,toggle]=check('自动保存公开 PDF',draft.download)
  toggle.onchange=()=>draft.download=toggle.checked
  const go=button('检索并入库',async()=>{
    if(!prompt.value.trim()){prompt.focus();flash('请先填写研究需求。');return}
    if(running()||busy)return
    busy=go.disabled=true
    try{
      const result=await post('papers/search',{prompt:prompt.value,provider:model.value,limit:Number(limit.value),download:toggle.checked})
      if(!disposed)choose(result.id)
    }finally{busy=false;go.disabled=!!running()}
  },'solid')
  const tuck=button('收起',()=>{composer.hidden=true;draw()})
  composer.append(row(el('h3','','想找什么论文？'),grow(),tuck),prompt,examples,
    box('paperOptions',model,limit,dl,go),caution)
  composer.hidden=!!selected||!!item('paper-index')?.count
  mode()
  const status=box('paperStatus')
  const find=input('search','','搜索标题、作者、期刊、DOI 或主题')
  const topic=select([['','全部主题']],'','主题分类')
  const year=select([['','年份']],'','发表年份')
  const filter=select([['','全部状态'],['star','收藏'],['unread','未读'],['read','已读'],['saved','有 PDF'],
    ['missing','仅题录'],['archived','归档']],'','阅读和全文状态')
  for(const control of [find,topic,year,filter])control.oninput=()=>{take=25;draw()}
  const list=box('paperList')
  const toolbar=box('paperFilters',find,topic,year,filter)
  const bib=button('导出 BibTeX',()=>exportBib(filtered),'soft')
  const counts=el('strong')
  const bar=row(counts,grow(),bib)
  const policy=sub('检索 OpenAlex、Crossref 和 arXiv。题录、分类和笔记随个人恢复包备份至 Google 云盘，PDF 只存主机「文献库」。')
  root.append(head,composer,status,bar,toolbar,list,policy)
  area.append(root)

  function compose(j){
    if(j){
      prompt.value=draft.prompt=j.prompt
      model.value=draft.provider=j.provider
      if(model.selectedIndex<0)model.value=draft.provider=''
      limit.value=String(draft.limit=j.limit)
      toggle.checked=draft.download=j.download
      mode()
    }
    composer.hidden=false
    head.lastChild.hidden=true
    area.scrollTop=0
    prompt.focus()
  }
  function choose(id){
    selected=id
    find.value=topic.value=year.value=filter.value=''
    take=25
    composer.hidden=true
    area.scrollTop=0
    draw()
  }
  function history(){
    const body=box('reader')
    const dialog=sheet('检索记录',body,()=>off(),'paperDialog')
    const paint=()=>{
      body.replaceChildren()
      for(const j of jobs()){
        const entry=button('',()=>{dialog.close();choose(j.id)},'newsEntry')
        entry.append(box('caption',el('strong','',j.prompt),sub(shortTime(j.created)+' · '+progress(j))),el('span','arrow','›'))
        body.append(entry)
      }
      if(!body.childElementCount)body.append(sub('完成第一次检索后，可在这里查看结果并复用提示词。'))
    }
    const off=watch(ch=>{if(ch.has('paper-job')||ch.has('full'))paint()})
    paint()
  }
  function jobStatus(j){
    status.replaceChildren()
    const live=running()
    go.disabled=busy||!!live
    head.lastChild.hidden=!composer.hidden
    if(live&&j?.id!==live.id)status.append(button(stages[live.phase]+'　查看进度 ›',()=>choose(live.id),'soft'))
    if(j){
      const info=box('jobInfo',row(el('strong','',progress(j)),grow(),button('全部论文',()=>choose(''))),
        el('p','',j.prompt),sub([j.model,j.query,j.first||j.last?(j.first||'不限')+' – '+(j.last||'不限'):''].filter(Boolean).join(' · ')))
      if(stages[j.phase])info.append(sub('主机后台运行中，关闭页面后仍会继续。'))
      if(j.info)info.append(el('small','red',j.info))
      info.append(button('复用提示词',()=>compose(j),'soft'))
      status.append(info)
    }
    status.hidden=!status.childElementCount
  }
  function draw(){
    const j=item(selected)
    jobStatus(j)
    const q=find.value.trim().toLowerCase()
    const pool=j?j.ids.map(id=>rows.find(r=>r.id===id)).filter(Boolean):rows
    const f=filter.value
    filtered=pool.filter(r=>(f==='archived'?r.archived:!r.archived||j&&!f)&&
      (!f||f==='archived'||(f==='missing'?!r.saved:f==='unread'?!r.read:r[f]))&&
      (!year.value||String(r.year)===year.value)&&(!topic.value||topic.value===r.topic)&&
      (!q||[r.title,...r.authors,r.doi,r.arxiv,r.venue,r.topic,r.note].join(' ').toLowerCase().includes(q)))
    const n=filtered.length
    counts.textContent=(j?'本次检索':'馆藏')+'　'+n+' 篇 · '+filtered.filter(r=>r.saved).length+' 份 PDF'
    bib.hidden=!n
    toolbar.hidden=!rows.length
    list.replaceChildren()
    for(const r of filtered.slice(0,take)){
      const show=()=>openPaper(r.id,()=>!disposed)
      const entry=button('',show,'paperEntry')
      entry.append(el('strong','',r.title),sub(sourceText(r)))
      if(r.note)entry.append(el('p','',r.note))
      const star=button(r.star?'★':'☆',async()=>{
        star.disabled=true
        try{await post('papers/edit',{id:r.id,edit:r.edit,star:!r.star})}
        finally{star.disabled=false}
      },'paperStar'+(r.star?' starred':''))
      star.setAttribute('aria-label',r.star?'取消收藏':'收藏')
      const meta=row(el('span','topicLabel',r.topic),sub(r.archived?'已归档':r.read?'已读':'未读'),grow(),
        r.saved?pdfLink(r):sub(r.fetching?'正在下载…':r.fileError?'下载未完成':'仅题录'),star)
      meta.classList.add('paperMeta')
      list.append(box('paperItem',meta,entry))
    }
    if(n>take)list.append(button('显示更多',()=>{take+=25;draw()},'soft'))
    if(!n)list.append(sub(loading?'正在读取论文库…':j&&stages[j.phase]?'筛选后会自动入库。':
      rows.length||j?'没有符合当前条件的论文。':'第一批论文会显示在这里。可以按主题、年份和阅读状态筛选。'))
  }
  function options(control,label,values){
    const old=control.value
    control.replaceChildren(new Option(label,''))
    for(const v of new Set(values))control.add(new Option(v,v))
    control.value=old
    if(control.selectedIndex<0)control.value=''
  }
  async function load(){
    const ticket=++serial
    try{
      const data=await request('/api/desk/papers')
      if(disposed||serial!==ticket)return
      rows=data.items
      loading=false
      options(topic,'全部主题',rows.map(r=>r.topic).sort((a,b)=>a.localeCompare(b,'zh')))
      options(year,'年份',rows.map(r=>r.year).sort((a,b)=>b-a))
      draw()
    }catch(e){
      if(!disposed&&serial===ticket)list.replaceChildren(sub('无法读取论文库。'),button('重新连接',load))
    }
  }
  draw()
  load()
  const off=watch(ch=>{
    if(ch.has('paper-index')||ch.has('full')||ch.has('connection'))load()
    if(ch.has('paper-job'))draw()
  })
  return {dispose(){disposed=true;off()}}
}
export default {id:'papers',label:'论文库',mount,hint:()=>running()?'正在检索…':item('paper-index')?.count?item('paper-index').count+' 篇文献':'AI 检索入库'}
