# Writes code while the reference implementation runs a program, with the real values in sight.
# X(n) stands for statements and X(n, value) for an expression. New code has holes of its own, which are filled when they are first reached.
import builtins, os, re, signal, sys, types
import target
from target import HEAP, dict_of, flags_of, mro_of, name_of
from values import *

globals().update({name: value for name, value in vars(builtins).items() if name[0] != '_'})
FUNCTION, CLASS, INLINE = 1, 4, 8
MISSING = object()
holes, state = {}, types.SimpleNamespace(names=0, budget=0, topics=(), role='core', busy=0)


class Abort(BaseException):
    pass


def record(*items, write=os.write, pending=[]):
    pending.append(ascii(items))
    if items[0] in ('trying', 'filled'):
        write(target.output, '\n'.join(pending + ['']).encode())
        pending.clear()


def fresh():
    state.names += 1
    return f'v{state.names}'


def lookup(kind, name):
    for base in mro_of(kind):
        if (found := dict_of(base).get(name, MISSING)) is not MISSING:
            return found


def is_a(*kinds):
    return lambda value: issubclass(type(value), kinds)


def having(*names):
    return lambda value: any(lookup(type(value), name) is not None for name in names)


def is_python_class(value):
    return issubclass(type(value), type) and flags_of(value) & HEAP and '__firstlineno__' in dict_of(value)


ATOMS = int, float, complex, str, bytes, tuple, frozenset, range, slice, types.CodeType, frozendict, types.BuiltinFunctionType, types.MethodType, types.MethodWrapperType
TESTS = dict(
    any=lambda v: type(v) is not types.ModuleType, int=is_a(int), small=lambda v: type(v) is int and -1 <= v < 12, float=is_a(float), number=is_a(int, float), complex=is_a(complex, float), str=is_a(str), bytes=is_a(bytes),
    char=lambda v: type(v) is str and len(v) == 1, buffer=having('__buffer__'), writable=lambda v: having('__buffer__')(v) and not is_a(bytes)(v), list=is_a(list), tuple=is_a(tuple), dict=is_a(dict), set=is_a(set, frozenset),
    sequence=lambda v: having('__getitem__')(v) and not having('keys')(v), iterable=having('__iter__', '__getitem__'), iterator=having('__next__'), mapping=having('keys'), callable=callable, type=is_a(type),
    error=is_a(BaseException), errortype=lambda v: is_a(type)(v) and issubclass(v, BaseException), slice=is_a(slice), bool=is_a(bool), hashable=having('__hash__'), file=having('read', 'write'), manager=having('__exit__'),
    awaitable=having('__await__'), generator=having('send', 'asend'), function=is_a(types.FunctionType), pyclass=is_python_class, instance=lambda v: is_python_class(type(v)), module=is_a(types.ModuleType),
    pycallable=lambda v: is_a(types.FunctionType, types.MethodType)(v) or is_python_class(v) or (callable(v) and is_python_class(type(v))), identity=lambda v: not is_a(*ATOMS)(v), mutable=lambda v: v is not None and not is_a(*ATOMS, types.ModuleType)(v),
    subscriptable=having('__getitem__'), assignable=having('__setitem__'), native=lambda v: v is not None and type(v) not in (types.FunctionType, types.ModuleType, target.D, target.P), metaclass=lambda v: is_a(type)(v) and issubclass(v, type))
for kind in 'name encoding errors format none order view'.split():
    TESTS[kind] = lambda v: False
HINTS = {name: kind for kind, names in dict(
    small='index i n start stop end step count maxsplit width size length pos endpos offset ndigits base maxlen lo hi k r repeat times tabsize whence protocol level bytes_per_sep flags depth limit hint optimize chars_or_size amount digits group nbytes max_length',
    iterable='iterable iterables others seq it items data selectors iterable_of_bytes lines p q coordinates rows', sequence='sequence a population', callable='key func function predicate callback default_factory fget fset fdel callable handler hook user_function mycmp repl',
    str='sep prefix suffix old new sub chars string s text pattern source unistr doc initial_value date_string time_string', char='fillchar chr c ch', name='name attr attribute', encoding='encoding', errors='errors', format='format_spec format fmt spec',
    buffer='buffer b bytes initial_bytes msg ascii hexstr frm to delete', bool='keepends reverse signed strict final header typed', order='byteorder', type='cls type class_or_tuple owner subclass', number='x y z exp mod abs_tol rel_tol number',
    dict='globals namespace kwargs memo table attrib', mapping='locals mapping', list='heap', file='file raw stream fp', tuple='args bases shape state', error='exc exception', errortype='category').items() for name in names.split()}
EXPECTED = [(re.compile(pattern), kind) for pattern, kind in (
    ('read-write|writable', 'writable'), ('bytes-like|buffer', 'buffer'), ('as an integer|indices must|an integer|be int\\b|be an int', 'small'), ('not an iterator', 'iterator'), ('iterable|iteration', 'iterable'), ('callable', 'callable'),
    ('real number|be float|a number', 'number'), ('character', 'char'), ('be str|a str|expected str|string', 'str'), ('be bytes|a bytes|expected bytes', 'bytes'), ('tuple', 'tuple'), ('be list|a list', 'list'), ('be dict|a dict', 'dict'), ('mapping', 'mapping'),
    ('BaseException|exception', 'error'), ('be type|a type|a class', 'type'), ('hashable', 'hashable'), ('sequence|subscriptable', 'sequence'), ('write|read', 'file'), ('function', 'function'))]
BUILTINS = [name for name in vars(builtins) if name.islower() and name not in 'breakpoint copyright credits exit help input license quit __doc__ __name__ __package__ __loader__ __spec__ __debug__'.split()]
ERROR_TYPES = [name for name, value in vars(builtins).items() if isinstance(value, type) and issubclass(value, BaseException)]
TYPES = 'object int int float str str bytes list list tuple tuple dict dict set frozenset bytearray complex type property staticmethod classmethod P D enumerate zip map filter reversed super frozendict Exception KeyError OSError ExceptionGroup'.split()
# Name, parameters, kind of the result.
METHODS = {name: (parameters.replace('.', ', '), kind) for line in '''
    : small __len__ __length_hint__ __index__ tell fileno_ |: int __hash__ __int__ __trunc__ __floor__ __ceil__ __sizeof__ |: bool __bool__ readable writable seekable isatty |: float __float__ |: complex __complex__
    : str __repr__ __str__ __fspath__ |: bytes __bytes__ |: iterator __iter__ __reversed__ __await__ |: any __neg__ __pos__ __abs__ __invert__ __enter__ __next__ __getstate__ __copy__ __aiter__ get |: iterable keys items values __dir__
    : none __del__ close flush |: awaitable __anext__ __aenter__ |: tuple __reduce__ __getnewargs__ __getnewargs_ex__ |.x: bool __eq__ __ne__ __lt__ __le__ __gt__ __ge__ __contains__ __instancecheck__ __subclasscheck__
    .x: any __add__ __sub__ __mul__ __truediv__ __floordiv__ __mod__ __divmod__ __lshift__ __rshift__ __and__ __or__ __xor__ __matmul__ __radd__ __rsub__ __rmul__ __rtruediv__ __rfloordiv__ __rmod__ __rdivmod__ __rlshift__ __rrshift__
    .x: any __rand__ __ror__ __rxor__ __rmatmul__ __iadd__ __isub__ __imul__ __itruediv__ __ifloordiv__ __imod__ __ipow__ __ilshift__ __irshift__ __iand__ __ior__ __ixor__ __imatmul__ __getitem__ __missing__ __getattr__ __getattribute__ send
    .x: any __deepcopy__ __class_getitem__ __subclasshook__ persistent_id persistent_load default |.x: none __delitem__ __delattr__ __delete__ __setstate__ __release_buffer__ append add extend |.x: str __format__ tzname |.x: view __buffer__
    .x: tuple __reduce_ex__ __mro_entries__ |.x: small write readinto |.x.y: none __setitem__ __setattr__ __set__ __set_name__ insert |.x.y=None: any __get__ __pow__ __rpow__ find_class |.*x: bool __exit__ |.*x: awaitable __aexit__
    .*x: any __round__ throw utcoffset dst |.*x: bytes read read1 readline peek |.*x: small seek truncate |.*x.**y: any __call__ __new__ a b c |.*x.**y: none __init__ __init_subclass__ update |.*x.**y: mapping __prepare__ |: list mro
    '''.replace('|', '\n').strip().split('\n') for parameters, rest in [line.strip().split(':')] for kind, *names in [rest.split()] for name in names}
ENDINGS = dict(__next__='StopIteration', __getitem__='IndexError', __anext__='StopAsyncIteration', send='StopIteration', __getattr__='AttributeError', __getattribute__='AttributeError', __missing__='KeyError', read='EOFError', readline='EOFError')
DAMAGE = 'clear clear clear pop popitem popleft append extend insert remove discard add update reverse sort close release detach truncate resize rotate __init__ __setstate__ __delitem__ __setitem__ __iadd__ __imul__ __next__ send throw seek write move_to_end'.split()


def indent(text):
    return '    ' + text.replace('\n', '\n    ')


class Hole:
    def __init__(self, form, kind='any', context=0, depth=0, default='pass', number=None, focus=(), first=None):
        self.form, self.kind, self.context, self.depth, self.focus, self.first = form, kind, context, depth, focus, first
        self.number = number or len(holes) + 1000
        self.code, self.is_open = None, False
        holes[self.number] = self
        record('new', self.number, default)

    def __str__(self):
        return f'\u2039{self.number}\u203a' if self.form == 'expression' else f'\xab{self.number}\xbb'

    def fill(self, frame, *value):
        variables = frame.f_globals
        if (local := frame.f_locals) is not variables:
            variables = variables | dict(local)
        if self.is_open:
            raise Abort
        before = dict(variables) if local is not variables and self.form != 'expression' else None
        variables['_x'] = value and value[0]
        try:
            if self.code is None:
                self.code, self.is_open = [], True
                Scope(self, variables, local).write()
            else:
                for code in self.code:
                    exec(code, variables)
            return variables.pop('_r', None)
        finally:
            self.is_open = self.is_open and record('filled')
            variables.pop('_x', None)
            for name in before.keys() | variables.keys() if before is not None else ():
                if before.get(name, MISSING) is not (value := variables.get(name, MISSING)):
                    if name not in before or name in local:
                        local[name] = None if value is MISSING else value
                    elif value is MISSING:
                        frame.f_globals.pop(name, None)
                    else:
                        frame.f_globals[name] = value


def X(number, *value):
    return holes[number].fill(sys._getframe(1), *value)


def runnable(text, mode='exec'):
    text = re.sub('\xab(\\d+)\xbb', lambda m: ('return X(%s)' if holes[int(m[1])].form == 'body' else 'X(%s)') % m[1], text)
    return compile(re.sub('\u2039(\\d+)\u203a', r'X(\1)', re.sub('(?m)^ *[\u27e6\u27e7].*\n', '', text)).replace('\xa7', '_x'), 'new', mode, dont_inherit=True)


def is_huge(value):
    kind = type(value)
    return int.bit_length(value) > 20000 if kind is int else kind in (str, bytes, bytearray, list, tuple, dict, set) and len(value) > 20000


def parameters_of(function):
    if is_python_class(function):
        function = next((f for f in (lookup(function, '__init__'), lookup(function, '__new__')) if type(f) is types.FunctionType), None) or mro_of(function)[-2]
        skip = 1
    else:
        skip = type(function) is types.MethodType
    if type(function := function.__func__ if type(function) is types.MethodType else function) is types.FunctionType:
        code, result = function.__code__, []
        for i, name in enumerate(code.co_varnames[:code.co_argcount + code.co_kwonlyargcount]):
            is_optional = name in (function.__kwdefaults__ or ()) if i >= code.co_argcount else i >= code.co_argcount - len(function.__defaults__ or ())
            result.append((name, 'k' if i >= code.co_argcount else 'p' if i < code.co_posonlyargcount else 'b', is_optional))
        return result[skip:] + [('', '*', True)] * bool(code.co_flags & 4) + [('', '**', True)] * bool(code.co_flags & 8)
    if is_python_class(type(function)) or type(text := getattr(function, '__text_signature__', None)) is not str:
        return None
    result, mode = [], 'p' if '/' in text else 'b'
    for part in re.findall(r'''(?:[^,'(]|'[^']*'|\([^)]*\))+''', text[1:-1]):
        name, is_optional, _ = part.strip().partition('=')
        if name == '/' or name[0] == '*':
            mode = 'b' if name == '/' else 'k'
            result += [(name.lstrip('*'), name[:2].rstrip(name[-1]) if name[1] == '*' else '*', True)] if name[1:] else []
        elif name[0] != '$' or type(function) in (types.MethodDescriptorType, types.WrapperDescriptorType):
            result.append((name, mode, bool(is_optional)))
    return result


def topic_of(value):
    kind = value if issubclass(type(value), type) else type(value)
    module = vars(value).get('__name__') if type(value) is types.ModuleType else next((m for base in mro_of(kind) if (m := type.__dict__['__module__'].__get__(base)) not in ('__main__', 'target')), '')
    return '' if type(module) is not str else name_of(kind) if module == 'builtins' else module.strip('_').split('.')[0]


class Scope:
    def __init__(self, hole, variables, local):
        self.hole, self.variables, self.topic, self.nesting = hole, variables, '', 0
        self.context, self.depth = hole.context, hole.depth
        self.names = [name for name in variables if type(name) is str and name[0] != '_' and name.isidentifier() and name.isascii()]
        if local is not variables:
            self.names += [name for name in local if name in self.names]
        self.names += [name for name in hole.focus if name.partition('.')[0] in variables] * 2

    # Choosing values

    def value(self, text):
        if text in self.variables:
            return self.variables[text]
        try:
            return object.__getattribute__(self.variables['s'], text[2]) if text in ('s.a', 's.b') else eval(runnable(text, 'eval'), self.variables)
        except Exception:
            return MISSING

    def expand(self, *templates):
        def part(match):
            match match.groups():
                case '!', kind: return self.need(kind)
                case '@', module: return self.imported(module)
                case '?', kind: return str(self.expression(kind or 'any'))
                case '+', kind: return self.listed(kind or None, 1, 3)
                case '*', kind: return self.listed(kind or None)
                case '', 'v': return fresh()
                case '', 'b': return self.block()[4:]
                case '', 'c': return self.condition()
                case '', 'n': return str(randrange(1, 9))
                case '', 't': return self.targets(True)
                case '', 'late': return str(randrange(25, 89))
                case '', kind: return self.get(kind or 'any')
        return re.sub(r'\$([!@?+*]?)([a-z_]*)', part, choice(templates))

    def pick(self, test, plain=False):
        test, names = TESTS.get(test, test), self.names
        for _ in range(8 if names else 0):
            name = names[-1 - min(len(names) - 1, int(random.expovariate(.25)))] if chance(.6) else choice(names)
            if (value := self.value(name)) is not MISSING and test(value) and not (plain and '.' in name):
                return name
        matching = [name for name in names if (value := self.value(name)) is not MISSING and test(value) and not (plain and '.' in name)]
        return choice(matching) if matching else None

    def need(self, kind):
        return (chance(.93) and self.pick(kind)) or self.assign(self.new(kind), True)

    def get(self, kind='any'):
        if chance(.02):
            kind = 'any'
        if chance(.55) and (name := self.pick(kind)):
            return name
        if chance(.05) and self.may_define() and kind in 'small int float number str bytes buffer writable list tuple dict set sequence iterable iterator mapping callable hashable any file complex bool format name manager':
            return self.disguise(self.assign(self.new(kind), True))
        return self.new(kind)

    def like(self, value):
        kind = type(value)
        if chance(.6) and (name := self.pick(lambda other: type(other) is kind)):
            return name
        return self.get(next((name for name in 'bool small int float complex str bytes writable list tuple dict set slice errortype type error callable iterator mapping iterable file'.split() if TESTS[name](value)), 'any'))

    def several(self, kind=None, low=0, high=4):
        kind = kind or choice('any any small int number str hashable object'.split())
        return some(lambda: self.get(kind), low, high if chance(.95) else 20)

    def listed(self, *arguments):
        return ', '.join(self.several(*arguments))

    def new(self, kind):
        if self.nesting > 2:
            return dict(str="'a'", bytes="b'a'", callable='len', iterable='()', iterator='iter(())', type='P').get(kind, '1')
        self.nesting += 1
        try:
            return self.make(kind)
        finally:
            self.nesting -= 1

    def make(self, kind):
        get, expand = self.get, self.expand
        match kind:
            case 'any' | 'native': return self.make(choice('small int int float str str bytes list list tuple dict set object object none bool iterator callable type error complex slice writable range'.split()))
            case 'hashable': return self.make(choice('small small int float str str bytes object none type'.split())) if chance(.85) else f'({self.listed("hashable", 1, 2)},)'
            case 'mutable' | 'identity': return self.make(choice('list dict set object writable'.split()))
            case 'small': return literal(randrange(-1, 6) if chance(.85) else an_int())
            case 'int': return literal(an_int())
            case 'float': return f'({choice(FLOATS)})' if chance(.8) else literal(round(random.uniform(-50, 50), randrange(4)))
            case 'number': return self.make(choice(('int', 'float')))
            case 'complex': return expand('1j', '(1+2j)', '(-0j)', 'complex($float, $float)')
            case 'str' | 'format': return ascii(a_str(self.topic or 'format' * (kind == 'format')))
            case 'char': return ascii(choice(CHARACTERS))
            case 'name': return ascii(choice(NAMES))
            case 'encoding': return ascii(choice(ENCODINGS[:4] if chance(.4) else ENCODINGS))
            case 'errors': return ascii(choice(ERRORS))
            case 'order': return choice(("'little'", "'big'"))
            case 'bytes': return ascii(some_bytes(self.topic))
            case 'buffer': return self.make(choice('bytes bytes writable view'.split()))
            case 'writable': return expand('bytearray($bytes)', 'bytearray($bytes)', 'bytearray($small)', f'$@array.array({choice("bBhHiIlLqQfdw")!r}, [$*small])')
            case 'view': return expand('memoryview($buffer)') + choice(('', '', '[::2]', '[1:]', '[::-1]', ".cast('c')", '.toreadonly()'))
            case 'list': return expand('[$*]') if chance(.9) else expand(f'list(range({randrange(70)}))', f'([$] * {randrange(40)})')
            case 'tuple': return f'({self.listed(None, 1)},)' if chance(.9) else '()'
            case 'dict': return '{%s}' % ', '.join(f'{key}: {get()}' for key in self.several(choice('name small str hashable'.split())))
            case 'set': return choice(('{%s}', '{%s}', 'frozenset({%s})')) % self.listed(choice('small int str hashable'.split()), 1)
            case 'range': return f'range({self.listed("small", 1, 3)})'
            case 'sequence' | 'subscriptable': return self.make(choice('list list tuple str bytes range writable dict'.split()[:7 + (kind != 'sequence')]))
            case 'assignable': return self.make(choice('list list dict dict writable'.split()))
            case 'iterable': return self.make(choice('list list tuple sequence dict set iterator pairs'.split()))
            case 'pairs': return '[%s]' % ', '.join(f'({key}, {get()})' for key in self.several('hashable'))
            case 'iterator' | 'generator':
                form = choice(('iter', 'iter', 'reversed', 'enumerate', 'zip', '')) * (kind == 'iterator')
                return f'{form}({get("sequence" if form == "reversed" else "iterable")})' if form else f'(x for x in {get("iterable")})'
            case 'mapping': return choice(('%s', '%s', 'frozendict(%s)', '%s.keys().mapping')) % self.make('dict')
            case 'callable' | 'pycallable' | 'function':
                if kind == 'callable' and chance(.4):
                    return choice('len str int repr abs bool list D P type iter tuple ord float L'.split())
                return f'(lambda {choice(("*x", "*x", "x", "x, y", "x=1", "*x, **y", ""))}: {self.expression()})'
            case 'type': return choice(TYPES)
            case 'pyclass': return choice('PD')
            case 'metaclass': return 'type' if chance(.5) else self.imported('abc') + '.ABCMeta'
            case 'errortype': return choice(ERROR_TYPES if chance(.3) else 'Exception KeyError ValueError TypeError StopIteration AttributeError IndexError'.split())
            case 'error': return f'{get("errortype")}({self.listed(None, 0, 2)})' if chance(.9) else f'ExceptionGroup({get("str")}, [{self.listed("error", 1, 3)}])'
            case 'slice': return f'slice({", ".join(some(lambda: get(choice(("small", "small", "none"))), 1, 3))})'
            case 'bool': return choice(('True', 'False'))
            case 'none': return 'None' if chance(.9) else choice(('...', 'NotImplemented'))
            case 'file': return expand('$@io.BytesIO($bytes)', '$@io.StringIO($str)')
            case 'manager': return 'W()' if chance(.7) else self.make(choice(('view', 'file')))
            case 'awaitable': return f'Y({get()})'
            case 'module': return self.imported(choice(state.topics))
            case _: return f'{choice("DDP")}({randrange(10)})' if chance(.7) else f'{choice("DP")}({get()}, {get()})'

    def imported(self, name):
        record('import', name)
        top = name.partition('.')[0]
        self.variables[top] = vars(sys.modules['__main__'])[top] = __import__(name)
        return name

    # Holes

    def may_define(self):
        return self.depth < 2 and state.budget > 0 and not self.context & INLINE

    def expression(self, kind='any'):
        return Hole('expression', kind, self.context | INLINE, self.depth + 1, 'None')

    def block(self, context=0, **options):
        return indent(str(Hole('block', context=self.context | context, depth=self.depth + 1, **options)))

    def body(self, kind='any', **options):
        return indent(str(Hole('body', kind, FUNCTION, self.depth + 1, **options)))

    def write(self):
        hole = self.hole
        if hole.form == 'expression':
            for _ in range(4):
                if self.attempt(self.compound() if hole.kind == 'any' and chance(.7) else self.get(hole.kind), prefix='_r = ', keep=.03):
                    return
            return self.attempt('None', prefix='_r = ')
        if hole.form == 'replace':
            return self.replace(self.variables['_x'])
        if hole.first:
            hole.first(self)
        for _ in range(choice((0, 1, 1, 2, 3, 5)) if self.depth else choice((1, 2, 3, 5, 8, 16))):
            state.budget > 0 and getattr(self, 'do_' + weighted(WEIGHTS[hole.kind if hole.kind in WEIGHTS else state.role]))()
        if hole.form == 'body':
            texts = [hole.kind] * chance(.85) if '(' in hole.kind else []
            for text in texts + [self.compound() if hole.kind == 'any' and chance(.4) else self.get(hole.kind if hole.kind in TESTS and chance(.93) else 'any'), 'None']:
                if self.attempt(text, prefix='_r = ', shown='return ', keep=.3):
                    break

    def attempt(self, text, names=(), keep=None, prefix='', shown='', bare=None):
        """Runs new code. What raises is sometimes kept as well."""
        hole = self.hole
        if FORBIDDEN.search(text) or '_x' in re.findall(r'\w+', text) or (INCOMPARABLE.search(text) and chance(.97)):
            return False
        try:
            code = runnable(prefix + text)
        except (SyntaxError, ValueError, OverflowError, RecursionError, MemoryError) as error:
            self.message = ''
            return False
        where = 'before' if hole.form == 'replace' and not prefix else 'line'
        record('trying', hole.number, shown + text)
        state.busy or signal.setitimer(signal.ITIMER_VIRTUAL, .02)
        state.busy += 1
        try:
            exec(code, self.variables)
            if any(is_huge(self.variables.get(name)) for name in (*names, '_r')) and chance(.9):
                raise Abort
        except BaseException as error:
            kind = type(error)
            self.message = error.args[0] if kind is TypeError and error.args and type(error.args[0]) is str else ''
            for name in names:
                self.variables.pop(name, None)
            if kind in (Abort, MemoryError, RecursionError, NameError) or where == 'before' or not chance((.06 if kind in (TypeError, AttributeError) else .3) if keep is None else keep):
                record('rejected')
                if kind is Abort and state.busy > 1:
                    raise
                return False
            text = bare or text
            propagates = bool(prefix) or (self.depth and chance(.12))
            if self.depth and not propagates:
                text = f'try:\n{indent(text)}\nexcept {choice(("Exception", "BaseException", name_of(kind) if name_of(kind) in ERROR_TYPES else "Exception"))}' + choice((' as e:\n    E(e)', ' as e:\n    E(e)', ' as e:\n    T(e)', ':\n    pass'))
            record(where, hole.number, shown + text)
            state.budget -= 1
            if self.depth or prefix:
                hole.code.append(runnable(prefix + text))
            if propagates:
                raise
            return None
        finally:
            state.busy -= 1
            state.busy or signal.setitimer(signal.ITIMER_VIRTUAL, 0)
        record(where, hole.number, shown + text)
        state.budget -= 1
        hole.code.append(code)
        self.names += names
        return True

    def assign(self, text, is_needed=False, keep=None):
        if self.context & INLINE:
            return f'({text})'
        if not is_needed and chance(.25):
            return self.attempt(choice(('L(%s)', 'L(%s)', '%s')) % text, keep=keep)
        name = fresh() if is_needed or chance(.9) else self.pick('any', True) or fresh()
        result = self.attempt(f'{name} = {text}', [name] * (name not in self.variables), 0 if is_needed else keep, bare=text)
        if result and not is_needed and self.variables.get(name) is None:
            self.names.remove(name)
        return (name if result else 'None') if is_needed else result

    def replace(self, value):
        self.names.append('_x')
        for _ in range(5):
            other = self.like(value) if chance(.6) else self.get()
            match self.hole.kind:
                case 'input': text = other
                case 'disguise': text = self.disguise('_x')
                case 'operate': text = self.compound('_x')
                case counter: text = f'(_x if {counter} {choice(("<", "<", "!=", "!=", "%"))} {randrange(25, 89)} else {self.disguise("_x") if chance(.15) else other})'
            if self.attempt(re.sub(r'\b_x\b', '\xa7', text), prefix='_r = ', keep=0):
                return
        self.attempt('\xa7', prefix='_r = ')

    # Expressions

    def compound(self, name=None):
        return getattr(self, weighted(dict(binary=6, comparison=3, unary=1, item=4, attribute=3, method=5, builtin=3, invocation=3, logic=2, display=2, formatted=1, comprehension=self.depth < 3)))(name)

    def partner(self, value):
        return self.get(choice(('small', 'number'))) if TESTS['number'](value) and chance(.7) else self.like(value) if chance(.75) else self.get(choice(('small', 'any')))

    def binary(self, name=None, assigns=False):
        name = name or self.need(choice('number number any any str sequence set instance'.split()))
        value = self.value(name)
        operator = choice(BINARY if chance(.15) or TESTS['instance'](value) else BINARY[:-1] if TESTS['int'](value) else BINARY[:11] if TESTS['complex'](value) else '&|^-' if TESTS['set'](value) else '|' if is_a(dict, type)(value)
                          else '++*%' if is_a(str, bytes, bytearray)(value) else '++*' if TESTS['sequence'](value) else BINARY)
        other = self.get('small') if operator in ('**', '<<', '>>') or (operator == '*' and TESTS['sequence'](value)) else self.get(choice(('tuple', 'any', 'dict'))) if operator == '%' and TESTS['sequence'](value) else self.partner(value)
        return f'{name} {operator}= {other}' if assigns else f'({name} {operator} {other})' if chance(.8) else f'({other} {operator} {name})'

    def comparison(self, name=None):
        name, operator = name or self.need('any'), choice(COMPARE)
        if chance(.15):
            return f'({name} {choice(("is", "is not"))} {choice(("None", "True", "False", self.need("identity")))})'
        if 'in' in operator:
            return f'({name} {operator} {self.get("iterable")})' if chance(.5) else f'({self.key(other := self.need("iterable"))} {operator} {other})'
        return f'({name} {operator} {self.partner(self.value(name))}' + f' {choice(COMPARE[:8])} {self.partner(self.value(name))}' * chance(.1) + ')'

    def unary(self, name=None):
        return f'({choice(("-", "+", "~", "not "))}{name or self.need(choice(("number", "any")))})'

    def logic(self, name=None):
        return self.expand('(\0 and $)', '(\0 or $)', '(\0 if $c else $)', '($ if \0 else $)', '($v := \0)').replace('\0', name or self.get())

    def condition(self):
        return self.comparison() if chance(.5) else self.expand('N($n)', '$', 'not $', 'isinstance($, $type)', '$c and $', '$c or $')

    def key(self, name):
        value = self.value(name)
        if (kind := next((kind for kind in (dict, set, frozenset, frozendict) if is_a(kind)(value)), None)) and chance(.85):
            key = choice([key for _, key in zip(range(9), kind.__iter__(value))] or [1])
            return literal(key) if type(key) in (int, str, bytes, bool, type(None)) and not is_huge(key) and chance(.8) else self.pick(lambda other: other is key) or self.get('hashable')
        size = len(value) if type(value) in (list, tuple, str, bytes, bytearray) else 3
        return literal(randrange(-size, size)) if size and chance(.6) else self.get('small' if chance(.9) else 'any')

    def item(self, name=None, kind='subscriptable'):
        name = name or self.need(kind)
        if TESTS['mapping'](self.value(name)) or chance(.65):
            return f'{name}[{self.key(name)}]' if chance(.95) else f'{name}[{self.listed(None, 1, 2)}, {choice(("", "*"))}{self.get("tuple")}]'
        return f'{name}[{":".join(self.key(name) * chance(.6) for _ in range(choice((2, 2, 2, 3))))}]'

    def member(self, value, wants_callable):
        kinds = mro_of(value) + mro_of(type(value))[:-1] if TESTS['type'](value) else mro_of(type(value))
        tables = [vars(value)] if TESTS['module'](value) else [dict_of(kind) for kind in kinds if kind is not object or chance(.08)] or [dict_of(object)]
        for _ in range(10):
            name = choice(list(table := choice(tables)) or 'a')
            if type(name) is str and name.isidentifier() and name.isascii() and (name[0] != '_' or chance(.3)) and (callable(table.get(name)) or type(table.get(name)) is classmethod) == wants_callable:
                return name
        return choice(NAMES)

    def attribute(self, name=None):
        name = name or self.need(choice('instance instance pyclass any any function'.split()))
        return f'{name}.{choice("aabc") if TESTS["instance"](value := self.value(name)) and chance(.6) else self.member(value, chance(.15)) if chance(.8) else choice(NAMES)}'

    def arguments(self, function, name, receiver=MISSING):
        known = CALLS.get(f'{self.topic}.{name}') or CALLS.get(name)
        if known and chance(.45) and type(function) is not types.FunctionType:
            texts = [text.partition('\1')[::2] for text in line_of(known).split('\0')[1:]]
            return [key + (self.get(HINTS.get(key[:-1], 'any')) if text == '?' else text if chance(.88) else self.like(eval(text))) for key, text in texts]
        if (parameters := parameters_of(function)) is None or chance(.04):
            return self.several(None, 0, 3) + [f'{choice("abxy")}={self.get()}'] * chance(.08)
        result, has_gap = [], False
        for parameter, mode, is_optional in parameters:
            kind = HINTS.get(parameter)
            if kind in ('str', 'char') and TESTS['buffer'](receiver):
                kind = 'bytes'
            get = lambda: self.get(kind) if kind else self.partner(receiver) if parameter in ('other', 'value', '$self') and receiver is not MISSING and chance(.7) else self.get()
            if parameter == 'key' and mode == 'p':
                get = lambda: self.get('hashable')
            if mode == '*':
                result += [] if has_gap else some(get, 0, 3) + [f'*{self.get("iterable")}'] * chance(.1)
            elif mode == '**':
                result += [f'{key}={self.get()}' for key in 'abc' if chance(.15)] + [f'**{self.get("mapping")}'] * chance(.1)
            elif is_optional and (chance(.55) or (has_gap and mode == 'p')):
                has_gap = True
            elif mode == 'k' or (mode == 'b' and (has_gap or chance(.15))):
                result.append(f'{parameter}={get()}')
                has_gap = True
            else:
                result.append(get())
        if result and chance(.06) and not has_gap and '*' not in result[-1][0] and not re.match(r'\w+=', result[-1]):
            result[-1:] = [choice(('*[%s]', '*(%s,)', '*iter([%s])')) % result[-1]]
        return result

    def callee(self, how, name=None):
        if how == 'builtin':
            self.topic = text = choice(BUILTINS)
            return text, getattr(builtins, text, None), text, MISSING
        if how == 'invocation':
            text = self.need('pycallable' if chance(.8) else 'callable')
            return text, self.value(text), '', MISSING
        name = self.imported(choice(state.topics)) if how == 'module' else name or self.need('native')
        value = sys.modules.get(name) if how == 'module' else self.value(name)
        member = choice([member for member in DAMAGE if lookup(type(value), member)] or DAMAGE) if how == 'damage' else self.member(value, True)
        self.topic = topic_of(value)
        try:
            function = (type if TESTS['type'](value) else object).__getattribute__(value, member) if not is_python_class(type(lookup(type(value), member))) else None
        except Exception:
            function = None
        return f'{name}.{member}', function, member, value

    def called(self, how, name):
        text, *about = self.callee(how, name)
        arguments = self.arguments(*about)
        if name and how != 'method':
            arguments[:1] = [name]
        return f'{text}({", ".join(arguments)})'

    def method(self, name=None):
        return self.called('method', name)

    def builtin(self, name=None):
        return self.called('builtin', name)

    def invocation(self, name=None):
        return self.called('invocation', name)

    def display(self, name=None):
        items = [name or self.get(), *self.several(), *some(lambda: '*' + self.get('iterable'), 0, 1)]
        random.shuffle(items)
        return choice(('[%s]', '(%s,)', '(%s,)', '{%s}')) % ', '.join(items) if chance(.8) else f'{{{self.get("hashable")}: {name or self.get()}, **{self.get("mapping")}}}'

    def formatted(self, name=None):
        spec = lambda: choice(('', '', '', '!r', '!s', '!a', '=')) + self.expand('', '', '', ':', ':>5', ':03', ':.2f', ':x', ':{$!small}', ':{$!str}')
        return choice('fffft') + "'" + choice(('', 'a', '\\xe9', '\\u20ac ')).join(f'{{{part}{spec()}}}' for part in [name or self.need('any'), *some(lambda: self.need('any'), 0, 2)]) + choice(("'", " x'"))

    def comprehension(self, name=None):
        loops = ' '.join(f'for {self.targets(True)} in {source}' + f' if {self.expression()}' * chance(.25) for source in [name or self.get('iterable')] + [self.expression('iterable')] * chance(.15))
        text = self.expand('[$? %s]', '[$? %s]', '($? %s)', '($? %s)', '{$?hashable %s}', '{$?hashable: $? %s}', '[*$?iterable %s]', '{**$?mapping %s}') % loops
        return f'{choice("list tuple sum any all set min max sorted next dict".split())}({text})' if text[0] == '(' and chance(.6) else text

    def targets(self, simple=False):
        if chance(.85 if simple else .1):
            return fresh()
        names = some(lambda: fresh() if simple or chance(.8) else choice((self.attribute, self.item))(), 1, 4)
        if chance(.4):
            names[randrange(len(names))] = '*' + fresh()
        return choice(('(%s,)', '[%s]')) % ', '.join(names)

    # Statements

    def call(self, how, name=None):
        text, *about = self.callee(how, name)
        arguments = self.arguments(*about)
        for _ in range(6):
            if self.assign(f'{text}({", ".join(arguments)})') is not False:
                break
            kind = next((kind for pattern, kind in EXPECTED if pattern.search(self.message.partition(', not ')[0])), None)
            if not kind or not arguments or chance(.3):
                arguments = self.arguments(*about)
                continue
            position = re.search(r'arg(?:ument)? (\d)', self.message)
            i = min(int(position[1]), len(arguments)) - 1 if position else randrange(len(arguments))
            arguments[i] = re.match(r'(\w+=(?!=))?', arguments[i])[0] + self.get(kind)
        self.topic = ''

    message = ''

    def do_method(self): self.call('method')
    def do_builtin(self): self.call('builtin')
    def do_invoke(self): self.call('invocation')
    def do_module(self): self.call('module') if chance(.9) else self.assign(f'{(name := self.imported(choice(state.topics)))}.{self.member(sys.modules[name], chance(.5))}')
    def do_value(self): self.assign(self.new('any'))
    def do_expression(self): self.assign(self.compound()) is False and self.assign(self.compound())
    def do_arithmetic(self): self.assign(self.binary(self.binary(self.need('number')) if chance(.4) else self.need('number')))
    def do_log(self): self.attempt(f'L({self.need("any")})')
    def do_update(self): self.attempt(self.binary(self.pick('any', True) if chance(.6) else choice((self.attribute, self.item))(), True))
    def do_comprehension(self): self.depth < 3 and self.assign(self.comprehension())
    def do_disguise(self): self.may_define() and self.assign(self.disguise(self.need('native')))

    def do_store(self):
        place = self.item(None, 'assignable') if chance(.5) else self.attribute()
        kind = 'iterable' if ':' in place else dict(__class__='pyclass', __dict__='dict', __defaults__='tuple', __kwdefaults__='dict', __name__='str', __qualname__='str', __cause__='error', __context__='error', args='tuple').get(place.rpartition('.')[2], 'any')
        self.attempt(f'del {place}' if chance(.15) else f'{place} = {self.get(kind)}')

    def do_unpack(self):
        value = self.value(name := self.need('iterable'))
        targets = ', '.join(fresh() for _ in value) + ',' if type(value) in (list, tuple, str, dict) and 0 < len(value) < 6 and chance(.7) else self.targets()
        if chance(.2) and (other := self.pick('any', True)) and name in self.variables:
            return self.attempt(f'{name}, {other} = ({other}, {name})')
        self.attempt(f'{targets} = {name}', [name for name in re.findall(r'v\d+', targets) if name not in self.variables])

    def about(self, kind, *templates):
        return self.expand(*templates).replace('\0', self.need(kind))

    def do_damage(self):
        if chance(.6):
            return self.call('damage', self.need('mutable'))
        self.attempt(self.about('mutable', 'del \0[:]', '\0.__class__ = $pyclass', '\0.__dict__ = {}', '\0.__dict__.clear()', '\0 = None', 'del \0', 'del \0.a', '\0[:] = $list', '\0 *= 9', f'type(\0).{choice(list(METHODS))} = $callable'), keep=.03)

    def do_lifetime(self):
        if chance(.3):
            return self.assign(self.about('mutable', '$@weakref.ref(\0)', '$@weakref.ref(\0, L)', '$@weakref.ref(\0, lambda x: $?)', '$@weakref.proxy(\0)', '$@weakref.proxy(\0, L)', 'lambda: \0'), keep=0)
        self.attempt(self.about('mutable', 'del \0', 'del \0', '\0 = $', '\0 = None', '$@gc.collect()', '$@gc.collect(1)', '$@gc.collect(0)', '\0.a = \0', '\0.append(\0)', '\0[0] = \0', '\0.b = [\0, D($n)]', '\0.b = D($n)', '\0.append(D($n))',
                                '\0[1] = D($n)', '\0.add(D($n))'), keep=0)

    def do_reshape(self):
        name = self.need('pyclass')
        member = choice((self.member(self.value(name), chance(.6)), choice(list(METHODS)), choice('abc')))
        self.attempt(self.expand(*(f'{name}.{member} = {value}' for value in ('$callable', '$', '$instance', 'property($!function)', 'staticmethod($!function)', 'classmethod($!function)')), f'del {name}.{member}', f'del {name}.{member}',
                                 f'{name}.__bases__ = ($+pyclass,)', f'{name}.__class__ = $metaclass', f'$!instance.__class__ = {name}', '$!function.__code__ = $!function.__code__', '$!function.__defaults__ = $tuple',
                                 f'$@builtins.{choice(BUILTINS)} = $callable', f'globals()[{choice(BUILTINS + self.names)!r}] = $', f'$!instance.__dict__[{member!r}] = $'), keep=.05)

    def do_drive(self):
        name = self.need(choice(('generator', 'generator', 'iterator')))
        a = 'a' * having('asend')(self.value(name))
        text = self.expand(f'{a}next(\0)', f'{a}next(\0)', f'{a}next(\0, $)', f'\0.{a}send(None)', f'\0.{a}send($)', f'\0.{a}throw($error)', f'\0.{a}throw($errortype)', f'\0.{a}close()', 'list(\0)').replace('\0', name)
        self.assign(f'AW({name})' if TESTS['awaitable'](self.value(name)) and chance(.5) else f'AW({text})' if a and chance(.8) else text)

    def do_raise(self):
        self.attempt(self.expand('', 'if $c:\n    ', 'if $c:\n    ') + self.expand('raise $error', 'raise $errortype', 'raise $error from $error', 'raise $error from None', 'assert $c, $', 'raise'), keep=.8)

    def do_introspect(self):
        frame, name = f'$@sys._getframe({choice(("", "", "1" * bool(self.context & FUNCTION)))})', self.pick('any', True) or 'a'
        if chance(.3):
            return self.attempt(self.expand(f"{frame}.f_locals['{name}'] = $", f"exec('{name} = $!any')", f'{frame}.f_trace = $callable', f'$@sys.setrecursionlimit({randrange(20, 300)})', f'{frame}.f_trace_opcodes = True'))
        self.assign(self.expand(frame, frame + '.f_locals', frame + '.f_lineno', f"{frame}.f_locals.get('{name}')", f"locals().get('{name}')", f"eval('{name}')", '$@sys.exception()', '$@sys.exc_info()', 'len(locals())', 'vars($!instance)',
                                '$!error.__traceback__', '$!generator.gi_frame', '$!function.__closure__', f"eval('a + {name}', globals(), $mapping)"))

    def do_trace(self):
        system, name = self.imported('sys'), fresh()
        if not self.may_define() or chance(.2):
            return self.attempt(choice(('sys.settrace(None)', 'sys.setprofile(None)', 'sys.monitoring.restart_events()', 'sys.monitoring.set_events(2, 0)', 'sys.monitoring.free_tool_id(2)')))
        if chance(.5):
            self.attempt(f"def {name}(x, y, z):\n    if x.f_code.co_filename != 'program':\n        return\n    L((x, y))\n{self.block(FUNCTION)}\n    return {name}", [name])
            return self.attempt(f'sys.{choice(("settrace", "setprofile"))}({name})')
        event = 1 << randrange(19)
        self.attempt(f"def {name}(x, *y):\n    if x.co_filename != 'program':\n        return\n    L((x.co_name, y))\n{self.block(FUNCTION)}\n    if N({randrange(1, 9)}):\n        return sys.monitoring.DISABLE", [name])
        for text in "use_tool_id(2, 'a')", f'register_callback(2, {event}, {name})', choice((f'set_events(2, {event} | sys.monitoring.get_events(2))', f'set_local_events(2, {self.need("function")}.__code__, {event})')):
            self.attempt('sys.monitoring.' + text, keep=0)

    def do_copy(self):
        protocol = randrange(6)
        self.assign(self.about('any', f'$@pickle.loads(pickle.dumps(\0, {protocol}))', f'$@pickle.dumps(\0, {protocol})', '$@copy.copy(\0)', '$@copy.deepcopy(\0)', f'\0.__reduce_ex__({protocol})', '$@marshal.loads(marshal.dumps(\0))', 'repr(\0)', 'type(\0)',
                               'type(\0).__new__(type(\0))', 'dir(\0)', 'hash($number)', 'hash($tuple)'))

    def do_compile(self):
        source = ascii(havoc(from_pool('s', choice('syntax grammar fstring exceptions tokenize patma compile ast type_params string_literals tstring eof codeop named_expressions unparse type_comments symtable lazy_import'.split())) or 'a = 1', 'syntax'))
        source += choice(('', '', '', ".encode('utf-8', 'surrogatepass')"))
        mode, flags = choice(('exec', 'exec', 'eval', 'single', 'func_type')), choice((0, 0, 0, 0x200, 0x1000, 0x2000, 0x4000, 0x400000, 0x1000000, 0x1400, 0x8400))
        if chance(.6):
            return self.attempt(f'C({source}, {mode!r}, {flags}, {randrange(-1, 3)})')
        self.assign(choice((f'{self.imported("ast")}.dump(ast.parse({source}), include_attributes=True)', f'ast.parse({source}, mode={mode!r}, feature_version=(3, {randrange(4, 16)}), optimize={randrange(-1, 3)})', f'list(ast.walk(ast.parse({source})))[{randrange(9)}]',
                            f"list({self.imported('_tokenize')}.TokenizerIter(iter({source}.splitlines(True)).__next__, extra_tokens={chance(.5)}))", f"{self.imported('_symtable')}.symtable({source}, 'a', {mode!r})",
                            f'C({self.pick(is_a(sys.modules["ast"].mod))})')), keep=.5)

    def do_script(self):
        function = f'{self.imported("js")}.eval({"(a, b, f) => " + (choice(SCRIPTS) if chance(.3) else a_script("@" if chance(.8) else choice(STATEMENTS)))!r})'
        function = f'H({function}, {randrange(9)}, {randrange(9)})' if chance(.5) else function
        arguments = lambda: f'{self.need(choice(("any", "any", "instance", "mutable")))}, {self.get()}, {self.get("callable")}'
        if self.depth or chance(.6):
            return self.assign(f'{function}({arguments()})', keep=.25)
        name = self.assign(function, True)
        if chance(.5):
            return some(lambda: self.assign(f'{name}({arguments()})', keep=.25), 2, 4)
        surprise = f'    if {(i := fresh())} == {randrange(30, 89)}:\n{indent(self.block(kind="surprise"))}\n' * chance(.5) or f'    {i}\n'
        self.compose(f'for {i} in R:\n{surprise}    try:\n        L({name}(*(({arguments()}) if {i} {choice("<%")} {randrange(30, 89)} else ({arguments()}))))\n    except Exception as e:\n        E(e)')

    def do_twin(self):
        if (twins := sys.modules.get('twins')) and chance(.3):
            self.assign(f'K({self.need("mutable")}, {randrange(999)})')
        elif twins:
            first, *others = twins.TABLE[n := randrange(twins.HARMLESS, len(twins.TABLE))][0].split()
            self.assign(f'J[{n}]({", ".join([self.need(first), *map(self.get, others)])})', keep=.25)

    def compose(self, text):
        known = set(self.variables)
        if self.depth < 3 and self.attempt(text, keep=.3):
            self.names += [name for name in self.variables if name not in known and type(name) is str and name[0] == 'v']

    def do_if(self):
        self.compose(self.expand('if $c:\n    $b', 'if $c:\n    $b\nelse:\n    $b'))

    def do_loop(self):
        ending = self.expand('', '', '\n    if $?:\n        break', '\n    if $?:\n        continue\n    $b') + self.expand('\nelse:\n    $b' * chance(.1))
        if chance(.2):
            self.attempt(f'{(name := fresh())} = {randrange(6)}', [name])
            return self.compose(f'while {name} > 0:\n    {name} -= 1\n{self.block()}{ending}')
        source = self.expand('$iterable', '$iterable', 'range($n)', 'range(len($!sequence))')
        self.compose(self.expand(*['for $t in \0'] * 9, 'for $v, $v in enumerate(\0)', 'for $v, $v in zip(\0, $iterable)', 'for $v, $v in $!dict.items()').replace('\0', source) + f':\n{self.block()}{ending}')

    def do_try(self):
        star = '*' * chance(.12)
        handlers = ''.join(some(lambda: f'\nexcept{star} ' + self.expand('$errortype', 'Exception', '($+errortype,)') + self.expand(':\n    $b', ' as $v:\n    $b'), 0, 2))
        ending = self.expand('\nelse:\n    $b' * (chance(.2) and bool(handlers)) + '\nfinally:\n    $b' * (not handlers or chance(.3)))
        self.compose(self.expand('try:\n    $b' + choice(('', '\n    raise $error', '\n    $!any.z', '\n    if N(2):\n        raise $error'))) + handlers + ending)

    def do_with(self):
        self.compose(self.expand(choice(('with $manager', 'with $manager as $t', 'with $manager as $t, $manager')) + ':\n    $b' + '\n    raise $error' * chance(.2)))

    def pattern(self, depth=0):
        inner = lambda low=0: some(lambda: self.pattern(depth + 1), low, 3)
        match randrange(10 if depth < 2 else 5):
            case 0: return fresh() if depth else 'None'
            case 1: return '_' if depth else 'True'
            case 2: return choice((str(an_int()), ascii(a_str()), '1.5', '-1 + 2j', "b'a'", 'None'))
            case 3: return f'{choice("int str float bytes list tuple dict bool set".split())}({fresh() * chance(.5)})'
            case 4: return f'{self.need("instance")}.a'
            case 5: return f'[{", ".join(inner() + [choice(("*_", "*" + fresh()))] * chance(.4) + inner()[:1])}]'
            case 6: return '{%s}' % ', '.join([f'{key!r}: {part}' for key, part in zip(random.sample(['a', 'b', 0, 1], 3), inner())] + ['**' + fresh()] * chance(.3))
            case 7: return f'{self.need("pyclass")}({", ".join(inner()[:chance(.3)] + [f"{key}={part}" for key, part in zip("ab", inner())])})'
            case 8: return f'({an_int()} | {choice(("str()", "[]", "None", "{}", "P()"))})'
            case 9: return f'({self.pattern(depth + 1)} as {fresh()})'

    def do_match(self):
        cases = some(lambda: f'case {self.pattern()}' + f' if {self.expression()}' * chance(.15) + f':\n{self.block()}', 1, 3) + [f'case {choice(("_", fresh()))}:\n{self.block()}'] * chance(.5)
        self.compose(f'match {self.get()}:\n{indent("\n".join(cases))}')

    def signature(self, first=()):
        plain, optional = [*first, *some(fresh, 0, 3)], some(lambda: f'{fresh()}={self.get()}', 0, chance(.3))
        rest = ['*' + fresh()] * chance(.15)
        only = some(lambda: fresh() + f'={self.get()}' * chance(.6), 0, chance(.15))
        if plain and chance(.06):
            plain[-1] += f': {self.get()}'
        return ', '.join(plain + ['/'] * (chance(.08) and bool(plain)) + optional + (rest or ['*'] * bool(only)) + only + ['**' + fresh()] * chance(.1))

    def function(self, name, first=()):
        head = f'def {name}{"[T]" * chance(.03)}({self.signature(first)}):\n'
        if chance(.6):
            return head + self.body()
        is_async, context = chance(.35), self.context
        a = 'async ' * (is_async and chance(.4))
        parts = some(lambda: choice(('$b', '\0', '$v = \0', f'{a}for $v in $?{"generator" if a else "iterable"}:\n    $b\n    \0', 'try:\n    \0\nfinally:\n    $b', f'{a}with $?manager as $v:\n    \0', 'L([$?, (\0)])',
                                     f'try:\n    \0\nexcept {choice(("BaseException", "GeneratorExit", "Exception"))} as $v:\n    $b\n    {choice(("\0", "raise", "return"))}')), 1, 4) + ['\0']
        text = re.sub('\0', lambda m: choice(('await $?awaitable', 'await $?awaitable', 'yield $?') if is_async else ('yield $?', 'yield $?', 'yield from $?iterable', 'yield')), '\n'.join(parts))
        self.context = FUNCTION
        text = self.expand(text + '\nreturn $?' * (chance(.3) and not (is_async and 'yield' in text)))
        self.context = context
        return 'async ' * is_async + head + indent(text)

    def use(self, name):
        for _ in range(choice((1, 1, 2))):
            self.assign(f'{name}({", ".join(self.arguments(self.value(name), ""))})')

    def do_function(self):
        if self.may_define() and self.attempt(f'@{self.get("callable")}\n' * chance(.05) + self.function(name := fresh()), [name]):
            self.use(name)

    def special(self, name, delegate=None, this='s'):
        parameters, kind = METHODS[name]
        passed = parameters[2:].replace('=None', '')
        first = Scope.do_damage if chance(.35) else None
        body = self.body(delegate % (name, passed) if delegate else kind, focus=(this + '.a', this + '.b', *self.hole.focus), first=first, default=None)
        ending = f'    if N({randrange(2, 6)}):\n        raise {ENDINGS[name]}\n' if name in ENDINGS and (not delegate or chance(.2)) else ''
        return f'\u27e6{body[5:-1]}\n' + '@classmethod\n' * (name in ('__prepare__', '__subclasshook__')) + f'def {name}({this}{parameters}):\n' + f'    L({name!r})\n' * chance(.6) + f'{ending}{body}\n\u27e7'

    def disguise(self, original):
        value, name = self.value(original), fresh()
        kind = type(value)
        names = [method for method in METHODS if (lookup(kind, method) is not lookup(object, method) or method in ('__eq__', '__hash__', '__repr__', '__lt__')) and method not in ('__new__', '__init__', '__getattribute__', '__class_getitem__', '__release_buffer__')]
        inherits = (base := name_of(kind)) in TYPES[1:16] and chance(.6)
        names = random.sample(names, len(names) if chance(.6 if inherits else .9) else min(len(names), 3))
        extras = [self.special(method) for method in random.sample(list(METHODS), 6) + ['__del__'] * chance(.3) if method not in names and method not in ('__new__', '__init__', '__getattribute__', '__setattr__', 'a', 'b')]
        victim = self.pick('mutable') or 'None'
        if inherits:
            head, delegate, result = base, base + '.%s(s, %s)', f'B({name}({original}), {victim})'
        else:
            head, delegate, result = 'P', 's.a.%s(%s)', f'{name}({original}, {victim})'
        return result if self.attempt(f'class {name}({head}):\n' + indent('\n'.join([*(self.special(method, delegate) for method in names), *extras, 'pass'])), [name]) else original

    def do_class(self):
        if not self.may_define():
            return
        name, bases = fresh(), some(lambda: self.get(choice(('pyclass', 'pyclass', 'type'))), 0, choice((1, 1, 2)))
        fields = random.sample('abcd', randrange(4))
        members = [f'__slots__ = {tuple(fields + random.sample(["__dict__", "__weakref__", "e"], randrange(3)))!r}'] * chance(.2) + [f'__match_args__ = {tuple(fields)!r}'] * chance(.1)
        members += [f'{field}{": int" * chance(.1)} = {self.get(choice(("any", "instance", "callable")))}' for field in 'abc' if chance(.15)]
        if chance(.6):
            steps = [f's.{field} = {choice("xy")}' for field in fields] + [choice(('super().__init__()', 'super().__init__(x, y)'))] * (bool(bases) and chance(.5)) + [self.block(FUNCTION, focus=('s.a', 's.b'))[4:]] * chance(.3)
            members.append('def __init__(s, x=1, y=2):\n' + indent('\n'.join(random.sample(steps, len(steps)) or ['pass'])))
        members += some(lambda: choice(('', '', '', '@property\n', '@staticmethod\n', '@classmethod\n')) + self.function(choice('abcef'), 's'), 0, 3)
        members += [self.special(method, f'super({name}, s).%s(%s)' if chance(.3) and method != '__new__' else None) for method in random.sample(list(METHODS), choice((0, 2, 10, 40)))] + [self.block(CLASS)[4:]] * chance(.1)
        keywords = [f'metaclass={self.get("metaclass")}'] * chance(.1) + [f'a={self.get()}'] * chance(.03)
        if self.attempt(f'class {name}{"[T]" * chance(.03)}({", ".join(bases + keywords)}):\n' + indent('\n'.join(members + ['pass'])), [name]):
            self.use(name)

    def do_repeat(self):
        if self.depth or not (name := self.pick('pycallable')):
            return
        self.variables[i := fresh()] = 3
        self.names.append(i)
        arguments = [f'({text} if {i} {choice(("<", "!="))} {randrange(30, 89)} else {self.get()})' if chance(.3) and not re.match(r'\*|\w+=', text) else text for text in self.arguments(self.value(name), '')]
        call = choice((f'{name}(%s)', f'A({name}, %s)')) % ', '.join(arguments)
        if TESTS['function'](function := self.value(name)) and function.__code__.co_flags & 0xa0:
            call = (choice(('list(%s)', 'next(%s)', '[x for x in %s]')) if function.__code__.co_flags & 0x20 else 'AW(%s)') % call
        self.compose(f'for {i} in R:\n' + f'    if {i} == {randrange(30, 89)}:\n{indent(self.block(kind="surprise"))}\n' * chance(.5) + f'    try:\n        L({call})\n    except Exception as e:\n        E(e)')


COMMON = dict(value=5, expression=10, method=8, builtin=5, invoke=5, log=2, update=3, store=5, unpack=2, comprehension=2, disguise=1, damage=1, lifetime=3, reshape=1, drive=3, copy=.5, function=3, module=1, arithmetic=3, introspect=.5, trace=.15,
              **{'if': 2, 'loop': 2, 'try': 2, 'with': 1, 'match': 1, 'raise': .7, 'class': 2})
WEIGHTS = dict(core=COMMON, jit=COMMON | dict(repeat=2, arithmetic=6, loop=4, module=.5), library=COMMON | dict(module=30, method=40, copy=4, disguise=3, damage=2, store=6), syntax=dict(compile=12, store=2, method=1, expression=1),
               script=COMMON | dict(script=14, lifetime=8, repeat=.5), twin=COMMON | dict(twin=25, repeat=2, loop=4, lifetime=.5, introspect=0, trace=0), surprise=dict(twin=8, damage=3, reshape=4, store=2, lifetime=2, trace=.5, introspect=.5, update=1))
SCRIPTS = '''a|[a, b]|({a, b})|() => a|f(a)|f(a, b)|new f(a)|a.a|(a.a = b, a)|delete a.a|a[0]|(a[0] = b)|a.push(b)|a.pop()|(a.length = 0)|(a.length = 9, a)|(delete a[0], a)|a.sort(f)|a.map(f)|a.splice(1, 1, b, b)|a.reverse()|a.concat(b)|[...a]|({...a})|
    Object.keys(a)|Object.entries(a)|Object.freeze(a)|Object.seal(a)|Object.create(a)|Object.setPrototypeOf(a, b)|Object.getPrototypeOf(a)|Object.defineProperty(a, "a", {get: f})|Object.defineProperty(a, 0, {get: f})|Object.assign(a, b)|
    new Proxy(a, {get: f})|new Proxy(f, {})|new WeakRef(a)|new WeakMap([[a, b]])|new Map([[a, b]])|new Set([a, b])|new Map(a)|(globalThis.kept = a)|(delete globalThis.kept)|globalThis.kept|class extends a {}|class extends a { constructor() { super(b); this.c = f } }|
    a + b|a == b|a < b|`${a}`|+a|JSON.stringify(a)|structuredClone(a)|Bun.inspect(a)|Bun.deepEquals(a, b)|void Bun.gc(true)|void Bun.gc(false)|a instanceof b|b in a|typeof a|{ throw a }|{ try { f(a) } catch (e) { return e } }|{ try { f() } catch (e) { return e.stack } }|
    new Error(a, {cause: b})|{ for (const x of a) f(x) }|{ for (const x of a) break }|{ for (const x in a) f(x) }|(function*() { yield a; yield* b })()|(async () => await a)()|Promise.resolve(a).then(f)|f.bind(a, b)|f.call(a, b)|f.apply(a, b)|Reflect.ownKeys(a)|
    new Uint8Array(a)|new Float64Array(4)|new ArrayBuffer(8, {maxByteLength: 64})|a.transfer()|a.resize(1)|a.buffer|Buffer.from(a)|Symbol("a")|(a[Symbol.iterator] = f)|10n ** 30n|BigInt(a)|-0|NaN|2 ** 53|null|"\\ud83d" + a|a.slice(1)|new Date(0)|/a/g|
    [1.5, 2.5]|[1, , 3]|new Array(5)|Array.from(a, f)|a.next(b)|a.return(b)|a.throw(b)|a.fill(b)|a.unshift(b)|a.shift()|a.copyWithin(0, 1)|Array.prototype.push.call(a, b)|new FinalizationRegistry(f).register(a, b)|
    { let s = 0; for (let i = 0; i < 300; i++) s += f(a) ? 1 : 0; return s }|{ for (let i = 0; i < 300; i++) a.a = [b, a.a][i & 1]; }|{ for (let i = 0; i < 300; i++) a[i & 3] = b }'''
SCRIPTS = [script.strip() for script in SCRIPTS.split('|')]
LEAVES = [*'ab' * 14] + 'f f a.a a[0] a[b] a.length f(a) f() (0) (1) (-1) (2) 1.5 (-0) (2147483647) (4294967295) "a" "" "0" null undefined true 1n [] [a] ({}) Symbol.iterator'.split()
OPERATORS = '+ + - * / % ** << >> >>> & | ^'.split()
TERMS = [re.sub(r'(?<![\w."/])[ab]\b(?!"| =)', '@', script) for script in SCRIPTS if script[0] != '{' and '({' not in script] + 3 * [
    *(f'@ {operator} @' for operator in OPERATORS + '< <= > >= == != === !== && || ?? in instanceof ,'.split()), *(f'~ {operator}= @' for operator in OPERATORS + ['', '&&', '||', '??']),
    *r"""-@;+@;\~@;!@;!!@;++~;--~;~++;~--;@ ? @ : @;@ == null;@ != undefined;@ | 0;(@ + @) ^ @;(@ * 3) & @;@[@];@?.[@];@["a"];@[-1];delete @[@];"a" in @;"x" + @ + @;@ + "x" + @ + "y";"" + @;`${@}${@}`;Boolean(@);Number(@);String(@);
    [a, b = @] = @;[...@, @];{a, [@]: b} = @;{0: a, ...b} = @;{[@]: @};{__proto__: @, `};{...@, a: @};f(...@);@(@);@.a(@);@?.a;new (@)(@);new (class extends @ { ` ` })(@);class extends @ { ` ` ` };class { ` ` };[@, @].sort();[@].includes(@);[@].indexOf(@);
    [@].filter(x => x);[@, @].reduce((x, y) => x + y);Math.max(@, @);Reflect.get(@, @, @);Reflect.set(@, @, @, @);Reflect.has(@, @);Reflect.construct(f, [@], @);Object.hasOwn(@, @);@.prototype;@.constructor;@.__class__;f.callKwargs(@, {a: @})""".replace('\n    ', '').split(';')]
STATEMENTS = """{ if (@) return @; return @ };{ let x = @; if (@) x = @; return @ ^ x };{ for (let i = 0; i < 3 && @; i++) a = @; return a };{ for (const x in @) if (x in a) b = a[x]; return b };{ for (const x in a) a[x] = @ };{ for (const [x, y] of @) a = @; return a };
    { switch (@) { case @: return 1; case @: return 2 } };{ try { return @ } catch (e) { return [e, @] } finally { @ } };{ "use strict"; return @ };{ with (@) return a };{ using x = @; return @ };{ let i = 0; do b = @; while (++i < 3 && @); return b }""".replace('\n    ', '').split('};')
STATEMENTS = [statement.removesuffix('}') + '}' for statement in STATEMENTS]
PROTOCOLS = 'toString valueOf toJSON next return then has get set keys [Symbol.iterator] [Symbol.toPrimitive] [Symbol.dispose] [Symbol.hasInstance]'.split()


def a_member(depth):
    name = choice(PROTOCOLS) if chance(.3) else choice(list(METHODS))
    return a_script(choice((f'{name}(a, b) {{ return @ }}', f'{name}(a, b) {{ return @ }}', f'{name}(...x) {{ return super{"." * (name[0] != "[")}{name}(...x) }}', f'get {choice(("a", "length", "size", "0"))}() {{ return @ }}', 'set a(b) { @ }')), depth)


def a_script(template, depth=0):
    """@ is a value, ~ a place and a lone ` a member."""
    def part(match):
        match match[0]:
            case '@': return f'({a_script(choice(TERMS), depth + 1)})' if chance((1, .4, .25, .1, 0)[min(depth, 4)]) else choice(LEAVES)
            case '~': return a_script(choice(('a', 'b', 'a.a', 'a[@]', 'a[0]', 'a["a"]', 'b[a]', 'a.length', 'globalThis.kept')), depth + 2)
            case ' `': return ' ' + (a_member(depth + 1) if 'class' not in template or chance(.75) else a_script(choice(('a = @;', 'static a = @;', '#a = @;', 'constructor(...x) { super(...x); this.c = @ }', 'static { this.a = @ }', '')), depth + 1))
        return '~'
    return re.sub(r'@|\\?~| `', part, template)


def interrupt(*arguments):
    raise Abort


def run(source):
    header, _, source = source.partition('\n')
    seed, state.names, state.budget, state.role, state.topics, markers = eval(header)
    random.seed(seed)
    signal.signal(signal.SIGVTALRM, interrupt)
    target.note.limit = 1 << 30
    for number, (form, kind, context, depth, focus) in markers.items():
        Hole(form, kind, context, depth, None, number, focus)
    builtins.X = X
    sys.modules['__main__'] = module = types.ModuleType('__main__')
    exec(compile(source, 'program', 'exec', dont_inherit=True), variables := vars(module))
    state.budget = min(state.budget, 3)
    for name in reversed(list(variables)):
        variables.pop(name, None)
    os._exit(0)


if __name__ == '__main__':
    sys.modules['explore'] = sys.modules['__main__']
    target.main(sys.argv[1:], run)
