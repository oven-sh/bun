import itertools, copy, pickle, array, collections
def t(f, *a):
    try: return f(*a)
    except BaseException as e: return type(e).__name__, str(e)
class L(list): pass
def gen(): yield 1; yield 2
seqs = [lambda: [1, 2, 3], lambda: (4, 5), lambda: 'ab\xe9', lambda: range(1, 9, 3), lambda: range(5, 0, -2), lambda: [], lambda: '€\U0001f600', lambda: L([1]), gen, lambda: {1: 2, 3: 4}, lambda: {5}, lambda: b'xy',
        lambda: range(2**31 - 2, 2**31 + 1), lambda: range(-2**31, -2**31 + 2), lambda: iter([7, 8, 9]), lambda: array.array('d', [1.5]), lambda: collections.OrderedDict(a=1), lambda: 5, lambda: globals().__class__(x=1)]
def run(body, arity):
    for w in itertools.product(range(len(seqs) - 3), repeat=1) if arity == 1 else itertools.product((0, 1, 2, 3, 8), repeat=2):
        g = {}; exec('def f(a, b=0):\n r = []\n ' + body + '\n return r', g); f = g['f']
        if isinstance(t(f, *[seqs[i]() for i in w]), tuple): continue
        out = []
        for c in itertools.product(range(len(seqs)), repeat=1) if arity == 1 else itertools.product(range(0, len(seqs), 2), repeat=2):
            for i in range(25): f(*[seqs[i]() for i in w])
            out.append(t(f, *[seqs[i]() for i in c]))
        print(body, w, ascii(out))
for b in ['for x in a: r.append(x)', 'for i, x in enumerate(a): r.append((x, i))', 'for p in enumerate(a, 2**31 - 2): r.append(p)', 'for x in reversed(a): r.append(x)', 'for x in iter(a): r.append(x)',
          'for k, v in a.items(): r.append((v, k))', 'for v in a.values(): r.append(v)', 'for k in a.keys(): r.append(k)', 'for p in zip(a, a): r.append(p)', 'for x, y, z in zip(a, a, a): r.append(z)',
          'it = iter(a)\n for x in it:\n  for y in it: r.append((x, y))', 'e = enumerate(a)\n for p in e: break\n r.extend(e)', 'e = enumerate(a)\n for p in e: pass\n a.append(1); r.extend(e)', 'e = iter(a)\n for p in e: pass\n a.append(1); r.extend(e)',
          'for i, x in enumerate(a):\n  r.append(x)\n  if i == 0: a.pop()', 'for x in reversed(a):\n  r.append(x); a.pop()', 'for i, (k, v) in enumerate(a.items()): r.append((i, k, v))', 'r = [x for x in map(str, a)]', 'r = [*filter(None, a)]']: run(b, 1)
for b in ['for x, y in zip(a, b): r.append((y, x))', 'z = zip(a, b)\n for p in z: break\n r.extend(z)', 'for i, (x, y) in enumerate(zip(a, b)): r.append((i, x, y))']: run(b, 2)
def mut(d, k):
    r = []
    for x, y in d.items():
        r.append((x, y))
        if k == 1: d[99] = 1
        if k == 2: del d[x]; d[x + 50] = 1
        if k == 3: d[3] = 'n'
        if k == 4: d.clear()
    return r
for k in range(5):
    for i in range(300): mut({1: 2, 3: 4}, 0)
    print(t(mut, {1: 2, 3: 4}, k))
d = {i: i for i in range(20)}
for i in range(0, 20, 3): del d[i]
print(mut(d, 0), len(mut(dict.fromkeys(range(1000)), 0)), len(mut(dict.fromkeys(range(70000)), 0)), [k for k, v in t(mut, globals(), 0)][:2])
def red(z, h):
    r = []
    for p in z: r.append(p); h(z)
    return r
for mk in (lambda: zip([1, 2, 3, 4], 'abcd')), (lambda: enumerate([1, 2, 3, 4])):
    for i in range(300): red(mk(), id)
    print(red(mk(), lambda z: next(copy.copy(z), 0)), red(mk(), lambda z: list(pickle.loads(pickle.dumps(z)))))
z = zip([1], [1, 2]); z.__setstate__(True); print(t(list, z))
