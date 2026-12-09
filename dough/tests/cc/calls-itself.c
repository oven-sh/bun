// What calls itself last needs no more stack.
#define APART __attribute__((noinline)) static
struct node { struct node *left, *right; int value; };
static volatile long seen;
APART long sum(long n) { return n ? n + sum(n - 1) : 0; }
APART unsigned product(unsigned n) { if (n < 2) return 3; return product(n - 2) * (n | 1); }
APART long fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
APART long swapped(long a, long b, int n) { return n == 0 ? a * 10 + b : swapped(b, a + 1, n - 1); }
APART long mixed(long n) { if (n <= 0) return 1; if (n % 3 == 0) return mixed(n - 1); return n % 3 == 1 ? n ^ mixed(n - 1) : 5 + mixed(n - 1); }
APART void notes(long n) { if (n == 0) return; seen += n; notes(n - 1); }
APART long later(long n) { if (n == 0) return 0; long below = later(n - 1); return below + seen++; }
APART int count(const struct node* p) { return p ? p->value + count(p->left) + count(p->right) : 0; }
APART long through(long* to, int n) { long mine = n; if (n == 0) return *to; return *to + through(&mine, n - 1); }
APART signed char narrow(signed char n) { return n ? (signed char)(100 + narrow(n - 1)) : 1; }
APART void fill(long* at) { *at = 1; }
APART long looks(long a) {
#ifdef __aarch64__
    register char* top __asm__("sp");
#else
    register char* top __asm__("rsp");
#endif
    char* from = top;
    if (a < 4) return a;
    long room;
    fill(&room);
    return room + (from <= (char*)&room);
}
int main(void) {
#if defined __OPTIMIZE__ || defined __BRAIDS__
    volatile long many = 10000000;
#else
    volatile long many = 1000;
#endif
    struct node a = { 0, 0, 1 }, b = { 0, &a, 20 }, c = { &b, &a, 300 };
    long one = 7;
    if (sum(many) != many * (many + 1) / 2 || product(7) != 315 || fib(20) != 6765 || swapped(1, 2, 3) != 33 || mixed(7) != 1) return 1;
    notes(many);
    if (seen != many * (many + 1) / 2 || (seen = 1, later(3)) != 6 || count(&c) != 322 || through(&one, 3) != 13) return 2;
    return narrow(3) != 45 || looks(9) != 2;
}
