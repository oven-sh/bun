#include <setjmp.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#define ALONE __attribute__((noinline))
#define MUST __attribute__((musttail))
// What clang does only if it is told to.
#ifdef __clang__
#define LIKE_GCC MUST
#define STAYS __attribute__((disable_tail_calls))
#define NEVER
#define AT_LAST
#else
#define LIKE_GCC
#define STAYS __attribute__((optimize("no-optimize-sibling-calls")))
#define NEVER _Noreturn
#define AT_LAST MUST
#endif
#define STEPS 1000
// Two functions that call each other by way of a table, into which the compiler cannot look.
#define TURNS(type, name, parameters, ...) \
  static type (*volatile name##_table[2]) parameters; \
  static type name parameters __VA_ARGS__ \
  static type name##_again parameters __VA_ARGS__ \
  static type (*volatile name##_table[2]) parameters = {name, name##_again};
#define NEXT(name) name##_table[n & 1]

typedef long long i64;
struct pair { i64 a, b; };
struct mixed { double a; int b; };
struct floats { float a, b, c; };
struct odd { char a[3]; };
struct large { i64 a[5]; };
struct link { struct link *up; int value; };

static char *volatile top, *volatile bottom;
static volatile int sink;
static int *volatile shared;

ALONE static void begin(void) { top = __builtin_frame_address(0); }
ALONE static void end(void) { bottom = __builtin_frame_address(0); }
ALONE static void show(const char *name, double value) {
  printf("%s %s %g\n", name, top - bottom < 4096 ? "flat" : "deep", value);
}
ALONE static void keep(int *it) { shared = it; sink = *it; }
#define SHOW(name, value) (begin(), show(name, value))

ALONE int is_odd(int n);
ALONE int is_even(int n) { if (n == 0) { end(); return 1; } return is_odd(n - 1); }
ALONE int is_odd(int n) { if (n == 0) { end(); return 0; } return is_even(n - 1); }

TURNS(void, nothing, (int n), { if (n == 0) { end(); return; } sink += n; NEXT(nothing)(n - 1); })
TURNS(void, branches, (int n), { if (n == 0) end(); else if (n % 3) NEXT(branches)(n - 1); else { sink = n; NEXT(branches)(n - 1); } })
TURNS(void, cases, (int n), {
  switch (n ? n % 3 : 7) {
    case 0: NEXT(cases)(n - 1); break;
    case 1: sink = n; NEXT(cases)(n - 1); break;
    case 2: return NEXT(cases)(n - 1);
    default: end(); sink = 5;
  }
})
TURNS(int, dropped_result, (int n), { if (n == 0) { end(); return 3; } return NEXT(dropped_result)(n - 1); })
ALONE static void drops(int n) { (void)dropped_result(n); }
TURNS(int, in_variable, (int n), { int r; if (n == 0) { end(); return 7; } r = NEXT(in_variable)(n - 1); return r; })
TURNS(int, way_out, (int n), {
  int r = -1, status;
  if (n == 0) { end(); status = 8; goto out; }
  r = NEXT(way_out)(n - 1);
  status = r;
  goto out;
out:
  return status;
})
TURNS(int, choice, (int n), { return n == 0 ? (end(), 9) : n % 3 ? NEXT(choice)(n - 1) : NEXT(choice)(n - 1 - (n > 3)); })
TURNS(int, comma, (int n), { if (n == 0) return end(), 10; return sink = n, NEXT(comma)(n - 1); })
TURNS(signed char, small, (int n), { if (n == 0) { end(); return sink - 7; } return NEXT(small)(n - 1); })
TURNS(unsigned short, middle, (int n), { if (n == 0) { end(); return sink - 7; } return NEXT(middle)(n - 1); })
TURNS(_Bool, truth, (int n), { if (n == 0) { end(); return sink; } return NEXT(truth)(n - 1); })
TURNS(float, single, (int n, float x), { if (n == 0) { end(); return x; } return NEXT(single)(n - 1, x + 0.5f); })
TURNS(double, real, (double x, int n), { if (n == 0) { end(); return x; } return NEXT(real)(x + 0.25, n - 1); })
TURNS(long double, extended, (int n), { if (n == 0) { end(); return 1.5L; } return NEXT(extended)(n - 1); })
TURNS(struct pair, pair, (int n, i64 x), { if (n == 0) { end(); return (struct pair){x, -x / 2}; } LIKE_GCC return NEXT(pair)(n - 1, x + 2); })
TURNS(struct mixed, mixed, (int n), { if (n == 0) { end(); return (struct mixed){2.5, 3}; } LIKE_GCC return NEXT(mixed)(n - 1); })
TURNS(struct floats, floats, (int n), { if (n == 0) { end(); return (struct floats){1, 2, 4}; } LIKE_GCC return NEXT(floats)(n - 1); })
TURNS(struct odd, odd, (int n), { if (n == 0) { end(); return (struct odd){{1, 2, 4}}; } LIKE_GCC return NEXT(odd)(n - 1); })
TURNS(struct large, large, (int n), { if (n == 0) { end(); return (struct large){{1, 2, 4, 8, 16}}; } LIKE_GCC return NEXT(large)(n - 1); })
TURNS(__int128, widest, (int n), { if (n == 0) { end(); return (__int128)3 << 64 | 5; } return NEXT(widest)(n - 1); })
TURNS(_Complex double, complex, (int n), { if (n == 0) { end(); return __builtin_complex(1.0, 2.0); } LIKE_GCC return NEXT(complex)(n - 1); })

TURNS(i64, rotates, (int n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f, i64 g, i64 h, i64 i, i64 j, i64 k), {
  if (n == 0) { end(); return ((((((((((a * 3 + b) * 3 + c) * 3 + d) * 3 + e) * 3 + f) * 3 + g) * 3 + h) * 3 + i) * 3 + j) * 3 + k); }
  LIKE_GCC return NEXT(rotates)(n - 1, k, a, b, c, d, e, f, g, h, i, j);
})
TURNS(i64, swaps, (int n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f, i64 g, i64 h, i64 i, i64 j, i64 k), {
  if (n == 0) { end(); return (((a + b + c + d + e + f + g) * 20 + h) * 20 + i) * 400 + j * 20 + k; }
  if (n % 5 == 0) LIKE_GCC return NEXT(swaps)(n - 1, a, b, c, d, e, f, g, h, i, j, k);
  if (n % 3 == 0) LIKE_GCC return NEXT(swaps)(n - 1, a, b, c, d, e, f, g, k, i, j, h);
  LIKE_GCC return NEXT(swaps)(n - 1, a, b, c, d, e, f, g, h, j, i, k);
})
TURNS(double, reals, (int n, double a, double b, double c, double d, double e, double f, double g, double h, double i, float j, double k), {
  if (n == 0) { end(); return a + b * 2 + c * 3 + d * 4 + e * 5 + f * 6 + g * 7 + h * 8 + i * 9 + j * 10 + k * 11; }
  LIKE_GCC return NEXT(reals)(n - 1, b, a, c, d, e, f, g, i, k, j + 1, h);
})
TURNS(int, packed, (int n, int a, int b, int c, int d, int e, int f, int g, signed char h, short i, unsigned char j, int k, signed char l), {
  if (n == 0) { end(); return a + b + c + d + e + f + g + h * 3 + i * 5 + j * 7 + k * 11 + l * 13; }
  LIKE_GCC return NEXT(packed)(n - 1, a, b, c, d, e, f, g, l, i - 1, j, k + 1, h);
})
TURNS(i64, target_on_stack, (int n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f, i64 g, void *to, void *other), {
  if (n == 0) { end(); return a + g; }
  LIKE_GCC return ((__typeof__(target_on_stack_table[0]))to)(n - 1, a + 1, b, c, d, e, f, g, other, to);
})
ALONE static i64 fewer(i64 a, i64 b, i64 c, i64 d, i64 e, i64 f, i64 g, i64 h, i64 i) { end(); return a + b + c + d + e + f + g + h * 10 + i * 100; }
ALONE static i64 more(i64 a, i64 b, i64 c, i64 d, i64 e, i64 f, i64 g, i64 h, i64 i, i64 j, i64 k) { return fewer(k, j, i, h, g, f, e, d, c + b + a); }
ALONE static i64 none(void) { return more(sink, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11); }
TURNS(i64, by_value, (int n, struct large x, struct large y), {
  if (n == 0) { end(); return x.a[0] + x.a[4] * 3 + y.a[0] * 5 + y.a[4] * 7; }
  x.a[n % 5] += n;
  return NEXT(by_value)(n - 1, y, x);
})

TURNS(int, private, (int n, int x), {
  int all[4] = {x, 1, 2, 3}, copy;
  if (n == 0) { end(); return x; }
  all[n & 3] += n;
  memcpy(&copy, &all[(n + 1) & 3], sizeof copy);
  return NEXT(private)(n - 1, (copy + all[0]) % 1000);
})
static jmp_buf there;
_Noreturn ALONE static void give_up(int *it) { sink = *it; longjmp(there, 1); }
TURNS(int, on_other_ways, (int n), {
  int it = n;
  if (n == 0) { end(); keep(&it); return sink; }
  if (n < 0) give_up(&it);
  switch (n % 3) { case 7: keep(&it); return 0; case 1: return NEXT(on_other_ways)(n - 1); }
  for (int i = 0; i < n % 4; i++) if (sink == -9) goto out;
  return NEXT(on_other_ways)(n - 1);
out:
  keep(&it);
  return 1;
})
static inline void keep_copy(int n) { int it = n * 2; keep(&it); }
TURNS(int, after_helper, (int n), { if (n == 0) { end(); return sink; } keep_copy(n); LIKE_GCC return NEXT(after_helper)(n - 1); })
ALONE static struct large make(int n) { return (struct large){{n, n + 1}}; }
TURNS(int, after_result, (int n), { if (n == 0) { end(); return sink; } sink = make(n).a[1]; LIKE_GCC return NEXT(after_result)(n - 1); })
static int (*volatile in_helper_table[2])(int);
static inline int dispatch(int n) { if (n == 0) { end(); return 11; } return NEXT(in_helper)(n - 1); }
TURNS(int, in_helper, (int n), { sink = n; return dispatch(n); })

TURNS(int, must, (int n), { int it = n; keep(&it); if (n == 0) { end(); return sink; } MUST return NEXT(must)(n - 1); })
TURNS(int, must_by_brackets, (int n), {
  int it = n;
  keep(&it);
  if (n == 0) { end(); return 12; }
  if (n % 3) [[clang::musttail]] return NEXT(must_by_brackets)(n - 1);
label:
  [[clang::musttail]] return NEXT(must_by_brackets)(n - 1);
})
TURNS(void, must_nothing, (int n), { int it = n; keep(&it); if (n == 0) { end(); return; } MUST return NEXT(must_nothing)(n - 1); })
TURNS(struct large, must_large, (int n), { int it = n; keep(&it); if (n == 0) { end(); return make(4); } MUST return NEXT(must_large)(n - 1); })
TURNS(unsigned char, must_small, (int n), { int it = n; keep(&it); if (n == 0) { end(); return sink - 1; } MUST return NEXT(must_small)(n - 1); })
TURNS(i64, must_many, (int n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f, i64 g, i64 h, i64 i), {
  int it = n;
  keep(&it);
  if (n == 0) { end(); return a + b + c + d + e + f + g + h * 10 + i * 100; }
  MUST return NEXT(must_many)(n - 1, a, b, c, d, e, f, g, i, h);
})
static int (*volatile must_in_helper_table[2])(int);
__attribute__((always_inline)) static inline int must_dispatch(int n) {
  int it = n;
  keep(&it);
  if (n == 0) { end(); return 13; }
  MUST return NEXT(must_in_helper)(n - 1);
}
TURNS(int, must_in_helper, (int n), { sink = n; MUST return must_dispatch(n); })
static int must_directly(int n);
static int must_back(int n) { int it = n; keep(&it); MUST return must_directly(n - 1); }
static int must_directly(int n) { int it = n; keep(&it); if (n == 0) { end(); return 14; } MUST return must_back(n - 1); }
static int must_itself(int n) { int it = n; keep(&it); if (n == 0) { end(); return 15; } MUST return must_itself(n - 1); }
static int reads(int *it) { return *it + sink; }
static int must_read(int *it) { MUST return reads(it); }
ALONE static int lends(int n) { int it = n; end(); return must_read(&it); }
TURNS(int, must_variable_length, (int n), { int it[n % 5 + 1]; it[n % 5] = n; keep(&it[n % 5]); if (n == 0) { end(); return 18; } MUST return NEXT(must_variable_length)(n - 1); })
static int (*volatile must_into_table[2])(int);
static int step(int n) { if (n == 0) { end(); return 19; } return NEXT(must_into)(n - 1); }
TURNS(int, must_into, (int n), { int it[n % 5 + 1]; it[n % 5] = n; keep(&it[n % 5]); MUST return step(n); })
static int (*volatile must_from_frame_table[2])(int);
static int other_step(int n) { if (n == 0) { end(); return 20; } return NEXT(must_from_frame)(n - 1); }
TURNS(int, must_from_frame, (int n), { sink = __builtin_return_address(0) != 0; MUST return other_step(n); })
static int (*volatile must_past_table[2])(int);
static int third_step(int n) { if (n == 0) { end(); return 21; } return NEXT(must_past)(n - 1); }
TURNS(int, must_past, (int n), { int it = n; keep(&it); MUST return third_step(n); })
ALONE static int seven(int n) { end(); return n + 7; }
ALONE static int must_at_last(int n) { if (n == 0) AT_LAST return seven(n); return 1 + must_at_last(n - 1); }
__attribute__((always_inline)) static inline int masked(int n, int mask) { __asm__("" : "+r"(n) : "i"(mask)); return n & mask; }
TURNS(int, must_after_call, (int n), { int it = n; keep(&it); if (n == 0) { end(); return 22; } MUST return (must_after_call_table[masked(n, 1)](masked(n - 1, 4095))); })
TURNS(int, must_after_return, (int n), { int it = n; keep(&it); MUST return ({ if (n == 0) { end(); return 23; } NEXT(must_after_return); })(n - 1); })
static int must_by_type(int n);
__attribute__((always_inline)) static inline int chosen(int n) { if (n == 0) { end(); return 24; } LIKE_GCC return must_by_type(n - 1); }
ALONE static int must_by_type(int n) { int it = n; keep(&it); MUST return _Generic(seven(n), int: chosen)(n); }
#define EIGHT(m, p) m(p##0), m(p##1), m(p##2), m(p##3), m(p##4), m(p##5), m(p##6), m(p##7)
#define ALL(m) EIGHT(m, a), EIGHT(m, b), EIGHT(m, c), EIGHT(m, d), EIGHT(m, e), EIGHT(m, f)
#define DECLARED(x) i64 x
#define MORE(x) x + 1
#define ONE(x) 1
TURNS(i64, must_crowd, (int n, ALL(DECLARED)), { if (n == 0) { end(); return a0 + c3 + f7; } MUST return NEXT(must_crowd)(n - 1, ALL(MORE)); })
TURNS(int, must_for_good, (int n), {
  keep(memcpy(__builtin_alloca(n % 7 * 8 + 8), &n, sizeof n));
  if (n == 0) { end(); longjmp(there, 1); }
  MUST return NEXT(must_for_good)(n - 1);
})
NEVER static int never_back(int n);
NEVER ALONE static int never_forth(int n) { keep(&n); if (n == 0) { end(); longjmp(there, 1); } MUST return never_back(n - 1); }
NEVER ALONE static int never_back(int n) { keep(&n); MUST return never_forth(n - 1); }

TURNS(int, passes_address, (int n, struct link *up), {
  struct link it = {up, n};
  if (n == 0) { int sum = 0; end(); for (; up; up = up->up) sum += up->value; return sum; }
  return NEXT(passes_address)(n - 1, &it);
})
TURNS(int, passes_element, (int n, int *up), { int it[3] = {0, 0, *up + n}; if (n == 0) { end(); return *up; } return NEXT(passes_element)(n - 1, &it[sink & 2]); })
TURNS(int, leaves_address, (int n), { int it = *shared + n; if (n == 0) { end(); return it; } shared = &it; return NEXT(leaves_address)(n - 1); })
TURNS(int, has_lent, (int n), { int it = *shared + n; if (n == 0) { end(); return it; } keep(&it); return NEXT(has_lent)(n - 1); })
TURNS(int, by_pointer, (int n, int *up), { int it = *up + n, *p = &it; if (n == 0) { end(); return it; } return NEXT(by_pointer)(n - 1, p); })
TURNS(int, by_number, (int n, i64 up), { int it = *(int *)up + n; if (n == 0) { end(); return it; } return NEXT(by_number)(n - 1, (i64)&it); })
TURNS(int, by_choice, (int n, int *up), { int a = *up + n, b = *up - n; if (n == 0) { end(); return a; } return NEXT(by_choice)(n - 1, n % 3 ? &a : &b); })
static int by_own_choice(int n, int *up) { int a = *up + n, b = *up - n; if (n == 0) { end(); return a; } return by_own_choice(n - 1, n % 3 ? &a : &b); }
TURNS(int, by_result, (int n), { char it[40], from[40] = {*(char *)shared + 1}; if (n == 0) { end(); return *from; } shared = (int *)strcpy(it, from); return NEXT(by_result)(n - 1); })
TURNS(int, parameter, (int n, int x, int *up), { x = *up + n; if (n == 0) { end(); return x; } return NEXT(parameter)(n - 1, 0, &x); })
TURNS(int, literal, (int n, int *up), { if (n == 0) { end(); return *up; } return NEXT(literal)(n - 1, &(int){*up + n}); })
TURNS(int, variable_length, (int n, int *up), { int it[n % 3 + 1]; it[0] = *up + n; if (n == 0) { end(); return *up; } return NEXT(variable_length)(n - 1, it); })
TURNS(int, allocated, (int n, int *up), { int *it = __builtin_alloca(4); *it = *up + n; if (n == 0) { end(); return *up; } return NEXT(allocated)(n - 1, it); })
// Not allowed, but common.
ALONE static int letters(const char *text) { volatile char other[256]; for (int i = 0; i < 256; i++) other[i] = 0; end(); return strlen(text); }
ALONE static int behind_block(int n) { const char *text = ""; if (n) { char room[32]; snprintf(room, sizeof room, "%d", n); text = room; } return letters(text); }
ALONE static int shared_letters(void) { return letters((char *)shared) + 0 * sink; }
ALONE static int behind_loop(int n) { for (int i = 0; i < n; i++) { int room[2] = {0x01010101, 0}; keep(room); } return shared_letters(); }
static void count(int *it) { sink += *it; }
TURNS(int, cleans_up, (int n), { __attribute__((cleanup(count))) int it = 1; if (n == 0) { end(); return sink; } return NEXT(cleans_up)(n - 1); })
TURNS(int, works_on, (int n), { if (n == 0) { end(); return 0; } return NEXT(works_on)(n - 1) + 1; })
TURNS(void, acts_behind, (int n), { if (n == 0) { end(); return; } NEXT(acts_behind)(n - 1); sink = n; })
static int (*volatile stays_table[2])(int);
STAYS static int stays(int n) { if (n == 0) { end(); return 16; } return NEXT(stays)(n - 1); }
__attribute__((disable_tail_calls)) static int stays_too(int n) { if (n == 0) { end(); return 16; } return stays_too(n - 1); }
static int (*volatile stays_table[2])(int) = {stays, stays};
static int returns(int n);
__attribute__((not_tail_called)) ALONE static int returns_too(int n) { if (n == 0) { end(); return 25; } return returns(n - 1); }
ALONE static int returns(int n) { return returns_too(n); }
#pragma clang attribute push(__attribute__((disable_tail_calls)), apply_to = function)
TURNS(int, stays_by_pragma, (int n), { if (n == 0) { end(); return 26; } return NEXT(stays_by_pragma)(n - 1); })
#pragma clang attribute pop
TURNS(int, leaves_again, (int n), { if (n == 0) { end(); return 27; } return NEXT(leaves_again)(n - 1); })

static struct link second = {0, 2}, first = {&second, 1};
ALONE static struct link *head(void) { end(); return &first; }
ALONE static struct link *member(void) { return head()->up; }
ALONE static struct link *element(void) { return head()[0].up; }
static void *word = &second;
ALONE static void *place(void) { end(); return &word; }
ALONE static void *through(void) { return *(void **)place(); }
static i64 five = 5;
ALONE static i64 address(void) { end(); return (i64)&five; }
ALONE static i64 value(void) { return *(i64 *)address(); }
ALONE static i64 other(i64 x) { end(); return x + sink; }
ALONE static struct large unset(i64 *it) { sink = other(*it); }
ALONE static i64 *own_argument(i64 *it) { unset(it); return it; }
ALONE static int wide(void) { end(); return sink + 300; }
ALONE static signed char narrows(void) { return wide(); }
ALONE static _Bool tests(void) { return wide(); }
ALONE static i64 negative(void) { end(); return -(i64)sink - (1ll << 40); }
ALONE static int lower(void) { end(); return -sink - 1; }
ALONE static i64 widens(void) { return lower(); }
ALONE static int cuts(void) { return negative(); }
ALONE static __int128 both(void) { end(); return (__int128)sink << 64 | 1; }
ALONE static __int128 lower_half(void) { return (__int128)(unsigned long long)both(); }
ALONE static __int128 other_half(void) { return both() | (__int128)1 << 64; }
ALONE static _Complex float point(void) { end(); return __builtin_complex(1.0f, (float)sink); }
ALONE static _Complex float mirrored(void) { return ~point(); }
ALONE static double converts(void) { return lower(); }
ALONE static long double on_stack(void) { end(); return sink; }
ALONE static void drops_extended(void) { on_stack(); }
ALONE static double sum(int n, ...) {
  va_list rest;
  double all = 0;
  va_start(rest, n);
  while (n--) all += va_arg(rest, double);
  va_end(rest);
  end();
  return all;
}
ALONE static double to_variadic(double x) { return sum(3, x, x * 2, x * 4); }
ALONE static double of_list(int n, va_list rest) { double all = 0; while (n--) all += va_arg(rest, double); end(); return all; }
ALONE static double from_variadic(int n, ...) { va_list rest; va_start(rest, n); return of_list(n, rest); }
static struct large held = {{1, 2, 3, 4, 5}};
ALONE static struct large reversed(void) { end(); return (struct large){{held.a[4], held.a[3], held.a[2], held.a[1], held.a[0]}}; }
ALONE static struct large hands_on(void) { return reversed(); }
#ifndef _WIN32
static char *volatile other_stack;
ALONE static void arrives(void) { sink = (char *)__builtin_frame_address(0) > other_stack; longjmp(there, 1); }
ALONE static void moves_stack(char *to) {
#ifdef __x86_64__
  __asm__ volatile("mov %0, %%rsp" : : "r"(to) : "memory");
#else
  __asm__ volatile("mov sp, %0" : : "r"(to) : "memory");
#endif
  arrives();
}
ALONE static int has_moved(void) {
  _Alignas(16) char room[32768];
  other_stack = room;
  if (!setjmp(there)) moves_stack(room + sizeof room);
  return sink;
}
#else
static int has_moved(void) { return 1; }
#endif

int main(void) {
  int zero = 0;
  struct large x = {{1, 2, 3, 4, 5}}, y = {{6, 7, 8, 9, 10}};
  SHOW("direct", is_even(STEPS));
  SHOW("nothing", (nothing(STEPS), sink));
  SHOW("branches", (branches(STEPS), sink));
  SHOW("cases", (cases(STEPS), sink));
  SHOW("drops", (drops(STEPS), 0));
  SHOW("in variable", in_variable(STEPS));
  SHOW("way out", way_out(STEPS));
  SHOW("choice", choice(STEPS));
  SHOW("comma", comma(STEPS));
  SHOW("small", small(STEPS));
  SHOW("middle", middle(STEPS));
  SHOW("truth", truth(STEPS));
  SHOW("single", single(STEPS, 1));
  SHOW("real", real(1, STEPS));
  SHOW("extended", extended(STEPS));
  SHOW("pair", pair(STEPS, 2).b);
  SHOW("mixed", mixed(STEPS).a + mixed(STEPS).b);
  SHOW("floats", floats(STEPS).b + floats(STEPS).c);
  SHOW("odd", odd(STEPS).a[0] + odd(STEPS).a[2]);
  SHOW("large", large(STEPS).a[0] + large(STEPS).a[4]);
  SHOW("widest", (i64)(widest(STEPS) >> 64) * 10 + (i64)widest(STEPS));
  SHOW("complex", __real__ complex(STEPS) + __imag__ complex(STEPS) * 10);
  SHOW("rotates", rotates(STEPS, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11));
  SHOW("swaps", swaps(STEPS + 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11) % 160000);
  SHOW("reals", reals(STEPS + 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11));
  SHOW("packed", packed(STEPS + 1, 1, 2, 3, 4, 5, 6, 7, -8, 9, 200, 11, -12));
  SHOW("target on stack", target_on_stack(STEPS, 1, 2, 3, 4, 5, 6, 7, (void *)target_on_stack_again, (void *)target_on_stack));
  SHOW("fewer", none());
  printf("by value %lld\n", by_value(STEPS, x, y));
  SHOW("private", private(STEPS, 1));
  SHOW("on other ways", on_other_ways(STEPS));
  SHOW("after helper", after_helper(STEPS));
  SHOW("after result", after_result(STEPS));
  SHOW("in helper", in_helper(STEPS));

  SHOW("must", must(STEPS));
  SHOW("must by brackets", must_by_brackets(STEPS));
  SHOW("must nothing", (must_nothing(STEPS), sink));
  SHOW("must large", must_large(STEPS).a[1]);
  SHOW("must small", must_small(STEPS));
  SHOW("must many", must_many(STEPS + 1, 1, 2, 3, 4, 5, 6, 7, 8, 9));
  SHOW("must in helper", must_in_helper(STEPS));
  SHOW("must directly", must_directly(STEPS));
  SHOW("must itself", must_itself(STEPS));
  SHOW("must variable length", must_variable_length(STEPS));
  SHOW("lends", lends(17));
  SHOW("must into", must_into(STEPS));
  SHOW("must from frame", must_from_frame(STEPS));
  SHOW("must past", must_past(STEPS));
  SHOW("must at last", must_at_last(5));
  SHOW("must after call", must_after_call(STEPS));
  SHOW("must after return", must_after_return(STEPS));
  SHOW("must by type", must_by_type(STEPS));
  SHOW("must crowd", must_crowd(STEPS, ALL(ONE)));
  begin();
  if (!setjmp(there)) must_for_good(STEPS);
  show("must for good", sink);
  if (!setjmp(there)) never_forth(STEPS);
  show("never", sink);
  printf("%d\n", __has_attribute(musttail));

  sink = 2;
  SHOW("passes address", passes_address(STEPS, 0));
  SHOW("passes element", passes_element(STEPS, &zero));
  SHOW("leaves address", (shared = &zero, leaves_address(STEPS)));
  SHOW("has lent", (shared = &zero, has_lent(STEPS)));
  SHOW("by pointer", by_pointer(STEPS, &zero));
  SHOW("by number", by_number(STEPS, (i64)&zero));
  SHOW("by choice", by_choice(STEPS, &zero));
  SHOW("by own choice", by_own_choice(STEPS, &zero));
  SHOW("by result", (shared = &zero, by_result(100)));
  SHOW("parameter", parameter(STEPS, 0, &zero));
  SHOW("literal", literal(STEPS, &zero));
  SHOW("variable length", variable_length(STEPS, &zero));
  SHOW("allocated", allocated(STEPS, &zero));
  SHOW("behind block", behind_block(12345));
  SHOW("behind loop", behind_loop(2));
  SHOW("cleans up", (sink = 0, cleans_up(STEPS)));
  SHOW("works on", works_on(STEPS));
  SHOW("acts behind", (acts_behind(STEPS), sink));
  SHOW("stays", stays(STEPS));
  SHOW("stays too", stays_too(STEPS));
  SHOW("returns", returns(STEPS));
  SHOW("stays by pragma", stays_by_pragma(STEPS));
  SHOW("leaves again", leaves_again(STEPS));

  SHOW("member", member()->value);
  SHOW("element", element()->value);
  SHOW("through", through() == &second);
  SHOW("value", value());
  SHOW("own argument", own_argument(&five) == &five);
  sink = 212;
  SHOW("narrows", narrows());
  SHOW("tests", tests());
  SHOW("widens", widens());
  SHOW("cuts", cuts());
  SHOW("lower half", lower_half() >> 64);
  SHOW("other half", other_half() >> 64);
  SHOW("mirrored", __imag__ mirrored());
  SHOW("converts", converts());
  for (int i = 0; i < 9; i++) drops_extended();
  SHOW("drops extended", on_stack());
  SHOW("to variadic", to_variadic(1.5));
  SHOW("from variadic", from_variadic(3, 1.0, 2.0, 4.0));
  printf("has moved %d\n", has_moved());
  held = hands_on();
  SHOW("hands on", held.a[0] * 10000 + held.a[1] * 1000 + held.a[2] * 100 + held.a[3] * 10 + held.a[4]);
}
