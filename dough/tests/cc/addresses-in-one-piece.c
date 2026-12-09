// A collector that searches the stack finds an address that shares its word with the numbers of another member. clang does not promise it.
typedef unsigned long u64;
typedef struct { void* p; } Far;
typedef struct { u64 boxed; } Any;
typedef struct { unsigned w; unsigned short x; unsigned char y, z; } Near;
typedef union { u64 all[3]; struct { char before[16], tag; }; union { struct { u64 n; Far it; } far; struct { u64 n; Near it; } near; struct { u64 n; Any it; } any; } u; } U;
#define APART __attribute__((noinline))
static char cells[64];
static u64* top;
static U rows[8];
static int missed;
APART void* fresh(int i) { char* p = cells + i; __asm__ volatile("" : "+r"(p)); return p; }
APART void clear(void) { char below[512] = { 0 }; __asm__ volatile("" ::"r"(below) : "memory"); }
APART void look(int count) {
  u64 r[6], *w = r;
  __asm__ volatile("movq %%rbx,(%0); movq %%rbp,8(%0); movq %%r12,16(%0); movq %%r13,24(%0); movq %%r14,32(%0); movq %%r15,40(%0)" : "+a"(w)::"memory",
    "rcx", "rdx", "rsi", "rdi", "r8", "r9", "r10", "r11", "xmm0", "xmm1", "xmm2", "xmm3", "xmm4", "xmm5", "xmm6", "xmm7", "xmm8", "xmm9",
    "xmm10", "xmm11", "xmm12", "xmm13", "xmm14", "xmm15");
  int found = 0;
  for (; w < top; w++) if (*w - 1 - (u64)cells < 4) found |= 1 << *w - 1 - (u64)cells;
  missed |= found != (1 << count) - 1;
}
#define MADE(k, i) ({ U u_ = { { 0 } }; if (k == 1) u_.u.far.it = (Far){ fresh(i) }; else if (k == 2) u_.u.any.it = (Any){ (u64)fresh(i) }; else u_.u.near.it = (Near){ k, k + i, k, i }; u_.tag = k; u_; })
APART void made(int k) {
  U a = MADE(k, 1), b = MADE(k, 2), c = MADE(k, 3), d = MADE(k, 4);
  look(4);
  rows[0] = a, rows[1] = b, rows[2] = c, rows[3] = d;
}
#define TAKEN(v, i) U v = rows[i]; rows[i] = rows[7]; sum += v.tag == 3 ? v.u.near.it.x + v.u.near.it.z : 0;
APART int taken(void) {
  int sum = 0;
  TAKEN(a, 0) TAKEN(b, 1) TAKEN(c, 2) TAKEN(d, 3)
  look(4);
  rows[0] = d, rows[1] = c, rows[2] = b, rows[3] = a;
  return sum;
}
#define CHANGE(v) if (v.tag == 3) v.u.near.it.x += k;
APART void changed(int k) {
  int sum = 0;
  TAKEN(a, 0) TAKEN(b, 1) TAKEN(c, 2) TAKEN(d, 3)
  for (int i = 0; i < k; i++) { CHANGE(a) CHANGE(b) CHANGE(c) CHANGE(d) look(4); }
  rows[0] = d, rows[1] = c, rows[2] = b, rows[3] = a;
}
APART void passed(U a, Any b, int k) {
  struct { U u; union { Any any; Near near; } v; } s = { a, { b } };
  if (k == 3) s.u.u.near.it.y = 1, s.v.near.y = 1;
  look(0 * k);
  rows[5] = s.u, rows[6].u.any.it = s.v.any;
}
typedef int Four __attribute__((vector_size(16), aligned(1)));
typedef union { struct { int a, b; void* p; int c, d; } far; struct __attribute__((packed)) { int a; Four lanes; int d; } near; } W;
static W wide[2];
APART void askew(int k) {
  W w = wide[0];
  wide[0] = wide[1];
  if (k == 3) w.near.lanes += 1;
  look(1);
  wide[0] = w;
}
int main(int n, char** v) {
#ifdef __clang__
  return 0;
#endif
  top = __builtin_frame_address(0);
  for (int k = n; k < 3; k++) {
    clear(), made(k);
    if (missed) return 1;
    clear(), taken();
    if (missed) return 2;
    clear(), changed(2);
    if (missed) return 3;
    if (rows[2].u.far.it.p != cells + 3) return 4;
  }
  rows[0] = rows[1] = rows[2] = rows[3] = rows[7], wide[0].far.p = fresh(1), clear(), askew(n);
  if (missed) return 6;
  made(3), changed(2), clear(), passed(rows[0], (Any){ 0 }, 3);
  return taken() == 48 && rows[5].u.near.it.y == 1 && rows[6].u.any.it.boxed == 1ul << 48 ? 0 : 5;
}
