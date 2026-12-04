import sys
from _collections_abc import MutableMapping, MutableSequence, Sequence as SequenceABC, KeysView
from _frozen_importlib import ModuleSpec, _gcd_import, _init_module_attrs, _load
from _frozen_importlib_external import SourceFileLoader, spec_from_file_location, _path_isfile, _path_split

__name__ = 'js'
keywords.update('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split())


class override:
    def __init__(self, function): self.function = function
    def __get__(self, instance, owner=None): return self.function.__get__(instance, owner)
    def __set__(self, instance, value): Object.__setitem__(instance, self.function.__name__, value)


def borrow(abc, names):
    def decorate(cls):
        for name in names.split():
            setattr(cls, name, getattr(abc, name))
        abc.register(cls)
        return cls
    return decorate


class Thrown(Exception):
    """What JavaScript threw, if it was not an error."""
    value = property(lambda self: self.args[0])


class ThrownLikeError(Thrown):
    def __getattribute__(self, name):
        get = Thrown.__getattribute__
        return get(self, name) if name[:2] == '__' or hasattr(Thrown, name) else getattr(get(self, 'value'), name)
    def __str__(self): return str(self.message)
    def __repr__(self): return f'{type(self).__name__}({str(self)!r})'


def defaults_of(function): return (None,) * item(function, 'length') or None


class _Function(Callable):
    __name__ = property(lambda self: str(self.name), lambda self, name: Object.defineProperty(self, 'name', value=name, configurable=True))
    locals().update(__doc__=None, __kwdefaults__=None, __closure__=None, __globals__={}, __builtins__=__builtins__)
    def __getattr__(self, name):
        match name:
            case '__code__': return code_of(self)
            case '__defaults__': return defaults_of(self)
            case '__qualname__': return self.__name__
            case '__type_params__': return ()
            case '__annotate__': return None
            case '__annotations__': return annotations.getOrInsertComputed(self.__annotate__ or self, lambda key: {} if key is self else key(1))
        raise AttributeError(f'{type(self).__name__!r} object has no attribute {name!r}', name=name, obj=self)
    def __reduce__(self): return find_home(self).__qualname__
    def __copy__(self): return self
    def __deepcopy__(self, memo): return self


def find_home(value):
    """For those who look it up by its name."""
    for home in list(sys.modules.values()) if value.__module__ == 'js' else ():
        if isinstance(home, module) and Reflect.get(home.__js__, value.__name__) is value:
            value.__module__ = home.__name__
    return value


def code_of(function, *names):
    """Tells what inspect wants to know."""
    names += tuple(f'arg{i}' for i in range(item(function, 'length')))
    kind = {'GeneratorFunction': 0x20, 'AsyncFunction': 0x80, 'AsyncGeneratorFunction': 0x200}.get(Reflect.get(function, Symbol.toStringTag), 0)
    file, line = origin_of(function)
    return (lambda: None).__code__.replace(co_name=function.__name__, co_qualname=function.__name__, co_filename=file, co_firstlineno=line, co_flags=0xf | kind,
        co_argcount=len(names), co_posonlyargcount=len(names), co_varnames=(*names, 'args', 'kwargs'), co_nlocals=len(names) + 2)


class _Array(list):
    def __init__(self, *args):
        self.clear()
        Object.assign(self, model := globalThis.Array(*args), {'length': len(model)})


class _Map(dict):
    def __init__(self, items=None, /):
        for entry in items.items() if isinstance(items, dict) else items or ():
            self.set(Reflect.get(entry, 0), Reflect.get(entry, 1))


class _Set(set):
    def __init__(self, values=None, /):
        set.clear(self)
        for value in values or ():
            self.add(value)
    def __getitem__(self, *unused): raise TypeError(f'{type(self).__name__!r} object is not subscriptable')
    __setitem__ = __delitem__ = __getitem__


class _Error(Exception):
    def __init__(self, message=None, options=None, /, **kwargs):
        super().__init__('' if message is None else globalThis.String(message))
        if message is not None and not Object.hasOwn(self, 'message'):
            Object.defineProperty(self, 'message', value=self.args[0], writable=True, configurable=True)
        if isinstance(options := options or kwargs, dict) and 'cause' in options:
            self.__cause__ = as_exception(options['cause'])


class _Twinned:
    def __str__(self): return str(self.message)
    def __reduce__(self): return _restore, (self.constructor, self.message, getattr(self, 'errors', None), dict(vars(self)))


def _restore(cls, message, errors, state):
    return Object.assign(cls(message) if errors is None else cls(errors, message), state)


class Sized:
    def __len__(self): return self.size


def position(self, index):
    try:
        return range(len(self))[index]
    except IndexError:
        raise IndexError(f'{self.__class__.__name__} index out of range') from None
    except TypeError:
        return [][index]


@borrow(SequenceABC, '__contains__ __reversed__ index count')
class Sequence:
    def __len__(self): return self.length
    def __getitem__(self, key):
        if isinstance(key, slice):
            r = range(len(self))[key]
            return self.slice(r.start, max(r.stop, r.start)) if r.step == 1 and hasattr(self, 'slice') else getattr(self.constructor, 'from', list)(map(self.__getitem__, r))
        return Reflect.get(self, position(self, key)) if hasattr(key, '__index__') else item(self, key)
    def __setitem__(self, key, value):
        if not isinstance(key, slice):
            return Object.__setitem__(self, position(self, key) if hasattr(key, '__index__') else key, value)
        for i, new in list(zip(range(len(self))[key], value, strict=True)):
            self[i] = new


class _ArrayBuffer:
    def __reduce__(self): return _buffer, (bytes(self),)


def _buffer(data): return globalThis.Uint8Array(data).buffer


class _TypedArray:
    __hash__ = None
    def __eq__(self, other): return memoryview(self).__eq__(other)
    def __reduce__(self): return type(self), (_buffer(memoryview(self).cast('B')),), {name: getattr(self, name) for name in Object.keys(self)[len(self):]} or None


class _Uint8Array(bytearray):
    __reduce__, __reduce_ex__ = _TypedArray.__reduce__, object.__reduce_ex__


class _Buffer:
    @override
    def copy(self, *args): return item(self, 'copy')(*args) if args else bytearray.copy(self)


class Floats:
    def __getitem__(self, key): return float(value) if type(value := super().__getitem__(key)) is int and hasattr(key, '__index__') else value
    def __iter__(self): return map(float, super().__iter__())


@borrow(MutableSequence, 'clear extend pop remove __iadd__')
class ArrayLike(Sequence, Iterable, Object):
    """An array that runs code to tell what it has."""
    __class__ = property(lambda self: list)
    __hash__ = None
    def __new__(cls, *args): return list(*args)
    def __init__(self, items=(), /): self[:] = items
    def __getitem__(self, key): return super().__getitem__(key if isinstance(key, slice) else position(self, key))
    def __repr__(self, active=[]):
        if any(self is other for other in active):
            return '[...]'
        active.append(self)
        try:
            return repr(list(self))
        finally:
            active.pop()
    def __radd__(self, other): return other + list(self) if isinstance(other, list) else NotImplemented
    def __reduce__(self): return list, (), None, iter(self)
    def __setitem__(self, key, value):
        if not isinstance(key, slice) or key.step not in (1, None):
            return super().__setitem__(key if isinstance(key, slice) else position(self, key), value)
        r = range(len(self))[key]
        self.splice(r.start, len(r), *value)
    def __delitem__(self, key):
        r = position(self, key)
        for i in sorted(r, reverse=True) if isinstance(key, slice) else [r]:
            self.splice(i, 1)
    def __imul__(self, count):
        self[:] = list(self) * count
        return self
    def append(self, value): self.push(value)
    def insert(self, index, value): self.splice(index, 0, value)
    def reverse(self): item(self, 'reverse')()
    def sort(self, *, key=None, reverse=False): self[:] = sorted(self, key=key, reverse=reverse)

def on_copy(method): return lambda self, *args: method(list(self), *[list(arg) if isinstance(arg, ArrayLike) else arg for arg in args])
for name in '__add__ __mul__ __rmul__ __eq__ __ne__ __lt__ __le__ __gt__ __ge__ copy'.split():
    setattr(ArrayLike, name, on_copy(getattr(list, name)))
ArrayLike.__name__ = 'list'


class Container:
    def __contains__(self, key): return self.has(key)


class Lookup:
    def __getitem__(self, key):
        if (value := self.get(key)) is not None or self.has(key):
            return value
        if typeof(key) == 'symbol':
            return item(self, key)
        raise KeyError(key)
    def __setitem__(self, key, value): self.set(key, value)
    def __delitem__(self, key):
        if not self.has(key):
            raise KeyError(key)
        self.delete(key)


class LookupWithDefault:
    @override
    def get(self, key, default=None): return item(self, 'get')(key) if self.has(key) else default


@borrow(MutableMapping, 'pop popitem clear update setdefault _MutableMapping__marker')
class Mapping(LookupWithDefault):
    def __iter__(self): return iter(item(self, 'keys')())
    def __len__(self): return sum(1 for key in self)
    def items(self): return list(map(tuple, self.entries()))
    @override
    def keys(self): return KeysView(self)
    @override
    def values(self): return list(item(self, 'values')())


class Quantity:
    def __float__(self): return float(globalThis.Number(self))
    def __int__(self): return int(globalThis.Number(self))
    def __lt__(self, other): return self.valueOf() < other
    def __le__(self, other): return self.valueOf() <= other
    def __gt__(self, other): return self.valueOf() > other
    def __ge__(self, other): return self.valueOf() >= other


def wrapper(*types):
    def forward(name): return lambda self, *args: getattr(self.valueOf(), name, lambda *args: NotImplemented)(*[arg.valueOf() if isinstance(arg, Quantity) else arg for arg in args])
    names = {name for cls in types for name, value in vars(cls).items() if type(value) is type(int.__add__)} - {'__getattribute__', '__repr__'}
    return type('Wrapper', (), {name: forward(name) for name in names} | {'__reduce__': lambda self: (Object, (self.valueOf(),))})


class _Date:
    def __eq__(self, other): return self.valueOf() == other.valueOf() if isinstance(other, globalThis.Date) and hasattr(other, 'valueOf') else NotImplemented
    def __hash__(self): return hash(self.valueOf())
    def __reduce__(self): return type(self), (self.valueOf(),), vars(self) or None
    def timestamp(self): return self.valueOf() / 1000


class _RegExp:
    def __reduce__(self): return type(self), (self.source, self.flags)


class _URL:
    def __eq__(self, other): return self.href == other.href if isinstance(other, _URL) else NotImplemented
    def __hash__(self): return hash(self.href)
    def __reduce__(self): return type(self), (self.href,)
    def __fspath__(self): return globalThis.Bun.fileURLToPath(self)


class Generator:
    def __del__(self): self.close()
    def send(self, value): return unwrap(self.next(value))
    def close(self):
        if not (result := self['return']()).done:
            raise RuntimeError('generator ignored GeneratorExit')
        return result.value
    @override
    def throw(self, error, *unused): return unwrap(self['throw'](as_thrown(error)))


class Coroutine(Thenable):
    def send(self, value): return next(self.__await__())
    def throw(self, error, *unused):
        self.close()
        raise error
    def close(self):
        for future in futures_holding_up(self):
            future.cancel()


async def unwrap_async(promise):
    if getattr(result := await promise, 'done', False):
        raise StopAsyncIteration
    return result.value


class AsyncIterator:
    def __aiter__(self): return self
    def __anext__(self): return unwrap_async(self.next())
    def asend(self, value): return unwrap_async(self.next(value))
    def athrow(self, error): return unwrap_async(self['throw'](as_thrown(error)))
    async def aclose(self): await self['return']()


class async_iterator(AsyncIterator):
    def __init__(self, iterator): self.iterator, self.next, self.is_done = iterator, iterator.next, False
    def __getitem__(self, name): return item(self.iterator, name)
    async def __anext__(self):
        self.is_done = True
        result = await unwrap_async(self.next())
        self.is_done = False
        return result
    def __del__(self):
        if not self.is_done and hasattr(self.iterator, 'return'):
            self.iterator.return_()


class AsyncIterable:
    def __aiter__(self):
        iterator = item(self, Symbol.asyncIterator)()
        return iterator if hasattr(iterator, '__anext__') and not isinstance(iterator, AsyncIterator) else async_iterator(iterator)


class Disposable:
    def __enter__(self): return self
    def __exit__(self, *unused): item(self, Symbol.dispose)()


class AsyncDisposable:
    async def __aenter__(self): return self
    async def __aexit__(self, *unused): await item(self, Symbol.asyncDispose)()


for base, names in {
    _Function: 'Function', _Array: 'Array', _Map: 'Map', _Set: 'Set', _Error: 'Error', TypeError: 'TypeError', ValueError: 'RangeError SyntaxError URIError', _Date: 'Date', _RegExp: 'RegExp', _URL: 'URL',
    _ArrayBuffer: 'ArrayBuffer', _TypedArray: 'TypedArray', _Uint8Array: 'Uint8Array', _Buffer: 'Buffer',
    wrapper(int, float): 'Number Boolean BigInt', wrapper(str): 'String', Floats: 'Float16Array Float32Array Float64Array', LookupWithDefault: 'WeakMap', Mapping: 'Headers URLSearchParams FormData CookieMap',
}.items():
    builtins.update(dict.fromkeys(names.split(), base))

# A class gets these bases if its prototype has all that follows.
mixins.update({
    Lookup: ('get', 'has'), Container: ('has',), Sized: ('size', 'has'), Sequence: ('length', Symbol.iterator),
    Generator: ('next', 'throw', 'return', Symbol.iterator), AsyncIterator: ('next', Symbol.asyncIterator), AsyncIterable: (Symbol.asyncIterator,),
    Disposable: (Symbol.dispose,), AsyncDisposable: (Symbol.asyncDispose,),
    Iterator: ('next', Symbol.iterator), Iterable: (Symbol.iterator,), Coroutine: ('then', 'catch'), Thenable: ('then',), Buffer: ('byteLength',), Quantity: ('valueOf',),
})
Reflect, annotations = globalThis.Reflect, globalThis.WeakMap()


def kw(*args, **kwargs):
    """What a function takes for keyword arguments if JavaScript passes it last."""
    result = new_keywords()
    dict.update(result, *args, **kwargs)
    return result


def replace_in_frames(old, new):
    frame = sys._getframe(1)
    while frame and frame.f_globals is globals():
        frame = frame.f_back
    while frame and any(value is old or type(value) is tuple and any(part is old for part in value) for value in frame.f_locals.values()):
        frame.f_locals.update({name: new for name, value in frame.f_locals.items() if value is old})
        frame = frame.f_back


def succeed(old, new, count):
    """Returns the class for what still refers to the old one."""
    replace_in_frames(old, new)
    state = object.__getstate__(old)
    attributes, slots = state if type(state) is tuple else (state, {})
    for name, value in *list((attributes or {}).items())[:count], *slots.items():
        Object.hasOwn(new, name) or object.__setattr__(new, name, value)
    if '__predecessor__' not in vars(cls := type(old)):
        def forward(name): return lambda self, *args, **kwargs: getattr(successor(self), name)(*args, **kwargs)
        special = {name for base in cls.__mro__[:-1] for name, value in vars(base).items() if name[:2] == '__' and hasattr(value, '__get__') and callable(value)} | {'__eq__', '__hash__'}
        type.__setattr__(cls, '__predecessor__', type(cls.__name__, (Object,), {name: forward(name) for name in special - {'__new__', '__init__', '__del__', '__getattr__'}} | {
            '__getattribute__': lambda self, name: getattr(successor(self), name),
            '__setattr__': lambda self, name, value: setattr(successor(self), name, value),
            '__delattr__': lambda self, name: delattr(successor(self), name),
        }))
    return cls.__predecessor__


def property_of(getter, setter):
    return property(getter and (lambda self: Reflect.apply(getter, self, [])), setter and (lambda self, value: Reflect.apply(setter, self, [value])))


# What JavaScript finds above the prototypes of these types.
def prototype(parent, *names):
    def decorate(cls):
        result = Object.create(getattr(globalThis, parent).prototype)
        for name, value in getattr(cls, '__dict__', cls).items():
            if name[:2] != '__':
                define(result, getattr(Symbol, name[1:]) if name[0] == '_' else name, value)
        prototypes.update(dict.fromkeys(names, result))
    return decorate

def converting(constructor, convert, accepts=bool):
    def forward(method): return lambda self, *args: Reflect.apply(method, convert(self), args)
    methods = getattr(globalThis, constructor).prototype
    return {name: forward(methods[name]) for name in Object.getOwnPropertyNames(methods) if name not in ('constructor', 'size') and accepts(name)}

def has(self, key):
    try:
        return key in self
    except TypeError:
        return False

def live(keys, parts=None, part=lambda key: key):
    """Goes on when the container changes, as iterators of JavaScript do."""
    seen = []
    try:
        for key, value in zip(keys, keys if parts is None else parts):
            seen.append(key)
            yield value
        if seen == list(keys):
            return
    except RuntimeError:
        pass
    seen = set(seen)
    while fresh := [key for key in keys if key not in seen]:
        for key in fresh:
            if key in keys:
                seen.add(key)
                yield part(key)

def for_each(self, callback, this=None):
    if not callable(callback):
        raise globalThis.TypeError('forEach requires a function')
    for key, value in item(self, 'entries')():
        Reflect.apply(callback, this, [value, key, self])

started = globalThis.WeakMap()
def view(part):
    """What keys(), values() and items() return is an iterator too."""
    def iterate(self): return started.get(self) or live(mapping := self.mapping if hasattr(self, 'mapping') else self._mapping, self, part.__get__(mapping))
    def next(self): return item(started.getOrInsert(self, iterate(self)), 'next')()
    return {name: globalThis.Iterator.prototype[name] for name in 'map filter take drop flatMap reduce toArray some every find'.split()} | {'next': next, '_iterator': iterate}

for parent, names in {
    'Error': 'BaseException', 'TypeError': 'TypeError AttributeError', 'SyntaxError': 'SyntaxError', 'ReferenceError': 'NameError', 'RangeError': 'ValueError OverflowError RecursionError IndexError MemoryError',
    'Uint8Array': 'bytes bytearray', 'Array': 'list tuple', 'Object': 'dict frozendict types.SimpleNamespace',
}.items():
    prototypes.update(dict.fromkeys(names.split(), getattr(globalThis, parent).prototype))

@prototype('Object', 'mappingproxy')
class _:
    def get(self, key, default=None): return type(self).get(self, key, default) if type(key).__hash__ else default
    def set(self, key, value): self[key] = value; return self
    def delete(self, key): return has(self, key) and not self.__delitem__(key)
    def getOrInsert(self, key, value): return type(self).setdefault(self, key, value)
    def getOrInsertComputed(self, key, callback):
        if key not in self or not callable(callback):
            self[key] = callback(key)
        return self[key]
    def entries(self): return item(type(self).items(self), Symbol.iterator)()
    forEach, _iterator = for_each, entries

class SetLike:
    locals().update(converting('Set', globalThis.Set))
    size = property(len)
    has = has
    def add(self, value): type(self).add(self, value); return self
    def delete(self, value): return has(self, value) and not type(self).discard(self, value)
    def clear(self): type(self).clear(self)
    def keys(self): return item(self, Symbol.iterator)()
    def entries(self): return ([value, value] for value in item(self, Symbol.iterator)())
    def toJSON(self): return list(self)
    def _iterator(self): return live(self)
    values, forEach = keys, for_each

prototype('Set', 'set', 'frozenset', 'collections.abc.Set', '_weakrefset.WeakSet')(SetLike)
prototype('Set', 'dict_keys', 'collections.abc.KeysView')(vars(SetLike) | view(lambda self, key: key))
prototype('Set', 'dict_items', 'collections.abc.ItemsView')(vars(SetLike) | view(lambda self, key: (key, self[key])))
prototype('Iterator', 'dict_values', 'collections.abc.ValuesView')(view(lambda self, key: self[key]))
del SetLike

@prototype('Array', 'collections.deque')
class _:
    def push(self, *values): self.extend(values); return len(self)
    def unshift(self, *values): self.extendleft(reversed(values)); return len(self)
    def pop(self): return type(self).pop(self) if self else None
    def shift(self): return self.popleft() if self else None
    def values(self):
        count = 0
        try:
            for count, value in enumerate(self, 1):
                yield value
        except RuntimeError:
            yield from Reflect.apply(globalThis.Array.prototype['values'], self, []).drop(count)
    _iterator = values

@prototype('String', 'str')
class _:
    def valueOf(self): return str.__str__(self)
    toString = toJSON = _toPrimitive = valueOf
    _toStringTag = 'String'

@prototype('Number', 'int', 'float')
class _:
    locals().update(converting('Number', lambda self: +self))
    def valueOf(self): return +self
    def toString(self, radix=None): return Object(+self).toString(radix)
    toJSON = _toPrimitive = valueOf
    _toStringTag = 'Number'

def to_date(self):
    return globalThis.Date(self.timestamp() * 1000 if hasattr(self, 'timestamp') else self.isoformat())

@prototype('Date', 'datetime.date')
class _:
    locals().update(converting('Date', to_date, lambda name: name[:3] != 'set'))
    def toJSON(self): return self.isoformat()
    _toStringTag = 'Date'

async def asynchronous(): yield
prototypes.update(generator=Object.getPrototypeOf(live).prototype, async_generator=Object.getPrototypeOf(asynchronous).prototype)

@prototype('Object', 'datetime.time', 'uuid.UUID', 'decimal.Decimal')
class _:
    def toJSON(self): return str(self)

@prototype('Object', 'enum.Enum')
class _:
    def toJSON(self): return self.value

@prototype('AggregateError', 'BaseExceptionGroup')
class _:
    errors = property(lambda self: list(self.exceptions))

@prototype('Error', 'OSError')
class _:
    code = property(lambda self: __import__('errno').errorcode.get(self.errno))
    path = property(lambda self: self.filename)
    dest = property(lambda self: self.filename2)
    errno = property(lambda self: -number if type(number := self.errno) is int else number, lambda self, number: setattr(self, 'errno', abs(number)))


def to_json(self):
    return self.__fspath__() if hasattr(self, '__fspath__') else self.__index__() if hasattr(self, '__index__') else float(self)


def cloneable(self):
    for cls, convert in (globalThis.Array, list), (globalThis.Set, globalThis.Set), (globalThis.Date, to_date), ((str, int, float), lambda self: Object(item(self, 'valueOf')())):
        if isinstance(self, cls):
            return convert(self)
    return None if callable(self) or not type(self).__flags__ & 512 else self


waiting = {}
def in_turn(start, is_last=False):
    """A generator serves one request after the other."""
    async def request(self, value=None):
        if (key := id(self)) in waiting:
            await globalThis.Promise(lambda resolve: waiting[key].append(resolve))
        elif hasattr(self, 'ag_running'):
            waiting[key] = []
        try:
            return {'value': await start(self, value), 'done': is_last}
        except StopAsyncIteration:
            return {'value': None, 'done': True}
        finally:
            waiting[key].pop(0)() if waiting.get(key) else waiting.pop(key, None)
    return request

async def close(self, value):
    try:
        return await globalThis.Promise.resolve(value)
    finally:
        await self.aclose()

async_next = in_turn(lambda self, value: self.asend(value) if getattr(self, 'ag_suspended', False) else anext(self))
async_throw = in_turn(lambda self, error: self.athrow(as_exception(error)) if getattr(self, 'ag_frame', True) else globalThis.Promise.reject(error))
async_return = in_turn(close, True)


class Guest:
    """The event loop of the process, as a part of one that waits in its own way."""
    def __init__(self, loop): self.loop, self.files, self.timer = loop, {-1}, loop.call_soon(self)
    def __call__(self):
        self.timer.cancel()
        *files, seconds = run_as_guest()
        files = {-1, *files}
        for file in files - self.files:
            self.loop.add_reader(file, self)
        for file in self.files - files:
            self.loop.remove_reader(file)
        self.files = files
        self.timer = self.loop.call_later(seconds, self)
    def leave(self):
        self.timer.cancel()
        for file in self.files - {-1}:
            self.loop.remove_reader(file)

def visit(loop, thread, guests={}):
    count = len(guests)
    if thread in guests:
        guests.pop(thread).leave()
    if (asyncio := sys.modules.get('asyncio')) and hasattr(type(loop), 'add_reader') and not isinstance(loop, asyncio.BaseEventLoop):
        guests[thread] = Guest(loop)
    return len(guests) - count

def run_in_new_loop(awaitable):
    import asyncio
    return asyncio.run(awaitable, loop_factory=asyncio.EventLoop)


def stack(error):
    lines = []
    tb = error.__traceback__
    while tb:
        lines.append(f'\n    at {tb.tb_frame.f_code.co_qualname} ({tb.tb_frame.f_code.co_filename}:{tb.tb_lineno}:1)')
        tb = tb.tb_next
    return f'{type(error).__name__}: {error}' + ''.join(reversed(lines))


def locate(file):
    directory, module = _path_split(file.removesuffix('.py').removesuffix('/__init__'))
    while _path_isfile(directory + '/__init__.py'):
        directory, package = _path_split(directory)
        module = f'{package}.{module}'
    return directory, module


def import_python(name):
    if name.startswith('python:'):
        if (directory := _path_split(globalThis.Bun.main)[0]) not in sys.path:
            sys.path.insert(0, directory)
        return _gcd_import(name[7:])
    if getattr(sys.modules['__main__'], '__file__', None) == name:
        return sys.modules['__main__']
    directory, module = locate(name)
    if directory not in sys.path:
        sys.path.insert(0, directory)
    top = module.partition('.')[0]
    if name.endswith('.py') and top not in sys.stdlib_module_names and getattr(sys.modules.get(top), '__file__', name).startswith(f'{directory}/{top}') and getattr(found := _gcd_import(module), '__file__', name) == name:
        return found
    return sys.modules.get(name) or _load(spec_from_file_location(name, name, loader=SourceFileLoader(name, name)))


def exported_names(module):
    names = [*getattr(module, '__all__', ()), *getattr(module, '__dict__', ())] if Object(module) is module else ()
    return list({str.__str__(name) for name in names if isinstance(name, str)} - {'__builtins__', 'default'})


def forget_program():
    """For a reload. Libraries stay."""
    for name, module in [*sys.modules.items()]:
        file = getattr(module, '__dict__', {}).get('__file__')
        if type(file) is str and name.partition('.')[0] not in sys.stdlib_module_names and '/site-packages/' not in file and not file.endswith('.so'):
            del sys.modules[name]
    sys.modules.setdefault('__main__', type(sys)('__main__'))
    sys.path_importer_cache.clear()


class module(type(sys)):
    def __getattr__(self, name):
        exports = self.__dict__.get('__js__')
        if name == '__all__':
            return [name for name in Object.keys(exports) if name.isidentifier()]
        try:
            return item(exports, name)
        except (KeyError, TypeError):
            if name == 'default':
                return exports
            if name[-1:] == '_' and name[:-1] in keywords:
                return getattr(self, name[:-1])
            raise AttributeError(f'module {self.__name__!r} has no attribute {name!r}') from None
    def __setattr__(self, name, value):
        if self.__name__ == 'js' and not name.startswith('__'):
            return setattr(globalThis, name, value)
        super().__setattr__(name, value)
    def __dir__(self): return {*self.__dict__, *Object.getOwnPropertyNames(self.__js__)}
    def __call__(self, *args, **kwargs): return self.default(*args, **kwargs)
    def __mro_entries__(self, bases): return (self.default,) if isinstance(self.default, type) else self.default.__mro_entries__(bases)
    def __instancecheck__(self, instance): return isinstance(instance, self.default)
    def __subclasscheck__(self, subclass): return issubclass(subclass, self.default)


def caller(): return getattr(sys._getframe(1).f_back, 'f_globals', {}).get('__file__') or globalThis.process.cwd() + '/[python]'


class JavaScriptLoader:
    @staticmethod
    def create_module(spec): return module(spec.name)
    @staticmethod
    def exec_module(self):
        origin = self.__spec__.origin
        if origin == 'js':
            vars(self).update(__js__=globalThis, null=null, typeof=typeof, Thrown=Thrown, kw=kw, _restore=_restore, _buffer=_buffer, require=lambda name: require(name, caller()), import_module=lambda name: import_(name, caller()))
            return
        try:
            self.__js__ = Object() if origin == 'node' else require(origin, '/')
        except TypeError as error:
            if not str(error).startswith(f'require() async module "{origin}"'):
                raise
            self.__js__ = wait(import_(origin, '/'))


def make_spec(name, origin):
    spec = ModuleSpec(name, JavaScriptLoader, origin=origin)
    spec.has_location = origin.startswith('/')
    if origin != 'js':
        before, found, after = origin.rpartition('/node_modules/')
        spec.submodule_search_locations = [origin + ':' if origin in ('node', 'bun') else f'{before}\0{name.replace(".", "/")}' if found else _path_split(origin)[0] if spec.has_location else origin + '/']
    return spec


def merge_specs(namespace, spec):
    directories = namespace.submodule_search_locations._path
    if spec.origin in ('js', 'node', 'bun') or spec.origin.startswith(tuple(directory + '/' for directory in directories)):
        namespace.loader, namespace.origin, namespace.has_location = spec.loader, spec.origin, spec.has_location
        namespace.submodule_search_locations = list(dict.fromkeys(directories + (spec.submodule_search_locations or [])))


def fill_namespace(self, spec):
    merge_specs(self.__spec__, spec)
    if self.__spec__.loader is JavaScriptLoader:
        _init_module_attrs(self.__spec__, self, override=True).__class__ = module
        JavaScriptLoader.exec_module(self)


if sys.__stdout__:
    sys.__stdout__.reconfigure(line_buffering=True)
