'use strict';
const PaperUI=(()=>{
 const $=id=>document.getElementById(id);
 function el(t,cls='',txt=''){const x=document.createElement(t);x.className=cls;x.textContent=txt;return x}
 function btn(t,f,style=''){const b=el('button',style,t);b.type='button';b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await f()}catch(e){alert(e.message)}finally{b.disabled=false}};return b}
 const link=(t,url,style='')=>{const a=el('a',style,t);a.href=url;return a};
 const row=(...args)=>{const x=el('div','row');x.append(...args);return x};
 function input(hint='',value=''){let i=el('input');i.placeholder=hint;i.value=value;i.autocomplete='off';return i}
 function field(t,x){let l=el('label','setting');l.append(el('span','',t),x);return l}
 function select(options,val){let x=el('select');for(const [k,v] of options)x.append(new Option(v,k));if(val!=null)x.value=val;return x}
 function message(t){return el('div','toolNote',t)}
 async function call(path,data,raw=false){
  const r=await fetch(path,data===undefined?{cache:'no-store'}:{method:'POST',headers:{'X-Desk-Editor':'1','Content-Type':raw?'application/octet-stream':'application/json'},body:raw?data:JSON.stringify(data)});
  const val=await r.json().catch(()=>({error:'主机请求失败 '+r.status}));if(!r.ok)throw Object.assign(Error(val.error),{status:r.status});return val
 }
 const modal=$('modal'),body=$('modalBody');const close=()=>modal.close();
 function show(t,...els){$('modalTitle').textContent=t;body.replaceChildren(...els);modal.classList.add('shared');body.scrollTop=0;if(!modal.open)modal.showModal()}
 modal.addEventListener('close',()=>modal.classList.remove('shared'));
 $('close').onclick=close;
 function copy(t,b){return(async()=>{try{await navigator.clipboard.writeText(t)}catch{const a=el('textarea');a.value=t;body.append(a);a.select();const ok=document.execCommand('copy');a.remove();if(!ok)return prompt('复制以下内容',t)}if(b)b.textContent='已复制'})()}
 const names={codex:'Codex SDK',dsh:'DeepSeek Harness',agy:'Antigravity CLI',chat:'Chat Completions API',gemini:'Gemini API'};
 const api=(p,b)=>call('/api/ai/'+p,b);
 const providers=v=>v.profiles.map(a=>[a.id,a.label+' · '+(a.model||'默认模型')]);
 async function profiles(back){
  const data=await api('status'),local=!data.remote;
  const info=message('所有请求都由主机运行。工作台单独保存配置，远端只能选择已建连接。选择默认项后，新打开的论文会优先使用它。');
  const group=el('div','connections');
  const reload=()=>profiles(back);
  for(const v of data.profiles){
   const a=el('div','connection'),d=el('div','grow');
   d.append(el('strong','',v.label),el('small','',(v.mode==='account'?'官方账号':names[v.engine]+' · API')+'　/　'+(v.model||'默认模型')));
   if(data.default===v.id)d.prepend(el('span','defaultTag','默认'));
   a.append(d);
   if(local){
    if(data.default!==v.id)a.append(btn('设为默认',async()=>{await api('config',{id:v.id,setDefault:true});await reload()}));
    const result=el('div','aiCheck');
    result.setAttribute('role','status');
    const report=(text,kind='')=>{result.textContent=text;result.dataset.state=kind};
    const showTest=r=>report((r.when?'上次测试 '+r.when+' · ':'')+r.message,r.ok?'success':'error');
    if(v.lastTest)showTest(v.lastTest);
    else if(v.loginRunning)report('登录服务已启动。完成授权后点「测试」确认连接。');
    const login=v.mode==='account'?btn('登录',async()=>{
     check.disabled=true;
     try{report((await api('login',{id:v.id})).message)}
     catch(e){report(e.message,'error')}
     finally{check.disabled=false}
    }):null;
    const check=btn('测试',async()=>{
     if(login)login.disabled=true;
     report('正在用固定短句测试，不会提交论文…');
     try{showTest(await api('test',{id:v.id}))}
     catch(e){report(e.message,'error')}
     finally{if(login)login.disabled=false}
    });
    if(login)a.append(login);
    a.append(check,btn('设置',()=>edit(v),'secondary'),result);
   }
   group.append(a)
  }
  const buttons=row();if(local)buttons.append(btn('＋ 添加 API 连接',()=>edit(),'primary'));
  buttons.append(btn(back?'返回':'完成',back||close,'secondary'));
  show('AI 连接与模型',info,group,buttons,el('small','',local?'DeepSeek 和 Codex 使用工作台独立登录。Antigravity 沿用 Windows 登录。测试会发出一次简短请求，可能消耗少量额度。上次测试仅代表当时的连接状态。':'请在主机上新增或更改连接。'));
  function edit(v){
   const account=v?.mode==='account';
   const label=input('例如，实验室中转',v?.label),model=input(account?'留空使用默认模型':'服务提供的模型 ID',v?.model);
   const url=input('HTTPS API 基础地址',v?.url),key=input(v?'留空保持原密钥':'API Key');key.type='password';key.autocomplete='new-password';
   const engine=select(Object.entries(names),v?.engine||'codex');engine.disabled=!!v;
   const hints={agy:'Antigravity CLI 使用独立的 Gemini API Key。填 Gemini 兼容的服务根地址，通常不带 /v1beta。模型请填写 CLI 列出的完整名称，例如 Gemini 3.8 Flash (Medium)。自定义模型 ID 可选 Gemini API。',codex:'通过 Codex SDK 请求 Responses 接口，需支持流式响应和结构化输出。',dsh:'通过 DeepSeek Harness 请求兼容 Chat Completions 的接口。',chat:'直接使用兼容 OpenAI Chat Completions 的接口。',gemini:'直接请求 Gemini generateContent 接口，基础地址包含版本号。'};
   const tip=message(''),main=el('input');main.type='checkbox';main.checked=v?.id===data.default;let prefer=el('label','checkPref');prefer.append(main,' 用作默认连接');
   const accountHints={agy:'使用 CLI 列出的完整模型名称，也可留空。登录使用系统 Google 账户，独立配置请添加 API 连接。',dsh:'请从工作台的「登录」进入 Harness。授权后即可关闭临时页面，工作台会独立保存登录。留空使用 deepseek-flash。'};
   engine.onchange=()=>{tip.textContent=account?(accountHints[engine.value]||'本工作台的模型选择独立保存。请使用当前账号有权限的模型 ID。'):hints[engine.value];if(!v){url.value=({agy:'https://generativelanguage.googleapis.com',codex:'https://api.openai.com/v1',dsh:'https://api.deepseek.com/v1',gemini:'https://generativelanguage.googleapis.com/v1beta',chat:''})[engine.value];model.value=engine.value==='dsh'?'deepseek-flash':''}};engine.onchange();
   const save=btn('保存配置',async()=>{
    await api('config',{id:v?.id,engine:engine.value,label:label.value,model:model.value,url:url.value,key:key.value,default:main.checked});key.value='';await reload()
   },'primary');
   const actions=row(save,btn('返回',reload,'secondary'));
   if(v&&!account)actions.append(btn('移除连接',async()=>{if(confirm('移除此工作台保存的 API 配置？')){await api('config',{id:v.id,remove:true});await reload()}}));
   show(v?'设置 '+v.label:'添加 API 连接',field('调用方式',engine),tip,...(account?[]:[field('连接名称',label),field('Base URL',url),field('API Key',key)]),field('模型 ID',model),prefer,actions,el('small','','API 配置由当前 Windows 用户加密保存，不进入论文备份。'))
  }
 }
 const defaultName='科研工作台';
 let terminal=defaultName,caption='';
 const brand=()=>terminal;
 const setTitle=(text=caption)=>{caption=text;document.title=caption?caption+' · '+terminal:terminal+($('terminalName')?' · 工作空间':'')};
 function rename(value){
  terminal=value||defaultName;
  if($('terminalName')){$('terminalName').textContent=terminal;$('terminalName').title=terminal}
  setTitle()
 }
 return {$,el,btn,link,row,input,field,select,message,call,close,show,profiles,providers,copy,modal,defaultName,brand,rename,setTitle}
})();
