"""Content-only recovery sets. Never include runtime configuration, logs or credentials."""
from common import *
import ctypes,threading,time,hashlib,os,json,gzip,zipfile,shutil,tempfile,uuid
from pathlib import Path
from datetime import datetime

def roots():
    if not (ROOT/'enable-drive.txt').is_file():return
    drives=ctypes.windll.kernel32.GetLogicalDrives()
    for i in range(26):
        if not (drives>>i)&1:continue
        path=Path(chr(65+i)+':\\')
        v=ctypes.create_unicode_buffer(260)
        if ctypes.windll.kernel32.GetDriveTypeW(str(path)) not in (3,4):continue
        if not ctypes.windll.kernel32.GetVolumeInformationW(str(path),v,260,None,None,None,None,0):continue
        if 'google drive' not in v.value.lower() and 'Google 云端硬盘' not in v.value:continue
        for n in ('我的云端硬盘','My Drive','我的雲端硬碟','我的雲端硬盤'):
            if (path/n).is_dir():yield path/n;break

def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def verify(path):
    with zipfile.ZipFile(path) as z:
        meta=json.loads(z.read('manifest.json'))
        if len(z.namelist())!=len(meta['files'])+1 or set(z.namelist())!=set(meta['files'])|{'manifest.json'}:raise ValueError('备份清单不匹配。')
        for k,digest in meta['files'].items():
            with z.open(k) as f:
                if hashlib.file_digest(f,'sha256').hexdigest()!=digest:raise ValueError('备份校验失败')
        return meta

class Backup:
    def __init__(self,s):
        self.s=s
        self.local=s.HOME/'backups'
        self.uid=s.HOME.name
        self.local.mkdir(exist_ok=True)
        self.state=self.local/'status.json'
        self.latest=self.local/'latest.zip'
        self.lock=threading.Lock()
        self.finish=threading.Event()
        self.wake=threading.Event()
        self.busy=False;self.manual=False
        self.forced=str(ROOT/'mock-cloud') if TEST else None
        self.lastSig='';self.due=0;self.lastBackup=time.monotonic()-301
        try:self.meta=json.loads(self.state.read_text('utf-8'))
        except Exception:self.meta={}
        self.online=False;self.msg='正在检查备份';self.folder=''
    def source(self):
        s=self.s
        yield s.HOME/'project.json'
        yield from s.allfiles()
        yield from walk(s.DATA,DATA)
        yield from walk(s.HISTORY,{'.gz'})
        for n in ('main.pdf','preview.json'):
            p=s.OUT/n
            if p.is_file() and p.resolve()==p.absolute():yield p
    def signature(self):
        with self.s.write_lock:
            rows=[(p.relative_to(self.s.HOME).as_posix(),p.stat().st_size,p.stat().st_mtime_ns) for p in self.source()]
            return self.s.digest(self.s.encoded(rows))
    def pack(self,sig):
        s=self.s
        with tempfile.TemporaryDirectory(dir=self.local,prefix='making-') as td:
            stage=Path(td);items=[]
            with s.write_lock:
                f=s.readfiles()
                v=s.version(f);preview=s.current_info() or {}
                for p in self.source():
                    k=p.relative_to(s.HOME)
                    t=stage/k
                    t.parent.mkdir(parents=True,exist_ok=True)
                    shutil.copyfile(p,t)
                    items.append(k.as_posix())
                if self.signature()!=sig:raise ValueError('文件刚刚发生变化')
            target=stage/'archive.zip'
            sums={k:sha(stage/k) for k in items}
            h=[k for k in items if k.startswith('history/')]
            for k in h:
                record=json.loads(gzip.decompress((stage/k).read_bytes()))
                if version(record['files'])!=record['version']:raise ValueError('历史版本损坏')
            manifest=dict(format='PaperLibrary-1',project=s.meta['title'],main=s.MAIN,datasets=sum(x.startswith('data/') for x in items),version=v,when=s.stamp(),files=sums,history=len(h),
                     figures=len([k for k in items if k.startswith('paper/') and Path(k).suffix.lower() in ASSETS]),pdfMatches=preview.get('tex')==s.tex_version(f))
            readme=(f"论文工作台恢复包\n{manifest['project']}\n主文件 paper/{s.MAIN}\n"
              "paper 为 LaTeX 工程，data 为独立研究数据，history 为历史版本，output 为上一次编译结果。\n"
              "可单独取回文件。整篇恢复请在工作台论文库使用“恢复备份”，将创建独立副本，不会覆盖现有工程。\n"
              "manifest.json 记录各文件 SHA-256。包内不含应用、登录配置和密钥。\n").encode()
            manifest['files']['恢复说明.txt']=s.digest(readme)
            with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=2) as z:
                for k in items:z.write(stage/k,k)
                z.writestr('恢复说明.txt',readme)
                z.writestr('manifest.json',s.encoded(manifest))
            verify(target)
            digest=sha(target);os.replace(target,self.latest)
            self.meta.update(sig=sig,localAt=manifest['when'],version=v,sha=digest,datasets=manifest["datasets"],figures=manifest['figures'],
                       history=len(h),size=self.latest.stat().st_size,pdfMatches=manifest['pdfMatches'])
            self.persist()
    def persist(self):self.s.atomic(self.state,self.s.encoded(self.meta))
    def destination(self):
        folders=[Path(self.forced)] if self.forced else list(roots())
        if not folders:return None
        key=self.meta.get('binding')
        for root in folders:
            f=root/'科研工作台备份'/self.uid
            if not f.exists():continue
            marker=f/'project_backup_id.txt'
            if key and marker.is_file() and marker.read_text('ascii').strip()==key:return f
        if key or len(folders)!=1:return None
        f=folders[0]/'科研工作台备份'/self.uid
        f.mkdir(exist_ok=True,parents=True)
        marker=f/'project_backup_id.txt'
        if marker.exists():return None
        uid=uuid.uuid4().hex
        marker.write_text(uid,encoding='ascii');self.meta['binding']=uid;self.persist()
        return f
    def status(self,remote=False):
        out={k:v for k,v in self.meta.items() if k not in ('binding','sig','cloudSig')}
        out.update(online=self.online,auto=self.meta.get('auto',True),busy=self.busy,exists=self.latest.is_file(),
                   queued=self.manual or self.due>0 or self.meta.get('cloudSig')!=self.lastSig,
                   folder=self.folder if not remote else '我的云端硬盘 / 科研工作台备份 / '+self.uid,message=self.msg)
        return out
    def set_auto(self,val):
        with self.lock:
            self.meta['auto']=bool(val);self.persist();self.wake.set()
        return self.status()
    def request(self):
        if not self.busy:self.manual=True;self.wake.set()
        return self.status()
    def tick(self):
        with self.lock:
            now=time.monotonic();sig=self.signature()
            if sig!=self.lastSig:
                if self.lastSig:self.due=now+65
                self.lastSig=sig
            manual=self.manual
            if not manual and not self.meta.get('auto',True):self.msg='自动备份已暂停';return
            if not manual and self.due and now<max(self.due,self.lastBackup+300) and now-self.lastBackup<900:
                self.msg='已检测到更改，等待自动备份';return
            self.manual=False
            if self.meta.get('sig')!=sig or not self.latest.is_file() or manual:
                self.busy=True;self.msg='正在生成并校验恢复包'
                self.pack(sig)
                self.lastBackup=now
            self.due=0
            target=self.destination();self.online=bool(target);self.folder=str(target or '')
            if not target:
                self.msg='本机已备份。等待原 Google 云盘挂载，请确认登录的账号和备份目录。';return
            prev=self.meta.get('cloudFile')
            if not manual and self.meta.get('cloudSig')==sig and prev and (target/prev).is_file() and (target/prev).stat().st_size==self.meta['size']:
                self.msg='已写入 Google 云盘目录';return
            self.busy=True;self.msg='正在写入 Google 云盘目录'
            name=self.uid+'_'+datetime.now().strftime('%Y-%m-%d')+'.zip'
            out=target/name
            if prev!=name and out.exists():
                name=name[:-4]+'_'+self.meta['binding'][:6]+'.zip'
                out=target/name
            partial=target/('desk_'+uuid.uuid4().hex+'.partial')
            try:
                shutil.copyfile(self.latest,partial)
                if sha(partial)!=self.meta['sha']:raise ValueError('同步目录校验失败')
                os.replace(partial,out)
                if sha(out)!=self.meta['sha']:raise ValueError('同步目录回读失败')
            finally:partial.unlink(missing_ok=True)
            self.meta.update(cloudSig=sig,cloudAt=self.s.stamp(),cloudFile=name)
            self.persist();self.msg='已写入 Google 云盘目录并校验'
    def start(self):
        def worker():
            while not self.finish.is_set():
                try:self.tick()
                except Exception as exc:
                    self.msg='备份未完成，稍后重试。请检查云盘、可用空间与文件占用。'
                    (self.local/'error.txt').write_text(self.s.stamp()+' '+type(exc).__name__+' '+str(exc)[:260],'utf8')
                finally:self.busy=False
                self.wake.wait(12);self.wake.clear()
        self.thread=threading.Thread(target=worker,daemon=True);self.thread.start()
    def stop(self):
        self.finish.set();self.wake.set()
        self.thread.join(timeout=8)
        if not self.thread.is_alive() and self.meta.get('auto',True):
            try:
                if self.signature()!=self.meta.get('sig'):self.manual=True;self.tick()
            except Exception:pass
