__name__ = 'js'
keywords.update('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split())


def twin(key, name=None, is_mutual=True):
    """A method that gets what JavaScript has under the key, which it overrides in turn if that is mutual."""
    def decorate(function=None):
        result = new_twin(name or function.__name__, key, function)
        if is_mutual:
            twins[key] = *twins.get(key, ()), result
        return result
    return decorate

def override(function): return twin(function.__name__, is_mutual=False)(function)


def borrow(abc, names): return lambda cls: adopt_methods(cls, abc, names.split())


class Thrown(Exception):
    """What JavaScript threw, if it was not an error."""
    value = property(lambda self: self.args[0])


class ThrownLikeError(Thrown):
    def __getattribute__(self, name):
        get = Thrown.__getattribute__
        return get(self, name) if name[:2] == '__' or hasattr(Thrown, name) else getattr(get(self, 'value'), name)
    def __str__(self): return str(self.message)
    def __repr__(self): return f'{type(self).__name__}({str(self)!r})'


def class_behind(proxy, bases): return proxy.__mro__[:1]


class _Function(Callable):
    __imitates__ = function
    __name__ = property(lambda self: str(self.name) or '<lambda>', lambda self, name: Original.defineProperty(self, 'name', value=name, configurable=True))
    locals().update(__doc__=None, __closure__=None, __globals__={}, __builtins__=__builtins__)
    def __getattr__(self, name):
        match name:
            case '__code__': return code_of(self)
            case '__defaults__' | '__kwdefaults__': return defaults_of(self, name[2] == 'k')
            case '__qualname__': return f'{owner.__qualname__}.{self.__name__}' if (owner := owner_of(self)) is not None else self.__name__
            case '__type_params__': return ()
            case '__annotate__': return None
            case '__annotations__': return annotations.getOrInsertComputed(self.__annotate__ or self, lambda key: {} if key is self else key(1))
        raise AttributeError(f'{type(self).__name__!r} object has no attribute {name!r}', name=name, obj=self)
    def __reduce__(self): return find_home(self).__qualname__ if (owner := owner_of(self)) is None else (getattr, (owner, self.__name__))
    def __copy__(self): return self
    def __deepcopy__(self, memo): return self


class _Mock:
    """Is described like the function of Python that it stands for."""
    def __getattribute__(self, name):
        if name[:2] == '__' and not is_foreign(model := function_behind(self)) and not Original.hasOwn(self, name):
            if name == '__wrapped__' or name == '__func__' and type(descriptor_of(model_of(self))) not in (type(None), staticmethod):
                return model
            if name in ('__module__', '__qualname__', '__doc__', '__annotate__', '__annotations__', '__type_params__', '__func__', *getattr(model, '__dict__', ())):
                return getattr(model, name)
        return super().__getattribute__(name)
    def __getattr__(self, name): return super().__getattr__(name) if name[:2] == '__' or is_foreign(model := function_behind(self)) else getattr(model, name)

def function_behind(mock):
    descriptor = descriptor_of(model := model_of(mock))
    return model if descriptor is None else getattr(descriptor, '__func__', descriptor)


def find_home(value):
    """For those who look it up by its name."""
    for home in list(sys.modules.values()) if value.__module__ == 'js' else ():
        if isinstance(home, module) and Original.get(home.__js__, getattr(value, '__name__', '')) is value:
            value.__module__ = home.__name__
    return value


class Body:
    def __init__(self, function): self.__call__ = function
    def __reduce__(self): raise TypeError(f'cannot pickle {self.__call__!r}')


def split(tokens, depth):
    parts = [[]]
    for token in tokens:
        parts.append([]) if token == (depth, ',') else parts[-1].append(token)
    return [part for part in parts if part]

def is_name(text): return text.isidentifier() and text.isascii() and text not in {*keywords, '__debug__'}

def parameters_of_method(method):
    parameters = [*__import__('inspect').signature(getattr(method, '__func__', method), annotation_format=4).parameters.values()]
    return [[each for each in parameters if each.kind in kinds][skip:] for kinds, skip in [((0, 1), type(method) is not staticmethod), ((2,), 0), ((3,), 0), ((4,), 0)]]

class Shape:
    """The parameters of a function. A pattern at the end takes the keyword arguments. The order is that of the method of Python that it overrides."""
    def __init__(self, function):
        tokens, bound, uses_arguments = parameters_of(model_of(function))
        parts, length = split(tokens or (), 0), Original.get(function, 'length')
        self.has_rest = self.has_others = tokens is None or bool(parts and parts[-1][0][1] == '...' and parts.pop()) or uses_arguments
        del parts[:bound]
        parts += [[(0, ''), (0, '=' * (tokens is None))]] * (min(length, 255) - len(parts) if type(length) is int else 0)
        keys = split(parts[-1][1:parts[-1].index((0, '}'))], 1) if parts and parts[-1][0][1] == '{' and not self.has_rest else None
        keys = keys and {key[0][1] + '_' * (key[0][1] in keywords): (None,) * ((1, '=') in key or (0, '=') in parts[-1]) for key in keys}
        try:
            named, rest, keyword_only, others = parameters_of_method(method) if (method := overridden_by(function)) else ((),) * 4
        except (TypeError, ValueError):
            method = named = keyword_only = ()
        if keys is not None and (len(parts) > len(named) or not keys.keys().isdisjoint(each.name for each in named[len(parts) - 1:] + keyword_only)):
            named = named[:len(parts) - 1]
            parts.pop()
        else:
            keys = None
        self.names, written = {}, [part[0][1] for part in parts]
        for place, (name, part) in enumerate(zip(written, parts)):
            if not is_name(name) or name in self.names:
                name = next(each for count in range(len(parts) + 1) if (each := f'arg{place}' + '_' * count) not in written)
            self.names[name] = (None,) * ((0, '=') in part)
        self.order = (('', None),) * len(parts)
        if method:
            own = [*self.names.values()] + [()] * len(named)
            count = len(parts) if tokens is not None else len(named)
            self.names = {each.name: default or (each.default,) * (each.default is not each.empty) for each, default in zip(named[:count] if self.has_rest else named, own)}
            self.order = tuple((each.name * each.kind, *self.names[each.name], None) for each in named[:count])
            if keys is None and not self.has_rest:
                keys, self.has_others = {each.name: (each.default,) * (each.default is not each.empty) for each in keyword_only}, bool(others)
                count -= bool(keys or others)
            self.has_rest |= bool(rest) or count > len(named)
        self.unnamed = len(self.names) - sum(each.kind for each in named[:len(self.names)])
        self.keys = {key: default for key, default in (keys or {}).items() if is_name(key) and key not in self.names}
        self.has_others |= len(self.keys) < len(keys or ())

def shape_of(function): return shapes.getOrInsertComputed(function, lambda key: {}).get(method := overridden_by(function)) or shapes.get(function).setdefault(method, Shape(function))
def order_of(function): return (shape := shape_of(function)).order, None if overridden_by(function) else shape.keys
def defaults_of(function, is_for_keywords=False):
    if is_for_keywords:
        return {key: default[0] for key, default in shape_of(function).keys.items() if default} or None
    defaults = [*shape_of(function).names.values()]
    return tuple((*default, None)[0] for default in defaults[next((place for place, default in enumerate(defaults) if default), len(defaults)):]) or None

def code_of(function, method=None, first=None): return codes.getOrInsertComputed(method or function, lambda key: new_code(function, method, first))
def new_code(function, method, first):
    shape = shape_of(function)
    free = lambda name: free(name + '_') if name in shape.names or name in shape.keys else name
    names, unnamed, rest, others = [free(first)] * bool(method) + [*shape.names], shape.unnamed + bool(method), ['*' + free('args')] * shape.has_rest, ['**' + free('kwargs')] * shape.has_others
    parameters = names[:unnamed] + ['/'] * bool(shape.unnamed) + names[unnamed:] + (rest or ['*'] * bool(shape.keys)) + [*shape.keys] + others
    kind = {'GeneratorFunction': 0x20, 'AsyncFunction': 0x80, 'AsyncGeneratorFunction': 0x200}.get(Original.get(function_behind(function), Symbol.toStringTag), 0)
    file, line = origin_of(function)
    code = eval(f"lambda {','.join(parameters)}:(...).__call__({','.join(names + rest + [f'{key}={key}' for key in shape.keys] + others)})").__code__
    return code.replace(co_name=function.__name__, co_qualname=function.__qualname__, co_filename=file, co_firstlineno=line, co_flags=code.co_flags & 0xf | kind, co_consts=(Body(method or function), *code.co_consts[1:]))


class _Array(list):
    def __init__(self, *args):
        self.clear()
        Original.assign(self, model := Original.Array(*args), {'length': len(model)})
    length = property(len, lambda self, value: Original.assign(self, {'length': value}))


class _Map(dict):
    def __init__(self, items=None, /):
        for entry in items.items() if isinstance(items, dict) else items or ():
            self.set(Original.get(entry, 0), Original.get(entry, 1))


class _Set(set):
    def __init__(self, values=None, /):
        set.clear(self)
        for value in values or ():
            self.add(value)


class _Error(Exception):
    def __init__(self, message=None, options=None, /, **kwargs):
        super().__init__('' if message is None else Original.String(message))
        if message is not None and not Original.hasOwn(self, 'message'):
            Original.defineProperty(self, 'message', value=self.args[0], writable=True, configurable=True)
        if isinstance(options := options or kwargs, dict) and 'cause' in options:
            self.__cause__ = as_exception(options['cause'])


class _Twinned:
    def __str__(self): return str(self.message)
    def __reduce__(self): return _restore, (self.constructor, self.message, getattr(self, 'errors', None), dict(vars(self)))


def _restore(cls, message, errors, state):
    return Original.assign(cls(message) if errors is None else cls(errors, message), state)


def position(self, index):
    if not hasattr(type(index), '__index__') or not -1 << 63 <= (index := range(index).stop) < 1 << 63:
        return [][index]
    if not -(size := len(self)) <= index < size:
        raise IndexError(f'{self.__class__.__name__} index out of range')
    return index % size


@borrow(Sequence, '__contains__ __reversed__ index count')
class Sequence:
    __len__ = twin('length', '__len__')()
    def __getitem__(self, key):
        if isinstance(key, slice):
            r = range(len(self))[key]
            return self.slice(r.start, max(r.stop, r.start)) if r.step == 1 and hasattr(self, 'slice') else getattr(self.constructor, 'from', list)(map(self.__getitem__, r))
        return Original.get(self, position(self, key)) if hasattr(key, '__index__') else item(self, key)
    def __setitem__(self, key, value):
        if not isinstance(key, slice):
            return Object.__setitem__(self, position(self, key) if hasattr(key, '__index__') else key, value)
        for i, new in list(zip(range(len(self))[key], value, strict=True)):
            self[i] = new


class Sized:
    __len__ = twin('size', '__len__')()


class _ArrayBuffer:
    def __reduce__(self): return _buffer, (bytes(self),)


def _symbol(name): return symbol_for(name)
def _buffer(data): return Original.Uint8Array(data).buffer


class _Numbers(borrow(MutableSequence, '')(array)):
    def __new__(cls, *args, **kwargs): return array.__new__(cls, 'b')
    __reduce_ex__, __copy__, __deepcopy__ = object.__reduce_ex__, None, None
    def __reduce__(self): return self.constructor, (_buffer(memoryview(self).cast('B')),), {name: getattr(self, name) for name in Original.keys(self)[len(self):]} or None


class _Uint8Array(bytearray):
    __reduce__, __reduce_ex__ = _Numbers.__reduce__, object.__reduce_ex__


class _Buffer:
    @override
    def copy(call, self, *args): return call(*args) if args else bytearray.copy(self)


@borrow(MutableSequence, '')
class ArrayLike(Elements):
    __slots__, __doc__, __class_getitem__ = (), list.__doc__, list.__class_getitem__

ArrayLike.__name__ = 'list'
del ArrayLike.__slots__


def by_splice(own, call, self, *args):
    result = own(new := list(old := list(self)), *args)
    start = next((i for i, (a, b) in enumerate(zip(old, new)) if a is not b), shorter := min(len(old), len(new)))
    rest = next((i for i in range(shorter - start) if old[~i] is not new[~i]), shorter - start)
    call(start, len(old) - start - rest, *new[start:len(new) - rest])
    return self if result is new else result

def pop(own, call, self, *args):
    if self and (not args or own is list.pop and args == (-1,) and type(*args) is int):
        return call()
    return by_splice(own, lambda *args: Original.apply(Original.get(self, 'splice'), self, args), self, *args) if own is list.pop else own(self, *args)

def sort(own, call, self, *args, **kwargs):
    if args:
        return call(*args)
    order, places, is_done = sorted(self, **kwargs), Original.Map(), False
    for place, value in enumerate(order):
        places.getOrInsert(value, place)
    def compare(first, second):
        nonlocal is_done
        is_done = True
        return item(places, 'get')(first) - item(places, 'get')(second)
    call(compare)
    for place, value in enumerate(order) if (is_done or any(value is None for value in order)) and len(order) == len(self) else ():
        if self[place] is not value:
            self[place] = value

def extend(own, call, self, values):
    values = list(values)
    for start in range(0, len(values), 4096):
        call(*values[start:start + 4096])
    return self if own is list.__iadd__ else None

def assign(own, call, self, key, value): by_splice(own, call, self, key, value) if type(key) is slice else own(self, key, value)
def for_effect(count): return lambda own, call, self, *args, **kwargs: (call(*args), None)[1] if len(args) == count and not kwargs else own(self, *args, **kwargs)

# How these methods of Python use what replaces a method of JavaScript.
adapters = {name: {name: None} for name in 'union intersection difference find join replace split keys values'.split()} | {
    'pop': dict(pop=pop), 'sort': dict(sort=sort), 'reverse': dict(reverse=for_effect(0)), 'clear': dict(clear=for_effect(0)), 'add': dict(add=for_effect(1)),
    'get': dict(get=lambda own, call, self, *args, **kwargs: own(self, *args, **kwargs) if kwargs or not args or not type(args[0]).__hash__ else call(*args)),
    'throw': dict(throw=lambda own, call, self, *args: unwrap(call(as_thrown(*args)))),
    'push': dict(append=for_effect(1), extend=extend, __iadd__=extend), 'splice': dict.fromkeys('pop insert remove clear __delitem__ __imul__'.split(), by_splice) | dict(__setitem__=assign),
}


class Container:
    __contains__ = twin('has', '__contains__')()


class Lookup:
    @twin('get')
    def __getitem__(call, self, key):
        if (value := call(key)) is not None or has_key(self, key):
            return value
        if typeof(key) == 'symbol':
            return item(self, key)
        raise KeyError(key)
    @twin('set')
    def __setitem__(call, self, key, value): call(key, value)
    @twin('delete')
    def __delitem__(call, self, key):
        if not has_key(self, key):
            raise KeyError(key)
        call(key)


class LookupWithDefault:
    __iter__ = __reversed__ = None
    @override
    def get(call, self, key, default=None): return call(key) if has_key(self, key) else default


@borrow(MutableMapping, 'pop popitem clear update setdefault _MutableMapping__marker')
class Mapping(LookupWithDefault):
    @twin('keys')
    def __iter__(call, self): return iter(call())
    def __len__(self): return sum(1 for key in self)
    def items(self): return list(map(tuple, self.entries()))
    @override
    def keys(call, self): return KeysView(self)
    @override
    def values(call, self): return list(call())


def number(call, self): return Original.Number(None if (value := call()) is self else value)

class Quantity:
    @twin('valueOf')
    def __float__(call, self): return float(number(call, self))
    @twin('valueOf', is_mutual=False)
    def __int__(call, self): return int(number(call, self))


def comparison(name, compare): return twin('valueOf', name, False)(lambda call, self, other: NotImplemented if (value := call()) is self else compare(value, other))

class Ordered:
    __lt__, __le__ = comparison('__lt__', lambda a, b: a < b), comparison('__le__', lambda a, b: a <= b)
    __gt__, __ge__ = comparison('__gt__', lambda a, b: a > b), comparison('__ge__', lambda a, b: a >= b)


def wrapper(*types):
    def forward(name):
        @twin('valueOf', name, False)
        def method(call, self, *args):
            args = [arg.valueOf() if isinstance(arg, Quantity) else arg for arg in args]
            value = unboxed(self) if (value := call()) is self else value
            return getattr(float(value) if float in map(type, args) else value, name, lambda *args: NotImplemented)(*args)
        return method
    names = {name for cls in types for name, value in vars(cls).items() if type(value) in (type(int.__add__), type(int.__round__)) and name[0] == '_'} - {'__getattribute__'}
    return type('Wrapper', (), {name: forward(name) for name in names} | {
        '__reduce__': lambda self: (Object, (unboxed(self),)), '__class__': property(lambda self: type(unboxed(self))), '__getattr__': lambda self, name: getattr(unboxed(self), name)})


class _String(str):
    def __new__(cls, *args, **kwargs): return str.__new__(cls)
    def __reduce__(self): return Object if type(self) is Original.String else type(self), (str.__str__(self),), vars(self) or None


class _Date(datetime):
    def __new__(cls, *args, **kwargs): return datetime.__new__(cls, 1970, 1, 1, tzinfo=UTC)
    def __reduce_ex__(self, protocol): return type(self), (self.valueOf(),), vars(self) or None


class _RegExp:
    def __reduce__(self): return type(self), (self.source, self.flags)


class _URL:
    def __eq__(self, other): return self.href == other.href if isinstance(other, _URL) else NotImplemented
    def __hash__(self): return hash(self.href)
    def __reduce__(self): return type(self), (self.href,)
    def __fspath__(self): return globalThis.Bun.fileURLToPath(self)


def imitation(cls, prefix, states, code, *names):
    def has(state): return property(lambda self: (state_of(self) or 'SUSPENDED') == state)
    members = {'state': property(lambda self: states + (state_of(self) or 'SUSPENDED')), 'running': has('RUNNING'), 'suspended': has('SUSPENDED'), 'code': code, 'frame': None} | dict.fromkeys(names)
    return type('Imitation', (), {prefix + name: value for name, value in members.items()} | {'__imitates__': cls, '__name__': code.co_name})

def Generator(): yield
async def Promise(): pass
async def AsyncGenerator(): yield
_Generator = imitation(generator, 'gi_', 'GEN_', Generator.__code__, 'yieldfrom')
_Promise = imitation(coroutine, 'cr_', 'CORO_', Promise.__code__, 'await', 'origin')
_AsyncGenerator = imitation(async_generator, 'ag_', 'AGEN_', AsyncGenerator.__code__, 'await')
_Generator.__repr__ = _AsyncGenerator.__repr__ = object.__repr__
del Promise, AsyncGenerator


class Generator:
    def __del__(self): state_of(self) and self.close()
    @twin('next')
    def send(call, self, value): return unwrap(call(value))
    @twin('return')
    def close(call, self):
        if not Original.get(result := call(), 'done'):
            raise RuntimeError('generator ignored GeneratorExit')
        return Original.get(result, 'value')
    @twin('throw')
    def throw(call, self, *args): return unwrap(call(as_thrown(*args)))


class Coroutine(Thenable, _Promise):
    def send(self, value): return next(go_on_awaiting(self))
    def throw(self, *args):
        error = as_exception(as_thrown(*args))
        Coroutine.close(self)
        raise error
    def close(self):
        for future in futures_holding_up(self):
            future.cancel()


async def unwrap_async(promise):
    if Original.get(result := await promise, 'done'):
        raise StopAsyncIteration
    return Original.get(result, 'value')


class AsyncIterator:
    @twin(Symbol.asyncIterator)
    def __aiter__(call, self):
        iterator = call()
        return iterator if hasattr(iterator, '__anext__') and (iterator is self or not isinstance(iterator, AsyncIterator)) else async_iterator(iterator)
    @twin('next')
    def __anext__(call, self): return unwrap_async(call())
    @twin('next')
    def asend(call, self, value): return unwrap_async(call(value))
    @twin('throw')
    def athrow(call, self, *args): return unwrap_async(call(as_thrown(*args)))
    @twin('return')
    async def aclose(call, self): await call()


class async_iterator(AsyncIterator):
    def __init__(self, iterator): self.iterator, self.next, self.is_done = iterator, iterator.next, False
    def __aiter__(self): return self
    def athrow(self, *args): return AsyncIterator.athrow(self.iterator, *args)
    def aclose(self): return AsyncIterator.aclose(self.iterator)
    async def __anext__(self):
        self.is_done = True
        result = await unwrap_async(self.next())
        self.is_done = False
        return result
    def __del__(self):
        if not self.is_done and hasattr(self.iterator, 'return'):
            self.iterator.return_()


class AsyncIterable:
    __aiter__ = AsyncIterator.__aiter__


exits, steps = ContextVar('exits', default=(None,)), ContextVar('steps', default=None)

class leaving(list):
    """Passes the error on to the base that takes it, and the answer back."""
    def __init__(self, manager, name, error): self.token = sum(name in vars(cls) for cls in type(manager).__mro__) > 1 and exits.set((manager, error, self))
    def __enter__(self): return self
    def __exit__(self, *unused): self.token and exits.reset(self.token)

def left(self): return state[1:] if (state := exits.get())[0] is self else ((None, None, None), [])

def dispose(self, place):
    error, answers = left(self)
    answers.append(own(self, Symbol.dispose, '__exit__', place)(*error))
    return answers[-1]

async def async_dispose(self, place):
    error, answers = left(self)
    answers.append(await own(self, Symbol.asyncDispose, '__aexit__', place)(*error))
    return answers[-1]


class Disposable:
    def __enter__(self): return self
    @twin(Symbol.dispose)
    def __exit__(call, self, *error):
        with leaving(self, '__exit__', error) as answers:
            call()
        return any(answers) or None


class AsyncDisposable:
    async def __aenter__(self): return self
    @twin(Symbol.asyncDispose)
    async def __aexit__(call, self, *error):
        with leaving(self, '__aexit__', error) as answers:
            await call()
        return any(answers) or None


def shown_by(call, self):
    def show(*args): return object.__repr__(self) if (result := call(*args)) is self else result
    put(carrier := create(Object.prototype), custom, show)
    return inspect(carrier)

twin(Symbol.iterator, '__iter__')(lambda call, self: self if (iterator := call()) is self and hasattr(self, '__next__') else iterator_for(iterator))
twin('next', '__next__')(lambda call, self: unwrap(call()))
twin('then', '__await__')(lambda call, self: Original.Promise(call).__await__())
twin('toString', '__str__')(lambda call, self: str(call()))
twin(custom, '__repr__')(shown_by)
twin('valueOf', '__index__')()
twin('delete', 'discard')(lambda call, self, value: call(value) and None or None)

async def outcome_of(awaitable): return await awaitable

class go_through:
    def __init__(self, iterator): self.iterator = iterator
    def __await__(self): return self.iterator


for base, names in {
    _Function: 'Function', _Array: 'Array', _Map: 'Map', _Set: 'Set', _Error: 'Error', TypeError: 'TypeError', ValueError: 'RangeError SyntaxError URIError', _Date: 'Date', _RegExp: 'RegExp', _URL: 'URL', Coroutine: 'Promise',
    _ArrayBuffer: 'ArrayBuffer', _Generator: 'Generator', _AsyncGenerator: 'AsyncGenerator', _Uint8Array: 'Uint8Array', _Buffer: 'Buffer', _Mock: 'Mock',
    _Numbers: 'Int8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array BigInt64Array BigUint64Array Float16Array Float32Array Float64Array',
    wrapper(int, float): 'Number Boolean BigInt', _String: 'String', LookupWithDefault: 'WeakMap', Mapping: 'Headers URLSearchParams FormData CookieMap',
}.items():
    builtins.update(dict.fromkeys(names.split(), base))

# A class gets these bases if its prototype has all that follows.
mixins.update({
    Lookup: ('get', 'has'), Container: ('has',), Sized: ('size', 'has'), Sequence: ('length', Symbol.iterator),
    Generator: ('next', 'throw', 'return', Symbol.iterator), AsyncIterator: ('next', Symbol.asyncIterator), AsyncIterable: (Symbol.asyncIterator,),
    Disposable: (Symbol.dispose,), AsyncDisposable: (Symbol.asyncDispose,),
    Iterator: ('next', Symbol.iterator), Iterable: (Symbol.iterator,), Coroutine: ('then', 'catch'), Thenable: ('then',), Buffer: ('byteLength',), Quantity: ('valueOf',), Ordered: ('valueOf',),
})
Original, (annotations, codes, shapes, views) = ModuleType('Original'), (weak_map() for _ in range(4))
vars(Original).update(originals)


def kw(*args, **kwargs):
    """What a function takes for keyword arguments if JavaScript passes it last."""
    result = new_keywords()
    dict.update(result, *args, **kwargs)
    return result


def bases(*bases, **keywords):
    """What a class of JavaScript extends to have these bases and keyword arguments."""
    from types import prepare_class, resolve_bases
    resolved, metaclass, others = resolve_bases(bases), None, None
    class temporary(type):
        def __prepare__(name, _):
            nonlocal metaclass, others
            metaclass, names, others = prepare_class(name, resolved, keywords)
            return names
        def __new__(cls, name, _, names):
            if resolved is not bases:
                names['__orig_bases__'] = bases
            return metaclass(name, resolved, names, **others)
    return type.__new__(temporary, 'bases', (), {})


def replace_in_frames(old, new):
    frame = sys._getframe()
    while frame and frame.f_globals is globals():
        frame = frame.f_back
    while frame and (not (frame.f_code.co_flags or frame.f_code.co_consts) or any(value is old or type(value) is tuple and any(part is old for part in value) for value in frame.f_locals.values())):
        frame.f_locals.update({name: new for name, value in frame.f_locals.items() if value is old})
        frame = frame.f_back


def succeed(old, new, count):
    """Returns the class for what still refers to the old one."""
    replace_in_frames(old, new)
    state = object.__getstate__(old)
    attributes, slots = state if type(state) is tuple else (state, {})
    for name, value in *list((attributes or {}).items())[:count], *slots.items():
        Original.hasOwn(new, name) or object.__setattr__(new, name, value)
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
    return property(getter and (lambda self: Original.apply(getter, self, [])), setter and (lambda self, value: Original.apply(setter, self, [value])))


def binds(member): return type(member).__flags__ & 1 << 17 or isinstance(member, _Function)

def decorated(decorator, function, is_method, is_static, is_private=False):
    """Returns the member, if it has changed, and the function that stands for it, if that is no more than a part."""
    old = method_of(function, is_static := is_static and is_method)
    wrap = type(old) if type(old) in (classmethod, staticmethod) else staticmethod if old is function else classmethod
    old = old.__func__ if is_static and type(old) is wrap else method_of(function, True) if decorator is staticmethod else old
    if is_static and decorator in (classmethod, staticmethod) or (new := decorator(old)) is old or new is None:
        return None, None
    if is_private or not is_method and binds(new):
        return new, with_this(new, function.__name__) if binds(new) and old is not function else new
    return wrap(new) if is_static and (binds(new) or wrap is classmethod and callable(new) and not hasattr(new, '__get__')) else new, None

def decorate(decorator, value, context, property):
    """The decorator gets what a class statement would give it. What is no function goes into the context."""
    def replace(value): return value if (result := decorator(value)) is None else result
    if context is None:
        return replace(value)
    if typeof(context) == 'object':
        if (kind := context['kind']) == 'class':
            return put(context, '__python__', replace)
        if kind in ('field', 'accessor'):
            return value and {'init': replace} or replace
        member, part = decorated(decorator, value, kind == 'method', context['static'], context['private'])
        if member is None or part is not None:
            return part
        put(context, '__python__', property := property_for(member))
        return Original.get(property, 'value' if binds(member) else 'get')
    cls = value if (is_static := typeof(value) == 'function') else Original.get(value, 'constructor')
    if property is None:
        if not is_static:
            raise TypeError(f'{decorator!r} cannot decorate the field {context!r}')
        return put(cls, context, replace(Original.get(cls, context)))
    key = next(filter(lambda key: Original.get(property, key) is not None, ('value', 'get', 'set')))
    member, part = decorated(decorator, function := Original.get(property, key), key == 'value' or not binds(method_of(function, False)), is_static)
    if member is not None:
        Original.defineProperty(value, context, property := property_for(member) if part is None else Original.assign(property, {key: part}))
        hasattr(type(member), '__set_name__') and member.__set_name__(cls, context)
    __import__('abc').update_abstractmethods(cls)
    return property


# What JavaScript finds above the prototypes of these types.
def prototype(parent, *names):
    def decorate(cls):
        result = create(originals[parent + '.prototype'])
        for name, value in getattr(cls, '__dict__', cls).items():
            if name[:2] != '__':
                define(result, getattr(Symbol, name[1:]) if name[0] == '_' else name, value)
        prototypes.update(dict.fromkeys(names, result))
    return decorate

def converting(constructor, convert, names):
    def forward(name): return lambda self, *args: Original.apply(Original.get(methods, name), convert(self), args)
    methods = originals[constructor + '.prototype']
    return {name: forward(name) for name in names.split()}

def has(self, key):
    try:
        return key in self
    except TypeError:
        return False

class Plain:
    """Iterates without what JavaScript has overridden."""
    def __init__(self, target): self.target = target
    def __iter__(self): return own(self.target, Symbol.iterator, '__iter__')()
    def __contains__(self, key): return key in self.target

def live(keys, parts=None, part=lambda key: key):
    """Goes on when the container changes, as iterators of JavaScript do."""
    seen = []
    try:
        for entry in zip(keys, parts) if parts else zip(keys):
            seen.append(entry[0])
            yield entry[-1]
        if seen == list(keys):
            return
    except RuntimeError as error:
        if type(error) is not RuntimeError:
            raise
    seen = set(seen)
    while fresh := [key for key in keys if key not in seen]:
        for key in fresh:
            if key in keys:
                seen.add(key)
                yield part(key)

def for_each(entries):
    def forEach(self, callback, this=None):
        if not callable(callback):
            raise Original.TypeError('forEach requires a function')
        for key, value in entries(self):
            Original.apply(callback, this, [value, key, self])
    return forEach

def pairs(iterate):
    def entries(self): return ([value, value] for value in iterate(self))
    return {'entries': entries, 'forEach': for_each(entries)}

started = weak_map()
def view(part, *aliases):
    """What keys(), values() and items() return is an iterator too."""
    def iterate(self):
        mapping = self.mapping if hasattr(self, 'mapping') else getattr(self, '_mapping', None)
        return started.get(self) or ((value for value in Plain(self)) if mapping is None else live(mapping, Plain(self), part.__get__(mapping)))
    def next(self): return item(started.getOrInsert(self, iterate(self)), 'next')()
    return converting('Iterator', lambda self: self, 'map filter take drop flatMap reduce toArray some every find') | {'next': next, '_iterator': iterate} | dict.fromkeys(aliases, iterate) | (pairs(iterate) if aliases else {})

for parent, names in {
    'Error': 'BaseException', 'TypeError': 'TypeError AttributeError', 'SyntaxError': 'SyntaxError', 'ReferenceError': 'NameError', 'RangeError': 'ValueError OverflowError RecursionError IndexError MemoryError',
    'Uint8Array': 'bytes bytearray', 'Array': 'list tuple', 'Object': 'dict frozendict types.SimpleNamespace',
}.items():
    prototypes.update(dict.fromkeys(names.split(), originals[parent + '.prototype']))

@prototype('Object', 'mappingproxy')
class _:
    def get(self, key, default=None): return own(self, 'get', 'get')(key, default) if type(key).__hash__ else default
    def set(self, key, value): own(self, 'set', '__setitem__')(key, value); return self
    def delete(self, key): return has(self, key) and not own(self, 'delete', '__delitem__')(key)
    def getOrInsert(self, key, value): return type(self).setdefault(self, key, value)
    def getOrInsertComputed(self, key, callback):
        if key not in self or not callable(callback):
            self[key] = callback(key)
        return self[key]
    def entries(self): return item(type(self).items(self), Symbol.iterator)()
    forEach, _iterator = for_each(entries), entries

Set = Original.Set
def goes_by_items(other): return not is_foreign(other) or (not Original.ownKeys(other) if type(other) is set else not Original.has(other, 'size'))
def without(values, other): return [value for value in values if not has(other, value)]
def of_sets(name):
    def decorate(function):
        def method(self, *others):
            if all(map(goes_by_items, others)):
                others = [other if hasattr(other, '__len__') else [*other] for other in others]
                try:
                    return own(self, key, name)(*others)
                except TypeError:
                    return function(self, *others)
            return item(Set(self), key)(*others)
        method.__name__ = key = function.__name__
        return method
    return decorate

class SetLike:
    @of_sets('union')
    def union(self, other): return Set([*self, *without(other, self)])
    @of_sets('intersection')
    def intersection(self, other): return Set(filter(has.__get__(self), other))
    @of_sets('difference')
    def difference(self, other): return Set(without(self, other))
    @of_sets('symmetric_difference')
    def symmetricDifference(self, other): return Set([*without(self, other), *without(other, self)])
    @of_sets('isdisjoint')
    def isDisjointFrom(self, other): return not any(map(has.__get__(self), other))
    @of_sets('issuperset')
    def isSupersetOf(self, other): return all(map(has.__get__(self), other))
    @of_sets('issubset')
    def isSubsetOf(self, other): return not without(self, other)
    def toJSON(self): return list(self)
    def _iterator(self): return live(Plain(self))
    keys = values = _iterator
    locals().update(pairs(_iterator))

prototype('Set', 'set', 'frozenset', 'collections.abc.Set', '_weakrefset.WeakSet')(SetLike)
prototype('Set', 'dict_keys', 'collections.abc.KeysView')(vars(SetLike) | view(lambda self, key: key, 'keys', 'values'))
prototype('Set', 'dict_items', 'collections.abc.ItemsView')(vars(SetLike) | view(lambda self, key: (key, self[key]), 'keys', 'values'))
prototype('Iterator', 'dict_values', 'collections.abc.ValuesView')(view(lambda self, key: self[key]))
del SetLike

@prototype('Array', 'collections.deque')
class _:
    def push(self, *values): list(map(self.append, values)); return len(self)
    def unshift(self, *values): list(map(self.appendleft, reversed(values))); return len(self)
    def pop(self): return own(self, 'pop', 'pop')() if self else None
    def shift(self): return self.popleft() if self else None
    def values(self):
        count = 0
        try:
            for count, value in enumerate(Plain(self), 1):
                yield value
        except RuntimeError as error:
            if type(error) is not RuntimeError:
                raise
            yield from Original.apply(Original.values, self, []).drop(count)
    _iterator = values

def search(name, answer):
    def method(self, value=None, *start):
        if start or type(self) is not range:
            return Original.apply(Original.get(originals['Array.prototype'], name), self, [value, *start])
        return answer(self.index(int(value)) if typeof(value) in ('number', 'bigint') and value % 1 == 0 and int(value) in self else -1)
    return method
prototype('Array', 'range')(dict(includes=search('includes', (0).__le__), indexOf=search('indexOf', int), lastIndexOf=search('lastIndexOf', int)))

@prototype('String', 'str', 'collections.UserString')
class _:
    def valueOf(self): return str.__str__(self) if isinstance(self, str) else own(self, 'toString', '__str__')()
    toString = toJSON = _toPrimitive = valueOf

def value_at(self, place):
    for name in '__index__', '__float__':
        try:
            return +(getattr(int if isinstance(self, int) else float, name)(self) if issubclass(type(self), (int, float)) else own(self, 'valueOf', name, place)())
        except (TypeError, AttributeError, ValueError, OverflowError):
            pass
    return self

def value_of(self): return value_at(self, None)
def text_by(name): return lambda self, *args: own(self, 'toString', '__str__')() if (value := value_of(self)) is self else item(Object(value), name)(*args)

numeric = dict(valueOf=value_of, toJSON=value_of, toString=text_by('toString'), toLocaleString=text_by('toLocaleString'))
prototype('Number', 'int', 'float')(dict(numeric, _toPrimitive=value_of))
prototype('Number', 'numbers.Real')(numeric)
prototype('Object', 'numpy.complexfloating')(dict.fromkeys(['valueOf', 'toJSON'], lambda self: self))
prototype('Object', 'numpy.bool')(dict.fromkeys(['valueOf', 'toJSON', '_toPrimitive'], lambda self: bool(self)))

def to_date(self):
    try:
        return Original.Date(self.timestamp() * 1000 if hasattr(self, 'timestamp') else self.isoformat())
    except (ValueError, OverflowError):
        return Original.Date(self.isoformat())

@prototype('Date', 'datetime.date')
class _:
    def toJSON(self): return self.isoformat()

prototypes.update(generator=Original.generator, async_generator=Original.async_generator)

@prototype('Object', 'datetime.time', 'uuid.UUID', 'decimal.Decimal')
class _:
    def toJSON(self): return str(self)

@prototype('Object', 'numpy.datetime64')
class _:
    def valueOf(self): return item(Original.Date(str(self)), 'valueOf')()
    def toJSON(self): return str(self)
    def _toPrimitive(self, hint): return item(self, 'valueOf')() if hint == 'number' else str(self)

@prototype('Object', 'enum.Enum')
class _:
    def toJSON(self): return self.value
    _toStringTag = 'enum.Enum'

@prototype('Object', 'enum.Flag')
class _:
    def valueOf(self): return self.value
    toJSON, _toStringTag = valueOf, 'enum.Flag'

prototype('Object', 'datetime.timedelta')(dict.fromkeys(['valueOf', 'toJSON'], lambda self: value_of(self.total_seconds() * 1000)))

@prototype('Object', 'numpy.timedelta64')
class _:
    def valueOf(self):
        try:
            return value_of(self / type(self)(1, 'ms'))
        except TypeError:
            return str(self)
    toJSON = valueOf

@prototype('AggregateError', 'BaseExceptionGroup')
class _:
    errors = property(lambda self: list(self.exceptions))

def number_of(error): return vars(error).get('errno', own(error, 'errno', 'errno')) if isinstance(error, OSError) else None

@prototype('Error', 'OSError')
class _:
    code = property(lambda self: __import__('errno').errorcode.get(number_of(self)))
    path = property(lambda self: self.filename)
    dest = property(lambda self: self.filename2)
    errno = property(lambda self: -number if type(number := number_of(self)) is int else number, lambda self, number: setattr(self, 'errno', abs(number)))


def to_json(self, place):
    return self.__fspath__() if hasattr(self, '__fspath__') else value_of(self)


def cloneable(self):
    for cls, convert in (Original.Array, list), (Set, lambda self: Set(list(self))), (Original.Date, to_date), ((str, int, float, Original.String, Original.Number), lambda self: Object(item(self, 'valueOf')())):
        if isinstance(self, cls):
            return convert(self)
    if type(self).__flags__ & 64:
        return self if len(Original.keys(self)) >= len(self) else None
    native = next(cls for cls in type(self).__mro__ if cls.__flags__ & 256 or cls is Namespace)
    return self if native in (object, Object, Namespace) and not callable(self) and not hasattr(self, '__await__') else None


waiting = {}
def in_turn(start, is_last=False):
    """A generator serves one request after the other."""
    async def request(self, place, value):
        if (key := id(self)) in waiting:
            await Original.Promise(lambda resolve: waiting[key].append(resolve))
        elif hasattr(self, 'ag_running'):
            waiting[key] = []
        try:
            return {'value': await start(self, place, value), 'done': is_last}
        except StopAsyncIteration:
            return {'value': None, 'done': True}
        finally:
            waiting[key].pop(0)() if waiting.get(key) else waiting.pop(key, None)
    return request

async def close(self, place, value):
    try:
        return await resolved(value)
    finally:
        await own(self, 'return', 'aclose', place)()

async_next = in_turn(advance)
async_throw = in_turn(lambda self, place, error: own(self, 'throw', 'athrow', place)(as_exception(error)) if getattr(self, 'ag_frame', True) else rejected(error))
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

def visit(loop, guest=[]):
    if guest:
        guest.pop().leave()
    if (asyncio := sys.modules.get('asyncio')) and hasattr(type(loop), 'add_reader') and not isinstance(loop, asyncio.BaseEventLoop):
        guest.append(Guest(loop))
    return guest


def locate(file):
    directory, module = _path_split(file.removesuffix('.py').removesuffix('/__init__'))
    while _path_isfile(directory + '/__init__.py'):
        directory, package = _path_split(directory)
        module = f'{package}.{module}'
    return directory, module


def import_module(name): return (__import__(name), sys.modules[name])[1]


added, aliases, names_of_files, names_of_texts = set(), {}, {}, {}
kept = {}  # Until the new version of their package imports them.

def add_to_path(directory):
    if directory not in sys.path:
        sys.path.insert(0, directory)
        added.add(directory)

def long_name(directory): return directory.replace('%', '%25').replace('.', '%2E')

def name_below(entry, top):
    """Of a package. Another one may have the name."""
    if top in sys.modules:
        path = getattr(sys.modules[top], '__path__', ())
    else:
        path = getattr(top not in sys.stdlib_module_names and PathFinder.find_spec(top, [entry] * (entry not in sys.path) + sys.path), 'submodule_search_locations', None) or ()
    return top if f'{entry}/{top}' in path else long_name(f'{entry}/{top}')

def package_at(directory):
    """The name under which an import statement would find it."""
    before, found, _ = f'{directory}/'.rpartition('/node_modules/')
    for entry in sorted({entry or _os.getcwd() for entry in sys.path if type(entry) is str and entry not in added} | {before + found[:-1]} - {''}, key=len, reverse=True):
        if f'{directory}/'.startswith(f'{entry}/'):
            top, *rest = parts = directory[len(entry) + 1:].replace('@', '').replace('-', '_').split('/')
            if not top or all(map(str.isidentifier, parts)):
                return '.'.join([name_below(entry, top) if top and _path_isdir(f'{entry}/{top}') else top, *rest])
    return long_name(directory)

def name_of(file):
    """Its directory, its name, and the files that the parts of the name stand for, the last one first."""
    directory, module = locate(file)
    parts = module.split('.') if file.endswith('.py') else [module]
    files = [(parts[-1], file), *((parts[count - 1], '/'.join([directory, *parts[:count], '__init__.py'])) for count in range(len(parts) - 1, 0, -1))]
    known = {(tail, getattr(other, '__file__', None)): key for key, other in [*sys.modules.items()][::-1] if type(key) is str and (tail := key.rpartition('.')[2].rpartition('/')[2]) in parts}
    count, start = next(((count, known[part]) for count, part in enumerate(files) if part in known), (len(parts) - 1, None))
    start = start or (name_below(directory, parts[0]) if files[-1][1].endswith('/__init__.py') else parts[0])
    return directory, '.'.join([start, *parts[len(parts) - count:]]), files

class Alias:
    """For JavaScript, a file is one module."""
    @staticmethod
    def find_spec(name, path=None, target=None):
        parent, _, tail = name.rpartition('.')
        if name in kept:
            return ModuleSpec(name, Alias)
        if parent in aliases:
            return _find_spec(other := f'{aliases[parent]}.{tail}', path) and ModuleSpec(name, Alias, origin=f'python:{other}')
        if name[:1] == '/' and not parent and _path_isdir(directory := name.replace('%2E', '.').replace('%25', '%')):
            return spec_from_file_location(name, file, loader=loader_of(name, file)) if _path_isfile(file := f'{directory}/__init__.py') else make_spec(name, f'\0{directory}')
        key = text_of('') and (names_of_texts.get(name) or getattr(PathFinder.find_spec(name, path), 'origin', None) or f'python:{name}')
        if key and (text_of(key) or text_of(key) is None and is_bundled(key)) and names_of_files.get(tail, {}).get(key, name) not in sys.modules:
            spec = spec_from_file_location(name, key, loader=(TextLoader if text_of(key) else PluggedLoader)(name, key))
            return Copy(name, spec.loader, spec) if key[0] == '/' else spec
        if tail in names_of_files and (spec := PathFinder.find_spec(name, path)) and (other := names_of_files[tail].get(spec.origin)):
            if other != name and other in sys.modules:
                return ModuleSpec(name, Alias, origin=spec.origin)
            return spec if spec.parent else Copy(name, spec.loader, spec)
    @staticmethod
    def create_module(spec): pass
    @staticmethod
    def exec_module(module):
        found = sys.modules[module.__name__] = _call_with_frames_removed(import_python, module.__spec__.origin) if module.__spec__.origin else kept.pop(module.__name__)
        if hasattr(found, '__path__') and module.__spec__.origin:
            aliases[module.__name__] = found.__name__

class TextLoader(SourceFileLoader):
    """Of what a plugin returns."""
    def get_data(self, path): return text_of(path).encode() if path == self.path else super().get_data(path)
    def get_source(self, name): return text_of(self.path)
    def get_code(self, name):
        import_module('linecache').cache[self.path] = len(text := text_of(self.path)), None, text.splitlines(True), self.path
        return _call_with_frames_removed(compile, text, self.path, 'exec', 0x2000, True, module=name)

class PluggedLoader(SourceFileLoader):
    """Of the JavaScript that a plugin of the bundler has made of a file."""
    create_module, exec_module = lambda self, spec: JavaScriptLoader.create_module(spec), lambda self, found: JavaScriptLoader.exec_module(found)

def loader_of(name, file): return (TextLoader if text_of(file) else SourceFileLoader)(name, file)
def name_of_text(key): return key[7:] if key.startswith('python:') else 'virtual:' * (':' not in key) + key.replace('%', '%25').replace('.', '%2E')

class Copy(ModuleSpec):
    def __init__(self, name, loader, spec): vars(self).update(vars(spec), name=name, loader=loader, package=spec.parent or package_at(_path_split(spec.origin)[0]))
    parent = property(lambda self: self.package)


def publish(is_due=[True]):
    """What frames and classes of JavaScript have for their module."""
    if is_due and is_due.pop() and 'js' not in sys.modules and not getattr(PathFinder.find_spec('js'), 'origin', None):
        _gcd_import('js')

def add_home():
    publish()
    if (home := _path_split(path_of_script(globalThis.Bun.main))[0]) not in sys.path and not sys.flags.safe_path:
        sys.path.insert(0, home)

def add_finder(): Alias in sys.meta_path or sys.meta_path.insert(0, Alias)

def import_python(name):
    add_home()
    if text_of('') or name[0] == '/':
        add_finder()
    if text_of(name) and name[0] != '/':
        names_of_texts[module := name_of_text(name)] = name
        return import_module(module)
    if '?' in name and not _path_isfile(name):
        return import_copy(*name.split('?', 1))
    if name.startswith('python:'):
        return import_module(name[7:])
    if getattr(sys.modules['__main__'], '__file__', None) == name:
        return sys.modules['__main__']
    directory, module, files = name_of(name)
    add_to_path(directory)
    if text_of(name) and name.endswith('.py'):
        names_of_texts[module] = name
    for count, (tail, first) in enumerate(files[:module.count('.') + 1]):
        top = names_of_files.setdefault(tail, {})[first] = module.rsplit('.', count)[0]
    if name.endswith('.py') and name not in sys.modules and getattr(sys.modules.get(top), '__file__', top not in sys.stdlib_module_names and first) == first and getattr(found := import_module(module), '__file__', name) == name:
        return found
    names_of_files[files[0][0]][name] = name
    return wait_for_module(name) or sys.modules.get(name) or _load(Copy(name, loader := loader_of(name, name), spec_from_file_location(locate(name)[1], name, loader=loader)))

import_from_js, spy_on = import_python, None

def await_python(name, result):
    async def load(): import module
    return type(load)(load.__code__, {'__name__': __name__, '__builtins__': {'__import__': lambda *args: result.append(import_from_js(name))}})()


def keys_of(name):
    """Under which sys.modules may have it."""
    if name[0] != '/' and ('?' not in name or text_of(name)):
        return [name_of_text(name)]
    main, module = sys.modules.get('__main__'), name_of(name)[1]
    return ['__main__'] if getattr(main, '__file__', None) == name else [module, name] if getattr(sys.modules.get(module), '__file__', name) == name else [name]


def import_copy(name, query):
    """Another query makes another module, of what has a source."""
    if found := wait_for_module(key := f'{name}?{query}') or sys.modules.get(key):
        return found
    directory, module, _ = (None, name[7:], None) if name.startswith('python:') else name_of(name)
    directory and add_to_path(directory)
    package = module.rpartition('.')[0]
    spec = PathFinder.find_spec(module, import_module(package).__path__ if package else None) if name.startswith('python:') else spec_from_file_location(module, name, loader=SourceFileLoader(module, name))
    if not isinstance(getattr(spec, 'loader', None), SourceFileLoader):
        return import_python(name)
    return _load(Copy(key, loader_of(key, key if text_of(key) else spec.origin), spec))


def find_python(name):
    for key in keys_of(name):
        if key in sys.modules:
            return (_lock_unlock_module(key), sys.modules[key])[1]
    return import_python(name)


def forget_module(name):
    forgotten = [sys.modules[key] for key in keys_of(name) if key != '__main__' and key in sys.modules] if name[0] == '/' or name.startswith('python:') or text_of(name) else ()
    for key in [key for key, found in sys.modules.items() if any(found is other for other in forgotten) or (type(found) is module and own_names(found).get('__file__') == name and not is_initializing(found))]:
        parent, _, tail = key.rpartition('.')
        if sys.modules.pop(key) is getattr(sys.modules.get(parent), '__dict__', {}).get(tail):
            delattr(sys.modules[parent], tail), import_on_access(key)


def is_initializing(module): return bool(getattr(getattr(module, '__spec__', None), '_initializing', False))
def is_running(module): return module is sys.modules.get('__main__') or is_initializing(module)


def submodule(module, name):
    if hasattr(module, '__path__') and (name.isidentifier() or name == '*'):
        return getattr(_handle_fromlist(module, [name], __import__), name, None)


def exports_to_star(module, name): return name in module.__all__ if hasattr(module, '__all__') else name[:1] != '_' and name in getattr(module, '__dict__', ())


def exported_names(module, to_star):
    names = [*getattr(module, '__all__', ()), *getattr(module, '__dict__', ())] if Object(module) is module else ()
    names = {str.__str__(name) for name in names if isinstance(name, str)} - {'__builtins__', 'default'}
    return [name for name in names if exports_to_star(module, name)] if to_star else [*names, 'default']


@lambda cls: cls()
class environ(Variables, MutableMapping):
    __slots__ = ()
    def __repr__(self): return repr(dict(self))
    def __reduce__(self): return dict, (dict(self),)
    def copy(self): return dict(self)

def share_variables():
    old = _os.environ
    for name in {*environ} - {*old}:
        del environ[name]
    environ.update(old.items() - environ.items())
    _os.environ = environ
    for name in 'environ', 'environb':
        if getattr(mapping := getattr(sys.modules.get('os'), name, None), '_data', None) is old:
            mapping._data = environ


forget_guest = visit.__defaults__[0].clear


def take_modules(names):
    """Except those that are running."""
    waiting = {id(sys.modules[name]) for name in names if abandon_import(name)}
    return {name: (_module_locks.pop(name, None), sys.modules.pop(name))[1] for name in names if id(sys.modules[name]) in waiting or not is_initializing(sys.modules[name])}


def forget_files(files):
    names = lambda name: getattr(sys.modules.get(name), '__dict__', {})
    forgotten = take_modules([name for name in sys.modules if type(name) is str and name != '__main__' and type(file := names(name).get('__file__')) is str and file in files])
    for name in (pending := [*forgotten]):
        parent, _, tail = name.rpartition('.')
        if parent in sys.modules and not names(parent).get('__file__') and not any(type(other) is str and other.startswith(f'{parent}.') for other in sys.modules):
            forgotten[parent] = sys.modules.pop(parent)
            pending.append(parent)
        elif names(parent).get(tail) is forgotten[name]:
            delattr(sys.modules[parent], tail)
    kept.update(take_modules([name for name in sys.modules if type(name) is str and any(name.rsplit('.', count)[0] in forgotten for count in range(name.count('.') + 1))]))
    for name in [name for name, found in kept.items() if getattr(found, '__file__', None) in {None, *files} or is_initializing(found)]:
        del kept[name]
    add_finder()
    for file in files:
        names('linecache').get('cache', {}).pop(file, None)
    PathFinder.invalidate_caches()


def forget_program():
    """For a reload. Libraries stay."""
    files = (getattr(module, '__dict__', {}).get('__file__') for module in [*sys.modules.values()])
    forget_files({file for file in files if type(file) is str and not file.startswith(f'{sys._stdlib_dir}/') and '/site-packages/' not in file and not file.endswith('.so')})
    sys.modules['__main__'] = main = ModuleType('__main__')
    main.__builtins__ = sys.modules['builtins']


own_names = vars(ModuleType)['__dict__'].__get__

class Names:
    def __init__(self, module): self.module, self.own = module, own_names(module)
    def has(self, target, name): return name in self.own or exports_name(self.own, name)
    def get(self, target, name): return item(self.own['__js__'], name) if name not in self.own and exports_name(self.own, name) else self.own.get(name)
    def set(self, target, name, value): return not setattr(self.module, name, value)
    def defineProperty(self, target, name, property): return self.set(target, name, property.get('value'))
    def deleteProperty(self, target, name): return not delattr(self.module, name)
    def ownKeys(self, target): return dir(self.module)
    def getOwnPropertyDescriptor(self, target, name): return dict(value=self.get(target, name), writable=True, enumerable=True, configurable=True) if self.has(target, name) else None

def exports_name(own, name): return isinstance(name, str) and own.get('__js__') is not None and Original.hasOwn(own['__js__'], name)

class module(ModuleType):
    __dict__ = property(lambda self: views.getOrInsertComputed(self, lambda key: new_proxy(Names(key))))
    def __getattr__(self, name):
        if name == '__js__':
            return peek(self.__spec__.origin) if is_running(self) else None
        exports = self.__js__
        if name == '__all__':
            return [name for name in Original.keys(exports) if name.isidentifier()]
        try:
            return spy_on and spy_on(getattr(self.__spec__, 'origin', None), name) or item(patch if name in (patch := own_names(self).get('__patch__', ())) else exports, name)
        except (KeyError, TypeError):
            if name == 'default':
                return exports
            if name[-1:] == '_' and name[:-1] in keywords:
                return getattr(self, name[:-1])
            raise AttributeError(f'module {self.__name__!r} has no attribute {name!r}') from None
        except Exception as error:
            if Original.has(exports, name):
                raise
            raise AttributeError(str(error)) from None
    def __setattr__(self, name, value):
        own = own_names(self)
        if name in own and exports_name(own, name) and item(own['__js__'], name) is value:
            return own.pop(name)
        if name not in own and not name.startswith('__') and not isinstance(value, module):
            try:
                return put(own.get('__patch__' if name in own.get('__patch__', ()) else '__js__'), name, value)
            except TypeError:
                if own['__name__'] == 'js':
                    raise
        own[name] = value
    def __delattr__(self, name):
        own = own_names(self)
        if name in own or not exports_name(own, name):
            super().__delattr__(name)
        elif not Original.deleteProperty(own['__js__'], name):
            raise AttributeError(f'cannot delete {name!r} of module {self.__name__!r}')
    def __dir__(self): return {*own_names(self), *Original.getOwnPropertyNames(self.__js__)}
    def __call__(self, *args, **kwargs): return self.default(*args, **kwargs)
    def __mro_entries__(self, bases): return (self.default,) if isinstance(self.default, type) else self.default.__mro_entries__(bases)
    def __instancecheck__(self, instance): return isinstance(instance, self.default)
    def __subclasscheck__(self, subclass): return issubclass(subclass, self.default)


def caller():
    frame = sys._getframe()
    while frame and frame.f_globals is globals():
        frame = frame.f_back
    return getattr(frame, 'f_globals', {}).get('__file__') or _os.getcwd() + '/[python]'


class JavaScriptLoader:
    @staticmethod
    def create_module(spec): return found if getattr(found := sys.modules.get(spec.name), '__spec__', None) is spec else module(spec.name)
    @staticmethod
    def exec_module(self):
        spec = self.__spec__
        publish()
        if spec.origin == 'node':
            self.__js__ = Object()
            return
        if spec.origin == 'js':
            own_names(self).update(__js__=globalThis, null=null, typeof=typeof, Thrown=Thrown, kw=kw, bases=bases, _restore=_restore, _buffer=_buffer, _symbol=_symbol, require=lambda name: require(name, caller()), import_module=lambda name: import_(name, caller()))
            return
        def load(done=None):
            """Returns what to wait for, or True if that does not show."""
            try:
                return load_module(self, spec.name, spec.origin)
            except TypeError as error:
                if getattr(error, 'promise', done) is done and not str(error).startswith(f'require() async module "{spec.origin}"'):
                    raise
                return getattr(error, 'promise', True)
        async def finish(awaited):
            while awaited not in (None, True):
                await future_for_module(awaited)
                awaited = load(awaited)
            if awaited:
                self.__js__ = await import_(spec.origin, '/')
        run_module(lambda: (awaited := _call_with_frames_removed(load)) and finish(awaited), own_names(self))


def make_spec(name, found):
    origin, *locations = found.split('\0')
    if origin.endswith('.py'):
        directory, module = locate(origin)
        return PathFinder.find_spec(name, [directory]) if module == name else ModuleSpec(name, Alias, origin=origin, loader_state=locations)
    spec = ModuleSpec(name, origin and JavaScriptLoader or None, origin=origin or None)
    spec.has_location = origin.startswith('/')
    spec.submodule_search_locations = [origin + ':'] if origin in ('node', 'bun') else locations or None
    return spec


def merge_specs(namespace, spec):
    directories = getattr(namespace.submodule_search_locations, '_path', namespace.submodule_search_locations)
    if spec.origin in ('js', 'node', 'bun') or not any('/site-packages/' in directory for directory in directories):
        namespace.loader, namespace.origin, namespace.has_location = spec.loader or namespace.loader, spec.origin, spec.has_location
        namespace.submodule_search_locations = list(dict.fromkeys(directories + (spec.submodule_search_locations or [])))


def fill_namespace(self, spec):
    merge_specs(self.__spec__, spec)
    _init_module_attrs(self.__spec__, self, override=True)
    if self.__spec__.loader is JavaScriptLoader:
        self.__class__ = module
    if self.__spec__.origin:
        _call_with_frames_removed(self.__spec__.loader.exec_module, self)
