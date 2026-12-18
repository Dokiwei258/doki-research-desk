from engines import *
def assess(a,b,hi=False):
    issues=[]
    if not b.strip() or len(b)>len(a)*4+1000 or '\x00' in b:raise ValueError(ERR['output'])
    if Counter(re.findall(r'[-+]?\d+(?:\.\d+)?',a))!=Counter(re.findall(r'[-+]?\d+(?:\.\d+)?',b)):issues.append('数字变化')
    if hi:
        if '\n' in b:issues.append('亮点换行')
        if len(b)>85:issues.append('超出 85 字符')
    else:
        for pattern,msg in [(r'\\(?:cite\w*|ref|eqref|label|pageref)\{[^}]*\}','引用变化'),(r'(?<!\\)\$.*?(?<!\\)\$','公式变化'),(r'\\[a-zA-Z@]+','命令变化'),(r'(?<!\\)[%&#]','未转义字符')]:
            if Counter(re.findall(pattern,a,re.S))!=Counter(re.findall(pattern,b,re.S)):issues.append(msg)
        if b.count('{')-b.count('}')!=a.count('{')-a.count('}') or b.count('$')%2!=a.count('$')%2:issues.append('括号或公式未配对')
    return issues
class Editor:
    def __init__(self,s):
        self.s=s
        self.guard=threading.RLock()
        self.jobs={}
        self.busy=False
    def create(self,b):
        with self.guard,self.s.write_lock:
            if self.busy:raise ValueError('已有一条 AI 任务在主机运行。请等待其结束。')
            files=self.s.readfiles()
            self.s.check_version(b,files)
            items=b.get('items',[])
            style=b.get('style')
            task=str(b.get('instruction','')).strip()
            if style not in STYLES or len(task)>2400 or not isinstance(items,list) or not 1<=len(items)<=35:raise ValueError('请检查修改范围和说明。')
            if style=='custom' and not task:raise ValueError('请描述具体修改要求。')
            f=b.get('file')
            if f not in self.s.FILES or not (f.endswith('.tex') or f=='highlights.txt'):raise ValueError('请选择论文正文或投稿亮点。')
            total=last=0
            rows=[]
            for i,x in enumerate(items):
                start,end=int(x['start']),int(x['end'])
                if not (last<=start<end<=len(files[f])) or files[f][start:end]!=x['text']:raise ValueError('选择内容已发生变化，请刷新后重新选择。')
                rows.append(dict(id=i,text=x['text'],start=start,end=end,title=str(x.get('title',''))[:72]))
                last=end;total+=end-start
            if total>25000:raise ValueError('本次内容超过 25000 字符，请分段处理。')
            profile=resolve(b.get('provider'))
            self.jobs={k:v for k,v in self.jobs.items() if time.time()-v['created']<3600}
            token=secrets.token_hex(16)
            job={'id':token,'version':b['version'],'created':time.time(),'state':'running','file':f}
            self.jobs[token]=job
            self.busy=True
        def run():
            try:
                res=run_edit(rows,style,task,profile)
                if not isinstance(res,list) or sorted(x['id'] for x in res)!=list(range(len(rows))):raise ValueError(ERR['output'])
                for a,y in zip(rows,sorted(res,key=lambda v:v['id'])):
                    if not isinstance(y['text'],str):raise ValueError(ERR['output'])
                    val=y['text'].strip()
                    left=re.match(r'^\s*',a['text'])[0]
                    right=re.search(r'\s*$',a['text'])[0]
                    val=left+val+right
                    if f.endswith('.tex'):
                        val=re.sub(r'(?<!\\)%',r'\\%',val)
                        forbidden=r'\\(?:input|include|includegraphics|write|read|immediate|openout|openin|closein|closeout|special|catcode|csname|newcommand|def|let|usepackage|begin|end|directlua|href|url)\b'
                        if Counter(re.findall(forbidden,val))-Counter(re.findall(forbidden,a['text'])):raise ValueError(ERR['output'])
                    a.update(after=val,note=str(y.get('note',''))[:600],issues=assess(a['text'],val,f=='highlights.txt'))
                with self.guard:job.update(state='ready',rows=rows)
            except Exception as e:
                msg=str(e) if isinstance(e,ValueError) and str(e) in ERR.values() else ERR['timeout'] if isinstance(e,subprocess.TimeoutExpired) else ERR['config']
                with self.guard:job.update(state='error',message=msg)
            finally:
                with self.guard:self.busy=False
        threading.Thread(target=run,daemon=True).start()
        return dict(id=token)
    def get(self,i):
        with self.guard:
            j=self.jobs.get(i)
            if not j or time.time()-j['created']>3600:raise ValueError('建议已过期或主机已重启。请重新生成。')
            return dict(j)
    def apply(self,b):
        with self.guard,self.s.write_lock:
            j=self.get(b.get('id'))
            if j['state']!='ready':raise ValueError('此建议暂时无法应用。')
            old=self.s.readfiles()
            self.s.check_version(b,old); self.s.check_version(j,old)
            f=j['file'];new=old.copy();chosen=set(b.get('selected',[]))
            if not chosen or not chosen.issubset(set(range(len(j['rows'])))):raise ValueError('请勾选要应用的建议。')
            for x in reversed(j['rows']):
                if x['id'] not in chosen:continue
                if x['issues'] and b.get('confirm') is not True:raise ValueError('请先核对警告项。')
                if old[f][x['start']:x['end']]!=x['text']:raise ValueError('原始段落已变化。')
                new[f]=new[f][:x['start']]+x['after']+new[f][x['end']:]
            self.s.commit(old,new,'AI 修改前 · '+str(len(chosen))+' 个区块','manual')
            self.jobs.pop(j['id'],None)
            return self.s.respond_state()
