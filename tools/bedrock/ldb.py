import struct, zlib, collections
def varint(b,p):
    r=s=0
    while True:
        c=b[p]; p+=1; r|=(c&0x7f)<<s; s+=7
        if c<0x80: return r,p
def blocks(path):
    b=open(path,'rb').read(); f=b[-48:]; p=0
    mo,p=varint(f,p); ms,p=varint(f,p); io_,p=varint(f,p); is_,p=varint(f,p)
    def rb(off,sz):
        raw=b[off:off+sz]; t=b[off+sz]
        return t,(raw if t==0 else zlib.decompress(raw) if t==2 else zlib.decompress(raw,-15) if t==4 else None)
    return b, rb, (mo,ms), (io_,is_)
def entries_of(blk):
    nrr=struct.unpack_from('<I',blk,len(blk)-4)[0]; end=len(blk)-4-4*nrr; p=0; k=b''; out=[]
    while p<end:
        sh,p=varint(blk,p); ns,p=varint(blk,p); vl,p=varint(blk,p); k=k[:sh]+blk[p:p+ns]; p+=ns; v=blk[p:p+vl]; p+=vl; out.append((k,v))
    return out, nrr
def all_entries(path):
    b,rb,meta,idx=blocks(path)
    t,ib=rb(*idx); ents,_=entries_of(ib)
    for k,v in ents:
        o,q=varint(v,0); s,q=varint(v,q); t2,blk=rb(o,s)
        for kk,vv in entries_of(blk)[0]: yield kk,vv
