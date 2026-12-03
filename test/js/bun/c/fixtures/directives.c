#include "repeat.h"
#include "line.h"
#include <string.h>

#define KEPT 1
#pragma push_macro("KEPT")
#undef KEPT
#define KEPT 2
static u64 pops(void) {
  int before = KEPT;
#pragma pop_macro("KEPT")
#define LATER 5
  return before * 100 + KEPT * 10 + LATER;
}

#define PRAGMA(x) _Pragma(#x)
#define SAME(x) x
#define NOTHING(x)
PRAGMA(push_macro("KEPT"))
#undef KEPT
int KEPT = 7; PRAGMA(pop_macro("KEPT")) int popped = KEPT;
NOTHING(PRAGMA(pack(1))) struct a { char a; int b; };
SAME(PRAGMA(pack(push, 1))) struct b { char a; int b; };
_Pragma("pack(pop)") struct c { char a; int b; };
static u64 packs(void) {
  _Pragma("GCC diagnostic push") _Pragma("pack(push, 2)") struct d { char a; int b; }; _Pragma("pack(pop)")
  return sizeof(struct a) << 12 | sizeof(struct b) << 8 | sizeof(struct c) << 4 | sizeof(struct d);
}

#define AFTER(a, ...) a ## __VA_OPT__(x) 1
#define BEFORE(...) 2 + __VA_OPT__(x) ## KEPT
#define CUT\
(x) #x
static u64 splices(void) {
  int a = 1; a +\
= 1; /\
* a comment *\
/ double b = 1\
.5, c = 1e+\
1;
  return mix(mix(mix(a, b * 2), c), L\
'a' + strcmp("a\\
n\x4\
1", "a\nA") + strcmp(CUT("b\
 c"), "\"b c\"") + __LINE__ -\
__LINE__);
}

static const int fifteen = 0xf, ten = 0xa;
static u64 numbers(void) { return mix(mix(fifteen + ten, 0xf.fp4L), 0xa.p1); }

#line 0100 "parser.y"
static u64 lines(void) { return __LINE__ + strlen(__FILE__) * 1000; }
#define AGAIN
#include "line.h"

int main(void) {
  REPEAT(pops); REPEAT(packs); REPEAT(splices); REPEAT(numbers); REPEAT(lines);
  printf("%d %d %d %d %s %s %d %s\n", popped, AFTER(), BEFORE(), line, strrchr(file, 'l'), strrchr(base, 'd'), __LINE__, __FILE__);
}
