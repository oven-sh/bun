// What is computed again, loads that wait, neighbours that are put together, and what is made only to be copied.
typedef unsigned long long u64; typedef unsigned u32; typedef unsigned short u16; typedef unsigned char u8;
#define RARE(c) __builtin_expect(c, 0)
#define APART __attribute__((noinline))
static u64 sum;
APART static void note(u64 v) { sum = (sum ^ v) * 0x100000001b3ull; }
struct Cell { u32 a; u16 b; u8 c, tag; u64 whole[24]; };
struct Cell* kept;
APART void keep(struct Cell* it) { kept = it; }
APART u64 look(void) { return kept->whole[0] + kept->a; }

APART u64 again(const u64* p, u32 at, u32 n) {
    u64 x;
    if (RARE(at >= n)) x = ~0ull;
    else { x = p[at]; if ((x >> (at & 7) ? __builtin_ctzll(x >> (at & 7)) : 64) == 64) return 1; }
    return at + (x >> (at & 7) ? __builtin_ctzll(x >> (at & 7)) : 64);
}
APART u32 wraps(int a, int b, int k) {
    int x = a;
    if (RARE(k == 3)) x = 0x7fffffff;
    else if (k & 1) { if (x + b > 50) note(1); }
    else note((u32)x + (u32)b);
    return (u32)x + (u32)b;
}
APART u64 waits(struct Cell* p, struct Cell* q, u32 k) {
    u32 a = p->a, b = p->b, t = p->tag, y = k;
    if (k & 1) y += 3; else y *= 5;
    if (k & 2) q->b++;
    if (k & 4) y ^= 9; else y--;
    if (y == 7) return 0;
    return a * 3 + b - t + y;
}
APART u64 round_(struct Cell* p, struct Cell* q, u32 k) {
    u32 a = p->a;
    if (k & 1) for (u32 i = 0; i < k; i++) q->a += i;
    return k & 2 ? a : 5;
}
APART u64 joined(struct Cell* p, struct Cell* q, u32 k) {
    u32 a = p->a; u16 b = p->b; u8 c = p->c;
    if (k == 5) note(5);
    q->tag += k & 1;
    u8 t = p->tag;
    q->a++;
    return t == 1 ? a : a | (u64)b << 32 | (u64)c << 48 | (u64)t << 56;
}
APART u64 joinedBelow(struct Cell* p, struct Cell* q) {
    u32 a = p->a; u16 b = p->b; u8 c = p->c, t = p->tag;
    q->b++;
    return t == 1 ? 3 : a | (u64)b << 32 | (u64)c << 48 | (u64)t << 56;
}
#define MAKE(k) (made = (struct Cell){ k, 1, 2, 3, { k * 7ull, 8, 9 } }, made.whole[k & 7] += look())
APART u64 toldLater(u32 k) { struct Cell made, goal; MAKE(k); goal = made; keep(&goal); return look(); }
APART u64 toldBefore(u32 k) { struct Cell goal = { 5, 0, 0, 0, { 6 } }, made; keep(&goal); MAKE(k); note(look()); goal = made; return look() + goal.whole[1]; }
APART u64 toldOnTheOtherWay(u32 k) { struct Cell goal = { 5, 0, 0, 0, { 6 } }, made; MAKE(k); if (k & 1) goal = made; else { kept = &goal; note(look()); } keep(&goal); return look(); }
APART u64 toldInTheTurnBefore(u32 k) { struct Cell goal, made; u64 all = 0; for (u32 i = 0; i < k; i++) { MAKE(i); all += look(); goal = made; keep(&goal); } return all; }
APART u64 cases(u32 k, u64 y, u64 z) {
    for (;; k += 5) {
        u64 next = y + 1, at = y + z;
        switch (k % 13) {
        case 0: return next; case 1: z += next; break; case 2: z ^= at; break; case 3: y = next; break; case 4: note(next + y);
        case 5: z -= at; break; case 6: return at + y; case 7: y += 2; continue; case 8: z += y; break; case 9: y = at & 63; break;
        case 10: z++; break; default: z += next + at;
        }
        z += next;
    }
}
__attribute__((cold)) APART u32 grown(u32 need) { note(need); return need + 2; }
APART u64 room(u32 n) { u32 len = 0, cap = 0; u64 all = 0; if (RARE(len + n > cap)) cap = grown(len + n); if (RARE(len == 0)) all = grown(1); for (; len < n; len++) all += cap ^ len; return all; }

int main(void) {
    static struct Cell one, two;
    const u64 words[] = { 0, 1, 1ull << 63, 96, 255, 1ull << 40 };
    for (u32 k = 0; k < 16; k++) {
        one = (struct Cell){ k * 77777, k * 9, k, k & 3, { k, 2, 3 } }, two = (struct Cell){ 5, 6, 7, 1, { 8 } };
        struct Cell* q = k & 8 ? &one : &two;
        note(again(words, k, 6)), note(wraps(k * 9, 7, k)), note(waits(&one, q, k)), note(round_(&one, q, k)), note(joined(&one, q, k)), note(joinedBelow(&one, q));
        keep(&two), note(toldLater(k)), keep(&two), note(toldBefore(k)), keep(&two), note(toldOnTheOtherWay(k)), keep(&two), note(toldInTheTurnBefore(k));
        note(cases(k, k * 3, 11)), note(room(k)), note(one.a + two.b);
    }
    return sum != 2268819613029281717ull;
}
