// What the test modules need of Include/internal. The prototypes are appended by build.py.
#pragma once
#include <stddef.h>
#include <stdbool.h>
#include <sys/time.h>
PyAPI_FUNC(intptr_t) _PyRuntime_Inspect(const char *what, const void *object);
#define _PyThreadState_GET PyThreadState_GetUnchecked
#define _PyInterpreterState_GET PyInterpreterState_Get
#define _PyInterpreterState_Main PyInterpreterState_Main
#define _Py_IsMainInterpreter(interp) ((interp) == PyInterpreterState_Main())
#define _Py_get_machine_stack_pointer() ((uintptr_t)__builtin_frame_address(0))
#define _PyOS_STACK_MARGIN_BYTES ((size_t)_PyRuntime_Inspect("stack_margin", 0))
#define _PyOS_MIN_STACK_SIZE (_PyOS_STACK_MARGIN_BYTES * 3)
#define _PyThreadStateImpl PyThreadState
#define _PyType_HasFeature PyType_HasFeature
#define _PyTuple_ITEMS(op) PySequence_Fast_ITEMS(op)
#define _PyLong_IsSmallInt(op) PyUnstable_IsImmortal((PyObject *)(op))
#define _PyFunction_GET_BUILTINS(f) (((PyFunctionObject *)(f))->func_builtins)
#define _PyObject_HasDeferredRefcount(op) 0
#define _PyObject_XDecRefDelayed Py_XDECREF
#define _PyDict_HasSplitTable(op) _PyRuntime_Inspect("split", op)
#define _PyFrame_GetFunction(f) ((PyFunctionObject *)_PyRuntime_Inspect("function", f))
#define _Py_LATIN1_CHR(c) PyUnicode_FromOrdinal(c)
#define _PyOnceFlag_CallOnce(flag, fn, arg) ((flag)->v ? 0 : ((flag)->v = !fn(arg)) ? 0 : -1)
#define _PY_NSMALLPOSINTS 1025
#define _Py_MAX_UNICODE 0x10ffff
#define SHARED_KEYS_MAX_SIZE 30
#define ADAPTIVE_WARMUP_VALUE 1
#define ADAPTIVE_COOLDOWN_VALUE 52
enum { CODE_MAX_WATCHERS = 8, FUNC_MAX_WATCHERS = 8, CONTEXT_MAX_WATCHERS = 8 };
enum { _PyInterpreterState_WHENCE_UNKNOWN, _PyInterpreterState_WHENCE_RUNTIME, _PyInterpreterState_WHENCE_LEGACY_CAPI, _PyInterpreterState_WHENCE_CAPI, _PyInterpreterState_WHENCE_XI };
enum { _PyThreadState_WHENCE_EXEC = 5, _PyXIDATA_XIDATA_ONLY = 0, _PyXIDATA_FULL_FALLBACK = 1 };
typedef enum { _Py_ADD_PENDING_SUCCESS = 0, _Py_ADD_PENDING_FULL = -1 } _Py_add_pending_call_result;
typedef int (*_Py_pending_call_func)(void *);
typedef struct _PyInterpreterFrame _PyInterpreterFrame;
typedef struct _xidata _PyXIData_t;
typedef int xidata_fallback_t;
typedef unsigned char _PyLocals_Kind;
typedef struct { void *words[2]; } PyGC_Head;
struct PyBytesWriter { char small_buffer[256]; PyObject *obj; };
PyAPI_DATA(PyObject *) PyExc_InterpreterError;
PyAPI_DATA(PyObject *) PyExc_InterpreterNotFoundError;
typedef struct { PyTime_t numer, denom; } _PyTimeFraction;
