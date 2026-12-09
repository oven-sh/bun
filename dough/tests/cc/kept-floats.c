// Bits that are only loaded, stored, joined and taken for a float keep their value, whatever it is.
#define APART __attribute__((noinline)) static
typedef unsigned u32;
typedef unsigned long u64;
static float single(u32 x) { union { u32 a; float b; } u = { x }; return u.b; }
static double twice(u64 x) { union { u64 a; double b; } u = { x }; return u.b; }
static u32 bits(float x) { union { float a; u32 b; } u = { x }; return u.b; }
APART float copied(const u32* a, u32* b) { u32 x = *a; *b = x; return single(x) * 2; }
APART float turned(const u32* a, u32* b) { u32 x = *a ^ 0x80000000, y = *a & 0x7fffffff; b[0] = x, b[1] = y; return single(x) + single(y); }
APART float joined(const u32* a, u32* b, int n, float y) { u32 x = 0x7fa00001; for (int i = 0; i < n; i++) { b[i] = x; x = i & 1 ? a[i] : bits(y); } return single(x); }
APART float counted(const u32* a, u32* b) { u32 x = *a; *b = x + 1; return single(x); }
APART float cut(const u32* a, unsigned char* b) { u32 x = *a; *b = x; return single(x); }
APART float lower(const u64* a) { return single(*a); }
APART double wide(const u64* a, u64* b) { u64 x = *a ^ 1ul << 63; *b = x; return twice(x) + 1; }
APART double itself(u64** a) { u64* p = *a; *p = (u64)p; return twice((u64)p); }
int main(void) {
    u32 a[4] = { 0x7fa00001, 0xffa00002, 0x3fc00000, 0x80000000 }, b[4];
    u64 c = 0x7ff4000000000001, d, *e = &d;
    for (int i = 0; i < 4; i++) {
        copied(a + i, b);
        if (b[0] != a[i]) return 1;
        turned(a + i, b);
        if (b[0] != (a[i] ^ 0x80000000) || b[1] != (a[i] & 0x7fffffff)) return 2;
        if (bits(counted(a + i, b)) != a[i] || b[0] != a[i] + 1) return 3;
        if (bits(cut(a + i, (unsigned char*)b)) != a[i] || (b[0] & 255) != (a[i] & 255)) return 4;
    }
    if (copied(a + 2, b) != 3 || turned(a + 2, b) != 0) return 5;
    if (bits(joined(a, b, 4, 2)) != a[3] || b[0] != 0x7fa00001 || b[1] != 0x40000000 || b[2] != a[1] || b[3] != 0x40000000) return 6;
    if (bits(joined(a, b, 0, 2)) != 0x7fa00001 || bits(lower(&c)) != 1) return 7;
    wide(&c, &d);
    if (d != 0xfff4000000000001) return 8;
    itself(&e);
    return d == (u64)&d ? 0 : 9;
}
