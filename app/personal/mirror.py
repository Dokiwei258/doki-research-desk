"""Host-authoritative SQLite snapshots with Google Drive desktop folder verification."""
import io
import threading
import uuid
from zipfile import ZipFile, ZIP_DEFLATED

from common import atomic, digest, encoded, jsonfile, ROOT, TEST, sha
from backup import roots, verify
from .dates import now


def bundle(store):
    rev, raw = store.snapshot()
    meta = dict(format='PersonalDesk-1', revision=rev, when=now().isoformat(),
                files={'desk.sqlite':digest(raw)})
    out = io.BytesIO()
    with ZipFile(out,'w',ZIP_DEFLATED,compresslevel=3) as z:
        z.writestr('desk.sqlite',raw)
        z.writestr('manifest.json',encoded(meta))
    return rev, out.getvalue()


class Mirror:
    def __init__(self, store):
        self.store = store
        self.status_file = store.folder/'mirror.json'
        self.local = store.folder/'latest.zip'
        self.meta = jsonfile(self.status_file) if self.status_file.exists() else {}
        self.mounted = False
        self.initial = True
        self.message = '正在连接云盘'
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.loop,daemon=True)

    def destination(self):
        paths = [ROOT/'mock-cloud'] if TEST else list(roots())
        key = self.meta.get('binding')
        for path in paths:
            target = path/'科研工作台备份'/'个人工作台'
            marker = target/'desk-id.txt'
            if key and marker.is_file() and marker.read_text('ascii').strip()==key:
                return target
        if key or len(paths)!=1:
            return None
        target = paths[0]/'科研工作台备份'/'个人工作台'
        target.mkdir(exist_ok=True,parents=True)
        if any(target.iterdir()):
            return None
        key = uuid.uuid4().hex
        self.meta['binding'] = key
        with (target/'desk-id.txt').open('x',encoding='ascii') as f:
            f.write(key)
        atomic(self.status_file,encoded(self.meta))
        return target

    def tick(self):
        if (self.meta.get('local')!=self.store.rev or not self.local.is_file() or
                sha(self.local)!=self.meta.get('hash') or
                self.initial and self.meta.get('db')!=digest(self.store.snapshot()[1])):
            rev, blob = bundle(self.store)
            atomic(self.local,blob)
            manifest = verify(self.local)
            self.meta.update(local=rev,hash=digest(blob),db=manifest['files']['desk.sqlite'])
            atomic(self.status_file,encoded(self.meta))
        self.initial = False
        dest = self.destination()
        self.mounted = bool(dest)
        if not dest:
            self.message = '主机已保存，等待原云盘挂载' if TEST or (ROOT/'enable-drive.txt').is_file() else '本地已保存，云同步未开启'
            return
        name = self.meta.get('file','')
        if (self.meta.get('cloud')==self.meta['local'] and self.meta.get('savedHash')==self.meta['hash']
                and name and (dest/name).is_file() and (dest/name).stat().st_size==self.local.stat().st_size):
            self.message = '云盘目录已写入'
            return
        self.message = '正在写入云盘'
        name = '个人工作台_'+now().date().isoformat()+'_'+self.meta['binding'][:8]+'.zip'
        path = dest/name
        blob = self.local.read_bytes()
        if digest(blob)!=self.meta['hash']:
            raise ValueError('本机快照校验失败。')
        atomic(path,blob)
        if sha(path)!=self.meta['hash']:
            raise ValueError('云盘文件回读校验失败。')
        self.meta.update(cloud=self.meta['local'],savedHash=self.meta['hash'],file=name,at=now().isoformat())
        atomic(self.status_file,encoded(self.meta))
        self.message = '云盘目录已写入'

    def status(self):
        pending = self.meta.get('cloud')!=self.store.rev
        return dict(mounted=self.mounted,pending=pending,at=self.meta.get('at',''),
                    message='主机已保存，等待写入云盘' if pending and self.mounted else self.message)

    def loop(self):
        while True:
            self.store.wake.clear()
            try:
                self.tick()
            except Exception:
                self.mounted = False
                self.message = '暂未写入云盘，将自动重试'
            if self.stop.is_set():
                if self.meta.get('local')!=self.store.rev:
                    try:
                        self.tick()
                    except Exception:
                        pass
                return
            if self.store.wake.wait(20):
                self.stop.wait(1.5)

    def close(self):
        self.stop.set()
        self.store.wake.set()
        self.thread.join(6)
