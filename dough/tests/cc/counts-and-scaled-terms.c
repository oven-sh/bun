typedef unsigned long u64;
#define WITH __attribute__((target("lzcnt,bmi,bmi2"), noinline))
WITH int leading64(u64 x) { return x ? __builtin_clzll(x) : 64; }
WITH int leading32(unsigned x) { return x ? __builtin_clz(x) : 32; }
WITH int isAll(u64 x) { return (x ? __builtin_clzll(x) : 64) == 64; }
WITH int turned(u64 same) {
    u64 x = ~same >> 16 | ~same << 48;
    return (x ? __builtin_clzll(x) : 64) * 100 + (x ? __builtin_ctzll(x) : 64);
}
typedef float f8 __attribute__((vector_size(32)));
__attribute__((target("avx2,popcnt"), noinline)) int signs(const f8* p) {
    int mask = __builtin_ia32_movmskps256(*p);
    return (mask & 255) * 100 + (__builtin_popcountll(mask & 255) & 15) * 10 + (__builtin_popcountll(mask & 255) & 7);
}
__attribute__((noinline)) int plain64(u64 x) { return x ? __builtin_clzll(x) : 64; }
__attribute__((noinline)) int plain32(unsigned x) { return x ? __builtin_clz(x) : 32; }
__attribute__((noinline)) int ones(unsigned x) { return (~x ? __builtin_clz(~x) : 32) * 100 + (~x ? __builtin_ctz(~x) : 32); }
WITH int onesWith(unsigned x) { return (~x ? __builtin_clz(~x) : 32) * 100 + (~x ? __builtin_ctz(~x) : 32); }

WITH u64 pieces(u64 x, unsigned y) {
    return x + y + (x >> 8 & 255) + (x >> 52 & 0x7ff) + (unsigned)(x >> 20) + (signed char)(x >> 40) + (unsigned short)(y >> 16) + (y >> 28 & 7) + (x >> 60 & 31);
}
__attribute__((noinline)) u64 plainPieces(u64 x, unsigned y) {
    return x + y + (x >> 8 & 255) + (x >> 52 & 0x7ff) + (unsigned)(x >> 20) + (signed char)(x >> 40) + (unsigned short)(y >> 16) + (y >> 28 & 7) + (x >> 60 & 31);
}

static unsigned short cells[1 << 17];
__attribute__((noinline)) unsigned walk(const unsigned char* w, const unsigned short* rows, unsigned cell, int n) {
    for (int i = 0; i < n; i++) cell = *(const unsigned short*)(w + (rows[i] + 2 * ((cell & 0xffff) >> (rows[i] & 31))));
    return cell;
}
__attribute__((noinline)) unsigned wraps(const unsigned char* w, unsigned a, unsigned b) { return w[a + 2 * b]; }

int main(int one, char** words) {
    unsigned short rows[] = { 32, 64, 0xffe0, 96 };
    for (int i = 0; i < 1 << 17; i++) cells[i] = i * 3;
    unsigned cell = 7;
    for (int i = 0; i < 4; i++) cell = (unsigned short)((rows[i] / 2 + cell) * 3);
    if (walk((unsigned char*)cells, rows, 7, 4) != cell || wraps((unsigned char*)cells, 0xfffffffe, 2) != 3) return 1;
    if (plain64(one - 1) != 64 || plain64(one) != 63) return 2;
    if (plain32(one - 1) != 32 || plain32(one) != 31 || plain32(-one) != 0 || ones(-one) != 3232 || ones(-one - 4) != 2902) return 5;
    if (!__builtin_cpu_supports("bmi2")) return 0;
    if (onesWith(-one) != 3232 || onesWith(-one - 4) != 2902) return 6;
    for (u64 x = one; x < 1ul << 62; x = x * 5 + 3) if (pieces(~x, x) != plainPieces(~x, x) || pieces(x, ~x) != plainPieces(x, ~x)) return 7;
    f8 all = { -1, -1, -1, -1, -1, -1, -1, -one };
    if (signs(&all) != 25580) return 4;
    if (turned(-one) != 6464 || turned(-one - 1) != 1548) return 3;
    return leading64(one - 1) != 64 || leading64(one) != 63 || leading32(one - 1) != 32 || leading32(one) != 31 ||
           !isAll(one - 1) || isAll(one);
}
