// An addon that is one external buffer, and prints each step of its cleanup. The rest is for bun:ffi.
#include <node_api.h>
#include <poll.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <unistd.h>

enum { SIZE = 1 << 16 };
static void *bytes;
static atomic_int has_hook_begun, has_started, was_called;
static napi_threadsafe_function function;
static int input[2], output[2];

static void say(void *what) { dprintf(1, "%s\n", (char *)what); }

static void hook(void *unused) {
  say("hook");
  mprotect(bytes, SIZE, PROT_NONE);
  has_hook_begun = 1;
}

static void async_hook(napi_async_cleanup_hook_handle handle, void *what) {
  say(what);
  napi_remove_async_cleanup_hook(handle);
}

static void finalize(napi_env env, void *data, void *what) { say(what); }

static void finalize_wrap(napi_env env, void *data, void *what) {
  say(what);
  close(input[1]);
  close(output[0]);
}

static void call(napi_env env, napi_value callback, void *context, void *data) { was_called = 1; }

static int is_readable(int fd) { return poll(&(struct pollfd){fd, POLLIN}, 1, 0) > 0; }

// It has one byte, and ends with the cleanup.
int stalled_input(void) { return input[0]; }
// Nobody reads it, and it breaks with the cleanup.
int stalled_output(void) { return output[1]; }

int number_started(void) { return has_started + !is_readable(input[0]) + is_readable(output[0]); }

void until_hook(void *buffer) {
  for (has_started++; !has_hook_begun;)
    usleep(1000);
}

void until_refused(void) {
  for (has_started++; napi_call_threadsafe_function(function, 0, napi_tsfn_blocking) == napi_ok;)
    usleep(1000);
}

void until_called(void) {
  napi_call_threadsafe_function(function, 0, napi_tsfn_blocking);
  for (has_started++; !was_called;)
    usleep(1000);
}

void call_after_hook(void *(*callback)(void)) {
  until_hook(0);
  if (callback())
    say("got a result");
}

void never_return(void) {
  for (has_started++;;)
    pause();
}

NAPI_MODULE_INIT() {
  napi_value name;
  bytes = mmap(0, SIZE, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
  if (pipe(input) || pipe(output) || write(input[1], "x", 1) != 1)
    abort();
  napi_add_async_cleanup_hook(env, async_hook, "async hook", 0);
  napi_add_env_cleanup_hook(env, hook, 0);
  napi_create_string_utf8(env, "function", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(env, 0, 0, name, 0, 1, 0, finalize, "function", call, &function);
  napi_unref_threadsafe_function(env, function);
  napi_create_external_buffer(env, SIZE, bytes, finalize, "buffer", &exports);
  napi_wrap(env, exports, input, finalize_wrap, "wrap", 0);
  return exports;
}
