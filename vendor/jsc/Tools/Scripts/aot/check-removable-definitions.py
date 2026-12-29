#!/usr/bin/env python3
"""Checks that no function that records itself as a removable definition can be inlined into a caller. Seconds, no build.

  check-removable-definitions.py [<directory of sources> ..]      (Source/JavaScriptCore of this checkout if none is given)

JSC_REMOVABLE_DEFINITION and JSC_REMOVABLE_HOST_FUNCTION_DEFINITION (aot/runtime/AOTRemovableFeature.h) write a record of two
addresses: one inside the function that holds the macro, and the start of the function that the macro names. Bun's link refuses
an object in which the two lie in different functions ("MalformedRecords"), and that is what the record says of a copy that the
compiler inlined into a caller. What is inlined differs with the platform and with LTO, so a build that passes proves nothing.
A macro that is named like these two, as an embedder's are, and a call of recordRemovableDefinition() itself count as one of them.

Reads the sources, and fails unless every function that holds one of the macros is one of
  1. defined NEVER_INLINE;
  2. the body of JSC_DEFINE_HOST_FUNCTION, JSC_DEFINE_JIT_OPERATION or JSC_DEFINE_NOEXCEPT_JIT_OPERATION with a name that no
     source calls: only its address is used;
  3. visitChildrenImpl() with a record that names visitChildren() of the same class. DECLARE_VISIT_CHILDREN declares it
     ALWAYS_INLINE, so the record lies in that visitChildren(), which the method table calls. Then no source may call that
     visitChildren() by name, as <class>::visitChildren() or as Base::visitChildren() beside a class derived from it, unless
     DEFINE_VISIT_CHILDREN_WITH_MODIFIER(NEVER_INLINE, <class>) defines it.

The macro has to stand in the outermost block of its function: the function is the one whose '{' is the nearest line above
that is indented less. Calls are looked for in the given directories only. So that it cannot pass with nothing to check, it
also fails when it finds no macro.
"""
import argparse, os, re, sys

ROOT = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument('directories', nargs='*', type=os.path.abspath, default=[os.path.join(ROOT, 'Source', 'JavaScriptCore')])
args = parser.parse_args()

MACRO = re.compile(r'\b(?:[A-Z]+_REMOVABLE_(?:[A-Z]+_)*DEFINITION\s*\(|recordRemovableDefinition\s*<)')
# A comment to the end of its line, a string, a character: a name in one of them calls nothing.
NOT_CODE = re.compile(r'''//[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*\'''')
REACHED_BY_ADDRESS = re.compile(r'^(?:static\s+)?JSC_DEFINE_(?:HOST_FUNCTION|JIT_OPERATION|NOEXCEPT_JIT_OPERATION)(?:_WITH_ATTRIBUTES)?\(\s*(\w+)\s*,')
VISIT_CHILDREN_IMPL = re.compile(r'\b(\w+)::visitChildrenImpl\s*\(')
# Behind the name of a function and its '(': the rest of a definition, whose body opens on the next line.
REST_OF_DEFINITION = r'[^;{}]*\)[^;{}\n]*\n\s*\{'
NEVER_INLINE, BY_ADDRESS, VISIT = 'in a function that is NEVER_INLINE', 'in a function that only its address reaches', 'in visitChildrenImpl()'

texts = {}
for directory in args.directories:
    for folder, _, names in os.walk(directory):
        for name in names:
            if name.endswith(('.cpp', '.h', '.mm')):
                with open(os.path.join(folder, name), encoding='utf-8', errors='replace') as source:
                    texts[os.path.join(folder, name)] = NOT_CODE.sub('', source.read())


def indentation(line):
    return len(line) - len(line.lstrip())


def header_of_function_around(lines, index):
    """The lines that define the function in whose outermost block the line stands, as one line. Empty if it stands elsewhere."""
    # Preprocessor lines stand at the margin wherever they are.
    brace = index - 1
    while brace >= 0 and (not lines[brace].strip() or lines[brace].startswith('#') or indentation(lines[brace]) >= indentation(lines[index])):
        brace -= 1
    if brace < 0 or lines[brace].strip() != '{':
        return ''
    first = brace
    while first > 0 and lines[first - 1].strip() and not lines[first - 1].startswith('#') and not lines[first - 1].rstrip().endswith((';', '{', '}', '*/')):
        first -= 1
    return ' '.join(line.strip() for line in lines[first:brace])


def matches(pattern, paths):
    """Where the pattern matches in the sources, as path:line."""
    return ['%s:%d' % (os.path.relpath(path), texts[path].count('\n', 0, match.start()) + 1) for path in paths for match in pattern.finditer(texts[path])]


def classes_derived_from(base):
    """The classes whose head names the base or a class derived from it, each with the file that defines it."""
    derived = {}
    bases = [base]
    for name in bases:
        head = re.compile(r'\b(?:class|struct)\s+(?:[A-Z_]+\s+)*(?!final\b)(\w+)\s*(?:final\s*)?:(?:[^{;]*?[\s,])?(?:\w+::)*%s\b' % name)
        for path, text in texts.items():
            if name not in text:
                continue
            for match in head.finditer(text):
                if match.group(1) not in derived:
                    derived[match.group(1)] = path
                    bases.append(match.group(1))
    return derived


def stem(path):
    return re.sub(r'Inlines$', '', os.path.basename(path).split('.')[0])


failures = []
uses = {NEVER_INLINE: 0, BY_ADDRESS: 0, VISIT: 0}
reached_by_address = {}  # a host function or JIT operation -> where its macro is
visited = {}  # a class whose visitChildren() is not NEVER_INLINE -> where the macro of its visitChildrenImpl() is
for path, text in sorted(texts.items()):
    if not MACRO.search(text):
        continue
    lines = text.split('\n')
    for index, line in enumerate(lines):
        # A line of the preprocessor defines such a macro. It uses none.
        if not MACRO.search(line) or line.lstrip().startswith('#'):
            continue
        where = '%s:%d' % (os.path.relpath(path), index + 1)
        header = header_of_function_around(lines, index)
        by_address = REACHED_BY_ADDRESS.match(header)
        impl = VISIT_CHILDREN_IMPL.search(header)
        if not header:
            failures.append('%s: the macro is not in the outermost block of a function' % where)
        elif re.search(r'\bNEVER_INLINE\b', header):
            uses[NEVER_INLINE] += 1
        elif by_address:
            uses[BY_ADDRESS] += 1
            reached_by_address.setdefault(by_address.group(1), where)
        elif impl and re.search(r'&\s*%s::visitChildren\s*\)' % impl.group(1), line) and re.search(r'\bDEFINE_VISIT_CHILDREN(?:_WITH_MODIFIER)?\s*\((?:[^(),]*,)?\s*%s\s*\)' % impl.group(1), text):
            uses[VISIT] += 1
            if not re.search(r'\bDEFINE_VISIT_CHILDREN_WITH_MODIFIER\s*\([^(),]*\bNEVER_INLINE\b[^(),]*,\s*%s\s*\)' % impl.group(1), text):
                visited.setdefault(impl.group(1), where)
        else:
            failures.append('%s: not NEVER_INLINE: %s' % (where, header[:150]))

for name, where in reached_by_address.items():
    called = matches(re.compile(r'\b%s\s*\(' % name), [path for path in texts if name in texts[path]])
    if called:
        failures.append('%s: %s() is not NEVER_INLINE and is called by name: %s' % (where, name, ', '.join(called[:4])))

if uses[VISIT] and not any(os.path.basename(path) == 'SlotVisitorMacros.h' and re.search(r'\bALWAYS_INLINE\s+static\s+void\s+visitChildrenImpl\b', text) for path, text in texts.items()):
    failures.append('no SlotVisitorMacros.h in these directories declares visitChildrenImpl() ALWAYS_INLINE')
for name, where in visited.items():
    derived = classes_derived_from(name)
    beside_derived = {stem(path) for path in derived.values()}
    called = matches(re.compile(r'\b(?:%s)::visitChildren\s*\((?!%s)' % ('|'.join([name, *derived]), REST_OF_DEFINITION)), [path for path in texts if '::visitChildren' in texts[path]])
    called += matches(re.compile(r'\bBase::visitChildren\s*\('), [path for path in texts if stem(path) in beside_derived])
    if called:
        failures.append('%s: %s::visitChildren() is not NEVER_INLINE and is called by name: %s' % (where, name, ', '.join(called[:4])))

for failure in failures:
    print(failure)
if not failures and not sum(uses.values()):
    print('no removable definition in %s: nothing was checked' % ', '.join(args.directories))
    sys.exit(1)
print('uses of the macros: %s; %d not accepted' % (', '.join('%d %s' % (count, kind) for kind, count in uses.items()), len(failures)))
sys.exit(1 if failures else 0)
