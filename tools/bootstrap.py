"""Build the Windows runtime from source and pinned upstream packages."""
from pathlib import Path
import hashlib,io,os,subprocess,sys,shutil,zipfile,venv

ROOT=Path(__file__).resolve().parents[1]
APP=ROOT/'app'
EXE=APP/'tectonic.exe'
URL='https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%400.17.0/tectonic-0.17.0-x86_64-pc-windows-msvc.zip'
SHA='f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f'

def run(*args):
    subprocess.run(args,cwd=ROOT,check=True)

def fetch():
    import requests
    dest=ROOT/'runtime'/'tectonic.zip'
    tmp=dest.with_suffix('.part')
    dest.parent.mkdir(exist_ok=True)
    try:
        sha=hashlib.sha256()
        with requests.get(URL,stream=True,timeout=(15,40)) as resp:
            resp.raise_for_status()
            with tmp.open('wb') as out:
                for block in resp.iter_content(1024*256):
                    sha.update(block)
                    out.write(block)
                    if out.tell()>64*1024**2:raise ValueError('Unexpected download size')
                    print('Downloaded %.1f MB' % (out.tell()/1024**2),end='\r',flush=True)
        if sha.hexdigest()!=SHA:raise ValueError('Invalid Tectonic download')
        tmp.replace(dest)
    finally:tmp.unlink(missing_ok=True)

def tectonic():
    print('Checking Tectonic for Windows x64...',flush=True)
    if not EXE.exists():
        cached=ROOT/'runtime'/'tectonic.zip'
        if not cached.is_file():
            py=ROOT/'.venv'/'Scripts'/'python.exe'
            print('Downloading the 20 MB release archive. To install from disk see README.md.',flush=True)
            try:subprocess.run([py,'-X','utf8',__file__,'--fetch'],cwd=ROOT,timeout=180,check=True)
            except (subprocess.TimeoutExpired,subprocess.CalledProcessError):
                sys.exit('Tectonic unavailable. Put the official ZIP at runtime/tectonic.zip and rerun setup.cmd, or run setup.cmd --no-tex.')
        data=cached.read_bytes()
        if hashlib.sha256(data).hexdigest()!=SHA:
            raise ValueError('Tectonic ZIP checksum mismatch. Check the download.')
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            member,=[n for n in z.namelist() if Path(n).name=='tectonic.exe']
            tmp=EXE.with_suffix('.tmp')
            tmp.write_bytes(z.read(member))
            tmp.replace(EXE)
    run(EXE,'--version')

def wps():
    csc=Path(os.environ['WINDIR'])/'Microsoft.NET'/'Framework64'/'v4.0.30319'/'csc.exe'
    if not csc.is_file():
        print('Optional WPS bridge skipped: install .NET Framework 4.x and rerun setup.')
        return
    run(csc,'/nologo','/optimize+','/codepage:65001','/r:Microsoft.CSharp.dll','/out:'+str(APP/'WpsHost.exe'),str(APP/'WpsHost.cs'))

def main():
    if sys.platform!='win32' or sys.version_info[:2]!=(3,11) or sys.maxsize<2**32:
        sys.exit('Use Python 3.11 x64 on Windows.')
    py=ROOT/'.venv'/'Scripts'/'python.exe'
    if not py.is_file():venv.EnvBuilder(with_pip=True).create(ROOT/'.venv')
    run(py,'-m','pip','install','--disable-pip-version-check','--only-binary=:all:','-r','requirements.txt')
    wps()
    if '--no-tex' not in sys.argv:tectonic()
    if not shutil.which('node'):print('Optional: install Node.js for external reviews and AI CLI adapters.')
    print('Setup complete. Run start.cmd.')

if __name__=='__main__':
    if '--fetch' in sys.argv:fetch()
    else:main()
