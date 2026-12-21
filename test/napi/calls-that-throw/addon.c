// An addon for ../calls-that-throw.test.ts. Each export makes one Node-API call with the arguments it is given and answers with
// "<status>" or "<status> <message of the pending exception>". What asks for the exception is the very next call.
#include <node_api.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static napi_value answer(napi_env env, napi_status status) {
  bool pending = false;
  napi_value error, message, result;
  char text[200] = "", out[240];
  napi_is_exception_pending(env, &pending);
  if (pending) {
    napi_get_and_clear_last_exception(env, &error);
    if (napi_get_named_property(env, error, "message", &message) == napi_ok)
      napi_get_value_string_utf8(env, message, text, sizeof text, NULL);
  }
  snprintf(out, sizeof out, pending ? "%d %s" : "%d", (int)status, text);
  napi_create_string_utf8(env, out, NAPI_AUTO_LENGTH, &result);
  return result;
}

#define CALL(name, call)                                                                                              \
  static napi_value name(napi_env env, napi_callback_info info) {                                                      \
    size_t argc = 4;                                                                                                   \
    napi_value a[4], r;                                                                                                \
    bool b;                                                                                                            \
    napi_get_cb_info(env, info, &argc, a, NULL, NULL);                                                                 \
    (void)a, (void)r, (void)b;                                                                                         \
    return answer(env, call);                                                                                          \
  }

static uint32_t number(napi_env env, napi_value value) {
  uint32_t n = 0;
  napi_get_value_uint32(env, value, &n);
  return n;
}

CALL(get, napi_get_property(env, a[0], a[1], &r))
CALL(set, napi_set_property(env, a[0], a[1], a[2]))
CALL(has, napi_has_property(env, a[0], a[1], &b))
CALL(hasOwn, napi_has_own_property(env, a[0], a[1], &b))
CALL(del, napi_delete_property(env, a[0], a[1], &b))
CALL(getNamed, napi_get_named_property(env, a[0], "name", &r))
CALL(setNamed, napi_set_named_property(env, a[0], "name", a[1]))
CALL(hasNamed, napi_has_named_property(env, a[0], "name", &b))
CALL(getElement, napi_get_element(env, a[0], 0, &r))
CALL(setElement, napi_set_element(env, a[0], 0, a[1]))
CALL(hasElement, napi_has_element(env, a[0], 0, &b))
CALL(deleteElement, napi_delete_element(env, a[0], 0, &b))
CALL(names, napi_get_property_names(env, a[0], &r))
CALL(allNames, napi_get_all_property_names(env, a[0], (napi_key_collection_mode)number(env, a[1]),
                                           (napi_key_filter)number(env, a[2]), napi_key_keep_numbers, &r))
CALL(freeze, napi_object_freeze(env, a[0]))
CALL(seal, napi_object_seal(env, a[0]))
CALL(toText, napi_coerce_to_string(env, a[0], &r))
CALL(toNumber, napi_coerce_to_number(env, a[0], &r))
CALL(toObject, napi_coerce_to_object(env, a[0], &r))
CALL(instanceOf, napi_instanceof(env, a[0], a[1], &b))
CALL(construct, napi_new_instance(env, a[0], 0, NULL, &r))
CALL(call, napi_call_function(env, a[0], a[0], 0, NULL, &r))
CALL(makeCallback, napi_make_callback(env, NULL, a[0], a[0], 0, NULL, &r))
CALL(runScript, napi_run_script(env, a[0], &r))

static napi_value nothing(napi_env env, napi_callback_info info) {
  (void)env, (void)info;
  return NULL;
}

static napi_status defineNamed(napi_env env, napi_value target) {
  napi_property_descriptor property = {"name", NULL, nothing, NULL, NULL, NULL, napi_default_method, NULL};
  return napi_define_properties(env, target, 1, &property);
}
CALL(define, defineNamed(env, a[0]))

static napi_status callAfterThrow(napi_env env, napi_value function) {
  napi_value result;
  napi_throw_error(env, NULL, "thrown before the call");
  return napi_call_function(env, function, function, 0, NULL, &result);
}
CALL(throwThenCall, callAfterThrow(env, a[0]))

static napi_status bigintOf(napi_env env, size_t words) {
  static uint64_t ones[20000];
  napi_value result;
  memset(ones, 0xff, sizeof ones);
  return napi_create_bigint_words(env, 0, words, ones, &result);
}
CALL(bigint, bigintOf(env, number(env, a[0])))

static napi_status viewOf(napi_env env, size_t length, size_t offset) {
  napi_value buffer, result;
  napi_create_arraybuffer(env, 8, NULL, &buffer);
  return napi_create_dataview(env, length, buffer, offset, &result);
}
CALL(dataView, viewOf(env, 8, 0))
CALL(dataViewPastTheEnd, viewOf(env, 8, 1))

static napi_status arrayOf(napi_env env, bool isBuffer) {
  napi_value buffer, result;
  napi_create_arraybuffer(env, 8, NULL, &buffer);
  napi_detach_arraybuffer(env, buffer);
  return isBuffer ? node_api_create_buffer_from_arraybuffer(env, buffer, 0, 0, &result)
                  : napi_create_typedarray(env, napi_uint8_array, 0, buffer, 0, &result);
}
CALL(typedArrayOfADetachedBuffer, arrayOf(env, false))
CALL(bufferOfADetachedBuffer, arrayOf(env, true))

static napi_status hugeBuffer(napi_env env) {
  napi_value result;
  return napi_create_buffer(env, (size_t)1 << 60, NULL, &result);
}
CALL(bufferThatIsTooLarge, hugeBuffer(env))

static napi_status smallBuffers(napi_env env) {
  napi_value result;
  napi_status status = napi_create_buffer(env, 8, NULL, &result);
  return status == napi_ok ? napi_create_buffer_copy(env, 5, "bytes", NULL, &result) : status;
}
CALL(buffers, smallBuffers(env))

static napi_status wrapAgainOf(napi_env env, napi_value object) {
  static int first, second;
  void* found;
  napi_status status = napi_wrap(env, object, &first, NULL, NULL, NULL);
  if (status == napi_ok) status = napi_remove_wrap(env, object, &found);
  if (status == napi_ok) status = napi_wrap(env, object, &second, NULL, NULL, NULL);
  if (status == napi_ok) status = napi_unwrap(env, object, &found);
  return status == napi_ok && found != &second ? napi_generic_failure : status;
}
CALL(wrapAgain, wrapAgainOf(env, a[0]))

static napi_value init(napi_env env, napi_value exports) {
#define EXPORT(name) {#name, NULL, name, NULL, NULL, NULL, napi_default, NULL}
  napi_property_descriptor all[] = {
      EXPORT(get), EXPORT(set), EXPORT(has), EXPORT(hasOwn), EXPORT(del), EXPORT(getNamed), EXPORT(setNamed),
      EXPORT(hasNamed), EXPORT(getElement), EXPORT(setElement), EXPORT(hasElement), EXPORT(deleteElement),
      EXPORT(names), EXPORT(allNames), EXPORT(freeze), EXPORT(seal), EXPORT(toText), EXPORT(toNumber),
      EXPORT(toObject), EXPORT(instanceOf), EXPORT(construct), EXPORT(call), EXPORT(makeCallback), EXPORT(runScript),
      EXPORT(define), EXPORT(throwThenCall), EXPORT(bigint), EXPORT(dataView), EXPORT(dataViewPastTheEnd),
      EXPORT(typedArrayOfADetachedBuffer), EXPORT(bufferOfADetachedBuffer),
      EXPORT(bufferThatIsTooLarge), EXPORT(buffers), EXPORT(wrapAgain),
  };
  napi_define_properties(env, exports, sizeof all / sizeof *all, all);
  return exports;
}
NAPI_MODULE_INIT() { return init(env, exports); }
