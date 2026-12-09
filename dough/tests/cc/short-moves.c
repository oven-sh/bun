void* memmove(void*, const void*, unsigned long);
#define MOVES(n) __attribute__((noinline)) void move##n(unsigned char* to, const unsigned char* from) { memmove(to, from, n); }
#define ALL(f) f(1) f(3) f(7) f(8) f(12) f(15) f(16) f(17) f(24) f(33) f(48) f(56) f(63) f(64) f(65)
ALL(MOVES)
static int isWrong(void (*move)(unsigned char*, const unsigned char*), int n) {
    for (int to = 0; to < 40; to++) {
        unsigned char a[128];
        for (int i = 0; i < 128; i++) a[i] = i;
        move(a + to, a + 20);
        for (int i = 0; i < 128; i++) if (a[i] != (i >= to && i < to + n ? i - to + 20 : i)) return 1;
    }
    return 0;
}
#define CHECK(n) || isWrong(move##n, n)
int main(void) { return 0 ALL(CHECK); }
