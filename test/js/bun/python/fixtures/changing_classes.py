# Special methods that change classes while optimized code is calling them.
import itertools, warnings, zlib
warnings.simplefilter("ignore")
operations = """a + b:add|3 + a:radd|a ** b:pow|!a += b:iadd|!a += b:add|!a **= b:ipow|!a *= b:mul|a == b:eq|a != b:ne|a != b:eq|1 if a != b else 0:eq|1 if a < b else 0:lt|3 < a:gt|3 != a:eq
not a:bool|not a:len|a and b:len|len(a):len|b in a:contains|b not in a:contains|[x for x in a]:iter|a[b]:getitem|-a:neg|a(b):call"""
changes = "pass|s.__class__ = Plain|s.__class__ = Other|s.__class__ = Nones|delattr(C, name)|setattr(C, name, None)|setattr(C, name, Other())|C.__bases__ = (Other,)|delattr(C, name); C.__bases__ = (Other,)"
names = [f"__{name}__" for name in "add radd iadd pow ipow rpow mul imul eq ne lt gt bool len contains iter getitem neg call".split()]
class Plain: pass
Other = type("Other", (Plain,), {name: lambda *arguments, name=name: log.append("other " + name) or False for name in names})
Nones = type("Nones", (Plain,), dict.fromkeys(names))
for operation, name in (text.split(":") for text in operations.replace("\n", "|").split("|")):
    usual, name, seen = dict(len="1", iter="iter('a')").get(name, "True"), f"__{name}__", []
    for change, result, obstacle in [*itertools.product(changes.split("|"), (usual, "NotImplemented", "2", "Other()"), ("pass", "try: log\n        finally: log"))][::5]:
        exec(f"""class C(Plain):
    def {name}(s, *x):
        log.append(name)
        {obstacle}
        if not last: return {usual}
        {change}
        return {result}
def f(a, b):
    {operation[1:] if operation[0] == "!" else "a = " + operation}
    return a if type(a) in (int, bool, list) else type(a).__name__""")
        for i in range(40):
            log, last = [], i == 39
            try: log.append(f(C(), Plain()))
            except Exception as error: log.append(repr(error))
        seen.append(log)
    print(operation, name, zlib.crc32(repr(seen).encode()))
