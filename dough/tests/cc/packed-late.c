// A number is wanted in both lanes ahead of the place where it is loaded together with its neighbour.
#define APART __attribute__((noinline))
APART void sums(double* restrict to, const double* restrict a, const double* restrict b) {
    double t0 = (a[0] + b[0] * b[5]) + a[0];
    double t1 = (a[0] + b[3] / b[4]) + a[1];
    to[0] = t0;
    to[1] = t1;
}

int main(void) {
    static double a[2] = {1, 20}, b[6] = {2, 0, 0, 12, 4, 3}, to[2];
    sums(to, a, b);
    return to[0] != 8 || to[1] != 24;
}
