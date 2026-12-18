"""Explicit handoff to the existing editors. Never overwrite a live project."""
from pathlib import Path
import re
from common import Conflict, digest


class ProjectEditor:
    def __init__(self,attach):
        self.attach = attach

    def create(self,title,name,raw,main):
        suffix = Path(name).suffix.lower()
        if suffix in ('.doc','.docx'):
            if len(raw)>100*1024**2:
                raise ValueError('Word 编辑项目限 100 MB，原文件仍保留。')
            from worddesk import import_word
            p = import_word('博士 · '+title,raw,suffix[1:])
            kind = 'word'
        elif suffix=='.zip':
            if len(raw)>180*1024**2:
                raise ValueError('LaTeX 编辑工程限 180 MB，原文件仍保留。')
            import library
            p = library.create('博士 · '+title,raw,main)
            kind = 'latex'
        else:
            raise ValueError('仅支持 Word 文件和 LaTeX 工程 ZIP 转入编辑器。')
        result = self.attach(p).public()
        # Imported ZIP files may differ in timestamps or generated helpers. Compare with
        # the editor's initial export to avoid creating a duplicate snapshot on first open.
        linked = dict(id=result['id'],type=kind,ignored=result.get('ignored') or [])
        linked['baseline'] = digest(self.export(linked)[0])
        return linked

    def export(self,linked):
        import library
        key = linked['id']
        if not re.fullmatch('[wp]-[0-9a-f]{12}',key):
            raise ValueError('无效的工作稿编号。')
        with library.mutex:
            p = library.projects.get(key)
        if not p:
            raise ValueError('关联的工作稿不可用，请检查「我的论文」。')
        with p.write_lock:
            if linked['type']=='word' and getattr(p,'kind',None)=='word':
                if p.busy():
                    raise Conflict('请先在 WPS 保存并关闭这份工作稿，再存回文件台。')
                return p.sync().blob,'.docx'
            if linked['type']=='latex' and not getattr(p,'kind',None):
                return p.bundle(),'.zip'
        raise ValueError('关联项目类型不一致。')
