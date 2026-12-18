from common import *
from personal import activity
from PIL import Image
import pypdfium2 as pdfium
from functools import lru_cache
from types import SimpleNamespace
@lru_cache(maxsize=28)
def raster(filename,key,num,width):
    path=Path(filename)
    if path.suffix.lower()=='.pdf':
        pdf=pdfium.PdfDocument(str(path))
        try:
            if num<1 or num>len(pdf):raise ValueError('页码超出范围。')
            pg=pdf[num-1]
            try:
                scale=min(width/pg.get_width(),4000/pg.get_height())
                bitmap=pg.render(scale=scale)
                try:im=bitmap.to_pil().convert('RGB')
                finally:bitmap.close()
            finally:pg.close()
        finally:pdf.close()
    else:
        with Image.open(path) as img:
            img.thumbnail((width,4000))
            im=img.convert('RGB')
    b=io.BytesIO()
    im.save(b,format='PNG',compress_level=2)
    return b.getvalue()

def project(home):
    HOME=home
    meta=jsonfile(HOME/'project.json')
    PAPER=HOME/'paper';HISTORY=HOME/'history';OUT=HOME/'output';DATA=HOME/'data'
    for f in (PAPER,HISTORY,OUT,DATA):f.mkdir(exist_ok=True,parents=True)
    MAIN=meta['main']
    BIB=meta['bib']
    HI='highlights.txt'
    FILES=tuple(dict.fromkeys([MAIN,BIB,HI]+meta['sources']))
    write_lock=threading.RLock()
    build_lock=threading.Lock()
    def persist():atomic(HOME/'project.json',encoded(meta))
    # Preserve the last accepted source even across restarts and direct disk saves.
    mirror=HOME/'.external'/'last.json.gz'
    alert_path=HOME/'.external'/'unmanaged.json'
    tracking={'on':False,'version':None}
    def diskfiles():
        return {k:safe(PAPER,k,EDIT).read_text('utf-8-sig') for k in FILES}
    def remember(f):
        if tracking['on']:
            atomic(mirror,gzip.compress(encoded(f),compresslevel=2))
            tracking['version']=version(f)
    def external_status():
        try:return jsonfile(alert_path)
        except (FileNotFoundError,ValueError):return None
    def external_ack(i):
        event=external_status()
        if not event or i!=event.get('after'):raise Conflict('磁盘稿已再次改变，请重新查看。')
        alert_path.unlink()
        return dict(ok=True)
    def enable_tracking():
        with write_lock:
            tracking['on']=True
            if mirror.is_file():
                try:tracking['version']=version(entry(mirror))
                except (ValueError,OSError,EOFError):tracking['version']=None
            readfiles()
    def readfiles():
        with write_lock:
            f=diskfiles()
            if tracking['on']:
                if tracking['version'] is None:remember(f)
                elif version(f)!=tracking['version']:
                    if diskfiles()!=f:raise Conflict('本机程序正在修改文件，请稍后重试。')
                    old=entry(mirror)
                    if set(old)!=set(FILES) or version(old)!=tracking['version']:raise ValueError('本机改稿基准校验失败。')
                    before=history(old,'直接写入前 · 未经工作台提交','manual')
                    after=history(f,'直接写入后 · 请核对','manual')
                    atomic(alert_path,encoded(dict(before=before['id'],after=after['id'],when=stamp(),files=[k for k in old if old[k]!=f[k]])))
                    remember(f)
                    activity.latex(HOME.name,old,f,'','disk')
            return f
    def tex_version(f):
        return version({k:v for k,v in f.items() if k!=HI})
    def allfiles():return walk(PAPER,TEX|ASSETS)
    def asset_path(rel,base=PAPER):
        allowed={'.pdf','.jpg','.jpeg','.png'}
        paths=[rel,'figures/'+rel]
        sub=Path(MAIN).parent.as_posix()
        if sub!='.':paths=[sub+'/'+x for x in paths]+paths
        for n in paths:
            for ext in ([''] if Path(n).suffix else ['.pdf','.png','.jpg','.jpeg']):
                p=safe(base,n+ext,allowed)
                if p.is_file():return p
        raise ValueError('图件不存在')
    def bundle():
        b=io.BytesIO()
        with write_lock,zipfile.ZipFile(b,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
            for p in allfiles():z.write(p,p.relative_to(PAPER).as_posix())
        return b.getvalue()
    def current_info():
        try:return json.loads((OUT/'preview.json').read_text('utf-8')) if (OUT/'main.pdf').exists() else None
        except (OSError,ValueError):return None
    def listing():
        return sorted(HISTORY.glob('*.json.gz'),reverse=True)
    def entry(path):
        return json.loads(gzip.decompress(path.read_bytes()))
    def history(files,name,role='auto'):
        sid=datetime.now().strftime('%Y%m%d-%H%M%S-%f')
        key=sid+'-'+role
        meta=dict(id=key,when=stamp(),name=name,role=role,version=version(files))
        atomic(HISTORY/(key+'.json.gz'),gzip.compress(encoded(dict(**meta,files=files)),compresslevel=4))
        if role=='auto':
            for f in sorted(HISTORY.glob('*-auto.json.gz'),reverse=True)[70:]:f.unlink(missing_ok=True)
        if name=='手动存档' or role=='manual' and not name.startswith(('直接写入','AI 修改','外部修改')):
            activity.emit(HOME.name,'手动存档')
        return meta
    def commit(old,new,name='自动保存前',role='auto'):
        if set(new)!=set(FILES) or any(not isinstance(v,str) or len(v)>3000000 or '\x00' in v for v in new.values()):
            raise ValueError('稿件格式或长度不符合要求。')
        if sum(len(v.encode('utf8')) for v in new.values())>9*1024**2:raise ValueError('可编辑源码总量限 9 MB。')
        if not new[MAIN].strip():raise ValueError('无法用空白内容替换整篇论文。')
        if new!=old:
            if readfiles()!=old:raise Conflict('保存前磁盘稿已经变化，请重新核对。')
            previous=history(old,name,role)
            changed=[]
            try:
                for k in FILES:
                    if new[k]!=old[k]:
                        if safe(PAPER,k,EDIT).read_text('utf-8-sig')!=old[k]:raise Conflict('有其他程序在保存该文件。')
                        atomic(PAPER/k,new[k])
                        changed.append(k)
            except Exception:
                for k in changed:
                    if (PAPER/k).read_text('utf-8-sig')==new[k]:atomic(PAPER/k,old[k])
                raise
            remember(new)
            activity.latex(HOME.name,old,new,name,role)
        return dict(version=version(new),tex=tex_version(new),when=stamp(),previous=previous['id'] if new!=old else None)
    def snapshot_id(i):
        if not re.fullmatch(r'\d{8}-\d{6}-\d{6}-(initial|manual|auto|restore|success|legacy)',i):raise ValueError('找不到此版本。')
        return HISTORY/(i+'.json.gz')
    def sync_info(tmp):
        stem=Path(MAIN).stem
        aux=(tmp/(stem+'.aux')).read_text('utf-8',errors='replace') if (tmp/(stem+'.aux')).exists() else ''
        labels={k:[v,int(p)] for k,v,p in re.findall(r'\\newlabel\{([^{}]+)\}\{\{([^{}]+)\}\{(\d+)\}',aux)}
        cites=dict(re.findall(r'\\bibcite\{(.*?)\}\{\{(\d+)\}',aux))
        pos={}
        sync=tmp/(stem+'.synctex.gz')
        if sync.exists():
            page=0
            tag='1'
            with gzip.open(sync,'rt',encoding='utf-8',errors='replace') as f:
                for line in f:
                    if line.startswith('Input:') and line.strip().endswith(Path(MAIN).name):tag=line.split(':',2)[1]
                    if line.startswith('{') and line[1:].strip().isdigit():page=int(line[1:])
                    m=re.match(r'[xk(](\d+),(\d+):(-?\d+),(-?\d+)',line)
                    if m and m[1]==tag and page:
                        n=m[2]
                        y=round(int(m[4])/65536/1.00375,1)
                        if 70<y<766 and n not in pos:pos[n]=[page,y]
        return dict(labels=labels,lines=pos,cites=cites)
    def compile_paper(body):
        if not (APP/'tectonic.exe').is_file():raise ValueError('请先运行 setup.cmd 安装 Tectonic。')
        with build_lock,compile_slots:
            with write_lock:
                files=readfiles()
                check_version(body,files)
            start=time.monotonic()
            rev=tex_version(files)
            with tempfile.TemporaryDirectory(dir=OUT,prefix='build-') as wd:
                temp=Path(wd)
                with write_lock:
                    for p in allfiles():
                        n=p.relative_to(PAPER).as_posix()
                        t=temp/n;t.parent.mkdir(parents=True,exist_ok=True)
                        if n in files:t.write_bytes(files[n].encode('utf-8'))
                        else:shutil.copyfile(p,t)
                src=temp/MAIN
                temp=src.parent
                cmd=[str(APP/'tectonic.exe'),'--untrusted','--color','never','--keep-logs','--keep-intermediates','--synctex','./'+src.name]
                if not meta.get('packages',False):cmd.insert(1,'-C')
                if src.with_suffix('.pdf').exists():src.with_suffix('.pdf').unlink()
                try:
                    proc=subprocess.run(cmd,cwd=temp,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                                        env={**os.environ,'FONTCONFIG_FILE':str(APP/'fonts.conf')},
                                        timeout=100,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
                    msg=proc.stdout.decode('utf-8',errors='replace')
                except subprocess.TimeoutExpired:
                    return dict(ok=False,message='编译超过 100 秒。请检查最近的源文改动。',log='Tectonic timeout',line=None)
                texlog=(src.with_suffix('.log')).read_text('utf8',errors='replace') if (src.with_suffix('.log')).exists() else ''
                logs=msg+'\n'+texlog
                atomic(OUT/'compile.log',logs)
                if proc.returncode or not (src.with_suffix('.pdf')).is_file():
                    err=re.search(r'(?:error:\s*)?'+re.escape(src.name)+r':(\d+):\s*(.+)',msg,re.I)
                    if not err:err=re.search(r'l\.(\d+)\s*(.*)',texlog)
                    reason=err[2].strip() if err else next((l for l in msg.splitlines() if 'error:' in l.lower() and 'fontconfig' not in l.lower()),'编译失败，请查看日志。')
                    return dict(ok=False,line=int(err[1]) if err else None,message=reason,log=msg[-4800:]+'\n'+texlog[-2400:])
                data=sync_info(temp)
                warnings=list(dict.fromkeys(l.strip() for l in texlog.splitlines() if re.search(r'Overfull \\[hv]box|Warning:|Missing character:|undefined references|undefined citations',l,re.I)))
                with render_lock:
                    pdf=pdfium.PdfDocument(str(src.with_suffix('.pdf')))
                    try:
                        sizes=[list(map(lambda v:round(v,2),pdf.get_page_size(i))) for i in range(len(pdf))]
                    finally:pdf.close()
                data.update(dict(tex=rev,id=str(time.time_ns()),when=stamp(),sizes=sizes,warnings=warnings[:45],
                                 seconds=round(time.monotonic()-start,1),log=msg[-4200:]))
                with write_lock,render_lock:
                    if tex_version(readfiles())!=rev:return dict(ok=False,stale=True,message='编译中稿件已改变，请编译最新内容。')
                    try:atomic(OUT/'main.pdf',(src.with_suffix('.pdf')).read_bytes())
                    except PermissionError:return dict(ok=False,message='上次 PDF 被其他程序占用。请关闭该 PDF 后再次编译。')
                    atomic(OUT/'preview.json',encoded(data))
                    raster.cache_clear()
                    recent=sorted(HISTORY.glob('*-success.json.gz'),reverse=True)
                    if not recent or entry(recent[0])['version']!=version(files):
                        history(files,'编译成功','success')
                        for f in recent[24:]:f.unlink(missing_ok=True)
                return dict(ok=True,preview=data)
    def upload(data,kind):
        if kind=='pdf':
            if not data.startswith(b'%PDF-'):raise ValueError('请选择有效的 PDF。')
            with render_lock:
                pdf=pdfium.PdfDocument(data)
                try:
                    if len(pdf)!=1:raise ValueError('请使用单页 PDF 图件。')
                finally:pdf.close()
        elif kind in ('png','jpg','jpeg'):
            with Image.open(io.BytesIO(data)) as img:
                if img.format not in ('PNG','JPEG') or img.width*img.height>44000000:raise ValueError('请使用 4400 万像素内的 PNG 或 JPG。')
                kind='png' if img.format=='PNG' else 'jpg'
                img.verify()
        else:raise ValueError('仅支持 PDF、PNG、JPG。')
        name='studio-'+digest(data)[:20]+'.'+kind
        with write_lock:
            path=(PAPER/MAIN).parent/'figures'/'original'/name
            path.parent.mkdir(exist_ok=True,parents=True)
            if not path.exists():atomic(path,data)
        activity.emit(HOME.name,'上传插图')
        return dict(name=name)
    def respond_state():
        with write_lock:
            f=readfiles()
            return dict(files=f,version=version(f),tex=tex_version(f),preview=current_info(),root=str(HOME),info=public())
    def public():
        return {k:meta.get(k) for k in ('id','title','main','bib','created','packages','ignored','archived','starred')}
    return SimpleNamespace(**locals(),encoded=encoded,version=version,digest=digest,stamp=stamp,atomic=atomic,check_version=check_version,PORT=PORT)
