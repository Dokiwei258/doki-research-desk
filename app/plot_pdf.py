"""Edit a single PDF figure in memory. No raster painting or untrusted code."""
import math, os, threading
from pathlib import Path
from collections import Counter
from functools import lru_cache

_lock=threading.Lock()

def _lib():
    import pymupdf
    return pymupdf

def _spans(page):
    lines=page.get_text('rawdict',flags=0)['blocks']
    for block in lines:
        for line in block.get('lines',[]):
            dx,dy=line['dir']
            rotation=round(math.degrees(math.atan2(-dy,dx)))%360
            for i,s in enumerate(line['spans']):
                s['followed']=i<len(line['spans'])-1
                s['preceded']=i>0
                yield s,rotation

def _labels(page):
    result={}
    for s,rotation in _spans(page):
        txt=''.join(c['c'] for c in s['chars']).strip()
        if (rotation%90 or not (1<=len(txt)<=180) or not any(c.isalpha() for c in txt)
            or '\ufffd' in txt or not 3<=s['size']<=160 or any(t in s['font'].lower() for t in ('symbol','math','cmmi'))
            or ('stix' in s['font'].lower() and (len(txt)<5 or 'italic' in s['font'].lower()))):
            continue
        if len(result)>=220:raise ValueError('单图文字过多，请使用绘图脚本。')
        i=len(result)+1
        result[i]=(dict(id=i,text=txt,where=('竖排' if rotation%180 else '横排')+' · '+str(i),
                        box=[round(v/(page.rect.width if j%2==0 else page.rect.height),5) for j,v in enumerate(s['bbox'])]),s,rotation)
    return result

@lru_cache(maxsize=12)
def _font(name,flags):
    pdf=_lib()
    serif='times' in name.lower() or 'stix' in name.lower() or bool(flags&4)
    family='times' if serif else 'arial'
    variant={0:'',2:'i',16:'bd',18:'bi'}[flags&18]
    path=Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts'/(family+variant+'.ttf')
    if path.exists():return ('Doki'+family+variant,str(path),pdf.Font(fontfile=str(path)))
    return ('helv',None,pdf.Font('helv'))

@lru_cache(maxsize=1)
def _chinese():
    pdf=_lib()
    for family in ('Deng','simhei','simfang'):
        path=Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts'/(family+'.ttf')
        if path.exists():return ('Doki'+family,str(path),pdf.Font(fontfile=str(path)))
    raise ValueError('主机缺少可嵌入的中文字体，请使用绘图代码。')

def _glyphs(page):
    return Counter((c['c'],*(round(z,1) for z in c['origin'])) for s,r in _spans(page)
                   for c in s['chars'] if not c['c'].isspace())

def _replace(doc,page,labels,edits):
    pdf=_lib()
    before=_glyphs(page)
    draw=[];warnings=[]
    for i,t in edits.items():
        info,s,angle=labels[i]
        chars=[c for c in s['chars'] if c['c'].strip()]
        if not chars:raise ValueError('无法定位这段文字。')
        for c in chars:
            key=c['c'],*(round(z,1) for z in c['origin'])
            before[key]-=1
            r=pdf.Rect(c['bbox'])
            mid=(r.tl+r.br)*.5
            page.add_redact_annot(pdf.Rect(mid.x-.04,mid.y-.04,mid.x+.04,mid.y+.04),fill=False,cross_out=False)
        name,file,font=_font(s['font'],s['flags'])
        if any(not font.has_glyph(ord(ch)) for ch in t):
            name,file,font=_chinese()
            if any(not font.has_glyph(ord(ch)) for ch in t):
                raise ValueError(f'第 {i} 处有字体无法显示的字符，请使用绘图源码修改。')
            warnings.append(f'第 {i} 处使用中文字体，请检查排版。')
        if file:
            original=name;idx=1
            resources={row[4] for row in page.get_fonts()}
            while name in resources:
                name=original+str(idx);idx+=1
        orig=pdf.Point(chars[0]['origin'])
        end=pdf.Rect(chars[-1]['bbox'])
        vec={0:(1,0),90:(0,-1),180:(-1,0),270:(0,1)}[angle]
        length={0:end.x1-orig.x,90:orig.y-end.y0,180:orig.x-end.x0,270:end.y1-orig.y}[angle]
        size=s['size']
        ratio=min(1.,length/max(.1,font.text_length(t,fontsize=size)))
        if ratio<.56:raise ValueError(f'第 {i} 处新文字太长，会挤占邻近标记。请缩短或改用绘图代码。')
        if ratio<.96:warnings.append(f'第 {i} 处字号缩至 {ratio:.0%}，请检查可读性。')
        size*=ratio
        align=1. if s['followed'] and not s['preceded'] else 0. if s['preceded'] else .5
        offset=(length-font.text_length(t,fontsize=size))*align
        point=orig+pdf.Point(*vec)*offset
        draw.append(dict(point=point,text=t,fontsize=size,fontname=name,fontfile=file,
                         rotate=angle,color=pdf.sRGB_to_pdf(s['color'])))
    page.apply_redactions(images=0,graphics=0,text=0)
    if _glyphs(page)!=before:
        raise ValueError('邻近文字重叠，无法独立移除。请改用绘图代码。')
    for args in draw:
        if page.insert_text(**args)!=1:raise ValueError('文字超出图件边界，请缩短。')
    doc.subset_fonts()
    blob=doc.tobytes(garbage=4,deflate=True)
    with pdf.open(stream=blob,filetype='pdf') as checked:
        chars=_glyphs(checked[0])
        expected=Counter(c for t in edits.values() for c in t if not c.isspace())
        got=Counter()
        for (c,*_),n in (chars-before).items():got[c]+=n
        if expected!=got or before-chars:raise ValueError('新字形未完整写入，请检查字符、边界或使用绘图源码。')
    return blob,warnings

def process(raw,edits=None):
    with _lock:
        pdf=_lib()
        with pdf.open(stream=raw,filetype='pdf') as doc:
            if doc.needs_pass or len(doc)!=1:raise ValueError('仅支持未加密的单页 PDF 图件。')
            page=doc[0]
            if page.rotation or max(page.rect.width,page.rect.height)>5000:
                raise ValueError('图件有整页旋转或尺寸过大，请使用绘图代码。')
            labels=_labels(page)
            if edits is None:return [info for info,_,_ in labels.values()]
            if next(page.annots(types=[pdf.PDF_ANNOT_REDACT]),None):
                raise ValueError('原图含待处理的密文标记，请先检查图件。')
            return _replace(doc,page,labels,edits)
