// All cases choose the next one by themselves, so nothing is left of what has ended the loop.
typedef unsigned u32;
static unsigned char p1[64];
static unsigned short p2[64];
__attribute__((noinline)) static void touch(unsigned long long* at) { *at ^= 1; }

#define RUN(name, ...) __attribute__((noinline, __VA_ARGS__)) static u32 name(u32 k) { \
    u32 y = 0, s = k & 15; \
    unsigned long long z = 0; \
    for (u32 i = 0; i < k * 6; i++) { \
        if (p1[i] == 9) break; \
        switch (s) { \
        case 0: y = y * 3 + i; touch(&z); s = 4; break; \
        case 1: y = y * 4 + i; s = (s + 1) & 15; break; \
        case 2: y = y * 5 + i; touch(&z); s = p1[i] & 15; break; \
        case 3: y = y * 6 + i; s = p2[i] >> 12; \
        case 4: y = y * 7 + i; s = 8; break; \
        case 5: y = y * 8 + i; s = p1[i] & 15; break; \
        case 6: y = y * 9 + i; touch(&z); s = p1[i] & 15; \
        case 7: y = y * 10 + i; s = p2[i] >> 12; break; \
        case 8: y = y * 11 + i; s = (s + 1) & 15; \
        case 9: y = y * 12 + i; touch(&z); s = (s + 1) & 15; break; \
        case 10: y = y * 13 + i; s = (s + 1) & 15; break; \
        case 11: y = y * 14 + i; s = (s + 1) & 15; continue; \
        case 12: y = y * 15 + i; touch(&z); s = p2[i] >> 12; break; \
        case 13: y = y * 16 + i; s = p1[i] & 15; break; \
        case 14: y = y * 17 + i; touch(&z); s = 4; \
        case 15: y = y * 18 + i; s = 8; \
        } \
        s = p1[i] & 15; \
    } \
    return y + z; \
}
RUN(often, hot)
RUN(seldom, cold)

int main(void) {
    for (u32 n = 0; n < 64; n++) p1[n] = n * 37 + 3, p2[n] = n * 7919;
    for (u32 k = 0; k < 9; k++)
        if (often(k) != seldom(k)) return 1;
    return 0;
}
