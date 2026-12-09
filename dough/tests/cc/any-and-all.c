// Whether a test holds for any or for all of a row.
#define APART __attribute__((noinline)) static
APART long last(const unsigned long* p, unsigned long x, long n) {
    for (; n >= 16; n -= 16) {
        int any = 0;
        for (int k = 0; k < 16; k++) any |= p[n - 16 + k] == x;
        if (any) break;
    }
    while (--n >= 0) if (p[n] == x) return n;
    return -1;
}
APART int all(const float* p, float x, long n, int a) { for (long k = 0; k < n; k++) a &= p[k] < x; return a; }
APART long some(const short* p, const short* q, long n, long a) { for (long k = 0; k < n; k++) a |= p[k] != q[k]; return a; }
APART int none(const unsigned char* p) { int a = 1; for (int k = 0; k < 8; k++) a &= p[k] != 7; return a; }
int main(void) {
    static unsigned long a[100];
    static float f[100];
    static short s[100], t[100];
    static unsigned char bytes[16];
    for (int at = 0; at < 100; at++) {
        a[at] = 5, f[at] = 2, t[at] = 1, bytes[at & 15] = 7;
        if (last(a, 5, 100) != at || last(a, 5, at) != -1 || none(bytes) != ((at & 15) >= 8)) return 1;
        if (all(f, 1, at, 3) != (at ? 1 : 3) || all(f, 1, at + 1, 3) != 0 || all(f, 1, at, 2) != (at ? 0 : 2)) return 2;
        if (some(s, t, at, 1l << 40) != 1l << 40 || some(s, t, 100, 8) != 9) return 3;
        a[at] = 0, f[at] = 0, t[at] = 0, bytes[at & 15] = 0;
    }
    return 0;
}
