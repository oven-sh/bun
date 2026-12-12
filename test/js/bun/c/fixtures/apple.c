#include <stdio.h>
#include <string.h>

struct wide { long long a, b, c, d; };
typedef int (^adder)(int);
typedef struct wide spreader(double, int);
struct literal { void *isa; int flags, reserved; void *invoke; int captured; };

static int add(struct literal *self, int x) { return self->captured + x; }
static struct wide spread(struct literal *self, double x, int y) { return (struct wide){ self->captured, (long long)x, y, -1 }; }
static int twice(int (^const block)(int), int x) { return block(block(x)); }
static adder choose(adder blocks[], int i) { return blocks[i]; }

int __CFConstantStringClassReference[4];
struct string { int *isa; int flags; const void *text; long long length; };
static const void *const table[] = { __builtin___CFStringMakeConstantString("" "one" ""), __builtin___CFStringMakeConstantString("") };

static void show(const void *it) {
  const struct string *s = it;
  printf("%d %x %d", s->isa == __CFConstantStringClassReference, s->flags, (int)s->length);
  for (int i = 0; i <= s->length; i++)
    printf(" %x", s->flags == 0x7c8 ? ((const unsigned char *)s->text)[i] : ((const unsigned short *)s->text)[i]);
  puts("");
}
static const void *same(void) { return __builtin___CFStringMakeConstantString("one"); }

__private_extern__ int declared_first;
__private_extern__ int of_this_program(void) { return declared_first + 1; }
__private_extern__ int declared_first = 4;
__private_extern__ inline __attribute__((gnu_inline)) int defined_here(int x) { return x * 2; }
static int (*volatile by_address)(int) = defined_here;

int main(void) {
  printf("%d\n", by_address(of_this_program()));
  struct literal ten = { 0, 0, 0, (void *)add, 10 }, twenty = { 0, 0, 0, (void *)add, 20 }, wide = { 0, 0, 0, (void *)spread, 7 };
  adder blocks[] = { (adder)(void *)&ten, (int (^)(int))(void *)&twenty };
  int total = 0;
  for (int i = 0; i < 100; i++) total += choose(blocks, i & 1)(i) + twice(blocks[0], i);
  spreader ^block = (spreader ^)(void *)&wide;
  struct wide w = block(2.5, 3);
  printf("%d %lld %lld %lld %lld\n", total, w.a, w.b, w.c, w.d);
  printf("%d %d %d\n", __builtin_types_compatible_p(adder, int (^)(int)), __builtin_types_compatible_p(adder, int (*)(int)), (int)sizeof(adder));

  show(table[0]);
  show(table[1]);
  show(__builtin___CFStringMakeConstantString("é😀"));
  show(__builtin___CFStringMakeConstantString("a\0b"));
  int are_same = 0;
  for (int i = 0; i < 100; i++) are_same += same() == table[0];
  printf("%d\n", are_same);
}
