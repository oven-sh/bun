"""What the bundler wants to know about Python modules. None of their code is run.

stub ROOT MODULE IS_MAIN: prints the JavaScript that stands for a module.
code ROOT MODULE...: prints the machine code of everything that the modules import.
"""
import ast
import dis
import json
import marshal
import os
import struct
import subprocess
import sys
import tempfile
from importlib.util import MAGIC_NUMBER, cache_from_source, resolve_name, source_hash
from inspect import CO_ASYNC_GENERATOR, CO_COROUTINE, CO_GENERATOR, CO_METHOD, CO_OPTIMIZED, CO_VARARGS

import _js
import js
from _js import JavaScriptLoader, merge_specs, locate, resolve

INSTALLED = '/$bunfs/python/lib/python3.15/site-packages'
PLAIN, METHOD, BODY, RESUME, CONSTRUCT = range(5)
JUMP_BACKWARD, LOAD_CONST, STORE_NAME = map(dis.opmap.get, ('JUMP_BACKWARD', 'LOAD_CONST', 'STORE_NAME'))
LOADS = {dis.opmap[name]: shift for name, shift in dict(LOAD_ATTR=1, LOAD_GLOBAL=1, LOAD_NAME=0, LOAD_SUPER_ATTR=2, IMPORT_FROM=0).items()}
CALLED_NATIVELY = '/_bootstrap.py', '/_bootstrap_external.py', '/_js_support.py', '/_ambient_loop.py'


def is_below(path, directory): return path.startswith(directory + '/')
def is_library(path): return f'{path}/'.startswith(f'{sys._stdlib_dir}/') and not f'{path}/'.startswith(f'{sys._stdlib_dir}/site-packages/')


def read(path):
    with open(path, 'rb') as file:
        return file.read()


def nested(code):
    yield code
    for constant in code.co_consts:
        if hasattr(constant, 'co_code'):
            yield from nested(constant)


def files_below(directory):
    for parent, directories, files in os.walk(directory):
        directories[:] = sorted(set(directories) - {'__pycache__', 'node_modules'})
        yield from (f'{parent}/{name}' for name in sorted(files))


def dotted(node):
    if isinstance(node, ast.Attribute):
        return (base := dotted(node.value)) and [*base, node.attr]
    return [node.id] if isinstance(node, ast.Name) else None


class Program:
    def __init__(self, root):
        self.root = root
        self.library = {'importlib'}
        self.installed = [os.path.realpath(entry) for entry in sys.path if not is_library(entry)]
        self.specs = {}
        self.code = {}  # By path.
        self.units = {}  # The paths of files that are embedded together.
        self.javascript = {}
        self.required = {}
        self.globals = set()
        self.pending = []
        self.distributions = None

    def path_at_run_time(self, path):
        if is_library(path):
            return os.path.dirname(INSTALLED) + path[len(sys._stdlib_dir):]
        for entry in self.installed:
            if is_below(path, entry):
                return INSTALLED + path[len(entry):]
        return '/$bunfs/root/' + os.path.relpath(path, self.root).replace('../', '_.._/')

    def add(self, module):
        if module.startswith('python:'):
            self.find(module[7:], False) or sys.exit(f'error: No module named {module[7:]!r}')
        else:
            directory, name = locate(module)
            sys.path[:0] = [directory, os.path.dirname(module)]
            self.embed(name, module)
        while self.pending:
            self.scan(*self.pending.pop())

    def find(self, name, may_be_javascript):
        if name in self.specs:
            return self.specs[name]
        parent = name.rpartition('.')[0]
        path = getattr(self.find(parent, may_be_javascript), 'submodule_search_locations', None) if parent else None
        # The path of a namespace package looks its parent up in sys.modules.
        path = getattr(path, '_path', path)
        specs = (finder.find_spec(name, path, may_be_javascript or None) for finder in sys.meta_path if path or not parent)
        spec = self.specs[name] = next(filter(None, specs), None)
        if spec and not spec.loader and getattr(other := next(filter(None, specs), None), 'loader', None) is JavaScriptLoader:
            merge_specs(spec, other)
        file = spec and spec.has_location and spec.origin
        if spec and spec.loader is JavaScriptLoader:
            self.javascript[name] = spec.origin
        elif file and not is_library(file):
            self.embed(name, os.path.realpath(file))
        elif spec:
            self.library.add(name)
        return spec

    def embed(self, name, file):
        top = name.partition('.')[0]
        entry = file.rsplit('/', name.count('.') + 1 + (os.path.basename(file).startswith('__init__.')))[0]
        unit = f'{entry}/{top}'
        if unit in self.units:
            return
        if entry not in sys.path and entry not in self.installed:
            self.installed.append(entry)
        files = [file, *files_below(unit)]
        if entry in self.installed:
            from importlib import metadata
            self.distributions = self.distributions or metadata.packages_distributions()
            for distribution in self.distributions.get(top, ()):
                owned = (os.path.realpath(path.locate()) for path in metadata.files(distribution) or ())
                files += (path for path in owned if is_below(path, entry) and os.path.isfile(path) and not path.endswith(('.pyc', '.pth')))
        else:
            files = [path for path in files if path.endswith(('.py', '.so'))]
        self.units[unit] = files = list(dict.fromkeys(files))
        self.pending += ((path, os.path.dirname(path[len(entry) + 1:]).replace('/', '.')) for path in files if path.endswith('.py'))

    def scan(self, file, package):
        if file in self.code:
            return
        name = self.path_at_run_time(file)
        is_own = name.startswith('/$bunfs/root/')
        try:
            code = compile(read(file), name, 'exec', ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, True, 0)
        except SyntaxError as error:
            if is_own:
                sys.exit(f'{file}:{error.lineno}:{error.offset}: error: {error.msg}')
            return
        self.code[file] = code
        self.scan_names(file, package, is_own)
        if code.co_flags & CO_COROUTINE:
            self.library.add('asyncio')
        if {'test', 'tests'} & {*package.split('.')} and not is_own:
            return
        for inner in nested(code):
            for module, level, names in dis._find_imports(inner):
                self.note_import('.' * level + module, package, names or (), is_own)

    def note_import(self, module, package, names, is_own):
        try:
            module = resolve_name(module, package)
        except ImportError:
            return
        if getattr(self.find(module, is_own), 'submodule_search_locations', None):
            for name in names:
                self.find(f'{module}.{name}', is_own)

    def scan_names(self, file, package, is_own):
        source = read(file)
        if b'import_' not in source and b'js' not in source and b'bun' not in source:
            return
        nodes = list(ast.walk(ast.parse(source)))
        roots = {'js': ['globalThis'], 'bun': ['Bun']}
        aliases = {}
        for node in nodes:
            if isinstance(node, ast.Import):
                aliases.update((alias.asname or alias.name, roots[alias.name]) for alias in node.names if alias.name in roots)
            elif isinstance(node, ast.ImportFrom) and node.module in roots and not node.level:
                aliases.update((alias.asname or alias.name, [*roots[node.module], alias.name]) for alias in node.names if alias.name != '*')
        for node in nodes:
            names = dotted(getattr(node, 'func', node))
            if names and names[0] in aliases:
                names[:1] = aliases[names[0]]
                self.globals.add('.'.join(names[:3]))
            match node:
                case ast.Call(args=[ast.Constant(str(text)), *_]) if names and names[-1] in ('require', 'import_module', '__import__'):
                    if names[0] != 'globalThis':
                        self.note_import(text, package, (), is_own)
                    elif origin := resolve(text, os.path.dirname(file)):
                        self.required[f'{self.path_at_run_time(file)}\0{text}'] = names[-1], origin

    def archive(self, files):
        contents = {self.path_at_run_time(file): read(file) for file in files}
        for file in self.code.keys() & files:
            name = self.path_at_run_time(file)
            contents[cache_from_source(name)] = MAGIC_NUMBER + b'\1\0\0\0' + source_hash(contents[name]) + marshal.dumps(self.code[file])
        entries = sorted((name.removeprefix('/$bunfs/').encode(), data) for name, data in contents.items())
        index, rest = struct.pack('<I', len(entries)), bytearray()
        for name, data in entries:
            stored = min(data, bytes(js.Bun.zstdCompressSync(data, level=12)), key=len)
            offset = 4 + 20 * len(entries) + len(rest)
            index += struct.pack('<5I', offset, len(name), offset + len(name), len(stored), len(data))
            rest += name + stored
        directory = f'{tempfile.gettempdir()}/bun-python-{os.getuid()}'
        os.makedirs(directory, 0o700, True)
        if (status := os.lstat(directory)).st_uid != os.getuid() or status.st_mode & 0o22:
            directory = tempfile.mkdtemp()
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as file:
            file.write(index + rest)
        os.replace(file.name, path := f'{directory}/{js.Bun.SHA256.hash(index + rest, "hex")[:24]}.pya')
        return path

    def add_library(self):
        """Only running the library tells which of its imports happen."""
        script = f'''if True:
            import sys
            for name in {sorted(self.library - {'antigravity', 'this'})}:
                try: name.endswith('__main__') or __import__(name)
                except Exception: pass
            print(sys.path[2] + '/_js_support.py', (sys.path[2] + '/_ambient_loop.py') * ('asyncio' in sys.modules), sep='\\n')
            print(*(getattr(module, '__file__', '') for module in [*sys.modules.values()]), sep='\\n')'''
        for file in subprocess.check_output([sys.executable, '-I', '-c', script], stderr=subprocess.DEVNULL, text=True).splitlines():
            if is_library(file) and file.endswith('.py'):
                self.code[file] = marshal.loads(read(cache_from_source(file))[16:])

    def functions(self):
        """What is worth compiling: of the library, only functions whose names are used. The rest is interpreted."""
        waiting, used = {}, set()
        pending = [(marshal.loads(marshal.dumps(code)), PLAIN, not is_library(file) or file.endswith(CALLED_NATIVELY)) for file, code in self.code.items()]
        while pending:
            code, form, is_root = pending.pop()
            is_static = has_loop = False
            for _, _, op, arg in dis._unpack_opargs(code.co_code):
                has_loop |= op == JUMP_BACKWARD
                if op in LOADS:
                    used.add(name := code.co_names[arg >> LOADS[op]])
                    pending += waiting.pop(name, ())
                    is_static |= name == 'staticmethod'
                elif op == STORE_NAME:
                    is_static = False
                elif op == LOAD_CONST and (name := getattr(inner := code.co_consts[arg], 'co_name', '__annotate__')) != '__annotate__':
                    is_used = is_root or code.co_flags & CO_OPTIMIZED or name in used or name.startswith(('<', '__'))
                    inner_form = BODY if not inner.co_flags & CO_OPTIMIZED else METHOD if inner.co_flags & CO_METHOD and inner.co_argcount and not is_static else PLAIN
                    (pending if is_used else waiting.setdefault(name, [])).append((inner, inner_form, is_root))
            if code.co_flags & (CO_GENERATOR | CO_COROUTINE | CO_ASYNC_GENERATOR):
                yield code, RESUME
            if code.co_flags & CO_OPTIMIZED or has_loop:
                yield code, form
            if form == PLAIN and (code.co_varnames[0] in ('self', 'cls') if code.co_argcount else code.co_flags & CO_VARARGS):
                yield code, METHOD
            if form == METHOD and code.co_name == '__init__':
                yield code, CONSTRUCT

    def stub(self, module, is_main):
        text = json.dumps
        shown = lambda origin: self.path_at_run_time(origin) if origin[0] == '/' else origin
        origins = {name: shown(origin) for name, origin in self.javascript.items()}
        loaders = {f'/\0{shown(origin)}': ('require', origin) for origin in self.javascript.values() if origin not in ('js', 'node')} | self.required
        return f'''module.exports = Bun.python({text(shown(module))}, {{
  isMain: {'require.main === module' if is_main else 'false'},
  archives: [{', '.join(f'require({text(self.archive(files))})' for files in self.units.values())}],
  origins: {text(origins)},
  loaders: {{{', '.join(f'{text(key)}: () => {how.removesuffix("_module")}({text(origin)})' for key, (how, origin) in loaders.items())}}},
  globals: () => [{', '.join(sorted(self.globals - {'globalThis', 'Bun'}))}],
}});'''


command, root, *arguments = sys.argv[1:]
program = Program(os.path.realpath(root))
sys.path.insert(0, program.root)
if command == 'stub':
    program.add(arguments[0])
    print(program.stub(arguments[0], arguments[1] == '1'))
else:
    for module in arguments:
        program.add(module)
    program.add_library()
    sys.stdout.buffer.write(_js.compile(list(program.functions())))
