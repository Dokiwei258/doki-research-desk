export const el=(tag,cls='',text='')=>{
  const n=document.createElement(tag)
  if(cls)n.className=cls
  if(text!=='')n.textContent=text
  return n
}
export function box(cls,...children){
  const n=el('div',cls)
  n.append(...children.filter(Boolean))
  return n
}
export const row=(...children)=>box('row',...children)
export const sub=text=>el('small','',text)
export const grow=()=>el('div','grow')
export function button(text,action,cls=''){
  const n=el('button',cls,text)
  n.type='button'
  n.onclick=async e=>{
    try{await action(e)}catch(err){flash(err.message,true)}
  }
  return n
}
export function input(type,value='',label='',limit=180){
  const n=el(type==='textarea'?'textarea':'input')
  if(type!=='textarea')n.type=type
  n.value=value
  n.placeholder=label
  n.setAttribute('aria-label',label)
  n.maxLength=limit
  return n
}
export function select(options,value,label){
  const n=el('select')
  n.setAttribute('aria-label',label)
  for(const [id,name] of options)n.add(new Option(name,id))
  n.value=String(value)
  return n
}
export function check(label,on){
  const n=el('input')
  n.type='checkbox'
  n.checked=Boolean(on)
  const wrap=el('label','check')
  wrap.append(n,label)
  return [wrap,n]
}
export function field(label,n){
  const wrap=el('label','field')
  wrap.append(sub(label),n)
  return wrap
}
export function title(text,...tools){return row(el('h2','',text),grow(),...tools)}
export const pad=n=>String(n).padStart(2,'0')
export const shortTime=stamp=>(stamp||'').replace('T',' ').slice(0,16)
export const icons={
  upload:'M12 16V3M7 8l5-5 5 5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  phd:'M2 8l10-5 10 5-10 5zM6 10v6c3 3 9 3 12 0v-6M22 8v7m-1 3 1-3 1 3',
  papers:'M3 4h4v16H3zM8 4h4v16H8zM14 5l4-1 3 15-4 1zM3 8h4M8 16h4M15 9l4-1',
  news:'M5 4h16v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V9h3M5 4v14M9 8h8M9 12h3v4H9zM15 12h2M15 16h2',
  notes:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 8h18M7 12h10M7 16h7',
  tasks:'M9 6h12M9 12h12M9 18h12M3 5.8l1.2 1.3L6.6 4M3 12h2M3 18h2',
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M8 3v4M16 3v4M8 14h1M12 14h1M16 14h1M8 17.5h1M12 17.5h1',
  reports:'m10 4 2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 2v6M16 5h6M19 16v5M16.5 18.5h5',
  settings:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h5m4 0h9M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M8 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  cloud:'M7 18a5 5 0 0 1-1-10 7 7 0 0 1 13 2 4 4 0 0 1-1 8ZM9 13l2 2 4-4',
  close:'M6 6l12 12M18 6 6 18',
  left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7'
}
export function icon(key){
  const n=el('span','glyph '+key)
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  const p=document.createElementNS(svg.namespaceURI,'path')
  p.setAttribute('d',icons[key]||icons.notes)
  svg.append(p)
  n.append(svg)
  return n
}
export function glyph(key,label,fn){
  const n=button('',fn,'icon')
  n.append(icon(key))
  n.setAttribute('aria-label',label)
  n.title=label
  return n
}

export const root=el('div')
document.body.append(root)
export const surface=root.attachShadow({mode:'open'})
export function css(target){
  const sheet=el('link')
  sheet.rel='stylesheet'
  sheet.href='/portal/desk.css'
  target.append(sheet)
}
css(surface)
const message=el('div','flash')
message.setAttribute('role','status')
message.hidden=true
surface.append(message)
let timer
export function flash(text,bad=false){
  clearTimeout(timer)
  const parent=[...surface.querySelectorAll('dialog[open]')].at(-1)||surface
  parent.append(message)
  message.textContent=text
  message.hidden=false
  message.classList.toggle('bad',bad)
  timer=setTimeout(()=>message.hidden=true,4200)
}
export function popup(name,cls=''){
  const d=el('dialog',cls)
  d.setAttribute('aria-label',name)
  d.addEventListener('keydown',e=>{
    e.stopPropagation()
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
      e.preventDefault()
      d.querySelector('[data-save]')?.click()
    }
  })
  for(const k of ['paste','drop'])d.addEventListener(k,e=>e.stopPropagation())
  surface.append(d)
  return d
}
export function sheet(name,body,onClose=()=>{},cls=''){
  const d=popup(name,'sheet '+cls)
  const close=()=>d.close()
  d.append(row(el('h2','',name),grow(),glyph('close','关闭表单',close)),body)
  d.onclose=()=>{d.remove();onClose()}
  d.showModal()
  return d
}
export function confirmAction(name,body,action){
  const d=sheet(name,box('stack',sub(body),row(grow(),button('取消',()=>d.close()),
    button('确定删除',async()=>{await action();d.close()},'danger'))))
}
