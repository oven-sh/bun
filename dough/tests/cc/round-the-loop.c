// What goes from one turn of a loop to the next: wide choices among narrow numbers, what has been tested, a place that is chosen late.
#define APART __attribute__((noinline)) static
APART long most(const int* a, int n, long m) { for (int i = 0; i < n; i++) { long p = a[i]; m = m < p ? p : m; } return m; }
APART long least(const int* a, int n) { long m = a[0]; for (int i = 1; i < n; i++) { long p = a[i]; if (p < m) m = p; } return m; }
APART long leastWithoutSign(const int* a, int n) {
    long m = -1;
    for (int i = 0; i < n; i++) { long p = a[i]; m = (unsigned long)p < (unsigned long)m ? p : m; }
    return m;
}
APART long mixed(const int* a, int n) {
    long m = 0;
    for (int i = 0; i < n; i++) { long p = i & 1 ? (long)a[i] : (long)(unsigned)a[i]; m = m < p ? p : m; }
    return m;
}
APART int upTo(const unsigned char* a, int n, int s) {
    for (int i = 0; i < n; i++) {
        int more = 0;
        if (a[i] & 1) more = a[i];
        s += more;
        if ((unsigned)((s >> 8) + 1) > 1) return -i;
    }
    return s;
}
APART int before(const unsigned char* a, unsigned n) { int s = 0; for (unsigned i = 0; i < n; i++) if (i) s += a[i - 1] * a[i]; return s; }
APART int down(int** a, long n) {
    long at = 0;
    for (long c = 1; c + 1 < n; c = 2 * at + 1) at = *a[c + 1] < *a[c] ? c + 1 : c;
    return at;
}
int main(void) {
    int a[9] = { 3, -7, -2, 2147483647, 0, -2147483647 - 1, 9, 1, 4 }, *to[9];
    unsigned char bytes[6] = { 2, 201, 4, 51, 6, 7 };
    for (int k = 0; k < 9; k++) to[k] = a + k;
    if (most(a, 3, -9) != 3 || most(a, 9, 0) != 2147483647 || most(a, 9, 1l << 40) != 1l << 40 || least(a, 9) != -2147483648l) return 1;
    if (leastWithoutSign(a + 1, 2) != -7 || leastWithoutSign(a, 9) != 0 || mixed(a, 3) != 4294967294) return 2;
    if (upTo(bytes, 5, 0) != 252 || upTo(bytes, 6, 0) != -5 || upTo(bytes + 2, 1, 300) != 0 || upTo(bytes, 6, -250) != 9) return 3;
    return before(bytes, 3) != 1206 || before(bytes, 0) != 0 || down(to, 9) != 4 || down(to + 1, 8) != 4;
}
