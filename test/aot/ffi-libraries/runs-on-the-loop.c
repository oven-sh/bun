// A shared library that is handed nothing and runs a timer and a wakeup on the event loop, through the libuv symbols that Bun exports to native addons.
#include <stdlib.h>
#include <uv.h>

static int timers, wakes;

static void closed(uv_handle_t* handle) { free(handle); }

static void timer_fired(uv_timer_t* timer) {
  timers++;
  uv_close((uv_handle_t*)timer, closed);
}

static void woken(uv_async_t* async) {
  wakes++;
  uv_close((uv_handle_t*)async, closed);
}

// 0, or the error of libuv.
int start(void) {
  uv_timer_t* timer = malloc(sizeof *timer);
  uv_async_t* async = malloc(sizeof *async);
  int failed = uv_timer_init(uv_default_loop(), timer);
  if (!failed) failed = uv_timer_start(timer, timer_fired, 1, 0);
  if (!failed) failed = uv_async_init(uv_default_loop(), async, woken);
  if (!failed) failed = uv_async_send(async);
  return failed;
}

int timers_fired(void) { return timers; }
int wakes_seen(void) { return wakes; }
