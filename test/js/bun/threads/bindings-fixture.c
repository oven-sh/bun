#include <node/node_api.h>

static int finalized;

static void finalize(napi_env env, void* data, void* hint) { finalized++; }

static napi_value method(napi_env env, napi_callback_info info) {
  napi_value result;
  napi_create_int32(env, finalized, &result);
  return result;
}

// Gives a function that says how many finalizers have run.
napi_value make_counter(napi_env env) {
  napi_value result;
  napi_create_function(env, "counter", NAPI_AUTO_LENGTH, method, 0, &result);
  return result;
}

// Adds two finalizers, and gives the object back through a weak reference.
napi_value watch(napi_env env, napi_value object) {
  napi_ref ref;
  napi_value result;
  napi_wrap(env, object, &finalized, finalize, 0, 0);
  napi_add_finalizer(env, object, &finalized, finalize, 0, 0);
  napi_create_reference(env, object, 0, &ref);
  napi_get_reference_value(env, ref, &result);
  napi_delete_reference(env, ref);
  return result;
}
