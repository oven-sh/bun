// Where frames begin and end, loops with several entries, and variables that are set on some ways only.
#include "repeat.h"
#include <setjmp.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
typedef uint8_t u8; typedef uint16_t u16; typedef uint32_t u32;

static u64 notes, table[16] = { 3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3 };
NOINLINE static u64 note(u64 x) { return (notes = notes * 5 + x) >> 3; }
// Leaves nothing of use in the registers and below the stack pointer.
NOINLINE static u64 spoil(u64 a, u64 b, u64 c, u64 d, u64 e, u64 f) { volatile u64 room[32]; for (int i = 0; i < 32; i++) room[i] = ~a; return a ^ b ^ c ^ d ^ e ^ f; }
#define SPOIL spoil(-1, -2, -3, -4, -5, -6)

#define TOO_MUCH_TO_COPY SPOIL, SPOIL, SPOIL;
NOINLINE static u64 unset_index(int c, int x) { int i; if (c) i = note(x) & 15; TOO_MUCH_TO_COPY return note(c ? table[i] : 0); }
NOINLINE static u64 unset_index_in_loop(int c, int n) { u32 i; u64 s = 0; if (c) i = note(n) & 7; for (int j = 0; j < (n & 3); j++) { s += SPOIL; if (c) s += table[i]; } return s; }
NOINLINE static u64 unset_checked_index(int c, int n) { long long i; if (c && n + 1u < 16) i = n + 1; else note(n); TOO_MUCH_TO_COPY return note(c && n + 1u < 16 ? table[i] : 1); }
NOINLINE static u64 unset_truth(int c, int x) { int q; if (!c) q = note(x) & 1; TOO_MUCH_TO_COPY return c ? 1 : q; }
NOINLINE static u64 set_alike(int c, int n) {
  int up, down, s = 0;
  if (c) note(1); else if (n > 0) up = n - 1; else down = n - 1;
  TOO_MUCH_TO_COPY
  if (!c && n > 0) s += up;
  TOO_MUCH_TO_COPY
  if (!c && n <= 0) s += down > -3 ? 10 : 20;
  return s;
}
NOINLINE static u64 set_behind_first_turn(int c, int n) { int last, s = c; for (int i = 0; i < (n & 3); i++) { s += i ? table[last] : 0; last = note(i) & 15; } return s; }
NOINLINE static u64 among_large_numbers(u64 (*f)(int, int), int c, int n) {
  u64 a = ~note(1), b = ~note(2), d = ~note(3), e = ~note(4), g = ~note(5), h = ~note(6), i = ~note(7), j = ~note(8), k = ~note(9), l = ~note(10), r = f(c, n);
  return r + (a ^ b * 3 ^ d * 5 ^ e * 7 ^ g * 9 ^ h * 11 ^ i * 13 ^ j * 15 ^ k * 17 ^ l * 19);
}
static u64 unset(void) {
  static u64 (*const all[])(int, int) = { unset_index, unset_index_in_loop, unset_checked_index, unset_truth, set_alike, set_behind_first_turn };
  u64 h = notes = 0;
  for (unsigned i = 0; i < sizeof all / sizeof *all; i++)
    for (int n = -4; n < 20; n += 3) h = mix(h, among_large_numbers(all[i], n & 1, n)), h = mix(h, among_large_numbers(all[i], n & 2, n * 0x1000001));
  return h;
}

NOINLINE static u64 into_the_middle(u64 a, int n, int at) {
  u64 s = 0; int i = 0;
  if (at == 1) goto second;
  if (at == 2) { s = a; goto third; }
  for (; i < n; i++) { s += a; second: s ^= s << 3; if (s & 8) continue; third: s += note(i); }
  return s;
}
NOINLINE static u64 into_inner_loop(u64 a, int n, int at) {
  u64 s = a; int i = 0, j = at;
  switch (at) { case 1: goto inner; case 2: goto behind; case 3: i = 2; goto inner; }
  for (; i < n; i++) { for (j = 0; j < i; j++) { s = s * 3 + j; inner: s ^= i; } behind: s += j; }
  return s;
}
NOINLINE static u64 two_that_jump_into_each_other(u64 a, int fuel) {
  u64 s = 1;
  if (a & 1) goto b;
  for (;;) { s += a; if (fuel-- <= 0) return s; if (s & 2) goto b; a: s *= 3; }
  for (;;) { s ^= a; b: if (fuel-- <= 0) return ~s; if (s & 4) goto a; s += 5; }
}
NOINLINE static u64 entry_is_a_turn(u32 *out, int at, int fuel) {
  if (at) goto test;
add: for (u32 j = 0; j < 8; j++) out[j] += j + 1;
test: if (fuel-- > 0) { if (fuel & 1) goto test; goto add; }
  return out[0] + out[7];
}
NOINLINE static int counts_differ(int n, int k, int fuel) {
  int s = 0;
  if (k == 0) goto z;
  if (k < 3) { if (n-- > 0) goto x; goto y; }
  goto w;
x: if (n > 0 && fuel-- > 0) { n--; s++; goto x; }
y: if (n < 0) s += 100;
z: s += 7;
w: if (fuel-- > 0) { if (s & 1) goto x; if (s & 2) goto y; goto z; }
  return s * 16 + (n & 15);
}
NOINLINE static int choice_ahead_of_loop(int a, int b, int c) { if (c) a += 2; else b -= 1; while (a < b && a * a < 200) a += 1 + (b & 1); return a * 100 + b; }
NOINLINE static u64 runs(const u8 *p, int n, int left, u8 c) {
  u64 h = 0;
  for (;;) {
    if (left > 0) { while (left != 1) h = h * 3 + c, left--; one: h = h * 3 + c; }
    if (n-- == 0) return h;
    c = *p++;
    if (c & 1) goto one;
    left = c & 7;
  }
}
static u64 entries(void) {
  static const u8 bytes[] = { 1, 2, 7, 4, 9, 11, 0, 6 };
  u64 h = notes = 0;
  for (int i = 0; i < 8; i++) {
    u32 out[8] = { 0 };
    h = mix(h, into_the_middle(i + 7, i, i % 3)), h = mix(h, into_inner_loop(i, 5, i % 4)), h = mix(h, two_that_jump_into_each_other(i, 9));
    h = mix(h, entry_is_a_turn(out, i & 1, i)), h = mix(h, counts_differ(i - 2, i % 4, 6)), h = mix(h, choice_ahead_of_loop(i, 20 - i, i & 1)), h = mix(h, runs(bytes, i, i % 3, i));
  }
  return h;
}

struct node { struct node *next, *other; int value; };
typedef struct { u64 a, b; } two;
NOINLINE static u64 sum_to(u64 n) { return n ? n + sum_to(n - 1) : 0; }
NOINLINE static u32 product_to(u32 n) { return n < 2 ? 1 : product_to(n - 1) * n; }
NOINLINE static int difference(int n) { return n ? difference(n - 1) - n : 50; }
NOINLINE static int taken_from(int n) { return n ? n - taken_from(n - 1) : 50; }
NOINLINE static u64 shifted(int n) { return n ? shifted(n - 1) << 1 : 3; }
NOINLINE static u64 sum_or_product(int n) { return n < 1 ? 2 : n & 1 ? n + sum_or_product(n - 1) : n * sum_or_product(n - 1); }
NOINLINE static short narrow_sum(short n) { return n ? 9000 + narrow_sum(n - 1) : 1; }
NOINLINE static int swaps(int a, int b, int n) { return n ? swaps(b, a + 1, n - 1) : a * 100 + b; }
NOINLINE static int falls_off(int n, int *p) { if (n > 5) return n + falls_off(n - 1, p); if (n == 5) return 2; *p = n; }
NOINLINE static int nodes(const struct node *it) { return it ? 1 + nodes(it->other) + nodes(it->next) : 0; }
NOINLINE static int values(const struct node *it) { return it ? values(it->next) + it->value : 0; }
NOINLINE static int changes_values(struct node *it) { if (!it) return 0; if (it->next) it->next->value++; it->value += 2; return changes_values(it->next) + it->value; }
NOINLINE static int clears_ahead(struct node *it, struct node *first) { if (!it) return first->value = 0; return clears_ahead(it->next, first) + first->value + 1; }
NOINLINE static void visits(const struct node *it) { if (it) { note(it->value); visits(it->other); visits(it->next); } }
NOINLINE static int always_zero(int n) { if (n) { note(n); always_zero(n - 1); } return 0; }
NOINLINE static int lends(int n, int *p) { int own = n + *p; return n ? lends(n - 1, &own) : own; }
NOINLINE static int chains(int n, struct node *to) { struct node own = { to, 0, n }; return n ? chains(n - 1, &own) : values(&own); }
NOINLINE static int own_array(int n, int k) { int a[4] = { n, k }; a[k & 3] += 3; return n ? own_array(n - 1, a[n & 3]) : a[1]; }
NOINLINE static two two_results(u64 a, u64 b) { return (two){ a + b, a * b }; }
NOINLINE static two hands_on_two(u64 a, int n) { if (n > 2) return hands_on_two(a + n, n - 1); if (n) return two_results(a, n); return (two){ a, 0 }; }
NOINLINE static two swaps_two(u64 a) { two it = two_results(a, 3); return (two){ it.b, it.a }; }
NOINLINE static char *copies(char *to, const char *from, size_t n) { memcpy(to, from, n); return to; }
NOINLINE static char *advanced(char *p) { note(*p); return p + 1; }
NOINLINE static char *stays(char *p) { advanced(p); return p; }
static void *place_of_call(void) { return __builtin_return_address(0); }
NOINLINE static int asks_for_place(int n) { volatile char *room = alloca(n + 1); *room = 1; return place_of_call() == __builtin_return_address(0); }
typedef struct { const u64 *at; u64 count; } found;
NOINLINE static found looks_behind(int n) { if (!n) return (found){ table, 0 }; found it = looks_behind(n - 1); return (found){ it.at + 1, *it.at + it.count }; }
NOINLINE static int *remembered(int *p) { static int *last; int *old = last; last = p; return old; }
NOINLINE static int reads_remembered(void) { return *remembered(0); }
NOINLINE static int lets_escape(int n) { int own = n * 2; remembered(&own); return reads_remembered(); }
NOINLINE static u64 by_way_of_join(u64 x) { u64 r; if (x & 1) r = note(x); else if (x & 2) r = sum_to(x); else r = 9; return r; }
static u64 recursion(void) {
  struct node n[5] = { { n + 1, n + 3, 1 }, { n + 2, 0, 2 }, { 0, n + 4, 3 }, { 0, 0, 4 }, { 0, 0, 5 } };
  char room[8] = ""; int p = 0; u64 h = notes = 0;
  for (int i = 0; i < 9; i += 2) {
    h = mix(h, sum_to(i)), h = mix(h, product_to(i + 9)), h = mix(h, difference(i)), h = mix(h, taken_from(i)), h = mix(h, shifted(i * 9)), h = mix(h, sum_or_product(i));
    h = mix(h, narrow_sum(i)), h = mix(h, swaps(1, 2, i)), h = mix(h, falls_off(i + 5, &p)), falls_off(i / 2, &p), h = mix(h, p), h = mix(h, always_zero(i));
    h = mix(h, lends(i, &p)), h = mix(h, chains(i, 0)), h = mix(h, own_array(i, i + 1)), h = mix(h, lets_escape(i)), h = mix(h, by_way_of_join(i / 2));
    two a = hands_on_two(i, i), b = swaps_two(i);
    h = mix(h, a.a * 3 + a.b), h = mix(h, b.a * 3 + b.b), h = mix(h, copies(room, "abcdefgh", i)[i / 2]);
    h = mix(h, stays(room) - room), h = mix(h, asks_for_place(i)), h = mix(h, looks_behind(i).count);
  }
  h = mix(h, nodes(n)), h = mix(h, values(n)), h = mix(h, changes_values(n)), h = mix(h, clears_ahead(n, n)), visits(n);
  return mix(h, notes);
}

static jmp_buf back;
NOINLINE static _Noreturn void give_up(int why) { longjmp(back, why); }
NOINLINE static _Noreturn void give_up_over(const int *why) { SPOIL; longjmp(back, *why); }
NOINLINE static void fill(u64 *p, int n, u64 x) { for (int i = 0; i < n; i++) p[i] = x + i; }
NOINLINE static u64 soon_done(u64 a, u64 b) { if (a < 3) return a + b; u64 x = note(a), y = note(b); return x * a + y * b; }
NOINLINE static u64 meets_again(u64 a, u64 b) { if (a & 1) a = note(a) + b + note(b); b += a * 3; if (b & 2) b = note(b) ^ a; return a + b; }
NOINLINE static u64 kept_in_between(u64 a, u64 b) { u64 room[3]; if (a & 1) fill(room, 3, a); b *= 5; if (b & 2) b += SPOIL; if (a & 1) b += room[b % 3]; return b; }
NOINLINE static u64 one_scope_behind_another(u64 a) {
  if (a & 1) { u64 x[4]; fill(x, 4, a); a += x[a & 3]; }
  a *= 3;
  if (a & 2) { u64 y[2]; fill(y, 2, a); a += y[1]; }
  return a;
}
NOINLINE static u64 tries_again(u64 *room, u64 want) { again: if (*room >= want) return *room -= want; *room += note(want) % 3 + 1; goto again; }
NOINLINE static u64 calls_now_and_then(const u8 *p, int n) { u64 s = 0; for (int i = 0; i < n; i++) s += p[i] == 7 ? note(s) : p[i]; return s; }
NOINLINE static u64 fails_at_once(u64 a) { if (a > 5) give_up(a); return a + 1; }
NOINLINE static u64 fails_with_variable(u64 a) { if (a > 5) { int why = a * 2; give_up_over(&why); } return a + 2; }
NOINLINE static u64 saves_more_here(u64 a, u64 b, u64 c, u64 d) {
  if (a == 0) return note(b) + c;
  if (a == 1) { u64 x = note(b), y = note(c), z = note(d); return x + y * b + z * c + note(x) * d; }
  return a + d;
}
NOINLINE static double keeps_numbers(double x, double y, int c) { if (c) { double z = note(c) & 7; x = x * z + y * (note(1) & 7); } return x - y; }
NOINLINE static u64 reads_late_arguments(u64 a, u64 b, u64 c, u64 d, u64 e, u64 f, u64 g, u64 h, u64 i, u64 j) { if (a) return i + j; a = note(i); return a + note(j) + i * h + g; }
NOINLINE static u64 reads_stack_pointer(u64 a) {
#ifdef __aarch64__
  register char *top __asm__("sp");
#else
  register char *top __asm__("rsp");
#endif
  char *from = top;
  if (a < 4) return a;
  u64 room[4]; fill(room, 4, a);
  return room[a & 3] + (from <= (char *)room);
}
static u64 frames(void) {
  static const u8 bytes[] = { 1, 7, 3, 7, 7, 9 };
  volatile u64 h = notes = 0; u64 room = 2;
  for (volatile int i = 0; i < 8; i++) {
    h = mix(h, soon_done(i, 4)), h = mix(h, meets_again(i, i / 2)), h = mix(h, kept_in_between(i, i / 2)), h = mix(h, one_scope_behind_another(i));
    h = mix(h, calls_now_and_then(bytes, i % 7)), h = mix(h, saves_more_here(i % 3, i, 5, 6)), h = mix(h, (long long)(keeps_numbers(i, 2.5, i & 1) * 4));
    h = mix(h, reads_late_arguments(i & 1, 1, 2, 3, 4, 5, 6, 7, i, 9)), h = mix(h, reads_stack_pointer(i));
    switch (setjmp(back)) { case 0: h = mix(h, fails_at_once(i)); break; case 6: h = mix(h, 60); break; default: h = mix(h, 70); }
    switch (setjmp(back)) { case 0: h = mix(h, fails_with_variable(i)); break; case 12: h = mix(h, 120); break; default: h = mix(h, 140); }
  }
  for (int i = 0; i < 8; i++) h = mix(h, tries_again(&room, i));
  return h;
}

typedef struct { u64 a; u8 b; u16 c; float d; double e; } mixed;
typedef struct __attribute__((packed)) { u8 a; u32 b; u16 c; } packed;
#define AHEAD u64 p0, u64 p1, u64 p2, u64 p3, u64 p4, u64 p5, u64 p6, u64 p7
NOINLINE static u64 takes(AHEAD, mixed x, u8 y, packed z, two w) { x.a++, z.b++; return p0 + p7 + x.a + x.b * 3 + x.c * 5 + x.d * 8 + x.e * 16 + y + z.a + z.b * 7 + z.c + w.a * 9 + w.b; }
static inline u64 takes_part(AHEAD, mixed x, packed z) { return ((u8 *)&x)[1] + x.c + z.b + ((u8 *)&z)[2] + p3; }
NOINLINE static u64 hands_on(AHEAD, mixed x, packed z) { z.a = 3; return takes(p0, p1, p2, p3, p4, p5, p6, p7, x, 1, z, (two){ x.a, 2 }) + x.a; }
NOINLINE static u64 points(AHEAD, struct node x) { x.next->value++; return x.value; }
NOINLINE static u64 passes(u64 a) {
  mixed x = { a * 257, a, a + 1, 1.5f, 0.25 }; packed z = { a, a * 65537, 9 }; struct node own = { 0, 0, 5 };
  u64 s = takes(1, 2, 3, 4, 5, 6, 7, 8, x, a, z, (two){ a, 1 }) + takes_part(1, 2, 3, 4, 5, 6, 7, 8, x, z) + hands_on(a, 2, 3, 4, 5, 6, 7, 8, x, z);
  s += points(1, 2, 3, 4, 5, 6, 7, 8, (struct node){ &own, 0, 1 });
  return s + x.a + z.b + own.value;
}
static u64 arguments(void) { u64 h = 0; for (int i = 0; i < 5; i++) h = mix(h, passes(i * 61)); return h; }

#define A (i >> 8 & 7)
#define B (i >> 16 & 7)
#define C (i >> 24)
#define STEPS(X, go_on) X(0, r[A].a += r[B].b; go_on) X(1, r[A].b ^= C; go_on) X(2, s += r[B].a * B; go_on) X(3, r[A] = r[B]; go_on) X(4, s = note(s + A); go_on) \
  X(5, if (r[A].a & 1) pc++; go_on) X(6, s += table[A] + (B << 4); go_on) X(7, s ^= A << 3 | B; go_on) X(8, goto fail;) X(9, return s + r[1].a + r[2].b;)
#define CASE(n, ...) case n: __VA_ARGS__
#define LABEL(n, ...) l##n: __VA_ARGS__
#define ADDRESS(n, ...) &&l##n,
#define START two r[8]; u32 i; for (int j = 0; j < 8; j++) r[j] = (two){ j * s, j };
NOINLINE static u64 by_switch(const u32 *pc, u64 s) { START for (;;) { switch ((i = *pc++) & 15) { STEPS(CASE, continue;) } fail: s ^= i; } }
NOINLINE static u64 by_table(const u32 *pc, u64 s) {
  static const void *const to[] = { STEPS(ADDRESS,) };
  START if (s & 1) { i = 5; goto fail; }
  i = *pc++; goto *to[i & 15];
  STEPS(LABEL, i = *pc++; goto *to[i & 15];)
fail: s ^= i; i = *pc++; goto *to[i & 15];
}
NOINLINE static u64 by_two_tables(const u32 *pc, u64 s) {
  static const void *const to[] = { STEPS(ADDRESS,) }, *const other[] = { &&l7, &&l6, &&l5, &&l4, &&l3, &&l2, &&l1, &&l0, &&l8, &&l9 };
  START goto *to[(i = *pc++) & 15];
  STEPS(LABEL, i = *pc++; goto *to[i & 15];)
fail: s ^= i; i = *pc++; goto *other[i & 15];
}
NOINLINE static u64 by_table_that_changes(const u32 *pc, u64 s) {
  static const void *to[10];
  const void *const first[] = { STEPS(ADDRESS,) };
  memcpy(to, first, sizeof to);
  START goto *to[(i = *pc++) & 15];
  STEPS(LABEL, i = *pc++; goto *to[i & 15];)
fail: i = *pc++; { const void *next = to[i & 15]; to[i & 15] = &&l7; goto *next; }
}
static u64 interpreters(void) {
  static const u32 code[] = { 0x05020100, 0x11030201, 0x00040302, 0x00010203, 0x00000504, 0x00000105, 0x00070606, 0x00050407, 8, 0x21020301, 0x33020301, 0x00060705, 0x00020002, 8, 0x00010100, 9, 9 };
  u64 h = notes = 0;
  for (int i = 0; i < 4; i++) h = mix(h, by_switch(code, i)), h = mix(h, by_table(code, i)), h = mix(h, by_two_tables(code, i)), h = mix(h, by_table_that_changes(code, i));
  return h;
}

int main(void) {
  REPEAT(unset);
  REPEAT(entries);
  REPEAT(recursion);
  REPEAT(frames);
  REPEAT(arguments);
  REPEAT(interpreters);
}
