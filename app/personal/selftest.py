"""Run as python -m personal.selftest from app/. Never starts the production server."""
import json
import tempfile
import unittest
import sqlite3
import io
import zipfile
from pathlib import Path
from datetime import date, datetime, timedelta
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch, Mock

from common import Conflict
from backup import verify
from .store import Store
from .dates import YEARS, MIN_DAY, convert, now, occurrences
from .mirror import Mirror
from .reports import Reporter, recap
from . import activity
from .modules import Modules


class DeskTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name)
        self.store = Store(self.folder/'local')

    def tearDown(self):
        self.store.db.close()
        self.tmp.cleanup()

    def test_calendar(self):
        start = MIN_DAY
        for y in YEARS:
            self.assertEqual(str(start),y['start'])
            for i,size in enumerate(y['lengths'],1):
                m = i-int(0<y['leap']<=i)
                self.assertEqual(start,convert(y['year'],m,1,y['leap']==i))
                start += timedelta(days=size)
        self.assertEqual(str(convert(2025,6,1,True)),'2025-07-25')
        self.assertEqual(str(convert(2026,11,10,False)),'2026-12-18')
        self.assertEqual(str(convert(2027,1,1,False)),'2027-02-06')
        self.assertEqual(str(convert(2030,1,1,False)),'2030-02-03')
        for t in [(2026,1,1,True),(2026,2,30,False),(2101,1,2,False)]:
            self.assertRaises(ValueError,convert,*t)

    def test_yearly(self):
        r=self.store.save(dict(kind='event',title='春节',time='09:00',annual=True,
            lunar=dict(year=2026,month=1,day=1,leap=False)))
        r['alertFrom']='2026-01-01'
        self.assertIn(datetime(2027,2,6,9),[x[0] for x in occurrences(r,datetime(2027,1,1))])
        r=self.store.save(dict(kind='event',title='闰日',time='10:00',annual=True,date='2024-02-29'))
        r['alertFrom']='2024-02-28'
        self.assertIn(datetime(2028,2,29,10),[x[0] for x in occurrences(r,datetime(2027,12,1))])
        self.assertFalse(any(x[0].year==2027 for x in occurrences(r,datetime(2027,12,1))))

    def test_concurrent(self):
        s=self.store
        note=s.save(dict(kind='note',body='one'))
        def save(n):
            try:return s.save({**note,'body':str(n)})
            except Conflict:return None
        with ThreadPoolExecutor(6) as pool:
            winners=list(filter(bool,pool.map(save,range(10))))
        self.assertEqual(len(winners),1)
        self.assertEqual(s.state(note['rev'],s.instance)['rows'],winners)
        s.save(winners[0],True)
        self.assertRaises(Conflict,s.save,winners[0])
        self.assertEqual(s.state(winners[0]['rev'],s.instance)['rows'][0]['kind'],'deleted')
        self.assertTrue(s.state(99,'previous')['full'])

    def test_reminder(self):
        s=self.store
        day='2026-12-31'
        x=s.save(dict(kind='task',title='跨年',date=day,time='23:55',lead=30))
        early=datetime(2026,12,31,23,25)
        self.assertEqual(s.alerts(early-timedelta(seconds=1)),[])
        n=s.alerts(early)[0]
        with patch('personal.store.now',return_value=early):
            s.respond(dict(key=n['key'],later=True))
        self.assertFalse(s.alerts(early+timedelta(minutes=9)))
        self.assertTrue(s.alerts(early+timedelta(minutes=10)))
        with patch('personal.store.now',return_value=early+timedelta(minutes=11)):
            s.respond(dict(key=n['key']))
        self.assertFalse(s.alerts(early+timedelta(minutes=29)))
        self.assertFalse(s.alerts(early+timedelta(minutes=30))[0]['early'])
        s.save({**x,'done':True})
        self.assertFalse(s.alerts(datetime(2027,1,1)))

    def test_identity(self):
        s=self.store
        self.assertEqual(s.display_name(),'科研工作台')
        rev=s.rev
        row=s.identity(dict(name='海风实验室',rev=0))
        self.assertEqual(s.display_name(),'海风实验室')
        self.assertIn(row,s.state(rev,s.instance)['rows'])
        with self.assertRaises(Conflict):s.identity(dict(name='Conflict',rev=0))
        for name in ('abc/xyz','<script>','x'*33,'abc\ndef'):
            with self.assertRaises(ValueError):s.identity(dict(name=name,rev=row['rev']))
        s.identity(dict(name='',rev=row['rev']))
        self.assertEqual(s.display_name(),'科研工作台')

    def test_midnight(self):
        s=self.store
        self.assertEqual(s.get('schedule')['provider'],'local')
        s.configure({**s.get('schedule'),'provider':''})
        day=now().date()
        r=Reporter(s)
        s.save(dict(kind='note',title='private',body='不要外发'))
        start=datetime.combine(day+timedelta(days=1),datetime.min.time())
        with patch('engines.resolve',return_value=dict(label='AI')),patch('engines.status',return_value={'default':'dsh'}),\
                patch('engines.call',return_value={'summary':'完成概括'}) as call:
            self.assertIsNone(r.next_day(start-timedelta(seconds=1)))
            self.assertEqual(r.next_day(start),str(day))
            r.generate(str(day))
            self.assertEqual(r.next_day(start),str(day))
            r.generate(str(day),True)
            r.generate(str(day),True)
            self.assertEqual(call.call_count,2)
            self.assertNotIn('private',str(call.call_args))
            self.assertNotIn('不要外发',str(call.call_args))
            self.assertIsNone(r.next_day(start))
            self.assertEqual(s.get('daily-'+str(day))['text'],'完成概括')
            self.assertEqual(len(s.alerts(start)),2)
        config=s.get('schedule')
        s.configure({**config,'at':'08:20','provider':'local'})
        self.assertIsNone(r.next_day(start+timedelta(days=1,hours=8,minutes=19)))
        self.assertEqual(r.next_day(start+timedelta(days=1,hours=8,minutes=20)),str(day+timedelta(days=1)))
        with patch('personal.store.now',return_value=start+timedelta(days=3)):
            s.record('p','保存',[])
        self.assertEqual(r.next_day(start+timedelta(days=6)),str(day+timedelta(days=4)))
        s.configure({**s.get('schedule'),'enabled':False})
        self.assertIsNone(r.next_day(start+timedelta(days=6)))

    def test_paper_activity(self):
        s=self.store
        unsub=activity.subscribe(s.record)
        try:
            activity.latex('private-project',{'a.tex':r'\begin{abstract}'+'\nfoo'},
                {'a.tex':r'\begin{abstract}'+'\nPrivate text'},'外部修改前 · 内容','manual')
        finally:unsub()
        metrics=s.metrics(s.born)
        self.assertIn('涉及摘要',metrics['private-project'])
        self.assertIn('LaTeX 采纳外部修改',metrics['private-project'])
        with patch('engines.resolve',return_value={}),patch('engines.call',side_effect=ValueError('sensitive')) as fn:
            result=recap(s.born,metrics,'test')
            self.assertEqual(result['model'],'本机统计')
            self.assertNotIn('sensitive',result['note'])
            self.assertNotIn('private-project',str(fn.call_args))
            self.assertNotIn('Private text',str(fn.call_args))

    def test_cloud(self):
        s=self.store
        safe=self.folder/'mock-drive'
        other=self.folder/'second'
        m=Mirror(s)
        with patch('personal.mirror.TEST',False),patch('personal.mirror.roots',return_value=[safe]):
            s.save(dict(kind='note',title='test'))
            m.tick()
            self.assertFalse(m.status()['pending'])
            s.wallpaper(0,b'fixture')
            with patch('personal.mirror.roots',return_value=[other]):
                m.tick()
                self.assertTrue(m.status()['pending'])
                self.assertFalse(other.exists())
            m.tick()
            dest=m.destination()/m.meta['file']
            self.assertEqual(verify(dest)['revision'],s.rev)
            db=sqlite3.connect(':memory:')
            with zipfile.ZipFile(dest) as z:
                db.deserialize(z.read('desk.sqlite'))
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0],'ok')
            self.assertEqual(db.execute('select image from photo').fetchone()[0],b'fixture')
            self.assertEqual(db.execute("select count(*) from records where kind='note'").fetchone()[0],1)
            db.close()

    def test_chat_adapter(self):
        from http.server import BaseHTTPRequestHandler, HTTPServer
        import threading
        import os
        outbound = []
        class TestRelay(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass
            def do_POST(self):
                outbound.append((self.path,self.rfile.read(int(self.headers['Content-Length'])).decode()))
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(json.dumps(dict(choices=[dict(message=dict(content='{"summary":"隔离测试成功"}'))])).encode())
        with HTTPServer(('127.0.0.1',0),TestRelay) as relay:
            thread = threading.Thread(target=relay.serve_forever,daemon=True)
            thread.start()
            profile = dict(engine='chat',url='http://127.0.0.1:'+str(relay.server_port)+'/v1',
                           key='fixture-only',label='本机测试',model='test-model')
            try:
                with patch('engines.resolve',return_value=profile),patch.dict(os.environ,NO_PROXY='127.0.0.1'):
                    result = recap(self.store.born,{'sensitive-project':{'Word 保存':3}},'mock')
                self.assertEqual(result['text'],'隔离测试成功')
                self.assertEqual(outbound[0][0],'/v1/chat/completions')
                self.assertNotIn('sensitive-project',outbound[0][1])
            finally:
                relay.shutdown()
                thread.join(3)

    def test_extension(self):
        m=Modules()
        handler=Mock(command='POST')
        handler.server.private=True
        fn=Mock()
        m.add('future',fn)
        m.dispatch(handler,'future',{})
        handler.send_error.assert_called_once_with(403)
        fn.assert_not_called()
        self.assertRaises(ValueError,m.add,'future',fn)


if __name__=='__main__':
    unittest.main(verbosity=2)
