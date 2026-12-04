import gc, io, os, sys, threading, warnings, weakref
warnings.simplefilter("ignore")
def child():
    if pid := os.fork(): return print("forked", os.waitpid(pid, 0)[1])
    main.join(); os._exit(0)
main = threading.current_thread()
t = threading.Thread(target=child); t.start(); t.join()
class Node:
    def __del__(self): print("collected")
gc.collect(); n = Node(); n.me = n; del n
for i in range(20000): [i]
print("temporaries do not start a collection"); gc.collect()
class Raw(io.RawIOBase):
    done = False
    def readable(self): return True
    def readinto(self, b):
        if self.done: return 0
        self.done = True; text.detach(); b[:2] = b"a\n"; return 2
text = io.TextIOWrapper(io.BufferedReader(Raw())); print(repr(text.readline()))
items = iter({1: 2, 3: 4}.items())
for a, b in items: break
print(hash(next(items)) == hash((3, 4)))
class L(list): pass
l = L([1]); l.x = 1; l += range(40); print(len(l), l.x, "\U0001f600a"[1], b"x" * 0 is bytes())
def count(x): return sys.getrefcount(x)
print(count(object()), count([]))
