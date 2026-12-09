// Computed jumps, through one table and through several.
#define APART __attribute__((noinline)) static
APART long one(const unsigned char* pc, long x) {
    static const void* const to[] = { &&add, &&twice, &&back, &&add, &&end };
    const unsigned char* start = pc;
    int turns = 3;
    goto *to[*pc++];
add: x += *pc++; goto *to[*pc++];
twice: x *= 2; goto *to[*pc++];
back: if (--turns) pc = start; goto *to[*pc++];
end: return x;
}
APART int several(int n) {
    static void* first[] = { &&a, &&b }, *second[2][2] = { { &&c, &&a }, { &&b, &&out } };
    int sum = 0;
    goto *first[n & 1];
a: sum += 1; if (sum > 40) goto out; goto *second[sum & 1][n > 2];
b: sum += 10; if (n == 7) goto c; goto *second[0][sum & 1];
c: sum += 100; goto *second[1][1];
out: return sum;
}
APART int falls(signed char n) {
    static const void* const to[] = { &&x, &&y, &&z };
    int r = 0;
    for (int i = 0; i < 3; i++) {
        goto *to[(n + i) % 3];
    x: r += 1;
    y: r *= 3; continue;
    z: r += 5;
    }
    return r;
}
APART int kept(int n) {
    void* p = n ? &&yes : &&no;
    goto *p;
yes: return 1;
no: return 2;
}
int main(void) {
    static const unsigned char code[] = { 0, 5, 1, 3, 1, 2, 4 };
    if (one(code, 1) != 85 || several(0) != 112 || several(3) != 110 || several(4) != 1 || several(7) != 110) return 1;
    return falls(0) != 14 || falls(1) != 18 || falls(2) != 54 || kept(0) != 2 || kept(5) != 1 ? 2 : 0;
}
