// An addon that registers itself when it is loaded, and whose init function throws.
#include <node_api.h>
#include <stddef.h>

static napi_value init(napi_env env, napi_value exports) {
  napi_throw_error(env, "ERR_INIT", "thrown by init");
  return exports;
}

static napi_module module = {NAPI_MODULE_VERSION, 0, __FILE__, init, "throws_in_init", NULL, {0}};
__attribute__((constructor)) static void registerItself(void) { napi_module_register(&module); }
