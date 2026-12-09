// What the next turn of a loop waits for is begun early.
#include <sys/mman.h>
typedef unsigned u32;
typedef unsigned long long u64;
#define APART __attribute__((noinline)) static
static u64 sum;
static void mix(u64 v) { sum = (sum ^ v) * 0x100000001b3ull; }

APART u32 drawn(u32 x, u32 n, u32* last) {
    u32 y = 0, old = 5;
    for (u32 i = 0; i < n; i++) {
        old = x;
        x = x * 1103515245u + 12345;
        if ((x & 0x3f0) == 0x120) break;
        y += x >> 28;
    }
    *last = x - old;
    return y;
}

APART u64 twice(u64 x, u32 n) {
    u64 y = 0;
    for (u32 i = 0; i < n; i++) {
        x = x * 6364136223846793005ull + 1;
        y += x >> 60;
        if (y & 8) y ^= x >> 33;
        x = x * 6364136223846793005ull + 3;
        y ^= x >> 50;
    }
    return y + x;
}

APART u32 shifted(u32 x, u32 n) {
    u32 y = 0;
    while (n--) {
        x ^= x << 13, x ^= x >> 17, x ^= x << 5;
        y += (x >> 28) + (x & 3);
    }
    return y ^ x;
}

APART int escapes(double cx, double cy, int most) {
    double x = 0, y = 0;
    int i = 0;
    for (; i < most && x * x + y * y <= 4; i++) {
        double t = x * x - y * y + cx;
        y = 2 * x * y + cy, x = t;
    }
    return i;
}

APART double fades(double x, double by, int n) {
    double most = 0, all = 0;
    for (int i = 0; i < n; i++) {
        x = x * by + 1;
        all += x * x;
        if (x > most) most = x;
    }
    return all + most;
}

// It must not overflow in the turns that are made.
APART int grows(int x, int limit) {
    int y = 0;
    for (;;) {
        x = x * 1000 + 1;
        y += x & 7;
        if (x > limit) return y + (x > 0);
    }
}

struct Two { u64 a, b; };
APART struct Two both(u64 i) { return (struct Two){ i * 2 + 1, i ^ 5 }; }

// Nothing comes between a call and its results.
APART u64 told(u64 x, u32 n) {
    u64 y = 0;
    for (u32 i = 0; i < n; i++) {
        struct Two it = both(i);
        y += x >> 7, y ^= it.b, x *= it.a;
        x = (x ^ x >> 9) * 69069, x = (x ^ x >> 7) * 40503, x = (x ^ x >> 5) * 16807;
    }
    return x + y;
}

struct Link { u64 a, b; struct Link* next; };

APART u64 relinked(struct Link* p, struct Link** aim, struct Link* to) {
    u64 y = 0;
    for (; p; p = p->next) y += p->a ^ p->b, *aim = to;
    return y;
}

// The last one is cut short where the memory ends.
APART u64 cut(struct Link* p) {
    u64 y = 0;
    for (;; p = p->next) {
        y += p->b;
        if (!p->a) return y;
    }
}

int main(int count, char** words) {
    for (u32 k = 0; k < 40; k++) {
        u32 last;
        mix(drawn(k * count, k, &last)), mix(last), mix(twice(k, k)), mix(shifted(k + 1, k)), mix(told(k + 1, k));
        mix(escapes(k * 0.06 - 2, k * 0.02, 50)), mix(fades(k, 0.5, k) * 1000), mix(grows(k, 2000000));
    }
    struct Link all[6];
    for (int k = 0; k < 5; k++) {
        for (int n = 0; n < 6; n++) all[n] = (struct Link){ n + 1, n * 9, n < 5 ? &all[n + 1] : 0 };
        mix(relinked(all, &all[k].next, &all[5]));
    }
    char* pages = mmap(0, 1 << 17, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    mprotect(pages + (1 << 16), 1 << 16, PROT_NONE);
    u64* end = (u64*)(pages + (1 << 16)) - 2;
    end[0] = 0, end[1] = 7, all[4].next = (struct Link*)end;
    mix(cut(all));
    return sum != 15861755632801643008ull;
}
