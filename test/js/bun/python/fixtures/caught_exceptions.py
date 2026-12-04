import itertools, collections
class T:
    n = 0
    def __init__(self): T.n += 1; self.n = T.n
    def __del__(self): print("-", self.n, end=" ")
class I(T):
    def __iter__(self): return self
    def __next__(self): return 0
class B(T):
    def __bool__(self): raise KeyError
J = []
def run(c):
    try:
        while 1: c.send(None)
    except StopIteration as e: return e.value
async def f():
    J[:] = T(), T()
    for u, w in itertools.pairwise(J):
        for u, w in zip(I(), J[:]):
            J[1] = None
            c
def g():
    J[:] = T(), T()
    for u, w in itertools.pairwise(J):
        for u, w in zip(I(), J[:]):
            J[1] = None
            c
NT = collections.namedtuple('NT', 'a b')
def get(s): return s.a
async def h():
    try:
        a = [T()]
        raise KeyError
    except Exception:
        await get(NT(a, T))
async def i():
    a = [T()]
    await get(NT(a, T))
async def j():
    try:
        a = [T()]
        raise KeyError
    except Exception:
        NT(a, T)
def k():
    try:
        a = [T()]
        raise KeyError
    except Exception:
        get(NT(a, T))
for x in f, g, h, i, j, k:
    for _ in range(2):
        T.n = 0
        try: run(x())
        except Exception: print("E", end=" ")
        print("|", end=" "); J.clear()
    print()
