// Instructions that want their vectors in registers that follow one another, among many that are alive
#ifdef __aarch64__
#include <arm_neon.h>
typedef uint8x16_t V;
#define TWELVE(F) F(a) F(b) F(c) F(d) F(e) F(f) F(g) F(h) F(i) F(j) F(k) F(l)

__attribute__((noinline)) static V mixed(const uint8_t* from, uint8_t* to, int count, V x, V y, V z) {
    const uint8_t* seeds = from;
#define DECLARE(n) V n = vld1q_u8(seeds++);
    TWELVE(DECLARE)
    for (; count > 0; count--, from += 64, to += 48) {
        uint8x16x4_t four = vld4q_u8(from);
        uint8x16x2_t two = vld2q_u8(from + 16);
        V last = vqtbl4q_u8(four, x & 63) + vqtbx2q_u8(y, two, z & 63);
#define STEP(n) n += last, last ^= n;
        TWELVE(STEP)
        two = vld2q_lane_u8(from + 5, two, 3);
        vst3q_u8(to, (uint8x16x3_t){ { four.val[3] + two.val[0], last, four.val[0] ^ two.val[1] } });
        x += four.val[1], y ^= vld2q_dup_u8(from + 9).val[1], z += two.val[0];
    }
#define SUM(n) +n
    return x + y + z TWELVE(SUM);
}

int main(void) {
    static uint8_t from[64 * 5], to[48 * 5], want[48 * 5], v[15][16];
    unsigned seed = 7;
    for (unsigned i = 0; i < sizeof from; i++) from[i] = (seed = seed * 1103515245 + 12345) >> 16;
    for (int n = 0; n < 15; n++) for (int i = 0; i < 16; i++) v[n][i] = from[n + i];
    V got = mixed(from, to, 5, vld1q_u8(v[12]), vld1q_u8(v[13]), vld1q_u8(v[14]));
    for (int round = 0; round < 5; round++) for (int i = 0; i < 16; i++) {
        const uint8_t* p = from + 64 * round;
        int x = v[12][i] & 63, z = v[14][i] & 63;
        uint8_t last = p[x % 16 * 4 + x / 16] + (z < 32 ? p[16 + z % 16 * 2 + z / 16] : v[13][i]);
        for (int n = 0; n < 12; n++) v[n][i] += last, last ^= v[n][i];
        uint8_t even = i == 3 ? p[5] : p[16 + 2 * i], odd = i == 3 ? p[6] : p[17 + 2 * i], *q = want + 48 * round + 3 * i;
        q[0] = p[4 * i + 3] + even, q[1] = last, q[2] = p[4 * i] ^ odd;
        v[12][i] += p[4 * i + 1], v[13][i] ^= p[10], v[14][i] += even;
    }
    for (int i = 0; i < 16; i++) {
        uint8_t sum = 0;
        for (int n = 0; n < 15; n++) sum += v[n][i];
        if (sum != got[i]) return 1;
    }
    return __builtin_memcmp(to, want, sizeof to) != 0;
}
#else
int main(void) { return 0; }
#endif
