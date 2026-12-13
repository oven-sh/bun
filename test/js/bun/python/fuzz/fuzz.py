# fuzz.py run [ROLE=WORKERS..] | replay [FOLDER..] | status | findings [PATTERN] | check | try FILE [OPTION=VALUE..]
import array, ast, bisect, collections, difflib, functools, glob, json, marshal, math, multiprocessing, os, re, signal, subprocess, sys, time, traceback, zlib
sys.dont_write_bytecode = True
from engine import *
from mutate import *

BASIC = 'sys gc weakref builtins operator itertools functools collections types math abc array io copy pickle marshal struct'
TOPICS = dict(
    core=['operator itertools functools collections types math weakref _abc sys contextvars typing _typing annotationlib string.templatelib heapq bisect'], jit=['operator itertools functools collections math array heapq bisect struct'],
    script=['operator itertools functools collections weakref asyncio' + more for more in ('', ' js', ' js decimal fractions datetime enum', ' js array types abc collections.abc')], syntax=['ast _tokenize _symtable dis'],
    library=['re _string string codecs _codecs unicodedata binascii _csv _json json _suggestions locale _locale', 'decimal math cmath math.integer _statistics _random fractions struct array', 'datetime time zoneinfo _zoneinfo _strptime',
             'io _io mmap os posix _stat select _queue tempfile errno', 'pickle _pickle marshal copyreg struct array copy', 'itertools collections _collections functools _functools operator heapq bisect _abc weakref contextvars types',
             'zlib _bz2 lzma _zstd compression.zstd hashlib _hashlib _md5 _sha1 _sha2 _sha3 _blake2 _hmac binascii', 'xml.etree.ElementTree _elementtree pyexpat xml.parsers.expat sqlite3 _dbm _gdbm', 'asyncio _asyncio contextvars socket _socket select _thread signal ssl',
             'ast dis opcode _opcode symtable tokenize typing _typing types inspect warnings _warnings traceback _imp importlib atexit sys', '_multibytecodec codecs _codecs_jp _codecs_cn _codecs_kr _codecs_tw _codecs_hk _codecs_iso2022 io',
             '_testcapi _testlimitedcapi _testbuffer _testclinic xxlimited xxsubtype', 'enum dataclasses typing abc contextlib numbers reprlib pprint pwd grp termios resource syslog _uuid _posixshmem _lsprof'])
TOPICS['twin'] = TOPICS['jit'] * 6 + TOPICS['library']
STRESS = ' stressPythonLifetimes=1 verifyPythonLifetimes='
BASELINE = 'useConcurrentJIT=0 useDFGJIT=0 thresholdForJITAfterWarmUp=1 thresholdForJITSoon=1'
SWITCHES = '''useObjectAllocationSinking=0 useArrayAllocationSinking=0 usePythonRetainSinking=0 usePutStackSinking=0 useMovHintRemoval=0 useValueRepElimination=0 useLoopUnrolling=0 useOSREntryToDFG=0 useOSREntryToFTL=0 maximumInliningDepth=0
    maximumInliningDepth=9 maximumInliningRecursion=4 maximumFunctionForCallInlineCandidateBytecodeCostForDFG=600 maximumFunctionForCallInlineCandidateBytecodeCostForFTL=900 osrExitCountForReoptimization=3 forceOSRExitToLLInt=1 airRandomizeRegs=1
    pollInPythonLoops=1 validateBoundsCheckElimination=1 useRandomizingFuzzerAgent=1 useLICMFuzzing=1 forceGCSlowPaths=1 usePolymorphicCallInlining=0 usePolyvariantDevirtualization=0 usePolymorphicCallInliningForNonStubStatus=1 random=1 validateAbstractInterpreterState=1
    validateDFGClobberize=1 validateFTLOSRExitLiveness=1 validateGraphAtEachPhase=1 verifyGC=1 useZombieMode=1 sweepSynchronously=1 useEagerCodeBlockJettisonTiming=1 useDoublePredictionFuzzerAgent=1 useWideningNumberPredictionFuzzerAgent=1
    useNarrowingNumberPredictionFuzzerAgent=1 validateVMEntryCalleeSaves=1 evacuateAuxiliaryBlocksAfterEveryFullCollection=1 forceFencedBarrier=1'''.split()


def a_lane(role):
    if role == 'jit' or chance(.6 if role in ('script', 'twin') else .15):
        dfg, ftl = choice(((10, 10), (10, 10), (20, 20), (20, 20), (10, 40), (30, 60)))
        lane = f'useConcurrentJIT={+chance(.06)} validateGraph=1 thresholdForJITAfterWarmUp=10 thresholdForJITSoon=10 ' + ' '.join([f'thresholdForOptimize{when}={dfg}' for when in ('Soon', 'AfterLongWarmUp', 'AfterWarmUp')])
        lane += ' useFTLJIT=0' if chance(.35) else f' thresholdForFTLOptimizeAfterWarmUp={ftl} thresholdForFTLOptimizeSoon={ftl}'
        lane += f' stressPythonExits={choice((12, 300, 3000))}' * chance(.3) + ''.join(' ' + switch for switch in random.sample(SWITCHES, choice((0, 0, 1, 2, 4))) if role != 'script' or switch != 'random=1')
    else:
        lane = random.choices(('useJIT=0', BASELINE, 'useJIT=0 compilePythonStatically=1'), (5, 3, .4 if role == 'library' else role != 'script'))[0]
    lane += random.choices((STRESS + '100000', STRESS + '499', ' verifyPythonLifetimes=100000'), (5, 1, 4 if role == 'jit' else 1))[0]
    return lane + random.choices(('', f' slowPathAllocsBetweenGCs={choice((10, 30, 60))} useEdenCollectionsAtSlowPathAllocs={+chance(.6)} scribbleFreeCells=1 useConcurrentGC=0 numberOfGCMarkers=1', ' preciseAllocationCutoff=256', ' stressPythonLoans=50', ' exit=1'),
                                 (20, 3, 1, 1, role == 'core'))[0]


@functools.cache
def symbols():
    with open(f'{WORK}/symbols{CANDIDATE or ""}', 'rb') as file:
        addresses, names = marshal.load(file)
    return array.array('Q', addresses), names.split('\n')


def list_symbols():
    listing = subprocess.check_output(['nm', '-nC', '--defined-only', os.path.realpath(prefix() + '/libexec/python3.15')], text=True, errors='replace')
    entries = [line.split(' ', 2) for line in listing.split('\n') if line[17:18] in ('t', 'T', 'W')]
    with open(f'{WORK}/symbols{CANDIDATE or ""}', 'wb') as file:
        marshal.dump((array.array('Q', [int(entry[0], 16) for entry in entries]).tobytes(), '\n'.join(re.sub(r'JSC::(Py::)?|\(anonymous namespace\)::', '', entry[2])[:70] for entry in entries)), file)


def describe_crash(result):
    text = result.stderr + result.stdout
    stack = [int(address, 16) for address in re.findall(r'(?m)^\d+ +(0x\w+)', text)]
    if not stack and (report := re.search(r'bun\.report/[^/]+/.{10}(\S+)', text)):
        value = shift = 0
        for digit in map('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.find, report[1]):
            value, shift = value | (digit & 31) << shift, shift + 5
            if digit < 32:
                stack.append(value >> 1)
                value = shift = 0
    addresses, names = symbols()
    frames = [name for address in stack if addresses[0] < address < addresses[-1] and not re.match('WTFCrash|crash|usedAfter|revive|retainSlow|releaseSlow|verifyL|abort|fatalError', name := names[bisect.bisect(addresses, address) - 1])]
    messages = re.findall(r'(?m)^(?:.*ASSERT.*\n.*|.*SHOULD NEVER.*\n.*|A dead .*|The count of .*|.*validation failed.*|panic.*|Fatal Python error.*|.*runtime error.*|SUMMARY.*)$', text)
    message = re.sub(r'0x\w+|\bv\d+|\S*/|[@#]\d+|\n', '', messages[0])[:200] if messages else f'status {result.status}'
    return message if message.startswith('The count') else f'{message} in {" < ".join(frames[:4])}'


class Identity(ast.NodeTransformer):
    def visit_Compare(self, node):
        self.generic_visit(node)
        if len(node.ops) > 1 or type(node.ops[0]) not in (ast.Is, ast.IsNot):
            return node
        return ast.Compare(ast.Call(ast.Name('IS'), [node.left, node.comparators[0]], []), node.ops, [ast.Constant(True)])


class Probe(ast.NodeTransformer):
    def wrap(self, node):
        return ast.Call(ast.Name('PROBE'), [self.generic_visit(node)], [])

    visit_Set = visit_SetComp = visit_Call = visit_BinOp = wrap

    def visit_Name(self, node):
        return self.wrap(node) if type(node.ctx) is ast.Load and node.id[0] == 'v' else node

    def visit_match_case(self, node):
        node.body = [self.visit(child) for child in node.body]
        return node


def comparable(result):
    return re.sub(r'0x[0-9a-f]{5,}', '0x', result.text())


def with_deaths_last(log):
    log = re.sub(r'\b(js\.)?(Function|Generator)\b', lambda m: m[2].lower(), log)
    return re.sub(DEATHS := '(?m)^(-|collected|warning|unraisable).*\n', '', log) + ''.join(sorted('\n' + kind for kind in re.findall(DEATHS, log) if kind != 'collected'))


def sees_deaths_or_frames(text):
    has = lambda node, *kinds: any(isinstance(child, kinds) for child in ast.walk(node))
    return re.search(r'(?s:async def.*J\[)|(?s:\A(?=.*(\bM\b|\bJ\W+1[12]\d)).*(pickle\.dump|Pickler|__([gs]etstate|module|build_class|class_getitem|closure|code|qualname|name|defaults|kwdefaults|doc|mro|bases?|annotat\w+|dict|type_params|firstlineno|static_attributes|reduce\w*|weakref)__|\.__(init|new)__|\b(mro|locals|globals|vars|dir|inspect|dis|gi_\w+)\b))|eventfd|timerfd|memfd|openpt|statx|sizeof|_proxy|__dir__|\bdir\(|pipe|TextIOWrapper|\bH\b|\bopen\b|_dump_registry|weakref|__del__|memoryview|buffer|Buffer|iter_unpack|\b(_?io\.(?!StringIO|BytesIO)|gc\.|sys\.(?!max|intern))|__traceback__|_frame|exec\(.*yield|\b(locals|globals|vars|dir|super|eval|exec)\b(?!\()', text) or any(
        has(node, ast.Yield, ast.YieldFrom, ast.Await) and has(node, ast.Try, ast.TryStar, ast.With, ast.AsyncWith, ast.YieldFrom, ast.Await) for node in ast.walk(ast.parse(text)) if isinstance(node, FUNCTIONS))


def blur(line):
    return re.sub(r'\d+', '0', line)[:110]


def patterns(*paths):
    lines = [line for path in paths if os.path.exists(path) for line in open(path).read().split('\n') if line and line[0] != '#']
    return re.compile('|'.join(f'(?:{line})' for line in lines) or '$^$', re.S)


def save(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(draft := f'{WORK}/.{os.getpid()}', 'w') as file:
        file.write(text)
    os.replace(draft, path)


def load(path):
    with open(path) as file:
        header, _, text = file.read().partition('\n')
    return json.loads(header[1:]), re.sub('(?m)^#.*\n', '', text).strip('\n')


Outcome = collections.namedtuple('Outcome', 'kind signature expected actual detail', defaults=[''])


class Worker:
    def __init__(self, role):
        self.role, self.engines, self.corpus, self.known_files = role, {}, [], set()
        self.counts, self.seen, self.started, self.spent = collections.Counter(), collections.Counter(), time.time(), 0
        self.switch(choice(TOPICS[role]))

    def switch(self, topics):
        for engine in self.engines.values():
            engine.close()
        self.engines, self.topics, self.known = {}, topics.split(), patterns(HERE + '/known.txt', WORK + '/muted.txt')
        self.modules = BASIC.split() + self.topics + ['test.support.os_helper'] * ('test.support' in topics) + ['twins'] * (self.role == 'twin')

    def engine(self, name):
        if self.role == 'script' and name != 'explorer' and '=' not in name:  # The interpreter is the reference.
            name = 'useJIT=0' + f' slowPathAllocsBetweenGCs={name[5:]}0 useConcurrentGC=0 numberOfGCMarkers=1' * (name[:5] == 'plain')
        if name not in self.engines:
            options = dict(option.split('=') for option in name.split() if '=' in option)
            self.engines[name] = (
                Engine('cov', self.modules, dict(PYTHONMALLOC='mimalloc', MIMALLOC_ARENA_RESERVE='65536'), coverage='reference', milliseconds=150, limits_address_space=True) if name == 'reference'
                else Engine('arb', self.modules, dict(ASAN_OPTIONS='detect_leaks=0:abort_on_error=1:allocator_may_return_null=1:max_allocation_size_mb=500:symbolize=0:quarantine_size_mb=16'), milliseconds=1500) if name == 'arbiter'
                else Engine('plain', self.modules, dict(PYTHONHASHSEED=name[5:], PYTHONMALLOC=('pymalloc', 'malloc', 'pymalloc_debug')[int(name[5:]) % 3]), limits_address_space=True) if name[:5] == 'plain'
                else Engine(*(('subject', self.modules + ['js'], dict(BUN_JSC_useJIT='0')) if self.role == 'script' else ('plain', self.modules)), script='explore.py', milliseconds=150, limits_address_space=self.role != 'script') if name == 'explorer'
                else Engine(CANDIDATE or 'subject', self.modules, {'BUN_JSC_' + k: v for k, v in options.items() if k not in ('random', 'exit', 'patient')} | ({'PYTHONHASHSEED': None} if 'random' in options else {}), coverage=not CANDIDATE and 'subject', milliseconds=15000 if 'patient' in options else 1500, megabytes=900))
        return self.engines[name]

    # Judging

    def execute(self, text, lane):
        source = 'exit' * ('exit=' in lane) + '\n' + lift(text)
        expected = self.engine('reference').run(source)
        if expected.status >= TOO_TALKATIVE or expected.status == 256:
            return Outcome('useless', '', expected, None)
        actual = self.engine(lane).run(source)
        is_comparable = not expected.status & 255 and 'Loans' not in lane and not INCOMPARABLE.search(text) and not (self.role == 'script' and re.search('Recursion|RangeError|random=', expected.log + actual.log + lane))
        is_comparable = is_comparable and not (self.role == 'twin' and (len(expected.log) > 50000 or '\nend' not in expected.log or sees_deaths_or_frames(text) or re.search(r'(?m)^incomparable|forwarder|<lambda>.<locals>.<lambda>|should return None|Recursion|already executing|fd=|name=\d|Bad file|line_buffering', expected.text())))
        if actual.status & 255 and not (actual.status == expected.status and not actual.stderr):
            return Outcome('both' if self.role != 'script' and (expected.status | self.engine('arbiter').run(source).status) & 255 else 'crash', describe_crash(actual), expected, actual)
        if actual.status > TOO_TALKATIVE:
            return Outcome('hang' if is_comparable and expected.microseconds < 30000 and 'BetweenGCs=10' not in lane and 'MemoryError' not in expected.text() else 'useless', f'status {actual.status >> 8}', expected, actual)
        if not is_comparable:
            return Outcome('incomparable', '', expected, actual)
        if expected.log == actual.log and expected.stdout == actual.stdout and expected.status == actual.status or (a := comparable(expected)) == (b := comparable(actual)):
            return Outcome('same', '', expected, actual)
        if self.role == 'twin' and (a := with_deaths_last(a)) == (b := with_deaths_last(b)):
            return Outcome('same', '', expected, actual)
        if (re.search(r'collect\)?\(|exit=|Bun\.gc|\bjs\b.*BetweenGCs', text + lane, re.S) or re.search('(?ms)^collected$.*^collect$', a) or re.search('(?ms)^collected$.*^collect$', b)) and sorted(a.split('\n')) == sorted(b.split('\n')):  # The order of finalizers, for what has survived a collection.
            return Outcome('incomparable', '', expected, actual)
        a, b = next(pair for pair in zip(a.split('\n') + [''], b.split('\n') + ['']) if pair[0] != pair[1])
        if 'MemoryError' in a:
            return Outcome('incomparable', '', expected, actual)
        start = max(0, len(os.path.commonprefix((a, b))) - 30)
        return Outcome('difference', f'{blur(a[:24])} .. {blur(a[start:])} => {blur(b[start:])}', expected, actual, f'{a[start:start + 150]}\n   {b[start:start + 150]}')

    def is_steady(self, text, lane, outcome, effort):
        arrange = (lambda result: sorted(comparable(result).split('\n'))) if self.role == 'script' else comparable
        source, expected = 'exit' * ('exit=' in lane) + '\n' + lift(text), arrange(outcome.expected)
        names = [f'plain{i % (9 if "random" in lane else 3)}' for i in range(1, effort + 1)] + ['arbiter'] * (effort // 3)
        if effort > 2 and 'ordered by address' in self.engine('plain0').run('\n' + lift(normal(Probe().visit(ast.parse(text))))).log:
            return False
        return all(arrange(self.engine(name).run('+' * i + source)) == expected for i, name in enumerate(names))

    def report(self, text, lane, outcome):
        kind, signature = outcome[:2]
        rough = (kind, signature if kind != 'difference' else signature[:50])
        if self.known.search(f'{kind} {signature}'):
            return 'known'
        self.seen[rough] += 1
        if (self.seen[rough] & self.seen[rough] - 1) or self.spent > 20 + .3 * (time.time() - self.started) or (kind != 'difference' and self.seen[rough] > 8):
            return 'skipped'
        start, compares = time.time(), kind in ('difference', 'hang')
        try:
            if compares and not self.is_steady(text, lane, outcome, 4):
                return 'unsteady'
            if kind == 'hang' and self.execute(text, lane + ' patient=1').kind != kind:
                return 'slow'
            family = lambda outcome: (outcome.kind, outcome.signature[:2] if compares else outcome.signature)
            holds = lambda candidate: family(other := self.execute(candidate, lane)) == family(outcome) and not self.known.search(f'{kind} {other.signature}') and (not compares or self.is_steady(candidate, lane, other, 2))
            if is_repeatable := any(holds(text) for _ in range(3)):
                text = reduce(text, holds, True, 25 if kind == 'hang' else 900)
                for simple in 'useJIT=0', 'useJIT=0' + STRESS + '100000', BASELINE + STRESS + '100000':
                    if family(other := self.execute(text, simple)) == family(outcome):
                        lane = simple
                        break
                if family(other := self.execute(text, lane)) == family(outcome):
                    outcome = other
                if compares and not self.is_steady(text, lane, outcome, 12):
                    return 'unsteady'
                if ' is ' in text and compares and self.execute(normal(Identity().visit(ast.parse(text))), lane).kind == 'same' or self.known.search(f'{kind} {outcome.signature}\n{text}'):
                    return 'known'
            words = ' '.join(sorted(set(re.findall(r'[A-Za-z_]\w{2,}', re.sub(r'''\bv\d+|'[^']*'|"[^"]*"''', '', text))))) if compares and is_repeatable else ''
            path = f'{WORK}/findings/{kind}{"" if is_repeatable else "-once"}-{zlib.crc32((outcome.signature[:2 if words else None] + words).encode()):08x}.py'
            if not os.path.exists(path) or len(load(path)[1]) > len(text):
                save(path, f'#{json.dumps(dict(lane=lane, role=self.role, topics=self.topics, signature=outcome.signature, detail=outcome.detail))}\n{text}\n')
            return 'found'
        finally:
            self.spent += time.time() - start

    def keep(self, text, lane, outcome, reduces=True):
        engines = [self.engine(name) for name in ['reference'] * (self.role != 'script' and not outcome.expected.status) + [lane] * (not CANDIDATE and 'useConcurrentJIT=1' not in lane)]
        if not (wanted := [(engine, edges) for engine in engines if (edges := engine.new_edges())]):
            return False
        holds = lambda candidate: all(not engine.run('exit' * ('exit=' in lane) + '\n' + lift(candidate)).status and len(engine.reached(edges)) == len(edges) for engine, edges in wanted)
        if reduces and holds(text):
            smaller = reduce(text, holds, budget=60 if outcome.actual.microseconds > 40000 else 200)
            if (other := self.execute(smaller, lane)).kind in ('same', 'incomparable'):
                text, outcome = smaller, other
        header = dict(lane=lane, role=self.role, topics=self.topics, kind=outcome.kind, time=outcome.actual.microseconds, edges=sum(len(edges) for _, edges in wanted), types=types_in(outcome))
        save(f'{WORK}/corpus/{classify(text)}/{zlib.crc32(text.encode()):08x}{len(text):x}.py', f'#{json.dumps(header)}\n{text}\n')
        return True

    def test(self, text, lane, origin, reduces=True):
        outcome = self.execute(text, lane)
        verdict = outcome.kind
        if verdict in ('same', 'incomparable'):
            verdict = 'new' if self.keep(text, lane, outcome, reduces) else verdict
        elif verdict != 'useless':
            verdict = self.report(text, lane, outcome)
        self.counts[f'{origin} {verdict}'] += 1
        return verdict, outcome

    # Mutating

    def refresh(self):
        for folder in dict(core='core', jit='jit core', script='script core', twin='twin jit core library', syntax='syntax', library='library core')[self.role].split():
            for path in set(glob.glob(f'{WORK}/corpus/{folder}/*.py')) - self.known_files:
                self.known_files.add(path)
                self.corpus.append([*load(path), 0, folder])
        topics = {topic.strip('_').split('.')[0] for topic in self.topics}
        self.weights, total = [], 0
        for header, text, age, folder in self.corpus:
            is_relevant = self.role in (folder, 'twin') and (folder != 'library' or not topics.isdisjoint(re.findall(r'(?m)^(?:import|from) _?(\w+)', text)))
            total += (1 if is_relevant else .002 if folder == 'library' else .1) * (1 if header['kind'] == 'same' or self.role == 'script' else .05) * (4 if self.role == 'twin' and folder in 'twin jit' else 1) / (age + 1) ** 1.5 / (1 + math.log(1 + text.count('\n')) ** 2) / (1 + header['time'] / 30000)
            self.weights.append(total)

    def pick(self, age=.2):
        entry = random.choices(self.corpus, cum_weights=self.weights)[0]
        entry[2] += age
        return Program(entry[1], entry[0]['types'])

    def mutate(self, program, how):
        mutation = Mutation(program, self.pick, self.role)
        try:
            text = getattr(mutation, how)()
            if mutation.holes:
                result = self.engine('explorer').run(mutation.request(text, self.topics))
                text = mutation.assemble(text, result.log, result.status & 255)
            text = text and declare(re.sub(r'\n\s*\n', '\n', text).strip('\n'))
        except (IndexError, SyntaxError, ValueError, RecursionError, MemoryError):
            text = None
        if text and text != program.text and is_valid(text) and not FORBIDDEN.search(text):
            return text
        self.counts[how + ' failed'] += 1

    def fuzz_one(self, lanes):
        parent, mistakes = self.pick(1) if self.corpus and chance(.93) else Program(''), None
        for _ in range(6):
            how = 'explore' if parent.text.count('\n') < 3 and chance(.7) else 'repeat' if self.role == 'jit' and ' in R:' not in parent.text else 'touch' if self.role == 'twin' and classify(parent.text) != 'twin' else weighted(MUTATORS[self.role])
            if text := self.mutate(parent, how):
                verdict, outcome = self.test(text, choice(lanes), how)
                if verdict in ('same', 'new') or (verdict == 'incomparable' and mistakes is None):
                    count = len(re.findall('(?m)^!+(?:Name|Unbound|Recursion)', outcome.actual.log))
                    if (mistakes is None or count <= mistakes) and text.count('\n') < 120 and outcome.actual.microseconds < 300000:
                        parent, mistakes = Program(text, types_in(outcome)), count

    def fuzz(self, number):
        while True:
            lanes, end = [a_lane(self.role) for _ in range(2)], time.time() + 150
            while time.time() < end:
                self.refresh()
                pause = time.time() + 15
                while time.time() < pause:
                    self.fuzz_one(lanes)
                save(f'{WORK}/status/{number}', json.dumps(dict(role=self.role, seconds=time.time() - self.started, counts=self.counts)))
            self.switch(choice(TOPICS[self.role]))


def types_in(outcome):
    return dict(re.findall(r'(?m)^(v\d+) = ([\w.<>]+)', outcome.actual.log))


def classify(text):
    modules = set(re.findall(r'(?m)^ *(?:import|from) ([\w.]+)', text))
    return 'script' if 'js' in modules else 'twin' if re.search(r'\b[JKM]\b', text) else 'jit' if ' in R:' in text else 'syntax' if re.search(r'\bC\(|\bcompile\(|ast\.parse|_tokenize|_symtable', text) else 'library' if modules - {*BASIC.split(), *TOPICS['core'][0].split()} else 'core'


def supervise(role, number):
    while True:
        random.seed()
        try:
            worker = Worker(role)
            worker.fuzz(number)
        except Exception:
            with open(WORK + '/errors.txt', 'a') as file:
                file.write(traceback.format_exc(-2)[-1800:] + '\n')
            worker.switch('')


def run(*arguments):
    roles = dict(core=7, jit=10, library=7, syntax=1, script=1, twin=1) | {role: int(count) for role, count in (argument.split('=') for argument in arguments)}
    roles, processes = [role for role, count in roles.items() for _ in range(count)], {}
    for path in glob.glob(WORK + '/status/*'):
        os.unlink(path)
    while True:
        for number, role in enumerate(roles):
            if number not in processes or not processes[number].is_alive():
                processes[number] = multiprocessing.get_context('fork').Process(target=supervise, args=(role, number), daemon=True)
                processes[number].start()
        time.sleep(5)


def replay_some(group):
    (role, topics, lane), paths = group
    random.seed()
    worker = Worker(role)
    worker.switch(topics)
    for path in paths:
        text = load(path)[1]
        os.replace(path, aside := f'{WORK}/replayed/{os.path.basename(path)}')
        if '/corpus/' not in path:
            worker.seen.clear()
            worker.spent = 0
        try:
            verdict = worker.test(text, lane, 'replay', '/corpus/' not in path)[0]
        except RuntimeError as error:
            verdict = print(error) or 'skipped'
        if verdict == 'skipped' or (verdict == 'found' and '/corpus/' in path):
            os.replace(aside, path)
    worker.switch('')
    return worker.counts


def replay(*folders):
    """For a new build. Drops what has become redundant or has been fixed."""
    if not folders:
        list_symbols()
        for name in glob.glob(WORK + '/*.unseen'):
            os.unlink(name)
    os.makedirs(WORK + '/replayed', exist_ok=True)
    unseen_edges('subject'), unseen_edges('reference')
    groups = collections.defaultdict(list)
    for path in sorted((path for folder in folders or ('corpus/*', 'findings', 'fixed') for path in glob.glob(f'{WORK}/{folder}/*.py')), key=os.path.getsize):
        header = load(path)[0]
        groups[header['role'], ' '.join(header['topics']), header['lane']].append(path)
    pieces = [(key, paths[i::count]) for key, paths in groups.items() for count in [len(paths) // 300 + 1] for i in range(count)]
    with multiprocessing.get_context('fork').Pool(int(os.environ.get('JOBS', os.cpu_count()))) as pool:
        print(dict(sum(pool.imap_unordered(replay_some, sorted(pieces, key=lambda piece: -len(piece[1]))), collections.Counter())))


def status():
    table, seconds = collections.defaultdict(collections.Counter), collections.Counter()
    for path in glob.glob(WORK + '/status/*'):
        entry = json.load(open(path))
        seconds[entry['role']] += entry['seconds']
        for key, count in entry['counts'].items():
            for row in (entry['role'], ''), ('', key.split()[0]):
                table[row][key.split()[1]] += count
    for row, counts in sorted(table.items()):
        print(f'{"".join(row):12}{counts.total():9}', f'{counts.total() / seconds[row[0]]:5.0f}/s' if row[0] else ' ' * 7, *(f'{verdict} {100 * count / counts.total():.1f}%' for verdict, count in sorted(counts.items())))
    print({name: (1 << 24) - int.from_bytes(unseen_edges(name)).bit_count() for name in ('subject', 'reference')}, {folder: len(os.listdir(f'{WORK}/corpus/{folder}')) for folder in os.listdir(WORK + '/corpus')},
          dict(collections.Counter(name.rpartition('-')[0] for name in os.listdir(WORK + '/findings'))))


def findings(pattern='', limit='40'):
    """Without a pattern: what has not been shown yet."""
    known, groups = patterns(HERE + '/known.txt', WORK + '/muted.txt'), collections.defaultdict(list)
    with open(WORK + '/shown.txt', 'a+') as file:
        shown = set() if file.seek(0) or pattern else set(file.read().split())
        for path in glob.glob(WORK + '/findings/*.py'):
            name, (header, text) = os.path.basename(path)[:-3], load(path)
            if name not in shown and re.search(pattern, f'{name} {header}\n{text}') and not known.search(f'{name.split("-")[0]} {header["signature"]}\n{text}'):
                groups[header['signature'].rpartition(' .. ')[2] if len(header['signature']) > 120 else name].append((len(text), name, header, text))
        for entries in sorted(map(sorted, groups.values()), key=lambda entries: (entries[0][1][0] == 'd', entries[0]))[:int(limit)]:
            _, name, header, text = entries[0]
            lane = re.sub(r'threshold\w+(Soon|Long\w+|JITA\w+)=\d+ ?|validateGraph=1 |useConcurrentJIT=0 |threshold|Python|AfterWarmUp|Lifetimes|^useJIT=0$', '', header['lane'])
            print(f'== {name} ({len(entries)}) {lane}\n{re.sub(r"(?m)^import .*\n", "", text)[:1200]}\n-- {header.get("detail") or header["signature"]}'.replace(', NoneType , NoneType )', ')').replace(' __suppress_context__=bool False', ''))
            file.write(''.join(entry[1] + '\n' for entry in entries))
    print(len(groups))


def is_fixed(path):
    header, text = load(path)
    worker = Worker(header['role'])
    worker.switch(' '.join(header['topics']))
    try:
        return all(worker.execute(text, header['lane']).kind in ('same', 'incomparable') for _ in range(3))
    except RuntimeError:
        return False
    finally:
        worker.switch('')


def check():
    """Puts aside what has been fixed."""
    os.makedirs(WORK + '/fixed', exist_ok=True), list_symbols()
    with multiprocessing.get_context('fork').Pool(12) as pool:
        paths = glob.glob(WORK + '/findings/*.py')
        fixed = [path for path, result in zip(paths, pool.map(is_fixed, paths)) if result and '-once-' not in path]
    for path in fixed:
        os.replace(path, path.replace('/findings/', '/fixed/'))
    print(len(fixed), 'of', len(paths))


def attempt(path, *options):
    header, text = load(path if os.path.exists(path) else glob.glob(f'{WORK}/*/*{path}*')[0])
    worker = Worker(header['role'])
    worker.switch(' '.join(header['topics']))
    kind, signature, expected, actual, _ = worker.execute(text, ' '.join(options) or header['lane'])
    print(text, kind, signature, *list(difflib.unified_diff(*(comparable(result).split('\n') if result else [] for result in (expected, actual)), lineterm='', n=2))[2:30], actual and actual.stderr, sep='\n')
    save(WORK + '/program.py', '\n' + lift(text))
    worker.switch('')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *arguments: sys.exit())
    for folder in 'corpus', 'findings':
        os.makedirs(f'{WORK}/{folder}', exist_ok=True)
    {'run': run, 'replay': replay, 'status': status, 'findings': findings, 'check': check, 'try': attempt}[sys.argv[1]](*sys.argv[2:])
