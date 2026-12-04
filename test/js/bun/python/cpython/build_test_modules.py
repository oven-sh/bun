# Builds the C test modules of CPython, with few edits, for the installation that runs this. CC is a clang.
import sysconfig, tempfile, re, subprocess, sys, os
from concurrent.futures import ThreadPoolExecutor
H = os.path.dirname(os.path.abspath(__file__)); C = os.path.normpath(H + '/../../../../../vendor/cpython') + '/'; M = C + 'Modules/'; W = tempfile.mkdtemp() + '/'; OUT = sysconfig.get_config_var('DESTSHARED') + '/'; X = []
os.makedirs(OUT, exist_ok=True)
I = subprocess.check_output([sys.executable, '-c', 'import sysconfig, subprocess; p = sysconfig.get_path("include"); subprocess.run(["true", p]); print(p)'], text=True).strip()
ask = lambda what, x: '_PyRuntime_Inspect("%s", %s)' % (what, x)
body = lambda name, new: (r'(?s)(\n%s\([^{;]*\{).*?\n\}\n' % name, r'\1 ' + new + ' }\n')
SKIP = 'PyErr_SetString(PyImport_ImportModuleAttrString("unittest", "SkipTest"), "tests the data structures of CPython"); return NULL;'
EDITS = {
    'watchers.c': [body('clear_context_stack', 'return (PyObject *)' + ask('clear_context', 0) + ';')],
    'object.c': [('object.ob_refcnt = 1', 'Py_SET_REFCNT(&object, 1)'), ('object.ob_type = &PyBaseObject_Type', 'Py_SET_TYPE(&object, &PyBaseObject_Type)')],
    '_testcapi/import.c': [('.*= tstate->current_frame;', ''), ('tstate->current_frame = NULL', 'PyThreadState *other = PyThreadState_New(tstate->interp); PyThreadState_Swap(other)'),
        ('tstate->current_frame = saved', 'PyObject *exc = PyErr_GetRaisedException(); PyThreadState_Swap(tstate); PyThreadState_Clear(other); PyThreadState_Delete(other); PyErr_SetRaisedException(exc)')],
    '_testinternalcapi.c': [('tstate->py_recursion_limit - tstate->py_recursion_remaining', ask('depth', 0)), (r'(\w+)->(c_stack_\w+|feature_flags|ceval.own_gil|id_refcount|co_framesize|co_nlocalsplus)', ask(r'\2', r'\1')),
        (r'(\w+)->(co_localsplusnames|md_state_\w+)', '(void *)' + ask(r'\2', r'\1')), (r'_PyLocals_GetKind\(co->co_localspluskinds, offset\)', 'PyBytes_AS_STRING(%s)[offset]' % ask('co_localspluskinds', 'co')),
        (r'interp->(dict_state|opt_config)\.\w+', '4000'), (r'PyInterpreterState_Get\(\)->gc.heap_size', ask('gc.heap_size', 0)), (r'PyStackRef_FunctionCheck\(f->f_funcobj\)', '1'), (r'\(\(PyFrameObject \*\)frame\)->f_frame', '(void *)frame'), ('PyObject, ob_type', 'PyObject, _ob_type'), ('interp->threads.head', 'PyInterpreterState_ThreadHead(interp)'),
        (r'\(\(PyFunctionObject\*\)func\)->vectorcall = vectorcall_nop', 'PyFunction_SetVectorcall((void *)func, vectorcall_nop)'), ('PyModuleObject', 'PyObject'), (r'_PyRuntime.interpreters.next_id', ask('next_id', 0)),
        (r'_Py_atomic_exchange_ptr\(&tstate->async_exc, ki\);\n.*', 'ki; PyThreadState_SetAsyncExc(tstate->thread_id, ki);'), (r'_PyObject_InlineValues\(obj\)->valid', ask('inline', 'obj')),
        *[body(name, SKIP) for name in 'get_rare_event_counters reset_rare_event_counters set_eval_frame_interp get_eval_frame_stats record_eval_interp test_hashtable new_hamt get_object_dict_values has_split_table get_getpath_codeobject test_reset_path_config'.split()], (r'.*_Init_(Lock|CriticalSection)\(.*', 'if (0) {')],
}
WHOLE = 'modsupport bitutils hashtable time complexobject'.split()
def internal_headers():
    os.makedirs(W + 'i/internal', exist_ok=True); text = ''
    for name in os.listdir(C + 'Include/internal'):
        if name.endswith('.h'):
            s = open(C + 'Include/internal/' + name).read(); whole = name[7:-2] in WHOLE; text += s * (not whole)
            open(W + 'i/internal/' + name, 'w').write(s if whole else '#include "all.h"')
    used = set(re.findall(r'\w+', subprocess.check_output('cat _test*.c _test*/*.c _test*/clinic/* clinic/_test* ' + os.environ.get('MORE', ''), shell=True, cwd=M, text=True, errors='replace'))); own = open(H + '/internal.h').read()
    types = [re.search(r'typedef (struct|enum)[ \w]*\{((?!\ntypedef).)*?\n\} %s;' % t, text, re.S)[0] for t in '_PyCode_var_counts_t _PyCompile_CodeUnitMetadata _Py_error_handler'.split()]
    open(W + 'i/internal/all.h', 'w').write('\n'.join([own, *types, *[m[0] for m in re.finditer(r'PyAPI_FUNC\([^)]*\)\s*(\w+)\([^;]*;', text) if m[1] in used and '#define ' + m[1] not in own and not re.search(r'StackRef|CODEUNIT|Executor|Mutex|PyEvent|PyThread_|UOp|Arena|Backoff|_Py_[A-Z]\w*Context|PyListDefault|_PyErr_Stack|PyGenObj|Cache|PyLazy|PyAsyncGen', m[0])]]))
def compile(path):
    o = W + path.replace('/', '-') + '.o'; d = os.path.dirname(path)
    for k, edits in EDITS.items():
        if path.endswith('/' + k) and 'limited' not in path:
            s = open(path).read()
            for a, b in edits: s, n = re.subn(a, b, s); n or print('NO MATCH', a)
            open(path := o[:-2], 'w').write(s)
    p = subprocess.run([os.environ.get('CC', 'clang'), *X, '-g', '-O1', '-fPIC', '-w', '-ferror-limit=0', '-I' + I, '-I' + W + 'i', '-I' + W + 'i/internal', '-I' + d, '-I' + M, '-c', path, '-o', o], capture_output=True, text=True)
    return o, re.findall(r'.*error: .*', p.stderr)
internal_headers()
for name, files in re.findall(r'^@\w+@(\w*(?:test|xx)\w*) (.*)', open(M + 'Setup.stdlib.in').read(), re.M):
    if sys.argv[1:] and name not in sys.argv: continue
    files = [M + f for f in files.split() if not re.search('test_lock|test_critical|/interpreter', f)]
    r = list(ThreadPoolExecutor(32).map(compile, files)); errors = [e.replace(C, '') for o, d in r for e in d]
    print(name, len(errors), *errors[:int(os.environ.get('N', 40))], sep='\n  ')
    if not errors:
        so = OUT + name + '.abi3t.so'; subprocess.run([os.environ.get('CC', 'clang'), *X, '-shared', '-o', so, *[o for o, d in r]])
        have = set(subprocess.check_output(f'nm -D --defined-only {sys.base_prefix}/libexec/python3.15 | cut -c20- | cut -d@ -f1', shell=True, text=True).split())
        print('  missing:', *sorted(s for s in re.findall(r' U (_?Py\w+)', subprocess.check_output(['nm', '-D', so], text=True)) if s not in have))
if not sys.argv[1:] or '_testembed' in sys.argv:
    EDITS['_testembed.c'] = [('#include <inttypes.h>', """#include <inttypes.h>
#include <pthread.h>
#include <unistd.h>
typedef struct { _Atomic int v; } PyEvent; typedef pthread_t PyThread_handle_t, PyThread_ident_t;
static void _PyEvent_Notify(PyEvent *e) { e->v = 1; }
static void PyEvent_Wait(PyEvent *e) { PyThreadState *t = PyThreadState_GetUnchecked() ? PyEval_SaveThread() : 0; while (!e->v) usleep(500); if (t) PyEval_RestoreThread(t); }
#define PyThread_start_joinable_thread(f, a, i, h) pthread_create(h, 0, (void *)f, a)
#define PyThread_join_thread(h) pthread_join(h, 0)
#define PyThread_detach_thread pthread_detach
"""), (r'rt_preconfig = &_PyRuntime.preconfig;\n.*\n.*', ''), (r'assert\(_PyInterpreterState_GuardCountdown.*', '')]
    os.environ['MORE'] = C + 'Programs/_testembed.c'; internal_headers()
    o, errors = compile(C + 'Programs/_testembed.c'); print('_testembed', *errors[:40], sep='\n  '); errors or os.replace(o, OUT + '_testembed.o')
