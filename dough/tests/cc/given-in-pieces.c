// A structure is made in parts and handed over sixteen bytes at a time, and the other way round.
typedef unsigned long long u64;
typedef u64 Two __attribute__((vector_size(16), aligned(16), may_alias));
typedef struct { void* p; unsigned len, cap; } __attribute__((aligned(16))) List;
typedef struct { unsigned a, b, c, d, e, f; List l; double x; float y, z; unsigned char tag; short s; u64 rest[5]; } Node;
int printf(const char*, ...);
#define APART __attribute__((noinline))
static APART Two __take16(const void* p) { return *(const volatile Two*)p; }
static APART void __give16(void* p, Two v) { *(volatile Two*)p = v; }
static Node take(Node* p) { Node v; for (u64 i = 0; i < sizeof v; i += 16) __give16((char*)&v + i, __take16((char*)p + i)); return v; }
static void give(Node* p, Node v) { for (u64 i = 0; i < sizeof v; i += 16) __give16((char*)p + i, __take16((char*)&v + i)); }
Node cells[3];
APART Node* cell(int k) { return &cells[k]; }
APART Node* born(const Node* like, const List* l, int tag) {
  Node it = { 0 };
  it.a = like->a, it.b = like->b + 1, it.e = 7, it.l = *l, it.x = like->x * 2, it.z = 1.5f, it.tag = tag, it.s = -tag, it.rest[2] = ~0ull;
  Node in = it, *to = cell(tag & 1);
  give(to, in);
  return to;
}
APART u64 some(Node* p) { Node v = take(p); return v.b + v.l.cap + (u64)v.x + v.tag + v.s + v.rest[2] + (u64)v.z; }
APART void changed(Node* to, Node* p, unsigned k) { Node v = take(p), w = v; w.c = k, w.l.len += k, w.tag ^= 1, w.y = k; give(to, w); }

int main(void) {
  u64 sum = 0;
  for (unsigned k = 1; k < 100000; k += k / 3 + 1) {
    Node like = { k, k * 3, .x = k / 4.0 };
    List l = { (void*)(k * 0x100000001ull), k + 1, k + 2 };
    Node* p = born(&like, &l, k);
    sum = sum * 31 + some(p);
    changed(&cells[2], p, k);
    Node* q = &cells[2];
    sum = sum * 31 + some(q) + q->a + q->c + q->d + q->e + q->f + (u64)q->l.p + q->l.len + (u64)q->y + q->rest[0] + q->rest[4];
  }
  printf("%llx\n", sum);
}
