// What programs take for granted from the version of GCC that the compiler claims to be. GCC has built this one.
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

#define NOINLINE __attribute__((noinline))
#define ALWAYS static inline __attribute__((always_inline))
#define ONLY_INLINE extern inline __attribute__((gnu_inline))

#if !defined _WIN32 && (__GNUC__ < 12 || !__OPTIMIZE__ || defined __NO_INLINE__ || __INT64_C(1) << 40 == 0)
#error "too old"
#endif
#if !__has_attribute(section) || !__has_attribute(__malloc__) || !__has_attribute(error) || !__has_attribute(no_sanitize) || \
    !__has_attribute(returns_nonnull) || __has_attribute(nonsense) || __has_attribute(no_sanit)
#error "attributes"
#endif

ONLY_INLINE int defined_nowhere(int x) { return x + 1; }
ONLY_INLINE int defined_below(int x) { return -1; }
ONLY_INLINE int alias_below(int x) { return -1; }
ONLY_INLINE int weak_below(int x) { return -1; }
ONLY_INLINE __attribute__((always_inline)) int static_below(int x) { return 1000; }
NOINLINE static int before_definition(int x) { return defined_below(x) + alias_below(x) * 10 + weak_below(x) * 100 + static_below(x); }
int alias_below(int) __attribute__((alias("defined_below")));
__attribute__((weak)) int weak_below(int x) { return x; }
static int static_below(int);
NOINLINE static int behind_declaration(int x) { return static_below(x); }
static int static_below(int x) { return x + 1; }
static int cleaned;
ONLY_INLINE __attribute__((always_inline)) int has_to_do(int x) { return x + 1; }
ONLY_INLINE __attribute__((always_inline)) void clean(int *x) { cleaned = *x; }
static int named_otherwise(void) {
  { __attribute__((cleanup(clean))) int x = 9; }
  extern int has_to_do(int);
  return has_to_do(0) + (has_to_do)(1) + (*has_to_do)(2) + _Generic(1, int: has_to_do)(3) + __builtin_choose_expr(1, has_to_do, 0)(4) + cleaned;
}
int defined_below(int x) { return x + x; }
ONLY_INLINE int calls_itself(int x) { return x ? calls_itself(x - 1) + 2 : 0; }
int calls_itself(int x) { return x * 2; }

#define TEXT(it) #it
#define LABEL(prefix, name) __asm__(TEXT(prefix) #name)
#define RENAME(prefix, from, to) extern __typeof__(from) from LABEL(prefix, to)
extern int renamed(void), renamed_too, new_name(void), new_name_too;
RENAME(__USER_LABEL_PREFIX__, renamed, new_name);
RENAME(__USER_LABEL_PREFIX__, renamed_too, new_name_too);
int renamed(void) { return 1; }
int renamed_too = 2;
static double (*const absolute)(double) = __builtin_fabs;
extern int used_first, named_first;
static int *const ahead[] = {&used_first, &named_first}, has_started;
__attribute__((constructor)) void starts(void);
RENAME(__USER_LABEL_PREFIX__, starts, starts_otherwise);
RENAME(__USER_LABEL_PREFIX__, used_first, named_first);
void starts(void) { has_started = 1; }
int used_first = 4;
int has_value = 7, is_named_below;
static int in_block(void) { RENAME(__USER_LABEL_PREFIX__, has_value, has_no_value); return has_value; }
long atol(const char *);
extern __typeof__(atol) of_library LABEL(__USER_LABEL_PREFIX__, atol);
static long (*const volatile parses)(const char *) = of_library;
RENAME(__USER_LABEL_PREFIX__, atol, own_atol);
long atol(const char *text) { return parses(text) + 1; }
extern int named_above, old_name(void);
static int *const above = &named_above;
RENAME(__USER_LABEL_PREFIX__, is_named_below, named_above);
typedef __typeof__(old_name) used_already;
#pragma redefine_extname old_name new_name
static int labels(void) { is_named_below = 3; return in_block() * 1000 + atol("4") * 100 + *above * 10 + old_name(); }
ONLY_INLINE size_t strlen(const char *text) { size_t n = 0; while (text[n]) n++; return n; }
static char of_three[__builtin_strlen("abc")], four = strlen("abcd");
struct __attribute__((packed)) tight { char a; int b; };
struct __attribute__((copy((struct tight *)0))) tight_too { char a; int b; };
__attribute__((aligned(64))) int aligned;
__attribute__((copy(aligned))) int aligned_too;
_Static_assert(sizeof of_three == 3 && sizeof(struct tight_too) == 5 && _Alignof(aligned_too) == 64, "");
static int without_padding(void) {
  struct { char a; int b : 3; short c; union { char d; short e; } f[2]; long long g; } it[2];
  memset(it, -1, sizeof it);
  __builtin_clear_padding(&it);
  int bits = 0;
  for (size_t i = 0; i < sizeof it; i++) bits += __builtin_popcount(((unsigned char *)it)[i]);
  return bits;
}
ONLY_INLINE __attribute__((always_inline)) long lround(double x) { return 5; }
static struct { unsigned long long wide : 40; } bits = {6};
#ifdef _WIN32
#define FAR_UP 0
#else
#define FAR_UP 32
#endif
enum __attribute__((mode(TI))) huge { SEVEN = 7ll << FAR_UP };
_Static_assert(__builtin_isinf(-__builtin_inf()) && __builtin_isfinite(1.f) && __builtin_isnormal(-1.L) && sizeof(enum huge) == 16, "");
_Static_assert(sizeof SEVEN == (FAR_UP ? 16 : 4), "");

NOINLINE static int sum(const char *types, ...) {
  va_list list;
  int all = 0;
  va_start(list, types);
  for (; *types; types++) {
    if (*types == 'i') all = all * 10 + va_arg(list, int);
    if (*types == 'l') all = all * 10 + va_arg(list, long long);
    if (*types == 'd') all = all * 10 + va_arg(list, double);
    if (*types == 's') all = all * 10 + strlen(va_arg(list, char *));
  }
  va_end(list);
  return all;
}
static int effects;
ALWAYS int passes_on(const char *types, ...) { return sum(types, __builtin_va_arg_pack()) * 10 + __builtin_va_arg_pack_len(); }
ALWAYS int adds(int first, ...) { return sum("iid", first, 2, __builtin_va_arg_pack()); }
ALWAYS int twice(const char *types, ...) {
  if (__builtin_va_arg_pack_len() == 0) return -1;
  return passes_on(types, __builtin_va_arg_pack()) + passes_on(types, __builtin_va_arg_pack());
}
ALWAYS int has_one_counter(int step, ...) {
  static int counter;
  return counter += step + __builtin_va_arg_pack_len();
}
ONLY_INLINE int counts(int least, ...) { return __builtin_va_arg_pack_len() >= least; }
struct large { long long a[4]; };
ALWAYS int changes_its_copy(struct large it, ...) { return it.a[0] += 100 + __builtin_va_arg_pack_len(); }
static void packs(void) {
  char c = 1;
  float f = 2;
  int a = passes_on(""), b = passes_on("idls", c, f, 3ll, "four"), d = adds(1, 3.0), e = twice("i", ++effects);
  printf("%d %d %d %d %d %d %d %d\n", a, b, d, e, twice(""), counts(2, 1, 2), counts(2, 1), effects);
  has_one_counter(10, 1), has_one_counter(10, 1.0, 2);
  struct large kept = {{1}};
  a = changes_its_copy(kept, 1, 2);
  printf("%d %d %d\n", has_one_counter(0), a, (int)kept.a[0]);
}

void never_defined(void) __attribute__((error("not a constant")));
extern int nowhere;
ALWAYS int is_known(int x) { return __builtin_constant_p(x); }
ALWAYS int by_way_of(int x) { int y = x + 1; return is_known(y * 2); }
ALWAYS int insists(int x) {
  if (!__builtin_constant_p(x)) never_defined();
  return x;
}
NOINLINE static int alone(int x) { return (__builtin_constant_p(x) ? nowhere : 0) + sizeof(char[__builtin_constant_p(x) + 1]) * 10; }
#define EITHER(x) (__builtin_constant_p(x) ? ({ long both[2] = {x, x}; both[1]; }) : ({ long other = x; other; }))
NOINLINE static long either(int turns) {
  long all = 0, five = 5, kept[2] = {1, 2};
  for (int i = 0; i < turns; i++) all += EITHER(five) + EITHER(i) + kept[i & 1];
  return all;
}
#define RELEASE(at) do { if (__builtin_constant_p(at) || __builtin_constant_p(*(at))) never_defined(); *(at) = 0; } while (0)
NOINLINE static void fill(char *to) { *to = 1; }
static int large_frame(int x) { char room[1 << 16]; fill(room); return *room + __builtin_constant_p(x) * 0; }
static int descends(int levels) {
  __asm__ goto("" : : : : on);
on:
  if (!levels) return large_frame(levels);
  int result = descends(levels - 1);
  __asm__ volatile("");
  return result;
}
static void constants(void) {
  volatile int unknown = 1;
  char *nothing = 0;
  RELEASE(&nothing);
  printf("%d %d %d\n", __builtin_constant_p("a"), __builtin_constant_p((void *)0), descends(2000));
  printf("%d %d %d %d %d %d %d %d %ld\n", is_known(3), is_known(unknown), by_way_of(3), by_way_of(unknown), insists(7),
         alone(unknown), __builtin_constant_p("ab"[1]), __builtin_constant_p(effects), either(1000));
}

static const double root = sqrt(16.0), power = pow(2, 10) + __builtin_log2(8), angle = cos(0) + atan2(0, 1) + fmod(7, 4);
static const float single = sqrtf(9.0f) + ldexpf(1, 3) + ldexp(1, 1023) * ldexp(1, -1023) + fma(2, 3, 4);
static char sized[(int)__builtin_exp2(3)];

static float of_float(float x, float y) { return 1; }
static double of_double(double x, double y) { return 2; }
static long double of_long_double(long double x, long double y) { return 3; }
#define SUITS(x, y) (int)__builtin_tgmath(of_float, of_double, of_long_double, x, y)

typedef enum { SMALL = 1 } __attribute__((mode(QI))) small;
typedef enum __attribute__((mode(HI))) { NEGATIVE = -1 } larger;

#ifdef __linux__
#include <unwind.h>
_Static_assert(sizeof(struct _Unwind_Exception) == 32 && _URC_END_OF_STACK == 5 && __STDC_ISO_10646__ && __STDC_IEC_559__, "");
static int one(int x) { return x + 1; }
static int two(int x) { return x + 2; }
#ifdef __aarch64__
static int (*choose(unsigned long features, const unsigned long *more))(int) { return features >> 62 && more[0] >= 24 && more[1] == features << 2 >> 2 ? two : one; }
#else
static int (*choose(void))(int) { return two; }
#endif
int chosen(int) __attribute__((ifunc("choose")));
static int chosen_below(int) __attribute__((ifunc("choose_below")));
static void *choose_below(void) { return one; }
__attribute__((symver("versioned@V1"))) int older(void) { return 1; }
__attribute__((symver("versioned@@V2"))) int newer(void) { return 2; }
int versioned(void);
static int (*volatile pointer)(int) = chosen, early;
extern int optional(void) __attribute__((weak)), missing(void);
typedef __typeof__(missing) used_as_well;
static int (*volatile const to_nothing)(void) = optional;
RENAME(, optional, missing);
__attribute__((constructor(101))) static void start(void) { early = chosen(1); }
__attribute__((noipa)) static long on_stack(long a, long b, long c, long d, long e, long f, long g, long h, long i) {
  long *first = __builtin_dwarf_cfa();
  return *first == g || *first == i;
}
static int of_linux(void) {
  return chosen(1) == 3 && chosen_below(1) == 2 && pointer(2) == 4 && early == 3 && versioned() == 2 &&
         on_stack(1, 2, 3, 4, 5, 6, 7, 8, 9) && __builtin_eh_return_data_regno(1) == 1 && __builtin_eh_return_data_regno(2) == -1 &&
         !to_nothing && __builtin_extend_pointer(&early) == (unsigned long)&early;
}
#else
static int of_linux(void) { return 1; }
#endif

int main(void) {
  int (*volatile address)(int) = defined_below;
  printf("%d %d %d %d %d %d\n", defined_nowhere(1), before_definition(2), address(3), calls_itself(4), behind_declaration(5), named_otherwise());
  printf("%d %d %g %d %d %d", new_name(), new_name_too, absolute(-3), *ahead[0], *ahead[1], has_started);
  printf(" %ld %d %d\n", lround(*(volatile double *)&(double){1}), (int)-__builtin_assoc_barrier(bits.wide), (int)(SEVEN >> FAR_UP));
  printf("%d %d %d\n", labels(), four, without_padding());
  packs();
  constants();
  printf("%g %g %g %g %d\n", root, power, angle, single, (int)sizeof sized);
  printf("%d %d %d %d\n", SUITS(1.f, 1.f), SUITS(1.f, 1), SUITS(1.f, 1.), SUITS(1.L, 1.f));
  printf("%d %d %d %d\n", (int)sizeof(small), (int)sizeof(larger), (larger)-1 < 0, of_linux());
}
