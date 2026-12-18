"""Small in-process event boundary. A desk failure must never fail a paper save."""
import logging
import re

_listeners = []


def subscribe(listener):
    _listeners.append(listener)
    return lambda: _listeners.remove(listener)


def emit(project, action, *areas):
    for listener in tuple(_listeners):
        try:
            listener(str(project), action, set(areas))
        except Exception:
            logging.exception('Personal activity listener failed')


def latex(project, old, new, reason, role):
    try:
        areas = set()
        for name, value in new.items():
            if old[name] == value:
                continue
            if name.lower().endswith('.bib'):
                areas.add('参考文献')
            elif name.endswith('highlights.txt'):
                areas.add('亮点')
            elif name.lower().endswith('.tex'):
                a, b = old[name].splitlines(), value.splitlines()
                left = 0
                while left < min(len(a),len(b)) and a[left] == b[left]:
                    left += 1
                end = 0
                while end < min(len(a),len(b))-left and a[-1-end] == b[-1-end]:
                    end += 1
                for lines in (a,b):
                    where = '正文或导言区'
                    for i, line in enumerate(lines[:len(lines)-end]):
                        if r'\begin{abstract}' in line:
                            where = '摘要'
                        elif r'\end{abstract}' in line:
                            where = '正文'
                        elif re.match(r'^\s*\\section\b',line):
                            where = next((v for k,v in [('intro','引言'),('method','方法'),('result','结果'),
                                ('discussion','讨论'),('conclu','结论'),('引言','引言'),('方法','方法'),
                                ('结果','结果'),('讨论','讨论'),('结论','结论')] if k in line.lower()), '正文')
                        if i >= left:
                            areas.add(where)
                            if re.search(r'\\(?:includegraphics|caption|begin\{(?:tabular|figure|table))',line):
                                areas.add('图表')
            else:
                areas.add('其他源文件')
        action = ('恢复版本' if role == 'restore' else '采纳外部修改' if reason.startswith('外部修改')
                  else '采纳 AI 修改' if reason.startswith('AI 修改') else '本机直接修改' if role == 'disk' else '保存')
        emit(project, 'LaTeX '+action, *areas)
    except Exception:
        logging.exception('Cannot classify paper activity')
