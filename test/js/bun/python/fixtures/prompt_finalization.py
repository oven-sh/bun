import weakref, sys, io, os, tempfile
class D:
    def __init__(s, n): s.n = n
    def __del__(s): print('del', s.n)
D(1); print('a')
x = D(2); print('b'); del x; print('c')
x = D(3); x = None; print('d')
x = D(4); x = D(5); print('e'); del x
def f(): y = D(6); print('in f')
f(); print('f')
def g(): return D(7)
z = g(); print('g'); z = None; print('h')
class H: pass
h = H(); h.a = D(8); h.a = None; print('i'); h.b = [D(9)]; del h.b; print('j')
d = {'k': D(10)}; del d['k']; print('k')
o = H(); r = weakref.ref(o, lambda r: print('cb')); del o; print(r())
def gen():
    try: yield 1; yield 2
    finally: print('closed')
for i in gen(): break
print('l')
for i in range(3): t = D(20 + i)
print('m'); del t
print('n')
l = [D(50)]; l.pop(); print('p'); l.append(D(51)); l.clear(); print('q')
def k():
    a = D(60); del a; print('r'); b = D(61); b = None; print('s'); c = D(62); c = 1; print('t')
k()
