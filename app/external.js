'use strict';
function externalPanel(ctx){
 const {$,el,btn,link,row,field,select,message,call,show,close,modal,copy}=PaperUI;
 const api=(key='',b)=>call('api/external'+key,b),button=$('externalBtn');
 const labels={pending:'待审阅',applied:'已采纳',rejected:'已退回'};
 let tick=0,locked=false;
 function badge(n,alert){
  button.classList.toggle('hasReview',!!(n||alert));
  button.querySelector('b').textContent=n?String(n):alert?'!':'';
  button.title=n?n+' 份外部改稿待审阅':alert?'发现未经接口保存的改动':'复制改稿任务给其他 AI 窗口，或审阅提交的改动'
 }
 async function count(){
  if(document.hidden||locked)return;
  try{const r=await api('/count');badge(r.pending,r.direct)}catch{}
 }
 async function guard(fn){
  if(locked)return;locked=true;
  const prevent=e=>e.preventDefault();
  modal.addEventListener('cancel',prevent);$('close').disabled=true;
  try{return await fn()}finally{modal.removeEventListener('cancel',prevent);$('close').disabled=false;locked=false;count()}
 }
 function showPanel(t,...items){show(t,...items);modal.classList.add('externalModal')}
 modal.addEventListener('close',()=>{modal.classList.remove('externalModal');tick++});
 function instructions(q){
  const wrap=el('section','extGuide');
  const agent=select([['Codex','Codex'],['Antigravity','Antigravity'],['DeepSeek','DeepSeek Harness'],['Other','其他 AI 工具']]);
  agent.setAttribute('aria-label','外部工具');
  const task=el('textarea','extTask');task.rows=2;task.placeholder='例如，润色摘要最后两句，保留数字、单位和引用。';
  const content=el('textarea','extInstructions');content.readOnly=true;content.rows=6;
  const detail=el('details');detail.append(el('summary','','查看完整指令'),content);
  const c=btn('复制改稿指令',async()=>{refresh();await copy(content.value,c)},'primary');
  function refresh(){
   c.textContent='复制改稿指令';
   content.value=['请在论文工作台主机上处理项目 '+q.project+'。先阅读 '+q.guide+'，仅通过工作台接口改稿。',task.value.trim()?'修改要求为「'+task.value.trim()+'」':'请按我给出的修改要求处理。未指定范围时先确认具体内容。',
   '在 PowerShell 运行以下命令取得独立副本。',q.command+agent.value,
   '只编辑返回的 folder 下已有文件。严禁直接写 projects、原稿、数据、历史、备份或运行配置。保留格式与引用，未经要求不要修改实验数字。',
   '按 instructions 运行 check，再运行 submit 并填写简短中文说明。版本冲突时停止覆盖，重新取稿核对。提交后报告改动、警告和 review 链接，等待我在网页采纳。不得自行采纳或绕过接口。'].join('\n')
  }
  agent.onchange=task.oninput=refresh;refresh();
  wrap.append(el('h3','','交给其他 AI 窗口'),el('p','','复制到主机上的 Codex、Antigravity 等窗口。AI 只改副本，提交后会在这里显示。'),row(agent,c),field('本次任务（可选）',task),detail);
  return wrap
 }
 async function list(){
  const serial=++tick;const q=await api();if(serial!==tick)return;
  const pending=q.items.filter(m=>m.status==='pending'),done=q.items.filter(m=>m.status!=='pending');
  badge(pending.length,q.direct);
  const feed=el('div','extFeed');
  const intro=row(el('strong','grow','待审阅　'+pending.length),btn('刷新列表',list,'secondary'));feed.append(intro);
  if(q.direct){
   const info=message('检测到本机直接写入，已保留前后版本。请核对 '+q.direct.files.join('、')+' 的内容。');
   info.classList.add('extWarn');
   info.append(row(btn('对照写入前',()=>{close();ctx.compare(q.direct.before)},'secondary'),btn('已知悉',async()=>{await api('/ack',{version:q.version,id:q.direct.after});await list()})));
   feed.append(info)
  }
  const card=m=>{
   const a=btn('',()=>detail(m.id),'extCard');
   const text=el('span','grow');text.append(el('strong','',m.name),el('small','',m.author+'　·　'+m.submitted+'　·　'+m.pages+' 页'));
   const old=m.status==='pending'&&q.version!==m.base;
   a.append(text,el('span','extTag '+(old?'out':m.status),old?'基准已变':labels[m.status]),el('span','','›'));return a
  };
  if(!pending.length)feed.append(el('p','extEmpty','暂时没有新稿。只有你采纳后，正式稿和版本记录才会更新。'));
  for(const m of pending)feed.append(card(m));
  if(done.length){
   const history=el('details');history.append(el('summary','','已处理　'+done.length));
   for(const m of done)history.append(card(m));feed.append(history)
  }
  showPanel('外部改稿',...(pending.length||q.direct?[feed,instructions(q)]:[instructions(q),feed]),el('small','','取稿和提交需在主机运行。你可以在其他设备审阅并采纳。工作台不会因复制指令而发送论文。'))
 }
 function diffPair(a,b){
  const aa=Array.from(a),bb=Array.from(b);let l=0,h=0;
  while(l<Math.min(aa.length,bb.length)&&aa[l]===bb[l])l++;
  while(h<Math.min(aa.length,bb.length)-l&&aa[aa.length-1-h]===bb[bb.length-1-h])h++;
  const pair=el('div','extPair');
  for(const [i,arr] of [aa,bb].entries()){
   const col=el('div',i?'extNew':'extOld');
   col.append(el('small','',i?'修改后':'修改前'));
   if(!arr.length)col.append(el('em','','（空）'));
   else col.append(arr.slice(0,l).join(''),el('mark','',arr.slice(l,arr.length-h).join('')||'▏'),arr.slice(arr.length-h).join(''));
   pair.append(col)
  }
  return pair
 }
 async function detail(id){
  const serial=++tick;
  const m=await api('/review?id='+encodeURIComponent(id));if(serial!==tick)return;
  const top=el('div','extSummary');top.append(el('strong','',m.name),el('small','',m.author+'　·　'+m.submitted+'　·　'+labels[m.status]));
  const issues=el('div','extIssues');for(const s of m.issues)issues.append(el('span','',s));
  const proof=link('查看候选 PDF ↗','api/external/pdf?id='+m.id,'extProof');proof.target='_blank';proof.rel='noopener';
  const flag=el('span','grow',m.kind==='word'?'WPS 排版通过':'编译与分块检查通过 · '+m.blocks+' 个区块');
  const checks=row(flag,el('span','',m.pages+' 页'),proof);checks.classList.add('extCheck');
  const diffs=el('section','extChanges');let shown=0;
  function more(){
   for(const r of m.rows.slice(shown,shown+40)){
    diffs.append(el('div','extPlace',r.place),diffPair(r.before,r.after));shown++
   }
   next.hidden=shown>=m.rows.length
  }
  const next=btn('加载更多差异',more,'secondary');more();
  const warn=el('details');if(m.warnings.length){warn.append(el('summary','','编译提醒　'+m.warnings.length),el('pre','',m.warnings.join('\n')))}else warn.hidden=true;
  const controls=el('div','extDecision'),msg=el('p','extMessage');const cb=el('input');cb.type='checkbox';
  const reviewed=el('label','checkPref');reviewed.append(cb,'已核对上方提醒并确认改动');
  const actions=row(btn('返回列表',list,'secondary'),el('span','grow'));
  if(m.status==='pending'){
   const outdated=m.stale||ctx.version()!==m.base;
   if(outdated)msg.textContent='工作稿或图件已有变化，不能覆盖。请重新取稿核对，再提交新副本。';
   const accept=btn('采纳并保存',()=>decide('accept'),'primary');
   accept.disabled=outdated||!!m.issues.length;cb.onchange=()=>accept.disabled=outdated||!cb.checked;
   if(m.issues.length&&!outdated)controls.append(reviewed);
   actions.append(btn('退回',()=>decide('reject'),'secondary'));if(!outdated)actions.append(accept);
   async function decide(choice){
    if(choice==='reject'&&!confirm('退回这份改稿？正式稿保持原样，改稿记录会保留。'))return;
    if(choice==='accept'&&(!ctx.clean()||ctx.version()!==m.base)){msg.textContent='本页有修改或版本已变，请先保存，再重新打开改稿。';return}
    await guard(async()=>{
     const buttons=Array.from(actions.querySelectorAll('button'));buttons.forEach(x=>x.disabled=true);cb.disabled=true;
     msg.textContent=choice==='accept'?'正在保存版本和排版结果…':'正在退回…';
     try{
      const r=await api('/decision',{id:m.id,proof:m.proof,version:ctx.version(),choice,reviewed:cb.checked});
      if(choice==='reject'){await list();return}
      try{await ctx.apply(r)}catch(e){showPanel('已采纳，当前页需要刷新',message(r.message+' '+e.message),btn('返回',close));return}
      const result=message(r.message);
      showPanel('已采纳外部改稿',result,row(btn('对照修改前',()=>{close();ctx.compare(r.before)},'primary'),btn('返回编辑',close,'secondary')))
     }catch(e){msg.textContent=e.message;buttons.forEach(x=>x.disabled=false);cb.disabled=false;accept.disabled=e.status===409||!!m.issues.length&&!cb.checked}
    })
   }
  }else if(m.before)actions.append(btn('与修改前对照',()=>{close();ctx.compare(m.before)},'secondary'));
  controls.append(msg,actions);
  showPanel('外部改稿 · '+m.rows.length+' 处变化',top,checks,issues,warn,diffs,next,controls)
 }
 async function open(id){
  if(locked)return;
  try{
   await ctx.save();
   if(!ctx.clean())throw Error('请先保存当前页并等待排版结束。');
   if(id&&/^[a-f0-9]{24}$/.test(id))await detail(id);else await list()
  }catch(e){ctx.notify(e.message)}
 }
 button.onclick=()=>open();
 setInterval(count,9500);document.addEventListener('visibilitychange',count);count();
 return {open}
}
