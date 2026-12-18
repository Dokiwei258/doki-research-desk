"""Locate only static plot labels. Never import, evaluate or run a user script."""
import ast,re
from pathlib import Path
from common import digest

POSITION={'set_xlabel':0,'set_ylabel':0,'set_zlabel':0,'set_title':0,'xlabel':0,
          'ylabel':0,'zlabel':0,'title':0,'suptitle':0,'supxlabel':0,'supylabel':0,
          'text':2,'annotate':0,'set_label':0,'figtext':2,'set_label_text':0}
KW={'xlabel','ylabel','zlabel','title','label','suptitle'}

def _python(source,scope):
    try:tree=ast.parse(source)
    except (ValueError,SyntaxError,RecursionError):raise ValueError('无法解析 Python 脚本，请使用语法完整的 UTF-8 源码。')
    lines=source.splitlines(True)
    starts=[0]
    for l in lines:starts.append(starts[-1]+len(l))
    if scope:
        options=[f for f in tree.body if isinstance(f,ast.FunctionDef) and f.name==scope]
        if len(options)!=1:raise ValueError('未找到与图件对应的绘图函数。')
        tree=options[0]
    for call in ast.walk(tree):
        if not isinstance(call,ast.Call):continue
        f=call.func
        name=getattr(f,'attr',getattr(f,'id',''))
        args=[(k.arg,k.value) for k in call.keywords if k.arg in KW or (name in POSITION and k.arg in ('s','text'))]
        if name in POSITION and len(call.args)>POSITION[name]:args.append((name,call.args[POSITION[name]]))
        if name=='tr' and len(call.args)==2:
            args.extend(('tr · '+str(i+1),arg) for i,arg in enumerate(call.args))
        if name=='legend':
            for value in list(call.args)+[k.value for k in call.keywords if k.arg=='labels']:
                if isinstance(value,(ast.List,ast.Tuple)):args.extend(('legend',x) for x in value.elts)
        for key,node in args:
            if not isinstance(node,ast.Constant) or type(node.value)!=str or node.lineno!=node.end_lineno:continue
            idx=node.lineno-1;line=lines[idx].encode()
            a,b=[starts[idx]+len(line[:v].decode()) for v in (node.col_offset,node.end_col_offset)]
            yield a,b,node.value,node.lineno,key,''

def _simple(source,ext):
    # Deliberately narrow syntax for MATLAB and R. Skip interpolations, expressions and comments.
    offset=0
    token=r"""(?P<q>['"])(?P<t>[^'"\\\r\n]+)(?P=q)(?=\s*[,;)])"""
    funcs='xlabel|ylabel|zlabel|title|sgtitle|subtitle|legend' if ext=='.m' else 'xlab|ylab|ggtitle|title'
    pattern=re.compile(r'^\s*(?P<k>'+funcs+r')\s*\(\s*'+token)
    for no,line in enumerate(source.splitlines(True),1):
        m=pattern.match(line)
        if m:yield offset+m.start('q'),offset+m.end(),m['t'],no,m['k'],m['q']
        offset+=len(line)

def inspect_code(raw,ext,edits=None,scope=''):
    try:source=raw.decode('utf-8-sig')
    except UnicodeError:raise ValueError('暂只支持 UTF-8 绘图源码。')
    entries=sorted(_python(source,scope) if ext=='.py' else _simple(source,ext))
    labels=[];changes=[]
    for a,b,value,no,key,q in entries:
        if not value.strip() or not value.isprintable() or len(value)>180:continue
        if len(labels)>=220:raise ValueError('脚本包含超过 220 个标签，请按图片拆分脚本。')
        i=len(labels)+1
        labels.append(dict(id=i,text=value,where=f'第 {no} 行 · {key}'))
        if edits and i in edits:
            if q and any(c in edits[i] for c in ('"',"'","\\")):raise ValueError('MATLAB 和 R 标签暂不支持引号或反斜杠。')
            changes.append((a,b,q+edits[i]+q if q else repr(edits[i])))
    if edits is None:return labels
    for a,b,val in reversed(changes):source=source[:a]+val+source[b:]
    output=source.encode('utf-8-sig' if raw.startswith(b'\xef\xbb\xbf') else 'utf-8')
    after=inspect_code(output,ext,scope=scope)
    if [r['text'] for r in after]!=[edits.get(r['id'],r['text']) for r in labels]:
        raise ValueError('无法可靠地替换脚本中的文字，已停止。')
    return output

def new_name(name,blob):
    path=Path(name)
    return '绘图代码/'+path.stem[:63]+'-修改-'+digest(blob)[:12]+path.suffix
