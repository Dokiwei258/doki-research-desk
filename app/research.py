from common import *
import csv,itertools,math
tables={'.csv','.tsv','.txt','.xlsx','.json','.dat'}
import plot_recipe
def dataset(p,name):
    f=safe(p.DATA,name,DATA)
    if not f.is_file() or f.resolve()!=f.absolute():raise ValueError('请重新选择数据文件。')
    return f
def listing(p):
    return dict(folder=str(p.DATA),files=[dict(name=f.relative_to(p.DATA).as_posix(),size=f.stat().st_size,when=datetime.fromtimestamp(f.stat().st_mtime).strftime('%Y-%m-%d %H:%M:%S'),script=f.suffix.lower() in PLOT_SCRIPTS,readable=f.suffix.lower() in tables) for f in walk(p.DATA,DATA)])
def put(p,name,data):
    with p.write_lock:
        f=safe(p.DATA,name,DATA)
        if f.exists():raise ValueError('已有同名文件，请先改名。')
        if not data:raise ValueError('文件是空的。')
        atomic(f,data)
    from personal import activity
    activity.emit(p.HOME.name,'上传数据')
    return listing(p)
def read(p,name,limit=10):
    f=dataset(p,name)
    ext=f.suffix.lower()
    if ext not in tables:raise ValueError('请使用 CSV、TSV、JSON、XLSX、DAT 或 TXT。')
    if f.stat().st_size>40*1024**2:raise ValueError('大于 40 MB 的文件请先拆分，再进行在线预览。')
    def clean(rows):return [[str(c if c is not None else '')[:500] for c in itertools.islice(r,70)] for r in itertools.islice(rows,limit+1)]
    if ext=='.xlsx':
        import openpyxl
        with zipfile.ZipFile(f) as z:
            if sum(i.file_size for i in z.infolist())>160*1024**2:raise ValueError('工作表解压后过大，请另存 CSV。')
        book=openpyxl.load_workbook(f,read_only=True,data_only=True,keep_links=False)
        try:records=clean(book.worksheets[0].values)
        finally:book.close()
    else:
        try:txt=f.read_text('utf-8-sig')
        except UnicodeDecodeError:txt=f.read_text('gb18030',errors='replace')
        if ext=='.json':
            j=json.loads(txt)
            if not isinstance(j,list) or not j or not isinstance(j[0],dict):raise ValueError('JSON 预览需要一组具有相同字段的记录。')
            keys=list(j[0])[:70];records=[keys]+clean(([r.get(k) for k in keys] for r in j[:limit]))
        else:
            sep='\t' if ext=='.tsv' else max([',','\t',';','|'],key=lambda d:txt[:2048].count(d))
            if ext in ('.txt','.dat') and not any(d in txt[:2048] for d in (',','\t',';','|')):
                records=clean(line.split() for line in io.StringIO(txt) if line.strip())
            else:records=clean(csv.reader(io.StringIO(txt),delimiter=sep))
    if not records:raise ValueError('没有可用行。')
    return dict(name=name,columns=records[0],rows=records[1:])
def escape(t):
    return ''.join({'\\':r'\textbackslash{}','~':r'\textasciitilde{}','^':r'\textasciicircum{}'}.get(c,'\\'+c if c in '%#{}&_$' else c) for c in t.replace('\n',' '))
def generate(p,b):
    name=b['name'];kind=b['kind'];ix=int(b.get('x',0));iy=int(b.get('y',1))
    f=dataset(p,name)
    docx=getattr(p,'kind',None)=='word'
    if docx and kind=='image':
        if f.suffix.lower() not in ('.png','.jpeg','.jpg'):raise ValueError('Word 插图支持 PNG 和 JPEG。')
        return dict(word=True,file=name,detail='将图片嵌入 Word 文档，数据目录保留原文件。')
    if kind=='image':
        if f.suffix.lower() not in ('.pdf','.jpg','.jpeg','.png') or f.stat().st_size>32*1024**2:raise ValueError('请使用 32 MB 内的单页 PDF、PNG 或 JPEG。')
        blob=f.read_bytes()
        saved=p.upload(blob,f.suffix.lower()[1:])
        if f.suffix.lower()=='.pdf':
            source=safe(p.DATA,plot_recipe.code_name(name),{'.py'})
            if source.is_file() and source.resolve()==source.absolute() and source.stat().st_size<=3*1024**2:
                raw=source.read_bytes()
                if plot_recipe.parse(raw,digest(blob)):
                    with p.write_lock:plot_recipe.write_new(safe(p.DATA,plot_recipe.code_name(saved['name']),{'.py'}),raw)
        rel='figures/original/'+saved['name']
        tex='\\begin{figure}[htbp]\n\\centering\n\\includegraphics[width=0.85\\linewidth]{'+rel+'}\n\\caption{'+escape(f.stem)+'}\n\\end{figure}'
        return dict(tex=tex,figure=rel,detail='已将图件副本保存到工程。原文件保留在数据目录。请确认已加载 graphicx。')
    if kind=='table':
        n=min(max(int(b.get('n',10)),1),100)
        data=read(p,name,n);h=data['columns'];rows=data['rows']
        if len(h)>15:raise ValueError('表格超过 15 列，请先精简。')
        if docx:return dict(word=True,rows=[h]+[(row+['']*len(h))[:len(h)] for row in rows],detail=f'可编辑的 Word 表格，共 {len(rows)} 行数据。')
        def line(r):return ' & '.join(escape(c) for c in (list(r)+['']*len(h))[:len(h)])+r' \\'
        tex='\\begin{table}[htbp]\n\\centering\n\\caption{'+escape(f.stem)+'}\n\\begin{tabular}{'+'l'*len(h)+'}\n\\hline\n'+line(h)+'\n\\hline\n'+'\n'.join(map(line,rows))+'\n\\hline\n\\end{tabular}\n\\end{table}'
        return dict(tex=tex,detail=f'表头和前 {len(rows)} 行 · 请核对表宽与表题')
    if kind not in ('line','scatter','bar'):raise ValueError('请选择图表样式。')
    src_hash=sha(f)
    data=read(p,name,20001)
    if src_hash!=sha(f):raise Conflict("绘图数据发生变化，请重试。")
    h=data['columns']
    if not 0<=ix<len(h) or not 0<=iy<len(h):raise ValueError('列号无效。')
    if len(data['rows'])>20000:raise ValueError('超出两万行，请先筛选。')
    x=[];y=[]
    for row in data['rows']:
        try:
            a=float(row[ix]) if kind!='bar' else row[ix][:48]
            c=float(row[iy])
            if math.isfinite(c) and (kind=='bar' or math.isfinite(a)):x.append(a);y.append(c)
        except (IndexError,ValueError):pass
    if not x:raise ValueError('选择的列没有可用的数值，请核对格式。')
    if kind=='bar' and len(x)>80:raise ValueError('柱状图最多显示 80 项。')
    spec=dict(source=name,source_sha256=src_hash,columns=[ix,iy],kind=kind,x=x,y=y,
              xlabel=h[ix][:120],ylabel=h[iy][:120],title='',legend='')
    blob=plot_recipe.render(spec,docx)
    chart,code=plot_recipe.save_chart(p,spec,blob,docx)
    detail=f'使用 {len(y)} 行，跳过 {len(data["rows"])-len(y)} 行。绘图代码已存入数据区 · {code}'
    if docx:return dict(word=True,file=chart,code=code,detail=detail)
    rel='figures/'+chart
    tex='\\begin{figure}[htbp]\n\\centering\n\\includegraphics[width=0.85\\linewidth]{'+rel+'}\n\\caption{'+escape(h[iy]+' vs. '+h[ix])+'}\n\\end{figure}'
    return dict(tex=tex,figure=rel,code=code,detail=detail+'。请确认已加载 graphicx。')
