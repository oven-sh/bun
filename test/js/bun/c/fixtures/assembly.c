#include <stdint.h>
#include <stdio.h>
#include "assembly.h"
#pragma comment(lib, "assembly.S")

#define TEXT(x) #x
#define EXPANDED(x) TEXT(x)
#define NAME(n) EXPANDED(__USER_LABEL_PREFIX__) #n
#ifdef __x86_64__
#define EITHER(x64, arm64) x64
#else
#define EITHER(x64, arm64) arm64
#endif
#ifdef _WIN32
#define FIRST "%rcx"
#define SECOND "%rdx"
#else
#define FIRST "%rdi"
#define SECOND "%rsi"
#endif
#define F EITHER("x", "w")
#define APART __attribute__((noinline)) static
typedef long long wide;
struct two { int a, b; };
struct bits { unsigned a : 3, b : 7; };
static int five = 5, row[4] = { 1, 2, 3, 4 };
int eleven = 11;
int from_c(int x) { return x * 2; }

APART wide add(wide a, wide b) { wide r; asm(EITHER("leaq (%1,%2), %0", "add %0, %1, %2") : "=r"(r) : "r"(a), "r"(b)); return r; }
APART wide in_and_out(wide a) { asm(EITHER("addq $7, %0", "add %0, %0, #7") : "+r"(a)); return a; }
APART wide tied(wide a, wide b) { wide r; asm(EITHER("imulq %2, %0", "mul %0, %0, %2") : "=r"(r) : "0"(a), "r"(b)); return r; }
APART uint64_t two_results(uint64_t a, uint64_t b, uint64_t *high) {
  uint64_t low;
#ifdef __x86_64__
  asm("mulq %3" : "=a"(low), "=d"(*high) : "%0"(a), "rm"(b) : "cc");
#else
  asm("mul %0, %2, %3\n\tumulh %1, %2, %3" : "=&r"(low), "=r"(*high) : "r"(a), "r"(b));
#endif
  return low;
}
#define INCREMENT(x) asm(EITHER("incl %0", "ldr w9, %0\n\tadd w9, w9, #1\n\tstr w9, %0") : "+m"(x) : : EITHER("cc", "x9"))
APART int memory(int *p) { INCREMENT(p[1]); return p[1]; }
APART int local(int x) { int y = x; INCREMENT(y); return y; }
APART int globals(void) {
  int r, t;
  asm(EITHER("movl %2, %0; movl %3, %1; addl %1, %0", "ldr %w0, %2\n\tldr %w1, %3\n\tadd %w0, %w0, %w1") : "=&r"(r), "=&r"(t) : "m"(five), "m"(row[2]));
  return r;
}
APART int immediates(int x) { asm(EITHER("addl %1, %0; shll %2, %0", "add %w0, %w0, %1\n\tlsl %w0, %w0, %2") : "+r"(x) : "i"(100), "I"(2)); return x; }
APART int named(int x, int y) {
  int o;
  asm(EITHER("movl %[a], %[o]\n\tsubl %[b], %[o]", "sub %w[o], %w[a], %w[b]") : [o] "=&r"(o) : [a] "r"(x), [b] EITHER("g", "r")(y));
  return o;
}
APART int modifiers(int x) {
  int r;
#ifdef __x86_64__
  asm("movzbl %h1, %k0; addb %b1, %b0; addw %w1, %w0" : "=&q"(r) : "Q"(x));
#else
  asm("ubfx %x0, %x1, #8, #8\n\tadd %w0, %w0, %w1, uxtb\n\tadd %w0, %w0, %w1\n\tadd %w0, %w0, %w2" : "=&r"(r) : "r"(x), "rZ"(0));
#endif
  return r;
}
APART double add_doubles(double a, double b) { asm(EITHER("addsd %1, %0", "fadd %d0, %d0, %d1") : "+" F(a) : F(b)); return a; }
APART float root(float a) { float r; asm(EITHER("sqrtss %1, %0", "fsqrt %s0, %s1") : "=" F(r) : F(a)); return r; }
APART double on_the_stack_of_x87(double a, double b) {
#ifdef __x86_64__
  asm("fscale" : "+t"(a) : "u"(b));
  asm("fyl2x" : "=t"(a) : "0"(a), "u"(b) : "st(1)");
  return a;
#else
  return a * b * b;
#endif
}
APART int is_less(int a, int b) { int r; asm(EITHER("cmpl %2, %1", "cmp %w1, %w2") : EITHER("=@ccl", "=@cclt")(r) : "r"(a), "r"(b)); return r; }
APART int exchange(wide *p, wide old, wide new) {
#ifdef __x86_64__
  _Bool done;
  asm volatile("lock; cmpxchgq %3, %1" : "=@ccz"(done), "+m"(*p), "+a"(old) : "r"(new) : "memory");
  return done;
#else
  wide seen;
  int failed;
  asm volatile("1: ldaxr %0, %2\n\tcmp %0, %3\n\tb.ne 2f\n\tstlxr %w1, %4, %2\n\tcbnz %w1, 1b\n2:"
               : "=&r"(seen), "=&r"(failed), "+Q"(*p) : "r"(old), "r"(new) : "cc", "memory");
  return seen == old;
#endif
}
APART int sign(int x) {
  asm goto(EITHER("testl %0, %0; jz %l[zero]; js %l2", "cbz %w0, %l[zero]\n\ttbnz %w0, #31, %l2") : : "r"(x) : "cc" : zero, negative);
  return 1;
zero:
  return 0;
negative:
  return -1;
}
APART int next(int x) {
  int y;
  asm goto(EITHER("movl %1, %0; addl $1, %0; jo %l[over]", "adds %w0, %w1, #1\n\tb.vs %l[over]") : "=&r"(y) : "r"(x) : "cc" : over);
  return y;
over:
  return y + 1000;
}
static int cleaned;
static void clean(int *p) { cleaned += *p; }
APART int leaves_block(int x) {
  {
    int y __attribute__((cleanup(clean))) = x;
    if (x) goto out;
  }
  asm goto(EITHER("jmp %l0", "b %l0") : : : : out);
  return -1;
out:
  return cleaned;
}
APART int loop(int n) { int s = 0; asm(EITHER("1: addl %1, %0; decl %1; jnz 1b", "1: add %w0, %w0, %w1\n\tsubs %w1, %w1, #1\n\tb.ne 1b") : "+r"(s), "+r"(n) : : "cc"); return s; }
static inline __attribute__((always_inline)) int magnitude(int n) {
  asm(EITHER("testl %0, %0; jns Ldone%=; negl %0; Ldone%=:", "tbz %w0, #31, Ldone%=\n\tneg %w0, %w0\nLdone%=:") : "+r"(n) : : "cc");
  return n;
}
APART wide register_variables(wide a) {
  register wide x asm(EITHER("r10", "x10")) = a, y asm(EITHER("r8", "x8")) = 3;
  wide r;
  asm(EITHER("leaq (%%r10,%%r8), %0", "add %0, x10, x8") : "=r"(r) : "r"(x), "r"(y));
  return r;
}
APART wide clobbers(wide a, wide b, double c) {
  wide t = a * b, u = b * b;
  double v = c * c;
#ifdef __x86_64__
  asm volatile(".irp r, ax, bx, cx, dx, si, di, 8, 9, 10, 11, 12, 13, 14, 15\n\txorq %%r\\r, %%r\\r\n.endr\n"
               ".irp r, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15\n\txorps %%xmm\\r, %%xmm\\r\n.endr"
               : : : "rax", "rbx", "rcx", "rdx", "rsi", "rdi", "r8", "r9", "r10", "r11", "r12", "r13", "r14", "r15", "xmm0", "xmm1", "xmm2",
                 "xmm3", "xmm4", "xmm5", "xmm6", "xmm7", "xmm8", "xmm9", "xmm10", "xmm11", "xmm12", "xmm13", "xmm14", "xmm15");
#else
  asm volatile(".irp r, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 30\n"
               "mov x\\r, xzr\n\tmovi v\\r\\().16b, #0\n.endr"
               : : : "x0", "x1", "x2", "x3", "x4", "x5", "x6", "x7", "x8", "x9", "x10", "x11", "x12", "x13", "x14", "x15", "x16", "x17",
                 "x19", "x20", "x21", "x22", "x23", "x24", "x25", "x26", "x27", "x28", "x30", "v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7",
                 "v8", "v9", "v10", "v11", "v12", "v13", "v14", "v15", "v16", "v17", "v19", "v20", "v21", "v22", "v23", "v24", "v25", "v26",
                 "v27", "v28", "v30");
#endif
  return t + u + a + b + (wide)(c + v);
}
APART wide keeps(wide a, double b) { return clobbers(a, a + 1, b) + a + (wide)b; }
APART void copy(void *to, const void *from, size_t n) {
#ifdef __x86_64__
  asm volatile("rep movsb" : "+D"(to), "+S"(from), "+c"(n) : : "memory");
#else
  asm volatile("1: ldrb w16, [%1], #1\n\tstrb w16, [%0], #1\n\tsubs %2, %2, #1\n\tb.ne 1b" : "+r"(to), "+r"(from), "+r"(n) : : "x16", "cc", "memory");
#endif
}
APART wide pinned_beside_early(int n, wide step) {
  wide sum, turns = 0;
  if (n <= 0) return 0;
  asm(EITHER("xorl %k0, %k0\n1: addq %3, %0; incq %2; decl %1; jnz 1b", "mov %0, #0\n1: add %0, %0, %3\n\tadd %2, %2, #1\n\tsubs %w1, %w1, #1\n\tb.ne 1b")
      : "=&r"(sum), EITHER("+c", "+r")(n), "+r"(turns) : "r"(step) : "cc");
  return sum + turns;
}
APART struct two swap(struct two p) { asm(EITHER("rolq $32, %0", "ror %0, %0, #32") : "+r"(p)); return p; }
APART unsigned __int128 carry(unsigned __int128 x) {
#ifdef __x86_64__
  asm("addq $1, %%rax; adcq $0, %%rdx" : "+A"(x));
#else
  uint64_t low = x, high = x >> 64;
  asm("adds %0, %0, #1\n\tadc %1, %1, xzr" : "+r"(low), "+r"(high) : : "cc");
  x = (unsigned __int128)high << 64 | low;
#endif
  return x;
}
APART signed char narrow(signed char c) { asm(EITHER("incb %0", "add %w0, %w0, #1") : "+r"(c)); return c; }
APART int alternatives(int x) { asm(EITHER("addl %1, %0", "add %w0, %w0, %w1") : "+r,r"(x) : "n,r"(x)); return x; }
APART int dialects(int x) { asm(EITHER("{addl $3, %0|add %0, 3}", "add %w0, %w0, #3") : "+r"(x)); return x; }
APART int intel(void) { int r; asm(EITHER(".intel_syntax noprefix\n\tmov eax, 9\n\tlea eax, [rax + rax * 2]\n.att_syntax", "mov %w0, #27") : EITHER("=a", "=r")(r)); return r; }
APART int by_name(void) {
  int r;
#ifdef __x86_64__
  asm("movl " NAME(eleven) "(%%rip), %0" : "=r"(r));
#elif defined __APPLE__
  asm("adrp %x0, _eleven@PAGE\n\tldr %w0, [%x0, _eleven@PAGEOFF]" : "=r"(r));
#else
  asm("adrp %x0, eleven\n\tldr %w0, [%x0, :lo12:eleven]" : "=r"(r));
#endif
  return r;
}
static inline __attribute__((always_inline)) int shift(int x, int n) { asm(EITHER("shll %1, %0", "lsl %w0, %w0, %1") : "+r"(x) : "i"(n)); return x; }
APART wide many(wide a, wide b, wide c, wide d) {
  wide r;
#define PLUS(n) EITHER("addq %" #n ", %0\n\t", "add %0, %0, %" #n "\n\t")
  asm(EITHER("movq %1, %0\n\t", "mov %0, %1\n\t") PLUS(2) PLUS(3) PLUS(4) PLUS(5) PLUS(6) PLUS(7) PLUS(8) PLUS(9) PLUS(10) PLUS(11) PLUS(12) PLUS(13)
      : "=&r"(r) : "r"(a), "r"(b), "r"(c), "r"(d), "r"(a + 1), "r"(b + 2), "r"(c + 3), "r"(d + 4), "r"(a + 5), "r"(b + 6), "r"(c + 7), "r"(d + 8), "r"(a + 9));
  return r;
}
APART int bit_field(struct bits *s) { asm(EITHER("incl %k0", "add %w0, %w0, #1") : "+r"(s->b)); return s->b; }
APART int side_effect(int *p) { int i = 0; asm(EITHER("movl %1, %0", "mov %w0, %w1") : "=r"(p[i++]) : "r"(41)); return p[0] + i; }
APART int cast_output(void) { int r; asm(EITHER("movl $4, %0", "mov %w0, #4") : "=r"(*(unsigned *)&r)); return r; }
APART int jumps_over(int x) { asm(EITHER("jmp 2f", "b 2f")); asm(EITHER("ud2", "brk #1")); asm("2:"); return x; }
APART uint32_t bits_of(float f) { uint32_t r; asm(EITHER("movl %1, %0", "mov %w0, %w1") : "=r"(r) : "r"(f)); return r; }
APART int constants(void) { enum { k = 12 }; int r; asm(EITHER("movl $%n1, %0; addl $%c1, %0; addl %1, %0", "mov %w0, #%n1\n\tadd %w0, %w0, #%c1\n\tadd %w0, %w0, %1") : "=r"(r) : "n"(k)); return r; }
APART int stack_pointer(void) { register char *s asm(EITHER("rsp", "sp")); char *t; asm(EITHER("movq %%rsp, %0", "mov %0, sp") : "=r"(t)); asm("" : "=r"(s)); return s == t; }
APART int never_reached(int x) { if (0) asm("no such instruction %0" : : "i"(x)); return x; }
APART int only_one_is_conditional(int x) { if (x) asm(EITHER("ud2", "brk #1")); asm(EITHER("jmp 3f", "b 3f")); asm("3:"); asm(EITHER("incl %0", "add %w0, %w0, #1") : "+r"(x)); return x; }
APART int swapped(int a, int b) { asm("" : "=r"(a), "=r"(b) : "0"(b), "1"(a)); asm volatile("" : : "r,m"(a) : "memory"); return a * 10 + b; }
#define ROTATE(x, n) asm(EITHER("rorl %1, %0", "ror %w0, %w0, %1") : "+r"(x) : "i"(n))
static inline __attribute__((always_inline)) unsigned by_way_of_macro(unsigned x, int n) { ROTATE(x, n); return x; }
APART int hidden(int x) { asm volatile("" : "+r"(x) : : "memory"); return x; }

asm(".text\n.p2align 2\n.globl " NAME(at_file_scope) "\n" NAME(at_file_scope) ":\n\t" EITHER("leaq (" FIRST "," SECOND "), %rax", "add x0, x0, x1") "\n\tret");
asm(".data\n.p2align 2\n" NAME(local_label) ": .long 77\n.text");
asm(".set twelve, 12\n.macro put r\n\t" EITHER("movl $twelve, \\r", "mov \\r, #twelve") "\n.endm");
asm(".globl " NAME(to_static) "\n" NAME(to_static) ": " EITHER("jmp ", "b ") NAME(only_for_asm));
wide at_file_scope(wide, wide);
int to_static(void), within(void);
extern int local_label;
extern const char inner_label[];
__attribute__((used)) static int only_for_asm(void) { return 31; }
APART int shared_macro(void) { int r; asm(EITHER("put %0", "put %w0") : "=r"(r)); return r; }
__attribute__((noinline)) void holder(void) {
  asm(EITHER("jmp", "b") " 9f\n.globl " NAME(within) "\n" NAME(within) ": " EITHER("movl $99, %eax", "mov w0, #99") "\n\tret\n" NAME(inner_label) ": .long 42\n9:");
}
static void below(void);
__attribute__((naked, noinline)) static void calls_from_naked(void) {
  asm(EITHER("subq $40, %rsp", "stp x29, x30, [sp, #-16]!")); below(); asm(EITHER("addq $40, %rsp", "ldp x29, x30, [sp], #16") "\n\tret");
}
static void below(void) { puts("below"); }
__attribute__((naked, noinline)) static wide naked(wide a) { asm(EITHER("leaq 1(" FIRST "," FIRST "), %rax", "add x0, x0, x0\n\tadd x0, x0, #1") "\n\tret"); }
static int odd(void) asm("odd.name");
__attribute__((noinline)) static int odd(void) { return 8; }

APART wide bits_stay(float f, uint64_t u) {
  uint32_t of_float; double of_integer; struct { int a, b; } s; char bytes[4] = { 1, 2, 3, 4 };
  asm("" : "=r"(of_float) : "0"(f));
  asm("" : "=r"(of_integer) : "0"(u));
  asm("" : "=r"(s) : "0"(u));
  asm("" : "+r"(bytes));
  return of_float + of_integer + s.b + bytes[3];
}
APART int literals_as_outputs(int n) { asm("" : "+r"((int){ n++ }), "=m"((char[8]){ 0 }), "+r"((struct { wide a; }){ 1 }.a)); return n; }

static long long in_memory[3] = { 1, 20, 300 };
APART long long reads_variable_again(void) {
  long long sum, turns = 2;
#ifdef __x86_64__
  asm("movq 8+%2, %0\n1:\taddq %2, %0\n\taddq %H2, %0\n\tdecq %1\n\tjnz 1b" : "=&r"(sum), "+r"(turns) : "m"(in_memory[1]), "r"(in_memory) : "memory");
#else
  asm("mov %0, #900\n1:\tldr x9, %2\n\tadd %0, %0, x9\n\tsubs %1, %1, #1\n\tb.ne 1b" : "=&r"(sum), "+r"(turns) : "m"(in_memory[1]) : "x9", "cc");
#endif
  return sum;
}

int main(void) {
  calls_from_naked();
  wide word = 4;
  struct bits s = { 1, 5 };
  for (int i = 0; i < 30; i++) {
    uint64_t high, low = two_results(~0ull, 5, &high);
    int v[2] = { 3, 3 }, first = exchange(&word, 4, 9), second = exchange(&word, 4, 9);
    char text[8] = { 0 };
    copy(text, "hello", 5);
    struct two p = swap((struct two){ 1, 2 });
    unsigned __int128 w = carry(~0ull);
    int field = bit_field(&s), left = leaves_block(i & 1);
    wide all[] = {
      add(2, 3), in_and_out(1), tied(6, 7), low, high, memory(v), local(4), globals(), immediates(1), named(9, 2), modifiers(0x1204),
      add_doubles(1.5, 2) * 2, root(16), on_the_stack_of_x87(1, 3), is_less(1, 2), is_less(2, 1), first, second, word,
      sign(5), sign(0), sign(-5), next(1), next(INT32_MAX), left, loop(4), magnitude(-3), magnitude(4), register_variables(4), keeps(2, 3),
      p.a, p.b, w >> 64, w, narrow(127), alternatives(4), dialects(1), intel(), by_name(), shift(1, 3), shift(3, 1), many(1, 2, 3, 4), pinned_beside_early(6, 7),
      field, side_effect(v), cast_output(), jumps_over(3), bits_of(1), constants(), stack_pointer(), never_reached(2), hidden(6),
      only_one_is_conditional(0), swapped(1, 2), by_way_of_macro(8, 2),
      at_file_scope(3, 4), local_label, to_static(), shared_macro(), within(), inner_label[0], naked(3), odd(),
      add_fifteen(1), by_macro(), calls_c(4), counts_to_ten(), included(), chooses(0), chooses(2),
      table[0], table[1] == (wide)message, table[2], table[3], bits_stay(1.5f, 0x4010000000000000), literals_as_outputs(3),
    };
    if (i % 29) continue;
    for (size_t j = 0; j < sizeof all / sizeof *all; j++) printf("%lld%c", all[j], j % 10 == 9 ? '\n' : ' ');
    printf("%s %s\n", text, message);
  }
  printf("%lld\n", reads_variable_again());
}
