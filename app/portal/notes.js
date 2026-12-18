import {el,sub,button,input,box,row,grow,check,confirmAction,flash} from './ui.js'
import {post,all,item,watch} from './client.js'

function mount(area,initial){
  const list=box('list'),search=input('search','','搜索笔记')
  const name=input('text','','笔记标题',140),body=input('textarea','','从这里开始记录…',200000)
  const [pinBox,pin]=check('置顶',false)
  const status=sub(''),conflict=box('conflict')
  let active,edited=false,writing,delay,blocked=false,composing=false
  const current=()=>({kind:'note',title:name.value,body:body.value,pin:pin.checked})
  const updateStatus=s=>status.textContent=s
  const remove=button('删除',()=>{
    if(writing)return
    const old=active
    if(!old.id){open();return}
    confirmAction('删除笔记','这条笔记将从各端移除。',async()=>{
      await post('delete',old)
      open(all('note')[0])
    })
  },'red')
  function draw(){
    list.replaceChildren()
    const q=search.value.toLowerCase()
    const notes=all('note').filter(n=>(n.title+'\n'+n.body).toLowerCase().includes(q)).sort((a,b)=>Number(b.pin)-Number(a.pin))
    for(const note of notes){
      const b=button('',async()=>{if(await flush())open(item(note.id))},'entry'+(active?.id===note.id?' chosen':''))
      b.append(el('strong','',(note.pin?'置顶 · ':'')+(note.title||note.body.trim().split('\n')[0]||'无标题')),
        sub(note.changed.slice(5,10)+'　'+(note.body.trim()||'空白笔记')))
      list.append(b)
    }
    if(!notes.length)list.append(sub(q?'未找到匹配的笔记':'还没有笔记'))
  }
  function open(note){
    active=note||{kind:'note',rev:0}
    name.value=note?.title||''
    body.value=note?.body||''
    pin.checked=!!note?.pin
    edited=blocked=false
    conflict.replaceChildren()
    updateStatus(note?'已保存 · '+note.changed.slice(5,16).replace('T',' '):'输入后自动保存')
    remove.hidden=!note
    draw()
  }
  function showConflict(){
    blocked=true
    updateStatus('保留了此页草稿')
    conflict.replaceChildren(sub('另一端已修改或删除这条笔记。'),
      button('另存为新笔记',async()=>{
        active={kind:'note',rev:0}
        blocked=false
        edited=true
        conflict.replaceChildren()
        await flush()
      },'solid'),
      button('放弃草稿并载入主机版',()=>open(item(active.id))))
  }
  async function flush(){
    clearTimeout(delay)
    if(writing&&!(await writing))return false
    if(blocked||composing)return false
    if(!edited)return true
    if(!active.id&&!name.value&&!body.value){edited=false;return true}
    const data={...active,...current()}
    edited=false
    updateStatus('正在保存…')
    writing=post('save',data).then(result=>{
      active=result
      remove.hidden=false
      updateStatus('已保存到主机')
      if(item(active.id)?.rev!==active.rev){
        if(edited)showConflict()
        else open(item(active.id))
      }
      draw()
      return true
    }).catch(e=>{
      edited=true
      if(e.status===409)showConflict()
      else updateStatus(e.message)
      return false
    }).finally(()=>writing=null)
    const ok=await writing
    return ok&&(edited?flush():true)
  }
  function dirty(){
    edited=true
    if(blocked)return
    updateStatus('编辑中…')
    clearTimeout(delay)
    delay=setTimeout(flush,650)
  }
  for(const n of [name,body,pin]){
    n.oninput=dirty
    n.oncompositionstart=()=>composing=true
    n.oncompositionend=()=>{composing=false;dirty()}
  }
  search.oninput=draw
  const add=button('＋ 新笔记',async()=>{if(await flush()){open();name.focus()}},'solid')
  const save=button('保存',flush,'soft')
  save.dataset.save=''
  area.append(box('notesLayout',box('side',row(el('h2','','记事本'),grow(),add),search,list),
    box('write',row(status,grow(),pinBox,remove,save),conflict,name,body)))
  open(item(initial)||all('note')[0])
  function before(e){if(edited||writing){e.preventDefault();e.returnValue=''}}
  const visibility=()=>{if(document.hidden)flush()}
  addEventListener('beforeunload',before)
  document.addEventListener('visibilitychange',visibility)
  const unwatch=watch(changes=>{
    if(changes.has('connection')&&edited&&!blocked)flush()
    if(!changes.has('note')&&!changes.has('full'))return
    if(!writing&&active.id&&item(active.id)?.rev!==active.rev){
      if(edited)showConflict()
      else open(item(active.id))
    }
    draw()
  })
  return {leave:flush,dispose(){
    unwatch()
    clearTimeout(delay)
    removeEventListener('beforeunload',before)
    document.removeEventListener('visibilitychange',visibility)
  }}
}
export default {id:'notes',label:'记事本',mount,hint:()=>all('note').length+' 篇笔记'}
