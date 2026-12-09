// Two bytes that have changed places have no sign.
typedef unsigned short u16;
typedef unsigned long long u64;
#define SAME(x) (u64)({ double t = (double)x / 3 * 3; t > -2e9 && t < 2e9 ? (int)t : 5; })
#define ONE(k) (unsigned)(u16)(d[k] != 128 ? __builtin_bswap16(d[k]) : SAME(d[k])) | (unsigned)(u16)b[k]
__attribute__((noinline)) void some(u16* d, const u64* b, int n) {
  if (n < 6) return;
  b += n - 6;
  u16 t0 = ONE(0), t1 = ONE(1), t2 = ONE(2), t3 = ONE(3);
  d[0] = t0, d[1] = t1, d[2] = t2, d[3] = t3;
}
u16 d[4] = { 128, 0x1234, 0x12f4, 0xff80 };
u64 b[6] = { 0, 0, 1, 0 };
int main(void) {
  void (*volatile it)(u16*, const u64*, int) = some;
  it(d, b, 6);
  return !(d[0] == 128 && d[1] == 0x3412 && d[2] == 0xf413 && d[3] == 0x80ff);
}
