// An addon that is one external buffer, and prints each step of its cleanup. The rest is for bun:ffi.
#define NAPI_EXPERIMENTAL
#include <errno.h>
#include <netinet/in.h>
#include <node_api.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>

enum { HAS_HOOK_BEGUN = 1, HOOK_WAITS = 2 };
static volatile char bytes[64];
static char characters[] = "external";
static atomic_int has_started, in_use, was_called;
static napi_threadsafe_function function;
static napi_ref own_views[3];
static pthread_t producer;
static int ends[2];

static void say(void *what) { dprintf(1, "%s%s\n", (char *)what, in_use ? " while in use" : ""); }

static void check_buffer(napi_env env, bool detaches) {
  napi_handle_scope scope;
  napi_value views[3], array_buffer;
  void *data;
  size_t length, offset;
  bool is_wrong;
  napi_open_handle_scope(env, &scope);
  for (int i = 0; i < 3; i++)
    napi_get_reference_value(env, own_views[i], &views[i]);
  napi_get_typedarray_info(env, views[1], 0, &length, &data, &array_buffer, &offset);
  napi_is_detached_arraybuffer(env, array_buffer, &is_wrong);
  is_wrong |= data != bytes + 8 || length != 3 || offset != 8;
  napi_get_dataview_info(env, views[2], &length, &data, 0, &offset);
  is_wrong |= data != bytes + 5 || length != 7 || offset != 5;
  napi_get_buffer_info(env, views[0], &data, &length);
  is_wrong |= data != bytes || length != sizeof bytes;
  napi_get_arraybuffer_info(env, array_buffer, &data, &length);
  if (is_wrong || data != bytes || length != sizeof bytes)
    say("detached");
  if (detaches && napi_detach_arraybuffer(env, array_buffer) == napi_ok) {
    napi_get_buffer_info(env, views[0], &data, &length);
    if (length)
      say("still attached");
  }
  napi_close_handle_scope(env, scope);
}

static void hook(void *env) {
  say("hook");
  bytes[HAS_HOOK_BEGUN] = 1;
  for (int i = 0; i < 100 && bytes[HOOK_WAITS]; i++)
    usleep(1000);
  if (getenv("PRODUCES"))
    pthread_join(producer, 0);
  check_buffer(env, false);
}

static void async_hook(napi_async_cleanup_hook_handle handle, void *what) {
  say(what);
  napi_remove_async_cleanup_hook(handle);
}

static void finalize(napi_env env, void *data, void *what) { say(what); }

static void finalize_wrap(node_api_basic_env env, void *data, void *what) {
  say(what);
  check_buffer((napi_env)env, getenv("DETACHES"));
  close(ends[1]);
}

static void finalize_buffer(node_api_basic_env env, void *data, void *what) {
  say(what);
  node_api_post_finalizer(env, finalize, 0, "posted");
}

static void call(napi_env env, napi_value callback, void *context, void *data) { was_called = 1; }

static void *produce(void *unused) {
  for (; !bytes[HAS_HOOK_BEGUN]; usleep(1000)) {
    if (napi_call_threadsafe_function(function, 0, napi_tsfn_nonblocking) == napi_closing)
      say("closed before the hook");
  }
  return 0;
}

static void wait_for_hook(napi_env env, void *data) {
  while (!bytes[HAS_HOOK_BEGUN])
    usleep(1000);
}

int is_started(void) { return has_started; }
int end_of_pipe(void) { return ends[0]; }
void overwrite_characters(void) { characters[0] = '?'; }

#define NATIVE_CALL(name)             \
  static void do_##name(int port);    \
  void name(void *buffer, int port) { \
    in_use = !!buffer;                \
    do_##name(port);                  \
    in_use = 0;                       \
  }                                   \
  static void do_##name(int port)

// Nothing tells that the exit has begun to wait. It is called again until the Thread is terminated.
NATIVE_CALL(briefly) {
  has_started = 1;
  usleep(50000);
}

// Only the teardown of its VM closes the peer.
NATIVE_CALL(until_closed) {
  struct sockaddr_in peer = {.sin_family = AF_INET, .sin_port = htons(port), .sin_addr = {htonl(INADDR_LOOPBACK)}};
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  connect(fd, (struct sockaddr *)&peer, sizeof peer);
  has_started = 1;
  while (read(fd, &port, 1) < 0 && errno == EINTR) {
  }
  close(fd);
}

NATIVE_CALL(until_refused) {
  for (has_started = 1; napi_call_threadsafe_function(function, 0, napi_tsfn_blocking) == napi_ok;)
    usleep(1000);
}

NATIVE_CALL(until_called) {
  napi_call_threadsafe_function(function, 0, napi_tsfn_blocking);
  for (has_started = 1; !was_called;)
    usleep(1000);
}

NATIVE_CALL(until_hook) {
  has_started = 1;
  wait_for_hook(0, 0);
}

NATIVE_CALL(until_appended) {
  struct stat file;
  for (has_started = 1; stat("appended", &file) || file.st_size < 20;)
    usleep(1000);
}

NAPI_MODULE_INIT() {
  static napi_async_work works[1024];
  napi_value name, array_buffer, view;
  pipe(ends);
  napi_add_async_cleanup_hook(env, async_hook, "async hook", 0);
  napi_add_env_cleanup_hook(env, hook, env);
  napi_set_instance_data(env, ends, finalize, "instance data");
  node_api_create_external_string_latin1(env, characters, NAPI_AUTO_LENGTH, 0, 0, &name, 0);
  napi_create_threadsafe_function(env, 0, 0, name, !getenv("UNBOUNDED"), 1, 0, finalize, "function", call, &function);
  napi_unref_threadsafe_function(env, function);
  napi_create_external_buffer(env, sizeof bytes, (void *)bytes, finalize_buffer, "buffer", &exports);
  napi_create_reference(env, exports, 1, &own_views[0]);
  napi_get_typedarray_info(env, exports, 0, 0, 0, &array_buffer, 0);
  napi_create_typedarray(env, napi_uint32_array, 3, array_buffer, 8, &view);
  napi_create_reference(env, view, 1, &own_views[1]);
  // Not napi_create_dataview(): see test/no-validate-exceptions.txt.
  napi_value global, constructor, arguments[3] = {array_buffer};
  napi_get_global(env, &global);
  napi_get_named_property(env, global, "DataView", &constructor);
  napi_create_int32(env, 5, &arguments[1]);
  napi_create_int32(env, 7, &arguments[2]);
  napi_new_instance(env, constructor, 3, arguments, &view);
  napi_create_reference(env, view, 1, &own_views[2]);
  napi_wrap(env, exports, ends, finalize_wrap, "wrap", 0);
  napi_set_named_property(env, exports, "string", name);
  if (getenv("PRODUCES"))
    pthread_create(&producer, 0, produce, 0);
  for (int i = 0; getenv("FILLS_POOL") && i < 1024; i++) {
    napi_create_async_work(env, 0, name, wait_for_hook, 0, 0, &works[i]);
    napi_queue_async_work(env, works[i]);
  }
  return exports;
}
