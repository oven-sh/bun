// Small and large variables, with and without a value, have places of their own.
int a = 1, b = 2, c, e = 0, f, f, g[2], open[] = { 1, 2, 3 }, *pc = &c, *pe = &e + 1;
char large[9000] = { 1 }, zeros[8000] = { 0 };
static char unset[5000];
static long d;
struct P { struct P* next; int v, *q; } p = { &(struct P){ &(struct P){ 0, 3, (int[]){ 7, 8, 9 } }, 2, 0 }, 1, (int[]){ 4, 5 } };
_Thread_local int t0, t1 = 5;
_Alignas(64) int line;
_Alignas(4096) char page[10];
int main(void) {
    c++, d += 2, unset[4999]++, zeros[7999]++, e++, t0++, t1++, line++, page[9]++, f++, g[1]++;
    long got[] = { a, large[0], b, unset[4999], c, d, open[2], e, zeros[7999], p.v, p.next->v, p.next->next->v, p.next->next->q[2], p.q[1],
                   t0, t1, line + ((long)&line & 63), page[9] + ((long)page & 4095), f + g[1], *pc, pe[-1] };
    static const long want[] = { 1, 1, 2, 1, 1, 2, 3, 1, 1, 1, 2, 3, 9, 5, 1, 6, 1, 1, 2, 1, 1 };
    for (int i = 0; i < 21; i++) if (got[i] != want[i]) return i + 1;
}
