// Offline, inert representations of one saved issue. No remote resources are embedded.
export const photoURL=(x,i)=>'/api/desk/brief/photo?id='+encodeURIComponent(x.id)+'&part='+(i+1)
const brand=()=>PaperUI.brand()
const byline=x=>x.created.replace('T',' ').slice(0,16)+' · 北京时间 · '+x.count+' 条来源'
const credit=p=>p.title+' · '+p.author+' · '+p.license+' · Openverse'
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const md=text=>escape(text).replace(/([\\`*_{}\[\]#!~|])/g,'\\$1')
function markdown(x,d){
  const lines=['# '+md(x.title),md(brand())+' · '+byline(x),'**检索要求**　'+md(x.prompt)]
  if(d.summary)lines.push('## AI 导读',md(d.summary),'整理模型　'+md(x.model))
  if(x.info)lines.push(md(x.info))
  lines.push('## 原文与出处')
  d.articles.forEach((a,i)=>lines.push('### '+(i+1)+'. '+md(a.title),md(a.source)+' · <'+a.url+'>',md(a.note||a.excerpt)))
  if(d.photos.length)lines.push('## 主题配图来源',...d.photos.map(p=>md(credit(p))+'　<'+p.url+'>'))
  lines.push('基于公开检索片段整理。请前往原文核对上下文。')
  return lines.join('\n\n')
}
function download(blob,filename){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=filename
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
async function photo(x,i){
  const img=new Image()
  img.src=photoURL(x,i)
  await img.decode()
  return img
}
function offline(x,d,pics){
  const html=['<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<meta name="referrer" content="no-referrer"><title>'+escape(x.title)+'</title>',
  '<style>body{color:#193250;background:#fcfdff;max-width:760px;margin:44px auto;padding:0 5vw 50px;font:16px/1.9 system-ui,sans-serif;overflow-wrap:anywhere}h1,h2,h3{line-height:1.45}a{color:#1458ae;text-decoration:none}a:hover{text-decoration:underline}p{white-space:pre-wrap}aside{padding:15px 22px;background:#edf4ff;border-radius:16px}article{border-top:1px solid #dbe3ed}small,footer,figcaption{color:#526987;font-size:14px}figure{margin:8px 0}img{width:100%;height:auto;border-radius:12px}section{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(270px,100%),1fr))}</style></head><body>',
  '<small>'+escape(brand())+'　'+byline(x)+'</small><h1>'+escape(x.title)+'</h1><details><summary>提示词</summary><p>'+escape(x.prompt)+'</p></details>']
  if(d.summary)html.push('<aside><strong>AI 导读</strong><p>'+escape(d.summary)+'</p><small>'+escape(x.model)+'</small></aside>')
  if(x.info)html.push('<p>'+escape(x.info)+'</p>')
  if(pics.length)html.push('<h3>主题配图</h3><section>')
  pics.forEach((img,i)=>{
    const c=document.createElement('canvas')
    c.width=img.naturalWidth;c.height=img.naturalHeight
    c.getContext('2d').drawImage(img,0,0)
    html.push('<figure><img alt="'+escape(d.photos[i].title)+'" src="'+c.toDataURL('image/jpeg',.9)+'"><figcaption><a href="'+escape(d.photos[i].url)+'">'+escape(credit(d.photos[i]))+'</a></figcaption></figure>')
  })
  if(pics.length)html.push('</section>')
  html.push('<h2>原文与出处</h2>')
  d.articles.forEach((a,i)=>html.push('<article><h3>'+(i+1)+'. <a href="'+escape(a.url)+'">'+escape(a.title||a.source)+' ↗</a></h3><small>'+escape(a.source)+'</small><p>'+escape(a.note||a.excerpt)+'</p></article>'))
  html.push('<footer>基于公开检索片段整理，配图来自独立图库。请前往原文核对上下文。</footer></body></html>')
  return html.join('\n')
}
function poster(x,d,pics){
  const c=document.createElement('canvas')
  c.width=1080
  const ctx=c.getContext('2d'),ink='#182e4e',muted='#536e8d',blue='#1c65c3'
  // Measure first, so text and credits are never cropped.
  let y=64
  const draw=[]
  function para(text,size=29,color=ink,bold=false,width=944){
    const font=(bold?'600 ':'400 ')+size+'px "Microsoft YaHei UI",sans-serif'
    ctx.font=font
    const height=Math.ceil(size*1.55)
    function add(line){
      const top=y
      draw.push(()=>{ctx.font=font;ctx.fillStyle=color;ctx.fillText(line,68,top)})
      y+=height
    }
    for(const part of text.split('\n')){
      if(!part){y+=12;continue}
      let line=''
      const units=part.match(/(?:\[\d+\]|[a-zA-Z0-9]{1,18}|.)[。，、！？）】〕”]*/gu)||[]
      for(const ch of units){
        if(line&&ctx.measureText(line+ch).width>width){add(line);line=''}
        line+=ch
      }
      if(line)add(line)
    }
    y+=14
  }
  para(brand()+'   /   资讯',26,blue,true)
  para(x.title,47,ink,true)
  para(byline(x),25,muted)
  y+=18
  if(pics.length){
    const width=pics.length===1?944:462,top=y,h=pics.length===1?440:315
    for(const [i,img] of pics.entries()){
      const scale=Math.min(width/img.naturalWidth,h/img.naturalHeight)
      const w=scale*img.naturalWidth,height=scale*img.naturalHeight
      draw.push(()=>ctx.drawImage(img,68+i*(width+20)+(width-w)/2,top+(h-height)/2,w,height))
    }
    y+=h+18
    for(const p of d.photos)para(credit(p),20,muted)
    y+=16
  }
  if(d.summary){para('AI 导读',31,blue,true);para(d.summary,30)}
  y+=16
  for(const [i,r] of d.articles.entries()){
    para('['+(i+1)+']  '+r.source+'   ·   '+r.title,30,ink,true)
    para(r.note||r.excerpt.slice(0,145),26,muted)
    y+=20
  }
  para('根据公开检索片段整理。原文链接见终端或离线网页。',23,muted)
  c.height=y+50
  if(c.height>15000)throw Error('内容过长，请导出离线网页。')
  ctx.fillStyle='#f7faff';ctx.fillRect(0,0,c.width,c.height)
  ctx.fillStyle=blue;ctx.fillRect(0,0,c.width,12)
  ctx.textBaseline='top'
  draw.forEach(f=>f())
  return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('图片未能导出。')),'image/png'))
}
export async function exportBrief(x,d,fmt){
  const name=brand()+'-资讯-'+x.created.slice(0,10)+'-'+x.id.slice(-6)+'.'+fmt
  if(fmt==='md')return download(new Blob([markdown(x,d)],{type:'text/markdown;charset=utf-8'}),name)
  const pics=await Promise.all(d.photos.map((_,i)=>photo(x,i)))
  const blob=fmt==='png'?await poster(x,d,pics):new Blob([offline(x,d,pics)],{type:'text/html;charset=utf-8'})
  download(blob,name)
}
