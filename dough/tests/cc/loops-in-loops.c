// Loops whose way out lies behind other tests, that read what has just been stored, and pointers that nothing changes for long.
typedef unsigned long long u64;
typedef long long i64;
typedef unsigned u32;
volatile u32 one = 1;
u64 sum;
struct Held { float *p, *q; } held, *volatile hidden = &held;
__attribute__((noinline)) void note(u64 x) { sum = (sum ^ x) * 0x100000001b3ull; }
static int highest(u32 x) { return 31 - (x ? __builtin_clz(x) : 32); }
static int highest64(u64 x) { return 63 - (x ? __builtin_clzll(x) : 64); }

__attribute__((noinline)) void colour(u32* open, u32 length, const u32* rows, i64 size, int words) {
    for (int w = 0; w < words; w++)
        for (;;) {
            u32 all = 0;
            if ((u32)w < length && (all = open[w]) == 0) break;
            if ((u32)w >= length && one) break;
            u32 bit = all & -all;
            i64 row = (i64)(w << 5 | highest(bit)) % 7 * words;
            open[w] ^= bit;
            if (words <= length && row >= -(1ll << 51) && row <= 1ll << 51 && row >= 0 && words <= size - row)
                for (int x = w; x < words; x++) open[x] &= ~rows[row + x];
            else
                for (int x = w; x < words; x++) if ((u32)x < length) open[x] &= row + x < size ? ~rows[row + x] : ~0u;
            note(row);
        }
}
__attribute__((noinline)) void shift(u32* a, u32 n, u32 rounds) {
    for (u32 r = 0; r < rounds; r++) {
        for (u32 i = 0; i + 1 < n; i++) a[i] = a[i + 1] + r;
        for (u32 i = r; i < n; i++) a[i] += 3;
    }
}
#define FOUR(k) if (one == k) y++; if (one == k + 1) y += 2; if (one == k + 2) y ^= 5; if (one == k + 3) y *= 3;
__attribute__((noinline)) void far(struct Held* h, float** other, float* spare, u32 n, u32 when) {
    u32 y = 0;
    FOUR(0) FOUR(4) FOUR(8) FOUR(12) FOUR(16) FOUR(20) FOUR(24) FOUR(28) FOUR(32)
    for (u32 r = 0; r < 4; r++) {
        for (u32 i = 0; i < n; i++) h->p[i] = h->p[i] * 0.5f + h->q[i];
        if (r == when) *other = spare;
        for (u32 i = 0; i < n; i++) {
            h->q[i] += h->p[i];
            if (i == when + 9) *other = spare + 1;
        }
    }
    note(y);
}
__attribute__((noinline)) void half_round(u64* d, u64 x, int n) { for (int i = 0; i < n; i++) d[i] = x, x += 1ull << 63; }
__attribute__((noinline)) int inside(i64 v) { return v >= -(1ll << 51) && (u64)v <= 1ull << 51 ? 1 : v < -5 || (u64)v > 1ull << 61 ? 2 : 3; }

int main(void) {
    static u32 open[64], rows[512], a[64];
    static float p[64], q[64], spare[66];
    for (u32 n = 0; n < 44; n += one) {
        for (u32 i = 0; i < 512; i++) rows[i] = (i + n) * 0x9e3779b1u & (i * 0x85ebca6bu >> 3);
        for (u32 i = 0; i < 64; i++) open[i] = i % 3 ? i * 0x1234567u + n : 0, a[i] = i ^ n, p[i] = i, q[i] = n, spare[i] = 2;
        colour(open, n & 1 ? n : n - (n > 3), rows, n & 2 ? 512 : 100, n);
        shift(a, n, n % 7);
        held.p = p, held.q = q;
        far(hidden, n & 1 ? &hidden->p : &hidden->q, spare, n, n % 6);
        for (u32 i = 0; i < 64; i++) note(open[i]), note(a[i]), note(p[i] * 16), note(q[i] * 16), note(spare[i] * 16);
        note(highest(n)), note(highest(n << 26)), note(highest64(n)), note(highest64((u64)n << 58));
    }
    u64 round[40];
    half_round(round, one, 40), note(round[38]), note(round[39]);
    for (u32 k = 0; k < 64; k += one)
        for (int d = -1; d < 2; d++) note(inside((1ull << k) + d)), note(inside(-(1ull << k) + d));
    return sum != 2356415961090933048ull;
}
