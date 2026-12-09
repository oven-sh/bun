// The upper halves of products with numbers that differ from lane to lane.
typedef unsigned u32;
typedef int i32;
#define UPPER(n, k) ((u32)((unsigned long long)(n) * (u32)((long long)128 * b[k] >> 33) >> 36) - (u32)b[k])
static __attribute__((noinline)) u32 uppers(u32* d, const i32* other, int n) {
    if (n < 17) return 0;
    const i32* b = other + (n - 17);
    u32 t0 = UPPER(3u, 0), t1 = UPPER(0u, 1), t2 = UPPER(8u, 2), t3 = UPPER(300u, 3);
    u32 t4 = UPPER(255u, 4), t5 = UPPER(300u, 5), t6 = UPPER(300u, 6), t7 = UPPER(300u, 7);
    d[0] = t0; d[1] = t1; d[2] = t2; d[3] = t3; d[4] = t4; d[5] = t5; d[6] = t6; d[7] = t7;
    return b[3];
}
static u32 (*volatile run)(u32*, const i32*, int) = uppers;

int main(void) {
    static i32 a[8] = {-1, -1, -1, -1, -1, -1, -1, -1};
    static u32 to[8];
    run(to, a, 17);
    return to[0] != 1 || to[3] != 19 || to[4] != 16 || to[5] != 19 || to[6] != 19 || to[7] != 19;
}
