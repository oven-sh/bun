// Loops that go through the bits of a number are skipped. What is volatile cannot be.
typedef unsigned u32;
typedef unsigned long u64;
#define BOTH(name, T, isLeftOut, ...) \
    __attribute__((noinline)) static u64 name(T x, u32 y) { T p = 1; u32 m = 0; int s = y & 63; __VA_ARGS__ return x * 5ul + y * 3ul + m + p + s; } \
    static u64 name##Slowly(volatile T x, u32 y) { volatile T p = 1; u32 m = 0; volatile int s = y & 63; __VA_ARGS__ return x * 5ul + y * 3ul + m + p + s; } \
    static int name##Differs(T x, u32 y) { return !(isLeftOut) && name(x, y) != name##Slowly(x, y); }
BOTH(needed, u32, 0, while (x) x >>= 1, m++;)
BOTH(neededOnce, u64, 0, do m += 3, y >>= 1; while (x >>= 1);)
BOTH(aboveSeven, int, 0, while (x > 7) x /= 2, m--;)
BOTH(downToOne, u64, !x, while (x != 1) m += x & 1, x >>= 1;)
BOTH(set, u64, 0, for (; x; x >>= 1) m += x & 1;)
BOTH(setButKept, u64, 0, while (x > 1) m += x & 1, x >>= 1;)
BOTH(lowest, u32, 0, for (; x; x &= x - 1) m++;)
BOTH(zeros, u64, !(x >> 2), while (!(x & 4)) x >>= 1, m++;)
BOTH(ones, u32, 0, while (x & 1) x >>= 1, m++;)
BOTH(leading, u32, !(x & 0xffff), while (!(x & 0x8000)) x <<= 1, m++;)
BOTH(leadingOnes, long, 0, while (x < 0) x = (u64)x << 1, m++;)
BOTH(power, u32, x > 1u << 31, while (p < x) p <<= 1, m++;)
BOTH(powerByShift, u64, x > 1ul << 63, s = 0; while (1ul << s < x) s++;)
BOTH(upTo, u32, !x, while (x < 256) x <<= 1, m++;)
BOTH(roundUp, u32, !x, while (!(x >> (s & 31) & 1)) s++;)
BOTH(roundDown, u64, !~x, do s--; while (x & 1ul << (s & 63));)
int main(void) {
    u64 seed = 1;
    for (int i = 0; i < 20000; i++) {
        seed = seed * 6364136223846793005ul + 1442695040888963407ul;
        u64 all[] = { seed >> i % 64, seed << i % 64, ~(seed >> i % 64), 1ul << i % 64, (1ul << i % 64) - 1, (1ul << i % 64) + 1, 0, -1ul }, x = all[i / 64 % 8];
        u32 y = seed >> 20;
        if (neededDiffers(x, y) | neededOnceDiffers(x, y) | aboveSevenDiffers(x, y) | downToOneDiffers(x, y) | setDiffers(x, y)) return 1;
        if (setButKeptDiffers(x, y) | lowestDiffers(x, y) | zerosDiffers(x, y) | onesDiffers(x, y) | leadingDiffers(x, y)) return 2;
        if (leadingOnesDiffers(x, y) | powerDiffers(x, y) | powerByShiftDiffers(x, y) | upToDiffers(x, y)) return 3;
        if (roundUpDiffers(x, y) | roundDownDiffers(x, y)) return 4;
    }
}
