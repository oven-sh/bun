// A sum of two registers and a number is made in two steps in a loop, unless a comparison is still to be looked at.
__attribute__((noinline)) static int chain(const int* a, int n) {
    int x = 0, seen = 0;
    for (int i = 0; i < n; i++) {
        int isLess = a[i] < x, y = x + a[i] + 7;
        x = (isLess ? y : y + seen * 4 + 1000) & 0xffff;
        seen += isLess;
    }
    return x * 8 + seen;
}
int main(void) {
    int a[5] = { 3, 1, 5000, 1, 5 };
    return chain(a, 5) != (1010 + 8 + 6011 + 8 + 12) * 8 + 3;
}
