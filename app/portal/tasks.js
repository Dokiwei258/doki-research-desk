import {el,box,button,input,row,grow,sub,title} from './ui.js'
import {watch,post,today} from './client.js'
import {tasks,edit,line} from './planner.js'

function mount(area){
  const quick=input('text','','快速添加待办，按回车保存')
  const list=box('entries'),tabs=box('tabs')
  let filter='进行中'
  const add=button('添加',async()=>{
    if(!quick.value.trim())return quick.focus()
    const value=quick.value
    add.disabled=true
    try{
      await post('save',{kind:'task',title:value})
      if(quick.value===value)quick.value=''
      filter='进行中'
      render()
      quick.focus()
    }finally{add.disabled=false}
  },'soft')
  quick.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)add.click()}
  function render(){
    tabs.replaceChildren()
    list.replaceChildren()
    const data=tasks()
    const filters={'进行中':x=>!x.done,'今日到期':x=>!x.done&&x.date===today(),
      '重要':x=>x.star&&!x.done,'已完成':x=>x.done}
    for(const [label,test] of Object.entries(filters)){
      const rows=data.filter(test)
      tabs.append(button(label+' '+rows.length,()=>{filter=label;render()},filter===label?'on':''))
      if(filter===label){
        if(!rows.length)list.append(el('p','empty','这里还没有待办'))
        for(const x of rows)list.append(line(x))
      }
    }
  }
  area.append(title('待办清单',button('＋ 新建待办',()=>edit('task'),'solid')),
    row(quick,add),tabs,list)
  render()
  return {dispose:watch(ch=>{if(['full','task','minute'].some(k=>ch.has(k)))render()})}
}
export default {id:'tasks',label:'待办清单',mount,hint:()=>tasks().filter(x=>!x.done).length+' 项待办'}
