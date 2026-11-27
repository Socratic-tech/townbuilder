src=open('src/index.src.html').read(); core=open('src/core.js').read()
assert '</script' not in core
out=src.replace('/*__CORE__*/',core)
open('index.html','w').write(out); print('index.html',len(out),'bytes')
