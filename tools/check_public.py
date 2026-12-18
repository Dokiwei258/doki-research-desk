"""Review the Git index. Read-only and offline. An allow-list, not a secret scanner guarantee."""
import re,subprocess,sys
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
ALLOWED=re.compile(
    r'(?:README\.md|SECURITY\.md|AGENTS\.md|LICENSE|\.gitignore|\.gitattributes|'
    r'package(?:-lock)?\.json|requirements\.txt|setup\.cmd|start\.cmd|paperctl\.py|'
    r'tools/[\w-]+\.py|docs/[\w-]+\.md|app/(?:[\w-]+\.(?:js|py|css|html|mjs|cjs|pyw)|fonts\.conf|WpsHost\.cs)|'
    r'app/portal/(?:[\w-]+\.(?:js|css)|lake\.svg)|app/personal/(?:[\w-]+\.py|months\.json|build_calendar\.ps1))')
PATTERNS={
    'user directory':r'(?i)[a-z]:[\\/]+Users[\\/]+[^/\\\s]+',
    'private host':r'(?i)\b[\w-]+\.tail[a-z0-9]+\.ts\.net\b',
    'private key':r'-----BEGIN [A-Z ]{0,16}PRIVATE KEY-----',
    'likely credential':r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,}|sk-[a-zA-Z0-9_-]{24,}|AIza[\w-]{30,})',
    'password URL':r'https?://[^/\s:@]+:[^/\s@]+@',
    'private settings':r'(?i)(?:api[_-]?key|authorization|password)\s*[:=]\s*["\x27][\w.-]{22,}["\x27]',
}

def git(*args):return subprocess.check_output(['git',*args],cwd=ROOT)
def main():
    records=git('ls-files','-s','-z').decode('utf-8').strip('\0').split('\0')
    if not records[0]:sys.exit('Stage the intended sources before checking.')
    flags=[]
    for entry in records:
        meta,name=entry.split('\t',1)
        mode,oid,stage=meta.split()
        if not ALLOWED.fullmatch(name) or stage!='0' or mode not in ('100644','100755'):
            flags.append((name,'unexpected entry'));continue
        blob=git('cat-file','blob',oid)
        if b'\x00' in blob or len(blob)>1024**2:
            flags.append((name,'binary or oversized file'));continue
        try:text=blob.decode('utf-8-sig')
        except UnicodeError:
            flags.append((name,'invalid text'));continue
        for kind,pattern in PATTERNS.items():
            if re.search(pattern,text):flags.append((name,kind))
    for name,reason in flags:print(reason,name)
    if flags:sys.exit('Review blocked entries before publishing.')
    print('Checked',len(records),'text files in the index. Review content and history manually too.')

if __name__=='__main__':main()
