# The variables of a running function are assigned through f_locals at every opportunity.
import sys, zlib
bodies = r"""return a, h(), a|return a * (h() + a)|return g(a, b, a, b, a + b, h(), a)|return a < h() < b|a += h(); return a|a[b] += h(); return a|return a.m(h(), a)|return (a,\n b,\n a)|c = a; return (\n c)
c = a\n for i in gen(): return c|c = D(); c = b; return a|c = D(); del c; return a + b|return a, sum(h() for i in 'ab'), a|return a - b|return a, -b, not b, b.p, a|try: return a + D().x\n except Exception: return a"""
def chance(*ignored):
    global count
    if (count := count + 1) == target:
        frame = sys._getframe()
        while frame.f_code is not f.__code__: frame = frame.f_back
        frame.f_locals[name] = make(9)
def h(): return chance() or 1
def g(*arguments): return arguments
def gen():
    try: yield
    finally: chance()
class D: __del__ = chance
class V:
    def __init__(self, n): self.n = n
    def __repr__(self): return f"V{self.n}"
    def __del__(self): log.append(self.n)
    def m(self, *others): return chance() or V(f"({self.n}{others})")
    __add__ = __radd__ = __mul__ = __rsub__ = __neg__ = __getitem__ = __setitem__ = __lt__ = __gt__ = m
    def __sub__(self, other): return chance() or NotImplemented
    def __bool__(self): return not chance()
    p = property(m)
sys.monitoring.use_tool_id(2, "")
sys.monitoring.register_callback(2, every := sys.monitoring.events.INSTRUCTION, chance)
for body in bodies.replace("\n", "|").replace("\\n", "\n").split("|"):
    log = []
    for events, make, name in [(e, m, n) for e in (0, every) for m in (V, float) for n in "abc" if n in body]:
        count = n = 0
        events and sys.monitoring.set_local_events(2, f.__code__, events)
        while (n := n + 1) <= count + 1:
            events or exec(f"def f(a, b):\n {body}")
            for i in range(0 if events else 25, -1, -1):
                count, target = 0, 0 if i else n
                try: log.append(repr(f(make(1), make(2))))
                except (AttributeError, TypeError) as error: log.append(repr(error))
    print(repr(body), len(log), zlib.crc32(repr(log).encode()))
