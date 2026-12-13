"""What the bundler wants to know about Python modules. None of their code is run.

bundled|embedded|served|compiled[-main] ROOT EXTERNALS MODULE ENTRY_POINT...:
  prints the JavaScript that stands for a module, and what the bundler should answer or know.
code: prints the machine code of what compiled modules need.
Without a root, the files stay where they are. The input is the inside of a marshalled dict: answers, and what to take for files.
"""
import dis
import marshal
import os
import sys
from contextlib import suppress
from functools import cache
from importlib.machinery import BuiltinImporter, FrozenImporter, PathFinder
from importlib.util import MAGIC_NUMBER, cache_from_source, resolve_name, source_hash, spec_from_file_location
from types import SimpleNamespace
lazy import ast, csv, json, re, struct, subprocess, tempfile, tomllib
lazy from glob import escape, glob
lazy from urllib.parse import unquote

import _js
import js
from _js import Alias, JavaScriptLoader, add_to_path, added, locate, make_spec, merge_specs, name_below, package_at, resolve

INSTALLED = '/$bunfs/python/lib/python3.15/site-packages'
UNIT, PLUGGED = 'python::unit:', 'python::plugged:'  # Modules for the bundler only: something installed, and the files below a directory that plugins load.
PLAIN, METHOD, BODY, RESUME, CONSTRUCT = range(5)
globals().update((f'CO_{name}', flag) for flag, name in dis.COMPILER_FLAG_NAMES.items())
IMPORT_NAME, JUMP_BACKWARD, LOAD_CONST, STORE_NAME = map(dis.opmap.get, ('IMPORT_NAME', 'JUMP_BACKWARD', 'LOAD_CONST', 'STORE_NAME'))
LOADS = {dis.opmap[name]: shift for name, shift in dict(LOAD_ATTR=1, LOAD_GLOBAL=1, LOAD_NAME=0, LOAD_SUPER_ATTR=2, IMPORT_FROM=0).items()}
CALLED_NATIVELY = '/_bootstrap.py', '/_bootstrap_external.py', '/_js_support.py', '/_js_registry.py', '/_ambient_loop.py'


def is_below(path, directory): return path.startswith(directory + '/')
def is_library(path): return f'{path}/'.startswith(f'{sys._stdlib_dir}/') and not f'{path}/'.startswith(f'{sys._stdlib_dir}/site-packages/')
def is_file(path): return path in texts or os.path.isfile(path)
def package_of(file): return os.path.dirname(file.removesuffix('/__init__.py')) + '/__init__.py'
def normalized(name): return re.sub('[-_.]+', '_', name).lower()
def compiled(file, name): return compile(read(file), name, 'exec', ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, True, 0)


def read(path):
    if path in texts:
        return texts[path]
    with open(path, 'rb') as file:
        times.setdefault(path, os.fstat(file.fileno()).st_mtime_ns)
        return file.read()


def nested(code):
    yield code
    for constant in code.co_consts:
        if hasattr(constant, 'co_code'):
            yield from nested(constant)


def has_await(file, code):
    """When it is imported."""
    with suppress(SyntaxError):
        if file.endswith('.py') and not code and (b'await' in (text := read(file)) or b'async' in text) and re.search(rb'^(?!(async +def|def|class)\b)\w.*(\n([ \t)\]}].*)?)*?\b(await|async +(for|with))\b|^(await|async +(for|with))\b', text, re.MULTILINE):
            code = compiled(file, file)
    if not code or not code.co_flags & CO_COROUTINE:
        return False
    tree = ast.parse(read(file))
    tree.body = [inner for node in tree.body for inner in (node.orelse if isinstance(node, ast.If) and ast.unparse(node.test) == "__name__ == '__main__'" else [node])]
    return compile(tree, file, 'exec', ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, True).co_flags & CO_COROUTINE


@cache
def described(entry, file, pattern):
    """The distributions in a directory, by what their metadata says."""
    result = {}
    for path in sorted(glob(f'{escape(entry)}/*.*-info/{file}')):
        for found in set(re.findall(pattern, read(path).decode(errors='replace'), re.MULTILINE)):
            result.setdefault(found, []).append(os.path.dirname(path))
    return result


def description(unit, name): return read(f'{unit}/{name}').decode(errors='replace') if os.path.isfile(f'{unit}/{name}') and unit.endswith('-info') else ''
def recorded(entry): return described(entry, 'RECORD', r'^"?([^/,\n]+(?=/)|[^/,.\n]+)')
def owners(entry): return described(entry, 'top_level.txt', r'^(\w+)') | recorded(entry)
def top_of(path, entry): return re.match('[^/]+(?=/)|[^/]+-info$|[^/.]*', path[len(entry) + 1:])[0]


def nearest(directory, **files):
    while directory != (directory := os.path.dirname(last := directory)):
        for name, parse in files.items():
            with suppress(OSError, ValueError, LookupError, TypeError):
                return (parse(read(file := f'{last}/{name.replace('_', '.')}').decode()), watched.add(file))[0]


def name_of_package(text): return '@{name}@{version}'.format_map({'version': ''} | json.loads(text)).replace('/', '+')
def dependencies(text): return (project := tomllib.loads(text)).get('project', {}).get('dependencies') or [name + repr(dict.get(how, 'extras', [])) if type(how) is dict else name for name, how in project['tool']['poetry']['dependencies'].items()]


def strings_in(constants):
    for constant in constants:
        yield from [constant] if type(constant) is str else strings_in(constant) if type(constant) in (tuple, frozenset) else ()


class Texts:
    @staticmethod
    def find_spec(name, path=None, target=None):
        files = (f'{entry}/{name.rpartition(".")[2]}{end}' for entry in path or sys.path for end in ('/__init__.py', '.py', '.tsx', '.ts', '.mjs', '.js', '.cjs', '.jsx', '.json'))
        return (file := next(filter(texts.__contains__, files), None)) and (spec_from_file_location if file.endswith('.py') else make_spec)(name, file)


def files_below(directory):
    yield from (path for path in texts if is_below(path, directory))
    for parent, directories, files in os.walk(directory):
        directories[:] = sorted(name for name in directories if name not in ('__pycache__', 'node_modules', '.git') and not os.path.isfile(f'{parent}/{name}/pyvenv.cfg'))
        yield from (f'{parent}/{name}' for name in sorted(files))


def locations(spec):
    """The path of a namespace package would look its parent up in sys.modules."""
    path = getattr(spec, 'submodule_search_locations', None)
    return getattr(path, '_path', path) or []


def dotted(node):
    if isinstance(node, ast.Attribute):
        return (base := dotted(node.value)) and [*base, node.attr]
    return [node.id] if isinstance(node, ast.Name) else None


class Program:
    def __init__(self, form, root, externals, module):
        self.form, self.is_main, _ = form.partition('-')
        self.root = root
        self.externals = externals
        self.module = module
        package = self.form == 'bundled' and (nearest(root, package_json=name_of_package) or 'bundle')  # A process can load many bundles.
        self.home, self.site = (f'/$bunfs/{package}/root', f'/$bunfs/{package}/site-packages') if package else ('/$bunfs/root', INSTALLED)
        self.questions = {}
        self.library = set()
        self.entries = [entry for entry in sys.path if not is_library(entry)]
        self.developed = {*self.entries} - beside_entry_points  # Where the environment makes Python search.
        self.top = root and min(locate(f'{root}/-')[0], *(entry for entry in self.entries if is_below(root, entry)), root, key=len)  # Packages keep their shape.
        self.home += '/_.._' * root[len(self.top):].count('/') * (self.form != 'bundled')
        self.homes = set()
        self.specs = {}
        self.code = {}  # By path.
        self.packages = {}
        self.units = {}  # The paths of files that are embedded together.
        self.left = {}  # What an installed file belongs to.
        self.named = set()  # Files that are imported, not only embedded.
        self.guessed = set()
        self.javascript = {}  # What it takes the resolver to find.
        self.unseen, self.outside = set(), set()
        self.unresolved = set()
        self.plugged = set()  # Files that plugins load.
        self.errors = {}
        self.required = {}
        self.globals = set()
        self.pending = []
        self.guesses = set()
        declared = nearest(root or os.getcwd(), pyproject_toml=dependencies)
        self.unwanted = {*self.distributions().values()} - self.required_by(declared) if declared else set()  # Unless the program itself imports them.
        groups = [described(entry, 'entry_points.txt', r'^\[(?!console_scripts|gui_scripts)(.+)\]') for entry in self.entries]
        self.groups = {name: [unit for found in groups for unit in found.get(name, ()) if unit not in self.unwanted] for name in set().union(*groups)}

    def distributions(self): return {normalized(os.path.basename(unit).partition('-')[0]): unit for entry in reversed(self.entries) for unit in glob(f'{escape(entry)}/*.*-info') if self.entry_of_installed(unit)}

    def required_by(self, requirements):
        units, seen = self.distributions(), set()
        for name, extras in (re.match(r'\s*([\w.-]*)\s*(\[.*?])?', text).groups('') for text in requirements):
            for extra in {(units.get(normalized(name)), normalized(extra)) for extra in ('', *re.findall(r'[\w.-]+', extras))} - seen:
                seen.add(extra)
                requirements += (text for text, asks in re.findall(r'^Requires-Dist:(.*?)(?:\bextra\W+([\w.-]+).*)?$', description(extra[0], 'METADATA'), re.MULTILINE) if normalized(asks) == extra[1])
        return {unit for unit, _ in seen if unit}

    def units_of(self, file):
        entry = self.entry_of_installed(file)
        before, tests, _ = file[len(entry):].partition('/tests/')
        return owners(entry).get(top := top_of(file, entry), [f'{entry}/{top}']) + [f'{entry}{before}/tests'] * bool(before and tests)

    def entry_of_installed(self, path, choose=min): return choose((entry for entry in self.entries if is_below(path, entry) and ('/site-packages' in entry or top_of(path, entry) in recorded(entry))), key=len, default=None)

    def path_at_run_time(self, path):
        if not self.root or path[:1] != '/':
            return path
        if entry := self.entry_of_installed(path):
            return self.site + path[len(entry):]
        return f'{self.home}/{os.path.relpath(path, self.top)}/'.replace('../', '_.._/').removesuffix('./')[:-1]

    def is_external(self, specifier, is_package=True):
        patterns = (pattern.partition('*') for pattern in self.externals if pattern or is_package)
        return any(specifier.startswith(start) and specifier[len(start):].endswith(end) if star else f'{specifier}/'.startswith(f'{start}/') if start else not specifier.startswith(('.', '/', '#', 'python:')) for start, star, end in patterns)

    def ask(self, how, directory, specifier, guess):
        if guess and guess[0] != '/':
            return guess
        answer = answers.get(question := f'{how}\0{directory}\0{specifier}', guess)
        self.questions[question] = answer or ''
        return answer

    def is_plugged(self, file): return self.form == 'served' or self.ask('load', '', file, file * (self.module.startswith(PLUGGED) or f'load\0\0{self.module}' in answers))

    def add(self, module):
        if module.startswith(UNIT):
            self.embed_installed(os.path.abspath(module.removeprefix(UNIT)))
        elif module.startswith(PLUGGED):
            self.plugged = self.named = {path for path in files_below(os.path.abspath(module.removeprefix(PLUGGED))) if path.endswith('.py') and self.is_plugged(path)}
        elif module.startswith('python:'):
            name = module[7:].partition('?')[0]
            name == '__main__' or self.find(name, True) or name in self.unseen or sys.exit(f'No module named {name!r}')
        else:
            directory, name = locate(module := module if os.path.exists(module) or module in texts else module.partition('?')[0])
            add_to_path(os.path.dirname(module)), add_to_path(directory)
            self.entry_of_installed(module) or self.entries.append(directory)
            while module == self.module and self.is_plugged(module) and is_below(directory, os.getcwd()):
                (directory := os.path.dirname(directory)) in sys.path or (sys.path.append(directory), added.add(directory))  # The importer may be there.
            self.embed(name if module.endswith('.py') else name.replace(tail := os.path.basename(module), tail.replace('.', '_')), module)
            if module == self.module and not self.units and all(map(self.stays_outside, self.left.get(module, ()))):
                self.module = f'python:{name}'
        while self.pending or self.guesses:
            self.scan(*self.pending.pop()) if self.pending else self.guess(self.guesses.pop())

    def guess(self, text):
        """Settings name modules."""
        named = {*self.named}
        for name in (text.rsplit('.', count)[0] for count in range(text.count('.') + 1)):
            files = [file for entry in self.entries for end in ('.py', '/__init__.py') if is_file(file := f'{entry}/{name.replace('.', '/')}{end}')]
            if files and not (self.entry_of_installed(files[0]) and self.unwanted.issuperset(self.units_of(files[0]))):
                self.find(name, True)
        self.guessed |= self.named - named

    def find(self, name, may_be_javascript):
        if name in self.specs and (self.specs[name] is not False or not may_be_javascript):
            return self.specs[name]
        parent = name.rpartition('.')[0]
        path = locations(self.find(parent, may_be_javascript)) if parent else None
        if parent in self.unseen:
            self.unseen.add(name)
            path = [place for place in path if os.path.dirname(place) in {*sys.path} - self.developed]
        if self.is_external(f'python:{name}'):
            return self.unseen.add(name)
        specs = (finder.find_spec(name, path, may_be_javascript or None) for finder in finders if path or not parent)
        sys.modules.setdefault(parent, stand_in := SimpleNamespace(__path__=path))
        spec = self.specs[name] = next(filter(None, specs), may_be_javascript and None)
        if sys.modules[parent] is stand_in:
            del sys.modules[parent]
        if spec and not spec.loader and (other := next(filter(None, specs), None)):
            merge_specs(spec, other)
        file = spec and spec.has_location and spec.origin
        if spec and spec.loader in (JavaScriptLoader, Alias, None):
            directory, found, specifier = [name, *locations(spec), *(spec.loader_state or ())][-1].rpartition('/node_modules/')
            if (found or file) and (self.is_external(specifier if found else file) or any(is_below(file or '', package) for package in self.outside)):
                self.unseen.add(name)
                return spec
            if found and (origin := self.ask('import', directory, specifier, spec.origin)):
                spec.origin, spec.has_location = origin, origin[0] == '/'
            self.javascript[name] = spec
            if spec.loader is Alias:
                spec.has_location = True
                self.add(spec.origin)
            for directory in locations(spec) * (not found and not parent):
                for path in files_below(directory):
                    path.endswith('.py') and self.embed(name + path[len(directory):-3].removesuffix('/__init__').replace('/', '.'), path, directory)
        elif file and not may_be_javascript and self.unwanted and self.entry_of_installed(file) and self.unwanted.issuperset(self.units_of(file)):
            spec = self.specs[name] = False
        elif file and not is_library(file):
            self.embed(name, file)
            if '/node_modules/' in file and not parent and name not in self.unseen:
                self.javascript[name] = spec
        elif spec:
            self.library.add(name)
            name == 'zoneinfo' and self.find('tzdata', False)
        return spec

    def embed(self, name, file, namespace=None):
        namespace or self.named.update((file, package_of(file)))
        if is_found_by_resolver := name[0] == '/' or type(getattr(self.javascript.get(name.partition('.')[0]), 'submodule_search_locations', None)) is list:
            name = locate(file)[1]
        top = name.partition('.')[0]
        entry = file.rsplit('/', name.count('.') + 1 + (os.path.basename(file).startswith('__init__.')))[0]
        package = f'{entry}/{top}'
        if entry not in sys.path + self.entries and not is_found_by_resolver and '/node_modules/' not in file and not self.entry_of_installed(file):
            self.entries.append(entry), self.developed.add(entry)
        if installed := self.entry_of_installed(file):
            self.left[file] = self.units_of(file)
        if installed and not self.is_external(top):
            self.homes |= {self.entry_of_installed(file, max)} - {installed}
            self.pending += [(file, name.rpartition('.')[0])] * (file in texts)
        if installed or file in self.units.get(namespace or package, ()):
            return
        if entry in self.developed and self.is_external(top, not is_below(package, os.getcwd())):
            self.outside.update((package, file))
            return file.endswith('.py') and self.pending.append((file, name if file.endswith('/__init__.py') else name.rpartition('.')[0]))
        if self.is_external(file.rpartition('/node_modules/')[2]):
            return self.unseen.add(name)
        has_data = (entry in self.developed or '/node_modules/' in package) and os.path.isfile(f'{package}/__init__.py')
        files = [file, *(path for path in files_below(package) if path.endswith(('.py', '.so')) or has_data and '/.' not in path[len(entry):])]
        if entry in self.developed:
            self.homes.add(entry)
            files += glob(f'{escape(entry)}/*.egg-info/*')
            self.left[package] = [unit for site in self.entries for url, units in described(site, 'direct_url.json', r'"file://([^"]+)').items() for unit in units if is_below(package, os.path.realpath(unquote(url)))]
        self.units.setdefault(namespace or package, {}).update(dict.fromkeys(files))
        inside = lambda path: name_below(entry, top) + os.path.dirname(path)[len(package):].replace('/', '.') if is_below(path, package) else package_at(entry)
        self.pending += ((path, package_at(os.path.dirname(path)) if is_found_by_resolver and not is_file(f'{package}/__init__.py') else inside(path)) for path in files if path.endswith('.py') or path == self.module)

    def files_of(self, unit):
        """The directory that describes a distribution, tests, or what no distribution owns."""
        entry = self.entry_of_installed(unit)
        files = [os.path.normpath(f'{entry}/{row[0]}') for row in csv.reader(description(unit, 'RECORD').splitlines()) if row]
        for top in {unit[len(entry) + 1:], *(top for top, units in owners(entry).items() if units == [unit] or unit in units and not files)} - {'..', '__pycache__'}:
            files += [*files_below(f'{entry}/{top}'), *glob(escape(f'{entry}/{top}') + '.*')]
        is_of_this_machine = lambda path: path.endswith(('.pyc', '/direct_url.json')) or '/__editable__' in path or path.endswith('.pth') and re.search(rb'^(?!import\s|#).', read(path), re.MULTILINE)
        return dict.fromkeys(path for path in files if self.entry_of_installed(path) == entry and os.path.isfile(path) and not is_of_this_machine(path) and (is_below(path, unit) or '/tests/' not in path[len(entry) + 1:]))

    def stays_outside(self, unit):
        entry = self.entry_of_installed(unit)
        return any(self.is_external(top) or self.is_external(f'python:{top}') for top in (top_of(unit, entry), *(top for top, units in owners(entry).items() if unit in units)))

    def embed_installed(self, unit):
        self.entry_of_installed(unit) or self.entries.append(os.path.dirname(unit))
        files, stays_outside = self.files_of(unit), self.stays_outside(unit)
        sources = [path for path in files if path.endswith('.py')]
        self.left[unit] = needed = self.required_by([os.path.basename(unit).partition('-')[0]] * unit.endswith('-info'))
        if stays_outside and not any(has_await(path, None) for path in sources):
            own = {name.removesuffix('.py').encode() for directory in beside_entry_points for name in os.listdir(directory)}
            for name in own & {name for path in sources for text in [read(path)] for word in (b'import', b'from') for name in re.findall(word + rb' +(\w+)', text)}:
                self.find(name.decode(), False)
            return
        self.units[unit] = {} if stays_outside else files
        self.pending += ((path, os.path.dirname(path[len(self.entry_of_installed(path, max)) + 1:]).replace('/', '.')) for path in sources)
        self.unwanted -= needed | {*self.units_of(unit)}
        if any(path.endswith('.so') and b'_cffi_backend' in read(path) for path in files):
            self.find('_cffi_backend', True)
        for module in re.findall(r'= *([\w.]+)', description(unit, 'entry_points.txt')):
            self.find(module, False)

    def scan(self, file, package):
        is_own = not self.entry_of_installed(file)
        if file in self.code:
            return
        if is_own and file not in self.outside and self.is_plugged(file):
            self.plugged.add(file)
            if file != self.module:
                return
        try:
            code = compiled(file, self.path_at_run_time(file).replace(self.site, INSTALLED))
        except SyntaxError as error:
            return self.errors.update({file: (f'{file}\0{error.lineno}\t{error.offset}\t{error.msg}', (error.text or '').rstrip())})
        self.code[file], self.packages[file] = code, package
        file in self.outside or self.scan_names(file, package, is_own)
        if code.co_flags & CO_COROUTINE:
            self.library.add('asyncio')
        for inner in nested(code):
            for module, level, names in dis._find_imports(inner) if IMPORT_NAME in inner.co_code[::2] else ():
                self.note_import('.' * level + module, package, names or (), is_own)
            for text in strings_in(inner.co_consts):
                if text in self.groups and not self.is_external(text):
                    self.left[text] = self.groups[text]
                if is_own and (found := re.fullmatch(r'(\w+(\.\w+)*)(:[\w.]+)?', text)) and found[1].partition('.')[0] not in sys.stdlib_module_names:
                    self.guesses.add(found[1])

    def note_import(self, module, package, names, is_own):
        try:
            module = resolve_name(module, package)
        except ImportError:
            return
        if locations(self.find(module, is_own)):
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
                case ast.Call(args=[ast.Constant(str(text)), *_]) if names and names[-1] in ('require', 'import_module', '__import__') and not re.search('[\0\ud800-\udfff]', text):
                    if names[0] != 'globalThis':
                        self.note_import(text, package, (), is_own)
                    elif origin := text if self.is_external(text) else self.ask(names[-1], os.path.dirname(file), text, resolve(text, os.path.dirname(file))):
                        self.required[f'{self.path_at_run_time(file)}{chr(names[-1] != 'require')}{text}'] = names[-1], origin
                    elif text.startswith('.'):
                        self.unresolved.add(text)

    def imported_at_top_level(self, file):
        for module, level, names in dis._find_imports(self.code[file]):
            with suppress(ImportError):
                yield resolve_name('.' * level + module, self.packages[file]), names or ()

    def origins(self, *names): return (spec.origin for spec in filter(None, map(self.specs.get, names)) if spec.has_location)

    def run_on_import(self, module):
        """The files that importing a module may run, up to those that are modules for the bundler. None stands for external ones."""
        ancestry = lambda names: {name.rsplit('.', count)[0] for name in names for count in range(name.count('.') + 1)}
        files = {*self.origins(*ancestry([module[7:].partition('?')[0]]))} if module.startswith('python:') else {module, module.partition('?')[0]}
        if module.startswith(UNIT) and (unit := os.path.abspath(module.removeprefix(UNIT))) not in self.units:
            files = {unit, *self.named}
        for file in (pending := [*(self.code if module.startswith(UNIT) else files)]):
            if file in self.code:
                names = ancestry(f'{module}.{name}' for module, names in self.imported_at_top_level(file) for name in (*names, ''))
                pending += (found := {*self.origins(*names), package_of(file), *[None] * bool(names & self.unseen)} - files)
                files |= found
        return files

    def archive(self, unit, files, empty):
        contents = {self.path_at_run_time(file): read(file) * (file not in empty) for file in files}
        flags = {os.fsencode(self.path_at_run_time(file)[8:]): os.access(file, os.X_OK) << 31 | (file in empty) << 30 for file in files}
        for file in self.code.keys() & {*files} - empty:
            name = self.path_at_run_time(file)
            contents[cache_from_source(name)] = MAGIC_NUMBER + b'\1\0\0\0' + source_hash(contents[name]) + marshal.dumps(self.code[file])
        entries = sorted((os.fsencode(name.removeprefix('/$bunfs/')), data) for name, data in contents.items())
        index, names, rest = struct.pack('<I', len(entries)), b''.join(name for name, _ in entries), bytearray()
        offset = 4 + 20 * len(entries)
        for name, data in entries:
            stored = min(data, bytes(js.Bun.zstdCompressSync(data, level=6)), key=len)
            index += struct.pack('<5I', offset, len(name) | flags.get(name, 0), 4 + 20 * len(entries) + len(names) + len(rest), len(stored), len(data))
            offset += len(name)
            rest += stored
        kind = bool(self.entry_of_installed(unit)) and 1 + any(not re.search(r'\.(py[ci]?|typed|pth|start)$|-info/', name) for name in contents)
        rest += bytes(js.Bun.SHA256.hash(names.replace(os.fsencode(self.site[8:]), b'/') + index[11::20] + rest))[:8] + bytes([kind])
        rest[:0] = index + names
        directory = f'{tempfile.gettempdir()}/bun-python-{os.getuid()}'
        os.makedirs(directory, 0o700, True)
        if (status := os.lstat(directory)).st_uid != os.getuid() or status.st_mode & 0o22:
            directory = tempfile.mkdtemp()
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as file:
            file.write(rest)
        name = f'{re.match(r'[\w-]*', os.path.basename(unit))[0].partition('-')[0]}-{js.Bun.SHA256.hash(rest, 'hex')[:24]}'
        os.makedirs(f'{directory}/{name}', 0o700, True)  # The bundler reads a directory once.
        os.replace(file.name, path := f'{directory}/{name}/{name}.pyarchive')
        return path

    def awaited_files(self):
        yield from self.unresolved
        for parent, _, tail in (name.rpartition('.') for name, spec in self.specs.items() if spec is None):
            for place in locations(self.specs.get(parent)) if parent else {os.path.dirname(self.module), *beside_entry_points}:
                yield from (f'{place}/{tail}{end}' for end in ('.py', '/__init__.py', '') if is_below(f'{place}/', os.getcwd()) and not self.entry_of_installed(place))

    def stub(self):
        watched.update([self.module] if self.form == 'served' else (file for files in self.units.values() for file in files if not self.entry_of_installed(file)))
        may_be_unused = self.module.startswith(UNIT) or self.module in self.plugged and os.path.dirname(self.module) not in beside_entry_points
        for place, line in (self.errors[file] for file in sorted(self.errors.keys() & self.named - self.guessed - self.outside) if self.root and not may_be_unused):
            self.questions[f'{'warn' if self.module in self.plugged - {*entry_points} else 'error'}\0{place}'] = line
        text, shown, module = json.dumps, self.path_at_run_time, self.module
        left = lambda files: {UNIT + os.path.relpath(unit) for file in files for unit in self.left.get(file, ()) if self.form != 'served'} - {module}
        used = {name.rsplit('.', count)[0] for name, spec in self.javascript.items() if spec.origin or type(spec.submodule_search_locations) is list for count in range(name.count('.') + 1)}
        keys = lambda parent, _, tail: [f'{shown(place)}/{tail}' for place in locations(self.specs[parent])] if parent else [tail] * (tail[0] != '/')
        table = {text(key): text('\0'.join(map(shown, [spec.origin or '', *locations(spec)]))) for name, spec in self.javascript.items() if name in used for key in keys(*name.rpartition('.'))}
        table.update((text(key), f'() => {how.removesuffix("_module")}({text(origin)})') for key, (how, origin) in self.required.items())
        scripts = {spec.origin for spec in self.javascript.values() if not f'{spec.origin}'.endswith('.py')} - {'js', 'node', None} | self.plugged & self.named - {module}
        table.update((text('/\0' + shown(origin)), f'() => require({text(origin)})') for origin in scripts)
        if module in self.plugged or module in texts:
            table[text('\2' + shown(module))] = text(texts[module].decode() + '\n' if module in texts and (not self.root or module in self.left) else '')
        if self.plugged or module in texts:
            table[text('\2')] = 'true'
        others = [f'require({text(other)})' for other in sorted(left(self.left) | {PLUGGED + os.path.relpath(unit) for unit, files in self.units.items() if files.keys() & self.plugged - self.named})]
        units = [(*unit, self.plugged) for unit in sorted(self.units.items())] + [(module, [module], set())] * (module in self.plugged)
        places = [text(self.site + '/')] * bool(self.root) + [f'require({text(self.archive(*unit))})' for unit in units if self.root and unit[1]] + [text(shown(home) + '/') for home in sorted(self.homes)]
        places += [text('./' if self.form == 'bundled' else '/.venv/')] * bool(self.externals and self.root) + [text('=' + shown(self.root))] * (self.top != self.root and self.form != 'bundled')
        prefix = next(filter(module.startswith, (UNIT, PLUGGED)), '')
        path = prefix + shown(os.path.abspath(module.removeprefix(prefix)) if prefix else module)
        if self.form == 'served':
            tries = ''.join(f'try {{ require({text(file)}) }} catch {{}}' for file in sorted(self.awaited_files()))  # The server looks out for them.
            return f'export var __bunPython = [{text(path)}, {{{', '.join(map(': '.join, table.items()))}}}, () => [{', '.join(others)}], () => {{{tries}}}];'
        set_up = f'''Bun.python({text(path)}, {text(self.form == 'compiled' and '*:compiled')},
  [{', '.join(places)}],
  {{{', '.join(map(': '.join, sorted(table.items())))}}},
  () => [{', '.join(sorted(self.globals - {'globalThis', 'Bun'}) + others)}]'''
        if self.form == 'compiled':
            key = 'python:' + path.removeprefix('python:')
            entry_point = f'require({text('python::set-up:' + key)});\nmodule.exports = Bun.python({text(path)}, {text(bool(self.is_main))}) || Bun.python(Bun.python({text(path)}), true);'
            return '\0'.join([entry_point, key, f'module.exports = {set_up});', text([[(file, code.co_filename) for file, code in self.code.items()], [*self.library]])])
        files = self.run_on_import(module)
        # The linker finds out from these whether to wait.
        head = ['// await'] * (None in files or any(has_await(file, self.code.get(file)) for file in files & (self.code.keys() | self.left.keys()))) + [f'import {text(file)};' for file in sorted(files & scripts | left(files))]
        return '\n'.join([*head, f'{set_up}, import.meta.main);', 'export {};'])


def imported(library):
    """Only running the library tells which of its imports happen."""
    script = f'''if True:
        import sys
        for name in {sorted(library - {'antigravity', 'this'})}:
            try: name.endswith('__main__') or __import__(name)
            except Exception: pass
        print(sys.path[2] + '/_js_support.py', (sys.path[2] + '/_ambient_loop.py') * ('asyncio' in sys.modules), sep='\\n')
        print(*(getattr(module, '__file__', '') for module in [*sys.modules.values()]), sep='\\n')'''
    for file in subprocess.check_output([sys.executable, '-I', '-c', script], stderr=subprocess.DEVNULL, text=True).splitlines():
        if is_library(file) and file.endswith('.py'):
            yield file, marshal.loads(read(cache_from_source(file))[16:])


def functions(modules):
    """What is worth compiling: of the library, only functions whose names are used. The rest is interpreted."""
    waiting, used = {}, set()
    pending = [(marshal.loads(marshal.dumps(code)), PLAIN, not is_library(file) or file.endswith(CALLED_NATIVELY)) for file, code in modules]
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


watched, times = set(), {}
given = marshal.loads(b'{' + sys.stdin.buffer.read() + b'0').items()
texts = {os.path.abspath(os.fsdecode(path)): text for path, text in given if b'\0' not in path}
answers = {os.fsdecode(question): os.fsdecode(answer) for question, answer in given if b'\0' in question}
command, root, externals, module, *entry_points = sys.argv[1:]
if command == 'code':
    files, library = zip(*map(json.loads, answers.values()))
    files = sorted(dict(sum(files, [])).items())
    sys.stdout.buffer.write(_js.machine_code(list(functions([*((file, compiled(file, name)) for file, name in files), *imported({'importlib'}.union(*library))]))))
    sys.exit()
finders = Alias, *sys.meta_path, Texts
sys.meta_path[:] = BuiltinImporter, FrozenImporter, SimpleNamespace(find_spec=lambda name, path, target=None, own=sys.path[:]: PathFinder.find_spec(name, path or own))  # The library imports late.
locate.__globals__['_path_isfile'] = is_file
sys.path[:] = (entry if is_library(entry) else os.path.realpath(entry) for entry in sys.path)
entry_points = [*map(os.path.realpath, entry_points)]
beside_entry_points = {*map(os.path.dirname, entry_points)} - {*sys.path}
sys.path[:0] = dict.fromkeys(map(os.path.dirname, entry_points))
program = Program(command, root and os.path.realpath(root), externals.split('\n')[1:], module if module.startswith(('python:', '/')) else os.path.abspath(module))
program.homes.update(os.path.dirname(path) for path in entry_points if not path.endswith('.py'))
program.add(program.module)
sys.stdout.buffer.write(os.fsencode('\0'.join([program.stub(), '', *map('\0'.join, program.questions.items()), *(f'watch\0\0{file}\0{times[file]}' for file in watched & times.keys()), ''])))
