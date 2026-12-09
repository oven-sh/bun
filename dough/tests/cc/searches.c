// Loops that choose where to look next by what they have loaded.
typedef long long i64;
typedef unsigned long long u64;
typedef unsigned u32;
#define APART __attribute__((noinline))
static u64 sum;
static void see(u64 v) { sum = sum * 1000003 + v; }
struct Row { u32 key; u32 value; u64 more; };

APART i64 lower(const int* a, i64 n, int x) {
  i64 lo = 0, hi = n - 1;
  while (lo <= hi) { i64 m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m - 1; }
  return lo;
}
APART i64 found(const int* a, i64 n, int x) {
  i64 lo = 0, hi = n - 1;
  while (lo <= hi) { i64 m = (lo + hi) >> 1; if (a[m] == x) return m; if (a[m] < x) lo = m + 1; else hi = m - 1; }
  return -1;
}
APART int narrow(const int* a, int n, int x) {
  int lo = 0, hi = n;
  while (lo < hi) { int m = lo + (hi - lo) / 2; if (a[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}
APART u32 rows(const struct Row* a, u32 n, u32 x) {
  u32 lo = 0, hi = n;
  while (lo < hi) { u32 m = (lo + hi) >> 1; if (a[m].key < x) lo = m + 1; else hi = m; }
  return lo < n ? a[lo].value : 7;
}
APART i64 doubles(const double* a, i64 n, double x) {
  i64 lo = 0, hi = n - 1;
  while (lo <= hi) { i64 m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m - 1; }
  return lo;
}
// The middle is wanted behind the loop, and is not computed in each turn.
APART i64 last(const int* a, i64 n, int x, int skip) {
  i64 lo = 0, hi = n - 1, m = -5;
  for (int turn = 0; lo <= hi; turn++) { if (turn == skip) { see(m); continue; } m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m - 1; }
  return m * 3 + lo;
}
APART i64 checked(const int* a, u64 n, int x) {
  i64 lo = 0, hi = n;
  while (lo <= hi) { i64 m = (lo + hi) >> 1; if ((u64)m >= n) return -m; if (a[m] < x) lo = m + 1; else hi = m - 1; }
  return lo;
}
APART const int* pointers(const int* p, const int* q, int x) {
  while (p < q) { const int* m = p + ((q - p) >> 1); if (*m < x) p = m + 1; else q = m; }
  return p;
}
APART u64 halves(const int* a, u64 size, int x) {
  u64 base = 0;
  while (size > 1) { u64 half = size / 2, middle = base + half; base = a[middle] > x ? base : middle; size -= half; }
  return base;
}
APART u64 tree(const int* a, u64 n, int x) {
  u64 k = 1;
  while (k < n) k = a[k] < x ? 2 * k + 1 : (k << 1) ^ 0;
  return k;
}
APART i64 both(const int* a, const int* b, i64 n, int x, int y) {
  i64 lo = 0, hi = n - 1, low = 0, high = n - 1;
  while (lo <= hi && low <= high) {
    i64 m = (lo + hi) >> 1, k = (low + high) >> 1;
    if (a[m] < x) lo = m + 1; else hi = m - 1;
    if (b[k] > y) high = k - 1; else low = k + 1;
  }
  return lo * 1000 + low;
}
APART i64 writes(int* a, i64 n, int x) {
  i64 lo = 0, hi = n - 1;
  while (lo <= hi) { i64 m = (lo + hi) >> 1; int v = a[m]; a[m] = v ^ 1; if (v < x) lo = m + 1; else hi = m - 1; }
  return lo;
}
static int a[300], b[300];
static double d[300];
static struct Row r[300];
int main(void) {
  for (int i = 0; i < 300; i++) a[i] = i * 4 - 100, b[i] = i * 6, d[i] = i * 1.5, r[i] = (struct Row){i * 5, i ^ 9, i};
  for (int n = 0; n <= 300; n += n < 12 ? 1 : 41)
    for (int x = -110; x < 1200; x += 7) {
      see(lower(a, n, x)), see(found(a, n, x)), see(narrow(a, n, x)), see(rows(r, n, x)), see(doubles(d, n, x * 0.5));
      see(last(a, n, x, x & 7)), see(checked(a, n, x)), see(pointers(a, a + n, x) - a), see(tree(a, n, x)), see(halves(a, n, x));
      see(both(a, b, n, x, 900 - x)), see(writes(b, n, x));
    }
  return sum != 8680380488355773059ull;
}
