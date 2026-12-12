#include "repeat.h"
#ifdef __x86_64__
#define MS __attribute__((ms_abi))
#define list __builtin_ms_va_list
#define start __builtin_ms_va_start
#define copy __builtin_ms_va_copy
#define end __builtin_ms_va_end
#else
#define MS
#define list __builtin_va_list
#define start __builtin_va_start
#define copy __builtin_va_copy
#define end __builtin_va_end
#endif

struct three { char a, b, c; }; struct pair { int a; float b; }; struct wide { long long a, b, c; };
typedef int vector __attribute__((vector_size(16)));
typedef MS u64 binary(u64, u64);

#ifdef __x86_64__
__attribute__((naked)) MS static u64 subtract(u64 a, u64 b) { __asm__("mov %rcx, %rax; sub %rdx, %rax; ret"); }
#else
static u64 subtract(u64 a, u64 b) { return a - b; }
#endif

MS u64 mixed(char, double, struct three, struct pair, float, struct wide, vector, long double, short);
u64 mixed(char a, double b, struct three c, struct pair d, float e, struct wide f, vector g, long double h, short i) {
  return mix(mix(mix(mix(a, b * 2), c.c), d.a + d.b), mix(mix(e * 4, f.c), mix(g[3] + (int)h, i)));
}
static struct wide MS in_memory(int a, double b) { return (struct wide){ a, b, -1 }; }
static struct pair in_register(int a) MS;
static struct pair in_register(int a) { return (struct pair){ a, a * 0.5f }; }
MS static u64 unnamed(int count, ...) {
  list all, again; start(all, count); copy(again, all);
  u64 h = __builtin_va_arg(all, int);
  for (int i = 0; i < count; i++) { h = mix(h, __builtin_va_arg(again, int)); h = mix(h, __builtin_va_arg(again, double)); h = mix(h, __builtin_va_arg(again, struct wide).b); }
  end(again); end(all);
  return h;
}
static MS u64 recurs(u64 n) { return n < 2 ? n : recurs(n - 1) + recurs(n - 2); }

struct table { u64 (MS *first)(u64, u64); u64 (*second)(u64, u64) MS; binary *third; } volatile table = { subtract, subtract, subtract };
NOINLINE static u64 (MS *choose(int which, int unused))(u64, u64) { return which ? subtract : 0; }
MS static u64 (MS *choose_too(int unused, int which))(u64, u64) { return which ? subtract : 0; }
NOINLINE static u64 apply(u64 (MS *f)(u64, u64), void *g) { return f(9, 2) * 10 + ((u64 (MS *)(u64, u64))g)(9, 3); }

static u64 calls(void) {
  u64 h = mixed(1, 2.5, (struct three){ 3, 4, 5 }, (struct pair){ 6, 7 }, 8.25f, (struct wide){ 9, 10, 11 }, (vector){ 12, 13, 14, 15 }, 16, -17);
  h = mix(mix(h, in_memory(1, 2).b + in_register(8).b), unnamed(2, 1, 2.0, (struct wide){ 3, 4, 5 }, 6, 7.0, (struct wide){ 8, 9, 10 }));
  return mix(mix(h, recurs(8)), subtract(5, 3) + table.first(8, 1) + table.second(8, 2) + table.third(8, 3) + choose(1, 0)(8, 4) + choose_too(0, 1)(8, 5) + apply(subtract, subtract));
}

#if defined __x86_64__ && !defined _WIN32
MS NOINLINE void overwrites(void) { __asm__ volatile("xor %%esi, %%esi; xor %%edi, %%edi; pxor %%xmm6, %%xmm6; pxor %%xmm15, %%xmm15" ::: "rsi", "rdi", "xmm6", "xmm15"); }
__attribute__((naked)) static u64 keeps(MS void (*f)(void)) {
  __asm__("sub $40, %rsp; mov %rdi, %rax; mov $1, %esi; mov $20, %edi; movq %rsi, %xmm6; movq %rdi, %xmm15; call *%rax;"
          "movq %xmm6, %rax; movq %xmm15, %rcx; add %rcx, %rax; add %rsi, %rax; add %rdi, %rax; add $40, %rsp; ret");
}
static u64 kept(void) { return keeps(overwrites) + __builtin_types_compatible_p(binary *, u64 (*)(u64, u64)); }
#else
static u64 kept(void) { return 42; }
#endif
#if defined __x86_64__ && defined __linux__
__attribute__((naked)) MS static u64 high_half(__float128 a) { __asm__("mov 8(%rcx), %rax; ret"); }
MS NOINLINE static u64 takes(__float128 a) { return a; }
static u64 by_reference(void) { __float128 three = 3; return high_half(1) + ((u64 (MS *)(void *))takes)(&three); }
#else
static u64 by_reference(void) { return 0x3fff000000000003; }
#endif

int main(void) { REPEAT(calls); REPEAT(kept); REPEAT(by_reference); }
