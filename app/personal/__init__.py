"""Desk integration. Global API only, downstream of the host origin and identity checks."""
from io import BytesIO
import threading

from PIL import Image, ImageOps
from common import APP, ROOT
import engines
from . import activity, modules
from .store import Store
from .reports import Reporter
from .briefs import Briefs
from .papers import Papers
from .phd import Cabinet
from .phd_editor import ProjectEditor
from .beijing import BeijingClock
from .mirror import Mirror, bundle

ASSETS = {'.css':'text/css', '.js':'application/javascript', '.svg':'image/svg+xml'}
STATIC = {'/portal/'+p.name:(p,ASSETS[p.suffix]) for p in (APP/'portal').iterdir()
          if p.is_file() and p.suffix in ASSETS}
STATIC['/portal/months.json'] = (APP/'personal'/'months.json','application/json')


def resize(blob):
    try:
        with Image.open(BytesIO(blob)) as img:
            if img.format not in ('PNG','JPEG','WEBP') or img.width*img.height>40000000:
                raise ValueError()
            img.thumbnail((2560,2560))
            output = BytesIO()
            ImageOps.exif_transpose(img).convert('RGB').save(output,'JPEG',quality=88,optimize=True)
            return output.getvalue()
    except Exception:
        raise ValueError('请选择 4000 万像素以内的 JPEG、PNG 或 WebP 图片。')


class Desk:
    def __init__(self,attach=None):
        self.store = Store(ROOT/'personal')
        self.clock = BeijingClock()
        self.briefs = Briefs(self.store)
        self.papers = Papers(self.store,ROOT/'文献库')
        self.mirror = Mirror(self.store)
        self.phd = Cabinet(self.store,ROOT/'博士文件台',self.mirror,ProjectEditor(attach) if attach else None)
        self.reporter = Reporter(self.store)
        self.modules = modules.Modules()
        modules.install(self.modules,self)
        self.unsubscribe = activity.subscribe(self.store.record)
        self.mirror.thread.start()
        self.phd.backup.thread.start()
        threading.Thread(target=self.reporter.loop,daemon=True).start()

    def close(self):
        self.unsubscribe()
        self.reporter.stop.set()
        self.phd.backup.close()
        self.mirror.close()

    def state(self, args):
        result = self.store.state(int(args.get('since','-1')),args.get('instance'))
        return dict(**result,cloud=self.mirror.status(),busy=self.reporter.busy,error=self.reporter.error)

    def configure(self, data):
        if data.get('provider') not in ('','local'):
            engines.resolve(data.get('provider'))
        return self.store.configure(data)

    def get(self, handler, route, args):
        if route=='phd/file':
            blob,name = self.phd.download(args)
            if args.get('view')=='1' and name.lower().endswith('.pdf') and blob.startswith(b'%PDF-'):
                return handler.send(blob,'application/pdf')
            return handler.send(blob,'application/octet-stream',name=name)
        if route=='papers/pdf':
            blob,name = self.papers.pdf(args)
            return handler.send(blob,'application/pdf',name=name if args.get('save') else '')
        if route=='brief/photo':
            return handler.send(self.briefs.photo(args),'image/jpeg')
        if route=='wallpaper':
            return handler.send(self.store.picture(),'image/jpeg')
        if route=='download':
            return handler.send(bundle(self.store)[1],'application/zip',name=self.store.display_name()+'恢复包.zip')
        return self.modules.dispatch(handler, route, args)

    def post(self, handler, route, args, raw):
        import json
        if route=='wallpaper':
            return handler.send(self.store.wallpaper(int(args['rev']),resize(raw)))
        if route=='phd/upload':
            return handler.send(self.phd.upload(args,raw))
        if route=='papers/attach':
            return handler.send(self.papers.attach(args,raw))
        data = json.loads(raw)
        if not isinstance(data,dict):
            raise ValueError('请求格式错误。')
        return self.modules.dispatch(handler, route, data)
