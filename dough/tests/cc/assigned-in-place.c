// Constants that are assigned in what is put in place of a call are known as far as no other way leads.
#define INLINE static inline __attribute__((always_inline))
typedef unsigned long long u64;
typedef unsigned u32;
volatile u32 one = 1;
u64 sum;
__attribute__((noinline)) void note(u64 x) { sum = (sum ^ x) * 0x100000001b3ull; }
__attribute__((noinline)) void change(u32* p) { *p += 7; }
INLINE u64 count(u32 n) { u64 s = 0; for (u32 i = 0; i < n; i++) s += i; return s; }
INLINE u64 down(u32 n) { u64 s = 0; u32 i = 5; do s += i; while (--i); return s + n; }
INLINE u64 jumps(u32 n) { u64 s = 1; again: s *= 2; if (s < n) goto again; return s; }
INLINE u64 until(u32 n) { u64 s = 1; while (s < n) { if (s == 9) { s = 10; continue; } s *= 3; } return s; }
INLINE u32 kind(u32 n) { if (n <= 16) return 1; if (n <= 64) return 2 + (n >> 5); u32 k = 9; while (n >>= 1) k++; return k; }
INLINE u32 room(u32 k) { u32 r = 16; if (k > 1) r = 32; if (k > 3) r = k * 24; return r; }
INLINE u32 nested(u32 n) { u32 k = kind(n), r = room(k); return r + kind(r) * 100 + room(kind(n + 50)); }
INLINE u32 either(u32 n) { u32 x = 3; if (n & 1) x = 4; else if (n & 2) goto end; else x = 5; x += 10; end: return x; }
INLINE u32 cases(u32 n) { u32 x = 1; switch (n) { case 0: x = 2; case 1: x += 3; break; case 2: return x; default: x = 9; } return x * 2; }
INLINE u32 taken(u32 n) { u32 x = 3; change(&x); return x + n; }
INLINE u32 after(u32 n) { u32 x = 3, y = x++, z = x++ + n; return x * 100 + y * 10 + z; }
INLINE u32 narrow(u32 n) { unsigned char c = 250; c += n; short s = -1; s >>= 1; return c + s; }
INLINE u32 hidden(u32 n) { u64 x = 3; __asm__("" : "+r"(x)); u64 y = 4; if (n) __asm__("" : "=r"(y) : "0"(x)); return x + y; }
INLINE u32 carried(u32 n) { u32 c = 5, s = __builtin_add_overflow(n, 0xfffffffeu, &c); return c + s; }
INLINE u32 both(u32 n) { u32 x = 1, a = n && (x = 2), b = x * 10, c = n > 3 ? (x = 7) : x; return a + b + c * 100 + x * 1000; }
INLINE u32 leaves(u32 n) { u32 x = 1; if (n == 3) goto other; if (n == 4) { x = 2; goto end; } x = 3; if (n > 99) __builtin_trap(); goto end; other: x += 5; end: return x; }
INLINE u32 written(u32 n) { if (n > 2) n = 2; n += 1; return n; }
#define ALL(n) note(count(n)), note(down(n)), note(jumps(n)), note(until(n)), note(kind(n)), note(nested(n)), note(either(n)), note(cases(n)), \
    note(taken(n)), note(after(n)), note(narrow(n)), note(hidden(n)), note(carried(n)), note(both(n)), note(leaves(n)), note(written(n))

int main(void) {
    ALL(0), ALL(1), ALL(2), ALL(3), ALL(4), ALL(17), ALL(70);
    for (u32 n = 0; n < 80; n += one) ALL(n);
    return sum != 8079554880131134773ull;
}
