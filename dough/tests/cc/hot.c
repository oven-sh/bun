// That a function is hot changes nothing in how it is called.
#define WITH(name, how) \
    __attribute__((noinline, how)) static long name(long a, long b, long c, long d, long e, long f, long g) __attribute__((hot)); \
    __attribute__((noinline, how)) static long name(long a, long b, long c, long d, long e, long f, long g) { \
        long s = 0; \
        for (long k = 0; k < a; k++) s += (b ^ k) * c + (d - k) * e + (f | k) * g + seen[k & 3]; \
        return s; \
    } \
    static long __attribute__((how)) (*volatile name##At)(long, long, long, long, long, long, long) = name;
static volatile long seen[8] = { 1, 2, 3, 4, 5, 6, 7, 8 };
WITH(plain, unused)
WITH(swift, swiftcall)
WITH(none, preserve_none)
WITH(most, preserve_most)
WITH(all, preserve_all)
#define BOTH(name) (name(3, a, b, c, d, e, f) + name##At(2, f, e, d, c, b, a))
int main(void) {
    long a = seen[0], b = seen[1], c = seen[2], d = seen[3], e = seen[4], f = seen[5];
    long want = BOTH(plain);
    if (want != 234 || BOTH(swift) != want || BOTH(none) != want || BOTH(most) != want || BOTH(all) != want) return 1;
    return a + b * 10 + c * 100 + d * 1000 + e * 10000 + f * 100000 != 654321;
}
