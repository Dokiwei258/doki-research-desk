import {el,box,row,title,button,sub,input,select,check,grow,flash,confirmAction,shortTime} from './ui.js'
import {all,item,post,request,watch} from './client.js'
import {exportBrief,photoURL} from './publication.js'

const stages={search:'正在检索公开内容',writing:'正在整理来源',pictures:'正在查找公开配图'}
const names={zhihu:'知乎',red:'小红书'}
const draft={prompt:'',sites:[],limit:5,pictures:true,provider:''}
const active=()=>all('brief').find(v=>stages[v.phase])
const sitesLabel=x=>x.sites.map(s=>names[s]).join('、')||'全网'
const stamp=x=>shortTime(x.created)+' · '+sitesLabel(x)
const results=x=>x.count+' 条来源'+(x.images?' · '+x.images+' 张配图':'')
function outside(url,label,cls=''){
  const a=el('a',cls,label)
  a.href=url
  a.target='_blank'
  a.rel='noopener noreferrer'
  return a
}
function story(x,doc){
  const content=box('stack briefStory')
  const articles=doc.articles.map((r,i)=>{
    const card=el('article','sourceCard')
    const top=row(el('b','ref',String(i+1)),el('strong','',r.source),r.imageText?sub('含图片文字'):null,grow(),outside(r.url,'查看原文 ↗','openArticle'))
    card.append(top,outside(r.url,r.title||r.source,'sourceTitle'))
    if(r.note)card.append(el('p','',r.note))
    if(r.excerpt){
      const preview=el('details')
      preview.append(el('summary','','检索片段'),el('p','',r.excerpt))
      card.append(preview)
      if(!r.note)preview.open=true
    }
    return card
  })
  if(doc.summary){
    const lead=box('lead')
    const story=el('p')
    for(const part of doc.summary.split(/(\[\d+\])/g)){
      const found=part.match(/^\[(\d+)\]$/)
      const target=found&&articles[Number(found[1])-1]
      if(!target){story.append(part);continue}
      const b=button(part,()=>{
        target.scrollIntoView({block:'center',behavior:'smooth'})
        target.animate([{background:'#e0edff'},{background:'#fff'}],{duration:1400})
      },'citation')
      b.title='跳至来源 '+found[1]
      story.append(b)
    }
    lead.append(el('strong','','AI 导读'),story,sub('按公开搜索片段整理 · 点击编号核对来源 · '+x.model))
    content.append(lead)
  }
  if(x.info)content.append(sub(x.info))
  if(doc.photos.length){
    const gallery=box('photoStrip')
    for(const [i,p] of doc.photos.entries()){
      const img=el('img')
      img.src=photoURL(x,i);img.alt=p.title
      const preview=outside(p.url,'','photoLink')
      preview.append(img)
      const save=el('a','savePhoto','下载图片')
      save.href=img.src
      save.download=PaperUI.brand()+'-'+x.id.slice(-6)+'-'+(i+1)+'.jpg'
      gallery.append(box('photo',preview,box('credit',outside(p.url,p.title+' ↗'),row(sub(p.author+' · '+p.license),grow(),save))))
    }
    content.append(box('stack',sub('主题配图来自 Openverse · 帖子原图可在原文查看'),gallery))
  }
  content.append(el('h3','','原文与出处'),...articles,sub('原文及原图由发布平台提供，部分内容需在平台登录查看。搜索结果会受收录范围影响。'))
  return content
}

function mount(area){
  const root=box('reader')
  const header=title('资讯',button('新建搜集',()=>home(true),'soft'))
  const body=box('stack')
  const history=box('stack recent')
  const editors=box('stack composer')
  const prompt=input('textarea',draft.prompt,'写下想了解的内容，以及希望 AI 如何整理…',1200)
  prompt.rows=3
  prompt.oninput=()=>{draft.prompt=prompt.value}
  const quick=box('chips')
  const examples=[
    ['博士生怎么安排一天','搜索博士生管理科研时间的真实体验，按阅读、实验和写作整理可尝试的做法。'],
    ['科研绘图与排版','搜集高质量的论文绘图和配色经验，分点整理并注明来源。'],
    ['城市周末漫步','搜集上海适合周末散步的路线，比较沿途风景和交通方式。']
  ]
  for(const [label,example] of examples){
    quick.append(button(label,()=>{
      prompt.value=draft.prompt=example
      prompt.focus()
    }))
  }
  const scope=box('chips scope')
  function scopeState(){
    for(const b of scope.children)b.setAttribute('aria-pressed',String(b.dataset.key?draft.sites.includes(b.dataset.key):!draft.sites.length))
  }
  function choose(k){
    if(!k)draft.sites=[]
    else if(draft.sites.includes(k))draft.sites=draft.sites.filter(a=>a!==k)
    else draft.sites.push(k)
    scopeState()
  }
  for(const [key,name] of [['','全网'],...Object.entries(names)]){
    const b=button(name,()=>choose(key))
    b.dataset.key=key
    scope.append(b)
  }
  scopeState()
  const limit=select([3,5,8].map(n=>[n,'最多 '+n+' 条']),draft.limit,'结果条数')
  limit.onchange=()=>draft.limit=Number(limit.value)
  const [photos,toggle]=check('公开配图',draft.pictures)
  toggle.onchange=()=>draft.pictures=toggle.checked
  const model=select([['','默认 AI']],'','整理模型')
  request('/api/ai/status').then(data=>{
    const primary=data.profiles.find(p=>p.id===data.default)
    model.options[0].text='默认 · '+(primary?.label||'工作台 AI')
    for(const p of data.profiles)model.add(new Option(p.label+(p.model?' · '+p.model:''),p.id))
    model.value=data.profiles.some(p=>p.id===draft.provider)?draft.provider:''
    draft.provider=model.value
  }).catch(()=>{})
  model.onchange=()=>draft.provider=model.value
  let selected='',disposed=false,serial=0,busy=false
  const go=button('开始搜集',async()=>{
    if(!prompt.value.trim()){prompt.focus();flash('请先写下想搜集的主题。');return}
    if(active()||busy)return
    busy=go.disabled=true
    try{
      const x=await post('brief',{...draft,prompt:prompt.value,provider:model.value})
      if(!disposed)view(x.id)
    }finally{busy=false;go.disabled=!!active()}
  },'solid')
  const filters=row(scope,grow(),limit,photos)
  filters.classList.add('newsOptions')
  const action=row(sub('整理模型'),model,grow(),go)
  action.classList.add('newsAction')
  editors.append(el('h3','','想读点什么？'),prompt,quick,filters,action,
    sub('DeepSeek Harness 按提示词联网搜索，选定的 AI 根据公开片段整理。配图仅向 Openverse 查询主题词。可能消耗模型额度，请勿填写私人信息。'))
  const progress=box('newsProgress')
  const find=input('search','','搜索历史资讯')
  find.oninput=listing
  const historyHead=row(el('h3','','阅读记录'),grow(),find)
  historyHead.classList.add('historyHead')
  root.append(header,body)
  area.append(root)

  function listing(){
    go.disabled=busy||!!active()
    history.replaceChildren()
    const q=find.value.trim().toLowerCase()
    const rows=all('brief').filter(x=>(x.prompt+x.title).toLowerCase().includes(q))
    for(const x of rows){
      const entry=button('',()=>view(x.id),'newsEntry')
      const state=stages[x.phase]||(x.phase==='ready'?results(x):'未完成')
      entry.append(box('caption',el('strong','',x.title),sub(stamp(x)+' · '+state)),el('span','arrow','›'))
      history.append(entry)
    }
    if(!rows.length)history.append(sub(q?'没有符合条件的记录。':'搜集完成后，导读、原文链接和配图会保存在这里，其他设备也能阅读。'))
    progress.replaceChildren()
    if(active())progress.append(button(stages[active().phase]+'　查看进度 ›',()=>view(active().id),'soft'))
    progress.hidden=!active()
  }
  function home(focus=false){
    serial++
    selected=''
    header.lastChild.hidden=true
    body.replaceChildren(editors,progress,historyHead,history)
    listing()
    area.scrollTop=0
    if(focus)prompt.focus()
  }
  function again(x){
    prompt.value=draft.prompt=x.prompt
    draft.sites=[...x.sites]
    scopeState()
    limit.value=String(draft.limit=x.limit)
    toggle.checked=draft.pictures=x.pictures
    model.value=x.provider
    if(model.selectedIndex<0)model.value=''
    draft.provider=model.value
    home(true)
  }
  async function view(id){
    const n=++serial
    const x=item(id)
    if(!x){home();return}
    selected=id
    header.lastChild.hidden=false
    const controls=row(button('‹ 阅读记录',()=>home()),grow(),button('使用此提示词',()=>again(x)))
    if(!stages[x.phase])controls.append(button('删除',()=>confirmAction('删除这份资讯？','导读、来源和本机配图将一起从各端移除。',async()=>{
      await post('brief/remove',{id,rev:x.rev})
      if(!disposed&&selected===id)home()
    }),'red'))
    controls.classList.add('storyNav')
    const requestText=el('details','promptText')
    requestText.append(el('summary','','查看提示词'),el('p','',x.prompt))
    const headline=box('newsHeadline',sub(stamp(x)+(x.count?' · '+results(x):'')),el('h2','',x.title),requestText)
    const live=box('stack')
    body.replaceChildren(controls,headline,live)
    area.scrollTop=0
    if(stages[x.phase]){
      live.append(box('searching',el('i','pulse'),el('strong','',stages[x.phase]+'…')),sub('任务在主机后台运行，可先去做别的事，稍后从「阅读记录」打开。'))
      return
    }
    if(x.phase==='error'){live.append(el('p','infoError',x.info));return}
    live.append(sub('正在载入…'))
    try{
      const data=await request('/api/desk/brief/detail?id='+encodeURIComponent(id))
      if(disposed||serial!==n)return
      const actions=box('exportRow')
      for(const [fmt,label] of [['html','离线网页'],['md','Markdown 文档'],['png','长图']]){
        const b=button(label,async()=>{
          b.disabled=true
          try{await exportBrief(x,data,fmt)}
          finally{b.disabled=false}
        },'soft')
        actions.append(b)
      }
      live.replaceChildren(actions,story(x,data))
    }catch(e){if(!disposed&&serial===n)live.replaceChildren(sub('暂未载入这份资讯。'),button('重试',()=>view(id)))}
  }
  home()
  const off=watch(ch=>{
    if(!ch.has('brief')&&!ch.has('full'))return
    if(selected&&(!item(selected)||ch.has('full')||body.querySelector('.searching')))view(selected)
    else if(!selected)listing()
  })
  return {dispose(){off();disposed=true}}
}
export default {id:'news',label:'资讯',mount,hint:()=>active()?'搜集中…':all('brief').length?all('brief').length+' 份记录':'按提示词搜集'}
