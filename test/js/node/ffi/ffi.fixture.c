#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

#ifdef _WIN32
#include <windows.h>
#define EXPORT __declspec(dllexport)
#else
#define EXPORT
#endif

#define ECHO(name, type) \
  EXPORT type echo_##name(type value) { return value; }
ECHO(i8, int8_t)
ECHO(u8, uint8_t)
ECHO(i16, int16_t)
ECHO(u16, uint16_t)
ECHO(i32, int32_t)
ECHO(u32, uint32_t)
ECHO(i64, int64_t)
ECHO(u64, uint64_t)
ECHO(f32, float)
ECHO(f64, double)
ECHO(pointer, void *)

EXPORT int32_t call_repeatedly(int32_t (*callback)(int32_t), int32_t times) {
  int32_t sum = 0;
  for (int32_t i = 0; i < times; i++) sum += callback(i);
  return sum;
}

EXPORT int32_t call_then_read(void (*callback)(void), const uint8_t *bytes) {
  callback();
  return bytes[0];
}

EXPORT double sum_variadic(int32_t count, ...) {
  va_list arguments;
  va_start(arguments, count);
  double sum = 0;
  while (count--) sum += va_arg(arguments, double);
  va_end(arguments);
  return sum;
}

#define FOUR(n) int8_t a##n, double b##n, uint16_t c##n, float d##n
#define SUM(n) (n + 1) * (a##n + b##n + c##n + d##n)
#define ALL(f, ...) f(0) __VA_ARGS__ f(1) __VA_ARGS__ f(2) __VA_ARGS__ f(3) __VA_ARGS__ f(4) __VA_ARGS__ f(5) __VA_ARGS__ f(6) __VA_ARGS__ f(7)
#define COMMA ,

EXPORT double sum_32(ALL(FOUR, COMMA)) { return ALL(SUM, +); }

EXPORT double call_with_32(double (*callback)(ALL(FOUR, COMMA))) {
#define VALUES(n) -n, n + 0.5, 65535 - n, n + 0.25f
  return callback(ALL(VALUES, COMMA));
}

static int32_t (*stored)(int32_t);
EXPORT void store(int32_t (*callback)(int32_t)) { stored = callback; }
EXPORT int32_t call_stored(int32_t value) { return stored(value); }

static void call_stored_at_exit(void) { stored(0); }
EXPORT void store_for_exit(int32_t (*callback)(int32_t)) {
  stored = callback;
  atexit(call_stored_at_exit);
#ifdef __linux__
  at_quick_exit(call_stored_at_exit);
#endif
}

#ifndef VERSION
#define VERSION 1
#endif
EXPORT int32_t version(void) { return VERSION; }

EXPORT void spin(int32_t milliseconds) {
  for (clock_t end = clock() + milliseconds * (CLOCKS_PER_SEC / 1000); clock() < end;) {
  }
}

static void (*on_unload)(void);
EXPORT void call_on_unload(void (*callback)(void)) { on_unload = callback; }
static int32_t *unloads;
EXPORT void count_unload(int32_t *counter) { unloads = counter; }
static int prints;
EXPORT void print_on_unload(void) { prints = 1; }
__attribute__((destructor)) static void unload(void) {
  if (on_unload) on_unload();
  if (unloads) ++*unloads;
#ifdef _WIN32
  // The stdio of a C runtime that is linked into the DLL is gone by now.
  DWORD written;
  if (prints) WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "unloaded\n", 9, &written, NULL);
#else
  if (prints) fputs("unloaded\n", stdout), fflush(stdout);
#endif
}

#ifdef WAITS_ON_LOAD
#include <unistd.h>
__attribute__((constructor)) static void load(void) {
  fclose(fopen("loading", "w"));
  while (access("go", F_OK)) usleep(1000);
}
#endif

#ifndef _WIN32
#include <signal.h>
// A jump, where the compiler optimizes.
EXPORT void *restore_default_action(int32_t number) { return (void *)signal(number, SIG_DFL); }
#endif
