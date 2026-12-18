"""Offline fixtures exclusively in a temporary project."""
from pathlib import Path
import tempfile,unittest
from unittest.mock import patch
from common import Conflict,atomic,digest,encoded,version
from project import project
import figure_edits as edit,plot_inbox,plot_sources as scripts,plot_recipe as recipe,plot_pdf,research
from backup import Backup,verify

def spec():
    return dict(kind='line',x=[1.,2.,3.],y=[2.,4.,3.],source='private.csv',source_sha256='test',
                xlabel='Distance (mm)',ylabel='Pressure (Pa)',legend='Reference',title='Group 5')

class FigureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):cls.blob=recipe.render(spec())
    def setUp(self):
        d=tempfile.TemporaryDirectory();self.addCleanup(d.cleanup)
        self.root=Path(d.name).resolve()
        pat=patch.object(plot_inbox,'ROOT',self.root);pat.start();self.addCleanup(pat.stop)
        h=self.root/'fixture'
        atomic(h/'project.json',encoded(dict(main='main.tex',bib='main.bib',id=h.name,sources=[],title='Test')))
        p=self.p=project(h)
        for n in p.FILES:atomic(p.PAPER/n,'Test')
        self.src=p.PAPER/'figures'/'test.pdf'
        atomic(self.src,self.blob)
        self.ref=dict(area='paper',name='figures/test.pdf')
        self.ver=version(p.readfiles())
    def start(self,ref=None):
        ref=ref or self.ref
        s=edit.handle(self.p,'inspect',dict(ref=ref))
        return dict(ref=ref,version=self.ver,key=s['key']),s
    def preview(self,args,s,old='Reference',new='Baseline'):
        ident=next(r['id'] for r in s['labels'] if r['text']==old)
        return edit.handle(self.p,'preview',dict(args,edits=[dict(id=ident,text=new)]))
    def test_pdf_and_original(self):
        args,s=self.start()
        self.assertNotIn('candidate',s)
        t=self.preview(args,s)
        self.assertFalse(self.p.listing())
        r=edit.apply(self.p,t)
        self.assertEqual(self.src.read_bytes(),self.blob)
        self.assertEqual(len(self.p.listing()),1)
        self.assertTrue((self.p.DATA/r['record']).is_file())
        self.assertIn('Baseline',[i['text'] for i in plot_pdf.process(self.p.asset_path('figures/original/'+r['name']).read_bytes())])
        with self.assertRaises(Conflict):edit.apply(self.p,t)
    def test_repeated_edits_vertical_and_chinese(self):
        blob=self.blob
        for text in ['压力 (Pa)','Load (Pa)','Force (Pa)']:
            i=next(r['id'] for r in plot_pdf.process(blob) if r['where'].startswith('竖排'))
            blob,w=plot_pdf.process(blob,{i:text})
            self.assertIn(text.replace(' ',''),[r['text'].replace(' ','') for r in plot_pdf.process(blob)])
    def test_stale_file(self):
        args,s=self.start();t=self.preview(args,s)
        atomic(self.src,recipe.render({**spec(),'title':'Changed'}))
        with self.assertRaises(Conflict):edit.apply(self.p,t)
        self.assertFalse(self.p.listing())
    def test_stale_paper(self):
        args,s=self.start();t=self.preview(args,s)
        atomic(self.p.PAPER/'main.tex','Other')
        with self.assertRaises(Conflict):edit.apply(self.p,t)
        self.assertFalse(self.p.listing())
    def test_number_unit_and_formula(self):
        for old,new in [('Group 5','Group 6'),('8 mm','8 cm'),('x $L$','x $P$'),('−2%','2%')]:
            with self.assertRaises(ValueError):edit.edits_for(dict(mode='pdf',labels=[dict(id=1,text=old)]),[dict(id=1,text=new)])
    def test_prompt_scope(self):
        src=edit.load_source(self.p,self.ref)
        with patch.object(edit.engines,'resolve',return_value={}),patch.object(edit.engines,'call',return_value=dict(edits=[dict(id=2,text='Unexpected')])) as m:
            with self.assertRaises(ValueError):edit.suggest(src,dict(task='shorten',ids=[1]))
            self.assertNotIn('Reference',m.call_args.args[1])
            self.assertNotIn('test.pdf',m.call_args.args[1])
    def test_language_literals(self):
        for ext,source in [('.m',"xlabel('Reference');"),('.r','xlab("Reference")'),('.py',"a.set_title('Reference')")]:
            edited=scripts.inspect_code(source.encode(),ext,{1:'Test'})
            self.assertEqual(edited.decode(),source.replace('Reference','Test'))
    def test_scoped_import_and_link(self):
        inbox=self.root/'绘图脚本待导入'/self.p.HOME.name
        source=b"def plot():\n ax.legend([tr('Reference', 'old')])\ndef other():\n ax.set_title('Reference')\n"
        atomic(inbox/'plot.py',source)
        atomic(inbox/'index.json',encoded({digest(self.blob):dict(name='plot.py',scope='plot',hash=digest(source))}))
        args,s=self.start()
        self.assertFalse(s['candidate']['ready'])
        with self.assertRaises(Conflict):edit.handle(self.p,'import',dict(args,hash='stale'))
        name=edit.handle(self.p,'import',dict(args,hash=digest(source)))['name']
        args,s=self.start(dict(self.ref,link=name))
        r=edit.apply(self.p,self.preview(args,s))
        self.assertEqual((self.p.DATA/name).read_bytes(),source)
        self.assertEqual((self.p.DATA/r['code']).read_bytes(),source.replace(b'Reference',b'Baseline',1))
        bk=Backup(self.p);bk.pack(bk.signature())
        files=verify(bk.latest)['files']
        for k in ['data/'+name,'data/'+r['code'],'data/'+r['record'],'paper/figures/test.pdf','paper/figures/original/'+r['name']]:
            self.assertIn(k,files)
    def test_inert_script(self):
        raw=b"raise RuntimeError('must never execute')\nax.text(0,1,'Reference')\n"
        research.put(self.p,'test.py',raw)
        args,s=self.start(dict(area='data',name='test.py'))
        r=edit.apply(self.p,self.preview(args,s))
        self.assertEqual((self.p.DATA/r['code']).read_bytes(),raw.replace(b'Reference',b'Baseline'))
        self.assertEqual((self.p.DATA/'test.py').read_bytes(),raw)
    def test_chart_replay_and_insertion(self):
        research.put(self.p,'a.csv',b'x,y\n1,2\n2,3\n')
        a=research.generate(self.p,dict(name='a.csv',kind='scatter'))
        old=(self.p.DATA/a['code']).read_bytes()
        self.assertIn(b'def draw(spec)',old)
        self.assertFalse(recipe.parse(old+b'print(3)'))
        args,s=self.start(dict(area='data',name=a['code']))
        r=edit.apply(self.p,self.preview(args,s,'y','Height'))
        b=research.generate(self.p,dict(name=r['name'],kind='image'))
        args,s=self.start(dict(area='paper',name=b['figure']))
        self.assertEqual(s['mode'],'chart')
        r=edit.apply(self.p,self.preview(args,s,'Height','Depth'))
        self.assertEqual(recipe.parse((self.p.DATA/r['code']).read_bytes())['y'],[2.,3.])
        self.assertEqual((self.p.DATA/a['code']).read_bytes(),old)
    def test_word_chart(self):
        self.p.kind='word'
        research.put(self.p,'a.csv',b'x,y\na,1\nb,3\n')
        a=research.generate(self.p,dict(name='a.csv',kind='bar'))
        args,s=self.start(dict(area='data',name=a['code']))
        r=edit.apply(self.p,self.preview(args,s,'y','Count'))
        self.assertTrue((self.p.DATA/r['name']).read_bytes().startswith(b'\x89PNG'))
    def test_zip_scripts_opt_in(self):
        import io,zipfile,common
        pack=io.BytesIO()
        with zipfile.ZipFile(pack,'w') as z:
            z.writestr('article/main.tex',r'\documentclass{article}')
            z.writestr('tools/charts.py',b'raise RuntimeError()')
        main,ignored=common.unpack(pack.getvalue(),self.root/'skip','')
        self.assertEqual((main,ignored),('main.tex',['tools/charts.py']))
        main,ignored=common.unpack(pack.getvalue(),self.root/'keep','',self.p.DATA)
        self.assertEqual((main,ignored),('main.tex',[]))
        self.assertTrue((self.p.DATA/'绘图代码/ZIP/tools/charts.py').exists())
        self.assertFalse(list((self.root/'keep').rglob('*.py')))
    def test_untrusted_path(self):
        with self.assertRaises(ValueError):self.start(dict(area='data',name='../other.py'))
        with self.assertRaises(ValueError):self.start(dict(self.ref,link='../other.py'))
