// Prints when an external ArrayBuffer and the instance data are finalized; `print` keeps JS output in order.
#include <js_native_api.h>
#include <node_api.h>
#include <stdio.h>
#include <stdlib.h>

static void print_line(const char *line) {
  puts(line);
  fflush(stdout);
}

static void finalize_buffer(napi_env env, void *data, void *hint) {
  (void)env;
  (void)hint;
  print_line("buffer finalizer");
  free(data);
}

static void finalize_instance_data(napi_env env, void *data, void *hint) {
  (void)env;
  (void)hint;
  print_line("instance data finalizer");
  free(data);
}

static napi_value first_argument(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argument = NULL;
  napi_get_cb_info(env, info, &argc, &argument, NULL, NULL);
  return argument;
}

static napi_value create(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result = NULL;
  napi_create_external_arraybuffer(env, calloc(1, 8), 8, finalize_buffer, NULL,
                                   &result);
  return result;
}

static napi_value detach(napi_env env, napi_callback_info info) {
  napi_status status = napi_detach_arraybuffer(env, first_argument(env, info));
  print_line(status == napi_ok ? "detached" : "not detached");
  return NULL;
}

static napi_value print(napi_env env, napi_callback_info info) {
  char line[64];
  napi_get_value_string_utf8(env, first_argument(env, info), line, sizeof line,
                             NULL);
  print_line(line);
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_set_instance_data(env, malloc(1), finalize_instance_data, NULL);
  napi_create_function(env, "create", NAPI_AUTO_LENGTH, create, NULL, &fn);
  napi_set_named_property(env, exports, "create", fn);
  napi_create_function(env, "detach", NAPI_AUTO_LENGTH, detach, NULL, &fn);
  napi_set_named_property(env, exports, "detach", fn);
  napi_create_function(env, "print", NAPI_AUTO_LENGTH, print, NULL, &fn);
  napi_set_named_property(env, exports, "print", fn);
  return exports;
}
