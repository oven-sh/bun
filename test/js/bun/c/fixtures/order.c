// C leaves the order of evaluation open. GCC and Clang agree on most of it.
#include <stdio.h>
#define APART __attribute__((noinline))
#define WITHIN static inline __attribute__((always_inline))
struct pair { long long a, b; };
struct large { long long a[9]; };
struct state { int n, *p, (*fn)(int), bits : 7; struct pair *q; } t, *tp = &t;
typedef int four __attribute__((vector_size(16)));
int g, i, *p, *lp, A[8], Z[8], calls;
long long lg; signed char cg; double dg; long double ld; volatile int v; _Atomic int at;
struct pair ps[4], pz[4], sp; struct large hs[4], sh;
APART int one(int x) { return x + 100; }
APART int two(int x) { return x + 200; }
#define CHANGE(k) (calls = calls * 10 + k, g += 10, i = (i + 1) & 3, p = p == A ? Z : A, lg += 10, cg += 10, dg += 10, ld += 10, v += 10, at += 10, \
  t.n += 10, t.p = p, t.bits += 3, t.q = t.q == ps ? pz : ps, t.fn = two, sp.a += 10, sh.a[8] += 10, A[1] += 10, *lp += 10)
APART int f(void) { CHANGE(1); return 3; }
APART int h(void) { CHANGE(2); return 1; }
APART long long fl(void) { CHANGE(3); return 3; }
APART double fd(void) { CHANGE(4); return 3; }
WITHIN int ai(void) { CHANGE(5); return 3; }
WITHIN int ae(void) { return CHANGE(6), 3; }
WITHIN int ag(void) { return g; }
WITHIN int id(int x) { return x; }
APART int w1(int x) { CHANGE(7); return x; }
WITHIN int aw(int x) { CHANGE(8); return x; }
APART int *fp(void) { CHANGE(9); return &Z[5]; }
WITHIN int *ap(void) { CHANGE(1); return &Z[6]; }
APART struct state *ft(void) { CHANGE(2); return &t; }
APART struct pair mp(void) { CHANGE(3); return (struct pair){7, 8}; }
APART struct large mh(void) { CHANGE(4); return (struct large){{[8] = 7}}; }
APART int (*ff(void))(int) { CHANGE(5); return one; }
APART long long t2(long long a, long long b) { return a * 1000 + b; }
WITHIN long long a2(long long a, long long b) { return b + a * 1000; }
APART long long tp2(struct pair a, long long b) { return a.a * 1000 + b; }
WITHIN long long ap2(struct pair a, long long b) { return a.a * 1000 + b; }
APART long long th2(struct large a, long long b) { return a.a[8] * 1000 + b; }
APART void reset(int *l) {
  g = lg = cg = dg = ld = v = at = *l = 5, i = 1, p = A, lp = l, calls = 0;
  t = (struct state){5, A, one, 5, ps}, sp.a = sh.a[8] = 5;
  for (int k = 0; k < 8; k++) A[k] = k + 20, Z[k] = k + 40;
  for (int k = 0; k < 4; k++) ps[k].a = pz[k].a = hs[k].a[8] = k;
}
APART unsigned state(void) {
  unsigned s = g + i * 3 + lg * 5 + cg * 7 + dg * 11 + ld * 13 + v * 17 + at * 19 + t.n * 23 + t.bits * 29 + (p == A);
  for (int k = 0; k < 8; k++) s = s * 31 + A[k] * 3 + Z[k] + ps[k & 3].a * 5 + pz[k & 3].a * 7 + hs[k & 3].a[8] * 11;
  return s % 997;
}
#ifdef __linux__
#define GCC_OR_CLANG(a, b) a
#else
#define GCC_OR_CLANG(a, b) b
#endif
#if defined __APPLE__ || (defined __linux__ && defined __aarch64__)
#define LATE_OR_EARLY(a, b) b
#else
#define LATE_OR_EARLY(a, b) a
#endif

// The value, the order of the calls, what has become of the variables, and the expression.
// The left operand comes first.
#define BINARY(X) \
  X(0, 2, 1, 617, g - f()) \
  X(1, 40, 1, 617, g << f()) \
  X(2, 8, 3, 617, g + fl()) \
  X(3, 8, 1, 617, cg + f()) \
  X(4, 24, 1, 617, p[1] + f()) \
  X(5, 15, 5, 617, t.n * ai()) \
  X(6, 2, 6, 617, tp->n - ae()) \
  X(7, 8, 1, 617, t.bits + f()) \
  X(8, 2, 1, 617, v - f()) \
  X(9, 2, 1, 617, at - f()) \
  X(10, 2, 1, 617, l - f()) \
  X(11, 2, 1, 475, g++ - f()) \
  X(12, 18, 5, 475, ++g * ai()) \
  X(13, 5, 1, 108, (g = 2) + f()) \
  X(14, 2, 4, 617, dg - fd()) \
  X(15, 2, 1, 617, ld - f()) \
  X(16, 1, 42, 478, fd() < h() + 9) \
  X(17, 2, 12, 478, f() - h()) \
  X(18, 0, 56, 478, ai() - ae()) \
  X(19, 8, 1, 617, ag() + f()) \
  X(20, 18, 1, 617, f() + ag()) \
  X(21, 15, 6, 617, id(g) * ae()) \
  X(22, 2, 1, 617, g - (c ? f() : h())) \
  X(23, 4, 1, 617, g - (c && f())) \
  X(24, -2, 3, 617, g - mp().a) \
  X(25, 23, 1, 617, p[f()]) \
  X(26, 23, 5, 617, t.p[ai()]) \
  X(27, 23, 1, 617, *(p + f())) \
  X(28, 44, 92, 478, fp()[-h()]) \
  X(29, 18, 1, 617, A[i] - f()) \
  X(30, 5, 1, 617, ((four){g, f(), 0, 0})[0]) \
  X(31, 5, 5, 617, ((four){g, ai(), 0, 0})[0])
// What is assigned comes first, but for structures.
#define ASSIGN(X) \
  X(32, 43, 1, 176, *p += f()) \
  X(33, 120, 5, 523, *p *= ai()) \
  X(34, 328, 1, 918, p[1] <<= f()) \
  X(35, 19, 6, 944, A[i] -= ae()) \
  X(36, 4, 1, 336, t.p[2] = f() + 1) \
  X(37, 3, 3, 706, *p = fl()) \
  X(38, -3, 1, 351, A[i] = -f()) \
  X(39, 3, 1, 167, tp->bits = f()) \
  X(40, 11, 5, 108, tp->bits += ai()) \
  X(41, 43, 1, 176, *p++ += f()) \
  X(42, 66, 1, 380, A[i++] *= f()) \
  X(43, 46, 29, 442, *fp() += h()) \
  X(44, 43, 51, 385, *ap() -= ai()) \
  X(45, 6, 9, 27, *fp() = g + 1) \
  X(46, 75, 12, 637, ft()->n *= f()) \
  X(47, 4, 1, 237, *(c ? p : Z) = f() + 1) \
  X(48, 25, 5, 290, A[c ? i : 0] += ai()) \
  X(49, 3, 12, 551, A[h()] = (c ? f() : h())) \
  X(50, 7, 3, 816, t.q->a = mp().a) \
  X(51, 3, 91, 142, *ap() = ({ CHANGE(9); 3; })) \
  X(52, 18, 1, 700, v += f()) \
  X(53, 45, 5, 326, v *= ai()) \
  X(54, 18, 1, 565, ld += f()) \
  X(55, 45, 3, 326, dg *= fl()) \
  X(56, 18, 1, 160, g += f()) \
  X(57, 45, 5, 617, l *= ai()) \
  X(58, 12, 1, 887, cg -= f()) \
  X(59, 7, 3, 859, (ps[i] = mp()).a) \
  X(60, 7, 3, 354, (*t.q = mp()).a) \
  X(61, 7, 4, 109, (hs[i] = mh()).a[8]) \
  X(62, 3, 1, 355, (ps[i] = (struct pair){f(), 1}).a) \
  X(63, 7, 3, 859, (ps[i] = c ? mp() : sp).a) \
  X(64, 7, 4, 109, (hs[i] = c ? mh() : sh).a[8]) \
  X(65, 5, 9, 63, *fp() = id(g)) \
  X(66, 1, 2, 912, A[i] = id(h()))
// The function comes first, and structures are read last.
#define CALL(X) \
  X(67, 103, 1, 617, t.fn(f())) \
  X(68, 103, 5, 617, tp->fn(ai())) \
  X(69, 103, 6, 617, (*t.fn)(ae())) \
  X(70, 101, 52, 478, ff()(h())) \
  X(71, 203, 21, 478, ft()->fn(f())) \
  X(72, 103, 1, 617, (c ? t.fn : two)(f())) \
  X(73, 103, 1, 617, t.fn(c ? f() : h())) \
  X(74, 15003, 1, 617, tp2(sp, f())) \
  X(75, 15003, 1, 617, ap2(sp, f())) \
  X(76, 15003, 1, 617, th2(sh, f())) \
  X(77, 15003, 5, 617, th2(sh, ai())) \
  X(78, 15003, 6, 617, tp2(sp, ae()))
// Initializers go by the place. What is overridden is not evaluated.
#define INIT(X) \
  X(79, 15, 1, 617, ({ struct pair x = {.b = g, .a = f()}; x.b; })) \
  X(80, 5, 1, 617, ({ struct pair x = {.b = f(), .a = g}; x.a; })) \
  X(81, 1, 21, 478, ({ int x[3] = {[2] = f(), [0] = h()}; x[0]; })) \
  X(82, 3, 0, 472, ({ int x[4] = {[1] = f(), [1] = 3}; x[1]; })) \
  X(83, 15, 2, 617, ((struct pair){.a = f(), .b = g, .a = h()}).b) \
  X(84, 503, 51, 478, ({ struct { struct pair p, q; } x = {.q = {f(), 1}, .p = {.b = ai(), .a = g}}; x.p.a * 100 + x.q.a; })) \
  X(85, 100, 2, 617, ({ struct { struct pair p, q; } x = {.q = {f(), 1}, .p = {2}, .q = {.b = h()}}; x.q.b * 100 + x.q.a; })) \
  X(86, 1, 2, 617, ({ union { int i; long long l; } x = {.l = f(), .i = h()}; x.i; })) \
  X(87, 15, 61, 478, ({ struct { int a : 9, b : 9, c : 9; } x = {.c = f(), .a = ae(), .b = g}; x.b; })) \
  X(88, 9805, 1, 617, ({ struct { char s[4]; int n, m; } x = {.m = f(), .n = g, .s = "ab"}; x.s[1] * 100 + x.n; })) \
  X(89, 50607, 0, 981, ({ int x[] = {[2] = g++, g++, [0] = g++}; x[0] * 10000 + x[2] * 100 + x[3]; })) \
  X(90, 5, 31, 478, ({ int x[2][2] = {[1] = {c ? f() : h(), 1}, [0][1] = mp().a, [0][0] = g}; x[0][0]; }))
// GCC puts variables last, and finds the target ahead of the last step of what is assigned.
#define GCC(X) \
  X(91, GCC_OR_CLANG(18, 8), 1, 617, g + f()) \
  X(92, GCC_OR_CLANG(45, 15), 5, 617, g * ai()) \
  X(93, GCC_OR_CLANG(3, 1), 6, 617, v & ae()) \
  X(94, GCC_OR_CLANG(18, 8), 1, 617, l + f()) \
  X(95, GCC_OR_CLANG(18, 8), 4, 617, dg + fd()) \
  X(96, GCC_OR_CLANG(0, 1), 1, 617, g < f() + 7) \
  X(97, 3, 1, GCC_OR_CLANG(572, 706), *p = f()) \
  X(98, 3, 5, GCC_OR_CLANG(984, 694), A[i] = ai()) \
  X(99, 3, 1, GCC_OR_CLANG(527, 237), A[i++] = f()) \
  X(100, GCC_OR_CLANG(15, 5), 9, GCC_OR_CLANG(700, 63), *fp() = g) \
  X(101, GCC_OR_CLANG(31, 21), 9, GCC_OR_CLANG(124, 484), *fp() = p[1]) \
  X(102, GCC_OR_CLANG(60, 50), 9, GCC_OR_CLANG(77, 437), *fp() += g) \
  X(103, 3, GCC_OR_CLANG(21, 12), 170, ft()->n = f()) \
  X(104, 5, 7, GCC_OR_CLANG(239, 71), p[1] = w1(g)) \
  X(105, 1, 27, GCC_OR_CLANG(86, 299), p[1] = w1(h())) \
  X(106, 1, 28, GCC_OR_CLANG(86, 299), p[1] = aw(h())) \
  X(107, 5, GCC_OR_CLANG(97, 79), 921, *fp() = w1(g)) \
  X(108, 105, 0, 399, A[i] = t.fn(g)) \
  X(109, 101, 52, 654, A[i] = ff()(h())) \
  X(110, 3, GCC_OR_CLANG(12, 21), 216, (ps[h()] = ps[f()]).a) \
  X(111, 15, 1, GCC_OR_CLANG(966, 808), (ps[i] = (f(), sp)).a)
// From left to right, which is not what GCC does on x64 and Clang on Windows.
#define LEFT(X) \
  X(112, 3001, 12, 478, t2(f(), h())) \
  X(113, 3001, 12, 478, a2(f(), h())) \
  X(114, 3003, 56, 478, a2(ai(), ae())) \
  X(115, 5003, 1, 475, t2(g++, f())) \
  X(116, 5003, 1, 617, a2(v, f())) \
  X(117, 5003, 1, 617, t2(ag(), f())) \
  X(118, 5003, 1, 617, a2(ag(), f())) \
  X(119, 3015, 1, 617, t2(f(), g)) \
  X(120, 3015, 1, 617, a2(f(), g)) \
  X(121, 1003, 1, 617, tp2(ps[i], f())) \
  X(122, 1003, 1, 617, ap2(ps[i], f())) \
  X(123, 1003, 1, 617, th2(hs[i], f())) \
  X(124, 3, 12, 478, __builtin_expect(f(), h())) \
  X(125, 0, 1, 617, __builtin_expect(g > 5 && i, f()))
// Where the others begin with the last argument, what merely reads waits.
#define READ(X) \
  X(126, LATE_OR_EARLY(15003, 5003), 1, 617, t2(g, f())) \
  X(127, LATE_OR_EARLY(15003, 5003), 1, 617, a2(g, f())) \
  X(128, LATE_OR_EARLY(41003, 21003), 5, 617, t2(p[1], ai())) \
  X(129, LATE_OR_EARLY(15003, 5003), 6, 617, a2(t.n, ae())) \
  X(130, LATE_OR_EARLY(15003, 5003), 1, 617, t2(l, f())) \
  X(131, LATE_OR_EARLY(16003, 6003), 1, 617, a2(g + 1, c ? f() : h()))
#define ALL(X) BINARY(X) ASSIGN(X) CALL(X) INIT(X) GCC(X) LEFT(X) READ(X)

#define DEFINE(n, value, order, after, ...) APART long long e##n(int c) { int l; reset(&l); return __VA_ARGS__; }
ALL(DEFINE)
#define ROW(n, value, order, after, ...) {e##n, value, order, after, #__VA_ARGS__},
static const struct { long long (*run)(int); int value, order, after; const char *text; } all[] = {ALL(ROW)};
int main(int c, char **argv) {
  int count = sizeof all / sizeof *all;
  for (int k = 0; k < count; k++)
    for (int turn = 0; turn < 40; turn++) {
      long long value = all[k].run(c);
      if (value == all[k].value && calls == all[k].order && state() == all[k].after) continue;
      printf("%s: %lld %d %u\n", all[k].text, value, calls, state());
      break;
    }
  printf("%d\n", count);
}
