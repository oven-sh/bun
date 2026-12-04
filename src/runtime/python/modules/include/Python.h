#pragma once

// What makes a plain library of cjkcodecs: a module is its state, and a capsule is its pointer.
#include <assert.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef intptr_t Py_ssize_t;
typedef uint32_t Py_UCS4;
typedef void PyObject;
typedef struct { Py_UCS4* data; Py_ssize_t pos; int kind; } _PyUnicodeWriter; // Has room for two characters per byte.
#define PyObject_HEAD
#ifndef __cplusplus
struct PyMethodDef { const char* name; void* function; int flags; const char* doc; };
typedef struct { int slot; int (*value)(void*); } PyModuleDef_Slot;
struct PyModuleDef { void* state; const char* m_name; size_t m_size; void* m_methods; PyModuleDef_Slot* m_slots; void* m_free; };
enum { METH_O, Py_mod_exec, Py_mod_gil, Py_mod_multiple_interpreters };
void* cjkModule(const char*);
void* cjkMap(void*, const char*);
static inline void* nothing(void) { return NULL; }
#define PyMODINIT_FUNC __attribute__((visibility("hidden"))) void*
#define PyModuleDef_HEAD_INIT NULL
#define PyModuleDef_Init(def) ((def)->state ? 0 : (def)->m_slots[1].value((def)->state = calloc(1, (def)->m_size)), (def)->state)
#define _Py_ABI_SLOT { 0 }
#define Py_MOD_GIL_NOT_USED NULL
#define Py_MOD_PER_INTERPRETER_GIL_SUPPORTED NULL
#define PyModule_GetState(module) module
#define PyModule_Add(...) 0
#define PyImport_ImportModule cjkModule
#define PyObject_GetAttrString cjkMap
#define PyCapsule_IsValid(...) 1
#define PyCapsule_GetPointer(capsule, name) capsule
#define PyCapsule_New(...) nothing()
#define PyErr_NoMemory nothing
#define PyErr_SetString(...) nothing()
#define PyImport_ImportModuleAttrString(...) nothing()
#define PyObject_CallOneArg(...) nothing()
#define PyUnicode_AsUTF8(...) nothing()
#define PyUnicode_Check(...) 0
#define Py_NewRef(object) object
#define Py_DECREF(object)
#define PyMem_Calloc calloc
#define PyMem_Malloc malloc
#define PyMem_Free free
#define PyUnicode_READ(kind, data, index) ((const Py_UCS4*)(data))[index]
#define PyUnicode_WRITE(kind, data, index, value) (data)[index] = (value)
#define _PyUnicodeWriter_Prepare(...) 0
#define _PyUnicodeWriter_WriteChar(writer, c) ({ Py_UCS4 character = (c); (writer)->data[(writer)->pos++] = character; 0; })
#define _Py_FALLTHROUGH
#endif
