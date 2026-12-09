// Numbers of 32 bits with a sign that are divided as numbers of 64.
#define APART __attribute__((noinline))
APART long long over(int a, int b) { return (long long)a / (long long)b; }
APART long long left(int a, int b) { return (long long)a % (long long)b; }
APART int cut(int a, int b) { return (int)((long long)a / (long long)b); }
APART long long byShort(int a, unsigned short b) { return (long long)a / ((long long)b + 1); }
APART long long byNegative(int a, unsigned short b) { return (long long)a % (-2 - (long long)b); }
APART long long wide(volatile long long* a, volatile long long* b, int isLeft) { return isLeft ? *a % *b : *a / *b; }

int main(void) {
    static const int all[] = {-2147483647 - 1, -2147483647, -65536, -7, -2, -1, 0, 1, 2, 7, 65535, 2147483646, 2147483647};
    for (int i = 0; i < 13; i++)
        for (int k = 0; k < 13; k++) {
            volatile long long a = all[i], b = all[k], c = (unsigned short)all[k] + 1, d = -2 - (unsigned short)all[k];
            if (byShort(all[i], all[k]) != wide(&a, &c, 0) || byNegative(all[i], all[k]) != wide(&a, &d, 1)) return 1;
            if (all[k] == 0) continue;
            if (over(all[i], all[k]) != wide(&a, &b, 0) || left(all[i], all[k]) != wide(&a, &b, 1)) return 2;
            if (cut(all[i], all[k]) != (int)wide(&a, &b, 0)) return 3;
        }
    return over(-2147483647 - 1, -1) != 2147483648ll;
}
