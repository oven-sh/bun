// An address that goes along with a loop takes the place of its counter.
typedef unsigned long u64;
typedef unsigned u32;
typedef unsigned short u16;
typedef unsigned char u8;
#define F __attribute__((noinline)) static
#define AT(T, p) (*(T*)(p))

static volatile long calls;
F void seldom(long at) { calls += at; }

F void fields(u8* w, u16 count) {
    for (long at = 0; at < 4 * count; at += 4) AT(u16, w + at + 64) = AT(u16, w + at) * 3, AT(u16, w + at + 66) = AT(u16, w + at + 2) + 1;
}

F void scaled(u32* p, u16 from, u16 to) {
    for (long i = from; i < to; i++) p[i + 1] = p[i] * 3 + 1;
}

F void both(u32* to, const u32* from, u16 n) {
    for (long i = 0; i < n; i++) to[i] = to[i + 1] * 5 + from[i];
}

F long rest(u8* p, u16 n) {
    long i = 0;
    do p[i] = p[i + 1] + p[i + 2], i += 2;
    while (i < n);
    return i;
}

F void down(u16* p, u16 n) {
    for (long i = n; i >= 2; i--) p[i - 2] = p[i - 1] + p[i];
}

F void calling(u32* p, u16 n) {
    for (long i = 0; i < n; i++) {
        if (__builtin_expect(p[i] == 7, 0)) seldom(i);
        p[i + 1] += p[i];
    }
}

F long checked(u8* p, u16 length, u16 n) {
    for (long i = 0; i < n; i++) {
        if (__builtin_expect((u64)i + 1 >= length, 0)) return -i;
        p[i + 1] = p[i] + 2;
    }
    return n;
}

F long below(u8* p, u16 length, long from) {
    for (long i = from; i < 4; i++) {
        if (__builtin_expect((u64)i >= length, 0)) return -1;
        p[i] = p[i] * 2 + 1;
    }
    return 0;
}

F long kept(u8* to, const u8* from, u16 n) {
    long count = 0;
    for (long i = 0; i < n; i++)
        if (from[i] & 1) to[count] = from[i], count++;
    return count;
}

F void narrow(u32* p, int from, int to) {
    for (int i = from; i < to; i++) p[i] = p[i - 1] + p[i];
}

F void far(u8* p, long n) {
    for (long i = 0; i < n && p[i] != 0; i++) p[i] = p[i + 1] | 1;
}

F void paces(u8* w, u16 n) {
    for (long i = 0; i < n; i++) {
        u32 x = AT(u16, w + 2 * i) * 3 + AT(u32, w + 4 * i + 12);
        AT(u16, w + 2 * i + 2) = x, AT(u32, w + 4 * i + 16) = x, AT(u32, w + 4 * i + 48) = x + 1;
    }
}

F void numbered(u32* p, const u8* order, u16 n) {
    for (long i = 0; i < n; i++) p[i] = p[order[i]] + i, p[i + 8] = i * i;
}

F void toZero(u8* w) {
    for (long at = 8; at >= 0; at -= 4) w[at] = w[at + 4] + 1, w[at + 1] = w[at] * 2, w[at + 2] = w[at + 1] + w[w[at] & 3];
}

F u32 chained(const u8* w, const u8* rows, u16 n) {
    u32 state = 1;
    for (long i = 0; i < n; i++) state = AT(u16, w + (rows[i] + 2 * (u64)(state & 3)));
    return state;
}

static u32 table[16];
F void global(u16 n) {
    for (long i = 0; i < n; i++) table[i + 1] = table[i] + 3;
}

F long inThrees(const u32* w, long from, long n) {
    long all = 0, i = from;
    for (; i + 7 <= n; i += 3) if ((all += w[i & 3]) == 777) seldom(i);
    return all * 100 + (i - from);
}
F long untested(const u32* w, long from, long n) {
    long all = 0, i = from;
    do { if ((all += w[i & 3]) == 777) seldom(i); i += 3; } while (i + 7 <= n);
    return all * 100 + (i - from);
}
F int narrowThrees(const u32* w, int from, int n) {
    int all = 0, i = from;
    for (; n > i + 5; i += 2) if ((all += w[i & 3]) == 777) seldom(i);
    return all * 100 + (i - from);
}
int main(void) {
    volatile long one = 1;
    u8 b[128] = { 1, 0, 2, 0, 3, 0, 4, 0 }, c[8] = { 1, 2, 3, 4, 5, 6, 7, 8 }, d[8] = { 0 };
    u16 h[6] = { 0, 0, 0, 0, 1, 1 };
    u32 w[8] = { 1 }, x[4] = { 1, 2, 3, 4 }, y[4] = { 10, 20, 30, 40 }, z[5] = { 3, 4, 1, 1, 1 };
    long least = -0x7fffffffffffffff - one;
    if (inThrees(x, 0, 13 * one) != 809 || inThrees(x, least, least + 3) != 0 || inThrees(x, least, least + 10) != 506) return 40;
    if (untested(x, least, least + 3) != 103 || untested(x, 0, 13 * one) != 809) return 41;
    if (narrowThrees(x, 0, 9 * one) != 404 || narrowThrees(x, -2147483647 - one, -2147483646) != 0) return 42;
    if (narrowThrees(x, -2147483647 - one, -2147483640) != 404) return 43;
    if (fields(b, 2 * one), b[64] != 3 || b[66] != 3 || b[68] != 9 || b[70] != 5 || b[72] != 0) return 1;
    if (scaled(w, 0, 3 * one), scaled(w, 5 * one, 2), w[3] != 40 || w[4] != 0) return 2;
    if (both(x, y, 3 * one), x[0] != 20 || x[1] != 35 || x[2] != 50 || x[3] != 4) return 3;
    if (rest(c, 5 * one) != 6 || c[0] != 5 || c[2] != 9 || c[4] != 13 || c[6] != 7) return 4;
    if (down(h, 5 * one), h[3] != 2 || h[0] != 8) return 5;
    if (calling(z, 4 * one), calls != 1 || z[4] != 10) return 6;
    if (checked(d, 4 * one, 8) != -3 || d[3] != 6 || d[4] != 0 || checked(d, 8 * one, 2) != 2) return 7;
    if (below(d + 2, 4 * one, -one) != -1 || d[1] != 2 || below(d, 4 * one, 3) != 0 || d[3] != 13) return 8;
    if (kept(d, c, 8 * one) != 4 || d[0] != 5 || d[1] != 9 || d[2] != 13 || d[3] != 7) return 9;
    if (narrow(y + 2, -one, 2), narrow(y, 3 * one, -5), y[1] != 30 || y[3] != 100) return 10;
    if (d[4] = 0, far(d, 0x7fffffffffffffff * one), d[0] != 9 || d[3] != 1) return 11;
    u8 e[64] = { 1 }, order[3] = { 2, 0, 1 };
    u32 v[12] = { 5, 6, 7 };
    if (paces(e, 3 * one), e[6] != 48 || e[24] != 48 || e[56] != 49 || e[28] != 0) return 12;
    if (numbered(v, order, 3 * one), v[0] != 7 || v[1] != 8 || v[2] != 10 || v[10] != 4) return 13;
    u8 f[16] = { 0 }, g[12] = { 9, 0, 2, 0, 3, 0, 7, 0, 6, 0, 1, 0 }, rows[3] = { 0, 2, 4 };
    if (toZero(f), f[8] != 1 || f[10] != 2 || f[4] != 2 || f[0] != 3 || f[2] != 6 || chained(g, rows, 3 * one) != 1) return 14;
    return global(5 * one), table[5] != 15 || table[6] != 0;
}
