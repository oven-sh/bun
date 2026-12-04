import random, hashlib
class K:
    def __init__(s, v): s.v = v
    def __lt__(s, o):
        global left
        left -= 1; log.append((s.v, o.v))
        if left < 0: raise KeyError
        return s.v < o.v
r = random.Random(1); digest = hashlib.md5()
for n in list(range(12)) + [40, 70, 130, 300, 700]:
    for t in range(6):
        a = [r.randrange(n) for _ in range(n)]
        if t % 3 == 0: a.sort(reverse=t % 2); a[n//2:] = sorted(a[n//2:])
        for key in (0, 1):
            for rev in (0, 1):
                left = r.randrange(1 + n * 4); log = []
                l = list(a) if key else [K(x) for x in a]
                try: l.sort(key=K if key else None, reverse=rev)
                except KeyError: pass
                digest.update(repr((hashlib.md5(repr(log).encode()).hexdigest()[:6], hashlib.md5(repr([x if key else x.v for x in l]).encode()).hexdigest()[:6])).encode())
    print(n, digest.hexdigest())
for l in ([(2,), (1,), None], [2, 1, 'a'], [(1,), (2,), None], [3.0, 2.0, 1.0, 'x']):
    try: l.sort(key=lambda x: x)
    except TypeError: print(l)
