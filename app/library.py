from common import *
from project import project
from personal import activity
def created(folder,action):
    p=add(folder)
    activity.emit(folder.name,action)
    return p
mutex=threading.RLock()
projects={}
failures=[]
def add(d):
    if jsonfile(d/'project.json').get('kind')=='word':
        from worddesk import Word
        p=Word(d)
        if d.name!=p.meta['id']:raise ValueError('项目目录不匹配')
        projects[d.name]=p
        return p
    p=project(d)
    if d.name!=p.meta['id']:raise ValueError('项目目录不匹配')
    if not p.listing():p.history(p.readfiles(),'初始稿','initial')
    projects[d.name]=p
    return p
def load():
    PROJECTS.mkdir(exist_ok=True,parents=True)
    for d in PROJECTS.iterdir():
        if not re.fullmatch(r'[a-z0-9-]{5,42}',d.name) or d.resolve()!=d.absolute() or not (d/'project.json').exists():continue
        try:add(d)
        except Exception as e:failures.append(d.name+' 读取失败 '+str(e)[:140])
def create(name,blob=None,main='',zh=False,plots=False):
    name=title(name)
    uid='p-'+uuid.uuid4().hex[:12]
    target=PROJECTS/uid
    with tempfile.TemporaryDirectory(dir=PROJECTS,prefix='.creating-') as td:
        home=Path(td)/'project';paper=home/'paper';paper.mkdir(parents=True)
        ignored=[]
        if blob is not None:main,ignored=unpack(blob,paper,main.strip(),home/'data' if plots else None)
        else:main='main.tex';atomic(paper/main,blank(zh))
        sources=[p.relative_to(paper).as_posix() for p in walk(paper,EDIT)]
        bib=next((k for k in sources if k.endswith('.bib')),'references.bib')
        for k in [bib,'highlights.txt']:
            if k not in sources:
                if not (paper/k).exists():atomic(paper/k,b'')
                sources.append(k)
        if sum((paper/k).stat().st_size for k in sources)>9*1024**2:raise ValueError('可编辑源码总量限 9 MB。')
        meta=dict(id=uid,title=name,main=main,bib=bib,sources=sources,created=stamp(),ignored=ignored[:50],packages=False)
        atomic(home/'project.json',encoded(meta))
        with mutex:
            home.rename(target)
            return created(target,'导入 LaTeX' if blob else '新建 LaTeX')
def info(p):
    if getattr(p,'kind',None)=='word':return p.info()
    with p.write_lock:
        desc=p.public()
        pdf=p.current_info() or {}
        src=[p.PAPER/n for n in p.FILES]
        changed=max(x.stat().st_mtime for x in src)
        data=list(walk(p.DATA,DATA))
        desc.update(pages=len(pdf.get('sizes',[])),preview=pdf.get('id',''),modified=datetime.fromtimestamp(changed).strftime('%Y-%m-%d %H:%M:%S'),
            figures=sum(1 for f in walk(p.PAPER,ASSETS) if f.suffix.lower() in {'.png','.jpg','.jpeg','.pdf'}),data=len(data),history=len(p.listing()),files=len(src),backup=p.backup.status(True))
        return desc
def change(p,b):
    with p.write_lock:
        if 'title' in b:p.meta['title']=title(b['title'])
        for k in ('starred','archived','packages'):
            if k in b:p.meta[k]=b[k] is True
        p.persist()
        return p.public()
def recover(blob,name):
    from backup import verify
    uid='p-'+uuid.uuid4().hex[:12]
    with tempfile.TemporaryDirectory(dir=PROJECTS,prefix='.recover-') as td:
        home=Path(td)/'copy';home.mkdir()
        try:z=zipfile.ZipFile(io.BytesIO(blob))
        except zipfile.BadZipFile:raise ValueError('恢复包无法打开。')
        with z:
            if sum(i.file_size for i in z.infolist())>1500*1024**2 or len(z.infolist())>8000:raise ValueError('包过大，请在本机解压取回。')
            try:m=verify(io.BytesIO(blob))
            except Exception:raise ValueError('不是完整恢复包或内容校验失败。普通工程请使用「导入 ZIP」。')
            if m.get('format')=='PaperWord-1':
                from worddesk import unpack_word
                unpack_word(z,m,home,uid,name)
                with mutex:
                    home.rename(PROJECTS/uid)
                    return created(PROJECTS/uid,'从备份恢复论文')
            if m.get('format')!='PaperLibrary-1' or 'project.json' not in m['files']:raise ValueError('备份格式不受支持。')
            info=json.loads(z.read('project.json'))
            for n in m['files']:
                folder,sep,rel=n.partition('/')
                if not sep or folder=='review':continue
                allow={'paper':TEX|ASSETS,'history':{'.gz'},'data':DATA,'output':{'.pdf','.json'}}
                if folder not in allow:raise ValueError('恢复包包含未知目录。')
                if folder=='history':
                    if not re.fullmatch(r'\d{8}-\d{6}-\d{6}-(initial|manual|auto|restore|success|legacy)\.json\.gz',rel):raise ValueError('存档名称不符。')
                    with gzip.GzipFile(fileobj=io.BytesIO(z.read(n))) as f:
                        item=json.loads(f.read(16000000))
                        if item['version']!=version(item['files']) or item['id']!=rel[:-8]:raise ValueError('历史版本校验失败。')
                atomic(safe(home/folder,rel,allow[folder]),z.read(n))
        main=info['main'];bib=info['bib']
        names=[f.relative_to(home/'paper').as_posix() for f in walk(home/'paper',EDIT)]
        if not {main,bib,'highlights.txt'}.issubset(names):raise ValueError('恢复包缺少必要文件。')
        atomic(home/'project.json',encoded(dict(id=uid,title=title(name or (info['title']+' · 恢复')),main=main,bib=bib,created=stamp(),sources=names)))
        p=project(home)
        if version(p.readfiles())!=m['version']:raise ValueError('工作稿与清单版本不一致。')
        with mutex:
            home.rename(PROJECTS/uid)
            return created(PROJECTS/uid,'从备份恢复论文')
