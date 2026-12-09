// Counters that are only looked at behind their loop, tests for null around what follows an address, and single bits.
typedef unsigned long long u64; typedef long long i64; typedef unsigned u32; typedef unsigned short u16; typedef unsigned char u8;
#define RARE(c) __builtin_expect(c, 0)
#define APART __attribute__((noinline))
static u64 sum;
APART static void note(u64 v) { sum = (sum ^ v) * 0x100000001b3ull; }

#define COUNTS(name, T, by, U, step, out) APART u64 name(const u8* p, U from, U to, T n) { u64 z = 1; \
    for (U i = from; i != to; i += step) { z = z * 31 + p[i & 15]; out; n += by; } return z ^ (u64)n; }
COUNTS(plain, u64, 1, u64, 1, ) COUNTS(byThree, u64, 3, u64, 1, ) COUNTS(down, u64, -5, u64, 1, ) COUNTS(back, u64, 4, u64, -1, )
COUNTS(narrow, u32, 0x40000001u, u64, 1, ) COUNTS(wide, u64, 1, u32, 1, ) COUNTS(uneven, u64, 3, u64, 2, ) COUNTS(even, u32, 6, u32, 2, )
COUNTS(least, u32, 0x80000000u, u32, -1, ) COUNTS(early, u64, 7, u64, 1, if ((z & 7) == 3) return n)
COUNTS(told, u64, 2, u64, 1, if (RARE((z & 15) == 3)) note(n)) COUNTS(calls, u64, 8, u64, 1, note(z)) COUNTS(used, u64, 2, u64, 1, z += n)
APART u64 late(const u8* p, u64 to, u64 n) { u64 z = 1, i = 0; for (;;) { n += 9; if (p[i & 15] == 200) return n; z = z * 5 + p[i & 15]; if (++i >= to) return z + n + i; } }
APART u64 nested(const u8* p, u32 to) { u64 z = 0, n = 0, m = 3; for (u32 i = 0; i < to; i++, m += 2) for (u32 k = i; k < to; k++, n++) z = z * 3 + p[k & 15]; return z + n * 7 + m; }
APART u64 allIdle(const u8* p) { u64 a = 0, b = 5; const u8* at = p; while (*p != 200) p += *p & 1 ? 1 : 2, a++, b += 2; return a * 100 + b + (p - at); }
APART const u8* walked(const u8* p, u64 to) { u64 z = 0; for (u64 i = 0; i < to; i++, p++) z = z * 3 + i, note(z); return p; }

struct Node { struct Node* next; u32 v; };
APART u32 before(u32* p) { u32 none = p == 0; if (none) return 5; return *p + none; }
APART u32 oneWay(u32* p, u32 k) { u32 x = 0; if (k) x = *p; if (!p) return 7; return x; }
APART u32 chosen(u32* a, u32* b, u32 k) { u32* p = k ? a : b; u32 x = *p; return x + (a == 0) + 2 * (b == 0) + 4 * (p == 0); }
APART u32 joined(u32* a, u32* b, u32 k) { u32* p; if (k) { note(1); p = a; } else { note(2); p = b; } u32 x = *p; if (!a) x += 10; if (!b) x += 20; return x; }
APART u32 listed(struct Node* n) { u32 x = n->v; while (n) x += n->v, n = n->next; return x + (n == 0); }
APART u32 asIndex(u64 i) { static const u8 all[] = { 3, 4, 5 }; u32 x = *(const u8*)(i + (u64)all); return i == 0 ? x + 9 : x; }
APART u32 inTurns(u32** all, u32 n) { u32 x = 0, *p = 0; for (u32 i = 0; i < n; i++) { if (!p) x += 100; p = all[i]; if (i & 1) x += *p; } return x + (p == 0); }

APART u64 bits(u64 x, u32 n) {
    u64 z = (x | 1ull << (n & 63)) + (x & ~(1ull << (n + 1 & 63))) * 3 + (x ^ 1ull << (n * 3 & 63)) * 5;
    z += ((u32)x | 1u << (n & 31)) + ((u32)x & ~(1u << (n & 7))) + (u16)(x | 1 << (n & 15)) + (x | 1u << (n & 31)) + (x & ~(1u << (n & 31)));
    u64 bit = 1ull << (n + 2 & 63);
    z += (x | bit) + (x & bit) + (x - (1ull << (n + 3 & 63))) + (x & 1ull << (n + 4 & 63)) + (x | ~(1ull << (n + 5 & 63)));
    if (!(x ^ 1ull << (n + 6 & 63))) z += 11;
    return (i64)(x & ~(1ull << (n + 7 & 63))) < 0 ? z + 13 : z;
}

int main(void) {
    static const u8 all[32] = { 1, 7, 3, 9, 4, 6, 5, 8, 2, 11, 13, 200, 200, 17, 19, 23 };
    static struct Node last = { 0, 3 }, first = { &last, 4 };
    u32 one = 1, *some[] = { 0, &one, 0, &one, 0 };
    for (u32 k = 0; k < 40; k++) {
        note(plain(all, 2, 2 + k, k)), note(byThree(all, -3, -3ull + k, ~0ull)), note(down(all, 0, k, 3)), note(back(all, 9, 9ull - k, 1));
        note(narrow(all, 1, 1 + k, 5)), note(wide(all, -5, -5u + k, 0xffffffff)), note(uneven(all, 0, k * 2, 1)), note(even(all, -8, -8u + k * 2, -1));
        note(least(all, 4, 4u - k, 1)), note(early(all, k, k * 2, 1)), note(told(all, 0, k, 2)), note(calls(all, 0, k, 1ull << 62)), note(used(all, 0, k, 2));
        note(late(all, k, k)), note(nested(all, k)), note(allIdle(all + k % 11)), note(walked(all, k & 15) - all);
        note(oneWay(k & 1 ? &one : 0, k & 1)), note(before(k & 1 ? &one : 0)), note(chosen(k & 1 ? &one : 0, k & 1 ? 0 : &one, k & 1));
        note(joined(k & 1 ? &one : 0, k & 1 ? 0 : &one, k & 1)), note(listed(k & 1 ? &first : &last)), note(asIndex(k % 3)), note(inTurns(some, k % 6));
    }
    for (u32 n = 0; n < 140; n++) note(bits(n * 0x9e3779b97f4a7c15ull, n)), note(bits(1ull << (n + 6 & 63), n)), note(bits(~0ull, n));
    return sum != 12515921385745027294ull;
}
