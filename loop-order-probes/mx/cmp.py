import json, sys, re
# usage: cmp.py <new.json> <label>
b=json.load(open('/tmp/mx/baseline.json')); n=json.load(open(sys.argv[1])); lab=sys.argv[2]
def norm(s):
    s=re.sub(r'127\.0\.0\.1:\d+','127.0.0.1:PORT',s)
    # collapse "X x1 ~ X x1" duplicates produced by differing ports
    parts=[re.sub(r' x\d+$','',p) for p in s.split(' ~ ')] if ' ~ ' in s else [s]
    parts=sorted(set(parts))
    return ' ~ '.join(parts)
eq_main=eq_new=0; rows=[]
for k in b:
    node=norm(n[k]['node']); main=norm(b[k]['main']); new=norm(n[k][lab])
    m = main==norm(b[k]['node']); p = new==node
    eq_main+=m; eq_new+=p
    if m and not p: rows.append(('REGRESSED',k,node,main,new))
    elif p and not m: rows.append(('fixed',k,node,main,new))
    elif not m and not p and main!=new: rows.append(('changed',k,node,main,new))
print('cells', len(b), 'main==node', eq_main, lab+'==node', eq_new)
for kind in ('REGRESSED','changed','fixed'):
    for r in rows:
        if r[0]!=kind: continue
        if kind=='fixed' and '-v' not in sys.argv: print(f"fixed      {r[1]}"); continue
        print(f"\n{r[0]:10s} {r[1]}\n   node {r[2]}\n   main {r[3]}\n   new  {r[4]}")
