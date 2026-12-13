# Programs are text in a normal form: ASCII, one simple statement in a line, and variables v1, v2, ... that are unique, whatever their scope.
import ast, collections, functools, re, warnings
from _ast_unparse import Unparser
from values import *

warnings.simplefilter('ignore')
FUNCTION, LOOP, CLASS, INLINE, GENERATOR, ASYNC, HOT = 1, 2, 4, 8, 16, 32, 64
VARIABLE = re.compile(r'\bv\d+\b')
CONTINUATION = re.compile(r'[ @]|(else|finally) ?:|(elif|except)\b')
FUNCTIONS = ast.FunctionDef, ast.AsyncFunctionDef
COMPREHENSIONS = ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp
OPERATORS = dict(zip('Add Sub Mult Div FloorDiv Mod Pow LShift RShift BitAnd BitOr BitXor MatMult'.split(), '+ - * / // % ** << >> & | ^ @'.split()))


class Normalizer(Unparser):
    def get_raw_docstring(self, node):
        return None

    def maybe_semicolon(self):
        return self.maybe_newline()


def normal(tree):
    return '\n'.join(filter(None, Normalizer().visit(tree).encode('ascii', 'backslashreplace').decode().split('\n')))


def is_valid(text):
    try:
        return len(text) < 20000 and '\n\n' not in text and text[0] != '\n' != text[-1] and compile(text, 'program', 'exec', dont_inherit=True)
    except (SyntaxError, ValueError, OverflowError, RecursionError, MemoryError, SystemError):
        return False


def indent(text, spaces=4):
    return ' ' * spaces + text.replace('\n', '\n' + ' ' * spaces)


def dedent(text):
    return re.sub('(?m)^' + re.match(' *', text)[0], '', text)


def split(text):
    result, is_decorated = [], False
    for line in filter(None, text.split('\n')):
        if result and (is_decorated or (line[0] != '@' and CONTINUATION.match(line))):
            result[-1] += '\n' + line
        else:
            result.append(line)
        is_decorated = line[0] == '@'
    return result


def lift(text):
    """A failure does not end the program."""
    return '\n'.join(part if re.match(r'(async )?def \w+\([\w, *]*\):|lazy |from __future__|global ', part) else f'try:\n{indent(part, 1)}\nexcept BaseException as _e:\n T(_e)' for part in split(text)) + '\n' if text else ''


Statement = collections.namedtuple('Statement', 'node first last column context block scopes')
Expression = collections.namedtuple('Expression', 'node statement context parent')


class Program:
    def __init__(self, text, types=None):
        self.text, self.types = text, types or {}

    @functools.cached_property
    def parts(self):
        return split(self.text)

    @functools.cached_property
    def lines(self):
        return self.text.split('\n')

    @functools.cached_property
    def last_name(self):
        return max((int(name[1:]) for name in VARIABLE.findall(self.text)), default=0)

    def __getattr__(self, name):
        self.statements, self.expressions, self.uses = [], [], collections.defaultdict(list)
        self.visit_block(ast.parse(self.text).body, 0, ())
        return vars(self)[name]

    def visit_block(self, block, context, scopes):
        for node in block:
            first = min([node.lineno] + [decorator.lineno for decorator in getattr(node, 'decorator_list', ())])
            self.statements.append(statement := Statement(node, first - 1, node.end_lineno, node.col_offset, context, block, scopes))
            self.visit(node, statement, context, scopes)

    def visit(self, node, statement, context, scopes):
        kind, inner, within = type(node), context, scopes
        if kind in FUNCTIONS or kind is ast.ClassDef:
            self.uses[node.name].append((scopes, 'store', statement))
            inner, within = CLASS if kind is ast.ClassDef else FUNCTION | ASYNC * (kind is ast.AsyncFunctionDef), scopes + (node,)
        elif kind in (ast.For, ast.While, ast.AsyncFor):
            inner |= LOOP
        elif kind in (ast.Global, ast.Nonlocal):
            for name in node.names:
                self.uses[name].append((scopes, 'declare', statement))
        elif kind is ast.Lambda or kind in COMPREHENSIONS:
            context |= INLINE
        elif kind in (ast.ExceptHandler, ast.MatchAs, ast.MatchStar, ast.MatchMapping, ast.alias):
            self.uses[getattr(node, 'rest' if kind is ast.MatchMapping else 'asname' if kind is ast.alias else 'name')].append((scopes, 'store', statement))
        for field in node._fields:
            value = getattr(node, field)
            if type(value) is list and value and isinstance(value[0], ast.stmt):
                self.visit_block(value, inner if field == 'body' else context, within)
                continue
            for child in value if type(value) is list else (value,):
                if type(child) is ast.Name:
                    self.uses[child.id].append((scopes, 'load' if type(child.ctx) is ast.Load or context & INLINE and kind is not ast.NamedExpr else 'store', statement))
                elif type(child) is ast.arg:
                    self.uses[child.arg].append((scopes, 'load', statement) if context & INLINE else (scopes + (statement.node,), 'parameter', statement))
                if isinstance(child, ast.expr) and kind not in (ast.JoinedStr, ast.TemplateStr, ast.MatchValue, ast.MatchMapping, ast.MatchClass) and field != 'format_spec':
                    self.expressions.append(Expression(child, statement, context, node))
                if isinstance(child, ast.AST) and child._fields and type(child) not in (ast.Name, ast.Constant):
                    self.visit(child, statement, context, scopes)

    def source(self, node):
        return self.lines[node.lineno - 1][node.col_offset:node.end_col_offset]

    def code(self, first, last=None):
        return dedent('\n'.join(self.lines[first.first:(last or first).last]))

    def substitute(self, *edits):
        lines = self.lines[:]
        for node, text in sorted(edits, key=lambda edit: -edit[0].col_offset):
            line = lines[node.lineno - 1]
            lines[node.lineno - 1] = line[:node.col_offset] + text + line[node.end_col_offset:]
        return '\n'.join(lines)

    def rewrite(self, first, last, text, column):
        return '\n'.join(self.lines[:first] + [indent(text, column)] * bool(text) + self.lines[last:])

    def values(self, test=lambda expression: True):
        return [e for e in self.expressions if type(getattr(e.node, 'ctx', None)) not in (ast.Store, ast.Del) and type(e.node) not in (ast.Starred, ast.Slice) and test(e)]

    def run_of_statements(self, test=lambda statement: True, longest=4):
        first = choice([statement for statement in self.statements if test(statement)])
        following = [statement for statement in self.statements if statement.block is first.block and statement.first >= first.first]
        return first, following[randrange(min(longest, len(following)))]

    def visible(self, statement):
        return [name for name, uses in self.uses.items() if name and any(how != 'load' and other.first < statement.first and statement.scopes[:len(scopes)] == scopes for scopes, how, other in uses)]


def declare(text):
    """A function that assigns to a variable that others use has to say so."""
    program, missing = Program(text), []
    for name, uses in program.uses.items():
        if not name or not VARIABLE.fullmatch(name) or all(use[0] == uses[0][0] for use in uses):
            continue
        common = uses[0][0]
        while any(scopes[:len(common)] != common for scopes, _, _ in uses):
            common = common[:-1]
        settled = {scopes for scopes, how, _ in uses if how in ('declare', 'parameter')}
        is_cell = common and type(common[-1]) in FUNCTIONS and any(scopes == common and how in ('store', 'parameter') for scopes, how, _ in uses) and not any(scopes == common and how == 'declare' for scopes, how, _ in uses)
        for scopes in {scopes for scopes, how, _ in uses if how == 'store' and scopes != common and scopes not in settled}:
            start = scopes[-1].body[0]
            missing.append((min([start.lineno] + [decorator.lineno for decorator in getattr(start, 'decorator_list', ())]) - 1, ' ' * start.col_offset + ('nonlocal ' if is_cell else 'global ') + name))
    for line, declaration in sorted(missing, reverse=True):
        program.lines.insert(line, declaration)
    return '\n'.join(program.lines)


def with_imports(text, imports):
    return ''.join(line + '\n' for line in dict.fromkeys(imports) if line not in text.split('\n')) + text


class Mutation:
    """The methods return new text, in which explore.py fills the holes."""

    def __init__(self, program, donor, role):
        self.program, self.donor, self.role = program, donor, role
        self.names, self.holes = program.last_name, {}

    def fresh(self):
        self.names += 1
        return f'v{self.names}'

    def hole(self, form, kind, context, depth, near=''):
        self.holes[number := len(self.holes) + 1] = form, kind, context & (FUNCTION | CLASS | INLINE), depth, tuple(set(VARIABLE.findall(near)))
        return number

    def statements(self, context, kind='any', depth=1, near=''):
        return f'\xab{self.hole("block", kind, context, depth, near)}\xbb'

    def expression(self, context, kind='any'):
        return f'\u2039{self.hole("expression", kind, context | INLINE, 2)}\u203a'

    def replacement(self, text, kind, context, near=''):
        return f'\u27e8{self.hole("replace", kind, context, 1, near)}:{text}\u27e9'

    def place(self):
        """Line, column and context for new statements."""
        statements = self.program.statements
        if not statements or chance(.1 if self.role in ('jit', 'twin') else .35):
            return len(self.program.lines), 0, 0
        inner = self.role in ('jit', 'twin') and chance(.8) and [statement for statement in statements if statement.context & FUNCTION]
        statement = choice(inner or statements)
        is_final = type(statement.node) in (ast.Return, ast.Raise, ast.Break, ast.Continue)
        return statement.first if is_final or (chance(.3) and type(statement.node) not in (ast.Global, ast.Nonlocal)) else statement.last, statement.column, statement.context

    def explore(self):
        lines = self.program.lines[:]
        for line, column, context in sorted({self.place() for _ in range(choice((1, 1, 2, 3)))}, reverse=True):
            lines.insert(line, ' ' * column + self.statements(context, depth=+bool(column), near=' '.join(lines[max(0, line - 2):line + 1])))
        return '\n'.join(filter(None, lines))

    def replace(self, kind):
        program = self.program
        candidates = program.values(lambda e: type(e.parent) is not ast.Expr and not (type(e.parent) is ast.Call and e.parent.func is e.node and chance(.9)))
        chosen = {expression.node.lineno: expression for expression in random.choices(candidates, k=choice((1, 1, 2, 3)))}
        return program.substitute(*((e.node, self.replacement(program.source(e.node), kind, e.context, program.lines[e.node.lineno - 1])) for e in chosen.values()))

    def input(self): return self.replace('input')
    def disguise(self): return self.replace('disguise')
    def operate(self): return self.replace('operate')

    def loose_input(self):
        expression = choice(self.program.values())
        return self.program.substitute((expression.node, choice(self.program.visible(expression.statement))))

    def touch(self):
        is_variable = lambda e: type(e.node) is ast.Name and e.node.id[0] == 'v'
        test, share = choice(((lambda e: type(e.node) is not ast.Name or is_variable(e), 0), (lambda e: type(e.parent) in (ast.Assign, ast.For, ast.Return, ast.AugAssign), .7), (is_variable, .3),
                              (lambda e: type(e.parent) in (ast.Call, ast.keyword) and (is_variable(e) or type(e.node) in (ast.List, ast.Dict, ast.Constant)) and self.program.source(e.parent)[:2] not in ('K(', 'M(', 'V('), .5)))
        nodes, period = [e.node for e in self.program.values(test)], choice((1, 1, 1, 2, 7, 41, 71, 211))
        helpers = choice(('KKM', 'KKM', 'V', 'KMV'))
        nodes = [node for node in nodes if chance(share)] or [choice(nodes)]
        inner = {child for node in nodes for child in ast.walk(node) if child is not node}
        return self.program.substitute(*((node, f'{choice(helpers)}(({self.program.source(node)}), {randrange(999)}, {period})') for node in nodes if node not in inner))

    def surprise(self):
        program = self.program
        loop = choice([statement for statement in program.statements if type(node := statement.node) is ast.For and program.source(node.iter) == 'R'])
        counter, inside = program.source(loop.node.target), program.values(lambda e: loop.first < e.statement.first < loop.last and type(e.parent) is ast.Call and e.parent.func is not e.node)
        if inside and chance(.6):
            node = choice(inside).node
            return program.substitute((node, self.replacement(program.source(node), counter, INLINE)))
        return program.rewrite(loop.first + 1, loop.first + 1, f'if {counter} == {randrange(25, 89)}:\n    {self.statements(loop.context, "surprise", near=program.code(loop))}', loop.column + 4)

    def operation(self):
        program = self.program
        node, statement, context, parent = choice(program.expressions)
        source, topic = program.source, choice(re.findall(r'(?m)^(?:import|from) _?(\w+)', program.text) + [''])
        match node:
            case ast.Constant(bool() | None): text = choice(('True', 'False', 'None', '0', '1', '...', 'NotImplemented'))
            case ast.Constant(int(value)): text = literal(choice((an_int(), value + choice((-1, 1)), -value, value * 2, value + .0 if value < 1e99 else 0, value << 32)))
            case ast.Constant(float()): text = f'({choice(FLOATS)})'
            case ast.Constant(str(value) | bytes(value)): text = ascii(havoc(value, 'syntax' if self.role == 'syntax' else topic) if chance(.85) else a_str(topic) if type(value) is str else some_bytes(topic))
            case ast.BinOp(left, _, right): text = f'(({source(left)}) {choice(BINARY)} ({source(right)}))' if chance(.7) else f'(({source(right)}) {OPERATORS[type(node.op).__name__]} ({source(left)}))'
            case ast.Compare(left, _, [right, *_]): text = f'(({source(left)}) {choice(COMPARE)} ({source(right)}))'
            case ast.BoolOp(_, values): text = '(%s)' % choice((' and ', ' or ')).join(f'({source(value)})' for value in values)
            case ast.UnaryOp(_, operand): text = f'({choice(("-", "+", "~", "not "))}({source(operand)}))'
            case ast.Attribute(value): text = f'({source(value)}).{choice(NAMES + re.findall(r"\.([A-Za-z_]\w*)", program.text))}'
            case ast.Subscript(value): text = f'({source(value)})[{choice(("0", "-1", ":", "::-1", "1:", ":-1", "::2", "1:-1", str(an_int()), self.expression(context)))}]'
            case ast.Call(function, arguments, keywords):
                items = [source(item) for item in arguments + keywords]
                i = randrange(len(items) + 1)
                items[i:i + chance(.6)] = choice(([], [self.expression(context)], items[i:i + 1] * 2, [f'*[{item}]' for item in items[i:i + 1]], [f'{choice("abx")}={item}' for item in items[i:i + 1]], [f'**dict({item})' for item in items[i:i + 1]]))
                text = choice(('(%s)(%s)',) * 6 + ('A(%s, %s)',)) % (source(function), ', '.join(items))
            case ast.List(items) | ast.Tuple(items) | ast.Set(items):
                items = [source(item) for item in items]
                i = randrange(len(items) + 1)
                items[i:i + chance(.5)] = choice(([], [self.expression(context)], items[i:i + 1] * 2, items * choice((1, 5)), ['*' + self.expression(context, 'iterable')]))
                text = ('[%s]' if type(node) is ast.List else '(%s)' if type(node) is ast.Tuple else '{%s}') if chance(.8) else choice(('[%s]', '(%s)', '{%s}', 'iter([%s])'))
                text %= ''.join(item + ', ' for item in items)
            case ast.ListComp() | ast.SetComp() | ast.GeneratorExp(): text = choice(('[%s]', '(%s)', '{%s}', 'list((%s))', 'tuple((%s))', 'any((%s))', 'sum((%s))')) % source(node)[1:-1]
            case ast.IfExp(test, body, otherwise): text = f'(({source(otherwise)}) if ({source(test)}) else ({source(body)}))'
            case ast.Yield(value) | ast.YieldFrom(value) | ast.Await(value) if value: text = f'({choice(("yield", "yield from", "await"))} {source(value)})'
            case _: return self.reshape()
        return program.substitute((node, text))

    def reshape(self):
        program = self.program
        statement = choice([statement for statement in program.statements if type(statement.node) in (*FUNCTIONS, ast.ClassDef, ast.Assign, ast.AugAssign, ast.Expr, ast.Return)])
        node, value = statement.node, lambda kind='any': self.expression(statement.context, kind)
        line = node.lineno - 1
        head = program.lines[line].lstrip()
        match node:
            case ast.ClassDef():
                opened = head[:-2] + ', ' * (head[-3] != '(') if head[-2] == ')' else head[:-1] + '('
                head = choice((lambda: f'{opened}{value("type")}):', lambda: f'{opened}metaclass={value("metaclass")}):', lambda: f'{head}\n    __slots__ = {tuple(random.sample(NAMES, randrange(4)))!r}', lambda: f'@{value("callable")}\n{head}',
                               lambda: f'class {node.name}({value("type")}):', lambda: f'{head}\n    def __del__(s):\n        L(0)\n        {self.statements(FUNCTION)}', lambda: f'{head}\n    {choice(NAMES)} = {value()}'))()
            case ast.FunctionDef() | ast.AsyncFunctionDef():
                opened = head[:-2] + ', ' * (head[-3] != '(')
                head = choice((lambda: f'{opened}{self.fresh()}={value()}):', lambda: f'{opened}*{self.fresh()}):', lambda: f'{opened}**{self.fresh()}):', lambda: f'{opened}*, {self.fresh()}={value()}):', lambda: f'{opened}/):',
                               lambda: head[6:] if head[0] == 'a' else 'async ' + head, lambda: f'@{choice(("staticmethod", "classmethod", "property", value("callable")))}\n{head}'))()
            case ast.Assign([target, *_], source): head = choice((f'%s {choice(BINARY)}= %s', f'{self.fresh()} = %s = %s', f'%s, {self.fresh()} = %s', '*%s, = %s', '%s: int = %s', 'for %s in [%s]:\n    pass')) % (program.source(target), program.source(source))
            case ast.AugAssign(target, _, source): head = f'{program.source(target)} {choice(BINARY + [""])}= {program.source(source)}'
            case ast.Expr(source): head = f'{self.fresh()} = {head}'
            case ast.Return(): head = f'{choice(("return", "yield", "raise"))} ({head[7:] or 0}, {value()})[{choice(("0", "1", ":", ":"))}]'
        return program.rewrite(line, line + 1, head, statement.column)

    def wrap(self):
        program = self.program
        first, last = program.run_of_statements(lambda statement: type(statement.node) not in (ast.Global, ast.Nonlocal, ast.Import, ast.ImportFrom))
        name, other, context = self.fresh(), self.fresh(), first.context
        template = choice((
            'try:\n%s\nfinally:\n    $b', 'try:\n%s\nexcept Exception as $v:\n    $b', 'try:\n%s\nexcept* Exception as $v:\n    $b', 'try:\n    raise $error\nexcept BaseException as $v:\n%s', 'try:\n    $b\nfinally:\n%s', 'with $manager as $v:\n%s',
            'try:\n    $b\nexcept Exception:\n    pass\nelse:\n%s', 'for $v in range(3):\n%s', 'for $v in $iterable:\n%s', 'while True:\n%s\n    if N(2):\n        break', 'if $any:\n%s\nelse:\n    $b', 'if N(3):\n    $b\nelse:\n%s', 'class $v:\n%s',
            'match $any:\n    case $v:\n%S', 'def $v():\n%s\n$w = $v()', 'def $v():\n%s\n    return $any\n$w = A($v)', 'def $v():\n    yield\n%s\n    yield $any\n$w = $v()\nnext($w)\nL(next($w))', 'async def $v():\n    await Y(1)\n%s\n$w = AW($v())',
            'def $v():\n    try:\n        yield\n    finally:\n%S\n$w = $v()\nnext($w)\ndel $w', 'class $v:\n    def __del__(s):\n%S\n$v()', 'def $v(x, y, z):\n    sys.settrace(None)\n%s\nimport sys\nsys.settrace($v)\nP()', 'exec(%r)', 'C(%h)'))
        code = program.code(first, last)
        parts = {'$v': lambda: name, '$w': lambda: other, '$b': lambda: self.statements(context, near=code), '%s': lambda: indent(code), '%S': lambda: indent(code, 8), '%r': lambda: ascii(code), '%h': lambda: ascii(havoc(code, 'syntax'))}
        return program.rewrite(first.last if '%h' in template else first.first, first.last if '%h' in template else last.last, re.sub(r'[$%]\w+', lambda m: parts.get(m[0], lambda: self.expression(context, m[0][1:]))(), template), first.column)

    def jump(self):
        line, column, context = self.place()
        ways = ['raise $error'] + ['return $any', 'return $any', 'yield $any', 'yield from $iterable'] * bool(context & FUNCTION) + ['break', 'continue'] * bool(context & LOOP) + ['await $awaitable'] * 2 * bool(context & ASYNC)
        text = choice((f'if N({choice((1, 2, 3, 50))}):\n    ', 'if $any:\n    ', '')) + choice(ways)
        return self.program.rewrite(line, line, re.sub(r'\$(\w+)', lambda m: self.expression(context, m[1]), text), column)

    def hoist(self):
        program = self.program
        node, statement, context, _ = choice(program.values(lambda e: type(e.node) is not ast.Name and type(e.parent) not in (ast.Expr, ast.Assign)))
        if context & INLINE or chance(.2) or node.lineno - 1 != statement.first:
            return program.substitute((node, f'({self.fresh()} := {program.source(node)})'))
        return Program(program.substitute((node, name := self.fresh()))).rewrite(statement.first, statement.first, f'{name} = {program.source(node)}', statement.column)

    def inline(self):
        return choice(list(inlinings(self.program)))

    def shuffle(self):
        program = self.program
        first, last = program.run_of_statements(longest=2)
        if chance(.4):
            return program.rewrite(first.first, last.last, 'pass' * bool(first.column), first.column)
        line, column, _ = self.place()
        if chance(.5) or first.first <= line <= last.last:
            return program.rewrite(line, line, program.code(first, last), column)
        blank = Program(program.rewrite(first.first, last.last, '\n'.join(['pass'] * (last.last - first.first)), first.column))
        return re.sub(r'(?m)(^ *pass\n)\1+', r'\1', blank.rewrite(line, line, program.code(first, last), column))

    def repeat(self):
        """Copies statements into a function that is called often enough to be optimized."""
        parts = self.program.parts
        end = len(parts) - (randrange(len(parts)) if chance(.4) else 0)
        start = max(0, end - randrange(1, 10))
        chosen = [part for part in parts[start:end] if ' in R:' not in part and not re.match('import |from |lazy |global ', part) and (chance(.15) or not re.match('def |class |async |@', part))]
        before = set(VARIABLE.findall('\n'.join(part for part in parts[:end] if part not in chosen or part in parts[:start])))
        used = dict.fromkeys(VARIABLE.findall('\n'.join(chosen)))
        passed = [name for name in used if name in before and chance(.2 if self.program.types.get(name) in ('type', 'function') else .7)][:6]
        renamed = {name: self.fresh() for name in used if name in passed or name not in before}
        guarded = [f'try:\n{indent(part)}\nexcept Exception as e:\n    E(e)' if chance(.12) else part for part in chosen]
        body = VARIABLE.sub(lambda m: renamed.get(m[0], m[0]), '\n'.join(guarded + [self.statements(FUNCTION)] * chance(.5)))
        body = re.sub(r'(?m)^ *global v\d+\n', '', body)
        if chance(.6):
            body = re.sub(r'(?m)^( *)L\((.*)\)$', lambda m: f'{m[1]}{renamed.setdefault(m[0], self.fresh())} = ({m[2]})', body)
        result = '(%s)' % ''.join(name + ', ' for name in random.sample(list(renamed.values()), min(len(renamed), randrange(5))))
        name, counter, inner, instance = self.fresh(), self.fresh(), self.fresh(), self.fresh()
        parameters = ', '.join([inner] + [renamed[name] for name in passed])
        arguments = ', '.join([counter] + [self.replacement(name, counter, INLINE) if chance(.35) else name for name in passed])
        if chance(.15):
            body = f'for {self.fresh()} in range({randrange(1, 5)}):\n{indent(body)}'
        definition, call = random.choices((
            (f'def {name}({parameters}):\n%s\n    return {result}', f'{name}({arguments})'), (f'def {name}({parameters}):\n%s\n    return {result}', f'A({name}, {arguments})'),
            (f'def {name}({parameters}):\n%s\n    yield {result}', f'{choice(("list", "next", "tuple", "any"))}({name}({arguments}))'), (f'async def {name}({parameters}):\n%s\n    return {result}', f'AW({name}({arguments}))'),
            (f'class {name}:\n    def a(s, {parameters}):\n%S\n        return {result}\n{instance} = {name}()', f'{instance}.a({arguments})'), (f'class {name}:\n    def __init__(s, {parameters}):\n%S\n        s.a = {result}', f'{name}({arguments}).a'),
            (f'def {name}({parameters}):\n    for {inner} in R:\n%S\n    return {result}', ''), ('', result)), (6, 6, 2, 1, 2, 1, 2, 1))[0]
        surprise = f'    if {counter} == {randrange(25, 89)}:\n        {self.statements(0, "surprise", near=" ".join(used))}\n' * chance(.4)
        setup = '' if definition else indent(''.join(f'{renamed[name]} = {name}\n' for name in passed) + body, 8) + '\n'
        loop = f'for {counter} in R:\n{surprise}    try:\n{setup}        L({call})\n    except Exception as e:\n        E(e)' if call else f'{counter} = 0\nL({name}({arguments}))'
        kept = parts[:end] if chance(.5) or end < len(parts) else [part for part in parts if part not in chosen or part in parts[:start]]
        return '\n'.join(filter(None, kept + [re.sub('%[sS]', lambda m: indent(body or 'pass', 4 if m[0] == '%s' else 8), definition), loop] + parts[end:]))

    def splice(self, everything=False):
        program, donor = self.program, self.donor()
        parts = [part for part in donor.parts if not re.match(r'import [\w.]+$|from ', part)]
        root = len(parts) - 1 - (0 if everything else min(len(parts) - 1, int(random.expovariate(.3))) if chance(.5) else randrange(len(parts)))
        line, column, context = self.place()
        known = set(VARIABLE.findall('\n'.join(program.lines[:line])))
        mentions = [set(VARIABLE.findall(part)) for part in parts[:root + 1]]
        renamed = {name: choice(similar) for name in set().union(*mentions) if chance(.15) and (similar := [other for other in known if chance(.1) or program.types.get(other, 0) == donor.types.get(name)])}
        chosen, needed = [parts[root]], mentions[root] - renamed.keys()
        for i in reversed(range(root)):
            defined = mentions[i].difference(*mentions[:i])
            if defined & needed or (not defined & renamed.keys() and (everything or (mentions[i] & needed and chance(.5)))):
                chosen.insert(0, parts[i])
                needed |= mentions[i] - renamed.keys()
        chosen = [VARIABLE.sub(lambda m: renamed.get(m[0]) or renamed.setdefault(m[0], self.fresh()), part) for part in chosen]
        outside = randrange(len(chosen)) if column else 0
        start = max(statement.first for statement in program.statements if not statement.column and statement.first <= line - 1) if column else line
        text = Program(program.rewrite(line, line, '\n'.join(chosen[outside:]), column)).rewrite(start, start, '\n'.join(chosen[:outside]), 0)
        return with_imports(text, [part for part in donor.parts if part not in parts and not part.startswith('from __future__')])

    def combine(self):
        return self.splice(True)

    def request(self, text, topics):
        text = re.sub('[\xab\u2039](\\d+)[\xbb\u203a]', r'X(\1)', re.sub('\u27e8(\\d+):', r'X(\1, (', text).replace('\u27e9', '))'))
        return ascii((random.getrandbits(40), self.names, choice((6, 12, 25, 40)), self.role, topics, self.holes)) + '\n' + lift(text)

    def assemble(self, text, log, has_crashed):
        lines, defaults, imports, trying = collections.defaultdict(list), {}, [], []
        for entry in filter(None, log.split('\n')):
            match ast.literal_eval(entry):
                case 'new', number, default: defaults[number] = default
                case 'import', name: imports.append(name)
                case 'trying', number, code: trying.append((number, code))
                case 'rejected',: trying.pop()
                case where, number, code: trying.pop(), lines[number if where == 'line' else -number].append(code)
        for number, code in reversed(trying) if has_crashed else ():
            lines[number].append(code)
        if not lines:
            return None
        before = lambda m: ''.join(indent(code, len(m[1])) + '\n' for number in re.findall('\u27e8(\\d+):', m[0]) for code in lines[-int(number)]) + m[0]
        text = re.sub('\u27e8(\\d+):(.*?)\u27e9', lambda m: ''.join(lines[int(m[1])][-1:] or '\xa7').replace('\xa7', m[2] if m[2].isidentifier() else f'({m[2]})'), re.sub('(?m)^( *).*\u27e8.*$', before, text))
        while not text.isascii():
            text = re.sub('(?ms)^ *\u27e6(\\d+)\n(.*?)^ *\u27e7\n', lambda m: m[2] if lines[int(m[1])] or chance(.03) else '', text)
            text = re.sub('(?m)^( *)\xab(\\d+)\xbb$', lambda m: indent('\n'.join(lines[int(m[2])]) or 'pass', len(m[1])), text)
            text = re.sub('\u2039(\\d+)\u203a', lambda m: ''.join(lines[int(m[1])][-1:]) or 'None', text)
        text = re.sub(r'(?m)^( *)(?!.*:$)(\S.*\n)\1pass(\n|\Z)', r'\1\2', text).rstrip()
        return with_imports(text, ['import ' + name for name in imports if name + '.' in text])


MUTATORS = dict(explore=8, input=3, loose_input=2, operate=2, disguise=2, operation=4, splice=3, combine=.7, reshape=1, wrap=1.5, jump=1, hoist=1, inline=1.5, shuffle=1, repeat=.3)
MUTATORS = dict(core=MUTATORS, script=MUTATORS, library=MUTATORS | dict(operation=8, disguise=3, wrap=.3, jump=.2, reshape=.3, repeat=.1), jit=MUTATORS | dict(surprise=4, repeat=.7, inline=2.5, jump=1.5), twin=MUTATORS | dict(touch=12, surprise=3, repeat=1), syntax=dict(explore=3, operation=10, wrap=1, splice=1))


def inlinings(program):
    for statement in program.statements:
        if type(node := statement.node) is ast.Assign and type(target := node.targets[0]) is ast.Name and len(program.uses[target.id]) == 2 and len(node.targets) == 1:
            for use in program.values(lambda e: type(e.node) is ast.Name and e.node.id == target.id and e.statement is not statement):
                yield Program(program.substitute((use.node, f'({program.source(node.value)})'))).rewrite(statement.first, statement.last, 'pass' * (len(statement.block) == 1), statement.column)


def simplifications(program, is_thorough):
    """Smaller programs, for the end of the program first."""
    for statement in reversed(program.statements):
        node, rewrite = statement.node, lambda text: program.rewrite(statement.first, statement.last, text, statement.column)
        if statement.column and (len(statement.block) > 1 or type(node) is not ast.Pass):
            yield statement.first, rewrite('pass' * (len(statement.block) == 1))
        blocks = [getattr(part, field, None) for part in [node, *getattr(node, 'handlers', ()), *getattr(node, 'cases', ())] for field in ('body', 'orelse', 'finalbody')]
        for block in filter(None, blocks if type(node) not in FUNCTIONS or is_thorough else ()):
            inner = [other for other in program.statements if other.block is block]
            yield statement.first, rewrite(program.code(inner[0], inner[-1]))
            if block is not blocks[0] and program.lines[inner[0].first - 1].endswith(':'):
                yield statement.first, program.rewrite(inner[0].first - 1, inner[-1].last, '', 0)
        if statement.first < node.lineno - 1:
            yield statement.first, program.rewrite(statement.first, statement.first + 1, '', 0)
        if is_thorough and type(node) is ast.ClassDef and node.bases + node.keywords:
            yield statement.first, program.rewrite(node.lineno - 1, node.lineno, f'class {node.name}:', statement.column)


def shortenings(program, is_thorough):
    for node, statement, _, parent in reversed(program.values()):
        source, texts = program.source, []
        match node:
            case ast.Constant(str(value) | bytes(value)) if len(value) > (0 if is_thorough else 60):
                sizes = [len(value) >> shift for shift in range(1, 12 if is_thorough else 3) if len(value) >> shift]
                texts = [ascii(value[:i] + value[i + size:]) for size in sizes or [1] for i in range(0, len(value), size)]
            case ast.Call(function, arguments, keywords) if is_thorough or len(source(node)) > 100:
                items = [source(item) for item in arguments + keywords]
                texts = [f'({source(function)})({", ".join(items[:i] + items[i + 1:])})' for i in range(len(items))]
            case ast.List(items) | ast.Tuple(items) | ast.Set(items) if is_thorough or len(source(node)) > 100:
                form, items = {ast.List: '[%s]', ast.Tuple: '(%s)', ast.Set: '{%s}'}[type(node)], [source(item) + ', ' for item in items]
                texts = [form % ''.join(items[:i] + items[i + size:]) for size in {len(items) // 2 or 1, len(items) // 4 or 1, 1 if is_thorough else len(items) // 8 or 1} for i in range(0, len(items), size)]
            case ast.Dict(keys, values) if is_thorough or len(source(node)) > 100:
                items = [(source(key) + ': ' if key else '**') + source(value) for key, value in zip(keys, values)]
                texts = ['{%s}' % ', '.join(items[:i] + items[i + size:]) for size in {len(items) // 2 or 1, 1 if is_thorough else len(items) // 4 or 1} for i in range(0, len(items), size)]
        if is_thorough and type(node) not in (ast.Constant, ast.Name):
            texts += ['0'] + [f'({source(e.node)})' for e in program.values(lambda e: e.parent is node)]
        for text in texts:
            yield statement.first, program.substitute((node, text))


def reduce(text, holds, is_thorough=False, budget=250):
    tried = set()

    def attempt(candidate):
        nonlocal text, budget
        if budget > 0 and candidate and candidate not in tried and is_valid(candidate):
            tried.add(candidate)
            budget -= 1
            if holds(candidate):
                text = candidate
                return True

    for _ in range(6 if is_thorough else 1):
        start = text
        for size in 16, 4, 1, 1:
            parts = split(text)
            for i in reversed(range(0, len(parts), size)) if len(parts) > size else ():
                if attempt('\n'.join(parts[:i] + parts[i + size:])):
                    del parts[i:i + size]
        for step in simplifications, shortenings:
            line = len(text)
            while budget > 0 and (line := next((first for first, candidate in step(Program(text), is_thorough) if first <= line and attempt(candidate)), None)) is not None:
                pass
        if is_thorough:
            while any(map(attempt, inlinings(Program(text)))):
                pass
            attempt(normal(ast.parse(text)))
        if text == start:
            break
    names = {}
    attempt(VARIABLE.sub(lambda m: names.setdefault(m[0], f'v{len(names) + 1}'), text))
    return text
