# Runs programs in a jail, with Fuzzilli's libreprl and libcoverage.
import ctypes, functools, itertools, mmap, os, re, shutil, subprocess
from ctypes import POINTER, byref, c_char_p, c_int, c_uint32, c_uint64, c_void_p

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get('FUZZ_WORK', '/tmp/python-fuzz')
CANDIDATE = os.environ.get('FUZZ_CANDIDATE')  # An installation without coverage, for `check`, `try` and `run`.
TOO_TALKATIVE, TOO_SLOW, BLOCKED, TOO_BIG = (code << 8 for code in range(249, 253))
library = ctypes.CDLL(WORK + '/fuzzilli.so')
library.reprl_create_context.restype = c_void_p
for name in 'fetch_stdout', 'fetch_stderr', 'fetch_fuzzout', 'get_last_error':
    getattr(library, 'reprl_' + name).restype = c_char_p
free = ctypes.CDLL(None).free
numbers = itertools.count()


class Context(ctypes.Structure):
    _fields_ = [('id', c_int), ('tracks', c_int), ('virgin', c_void_p), ('crash', c_void_p), ('count', c_uint32), ('size', c_uint32), ('found', c_uint32), ('shared', c_void_p), ('counts', c_void_p)]


class Edges(ctypes.Structure):
    _fields_ = [('count', c_uint32), ('indices', POINTER(c_uint32))]

    def take(self):
        result = self.indices[:self.count]
        free(self.indices)
        return result


@functools.cache
def unseen_edges(name):
    """The bitmap that all workers share."""
    file = os.open(f'{WORK}/{name}.unseen', os.O_RDWR | os.O_CREAT)
    if not os.fstat(file).st_size:
        os.write(file, b'\xfe' + b'\xff' * ((1 << 21) - 1))
    return mmap.mmap(file, 1 << 21)


@functools.cache
def prefix():
    return os.path.realpath(f'{WORK}/{CANDIDATE or "subject"}')


class Result:
    __slots__ = 'status', 'log', 'stdout', 'stderr', 'microseconds'

    def text(self):
        return f'{self.log}\n{self.stdout}\nstatus {self.status}'


class Engine:
    def __init__(self, installation, modules, environment={}, script='target.py', milliseconds=300, megabytes=600, coverage=None, limits_address_space=False):
        self.context = c_void_p(library.reprl_create_context())
        self.coverage = coverage and Context(id=next(numbers))
        command = [shutil.which('bwrap'), *'--unshare-all --die-with-parent --as-pid-1 --new-session --hostname jail --proc /proc --dev /dev --size 50000000 --tmpfs /tmp --chdir /tmp --tmpfs /fuzz'.split()]
        home = os.path.realpath(f'{WORK}/{installation}')
        program = os.path.realpath(home + '/libexec/python3.15')
        visible = ['/usr', '/lib', '/lib64', '/bin', *('/etc/' + name for name in 'ld.so.cache passwd group localtime services protocols'.split()), program]
        for source, target in [(path, path) for path in visible] + [(home, prefix())] + [(f'{place}/{name}', '/fuzz/' + name) for place in (HERE, WORK) for name in os.listdir(place) if name.endswith(('.py', '.so', '.marshal'))]:
            command += ['--ro-bind-try', source, target]
        environment = dict(PYTHONHASHSEED='0', PYTHON_COLORS='0', LC_ALL='C.UTF-8', HOME='/tmp', TERM='dumb', BUN_INSTALL=os.path.dirname(os.path.dirname(prefix())), DO_NOT_TRACK='1', BUN_ENABLE_CRASH_REPORTING='0') | environment
        if coverage:
            library.cov_initialize(byref(self.coverage))
            environment['SHM_ID'] = key = f'shm_id_{os.getpid()}_{self.coverage.id}'
            command += ['--bind', '/dev/shm/' + key, '/dev/shm/' + key]
        command += ['--remount-ro', '/dev', '--remount-ro', '/fuzz', '--remount-ro', '/', prefix() + '/bin/python3.15', '-s', '/fuzz/' + script, '--serve', str(milliseconds), str(megabytes), str(+limits_address_space), *modules]
        strings = lambda items: (c_char_p * (len(items) + 1))(*(item.encode() for item in items))
        library.reprl_initialize_context(self.context, strings(command), strings([f'{k}={v}' for k, v in environment.items() if v is not None]), 1, 1)
        self.timeout, self.environment = milliseconds * 20000, environment
        if (first := self.run("0, 0, 0, '', (), {}")).status:
            raise RuntimeError(f'{installation} {environment}: {first.text()} {first.stderr}')
        if coverage:
            library.cov_finish_initialization(byref(self.coverage), 0)
            self.unseen = unseen_edges(coverage)
            self.coverage.virgin = ctypes.addressof(ctypes.c_char.from_buffer(self.unseen))
            self.bits = (ctypes.c_uint8 * self.coverage.size).from_address(self.coverage.shared + 4)

    def run(self, source):
        data, result = source.encode(), Result()
        for _ in range(3):
            if self.coverage:
                library.cov_clear_bitmap(byref(self.coverage))
            result.status = library.reprl_execute(self.context, data, c_uint64(len(data)), c_uint64(self.timeout), byref(c_uint64()), 0)
            if result.status >= 0:
                break
        else:
            raise RuntimeError(self.environment, library.reprl_fetch_stdout(self.context), library.reprl_fetch_stderr(self.context))
        result.log, _, time = library.reprl_fetch_fuzzout(self.context).decode('latin-1').rpartition('\n')
        result.microseconds = int(time) if time.isdecimal() else 0
        result.stdout = library.reprl_fetch_stdout(self.context).decode('latin-1')
        result.stderr = library.reprl_fetch_stderr(self.context).decode('latin-1')
        return result

    def new_edges(self):
        library.cov_evaluate(byref(self.coverage), byref(edges := Edges()))
        return edges.take() if edges.count else ()

    def all_edges(self):
        library.cov_get_current_edges(byref(self.coverage), byref(edges := Edges()))
        return edges.take()

    def reached(self, edges):
        return [edge for edge in edges if self.bits[edge >> 3] >> (edge & 7) & 1]

    def forget(self, edges):
        for edge in edges:
            self.unseen[edge >> 3] |= 1 << (edge & 7)

    def close(self):
        library.reprl_destroy_context(self.context)
        if self.coverage:
            library.cov_shutdown(byref(self.coverage))
            ctypes.CDLL(None).munmap(c_void_p(self.coverage.shared), 1 << 21)
