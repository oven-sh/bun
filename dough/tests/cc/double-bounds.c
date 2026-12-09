// A counter that is compared with a double is compared with an integer.
#define LOOP(name, type, first, test, step) \
    __attribute__((noinline)) static int name(double n) { int turns = 0; for (type i = first; (test) && turns < 9; step) turns++; return turns; }
LOOP(below, int, -2, i < n, i++)
LOOP(upTo, int, -2, i <= n, i++)
LOOP(notFrom, int, -2, !(i >= n), i++)
LOOP(above, int, 2, i > n, i--)
LOOP(downTo, int, 2, n <= i, i--)
LOOP(notBelow, int, 2, !(n > i), i--)
LOOP(last, int, 2147483645, i < n && i != 2147483647, i++)
LOOP(inexact, long, 9007199254740991, i < n, i++)
static volatile double all[] = { 0, -0.0, 0.5, -0.5, 3, -3, 1e300, -1e300, 1 / 0.0, -1 / 0.0, 0 / 0.0, 2147483645.5, 9007199254740996.0 };
static const char wanted[][9] = { "23223300", "23223300", "33322200", "22233300", "56500000", "00056600", "99900029", "00099900", "99900029",
    "00099900", "00900900", "99900010", "99900024" };
int main(void) {
    int (*loops[])(double) = { below, upTo, notFrom, above, downTo, notBelow, last, inexact };
    for (int k = 0; k < 13; k++) for (int f = 0; f < 8; f++) if (loops[f](all[k]) != wanted[k][f] - '0') return 1 + k * 8 + f;
    return 0;
}
