// Of a word that is put together anew in each turn, only a part is set.
typedef union { unsigned char all[2]; struct { unsigned char p[1], tag; }; union { _Bool m1; } u; } Maybe;
__attribute__((noinline)) static void note(Maybe* to, int k) { if (to->tag == 0 && k != 2) *to = ({ Maybe u = { { 0 } }; u.u.m1 = k & 1; u.tag = 1; u; }); }
__attribute__((noinline)) static int spoil(void) { volatile char room[256]; for (int i = 0; i < 256; i++) room[i] = 1; return room[7]; }
__attribute__((noinline)) static int walk(int n) {
    int sum = 0;
    Maybe seen, copy;
    for (int i = 0; i < n; i++) {
        seen = ({ Maybe u = { { 0 } }; u.tag = 0; u; });
        note(&seen, i);
        copy = seen;
        if (copy.tag != 0 && copy.u.m1) sum += i;
    }
    return sum;
}
int main(void) { return spoil() + walk(6) != 10; }
