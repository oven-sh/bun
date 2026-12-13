# What programs run in, the same for both implementations. target.py FILE runs one and prints its log.
import builtins, collections, functools, gc, operator, os, sys, types, warnings, weakref, zlib

globals().update({name: value for name, value in vars(builtins).items() if name[0] != '_'})  # Programs replace built-ins.
log = []
output = 1


def flush(write=os.write, join='\n'.join):
    write(output, join(log + ['']).encode('ascii', 'backslashreplace'))
    log.clear()


def note(text, leave=os._exit):
    log.append(text)
    if len(log) > note.limit:
        flush()
        note.limit and leave(249)


note.limit = 4000
name_of = type.__dict__['__qualname__'].__get__
mro_of = type.__dict__['__mro__'].__get__
dict_of = type.__dict__['__dict__'].__get__
flags_of = type.__dict__['__flags__'].__get__
HEAP, IMMUTABLE = 1 << 9, 1 << 8


def short(text):
    if ' 0x' in text:
        text = ' 0x'.join([part.lstrip('0123456789abcdef') if i else part for i, part in enumerate(text.split(' 0x'))])
    return text if len(text) < 200 else f'{text[:90]}..{len(text)}:{zlib.crc32(text.encode("utf-8", "surrogatepass"))}..{text[-40:]}'


def show_int(x, depth):
    return int.__repr__(x) if int.bit_length(x) < 200 else short(int.__format__(x, 'x'))


def atom(kind):
    return lambda x, depth: short(kind.__repr__(x))


def items(kind, arrange=list):
    def show_items(x, depth):
        some = [item for _, item in zip(range(24), kind.__iter__(x))] if depth else ()
        return f'{kind.__len__(x)}[{", ".join(arrange([show(item, depth - 1) for item in some]))}]'
    return show_items


def pairs(kind):
    def show_pairs(x, depth):
        some = [item for _, item in zip(range(24), kind.items(x))] if depth else ()
        return f'{kind.__len__(x)}{{{", ".join([show(k, depth - 1) + ": " + show(v, depth - 1) for k, v in some])}}}'
    return show_pairs


def fields(kind, names):
    getters = [dict_of(kind)[name].__get__ for name in names.split()]

    def show_fields(x, depth):
        return f'({", ".join([show(get(x), depth - 1) for get in getters] if depth else ())})'
    return show_fields


def show_type(x, depth):
    if not show.deeply or depth < 3 or flags_of(x) & (HEAP | IMMUTABLE) != HEAP:
        return f'<{name_of(x)}>'
    return f'<{" ".join([show(base, 0) for base in mro_of(x) or ()])} {show(dict_of(x).copy(), 2)}>'


def show_code(x, depth):
    parts = (x.co_code, x.co_names, x.co_varnames, x.co_cellvars, x.co_freevars, x.co_linetable, x.co_exceptiontable, x.co_stacksize, x.co_flags, x.co_argcount, x.co_kwonlyargcount,
             x.co_posonlyargcount, x.co_firstlineno, [show(constant, 3) for constant in x.co_consts])
    return f'({x.co_qualname} {zlib.crc32(ascii(parts).encode())})'


def show_cell(x, depth):
    try:
        return show(x.cell_contents, depth - 1) if depth else ''
    except ValueError:
        return 'empty'


def show_view(x, depth):
    try:
        return f'{x.format, x.shape, x.strides, x.readonly, x.itemsize, x.contiguous} {show(x.tobytes(), 0)}'
    except ValueError:
        return 'released'


def only_type(x, depth):
    return ''


KINDS = {id(kind): function for kind, function in {
    int: show_int, **{kind: atom(kind) for kind in (float, complex, str, bytes, bytearray, bool)}, list: items(list), tuple: items(tuple), collections.deque: items(collections.deque),
    set: items(set, sorted), frozenset: items(frozenset, sorted), dict: pairs(dict), frozendict: pairs(frozendict), type: show_type, types.CodeType: show_code, types.CellType: show_cell, memoryview: show_view,
    slice: fields(slice, 'start stop step'), range: fields(range, 'start stop step'), types.FunctionType: fields(types.FunctionType, '__qualname__ __defaults__ __kwdefaults__'),
    types.MethodType: fields(types.MethodType, '__func__ __self__'), types.GeneratorType: fields(types.GeneratorType, '__qualname__ gi_running gi_suspended gi_yieldfrom'),
    types.CoroutineType: fields(types.CoroutineType, '__qualname__ cr_running cr_suspended cr_await'), types.AsyncGeneratorType: fields(types.AsyncGeneratorType, '__qualname__ ag_running ag_suspended ag_await'),
    types.FrameType: fields(types.FrameType, 'f_lineno f_lasti'), types.TracebackType: fields(types.TracebackType, 'tb_lineno tb_lasti tb_next'), types.ModuleType: only_type, object: only_type,
    BaseException: fields(BaseException, 'args __cause__ __context__'), type(None): only_type, weakref.ref: lambda x, depth: show(weakref.ref.__call__(x), 0),
    property: fields(property, 'fget fset fdel __doc__'), weakref.ProxyType: only_type, weakref.CallableProxyType: only_type,
}.items()}


def show(x, depth):
    kind = type(x)
    function = KINDS.get(id(kind))
    if function:
        return name_of(kind) + ' ' + function(x, depth)
    result = name_of(kind)
    if result == 'Object' and x is show.world():
        return 'globalThis'
    for base in mro_of(kind) or ():
        if function := KINDS.get(id(base)):
            result += function(x, depth)
            break
        if type(represent := dict_of(base).get('__repr__')) is types.WrapperDescriptorType and name_of(base) != 'Object':
            try:
                result += short(represent(x)) if depth else ''
            except BaseException as error:
                result += '!' + name_of(type(error))
            break
    for base in mro_of(kind) or () if depth and (show.deeply or issubclass(kind, BaseException)) else ():
        for name, member in list(dict_of(base).items()) if base is not type else ():
            if type(member) is types.MemberDescriptorType or (show.deeply and type(member) is types.GetSetDescriptorType and member.__name__ == '__dict__'):
                try:
                    result = result.removesuffix(text := f' {member.__name__}={show(member.__get__(x), depth - 1)}') + text
                except (AttributeError, TypeError):
                    pass
    return result


show.world = functools.cache(lambda: __import__('js').globalThis)
show.deeply = False  # Asking for __dict__ changes how an object is stored.


def L(*values):
    for value in values:
        note(show(value, 3))


def E(error):
    note('!' + show(error, 3))


def T(error):
    places, traceback = [], BaseException.__traceback__.__get__(error)
    while traceback:
        if (code := traceback.tb_frame.f_code).co_filename == 'program' or 'twins' not in sys.modules:
            places.append(f'{code.co_name}:{code.co_filename[-2:] == ".c" or traceback.tb_lineno}:{traceback.tb_lasti}')
        traceback = traceback.tb_next
    try:
        text = short(str(error))
    except BaseException as other:
        text = '!' + name_of(type(other))
    note(f'!!{show(error, 3)} {text!r} {short(" ".join(places))}')


def N(period, count=[0]):
    count[0] += 1
    return not count[0] % period


def IS(a, b):
    return a is b or (type(a) is type(b) and type(a) in (int, float, complex, str, bytes, tuple, frozenset, range, slice, types.CodeType) and show(a, 3) == show(b, 3))


def C(source, mode='exec', flags=0, optimize=-1):
    try:
        L(compile(source, '<source>', mode, flags, True, optimize))
    except Exception as error:
        E(error)


def PROBE(value):
    def is_fixed(item):
        return all(map(is_fixed, item)) if type(item) in (tuple, frozenset) else type(item).__hash__ not in (object.__hash__, types.BuiltinFunctionType.__hash__, types.MethodType.__hash__, types.MethodWrapperType.__hash__, types.GenericAlias.__hash__, types.UnionType.__hash__) and item == item

    if issubclass(type(value), (set, frozenset)) and len(value) > 1 and not all(map(is_fixed, value)):
        note('ordered by address')
    return value


def B(value, other):
    object.__setattr__(value, 'b', other)
    return value


def H(function, *kinds):
    """Heats a function of JavaScript with values of its own."""
    return sys.modules['js'].eval('''(g, a, b) => {
        const make = [i => i, i => 2147483647 - i, i => i + .5, i => "a" + i, i => [i, 1], i => ({a: i}), i => i & 1 ? i : undefined, i => new Float64Array(2), i => class {}];
        for (let i = 0; i < 70; i++) try { g(make[a](i), make[b](i), x => 3)?.catch?.(() => {}) } catch {}
        return g }''')(function, *kinds)


def run_async(awaitable):
    steps = awaitable.__await__()
    try:
        for _ in range(20):
            L(steps.send(None))
    except StopIteration as stop:
        return stop.value


class D:
    def __init__(self, a=None, b=None):
        self.a, self.b = a, b

    def __del__(self, note=note):
        note('-' + show(getattr(self, 'a', None), 0))


class P:
    def __init__(self, a=None, b=None):
        self.a, self.b = a, b


class W:
    exception = warning = None

    def __init__(self, *arguments, **keywords):
        pass

    def __enter__(self):
        return self

    def __exit__(self, kind, error, traceback):
        self.exception = error
        L(kind, error)
        return True


class Y:
    def __init__(self, a=None):
        self.a = a

    def __await__(self):
        return (yield self.a)


class TestCase:
    def __getattr__(self, name):
        if name.startswith(('assert', 'fail', 'add', 'skip', 'setUp', 'tearDown')):
            return lambda *arguments, **keywords: L(*arguments) or W()
        raise AttributeError(name)


HELPERS = dict(L=functools.partial(L), E=functools.partial(E), T=functools.partial(T), N=N, IS=IS, PROBE=PROBE, B=B, C=C, D=D, H=H, P=P, W=W, Y=Y, A=operator.call, AW=run_async, R=range(90), TestCase=TestCase)


def prepare(modules):
    sys.implementation.name = 'cpython'
    sys.modules['__main__'] = types.ModuleType('__main__')
    D.__module__ = P.__module__ = W.__module__ = Y.__module__ = 'builtins'
    for name in modules:
        __import__(name)
    vars(builtins).update(HELPERS)
    sys.unraisablehook = lambda u: note(f'unraisable {show(u.exc_value, 2)} {u.err_msg} {show(u.object, 0)}')
    warnings.simplefilter('always')
    warnings.showwarning = lambda message, category, filename, line, *rest: note(f'warning {show(message, 2)} {filename}:{line}')
    sys.stderr, sys.argv, sys.orig_argv, sys.dont_write_bytecode = sys.stdout, ['program'], ['python'], True
    sys.setrecursionlimit(200)
    for show.deeply in True, False:
        for _ in range(60):
            L(1, 1 << 300, 1.5, 'a', 'ሴ' * 300, b'', None, [1, (2, {3: 4.5})], {1}, P(1), P, len, L, L.__code__, KeyError(1), iter(()), True, range(3), 1j, HELPERS['L'], D(), memoryview(b'a'))
            try:
                N(0)
            except Exception as error:
                T(error)
            log.clear()
    C('pass'), log.clear()
    N.__defaults__[0][0] = 0
    gc.collect(), gc.freeze(), gc.disable()


def tie(values, objects=gc.get_objects, kinds=(D, P), type=type, assign=object.__setattr__):
    """Makes cycles of whatever leads to a helper."""
    for value in objects():
        if type(value) in kinds:
            assign(value, 'tie', values)


def run(source, collect=gc.collect, verify=gc.get_freeze_count, leave=os._exit, stdout=sys.stdout):
    if 'random' in sys.modules:
        sys.modules['random'].seed(0)
    options, _, source = source.partition('\n')
    run.padding = [(object(), P(), type('', (), {}), lambda: 0, [bytes(size) for size in range(8, 500, 16)]) for _ in range(options.count('+'))]  # For other addresses.
    sys.modules['__main__'] = module = types.ModuleType('__main__')
    variables = vars(module)
    code = compile(source, 'program', 'exec', dont_inherit=True)
    L(code)
    if 'js' in sys.modules:
        sys.modules['js'].Object(type('', (), dict(__del__=lambda self: note('collected')))())
    exec(code, variables)
    sys.settrace(None), sys.setprofile(None), sys.setrecursionlimit(1000)
    for tool in range(6 if 'monitoring' in source else 0):
        sys.monitoring.free_tool_id(tool)
    show.deeply = True
    names = [name for name in variables if type(name) is str and name[0] != '_']
    for name in names:
        note(f'{name} = {show(variables.get(name), 3)}')
    if 'exit' in options:
        note.limit = 0
        return note('exit')
    if len(source) % 5 == 0:
        note('tie'), tie([variables.get(name) for name in names])
    for name in reversed(names):
        variables.pop(name, None)
    for values in getattr(sys.modules.get('twins'), 'kept', ()):
        values.clear()
    note('collect'), collect(1 if len(source) % 4 and 'collect' not in source and 'js' not in sys.modules else 2), verify(), note('end'), flush()
    try:
        stdout.flush()
    finally:
        leave(0)


def serve(milliseconds, megabytes, limits_address_space):
    import ctypes
    function = ctypes.PyDLL('/fuzz/serve.so').serve
    function.restype = ctypes.c_char_p
    return functools.partial(function, ctypes.c_long(milliseconds), ctypes.c_long(megabytes), limits_address_space)


def main(arguments, run=run):
    global output
    if arguments[0] == '--serve':
        output, read = 103, serve(*map(int, arguments[1:4]))
    else:
        with open(arguments[0], 'rb') as file:
            read = functools.partial(bytes, file.read())
    prepare(arguments[4:])
    run(read().decode())


if __name__ == '__main__':
    sys.modules['target'] = sys.modules['__main__']
    main(sys.argv[1:])
