"""Local PDF sidecars. Only public index locations on supported publishers are fetched."""
import re
import time
from urllib.parse import urlsplit, urljoin

import requests

from common import atomic, digest
from .scholar import HEADERS, arxiv_id
from .sources import link

MAX_BYTES = 40*1024**2
HOSTS = frozenset("""
arxiv.org www.arxiv.org ntrs.nasa.gov aclanthology.org proceedings.mlr.press
openaccess.thecvf.com papers.nips.cc proceedings.neurips.cc www.jmlr.org jmlr.org
www.nature.com nature.com link.springer.com www.mdpi.com mdpi-res.com
journals.plos.org journals.aps.org royalsocietypublishing.org www.frontiersin.org
www.sciencedirect.com www.cambridge.org pubs.aip.org academic.oup.com
www.jstage.jst.go.jp iopscience.iop.org www.pnas.org pmc.ncbi.nlm.nih.gov
akademiabaru.com semarakilmu.com.my www.annualreviews.org
www.science.org ieeexplore.ieee.org dl.acm.org onlinelibrary.wiley.com
""".split())


def supported(url):
    if not link(url) or url!=link(url):
        return False
    u = urlsplit(url)
    if u.scheme!='https' or u.hostname not in HOSTS:
        return False
    if u.hostname in ('arxiv.org','www.arxiv.org'):
        return bool(arxiv_id(url) and u.path.startswith('/pdf/'))
    if u.hostname=='ntrs.nasa.gov':
        return bool(re.fullmatch(r'/api/citations/\d+/downloads/[\w.-]+\.pdf',u.path))
    return True


def validate(blob):
    if not 128<=len(blob)<=MAX_BYTES or not re.match(rb'%PDF-\d\.\d',blob):
        raise ValueError('请选择有效的 PDF 文件，最大 40 MB。')
    trailer = re.search(rb'startxref\s+(\d{1,10})\s+%%EOF\s*$',blob[-4096:])
    if not trailer or int(trailer[1])>=len(blob) or not re.search(rb'\d{1,10}\s{1,10}\d{1,5}\s{1,10}obj\b',blob[:262144]):
        raise ValueError('PDF 内容不完整，请检查原文件。')


def fetch_pdf(url):
    start = time.monotonic()
    for _ in range(3):
        if not supported(url) or time.monotonic()-start>28:
            break
        with requests.get(url,headers=HEADERS,stream=True,timeout=(6,14),allow_redirects=False) as response:
            if response.is_redirect:
                url = urljoin(url,response.headers['Location'])
                continue
            if response.status_code!=200 or int(response.headers.get('Content-Length',0))>MAX_BYTES:
                break
            buf = bytearray()
            for chunk in response.iter_content(65536):
                if len(buf)+len(chunk)>MAX_BYTES or time.monotonic()-start>36:
                    raise ValueError()
                buf.extend(chunk)
                if len(buf)>=5 and not buf.startswith(b'%PDF-'):
                    raise ValueError()
            validate(buf)
            return bytes(buf)
    raise ValueError()


def download(row):
    for url in [p for p in row['pdfs'] if supported(p)][:2]:
        try:
            return fetch_pdf(url),url
        except (requests.RequestException,ValueError):
            continue
    raise ValueError('公开地址未返回可用 PDF。可重试，或从原文页取得后自行补充。')


class Files:
    def __init__(self, folder):
        self.folder = folder
        if folder.resolve()==folder.absolute():
            folder.mkdir(exist_ok=True,parents=True)

    def path(self,row):
        name = row.get('filename','')
        if not re.fullmatch(r'[\w .-]{1,112}\.pdf',name,re.UNICODE):
            raise ValueError('无效的全文文件名。')
        p = self.folder/name
        if p.resolve()!=p.absolute():
            raise ValueError('全文路径不可用。')
        return p

    def present(self,row):
        try:
            return bool(row.get('filename')) and self.path(row).stat().st_size==row['size']
        except (OSError,ValueError):
            return False

    def save(self,row,blob,origin):
        validate(blob)
        stem = re.sub(r'[^\w.-]+',' ',row['title']).strip()[:66]
        checksum = digest(blob)
        meta = dict(filename=f"{row['year']} {stem} {row['id'][-12:]}-{checksum[:10]}.pdf",
                    size=len(blob),checksum=checksum,origin=origin)
        path = self.path(meta)
        if path.exists():
            if path.stat().st_size!=len(blob) or digest(path.read_bytes())!=checksum:
                raise ValueError('本机已有同名文件，请先检查。')
        else:
            atomic(path,blob)
        return meta

    def read(self,row):
        if not self.present(row):
            raise FileNotFoundError()
        blob = self.path(row).read_bytes()
        if digest(blob)!=row['checksum']:
            raise ValueError('本机 PDF 已变化，请检查原文件。')
        return blob
