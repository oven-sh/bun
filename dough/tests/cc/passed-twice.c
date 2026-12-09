// A call is repeated on a way that is seldom taken, and only one of the two is inlined.
typedef unsigned long long u64;
typedef struct { u64 w[10]; } Big;
Big cell[2];
u64 seen;
__attribute__((noinline, cold)) static u64 rare(u64 a, unsigned b) { return seen += a * 3 + b; }
__attribute__((noinline)) static Big make(unsigned k) { Big it; for (int i = 0; i < 10; i++) it.w[i] = k * 100 + i; return it; }
static void give(Big* p, Big v) { for (int i = 0; i < 10; i++) *(volatile u64*)&p->w[i] = v.w[i]; }
__attribute__((noinline)) static Big both(unsigned k) {
  Big v = make(k);
  give(cell, v);
  if (__builtin_expect(k == 3, 0)) v.w[1] = rare(v.w[2], k);
  give(cell + 1, v);
  if (__builtin_expect(k == 3, 0)) return v;
  v.w[0]++;
  return v;
}
int main(void) {
  for (volatile unsigned k = 0; k < 6; k++) {
    Big it = both(k);
    for (int i = 1; i < 10; i++) if (it.w[i] != cell[1].w[i]) return 1;
  }
  return 0;
}
