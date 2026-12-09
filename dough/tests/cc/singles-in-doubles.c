// Numbers of single precision that are kept in the lower half of a double.
typedef unsigned u32;
typedef unsigned long long u64;
void* memcpy(void*, const void*, unsigned long);
static inline u64 bits(double d) { u64 u; memcpy(&u, &d, 8); return u; }
static inline double raw(u64 u) { double d; memcpy(&d, &u, 8); return d; }
static inline float low(double d) { u32 l = (u32)bits(d); float f; memcpy(&f, &l, 4); return f; }
static inline double held(float f) { u32 l; memcpy(&l, &f, 4); return raw(l); }
static __attribute__((noinline)) double add(double a, double b) { return held((float)((double)low(a) + (double)low(b))); }
static __attribute__((noinline)) double less(double a, double b) { return held((float)((double)low(b) - (double)low(a))); }
static __attribute__((noinline)) double narrow(double a) { return held((float)a); }
static __attribute__((noinline)) double widen(double a) { return (double)low(a); }
static __attribute__((noinline)) double turned(double a) { return raw(bits(a) ^ 0x80000000u); }
static __attribute__((noinline)) double size(double a) { return raw(bits(a) & 0x7fffffffu); }
static __attribute__((noinline)) double both(double a, double* to) { float f = low(a) * low(a); *to = a; return held(f); }
static __attribute__((noinline)) double moved(double a, u32* to) { to[1] = (u32)bits(a); return raw(to[0]); }
static double (*volatile moves)(double, u32*) = moved;
static inline double onto(double d, float f) { return raw((bits(d) & 0xffffffff00000000ull) | bits(held(f))); }
#define ONTO(name, e) static __attribute__((noinline)) double name(double a, double b) { return onto(a, e); }
ONTO(plus, low(a) + low(b)) ONTO(minus, low(a) - low(b)) ONTO(from, low(b) - low(a)) ONTO(times, low(a) * low(b)) ONTO(over, low(a) / low(b))
ONTO(root, __builtin_sqrtf(low(a))) ONTO(other, __builtin_sqrtf(low(b))) ONTO(cut, (float)b) ONTO(put, low(b))
static __attribute__((noinline)) double kept(double* a, double b) { return onto(*a, low(*a) - low(b)); }
static __attribute__((noinline)) double fetched(double a, double* b) { return onto(a, low(a) - low(*b)); }
static double (*volatile merges[])(double, double) = {plus, minus, from, times, over, root, other, cut, put};
static double (*volatile first)(double*, double) = kept;
static double (*volatile second)(double, double*) = fetched;
static double (*volatile two[])(double, double) = {add, less};
static double (*volatile one[])(double) = {narrow, widen, turned, size};
static __attribute__((noinline)) double thrice(double a, double* to) { to[0] = held((float)a); to[1] = held((float)(a * 2)); return held((float)(a * 4)); }
static double (*volatile narrows)(double, double*) = thrice;
static double (*volatile keeps)(double, double*) = both;

int main(void) {
    double a = raw(0xfffe12343fc00000ull), b = raw(0xdeadbeef40200000ull), to = 0;
    if (bits(two[0](a, b)) != 0x40800000u || bits(two[1](a, b)) != 0x3f800000u) return 1;
    if (bits(one[0](-1.5)) != 0xbfc00000u || one[1](b) != 2.5) return 2;
    if (bits(one[2](a)) != 0xfffe1234bfc00000ull || bits(one[3](raw(0xfffe1234bfc00000ull))) != 0x3fc00000u) return 3;
    static const u32 want[] = {0x41500000, 0xc0a00000, 0x40a00000, 0x42100000, 0x3ee38e39, 0x40000000, 0x40400000, 0x3f800000, 0x41100000};
    double four = raw(0xfffe123440800000ull), nine = raw(0x3ff0000041100000ull);
    for (int k = 0; k < 9; k++) if (bits(merges[k](four, nine)) != (0xfffe123400000000ull | (want[k] + (k == 7 ? 2 : 0)))) return 10 + k;
    if (bits(first(&four, nine)) != 0xfffe1234c0a00000ull || bits(second(four, &nine)) != 0xfffe1234c0a00000ull) return 5;
    double pair[2];
    if (bits(narrows(-1.5, pair)) != 0xc0c00000u || bits(pair[0]) != 0xbfc00000u || bits(pair[1]) != 0xc0400000u) return 6;
    u32 three[3] = {0xffffffffu, 1, 2};
    if (bits(moves(a, three)) != 0xffffffffu || three[1] != 0x3fc00000u || three[2] != 2) return 4;
    return bits(keeps(a, &to)) != 0x40100000u || bits(to) != bits(a);
}
