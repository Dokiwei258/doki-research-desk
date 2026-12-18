"""Reproducible chart scripts. The server parses only the JSON line and uses its own renderer."""
import inspect,io,json,math,threading
from pathlib import Path
from common import atomic,digest,encoded,safe,render_lock

graphlock=threading.Lock()
PREFIX='# Doki chart v1'
FIELDS=('xlabel','ylabel','title','legend')
def draw(spec):
    import matplotlib
    matplotlib.use('Agg')
    from matplotlib.figure import Figure
    with matplotlib.rc_context({'font.family':['Arial','Microsoft YaHei'],'font.size':10,'pdf.fonttype':42,'text.parse_math':False,'axes.unicode_minus':False}):
        fig=Figure(figsize=(6,3.7),layout='constrained')
        ax=fig.subplots()
        x,y,kind=spec['x'],spec['y'],spec['kind']
        if kind=='line':
            ax.plot(x,y,color='#116e73',lw=1.6,marker='o' if len(x)<60 else None,ms=3.6,label=spec['legend'])
        elif kind=='scatter':
            ax.scatter(x,y,s=17,c='#116e73',alpha=.8,label=spec['legend'])
        else:
            ax.bar(range(len(x)),y,color='#116e73',width=.64,label=spec['legend'])
            ax.set_xticks(range(len(x)),x,rotation=35,ha='right')
        ax.spines[['right','top']].set_visible(False)
        ax.grid(axis='y',alpha=.22)
        ax.set_axisbelow(True)
        ax.set_xlabel(spec['xlabel'])
        ax.set_ylabel(spec['ylabel'])
        if spec['title']:ax.set_title(spec['title'])
        if spec['legend']:ax.legend()
        return fig

def script(spec,checksum):
    return (PREFIX+' '+checksum+'\n'+'spec = '+encoded(spec).decode()+'\n\n'+inspect.getsource(draw)+
            "\nif __name__ == '__main__':\n    from pathlib import Path\n    figure = draw(spec)\n    figure.savefig(Path(__file__).with_suffix('.redrawn.pdf'), metadata={'CreationDate': None})\n").encode('utf-8')

def parse(raw,checksum=None):
    if not raw.startswith(PREFIX.encode()):return
    try:
        header,line,_=raw.decode('utf-8-sig').split('\n',2)
        h=header.split()[-1]
        if checksum and h!=checksum:return
        s=json.loads(line.removeprefix('spec = '))
        if (not isinstance(s,dict) or s['kind'] not in ('line','bar','scatter') or
            not all(isinstance(s[k],str) and len(s[k])<=180 for k in FIELDS) or
            not all(isinstance(s[k],list) for k in ('x','y')) or not 0<len(s['x'])==len(s['y'])<=20000):return
        def number(n):return type(n) in (int,float) and math.isfinite(n)
        if not all(map(number,s['y'])):return
        if s['kind']=='bar':
            if len(s['x'])>80 or not all(isinstance(v,str) and len(v)<=48 for v in s['x']):return
        elif not all(map(number,s['x'])):return
        if not isinstance(s['source'],str) or len(s['source'])>195 or script(s,h)!=raw:return
        return s
    except (ValueError,OverflowError,KeyError,TypeError,RecursionError):return

def render(spec,word=False):
    with graphlock:
        fig=draw(spec)
        buf=io.BytesIO()
        try:fig.savefig(buf,format='pdf',metadata={'CreationDate':None})
        finally:fig.clear()
    return thumbnail(buf.getvalue(),scale=3.2) if word else buf.getvalue()

def thumbnail(raw,scale=None):
    from PIL import Image
    import pypdfium2 as pdfium
    if raw.startswith(b'%PDF-'):
        with render_lock:
            pdf=pdfium.PdfDocument(raw)
            try:
                page=pdf[0]
                try:
                    w,h=page.get_size()
                    if min(w,h)<=0:raise ValueError('无效的页面尺寸。')
                    bm=page.render(scale=scale or min(1800/w,1900/h,6))
                    try:pic=bm.to_pil().convert('RGB')
                    finally:bm.close()
                finally:page.close()
            finally:pdf.close()
    else:
        with Image.open(io.BytesIO(raw)) as src:
            if src.width*src.height>44000000:raise ValueError('图件过大。')
            src.thumbnail((1800,1900));pic=src.convert('RGB')
    buf=io.BytesIO();pic.save(buf,format='PNG')
    return buf.getvalue()

def write_new(path,raw):
    if path.exists():
        if path.read_bytes()!=raw:raise ValueError('目标文件名冲突，已保留原文件。')
    else:atomic(path,raw)

def code_name(filename):
    return '绘图代码/'+Path(filename).stem+'.py'

def save_chart(p,spec,raw,word):
    ext='png' if word else 'pdf'
    source=script(spec,digest(raw))
    # Separate identical-looking charts that originate from different tables.
    name='chart-'+digest(source)[:20]+'.'+ext
    folder=p.DATA if word else (p.PAPER/p.MAIN).parent/'figures'
    code=code_name(name)
    with p.write_lock:
        write_new(safe(p.DATA,code,{'.py'}),source)
        write_new(safe(folder,name,{'.png','.pdf'}),raw)
    return name,code
