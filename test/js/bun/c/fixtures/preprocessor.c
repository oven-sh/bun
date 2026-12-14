#include <stdio.h>
#define STR(...) #__VA_ARGS__
#define XSTR(...) STR(__VA_ARGS__)
#define SHOW(...) puts(XSTR(__VA_ARGS__))
#define CAT(a, b) a##b
#define XCAT(a, b) CAT(a, b)
#define EMPTY
#define f(a) f(x * (a))
#define g f
#define z z[0]
#define w 0,1
#define t(a) a
#define x 2
#define COUNT(...) COUNT_(__VA_ARGS__ __VA_OPT__(,) 3, 2, 1, 0)
#define COUNT_(a, b, c, n, ...) n
#define LOG(format, ...) printf(format "\n", ##__VA_ARGS__)
#define AA BB
#define BB AA
#define LONG 1 + \
  2 /* comment */ + 3 // another \
  continued

#if defined(x) && !defined y && (x << 3) == 16 && -1 < 0 && -1 > 0u && 'a' == 97 && (0 && 1 / 0) == 0 && (2 || 1 / 0) && (1 ? 2 : 3) == 2
#define FIRST 1
#elif 1 / 0
#error not evaluated
#else
#error not reached ' "
#endif
#if __has_extension(attribute_unavailable_with_message) && __has_feature(__c_alignas__) && !__has_feature(nothing)
void gone(void) __attribute__((unavailable("it is gone")));
enum { OLD __attribute__((deprecated("it is old"))) = 1 };
#else
#error "features are missing"
#endif
#if __has_include(<stdio.h>) && !__has_include("nothing.h") && __has_builtin(__builtin_expect) && __has_attribute(packed)
#define SECOND 1
#endif
#if 0
#if 1
garbage ' " #endif
#else
#endif
#endif

#pragma pack(push, 1)
struct tight { char a; int b; };
#pragma pack(pop)
struct loose { char a; int b; };
#define KEPT 1
#pragma push_macro("KEPT")
#undef KEPT
#define KEPT 2
enum { inner = KEPT };
#pragma pop_macro("KEPT")

#define VALUE 1
static int before(void) { return VALUE; }
#undef VALUE
#define VALUE 2
static int after(void) {
#ifdef VALUE
#define INSIDE VALUE + 40
#endif
  return INSIDE;
}

static inline int unused(void) { return __COUNTER__; }
static inline int used(void) { return __COUNTER__; }
enum { counted = __COUNTER__ };
static int again(void) { return __COUNTER__ * 10 + __COUNTER__; }

#define TWO (1 + 1)
#define IS_MANY(x) ((x) > 1)
#define SUM(a, b) ((a) + (b))

int main(void) {
  int same = 0;
  for (int i = 0; i < 3000; i++) same += again() == 34;
  printf("%d %d %d\n", used(), counted, same);
  SHOW(f(y + 1) + f(f(z)) % t(t(g)(0) + t)(1));
  SHOW(g(x + (3, 4) - (w)));
  SHOW(CAT(x, y) XCAT(x, 1) CAT(, a) CAT(b, ) CAT(<, <=) CAT(1, e5) AA BB [EMPTY] LONG);
  SHOW(COUNT() COUNT(a) COUNT(a, (b, c)) COUNT(a, b, c));
  puts(STR(  a   "b\n"   '\\'  /**/ c  ));
  LOG("none"); LOG("%d %s", 1, "two");
  int XCAT(v, __COUNTER__) = 5, XCAT(v, __COUNTER__) = 6;
  printf("%d %d %zu %zu %d %d %d %d %d %d\n", FIRST, SECOND, sizeof(struct tight), sizeof(struct loose), inner, KEPT, v5 + v6, before(), after(), __LINE__);
  printf("%d\n", SUM(1,
#if TWO && IS_MANY(TWO)
    2
#else
    3
#endif
  ));
#line 500
  printf("%d %s %ld %zu %zu %zu\n", __LINE__, __func__, __STDC_VERSION__ / 100000, sizeof L"ab", sizeof u"\U0001F600", sizeof u8"é" "x");
  pr\
intf("%s\n", "spl\
iced");
}
