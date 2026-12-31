#include <node_api.h>
#include <stdbool.h>
#include <stdio.h>

// What `static Napi::FunctionReference constructor` does when one Worker after
// another loads the addon: the assignment deletes the previous Worker's ref.

static napi_env previous_env;
static napi_ref strong_ref;
static napi_ref weak_ref;
static napi_ref wrap_ref;

static void finalize(napi_env env, void *data, void *hint) {
  (void)env;
  (void)data;
  (void)hint;
}

static napi_value replace_refs(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value arg, strong, weak, wrapped, global, result;
  bool use_previous_env = false;
  napi_get_cb_info(env, info, &argc, &arg, NULL, NULL);
  napi_get_value_bool(env, arg, &use_previous_env);

  int deleted = 0;
  if (previous_env) {
    napi_env deleting_env = use_previous_env ? previous_env : env;
    deleted += napi_delete_reference(deleting_env, strong_ref) == napi_ok;
    deleted += napi_delete_reference(deleting_env, weak_ref) == napi_ok;
    deleted += napi_delete_reference(deleting_env, wrap_ref) == napi_ok;
  }

  napi_create_object(env, &strong);
  napi_create_object(env, &weak);
  napi_create_reference(env, strong, 1, &strong_ref);
  napi_create_reference(env, weak, 0, &weak_ref);
  napi_create_object(env, &wrapped);
  napi_get_global(env, &global);
  napi_set_named_property(env, global, "wrapped", wrapped);
  napi_wrap(env, wrapped, NULL, finalize, NULL, &wrap_ref);
  previous_env = env;

  napi_create_int32(env, deleted, &result);
  return result;
}

static napi_value describe_ref(napi_env env, napi_ref reference) {
  napi_value value = NULL, result;
  uint32_t counts[3] = {99, 99, 99};
  int get = napi_get_reference_value(env, reference, &value);
  int ref = napi_reference_ref(env, reference, &counts[0]);
  int first_unref = napi_reference_unref(env, reference, &counts[1]);
  int second_unref = napi_reference_unref(env, reference, &counts[2]);
  char text[128];
  snprintf(text, sizeof(text), "get=%d,%s ref=%d,%u unref=%d,%u unref=%d,%u",
           get, value ? "value" : "NULL", ref, counts[0], first_unref,
           counts[1], second_unref, counts[2]);
  napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &result);
  return result;
}

static napi_value describe_strong_ref(napi_env env, napi_callback_info info) {
  (void)info;
  return describe_ref(env, strong_ref);
}

static napi_value describe_weak_ref(napi_env env, napi_callback_info info) {
  (void)info;
  return describe_ref(env, weak_ref);
}

static void finalize_instance_data(napi_env env, void *data, void *hint) {
  (void)env;
  (void)data;
  (void)hint;
  puts("instance data finalized");
  fflush(stdout);
}

// The reference keeps the env, but not its realm.
static napi_value set_instance_data(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value weak;
  napi_create_object(env, &weak);
  napi_create_reference(env, weak, 0, &weak_ref);
  napi_set_instance_data(env, &weak_ref, finalize_instance_data, NULL);
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value function;
  napi_create_function(env, "setInstanceData", NAPI_AUTO_LENGTH,
                       set_instance_data, NULL, &function);
  napi_set_named_property(env, exports, "setInstanceData", function);
  napi_create_function(env, "describeWeakRef", NAPI_AUTO_LENGTH,
                       describe_weak_ref, NULL, &function);
  napi_set_named_property(env, exports, "describeWeakRef", function);
  napi_create_function(env, "describeStrongRef", NAPI_AUTO_LENGTH,
                       describe_strong_ref, NULL, &function);
  napi_set_named_property(env, exports, "describeStrongRef", function);
  napi_create_function(env, "replaceRefs", NAPI_AUTO_LENGTH, replace_refs, NULL,
                       &function);
  napi_set_named_property(env, exports, "replaceRefs", function);
  return exports;
}
