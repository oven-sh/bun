// Loops over values that lie between each other, and that get narrower on the way
#include <math.h>
typedef unsigned char u8;
typedef signed char i8;
typedef unsigned short u16;
typedef short i16;
typedef unsigned u32;
typedef unsigned long long u64;
enum { MOST = 67 };

// A name, what is written and how many in a turn, what is read and how many, what a turn does
#define ALL(F) \
    F(gray, u8, 1, u8, 3, d[0] = (a[0] * 77 + a[1] * 150 + a[2] * 29 + 128) >> 8) F(largest, u16, 1, u8, 2, d[0] = a[0] * 255 + a[1] * 256) \
    F(withSign, i16, 1, i8, 2, d[0] = a[0] * -128 + a[1] * 127) F(tooLarge, i16, 1, i8, 2, d[0] = a[0] * 128 + a[1] * -129) F(topBit, i16, 1, i8, 3, d[0] = a[0] * -32763 + a[2]) \
    F(mean, i16, 1, i16, 2, d[0] = (a[0] + a[1]) / 2) F(rounded, u16, 1, u32, 2, d[0] = (a[0] + 8) >> 4) F(notQuite, u16, 1, u32, 1, d[0] = (a[0] + 9) >> 4) \
    F(beyond, u8, 1, i16, 1, d[0] = a[0] >> 9) F(upperSum, u16, 1, u32, 2, d[0] = (a[0] + a[1]) >> 16) F(upperGap, u32, 1, u64, 2, d[0] = (a[0] - a[1]) >> 32) \
    F(swapped, u16, 2, u16, 2, u16 t = a[0]; d[0] = a[1], d[1] = t) F(filled, u8, 4, u8, 3, d[0] = a[2], d[1] = a[1], d[2] = a[0], d[3] = 255) \
    F(dropped, u8, 3, u8, 4, d[0] = a[0], d[1] = a[1], d[2] = a[2]) F(twice, u32, 4, u32, 2, d[0] = d[2] = a[0], d[1] = d[3] = a[1] + 1) F(last, u32, 1, u32, 3, d[0] = a[2]) \
    F(turned, u64, 3, u64, 3, d[0] = a[1] + 1, d[1] = a[2] ^ a[0], d[2] = a[0]) F(product, float, 2, float, 4, d[0] = a[0] * a[2] - a[1] * a[3], d[1] = a[0] * a[3] + a[1] * a[2]) \
    F(widened, u32, 2, u8, 4, d[0] = a[1] + a[3], d[1] = a[0] * a[2]) F(eighth, u8, 1, u8, 8, d[0] = a[5]) F(quarters, double, 1, double, 4, d[0] = a[0] - a[2] + a[3]) \
    F(muchWider, u32, 1, u8, 1, d[0] = a[0] * 70000) F(stillWider, u64, 1, u8, 1, d[0] = a[0] * 70000ull) F(signGoesAlong, u64, 1, i8, 1, d[0] = a[0] * 8 + 1) F(fromShort, u64, 1, i16, 1, d[0] = a[0] ^ 5) \
    F(limited, i16, 1, int, 1, int x = a[0] >> 9; d[0] = x > 32767 ? 32767 : x < -32768 ? -32768 : x) F(toByte, u8, 1, i16, 2, int x = a[1] >> 5; d[0] = x > 255 ? 255 : x < 0 ? 0 : x) \
    F(farShift, i8, 1, i16, 1, int x = a[0] >> 11; d[0] = x > 9 ? 9 : x) F(truth, i8, 1, double, 2, d[0] = !(a[0] < a[1])) F(truths, u8, 1, u32, 3, d[0] = a[0] != a[1] >> 31 & a[2] >= a[0]) \
    F(number, double, 1, u64, 2, d[0] = (double)a[0] + (double)(long)a[1]) F(dot, u32, 0, u8, 2, d[0] += a[0] * a[1]) F(dotWithSign, u32, 0, i8, 2, d[0] += a[0] * a[1]) \
    F(whole, int, 4, float, 1, d[0] = floorf(a[0] / 4 - 99), d[1] = ceilf(a[0] / 4 - 99), d[2] = roundf(a[0] / 4 - 99), d[3] = rintf(a[0] / 4 - 99)) \
    F(wholeOfDouble, long, 2, double, 1, d[0] = round(a[0] / -8), d[1] = (u32)floor(a[0] / 8)) F(extremes, float, 3, float, 3, d[0] = fmaxf(a[0], a[1]), d[1] = fminf(a[1], a[2]), d[2] = fmaf(a[0], a[1], a[2]))

#define BOTH(name, D, many, A, each, ...) \
    __attribute__((noinline)) static void name(D* to, const A* from, int n) { for (long i = 0; i < n; i++) { D* d = to + i * many; const A* a = from + i * each; __VA_ARGS__; } } \
    static void name##Slowly(D* to, const A* from, int n) { for (volatile long i = 0; i < n; i++) { D* d = to + i * many; const A* a = from + i * each; __VA_ARGS__; } }
ALL(BOTH)

__attribute__((noinline)) static int onTheStack(const u8* a, int n) {
    u8 own[3 * MOST] = { 1, 2, 3 };
    for (int i = 0; i < n; i++) own[3 * i] = a[i], own[3 * i + 1] = a[i] + 1, own[3 * i + 2] = a[i] ^ 7;
    int sum = own[1];
    for (int i = 0; i < n; i++) sum += own[3 * i] * own[3 * i + 2];
    return sum;
}

__attribute__((noinline)) static u32 down(const u8* a, int last) {
    u32 sum = 0;
    for (int i = last; i >= 0; i--) sum = sum * 3 + a[i * 5];
    return sum;
}

int main(void) {
    static u64 room[3][8 * MOST];
    u32 seed = 3;
    for (int n = 0; n <= MOST; n++) {
#define TRY(name, D, many, A, each, ...) \
    for (int i = 0; i < MOST * each; i++) ((A*)room[0])[i] = (A)0.5 ? (int)((seed = seed * 1103515245 + 12345) >> 20) : (A)((seed = seed * 1103515245 + 12345) * 0x9e3779b97f4a7c15 >> 7); \
    name((D*)room[1], (A*)room[0], n), name##Slowly((D*)room[2], (A*)room[0], n); \
    if (__builtin_memcmp(room[1], room[2], sizeof *room)) return 1; \
    __builtin_memcpy(room[1], room[0], sizeof *room), __builtin_memcpy(room[2], room[0], sizeof *room); \
    if (sizeof(D) == sizeof(A)) name((D*)room[1] + n % 5, (A*)room[1], n), name##Slowly((D*)room[2] + n % 5, (A*)room[2], n); \
    if (__builtin_memcmp(room[1], room[2], sizeof *room)) return 2;
        ALL(TRY)
        const u8* a = (u8*)room[0];
        int sum = n ? (u8)(a[0] + 1) : 2;
        for (volatile int i = 0; i < n; i++) sum += a[i] * (a[i] ^ 7);
        if (onTheStack(a, n) != sum) return 3;
        u32 other = 0;
        for (volatile int i = n - 1; i >= 0; i--) other = other * 3 + a[i * 5];
        if (down(a, n - 1) != other) return 4;
    }
    return 0;
}
