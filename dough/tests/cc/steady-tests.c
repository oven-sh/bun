// Tests that have the same answer in all turns of a loop.
typedef unsigned long long u64;
typedef unsigned u32;
void exit(int);
#define KEEP __attribute__((noinline))
volatile u32 many = 9;
u64 sum;
KEEP void note(u64 x) { sum = (sum ^ x) * 0x100000001b3ull; }
KEEP __attribute__((cold, noreturn)) void finish(void) { exit(sum != 11505323054691128224ull); }

KEEP u32 either(const u32* p, u32 n, u32 k) { u32 s = 0, i = 0; for (; i < n; i++) { if (k & 1) s += p[i]; else note(s ^= p[i]); } return s + i; }
KEEP u32 guarded(const u32* p, u32 n, u32 k) { u32 s = 0; for (u32 i = 0; i < n; i++) if (k) if (40 / k > 9) s += p[i]; return s; }
KEEP u32 seldom(u32* p, u32 n, u32 k, u32 m) {
    u32 s = 0;
    for (u32 i = 0; i < n; i++) {
        p[i] += s;
        if (__builtin_expect(k == 3, 0)) note(i);
        s += p[i];
        if (__builtin_expect(m > 5, 0)) s = 1;
    }
    return s;
}
KEEP u32 behind(const u32* p, u32 n, u32 k) { u32 s = 0; for (u32 i = 0; i < n; i++) { if (i >= k) break; s += k - 1 < 4 ? p[i] : 2; if (k == 2) note(s); } return s; }
KEEP u32 leaves(const u32* p, u32 n, u32 k) { u32 s = 0; for (u32 i = 0; i < n; i++) { s += p[i]; if (k > 6) return s + 100; switch (i & 3) { case 1: s++; break; case 2: s *= 3; } } return s; }
KEEP u32 both(const u32* p, u32 n, u32 k, u32 m) { u32 s = 0; for (u32 j = 0; j < 2; j++) for (u32 i = 0; i < n; i++) { if (k & 2) s += p[i]; if ((m ^ j) & 1) s ^= i; } return s; }
KEEP void ends(u32* p, u32 n, u32 k) { for (u32 i = 0; i < n; i++) { note(p[i]); if (k == 77) finish(); } }

int main(void) {
    u32 p[16];
    for (u32 n = 0; n <= many; n += 3)
        for (u32 k = 0; k < 8; k++) {
            for (int i = 0; i < 16; i++) p[i] = i * i + k;
            note(either(p, n, k)), note(guarded(p, n, k)), note(seldom(p, n, k, 2)), note(seldom(p, n, k, 7)), note(behind(p, n, k));
            note(leaves(p, n, k)), note(both(p, n, k, 0)), note(both(p, n, k, 1)), ends(p, n, k);
        }
    ends(p, 0, 77), ends(p, 3, 77);
    return 1;
}
