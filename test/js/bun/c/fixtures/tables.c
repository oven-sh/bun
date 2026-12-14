#include <stdio.h>

#define NINE 9
#define PAIR 10, 11
#define SAME(x) x
#define COUNT(a) (sizeof(a) / sizeof *(a))
#define SHOW(a) \
  do { \
    printf("%s %d:", #a, (int)COUNT(a)); \
    for (unsigned i = 0; i < COUNT(a); i++) printf(" %llx", (unsigned long long)(a)[i]); \
    printf("\n"); \
  } while (0)

enum level { LOW, HIGH = 70000 };

static const unsigned char bytes[] = {0x00, 0xff, 0XaB, 256, 257, -1, 017, 0, 00, 9};
static const signed char small[] = {-128, -1, 127, 128, - 2, -0, -0x7f, -010,};
static const short shorts[] = {-32768, 32767, 65535, 65536, 0x12345,};
static const unsigned words[] = {4294967295, 4294967296, 0xffffffffu, 1U, 2l, 3UL, 4lu, 5ll, 6ULL, 7LLU, 8,};
static const long long wide[] = {
  -1, -2147483647, -2147483648, -2147483649, -0x7fffffff, -0x80000000, -0xffffffff, -1u, -1U, -1ull, -1l, -1ll, -020000000000,
  999999999999999999, 9223372036854775807, 0xffffffffffffffff, 0x000000000000000000001, 0777777777777777777777, 01777777777777777777777,
  -9223372036854775807, 0,
};
static const _Bool truths[] = {0, 1, 2, 256, -1, 0x100000000,};
static const double reals[] = {1, 2, -3, 0x10, 5,};
static const int from_reals[] = {1, 2.9, 3e1, 0x1p4, 5.f, 0b101, 6,};
static const enum level levels[] = {0, 1, 70000, 3,};
static const int *const addresses[] = {0, 0, 0,};
static const int spaced[] = {
  1 , 2	, 3
  , 4, /* 5, */ 6, /* a *//* b */ 7 /* c */, // 8,
  9, \
  1\
0, 11,/**/12,13
};
static const int expressions[] = {1, 2 + 3, 4, -5 - 6, 7, -8 * 2, 1 ? 2 : 3, 'a', (9), 10, sizeof(int), 1, __LINE__, 2,};
static const int macros[] = {1, NINE, 2, PAIR, 3, SAME(4), 5, -NINE, 6, SAME(-7), SAME(8) + 1, 9,};
static const int directives[] = {
  1, 2,
#if 0
  3, 4,
#else
  5,
#endif
#define TWELVE 12
  6, TWELVE,
#undef TWELVE
#define TWELVE 13
  TWELVE, 14,
};
static const int too_many[3] = {1, 2, 3, 4, 5, 6,}, behind = 77;
static const int too_few[5] = {1, 2,};
static const int designated[] = {1, 2, 3, [1] = 4, 5, 6, [7] = 8, 9, [0] = 10, [10 ... 12] = 11, 12,};
static const int rows[][3] = {1, 2, 3, 4, 5, 6, 7, 8,};
static const int full_rows[][2] = {1, 2, 3, 4,};
static const int braced_rows[][3] = {{1, 2, 3,}, {4, 5,}, 6, 7, 8, {9}, [5][1] = 10, 11, 12, 13,};
static const struct {
  int first;
  short middle[3];
  char last;
} members[] = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, {11, {12, 13,}, 14}, 15, 16,};
static const struct {
  int count;
  int rest[];
} flexible = {4, {1, 2, 3, 4,}};
static const union {
  unsigned char parts[4];
  unsigned all;
} either[] = {1, 2, 3, 4, 5, 6, 7, 8,};
static const int *const literal = (const int[]){1, 2, 3, -4,};
static _Thread_local int of_thread[] = {1, 2, 3,};
#define ROW(n) n, 1, 2, -3,
static const int of_macro[] = {ROW(7) ROW(8) 9, 10,};

static const unsigned char escapes[] = "\x00\xff\xAb\x7z\x0041\x41" "B\x1" "2\101\\x41\\\x41\"\\\"\\\\" "\x4";
static const char quotes[] = {'\'', '\\', '"', '\"', '\x41', '\\' + 1};
static const char spliced[] = "a\\b\
c\\\\\
d\"\
\"e";

static const char *skipped(void) {
  if ('\'' == '}' || '\\' == '}') return "}\\";
  return "\\\"}\\\\" "\"{";
}

int main(void) {
  static const short in_function[] = {1, -2, 0x3, 04,};
  int automatic[] = {1, -2, 0x3, 04,};
  SHOW(bytes); SHOW(small); SHOW(shorts); SHOW(words); SHOW(wide); SHOW(truths); SHOW(from_reals); SHOW(levels);
  SHOW(addresses); SHOW(spaced); SHOW(expressions); SHOW(macros); SHOW(directives); SHOW(too_many); SHOW(too_few);
  SHOW(designated); SHOW(of_thread); SHOW(of_macro); SHOW(escapes); SHOW(quotes); SHOW(spliced); SHOW(in_function);
  SHOW(automatic);
  for (unsigned i = 0; i < COUNT(reals); i++) printf("%g ", reals[i]);
  for (unsigned i = 0; i < COUNT(rows); i++) SHOW(rows[i]);
  for (unsigned i = 0; i < COUNT(full_rows); i++) SHOW(full_rows[i]);
  for (unsigned i = 0; i < COUNT(braced_rows); i++) SHOW(braced_rows[i]);
  for (unsigned i = 0; i < COUNT(members); i++) {
    printf("%d %d ", members[i].first, members[i].last);
    SHOW(members[i].middle);
  }
  for (unsigned i = 0; i < COUNT(either); i++) printf("%x ", either[i].all);
  printf("%d %d %d %d %s\n", behind, flexible.rest[0], flexible.rest[3], literal[3], skipped());
}
