"""A local, project-specific queue. Addresses come only from a host-curated hash map."""
from common import ROOT,PLOT_SCRIPTS,safe,jsonfile,digest,Conflict
from plot_recipe import write_new
from personal import activity

def lookup(p,raw):
    folder=ROOT/'绘图脚本待导入'/p.HOME.name
    manifest=folder/'index.json'
    if not manifest.is_file() or manifest.resolve()!=manifest.absolute() or manifest.stat().st_size>512000:return
    try:
        row=jsonfile(manifest).get(digest(raw))
        if not row:return
        path=safe(folder,row['name'],PLOT_SCRIPTS)
        if path.parent!=folder or path.resolve()!=path.absolute() or path.stat().st_size>3*1024**2:return
        code=path.read_bytes()
        h=digest(code)
        if h!=row['hash']:return
        name='绘图代码/'+h[:12]+'/'+path.name
        target=safe(p.DATA,name,PLOT_SCRIPTS)
        if target.resolve()!=target.absolute():return
        ready=target.is_file() and target.stat().st_size==len(code) and digest(target.read_bytes())==h
        return dict(name=name,hash=h,scope=row.get('scope',''),ready=ready),code
    except (ValueError,KeyError,AttributeError,TypeError,OSError):return

def accept(p,raw,checksum):
    with p.write_lock:
        pair=lookup(p,raw)
        if not pair or pair[0]['hash']!=checksum:raise Conflict('候选脚本已改变，请重新打开图件。')
        info,code=pair
        write_new(safe(p.DATA,info['name'],PLOT_SCRIPTS),code)
        activity.emit(p.HOME.name,'导入绘图源码')
        return dict(name=info['name'])
