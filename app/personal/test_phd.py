"""Offline tests using temporary storage and an isolated Drive fixture."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
import io
import json
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from common import Conflict, digest
from . import phd_files as fs
from .mirror import bundle
from .phd import Cabinet,version
from .store import Store


def ref(d):
    return dict(id=d['id'],rev=d['rev'])


class PhDTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for env in (patch.object(fs,'TEST',True),patch.object(fs,'ROOT',self.root)):
            env.start()
            self.addCleanup(env.stop)
        self.store = Store(self.root/'local')
        self.addCleanup(self.store.db.close)
        self.cloud = self.root/'mock-cloud'/'科研工作台备份'/'个人工作台'
        self.cloud.mkdir(parents=True)
        self.marker = self.cloud/'desk-id.txt'
        self.marker.write_text('my-drive')
        self.cab = Cabinet(self.store,self.root/fs.NAME,SimpleNamespace(meta={'binding':'my-drive'}))
        self.mirror = self.cab.backup

    def upload(self,blob=b'one',**kw):
        return self.cab.upload(dict({'stage':'proposal','shelf':'mine','name':'开题报告.docx'},**kw),blob)

    def test_stage_and_type_separation(self):
        d = self.upload(shelf='template')['doc']
        self.assertEqual(self.cab.listing({})['order'][:3],['proposal','midterm','thesis'])
        personal = self.cab.copy(dict(**ref(d),stage='proposal',shelf='mine',title='自己的报告'))
        self.assertNotEqual(d['id'],personal['id'])
        self.assertEqual(self.cab.download(d)[0],self.cab.download(personal)[0])
        self.upload(b'two',**ref(personal),current='1')
        self.assertEqual(self.cab.download(d)[0],b'one')
        self.assertEqual(self.cab.download(personal)[0],b'two')
        self.assertFalse(self.upload(stage='midterm')['duplicate'])

    def test_older_and_pinned(self):
        new = self.upload(modified='1790000000000')['doc']
        old = self.upload(b'older',name='旧稿.docx',modified='1680000000000',**ref(new))['doc']
        self.assertEqual((old['head'],len(old['versions'])),(1,2))
        self.assertEqual(self.cab.download(dict(id=old['id'],v='2')),(b'older','旧稿.docx'))
        pinned = self.cab.edit(dict(**ref(old),head=2))
        newer = self.upload(b'three',modified='1795000000000',**ref(pinned))['doc']
        self.assertEqual(newer['head'],2)
        explicit = self.upload(b'four',**ref(newer),current='1')['doc']
        self.assertEqual(explicit['head'],4)
        self.assertEqual(self.cab.download(dict(id=explicit['id'],v=1))[0],b'one')

    def test_same_name_and_dedup(self):
        self.upload()
        self.assertTrue(self.upload(name='副本-修订稿.docx')['elsewhere'])
        self.assertTrue(self.upload()['duplicate'])
        d = self.upload(b'different')['doc']
        self.assertEqual(len(d['versions']),2)
        self.assertEqual(len(self.cab.listing({})['docs']),1)
        self.assertEqual(self.store.get('phd-index')['count'],1)

    def test_archive_edit_conflict(self):
        d = self.upload()['doc']
        archived = self.cab.edit(dict(**ref(d),title='开题 2025',note='A',state='已提交',archived=True))
        self.assertEqual(self.store.get('phd-index')['count'],0)
        self.assertRaises(Conflict,self.cab.edit,dict(**ref(d),note='overwrite'))
        self.assertRaises(Conflict,self.upload,b'old',**ref(d))
        live = self.cab.edit(dict(**ref(archived),archived=False))
        self.assertEqual(self.upload(b'newer',**ref(live))['doc']['head'],1)
        self.assertEqual(live['note'],'A')
        self.assertRaises(Conflict,self.cab.edit,dict(**ref(live),note='stale'))

    def test_traversal_and_unsafe_inputs(self):
        for name in ('../other.pdf','a/b.pdf','a\\b.pdf','NUL.docx','a.pdf:evil.exe','file.ps1','~$a.docx','.hi.docx'):
            self.assertRaises(ValueError,self.upload,name=name)
        self.assertRaises(ValueError,self.upload,b'')
        self.assertRaises(ValueError,self.upload,stage='..')
        self.assertRaises(ValueError,self.upload,shelf='private')
        self.assertRaises(ValueError,self.cab.download,dict(id='../example'))
        d = self.upload()['doc']
        self.assertRaises(ValueError,self.upload,b'file',name='a.zip',**ref(d))
        self.assertRaises(ValueError,self.cab.download,dict(id=d['id'],v='../2'))
        self.assertRaises(ValueError,self.cab.edit,dict(**ref(d),head=100))

    def test_upload_race(self):
        with ThreadPoolExecutor(5) as pool:
            results = list(pool.map(lambda _:self.upload(),range(10)))
        self.assertEqual(sum(not r['duplicate'] for r in results),1)

    def test_mirror_disconnect_backup_and_restart(self):
        d = self.upload()['doc']
        d = self.upload(b'edited-body-fixture',**ref(d),current='1')['doc']
        self.marker.write_text('not-my-drive')
        self.mirror.tick()
        self.assertTrue(self.mirror.status()['pending'])
        self.assertFalse((self.cloud/fs.NAME).exists())
        self.marker.write_text('my-drive')
        self.mirror.tick()
        self.assertFalse(self.mirror.status()['pending'])
        self.assertEqual(self.mirror.status()['count'],2)
        folder = self.cloud/fs.NAME
        data = json.loads((folder/fs.INDEX).read_bytes())['documents'][0]
        self.assertEqual(data,d)
        for v in d['versions']:
            self.assertEqual(digest((folder/v['path']).read_bytes()),v['hash'])
        v = version(d)
        target = folder/v['path']
        target.unlink()
        self.mirror.tick()
        self.assertEqual(digest(target.read_bytes()),v['hash'])
        with ZipFile(io.BytesIO(bundle(self.store)[1])) as z:
            raw = z.read('desk.sqlite')
            self.assertNotIn(b'edited-body-fixture',raw)
            db = sqlite3.connect(':memory:')
            db.deserialize(raw)
            self.assertEqual(json.loads(db.execute('SELECT data FROM phd_docs').fetchone()[0]),d)
            db.close()
        other = Cabinet(self.store,self.cab.folder,self.cab.backup.personal)
        self.assertEqual(other.download(d)[0],b'edited-body-fixture')

    def test_mirror_never_overwrites_conflict(self):
        d = self.upload()['doc']
        self.mirror.tick()
        path = self.cloud/fs.NAME/version(d)['path']
        path.write_bytes(b'unexpected')
        self.mirror.tick()
        self.assertTrue(self.mirror.status()['pending'])
        self.assertEqual(path.read_bytes(),b'unexpected')
        self.assertEqual(self.cab.download(d)[0],b'one')
        (self.cab.folder/version(d)['path']).write_bytes(b'broken')
        self.assertRaises(ValueError,self.cab.download,d)

    def test_editor_snapshot_is_explicit(self):
        self.cab.editor = SimpleNamespace(create=lambda *args:dict(id='w-123456789abc',type='word'),
                                          export=lambda link:(b'edited','.docx'))
        d = self.upload()['doc']
        linked = self.cab.project(dict(**ref(d),action='create'))['doc']
        self.assertEqual(self.cab.download(linked)[0],b'one')
        saved = self.cab.project(dict(**ref(linked),action='snapshot'))['doc']
        self.assertEqual((saved['head'],saved['project']['base']),(2,2))
        other = self.cab.edit(dict(**ref(saved),head=1))
        self.assertRaises(Conflict,self.cab.project,dict(**ref(other),action='snapshot'))
        template = self.upload(shelf='template')['doc']
        self.assertRaises(ValueError,self.cab.project,dict(**ref(template),action='create'))

    def test_missing_file_does_not_block_next(self):
        ok = self.upload(b'valid',name='other.txt')['doc']
        bad = self.upload(b'incomplete')['doc']
        (self.cab.folder/version(bad)['path']).unlink()
        self.mirror.tick()
        status = self.mirror.status()
        self.assertTrue(status['pending'])
        self.assertEqual(status['verified'],1)
        self.assertIn('开题报告',status['issues'][0])
        self.assertEqual((self.cloud/fs.NAME/version(ok)['path']).read_bytes(),b'valid')
        self.upload(b'incomplete')
        self.mirror.tick()
        self.assertFalse(self.mirror.status()['pending'])

    def test_same_template_multiple_named_drafts(self):
        template = self.upload(shelf='template')['doc']
        for title in ('申请表 · 张三','申请表 · 李四'):
            self.cab.copy(dict(**ref(template),stage='proposal',shelf='mine',title=title))
        self.assertEqual(self.store.get('phd-index')['count'],3)

    def test_empty_catalog_initialization(self):
        self.mirror.tick()
        path = self.cloud/fs.NAME/fs.INDEX
        self.assertEqual(json.loads(path.read_bytes())['documents'],[])
        path.write_text('previous contents')
        self.mirror.tick()
        self.assertEqual(path.read_text(),'previous contents')
        self.assertTrue(self.mirror.status()['pending'])
