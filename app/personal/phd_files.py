"""Immutable file versions and a human-readable mirror beside the bound personal archive."""
from datetime import datetime
from pathlib import Path
import re
import threading
import time

from common import ROOT, TEST, atomic, encoded, digest, sha, safe_name
from backup import roots
from .dates import now, ZONE

STAGES = {'proposal':'开题报告','midterm':'中期检查','thesis':'毕业论文',
          'defense':'答辩与学位','training':'培养计划','other':'其他材料'}
SHELVES = {'mine':'我的文件','template':'模板'}
TYPES = frozenset('doc docx dot dotx wps wpt pdf ppt pptx pot potx dps xls xlsx xlt xltx et '
                  'odt ods odp rtf md txt csv tsv tex bib cls sty zip 7z rar png jpg jpeg webp tif tiff'.split())
LIMIT = 200*1024**2
NAME = '博士文件台'
INDEX = '文件索引.json'


def filename(value):
    if not isinstance(value,str) or '/' in value or value.startswith('~$') or len(value)>160:
        raise ValueError('请选择有效文件，文件名应在 160 字以内。')
    safe_name(value)
    if Path(value).suffix[1:].lower() not in TYPES:
        raise ValueError('不支持此文件类型，请将相关资料打包为 ZIP 后上传。')
    return value


def epoch(ms):
    if not str(ms).isdigit() or len(str(ms))>13 or not 1<=int(ms)<=int(time.time()*1000)+86400000:
        return int(time.time()*1000)
    return int(ms)


def timestamp(ms):
    return datetime.fromtimestamp(ms/1000,ZONE).replace(tzinfo=None,microsecond=0).isoformat()


def relative(doc,version):
    # The label can change. Physical paths remain stable and retain the original extension.
    key = doc['id']
    if not re.fullmatch('[a-f0-9]{32}',key) or not re.fullmatch('[a-f0-9]{64}',version['hash']):
        raise ValueError('文件索引无效。')
    name = Path(filename(version['name']))
    folder = 'D_'+Path(filename(doc['original'])).stem[:36]+'_'+key[:10]
    leaf = f"V{int(version['n']):03d}_{name.stem[:58]}_{version['hash'][:10]}{name.suffix}"
    return '/'.join([STAGES[doc['stage']],SHELVES[doc['shelf']],folder,leaf])


def checked(base,rel):
    p = base/safe_name(rel)
    if p.resolve()!=p.absolute():
        raise ValueError('文件目录包含不支持的链接。')
    return p


def read_version(base,version):
    path = checked(base,version['path'])
    if not path.is_file() or path.stat().st_size!=version['size'] or version['size']>LIMIT:
        raise ValueError('文件缺失或大小异常，请从已校验的备份取回。')
    blob = path.read_bytes()
    if digest(blob)!=version['hash']:
        raise ValueError('文件与存档校验值不同，请核对备份。')
    return blob


def write_version(base,version,blob):
    path = checked(base,version['path'])
    if path.exists():
        if sha(path)!=version['hash']:
            raise ValueError('已存在同名文件且内容不同，未覆盖。')
    else:
        atomic(path,blob)
        if sha(path)!=version['hash']:
            raise ValueError('文件写入校验未通过。')


def bound_folder(binding):
    if not binding:
        return None
    for root in ([ROOT/'mock-cloud'] if TEST else roots()):
        parent = root/'科研工作台备份'/'个人工作台'
        marker = checked(parent,'desk-id.txt')
        if marker.is_file() and marker.read_text('ascii').strip()==binding:
            return checked(parent,NAME)
    return None


class FileMirror:
    """Transfer immutable files incrementally. Publish the index only after all versions verify."""
    def __init__(self,library,personal):
        self.library = library
        self.personal = personal
        self.base = library.folder
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.thread = threading.Thread(target=self.loop,daemon=True,name='phd-backup')
        self.cache = {}
        self.last = dict(message='正在检查文件备份',rev=-1,at='',count=0,ready=False)

    def status(self):
        rev = self.library.revision()
        result = self.last
        pending = result['rev']!=rev or not result['ready']
        if pending and result['ready']:
            result = dict(result,message='主机已保存，等待写入云盘')
        return dict(result,pending=pending)

    def request(self,_):
        self.wake.set()
        return dict(ok=True)

    def update(self,message,**extra):
        self.last = dict(self.last,message=message,**extra)

    def valid(self,path,version):
        if not path.is_file():
            return False
        st = path.stat()
        stamp = (st.st_size,st.st_mtime_ns,st.st_ino,version['hash'])
        if self.cache.get(path)!=stamp:
            if st.st_size!=version['size'] or sha(path)!=version['hash']:
                return False
            self.cache[path] = stamp
        return True

    def tick(self):
        rev,docs = self.library.snapshot()
        raw = encoded(dict(format='Doki-PhD-1',revision=rev,stages=STAGES,shelves=SHELVES,documents=docs))
        index = checked(self.base,INDEX)
        if not docs and index.exists() and sha(index)!=digest(raw):
            self.update('已有本机存档，请先核对旧索引',ready=False)
            return
        if not index.is_file() or sha(index)!=digest(raw):
            atomic(index,raw)
        dest = bound_folder(self.personal.meta.get('binding'))
        if dest is None:
            self.update('主机已保存，等待原云盘挂载',ready=False)
            return
        count = 0
        issues = []
        for doc in docs:
            for v in doc['versions']:
                if self.stop.is_set():
                    return
                try:
                    self.transfer(doc,v,dest,count)
                    count += 1
                except (OSError,ValueError) as exc:
                    why = str(exc) if isinstance(exc,ValueError) else '无法读写，将自动重试。'
                    issues.append(doc['title']+' V'+str(v['n'])+' · '+why)
        if issues:
            self.update(str(len(issues))+' 个版本待核对',ready=False,issues=issues[:12],verified=count)
            return
        cloud_index = checked(dest,INDEX)
        changed = not cloud_index.exists() or sha(cloud_index)!=digest(raw)
        if not docs and changed and cloud_index.exists():
            self.update('发现已有云盘索引，未覆盖',ready=False)
            return
        if changed:
            atomic(cloud_index,raw)
            if sha(cloud_index)!=digest(raw):
                raise ValueError('云盘索引校验失败。')
        at = now().isoformat() if changed or not self.last['ready'] else self.last['at']
        self.update('云盘目录已校验',rev=rev,ready=True,at=at,count=count,issues=[],verified=count)

    def transfer(self,doc,v,dest,count):
        path = relative(doc,v)
        if path!=v['path']:
            raise ValueError('文件索引不一致。')
        source,target = checked(self.base,path),checked(dest,path)
        if not self.valid(source,v):
            raise ValueError('主机文件缺失或已变动，请核对备份。')
        if not self.valid(target,v):
            if target.exists():
                raise ValueError('云盘副本不同，已保留两端文件。')
            self.update('正在备份第 '+str(count+1)+' 个版本',ready=False)
            write_version(dest,v,read_version(self.base,v))

    def loop(self):
        while not self.stop.is_set():
            self.wake.clear()
            try:
                self.tick()
            except Exception:
                self.update('备份暂未完成，稍后自动重试',ready=False)
            if self.wake.wait(45):
                self.stop.wait(.8)

    def close(self):
        self.stop.set()
        self.wake.set()
        self.thread.join(4)
