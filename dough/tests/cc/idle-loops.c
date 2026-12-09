// A loop of which nothing comes is left out, if it ends. What comes of the others is still there.
typedef unsigned u32;
typedef unsigned long u64;
#define APART __attribute__((noinline)) static
APART u64 up(u64 from, u64 to) { for (u64 i = from; i < to; i++) (void)0; return to - from; }
APART u64 down(long from, long to) { for (long i = from; i > to; i--) (void)0; return 2; }
APART u64 around(u64 from, u64 to) { u64 sum = 0; for (u64 i = from; i != to; i += 3) sum += i * i; return 3; }
APART u64 along(u64* all, u64 from, u64 to) { for (u64 i = from; i < to; i++) (void)&all[i]; return *all; }
APART u32 last(u32 from, u32 to) { u32 i = from; while (i < to) i++; return i; }
APART u32 summed(u32 from, u32 to) { u32 sum = 0; for (u32 i = from; i < to; i++) sum += i; return sum; }
APART u32 before(u32 from, u32 to) { u32 was = 7; for (u32 i = from; i < to; i++) was = i; return was; }
APART u32 stored(u32* at, u32 to) { for (u32 i = 0; i < to; i++) *at = i; return 0; }
APART u32 looked(volatile u32* at, u32 to) { for (u32 i = 0; i < to; i++) ++*at; return 0; }
int main(int count, char** given) {
    u64 much = 1000ul * count, one = 5;
#ifdef __OPTIMIZE__
    much <<= 50;
#endif
    if (up(1, much) != much - 1 || down(much, 0) != 2 || around(0, much * 3) != 3 || along(&one, 0, much) != 5) return 1;
    if (last(3, 9) != 9 || last(9, 3) != 9 || summed(1, 5) != 10 || before(2, 6) != 5 || before(6, 2) != 7) return 2;
    u32 a = 0, b = 0;
    stored(&a, 4), looked(&b, 6);
    return a != 3 || b != 6 ? 3 : 0;
}
