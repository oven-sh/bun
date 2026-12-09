// Variables that change places in a loop, and integers that go round it with some bits flipped.
typedef unsigned long long u64;
typedef long long i64;
typedef unsigned u32;
int printf(const char*, ...);
#define KEEP __attribute__((noinline))
#define OUT(x) ((u64)(x) ^ 1ull << 63)
#define IN(w) ((i64)((w) ^ 1ull << 63))
#define SWAP(a, b) ({ __typeof__(a) was = a; a = b; b = was; })
volatile u32 many = 9;
u64 sum;
KEEP void note(u64 x) { sum = (sum ^ x) * 0x100000001b3ull; }

KEEP void same(u32 n, u32 k) { u32 a = k, b = k; for (u32 i = 0; i < n; i++) { note(a + 2 * b); SWAP(a, b); } note(a); }
KEEP void other(u32 n, u32 k) { u32 a = k, b = k + 1; for (u32 i = 0; i < n; i++) { note(a + 2 * b); SWAP(a, b); } note(a); }
KEEP void three(u32 n, u32 k) { u32 a = k, b = k, c = k; for (u32 i = 0; i < n; i++) { note(a + 2 * b + 4 * c); SWAP(a, b); if (i & 1) SWAP(b, c); } note(c); }
KEEP void joined(u32 n, u32 k) { u32 a = k, b = k; for (u32 i = 0; i < n; i++) { note(a + 2 * b); SWAP(a, b); if (i == 4) b = i; } note(a); }
KEEP void nested(u32 n, u32 k) {
    u32 a = k, b = k;
    for (u32 j = 0; j < 3; j++) { for (u32 i = 0; i < n; i++) { note(a + 2 * b); SWAP(a, b); } if (j == k) a = many; }
    note(a);
}
KEEP void anew(u32 n) { u32 a = 0; for (u32 j = 0; j < 3; j++) { u32 k = many + j, b = k; note(a); a = k; for (u32 i = 0; i < n; i++) SWAP(a, b); } note(a); }
KEEP void counted(const int* p, i64 k) { for (u64 e = OUT(k); IN(e) < k + 4; e = OUT(IN(e) + 1)) note(p[IN(e)]); }
KEEP u64 last(const int* p, i64 n) { u64 w = 0; for (i64 i = 0; i < n; i++) if (p[i] & 1) w = OUT(w == 0 ? i : IN(w) + i); return w; }
KEEP u64 kept(u64* p, u64 w, i64 n) { for (i64 i = 0; i < n; i++) { p[i] = w; w = OUT(IN(w) * 3 + 1); } return w; }
KEEP u64 flipping(u64 w, i64 n) { for (i64 i = 0; i < n; i++) { note(IN(w)); w = i & 2 ? w ^ 1ull << 63 : OUT(i); } return w; }
KEEP u64 twoKeys(u64 u, u64 w, i64 n) { for (i64 i = 0; i < n; i++) { u64 t = ((u ^ 5) + (w ^ 9)) ^ 9; u = (w ^ 9) ^ 5; w = t; } return u + 2 * w; }
KEEP u32 narrow(u32 w, u32 n) { for (u32 i = 0; i < n; i++) w = ((w ^ 1u << 31) + i) ^ 1u << 31; return w; }
KEEP void wholes(i64 k) {
    union { double d; u64 u; } x;
#define NOTE(e) (x.d = (e), note(x.u))
    double d = (double)(k >> 12), e = (double)(k >> 11), f = (double)(k >> 1);
    NOTE(d + 4 - d - 1), NOTE(d - d), NOTE(d + -0.0), NOTE(-0.0 - d), NOTE(0.0 - d), NOTE(d + 0.5), NOTE(e + 1 - e), NOTE(e + e + 1), NOTE(f + 1 - f);
    NOTE(d + 4503599627370496.0 + 4503599627370496.0 + 1), NOTE(d + (double)(int)k), note(d + 3 >= 0), note(d + 3 < e);
}

int main(void) {
    int p[16];
    u64 q[16];
    for (int i = 0; i < 16; i++) p[i] = i * i + 1;
    for (u32 n = 0; n <= many; n += 3) {
        same(n, 5), other(n, 5), three(n, 5), joined(n, 5), nested(n, 1), nested(n, 7), anew(n), counted(p, n);
        note(last(p, n)), note(kept(q, OUT(n), n)), note(kept(q + n / 2, 0, 2)), note(flipping(n, n)), note(twoKeys(n, 3, n)), note(narrow(7, n));
        for (u32 i = 0; i < n; i++) note(q[i]);
    }
    wholes(0), wholes(-1), wholes(4096), wholes(-12288), wholes(0x7fffffffffffffffll), wholes(-0x7fffffffffffffffll - 1), wholes(0x123456789abcdefll);
    return sum != 9546689223980220576ull;
}
