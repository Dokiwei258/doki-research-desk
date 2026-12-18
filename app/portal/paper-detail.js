import {el,row,box,button,sub,field,grow,input,check,sheet,flash,shortTime} from './ui.js'
import {watch,request,post,item} from './client.js'

function link(url,label,cls=''){
  const a=el('a',cls,label)
  a.href=url
  a.target='_blank'
  a.rel='noopener noreferrer'
  return a
}

export const pdfLink=(r,save=false)=>link('/api/desk/papers/pdf?id='+encodeURIComponent(r.id)+(save?'&save=1':''),
  save?'下载 PDF':'阅读 PDF',save?'soft':'solid')

function bibEntry(r){
  const escape=s=>String(s).replace(/[\\{}&%$#_~^]/g,c=>({
    '\\':'\\textbackslash{}','~':'\\textasciitilde{}','^':'\\textasciicircum{}'
  })[c]||'\\'+c)
  const type=['conference-paper','proceedings-article'].includes(r.type)?'inproceedings':
    ['article','journal-article'].includes(r.type)&&r.venue?'article':'misc'
  const venue=type==='article'?'journal':type==='inproceedings'?'booktitle':'howpublished'
  const key=(r.authors[0]?.split(' ').pop().replace(/[^a-zA-Z]/g,'')||'Paper')+r.year+r.id.slice(-7)
  const values={title:r.title,author:r.authors.join(' and '),[venue]:r.venue,year:r.year,volume:r.volume,
    number:r.issue,pages:r.pages.replace(/[–—]|(?<!-)-(?!-)/g,'--'),doi:r.doi,url:r.url,
    eprint:r.arxiv,archivePrefix:r.arxiv?'arXiv':''}
  return '@'+type+'{'+key+',\n'+Object.entries(values).filter(([,v])=>v).map(([k,v])=>
    '  '+k+' = {'+(k==='title'?'{'+escape(v)+'}':escape(v))+'}').join(',\n')+'\n}'
}
export function exportBib(rows){
  const data=rows.map(bibEntry).join('\n\n')+'\n'
  const url=URL.createObjectURL(new Blob([data],{type:'application/x-bibtex;charset=utf-8'}))
  const a=el('a')
  a.href=url
  a.download=PaperUI.brand()+'-'+rows.length+'篇文献.bib'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function fileTools(r,reload){
  const actions=row(link(r.url,r.doi?'DOI 原文 ↗':'来源页 ↗','soft'),button('BibTeX',()=>exportBib([r])))
  if(r.arxiv&&r.doi)actions.append(link('https://arxiv.org/abs/'+r.arxiv,'arXiv ↗'))
  if(r.saved){
    actions.prepend(pdfLink(r),pdfLink(r,true))
    return box('paperFiles',actions,sub('主机 · 文献库 / '+r.filename+' · '+(r.size/1048576).toFixed(1)+' MB'),
      r.origin==='manual'?sub('手动补充的全文'):link(r.origin,'PDF 来源 ↗'))
  }
  if(r.fetching)return box('paperFiles',actions,sub('主机正在获取公开全文…'))
  if(r.canFetch){
    const fetch=button(r.fileError?'重试下载':'获取 PDF',async()=>{
      fetch.disabled=true
      try{await post('papers/fetch',{id:r.id});await reload()}finally{fetch.disabled=false}
    },'soft')
    actions.prepend(fetch)
  }
  if(r.pdfs.length)actions.append(link(r.pdfs[0],'开放地址 ↗'))
  const file=input('file','','补充本机 PDF')
  file.accept='.pdf,application/pdf'
  file.hidden=true
  const attach=button('补充 PDF',()=>file.click())
  file.onchange=async()=>{
    const pdf=file.files[0]
    if(!pdf)return
    attach.disabled=true
    try{
      if(pdf.size>40*1024*1024)throw Error('请选择 40 MB 以内的 PDF。')
      await post('papers/attach?id='+encodeURIComponent(r.id),pdf)
      await reload()
    }catch(e){flash(e.message,true)}
    finally{file.value='';attach.disabled=false}
  }
  actions.append(attach,file)
  return box('paperFiles',actions,sub(r.fileError||(r.filename?'未找到原有 PDF，请检查主机或重新补充。':
    r.canFetch?'支持从公开地址获取全文，也可手动补充 40 MB 以内的 PDF。':'仅有题录。请从来源页核对全文，可补充有权使用的 PDF。')))
}

export async function openPaper(id,alive){
  const get=()=>request('/api/desk/papers/detail?id='+encodeURIComponent(id))
  let r=await get()
  if(!alive())return
  const body=box('stack paperText')
  const topic=input('text',r.topic,'主题分类',40)
  const memo=input('textarea',r.memo,'写下研究方法、可引用的观点或待核对的问题…',20000)
  memo.rows=4
  const [stars,star]=check('收藏',r.star),[reads,read]=check('已读',r.read),[archives,arch]=check('归档',r.archived)
  const changed=()=>topic.value!==r.topic||memo.value!==r.memo||star.checked!==r.star||read.checked!==r.read||arch.checked!==r.archived
  const message=sub('')
  const files=box('')
  let saving=false,serial=0
  const before=e=>{if(changed()||saving){e.preventDefault();e.returnValue=''}}
  const d=sheet('论文详情',body,()=>{
    off()
    removeEventListener('beforeunload',before)
  },'paperDialog')
  const close=()=>{
    if(!saving&&(!changed()||confirm('确定放弃尚未保存的修改吗？')))d.close()
  }
  d.oncancel=e=>{e.preventDefault();close()}
  d.querySelector('.icon').onclick=close
  addEventListener('beforeunload',before)
  const reload=async()=>{
    const ticket=++serial
    const next=await get()
    if(!d.open||ticket!==serial)return
    files.replaceChildren(fileTools(next,reload))
    if(next.edit!==r.edit&&!saving){
      message.textContent='另一端已修改，请复制草稿后重新打开核对。'
      message.classList.add('red')
    }
  }
  const off=watch(ch=>{
    if(ch.has('paper-index')||ch.has('full'))reload().catch(()=>flash('更新全文状态失败，请重新打开。',true))
  })
  const save=button('保存',async()=>{
    if(!topic.value.trim()){topic.focus();flash('请填写主题分类。',true);return}
    saving=save.disabled=true
    for(const node of [topic,memo,star,read,arch])node.disabled=true
    try{
      await post('papers/edit',{id,edit:r.edit,topic:topic.value,memo:memo.value,star:star.checked,read:read.checked,archived:arch.checked})
      d.close()
      flash('已保存到主机')
    }finally{
      saving=save.disabled=false
      for(const node of [topic,memo,star,read,arch])node.disabled=false
    }
  },'solid')
  save.dataset.save=''
  files.append(fileTools(r,reload))
  body.append(el('h3','',r.title),sub([r.year,r.venue,r.type].filter(Boolean).join(' · ')),
    el('p','authors',r.authors.join(', ')||'作者未列出'),files)
  if(r.note)body.append(box('paperReason',el('strong','','AI 入选理由'),el('p','',r.note),sub('依据题录和可用摘要片段生成，请核对原文。')))
  if(r.abstract){
    const more=el('details')
    more.append(el('summary','','查看来源摘要'),el('p','',r.abstract))
    body.append(more)
  }
  const trace=el('details')
  trace.append(el('summary','',r.sources.join(' · ')+'　'+shortTime(r.added)+' 收录'))
  if(r.doi)trace.append(el('p','','DOI　'+r.doi))
  for(const key of r.jobs){
    const j=item(key)
    if(j)trace.append(el('p','',shortTime(j.created)+' · '+j.model+'\n'+j.prompt))
  }
  body.append(trace,field('主题分类',topic),field('阅读笔记',memo),message,row(stars,reads,archives,grow(),save))
}
