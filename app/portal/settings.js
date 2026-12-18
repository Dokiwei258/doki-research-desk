import {box,el,button,row,input,sub,title,flash,shortTime} from './ui.js'
import {state,item,watch,post,connected} from './client.js'

function mount(area){
  const identity=()=>item('identity')||{name:'',rev:0}
  let saved=identity()
  const name=input('text',saved.name||PaperUI.defaultName,'终端名称',32)
  const info=sub('名称会同步到其他设备和导出标题，最多 32 个字符。')
  let editing=false
  name.oninput=()=>{editing=true}
  function restore(){
    saved=identity()
    name.value=saved.name||PaperUI.defaultName
    editing=false
    info.textContent='名称会同步到其他设备和导出标题，最多 32 个字符。'
  }
  async function setName(value){
    try{
      const result=await post('identity',{name:value.trim(),rev:saved.rev})
      saved=result
      restore();flash('终端名称已更新')
    }catch(e){
      if(e.status===409)info.textContent='名称已在另一台设备上修改。点「读取最新」后再编辑。'
      throw e
    }
  }
  const image=el('div','wall')
  const file=input('file','','上传背景图片')
  file.accept='image/jpeg,image/png,image/webp'
  file.hidden=true
  const rev=()=>item('background')?.rev||0
  const reset=button('恢复默认',()=>post('reset',{rev:rev()}))
  const upload=button('选择图片',()=>file.click(),'soft')
  file.onchange=async()=>{
    const photo=file.files[0]
    if(!photo)return
    upload.disabled=true
    try{
      if(photo.size>12*1024*1024)throw Error('请使用不超过 12 MB 的图片。')
      await post('wallpaper?rev='+rev(),photo)
      flash('已更新各端壁纸')
    }catch(e){flash(e.message,true)}
    finally{upload.disabled=false;file.value=''}
  }
  const cloud=el('strong'),last=sub('')
  const link=el('a','soft','下载个人恢复包')
  link.href='/api/desk/download'
  area.append(title('外观与同步'),el('h3','','终端名称'),name,info,
    row(button('保存名称',()=>setName(name.value),'soft'),button('恢复默认名称',()=>setName('')),button('读取最新',restore)),
    el('hr'),image,row(el('h3','','终端壁纸'),file,upload,reset),
    sub('支持 JPEG、PNG 和 WebP，最大 12 MB。壁纸会随终端数据一起备份。'),
    el('hr'),el('h3','','个人数据'),cloud,last,
    sub('云盘同步默认关闭。如需启用，请在主机的 workspace 目录新建空文件 enable-drive.txt 并重启。'),
    sub('笔记、待办、日历、提醒、论文库信息与笔记、资讯与配图、总结和壁纸由主机统一保存。论文库 PDF 仅存主机，题录和整理结果随恢复包备份。Google 云端硬盘桌面版负责把恢复包上传至云端。'),
    sub('我的云端硬盘 / 科研工作台备份 / 个人工作台'),row(link),
    sub('博士文件台的目录和版本信息在个人恢复包内。模板、个人文件和历史版本另存于同一云盘目录下的「博士文件台」，可在模块内核对备份。'))
  function render(){
    if(!editing&&saved.rev!==identity().rev)restore()
    reset.disabled=!item('background')?.custom
    cloud.textContent=connected()?state.cloud.message:'主机未连接'
    last.textContent=state.cloud.at?'最近写入并校验　'+shortTime(state.cloud.at):'等待首次写入'
  }
  render()
  return {dispose:watch(render)}
}
export default {id:'settings',label:'外观与同步',mount,hint:()=>state.cloud.message}
