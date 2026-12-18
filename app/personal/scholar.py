"""Academic indexes supply bibliographic facts. Model output is never used as a URL."""
from concurrent.futures import ThreadPoolExecutor
from html import unescape
import json
import re
import threading
import time
import unicodedata
from urllib.parse import quote
from xml.etree import ElementTree

import requests

from .sources import link, text

ARXIV = r'(?:[a-z-]+(?:\.[a-z-]+)?/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?'
DOI = r'10\.\d{4,9}/[^\s"<>\\]+'
HEADERS = {'User-Agent':'DokiPaperDesk/1.0 (personal academic library)'}
arxiv_lock = threading.Lock()
arxiv_next = 0.0


def fetch(url, params):
    with requests.get(url, params=params, headers=HEADERS, stream=True, timeout=(6,16),
                      allow_redirects=False) as response:
        if response.status_code != 200:
            raise ValueError()
        buf = bytearray()
        start = time.monotonic()
        for part in response.iter_content(65536):
            buf.extend(part)
            if len(buf)>8*1024**2 or time.monotonic()-start>28:
                raise ValueError()
        return bytes(buf)


def plain(raw, cap=450):
    return text(re.sub(r'<[^>]*>',' ',unescape(raw or '')),cap)


def identifier(raw):
    v = re.sub(r'^https?://(?:dx\.)?doi\.org/','',text(raw,250),flags=re.I).lower()
    return v if re.fullmatch(DOI,v) else ''


def arxiv_id(url):
    m = re.fullmatch(r'https?://(?:www\.)?arxiv\.org/(?:abs|pdf)/('+ARXIV+r')(?:\.pdf)?',url or '',re.I)
    return m[1] if m else ''


def record(source,title,year,authors,*,doi='',url='',venue='',abstract='',arxiv='',pdfs=(),
           kind='',volume='',issue='',pages=''):
    title = plain(title,700)
    if (not title or re.match(r'^(?:withdrawn|withdrawal|retracted|retraction|erratum|correction)\b',title,re.I)
            or not str(year).isdigit() or not 1500<=int(year)<=2200):
        return None
    doi = identifier(doi)
    arxiv = arxiv if re.fullmatch(ARXIV,arxiv,re.I) else ''
    if doi.startswith('10.48550/arxiv.') and not arxiv:
        arxiv = arxiv_id('https://arxiv.org/abs/'+doi.split('arxiv.',1)[1])
    if arxiv:
        pdfs = ['https://arxiv.org/pdf/'+arxiv,*pdfs]
    url = ('https://doi.org/'+quote(doi,safe='/():;.-_') if doi else link(url))
    if not url:
        return None
    return dict(sources=[source],title=title,year=int(year),authors=[text(a,140) for a in authors if a][:150],
                doi=doi,url=url,venue=plain(venue,240),abstract=plain(abstract,4500),arxiv=arxiv,
                pdfs=list(dict.fromkeys(p for p in map(link,pdfs) if p.startswith('https://')))[:6],
                type=text(kind,50),volume=text(volume,30),issue=text(issue,30),pages=text(pages,55))


def abstract_of(index):
    if not isinstance(index,dict):
        return ''
    words = {i:w for w,places in index.items() if isinstance(places,list)
             for i in places if type(i)==int and 0<=i<850}
    return ' '.join(words[i] for i in sorted(words))


def openalex(query, low, high):
    filters = ['is_retracted:false']
    if low:
        filters.append('from_publication_date:%04d-01-01'%low)
    if high:
        filters.append('to_publication_date:%04d-12-31'%high)
    params = dict(search=query,per_page=16,filter=','.join(filters),
                  select='id,doi,title,publication_year,type,primary_location,authorships,locations,abstract_inverted_index,biblio')
    rows = json.loads(fetch('https://api.openalex.org/works',params))['results']
    for w in rows:
        venues = w.get('locations') or []
        primary = w.get('primary_location') or {}
        journal = (primary.get('source') or {}).get('display_name')
        authors = [(a.get('author') or {}).get('display_name') for a in w.get('authorships') or []]
        pdfs = [l.get('pdf_url') for l in venues if l.get('is_oa') and l.get('pdf_url')]
        ids = [arxiv_id(l.get('landing_page_url')) or arxiv_id(l.get('pdf_url')) for l in venues]
        b = w.get('biblio') or {}
        pages = list(dict.fromkeys(p for p in (b.get('first_page'),b.get('last_page')) if p))
        yield record('OpenAlex',w.get('title'),w.get('publication_year'),authors,doi=w.get('doi'),
                     url=w.get('id'),venue=journal,abstract=abstract_of(w.get('abstract_inverted_index')),
                     arxiv=next(filter(bool,ids),''),pdfs=pdfs,kind=w.get('type'),volume=b.get('volume'),
                     issue=b.get('issue'),pages='–'.join(pages))


def crossref(query, low, high):
    params = {'query.bibliographic':query,'rows':10,
              'select':'DOI,title,author,issued,container-title,abstract,type,volume,issue,page'}
    dates = []
    if low:
        dates.append(f'from-pub-date:{low}-01-01')
    if high:
        dates.append(f'until-pub-date:{high}-12-31')
    if dates:
        params['filter'] = ','.join(dates)
    rows = json.loads(fetch('https://api.crossref.org/works',params))['message']['items']
    for w in rows:
        authors = [a.get('name') or ' '.join(filter(None,(a.get('given'),a.get('family'))))
                   for a in w.get('author') or []]
        date = (w.get('issued') or {}).get('date-parts') or [[]]
        yield record('Crossref',(w.get('title') or [''])[0],(date[0] or [''])[0],authors,doi=w.get('DOI'),
                     venue=(w.get('container-title') or [''])[0],abstract=w.get('abstract'),
                     kind=w.get('type'),volume=w.get('volume'),issue=w.get('issue'),pages=w.get('page'))


def preprints(query, low, high):
    global arxiv_next
    terms = re.findall(r'[\w]+',query)[:8]
    if not terms:
        return
    expr = ' AND '.join('all:'+word for word in terms)
    if low or high:
        expr += f' AND submittedDate:[{low or 1991}01010000 TO {high or 2199}12312359]'
    with arxiv_lock:
        time.sleep(max(0,arxiv_next-time.monotonic()))
        try:
            raw = fetch('https://export.arxiv.org/api/query',dict(search_query=expr,max_results=8))
        finally:
            arxiv_next = time.monotonic()+3.1
    if b'<!DOCTYPE' in raw.upper():
        raise ValueError()
    for entry in ElementTree.fromstring(raw).findall('{*}entry'):
        code = arxiv_id(entry.findtext('{*}id'))
        if not code:
            continue
        authors = [a.text for a in entry.findall('{*}author/{*}name')]
        yield record('arXiv',entry.findtext('{*}title'),entry.findtext('{*}published','')[:4],authors,
                     url='https://arxiv.org/abs/'+code,arxiv=code,venue='arXiv',
                     abstract=entry.findtext('{*}summary'),kind='preprint')


def keys(row):
    ids = []
    if row['doi']:
        ids.append('doi:'+row['doi'].casefold())
    if row['arxiv']:
        ids.append('arxiv:'+re.sub(r'v\d+$','',row['arxiv'].lower()))
    norm = re.sub(r'[\W_]+','',unicodedata.normalize('NFKC',row['title']).casefold())
    if len(norm)>=18:
        ids.append('title:'+norm)
    return ids or ['url:'+row['url']]


def combine(a,b):
    result = dict(a)
    for field in ('sources','pdfs'):
        result[field] = list(dict.fromkeys(a[field]+b[field]))[:8]
    if not a['doi'] and b['doi']:
        for field in ('doi','url','venue','type','volume','issue','pages','year','authors'):
            result[field] = b[field] or a[field]
    for field in ('arxiv','abstract','authors','venue','volume','issue','pages'):
        result[field] = result[field] or b[field]
    return result


def match(row, index, existing):
    for ident in keys(row):
        key = index.get(ident)
        if key is None:
            continue
        old = existing[key]
        # Avoid merging distinct articles sharing a generic title.
        if ident.startswith('title:') and old['doi'] and row['doi'] and old['doi']!=row['doi']:
            continue
        return key


def search(query, low=0, high=0):
    services = {'OpenAlex':openalex,'Crossref':crossref,'arXiv':preprints}
    failed,groups = [],[]
    with ThreadPoolExecutor(3) as pool:
        jobs = {name:pool.submit(lambda api:list(api(query,low,high)),func) for name,func in services.items()}
        for name,future in jobs.items():
            try:
                groups.append([r for r in future.result() if r and low<=r['year']<=(high or 2200)])
            except Exception:
                failed.append(name)
    rows,index = [],{}
    for pos in range(16):
        for group in groups:
            if pos>=len(group):
                continue
            row = group[pos]
            i = match(row,index,rows)
            if i is None:
                i = len(rows)
                rows.append(row)
            else:
                rows[i] = combine(rows[i],row)
            for ident in keys(rows[i]):
                index[ident] = i
    return rows,failed
