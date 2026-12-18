"""Doctoral milestones. One catalog row per document, immutable versions on disk."""
from pathlib import Path
import json
import re
import threading
import uuid

from common import Conflict, encoded, digest
from . import phd_files as fs
from .dates import now
from .store import clean

STATES = ('草稿','待提交','已提交','定稿')
INDEX = 'phd-index'


def version(doc,num=None):
    num = doc['head'] if num is None else num
    for v in doc['versions']:
        if str(v['n'])==str(num):
            return v
    raise ValueError('该版本不存在。')


def label(value):
    return ' '.join(clean(value,160,True).split())


def location(data):
    stage,shelf = data.get('stage'),data.get('shelf')
    if stage not in tuple(fs.STAGES) or shelf not in tuple(fs.SHELVES):
        raise ValueError('请选择正确的阶段和文件区。')
    return stage,shelf


def extension(name):
    ext = Path(name).suffix.lower()
    return '.docx' if ext=='.doc' else ext


class Cabinet:
    def __init__(self,store,folder,mirror,editor=None):
        self.store,self.folder,self.editor = store,folder,editor
        self.lock = threading.RLock()
        self.backup = fs.FileMirror(self,mirror)
        # Nothing else in the desk should fail if the local folder is temporarily unavailable.
        try:
            for stage in fs.STAGES.values():
                for shelf in fs.SHELVES.values():
                    fs.checked(folder,stage+'/'+shelf).mkdir(parents=True,exist_ok=True)
        except (OSError,ValueError):
            self.backup.update('请检查博士文件台目录权限',ready=False)
        with store.transaction():
            store.db.execute('CREATE TABLE IF NOT EXISTS phd_docs(id TEXT PRIMARY KEY,data TEXT NOT NULL)')

    def rows(self):
        return [json.loads(r[0]) for r in self.store.db.execute('SELECT data FROM phd_docs')]

    def revision(self):
        return (self.store.get(INDEX) or {}).get('rev',0)

    def snapshot(self):
        with self.store.lock:
            return self.revision(),sorted(self.rows(),key=lambda x:-x['rev'])

    def listing(self,args):
        rev,docs = self.snapshot()
        return dict(rev=rev,docs=docs,order=list(fs.STAGES),stages=fs.STAGES,shelves=fs.SHELVES,states=STATES,
                    extensions=sorted(fs.TYPES),limit=fs.LIMIT,cloud=self.backup.status())

    def read(self,key):
        if not isinstance(key,str) or not re.fullmatch('[a-f0-9]{32}',key):
            raise ValueError('文件编号无效。')
        with self.store.lock:
            row = self.store.db.execute('SELECT data FROM phd_docs WHERE id=?',(key,)).fetchone()
            if not row:
                raise ValueError('找不到这个文件。')
            return json.loads(row[0])

    def check(self,data):
        doc = self.read(data.get('id'))
        if str(data.get('rev'))!=str(doc['rev']):
            raise Conflict('文件已在另一端更新，请刷新后核对版本。')
        return doc

    def commit(self,doc,action):
        # Only the catalog revision and counts go to the general desk feed.
        with self.store.transaction():
            doc['rev'] = self.store.rev+1
            doc['changed'] = now().isoformat()
            self.store.db.execute('INSERT OR REPLACE INTO phd_docs VALUES(?,?)',(doc['id'],encoded(doc).decode()))
            n = self.store.db.execute("SELECT count(*) FROM phd_docs WHERE json_extract(data,'$.archived')=0").fetchone()[0]
            self.store.put(INDEX,INDEX,dict(count=n))
            self.store.count('',action)
        self.backup.wake.set()
        return doc

    def download(self,args):
        doc = self.read(args.get('id'))
        v = version(doc,args.get('v'))
        if v['path']!=fs.relative(doc,v):
            raise ValueError('文件索引无效。')
        return fs.read_version(self.folder,v),v['name']

    def upload(self,args,blob,*,intentional_copy=False):
        name = fs.filename(args.get('name'))
        if not 0<len(blob)<=fs.LIMIT:
            raise ValueError('空文件或大小超过 200 MB。')
        sha = digest(blob)
        with self.lock:
            if args.get('id'):
                doc = self.check(args)
                if doc['archived']:
                    raise ValueError('请先取消归档。')
                if extension(name)!=extension(doc['original']):
                    raise ValueError('追加版本时请使用相同文件格式。')
            else:
                stage,shelf = location(args)
                title = label(args.get('title') or name)
                _,docs = self.snapshot()
                scope = [d for d in docs if d['stage']==stage and d['shelf']==shelf and not d['archived']]
                doc = next((d for d in scope if d['title'].casefold()==title.casefold()),None)
                if not doc and not intentional_copy:
                    for other in scope:
                        if any(v['hash']==sha for v in other['versions']):
                            return dict(doc=other,duplicate=True,elsewhere=True)
                if doc and extension(name)!=extension(doc['original']):
                    raise ValueError('该名称已用于另一种文件格式，请更换名称。')
                if not doc:
                    doc = dict(id=uuid.uuid4().hex,title=title,stage=stage,shelf=shelf,archived=False,
                               state='草稿',note='',original=name,versions=[],head=0,project=None)
            return self.append(doc,name,blob,sha,fs.epoch(args.get('modified')),
                               clean(args.get('note',''),120),args.get('current')=='1')

    def append(self,doc,name,blob,sha,modified,note,activate=False,project=False):
        if not 0<len(blob)<=fs.LIMIT:
            raise ValueError('文件必须在 200 MB 以内。')
        prior = next((v for v in doc['versions'] if v['hash']==sha),None)
        if prior:
            if prior['path']!=fs.relative(doc,prior):
                raise ValueError('版本路径不一致。')
            fs.write_version(self.folder,prior,blob)
            self.backup.wake.set()
            return dict(doc=doc,duplicate=True,existing=prior['n'])
        n = len(doc['versions'])+1
        v = dict(n=n,name=name,size=len(blob),hash=sha,note=note,modified=modified,
                 sourceTime=fs.timestamp(modified),added=now().isoformat())
        v['path'] = fs.relative(doc,v)
        fs.write_version(self.folder,v,blob)
        change = (not doc['head'] or activate or
                  (doc['state']=='草稿' and not doc.get('pinned') and modified>version(doc)['modified']))
        doc['versions'].append(v)
        if change:
            doc.update(head=n,state='草稿',pinned=activate)
        if project:
            doc['project'].update(base=n,baseline=sha)
        self.commit(doc,'博士文件存档')
        return dict(doc=doc,duplicate=False,current=change)

    def copy(self,data):
        with self.lock:
            src = self.check(data)
            stage,shelf = location(data)
            if stage==src['stage'] and shelf==src['shelf']:
                raise ValueError('请选择不同的目标位置。')
            title = label(data.get('title'))
            _,docs = self.snapshot()
            if any(d['stage']==stage and d['shelf']==shelf and not d['archived']
                   and d['title'].casefold()==title.casefold() for d in docs):
                raise Conflict('目标位置已有同名文件，请换一个名称。')
            blob,name = self.download(data)
            result = self.upload(dict(stage=stage,shelf=shelf,title=title,name=name,
                     note='复制自 '+src['title'][:90]+' V'+str(src['head'])),blob,intentional_copy=True)
            return result['doc']

    def edit(self,data):
        with self.lock:
            doc = self.check(data)
            title = label(data.get('title',doc['title']))
            archived = data.get('archived',doc['archived'])
            state = data.get('state',doc['state'])
            if type(archived)!=bool or state not in STATES:
                raise ValueError('请检查文件状态。')
            if not archived:
                _,docs = self.snapshot()
                if any(d['id']!=doc['id'] and not d['archived'] and d['stage']==doc['stage']
                       and d['shelf']==doc['shelf'] and d['title'].casefold()==title.casefold() for d in docs):
                    raise Conflict('这个位置已有同名文件，请修改名称。')
            if 'head' in data:
                doc['head'] = version(doc,data['head'])['n']
                doc['pinned'] = True
                state = '草稿'
            if 'version' in data:
                version(doc,data['version'])['note'] = clean(data.get('caption',''),120)
            doc.update(title=title,archived=archived,state=state,note=clean(data.get('note',doc['note']),2000))
            return self.commit(doc,'整理博士文件')

    def project(self,data):
        with self.lock:
            doc = self.check(data)
            if not self.editor or doc['shelf']!='mine' or doc['archived']:
                raise ValueError('请使用「我的文件」里的工作稿。')
            linked = doc['project']
            if data.get('action')=='create':
                if linked and linked['base']==doc['head']:
                    return dict(doc=doc)
                raw,name = self.download(data)
                project = self.editor.create(doc['title'],name,raw,clean(data.get('main',''),190))
                doc['project'] = dict(id=project['id'],base=doc['head'],type=project['type'],
                                      baseline=project.get('baseline'))
                self.commit(doc,'创建博士工作稿')
                return dict(doc=doc,ignored=project.get('ignored',[]))
            if data.get('action')!='snapshot' or not linked:
                raise ValueError('请先打开工作稿。')
            if linked['base']!=doc['head']:
                raise Conflict('当前版已切换，请从当前版创建新的编辑项目。旧项目仍在「我的论文」。')
            blob,suffix = self.editor.export(linked)
            sha = digest(blob)
            if sha==linked.get('baseline'):
                return dict(doc=doc,duplicate=True,existing=doc['head'])
            name = fs.filename(Path(doc['original']).stem[:150]+suffix)
            return self.append(doc,name,blob,sha,fs.epoch(None),
                               clean(data.get('note',''),120) or '从编辑项目存回',True,True)
