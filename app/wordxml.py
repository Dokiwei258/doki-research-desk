"""Read a DOCX package without flattening it. Change only the selected OOXML nodes."""
from common import *
from lxml import etree as X
from difflib import SequenceMatcher
import copy,bisect,posixpath
W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
R='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
A='{http://schemas.openxmlformats.org/drawingml/2006/main}'
V='{urn:schemas-microsoft-com:vml}'
SPACE='{http://www.w3.org/XML/1998/namespace}space'
NS=W[1:-1]
DOC='word/document.xml'
REL='word/_rels/document.xml.rels'
def xml(b):
    if b'<!DOCTYPE' in b.replace(b'\x00',b'').upper():raise ValueError('不支持含自定义 DTD 的文档。')
    return X.fromstring(b,parser=X.XMLParser(resolve_entities=False,load_dtd=False,no_network=True,huge_tree=False))
def dump(x):return X.tostring(x,encoding='UTF-8',xml_declaration=True,standalone=True)
def get(x,k,default=''):
    e=x.find(W+k)
    return e.get(W+'val',default) if e is not None else default
def tag(x):return X.QName(x).localname if isinstance(x.tag,str) else ''
def word(x,t,**a):return X.SubElement(x,W+t,{W+k:str(v) for k,v in a.items()})
def val(x,s):x.text=s;x.set(SPACE,'preserve')
def plain(v,n=100000):
    if not isinstance(v,str) or len(v)>n or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]',v):raise ValueError('文字过长或含不支持的字符。')
    return v.replace('\r\n','\n').replace('\r','\n')
def runtext(r,t):
    for i,x in enumerate(re.split('([\t\n])',t)):
        if i%2:word(r,'br' if x=='\n' else 'tab')
        elif x or len(t)==0:val(word(r,'t'),x)
def readxml(blob):
    if len(blob)>100*1024**2:raise ValueError('Word 文件最大 100 MB。')
    try:
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            names=z.namelist()
            if len(names)>6500 or sum(x.file_size for x in z.infolist())>450*1024**2 or len(set(n.casefold() for n in names))!=len(names):raise ValueError('文档过大或包含重复的部件。')
            if DOC not in names or '[Content_Types].xml' not in names:raise ValueError('无法找到 Word 正文。请用 WPS 另存为标准 DOCX。')
            if z.getinfo(DOC).file_size>28*1024**2:raise ValueError('正文结构超过 28 MB，请拆分后导入。')
            for i in z.infolist():
                n=i.filename.lower()
                if i.flag_bits&1 or '\\' in n or ':' in n or n.startswith('/') or '..' in n.split('/'):raise ValueError('不支持加密文档或异常的内部路径。')
                if any(x in n for x in ('vbaproject','activex/','_xmlsignatures/')):raise ValueError('请用 WPS 另存不含宏、控件或数字签名的 DOCX 副本。')
                if n.endswith('.rels'):
                    for link in xml(z.read(i)):
                        if link.get('TargetMode','').lower()=='external' and not link.get('Type','').endswith('/hyperlink'):raise ValueError('存在外部模板或链接资源。请先在 WPS 中将资源嵌入文档。')
            if b'macroenabled' in z.read('[Content_Types].xml').lower():raise ValueError('请另存为无宏 DOCX。')
            if 'word/settings.xml' in names:
                settings=xml(z.read('word/settings.xml'))
                protection=settings.find(W+'documentProtection')
                if protection is not None and protection.get(W+'enforcement','').lower() in ('1','true','on'):raise ValueError('文档限制编辑，请先由作者在 WPS 处理。')
                if settings.find(W+'trackRevisions') is not None and get(settings,'trackRevisions','true') not in ('0','false','off'):raise ValueError('文档正开启修订模式。请在 WPS 关闭修订模式后导入副本，可保留已有修订。')
            raw=z.read(DOC)
            root=xml(raw)
            dynamic=re.compile(r'(?i)\b(?:DDEAUTO|DDE|INCLUDETEXT|INCLUDEPICTURE|LINK)\s+')
            for name in [DOC]+[k for k in names if re.fullmatch(r'word/(?:header\d*|footer\d*|footnotes|endnotes|comments)\.xml',k,re.I)]:
                doc=root if name==DOC else xml(z.read(name))
                fields=''.join(x.text or '' for x in doc.iter(W+'instrText'))
                if dynamic.search(fields) or any(dynamic.search(x.get(W+'instr','')) for x in doc.iter(W+'fldSimple')):raise ValueError('文档包含动态外部域，请先在 WPS 转换成静态内容。')
            if root.find(W+'body') is None:raise ValueError('暂不支持这种 Word 格式，请在 WPS 另存为普通 DOCX。')
            styles=xml(z.read('word/styles.xml')) if 'word/styles.xml' in names else X.Element('styles')
            rel=xml(z.read(REL)) if REL in names else X.Element('{http://schemas.openxmlformats.org/package/2006/relationships}Relationships')
            return root,styles,rel
    except (zipfile.BadZipFile,X.XMLSyntaxError,KeyError,RuntimeError):raise ValueError('文件损坏、加密或并非标准 DOCX，请用 WPS 另存后再试。')
def replace_text(nodes,old,new,p):
    if old==new:return
    if not nodes:
        runtext(word(p,'r'),new);return
    starts=[];parts=[];n=0
    for t in nodes:
        starts.append(n);parts.append(t.text or '');n+=len(parts[-1])
    if len(parts)==1:parts[0]=new
    else:
        # Offsets are relative to the unmodified runs. Apply edits backwards.
        for how,a,b,i,j in reversed(SequenceMatcher(None,old,new,autojunk=len(old)>500).get_opcodes()):
            if how=='equal':continue
            l=max(0,bisect.bisect_right(starts,a)-1)
            if a==b and a and a==starts[l]:l-=1
            r=max(l,bisect.bisect_right(starts,b-1)-1)
            parts[l]=parts[l][:a-starts[l]]+new[i:j]+parts[r][b-starts[r]:]
            for ix in range(l+1,r+1):parts[ix]=''
    for node,s in zip(nodes,parts):
        if s==(node.text or '') and '\n' not in s and '\t' not in s:continue
        if '\n' in s or '\t' in s:
            tmp=X.Element(W+'r');runtext(tmp,s)
            parent=node.getparent();idx=parent.index(node)
            for v in list(tmp):parent.insert(idx,v);idx+=1
            parent.remove(node)
        else:val(node,s)
def setprop(p,group,prop,name,first=False):
    g=p.find(W+group)
    if g is None:g=X.Element(W+group);p.insert(0,g)
    prev=g.find(W+prop)
    if prev is not None:g.remove(prev)
    if name is not None:
        el=X.Element(W+prop,{W+'val':str(name)})
        if first:g.insert(0,el)
        else:g.append(el)
def make_paragraph(txt,style=None):
    p=X.Element(W+'p')
    if style:setprop(p,'pPr','pStyle',style,True)
    runtext(word(p,'r'),txt)
    return p
class Package:
    def __init__(self,blob):
        self.blob=blob;self.root,self.styles,self.rel=readxml(blob)
        self.body=self.root.find(W+'body')
        self.links={}
        for r in self.rel:
            if r.get('Type','').endswith('/image') and r.get('TargetMode')!='External':
                path=posixpath.normpath(posixpath.join('word',r.get('Target',''))).lstrip('/')
                if path.startswith('word/media/'):self.links[r.get('Id')]=path
        self.style={};self.levels={};self.roles={}
        for st in self.styles.findall(W+'style'):
            if st.get(W+'type')!='paragraph':continue
            sid=st.get(W+'styleId','');name=get(st,'name',sid);self.style[sid]=name
            m=re.fullmatch(r'(?:heading|标题)\s*([1-9])',name,re.I)
            if m:self.levels[sid]=int(m[1]);self.roles['h'+m[1]]=sid
            if name.lower() in ('title','标题'):self.levels[sid]=0;self.roles['title']=sid
            if name.lower() in ('normal','正文'):self.roles['normal']=sid
        self.nodes={};self.records={};self.rows=[];self.extra={};self.depth=0
        for child in self.body:
            if child.tag==W+'p':self.rows.append(self.paragraph(child))
            elif child.tag==W+'tbl':
                rows=[]
                for tr in child.findall(W+'tr'):
                    row=[]
                    for cell in tr.findall(W+'tc'):
                        cp=cell.find(W+'tcPr')
                        span=get(cp,'gridSpan','1') if cp is not None else '1'
                        row.append(dict(span=min(60,int(span)) if span.isdigit() else 1,paras=[self.paragraph(p,True) for p in cell.findall(W+'p')],nested=cell.find(W+'tbl') is not None))
                    rows.append(row)
                self.rows.append(dict(kind='table',rows=rows))
            elif tag(child) not in ('sectPr','bookmarkStart','bookmarkEnd','proofErr'):
                self.rows.append(dict(kind='object',text=''.join(t.text or '' for t in child.iter(W+'t'))[:250] or '文档对象'))
        if len(self.nodes)>20000:raise ValueError('超过 2 万个段落，请分篇导入。')
    def paragraph(self,p,cell=False):
        idx=str(len(self.nodes));pp=p.find(W+'pPr');sid=get(pp,'pStyle') if pp is not None else ''
        lvl=self.levels.get(sid)
        if pp is not None and get(pp,'outlineLvl').isdigit() and int(get(pp,'outlineLvl'))<9:lvl=int(get(pp,'outlineLvl'))+1
        texts=[];bits=[];images=[];lock=bool(self.depth);special=False
        for item in p:
            if item.tag==W+'pPr':continue
            if item.tag!=W+'r' and tag(item) not in ('proofErr','bookmarkStart','bookmarkEnd','commentRangeStart','commentRangeEnd','permStart','permEnd'):lock=True
            if item.tag!=W+'r':special=True
            for x in item.iter():
                k=tag(x)
                if x.tag==W+'fldChar':
                    self.depth=max(0,self.depth+{'begin':1,'end':-1}.get(x.get(W+'fldCharType'),0));lock=True
                if x.tag==W+'t':texts.append(x);bits.append(x.text or '')
                if x.tag in (W+'br',W+'cr',W+'tab'):bits.append('\t' if k=='tab' else '\n')
                if x.tag==A+'blip' or x.tag==V+'imagedata':
                    rid=x.get(R+'embed') or x.get(R+'id')
                    if rid in self.links and rid not in images:images.append(rid)
                if x.getparent() is item and item.tag==W+'r' and k not in ('rPr','t'):
                    if (x.tag==W+'br' and x.get(W+'type','textWrapping')=='textWrapping') or x.tag in (W+'tab',W+'cr',W+'lastRenderedPageBreak'):special=True
                    else:lock=True
        if pp is not None and pp.find(W+'sectPr') is not None:special=True
        rec=dict(kind='p',id=idx,text=''.join(bits),style=self.style.get(sid,sid),level=lvl,cell=cell,locked=lock,images=images,
                 align=get(pp,'jc','left') if pp is not None else 'left',simple=not special and not lock)
        if rec['simple']:
            runs=[]
            for run in p.findall(W+'r'):
                rp=run.find(W+'rPr')
                flags=''.join(t for t in ('b','i','u') if rp is not None and rp.find(W+t) is not None and get(rp,t,'1') not in ('0','off','false','none'))
                runs.append([''.join(t.text or '' for t in run.findall(W+'t')),flags])
            if any(flags for _,flags in runs):rec['runs']=runs
        self.nodes[idx]=(p,texts);self.records[idx]=rec
        return rec
    def edit(self,edits):
        if not isinstance(edits,dict):raise ValueError('编辑内容无效。')
        for idx,s in edits.items():
            if idx not in self.nodes:raise Conflict('段落已改变，请重新载入。')
            r=self.records[idx];p,ts=self.nodes[idx]
            s=plain(s)
            if r['locked']:raise ValueError('含复杂对象的段落请用本机 WPS 编辑。')
            if s==r['text']:continue
            if not r['simple']:
                ts=[]
                for run in p.findall(W+'r'):
                    for token in list(run):
                        if token.tag==W+'t':ts.append(token)
                        if token.tag in (W+'tab',W+'br',W+'cr'):
                            t=X.Element(W+'t');t.text='\t' if token.tag==W+'tab' else '\n';run.replace(token,t);ts.append(t)
            replace_text(ts,r['text'],s,p)
    def apply(self,op,image=None):
        idx=str(op.get('id',''));k=op.get('kind')
        if idx not in self.nodes:raise ValueError('请先选择目标段落。')
        p,ts=self.nodes[idx];rec=self.records[idx]
        if k in ('align','style','remove','format') and rec['locked']:raise ValueError('此段含受保护的对象，请使用 WPS。')
        if k=='align':
            align=op['value']
            if align not in ('left','center','right','both'):raise ValueError('对齐方式无效。')
            setprop(p,'pPr','jc',align)
        elif k=='style':
            role=op['value']
            if role not in self.roles and role!='normal':raise ValueError('模板里没有该样式。')
            setprop(p,'pPr','pStyle',self.roles.get(role),True)
        elif k=='format':
            if not rec['simple']:raise ValueError('含书签或换行的段落请用 WPS 调整字符格式。')
            prop=op['prop'];a=int(op['a']);b=int(op['b'])
            if prop not in ('b','i','u','plain') or not 0<=a<b<=len(rec['text']):raise ValueError('请选择需要调整格式的文字。')
            off=0
            for r in list(p.findall(W+'r')):
                txt=''.join(n.text or '' for n in r.findall(W+'t'))
                l=max(0,a-off);h=min(len(txt),b-off);off+=len(txt)
                if h<=l:continue
                for chunk,on in [(txt[:l],False),(txt[l:h],True),(txt[h:],False)]:
                    if not chunk:continue
                    part=copy.deepcopy(r)
                    for el in part.findall(W+'t'):part.remove(el)
                    if on and prop=='plain':
                        for f in ('b','i','u'):setprop(part,'rPr',f,'none' if f=='u' else '0')
                    elif on:setprop(part,'rPr',prop,('single' if prop=='u' else '1') if op.get('on') else ('none' if prop=='u' else '0'))
                    runtext(part,chunk);r.addprevious(part)
                p.remove(r)
        elif k=='split':
            if not rec['simple'] or rec['cell']:raise ValueError('此处请用段落按钮添加。')
            a=int(op['a']);b=int(op['b']);txt=rec['text']
            if not 0<=a<=b<=len(txt):raise ValueError('光标位置已变，请重试。')
            q=copy.deepcopy(p)
            for key in list(q.attrib):
                if X.QName(key).localname in ('paraId','textId'):del q.attrib[key]
            replace_text(ts,txt,txt[:a],p)
            replace_text(list(q.iter(W+'t')),txt,txt[b:],q)
            if rec['level'] is not None and b==len(txt):q=make_paragraph('',self.roles.get('normal'))
            p.addnext(q)
        elif k=='remove':
            if not rec['simple'] or rec['cell'] or sum(not v['cell'] for v in self.records.values())<2:raise ValueError('表格、特殊段或唯一段落不能直接删除。')
            p.getparent().remove(p)
        elif k in ('insert','table','image'):
            if rec['cell']:p=next(x for x in p.iterancestors() if x.tag==W+'tbl')
            if k=='insert':
                words=plain(op.get('text',''))
                if words.count('\n')>300:raise ValueError('一次最多插入 300 段。')
                for line in words.split('\n'):
                    q=make_paragraph(line,self.roles.get(op.get('style','normal')));p.addnext(q);p=q
            elif k=='table':
                matrix=op['rows']
                if not isinstance(matrix,list) or not 1<=len(matrix)<=150 or not all(isinstance(row,list) and 1<=len(row)<=24 for row in matrix):raise ValueError('表格限 150 行、24 列。')
                table=X.Element(W+'tbl');props=word(table,'tblPr');word(props,'tblW',w=5000,type='pct')
                sides=word(props,'tblBorders')
                for side in ('top','left','right','bottom','insideH','insideV'):word(sides,side,val='single',sz=5,color='B6C7CB')
                grid=word(table,'tblGrid');cols=max(map(len,matrix))
                for j in range(cols):word(grid,'gridCol',w=8800//cols)
                for i,row in enumerate(matrix):
                    tr=word(table,'tr')
                    if not i:word(word(tr,'trPr'),'tblHeader')
                    for v in row+['']*(cols-len(row)):
                        tc=word(tr,'tc');prop=word(tc,'tcPr');word(prop,'tcW',w=5000//cols,type='pct')
                        if not i:word(prop,'shd',fill='E4F0F3')
                        tc.append(make_paragraph(plain(v,2000)))
                p.addnext(table);table.addnext(make_paragraph(''))
            else:self.image(p,image,plain(op.get('caption',''),600))
        else:raise ValueError('未知的编辑操作。')

    def image(self,p,raw,caption):
        from PIL import Image,ImageOps
        with Image.open(io.BytesIO(raw)) as im:
            if im.width*im.height>42000000:raise ValueError('请缩小图片。')
            pic=ImageOps.exif_transpose(im).convert('RGBA')
            out=io.BytesIO();pic.save(out,format='PNG');png=out.getvalue()
            width=min(5080000,round(pic.width*9525),round(7000000*pic.width/pic.height));height=round(width*pic.height/pic.width)
        suffix=uuid.uuid4().hex[:16];relid='rIdPaper'+suffix;fn='media/paper-'+suffix+'.png'
        n=max([0]+[int(x.get('id','0')) for x in self.root.iter() if tag(x)=='docPr' and str(x.get('id','')).isdigit()])+1
        X.SubElement(self.rel,'{http://schemas.openxmlformats.org/package/2006/relationships}Relationship',Id=relid,Type=R[1:-1]+'/image',Target=fn)
        with zipfile.ZipFile(io.BytesIO(self.blob)) as z:types=xml(z.read('[Content_Types].xml'))
        if not any(x.get('Extension','').lower()=='png' for x in types):
            types.insert(0,X.Element('{http://schemas.openxmlformats.org/package/2006/content-types}Default',Extension='png',ContentType='image/png'))
        self.extra.update({REL:dump(self.rel),'word/'+fn:png,'[Content_Types].xml':dump(types)})
        q=xml(f'''<w:p xmlns:w="{NS}" xmlns:r="{R[1:-1]}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="{A[1:-1]}" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
        <w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline><wp:extent cx="{width}" cy="{height}"/><wp:docPr id="{n}" name="Picture {n}"/>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{n}" name="image.png"/><pic:cNvPicPr/></pic:nvPicPr>
        <pic:blipFill><a:blip r:embed="{relid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{width}" cy="{height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
        </pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'''.encode())
        p.addnext(q)
        if caption:
            c=make_paragraph(caption);setprop(c,'pPr','jc','center');q.addnext(c)
    def result(self):
        f=io.BytesIO()
        changed={DOC:dump(self.root),**self.extra}
        with zipfile.ZipFile(io.BytesIO(self.blob)) as a,zipfile.ZipFile(f,'w',zipfile.ZIP_DEFLATED,compresslevel=4) as b:
            for k in a.namelist():
                if k not in changed:b.writestr(k,a.read(k))
            for k,v in changed.items():b.writestr(k,v)
        return f.getvalue()
