import types
m = types.ModuleType("m")
def orig(): pass
def f():
    try:
        sw = m.sw
    except AttributeError:
        pass
    else:
        if sw is not orig:
            if not callable(sw): raise TypeError("x")
            return 1
    return 2
for i in range(2000):
    m.sw = orig if i & 1 else len
    f()
del m.sw
print(f())
