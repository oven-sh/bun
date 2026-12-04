class T:
    n = 0
    def __init__(self): T.n += 1; self.n = T.n
    def __del__(self): print("-", self.n, end=" ")
class P:
    def __init__(self, a, b, c): self.a = a; self.b = b; self.c = c
K = []
def f():
    K.append([None, T(), T()]); c = K[0][2]
    c = K.pop()[0]
def g():
    K.append(P(T(), T(), None)); c = K[0].a
    c = K.pop().c
def h():
    K.append({1: T(), 2: T(), 3: None}); c = K[0][1]
    c = K.pop()[3]
def i():
    K.append([None, T(), T()]); c = K[0][2]
    c = len(K.pop())
def j():
    K.append([None, T(), T()]); c = K[0][2]
    c = K.pop() is None
def k():
    K.append([None, T(), T()]); c = K[0][2]
    c = not K.pop()
def l():
    K.append((None, T(), T())); c = K[0][2]
    c, d = K.pop()[0], 1
def m():
    K.append((None, T(), T())); c = K[0][2]
    c = None in K.pop()
for x in f, g, h, i, j, k, l, m:
    for _ in range(3): T.n = 0; x()
    print()
