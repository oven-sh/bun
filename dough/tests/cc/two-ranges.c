// Tests of two numbers against the same constant, and two of one number.
#define ALL(X) X(<, 16u) X(<=, 15u) X(<, 17u) X(>=, -16u) X(>, -17u) X(>=, -17u) X(<, 0) X(>=, 0) X(>, -1) X(<=, -1) X(==, 0) X(==, -1) X(!=, 0) \
    X(!=, -1) X(>, 0) X(<=, 0) X(<, 0x80000000u) X(>=, 0x80000000u) X(>, 15u) X(<, -16u) X(<=, 0x7fffffffu) X(<, 16) X(>=, -16)
#define AT_ONCE(cc, k) n = n * 5 + (a cc k && b cc k) * 2 + (a cc k || b cc k);
#define IN_TURN(cc, k) x = a cc k, y = b cc k, n = n * 5 + (x & y) * 2 + (x | y);
__attribute__((noinline)) static unsigned long atOnce(int a, int b) {
    unsigned long n = 0;
    ALL(AT_ONCE)
    return n * 9 + (a < -16 || a > 16) + 2 * (b == 3 || a < 0 || a > 15) + 4 * (b != 0 && a > -17 && a < 17);
}
__attribute__((noinline)) static unsigned long inTurn(volatile int a, volatile int b) {
    unsigned long n = 0;
    volatile int x, y;
    ALL(IN_TURN)
    return n * 9 + (a < -16 || a > 16) + 2 * (b == 3 || a < 0 || a > 15) + 4 * (b != 0 && a > -17 && a < 17);
}

int main(void) {
    static const int all[] = { 0, 1, 3, 15, 16, 17, -1, -15, -16, -17, -18, 0x7fffffff, -0x7fffffff - 1 };
    for (int i = 0; i < 13; i++)
        for (int k = 0; k < 13; k++)
            if (atOnce(all[i], all[k]) != inTurn(all[i], all[k])) return 1;
    return 0;
}
