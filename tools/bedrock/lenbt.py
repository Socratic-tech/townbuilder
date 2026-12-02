import struct
def parse(b,p=0):
    def rs():
        nonlocal p; n=struct.unpack_from('<H',b,p)[0]; p+=2; s=b[p:p+n].decode('utf8','replace'); p+=n; return s
    def rd(t):
        nonlocal p
        F={1:('<b',1),2:('<h',2),3:('<i',4),4:('<q',8),5:('<f',4),6:('<d',8)}
        if t in F: v=struct.unpack_from(F[t][0],b,p)[0]; p+=F[t][1]; return v
        if t==8: return rs()
        if t==9:
            et=b[p]; p+=1; n=struct.unpack_from('<i',b,p)[0]; p+=4; return [rd(et) for _ in range(n)]
        if t==10:
            d={}
            while True:
                tt=b[p]; p+=1
                if tt==0: return d
                k=rs(); d[k]=(tt,rd(tt))
        if t in (7,11,12):
            n=struct.unpack_from('<i',b,p)[0]; p+=4; sz={7:1,11:4,12:8}[t]; v=b[p:p+n*sz]; p+=n*sz; return v
    t=b[p]; p+=1; name=rs(); v=rd(t); return v,p
