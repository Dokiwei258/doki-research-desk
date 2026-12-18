"""Start a disposable server. No user project, account, cloud drive or WPS process needed."""
from pathlib import Path
import io,os,socket,subprocess,sys,tempfile,time,zipfile,shutil
import requests

BASE=Path(__file__).resolve().parents[1]

def smoke(tmp):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    env=dict(os.environ,PAPER_TEST_ROOT=str(tmp),PAPER_PORT=str(port))
    url='http://127.0.0.1:'+str(port)
    session=requests.Session()
    session.trust_env=False
    session.headers.update({'Origin':url,'X-Desk-Editor':'1'})
    def api(path,data=None):
        r=session.get(url+path,timeout=10) if data is None else session.post(url+path,json=data,timeout=115)
        if not r.ok:raise RuntimeError(path+' '+str(r.status_code)+' '+r.text[:300])
        return r.json()
    proc=subprocess.Popen([sys.executable,'-X','utf8','app/server.py','--serve'],cwd=BASE,env=env)
    own=False
    try:
        for _ in range(60):
            if proc.poll() is not None:raise RuntimeError('Startup failed')
            try:
                own=Path(api('/api/ping')['root']).resolve()==tmp.resolve()
                if own:break
            except requests.RequestException:time.sleep(.15)
        if not own:raise RuntimeError('Wrong server root')
        assert not api('/api/library')['items']
        assert 'terminalName' in session.get(url+'/',timeout=5).text
        api('/api/desk/identity',dict(rev=0,name='Demo Desk'))
        assert any(r.get('name')=='Demo Desk' for r in api('/api/desk/state')['rows'])
        paper=api('/api/create',dict(name='Example'))
        path='/p/'+paper['id']+'/api/'
        state=api(path+'state')
        if shutil.which('node'):
            subprocess.run([sys.executable,'-X','utf8','paperctl.py','list'],env=env,cwd=BASE,check=True,stdout=subprocess.DEVNULL)
            import json
            subprocess.run(['node','app/review_scan.cjs'],input=json.dumps(dict(files=state['files'],main=paper['main'],bib=paper['bib'])).encode(),cwd=BASE,check=True)
        if '--compile' in sys.argv:
            if '--allow-download' in sys.argv:api(path+'settings',dict(packages=True))
            result=api(path+'build',dict(version=state['version']))
            if not result.get('ok'):raise RuntimeError(str(result)[:600])
            assert session.get(url+path+'pdf',timeout=12).content.startswith(b'%PDF-')
            print('LaTeX compile OK')
        word=api('/api/word/create',dict(name='Example document'))
        data=session.get(url+'/p/'+word['id']+'/api/word/download',timeout=12).content
        with zipfile.ZipFile(io.BytesIO(data)) as doc:
            assert b'Example document' in doc.read('word/document.xml')
        print('Fresh startup, rename, LaTeX project and blank Word file OK')
    finally:
        if own:
            try:api('/api/stop',{})
            except Exception:pass
        try:proc.wait(timeout=12)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait()
        session.close()

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='desk-smoke-') as folder:smoke(Path(folder))
