"""For mocks and plugins: an import gives what the module loader of JavaScript has under the key of the module.

That is the file, or `python:name` for a library, of which there is one instance. The globals begin as those of _js_support.
"""

PROJECT, PACKAGE, LIBRARY = range(3)
PATCHED, LOADED_BY_PLUGIN, VIRTUAL = range(1, 4)
nothing = None, None, None
parents, patched, attempts = {}, {}, iter(range(sys.maxsize))


def own(module): return own_names(module) if issubclass(type(module), ModuleType) else {}
def is_special(name): return name[:2] == '__' == name[-2:]
def is_by_name(key): return key.startswith('python:') and key[7:8] != '/'
def originals_of(key): return entries(f'{key}?actual'), entries(f'{key}?actual&spy')
def is_original(held, key): return any(held is other for other in originals_of(key))
def is_free(name): return name not in sys.modules or type(sys.modules[name]) is StandIn
def unit_of(name): return f'python:{name.partition(".")[0]}.*'


class Globals(dict):
    def __setitem__(self, name, value): super().__setitem__(name, value), setattr(self.module, name, value)
    def __delitem__(self, name): super().__delitem__(name), delattr(self.module, name)

class StandIn(module):
    """Shows the exports of what is loaded instead of a module."""
    def __init__(self, name, key, spec):
        super().__init__(name)
        new = ModuleSpec(name, JavaScriptLoader, origin=key, loader_state=spec)
        new.submodule_search_locations = spec and spec.submodule_search_locations
        _init_module_attrs(new, self)
        if spec and spec.has_location:
            self.__file__ = spec.origin
    @property
    def __dict__(self):
        """Libraries look up what the classes of the original refer to."""
        result = Globals()
        for held in originals_of(self.__spec__.origin):
            result.update(own(module_of(held)))
        result.module = self
        return (result.update(super().__dict__ if '__js__' in own(self) else own(self)), result)[1]
    def __getattr__(self, name):
        if '__original__' in own(self):
            if not is_loaded(entries(self.__spec__.origin)) and name != '__js__':
                return getattr(self.__original__, name)
            del own(self)['__original__']
        if '__js__' not in own(self):
            if is_special(name) and name not in ('__js__', '__all__'):
                raise AttributeError(name)
            adopt(self, peek(self.__spec__.origin))
        exports = own(self)['__js__']
        is_special(name) or add_import(importer_for(find_importer(True))[1], self.__spec__.origin)
        if name == '__js__' or (name == 'default' and not Original.has(exports, name)):
            return exports
        if Original.has(exports, name):
            return item(exports, name)
        if name == '__all__':
            return [name for name in super().__getattr__(name) if name[0] != '_']
        if not is_special(name) and Original.has(exports, '__getattr__'):
            return item(exports, '__getattr__')(name)
        return super().__getattr__(name)
    def __setattr__(self, name, value):
        if own(value).get('__name__') != f'{self.__name__}.{name}':
            is_special(name) or self.__js__
            super().__setattr__(name, value)
        elif not exports_name(own(self), name):
            own(self)[name] = value

class View(ModuleType):
    """Of a package, with submodules that are not for everyone."""
    def __init__(self, name, package, importer):
        own(self).update({'__name__': name, '__path__': [], '__spec__': ModuleSpec(name, None, is_package=True)} if package is None else {}, __view__=(name, package, importer))
    __dict__ = property(lambda self: getattr(self.__view__[1], '__dict__', own(self)))
    __doc__ = property(lambda self: self.__view__[1].__doc__)
    def __getattr__(self, child):
        name, package, importer = self.__view__
        if replacement(key := f'python:{name}.{child}') > PATCHED or replacement(f'{key}.'):
            return own(self).setdefault(child, watched_import(key[7:], True, importer))
        return getattr(package, child) if package is not None else object.__getattribute__(self, child)
    def __setattr__(self, name, value): own(self).__setitem__(name, value) if name in own(self) or self.__view__[1] is None else setattr(self.__view__[1], name, value)
    def __delattr__(self, name): own(self).__delitem__(name) if name in own(self) else delattr(self.__view__[1], name)
    def __dir__(self): return {*own(self), *dir(self.__view__[1])}

class Loader(JavaScriptLoader):
    @staticmethod
    def create_module(spec): return module(spec.loader_state[0])


def key_for(name, spec):
    origin = spec.origin
    if spec.loader is JavaScriptLoader:
        return origin if origin not in ('js', 'node', 'bun', 'bun:test') else None
    if type(spec) is Copy and ('?' in spec.name or spec.name == origin):
        return spec.name
    if type(spec.loader) is TextLoader:
        return origin
    if type(origin) is str and origin.endswith('.py') and place_of(origin) == PROJECT:
        return key_of_file(origin)
    return origin if spec.loader is Alias and is_by_name(origin) else f'python:{name}'


def identify(name, place):
    """Its key, and the spec of what Python would load."""
    key, held, spec = current.get(name, nothing)
    if name in sys.modules and (held or type(sys.modules[name]) is StandIn):
        return key, spec
    parent, _, tail = name.rpartition('.')
    key, path = f'python:{name}', own(sys.modules.get(parent)).get('__path__', ()) if parent else None
    if name in sys.modules:
        spec = own(sys.modules[name]).get('__spec__')
    elif not replacement(key) and (all(map(place_of, path)) if parent else place and name in sys.stdlib_module_names):
        return key, None
    else:
        spec = _find_spec(name, path) if path != () else None
        if spec and not spec.origin and (other := JavaScriptFinder.find_spec(name, path)):
            merge_specs(spec, other)
    if replacement(key) or isinstance(spec, ModuleSpec):
        return key if replacement(key) else key_for(name, spec), spec
    files = (f'{entry or _os.getcwd()}/{tail}{end}' for entry in path or sys.path for end in ('.py', '/__init__.py', '', '.js', '.ts', '.mjs', '.cjs', '.jsx', '.tsx'))
    return next((file for file in files if replacement(file) in (PATCHED, VIRTUAL)), None) if name not in sys.modules else None, None


def note(name, module):
    """Returns the key under which the loader has it now."""
    key, held, spec = current.get(name, nothing)
    found = own(module).get('__spec__')
    if held and held[1].get(name, module) is not module and is_loaded(held) or not held or not spec:
        if not isinstance(found, ModuleSpec) or not (other := key_for(name, found)):
            return
        if other != key or not held or spec:
            key = other
            if replacement(key) > PATCHED or not (held := entries(key, 1)):
                return key
            if held[1].get(name, module) is not module and is_loaded(held):
                held = entries(key, 2)
        if not is_by_name(key) or '?' in key:
            current[name] = key, held, found
    held[1][name] = module
    is_initializing(module) or did_load(held, module)
    return key


def is_instance(value, name): return own(value).get('__name__') == name or own(value).get('__file__', nothing) == getattr(current.get(name, nothing)[2], 'origin', None)


def bind(name, module, is_new=True):
    parent, _, child = name.rpartition('.')
    names = own(package := sys.modules.get(parent))
    if name in current and is_instance(names[child], name) if child in names else (is_new or parents.get(name, package) is not package) and not exports_name(names, child):
        names.pop(child, None) if is_initializing(module) and names.get(child) is not module else names.update({child: module})
    parents[name] = package
    orphans.discard(name)


def taint(unit, key): did_load(tainted.setdefault(unit, entries(unit, 1)), ModuleType(unit)), add_import(tainted[unit], key)


def running(name, file):
    """The innermost module that is being made from the file."""
    for names in running_modules():
        if names.get('__file__') == file:
            return next((module for module in map(sys.modules.get, (name, names.get('__name__'))) if own(module) is names), None)


def refresh(name, is_wanted=True):
    """Puts into sys.modules what the loader has. What is being imported stays until there is another importer."""
    if (unit := unit_of(name)) in tainted and tainted[unit] is not entries(unit):
        members = {key: member for key, member in [*sys.modules.items()] if type(key) is str and unit_of(key) == unit}
        if not any(map(is_initializing, members.values())):
            del tainted[unit]
            for key, member in members.items():
                isinstance(own(member).get('__loader__'), ExtensionFileLoader) or sys.modules.pop(key, None)
    key, held, spec = current.get(name, nothing)
    if not key:
        return
    now, module, how = entries(key), sys.modules.get(name), replacement(key)
    if type(module) is StandIn and not how and held:
        held[1].pop(name, None)
    elif now is held is not None or (type(module) is StandIn and how > PATCHED and not held):
        return
    elif module is not None and type(module) is not StandIn:
        if not held or held[1].get(name, module) is not module:
            return
        if (is_initializing(module) or getattr(spec, '_uninitialized_submodules', ())) and (not is_wanted or is_original(held, key) or any(names is own(module) for names in running_modules()) or not abandon_import(name)):
            return
        bootstrap._module_locks.pop(name, None)
    sys.modules.pop(name, None)
    current[name] = key, None, spec
    if now and name in now[1] and is_loaded(now):
        current[name], sys.modules[name] = (key, now, spec), now[1][name]
        bind(name, now[1][name])
    elif how == VIRTUAL:
        sys.modules[name] = StandIn(name, key, spec)


def sweep():
    for name in [*current, *(unit[7:-2] for unit in tainted)]:
        refresh(name, False)


def adopt(stand_in, exports):
    name, key, spec = stand_in.__name__, stand_in.__spec__.origin, stand_in.__spec__.loader_state
    own(stand_in)['__js__'] = exports
    if is_loaded(held := entries(key)):
        stand_in = held[1].setdefault(name, stand_in)
    if replacement(key) and '?' not in key and (is_free(name) if is_loaded(held) else name not in sys.modules):
        current[name], sys.modules[name] = (key, held if is_loaded(held) else None, spec), stand_in
    return stand_in


def load_instead(name, key, spec, loaded=None):
    held = entries(key)
    if not loaded and is_loaded(held) and (found := held[1].get(name, module_of(held))) is not None:
        return found
    loaded = loaded or _load(ModuleSpec(f'<{next(attempts)}>', Loader, origin=key, loader_state=(name, spec)))
    sys.modules.pop(loaded.__spec__.name, None)
    if loaded.__js__ is None:
        spec or names_of_texts.update({name: key})
        return add_finder()
    if is_python(loaded.__js__):
        return loaded.default if '?' in key else None
    waiting = sys.modules.get(name)
    is_waiting = type(waiting) is StandIn and waiting.__spec__.origin == key and own(waiting).get('__js__', loaded.__js__) is loaded.__js__
    return adopt(waiting if is_waiting else StandIn(name, key, spec), loaded.__js__)


def substitute(name, importer, is_wanted, takes_names):
    asker, held, place, _ = importer
    key, spec = identify(name, place)
    if not key:
        return
    how = replacement(key)
    if how > PATCHED and spec and (found := running(name, spec.origin)):
        is_inside = asker.startswith((f'{key}.', spec.origin.removesuffix('__init__.py')))
        if is_wanted and not (takes_names and is_inside) and place != LIBRARY and redirect(key, f'{asker}?actual' if is_inside else asker) == key and not takes_names and entries(key):
            original, found = found, load_instead(name, key, spec)
            own(found)['__original__'] = original
        is_wanted and not takes_names and add_import(held, key)
        return found
    if not is_wanted and (name in sys.modules or how != LOADED_BY_PLUGIN):
        if how == VIRTUAL and spec and is_by_name(key) and is_free(name):
            if place_of(spec.origin) == LIBRARY:
                return make_room(name)
            taint(unit_of(name), key)
        if how == VIRTUAL and name not in sys.modules:
            current[name], sys.modules[name] = (key, None, spec), StandIn(name, key, spec)
        return
    wanted = key if not spec else f'{key}?actual' if how and place == LIBRARY and is_by_name(key) else redirect(key, asker)
    if not takes_names or how or '__path__' not in own(sys.modules.get(name)):
        add_import(held, wanted)
    if wanted.endswith('actual') and is_by_name(key):
        if how == PATCHED and takes_names:
            return (found := StandIn(name, wanted, spec), own(found).update(__js__=exports_before_patch(key)))[0]
        return make_room(name)
    if wanted != key or how > PATCHED:
        return load_instead(name, wanted, spec)


def make_room(name):
    if type(sys.modules.get(name)) is StandIn:
        del sys.modules[name]
        current.pop(name, None)


def obtain(name, importer, replaced, load, is_wanted=True, takes_names=False):
    """Returns the module, which is in sys.modules for the time being, whether Python has found it, and whether its package may have it."""
    asker, held, place, is_loading = importer
    awaited, found = retried() or (None, None)
    if own(found).get('__loader__') is Loader and sys.modules.pop(awaited, found).__name__ == name:
        found = load_instead(name, found.__spec__.origin, found.__spec__.loader_state[1], found)
    elif awaited != name:
        refresh(name)
        if (parent := name.rpartition('.')[0]) and is_free(name):
            obtain(parent, importer, replaced, load, False)
        is_itself = is_wanted and is_loading is None and (not is_by_name(asker) or '?' in asker) and (not replacement() or identify(name, place)[0] in (None, asker.partition('?')[0]))
        if is_itself:
            make_room(name)
        if is_itself and name not in sys.modules and not is_by_name(asker):
            current[name] = asker.partition('?')[0], held, None
        found = substitute(name, importer, is_wanted, takes_names) if replacement() and not is_itself else None
    if is_plain := found is None:
        try:
            found = load(name)
        except ModuleNotFoundError as error:
            if error.name != name or not replacement(f'python:{name}.'):
                raise
            found = View(name, None, importer)
    if not (stays := sys.modules.get(name) is found):
        replaced.append((name, found, sys.modules.get(name, nothing)))
        sys.modules[name] = found
    elif type(found) not in (StandIn, View) and PROJECT in (place, where := place_of(own(found).get('__file__'))) and (key := note(name, found)) and is_wanted:
        takes_names and '__path__' in own(found) or key == asker.partition('?')[0] or add_import(held, key)
        where == PACKAGE and add_import(held, unit_of(name))
    if place == PACKAGE and is_loading and is_wanted:
        key = found.__spec__.origin if type(found) is StandIn else f'python:{name}' if takes_names and replacement(f'python:{name}') == PATCHED else unit_of(name) if unit_of(name) in tainted else None
        key in (None, unit := unit_of(asker[7:])) or taint(unit, key)
    is_shared = stays and not (type(found) is StandIn and is_by_name(found.__spec__.origin)) or is_initializing(sys.modules.get(name.rpartition('.')[0]))
    '.' in name and is_shared and bind(name, found, not is_plain)
    return found, is_plain, is_shared


def importer_for(found):
    """Its key, what the loader has of it, where it is, and whether it is being imported."""
    if type(found) is str:
        return found, entries(found), PROJECT, None
    if (place := place_of(found and found.get('__file__'))) == LIBRARY:
        return '/', None, place if found is not False else PROJECT, False
    name = getattr(found.get('__spec__'), 'name', None)
    module = sys.modules.get(name)
    if place == PACKAGE:
        return f'python:{name}', None, place, is_initializing(module)
    held = current.get(name, nothing)[1] if own(module) is found and note(name, module) else None
    return key_of(held) or found['__file__'], held, place, False


def watched_import(name, names, importer, load=import_plainly):
    """The names are True if the module itself is wanted."""
    importer, replaced = importer if type(importer) is tuple else importer_for(importer), []
    try:
        found, is_plain, is_shared = obtain(name, importer, replaced, load, True, bool(names) and names is not True)
        while not names and (parent := name.rpartition('.')[0]):
            child, was_shared = found, is_shared
            found, _, is_shared = obtain(parent, importer, replaced, load) if '.' not in parent or parent in sys.modules or parent in current else (None, True, True)
            if was_shared and not replacement(f'python:{name}'):
                child is None or bind(name, child, False)
            else:
                found, is_shared = View(parent, found, importer), False
                own(found)[name.rpartition('.')[2]] = child
            name = parent
        if importer[2] != LIBRARY and importer[3] is not None and type(found) is not View and replacement(f'python:{name}.'):
            found, is_plain = View(name, found, importer), False
        if not names or names is True or not hasattr(found, '__path__'):
            return found
        for child in getattr(found, '__all__', ()) if '*' in names else names:
            path = f'{name}.{child}'
            if path in current and is_instance(own(sys.modules[name]).get(child), path) or replacement() and type(child) is str and not hasattr(found, child) and replacement(identify(path, importer[2])[0] or ''):
                module, _, is_shared = obtain(path, importer, replaced, load)
                if not is_shared:
                    found, is_plain = View(name, found, importer), False
                    own(found)[child] = module
        found = import_plainly(name, names) if is_plain else _handle_fromlist(found, names, __import__)
        if name not in current or not all(is_instance(own(found).get(child), f'{name}.{child}') for child in names):
            add_import(importer[1], current.get(name, nothing)[0] or f'python:{name}')
        return found
    finally:
        for name, new, old in reversed(replaced):
            if sys.modules.get(name) is new:
                sys.modules.pop(name) if old is nothing else sys.modules.update({name: old})


def gcd_import(name, package=None, level=0):
    bootstrap._sanity_check(name, package, level)
    name = bootstrap._resolve_name(name, package, level) if level > 0 else name
    return watched_import(name, True, find_importer(True), _gcd_import) if needs_watching(name, True) else _gcd_import(name)


def import_module(name): return watched_import(name, True, find_importer(False))

def import_python(name, plainly=import_python):
    if (awaited := retried() or nothing)[0] == name:
        found = awaited[1]
    elif refresh(name) or '?' in name or not locate(name)[0].endswith('/__mocks__'):
        found = plainly(name)
    else:
        directory, package, _ = name_of(locate(name)[0])
        add_to_path(directory)
        found = wait_for_module(name) or sys.modules.get(name) or _load(Copy(name, loader := loader_of(name, name), spec_from_file_location(f'{package}.{locate(name)[1]}', name, loader=loader)))
    sys.modules.get(name) is found and note(name, found)
    return found

def import_copy(key, query, plainly=import_copy):
    """The original of a mock has the name while it is being imported."""
    name, held = keys_of(key)[0], entries(f'{key}?{query}')
    refresh(name, False)
    may_have_name = is_free(name) or current.get(name, nothing)[1] is held
    if is_by_name(key) and query.startswith('actual'):
        return import_python(key)
    if may_have_name and is_original(held, key) and replacement(key) > PATCHED and name != key and name.partition('.')[0] not in sys.stdlib_module_names:
        try:
            return import_python(key)
        finally:
            is_leaving() or refresh(name, False)
    aliases[f'{key}?{query}'] = name
    add_finder()
    return plainly(key, query)

def import_from_js(key): return (entries(key, not retried()), import_python(key))[1]

def find_python(key, plainly=find_python):
    held = entries(key)
    names = [name for name, known in [*current.items()] if known[1] is held and name in sys.modules]
    return sys.modules[names[0]] if held and names else next(iter(held[1].values())) if held and held[1] else plainly(key)


def other_key(key):
    """If it is not spelled like that of its module."""
    if not is_by_name(key):
        return f'python:{name_of(key)[1]}'
    add_home()
    name, spec = '', None
    for part in key[7:].split('.'):
        name, path = name and f'{name}.{part}' or part, spec and (spec.submodule_search_locations or ())
        if not (spec := current.get(name, nothing)[2] or own(sys.modules.get(name)).get('__spec__') or name not in sys.builtin_module_names and PathFinder._get_spec(name, sys.path if path is None else path)):
            return key
        if not spec.origin and name not in sys.modules and (other := JavaScriptFinder.find_spec(name, path, True)):
            merge_specs(spec, other)
    return key_for(name, spec) or key

def key_to_import(key): return other if (key.endswith('.py') or is_by_name(key)) and '?' not in key and not replacement(key) and replacement(other := other_key(key)) else key

def key_to_mock(key):
    if '?' not in key and not replacement(key) and (is_by_name(key) or place_of(key) or replacement(other_key(key))):
        key = other_key(key)
    if is_by_name(key) and key[7:] in sys.modules and type(sys.modules[key[7:]]) is not StandIn:
        note(key[7:], sys.modules[key[7:]])
    return key


def guess_imports(key):
    """Of a module that has yet to run."""
    held, keys = entries(key), [other_key(key) if is_by_name(key) else key]
    for other in keys:
        add_import(held, other)
        if (file := other.partition('?')[0]).endswith('.py') and not is_loaded(entries(other)) and not replacement(other):
            directory, name, _ = name_of(file)
            other is key and add_to_path(directory)
            package = name if file.endswith('/__init__.py') else name.rpartition('.')[0] or package_at(directory)
            for imported, level, names in import_plainly('dis')._find_imports(loader_of(name, file).get_code(name)):
                imported = bootstrap._resolve_name(imported, package, level) if level else imported
                paths = {path.rsplit('.', count)[0] for path in (imported, *(f'{imported}.{child}' for child in names or ())) for count in range(path.count('.') + 1)}
                keys += {key_to_import(other_key(f'python:{path}')) for path in paths} - {*keys}


def forget_module(key, plainly=forget_module):
    before = {**sys.modules}
    plainly(key)
    for name in sys.modules:
        if type(name) is str and (parent := name.rpartition('.')[0]) in before and parent not in sys.modules:
            parents[name] = before[parent]
            orphans.add(name)


def did_patch(key, exports, is_all):
    """Modules that show `module.exports` are patched like the namespace object, and so are names that fail to load."""
    for target in (entries(key) or (None, {}))[1].values():
        for name, value in ({name: item(exports, name) for name in Original.keys(exports if Object(exports) is exports else Object())} | ({'default': exports} if is_all else {})).items():
            if not is_namespace(target.__js__) if type(target) is module else name not in own(target) and name in own(target).get('__all__', ()):
                names = own(target).setdefault('__patch__', Object()) if type(target) is module else own(target)
                patched.setdefault(key, []).append((names, name, dict.get(names, name, nothing)))
                names[name] = value

def did_unmock(key):
    for names, name, old in reversed(patched.pop(key, ())):
        dict.pop(names, name, None) if old is nothing else dict.update(names, {name: old})


VALUES = BaseException, type, tuple, str, bytes, int, float, complex, frozenset
DECLARING = 'typing', 'typing_extensions', 'types', 'abc', 'collections.abc', 'enum', 'dataclasses', 'functools', 'contextlib'
IN_PLACE = [f'__i{name}__' for name in 'add sub mul matmul truediv floordiv mod pow lshift rshift and or xor'.split()]
DROPPED = {*vars(object), *(f'__{name}__' for name in 'dict weakref slots del getattr setstate getnewargs getnewargs_ex copy deepcopy abstractmethods buffer release_buffer'.split()), '_abc_impl'} - {'__doc__', '__lt__', '__le__', '__gt__', '__ge__'}


def conceal(holder, name, value): Original.defineProperty(holder, name, value=value, writable=True, configurable=True)
def look_up(cls, name): return next((vars(base)[name] for base in cls.__mro__ if name in vars(base)), nothing)
def is_method(member): return hasattr(kind := type(member), '__get__') and not hasattr(kind, '__set__') and (callable(member) or issubclass(kind, classmethod))
def is_mock(value): return model_of(value) is not value
def is_kept(cls): return cls.__module__ in ('builtins', *DECLARING[:6]) or issubclass(cls, VALUES) or any(base.__module__ == 'enum' for base in cls.__mro__) or vars(cls).get('_is_protocol') or '__required_keys__' in vars(cls)
def names_in(classes): return {name: None for cls in classes if not is_kept(cls) for name in [*vars(cls)] if type(name) is str and not is_special(name)}


def mock_methods(mock, instance, new_mock):
    cls, prototype = model_of(mock), Original.get(mock, 'prototype')
    if not issubclass(type(instance), cls) or not Original.isExtensible(instance):
        return
    names = own_state(instance)
    Original.get(instance, 'constructor') is cls and conceal(instance, 'constructor', mock)
    for name in names_in(cls.__mro__):
        member = look_up(cls, name)
        if name not in names and not Original.hasOwn(instance, name) and is_method(member) and callable(method := Original.get(prototype, name)):
            if look_up(type(instance), name) is member or Original.get(instance, name) is method:
                conceal(instance, name, new_mock(method, None, method) if is_mock(method) else new_mock(method, method))


def own_state(instance):
    state = object.__getstate__(instance)
    return {**(state[0] or {}), **state[1]} if type(state) is tuple else state or {}


class Idle:
    def __init__(self, /, *args, **kwargs): pass
    def __enter__(self, *args): return self
    def __exit__(self, *args): pass
    async def __aenter__(self): return self
    async def __aexit__(self, *args): pass
    def __iter__(self): return iter(())
    def __aiter__(self): return Idle()
    def __next__(self): raise StopIteration
    async def __anext__(self): raise StopAsyncIteration
    def __len__(self): return 0
    def __float__(self): return 0.0
    def __complex__(self): return 0j
    def __bool__(self): return True
    def __bytes__(self): return b''
    def __fspath__(self): return ''
    __reversed__ = __await__ = __iter__
    __length_hint__ = __int__ = __index__ = __len__
    __class_getitem__ = classmethod(type(list[int]))
    locals().update(dict.fromkeys(IN_PLACE, __enter__))

class Computed:
    """By a descriptor."""
    def __init__(self, value): self.value = value
    def __get__(self, instance, cls=None): return self.value if instance is None else None


def idle(original):
    """Does nothing, in the way of the original."""
    async def wait(*args, **kwargs): pass
    async def stream(*args, **kwargs): return; yield
    for _ in range(9):
        code = getattr(original, '__code__', None)
        if getattr(code, 'co_qualname', '').endswith('contextmanager.<locals>.helper'):
            return lambda *args, **kwargs: sys.modules['contextlib'].nullcontext()
        if kind := getattr(code, 'co_flags', 0) & 0x2a0:
            return wait if kind & 0x80 else stream if kind & 0x200 else lambda *args, **kwargs: (yield from ())
        if (original := getattr(original, '__wrapped__', None)) is None:
            break


class Automock:
    """Says what replaces an object of Python, and what is left to do. A mocked class is a spy on a class whose methods do nothing."""
    def __init__(self, home, spy, is_shared, replace, new_mock):
        vars(self).update(home=own(home).get('__name__'), spy=spy, is_shared=is_shared, replace=replace, new_mock=new_mock, hollows={})

    def __call__(self, value):
        try:
            return self.plan(value, type(value))
        except Exception:
            return value, None

    def may_change(self, cls):
        return not self.is_shared and not is_native(cls) and (cls.__module__ == self.home if self.home else place_of(own(sys.modules.get(cls.__module__)).get('__file__')) == PROJECT)

    def later(self, names, store):
        def fill():
            for name, old in [*names.items()]:
                (new := self.replace(old)) is old or store(name, new)
        return fill

    def plan(self, value, cls):
        if cls is list and self.spy and self.home:
            return value, None if self.is_shared else self.later(dict(enumerate(value)), value.__setitem__)
        if cls is list or is_foreign(value) and (self.spy or not extends_python(value)):
            return
        if issubclass(cls, type):
            return (value, None) if is_kept(value) else self.plan_class(value)
        if is_routine(value):
            if value.__module__ in DECLARING and value.__module__ != self.home if hasattr(value, '__module__') else False:
                return value, None
            mock, names = self.new_mock(value, value if self.spy else idle(value)), {name: item for name, item in getattr(value, '__dict__', {}).items() if not is_special(name)}
            store = lambda name, item: Original.set(mock, name, item)
            return (*map(store, names, names.values()), mock)[-1], names and self.later(names, store)
        if cls in (dict, Namespace):
            target = value if self.spy else value.copy() if cls is dict else Namespace(**vars(value))
            names = target if cls is dict else vars(target)
            return target, None if self.spy and self.is_shared else self.later(names, names.__setitem__)
        if is_kept(cls) or (not callable(value) if is_native(cls) else look_up(cls, '__hash__') not in (None, object.__hash__) and look_up(cls, '__wrapped__') is look_up(cls, 'restype')):
            return value, None
        mock, names = self.replace(cls), own_state(value)
        target = value if self.spy else (hollow := model_of(mock)).__new__(hollow)
        if not self.spy:
            vars(target).update(names)
        elif not self.may_change(cls):
            names = {}
            self.is_shared or is_native(cls) or mock_methods(mock, value, self.new_mock)
        fill = self.later(names, lambda name, new: object.__setattr__(target, name, new) if self.spy else vars(target).update({name: new}))
        return self.new_mock(target, target if self.spy else idle(names.get('__wrapped__') or look_up(cls, '__call__'))) if callable(value) else target, fill

    def plan_class(self, cls):
        is_in_place = not self.spy or self.may_change(cls)
        bases = [self.replace(base) for base in cls.__bases__ if is_in_place and (not self.spy or self.may_change(base))]
        target = cls if self.spy else self.hollow(cls, tuple(map(model_of, bases)))
        mock, prototype, rest = self.new_mock(target, target), Original.get(target, 'prototype'), {}
        holder = prototype if is_in_place else create(prototype)
        Original.set(mock, 'prototype', holder), conceal(holder, 'constructor', mock)
        store = lambda name, new: setattr(target, name, new) if is_in_place else (conceal(holder, name, new), conceal(mock, name, new))
        for name in names_in([cls] if is_in_place else cls.__mro__) if self.spy else [*vars(target)]:
            kind = type(member := look_up(target, name))
            if kind is Computed:
                rest[member] = member.value
            elif not hasattr(kind, '__get__'):
                if not is_special(name) and (is_in_place or callable(member)):
                    rest[name] = member
            elif is_method(member) and name not in ('__init__', '__init_subclass__', '__class_getitem__') and callable(method := Original.get(prototype, name)):
                new = self.replace(method) if self.spy else self.new_mock(method, method)
                Original.set(holder, name, new) if is_in_place else conceal(holder, name, new) if kind in (function, type(str.join)) else store(name, new)
        return mock, self.later(rest, lambda key, new: store(key, new) if type(key) is str else setattr(key, 'value', new))

    def hollow(self, cls, bases):
        names = dict(__init__=Idle.__init__, __init_subclass__=lambda cls, **kwargs: super(result, cls).__init_subclass__())
        for name, member in [*vars(cls).items()]:
            kind = type(member)
            if name in DROPPED or type(name) is not str or kind.__name__ == 'member_descriptor':
                continue
            if member is None or not hasattr(kind, '__get__') or name == '__annotate_func__':
                names[name] = member
            elif is_special(name) and name in vars(Idle):
                names[name] = vars(Idle)[name]
            elif issubclass(kind, property):
                names[name] = property(Idle.__init__, member.fset and Idle.__init__, member.fdel and Idle.__init__)
            elif hasattr(kind, '__set__') or not callable(found := getattr(cls, name, None)) or isinstance(found, type):
                names[name] = Computed(getattr(cls, name, None))
            else:
                new = idle(found) or (lambda *args, **kwargs: None)
                vars(new).update(getattr(found, '__dict__', ()), __isabstractmethod__=False)
                new.__name__, new.__qualname__, new.__wrapped__ = name, f'{cls.__qualname__}.{name}', getattr(found, '__func__', found)
                names[name] = staticmethod(new) if issubclass(kind, staticmethod) else classmethod(new) if getattr(found, '__self__', None) is cls else new
        for name in {name for meta in type(cls).__mro__ if meta.__module__ not in ('builtins', *DECLARING) for name in vars(meta) if name[0] != '_' and look_up(cls, name) is nothing}:
            names[name] = Computed(getattr(cls, name, None))
        for name, other in ('__getitem__', '__iter__'), ('__len__', '__bool__'):
            if name in names and look_up(cls, other) is nothing:
                names[other] = vars(Idle)[other]
        result = (type(Sequence) if isinstance(cls, type(Sequence)) else type)(cls.__name__, bases, names | dict(__qualname__=cls.__qualname__, __module__=cls.__module__))
        result.__abstractmethods__ = frozenset()
        return result


def begin_to_watch():
    bootstrap._gcd_import = gcd_import
    for name, loaded in [*sys.modules.items()]:
        if type(name) is str and name != '__main__' and (type(loaded) is module or place_of(own(loaded).get('__file__')) == PROJECT):
            note(name, loaded)
