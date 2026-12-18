"""Single host, transactional per-item concurrency and a monotone change cursor."""
from contextlib import contextmanager
import json
import re
import sqlite3
import threading
import uuid
from datetime import timedelta

from common import Conflict, encoded, digest
from .dates import clock, now, occurrences, schedule

LABELS = {'task':'待办', 'note':'笔记', 'event':'重点日期'}


def clean(text, length, required=False):
    if not isinstance(text, str) or '\0' in text or len(text)>length or required and not text.strip():
        raise ValueError(f'请检查输入内容，最多 {length} 个字符。')
    return text.strip() if required else text


def validate(kind, data):
    if kind == 'note':
        return dict(title=clean(data.get('title',''),140), body=clean(data.get('body',''),200000),
                    pin=data.get('pin') is True)
    if kind in ('task','event'):
        return dict(title=clean(data.get('title'),180,True), body=clean(data.get('body',''),4000),
                    done=kind=='task' and data.get('done') is True, star=data.get('star') is True,
                    **schedule(data,kind))
    raise ValueError('无效的记录类型。')


class Store:
    def __init__(self, folder):
        folder.mkdir(parents=True, exist_ok=True)
        self.folder = folder
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.db = sqlite3.connect(folder/'desk.sqlite', check_same_thread=False)
        self.db.executescript("""
            PRAGMA secure_delete=ON;
            PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS counters(id INTEGER PRIMARY KEY, rev INTEGER, born TEXT);
            CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, rev INTEGER, kind TEXT, data TEXT, changed TEXT);
            CREATE INDEX IF NOT EXISTS rec_rev ON records(rev);
            CREATE TABLE IF NOT EXISTS activity(day TEXT, project TEXT, action TEXT, n INTEGER,
                PRIMARY KEY(day,project,action));
            CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY, item TEXT, until TEXT);
            CREATE TABLE IF NOT EXISTS photo(id INTEGER PRIMARY KEY, image BLOB);
        """)
        with self.transaction():
            self.db.execute('INSERT OR IGNORE INTO counters VALUES(1,0,?)',(now().date().isoformat(),))
            if not self.get('schedule'):
                self.put('schedule','schedule',dict(enabled=True, at='00:00', provider='local', since=self.born))
        self.instance = uuid.uuid4().hex

    @contextmanager
    def transaction(self):
        with self.lock:
            with self.db:
                yield
            self.wake.set()

    @property
    def born(self):
        return self.db.execute('SELECT born FROM counters').fetchone()[0]

    @property
    def rev(self):
        with self.lock:
            return self.db.execute('SELECT rev FROM counters').fetchone()[0]

    def step(self):
        self.db.execute('UPDATE counters SET rev=rev+1')
        return self.rev

    def get(self, key):
        with self.lock:
            row = self.db.execute('SELECT id,rev,kind,data,changed FROM records WHERE id=?',(key,)).fetchone()
            return self.unpack(row) if row else None

    @staticmethod
    def unpack(row):
        return dict(id=row[0], rev=row[1], kind=row[2], changed=row[4], **json.loads(row[3]))

    def put(self, key, kind, value):
        self.db.execute('INSERT OR REPLACE INTO records VALUES(?,?,?,?,?)',
                        (key, self.step(), kind, encoded(value).decode(), now().isoformat()))
        return self.get(key)

    def check(self, key, rev):
        old = self.get(key)
        if type(rev)!=int or (old['rev'] if old else 0)!=rev:
            raise Conflict('另一台设备已更新这项内容。请保留草稿或查看最新版本。')
        return old

    def save(self, data, remove=False):
        key = data.get('id') or uuid.uuid4().hex
        if not isinstance(key,str) or not re.fullmatch('[a-f0-9]{32}',key):
            raise ValueError('无效的记录编号。')
        kind = data.get('kind')
        if kind not in LABELS:
            raise ValueError('此记录不能直接修改。')
        with self.transaction():
            old = self.check(key, data.get('rev',0))
            if old and old['kind']!=kind or remove and not old:
                raise Conflict('记录已失效，请重新打开。')
            value = {} if remove else validate(kind, data)
            if kind != 'note':
                reset = remove or not old or any(old.get(k)!=value.get(k)
                    for k in ('date','time','annual','lead','done','lunar'))
                if reset:
                    self.db.execute('DELETE FROM notices WHERE item=?',(key,))
                if value.get('annual'):
                    value['alertFrom'] = now().date().isoformat() if reset else old.get('alertFrom',old['changed'][:10])
            result = self.put(key, 'deleted' if remove else kind, value)
            verb = '删除' if remove else '新建' if not old else '完成' if value.get('done') and not old.get('done') else '更新'
            self.count('',verb+LABELS[kind])
            return result

    def display_name(self):
        return (self.get('identity') or {}).get('name') or '科研工作台'

    def identity(self, data):
        name=clean(data.get('name',''),32)
        if any(not c.isprintable() or c in '<>:"/\\|?*' for c in name):
            raise ValueError('名称请使用可见文字，不含文件名保留字符。')
        with self.transaction():
            self.check('identity',data.get('rev'))
            return self.put('identity','identity',dict(name=name.strip()))

    def configure(self, data):
        with self.transaction():
            old = self.check('schedule',data.get('rev'))
            enabled = data.get('enabled') is True
            since = now().date().isoformat() if enabled and not old['enabled'] else old['since']
            return self.put('schedule','schedule',dict(enabled=enabled,at=clock(data.get('at')),
                provider=clean(data.get('provider',''),120),since=since))

    def wallpaper(self, rev, image):
        with self.transaction():
            self.check('background',rev)
            self.db.execute('DELETE FROM photo')
            if image:
                self.db.execute('INSERT INTO photo VALUES(1,?)',(image,))
            return self.put('background','background',dict(custom=bool(image)))

    def picture(self):
        with self.lock:
            row = self.db.execute('SELECT image FROM photo').fetchone()
            if not row:
                raise FileNotFoundError()
            return row[0]

    def count(self, project, action):
        day = now().date().isoformat()
        self.db.execute("""INSERT INTO activity VALUES(?,?,?,1) ON CONFLICT(day,project,action)
                           DO UPDATE SET n=n+1""",(day,project,action))

    def record(self, project, action, areas):
        with self.transaction():
            self.count(project,action)
            for area in areas:
                self.count(project,'涉及'+area)
            self.step()

    def metrics(self, day):
        with self.lock:
            groups = {}
            for project, action, count in self.db.execute(
                    'SELECT project, action, n FROM activity WHERE day=? ORDER BY project,action',(day,)):
                groups.setdefault(project,{})[action] = count
            return groups

    def alerts(self, current):
        ack = dict(self.db.execute('SELECT id,until FROM notices'))
        pending = []
        rows = self.db.execute("""SELECT id,rev,kind,data,changed FROM records
                WHERE kind IN ('task','event','report') ORDER BY changed DESC""")
        for row in rows:
            item = self.unpack(row)
            if item['kind']=='report':
                key = item['id']+'-'+str(item['rev'])
                if key not in ack:
                    pending.append(dict(key=key, item=item['id'], kind='report', time=item['changed']))
                continue
            if item.get('annual'):
                item.setdefault('alertFrom',item['changed'][:10])
            ready = [(d,t) for d,t in occurrences(item,current) if t<=current]
            if not ready:
                continue
            due, trigger = max(ready,key=lambda pair:pair[1])
            key = digest(encoded([item['id'],due.isoformat(),trigger.isoformat()]))
            if key in ack and (not ack[key] or ack[key]>current.isoformat()):
                continue
            pending.append(dict(key=key,item=item['id'],kind=item['kind'],time=trigger.isoformat(),
                                due=due.isoformat(),early=trigger<due))
        return sorted(pending,key=lambda n:n['time'], reverse=True)

    def respond(self, data):
        with self.transaction():
            current = now()
            note = next((n for n in self.alerts(current) if n['key']==data.get('key')),None)
            if not note:
                return dict(ok=True)
            until = (current+timedelta(minutes=10)).isoformat() if data.get('later') and note['kind']!='report' else ''
            self.db.execute('INSERT OR REPLACE INTO notices VALUES(?,?,?)',(note['key'],note['item'],until))
            self.step()
            return dict(ok=True)

    def state(self, since, instance):
        with self.lock:
            current = now()
            full = instance!=self.instance or since>self.rev or since<0
            rows = self.db.execute('SELECT id,rev,kind,data,changed FROM records WHERE rev>?',
                                   (0 if full else since,))
            return dict(now=current.isoformat(), rev=self.rev, instance=self.instance, full=full,
                rows=[self.unpack(r) for r in rows if not full or r[2]!='deleted'],
                alerts=self.alerts(current), today=self.metrics(current.date().isoformat()))

    def snapshot(self):
        with self.lock:
            return self.rev, self.db.serialize()
