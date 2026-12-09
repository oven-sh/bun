// A single that is widened only to be compared with a number, or to be made whole, is taken as it is.
#define APART __attribute__((noinline)) static
#define WAYS(x, c) (((x) < (c)) | ((x) <= (c)) << 1 | ((x) > (c)) << 2 | ((x) >= (c)) << 3 | ((x) == (c)) << 4 | ((x) != (c)) << 5 | ((c) < (x)) << 6 | !((x) < (c)) << 7)
#define EACH(F) F(0, 0.0) F(1, -0.0) F(2, 0.1) F(3, 0.10000000149011612) F(4, 16777217.0) F(5, 2147483648.0) F(6, -2147483649.0) F(7, 1e39) F(8, __builtin_inf()) \
    F(9, 1.401298464324817e-45) F(10, 7e-46) F(11, __builtin_nan("")) F(12, 3.4028234663852886e38)
#define WITH(k, c) APART int with##k(float x) { return WAYS((double)x, c); }
EACH(WITH)
APART int ways(double x, double c) { return WAYS(x, c); }
APART long whole(float x) { return (long)(double)x; }
APART int shortly(float x) { return (int)(double)x; }
APART unsigned long unsignedly(float x) { return (unsigned long)(double)x; }
static const unsigned bits[] = { 0, 0x80000000, 1, 0x80000001, 0x007fffff, 0x3dcccccc, 0x3dcccccd, 0x4b800000, 0x4b800001, 0x4effffff, 0x4f000000, 0xcf000000, 0xcf000001,
    0x5effffff, 0x5f000000, 0x5f7fffff, 0x7f7fffff, 0x7f800000, 0xff800000, 0x7fc00000, 0xffc00001 };
int main(void) {
    for (unsigned i = 0; i < sizeof bits / 4; i++) {
        union { unsigned bits; float x; } u = { bits[i] };
        volatile double wide = u.x;
#define CHECK(k, c) { volatile double number = c; if (with##k(u.x) != ways(wide, number)) return 1 + k; }
        EACH(CHECK)
        if (wide >= -0x1p31 && wide < 0x1p31 && shortly(u.x) != (int)wide) return 20;
        if (wide >= -0x1p63 && wide < 0x1p63 && whole(u.x) != (long)wide) return 21;
        if (wide > -1 && wide < 0x1p64 && unsignedly(u.x) != (unsigned long)wide) return 22;
    }
    return 0;
}
