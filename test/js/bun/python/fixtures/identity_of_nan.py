def a1(n, v):
    r = [0.0, 0.0, 0.0]; bad = 0
    for i in range(n):
        a = v - v * 1.0
        r[0] = a
        if i & 1: r[2] = a * 2.0
        r[1] = a
        a = a + 1.0
        bad += r[0] is not r[1]
    return bad
def a2(n, v):
    bad = 0
    for i in range(n):
        a = v * 1.0 - v; b = a
        bad += a is not b
        a = b * 2.0; b = a + 1.0
    return bad
def a3(n, v):
    r = [0.0, 0.0]; bad = 0
    for i in range(n):
        a = b = v * 1.0 - v
        r[0] = a; r[1] = b
        bad += r[0] is not r[1]
        a += 1.0; b += 1.0
    return bad
def a4(n, v):
    r = [0.0] * n; x = v * 1.0
    for i in range(n):
        r[i] = x - x
    return len(set(r))
def a5(n, v):
    r = [0.0] * n; x = v * 1.0
    for j in range(2):
        y = x - x
        for i in range(n):
            r[i] = y
            z = y * 2.0
    return len(set(r))
def a6(n, v):
    r = [0.0] * n; q = [0.0] * n; x = v * 1.0
    for i in range(n):
        r[i] = x - x; q[i] = x - x
    return len(set(r + q))
def a7(n, v):
    t = 0; x = v * 1.0
    for i in range(n):
        a = x - x
        a, b = a, a
        p = (a, b)
        t += p[0] is p[1]
    return t
class O: pass
def a8(n, v):
    o = O(); o.a = o.b = 0.0; t = 0; x = v * 1.0
    for i in range(n):
        o.a = o.b = x - x
        t += o.a is o.b
    return t
s = set()
for k in range(80): s.add(tuple(f(6, 1e309 if k > 60 else 1.5) for f in (a1, a2, a3, a4, a5, a6, a7, a8)) if k > 60 else tuple(f(6, 1.5) and 0 for f in (a1, a2, a3, a4, a5, a6, a7, a8)))
print(sorted(s))
