"""Tailscale Serve private, lifecycle-bound proxy. Never edit Funnel or global serve configuration."""
import os, json, subprocess, urllib.request, threading, time, urllib.parse
from pathlib import Path
CONFIG=Path(__file__).with_name('remote.json')
CLI=Path(os.environ.get('ProgramFiles',r'C:\Program Files'))/'Tailscale'/'tailscale.exe'
FLAGS=getattr(subprocess,'CREATE_NO_WINDOW',0)
class Bridge:
    def __init__(self,port):
        self.port=port
        self.privateport=port+2
        self.child=self.proxy=None
        self.closed=threading.Event()
        self.wake=threading.Event()
        self.guard=threading.RLock()
        try:self.cfg=json.loads(CONFIG.read_text('utf-8-sig'))
        except Exception:self.cfg={}
        self.login=''
        self.host=self.cfg.get('host','')+':'+str(port)
        self.origin='http://'+self.host
        self.url=self.origin+'/'
        self.enabled=bool(self.cfg.get('enabled')) and self.port==8740
        self.online=False
        self.msg='正在连接 Tailscale' if self.enabled else '远程入口已关闭'
    def allowed(self,headers):
        names=headers.get_all('Tailscale-User-Login',[])
        return (self.enabled and self.login and len(names)==1 and
                urllib.parse.unquote(names[0]).casefold()==self.login.casefold() and
                headers.get('Host')==self.host and headers.get('Origin',self.origin)==self.origin)
    def info(self,remote=False):
        return dict(enabled=self.enabled,online=bool(self.online and self.child and self.child.poll() is None),
                    url=self.url if self.cfg.get('host') else '',message=self.msg,remote=remote)
    def set_enabled(self,on):
        with self.guard:
            if on and not self.cfg.get('owner'):
                try:
                    data=json.loads(subprocess.check_output([str(CLI),'status','--json'],stdin=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL,timeout=6,creationflags=FLAGS))
                    me=data['Self']
                    host=me['DNSName'].rstrip('.')
                    owner=str(me['UserID'])
                    if not host or data['BackendState']!='Running' or not me.get('Online') or not data['User'][owner]['LoginName']:
                        raise ValueError()
                except (OSError,ValueError,KeyError,subprocess.SubprocessError):
                    raise ValueError('请在主机安装并登录 Tailscale，确认设备在线并启用 MagicDNS。')
                self.cfg={'owner':owner,'host':host}
                self.host=host+':'+str(self.port)
                self.origin='http://'+self.host
                self.url=self.origin+'/'
            cfg={**self.cfg,'enabled':bool(on)}
            temp=CONFIG.with_suffix('.tmp')
            temp.write_text(json.dumps(cfg,indent=2),'utf8')
            os.replace(temp,CONFIG)
            self.cfg=cfg
            self.enabled=bool(on)
            if not on:
                self.halt()
                self.msg='远程入口已关闭'
            else:self.msg='正在连接 Tailscale'
            self.wake.set()
        return self.info()
    def halt(self):
        self.login=''
        self.online=False
        if self.child and self.child.poll() is None:
            try:self.child.terminate();self.child.wait(timeout=3)
            except OSError:pass
        self.child=None
        if self.proxy:
            self.proxy.shutdown()
            self.proxy.server_close()
            self.proxy=None
    def refresh(self,cls,handler):
        try:
            data=json.loads(subprocess.check_output([str(CLI),'status','--json'],stdin=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL,timeout=6,creationflags=FLAGS))
            me=data['Self']
            if not me.get('Online') or data['BackendState']!='Running':raise RuntimeError()
            user=str(me['UserID'])
            if user!=self.cfg['owner'] or me['DNSName'].rstrip('.')!=self.cfg['host']:
                self.halt();self.msg='Tailscale 账号或设备名已变化，远程访问已暂停';return
            login=data['User'][user]['LoginName']
            if not login:raise RuntimeError()
            if self.child and self.child.poll() is None and self.online and login==self.login:return
            self.halt()
            self.login=login
            self.proxy=cls(('127.0.0.1',self.privateport),handler)
            self.proxy.private=True
            threading.Thread(target=self.proxy.serve_forever,daemon=True).start()
            self.child=subprocess.Popen([str(CLI),'serve','--http='+str(self.port),'http://127.0.0.1:'+str(self.privateport)],
                               stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=FLAGS)
            for i in range(10):
                if self.closed.wait(.35) or self.child.poll() is not None:break
                try:
                    op=urllib.request.build_opener(urllib.request.ProxyHandler({}))
                    with op.open(self.url+'api/ping',timeout=1.6) as r:
                        if json.load(r).get('app')=='PaperLibrary':
                            self.online=True;self.msg='Tailscale 已连接';return
                except Exception:pass
            self.halt();self.msg='专网入口暂时不可用，稍后自动重试'
        except Exception:
            self.halt();self.msg='请检查主机的 Tailscale 登录与网络状态'
    def start(self,cls,handler):
        def run():
            while not self.closed.is_set():
                with self.guard:
                    if self.enabled and not self.closed.is_set():self.refresh(cls,handler)
                self.wake.wait(22 if self.online else 12)
                self.wake.clear()
        threading.Thread(target=run,daemon=True).start()
    def shutdown(self):
        self.closed.set()
        self.wake.set()
        with self.guard:self.halt()
