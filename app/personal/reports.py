"""Persistent daily schedule. Manual recaps never consume a scheduled run."""
from datetime import timedelta
import logging
import threading

import engines
from common import encoded, Conflict
from .dates import now, solar


def describe(groups):
    return '\n'.join(name+'　'+'，'.join(f'{k} {v} 次' for k,v in stats.items())
                     for name,stats in groups.items()) or '这一天没有记录到修改。'


def local_review(groups):
    """An offline recap with labels derived only from successful actions."""
    lines = []
    for name, stats in groups.items():
        if name=='个人事务':
            continue
        actions = [f'{key} {n} 次' for key,n in stats.items() if not key.startswith('涉及')]
        areas = [key[2:] for key in stats if key.startswith('涉及')]
        text = name+'　'+'，'.join(actions)+'。'
        if areas:
            text += '改动涉及'+'、'.join(areas)+'。'
        lines.append(text)
    personal = groups.get('个人事务',{})
    if personal:
        lines.append('个人事务　'+'，'.join(f'{k} {v} 次' for k,v in personal.items())+'。')
    if any('涉及图表' in s or '生成图表' in s or '上传插图' in s for s in groups.values()):
        lines.append('下次打开时，建议核对图表编号、引用和 PDF 排版。')
    elif any(any('恢复版本' in k or '直接修改' in k for k in s) for s in groups.values()):
        lines.append('下次打开时，建议先在版本对照里检查恢复或本机修改的内容。')
    return '\n'.join(lines) or '这一天没有记录到修改。'


def recap(day, metrics, provider):
    # Keep all free text, filenames and project IDs out of model requests.
    aliases = {key:f'论文 {i}' for i,key in enumerate(filter(bool,metrics),1)}
    groups = {aliases.get(key,'个人事务'):stats for key,stats in metrics.items()}
    detail = describe(groups)
    model = '本机统计'
    note = ''
    text = local_review(groups)
    if metrics and provider!='local':
        label = '所选 AI'
        try:
            profile = engines.resolve(provider or engines.status(True)['default'])
            label = profile.get('label',label)
            request = ('仅根据下面的匿名计数，用简体中文写 80 至 200 字科研工作回顾。'
                       '点出涉及的修改类别和已完成事项，可给一个具体复核建议。不要调用工具或读取文件。'
                       '保存次数不代表独立工作量，涉及的不同区域有重叠，不得推断论文结论、耗时或任务内容。'
                       '日期 '+day+'\n'+encoded(groups).decode())
            result = engines.call(profile,request,engines.obj(summary='string'))['summary']
            if not isinstance(result,str) or not result.strip():
                raise ValueError('empty')
            text = result.strip()[:2600]
            model = profile['label'] + (' · '+profile['model'] if profile.get('model') else '')
        except Exception as exc:
            reason = str(exc) if str(exc) in engines.ERR.values() else 'AI 暂不可用。'
            note = label+' · '+reason+'已保留本机回顾，可检查 AI 设置后重新生成。'
    elif not metrics:
        note = '没有修改记录，未调用 AI。'
    return dict(day=day, text=text, model=model, note=note, detail=detail, projects=aliases)


class Reporter:
    def __init__(self, store):
        self.store = store
        self.guard = threading.Lock()
        self.stop = threading.Event()
        self.busy = ''
        self.error = ''

    def next_day(self, current):
        s = self.store.get('schedule')
        if not s['enabled']:
            return None
        end = current.date()-timedelta(days=1 if current.strftime('%H:%M')>=s['at'] else 2)
        last = end.isoformat()
        if last < s['since']:
            return None
        with self.store.lock:
            # A restart catches up changed days first, then the most recent day.
            row = self.store.db.execute("""
                SELECT min(day) FROM activity WHERE day BETWEEN ? AND ?
                AND NOT EXISTS (SELECT 1 FROM records WHERE id='daily-'||day)
            """,(s['since'],last)).fetchone()
            if row[0]:
                return row[0]
            return None if self.store.get('daily-'+last) else last

    def generate(self, day, auto=False, reserved=False):
        if not reserved and not self.guard.acquire(False):
            return
        self.busy = day
        self.error = ''
        try:
            key = ('daily-' if auto else 'manual-')+day
            if auto and self.store.get(key):
                return
            s = self.store.get('schedule')
            if auto and not s['enabled']:
                return
            result = recap(day, self.store.metrics(day), s['provider'])
            with self.store.transaction():
                self.store.db.execute('DELETE FROM notices WHERE item=?',(key,))
                self.store.put(key,'report',dict(auto=auto,**result))
        except Exception:
            self.error = '未能保存总结，请检查主机存储空间。'
            logging.exception('Daily report error')
        finally:
            self.busy = ''
            self.guard.release()

    def manual(self, data):
        day = solar(data.get('day'))
        if day > now().date():
            raise ValueError('请选择今天或过去的日期。')
        if not self.guard.acquire(False):
            raise Conflict('已有总结在生成，请稍后再试。')
        try:
            threading.Thread(target=self.generate,args=(day.isoformat(),False,True),daemon=True).start()
        except Exception:
            self.guard.release()
            raise
        return dict(ok=True)

    def loop(self):
        while not self.stop.is_set():
            try:
                day = self.next_day(now())
                if day:
                    self.generate(day,True)
            except Exception:
                logging.exception('Cannot check daily reports')
            self.stop.wait(12)
