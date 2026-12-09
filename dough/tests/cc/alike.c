// Statements that are alike are done at once, and what lies between them sees what it would have seen.
#define APART __attribute__((noinline)) static
typedef unsigned char u8;
typedef unsigned u32;
static u8 seen;
APART void look(const u8* p) { seen = *(const volatile u8*)p; }
APART u32 big(const u8* p) { return (u32)p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]; }
APART u32 added(const u8* p, u32 k) { return k + (p[0] | p[1] << 8) + (p[1] << 16); }
APART void put(u8* p, u32 x) { p[0] = x >> 24; p[1] = x >> 16; look(p + 1); p[2] = x >> 8; p[3] = x; }
APART u32 signs(int* d, const int* a, const int* b) {
    int w = a[0] - b[3], x = a[1] + b[2], y = a[2] + b[1], z = -a[3] - b[0];
    d[0] = w, d[1] = x, d[2] = y, d[3] = z;
    return y;
}
APART void inTurn(u32* d, const u32* a) { d[0] = a[0] * 3 + 1; d[1] = a[1] * 3 + 1; d[2] = a[2] * 3 + 1; d[3] = a[3] * 3 + 1; }
APART void twoRows(short* d, short* e, const short* a) {
    short p = a[0] + a[4], q = a[1] + a[5], r = a[2] + a[6], s = a[3] + a[7];
    d[0] = p + 1, d[1] = q + 1, d[2] = r + 1, d[3] = s + 1;
    e[0] = p - 9, e[1] = q - 9, e[2] = r - 9, e[3] = s - 9;
}
APART int sum(const signed char* a, int k) { return k - a[0] + a[1] + a[2] - a[3] + a[4] + a[5] - a[6] + a[7] + a[0] * a[0]; }
APART long bounded(const u8* a, int n) {
    long far = 0, over = 0;
    for (int i = 0; i < (n & 3); i++) far += a[i], over += far > 764;
    return over;
}
int main(void) {
    u8 bytes[4] = { 1, 2, 3, 4 }, full[4] = { 255, 255, 255, 255 };
    int d[4], a[4] = { 1, 2, 3, 4 }, b[4] = { 10, 20, 30, 40 };
    u32 chain[5] = { 1 };
    short both[6], from[8] = { 1, 2, 3, 4, 5, 6, 7, 8 };
    signed char small[8] = { -128, 127, -1, 5, 6, -7, 8, 9 };
    if (big(bytes) != 0x01020304 || added(bytes, 0xffffffff) != 0x20200) return 1;
    put(bytes, 0x0a0b0c0d);
    if (seen != 0x0b || big(bytes) != 0x0a0b0c0d) return 2;
    if (signs(d, a, b) != 23 || d[0] != -39 || d[1] != 32 || d[3] != -14) return 3;
    inTurn(chain + 1, chain);
    if (chain[4] != 121) return 4;
    twoRows(both + 2, both, from);
    if (both[0] != -3 || both[3] != 3 || both[4] != 11 || both[5] != 13) return 5;
    if (sum(small, 3) != 3 + 128 + 127 - 1 - 5 + 6 - 7 - 8 + 9 + 16384) return 6;
    return bounded(full, 3) != 1;
}
