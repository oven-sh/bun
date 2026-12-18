#include <node_api.h>
#include <stdio.h>

// What `static Napi::FunctionReference constructor` does when the process
// exits.
static struct KeptRef {
  napi_env env = nullptr;
  napi_ref ref = nullptr;
  ~KeptRef() {
    printf("napi_delete_reference: %d\n", napi_delete_reference(env, ref));
    fflush(stdout);
  }
} kept;

static napi_value keep_ref(napi_env env, napi_callback_info) {
  napi_value object;
  napi_create_object(env, &object);
  napi_create_reference(env, object, 1, &kept.ref);
  kept.env = env;
  return nullptr;
}

static napi_value create_and_delete_refs_forever(napi_env env,
                                                 napi_callback_info) {
  napi_value object;
  napi_create_object(env, &object);
  for (;;) {
    napi_ref ref;
    napi_create_reference(env, object, 1, &ref);
    napi_delete_reference(env, ref);
  }
}

NAPI_MODULE_INIT() {
  napi_value function;
  napi_create_function(env, "keepRef", NAPI_AUTO_LENGTH, keep_ref, nullptr,
                       &function);
  napi_set_named_property(env, exports, "keepRef", function);
  napi_create_function(env, "createAndDeleteRefsForever", NAPI_AUTO_LENGTH,
                       create_and_delete_refs_forever, nullptr, &function);
  napi_set_named_property(env, exports, "createAndDeleteRefsForever", function);
  return exports;
}
