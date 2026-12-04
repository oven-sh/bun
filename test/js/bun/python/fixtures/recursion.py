import sys
def f():
    f()
for i in range(5):
    for depth in (50, 75, 100, 250, 1000):
        sys.setrecursionlimit(depth)
        try: f()
        except RecursionError as e:
            n = 0; tb = e.__traceback__
            while tb: n += 1; tb = tb.tb_next
            print(depth, n)
