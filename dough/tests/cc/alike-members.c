// Members that are treated alike are read and written in a row, unless the rows overlap by less than a turn.
#include <string.h>
typedef unsigned short u16;
#define BOTH(name, ...) \
    __attribute__((noinline)) static void name(u16* d, const u16* a, int n) { __VA_ARGS__ } \
    __attribute__((noinline)) static void name##InTurn(volatile u16* d, const volatile u16* a, int n) { __VA_ARGS__ }
BOTH(up, for (int i = 0; i < n; i++) d[3 * i + 2] = a[3 * i + 2] * 3, d[3 * i] = a[3 * i] * 3, d[3 * i + 1] = a[3 * i + 1] * 3;)
BOTH(down, for (int i = n; i--;) d[2 * i] = a[2 * i] + 1, d[2 * i + 1] = a[2 * i + 1] + 1;)
BOTH(first, for (int i = 0; i < n; i++) { u16 x = a[2 * i], y = a[2 * i + 1]; d[2 * i] = ~x, d[2 * i + 1] = ~y; })
BOTH(next, for (int i = 0; i < n; i++) d[2 * i + 1] = d[2 * i + 2] + a[2 * i + 1], d[2 * i] = d[2 * i + 1] + a[2 * i];)
BOTH(some, for (int i = 0; i < n; i++) { if (a[i] & 1) d[i] = a[i]; d[i + 200] = 7; d[i] += 3; })

int main(void) {
    static u16 one[700], other[700];
    void (*all[])(u16*, const u16*, int) = { up, down, first, next, some };
    void (*inTurn[])(volatile u16*, const volatile u16*, int) = { upInTurn, downInTurn, firstInTurn, nextInTurn, someInTurn };
    for (int k = 0; k < 5; k++)
        for (int by = -70; by <= 70; by++)
            for (int n = 0; n < 100; n += 11) {
                for (int i = 0; i < 700; i++) one[i] = other[i] = i * 40503 >> 3;
                all[k](one + 100, one + 100 + by, n), inTurn[k](other + 100, other + 100 + by, n);
                if (memcmp(one, other, sizeof one)) return 1 + k;
            }
    return 0;
}
