"""Host-owned paper catalog. The shared feed contains jobs and a lightweight revision only."""
import json
import re
import threading
import uuid

from common import Conflict, encoded
import engines
from . import paper_ai, paper_files, scholar
from .dates import now
from .store import clean

ACTIVE = ('plan','search','rank','files')


def problem(exc):
    return str(exc) if str(exc) in engines.ERR.values() else '服务暂不可用，请稍后重试。'


class Papers:
    def __init__(self,store,folder):
        self.store = store
        self.files = paper_files.Files(folder)
        self.gate = threading.Lock()
        self.transfers = threading.BoundedSemaphore(2)
        with store.transaction():
            store.db.execute('CREATE TABLE IF NOT EXISTS papers(id TEXT PRIMARY KEY, data TEXT NOT NULL)')
            for key,raw in store.db.execute("SELECT id,data FROM records WHERE kind='paper-job'").fetchall():
                job = json.loads(raw)
                if job['phase'] in ACTIVE:
                    job.update(phase='error',info='主机重启中断了任务。已入库的论文仍保留，可复用提示词。')
                    store.put(key,'paper-job',job)
            changed = False
            for row in self.rows():
                if row.get('fetching'):
                    self.write(dict(row,fetching=False,fileError='上次获取中断，请重试。'))
                    changed = True
            if changed:
                self.notify()

    def rows(self):
        return [json.loads(r[0]) for r in self.store.db.execute('SELECT data FROM papers ORDER BY rowid DESC')]

    def read(self,key):
        if not isinstance(key,str) or not re.fullmatch('paper-[a-f0-9]{32}',key):
            raise ValueError('无效的论文编号。')
        result = self.store.db.execute('SELECT data FROM papers WHERE id=?',(key,)).fetchone()
        if not result:
            raise ValueError('论文记录不存在。')
        return json.loads(result[0])

    def write(self,row):
        self.store.db.execute('INSERT INTO papers VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
                              (row['id'],encoded(row).decode()))

    def notify(self):
        count = self.store.db.execute("SELECT COUNT(*) FROM papers WHERE json_extract(data,'$.archived')=0").fetchone()[0]
        return self.store.put('paper-index','paper-index',dict(count=count))

    def public(self,row):
        return dict(row,saved=self.files.present(row),canFetch=any(map(paper_files.supported,row['pdfs'])))

    def listing(self,args):
        with self.store.lock:
            rows = self.rows()
        return dict(items=[{k:v for k,v in self.public(row).items() if k not in
                    ('abstract','pdfs','memo','origin','checksum','filename')} for row in rows])

    def detail(self,args):
        with self.store.lock:
            row = self.read(args.get('id'))
        return self.public(row)

    def start(self,data):
        prompt = clean(data.get('prompt'),1200,True)
        limit = data.get('limit',5)
        if type(limit)!=int or limit not in (3,5,10,15):
            raise ValueError('请检查收录篇数。')
        provider = clean(data.get('provider',''),100) or engines.status(True)['default']
        profile = engines.resolve(provider) if provider!='keywords' else None
        if profile is None and len(prompt)>170:
            raise ValueError('关键词检索请使用 170 字以内的主题词。')
        job = dict(prompt=prompt,provider=provider,model=profile['label']+
                   (' · '+profile['model'] if profile.get('model') else '') if profile else '直接检索',
                   created=now().isoformat(),phase='plan',limit=limit,download=data.get('download') is True,
                   query='',first=0,last=0,candidates=0,ids=[],added=0,saved=0,info='')
        key = 'paper-job-'+uuid.uuid4().hex
        if not self.gate.acquire(False):
            raise Conflict('已有检索在运行，请等它结束后再试。')
        try:
            with self.store.transaction():
                item = self.store.put(key,'paper-job',job)
                threading.Thread(target=self.work,args=(key,job,profile),daemon=True).start()
            return item
        except Exception:
            self.gate.release()
            raise

    def work(self,key,job,profile):
        def update(**changes):
            job.update(changes)
            with self.store.transaction():
                self.store.put(key,'paper-job',job)
        try:
            query,low,high = paper_ai.plan(profile,job['prompt']) if profile else (job['prompt'],0,0)
            update(phase='search',query=query,first=low,last=high)
            rows,failed = scholar.search(query,low,high)
            info = ('、'.join(failed)+' 暂不可用。') if failed else ''
            if not rows:
                update(phase='error',info=info+'没有取得题录，可缩短关键词或调整年份。')
                return
            update(phase='rank',candidates=len(rows),info=info)
            selected = None
            if profile:
                try:
                    selected = paper_ai.select(profile,job['prompt'],rows,job['limit'])
                except Exception as exc:
                    info += 'AI 筛选未完成，按检索顺序保存到「待筛选」。'+problem(exc)
            if selected is None:
                selected = [dict(r,topic='待筛选',note='') for r in rows[:job['limit']]]
            if not selected:
                update(phase='ready',info=info+'AI 未选中直接相关的论文。可调整范围，或切换为关键词检索。')
                return
            with self.store.transaction():
                ids,added = self.collect(selected,key)
                job.update(ids=ids,added=added,phase='files',info=info)
                self.store.put(key,'paper-job',job)
            for ident in ids:
                row = self.detail(dict(id=ident))
                if job['download'] and row['canFetch'] and not row['saved'] and not row['archived']:
                    try:
                        self.fetch(dict(id=ident),background=False)
                    except Conflict:
                        pass
                if self.detail(dict(id=ident))['saved']:
                    update(saved=job['saved']+1)
            update(phase='ready')
        except Exception as exc:
            update(phase='error',info='检索中断。'+problem(exc))
        finally:
            self.gate.release()

    def collect(self,selected,job):
        existing = {r['id']:r for r in self.rows()}
        index = {k:r['id'] for r in existing.values() for k in scholar.keys(r)}
        ids,added = [],0
        for candidate in selected:
            key = scholar.match(candidate,index,existing)
            if key:
                row = scholar.combine(existing[key],candidate)
                if not row['note'] and candidate['note']:
                    row['note'] = candidate['note']
                    if row['topic']=='待筛选' and row['edit']==0:
                        row['topic'] = candidate['topic']
                        row['edit'] += 1
            else:
                key = 'paper-'+uuid.uuid4().hex
                row = dict(candidate,id=key,added=now().isoformat(),memo='',star=False,read=False,
                           archived=False,edit=0,fetching=False,fileError='',jobs=[])
                self.store.count('','收录论文')
                added += 1
            if job not in row['jobs']:
                row['jobs'].append(job)
            self.write(row)
            existing[key] = row
            for ident in scholar.keys(row):
                index[ident] = key
            if key not in ids:
                ids.append(key)
        self.notify()
        return ids,added

    def edit(self,data):
        with self.store.transaction():
            row = self.read(data.get('id'))
            if type(data.get('edit'))!=int or data['edit']!=row['edit']:
                raise Conflict('另一台设备已更新论文。请保留笔记，重新打开并核对。')
            for field in ('read','star','archived'):
                if field in data:
                    if type(data[field])!=bool:
                        raise ValueError('状态无效。')
                    row[field] = data[field]
            if 'memo' in data:
                row['memo'] = clean(data['memo'],20000)
            if 'topic' in data:
                row['topic'] = clean(data['topic'],40,True)
            row['edit'] += 1
            self.write(row)
            self.store.count('','整理论文库')
            return self.notify()

    def fetch(self,args,background=True):
        with self.store.transaction():
            row = self.read(args.get('id'))
            if row['fetching'] or self.files.present(row):
                raise Conflict('全文已保存或正在获取。')
            if not any(map(paper_files.supported,row['pdfs'])):
                raise ValueError('暂无支持自动下载的公开地址。')
            if not self.transfers.acquire(False):
                raise Conflict('另有全文正在获取，请稍后重试。')
            try:
                self.write(dict(row,fetching=True,fileError=''))
                index = self.notify()
                if background:
                    threading.Thread(target=self.transfer,args=(row,),daemon=True).start()
            except Exception:
                self.transfers.release()
                raise
        if not background:
            self.transfer(row)
        return index

    def transfer(self,row):
        try:
            try:
                blob,url = paper_files.download(row)
                meta = self.files.save(row,blob,url)
                error = ''
            except Exception:
                meta = {}
                error = '未能保存全文，可重试或从原文页取得 PDF 后手动补充。'
            with self.store.transaction():
                current = self.read(row['id'])
                self.write(dict(current,**meta,fetching=False,fileError=error))
                self.notify()
        finally:
            self.transfers.release()

    def attach(self,args,blob):
        with self.store.lock:
            row = self.read(args.get('id'))
            if row['fetching'] or self.files.present(row):
                raise Conflict('全文已存在或正在获取，未覆盖原文件。')
            meta = self.files.save(row,blob,'manual')
            with self.store.transaction():
                self.write(dict(row,**meta,fileError=''))
                return self.notify()

    def pdf(self,args):
        row = self.detail(args)
        return self.files.read(row), row.get('filename','')
