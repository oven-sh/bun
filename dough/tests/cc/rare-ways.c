// Loops that take several turns at once and break off where a rare way would be taken, or that are sure for some turns which way they go.
#include <sys/mman.h>
#ifdef __x86_64__
#include <emmintrin.h>
#define CUT(d) _mm_cvttsd_si64(_mm_set_sd(d))
#else
#define CUT(d) ((d) > -9e18 && (d) < 9e18 ? (i64)(d) : LEAST)
#endif
typedef unsigned char u8;
typedef short i16;
typedef unsigned long long u64;
typedef long long i64;
typedef unsigned u32;
#define KEEP __attribute__((noinline))
#define RARELY(c) __builtin_expect(c, 0)
#define LEAST (-0x7fffffffffffffffll - 1)
#define ALL for (int i = 0; i < n; i++)
enum { PAGE = 1 << 16 };
volatile int none;
u64 sum;
u8* watched;
KEEP void note(u64 x) { sum = (sum ^ x) * 0x100000001b3ull; }
static KEEP __attribute__((const)) int wrapped(double d) { return d != d ? -3 : d > 0 ? 77 : 78; }
static KEEP __attribute__((pure)) int looked(int i) { return watched[i] + 1; }
static inline int whole(double d) { i64 i = CUT(d); return RARELY(i == LEAST) ? wrapped(d) : (int)i; }
static inline int clamped(double x) { return !(x > 0) ? 0 : x >= 255 ? 255 : whole(x + 0x1p52 - 0x1p52) & 255; }

KEEP void scale(u8* o, const double* a, int n, double w) { ALL o[i] = whole(a[i] * w); }
KEEP void back(i16* o, const double* a, int n, double w) { for (int i = n - 1; i >= 0; i--) o[i] = whole(a[i] * w); }
KEEP u32 total(const double* a, int n, double w) { u32 s = 5; ALL s += whole(a[i] * w); return s; }
KEEP int most(const double* a, int n) { int s = -900; ALL { int t = whole(a[i]); if (t > s) s = t; } return s; }
KEEP double inOrder(int* o, const double* a, int n) { double s = 0.1; ALL { o[i] = whole(a[i]); s += o[i] * 0.3; } return s; }
KEEP int former(int* o, const double* a, const u8* b, int n) { int was = -1; ALL { o[i] = (u32)whole(a[i]) + was; was = b[i]; } return was; }
KEEP void sees(u8* o, const u8* a, int n) { ALL o[i] = RARELY(a[i] == 77) ? looked(i ? i - 1 : 0) : a[i] + 3; }
KEEP void pixels(u8* o, const u8* a, int n, double w) { ALL o[4 * i] = whole(a[4 * i] * w), o[4 * i + 1] = whole(a[4 * i + 1] * w), o[4 * i + 2] = whole(a[4 * i + 2] / w), o[4 * i + 3] = 255; }
KEEP void tinted(u8* o, const double* a, int n, int k) { ALL o[4 * i] = k, o[4 * i + 1] = k * 3, o[4 * i + 2] = whole(a[i]), o[4 * i + 3] = k + 1; }
struct List { int* p; u32 len; };
KEEP u32 ifThere(const struct List* l, int* restrict o, u32 room) { u32 i = 0; for (;;) { if (RARELY(!l)) break; if (i < room) o[i] = i; if (++i >= l->len) break; } return i; }
KEEP u32 unlessAt(const struct List* l, int* restrict o, u32 i, u32 stop) { for (;;) { if (RARELY(i == stop)) break; if (i < l->len) o[i] = l->p[i]; if (++i >= 300) break; } return i; }
KEEP void untested(int* o, const double* a, const int* if_, int n) { ALL { i64 t = CUT(a[i]); o[i] = if_[i] & 1 ? t >> 8 : RARELY(t == LEAST) ? wrapped(a[i]) : t; } }
KEEP void pairs(i16* o, const float* l, const float* r, int n) { ALL o[2 * i] = whole(l[i] * 32767.0), o[2 * i + 1] = whole(r[i] * -32767.0); }
KEEP void onlySome(int* o, const double* a, const int* if_, int n) { ALL if (if_[i] & 1) o[i] = whole(a[i]); }
KEEP void nearEnd(int* o, const int* a, const u8* b, int n, double w) { ALL o[i] = whole((RARELY(b[i] == 0) ? wrapped(i) : a[i]) * w); }
KEEP void misled(int* o, const int* a, const double* by, int n) { ALL o[i] = whole((whole(by[i]) < 0 ? a[i] : 3) * 1.5); }
KEEP void nothing(int* o, const int* p, int n) { ALL o[i] = RARELY(!p) ? wrapped(i) : *p + i; }
KEEP void shade(u8* o, const double* a, int n) { ALL o[i] = clamped(a[i]); }
KEEP void gray(u8* d, int n) { for (int i = 0; i < n; i += 4) { double g = d[i] * 0.3 + d[i + 1] * 0.7 + d[i + 2] * 0.2 - 20; d[i] = clamped(g), d[i + 1] = clamped(g), d[i + 2] = clamped(g), d[i + 3] = 9; } }
KEEP void within(u8* o, u64 room, const u8* a, u64 have, int n) { ALL if ((u64)i < room) o[i] = RARELY((u64)i >= have) ? 7 : a[i] + 1; }
KEEP void shifted(u8* o, u64 room, const u8* a, u64 have, int n, int by) { ALL { u32 at = (u32)i + by; if ((u64)i < room) o[i] = RARELY((u64)at >= have) ? 7 : a[at] + 1; } }
KEEP void down(int* o, u32 room, int n) { for (int i = n + 3; i > -5; i--) if ((u32)i < room) o[i] = i * 3; }
KEEP u32 late(const int* a, u64 have, int n) { u32 s = 0, last = 1; ALL { if (RARELY((u64)i * 2 + 1 >= have)) last = i; else s += a[i * 2 + 1]; } return s * 31 + last; }
KEEP void narrow(u8* o, const u8* a, int n) { for (int i = 1; i < n;) { o[i] = a[i - 1] + a[i]; int next = i + 1; if (RARELY(next > 300)) { note(next); return; } i = (unsigned short)next; } }
KEEP void steps(u8* o, u64 room, int from, int n) { for (int i = from * 4; i < n; i = (u32)i + 4) { if (RARELY((u64)((i64)i + 2) >= room)) { note(i); return; } o[i] = i, o[i + 1] = 2, o[i + 2] = i >> 1; } }
KEEP void overtakes(float* o, float* p, const float* a, int n) { ALL { double x = a[i], y = a[i + 1]; o[i] = x * 0.5 + 1; p[i] = y - x; } }
static inline double max(double a, double b) { return a != a || b != b ? __builtin_nan("") : a > b || (a == b && 1 / a > 0) ? a : b; }
static inline float min(float a, float b) { return a != a || b != b ? __builtin_nan("") : a < b || (a == b && 1 / a < 0) ? a : b; }
KEEP void number(double x) { u64 b = 7; if (x == x) __builtin_memcpy(&b, &x, 8); note(b); }
KEEP void extremes(const double* a, const float* f, int n, double from, double w) {
    double p = from, q = from, r = from, s = from, t = from;
    float u = from, v = from;
    ALL if (a[i] * w > p) p = a[i] * w;
    ALL q = q < a[i] * w ? q : a[i] * w;
    ALL r = max(r, a[i] * w);
    ALL s = max(__builtin_fabs(a[i]), s), t = a[i] < t ? a[i] : t;
    ALL u = min(f[i], u);
    ALL v = f[i] > v ? f[i] : v;
    number(p), number(q), number(r), number(s), number(t), number(u), number(v);
}

int main(void) {
    u8* room = mmap(0, 4 * PAGE, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    u8* end = room + 3 * PAGE;
    mprotect(end, PAGE, PROT_NONE);
    static double a[400], by[400];
    static float f[420], g[400];
    static int w[400], odd[800];
    static u8 b[1600], zeros[400];
    const double rare[] = { 3e9, -3e9, 2147483648.0, -2147483648.0, -2147483649.0, 1e30, -1e30, 0.0 / none, 1.0 / none, 254.5, 255.5, 0.5, 1.5, -0.0 };
    watched = room;
    for (int n = 0; n < 330; n += n < 70 ? 1 : 37)
        for (int at = -1; at < n; at += 1 + n / 5) {
            for (int i = 0; i < 400; i++) a[i] = i * 1.7 - 90, by[i] = i < n / 2 ? -5 : 1e30, f[i] = (i % 21 - 10) / 10.0, g[i] = f[i] / 2, zeros[i] = i < n / 2;
            for (int i = 0; i < 1600; i++) b[i] = i * 7 % 76 + 100 * (i & 1), odd[i / 2] = i * 5 / 3;
            if (at >= 0) a[at] = rare[(n + at) % 14], g[at] = a[at], b[at] = 77;
            int* last = (int*)end - n / 2;
            for (int i = 0; i < n / 2; i++) last[i] = i;
            scale(room, a, n, 1.5), back((i16*)(room + 400), a, n, 2), note(total(a, n, 3)), note(most(a, n)), note((i64)inOrder(w, a, n));
            note(former((int*)(room + 1200), a, b, n)), sees(room, b, n), pixels(room + 2800, b, n, at / 4.0), pairs((i16*)(room + 4200), f, g, n);
            onlySome((int*)(room + 5600), a, odd, n), nearEnd((int*)(room + 7000), last, zeros, n, 0.5), misled((int*)(room + 8400), last, by, n);
            nothing((int*)(room + 9800), at & 1 ? 0 : odd + 3, n), shade(room + 11200, a, n), gray(b, n * 4), note(late(last, n / 2, n));
            within(room + 11600, at + 1, end - n / 2, n / 2, n), within(room + 12000, n, b, at + 1, n), narrow(room + 12400, b, n);
            shifted(room + 12800, n, b, 300, n, -at), shifted(room + 13200, n, end - n, n, n, at), down((int*)(room + 13600), at + 1, n);
            extremes(a, g, n, rare[(n + 7) % 14], 1), extremes(a, g, n, -1.0 / none, 0), extremes(a + 53, g + 10, n, -0.0, -0.0), extremes(a, g, n, 0, -1);
            tinted(room + 19200, a, n, n * 77 - at), note(*(u64*)(room + 19200 + n / 2 * 4));
            untested(w, a, odd, n), note(w[at < 0 ? 0 : at]);
            struct List list = { odd, n };
            note(ifThere(at & 1 ? &list : 0, w, at + 3)), note(unlessAt(n == at + 1 ? 0 : &list, w, n, at + 1));
            steps(room + 15008, n + at, 0, n), steps(room + 15508, n, -(at & 1), n);
            overtakes(f + 3 + at % 9, (float*)(room + 16000), f + 6, n), overtakes((float*)(room + 17600), f + 3 + at % 7, f + 5, n);
            for (int i = 0; i < 19200; i += 8) sum = (sum ^ *(u64*)(room + i)) * 0x100000001b3ull;
            for (int i = 0; i < 400; i++) note((u32)w[i] + b[i * 4] + b[i * 4 + 3] + whole(f[i] * 64.0));
        }
    return sum != 13704472536897717425ull;
}
