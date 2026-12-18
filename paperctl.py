"""Local client for the paper workbench. Never writes live files or approves drafts."""
import json,sys,argparse,urllib.request,urllib.error,re,os
from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
root=Path(__file__).resolve().parent
testing=os.environ.get('PAPER_TEST_ROOT')
port=int(os.environ.get('PAPER_PORT','8750' if testing else '8740'))
origin='http://127.0.0.1:'+str(port)
client=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def call(url,body=None):
    request=urllib.request.Request(origin+url,headers={'Origin':origin,'X-Desk-Editor':'1','Content-Type':'application/json'},data=json.dumps(body).encode() if body is not None else None)
    try:
        with client.open(request,timeout=210) as r:return json.load(r)
    except urllib.error.HTTPError as e:
        try:msg=json.load(e)['error']
        except Exception:msg='未找到论文或接口未就绪。'
        raise ValueError('HTTP '+str(e.code)+'　'+msg)
    except (OSError,TimeoutError):raise ValueError('无法连接主机或请求超时。请检查工作台，提交超时请用 status 查看状态。')
def main():
    parser=argparse.ArgumentParser(description='论文工作台 · 外部改稿。先在副本修改，提交后由用户在工作台核对。')
    sub=parser.add_subparsers(dest='cmd',required=True)
    sub.add_parser('list',help='列出项目编号和标题')
    checkout=sub.add_parser('checkout',help='取出独立工作副本')
    checkout.add_argument('project');checkout.add_argument('--agent',required=True,help='Codex / Antigravity / DeepSeek 或其他工具名称')
    for key,help in [('check','检查改动范围和分块，预览变化'),('submit','检查并实际排版，提交待审稿'),('status','查询取稿或采纳状态')]:
        c=sub.add_parser(key,help=help);c.add_argument('ticket')
        if key=='submit':c.add_argument('--note',required=True,help='一句话说明本次改动')
    args=parser.parse_args()
    ping=call('/api/ping')
    if ping.get('app')!='PaperLibrary' or Path(ping.get('root','')).resolve()!=Path(testing or root/'workspace').resolve():raise ValueError('端口连接的不是本目录对应的工作台。')
    if args.cmd=='list':
        return [dict(id=x['id'],name=x['title'],kind=x.get('kind','latex'),archived=bool(x.get('archived')),pending=x.get('pending',0)) for x in call('/api/library')['items']]
    if args.cmd=='checkout':
        if not re.fullmatch(r'[a-z0-9-]{5,42}',args.project):raise ValueError('请使用 list 中的论文编号。')
        project=args.project;op='start';body={'agent':args.agent}
    else:
        m=re.fullmatch(r'([a-z0-9-]{5,42})_([0-9a-f]{24})',args.ticket)
        if not m:raise ValueError('请使用 checkout 返回的完整 ticket。')
        project=m[1];op=args.cmd;body={'id':m[2]}
        if op=='submit':body['note']=args.note
    return call('/p/'+project+'/api/external/'+op,body)
if __name__=='__main__':
    try:print(json.dumps(main(),ensure_ascii=False,indent=2))
    except (ValueError,OSError) as exc:
        print(json.dumps({'error':str(exc)},ensure_ascii=False),file=sys.stderr);sys.exit(1)
