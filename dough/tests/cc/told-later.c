// What a test tells about values that were computed ahead of it, tests that the next one implies, results of tests for overflow, and what is cleared for nothing.
typedef unsigned long long u64; typedef long long i64; typedef unsigned u32; typedef int i32; typedef unsigned short u16; typedef unsigned char u8;
void* memset(void*, int, unsigned long);
#define RARE(c) __builtin_expect(c, 0)
#define APART __attribute__((noinline))
static u64 sum;
APART static void note(u64 v) { sum = (sum ^ v) * 0x100000001b3ull; }

APART u64 least(u32 n) { i32 k = (n < 8 ? n : 8) - 4; if (RARE(n < 4)) return 1; if (RARE(k < 0)) return 2; u32 by = (u8)k * 8; return by < 64 ? 5ull << by : 0; }
APART u64 otherWay(u32 n) { i32 k = (n < 8 ? n : 8) - 4; if (n >= 4) return 1; return k < 0 ? 2 + (u8)k : 3; }
APART u64 wraps(u32 n) { u32 k = n + 5; if (n > 10) return k < 5; return k < 16; }
APART u64 joined(u32 n, u32 m) { u32 k = n * 2; if (n < 4) m++; else m--; return (k < 8) + m; }
APART u64 bothSides(u32 n, u32 m) { u32 k = n + m; if (n > 9) return 0; if (m > 9) return k < 19; return (k < 19) + 2 * (k < 18); }
APART u64 again(u32 n, u32 m) { u32 k = n - 3; note(k); if (m & 1) { if (n < 3 || n > 7) return 9; u32 l = n - 3; return (l < 5) + 2 * (l < 4); } return k < 5; }
APART u64 inTurns(u32 n) { u64 z = 0; for (u32 i = 0; i < n; i++) { u32 k = (i ^ n) + 1; if ((i ^ n) > 6) { z += k > 7; continue; } z += 2 * (k < 8) + 4 * (k < 7); } return z; }
APART u64 bits(u32 n) { u32 k = n | 1; if (n & 6) return k; return (k & 6) + (k & 9); }

#define TWO(name, first, second) APART u64 name(const u32* p, u32 m) { u32 h = *p; if (!(first)) goto out; if (!(second)) goto out; return h + m; out: return m; }
TWO(implied, (u8)(h >> 8) >= 64, h == 0x8083) TWO(notImplied, (u8)(h >> 8) >= 64, h == 0x3f83) TWO(range, (u8)(h >> 8) >= 64, h - 0x8083 <= 8)
TWO(across, (u8)(h >> 8) >= 64, h - 0x3ffc <= 8) TWO(negative, (i32)h >= 0, (i32)h < 10) TWO(positive, (i32)h > -5, h < 10) TWO(odd, h & 1, h == 7) TWO(even, h & 1, h == 8)
TWO(unequal, h != 5, h == 6) TWO(above, h > 3, h > 9) TWO(below, h > 9, h > 3) TWO(signs, h > 3, (i32)h > 9) TWO(other, m > 3, h == 7) TWO(fits, (i32)(h * 2) > 0, h == 0x40000000)
APART u64 elsewhere(const u32* p, u32 m) { u32 h = *p; if ((u8)(h >> 8) < 64) return 1; if (h != 0x8083) return 2; return m; }
APART u64 brings(const u32* p, u32 m) { u32 h = *p, r = 1; if ((u8)(h >> 8) < 64) goto out; r = 2; if (h != 0x8083) goto out; note(m); r = 3; out: note(r); return r; }

#define PART(name, T, test) APART u64 name(T h) { return test ? h : ~h; }
PART(upper, u32, (u8)(h >> 8) >= 64) PART(lower, u32, (u8)(h >> 8) < 128) PART(uneven, u32, (u8)(h >> 8) >= 65) PART(wide, u64, (u16)(h >> 15) > 255) PART(far, u64, (u8)(h >> 40) >= 16)
PART(holes, u32, (h >> 4 & 0xa5) >= 32) PART(one, u32, (h >> 3 & 0xfe) >= 1) PART(withSign, i32, (i32)(u8)(h >> 8) > 63) PART(never, u32, (h >> 9 & 15) >= 16)

#define RESULT(name, op, o) APART i64 name(i32 a, i32 b) { \
    if ((a | b) < 0) { if (RARE((i64)a * b == 0)) return -1; if (RARE(__builtin_##op##_overflow(a, b, &(i32){0}))) return -2; } \
    else if (__builtin_##op##_overflow(a, b, &(i32){0})) return -3; \
    return (i32)((u32)a o (u32)b); }
RESULT(product, mul, *) RESULT(total, add, +) RESULT(rest, sub, -)
APART i64 oneTests(i32 a, i32 b) { if (a < 0) { if (__builtin_mul_overflow(a, b, &(i32){0})) return -2; } else note(1); return (i32)((u32)a * (u32)b); }
APART i64 swapped(i32 a, i32 b) { if (a < 0) { if (__builtin_sub_overflow(a, b, &(i32){0})) return -2; } else if (__builtin_sub_overflow(b, a, &(i32){0})) return -3; return (i32)((u32)a - (u32)b); }
APART i64 despite(i32 a, i32 b) { if (a < 0) { if (!__builtin_mul_overflow(a, b, &(i32){0})) return -2; } else if (__builtin_mul_overflow(a, b, &(i32){0})) return -3; return (i32)((u32)a * (u32)b); }

struct Cell { u32 head, more; u64 a, b, c; u8 flag, rest[47]; };
static struct Cell cells[3];
APART static void look(void) { for (u32 k = 0; k < sizeof cells / 8; k++) note(((u64*)cells)[k]); memset(cells, 0xee, sizeof cells); }
#define CLEARED(name, then) APART void name(struct Cell* p, struct Cell* q, u64 v) { memset(p, 0, sizeof *p); then; }
CLEARED(middle, (p->head = 1, p->more = 2, p->b = v, p->c = v, p->flag = 1)) CLEARED(reads, (p->head = 1, p->b = q->c + 1, p->c = v)) CLEARED(called, (p->a = v, look(), p->b = v, p->c = v))
CLEARED(arms, if (v & 1) p->b = p->c = v; else p->a = v) CLEARED(all, *p = *q) CLEARED(twice, (p->b = 3, p->b = 0, p->c = 0, q->a = 5, p->a = 0)) CLEARED(own, (p->a = p->b + 2, p->b = p->c = 7))
APART void each(struct Cell* p, u32 n) { for (u32 i = 0; i < n; i++, p++) { p->b = p->c = i; if (i + 1 < n) memset(p, 0, sizeof *p); } }

#define STORED(name, x, y) APART u64 name(u32* p, u64 v) { if (v) *p = x; else *p = y; note(v); return *p; }
STORED(truth, 1, 0) STORED(lie, 0, 1) STORED(next, 3, 2) STORED(mask, -1, 0) STORED(any, 77, 5)

#define SIZE(name, T, how, k) APART i64 name(T x) { i64 v = how; return v == k ? -1 : v; }
SIZE(checked, i32, x < 0 ? -(i64)x : x, 2147483648) SIZE(both, i32, x < 0 ? -(i64)x : x, 5) SIZE(upwards, i32, x > 0 ? x : -(i64)x, 2147483648) SIZE(turned, i32, x < 0 ? x : -(i64)x, 2147483648)
SIZE(whole, i64, x <= 0 ? -(u64)x : x, 5) SIZE(beside, i32, x < 2 ? -(i64)x : x, 2147483648) SIZE(small, i32, (i32)(x >= 0 ? x : -(u32)x), 11) SIZE(byte, u8, x - 250 < 0 ? 250 - x : x - 250, 9)

int main(void) {
    static const u32 some[] = { 0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0x3f83, 0x3ffc, 0x3fff, 0x4000, 0x4004, 0x4005, 0x4100, 0x7fff, 0x8000, 0x8083, 0x808b, 0x808c, 0x18083, 0xffff, 0x10000,
        0x40000000, 0x7fffffff, 0x80000000, -11, -5, -4, -1, 46341, -46341, 0x7f8000, 0x800000 };
    for (u32 i = 0; i < sizeof some / 4; i++) {
        u32 n = some[i], to;
        u64 w = n * 0x0101000001ull;
        note(least(n)), note(otherWay(n)), note(wraps(n)), note(inTurns(n & 31)), note(bits(n));
        note(upper(n)), note(lower(n)), note(uneven(n)), note(wide(w)), note(far(w)), note(holes(n)), note(one(n)), note(withSign(n)), note(never(n));
        note(checked(n)), note(both(n)), note(upwards(n)), note(turned(n)), note(whole(w << 31)), note(whole((i32)n)), note(beside(n)), note(small(n)), note(byte(n + 240));
        note(truth(&to, n)), note(lie(&to, n)), note(next(&to, n)), note(mask(&to, n)), note(any(&to, n));
        for (u32 k = 0; k < sizeof some / 4; k++) {
            u32 m = some[k];
            note(joined(n, m)), note(bothSides(n, m)), note(again(n, m)), note(elsewhere(&n, m)), note(brings(&n, m));
            note(implied(&n, m)), note(notImplied(&n, m)), note(range(&n, m)), note(across(&n, m)), note(negative(&n, m)), note(positive(&n, m)), note(odd(&n, m));
            note(even(&n, m)), note(unequal(&n, m)), note(above(&n, m)), note(below(&n, m)), note(signs(&n, m)), note(other(&n, m)), note(fits(&n, m));
            note(product(n, m)), note(total(n, m)), note(rest(n, m)), note(oneTests(n, m)), note(swapped(n, m)), note(despite(n, m));
        }
    }
    void (*const clear[])(struct Cell*, struct Cell*, u64) = { middle, reads, called, arms, all, twice, own };
    look();
    for (u32 i = 0; i < 7; i++) for (u32 k = 0; k < 4; k++) clear[i](cells + 1, cells + (k >> 1) + (i == 4 && k > 1), k), look();
    for (u32 n = 0; n < 4; n++) each(cells, n), look();
    return sum != 9747999394783611272ull;
}
