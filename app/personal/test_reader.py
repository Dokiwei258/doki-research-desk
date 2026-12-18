"""Offline tests. Run python -m unittest personal.test_reader from app/."""
import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import engines
from common import Conflict
from .beijing import BeijingClock
from .briefs import Briefs
from .mirror import bundle
from .sources import extract, link, relevance
from .store import Store


class ReaderTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Store(Path(folder.name))
        self.addCleanup(self.store.db.close)
        self.service = Briefs(self.store)
        self.profile = dict(engine='dsh',mode='account',model='deepseek-flash',label='Test')

    def test_search_only(self):
        with patch('engines.tools',return_value={'node':'node'}):
            cmd = engines.ds_cmd(self.profile,{},self.store.folder,news_search=True)
            config = json.loads((self.store.folder/'paper.yml').read_bytes())
            by_id = {x['id']:x for x in config}
            self.assertIn('--json',cmd)
            self.assertIn('read-only',cmd)
            self.assertTrue(by_id['tool-web']['config']['search'])
            self.assertFalse(by_id['tool-web']['config']['fetch'])
            for key in ('tool-bash','tool-pwsh','tool-fs','tool-subagent'):
                self.assertTrue(by_id[key]['disabled'])
            self.assertRaises(ValueError,engines.ds_cmd,dict(self.profile,mode='api'),{},
                              self.store.folder,news_search=True)

    def test_sources(self):
        rows = [
            dict(type='tool_call',tool='web_search',callId='a'),
            dict(type='tool_result',callId='a',status='completed',result=(
                'Sources:\n- [Question](https://www.zhihu.com/question/1?utm_source=a) — Paragraph\n'
                '- [Duplicate](https://www.zhihu.com/question/1#2) — same\n'
                '- [Other](https://zhihu.com.example.org/post) — other\n'
                '- [Note](https://www.xiaohongshu.com/discovery/item/2) — IMG: notes\n'
                '- [Archive](https://www.zhihu.com/question/3) — more')),
            dict(type='final',text='{"image":"library","url":"https://www.zhihu.com/made-up"}')]
        raw = '\n'.join(map(json.dumps,rows)).encode()
        out,kw = extract(raw,['red','zhihu'],8)
        self.assertEqual([r['title'] for r in out],['Note','Question','Archive'])
        self.assertTrue(out[0]['imageText'])
        self.assertEqual(kw,'library')
        self.assertEqual(len(extract(raw,['zhihu'],5)[0]),2)
        self.assertEqual(len(extract(raw,[],8)[0]),4)
        self.assertEqual(extract(json.dumps(rows[-1]),[],8)[0],[])
        for url in ('javascript:alert(1)','file:///foo','https://example.org@localhost/x',
                    'https://host.local/x','http://127.0.0.1/'):
            self.assertEqual(link(url),'')
        self.assertFalse(relevance({'title':'Birds (Source: Library of Congress)'},'library'))
        self.assertTrue(relevance({'title':'Library books'},'library'))

    def generate(self, **overrides):
        body = dict(prompt='公开测试',sites=['zhihu'],pictures=True,provider='dsh')
        body.update(overrides)
        with patch('engines.resolve',return_value=self.profile):
            meta = self.service.start(body)
        self.assertTrue(self.service.gate.acquire(timeout=3))
        self.service.gate.release()
        return self.store.get(meta['id'])

    def test_sync_export_remove(self):
        articles = [dict(title='News',source='知乎',excerpt='Excerpt',url='https://www.zhihu.com/1')]
        with patch('personal.sources.search',return_value=(articles,'library')), \
                patch('engines.call',return_value=dict(title='Title',summary='Hello [1]',items=[])), \
                patch('personal.sources.photos',return_value=[({'title':'Library'},b'jpeg')]):
            item = self.generate()
        self.assertEqual(item['phase'],'ready')
        self.assertEqual(self.service.detail(item)['summary'],'Hello [1]')
        self.assertEqual(self.service.photo({'id':item['id'],'part':'1'}),b'jpeg')
        self.assertNotIn('articles',item)
        state = self.store.state(0,self.store.instance)
        self.assertTrue(any(v['id']==item['id'] for v in state['rows']))
        _,archive = bundle(self.store)
        with ZipFile(io.BytesIO(archive)) as z,sqlite3.connect(':memory:') as db:
            self.addCleanup(db.close)
            db.deserialize(z.read('desk.sqlite'))
            self.assertEqual(db.execute('SELECT count(*) FROM brief_data').fetchone()[0],2)
        self.assertRaises(Conflict,self.service.remove,dict(item,rev=0))
        self.service.remove(item)
        self.assertRaises(FileNotFoundError,self.service.detail,item)
        self.assertEqual(self.store.state(item['rev'],self.store.instance)['rows'][0]['kind'],'deleted')

    def test_no_sources(self):
        with patch('personal.sources.search',return_value=([],'')),patch('engines.call') as model:
            self.assertEqual(self.generate()['phase'],'error')
            model.assert_not_called()
        self.assertRaises(ValueError,self.service.start,dict(prompt=' '))
        self.assertRaises(ValueError,self.service.start,dict(prompt='topic',sites=['not a site']))

    def test_no_ai(self):
        with patch('personal.sources.search',return_value=([dict(title='A',url='https://zhihu.com/a',
                source='知乎',excerpt='Test')],'')),patch('engines.call',side_effect=ValueError('private data')):
            result = self.generate(pictures=False)
        self.assertNotIn('private data',str(result))
        self.assertEqual(result['phase'],'ready')
        self.assertFalse(self.service.detail(result)['summary'])

    def test_restart(self):
        key = 'brief-'+'0'*32
        with self.store.transaction():
            self.store.put(key,'brief',dict(phase='search'))
        Briefs(self.store)
        self.assertEqual(self.store.get(key)['phase'],'error')

    def test_clock(self):
        clock = BeijingClock()
        with patch('personal.beijing.monotonic',return_value=23), \
                patch('personal.beijing.sample',side_effect=[TimeoutError(),(1000,22)]) as fetch:
            clock.refresh()
            self.assertEqual(clock.read()['ms'],1001000)
            self.assertEqual(clock.read()['source'],'worldtime.timezone.io')
            self.assertEqual(fetch.call_count,2)
        with patch('personal.beijing.monotonic',return_value=2000), \
                patch('personal.beijing.sample',side_effect=TimeoutError()):
            clock.refresh()
            self.assertFalse(clock.read()['source'])
