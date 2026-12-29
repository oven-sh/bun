// An addon that is one external buffer, and prints each step of its cleanup. The rest is for bun:ffi.
#define NAPI_EXPERIMENTAL
#include <errno.h>
#include <fcntl.h>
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
static _Alignas(4096) volatile char bytes[3 * 4096];
static char characters[] = "external";
static atomic_int has_started, in_use, was_called, finalized_strings, loads, real_stderr;
static napi_threadsafe_function function;
static pthread_t producer;
static int ends[2], unread[2];

static void say(void *what) { dprintf(1, "%s%s\n", (char *)what, in_use ? " while in use" : ""); }

static void hook(void *env) {
  say("hook");
  bytes[HAS_HOOK_BEGUN] = 1;
  for (int i = 0; i < 100 && bytes[HOOK_WAITS]; i++)
    usleep(1000);
  if (getenv("PRODUCES"))
    pthread_join(producer, 0);
}

static void async_hook(napi_async_cleanup_hook_handle handle, void *what) {
  say(what);
  napi_remove_async_cleanup_hook(handle);
}

static void finalize(napi_env env, void *data, void *what) { say(what); }

static void finalize_wrap(node_api_basic_env env, void *data, void *what) {
  say(what);
  write(ends[1], "x", 1);
  // A broken stderr would end the process.
  static char drained[65536];
  if (real_stderr)
    read(unread[0], drained, sizeof drained);
  else
    close(unread[0]);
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

static void finalize_string(node_api_basic_env env, void *data, void *hint) { finalized_strings += data == characters ? 1 : 100; }

static napi_value make_string(napi_env env, napi_callback_info info) {
  napi_value string;
  node_api_create_external_string_latin1(env, characters, NAPI_AUTO_LENGTH, finalize_string, 0, &string, 0);
  return string;
}

int is_started(void) { return has_started; }
int count_finalized_strings(void) { return finalized_strings; }
int first_byte(void) { return bytes[0]; }
int end_of_pipe(void) { return ends[0]; }

int full_pipe(void) {
  fcntl(unread[1], F_SETFL, O_NONBLOCK);
  while (write(unread[1], "x", 1) > 0) {
  }
  fcntl(unread[1], F_SETFL, 0);
  return unread[1];
}

void overwrite_characters(void) { characters[0] = '?'; }

void stall_stderr(void) {
  real_stderr = dup(2);
  dup2(full_pipe(), 2);
}

void restore_stderr(void) {
  if (real_stderr)
    dup2(real_stderr, 2);
}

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

void with_result(void *(*callback)(int is_wanted), int port) {
  for (int i = atoi(getenv("EARLIER_RESULTS")); i--;)
    callback(0);
  void *wanted = callback(1);
  callback(0);
  briefly(wanted, port);
}

NAPI_MODULE_INIT() {
  if (getenv("FIRST_LOAD_IS_EMPTY") && !loads++) {
    napi_add_env_cleanup_hook(env, say, "empty");
    return exports;
  }
  static napi_async_work works[1024];
  napi_value name, method;
  pipe(ends);
  pipe(unread);
  napi_add_async_cleanup_hook(env, async_hook, "async hook", 0);
  napi_add_env_cleanup_hook(env, hook, env);
  napi_set_instance_data(env, ends, finalize, "instance data");
  napi_create_string_utf8(env, "makeString", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(env, 0, 0, name, !getenv("UNBOUNDED"), 1, 0, finalize, "function", call, &function);
  napi_unref_threadsafe_function(env, function);
  napi_create_external_buffer(env, sizeof bytes, (void *)bytes, finalize_buffer, "buffer", &exports);
  napi_wrap(env, exports, ends, finalize_wrap, "wrap", 0);
  napi_create_function(env, 0, 0, make_string, 0, &method);
  napi_set_property(env, exports, name, method);
  if (getenv("PRODUCES"))
    pthread_create(&producer, 0, produce, 0);
  for (int i = 0; getenv("FILLS_POOL") && i < 1024; i++) {
    napi_create_async_work(env, 0, name, wait_for_hook, 0, 0, &works[i]);
    napi_queue_async_work(env, works[i]);
  }
  return exports;
}
