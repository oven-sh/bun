// CPython's headers, without what relies on its layout of objects. Modules built for abi3t see no difference.
// The runtime's side is JavaScriptCore/python/PyCAPI*.cpp.

const call = (name: string, argument = "op") => `return ${name}(${argument});`;
const unlessImmediate = (name: string) => `if (!((uintptr_t)op & 0xfffe000000000002)) ${name}(op);`;

const bodies: Record<string, string> = {
  Py_SET_TYPE: "_Py_SetType(ob, type);",
  _Py_TYPE_impl: call("(Py_TYPE)", "ob"),
  _Py_SIZE_impl: call("(Py_SIZE)", "ob"),
  _Py_SET_SIZE_impl: "(Py_SET_SIZE)(ob, size);",
  _Py_REFCNT: `\n#ifdef NDEBUG\n${call("(Py_REFCNT)", "ob")}\n#else\n${call("_Py_ExactRefcnt", "ob")}\n#endif`,
  _Py_IsImmortal: call("PyUnstable_IsImmortal"),
  _Py_IsStaticImmortal: call("PyUnstable_IsImmortal"),
  PyByteArray_AS_STRING: call("PyByteArray_AsString"),
  PyCell_GET: call("_PyObject_FromField", "_Py_CAST(PyCellObject*, op)->_Py_FIELD(ob_ref)"),
  PyCell_SET: "_PyCell_InitValue(op, value);",
  PyMethod_GET_FUNCTION: call("PyMethod_Function", "meth"),
  PyMethod_GET_SELF: call("PyMethod_Self", "meth"),
  PyInstanceMethod_GET_FUNCTION: call("PyInstanceMethod_Function", "meth"),
  PyUnstable_Code_GetFirstFree: call("_PyCode_GetFirstFree"),
  PyDict_GET_SIZE: call("PyDict_Size"),
  PyFloat_AS_DOUBLE: call("PyFloat_AsDouble"),
  ...Object.fromEntries(
    ["Code", "Globals", "Module", "Defaults", "Kw_Defaults", "Closure", "Annotations"].map(part => [
      `PyFunction_GET_${part.toUpperCase()}`,
      call(`PyFunction_Get${part.replace("_", "")}`, "func"),
    ]),
  ),
  PyList_SET_ITEM: "_PySequence_InitItem(op, index, value);",
  PySet_GET_SIZE: call("PySet_Size", "so"),
  PyTuple_SET_ITEM: "_PySequence_InitItem(op, index, value);",
  _PyLong_IsCompact: call("(PyUnstable_Long_IsCompact)"),
  _PyLong_CompactValue: call("(PyUnstable_Long_CompactValue)"),
  PyMemoryView_GET_BASE: call("_PyObject_FromField", "_PyMemoryView_CAST(op)->view.obj"),
  PyCFunction_GET_SELF: call("PyCFunction_GetSelf", "func_obj"),
  PyCFunction_GET_CLASS: call("_PyCFunction_GetClass", "func_obj"),
  PyUnicode_CHECK_INTERNED: call("_PyUnicode_InternedState"),
  PyUnicode_IS_ASCII: "return _PyUnicode_MaxCharValue(op) == 0x7f;",
  PyUnicode_IS_COMPACT: call("!!PyUnicode_CheckExact"),
  PyUnicode_IS_COMPACT_ASCII: "return PyUnicode_IS_ASCII(op) && PyUnicode_IS_COMPACT(op);",
  _PyUnicode_COMPACT_DATA: call("PyUnicode_DATA"),
  _PyUnicode_NONCOMPACT_DATA: call("PyUnicode_DATA"),
  _PyUnicode_DATA: call("PyUnicode_DATA"),
  PyUnicode_GET_LENGTH: call("_PyUnicode_Length"),
  PyUnstable_Unicode_GET_CACHED_HASH: call("_PyUnicode_CachedHash"),
  PyUnicode_MAX_CHAR_VALUE: call("_PyUnicode_MaxCharValue"),
};

const macros: Record<string, string> = {
  "PyList_GET_ITEM(op, index)": "(*_PySequence_ItemAddress(_PyObject_CAST(op), (index)))",
  "PyTuple_GET_ITEM(op, index)": "(*_PySequence_ItemAddress(_PyObject_CAST(op), (index)))",
  "PySequence_Fast_GET_ITEM(o, i)": "(*_PySequence_ItemAddress(_PyObject_CAST(o), (i)))",
  "PySequence_Fast_GET_SIZE(o)": "Py_SIZE(o)",
  "PySequence_Fast_ITEMS(sf)": "_PySequence_ItemAddress(_PyObject_CAST(sf), 0)",
  "PyUnicode_KIND(op)": "((unsigned char)PyUnicode_KIND(_PyObject_CAST(op)))",
  "PyDateTime_DATE_GET_TZINFO(o)":
    "(_PyDateTime_HAS_TZINFO(o) ? _PyObject_FromField(((PyDateTime_DateTime *)(o))->_Py_FIELD(tzinfo)) : Py_None)",
  "PyDateTime_TIME_GET_TZINFO(o)":
    "(_PyDateTime_HAS_TZINFO(o) ? _PyObject_FromField(((PyDateTime_Time *)(o))->_Py_FIELD(tzinfo)) : Py_None)",
  "PyException_HEAD":
    "PyObject_HEAD PyObject *args, *traceback, *_Py_FIELD(context), *_Py_FIELD(cause); char suppress_context; void *_exception[8];",
};

// What follows the head. A number stands for as many words that are private.
const descriptor = "2 void *_type; PyObject *d_name, *d_qualname; 1 PyTypeObject *d_type;";
const structs: Record<string, string> = {
  PyByteArrayObject: "10",
  PyBytesObject: "5 Py_hash_t ob_shash; char ob_sval[1];",
  PyMethodObject: "2 PyObject *_Py_FIELD(im_func), *_Py_FIELD(im_self); 1",
  PyDescrObject: descriptor,
  PyMethodDescrObject: "PyMethodDef *d_method;",
  PyDictObject: "4",
  PyFloatObject: "1",
  PyFunctionObject:
    "2 PyObject *func_closure; 2 PyObject *func_globals, *func_builtins, *func_name, *func_qualname, *func_defaults, *func_kwdefaults;",
  PyListObject: "2",
  PySetObject: "23",
  PyMemoryViewObject: "4 Py_buffer view;",
  PyCFunctionObject: "2 PyObject *_Py_FIELD(m_self), *_Py_FIELD(m_module); 1 PyMethodDef *m_ml;",
  PyUnicodeErrorObject: "PyObject *encoding, *object, *reason; Py_ssize_t start, end;",
  PyTupleObject: "PyObject *_Py_FIELD(ob_item)[2];",
  PyASCIIObject: "3",
  _longobject: "2",
  _PyWeakReference: "6",
};

const edits: [string | RegExp, string][] = [
  [/(?<=#else\n#define PyObject_HEAD_INIT\(type\)[^]*?)_Py_STATIC_IMMORTAL_INITIAL_REFCNT/, "2"],
  [
    /(?<=#elif !defined\(Py_GIL_DISABLED\)\nstruct _object \{)[^]*?(?=\n\};)/,
    "\n    _Py_ANONYMOUS union {\n        int64_t _ob_word;\n    };\n    PyTypeObject *_ob_type;",
  ],
  [/#if .*\n(PyAPI_FUNC\(PyTypeObject\*\) Py_TYPE.*\n)#endif\n#if .*\n((?:PyAPI.*\n)+)#endif/, "$1$2"],
  [
    "#define Py_Is(x, y) ((x) == (y))",
    `$&

#ifndef _Py_OPAQUE_PYOBJECT
PyAPI_FUNC(void) _Py_SetType(PyObject *, PyTypeObject *);
PyAPI_FUNC(int) PyUnstable_IsImmortal(PyObject *);
PyAPI_FUNC(PyObject *) _PyObject_FromField(PyObject *);
PyAPI_FUNC(void *) _PyException_Field(PyObject *, size_t);
PyAPI_FUNC(PyObject **) _PySequence_ItemAddress(PyObject *, Py_ssize_t);
PyAPI_FUNC(void) _PySequence_InitItem(PyObject *, Py_ssize_t, PyObject *);
PyAPI_FUNC(void) _PyCell_InitValue(PyObject *, PyObject *);
PyAPI_FUNC(int) _PyCode_GetFirstFree(PyCodeObject *);
PyAPI_FUNC(PyTypeObject *) _PyCFunction_GetClass(PyObject *);
PyAPI_FUNC(unsigned int) _PyUnicode_InternedState(PyObject *);
PyAPI_FUNC(uint32_t) _PyUnicode_MaxCharValue(PyObject *);
PyAPI_FUNC(Py_ssize_t) _PyUnicode_Length(PyObject *);
PyAPI_FUNC(Py_hash_t) _PyUnicode_CachedHash(PyObject *);
PyAPI_FUNC(void *) PyUnicode_DATA(PyObject *);
PyAPI_FUNC(Py_ssize_t) _Py_ExactRefcnt(PyObject *);
PyAPI_FUNC(int) _Py_WillTestFloatStatus(int);
#define fetestexcept(flags) fetestexcept(_Py_WillTestFloatStatus(flags))
PyAPI_FUNC(Py_ssize_t) _Py_AddToRefcnt(PyObject *, int, int);
PyAPI_FUNC(PyObject *) _PyObject_BorrowAttr(PyObject *, const char *);
#endif`,
  ],
  ["(&_Py_NoneStruct)", "((PyObject *)10)"],
  ["_PyObject_CAST(&_Py_FalseStruct)", "((PyObject *)6)"],
  ["_PyObject_CAST(&_Py_TrueStruct)", "((PyObject *)7)"],
  [/(?<=_Py_SetRefcnt\(ob, refcnt\);\n#else\n)[^]*?(?=\n#endif.*\n\})/, "    _Py_SetRefcnt(ob, refcnt);"],
  [/(?<= Py_IncRef\(op\);\n#  endif\n#else\n)[^]*?(?=\n#endif\n\})/, `    ${unlessImmediate("_Py_IncRef")}`],
  [/(?<=Py_ALWAYS_INLINE void Py_DECREF\(PyObject \*op\)\n\{\n)[^]*?(?=\n\})/, `    ${unlessImmediate("_Py_DecRef")}`],
  ["_FLAG_FT PyABIInfo_GIL", "_FLAG_FT (PyABIInfo_GIL | 0x4000)"],
  ["#define PyUnstable_Long_IsCompact _PyLong_IsCompact", ""],
  ["#define PyUnstable_Long_CompactValue _PyLong_CompactValue", ""],
  [/(?<=PyCFunctionObject func;)\n.*mm_class.*/, ""],
  [/(?<=PyASCIIObject _base;)[^]*?(?=\n\} PyCompactUnicodeObject)/, "\n    void *_private[2];"],
  [/(?<=PyCompactUnicodeObject _base;)[^]*?(?=\n\} PyUnicodeObject)/, "\n    void *_private;"],
  [
    "struct PyCodeObject _PyCode_DEF(1);",
    `struct PyCodeObject {
    PyObject_HEAD
    PyObject *co_filename, *co_name, *co_qualname;
    void *_private[10];
    int co_flags, co_firstlineno, co_argcount, co_posonlyargcount, co_kwonlyargcount, co_stacksize;
    int co_nlocals, co_ncellvars, co_nfreevars;
};`,
  ],
  [
    /(?<=\nstruct _ts \{)[^]*?(?=\n\};)/,
    "\n    PyInterpreterState *interp;\n    unsigned long thread_id;\n    uint64_t id;\n    int gilstate_counter;\n" +
      "    struct { unsigned int bound_gilstate:1; } _status;",
  ],
  [
    '#include "pyport.h"',
    "// Keeps the code that Cython generates away from the internals.\n" +
      Object.entries({ LIMITED_API: 1, USE_FREELISTS: 0, USE_TP_FINALIZE: 1, UPDATE_DESCRIPTOR_DOC: 1 })
        .map(([name, value]) => `#ifndef CYTHON_${name}\n#  define CYTHON_${name} ${value}\n#endif\n`)
        .join("") +
      "// Fields that do not always hold what they do in CPython. lib/python3.15/_compile.py turns their uses into calls.\n" +
      "#ifdef _Py_HIDE_FIELDS\n#  define _Py_FIELD(name) _##name\n#else\n#  define _Py_FIELD(name) name\n#endif\n\n#include <fenv.h>\n$&",
  ],
  [/(?<=Py_ssize_t )ob_size(?=;)/, "_Py_FIELD($&)"],
  [/(?<=Py_ssize_t )written(?=;)/, "_Py_FIELD($&)"],
  ["*start, *stop, *step;", "*_Py_FIELD(start), *_Py_FIELD(stop), *_Py_FIELD(step);"],
  ...["ob_ref", "func", "tzinfo", "msg|excs\\w*|code|value|obj|myerrno|strerror|filename2?"].map(
    (names): [RegExp, string] => [new RegExp(`(?<=\n    PyObject \\*)(${names})(?=;\n)`, "g"), "_Py_FIELD($&)"],
  ),
];

const escape = (text: string) => text.replace(/[()]/g, "\\$&");
for (const [name, body] of Object.entries(bodies))
  edits.push([
    new RegExp(
      `(?<=static inline[^;(){}]*\\b${name}\\([^{;]*\\{)[^]*?(?=\\n${name === "_Py_REFCNT" ? " +" : ""}\\}\\n +#|\\n\\}\\n)`,
    ),
    `\n    ${body}`,
  ]);
for (const [name, value] of Object.entries(macros))
  edits.push([new RegExp(`(?<=\\n#define ${escape(name)})(.*\\\\\\n)*.*`), ` ${value}`]);
for (const [name, fields] of Object.entries(structs)) {
  const [before, after] = name.startsWith("_") ? [`${name} `, ""] : ["", ` ${name}`];
  const keepsSize = /List|Tuple/.test(name);
  edits.push([
    new RegExp(`(?<=struct ${before}\\{)[^{}]*?\\n +(\\w+?)(_VAR)?(_HEAD|_COMMON;)\\n[^{}]*?(?=\\n\\}${after};)`),
    `\n    $1${keepsSize ? "$2" : ""}$3\n    ${fields.replace(/(?<=^| )\d+/g, (count, place) => `void *_private${place}[${count}];`)}`,
  ]);
}

export function adaptHeaders(headers: Map<string, string>) {
  for (const [pattern, replacement] of edits) {
    const found = [...headers].find(([, text]) => text.replace(pattern, replacement) !== text);
    if (!found) throw new Error(`No header has ${pattern}`);
    headers.set(found[0], found[1].replace(pattern, replacement));
  }
  return headers;
}
