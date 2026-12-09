// An address that only goes along with a loop is still found by a collector that is called behind it. clang does not promise it.
typedef unsigned long u64;
#define APART __attribute__((noinline))
static unsigned char room[3][4096];
static u64* top;
volatile long thrown;
APART static unsigned char* fresh(void) { unsigned char* p = room[1]; for (int i = 0; i < 64; i++) p[i] = 1; __asm__ volatile("" : "+r"(p)); return p; }
static void look(u64* w) {
  while (w < top && *w - (u64)room - 4096 >= 64) w++;
  for (int i = 0; w == top && i < 64; i++) room[1][i] = 0;
}
static void (*volatile looks)(u64*) = look;
APART static void collects(void) {
  u64 r[12] = { 0 }, *w = r;
#ifdef __aarch64__
  __asm__ volatile("stp x19,x20,[%0]\nstp x21,x22,[%0,#16]\nstp x23,x24,[%0,#32]\nstp x25,x26,[%0,#48]\nstp x27,x28,[%0,#64]\nstr x29,[%0,#80]" : "+r"(w)::"memory");
#else
  __asm__ volatile("movq %%rbx,(%0); movq %%rbp,8(%0); movq %%r12,16(%0); movq %%r13,24(%0); movq %%r14,32(%0); movq %%r15,40(%0)" : "+a"(w)::"memory");
#endif
  looks(w);
}
#define KEEPS(name, loop) APART long name(long n, const long* stop, const char* q) { unsigned char* p = fresh(); loop; collects(); if (thrown) return 0; return *p; }
KEEPS(down, do (p++, n--); while (stop[n & 7] != n))
KEEPS(up, n += 1000; do (p++, n++); while (stop[n & 7] != n - 1016))
KEEPS(beside, do (p++, q++); while (*q))
KEEPS(fromZero, n = 0; do (p++, n++); while (stop[n & 7] != n))
KEEPS(shortened, long s = 0; while (n > 5 && (s += n) != *stop) (p += 3, n -= 3); collects(); while (--n > 0) if (!p[n]) return 0)
KEEPS(narrow, long s = 0; int m = n; while (m > 5 && (s += m) != *stop) (p += 3, m -= 3); collects(); for (long i = m - 1; i > 0; i--) if (!p[i]) return 0)
int main(int count, char** words) {
#ifdef __clang__
  return 0;
#endif
  static const long stop[] = { 56, 9, 9, 9, 52, 9, 9, 9 };
  top = __builtin_frame_address(0);
  return down(64, stop, "") + up(64, stop, "") + beside(0, stop, "twelve signs") + fromZero(0, stop, "") + shortened(64, stop, "") + narrow(64, stop, "") != 6;
}
