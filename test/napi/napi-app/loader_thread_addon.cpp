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

NAPI_MODULE_INIT() {
  napi_value result;
  napi_get_boolean(env, loader_thread_exited, &result);
  napi_set_named_property(env, exports, "loaderThreadExited", result);
  return exports;
}
