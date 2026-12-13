# Constants, and what programs must stay away from.
import keyword, marshal, os, random, re

random = random.Random()
choice, randrange = random.choice, random.randrange


def chance(probability):
    return random.random() < probability


def weighted(table):
    return random.choices(list(table), table.values())[0]


def some(function, low, high):
    return [function() for _ in range(random.randint(low, high))]


# Results that depend on the implementation or the machine: only crashes count.
INCOMPARABLE = re.compile(r'''\b(id|getrefcount|getsizeof|__sizeof__|get_objects|get_referrers|get_referents|get_count|get_stats|get_freeze_count|is_tracked|set_debug|set_threshold|callbacks|enable|unfreeze|getallocatedblocks|
    getunicodeinternedsize|_is_interned|_is_immortal|__subclasses__|__basicsize__|__itemsize__|__dictoffset__|__weakrefoffset__|__flags__|buffer_info|get_cache_token|_co_code_adaptive|adaptive|co_zombieframe|
    implementation|version|builtin_module_names|modules|path_importer_cache|_git|_jit|executable|environb?|urandom|getrandom|SystemRandom|now|today|utcnow|perf_counter\w*|monotonic\w*|process_time\w*|thread_time\w*|time_ns|time\.time|
    getpid|get_ident|get_native_id|getrusage|times|uuid\d|mkd?s?temp|fileno|tracemalloc|_tracemalloc|_debugmallocstats|_clear_\w+_caches?|_current_frames|_current_exceptions|f_back|f_builtins|__loader__|__spec__|__file__|
    __builtins__|Thread|start_new|start_new_thread|LOG_MASK|LOG_UPTO|start_joinable_thread|Timer|setitimer|alarm|stack|(?<!void )Bun\.gc|addressof|cache_token|_get_dump|getswitchinterval|_getframemodulename|\w*_VERSION\w*|\w*_version\w*|version_info|openssl_\w+|algorithms_available|
    set_nomemory|get_default_verify_paths|sched_\w+|getpriority|getpgid|getsid|getweakrefcount|getweakrefs|cbrt|inject_memory_error\w*|py_get\w+|__map_\w+|_testmultiphase|_testsinglephase|__main__|capture_locals|has_inline_values|iter_builtin_types|get_static_builtin_types|unicode_GET_CACHED_HASH|zlib\.compress\w*|gzip|(?<!loads\()marshal\.dumps?|marshal\.dumps\(.*\)\.\w+|ZstdCompressor|ZstdFile|zstd\.(compress|open)|train_dict|finalize_dict|meta_path|path_hooks|platform|sysconfig|EXTENSION_SUFFIXES|extension_suffixes|_lsprof|cProfile|profiling|st_\w+|f?l?stat|f?statvfs|_path_created|sysconf|confstr|getloadavg|flags|get_configs?|config_get\w*)\b'''.replace('\n    ', ''))
# These crash any implementation, leave the program, or wait.
FORBIDDEN = re.compile(r'''\b(ctypes|_ctypes|abort|_exit|faulthandler|raise_signal|pthread_kill|kill|killpg|interrupt_main|pthread_getcpuclockid|sleep|input|help|breakpoint|pdb|subprocess|script_helper|multiprocessing|assert_python_\w+|spawn_python|fork\w*|
    _sre|co_code|_co_code|CodeType|co_consts|co_names|co_varnames|co_stacksize|co_nlocals|co_exceptiontable|co_freevars|co_cellvars|co_\w*argcount|co_flags|setrlimit|prlimit|stack_size|fatal_error|crash\w*|pymem_\w+|check_pyobject_\w+|pause|sigwait\w*|
    ioctl|fcntl|closerange|dup2|bigmemtest|bigaddrspacetest|_2G|_4G|_1G|precisionbigmemtest|infinite_recursion|exceeds_recursion_limit|get_c_recursion_limit|run_with_limited_c_stack|target|__globals__|__closure__\w|_interpreters|
    run_in_subinterp\w*|remote_exec|activate_stack_trampoline|tkinter|_tkinter|curses|_curses|readline\.\w+|load_extension|serve_forever|set_wakeup_fd|assemble_code_object|optimize_cfg|compiler_\w+|new_instruction_sequence|reset_path_config)\b'''.replace('\n    ', ''))

EDGES = [7, 8, 15, 16, 24, 29, 30, 31, 32, 33, 47, 51, 52, 53, 54, 60, 62, 63, 64, 65, 90, 127, 128, 256, 1023, 1024]
FLOATS = '''0.0 -0.0 1.0 -1.0 0.5 1.5 2.5 -2.5 0.1 3.0 1e+16 1e+22 1e-05 1e+100 1e308 1.7976931348623157e+308 5e-324 2.2250738585072014e-308 1e999 -1e999 1e999-1e999 2147483648.0 -2147483649.0 2251799813685248.0
    2251799813685247.0 4503599627370496.0 9007199254740992.0 9007199254740993.0 9.223372036854776e+18 0.9999999999999999 123456.789 255.0 1e-300'''.split()
CHARACTERS = 'aabcxyzAZ019 _-+.,:;%{}[]()<>!=*/\\\'"#@^$|?&~\n\r\t\0\x0b\x0c\x1c\x7f\x80\x85\xa0\xb5\xdf\xe9\xffĀİıǅ́Σς٠ሴ €あ中가\ud800􏰀\udc80\udfffﬁ﻿￿\U00010000\U0001d7ce\U0001f600\U000e0100\U0010ffff'
STRINGS = ['', 'a', 'b', 'c', 'ab', 'abc', ' a b ', 'a,b,c', 'A', '0', '12', '-1', '1.5', '1e3', '0x1f', '1_0', 'nan', 'inf', '1j', 'a\nb\r\nc', '%s', '%d %r', '%(a)s', '{}', '{0}{a}', '{0!r:>{1}}', '{0.a}{0[0]}', 'caf\xe9', '€', '\U0001f600',
           'a\ud800', '😀', 'Hello World', '__class__', '__dict__', 'x' * 40, '\0', 'a.b', '>10', '08.3f', ',d', '_x', '#o', '^+', 'z.1e', '%', 'n', 's']
NAMES = 'a a a b b c d e __class__ __dict__ __doc__ __name__ __qualname__ __module__ __annotations__ __wrapped__ __slots__ __weakref__ __init__ __call__ __len__ __eq__ __hash__ __iter__ __getitem__ __add__ __get__ __set__ __getattr__ __del__'.split()
ENCODINGS = '''utf-8 ascii latin-1 utf-16 utf-16-le utf-16-be utf-32 utf-32-le utf-32-be utf-7 utf-8-sig unicode_escape raw_unicode_escape cp1252 cp437 koi8-r idna punycode iso8859-15 UTF8 L1 euc_jp shift_jis gb18030 gbk big5 big5hkscs euc_kr cp949
    iso2022_jp iso2022_kr hz johab euc_jis_2004 shift_jisx0213 cp932 cp950 gb2312 iso2022_jp_2 iso2022_jp_3 iso2022_jp_ext hex base64 rot13 undefined charmap locale x'''.split()
ERRORS = 'strict ignore replace backslashreplace xmlcharrefreplace namereplace surrogateescape surrogatepass x'.split()
TOKENS = keyword.kwlist + keyword.softkwlist + '''( ) [ ] { } , : ; . ... = := == != <> < > <= >= + - * / // % ** @ & | ^ ~ << >> += -= *= **= //= @= -> ! ? $ ` \\ # ' " \'\'\' """ f' f" t' rb' u' !r {{ }} 0 1 00 01 0x 0b2 1_ 1e 1j 1.a x y print exec __debug__
    __class__ * ** *x **x x= /, *, lambda: yield await async \xe9 ℘ ﬁ   \\N{DIGIT \\x \\u12 \\777'''.split() + ['\n', '\n ', '\n  ', '\n\t', '\\\n', '\r', '\x0c', '\0', ' ', 'not in', 'is not', 'except*', 'yield from', 'async for', 'lazy import', '# type: int\n']
BINARY = '+ + + - - * * / // % ** << >> & | ^ @'.split()
COMPARE = ['==', '==', '!=', '<', '<', '<=', '>', '>=', 'in', 'not in']

try:
    with open(os.path.join(os.environ.get('FUZZ_WORK', '/fuzz'), 'harvest.marshal'), 'rb') as file:
        CALLS, POOLS = marshal.load(file)  # Joined, so that a fork does not have to copy many objects.
except FileNotFoundError:
    CALLS, POOLS = {}, {}


def line_of(text):
    start = text.rfind('\n', 0, randrange(len(text))) + 1
    return text[start:text.find('\n', start)]


def an_int():
    if chance(.6):
        return randrange(-2, 9)
    return randrange(-300, 300) if chance(.3) else choice((1, 1, -1)) * ((1 << choice(EDGES)) + randrange(-2, 3)) if chance(.85) else random.getrandbits(choice(EDGES)) * choice((1, -1))


def from_pool(kind, topic):
    pool = POOLS.get(kind + (topic if chance(.85) else '')) or POOLS.get(kind)
    return pool and eval(line_of(pool))


def a_str(topic=''):
    if chance(.55 if topic else .15) and (result := from_pool('s', topic)) is not None:
        return havoc(result, topic) if chance(.25) else result
    return choice(STRINGS) if chance(.7) else ''.join(some(lambda: choice(CHARACTERS), 1, 5)) if chance(.8) else choice(STRINGS) * randrange(2, 300)


def some_bytes(topic=''):
    if chance(.55 if topic else .15) and (result := from_pool('b', topic)) is not None:
        return havoc(result, topic) if chance(.25) else result
    return a_str(topic).encode('utf-8', 'surrogatepass') if chance(.7) else random.randbytes(choice((1, 2, 3, 4, 8, 16, 33)))


def havoc(text, topic=''):
    if isinstance(text, bytes):
        return havoc(text.decode('latin-1'), topic).encode(choice(('latin-1', 'latin-1', 'utf-8')), 'ignore')
    for _ in range(choice((1, 1, 1, 2, 4))):
        parts = re.findall(r'\w+|\s+|.', text, re.S) if chance(.5) else list(text)
        i = randrange(len(parts) + 1)
        j = min(len(parts), i + choice((0, 0, 1, 1, 1, 2, 5)))
        match randrange(9):
            case 0: new = ''
            case 1: new = choice(CHARACTERS)
            case 2: new = choice(TOKENS) + ' ' * chance(.5)
            case 3: new = ''.join(parts[i:j]) * choice((2, 2, 3, 10, 70))
            case 4: new = choice(parts or 'a')
            case 5: new = str(an_int())
            case 6: new = chr(randrange(256))
            case 7: new = ''.join(chr(ord(c) ^ 1 << randrange(8)) for c in ''.join(parts[i:j]))
            case 8:
                other = from_pool('s', topic) or 'a'
                new = other[(k := randrange(len(other))):k + randrange(1, 12)]
        text = ''.join(parts[:i]) + new + ''.join(parts[j:])
    return text[:3000]


def literal(value):
    text = ascii(value)
    return f'({text})' if text[0] == '-' else text
