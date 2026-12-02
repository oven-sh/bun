#include <atomic>
#include <node_api.h>

// An allocator that is linked into an addon can take the thread that loads it for the main thread.
static std::atomic<bool> loader_thread_exited;

struct ThreadExit {
  ~ThreadExit() { loader_thread_exited = true; }
};

static bool watch_this_thread() {
  static thread_local ThreadExit thread_exit;
  (void)thread_exit;
  return true;
}

[[maybe_unused]] static const bool is_watched = watch_this_thread();

// For loading this as a SQLite extension. Returns SQLITE_OK_LOAD_PERMANENTLY.
extern "C" NAPI_MODULE_EXPORT int sqlite_entry(void *, char **, const void *) { return 256; }

NAPI_MODULE_INIT() {
  napi_value result;
  napi_get_boolean(env, loader_thread_exited, &result);
  napi_set_named_property(env, exports, "loaderThreadExited", result);
  return exports;
}
