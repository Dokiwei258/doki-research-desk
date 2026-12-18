"""Local Word workspaces. Only disposable copies enter automated WPS."""
from common import *
from personal import activity
from wordxml import Package
from backup import Backup,verify
from project import pdfium,raster
import secrets
from PIL import Image
MIME='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
WPS_LOCK=threading.Lock()
def office(mode,blob,edits=()):
    with WPS_LOCK,tempfile.TemporaryDirectory(prefix='paper-wps-',ignore_cleanup_errors=True) as wd:
        tmp=Path(wd);src=tmp/('source.doc' if mode=='convert' else 'source.docx')
        src.write_bytes(blob)
        if edits:(tmp/'replace.txt').write_text('\n'.join(edits)+'\n','utf-8')
        try:r=subprocess.run([str(APP/'WpsHost.exe'),mode],creationflags=HIDE,cwd=tmp,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=95)
        except subprocess.TimeoutExpired:raise ValueError('WPS 处理超过 95 秒。请检查文档保护、弹窗和主机负载，网页保存的工作稿仍然可用。')
        except OSError:raise ValueError('没有启动 WPS 排版组件，请检查主机安装。')
        out=tmp/('result.pdf' if mode=='preview' else 'result.docx')
        if r.returncode or not out.is_file():
            raise ValueError({3:'WPS 返回了正在使用的窗口。为保护其他文件，本次操作已停止。',4:'无法禁用文档宏。',7:'请先用 WPS 处理修订。',8:'WPS 没有找到完全匹配的文字。'}.get(r.returncode,'WPS 未能处理这个文件。请在主机确认 WPS 可用，排除加密和受保护模式后重试。'))
        return out.read_bytes()

def import_word(name,raw=None,ext='docx'):
    import library
    name=title(name);uid='w-'+uuid.uuid4().hex[:12]
    if ext not in ('doc','docx'):raise ValueError('请选择 .docx 或 .doc。')
    blank=raw is None
    if raw is None:
        from docx import Document
        doc=Document()
        doc.add_heading(name,0)
        doc.add_paragraph('正文')
        doc.core_properties.author=''
        doc.core_properties.last_modified_by=''
        doc.core_properties.comments=''
        out=io.BytesIO()
        doc.save(out)
        raw=out.getvalue()
    if ext=='doc':
        if not raw.startswith(bytes.fromhex('D0CF11E0A1B11AE1')):raise ValueError('请使用标准 Word 97–2003 DOC 或另存 DOCX。')
        if any(k.encode('utf-16le') in raw for k in ('VBA','_VBA_PROJECT','EncryptedPackage')):raise ValueError('请先将含宏或加密的文档另存为无宏 DOCX。')
        blob=office('convert',raw)
    else:blob=raw
    doc=Package(blob)
    if not doc.records:raise ValueError('没有找到可显示的 Word 正文。请先在 WPS 中另存标准 DOCX。')
    with tempfile.TemporaryDirectory(dir=PROJECTS,prefix='.word-') as td:
        h=Path(td)/'project'
        atomic(h/'original'/('source.'+ext),raw)
        atomic(h/'paper/document.docx',blob)
        atomic(h/'project.json',encoded(dict(id=uid,title=name,kind='word',main='document.docx',original=ext,created=stamp())))
        with library.mutex:
            h.rename(PROJECTS/uid)
            return library.created(PROJECTS/uid,'新建 Word' if blank else '导入 Word')

def unpack_word(z,manifest,home,uid,name):
    info=json.loads(z.read('project.json'));ext=info.get('original')
    if ext not in ('doc','docx'):raise ValueError('Word 原件格式无效。')
    keys=manifest['files']
    if not {'paper/document.docx','original/source.'+ext,'history/index.json'}.issubset(keys):raise ValueError('Word 备份不完整。')
    for k in keys:
        if k in ('project.json','恢复说明.txt'):continue
        if k.startswith('data/'):out=safe(home/'data',k[5:],DATA)
        elif k in ('paper/document.docx','original/source.'+ext,'output/main.pdf','output/preview.json','history/index.json') or re.fullmatch(r'history/[a-f0-9]{64}\.docx',k):out=home/k
        else:raise ValueError('Word 备份包含未识别的文件。')
        atomic(out,z.read(k))
    if sha(home/'paper/document.docx')!=manifest['version']:raise ValueError('Word 工作稿校验失败。')
    items=jsonfile(home/'history/index.json')
    if not isinstance(items,list) or not items:raise ValueError('版本列表为空。')
    checked=set()
    for item in items:
        v=item['version']
        if not re.fullmatch('[a-f0-9]{64}',v) or not all(isinstance(item.get(k),str) for k in ('id','when','name','role')):raise ValueError('Word 存档格式不符。')
        if v not in checked and keys.get('history/'+v+'.docx')!=v:raise ValueError('存档校验失败。')
        checked.add(v)
    Package((home/'paper/document.docx').read_bytes())
    atomic(home/'project.json',encoded(dict(id=uid,title=title(name or (info['title']+' · 恢复')[:180]),kind='word',main='document.docx',original=ext,created=stamp())))

class Word:
    kind='word'
    MAIN='document.docx'
    stamp=staticmethod(stamp)
    def __init__(self,h):
        self.HOME=h;self.meta=jsonfile(h/'project.json')
        self.PAPER=h/'paper';self.OUT=h/'output';self.DATA=h/'data';self.HISTORY=h/'history';self.ORIGINAL=h/'original'
        self.source=self.PAPER/self.MAIN;self.index=self.HISTORY/'index.json'
        for f in (self.OUT,self.DATA,self.HISTORY):f.mkdir(exist_ok=True)
        self.write_lock=threading.RLock();self.build_lock=threading.Lock()
        self.cache=None;self.signature=None;self.building=False;self.error=''
        self.versions=jsonfile(self.index) if self.index.exists() else []
        self.last_access=0;self.opened_wps=False
        self.sync(False)
    def persist(self):atomic(self.HOME/'project.json',encoded(self.meta))
    def public(self):return {k:self.meta.get(k) for k in ('id','title','kind','main','created','starred','archived','original')}
    def current_info(self):
        try:return jsonfile(self.OUT/'preview.json') if (self.OUT/'main.pdf').is_file() else None
        except (ValueError,OSError):return None
    def history(self,blob,name,role):
        v=digest(blob);path=self.HISTORY/(v+'.docx')
        if not path.exists():atomic(path,blob)
        item=dict(id=uuid.uuid4().hex,version=v,when=stamp(),name=name,role=role)
        keep=[];drop=set();auto=0;size=0
        for entry in [item]+self.versions:
            if entry['role']=='auto':
                auto+=1;size+=(self.HISTORY/(entry['version']+'.docx')).stat().st_size
                if auto>12 or (size>180*1024**2 and auto>2):
                    drop.add(entry['version']);continue
            keep.append(entry)
        atomic(self.index,encoded(keep));self.versions=keep
        for h in drop-{k['version'] for k in keep}:
            if re.fullmatch('[a-f0-9]{64}',h):(self.HISTORY/(h+'.docx')).unlink(missing_ok=True)
        return item
    def snapshot(self,i):
        h=next((x['version'] for x in self.versions if x['id']==i),None)
        if not h or not re.fullmatch('[0-9a-f]{64}',h):raise ValueError('此存档不存在。')
        data=(self.HISTORY/(h+'.docx')).read_bytes()
        if digest(data)!=h:raise ValueError('存档校验失败。')
        return data
    def sig(self):
        t=self.source.stat()
        return t.st_size,t.st_mtime_ns,t.st_ino
    def sync(self,need=True):
        with self.write_lock:
            sig=self.sig()
            if need:self.last_access=time.monotonic()
            if sig!=self.signature or (need and self.cache is None):
                data=self.source.read_bytes()
                if self.sig()!=sig:raise Conflict('WPS 正在写入文档，稍后重试。')
                v=digest(data)
                if not self.cache or v!=self.v:
                    doc=Package(data)
                    if not self.versions:self.history(data,'导入初稿','initial')
                    elif self.versions[0]['version']!=v:
                        if self.busy() or self.opened_wps:
                            self.history(data,'WPS 或本机保存','auto')
                            activity.emit(self.HOME.name,'WPS 保存')
                        else:
                            before=self.history(self.snapshot(self.versions[0]['id']),'直接写入前 · 本机文档','manual')
                            after=self.history(data,'直接写入后 · 请核对','manual')
                            activity.emit(self.HOME.name,'Word 本机直接修改')
                            atomic(self.HOME/'.external'/'unmanaged.json',encoded(dict(before=before['id'],after=after['id'],when=stamp(),files=[self.MAIN])))
                    if v!=getattr(self,'v',None):self.error=''
                    self.v=v;self.cache=doc;self.figure_count=len(doc.links)
                self.signature=sig
            if self.opened_wps and not self.busy() and time.monotonic()-self.wps_start>10:self.opened_wps=False
            if not need and time.monotonic()-self.last_access>180:self.cache=None
            return self.cache
    def external_status(self):
        try:return jsonfile(self.HOME/'.external'/'unmanaged.json')
        except (FileNotFoundError,ValueError):return None
    def external_ack(self,i):
        event=self.external_status()
        if not event or event.get('after')!=i:raise Conflict('文档已再次变动，请刷新并核对。')
        (self.HOME/'.external'/'unmanaged.json').unlink()
        return dict(ok=True)
    def check(self,b):
        self.sync()
        if b.get('version')!=self.v:raise Conflict('主机版本已经变化，请先保留本页草稿再重新载入。')
    def busy(self):
        return any(self.PAPER.glob('~$*.docx')) or any(self.PAPER.glob('.~*.docx'))
    def commit(self,b,blob,reason,role='auto'):
        with self.write_lock:
            self.check(b)
            if digest(blob)==self.v:return self.summary()
            if self.busy():raise Conflict('工作稿正在主机 WPS 中编辑。请保存并关闭该文件，再合并本页草稿。')
            doc=Package(blob)
            if not doc.records:raise ValueError('至少保留一个段落。')
            if self.sig()!=self.signature:raise Conflict('主机刚刚写入了新版本，请重新载入。')
            try:atomic(self.source,blob)
            except PermissionError:raise Conflict('文档被 WPS 占用，请在主机保存关闭后再重试。')
            self.history(blob,reason,role)
            action='恢复版本' if role=='restore' else '采纳外部修改' if reason.startswith('外部修改') else reason if reason in ('编辑版式或结构','WPS 批量替换') else '保存'
            activity.emit(self.HOME.name,'Word '+action)
            self.cache=doc;self.figure_count=len(doc.links);self.v=digest(blob);self.signature=self.sig();self.error=''
            return self.summary()
    def summary(self):
        return dict(version=self.v,preview=self.current_info(),busy=self.busy(),building=self.building,error=self.error,when=datetime.fromtimestamp(self.source.stat().st_mtime).strftime('%Y-%m-%d %H:%M:%S'))
    def state(self):
        with self.write_lock:
            d=self.sync()
            return dict(**self.summary(),rows=d.rows,roles=list(d.roles),info=self.public(),figures=len(d.links),history=len(self.versions))
    def info(self):
        with self.write_lock:
            self.sync(False);pdf=self.current_info() or {}
            return dict(**self.public(),pages=len(pdf.get('sizes',[])),preview=pdf.get('id',''),modified=self.summary()['when'],figures=self.figure_count,data=sum(1 for _ in walk(self.DATA,DATA)),history=len(self.versions),files=1,backup=self.backup.status(True))
    def build(self,b):
        with self.build_lock:
            with self.write_lock:
                self.check(b)
                v=self.v;blob=self.cache.blob;prev=self.current_info()
                if prev and prev['tex']==v and not b.get('force'):return self.summary()
                self.building=True;self.error=''
            try:
                buf=office('preview',blob)
                with render_lock:
                    pdf=pdfium.PdfDocument(buf)
                    try:sizes=[list(pdf.get_page_size(i)) for i in range(len(pdf))]
                    finally:pdf.close()
                if not sizes:raise ValueError('WPS 未生成页面。')
                with self.write_lock,render_lock:
                    self.sync()
                    if v==self.v:
                        atomic(self.OUT/'main.pdf',buf)
                        atomic(self.OUT/'preview.json',encoded(dict(id=str(time.time_ns()),tex=v,sizes=sizes,when=stamp())))
                        raster.cache_clear()
            except Exception as e:
                if v==self.v:self.error=str(e) if isinstance(e,ValueError) else 'WPS 预览未完成。请关闭占用的预览文件后重试。'
            finally:self.building=False
            return self.summary()
    def open_wps(self):
        import winreg
        exe=None
        for hive in (winreg.HKEY_CURRENT_USER,winreg.HKEY_LOCAL_MACHINE):
            try:
                with winreg.OpenKey(hive,r'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\wps.exe') as key:
                    path=Path(winreg.QueryValueEx(key,'')[0].strip('"'))
                    if path.name.lower()=='wps.exe' and path.is_file():exe=path;break
            except OSError:pass
        if not exe:raise ValueError('无法找到 WPS，请从项目的 paper 目录打开 document.docx。')
        if not self.busy():
            self.history(self.cache.blob,'本机 WPS 打开前','manual')
            subprocess.Popen([str(exe),str(self.source)],cwd=str(self.PAPER),stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            self.opened_wps=True;self.wps_start=time.monotonic()
        return dict(message='主机 WPS 已打开工作稿。保存并关闭后，网页将自动同步。')
    def asset(self,rid):
        with self.write_lock:
            pkg=self.sync()
            if rid not in pkg.links:raise ValueError('图件不存在。')
            with zipfile.ZipFile(io.BytesIO(pkg.blob)) as z:
                data=z.read(pkg.links[rid])
        with Image.open(io.BytesIO(data)) as pic:
            if pic.width*pic.height>46000000 or pic.format not in ('PNG','JPEG','GIF','BMP','TIFF','WEBP'):raise ValueError('请在 WPS 预览中查看。')
            pic.thumbnail((1150,1150));out=io.BytesIO();pic.convert('RGBA').save(out,format='PNG');return out.getvalue()

    def invoke(self,a,b,remote):
        if a=='build':return self.build(b)
        with self.write_lock:
            self.check(b);src=self.cache
            if a=='mark':
                item=self.history(src.blob,title(b.get('name') or '手动存档'),'manual')
                activity.emit(self.HOME.name,'手动存档')
                return item
            if a=='restore':
                blob=self.snapshot(b['id'])
                self.history(src.blob,'恢复前的副本','manual')
                self.commit(b,blob,'恢复历史版本','restore');return self.state()
            if a=='word/local' and not remote:return self.open_wps()
            if a=='save':
                if not b.get('edits'):return self.summary()
                pkg=Package(src.blob)
                pkg.edit(b['edits'])
                result=pkg.result()
                test=Package(result)
                if any(test.records[k]['text']!=b['edits'].get(k,v['text']) for k,v in src.records.items()):raise ValueError('文字回读校验失败，原稿未改动。')
                answer=self.commit(b,result,'网页保存')
                answer['updated']={idx:self.cache.records[idx] for idx in b['edits']}
                return answer
            if a=='word/action':
                op=b['op'];pic=None
                if op['kind']=='image':
                    from research import dataset
                    img=dataset(self,op['file'])
                    if img.suffix.lower() not in ('.jpg','.jpeg','.png') or img.stat().st_size>32*1024**2:raise ValueError('请选择 32 MB 内的 PNG 或 JPEG。')
                    pic=img.read_bytes()
                pkg=Package(src.blob);pkg.apply(op,pic)
                self.commit(b,pkg.result(),'编辑版式或结构');return self.state()
        if a=='word/replace':
            find=b['find'];sub=b['sub']
            if not find or any(not isinstance(x,str) or len(x)>200 or re.search(r'[\x00-\x1f^]',x) for x in (find,sub)) or find==sub:raise ValueError('请输入两段不同的纯文字，限 200 字，不支持换行或 ^。')
            changed=[x for x in src.records.values() if find in x['text']]
            if not changed or any(v['locked'] for v in changed):raise ValueError('没有匹配，或范围包含受保护的对象。请在本机 WPS 中处理。')
            out=office('replace',src.blob,(find,sub))
            after=Package(out)
            if [v['text'].replace(find,sub) for v in src.records.values()]!=[v['text'] for v in after.records.values()] or len(src.links)!=len(after.links):
                raise ValueError('WPS 的替换结果与预期范围不一致，原文档未改动。请按段编辑。')
            with self.write_lock:
                self.check(b)
                self.history(src.blob,'WPS 批量替换前','manual')
                self.commit(b,out,'WPS 批量替换');return self.state()
        if a=='word/advice':
            import engines
            rec=src.records.get(str(b.get('id','')))
            style=b.get('style','polish')
            if not rec or rec['locked'] or style not in engines.STYLES or not 0<len(rec['text'].strip())<=9000:raise ValueError('请选择 9000 字以内的普通正文段落。')
            try:
                r=engines.run_edit([dict(id=0,text=rec['text'])],style,str(b.get('instruction',''))[:1800],engines.resolve(b.get('provider')))[0]
                from wordxml import plain
                text=plain(r['text'],25000)
                if not text.strip():raise ValueError()
                return dict(text=text,note=str(r.get('note',''))[:500],numbers=re.findall(r'\d+(?:\.\d+)?',rec['text'])!=re.findall(r'\d+(?:\.\d+)?',text))
            except Exception as e:raise ValueError(str(e) if str(e) in engines.ERR.values() else 'AI 建议未生成，请检查模型连接。')
        raise ValueError('不支持的 Word 操作。')

class WordBackup(Backup):
    def source(self):
        s=self.s
        yield s.HOME/'project.json'
        yield s.source
        yield s.ORIGINAL/('source.'+s.meta['original'])
        yield s.index
        yield from walk(s.HISTORY,{'.docx'})
        yield from walk(s.DATA,DATA)
        for n in ('main.pdf','preview.json'):
            f=s.OUT/n
            if f.is_file():yield f
    def signature(self):
        with self.s.write_lock:
            self.s.sync(False)
            return digest(encoded([(x.relative_to(self.s.HOME).as_posix(),x.stat().st_size,x.stat().st_mtime_ns) for x in self.source()]))
    def pack(self,sig):
        p=self.s
        with tempfile.TemporaryDirectory(dir=self.local,prefix='making-') as td:
            target=Path(td)/'word.zip'
            with p.write_lock:
                p.sync(False);v=p.v;preview=p.current_info() or {}
                files=list(self.source());num=len(p.versions);figures=p.figure_count
                manifest=dict(format='PaperWord-1',project=p.meta['title'],version=v,main=p.MAIN,when=stamp(),history=num,figures=figures,pdfMatches=preview.get('tex')==v,files={})
                with zipfile.ZipFile(target,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=1) as z:
                    for f in files:
                        key=f.relative_to(p.HOME).as_posix()
                        manifest['files'][key]=sha(f)
                        if key.startswith('history/') and f.suffix=='.docx' and f.stem!=manifest['files'][key]:raise ValueError('历史稿校验失败')
                        z.write(f,key)
                    manifest['datasets']=sum(k.startswith('data/') for k in manifest['files'])
                    tip='paper/document.docx 是当前工作稿，original 是导入原件。请在论文库使用“恢复备份”新建独立副本。'.encode()
                    manifest['files']['恢复说明.txt']=digest(tip)
                    z.writestr('恢复说明.txt',tip);z.writestr('manifest.json',encoded(manifest))
                if self.signature()!=sig or manifest['files']['paper/document.docx']!=v:raise ValueError('文档有变化，等待重试。')
            verify(target);checksum=sha(target)
            os.replace(target,self.latest)
            self.meta.update(sig=sig,localAt=manifest['when'],version=v,sha=checksum,datasets=manifest['datasets'],figures=figures,history=num,size=self.latest.stat().st_size,pdfMatches=manifest['pdfMatches'])
            self.persist()
    def persist(self):atomic(self.state,encoded(self.meta))
