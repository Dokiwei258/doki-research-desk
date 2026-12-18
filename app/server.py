from common import *
import webbrowser,traceback,mimetypes
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import engines,library,research,external,personal,figure_edits
from personal import activity
def isword(p):return getattr(p,'kind',None)=='word'
from assistant_service import Editor
from project import raster
from backup import Backup
from bridge import Bridge
bridge=Bridge(PORT)
INBOX=ROOT/'Word待导入'
def inbox():
    if not INBOX.is_dir() or INBOX.resolve()!=INBOX.absolute():return {}
    return {x.name:x for x in INBOX.iterdir() if x.suffix.lower() in ('.doc','.docx') and not x.name.startswith(('~','.')) and x.is_file() and x.resolve()==x.absolute() and x.stat().st_size<=100*1024**2}
def attach(p):
    with library.mutex:
        if not hasattr(p,'backup'):
            if isword(p):
                from worddesk import WordBackup
                p.backup=WordBackup(p)
            else:p.enable_tracking();p.ai=Editor(p);p.backup=Backup(p)
            p.backup.start()
    return p
def network(remote):
    return bridge.info(remote)
def invoke(p,path,body,remote):
    if path.startswith('figtext/'):return figure_edits.handle(p,path[8:],body)
    if path.startswith('external/'):return external.post(p,path[9:],body,remote)
    if path=='settings':return library.change(p,body)
    if isword(p) and path not in ('backup/run','backup/settings','data/generate','data/plan'):return p.invoke(path,body,remote)
    if path=='build':return p.compile_paper(body)
    if path=='backup/run':return p.backup.request() if not remote else (p.backup.request() and p.backup.status(True))
    if path=='backup/settings' and not remote:return p.backup.set_auto(body.get('auto') is True)
    if path=='ai/start':return p.ai.create(body)
    if path=='ai/apply':return p.ai.apply(body)
    if path=='data/generate':
        result=research.generate(p,body)
        activity.emit(p.meta['id'],'生成图表')
        return result
    if path=='data/plan':
        try:return engines.plan(p,body)
        except Exception as e:raise ValueError(str(e) if str(e) in engines.ERR.values() else '生成建议失败，请核对 AI 配置、数据和模型权限。')
    with p.write_lock:
        old=p.readfiles();check_version(body,old)
        if path=='save':return p.commit(old,body['files'])
        if path=='mark':return p.history(old,str(body.get('name',''))[:90] or '手动存档','manual')
        if path=='restore':
            snap=entry(p.snapshot_id(body.get('id','')))
            p.commit(old,snap['files'],'恢复前的副本','restore')
            return p.respond_state()
    raise ValueError('未知请求。')
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,data,mime='application/json; charset=utf-8',status=200,name='',cache=False):
        if not isinstance(data,bytes):data=encoded(data)
        self.send_response(status)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','private, max-age=1800' if cache else 'no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('X-Frame-Options','SAMEORIGIN')
        self.send_header('Referrer-Policy','same-origin')
        if mime.startswith('text/html') and '/review/' not in self.path:
            self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'")
        if name:self.send_header('Content-Disposition',"attachment; filename*=UTF-8''"+urllib.parse.quote(name,safe=''))
        self.end_headers()
        self.wfile.write(data)
    def answer(self):
        remote=getattr(self.server,'private',False)
        expected=bridge.origin if remote else ORIGIN
        if remote:
            if not bridge.allowed(self.headers):return self.send_error(403)
        elif self.headers.get('Host')!=f'{HOST}:{PORT}' or self.headers.get('Origin',ORIGIN)!=ORIGIN or self.headers.get('Tailscale-User-Login'):return self.send_error(403)
        u=urllib.parse.urlsplit(self.path)
        path=urllib.parse.unquote(u.path);args=dict(urllib.parse.parse_qsl(u.query))
        m=re.fullmatch(r'/p/([a-z0-9-]+)/(.*)',path)
        p=None
        if m:
            p=library.projects.get(m[1])
            if not p:return self.send_error(404)
            path='/'+m[2]
        post=self.command=='POST'
        if not post:
            pages={'/':'index.html' if p else 'library.html','/app.js':'app.js','/library.js':'library.js','/library.css':'library.css','/style.css':'style.css','/studio-tools.js':'studio-tools.js','/comparison.js':'comparison.js','/parser.js':'parser.js','/shared.js':'shared.js','/common.css':'common.css','/data.js':'data.js'}
            pages.update({'/figure-tools.js':'figure-tools.js','/figure-tools.css':'figure-tools.css','/external.js':'external.js','/external.css':'external.css','/word.js':'word.js','/word.css':'word.css'})
            if isword(p):pages['/']='word.html'
            if not p and path in personal.STATIC:
                file,mime=personal.STATIC[path]
                return self.send(file.read_bytes(),mime+'; charset=utf-8')
            if path in pages:
                file=APP/pages[path];mime={'.js':'application/javascript','.css':'text/css','.html':'text/html'}[file.suffix]
                return self.send(file.read_bytes(),mime+'; charset=utf-8')
            if path=='/manual':return self.send((APP.parent/'README.md').read_bytes(),'text/plain; charset=utf-8')
        if not path.startswith('/api/'):return self.send_error(404)
        a=path[5:]
        if not p and a.startswith('desk/') and not desk:return self.send(dict(error='个人模块暂不可用，请检查主机日志。'),status=503)
        if post:
            if self.headers.get('X-Desk-Editor')!='1' or self.headers.get('Origin')!=expected:return self.send_error(403)
            if remote and a in ('stop','remote','ai/config','ai/test','ai/login','backup/settings','word/local','word/inbox'):return self.send_error(403)
            if remote and a.startswith('external/') and a not in ('external/decision','external/ack'):return self.send_error(403)
            cap={'desk/phd/upload':200,'desk/papers/attach':40,'desk/wallpaper':12,'word/import':100,'import':180,'recover':800,'data/upload':256,'figure':32,'save':20}.get(a,2)
            n=int(self.headers.get('Content-Length','0'))
            if not 0<n<=cap*1024**2:raise ValueError(f'此操作限制 {cap} MB，请检查文件。')
            raw=self.rfile.read(n)
            if len(raw)!=n:raise ValueError('上传中断，请重试。')
            if not p and a.startswith('desk/'):return desk.post(self,a[5:],args,raw)
            if not p and a=='word/import':
                from worddesk import import_word
                return self.send(attach(import_word(args.get('name'),raw,args.get('ext','docx'))).public())
            if p and not isword(p) and a=='figure':return self.send(p.upload(raw,args.get('type','')))
            if p and a=='data/upload':return self.send(research.put(p,args.get('name',''),raw))
            if not p and a in ('import','recover'):
                name=args.get('name','')
                created=library.create(name,raw,args.get('main',''),plots=args.get('plots')=='1') if a=='import' else library.recover(raw,name)
                return self.send(attach(created).public())
            body=json.loads(raw)
            if a=='ai/config':return self.send(engines.configure(body))
            if a=='ai/login':return self.send(engines.login(body.get('id')))
            if a=='ai/test':return self.send(engines.test(body.get('id')))
            if a=='remote':return self.send(bridge.set_enabled(body.get('enabled') is True))
            if a=='stop':
                threading.Thread(target=server.shutdown,daemon=True).start();return self.send({'ok':True})
            if not p and a=='word/inbox' and not remote:
                from worddesk import import_word
                src=inbox().get(body.get('file'))
                if not src:raise ValueError('待导入文件不存在或超过 100 MB，请刷新列表。')
                st=src.stat();blob=src.read_bytes()
                if st.st_mtime_ns!=src.stat().st_mtime_ns or st.st_size!=len(blob):raise ValueError('文件还在复制，请稍后重试。')
                return self.send(attach(import_word(body.get('name') or src.stem,blob,src.suffix[1:].lower())).public())
            if not p and a=='word/create':
                from worddesk import import_word
                return self.send(attach(import_word(body.get('name'))).public())
            if not p and a=='create':return self.send(attach(library.create(body.get('name'),zh=body.get('language')=='zh')).public())
            if p:return self.send(invoke(p,a,body,remote))
            return self.send_error(404)
        if not p and a.startswith('desk/'):return desk.get(self,a[5:],args)
        if not p and a=='word/inbox' and not remote:return self.send(dict(folder=str(INBOX),files=sorted(inbox())))
        if a=='ping':return self.send(dict(app='PaperLibrary',root=str(ROOT)))
        if a=='remote':return self.send(network(remote))
        if a=='ai/status':return self.send(engines.status(remote))
        if a=='library':
            with library.mutex:items=list(library.projects.values())
            result=[];errors=library.failures.copy()
            for q in items:
                try:
                    result.append(dict(**library.info(attach(q)),pending=external.count(q),direct=bool(q.external_status())))
                except (OSError,ValueError):errors.append(q.HOME.name+' 有文件被移动或暂时无法读取。请检查主机项目目录。')
            return self.send(dict(items=result,network=network(remote),errors=errors))
        if not p:return self.send_error(404)
        if a=='external':return self.send(external.overview(p,remote))
        if a=='external/review':return self.send(external.review(p,args.get('id')))
        if a=='external/pdf':return self.send(external.preview_pdf(p,args.get('id')),'application/pdf')
        if a=='external/count':return self.send(dict(pending=external.count(p),direct=bool(p.external_status())))
        if a=='backup/status':return self.send(p.backup.status(remote))
        if a=='backup/download':return self.send(p.backup.latest.read_bytes(),'application/zip',name=p.meta['id']+'_recovery.zip')
        if isword(p) and a not in ('data','data/download','data/sample','pdf','page'):
            from worddesk import MIME
            with p.write_lock:
                if a=='state':return self.send(p.state())
                if a=='changes':
                    p.sync();return self.send({**p.summary(),'network':network(remote)})
                if a=='history':return self.send(p.versions)
                if a=='data/preview':
                    from PIL import Image
                    f=research.dataset(p,args['name'])
                    if f.suffix.lower() not in ('.png','.jpg','.jpeg') or f.stat().st_size>32*1024**2:raise ValueError('仅预览 32 MB 以内的 PNG 或 JPEG。')
                    with Image.open(f) as pic:
                        if pic.width*pic.height>42000000:raise ValueError('请先缩小图片。')
                        pic.thumbnail((1050,900));out=io.BytesIO();pic.convert('RGBA').save(out,format='PNG')
                    return self.send(out.getvalue(),'image/png')
                if a=='word/media':return self.send(p.asset(args['id']),'image/png')
                if a=='word/original':
                    ext=p.meta['original']
                    return self.send((p.ORIGINAL/('source.'+ext)).read_bytes(),MIME if ext=='docx' else 'application/msword',name=p.meta['title']+'_原件.'+ext)
                if a=='word/download':
                    blob=p.snapshot(args['id']) if args.get('id') else p.sync().blob
                    return self.send(blob,MIME,name=p.meta['title']+'.docx')
                if a=='word/version':
                    from wordxml import Package
                    pkg=Package(p.snapshot(args.get('id','')))
                    from difflib import SequenceMatcher
                    p.sync()
                    if args.get('compare') and args['compare']!=p.v:raise Conflict('主机版本已更新，请重新打开对照。')
                    def labels(doc):
                        return [digest(encoded([v['text'],v.get('runs'),v['images'],v['cell'],v['style'],v['align']])) for v in doc.records.values()]
                    diff=SequenceMatcher(None,labels(pkg),labels(p.cache),autojunk=len(pkg.records)>1500).get_opcodes()
                    return self.send(dict(rows=pkg.rows,diff=diff))
                return self.send_error(404)
        if isword(p) and a=='image':return self.send_error(404)
        if a=='ai/result':return self.send(p.ai.get(args.get('id')))
        if a=='data':return self.send(research.listing(p))
        if a=='data/download':
            f=research.dataset(p,args['name'])
            return self.send(f.read_bytes(),'application/octet-stream',name=f.name)
        if a=='data/sample':
            d=research.read(p,args['name'],8)
            return self.send({**d,'checksum':engines.version_sample(d)})
        if a=='state':return self.send(p.respond_state())
        if a=='history':
            with p.write_lock:return self.send([{k:v for k,v in entry(f).items() if k!='files'} for f in p.listing()])
        if a=='changes':
            with p.write_lock:
                prev=p.current_info()
                return self.send(dict(version=version(p.readfiles()),preview=prev['id'] if prev else None,network=network(remote)))
        if a.startswith('version/'):return self.send(entry(p.snapshot_id(a.split('/')[-1])))
        if a=='pdf':
            with p.write_lock:blob=(p.OUT/'main.pdf').read_bytes()
            return self.send(blob,'application/pdf',name=p.meta['title']+'.pdf' if args.get('save') else '')
        if a=='log':return self.send((p.OUT/'compile.log').read_bytes(),'text/plain; charset=utf-8')
        if a=='zip':return self.send(p.bundle(),'application/zip',name=p.meta['id']+'.zip')
        if a in ('page','image'):
            with render_lock:
                file=p.OUT/'main.pdf' if a=='page' else p.asset_path(args.get('file',''))
                img=raster(str(file),file.stat().st_mtime_ns,int(args.get('p','1')),max(250,min(2400,int(args.get('w','1200')))))
            return self.send(img,'image/png',cache=bool(args.get('v')))
        return self.send_error(404)
    def run_safe(self):
        try:self.answer()
        except (ConnectionAbortedError,ConnectionResetError,BrokenPipeError):pass
        except Conflict as e:self.send(dict(error=str(e)),status=409)
        except (ValueError,zipfile.BadZipFile) as e:self.send(dict(error=str(e)[:360]),status=400)
        except FileNotFoundError:self.send(dict(error='文件尚未生成或已移动。'),status=404)
        except Exception:
            with (ROOT/'server.log').open('a',encoding='utf8') as log:traceback.print_exc(file=log)
            self.send(dict(error='操作未完成，请检查文件和主机服务日志。'),status=400)
    do_GET=run_safe
    do_POST=run_safe
class LocalServer(ThreadingHTTPServer):
    allow_reuse_address=False
    request_queue_size=40
def main():
    global server,desk
    open_browser='--serve' not in sys.argv
    try:server=LocalServer((HOST,PORT),Handler)
    except OSError:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(URL+'api/ping',timeout=3) as r:
            if json.load(r).get('root')!=str(ROOT):raise RuntimeError('端口被其他程序占用。')
        if open_browser:webbrowser.open(URL)
        return
    ROOT.mkdir(exist_ok=True,parents=True)
    try:desk=personal.Desk(attach)
    except Exception:
        desk=None
        with (ROOT/'server.log').open('a',encoding='utf-8') as log:traceback.print_exc(file=log)
    library.load()
    INBOX.mkdir(exist_ok=True)
    for p in library.projects.values():attach(p)
    bridge.start(LocalServer,Handler)
    if open_browser:threading.Timer(.3,lambda:webbrowser.open(URL)).start()
    try:server.serve_forever()
    finally:
        bridge.shutdown();server.server_close()
        if desk:desk.close()
        for p in list(library.projects.values()):p.backup.stop()
if __name__=='__main__':main()
