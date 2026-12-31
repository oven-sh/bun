#include <node_api.h>

#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <uv.h>

#ifndef _WIN32
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <stdatomic.h>
#include <termios.h>
#include <unistd.h>
#else
// Minimal replacements for the POSIX headers above, which MSVC lacks.
typedef struct {
  HANDLE handle;
  DWORD id;
} pthread_t;

struct thread_start {
  void *(*entry)(void *);
  void *arg;
};

static DWORD WINAPI thread_main(void *param) {
  struct thread_start start = *(struct thread_start *)param;
  free(param);
  start.entry(start.arg);
  return 0;
}

static int pthread_create(pthread_t *thread, void *attr, void *(*entry)(void *),
                          void *arg) {
  struct thread_start *start = malloc(sizeof(*start));
  start->entry = entry;
  start->arg = arg;
  thread->handle = CreateThread(NULL, 0, thread_main, start, 0, &thread->id);
  return thread->handle == NULL;
}

static void pthread_join(pthread_t thread, void **result) {
  WaitForSingleObject(thread.handle, INFINITE);
  CloseHandle(thread.handle);
}

static void pthread_detach(pthread_t thread) { CloseHandle(thread.handle); }

static pthread_t pthread_self(void) {
  pthread_t self = {NULL, GetCurrentThreadId()};
  return self;
}

static int pthread_equal(pthread_t a, pthread_t b) { return a.id == b.id; }

typedef SRWLOCK pthread_mutex_t;
#define PTHREAD_MUTEX_INITIALIZER SRWLOCK_INIT
#define pthread_mutex_lock AcquireSRWLockExclusive
#define pthread_mutex_unlock ReleaseSRWLockExclusive
#define sched_yield SwitchToThread

typedef volatile LONG atomic_int, atomic_uint, atomic_bool;
#define atomic_load(p) InterlockedCompareExchange(p, 0, 0)
#define atomic_store InterlockedExchange
#define atomic_fetch_add InterlockedExchangeAdd

// Sleep() counts timer ticks, so it can return before the time has passed.
static void usleep(unsigned microseconds) {
  LARGE_INTEGER frequency, start, now;
  QueryPerformanceFrequency(&frequency);
  QueryPerformanceCounter(&start);
  do {
    Sleep(1);
    QueryPerformanceCounter(&now);
  } while ((now.QuadPart - start.QuadPart) * 1000000 <
           microseconds * frequency.QuadPart);
}
#endif

// Test mutex initialization and destruction
static napi_value test_mutex_init_destroy(napi_env env,
                                          napi_callback_info info) {
  uv_mutex_t mutex;
  int result = uv_mutex_init(&mutex);
  if (result != 0) {
    napi_throw_error(env, NULL, "Failed to initialize mutex");
    return NULL;
  }

  uv_mutex_destroy(&mutex);

  napi_value ret;
  napi_get_boolean(env, true, &ret);
  return ret;
}

// Test recursive mutex
static napi_value test_mutex_recursive(napi_env env, napi_callback_info info) {
  uv_mutex_t mutex;
  int result = uv_mutex_init_recursive(&mutex);
  if (result != 0) {
    napi_throw_error(env, NULL, "Failed to initialize recursive mutex");
    return NULL;
  }

  // Try locking multiple times
  uv_mutex_lock(&mutex);
  uv_mutex_lock(&mutex);

  // Unlock the same number of times
  uv_mutex_unlock(&mutex);
  uv_mutex_unlock(&mutex);

  uv_mutex_destroy(&mutex);

  napi_value ret;
  napi_get_boolean(env, true, &ret);
  return ret;
}

// Test mutex trylock
static napi_value test_mutex_trylock(napi_env env, napi_callback_info info) {
  uv_mutex_t mutex;
  uv_mutex_init(&mutex);

  int result = uv_mutex_trylock(&mutex);
  if (result != 0) {
    uv_mutex_destroy(&mutex);
    napi_throw_error(env, NULL, "Failed to trylock mutex");
    return NULL;
  }

  uv_mutex_unlock(&mutex);
  uv_mutex_destroy(&mutex);

  napi_value ret;
  napi_get_boolean(env, true, &ret);
  return ret;
}

// Test getpid and getppid
static napi_value test_process_ids(napi_env env, napi_callback_info info) {
  uv_pid_t pid = uv_os_getpid();
  uv_pid_t ppid = uv_os_getppid();

  // Create return object with pid and ppid
  napi_value obj;
  napi_create_object(env, &obj);

  napi_value pid_value, ppid_value;
  napi_create_int32(env, pid, &pid_value);
  napi_create_int32(env, ppid, &ppid_value);

  napi_set_named_property(env, obj, "pid", pid_value);
  napi_set_named_property(env, obj, "ppid", ppid_value);

  return obj;
}

int count = 0;
// Test uv_once
static void once_callback(void) {
  // Just a dummy callback
  count++;
}
uv_once_t guard = UV_ONCE_INIT;

static napi_value test_uv_once(napi_env env, napi_callback_info info) {
  uv_once(&guard, once_callback);

  napi_value ret;
  napi_create_int32(env, count, &ret);
  return ret;
}

// Test uv_cwd
static napi_value test_cwd(napi_env env, napi_callback_info info) {
  napi_value obj;
  napi_create_object(env, &obj);

  napi_value v;

  napi_create_int32(env, UV_EINVAL, &v);
  napi_set_named_property(env, obj, "UV_EINVAL", v);
  napi_create_int32(env, UV_ENOBUFS, &v);
  napi_set_named_property(env, obj, "UV_ENOBUFS", v);

  size_t zero = 0;
  size_t one = 1;
  char dummy[1];
  napi_create_int32(env, uv_cwd(NULL, &one), &v);
  napi_set_named_property(env, obj, "nullBuffer", v);
  napi_create_int32(env, uv_cwd(dummy, NULL), &v);
  napi_set_named_property(env, obj, "nullSize", v);
  napi_create_int32(env, uv_cwd(dummy, &zero), &v);
  napi_set_named_property(env, obj, "zeroSize", v);

  char small_buf[2];
  size_t small_size = sizeof(small_buf);
  napi_create_int32(env, uv_cwd(small_buf, &small_size), &v);
  napi_set_named_property(env, obj, "smallRc", v);
  napi_create_int64(env, (int64_t)small_size, &v);
  napi_set_named_property(env, obj, "smallRequired", v);

  char buf[4096];
  size_t size = sizeof(buf);
  napi_create_int32(env, uv_cwd(buf, &size), &v);
  napi_set_named_property(env, obj, "rc", v);
  napi_create_string_utf8(env, buf, size, &v);
  napi_set_named_property(env, obj, "cwd", v);
  napi_create_int64(env, (int64_t)size, &v);
  napi_set_named_property(env, obj, "size", v);

  return obj;
}

// Test uv_hrtime
static napi_value test_hrtime(napi_env env, napi_callback_info info) {
  uint64_t time1 = uv_hrtime();

  // Sleep for a tiny bit to ensure time passes
  usleep(1000); // Sleep for 1ms

  uint64_t time2 = uv_hrtime();

  // Create return object with both timestamps
  napi_value obj;
  napi_create_object(env, &obj);

  // Convert uint64_t to two int32 values (high and low bits)
  // because JavaScript numbers can't safely handle 64-bit integers
  napi_value time1_low, time1_high, time2_low, time2_high;
  napi_create_int32(env, (int32_t)(time1 & 0xFFFFFFFF), &time1_low);
  napi_create_int32(env, (int32_t)(time1 >> 32), &time1_high);
  napi_create_int32(env, (int32_t)(time2 & 0xFFFFFFFF), &time2_low);
  napi_create_int32(env, (int32_t)(time2 >> 32), &time2_high);

  napi_set_named_property(env, obj, "time1Low", time1_low);
  napi_set_named_property(env, obj, "time1High", time1_high);
  napi_set_named_property(env, obj, "time2Low", time2_low);
  napi_set_named_property(env, obj, "time2High", time2_high);

  return obj;
}

// Test uv_tty_reset_mode, the one implemented uv_* function that lives with
// bun's terminal code instead of with the others, so the one that can
// end up missing from bun's export table. Referenced directly, like a real
// addon would.
static napi_value test_tty_reset_mode(napi_env env, napi_callback_info info) {
  napi_value ret;
  napi_create_int32(env, uv_tty_reset_mode(), &ret);
  return ret;
}

// isStdinRaw() queries the terminal mode from the OS, not from bun.
static napi_value is_stdin_raw(napi_env env, napi_callback_info info) {
#ifdef _WIN32
  DWORD mode;
  bool is_terminal = GetConsoleMode(GetStdHandle(STD_INPUT_HANDLE), &mode);
  bool is_raw = is_terminal && !(mode & ENABLE_LINE_INPUT);
#else
  struct termios mode;
  bool is_terminal = tcgetattr(0, &mode) == 0;
  bool is_raw = is_terminal && !(mode.c_lflag & ICANON);
#endif
  if (!is_terminal) {
    napi_throw_error(env, NULL, "stdin is not a terminal");
    return NULL;
  }
  napi_value ret;
  napi_get_boolean(env, is_raw, &ret);
  return ret;
}

// On Unix uv_tty_reset_mode() holds its lock across the tcsetattr() that
// restores the snapshot, so two threads calling it back to back collide
// constantly once a snapshot exists. Every result must be 0 or UV_EBUSY; "busy"
// says how many collisions this run happened to produce.
#define TTY_RESET_ITERATIONS 4000

static pthread_mutex_t tty_reset_counts = PTHREAD_MUTEX_INITIALIZER;
static int tty_reset_busy;
static int tty_reset_unexpected;

static void *tty_reset_hammer(void *arg) {
  for (int i = 0; i < TTY_RESET_ITERATIONS; i++) {
    int result = uv_tty_reset_mode();
    if (result == 0) continue;
    pthread_mutex_lock(&tty_reset_counts);
    if (result == UV_EBUSY)
      tty_reset_busy++;
    else
      tty_reset_unexpected++;
    pthread_mutex_unlock(&tty_reset_counts);
  }
  return NULL;
}

static napi_value test_tty_reset_mode_concurrent(napi_env env,
                                                 napi_callback_info info) {
  pthread_t thread;
  tty_reset_busy = 0;
  tty_reset_unexpected = 0;
  if (pthread_create(&thread, NULL, tty_reset_hammer, NULL) != 0) {
    napi_throw_error(env, NULL, "pthread_create failed");
    return NULL;
  }
  tty_reset_hammer(NULL);
  pthread_join(thread, NULL);

  napi_value obj, busy, unexpected;
  napi_create_object(env, &obj);
  napi_create_int32(env, tty_reset_busy, &busy);
  napi_create_int32(env, tty_reset_unexpected, &unexpected);
  napi_set_named_property(env, obj, "busy", busy);
  napi_set_named_property(env, obj, "unexpected", unexpected);
  return obj;
}

// ---------------------------------------------------------------------------
// Tests for the loop-backed functions: uv_default_loop, uv_queue_work, the
// uv_async_t, uv_idle_t, uv_prepare_t, uv_check_t and uv_timer_t handles, and
// their header-only helpers. Each test reports events through a JS callback
// `(event, a, b)` so uv.test.ts can check callback order, thread and loop
// iteration. uv.test.ts runs them in a child process because a stubbed uv_*
// function aborts.
// ---------------------------------------------------------------------------

struct reporter {
  napi_env env;
  napi_ref callback;
};

static void reporter_init(struct reporter *r, napi_env env,
                          napi_value callback) {
  r->env = env;
  napi_create_reference(env, callback, 1, &r->callback);
}

// Calls the JS callback. Ignores the call's status on purpose, because one test
// throws from the callback to check that the exception is reported as uncaught.
static void report(struct reporter *r, const char *event, int32_t a,
                   int32_t b) {
  napi_env env = r->env;
  napi_handle_scope scope;
  napi_open_handle_scope(env, &scope);
  napi_value callback, undefined, argv[3];
  napi_get_reference_value(env, r->callback, &callback);
  napi_get_undefined(env, &undefined);
  napi_create_string_utf8(env, event, NAPI_AUTO_LENGTH, &argv[0]);
  napi_create_int32(env, a, &argv[1]);
  napi_create_int32(env, b, &argv[2]);
  napi_call_function(env, undefined, callback, 3, argv, NULL);
  napi_close_handle_scope(env, scope);
}

static void reporter_destroy(struct reporter *r) {
  napi_delete_reference(r->env, r->callback);
}

static uv_loop_t *get_loop(napi_env env, bool use_default_loop) {
  if (use_default_loop)
    return uv_default_loop();
  uv_loop_t *loop = NULL;
  napi_get_uv_event_loop(env, &loop);
  return loop;
}

static napi_value make_int32_array(napi_env env, const int32_t *values,
                                   size_t count) {
  napi_value array;
  napi_create_array_with_length(env, count, &array);
  for (size_t i = 0; i < count; i++) {
    napi_value value;
    napi_create_int32(env, values[i], &value);
    napi_set_element(env, array, (uint32_t)i, value);
  }
  return array;
}

static void set_int32(napi_env env, napi_value object, const char *name,
                      int32_t value) {
  napi_value number;
  napi_create_int32(env, value, &number);
  napi_set_named_property(env, object, name, number);
}

static void get_args(napi_env env, napi_callback_info info, napi_value *args,
                     size_t count) {
  size_t argc = count;
  napi_get_cb_info(env, info, &argc, args, NULL, NULL);
}

static bool as_bool(napi_env env, napi_value value) {
  bool result = false;
  napi_get_value_bool(env, value, &result);
  return result;
}

// testVersion() returns { version, versionString }.
static napi_value test_version(napi_env env, napi_callback_info info) {
  napi_value result, version, version_string;
  napi_create_object(env, &result);
  napi_create_uint32(env, uv_version(), &version);
  napi_create_string_utf8(env, uv_version_string(), NAPI_AUTO_LENGTH,
                          &version_string);
  napi_set_named_property(env, result, "version", version);
  napi_set_named_property(env, result, "versionString", version_string);
  return result;
}

static void set_string(napi_env env, napi_value object, const char *key,
                       const char *text) {
  napi_value value;
  napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &value);
  napi_set_named_property(env, object, key, value);
}

// describeError(systemError, bufferSize) returns the translated code with its
// name and message, also as the *_r variants write them into bufferSize bytes.
static napi_value describe_error(napi_env env, napi_callback_info info) {
  static const char *name, *message;
  size_t argc = 2;
  napi_value argv[2], result, code;
  int32_t error;
  uint32_t size;
  char buf[64];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_get_value_int32(env, argv[0], &error);
  napi_get_value_uint32(env, argv[1], &size);

  error = uv_translate_sys_error(error);
  name = uv_err_name(error);
  message = uv_strerror(error);
  napi_create_object(env, &result);
  napi_create_int32(env, error, &code);
  napi_set_named_property(env, result, "code", code);
  set_string(env, result, "name", name);
  set_string(env, result, "message", message);
  set_string(env, result, "nameInBuffer", uv_err_name_r(error, buf, size));
  set_string(env, result, "messageInBuffer", uv_strerror_r(error, buf, size));
  return result;
}

// testSizesAndNames() checks uv_handle_size, uv_req_size and the type names
// against the headers this addon was compiled with. Addons rely on these to
// allocate handles dynamically.
static napi_value test_sizes_and_names(napi_env env, napi_callback_info info) {
  napi_value result, value;
  napi_create_object(env, &result);

  napi_get_boolean(env, uv_handle_size(UV_ASYNC) == sizeof(uv_async_t), &value);
  napi_set_named_property(env, result, "asyncSizeMatches", value);
  napi_get_boolean(env, uv_handle_size(UV_TIMER) == sizeof(uv_timer_t), &value);
  napi_set_named_property(env, result, "timerSizeMatches", value);
  napi_get_boolean(env, uv_handle_size(UV_UNKNOWN_HANDLE) == (size_t)-1,
                   &value);
  napi_set_named_property(env, result, "unknownHandleSizeIsMinusOne", value);
  napi_get_boolean(env, uv_req_size(UV_WORK) == sizeof(uv_work_t), &value);
  napi_set_named_property(env, result, "workSizeMatches", value);
  napi_get_boolean(env, uv_req_size(UV_UNKNOWN_REQ) == (size_t)-1, &value);
  napi_set_named_property(env, result, "unknownReqSizeIsMinusOne", value);
  napi_create_uint32(env, (uint32_t)sizeof(uv_async_t), &value);
  napi_set_named_property(env, result, "asyncSize", value);

  napi_create_string_utf8(env, uv_handle_type_name(UV_ASYNC), NAPI_AUTO_LENGTH,
                          &value);
  napi_set_named_property(env, result, "asyncName", value);
  napi_create_string_utf8(env, uv_handle_type_name(UV_NAMED_PIPE),
                          NAPI_AUTO_LENGTH, &value);
  napi_set_named_property(env, result, "pipeName", value);
  napi_create_string_utf8(env, uv_req_type_name(UV_WORK), NAPI_AUTO_LENGTH,
                          &value);
  napi_set_named_property(env, result, "workName", value);
  napi_get_boolean(env, uv_handle_type_name(UV_UNKNOWN_HANDLE) == NULL, &value);
  napi_set_named_property(env, result, "unknownHandleNameIsNull", value);
  napi_get_boolean(env, uv_req_type_name(UV_UNKNOWN_REQ) == NULL, &value);
  napi_set_named_property(env, result, "unknownReqNameIsNull", value);
  return result;
}

// testOsfhandle(fd) returns uv_open_osfhandle(uv_get_osfhandle(fd)), which is
// `fd` on Unix.
static napi_value test_osfhandle(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, NULL, NULL);
  int32_t fd = -1;
  napi_get_value_int32(env, args[0], &fd);
  napi_value result;
  napi_create_int32(env, uv_open_osfhandle(uv_get_osfhandle(fd)), &result);
  return result;
}

// testOsfhandleWrite(fd) writes "hello" to a file opened by JS.
static napi_value test_osfhandle_write(napi_env env, napi_callback_info info) {
  napi_value args[1], result;
  get_args(env, info, args, 1);
  int32_t fd = -1;
  napi_get_value_int32(env, args[0], &fd);
#ifdef _WIN32
  DWORD written = 0;
  if (!WriteFile(uv_get_osfhandle(fd), "hello", 5, &written, NULL))
    written = -1;
#else
  ssize_t written = write(uv_get_osfhandle(fd), "hello", 5);
#endif
  napi_create_int32(env, (int32_t)written, &result);
  return result;
}

// testOsfhandleOpen(path) opens a file natively and returns an fd for JS.
static napi_value test_osfhandle_open(napi_env env, napi_callback_info info) {
  napi_value args[1], result;
  get_args(env, info, args, 1);
  char path[4096];
  napi_get_value_string_utf8(env, args[0], path, sizeof(path), NULL);
#ifdef _WIN32
  HANDLE file = CreateFileA(path, GENERIC_READ, FILE_SHARE_READ, NULL,
                            OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
#else
  int file = open(path, O_RDONLY);
#endif
  napi_create_int32(env, uv_open_osfhandle(file), &result);
  return result;
}

struct contended_mutex {
  uv_mutex_t mutex;
  int32_t result;
};

static void *trylock_and_unlock(void *arg) {
  struct contended_mutex *test = arg;
  test->result = uv_mutex_trylock(&test->mutex);
  if (test->result == 0)
    uv_mutex_unlock(&test->mutex);
  return NULL;
}

static int32_t run_trylock_thread(struct contended_mutex *test) {
  pthread_t thread;
  if (pthread_create(&thread, NULL, trylock_and_unlock, test) != 0)
    return 1;
  pthread_join(thread, NULL);
  return test->result;
}

// testMutexContended(isRecursive) returns uv_mutex_trylock's result on the
// owning thread, on another thread, and on another thread after the unlock.
static napi_value test_mutex_contended(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct contended_mutex test;
  if (as_bool(env, args[0]))
    uv_mutex_init_recursive(&test.mutex);
  else
    uv_mutex_init(&test.mutex);
  int32_t results[3];
  uv_mutex_lock(&test.mutex);
  trylock_and_unlock(&test);
  results[0] = test.result;
  results[1] = run_trylock_thread(&test);
  uv_mutex_unlock(&test.mutex);
  results[2] = run_trylock_thread(&test);
  uv_mutex_destroy(&test.mutex);
  return make_int32_array(env, results, 3);
}

#define ONCE_THREAD_COUNT 8

static uv_once_t once_race_guard = UV_ONCE_INIT;
static atomic_int once_race_call_count;
static atomic_int once_race_is_finished;
static atomic_int once_race_observer_count;

static void once_race_callback(void) {
  atomic_fetch_add(&once_race_call_count, 1);
  // Leaves time for other threads to enter the callback or return early.
  usleep(20 * 1000);
  atomic_store(&once_race_is_finished, 1);
}

static void *once_race_thread(void *arg) {
  uv_once(&once_race_guard, once_race_callback);
  atomic_fetch_add(&once_race_observer_count,
                   atomic_load(&once_race_is_finished));
  return NULL;
}

// testOnceRace() returns the callback's call count and the number of threads
// that observed it finished when uv_once returned.
static napi_value test_once_race(napi_env env, napi_callback_info info) {
  pthread_t threads[ONCE_THREAD_COUNT];
  for (int i = 0; i < ONCE_THREAD_COUNT; i++) {
    if (pthread_create(&threads[i], NULL, once_race_thread, NULL) != 0)
      abort();
  }
  for (int i = 0; i < ONCE_THREAD_COUNT; i++)
    pthread_join(threads[i], NULL);
  int32_t results[] = {atomic_load(&once_race_call_count),
                       atomic_load(&once_race_observer_count)};
  return make_int32_array(env, results, 2);
}

// testCwdCapacity(capacity) returns { rc, size, cwd, isSentinelModified }.
static napi_value test_cwd_capacity(napi_env env, napi_callback_info info) {
  napi_value args[1], result, value;
  get_args(env, info, args, 1);
  uint32_t capacity = 0;
  napi_get_value_uint32(env, args[0], &capacity);
  char *buffer = malloc(capacity + 1);
  memset(buffer, '#', capacity + 1);
  size_t size = capacity;
  int rc = uv_cwd(buffer, &size);
  napi_create_object(env, &result);
  set_int32(env, result, "rc", rc);
  set_int32(env, result, "size", (int32_t)size);
  if (rc == 0) {
    napi_create_string_utf8(env, buffer, NAPI_AUTO_LENGTH, &value);
    napi_set_named_property(env, result, "cwd", value);
  }
  napi_get_boolean(env, buffer[capacity] != '#', &value);
  napi_set_named_property(env, result, "isSentinelModified", value);
  free(buffer);
  return result;
}

static struct {
  uv_check_t checks[4];
  uv_idle_t idle;
  struct reporter reporter;
  int call_count;
} order;

static void order_idle_cb(uv_idle_t *handle) {}

static void order_check_cb(uv_check_t *handle) {
  int index = (int)(handle - order.checks);
  report(&order.reporter, "check", index, ++order.call_count);
  if (order.call_count == 2)
    uv_check_start(&order.checks[3], order_check_cb);
  if (order.call_count == 7) {
    for (int i = 0; i < 4; i++)
      uv_close((uv_handle_t *)&order.checks[i], NULL);
    uv_close((uv_handle_t *)&order.idle, NULL);
    reporter_destroy(&order.reporter);
  }
}

// testWatcherOrder(callback) starts three check handles, and a fourth one from
// the second callback. Reports `check <index> <call>` for two iterations.
// The idle handle keeps the poll from blocking.
static napi_value test_watcher_order(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  reporter_init(&order.reporter, env, args[0]);
  uv_loop_t *loop = get_loop(env, false);
  uv_idle_init(loop, &order.idle);
  uv_idle_start(&order.idle, order_idle_cb);
  for (int i = 0; i < 4; i++)
    uv_check_init(loop, &order.checks[i]);
  for (int i = 0; i < 3; i++)
    uv_check_start(&order.checks[i], order_check_cb);
  return NULL;
}

// testZeroedHandle() uses a handle that was never passed to uv_*_init.
static napi_value test_zeroed_handle(napi_env env, napi_callback_info info) {
  static uv_async_t async;
  uv_handle_t *handle = (uv_handle_t *)&async;
  uv_ref(handle);
  uv_unref(handle);
  int32_t results[] = {uv_is_active(handle), uv_is_closing(handle),
                       uv_has_ref(handle), uv_async_send(&async)};
  return make_int32_array(env, results, 4);
}

static void *call_uv_default_loop(void *out) {
  *(uv_loop_t **)out = uv_default_loop();
  return NULL;
}

// testLoops() checks how the loops relate. On the main thread,
// napi_get_uv_event_loop returns uv_default_loop(). In a Worker it returns the
// Worker's own loop. uv_default_loop() is the same loop on every thread, and
// its `data` slot belongs to the addon.
static napi_value test_loops(napi_env env, napi_callback_info info) {
  uv_loop_t *napi_loop = get_loop(env, false);
  uv_loop_t *default_loop = uv_default_loop();
  uv_loop_t *default_loop_from_thread = NULL;
  pthread_t thread;
  if (pthread_create(&thread, NULL, call_uv_default_loop,
                     &default_loop_from_thread) != 0) {
    napi_throw_error(env, NULL, "pthread_create failed");
    return NULL;
  }
  pthread_join(thread, NULL);

  int marker;
  uv_loop_set_data(napi_loop, &marker);
  bool data_round_trips =
      uv_loop_get_data(napi_loop) == &marker && napi_loop->data == &marker;
  uv_loop_set_data(napi_loop, NULL);

  napi_value result, value;
  napi_create_object(env, &result);
  napi_get_boolean(env, napi_loop != NULL, &value);
  napi_set_named_property(env, result, "napiLoopIsSet", value);
  napi_get_boolean(env, napi_loop == default_loop, &value);
  napi_set_named_property(env, result, "napiLoopIsDefaultLoop", value);
  napi_get_boolean(env, default_loop_from_thread == default_loop, &value);
  napi_set_named_property(env, result, "defaultLoopIsSameFromThread", value);
  napi_get_boolean(env, data_round_trips, &value);
  napi_set_named_property(env, result, "loopDataRoundTrips", value);
  return result;
}

// testErrors() returns the result of each invalid call, all UV_EINVAL (listed
// in uv.test.ts). It closes the two handles it initializes so the process can
// exit. They're static because a handle must outlive its close.
static void unused_async_cb(uv_async_t *handle) { (void)handle; }
static void unused_idle_cb(uv_idle_t *handle) { (void)handle; }
static void unused_timer_cb(uv_timer_t *handle) { (void)handle; }

static uv_idle_t errors_idle;
static uv_timer_t errors_timer;

static napi_value test_errors(napi_env env, napi_callback_info info) {
  uv_loop_t *loop = get_loop(env, false);
  uv_async_t async;
  uv_check_t check;
  uv_timer_t timer;
  uv_work_t work;
  uv_req_t not_work;
  memset(&not_work, 0, sizeof(not_work));
  if (uv_idle_init(loop, &errors_idle) != 0 ||
      uv_timer_init(loop, &errors_timer) != 0) {
    napi_throw_error(env, NULL, "init failed");
    return NULL;
  }
  int32_t results[] = {
      uv_async_init(NULL, &async, unused_async_cb),
      uv_check_init(NULL, &check),
      uv_timer_init(NULL, &timer),
      uv_queue_work(loop, &work, NULL, NULL),
      uv_cancel(&not_work),
      // No callback.
      uv_idle_start(&errors_idle, NULL),
      uv_timer_start(&errors_timer, NULL, 0, 0),
      // Never started, so there's nothing to repeat.
      uv_timer_again(&errors_timer),
      // Wrong handle type.
      uv_prepare_start((uv_prepare_t *)&errors_idle,
                       (uv_prepare_cb)unused_idle_cb),
      uv_prepare_stop((uv_prepare_t *)&errors_idle),
      uv_idle_start((uv_idle_t *)&errors_timer, unused_idle_cb),
      uv_timer_start((uv_timer_t *)&errors_idle, unused_timer_cb, 0, 0),
      uv_timer_stop((uv_timer_t *)&errors_idle),
      uv_timer_again((uv_timer_t *)&errors_idle),
      uv_async_send((uv_async_t *)&errors_timer),
  };
  uv_close((uv_handle_t *)&errors_idle, NULL);
  uv_close((uv_handle_t *)&errors_timer, NULL);
  return make_int32_array(env, results, sizeof(results) / sizeof(results[0]));
}

// --- uv_async_t -------------------------------------------------------------

struct async_test {
  uv_async_t handle;
  struct reporter reporter;
  int calls;
};

static void async_test_close_cb(uv_handle_t *handle) {
  struct async_test *test = handle->data;
  report(&test->reporter, "close", uv_is_closing(handle),
         uv_handle_get_data(handle) == test);
  reporter_destroy(&test->reporter);
  free(test);
}

static void async_test_cb(uv_async_t *handle) {
  struct async_test *test = handle->data;
  test->calls++;
  report(&test->reporter, "async", test->calls,
         uv_is_active((uv_handle_t *)handle));
  if (test->calls == 1) {
    // A send from inside the callback must trigger another callback.
    uv_async_send(handle);
    return;
  }
  uv_close((uv_handle_t *)handle, async_test_close_cb);
  // The handle is closing immediately, but close_cb runs later.
  report(&test->reporter, "closing", uv_is_closing((uv_handle_t *)handle),
         uv_is_active((uv_handle_t *)handle));
}

static void *send_after_a_while(void *arg) {
  usleep(30 * 1000);
  uv_async_send(arg);
  return NULL;
}

// Calls uv_async_init and throws if it fails, so the test fails here instead of
// on bogus events from an uninitialized handle.
static bool init_async(napi_env env, uv_loop_t *loop, uv_async_t *handle,
                       uv_async_cb cb) {
  int rc = uv_async_init(loop, handle, cb);
  if (rc != 0) {
    char message[64];
    snprintf(message, sizeof(message), "uv_async_init returned %d", rc);
    napi_throw_error(env, NULL, message);
    return false;
  }
  return true;
}

// testAsync(useDefaultLoop, sendFromThread, callback) reports these events:
//   async 1 1      first callback, for the three coalesced sends
//   async 2 1      the callback's own send
//   closing 1 0    right after uv_close
//   close 1 1      the deferred close callback
// The calling script returns right away, so only the ref'd handle keeps the
// process alive until the events fire.
// Returns [is_active, is_closing, has_ref] right after init.
static napi_value test_async(napi_env env, napi_callback_info info) {
  napi_value args[3];
  get_args(env, info, args, 3);
  bool use_default_loop = as_bool(env, args[0]);
  bool send_from_thread = as_bool(env, args[1]);

  struct async_test *test = calloc(1, sizeof(*test));
  reporter_init(&test->reporter, env, args[2]);
  test->handle.data = test; // set before init, as addons commonly do
  uv_loop_t *loop = get_loop(env, use_default_loop);
  if (!init_async(env, loop, &test->handle, async_test_cb))
    return NULL;
  if (test->handle.data != test ||
      uv_handle_get_loop((uv_handle_t *)&test->handle) != loop ||
      uv_handle_get_type((uv_handle_t *)&test->handle) != UV_ASYNC) {
    napi_throw_error(env, NULL, "uv_async_init didn't set up the handle");
    return NULL;
  }
  int32_t observed[3] = {
      uv_is_active((uv_handle_t *)&test->handle),
      uv_is_closing((uv_handle_t *)&test->handle),
      uv_has_ref((uv_handle_t *)&test->handle),
  };

  if (send_from_thread) {
    pthread_t thread;
    if (pthread_create(&thread, NULL, send_after_a_while, &test->handle) != 0) {
      napi_throw_error(env, NULL, "pthread_create failed");
      return NULL;
    }
    pthread_detach(thread);
  } else {
    // Nothing can run the callback between these, so they coalesce into one.
    uv_async_send(&test->handle);
    uv_async_send(&test->handle);
    uv_async_send(&test->handle);
  }
  return make_int32_array(env, observed, 3);
}

// testAsyncCloseWithSendPending(callback) sends and then closes a handle before
// the loop iterates, so only the close callback runs. A send after uv_close
// (allowed until close_cb) doesn't trigger a callback either.
// Returns [is_active, is_closing, send after close] right after uv_close.
static napi_value test_async_close_with_send_pending(napi_env env,
                                                     napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct async_test *test = calloc(1, sizeof(*test));
  reporter_init(&test->reporter, env, args[0]);
  if (!init_async(env, get_loop(env, false), &test->handle, async_test_cb))
    return NULL;
  uv_handle_set_data((uv_handle_t *)&test->handle, test);
  uv_async_send(&test->handle);
  uv_close((uv_handle_t *)&test->handle, async_test_close_cb);
  uv_close((uv_handle_t *)&test->handle, async_test_close_cb); // ignored
  int32_t observed[3] = {
      uv_is_active((uv_handle_t *)&test->handle),
      uv_is_closing((uv_handle_t *)&test->handle),
      uv_async_send(&test->handle),
  };
  return make_int32_array(env, observed, 3);
}

// --- uv_async_send from another thread ---------------------------------------

#define STRESS_ROUNDS 200
#define STRESS_BURST 2000

struct stress_test {
  uv_async_t handle;
  struct reporter reporter;
  pthread_t sender;
  atomic_int callbacks;
};

static void *stress_sender(void *arg) {
  struct stress_test *test = arg;
  // Each round is one send and one callback. A send that arrives after the loop
  // consumed the previous one must wake the loop again. A lost wakeup hangs
  // here until the test times out.
  for (int round = 1; round <= STRESS_ROUNDS; round++) {
    uv_async_send(&test->handle);
    while (atomic_load(&test->callbacks) < round)
      sched_yield();
  }
  // The pending flag was cleared before the last round's callback ran, so this
  // burst triggers exactly one more callback, which closes the handle. The
  // remaining sends arrive during or after uv_close, which is allowed until
  // close_cb runs. close_cb joins this thread before it frees the handle.
  for (int i = 0; i < STRESS_BURST; i++)
    uv_async_send(&test->handle);
  return NULL;
}

static void stress_close_cb(uv_handle_t *handle) {
  struct stress_test *test = handle->data;
  pthread_join(test->sender, NULL);
  report(&test->reporter, "done", atomic_load(&test->callbacks),
         uv_is_closing(handle));
  reporter_destroy(&test->reporter);
  free(test);
}

static void stress_async_cb(uv_async_t *handle) {
  struct stress_test *test = handle->data;
  if (atomic_fetch_add(&test->callbacks, 1) + 1 > STRESS_ROUNDS)
    uv_close((uv_handle_t *)handle, stress_close_cb);
}

// testAsyncStress(callback) reports `done <STRESS_ROUNDS + 1> 1`: one callback
// per round, plus one for the burst, which closes the handle.
static napi_value test_async_stress(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct stress_test *test = calloc(1, sizeof(*test));
  reporter_init(&test->reporter, env, args[0]);
  test->handle.data = test;
  if (!init_async(env, get_loop(env, false), &test->handle, stress_async_cb))
    return NULL;
  if (pthread_create(&test->sender, NULL, stress_sender, test) != 0) {
    napi_throw_error(env, NULL, "pthread_create failed");
    return NULL;
  }
  return NULL;
}

static struct {
  uv_async_t handle;
  pthread_t sender;
  atomic_uint sends;
  atomic_bool stop;
} flood;

static void *flood_sender(void *arg) {
  while (!atomic_load(&flood.stop)) {
    uv_async_send(&flood.handle);
    atomic_fetch_add(&flood.sends, 1);
  }
  return NULL;
}

// Returns after a whole send ran during the callback, so the handle is always
// pending again when the callback returns.
static void flood_async_cb(uv_async_t *handle) {
  unsigned start = atomic_load(&flood.sends);
  while (atomic_load(&flood.sends) - start < 2)
    sched_yield();
}

// startAsyncFlood() sends from another thread in a tight loop until
// stopAsyncFlood() is called.
static napi_value start_async_flood(napi_env env, napi_callback_info info) {
  if (!init_async(env, get_loop(env, false), &flood.handle, flood_async_cb))
    return NULL;
  if (pthread_create(&flood.sender, NULL, flood_sender, NULL) != 0)
    napi_throw_error(env, NULL, "pthread_create failed");
  return NULL;
}

static napi_value stop_async_flood(napi_env env, napi_callback_info info) {
  atomic_store(&flood.stop, true);
  pthread_join(flood.sender, NULL);
  uv_close((uv_handle_t *)&flood.handle, NULL);
  return NULL;
}

static uv_async_t unref_test_handle;

// testAsyncRef() checks that uv_ref and uv_unref are idempotent. Returns
// uv_has_ref after each step. The handle is never closed, only unref'd, so the
// process must still exit.
static napi_value test_async_ref(napi_env env, napi_callback_info info) {
  uv_handle_t *handle = (uv_handle_t *)&unref_test_handle;
  if (!init_async(env, get_loop(env, false), &unref_test_handle,
                  unused_async_cb))
    return NULL;
  int32_t observed[6];
  observed[0] = uv_has_ref(handle);
  uv_unref(handle);
  observed[1] = uv_has_ref(handle);
  uv_unref(handle);
  observed[2] = uv_has_ref(handle);
  uv_ref(handle);
  observed[3] = uv_has_ref(handle);
  uv_ref(handle);
  observed[4] = uv_has_ref(handle);
  uv_unref(handle);
  observed[5] = uv_has_ref(handle);
  return make_int32_array(env, observed, 6);
}

// --- uv_queue_work ----------------------------------------------------------

struct work_test {
  uv_work_t req;
  struct reporter reporter;
  pthread_t loop_thread;
  int work_ran;
  int work_ran_off_the_loop_thread;
};

static void work_test_work_cb(uv_work_t *req) {
  struct work_test *test = req->data;
  test->work_ran = 1;
  test->work_ran_off_the_loop_thread =
      !pthread_equal(pthread_self(), test->loop_thread);
  // The script has returned by now, so the request must keep the process alive.
  usleep(20 * 1000);
}

// Reports "after" with the status and one bit per check that passed:
//   1 work_cb ran                  2 work_cb ran off the loop thread
//   4 after_work_cb is on the loop thread
//   8 data is unchanged            16 req->loop is the loop it was queued on
//   32 uv_req_get_type returns UV_WORK
//   64 uv_cancel on a finished request returns UV_EBUSY
static void work_test_after_work_cb(uv_work_t *req, int status) {
  struct work_test *test = uv_req_get_data((uv_req_t *)req);
  uv_loop_t *loop = NULL;
  napi_get_uv_event_loop(test->reporter.env, &loop);
  int32_t passed = 0;
  if (test->work_ran)
    passed |= 1;
  if (test->work_ran_off_the_loop_thread)
    passed |= 2;
  if (pthread_equal(pthread_self(), test->loop_thread))
    passed |= 4;
  if (req->data == test)
    passed |= 8;
  if (req->loop == loop)
    passed |= 16;
  if (uv_req_get_type((uv_req_t *)req) == UV_WORK)
    passed |= 32;
  if (uv_cancel((uv_req_t *)req) == UV_EBUSY)
    passed |= 64;
  report(&test->reporter, "after", status, passed);
  reporter_destroy(&test->reporter);
  free(test);
}

static struct work_test *queue_work(napi_env env, napi_value callback) {
  struct work_test *test = calloc(1, sizeof(*test));
  reporter_init(&test->reporter, env, callback);
  test->loop_thread = pthread_self();
  uv_req_set_data((uv_req_t *)&test->req, test); // set before queueing
  int rc = uv_queue_work(get_loop(env, false), &test->req, work_test_work_cb,
                         work_test_after_work_cb);
  if (rc != 0) {
    napi_throw_error(env, NULL, "uv_queue_work failed");
    return NULL;
  }
  return test;
}

// testQueueWork(callback) reports `after 0 127`.
static napi_value test_queue_work(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  queue_work(env, args[0]);
  return NULL;
}

// testCancelWork(callback) queues work and cancels it immediately. Returns
// uv_cancel's result: 0 if the request was still queued (the event is then
// `after UV_ECANCELED` with the work_cb bits clear), or UV_EBUSY if a pool
// thread had already started it (then `after 0` with the work_cb bits set).
static napi_value test_cancel_work(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct work_test *test = queue_work(env, args[0]);
  if (test == NULL)
    return NULL;
  napi_value result;
  napi_create_int32(env, uv_cancel((uv_req_t *)&test->req), &result);
  return result;
}

static uv_work_t work_pair[2];
static atomic_int works_running;
static atomic_bool works_released;

static void blocking_work_cb(uv_work_t *req) {
  (void)req;
  atomic_fetch_add(&works_running, 1);
  while (!atomic_load(&works_released)) {
    usleep(1000);
  }
}

// Returns once both requests occupy a thread.
static napi_value queue_blocking_works(napi_env env, napi_callback_info info) {
  for (int i = 0; i < 2; i++) {
    uv_queue_work(get_loop(env, false), &work_pair[i], blocking_work_cb, NULL);
  }
  while (atomic_load(&works_running) < 2) {
    usleep(1000);
  }
  return NULL;
}

static napi_value release_blocking_works(napi_env env,
                                         napi_callback_info info) {
  atomic_store(&works_released, true);
  return NULL;
}

static uv_work_t releasing_work;

static void releasing_work_cb(uv_work_t *req) {
  (void)req;
  printf("work\n");
  fflush(stdout);
}

static void releasing_after_work_cb(uv_work_t *req, int status) {
  (void)req;
  printf("after %d\n", status);
  fflush(stdout);
  atomic_store(&works_released, true);
}

// queueReleasingWork(cancel) returns the results of two uv_cancel calls.
static napi_value queue_releasing_work(napi_env env, napi_callback_info info) {
  napi_value args[1];
  bool cancel;
  get_args(env, info, args, 1);
  napi_get_value_bool(env, args[0], &cancel);
  uv_queue_work(get_loop(env, false), &releasing_work, releasing_work_cb,
                releasing_after_work_cb);
  if (!cancel)
    return NULL;
  int32_t results[2];
  results[0] = uv_cancel((uv_req_t *)&releasing_work);
  results[1] = uv_cancel((uv_req_t *)&releasing_work);
  return make_int32_array(env, results, 2);
}

static uv_async_t releasing_async;

static void releasing_async_cb(uv_async_t *handle) {
  printf("async\n");
  fflush(stdout);
  uv_close((uv_handle_t *)handle, NULL);
  atomic_store(&works_released, true);
}

static napi_value send_releasing_async(napi_env env, napi_callback_info info) {
  uv_async_init(get_loop(env, false), &releasing_async, releasing_async_cb);
  uv_async_send(&releasing_async);
  return NULL;
}

static uv_async_t ordered_asyncs[3];

static void ordered_async_cb(uv_async_t *handle) {
  printf("async %d\n", (int)(handle - ordered_asyncs));
  fflush(stdout);
  uv_unref((uv_handle_t *)handle);
}

static napi_value test_async_order(napi_env env, napi_callback_info info) {
  for (int i = 0; i < 3; i++)
    uv_async_init(get_loop(env, false), &ordered_asyncs[i], ordered_async_cb);
  for (int i = 2; i >= 0; i--)
    uv_async_send(&ordered_asyncs[i]);
  return NULL;
}

static uv_async_t checked_async;
static uv_check_t checked_check;
static uv_timer_t checked_timer;
static uv_work_t checked_work;
static bool checked_callback_ran;

static void checked_async_cb(uv_async_t *handle) { checked_callback_ran = true; }

static void checked_work_cb(uv_work_t *req) {
  // Until after the engine's startup timer, which would wake the event loop.
  usleep(200 * 1000);
}

static void *checked_thread(void *arg) {
  checked_work_cb(NULL);
  uv_async_send(&checked_async);
  return NULL;
}

static void checked_after_work_cb(uv_work_t *req, int status) {
  checked_callback_ran = true;
}

static void checked_timer_cb(uv_timer_t *handle) {
  printf("timer\n");
  fflush(stdout);
}

static void checked_check_cb(uv_check_t *handle) {
  if (!checked_callback_ran)
    return;
  printf("check\n");
  fflush(stdout);
  uv_check_stop(handle);
  uv_timer_stop(&checked_timer);
  uv_unref((uv_handle_t *)&checked_async);
}

// testCheckAfterCallback(usesAsync): only the check handle ends the process.
static napi_value test_check_after_callback(napi_env env,
                                            napi_callback_info info) {
  napi_value args[1];
  bool uses_async;
  get_args(env, info, args, 1);
  napi_get_value_bool(env, args[0], &uses_async);
  uv_loop_t *loop = get_loop(env, false);
  uv_async_init(loop, &checked_async, checked_async_cb);
  uv_check_init(loop, &checked_check);
  uv_check_start(&checked_check, checked_check_cb);
  uv_timer_init(loop, &checked_timer);
  uv_timer_start(&checked_timer, checked_timer_cb, 60 * 1000, 0);
  if (uses_async) {
    pthread_t thread;
    pthread_create(&thread, NULL, checked_thread, NULL);
    pthread_detach(thread);
  } else {
    uv_queue_work(loop, &checked_work, checked_work_cb, checked_after_work_cb);
  }
  return NULL;
}

// --- uv_default_loop on another thread ---------------------------------------

static uv_work_t default_loop_work;
static uv_timer_t default_loop_timer;
static pthread_t default_loop_caller;

static void print_thread(void) {
  printf("on the calling thread: %d\n",
         pthread_equal(pthread_self(), default_loop_caller) != 0);
  fflush(stdout);
}

static void default_loop_work_cb(uv_work_t *req) { (void)req; }

static void default_loop_after_work_cb(uv_work_t *req, int status) {
  (void)req;
  (void)status;
  print_thread();
}

static void default_loop_timer_cb(uv_timer_t *handle) {
  print_thread();
  uv_close((uv_handle_t *)handle, NULL);
}

static napi_value test_default_loop_work(napi_env env,
                                         napi_callback_info info) {
  default_loop_caller = pthread_self();
  uv_queue_work(uv_default_loop(), &default_loop_work, default_loop_work_cb,
                default_loop_after_work_cb);
  return NULL;
}

static napi_value test_default_loop_timer(napi_env env,
                                          napi_callback_info info) {
  default_loop_caller = pthread_self();
  uv_timer_init(uv_default_loop(), &default_loop_timer);
  uv_timer_start(&default_loop_timer, default_loop_timer_cb, 1, 0);
  return NULL;
}

static atomic_bool thread_work_ran;

static void thread_work_cb(uv_work_t *req) {
  (void)req;
  atomic_store(&thread_work_ran, true);
}

// Returns once the work has run, which it does without the JS thread.
static void *queue_work_thread(void *out) {
  int32_t *result = out;
  *result = uv_queue_work(uv_default_loop(), &default_loop_work, thread_work_cb,
                          default_loop_after_work_cb);
  while (*result == 0 && !atomic_load(&thread_work_ran)) {
    sched_yield();
  }
  return NULL;
}

static napi_value test_queue_work_from_thread(napi_env env,
                                              napi_callback_info info) {
  int32_t result;
  pthread_t thread;
  default_loop_caller = pthread_self();
  if (pthread_create(&thread, NULL, queue_work_thread, &result) != 0) {
    napi_throw_error(env, NULL, "pthread_create failed");
    return NULL;
  }
  pthread_join(thread, NULL);
  return make_int32_array(env, &result, 1);
}

// --- handles on a thread other than the loop's -------------------------------

static uv_async_t foreign_async;
static uv_timer_t foreign_timer;
static atomic_bool foreign_async_ran;

static void print_line(const char *line) {
  printf("%s\n", line);
  fflush(stdout);
}

static void foreign_close_cb(uv_handle_t *handle) { print_line("close"); }

static void foreign_async_cb(uv_async_t *handle) {
  print_line("async");
  atomic_store(&foreign_async_ran, true);
}

static void foreign_closing_async_cb(uv_async_t *handle) {
  print_line("async");
  uv_close((uv_handle_t *)handle, NULL);
}

static void foreign_timer_cb(uv_timer_t *handle) {
  print_line("timer");
  uv_close((uv_handle_t *)handle, NULL);
}

static void *foreign_init_async(void *loop) {
  uv_async_init(loop, &foreign_async, foreign_closing_async_cb);
  uv_async_send(&foreign_async);
  return NULL;
}

static void *foreign_unref(void *loop) {
  uv_unref((uv_handle_t *)&foreign_async);
  uv_unref((uv_handle_t *)&foreign_timer);
  return NULL;
}

static void *foreign_close(void *loop) {
  uv_close((uv_handle_t *)&foreign_async, foreign_close_cb);
  uv_close((uv_handle_t *)&foreign_timer, foreign_close_cb);
  return NULL;
}

static void *foreign_start_timer(void *loop) {
  uv_timer_init(loop, &foreign_timer);
  uv_timer_start(&foreign_timer, foreign_timer_cb, 1, 0);
  return NULL;
}

// testFromWaitedThread(index): the JS thread waits while the other one makes
// its calls.
static napi_value test_from_waited_thread(napi_env env,
                                          napi_callback_info info) {
  static void *(*const entries[])(void *) = {
      foreign_init_async, foreign_start_timer, foreign_unref, foreign_close};
  napi_value arg;
  uint32_t index;
  pthread_t thread;
  get_args(env, info, &arg, 1);
  napi_get_value_uint32(env, arg, &index);
  uv_loop_t *loop = get_loop(env, false);
  if (index >= 2) {
    uv_async_init(loop, &foreign_async, foreign_async_cb);
    uv_timer_init(loop, &foreign_timer);
    uv_timer_start(&foreign_timer, foreign_timer_cb, 1000000, 0);
  }
  pthread_create(&thread, NULL, entries[index], loop);
  pthread_join(thread, NULL);
  return NULL;
}

static void ref_around_send_work_cb(uv_work_t *req) {
  uv_ref((uv_handle_t *)&foreign_async);
  uv_async_send(&foreign_async);
  while (!atomic_load(&foreign_async_ran)) {
    sched_yield();
  }
  uv_unref((uv_handle_t *)&foreign_async);
}

static napi_value test_ref_around_send(napi_env env, napi_callback_info info) {
  uv_loop_t *loop = get_loop(env, false);
  uv_async_init(loop, &foreign_async, foreign_async_cb);
  uv_unref((uv_handle_t *)&foreign_async);
  uv_queue_work(loop, &default_loop_work, ref_around_send_work_cb, NULL);
  return NULL;
}

static napi_value test_default_loop_async(napi_env env,
                                          napi_callback_info info) {
  foreign_init_async(uv_default_loop());
  return NULL;
}

static napi_value start_default_loop_timer(napi_env env,
                                           napi_callback_info info) {
  uv_timer_init(uv_default_loop(), &foreign_timer);
  uv_timer_start(&foreign_timer, foreign_timer_cb, 1000000, 0);
  return NULL;
}

static napi_value restart_default_loop_timer(napi_env env,
                                             napi_callback_info info) {
  uv_timer_start(&foreign_timer, foreign_timer_cb, 1, 0);
  return NULL;
}

static void close_at_exit(void) {
  uv_close((uv_handle_t *)&foreign_async, NULL);
  print_line("returned");
}

// Bun counts the threads inside uv_async_send in the field after async_cb.
static napi_value test_close_at_exit_with_sender_inside(
    napi_env env, napi_callback_info info) {
  uv_async_init(get_loop(env, false), &foreign_async, foreign_async_cb);
  *(int32_t *)(&foreign_async.async_cb + 1) = 1;
  atexit(close_at_exit);
  return NULL;
}

static uv_async_t progress_async, blocking_async;
static uv_work_t progress_work;
static atomic_bool progress_allowed, progress_sent;

static void progress_async_cb(uv_async_t *handle) { print_line("progress"); }

static void progress_work_cb(uv_work_t *req) {
  while (!atomic_load(&progress_allowed)) {
    sched_yield();
  }
  uv_async_send(&progress_async);
  atomic_store(&progress_sent, true);
}

static void progress_after_work_cb(uv_work_t *req, int status) {
  print_line("after work");
  uv_close((uv_handle_t *)&progress_async, NULL);
}

static void blocking_async_cb(uv_async_t *handle) {
  atomic_store(&progress_allowed, true);
  while (!atomic_load(&progress_sent)) {
    sched_yield();
  }
  // The order holds without this. It lets the completion be posted first.
  usleep(10000);
  uv_close((uv_handle_t *)handle, NULL);
}

static napi_value test_progress_before_after_work(napi_env env,
                                                  napi_callback_info info) {
  uv_loop_t *loop = get_loop(env, false);
  uv_async_init(loop, &progress_async, progress_async_cb);
  uv_async_init(loop, &blocking_async, blocking_async_cb);
  uv_queue_work(loop, &progress_work, progress_work_cb, progress_after_work_cb);
  uv_async_send(&blocking_async);
  return NULL;
}

static uv_timer_t close_order_timers[3];

static void close_order_cb(uv_handle_t *handle) {
  print_line(handle->data);
  if (handle == (uv_handle_t *)&close_order_timers[1]) {
    uv_close((uv_handle_t *)&close_order_timers[2], close_order_cb);
  }
}

static napi_value test_close_in_close_cb(napi_env env,
                                         napi_callback_info info) {
  static char *const names[] = {"first", "second", "third"};
  for (int i = 0; i < 3; i++) {
    uv_timer_init(get_loop(env, false), &close_order_timers[i]);
    close_order_timers[i].data = names[i];
  }
  uv_close((uv_handle_t *)&close_order_timers[0], close_order_cb);
  uv_close((uv_handle_t *)&close_order_timers[1], close_order_cb);
  return NULL;
}

static napi_value test_init_after_close(napi_env env, napi_callback_info info) {
  uv_loop_t *loop = get_loop(env, false);
  uv_async_init(loop, &foreign_async, foreign_async_cb);
  uv_close((uv_handle_t *)&foreign_async, foreign_close_cb);
  uv_timer_init(loop, &foreign_timer);
  uv_close((uv_handle_t *)&foreign_timer, NULL);
  uv_timer_init(loop, &foreign_timer);
  uv_close((uv_handle_t *)&foreign_timer, foreign_close_cb);
  uv_timer_init(loop, &foreign_timer);
  return NULL;
}

static uv_async_t racing_async;
static int racing_rounds;

static void racing_async_cb(uv_async_t *handle) {}
static void racing_close_cb(uv_handle_t *handle);

static void *send_and_close(void *arg) {
  uv_async_send(&racing_async);
  uv_close((uv_handle_t *)&racing_async, racing_close_cb);
  return NULL;
}

static void start_send_and_close(uv_loop_t *loop) {
  pthread_t thread;
  uv_async_init(loop, &racing_async, racing_async_cb);
  pthread_create(&thread, NULL, send_and_close, NULL);
  pthread_detach(thread);
}

static void racing_close_cb(uv_handle_t *handle) {
  if (++racing_rounds < 2000) {
    start_send_and_close(handle->loop);
  } else {
    foreign_init_async(handle->loop);
  }
}

static napi_value test_send_and_close_on_thread(napi_env env,
                                                napi_callback_info info) {
  start_send_and_close(get_loop(env, false));
  return NULL;
}

// --- uv_idle_t / uv_prepare_t / uv_check_t -----------------------------------

struct watcher_test {
  uv_idle_t idle;
  uv_prepare_t prepare;
  uv_check_t check;
  struct reporter reporter;
  int iterations;
  bool close_requested;
  int open;
};

// Reports "close <type name>", using the type that the init function stored.
static void watcher_test_close_cb(uv_handle_t *handle) {
  struct watcher_test *test = uv_handle_get_data(handle);
  char event[32];
  snprintf(event, sizeof(event), "close %s",
           uv_handle_type_name(uv_handle_get_type(handle)));
  report(&test->reporter, event, uv_is_closing(handle), uv_is_active(handle));
  if (--test->open == 0) {
    reporter_destroy(&test->reporter);
    free(test);
  }
}

// Called from a check callback, so this closes the handles, including the check
// handle itself, while the loop is iterating over them.
static void watcher_test_close_all(struct watcher_test *test) {
  if (test->open == 3)
    uv_close((uv_handle_t *)&test->idle, watcher_test_close_cb);
  uv_close((uv_handle_t *)&test->prepare, watcher_test_close_cb);
  uv_close((uv_handle_t *)&test->check, watcher_test_close_cb);
  report(&test->reporter, "closing", uv_is_closing((uv_handle_t *)&test->check),
         uv_is_active((uv_handle_t *)&test->check));
}

static struct watcher_test *init_watchers(napi_env env, napi_value callback,
                                          bool with_idle) {
  struct watcher_test *test = calloc(1, sizeof(*test));
  reporter_init(&test->reporter, env, callback);
  uv_loop_t *loop = get_loop(env, false);
  int rc =
      uv_prepare_init(loop, &test->prepare) | uv_check_init(loop, &test->check);
  test->open = 2;
  if (with_idle) {
    rc |= uv_idle_init(loop, &test->idle);
    test->open = 3;
    uv_handle_set_data((uv_handle_t *)&test->idle, test);
  }
  if (rc != 0) {
    napi_throw_error(env, NULL, "init failed");
    return NULL;
  }
  uv_handle_set_data((uv_handle_t *)&test->prepare, test);
  uv_handle_set_data((uv_handle_t *)&test->check, test);
  return test;
}

static void loop_idle_cb(uv_idle_t *handle) {
  struct watcher_test *test = handle->data;
  test->iterations++;
  report(&test->reporter, "idle", test->iterations,
         uv_is_active((uv_handle_t *)handle));
}

static void loop_prepare_cb(uv_prepare_t *handle) {
  struct watcher_test *test = handle->data;
  report(&test->reporter, "prepare", test->iterations,
         uv_is_active((uv_handle_t *)handle));
}

static void loop_check_cb(uv_check_t *handle) {
  struct watcher_test *test = handle->data;
  report(&test->reporter, "check", test->iterations,
         uv_is_active((uv_handle_t *)handle));
  if (test->iterations == 2)
    watcher_test_close_all(test);
}

// testLoopWatchers(callback) starts an idle, a prepare and a check handle. The
// idle handle counts iterations and keeps the poll from blocking, since nothing
// else would wake the loop. Each iteration runs the three in libuv's order, and
// the second iteration's check callback closes all three. Events:
//   idle 1 1 / prepare 1 1 / check 1 1 / idle 2 1 / prepare 2 1 / check 2 1
//   closing 1 0 / close idle 1 0 / close prepare 1 0 / close check 1 0
static napi_value test_loop_watchers(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct watcher_test *test = init_watchers(env, args[0], true);
  if (test == NULL)
    return NULL;
  if ((uv_idle_start(&test->idle, loop_idle_cb) |
       uv_prepare_start(&test->prepare, loop_prepare_cb) |
       uv_check_start(&test->check, loop_check_cb)) != 0)
    napi_throw_error(env, NULL, "start failed");
  return NULL;
}

static struct watcher_test *io_test;

static void io_prepare_cb(uv_prepare_t *handle) {
  struct watcher_test *test = handle->data;
  test->iterations++;
  report(&test->reporter, "prepare", test->iterations,
         uv_is_active((uv_handle_t *)handle));
}

static void io_check_cb(uv_check_t *handle) {
  struct watcher_test *test = handle->data;
  report(&test->reporter, "check", test->iterations,
         uv_is_active((uv_handle_t *)handle));
  if (test->close_requested) {
    io_test = NULL;
    watcher_test_close_all(test);
  }
}

// testPrepareAndCheckAroundIo(callback) starts a prepare and a check handle
// without an idle handle, so the loop blocks in its poll between the two until
// I/O arrives. The script does some socket I/O and calls requestClose() from
// its I/O callback. That callback runs inside the poll, between one iteration's
// prepare and check events, and that iteration's check callback closes both
// handles.
static napi_value test_prepare_and_check_around_io(napi_env env,
                                                   napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct watcher_test *test = init_watchers(env, args[0], false);
  if (test == NULL)
    return NULL;
  if ((uv_prepare_start(&test->prepare, io_prepare_cb) |
       uv_check_start(&test->check, io_check_cb)) != 0) {
    napi_throw_error(env, NULL, "start failed");
    return NULL;
  }
  io_test = test;
  return NULL;
}

static napi_value request_close(napi_env env, napi_callback_info info) {
  if (io_test != NULL)
    io_test->close_requested = true;
  return NULL;
}

static uv_idle_t state_idle;
static uv_check_t state_check;
static void unused_check_cb(uv_check_t *handle) { (void)handle; }

// testWatcherStates() checks the start/stop state machine synchronously. It
// closes both handles before the loop iterates, so no callback runs and the
// process exits. Otherwise the started idle handle would spin forever.
static napi_value test_watcher_states(napi_env env, napi_callback_info info) {
  uv_loop_t *loop = get_loop(env, false);
  uv_handle_t *idle = (uv_handle_t *)&state_idle;
  uv_handle_t *check = (uv_handle_t *)&state_check;
  napi_value result;
  napi_create_object(env, &result);
  set_int32(env, result, "init",
            uv_idle_init(loop, &state_idle) |
                uv_check_init(loop, &state_check));
  set_int32(env, result, "activeAfterInit", uv_is_active(idle));
  set_int32(env, result, "refAfterInit", uv_has_ref(idle));
  set_int32(env, result, "typeIsIdle", uv_handle_get_type(idle) == UV_IDLE);
  set_int32(env, result, "typeIsCheck", uv_handle_get_type(check) == UV_CHECK);
  set_int32(env, result, "loopIsSet", uv_handle_get_loop(idle) == loop);
  set_int32(env, result, "start", uv_idle_start(&state_idle, unused_idle_cb));
  set_int32(env, result, "activeAfterStart", uv_is_active(idle));
  set_int32(env, result, "startAgain",
            uv_idle_start(&state_idle, unused_idle_cb));
  set_int32(env, result, "stop", uv_idle_stop(&state_idle));
  set_int32(env, result, "activeAfterStop", uv_is_active(idle));
  set_int32(env, result, "stopAgain", uv_idle_stop(&state_idle));
  set_int32(env, result, "restart", uv_idle_start(&state_idle, unused_idle_cb));
  set_int32(env, result, "activeAfterRestart", uv_is_active(idle));
  uv_unref(idle);
  set_int32(env, result, "refAfterUnref", uv_has_ref(idle));
  set_int32(env, result, "activeAfterUnref", uv_is_active(idle));
  uv_ref(idle);
  set_int32(env, result, "refAfterRef", uv_has_ref(idle));
  set_int32(env, result, "checkStart",
            uv_check_start(&state_check, unused_check_cb));
  uv_close(idle, NULL);
  uv_close(check, NULL);
  set_int32(env, result, "activeAfterClose", uv_is_active(idle));
  set_int32(env, result, "closingAfterClose", uv_is_closing(idle));
  set_int32(env, result, "refAfterClose", uv_has_ref(idle));
  set_int32(env, result, "startAfterClose",
            uv_idle_start(&state_idle, unused_idle_cb));
  set_int32(env, result, "activeAfterStartAfterClose", uv_is_active(idle));
  return result;
}

// --- uv_timer_t --------------------------------------------------------------

struct timer_test {
  uv_timer_t handle;
  struct reporter reporter;
  int fires;
};

static void timer_test_close_cb(uv_handle_t *handle) {
  struct timer_test *test = handle->data;
  report(&test->reporter, "close timer", uv_is_closing(handle),
         uv_is_active(handle));
  reporter_destroy(&test->reporter);
  free(test);
}

static struct timer_test *init_timer(napi_env env, napi_value callback) {
  struct timer_test *test = calloc(1, sizeof(*test));
  reporter_init(&test->reporter, env, callback);
  test->handle.data = test;
  if (uv_timer_init(get_loop(env, false), &test->handle) != 0) {
    napi_throw_error(env, NULL, "uv_timer_init failed");
    return NULL;
  }
  return test;
}

static napi_value timer_state(napi_env env, struct timer_test *test) {
  uv_handle_t *handle = (uv_handle_t *)&test->handle;
  napi_value result;
  napi_create_object(env, &result);
  set_int32(env, result, "typeIsTimer", uv_handle_get_type(handle) == UV_TIMER);
  set_int32(env, result, "isActive", uv_is_active(handle));
  set_int32(env, result, "hasRef", uv_has_ref(handle));
  set_int32(env, result, "dueIn", (int32_t)uv_timer_get_due_in(&test->handle));
  set_int32(env, result, "repeat", (int32_t)uv_timer_get_repeat(&test->handle));
  return result;
}

static void timer_once_cb(uv_timer_t *handle) {
  struct timer_test *test = handle->data;
  // Like libuv, a one-shot timer is already stopped when its callback runs.
  report(&test->reporter, "timer", uv_is_active((uv_handle_t *)handle),
         (int32_t)uv_timer_get_due_in(handle));
  uv_close((uv_handle_t *)handle, timer_test_close_cb);
}

// testTimer(callback) starts a 10ms one-shot timer. The script returns right
// away, and the timer keeps the process alive until it fires. Reports
// `timer 0 0`, then `close timer 1 0`. Returns the state right after the start.
static napi_value test_timer(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct timer_test *test = init_timer(env, args[0]);
  if (test == NULL)
    return NULL;
  if (uv_timer_start(&test->handle, timer_once_cb, 10, 0) != 0) {
    napi_throw_error(env, NULL, "uv_timer_start failed");
    return NULL;
  }
  return timer_state(env, test);
}

static void timer_repeat_cb(uv_timer_t *handle) {
  struct timer_test *test = handle->data;
  test->fires++;
  // A repeating timer is already rearmed when its callback runs.
  report(&test->reporter, "repeat", test->fires,
         uv_is_active((uv_handle_t *)handle));
  if (test->fires < 3)
    return;
  uv_timer_stop(handle);
  report(&test->reporter, "stopped", uv_is_active((uv_handle_t *)handle),
         (int32_t)uv_timer_get_repeat(handle));
  uv_close((uv_handle_t *)handle, timer_test_close_cb);
}

// testTimerRepeat(callback) starts a timer with a 1ms timeout and a 1ms repeat.
// Reports `repeat 1 1`, `repeat 2 1`, `repeat 3 1`, `stopped 0 1`,
// `close timer 1 0`.
static napi_value test_timer_repeat(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct timer_test *test = init_timer(env, args[0]);
  if (test == NULL)
    return NULL;
  uv_timer_start(&test->handle, timer_repeat_cb, 1, 1);
  return timer_state(env, test);
}

// testTimerAgain(callback) starts a one-hour timer, sets a 1ms repeat and calls
// uv_timer_again, which restarts it with the repeat. Reports the same events as
// testTimerRepeat. Returns { dueInBefore, again, dueInAfter, repeat }.
static napi_value test_timer_again(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct timer_test *test = init_timer(env, args[0]);
  if (test == NULL)
    return NULL;
  uv_timer_start(&test->handle, timer_repeat_cb, 60 * 60 * 1000, 0);
  napi_value result;
  napi_create_object(env, &result);
  set_int32(env, result, "dueInBefore",
            (int32_t)uv_timer_get_due_in(&test->handle));
  uv_timer_set_repeat(&test->handle, 1);
  set_int32(env, result, "again", uv_timer_again(&test->handle));
  set_int32(env, result, "dueInAfter",
            (int32_t)uv_timer_get_due_in(&test->handle));
  set_int32(env, result, "repeat", (int32_t)uv_timer_get_repeat(&test->handle));
  return result;
}

// testTimerRestart(callback) starts a one-hour timer and starts it again with
// 10ms. uv_timer_start reschedules a started timer, so this reports the same
// events as testTimer. Returns the state after the restart.
static napi_value test_timer_restart(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct timer_test *test = init_timer(env, args[0]);
  if (test == NULL)
    return NULL;
  uv_timer_start(&test->handle, timer_once_cb, 60 * 60 * 1000, 0);
  uv_timer_start(&test->handle, timer_once_cb, 10, 0);
  return timer_state(env, test);
}

static uint64_t timer_chain_previous;
static int timer_chain_short_gaps;

static void timer_chain_cb(uv_timer_t *handle) {
  struct timer_test *test = handle->data;
  uint64_t now = uv_hrtime();
  timer_chain_short_gaps += now - timer_chain_previous < 500 * 1000;
  timer_chain_previous = now;
  if (++test->fires < 200 && timer_chain_short_gaps < 10) {
    uv_timer_start(handle, timer_chain_cb, 0, 0);
    return;
  }
  report(&test->reporter, "chain", timer_chain_short_gaps, 0);
  uv_close((uv_handle_t *)handle, timer_test_close_cb);
}

// testTimerChain(callback) restarts a timer without a timeout from its own
// callback until ten calls came within half a millisecond of the one before.
static napi_value test_timer_chain(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct timer_test *test = init_timer(env, args[0]);
  if (test != NULL)
    uv_timer_start(&test->handle, timer_chain_cb, 0, 0);
  return NULL;
}

// testTimerClosedBeforeItFires(callback) starts a one-hour timer and closes it
// immediately. The only event is `close timer 1 0`, and the process exits.
// Returns the state right after uv_close.
static napi_value test_timer_closed_before_it_fires(napi_env env,
                                                    napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct timer_test *test = init_timer(env, args[0]);
  if (test == NULL)
    return NULL;
  uv_timer_start(&test->handle, timer_once_cb, 60 * 60 * 1000, 0);
  uv_close((uv_handle_t *)&test->handle, timer_test_close_cb);
  // Allowed until close_cb runs, but none of these may restart the timer.
  uv_timer_start(&test->handle, timer_once_cb, 0, 0);
  uv_timer_again(&test->handle);
  uv_timer_stop(&test->handle);
  return timer_state(env, test);
}

static void timer_unref_cb(uv_timer_t *handle) {
  struct timer_test *test = handle->data;
  report(&test->reporter, "fired", 0, 0);
}

// testTimerUnref(callback) starts a one-hour timer and unrefs it. The process
// must exit even though the timer is never stopped or closed, so `fired` is
// never reported. Returns the state after the unref.
static napi_value test_timer_unref(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  struct timer_test *test = init_timer(env, args[0]);
  if (test == NULL)
    return NULL;
  uv_timer_start(&test->handle, timer_unref_cb, 60 * 60 * 1000, 0);
  uv_unref((uv_handle_t *)&test->handle);
  return timer_state(env, test);
}

// testNow() checks that uv_now advances while the process spins for 5ms of
// uv_hrtime. Returns { nowIsPositive, advancedMs }.
static napi_value test_now(napi_env env, napi_callback_info info) {
  uv_loop_t *loop = get_loop(env, false);
  uv_update_time(loop);
  uint64_t before = uv_now(loop);
  uint64_t start = uv_hrtime();
  while (uv_hrtime() - start < 5 * 1000 * 1000)
    ;
  uv_update_time(loop);
  uint64_t after = uv_now(loop);
  napi_value result;
  napi_create_object(env, &result);
  set_int32(env, result, "nowIsPositive", before > 0);
  set_int32(env, result, "advancedMs", (int32_t)(after - before));
  return result;
}

// ---------------------------------------------------------------------------
// Tests for the threading and OS functions, which need no loop.
// ---------------------------------------------------------------------------

#define COUNT_OF(array) (sizeof(array) / sizeof((array)[0]))

static int32_t as_int32(napi_env env, napi_value value) {
  int32_t result = 0;
  napi_get_value_int32(env, value, &result);
  return result;
}

// Returns NULL for a value that is not a string. The caller frees the result.
static char *as_string(napi_env env, napi_value value) {
  size_t length;
  if (napi_get_value_string_utf8(env, value, NULL, 0, &length) != napi_ok)
    return NULL;
  char *text = malloc(length + 1);
  napi_get_value_string_utf8(env, value, text, length + 1, NULL);
  return text;
}

static napi_value make_int32(napi_env env, int32_t value) {
  napi_value result;
  napi_create_int32(env, value, &result);
  return result;
}

static napi_value make_object(napi_env env) {
  napi_value result;
  napi_create_object(env, &result);
  return result;
}

static void set_double(napi_env env, napi_value object, const char *name,
                       double value) {
  napi_value number;
  napi_create_double(env, value, &number);
  napi_set_named_property(env, object, name, number);
}

static void set_hex(napi_env env, napi_value object, const char *name,
                    const void *bytes, size_t count) {
  char *hex = calloc(count * 2 + 1, 1);
  for (size_t i = 0; i < count; i++)
    snprintf(hex + i * 2, 3, "%02x", ((const unsigned char *)bytes)[i]);
  set_string(env, object, name, hex);
  free(hex);
}

static void start_thread(pthread_t *thread, void *(*entry)(void *), void *arg) {
  if (pthread_create(thread, NULL, entry, arg) != 0)
    abort();
}

static void run_on_thread(void *(*entry)(void *), void *arg) {
  pthread_t thread;
  start_thread(&thread, entry, arg);
  pthread_join(thread, NULL);
}

struct rwlock_test {
  uv_rwlock_t lock;
  int32_t *next_result;
};

static void *rwlock_try_both(void *arg) {
  struct rwlock_test *test = arg;
  int result = uv_rwlock_tryrdlock(&test->lock);
  if (result == 0)
    uv_rwlock_rdunlock(&test->lock);
  *test->next_result++ = result;
  result = uv_rwlock_trywrlock(&test->lock);
  if (result == 0)
    uv_rwlock_wrunlock(&test->lock);
  *test->next_result++ = result;
  return NULL;
}

// testRwlock() returns the results of another thread's tryrdlock and trywrlock
// while the lock is held for reading, held for writing, and free.
static napi_value test_rwlock(napi_env env, napi_callback_info info) {
  int32_t results[7];
  struct rwlock_test test;
  memset(&test.lock, 0xAA, sizeof(test.lock));
  results[0] = uv_rwlock_init(&test.lock);
  test.next_result = results + 1;
  uv_rwlock_rdlock(&test.lock);
  run_on_thread(rwlock_try_both, &test);
  uv_rwlock_rdunlock(&test.lock);
  uv_rwlock_wrlock(&test.lock);
  run_on_thread(rwlock_try_both, &test);
  uv_rwlock_wrunlock(&test.lock);
  run_on_thread(rwlock_try_both, &test);
  uv_rwlock_destroy(&test.lock);
  return make_int32_array(env, results, COUNT_OF(results));
}

#define SYNC_THREAD_COUNT 4

struct cond_test {
  uv_mutex_t mutex;
  uv_cond_t has_arrived;
  uv_cond_t is_released;
  int arrived_count;
  int released_count;
  bool can_leave;
};

static void *cond_arrive_and_wait(void *arg) {
  struct cond_test *test = arg;
  // Leaves time for uv_cond_timedwait to time out early.
  usleep(20 * 1000);
  uv_mutex_lock(&test->mutex);
  test->arrived_count++;
  uv_cond_signal(&test->has_arrived);
  while (!test->can_leave)
    uv_cond_wait(&test->is_released, &test->mutex);
  test->released_count++;
  uv_mutex_unlock(&test->mutex);
  return NULL;
}

// testCond(timeoutMs, longestTimeoutNs)
static napi_value test_cond(napi_env env, napi_callback_info info) {
  napi_value args[2], result = make_object(env);
  get_args(env, info, args, 2);
  uint64_t longest_timeout;
  bool is_lossless;
  napi_get_value_bigint_uint64(env, args[1], &longest_timeout, &is_lossless);
  struct cond_test test = {0};
  pthread_t threads[SYNC_THREAD_COUNT];
  memset(&test.has_arrived, 0xAA, sizeof(test.has_arrived));
  uv_mutex_init(&test.mutex);
  set_int32(env, result, "init",
            uv_cond_init(&test.has_arrived) | uv_cond_init(&test.is_released));

  uv_mutex_lock(&test.mutex);
  uint64_t start = uv_hrtime();
  int rc;
  do
    rc = uv_cond_timedwait(&test.has_arrived, &test.mutex,
                           as_int32(env, args[0]) * (uint64_t)1000000);
  while (rc == 0);
  set_int32(env, result, "unsignaled", rc);
  set_double(env, result, "waitedMs", (uv_hrtime() - start) / 1e6);

  for (int i = 0; i < SYNC_THREAD_COUNT; i++)
    start_thread(&threads[i], cond_arrive_and_wait, &test);
  rc = 0;
  while (test.arrived_count < SYNC_THREAD_COUNT)
    rc |= uv_cond_timedwait(&test.has_arrived, &test.mutex, longest_timeout);
  set_int32(env, result, "signaled", rc);
  test.can_leave = true;
  uv_cond_broadcast(&test.is_released);
  uv_mutex_unlock(&test.mutex);
  for (int i = 0; i < SYNC_THREAD_COUNT; i++)
    pthread_join(threads[i], NULL);
  set_int32(env, result, "released", test.released_count);

  uv_cond_destroy(&test.has_arrived);
  uv_cond_destroy(&test.is_released);
  uv_mutex_destroy(&test.mutex);
  return result;
}

struct key_test {
  uv_key_t key;
  int32_t before_set;
  int32_t after_set;
};

static void *key_set_and_get(void *arg) {
  struct key_test *test = arg;
  test->before_set = (int32_t)(intptr_t)uv_key_get(&test->key);
  uv_key_set(&test->key, (void *)2);
  test->after_set = (int32_t)(intptr_t)uv_key_get(&test->key);
  return NULL;
}

static napi_value test_key(napi_env env, napi_callback_info info) {
  struct key_test test;
  napi_value result = make_object(env);
  set_int32(env, result, "create", uv_key_create(&test.key));
  uv_key_set(&test.key, (void *)1);
  run_on_thread(key_set_and_get, &test);
  set_int32(env, result, "threadBeforeSet", test.before_set);
  set_int32(env, result, "threadAfterSet", test.after_set);
  set_int32(env, result, "main", (int32_t)(intptr_t)uv_key_get(&test.key));
  uv_key_delete(&test.key);
  return result;
}

static int to_family(int32_t version) {
  return version == 4 ? AF_INET : version == 6 ? AF_INET6 : AF_UNSPEC;
}

// inetPton(version, text) returns the bytes in hex, or the error.
static napi_value call_inet_pton(napi_env env, napi_callback_info info) {
  napi_value args[2], result = make_object(env);
  get_args(env, info, args, 2);
  int32_t version = as_int32(env, args[0]);
  char *text = as_string(env, args[1]);
  unsigned char bytes[16];
  if (uv_inet_pton(to_family(version), text, NULL) != UV_EINVAL)
    abort();
  int rc = uv_inet_pton(to_family(version), text, bytes);
  free(text);
  if (rc != 0)
    return make_int32(env, rc);
  set_hex(env, result, "hex", bytes, version == 4 ? 4 : 16);
  napi_get_named_property(env, result, "hex", &result);
  return result;
}

// inetNtop(version, buffer, capacity) returns the text, or the error.
static napi_value call_inet_ntop(napi_env env, napi_callback_info info) {
  napi_value args[3], result;
  get_args(env, info, args, 3);
  void *bytes;
  char text[64];
  napi_get_buffer_info(env, args[1], &bytes, NULL);
  int rc = uv_inet_ntop(to_family(as_int32(env, args[0])), bytes, text,
                        as_int32(env, args[2]));
  if (rc != 0)
    return make_int32(env, rc);
  napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &result);
  return result;
}

// ipAddr(version, text, port) fills a sockaddr and reads it back.
static napi_value call_ip_addr(napi_env env, napi_callback_info info) {
  napi_value args[3], result = make_object(env);
  get_args(env, info, args, 3);
  char *text = as_string(env, args[1]);
  int32_t port = as_int32(env, args[2]);
  union {
    struct sockaddr any;
    struct sockaddr_in in4;
    struct sockaddr_in6 in6;
  } addr;
  char name[64] = "", generic_name[64] = "";
  memset(&addr, 0xAA, sizeof(addr));
  if (as_int32(env, args[0]) == 4) {
    set_int32(env, result, "rc", uv_ip4_addr(text, port, &addr.in4));
    uv_ip4_name(&addr.in4, name, sizeof(name));
    set_hex(env, result, "port", &addr.in4.sin_port, 2);
  } else {
    set_int32(env, result, "rc", uv_ip6_addr(text, port, &addr.in6));
    uv_ip6_name(&addr.in6, name, sizeof(name));
    set_hex(env, result, "port", &addr.in6.sin6_port, 2);
    set_int32(env, result, "scope", addr.in6.sin6_scope_id);
  }
  uv_ip_name(&addr.any, generic_name, sizeof(generic_name));
  set_string(env, result, "name", name);
  set_string(env, result, "genericName", generic_name);
  addr.any.sa_family = AF_UNSPEC;
  set_int32(env, result, "otherFamily",
            uv_ip_name(&addr.any, name, sizeof(name)));
  free(text);
  return result;
}

static int fill(const char *function, const char *arg, char *buffer,
                size_t *size) {
  if (!strcmp(function, "uv_if_indextoiid"))
    return uv_if_indextoiid(atoi(arg), buffer, size);
  if (!strcmp(function, "uv_if_indextoname"))
    return uv_if_indextoname(atoi(arg), buffer, size);
  if (!strcmp(function, "uv_os_gethostname"))
    return uv_os_gethostname(buffer, size);
  abort();
}

// fillBuffer(function, capacity, arg) calls a function that takes a buffer and
// a pointer to its size.
static napi_value call_fill_buffer(napi_env env, napi_callback_info info) {
  napi_value args[3], result = make_object(env);
  get_args(env, info, args, 3);
  char *function = as_string(env, args[0]), *arg = as_string(env, args[2]);
  size_t capacity = as_int32(env, args[1]), size = capacity;
  char *buffer = malloc(capacity + 1);
  buffer[capacity] = '#';
  int rc = fill(function, arg, buffer, &size);
  if (buffer[capacity] != '#')
    abort();
  set_int32(env, result, "rc", rc);
  set_int32(env, result, "size", size);
  if (rc == 0)
    set_string(env, result, "text", buffer);
  size = capacity;
  if (fill(function, arg, NULL, &size) != UV_EINVAL ||
      fill(function, arg, buffer, NULL) != UV_EINVAL)
    abort();
  free(function);
  free(arg);
  free(buffer);
  return result;
}

// getPriority(pid) returns [rc, priority].
static napi_value call_get_priority(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  int priority = 0;
  int32_t results[2];
  if (uv_os_getpriority(as_int32(env, args[0]), NULL) != UV_EINVAL)
    abort();
  results[0] = uv_os_getpriority(as_int32(env, args[0]), &priority);
  results[1] = priority;
  return make_int32_array(env, results, 2);
}

// setPriority(pid, priority)
static napi_value call_set_priority(napi_env env, napi_callback_info info) {
  napi_value args[2];
  get_args(env, info, args, 2);
  return make_int32(
      env, uv_os_setpriority(as_int32(env, args[0]), as_int32(env, args[1])));
}

// guessHandle(fd) returns the name of the type.
static napi_value call_guess_handle(napi_env env, napi_callback_info info) {
  napi_value args[1], result;
  get_args(env, info, args, 1);
  const char *name =
      uv_handle_type_name(uv_guess_handle(as_int32(env, args[0])));
  napi_create_string_utf8(env, name ? name : "unknown", NAPI_AUTO_LENGTH,
                          &result);
  return result;
}

static napi_value test_clocks(napi_env env, napi_callback_info info) {
  napi_value result = make_object(env);
  uv_timespec64_t start, ts;
  uv_timeval64_t tv;

  int rc = uv_clock_gettime(UV_CLOCK_MONOTONIC, &start);
  uv_sleep(50);
  rc |= uv_clock_gettime(UV_CLOCK_MONOTONIC, &ts);
  set_int32(env, result, "monotonic", rc);
  set_double(env, result, "sleptMs",
             (ts.tv_sec - start.tv_sec) * 1e3 +
                 (ts.tv_nsec - start.tv_nsec) / 1e6);

  set_int32(env, result, "realtime", uv_clock_gettime(UV_CLOCK_REALTIME, &ts));
  set_double(env, result, "realtimeMs", ts.tv_sec * 1e3 + ts.tv_nsec / 1e6);
  set_int32(env, result, "timeofday", uv_gettimeofday(&tv));
  set_double(env, result, "timeofdayMs", tv.tv_sec * 1e3 + tv.tv_usec / 1e3);

  set_int32(env, result, "unknownClock", uv_clock_gettime(1337, &ts));
  set_int32(env, result, "nullTimespec",
            uv_clock_gettime(UV_CLOCK_REALTIME, NULL));
  set_int32(env, result, "nullTimeval", uv_gettimeofday(NULL));
  return result;
}

static napi_value test_system(napi_env env, napi_callback_info info) {
  napi_value result = make_object(env);
  uv_utsname_t uname;
  memset(&uname, 0xAA, sizeof(uname));
  set_int32(env, result, "rc", uv_os_uname(&uname));
  set_int32(env, result, "nullUname", uv_os_uname(NULL));
  set_string(env, result, "sysname", uname.sysname);
  set_string(env, result, "release", uname.release);
  set_string(env, result, "version", uname.version);
  set_string(env, result, "machine", uname.machine);
  set_double(env, result, "freeMemory", uv_get_free_memory());
  return result;
}

// Leaves junk where the locals of the caller's next call will be.
static void fill_stack(void) {
  volatile char junk[4 * sizeof(uv_utsname_t)];
  for (size_t i = 0; i < sizeof(junk); i++)
    junk[i] = 'x';
}

static int32_t count_junk_after_string(const char *field, size_t size) {
  int32_t count = 0;
  for (size_t i = strnlen(field, size); i < size; i++)
    count += field[i] != 0;
  return count;
}

static napi_value test_uname_junk(napi_env env, napi_callback_info info) {
  napi_value result = make_object(env);
  uv_utsname_t uname = {0};
  void (*volatile fill_stack_not_inlined)(void) = fill_stack;
  fill_stack_not_inlined();
  set_int32(env, result, "rc", uv_os_uname(&uname));
#define X(name)                                                                \
  set_int32(env, result, #name,                                                \
            count_junk_after_string(uname.name, sizeof(uname.name)));
  X(sysname) X(release) X(version) X(machine)
#undef X
  return result;
}

static double cpu_us(const uv_rusage_t *usage) {
  return (usage->ru_utime.tv_sec + usage->ru_stime.tv_sec) * 1e6 +
         usage->ru_utime.tv_usec + usage->ru_stime.tv_usec;
}

static void *store_thread_usage(void *arg) {
  if (uv_getrusage_thread(arg) != 0)
    abort();
  return NULL;
}

// testRusage(busyUs) keeps this thread busy until it has used that much time.
static napi_value test_rusage(napi_env env, napi_callback_info info) {
  napi_value args[1], result = make_object(env);
  get_args(env, info, args, 1);
  uv_rusage_t usage;
  do
    store_thread_usage(&usage);
  while (cpu_us(&usage) < as_int32(env, args[0]));
  memset(&usage, 0xAA, sizeof(usage));
  run_on_thread(store_thread_usage, &usage);
  set_double(env, result, "newThreadUs", cpu_us(&usage));
  memset(&usage, 0xAA, sizeof(usage));
  set_int32(env, result, "rc", uv_getrusage(&usage));
  set_double(env, result, "userCPUTime",
             usage.ru_utime.tv_sec * 1e6 + usage.ru_utime.tv_usec);
  set_double(env, result, "systemCPUTime",
             usage.ru_stime.tv_sec * 1e6 + usage.ru_stime.tv_usec);
  set_double(env, result, "maxRSS", usage.ru_maxrss);
  set_double(env, result, "minorPageFault", usage.ru_minflt);
  set_double(env, result, "majorPageFault", usage.ru_majflt);
  set_double(env, result, "voluntaryContextSwitches", usage.ru_nvcsw);
  set_double(env, result, "involuntaryContextSwitches", usage.ru_nivcsw);
  set_double(env, result, "fsRead", usage.ru_inblock);
  set_double(env, result, "fsWrite", usage.ru_oublock);
  set_double(env, result, "swappedOut", usage.ru_nswap);
  return result;
}

// testSleepZero(count) returns how often this thread gave up the processor.
static napi_value test_sleep_zero(napi_env env, napi_callback_info info) {
  napi_value args[1];
  get_args(env, info, args, 1);
  uv_rusage_t before, after;
  store_thread_usage(&before);
  for (int i = as_int32(env, args[0]); i > 0; i--)
    uv_sleep(0);
  store_thread_usage(&after);
  return make_int32(env, after.ru_nvcsw - before.ru_nvcsw);
}

static napi_value test_small_helpers(napi_env env, napi_callback_info info) {
  napi_value result = make_object(env);
  char base[1], *argv[] = {"program", NULL};
  uv_buf_t buf = uv_buf_init(base, 4000000000u);
  set_int32(env, result, "isBaseKept", buf.base == base);
  set_double(env, result, "len", buf.len);
  set_int32(env, result, "isLoopSizeRight",
            uv_loop_size() == sizeof(uv_loop_t));
  set_string(env, result, "argv0", uv_setup_args(1, argv)[0]);
  uv_library_shutdown();
  return result;
}

napi_value Init(napi_env env, napi_value exports) {
  // Register all test functions
  napi_value fn;

  static const struct {
    const char *name;
    napi_callback callback;
  } functions[] = {
      {"testRwlock", test_rwlock},
      {"testCond", test_cond},
      {"testKey", test_key},
      {"inetPton", call_inet_pton},
      {"inetNtop", call_inet_ntop},
      {"ipAddr", call_ip_addr},
      {"fillBuffer", call_fill_buffer},
      {"getPriority", call_get_priority},
      {"setPriority", call_set_priority},
      {"guessHandle", call_guess_handle},
      {"testClocks", test_clocks},
      {"testSystem", test_system},
      {"testUnameJunk", test_uname_junk},
      {"testRusage", test_rusage},
      {"testSleepZero", test_sleep_zero},
      {"testSmallHelpers", test_small_helpers},
  };
  for (size_t i = 0; i < COUNT_OF(functions); i++) {
    napi_create_function(env, NULL, 0, functions[i].callback, NULL, &fn);
    napi_set_named_property(env, exports, functions[i].name, fn);
  }

  napi_create_function(env, NULL, 0, test_loop_watchers, NULL, &fn);
  napi_set_named_property(env, exports, "testLoopWatchers", fn);

  napi_create_function(env, NULL, 0, test_prepare_and_check_around_io, NULL,
                       &fn);
  napi_set_named_property(env, exports, "testPrepareAndCheckAroundIo", fn);

  napi_create_function(env, NULL, 0, request_close, NULL, &fn);
  napi_set_named_property(env, exports, "requestClose", fn);

  napi_create_function(env, NULL, 0, test_watcher_states, NULL, &fn);
  napi_set_named_property(env, exports, "testWatcherStates", fn);

  napi_create_function(env, NULL, 0, test_timer, NULL, &fn);
  napi_set_named_property(env, exports, "testTimer", fn);

  napi_create_function(env, NULL, 0, test_timer_repeat, NULL, &fn);
  napi_set_named_property(env, exports, "testTimerRepeat", fn);

  napi_create_function(env, NULL, 0, test_timer_again, NULL, &fn);
  napi_set_named_property(env, exports, "testTimerAgain", fn);

  napi_create_function(env, NULL, 0, test_timer_restart, NULL, &fn);
  napi_set_named_property(env, exports, "testTimerRestart", fn);

  napi_create_function(env, NULL, 0, test_timer_chain, NULL, &fn);
  napi_set_named_property(env, exports, "testTimerChain", fn);

  napi_create_function(env, NULL, 0, test_timer_closed_before_it_fires, NULL,
                       &fn);
  napi_set_named_property(env, exports, "testTimerClosedBeforeItFires", fn);

  napi_create_function(env, NULL, 0, test_timer_unref, NULL, &fn);
  napi_set_named_property(env, exports, "testTimerUnref", fn);

  napi_create_function(env, NULL, 0, test_now, NULL, &fn);
  napi_set_named_property(env, exports, "testNow", fn);

  napi_create_function(env, NULL, 0, test_version, NULL, &fn);
  napi_set_named_property(env, exports, "testVersion", fn);

  napi_create_function(env, NULL, 0, describe_error, NULL, &fn);
  napi_set_named_property(env, exports, "describeError", fn);

  napi_create_function(env, NULL, 0, test_sizes_and_names, NULL, &fn);
  napi_set_named_property(env, exports, "testSizesAndNames", fn);

  napi_create_function(env, NULL, 0, test_osfhandle, NULL, &fn);
  napi_set_named_property(env, exports, "testOsfhandle", fn);

  napi_create_function(env, NULL, 0, test_osfhandle_write, NULL, &fn);
  napi_set_named_property(env, exports, "testOsfhandleWrite", fn);

  napi_create_function(env, NULL, 0, test_osfhandle_open, NULL, &fn);
  napi_set_named_property(env, exports, "testOsfhandleOpen", fn);

  napi_create_function(env, NULL, 0, test_mutex_contended, NULL, &fn);
  napi_set_named_property(env, exports, "testMutexContended", fn);

  napi_create_function(env, NULL, 0, test_once_race, NULL, &fn);
  napi_set_named_property(env, exports, "testOnceRace", fn);

  napi_create_function(env, NULL, 0, test_cwd_capacity, NULL, &fn);
  napi_set_named_property(env, exports, "testCwdCapacity", fn);

  napi_create_function(env, NULL, 0, is_stdin_raw, NULL, &fn);
  napi_set_named_property(env, exports, "isStdinRaw", fn);

  napi_create_function(env, NULL, 0, test_loops, NULL, &fn);
  napi_set_named_property(env, exports, "testLoops", fn);

  napi_create_function(env, NULL, 0, test_watcher_order, NULL, &fn);
  napi_set_named_property(env, exports, "testWatcherOrder", fn);

  napi_create_function(env, NULL, 0, test_zeroed_handle, NULL, &fn);
  napi_set_named_property(env, exports, "testZeroedHandle", fn);

  napi_create_function(env, NULL, 0, test_errors, NULL, &fn);
  napi_set_named_property(env, exports, "testErrors", fn);

  napi_create_function(env, NULL, 0, test_async, NULL, &fn);
  napi_set_named_property(env, exports, "testAsync", fn);

  napi_create_function(env, NULL, 0, test_async_close_with_send_pending, NULL,
                       &fn);
  napi_set_named_property(env, exports, "testAsyncCloseWithSendPending", fn);

  napi_create_function(env, NULL, 0, test_async_stress, NULL, &fn);
  napi_set_named_property(env, exports, "testAsyncStress", fn);

  napi_create_function(env, NULL, 0, start_async_flood, NULL, &fn);
  napi_set_named_property(env, exports, "startAsyncFlood", fn);

  napi_create_function(env, NULL, 0, stop_async_flood, NULL, &fn);
  napi_set_named_property(env, exports, "stopAsyncFlood", fn);

  napi_create_function(env, NULL, 0, test_async_ref, NULL, &fn);
  napi_set_named_property(env, exports, "testAsyncRef", fn);

  napi_create_function(env, NULL, 0, test_queue_work, NULL, &fn);
  napi_set_named_property(env, exports, "testQueueWork", fn);

  napi_create_function(env, NULL, 0, test_cancel_work, NULL, &fn);
  napi_set_named_property(env, exports, "testCancelWork", fn);

  napi_create_function(env, NULL, 0, queue_releasing_work, NULL, &fn);
  napi_set_named_property(env, exports, "queueReleasingWork", fn);

  napi_create_function(env, NULL, 0, send_releasing_async, NULL, &fn);
  napi_set_named_property(env, exports, "sendReleasingAsync", fn);

  napi_create_function(env, NULL, 0, test_async_order, NULL, &fn);
  napi_set_named_property(env, exports, "testAsyncOrder", fn);

  napi_create_function(env, NULL, 0, test_check_after_callback, NULL, &fn);
  napi_set_named_property(env, exports, "testCheckAfterCallback", fn);

  napi_create_function(env, NULL, 0, queue_blocking_works, NULL, &fn);
  napi_set_named_property(env, exports, "queueBlockingWorks", fn);

  napi_create_function(env, NULL, 0, release_blocking_works, NULL, &fn);
  napi_set_named_property(env, exports, "releaseBlockingWorks", fn);

  napi_create_function(env, NULL, 0, test_default_loop_work, NULL, &fn);
  napi_set_named_property(env, exports, "testDefaultLoopWork", fn);

  napi_create_function(env, NULL, 0, test_default_loop_timer, NULL, &fn);
  napi_set_named_property(env, exports, "testDefaultLoopTimer", fn);

  napi_create_function(env, NULL, 0, test_queue_work_from_thread, NULL, &fn);
  napi_set_named_property(env, exports, "testQueueWorkFromThread", fn);

  napi_create_function(env, NULL, 0, test_from_waited_thread, NULL, &fn);
  napi_set_named_property(env, exports, "testFromWaitedThread", fn);

  napi_create_function(env, NULL, 0, test_ref_around_send, NULL, &fn);
  napi_set_named_property(env, exports, "testRefAroundSend", fn);

  napi_create_function(env, NULL, 0, test_default_loop_async, NULL, &fn);
  napi_set_named_property(env, exports, "testDefaultLoopAsync", fn);

  napi_create_function(env, NULL, 0, start_default_loop_timer, NULL, &fn);
  napi_set_named_property(env, exports, "startDefaultLoopTimer", fn);

  napi_create_function(env, NULL, 0, restart_default_loop_timer, NULL, &fn);
  napi_set_named_property(env, exports, "restartDefaultLoopTimer", fn);

  napi_create_function(env, NULL, 0, test_close_at_exit_with_sender_inside,
                       NULL, &fn);
  napi_set_named_property(env, exports, "testCloseAtExitWithSenderInside", fn);

  napi_create_function(env, NULL, 0, test_init_after_close, NULL, &fn);
  napi_set_named_property(env, exports, "testInitAfterClose", fn);

  napi_create_function(env, NULL, 0, test_send_and_close_on_thread, NULL, &fn);
  napi_set_named_property(env, exports, "testSendAndCloseOnThread", fn);

  napi_create_function(env, NULL, 0, test_progress_before_after_work, NULL,
                       &fn);
  napi_set_named_property(env, exports, "testProgressBeforeAfterWork", fn);

  napi_create_function(env, NULL, 0, test_close_in_close_cb, NULL, &fn);
  napi_set_named_property(env, exports, "testCloseInCloseCb", fn);

  napi_create_function(env, NULL, 0, test_mutex_init_destroy, NULL, &fn);
  napi_set_named_property(env, exports, "testMutexInitDestroy", fn);

  napi_create_function(env, NULL, 0, test_mutex_recursive, NULL, &fn);
  napi_set_named_property(env, exports, "testMutexRecursive", fn);

  napi_create_function(env, NULL, 0, test_mutex_trylock, NULL, &fn);
  napi_set_named_property(env, exports, "testMutexTrylock", fn);

  napi_create_function(env, NULL, 0, test_process_ids, NULL, &fn);
  napi_set_named_property(env, exports, "testProcessIds", fn);

  napi_create_function(env, NULL, 0, test_uv_once, NULL, &fn);
  napi_set_named_property(env, exports, "testUvOnce", fn);

  napi_create_function(env, NULL, 0, test_cwd, NULL, &fn);
  napi_set_named_property(env, exports, "testCwd", fn);

  napi_create_function(env, NULL, 0, test_hrtime, NULL, &fn);
  napi_set_named_property(env, exports, "testHrtime", fn);

  napi_create_function(env, NULL, 0, test_tty_reset_mode, NULL, &fn);
  napi_set_named_property(env, exports, "testTtyResetMode", fn);

  napi_create_function(env, NULL, 0, test_tty_reset_mode_concurrent, NULL,
                       &fn);
  napi_set_named_property(env, exports, "testTtyResetModeConcurrent", fn);

  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
