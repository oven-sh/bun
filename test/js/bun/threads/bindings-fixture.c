#include <node_api.h>

void* pthread_self(void);
void abort(void);

static void* main_thread;
static int finalized;

static void finalize(napi_env env, void* data, void* hint) {
  if (pthread_self() != main_thread) abort();
  finalized++;
}

static napi_value method(napi_env env, napi_callback_info info) {
  napi_value result;
  napi_create_int32(env, finalized, &result);
  return result;
}

// Gives a function that says how many finalizers have run.
napi_value make_counter(napi_env env) {
  napi_value result;
  main_thread = pthread_self();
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

napi_value make_external(napi_env env) {
  static char bytes[8];
  napi_value result;
  napi_create_external_arraybuffer(env, bytes, sizeof(bytes), finalize, 0, &result);
  return result;
}

napi_value make_external_string(napi_env env) {
  static char text[512];
  napi_value result;
  bool copied;
  for (int i = 0; i < sizeof(text); i++) text[i] = 'a';
  node_api_create_external_string_latin1(env, text, sizeof(text), finalize, 0, &result, &copied);
  return result;
}

int detach(napi_env env, napi_value buffer) {
  return napi_detach_arraybuffer(env, buffer);
}
