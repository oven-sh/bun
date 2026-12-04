# seeds.py LIB/TEST: takes the constants, the calls and the first programs from the tests of the reference implementation.
import ast, collections, copy, functools, glob, json, marshal, os, re, sys, zlib
sys.dont_write_bytecode = True
from fuzz import *

ROOT = sys.argv[1]
ALIASES = dict(datetimetester='datetime zoneinfo', string_tests='str bytes bytearray', pickletester='pickle', list_tests='list', seq_tests='list tuple', mapping_tests='dict', long='int', unicode='str', xml_etree='xml elementtree', xml_etree_c='elementtree',
               bytes='bytes bytearray', capi='testcapi testlimitedcapi testinternalcapi', buffer='testbuffer memoryview', clinic='testclinic', context='contextvars', deque='collections', ordered_dict='collections', defaultdict='collections',
               memoryio='io', zstd='zstd compression', hashlib='hashlib blake2 sha1 sha2 sha3 md5', codeccallbacks='codecs', multibytecodec='multibytecodec codecs', re_tests='re', strptime='time strptime', strftime='time', os='os posix', ucn='unicodedata',
               format='format str', strtod='float', float='float format', builtin='', math_integer='math', set='set frozenset', dbm_gnu='gdbm', dbm_ndbm='dbm', types='types format', fstring='fstring format')
SLOW = 'asyncio/test_(ev|sub|sock|ssl|send|unix|win|sel|proac|str|serv|pro|run|tools|buf)|concurrent|multiproc|subproc|thread|signal|socket|ssl|http|url|ftp|imap|pop|smtp|xmlrpc|idle|tk|turtle|curses|pyrepl|ctypes|regrtest|free_thr|interp|embed|gdb|tools|peg|' \
    'cext|cppext|venv|ensurepip|pdb|remote|profiling|wsgi|email|logging|tarfile|zipfile|argparse|optparse|doctest|unittest|pydoc|importlib|test_import|mailbox|pathlib|shutil|crashers|leakers|data/|dtrace|perf|external|winapi|winreg|android|apple|launcher|generated'
COMPARISONS = dict(assertEqual=ast.Eq, assertNotEqual=ast.NotEq, assertIn=ast.In, assertNotIn=ast.NotIn, assertLess=ast.Lt, assertGreater=ast.Gt)


@functools.cache
def parse(path):
    with open(path, 'rb') as file:
        tree = ast.parse(file.read())
    definitions = collections.defaultdict(list)
    for node in tree.body:
        match node:
            case ast.Assign([ast.Name(name)], ast.Call(ast.Attribute(attr='import_module' | 'import_fresh_module') | ast.Name('import_module' | 'import_fresh_module'), [ast.Constant(module), *_])):
                node = ast.Import([ast.alias(module, name if name != module else None)])
        if type(node) in (ast.Import, ast.ImportFrom):
            for alias in node.names if not getattr(node, 'level', 0) else ():
                definitions[alias.asname or alias.name.split('.')[0]].append(copy.replace(node, names=[alias]))
        elif not (type(node) is ast.If and '__main__' in ast.dump(node.test)):
            for name in bound_by(node):
                definitions[name].append(node)
    return tree, definitions


def bound_by(node):
    if type(node) in (*FUNCTIONS, ast.ClassDef):
        return {node.name}
    own = {node.id} if type(node) is ast.Name and type(node.ctx) is not ast.Load else {node.asname or node.name.split('.')[0]} if type(node) is ast.alias else {getattr(node, 'name', None), getattr(node, 'rest', None)} - {None}
    return {name for name in own if type(name) is str}.union(*(bound_by(child) for child in ast.iter_child_nodes(node) if type(child) not in (ast.Lambda, *COMPREHENSIONS)))


def names_in(*nodes):
    return {child.id for node in nodes for child in ast.walk(node) if type(child) is ast.Name}


def harvest(paths):
    calls, pools = collections.defaultdict(set), collections.defaultdict(set)
    for path in paths:
        stem = re.sub(r'^test_|\.py$', '', os.path.relpath(path, ROOT).split('/')[0])
        topics = ALIASES.get(stem, stem).split()
        for node in ast.walk(parse(path)[0]):
            if type(node) is ast.Constant and type(node.value) in (str, bytes):
                examples = [re.sub(r'(?m)^ *(>>>|\.\.\.) ?', '', text) for text in re.findall(r'(?m)^ *>>> .*\n(?: *\.\.\..*\n)*', node.value)] if type(node.value) is str else []
                for value in filter(lambda value: 0 < len(value) < 400, examples or [node.value]):
                    for topic in topics + [''] * (zlib.crc32(ascii(value).encode()) % 8 == 0):
                        pools[type(value).__name__[0] + topic].add(ascii(value))
            elif type(node) is ast.Call:
                function, arguments = node.func, node.args
                name = getattr(function, 'attr', getattr(function, 'id', ''))
                if name in ('assertRaises', 'assertRaisesRegex') and arguments[(skip := 1 + name.endswith('x')):]:
                    name, arguments = getattr(arguments[skip], 'attr', getattr(arguments[skip], 'id', '')), arguments[skip + 1:]
                elif name.startswith('check') and len(arguments) > 2 and type(arguments[2]) is ast.Constant:
                    name, arguments = str(arguments[2].value), arguments[3:]
                if name and not name.startswith('assert') and all(type(argument) is not ast.Starred for argument in arguments) and all(keyword.arg for keyword in node.keywords):
                    parts = [('', argument) for argument in arguments] + [(keyword.arg + '=', keyword.value) for keyword in node.keywords]
                    line = ''.join(f'\0{key}\1{constant(value)}' for key, value in parts)
                    for key in [name] + [f'{topic}.{name}' for topic in topics]:
                        calls[key].add(line)
    for path in glob.glob(ROOT + '/decimaltestdata/*.decTest'):
        pools['sdecimal'].update(ascii(word.strip('\'"')) for line in open(path) if '->' in line and not zlib.crc32(line.encode()) % 9 for word in line.split('->')[0].split()[2:])
    with open(WORK + '/harvest.marshal', 'wb') as file:
        marshal.dump(tuple({key: ''.join(line + '\n' for line in sorted(lines, key=hash)[:limit]) for key, lines in table.items()} for table, limit in ((calls, 500), (pools, 20000))), file)


def constant(node):
    try:
        ast.literal_eval(node)
        return text if len(text := normal(node)) < 200 else '?'
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        return '?'


def members(path, node):
    """What a class and its bases define, with the files they are in."""
    result, definitions = {}, parse(path)[1]
    for base in reversed(node.bases):
        name, place = getattr(base, 'attr', getattr(base, 'id', '')), path
        for origin in definitions.get(getattr(getattr(base, 'value', base), 'id', ''), ()):
            if type(origin) is ast.ImportFrom and origin.module.startswith('test'):
                place = f'{ROOT}/{"/".join(origin.module.split(".")[1:] + [origin.names[0].name] * (type(base) is ast.Attribute))}.py'
        for definition in parse(place)[1].get(name, ()) if os.path.exists(place) else ():
            if type(definition) is ast.ClassDef and definition is not node:
                result |= members(place, definition)
    return result | {name: (path, member) for member in node.body for name in bound_by(member)}


class Rewriter(ast.NodeTransformer):
    def visit_Call(self, node):
        self.generic_visit(node)
        match node:
            case ast.Call(ast.Attribute(ast.Name('self'), name), [a, b, *_]) if name in COMPARISONS:
                return ast.Call(ast.Name('L'), [a if type(b) is ast.Constant and 'Equal' in name else ast.Compare(a, [COMPARISONS[name]()], [b])], [])
            case ast.Call(ast.Attribute(ast.Name('self'), 'assertIs' | 'assertIsNot'), [a, b, *_]):
                return ast.Call(ast.Name('L'), [ast.Call(ast.Name('IS'), [a, b], [])], [])
            case ast.Call(ast.Attribute(ast.Name('self'), name), arguments) if re.match('assert(Raises|Warns|NotWarns)|subTest', name):
                rest = arguments[1 + name.endswith('Regex'):] if name[0] == 'a' else ()
                if not rest or type(rest[0]) is ast.Starred:
                    return ast.Call(ast.Name('W'), [], [])
                node = ast.Call(rest[0], rest[1:], node.keywords)
                node.raises = True
            case ast.Call(ast.Attribute(ast.Name('self'), name), arguments) if hasattr(unittest.TestCase, name) and re.match('assert|fail', name):
                return ast.Call(ast.Name('L'), arguments[:2], [])
        return node

    def visit_Expr(self, node):
        self.generic_visit(node)
        return ast.With([ast.withitem(ast.Call(ast.Name('W'), [], []))], [node], lineno=0) if hasattr(node.value, 'raises') else node


class Renamer(ast.NodeTransformer):
    def __init__(self, names):
        self.names, self.scope = names, None

    def generic_visit(self, node):
        saved = self.names, self.scope
        for field in ('id', 'name', 'rest') if type(node) is not ast.alias else ():
            if type(name := getattr(node, field, None)) is str:
                setattr(node, field, self.names.get(name, name))
        if type(node) in (ast.Global, ast.Nonlocal):
            return [(ast.Global if name in self.names else type(node))([self.names.get(name, name)]) for name in node.names]
        if type(node) in (*FUNCTIONS, ast.Lambda, ast.ClassDef):
            for field in {'decorator_list', 'bases', 'keywords', 'args', 'returns'} & {*node._fields}:
                for child in value if type(value := getattr(node, field)) is list else [value] * bool(value):
                    self.visit(child)
            body = node.body if type(node.body) is list else [node.body]
            declared = {name for child in body for part in ast.walk(child) if type(part) in (ast.Global, ast.Nonlocal) for name in part.names}
            hidden = set().union(*map(bound_by, body)) - declared | {child.arg for child in ast.walk(getattr(node, 'args', node)) if type(child) is ast.arg and type(node) is not ast.ClassDef}
            outer = self.scope or self.names
            self.names, self.scope = {k: v for k, v in outer.items() if k not in hidden}, outer if type(node) is ast.ClassDef else None
            holder = super().generic_visit(ast.Module(body, []))
            node.body = holder.body if type(node.body) is list else holder.body[0]
        else:
            super().generic_visit(node)
        self.names, self.scope = saved
        return node


def program_of(available, test):
    path, method = available[test]
    body = [node for name in ('setUp', test) for node in getattr(available.get(name, ('', None))[1], 'body', ()) if 'super' not in names_in(node) or type(node) is ast.ClassDef]
    body = [Rewriter().visit(copy.deepcopy(node)) for node in body]
    body = [node.body[0] if type(node) is ast.With and not node.lineno else node for node in body]
    if type(method) is ast.AsyncFunctionDef or not is_valid(re.sub('nonlocal', 'global', normal(ast.Module(body, [])))):
        body = [copy.replace(method, body=body, decorator_list=[]), ast.parse(('AW(%s(self))' if type(method) is ast.AsyncFunctionDef else '%s(self)') % test).body[0]]
    helpers, pending = {}, list(body)
    while pending:
        for node in ast.walk(pending.pop()):
            if type(node) is ast.Attribute and node.attr in available and node.attr not in helpers and getattr(node.value, 'id', '') in ('self', 'cls'):
                pending.append(helpers.setdefault(node.attr, Rewriter().visit(copy.deepcopy(available[node.attr][1]))))
    if 'self' in names_in(*body):
        body[:0] = [ast.ClassDef('Case', [ast.Name('TestCase')], [], [*helpers.values(), ast.Pass()], [], [], lineno=1), ast.parse('self = Case()').body[0]]
    needed, pending = {}, [(place, body) for place in {path, *(available[name][0] for name in helpers)}]
    while pending:
        place, nodes = pending.pop()
        for name in names_in(*nodes) - set().union(*map(bound_by, body)):
            for node in parse(place)[1].get(name, ()):
                if id(node) not in needed:
                    needed[id(node)] = node
                    pending.append((place, [node]))
    nodes = [Rewriter().visit(copy.deepcopy(node)) for node in sorted(needed.values(), key=lambda node: getattr(node, 'lineno', 0))] + body
    names = set().union(*(bound_by(node) for node in nodes if type(node) not in (ast.Import, ast.ImportFrom))) - {alias.asname or alias.name for node in nodes for alias in ast.walk(node) if type(alias) is ast.alias}
    text = normal(Renamer({name: f'v{i}' for i, name in enumerate(sorted(names), 1) if name[:2] != '__'}).visit(ast.Module(nodes, [])))
    return split(text), len(nodes) - len(body)


def slices(parts, first):
    mentions = [set(VARIABLE.findall(part)) for part in parts]
    for start in range(first, len(parts), 6):
        chosen, needed = parts[start:start + 6], set().union(*mentions[start:start + 6])
        for i in reversed(range(start)):
            if re.match('import |from ', parts[i]):
                chosen[:0] = [parts[i]] * bool(re.search(r'\b%s\b' % parts[i].split()[-1].split('.')[0].strip('*'), '\n'.join(chosen)))
            elif mentions[i].difference(*mentions[:i]) & needed or (mentions[i] & needed and parts[i][:2] != 'L(' and i >= start - 25):
                chosen.insert(0, parts[i])
                needed |= mentions[i]
        yield '\n'.join(chosen)


def write_seeds(path):
    tree, texts = parse(path)[0], set()
    for node in tree.body:
        for test in (available := members(path, node)) if type(node) is ast.ClassDef else ():
            if test.startswith('test') and type(available[test][1]) in FUNCTIONS:
                try:
                    texts.update(slices(*program_of(available, test)))
                except (RecursionError, ValueError, IndexError, SyntaxError):
                    pass
        if type(node) in (ast.Assign, ast.Expr) and type(text := getattr(node.value, 'value', None)) is str:
            nodes = [part for example in doctest.DocTestParser().get_examples(text) if is_valid(example.source) for part in ast.parse(example.source).body]
            nodes = [ast.Expr(ast.Call(ast.Name('L'), [part.value], [])) if type(part) is ast.Expr else part for part in nodes]
            names = set().union(*(bound_by(part) for part in nodes if type(part) not in (ast.Import, ast.ImportFrom)))
            texts.update(slices(split(normal(Renamer({name: f'v{i}' for i, name in enumerate(sorted(names), 1)}).visit(ast.Module(nodes, [])))), 0) if nodes else ())
    texts = [text for text in texts if len(text) < 7000 and is_valid(text) and not FORBIDDEN.search(text) and not re.search(r'\b(L|E|T|N|B|C|D|P|W|Y|A|R|X)\b *(=[^=]|$)', '\n'.join(re.findall('(?m)^(?:import|from) .*', text)), re.M)]
    modules = collections.Counter(name for text in texts for name in re.findall(r'(?m)^(?:import|from) ([\w.]+)', text))
    topics = [name for name, count in modules.items() if count > len(texts) / 20 and (name.split('.')[0] in sys.stdlib_module_names or name.startswith(('test', '_test'))) and importlib.util.find_spec(name)]
    for text in texts:
        save(f'{WORK}/seeds/{zlib.crc32(text.encode()):08x}{len(text):x}.py', f'#{json.dumps(dict(lane="useJIT=0" + STRESS + "100000", role="library", topics=sorted(topics) + ["test.support"] * ("test" in topics)))}\n{text}\n')
    return len(texts)


if __name__ == '__main__':
    import doctest, importlib.util, unittest
    paths = [path for path in glob.glob(ROOT + '/**/*.py', recursive=True) if not re.search('data/|bad|crashers|leakers', path)]
    harvest(paths)
    with multiprocessing.get_context('fork').Pool() as pool:
        print(sum(pool.imap_unordered(write_seeds, [path for path in paths if '/test_' in path and not re.search(SLOW, os.path.relpath(path, ROOT))] + [ROOT + '/datetimetester.py'])))
