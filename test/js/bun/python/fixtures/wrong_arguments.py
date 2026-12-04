class T:
    n = 0
    def __init__(self): T.n += 1; self.n = T.n
    def __del__(self): print("-", self.n, end=" ")
class A:
    def m(self, a): pass
    def __call__(self, a): pass
    def __init__(self, a=0): pass
def f(a): pass
def k(a, *, b): pass
def kw(a, *r, **k): 1/0
o = A(); b = o.m
for s in ["f(T(), T(), T())", "o.m(T(), T(), T())", "b(T(), T(), T())", "o(T(), T(), T())", "f(*[T(), T(), T()])", "b(*[T(), T(), T()])", "f(T(), x=T(), y=T())", "b(T(), x=T(), y=T())", "f(T(), a=T(), y=T())", "k(T())", "k(T(), T(), b=T())", "k(T(), b=T(), c=T())",
   "f(**{'x': T(), 'y': T()})", "kw(T(), T(), T(), x=T(), y=T())", "kw(*[T(), T(), T()], **{'x': T(), 'y': T()})", "len(*{T(): 1, T(): 2})", "kw(*{T(): 1, T(): 2})", "{T(): T(), [T()]: T(), T(): T()}"]:
    g = eval("lambda: " + s)
    for _ in range(20):
        T.n = 0
        try: g()
        except Exception: pass
    print(" ", s)
