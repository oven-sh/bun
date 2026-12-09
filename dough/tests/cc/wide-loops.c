// A loop is there twice, and a program can say which is to run.
char __has_wide_vectors;
static unsigned a[300], b[300];
static __attribute__((noinline)) unsigned run(unsigned* d, const unsigned* s, int n, double* kept) {
    double x = *kept * 3; unsigned sum = 0;
    for (int i = 0; i < n; i++) sum += d[i] = (s[i] << (i & 7)) + 5;
    for (int i = 0; i < n; i++) d[i] ^= s[i];
    return *kept = x + 1, sum + d[n / 2];
}
int main(void) {
    for (volatile int i = 0; i < 300; i++) b[i] = i * 2654435761u;
    for (int n = 0; n < 300; n++) {
        double x = n, y = n;
        __has_wide_vectors = 0;
        unsigned narrow = run(a, b, n, &x);
        __has_wide_vectors = __builtin_cpu_supports("avx2");
        if (run(a, b, n, &y) != narrow || x != y || x != n * 3 + 1) return 1;
    }
    return 0;
}
