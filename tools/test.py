"""Run offline checks without installing or opening the live desktop."""
import os,pathlib,subprocess,sys,tempfile,shutil
ROOT=pathlib.Path(__file__).resolve().parents[1]
APP=ROOT/'app'

def main():
    with tempfile.TemporaryDirectory(prefix='desk-tests-') as tmp:
        env=dict(os.environ,PAPER_TEST_ROOT=tmp,PAPER_PORT='8750')
        subprocess.run([sys.executable,'-X','utf8','-m','unittest','test_engines','personal.selftest',
                        'personal.test_reader','personal.test_papers','personal.test_phd','test_figures'],
                       cwd=APP,env=env,check=True)
        if shutil.which('node'):
            for folder in [APP,APP/'portal']:
                for asset in folder.iterdir():
                    if asset.suffix in {'.cjs','.js','.mjs'}:
                        mode='module' if asset.suffix=='.mjs' or folder.name=='portal' else 'commonjs'
                        subprocess.run(['node','--check','--input-type='+mode],input=asset.read_bytes(),check=True)
            print('JavaScript syntax OK')
        else:print('Node.js not found. Skipping JavaScript syntax checks.')

if __name__=='__main__':main()
