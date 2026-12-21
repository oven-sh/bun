// A shared library that is handed texts alone: no napi_env, no napi_value, no callback. It has no header of V8 and none of N-API.
// It finds the engine all the same. Bun exports the symbols of V8 to native addons, and v8::Isolate::GetCurrent() asks for no handle.
// The symbols are declared under their mangled names, as the Itanium C++ ABI spells them.
#include <stddef.h>
#include <string.h>

extern void* _ZN2v87Isolate10GetCurrentEv(void);
extern void _ZN2v811HandleScopeC1EPNS_7IsolateE(void* scope, void* isolate);
extern void _ZN2v811HandleScopeD1Ev(void* scope);
extern void* _ZN2v87Isolate17GetCurrentContextEv(void* isolate);
extern void* _ZN2v87Context6GlobalEv(void* context);
extern void* _ZN2v86String11NewFromUtf8EPNS_7IsolateEPKcNS_13NewStringTypeEi(void* isolate, const char* text, int type, int length);
extern void* _ZN2v86Object3GetENS_5LocalINS_7ContextEEENS1_INS_5ValueEEE(void* object, void* context, void* key);
extern void* _ZN2v88Function4CallENS_5LocalINS_7ContextEEENS1_INS_5ValueEEEiPS5_(void* function, void* context, void* receiver, int count, void** arguments);
extern _Bool _ZNK2v85Value10IsFunctionEv(void* value);
extern _Bool _ZNK2v85Value8IsObjectEv(void* value);

static void* text_of(void* isolate, const char* text) {
  return _ZN2v86String11NewFromUtf8EPNS_7IsolateEPKcNS_13NewStringTypeEi(isolate, text, 0, -1);
}

// Calls what lies under `path` of the global object, such as "JSON.parse", on `first` and `second`, each a text or NULL. `receiver`: a text that is `this`, or NULL for the global object.
// 1: the call returned. 0: it threw, and what it threw is left for the JavaScript that called this library. -1: the library found no engine. -2: nothing to call lies there.
int call_global(const char* path, const char* receiver, const char* first, const char* second) {
  void* isolate = _ZN2v87Isolate10GetCurrentEv();
  if (!isolate) return -1;
  // A v8::HandleScope is three words.
  void* scope[3];
  _ZN2v811HandleScopeC1EPNS_7IsolateE(scope, isolate);
  void* context = _ZN2v87Isolate17GetCurrentContextEv(isolate);
  void* global = _ZN2v87Context6GlobalEv(context);
  char names[128];
  strncpy(names, path, sizeof names - 1);
  names[sizeof names - 1] = 0;
  void* found = global;
  for (char* name = strtok(names, "."); name && found; name = strtok(NULL, "."))
    found = _ZNK2v85Value8IsObjectEv(found) ? _ZN2v86Object3GetENS_5LocalINS_7ContextEEENS1_INS_5ValueEEE(found, context, text_of(isolate, name)) : NULL;
  int answer = -2;
  if (found && _ZNK2v85Value10IsFunctionEv(found)) {
    void* arguments[2] = { first ? text_of(isolate, first) : NULL, second ? text_of(isolate, second) : NULL };
    void* self = receiver ? text_of(isolate, receiver) : global;
    answer = _ZN2v88Function4CallENS_5LocalINS_7ContextEEENS1_INS_5ValueEEEiPS5_(found, context, self, second ? 2 : first ? 1 : 0, arguments) ? 1 : 0;
  }
  _ZN2v811HandleScopeD1Ev(scope);
  return answer;
}
