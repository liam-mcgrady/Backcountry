"""Read the rows of an Overture Maps theme that overlap a bounding box, with HTTP range requests."""
import io, sys, requests, pyarrow.parquet as pq
BASE='https://overturemaps-us-west-2.s3.amazonaws.com/'
RELEASE='2026-12-16.0'
W,S_,E,N = -111.72, 40.54, -111.44, 40.73
sess=requests.Session()
class RF(io.RawIOBase):
    def __init__(s,url,size): s.url,s.size,s.pos=url,size,0
    def readable(s): return True
    def seekable(s): return True
    def tell(s): return s.pos
    def seek(s,o,w=0):
        s.pos = o if w==0 else s.pos+o if w==1 else s.size+o; return s.pos
    def readinto(s,b):
        n=min(len(b), s.size-s.pos)
        if n<=0: return 0
        r=sess.get(s.url,headers={'Range':f'bytes={s.pos}-{s.pos+n-1}'}); d=r.content
        b[:len(d)]=d; s.pos+=len(d); return len(d)
def keys(prefix):
    import re
    x=sess.get(BASE,params={'list-type':'2','prefix':prefix}).text
    return list(zip(re.findall('<Key>([^<]*)</Key>',x), map(int,re.findall('<Size>([^<]*)</Size>',x))))
def stat(rg, name):
    for i in range(rg.num_columns):
        c=rg.column(i)
        if c.path_in_schema==name and c.statistics: return c.statistics.min, c.statistics.max
def scan(typ):
    out=[]
    for k,sz in keys(f'release/{RELEASE}/theme=base/type={typ}/'):
        f=pq.ParquetFile(io.BufferedReader(RF(BASE+k,sz), buffer_size=1<<20))
        md=f.metadata
        hits=[]
        for g in range(md.num_row_groups):
            rg=md.row_group(g)
            xmin=stat(rg,'bbox.xmin'); ymin=stat(rg,'bbox.ymin'); xmax=stat(rg,'bbox.xmax'); ymax=stat(rg,'bbox.ymax')
            if not xmin: hits.append(g); continue
            if xmin[0]<=E and xmax[1]>=W and ymin[0]<=N and ymax[1]>=S_: hits.append(g)
        print(typ,k[-60:],md.num_row_groups,'groups, hits',len(hits),file=sys.stderr)
        for g in hits:
            t=f.read_row_group(g)
            bb=t.column('bbox').to_pylist()
            idx=[i for i,b in enumerate(bb) if b['xmin']<=E and b['xmax']>=W and b['ymin']<=N and b['ymax']>=S_]
            if idx: out.append(t.take(idx))
    return out
def rows(typ):
    for t in scan(typ):
        yield from t.to_pylist()
