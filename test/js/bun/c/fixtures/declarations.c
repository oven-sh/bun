/* What is allowed, close to what is not. */
#include "repeat.h"
#include <stddef.h>
#include <stdlib.h>

typedef int twice, twice; typedef twice same[2]; typedef int same[2];
extern int grows[]; int grows[3] = { 1, 2, 3 }; extern int grows[];
int tentative, tentative = 4, tentative;
static int internal; extern int internal;
static int hidden(void); int hidden(void); int hidden(void) { return 5; }
int old(); int old(int, double); int old(a, b) char a; float b; { return a + b; }
int narrow(char, float); int narrow(a, b) char a; float b; { return a + b; }
int qualified(const int, int *const); int qualified(int a, int *restrict b) { return a + *b; }
int rows(int n, int (*)[*]); int rows(int n, int (*)[2]); int rows(int n, int (*a)[n]) { return a[1][0]; }
int cube(int n, int [*][*][*]); int cube(int n, int a[n][n][n]) { return a[1][1][1]; }
typedef union { long *l; int *i; } either __attribute__((transparent_union));
int through(either); int through(int *); int through(either p) { return *p.i; }
typedef void procedure(void); extern const procedure nothing; void nothing(void) {}
enum later; enum later *ahead; enum later variable; enum later { small, large = 7 };
unsigned long long int long_way = 1; long unsigned const long other_way = 2; signed plain = 3; long double _Complex parts; short signed int half = 4;
struct tag { int tag; struct { int inner; }; union { int one; char other; }; int : 3; int : 0; unsigned bits : 3; const int fixed; int rest[]; };
struct { const int a; } constant = { 6 };
implicit_result() { return 7; }

static u64 scopes(int shadowed) {
  u64 h = shadowed;
  { int shadowed = 2; h = mix(h, shadowed); }
  for (int i = 0; i < 2; i++) { int i = 5; h = mix(h, i); }
  { typedef char twice; { twice twice = 3; h = mix(h, twice + sizeof twice); } }
  { extern int tentative; extern int tentative; int hidden(void), hidden(void); h = mix(h, tentative + hidden()); }
  { int internal = 1; { enum { internal = 8 }; h = mix(h, internal); } h = mix(h, internal); }
  { struct tag { char c; } tag = { 9 }; tag: h = mix(h, tag.c); }
  { static _Thread_local int own = 3; register int kept = 4; auto int automatic = 5; h = mix(h, own + kept + automatic); }
  return h;
}
static u64 declarations(void) {
  int two = 2, a[2][2] = { { 1, 2 }, { 3, 4 } }, b[2][2][2] = { [1][1][1] = 8 }, excess = { 1, two++ };
  variable = large; ahead = &variable;
  nothing();
  return mix(mix(mix(mix(scopes(1), old(257, 2.5) + narrow(1, 2.5) + qualified(1, &two)), rows(2, a) + cube(2, b) + through(&two)), *ahead + excess + grows[2] + internal), long_way + other_way + plain + half + constant.a + implicit_result());
}

struct pair { int a, b[2]; unsigned bits : 3; int *p; };
NOINLINE static struct pair make(int *p) { return (struct pair){ 1, { 2, 3 }, 4, p }; }
static u64 lvalues(void) {
  int n = 2, target = 0, fixed[2][2] = { 0 }, (*varies)[n] = fixed, (*stays)[2] = fixed;
  struct pair x = make(&target), y = x, *p = &x;
  const struct pair c = x; const int *reads = &target; int *const writes = &target;
  *make(&target).p = 5; *c.p += 1; *writes += 1; reads = writes; (n ? p : &y)->a = 6; (x).b[0] = 7; *&*p = y; (&y)->bits++;
  (struct pair){ 0 }.a = 1; ++(int){ 0 }; _Generic(0, int: x, default: y).a = 8; __builtin_choose_expr(1, y, x).a = 9;
  static int composite[sizeof *(n ? varies : stays)];
  union number { int i; char c; } cast = (union number)n;
  u64 h = (x = y).bits;
  h = mix(mix(h + make(0).b[1] + (n ? x : y).a + (x, y).a, *reads + sizeof(composite) / sizeof *composite), cast.i + sizeof(+x.bits) + offsetof(struct pair, b[1]));
  h = mix(h, (p + 1 - p) + ((const char *)p - (char *)p) + (p != 0) + !p + (p && 1.0) + (1[x.b]) + ((void *)p + 1 != p) + (n ? (void)0, 1 : 0));
  return mix(h, _Generic(1.0f, float: 1, double: 2) + _Generic(reads, int *: 1, const int *: 2) + _Generic('a', char: 1, int: 2));
}

static u64 jumps(int n) {
  u64 h = 0;
again:;
  char first[n]; first[0] = n;
  if (n == 2) goto within;
  { char second[n]; second[0] = 1; h += second[0]; if (n == 3) goto within; }
  switch (n) { case 4: { char third[n]; third[0] = 2; switch (third[0]) { case 2: h += 2; default:; } } default: h++; }
within:
  h = mix(h, first[0]);
  if (--n > 1) goto again;
  return h;
}
static u64 all_jumps(void) { return jumps(5); }

#define NOTHING() 1
#define EMPTY(a) a 2
#define TEXT(...) #__VA_ARGS__
#define OBJECT # 3
#define NAMED(first, rest...) first rest
#if 0 && 1 / 0 || 1 || 1 % 0
#define DECIDED (1 ? 3 : 1 / 0)
#elif 1.5
#unknown
#else
#endif
#if DECIDED != 3 || (0 ? 1 / 0 : 0)
#error
#endif
#
#ident "text"
static u64 literals(void) {
  double real = 09.5 + 08e1 + 0x1p1 + 0x.8p1 + 1. + .5 + 1e+1f + 00.5L;
  u64 whole = 0 + 00 + 0x0 + 0b1 + 017 + 1u + 1l + 1ul + 1lu + 1ll + 1ULL + 1llu + 1LLu + 1uLL;
  return mix(mix(mix(real * 2, whole), NOTHING() + NOTHING(
    ) + EMPTY() + NAMED(1, + 2) + sizeof TEXT(a, b)), sizeof("a" u8"b") + sizeof(u"a" "b" u"c") + sizeof "\x1gä\U0001F600\?" + '\'' + L'ä');
}

static int five = 5, behind;
static int doubled(int x) { return x * 2; }
static int not_yet_defined(int);
static const char *const text = "abc";
static const struct { const char *text; short number; int *ahead, *behind; int (*call[3])(int); } table = { "xyz", -7, &five, &behind, { doubled, not_yet_defined, abs } };
static const char *copy_of_text = text, *moved = text + 1, *member = table.text + 2;
static int number = table.number, *to_ahead = table.ahead, *to_behind = table.behind, (*calls[])(int) = { table.call[0], table.call[1], table.call[2] };
static char letter = text[2];
static int not_yet_defined(int x) { return x * 3; }
static int behind = 6;
static u64 constants(void) {
  const int n = 3, m = n + 1, *p = &n;
  const unsigned char wraps = (unsigned char)300;
  const double half = .5;
  const char *const own = "own";
  int (*const call)(int) = doubled;
  static int fixed[n], from_local = m; static double real = half * n; static const char *kept = own + 1, *global = text;
  char set[m] = { 1, [n] = 2 }; struct { int a[n]; unsigned bits : n; } s = { .bits = 7 }; enum { e = m * 2 };
  _Static_assert(sizeof fixed == 12 && sizeof set == 4 && wraps == 44 && 0o17 == 15, "");
  u64 h = mix(*p + sizeof n + from_local + real * 2 + *kept + *global + set[3] + s.bits + e + (int[n]){ 1, 2, 3 }[2], call(n));
  for (int i = 0; i < 6; i++) { const int turn = i, same = 9; switch (turn) { case n: h += same; break; case m: h *= same; break; default: h += turn; } }
  h = mix(h, *copy_of_text + *moved + *member + number + *to_ahead + *to_behind + letter);
  return mix(h, calls[0](1) + calls[1](10) + calls[2](-100));
}

static inline __attribute__((always_inline)) int columns(void) { return 4; }
static inline char read_late(void) { static char c = text[1]; return c; }
NOINLINE static int deep(int n) { const int room = 1 << 20; if (n < 0) { volatile char unused[room]; return unused[0] = 1; } return n ? deep(n - 1) + 1 : 0; }
#define IS_CONSTANT(x) (sizeof(int) == sizeof *(1 ? (void *)((long long)(x) * 0) : (int *)8))
static u64 no_constant_expressions(void) {
  static int data[64] = { [5] = 3, [62] = 4 };
  const int n = columns(), five = 5, zero = 0;
  int (*rows)[n] = (void *)data, *p = data, a = 1, b = 2;
  u64 h = IS_CONSTANT(five) + _Generic(1 ? (void *)(long long)zero : p, int *: 10, void *: 20) + deep(40) + read_late();
  for (int i = 0; i < 160; i++) h = mix(h, rows[i & 15][i & 3] + a), a += b, b ^= i;
  return h;
}

// Elsewhere an executable may be loaded at any page.
#ifdef __linux__
#define FAR(n) (n)
#else
#define FAR(n) 4096
#endif
struct far_apart { _Alignas(FAR(16384)) char c; };
_Alignas(FAR(65536)) char with_value = 1; _Alignas(FAR(1 << 20)) char without_value; static struct far_apart by_type; _Alignas(FAR(8192)) const char never_changes = 4;
static _Thread_local _Alignas(FAR(32768)) char for_thread = 5; static _Thread_local struct far_apart for_thread_by_type = { 6 };
__attribute__((aligned(FAR(8192)))) int function(void) { return 9; }
static volatile u64 address;
static u64 rest(const void *p, u64 alignment) { address = (u64)p; return address % alignment; }
#define FOUR(f, x) f(x##0) f(x##1) f(x##2) f(x##3)
#define OWN(n) static _Thread_local int own##n = n;
#define FOUR_OWN(n) FOUR(OWN, n)
#define SIXTEEN_OWN(n) FOUR_OWN(n##0) FOUR_OWN(n##1) FOUR_OWN(n##2) FOUR_OWN(n##3)
SIXTEEN_OWN(1) SIXTEEN_OWN(2) SIXTEEN_OWN(3) SIXTEEN_OWN(4) SIXTEEN_OWN(5)
#define PLUS(n) + own##n
#define SIXTEEN(n) FOUR(PLUS, n##0) FOUR(PLUS, n##1) FOUR(PLUS, n##2) FOUR(PLUS, n##3)
_Thread_local int one_name = 8;
#ifdef __linux__
extern _Thread_local int another_name;
int *ahead_of_the_alias(void) { return &another_name; }
extern _Thread_local int another_name __attribute__((alias("one_name")));
#else
#define another_name one_name
#endif
static u64 places(void) {
  static _Alignas(FAR(131072)) char in_function = 3;
  one_name++, another_name--;
  return rest(&with_value, FAR(65536)) + rest(&without_value, FAR(1 << 20)) + rest(&by_type, FAR(16384)) + rest(&never_changes, FAR(8192)) + rest(&in_function, FAR(131072)) + rest((void *)function, FAR(8192))
    + rest(&for_thread, FAR(32768)) + rest(&for_thread_by_type, FAR(16384)) + for_thread + for_thread_by_type.c + one_name SIXTEEN(1) SIXTEEN(2) SIXTEEN(3) SIXTEEN(4) SIXTEEN(5);
}

struct spaced { char a; int b __attribute__((aligned(16))); _Alignas(32) char c; struct { char e; _Alignas(8) char f; }; } spaced;
struct __attribute__((packed)) tight { char a; int b; };
struct narrow { _Bool b : 1; unsigned char c : 8; short s : 9; unsigned u : 31; } few = { 1, 200 };
extern int defined_below[8];
#define KIND(x) _Generic((x), _Bool: 1, unsigned char: 2, int: 3, unsigned: 4, void *: 5, int *: 6, _Atomic int *: 7, const int (*)[3]: 8, default: 9)
static u64 types_and_alignments(void) {
  _Alignas(64) char buffer[10]; struct tight *tight = 0; int *p = 0, (*row)[3] = 0; char *c = 0; _Atomic int *a = 0; const int (*constant_row)[3] = 0;
  int all[] = { __alignof__(spaced.a), __alignof__(spaced.b), __alignof__(spaced.c), __alignof__(spaced.f), __alignof__(tight->b), __alignof__(buffer), __alignof__(buffer[0]),
    __alignof__(defined_below), __alignof__(for_thread) / FAR(32768) * 32768, __alignof__(with_value) / FAR(65536) * 65536, KIND((0, few.b)), KIND(few.c = 200), KIND(+few.c), KIND(few.u), sizeof(0, few.s), few.c - 201 < 0,
    KIND(a), KIND(p), KIND(p ? p : c), KIND(p ? a : p), KIND((_Atomic int)1), KIND(p ? row : constant_row), __builtin_types_compatible_p(int *, _Atomic int *),
    (char *)((p ? p : buffer) + 1) - buffer, __builtin_bit_cast(int, (char[4]){ 1, 2, 3, 4 }), sizeof (_Bool[]){ "s" } };
  u64 h = 0;
  for (unsigned i = 0; i < sizeof all / sizeof *all; i++) h = mix(h, all[i]);
  return h;
}
int defined_below[8];

// What is declared behind a function does not change it.
extern int longer[], aligned_later, (*pointer_to_row(void))[], (*known_row)[3], (*known_row)[];
static int sees_only_what_is_ahead(int n) {
  char a[__builtin_types_compatible_p(__typeof__(longer), int[3]) ? 1 : 200], b[__alignof__(aligned_later)], c[_Generic(pointer_to_row(), int (*)[3]: 2, default: 300)];
  int s = 0;
  for (int i = 0; i < n; i++) a[i % sizeof a] = b[i % sizeof b] = c[i % sizeof c] = i, s += sizeof a + sizeof b + sizeof c + a[0] - b[i % sizeof b];
  return s + longer[1];
}
int longer[] = { 1, 2 }, aligned_later __attribute__((aligned(64))), (*known_row)[], lowered __attribute__((aligned(2)));
int (*pointer_to_row(void))[5] { return 0; }
struct huge { char bytes[0x7fffffff]; } never_called(void);
static u64 later_declarations(void) {
  return sees_only_what_is_ahead(100) + sizeof longer + __alignof__(aligned_later) * 3 + sizeof *pointer_to_row() * 5 + sizeof *known_row * 7 + __alignof__(lowered) * 11
    + sizeof never_called() + sizeof never_called() + __builtin_types_compatible_p(const int[2], int[2]);
}

int main(void) {
  REPEAT(types_and_alignments);
  REPEAT(places);
  REPEAT(declarations);
  REPEAT(lvalues);
  REPEAT(all_jumps);
  REPEAT(literals);
  REPEAT(constants);
  REPEAT(no_constant_expressions);
  REPEAT(later_declarations);
}
/* The end. */
