from pathlib import Path
from datetime import datetime
import sys,io,hashlib,os,json,gzip,tempfile,threading,re,zipfile,shutil,time,subprocess,uuid,urllib.parse,urllib.request,stat
APP=Path(__file__).resolve().parent
ROOT=Path(os.environ.get('PAPER_TEST_ROOT',APP.parent/'workspace')).resolve()
PROJECTS=ROOT/'projects'
RUNTIME=APP.parent/'runtime'
PORT=int(os.environ.get('PAPER_PORT','8740'))
TEST=bool(os.environ.get('PAPER_TEST_ROOT'))
if TEST and PORT==8740:raise ValueError('test port required')
HOST='127.0.0.1'
ORIGIN=f'http://{HOST}:{PORT}'
URL=ORIGIN+'/'
TEX={'.tex','.bib','.cls','.sty','.bst','.bbl','.cfg','.clo','.def','.ltx','.tikz','.pgf','.bbx','.cbx','.lbx','.ist','.dtx','.ins','.fd','.ldf','.texi','.txt','.md','.csv','.tsv','.dat','.json','.xml','.yaml','.yml','.toml','.map','.enc','.xmpdata','.gls','.acr','.ind','.loa'}
EDIT={'.tex','.bib','.cls','.sty','.bst','.bbl','.ltx','.tikz','.pgf','.txt','.md'}
ASSETS={'.pdf','.jpg','.jpeg','.png','.svg','.eps','.bmp','.webp','.gif','.otf','.ttf','.pfb','.tfm','.vf','.woff','.icc','.ps','.mps','.tif','.tiff'}
PLOT_SCRIPTS={'.py','.m','.r'}
DATA=PLOT_SCRIPTS|{'.ipynb','.csv','.tsv','.xls','.xlsx','.txt','.json','.jsonl','.dat','.mat','.nc','.parquet','.feather','.npy','.npz','.h5','.hdf5','.ods','.md','.zip','.xml','.geojson','.vtk','.vtu','.plt','.pdf','.png','.jpg','.jpeg','.svg','.tif','.tiff','.eps','.docx','.pptx'}
HIDE=getattr(subprocess,'CREATE_NO_WINDOW',0)
render_lock=threading.RLock()
compile_slots=threading.Semaphore(2)
def stamp():return datetime.now().strftime('%Y-%m-%d %H:%M:%S')
def encoded(x):return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode('utf8')
def digest(data):return hashlib.sha256(data).hexdigest()
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def version(files):return digest(encoded(files))
def atomic(path,blob):
    if isinstance(blob,str):blob=blob.encode('utf8')
    path.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False,prefix='.tmp-',suffix='.tmp') as f:
        tmp=Path(f.name)
        f.write(blob);f.flush();os.fsync(f.fileno())
    try:os.replace(tmp,path)
    finally:tmp.unlink(missing_ok=True)
def jsonfile(p):return json.loads(p.read_text('utf-8-sig'))
def safe_name(n):
    if not isinstance(n,str) or len(n)>195 or any(not k or k[-1] in '. ' or k.startswith('.') or re.search(r'[<>:"\\|?*\x00-\x1f]',k) or Path(k).is_reserved() for k in n.split('/')):raise ValueError('文件名含隐藏、保留或无效路径。')
    return n
def safe(base,name,suffixes=None):
    path=base/safe_name(name)
    if not path.resolve().is_relative_to(base.resolve()) or (suffixes is not None and path.suffix.lower() not in suffixes):raise ValueError('不支持的文件类型或路径。')
    return path
def walk(base,allow):
    if not base.exists() or base.resolve()!=base.absolute():return
    for p in sorted(base.rglob('*')):
        if p.suffix.lower() in allow and p.is_file() and p.resolve()==p.absolute() and not any(x.startswith('.') for x in p.relative_to(base).parts):
            yield p
class Conflict(Exception):pass
def check_version(body,files):
    if body.get('version')!=version(files):raise Conflict('主机的稿件已更新。请先导出本页草稿，再对照新稿合并。')
def entry(path):return json.loads(gzip.decompress(path.read_bytes()))
def title(s):
    s=' '.join(str(s or '').split())
    if not 1<=len(s)<=180:raise ValueError('请输入 1–180 字的论文名称。')
    return s
def unpack(blob,paper,main,plot_data=None):
    try:z=zipfile.ZipFile(io.BytesIO(blob))
    except zipfile.BadZipFile:raise ValueError('无法打开 ZIP，请检查压缩包。')
    with z:
        if len(z.infolist())>3200 or sum(i.file_size for i in z.infolist())>420*1024**2:raise ValueError('ZIP 解压后限 420 MB、3200 项。')
        names={};ignored=[]
        for info in z.infolist():
            n=info.filename
            if info.is_dir() or n.startswith('__MACOSX/') or '/.' in n and not '/..' in n or n.startswith('./.') or n=='.DS_Store':continue
            if n.startswith('./'):n=n[2:]
            if n.startswith('.') and not n.startswith('..'):continue
            safe_name(n)
            if info.flag_bits&1 or stat.S_ISLNK(info.external_attr>>16):raise ValueError('不能导入加密文件或链接。')
            if plot_data is not None and Path(n).suffix.lower() in PLOT_SCRIPTS:
                dest=safe(plot_data,'绘图代码/ZIP/'+n,PLOT_SCRIPTS)
                if dest.exists():raise ValueError('ZIP 包内含重名的绘图脚本。')
                atomic(dest,z.read(info))
                continue
            if Path(n).suffix.lower() not in TEX|ASSETS:ignored.append(n);continue
            if n.casefold() in names:raise ValueError('ZIP 内有重复文件名。')
            names[n.casefold()]=(n,info)
        items=list(names.values())
        if not items:raise ValueError('没有找到 LaTeX 工程文件。')
        prefix=''
        while all('/' in n for n,_ in items) and len({n.split('/')[0] for n,_ in items})==1:
            prefix+=items[0][0].split('/')[0]+'/'
            items=[(n.split('/',1)[1],v) for n,v in items]
        sources=[];tex=[]
        for n,v in items:
            file=safe(paper,n,TEX|ASSETS);file.parent.mkdir(exist_ok=True,parents=True)
            if file.suffix.lower() in EDIT:
                if v.file_size>3000000:raise ValueError('单份源码超过 3 MB。')
                data=z.read(v)
                try:s=data.decode('utf-8-sig')
                except UnicodeDecodeError:
                    try:s=data.decode('gb18030')
                    except UnicodeDecodeError:raise ValueError(n+' 请先转为 UTF-8 编码。')
                if '\x00' in s:raise ValueError(n+' 不是纯文本。')
                if file.suffix.lower()=='.tex':
                    tex.append(n)
                    if re.search(r'(?m)^\s*\\document(?:class|style)\b',s):sources.append(n)
                file.write_bytes(s.replace('\r\n','\n').encode('utf8'))
            else:
                with z.open(v) as src,file.open('wb') as dest:shutil.copyfileobj(src,dest)
        if not tex:raise ValueError('压缩包内没有 .tex 文件。')
        if main.startswith(prefix):main=main[len(prefix):]
        if main and main not in tex:raise ValueError('未找到指定主文件。可选 '+', '.join(tex[:8]))
        pool=sources or tex
        if not main and 'main.tex' not in pool and len(pool)>1:raise ValueError('发现多个主文件，请填写其中一个路径后再次导入。'+', '.join(pool[:12]))
        return main or ('main.tex' if 'main.tex' in pool else pool[0]),ignored
def blank(zh):
    return (r"""\documentclass[11pt]{article}
\usepackage[a4paper,margin=25mm]{geometry}
\usepackage{graphicx,amsmath,booktabs}
"""+(r"""\usepackage{fontspec}
\setmainfont[BoldFont={SimHei}]{SimSun}
\setsansfont{Microsoft YaHei}
\XeTeXlinebreaklocale "zh"
\XeTeXlinebreakskip=0pt plus 1pt
""" if zh else '')+r"""\title{"""+('未命名论文' if zh else 'Untitled paper')+r"""}
\author{}
\date{}
\begin{document}
\maketitle

\begin{abstract}

\end{abstract}

\section{"""+('引言' if zh else 'Introduction')+r"""}

\end{document}
""")
