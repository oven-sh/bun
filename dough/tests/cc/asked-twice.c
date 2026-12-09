// A test that is made again, with ways that bring the same or something else.
typedef unsigned long long u64;
typedef unsigned u32;
volatile u32 one = 1;
u64 sum;
u32 state;
struct Two { u64 a, b, c; };
__attribute__((noinline)) void note(u64 x) { sum = (sum ^ x) * 0x100000001b3ull; }
__attribute__((noinline, const)) u32 slow(u32 x) { return x * 77 + (x >> 3); }
__attribute__((noinline, const)) u32 other(u32 x) { return x * 79; }
__attribute__((noinline)) u32 reads(u32 x) { return x + state; }
__attribute__((noinline)) u32 writes(u32 x) { return state += x; }
__attribute__((noinline)) u32 whole(struct Two x) { return x.a + x.c; }
#define RARE(c) __builtin_expect(c, 0)
#define CASE(name, first, between, second) __attribute__((noinline)) void name(u32 x, u32 y) { \
    struct Two t = { x, y, 3 }; u32 a = first; note(a); between; u32 b = second; note(b + t.a); }
CASE(same, RARE(x > 5) ? slow(x) : x + 1, state++, RARE(x > 5) ? slow(x) : x + 1)
CASE(turned, RARE(x > 5) ? slow(x) : y, state++, !RARE(x > 5) ? slow(x) : y)
CASE(callee, RARE(x > 5) ? slow(x) : y, state++, RARE(x > 5) ? other(x) : y)
CASE(argument, RARE(x > 5) ? slow(x) : y, state++, RARE(x > 5) ? slow(y) : y)
CASE(test, RARE(x > 5) ? slow(x) : y, state++, RARE(x > 6) ? slow(x) : y)
CASE(usual, RARE(x > 5) ? slow(x) : y, state++, RARE(x > 5) ? slow(x) : y + 1)
CASE(behind, RARE(x > 5) ? slow(x) + 1 : y, state++, RARE(x > 5) ? slow(x) + 2 : y)
CASE(reading, RARE(x > 5) ? reads(x) : y, state++, RARE(x > 5) ? reads(x) : y)
CASE(writing, RARE(x > 5) ? writes(x) : y, state++, RARE(x > 5) ? writes(x) : y)
CASE(copied, RARE(x > 5) ? whole(t) : y, t.c += y, RARE(x > 5) ? whole(t) : y)
CASE(changed, RARE(x > 5) ? slow(x) : y, x += y & 1, RARE(x > 5) ? slow(x) : y)
CASE(apart, y & 1 ? (RARE(x > 5) ? slow(x) : y) : 4, state++, RARE(x > 5) ? slow(x) : y)
CASE(both, x > 5 ? slow(x) : other(y), state++, x > 5 ? slow(x) : other(y))
__attribute__((noinline)) void turns(u32 x, u32 y) {
    for (u32 i = 0; i < y; i++, x += 2) {
        u32 a = RARE(x > 9) ? slow(x) : i;
        if (a & 1) note(a);
        note(RARE(x > 9) ? slow(x) : i);
    }
}

int main(void) {
    for (u32 x = 0; x < 9; x += one)
        for (u32 y = 0; y < 5; y += one)
            same(x, y), turned(x, y), callee(x, y), argument(x, y), test(x, y), usual(x, y), behind(x, y), reading(x, y), writing(x, y),
                copied(x, y), changed(x, y), apart(x, y), both(x, y), turns(x, y);
    return sum != 18289278946845850178ull;
}
