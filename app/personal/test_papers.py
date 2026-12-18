"""Offline tests for literature search, persistence and local PDF storage."""
import io
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from common import Conflict
from . import scholar, paper_ai, paper_files, mirror
from .papers import Papers
from .store import Store

PDF = b'%PDF-1.6\n1 0 obj\n'+b'fixture-pdf-body '*12+b'\nendobj\nstartxref\n9\n%%EOF\n'
URL = 'https://arxiv.org/pdf/1706.03762'
TITLE = 'Tree cover in urban parks'


def sample(**changes):
    r = scholar.record('OpenAlex',TITLE,2020,['A B'],doi='10.1234/TEST',pdfs=[URL])
    return dict(r,topic='生态学',note='题录相关',**changes) if 'topic' not in changes else dict(r,note='',**changes)


class PaperTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = Store(self.root/'desk')
        self.addCleanup(self.store.db.close)
        self.service = Papers(self.store,self.root/'全文')

    def add(self,*rows):
        with self.store.transaction():
            ids,_ = self.service.collect(rows or [sample()],'job')
        return self.service.detail(dict(id=ids[0]))

    def test_openalex(self):
        data = dict(results=[dict(title=TITLE,id='https://openalex.org/W1',publication_year=2018,
                                  abstract_inverted_index={'test':[1],'One':[0]},authorships=[],
                                  locations=[dict(pdf_url=URL,is_oa=True),dict(pdf_url=URL+'1',is_oa=False)])])
        with patch.object(scholar,'fetch',return_value=json.dumps(data).encode()):
            row = next(scholar.openalex('parks',2017,2020))
        self.assertEqual(row['abstract'],'One test')
        self.assertEqual(row['pdfs'],[URL])

    def test_crossref_and_arxiv(self):
        data = dict(message=dict(items=[dict(title=[TITLE],DOI='10.1234/TEST',
                issued={'date-parts':[[2021,1]]},abstract='<p>Data</p>',author=[dict(given='A',family='B')])]))
        feed = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/1706.03762v2</id><published>2017-03</published><title>Research</title></entry></feed>'
        with patch.object(scholar,'fetch',side_effect=[json.dumps(data).encode(),feed]):
            r = next(scholar.crossref('test',0,0))
            p = next(scholar.preprints('test',0,0))
        self.assertEqual((r['doi'],r['authors'],r['abstract']),('10.1234/test',['A B'],'Data'))
        self.assertEqual(p['pdfs'],[URL+'v2'])

    def test_sources_degrade_and_years(self):
        with patch.object(scholar,'openalex',return_value=[sample(),sample(year=2017,doi='10.1234/old')]), \
             patch.object(scholar,'crossref',return_value=[sample(sources=['Crossref'])]), \
             patch.object(scholar,'preprints',side_effect=TimeoutError()):
            rows,failed = scholar.search('test',2019,2021)
        self.assertEqual(failed,['arXiv'])
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['sources'],['OpenAlex','Crossref'])

    def test_ai_references(self):
        response = dict(items=[dict(id=-1),dict(id=True),dict(id=20),
                        dict(id=1,topic='测试',note='test',title='假的',doi='10.1234/fake'),dict(id=1)])
        with patch('engines.call',return_value=response):
            out = paper_ai.select({},'test',[sample()],3)
        self.assertEqual(len(out),1)
        self.assertEqual((out[0]['title'],out[0]['doi']),(TITLE,'10.1234/test'))
        with patch('engines.call',return_value=dict(query='https://example.com',first=2021,last=2020)):
            self.assertRaises(ValueError,paper_ai.plan,{},'test')

    def test_versions_and_titles(self):
        self.add(sample(doi='',arxiv='1706.03762v1'),sample(title='Other',doi='',arxiv='1706.03762v3'),
                 sample(title='Tree-cover in urban parks!',doi=''))
        self.assertEqual(len(self.service.listing({})['items']),1)

    def test_merging_and_conflict(self):
        item = self.add()
        stamp = self.store.rev
        self.service.edit(dict(id=item['id'],edit=0,topic='自己分类',memo='笔记',read=True,star=True))
        self.assertRaises(Conflict,self.service.edit,dict(id=item['id'],edit=0,memo='overwrite'))
        again = self.add(sample(title='Reformatted title',sources=['Crossref']))
        self.assertEqual((again['id'],again['topic'],again['memo'],again['read'],again['star']),
                         (item['id'],'自己分类','笔记',True,True))
        feed = self.store.state(stamp,self.store.instance)['rows']
        self.assertEqual([i['kind'] for i in feed],['paper-index'])
        self.assertNotIn('笔记',str(feed))
        self.service.edit(dict(id=again['id'],edit=again['edit'],archived=True))
        self.assertEqual(self.store.get('paper-index')['count'],0)

    def test_file_rules(self):
        for url in ('https://127.0.0.1/paper.pdf','https://arxiv.org.bad.org/pdf/1706.03762',
                    'http://arxiv.org/pdf/1706.03762','https://arxiv.org/abs/1706.03762',
                    'https://arxiv.org@local.test/','file:///paper.pdf'):
            self.assertFalse(paper_files.supported(url))
        self.assertTrue(paper_files.supported(URL))
        item = self.add()
        for blob in (b'html',b'%PDF-1.3'+b'a'*512):
            self.assertRaises(ValueError,self.service.attach,item,blob)
        self.assertRaises(ValueError,self.service.pdf,dict(id='../notes'))
        self.service.attach(item,PDF)
        self.assertRaises(Conflict,self.service.attach,item,PDF)
        self.assertEqual(self.service.pdf(item)[0],PDF)
        self.service.files.path(self.service.detail(item)).unlink()
        self.assertFalse(self.service.detail(item)['saved'])
        self.assertRaises(FileNotFoundError,self.service.pdf,item)

    def test_retry(self):
        item = self.add()
        with patch.object(paper_files,'download',side_effect=[ValueError(),(PDF,URL)]):
            self.service.fetch(item,False)
            self.assertTrue(self.service.detail(item)['fileError'])
            self.service.fetch(item,False)
            self.assertTrue(self.service.detail(item)['saved'])
            self.assertRaises(Conflict,self.service.fetch,item,False)

    def test_cloud_only_metadata(self):
        r = self.add()
        self.service.attach(r,PDF)
        self.service.edit(dict(id=r['id'],edit=0,memo='标记'))
        with patch.object(mirror,'TEST',True),patch.object(mirror,'ROOT',self.root):
            sync = mirror.Mirror(self.store)
            sync.tick()
            path = sync.destination()/sync.meta['file']
            self.assertFalse(sync.status()['pending'])
        with ZipFile(path) as z:
            self.assertEqual(set(z.namelist()),{'manifest.json','desk.sqlite'})
            raw = z.read('desk.sqlite')
            self.assertNotIn(b'fixture-pdf-body',raw)
            db = sqlite3.connect(':memory:')
            db.deserialize(raw)
            data = json.loads(db.execute('SELECT data FROM papers').fetchone()[0])
            db.close()
            self.assertEqual((data['memo'],data['doi'],data['topic']),('标记','10.1234/test','生态学'))

    def test_job_and_recovery(self):
        with patch('engines.resolve',return_value={'label':'AI'}), \
             patch.object(paper_ai,'plan',return_value=('parks',0,0)), \
             patch.object(paper_ai,'select',side_effect=ValueError('private error')), \
             patch.object(scholar,'search',return_value=([sample()],[])):
            job = self.service.start(dict(prompt='research',provider='mock',limit=3))
            self.assertTrue(self.service.gate.acquire(timeout=3))
            self.service.gate.release()
        result = self.store.get(job['id'])
        self.assertEqual(result['phase'],'ready')
        self.assertNotIn('private error',result['info'])
        self.assertEqual(self.service.listing({})['items'][0]['topic'],'待筛选')
        with self.store.transaction():
            self.store.put('paper-job-test','paper-job',dict(phase='rank'))
        Papers(self.store,self.root/'全文')
        self.assertEqual(self.store.get('paper-job-test')['phase'],'error')
        self.assertRaises(ValueError,self.service.start,dict(prompt='test',limit=50))


if __name__=='__main__':
    unittest.main()
