// lib/ and the rest of the nucleus speak of system calls, registers and vectors as x86-64 has them. This translates.
#ifdef __aarch64__
#include <arm_acle.h>
#include <arm_neon.h>
enum { REG_RAX, REG_RDI = 0, REG_RSI, REG_RDX, REG_R13 = 20, REG_RSP = 31, REG_RIP };
#define __builtin_trap() ({ __asm__ volatile("udf 0"); __builtin_unreachable(); }) // SIGILL as well

// -- system calls --

INLINE i64 supervisor_call(i64 n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f) {
    register i64 x8 __asm__("x8") = n, x0 __asm__("x0") = a, x1 __asm__("x1") = b, x2 __asm__("x2") = c, x3 __asm__("x3") = d, x4 __asm__("x4") = e, x5 __asm__("x5") = f;
    __asm__ volatile("svc 0" : "+r"(x0) : "r"(x8), "r"(x1), "r"(x2), "r"(x3), "r"(x4), "r"(x5) : "memory");
    return x0;
}
// O_DIRECT and O_LARGEFILE have changed places with O_DIRECTORY and O_NOFOLLOW.
#define OPEN_FLAGS(x) ((x) & ~0740000 | ((x) & 0140000) << 2 | ((x) & 0600000) >> 2)
#define BY_NAME 1024 // `through` is the function of libc for that call, and not `syscall`
FN i64 call_through(i64 (*through)(i64, ...), i64 n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f);
#define system_call(...) call_through(0, __VA_ARGS__)
FN int drop(char* from, u64 n);
#ifndef ADDITION
// What has no number here does not exist. From 424 on they are the same.
static u32 number_of_call(u32 n) {
    static const u16 here[424] = { [0] = 63, 64, 56, 57, [5] = 80, [7] = 73, 62, 222, 226, 215, 214, 134, 135, 139, 29, 67, 68, [20] = 66, [24] = 124, 216, [27] = 232, 233, [33] = 24, [35] = 101, [37] = 103,
        [39] = 172, 71, 198, 203, [44] = 206, 207, [48] = 210, 200, 201, 204, 205, 199, 208, 209, 220, [59] = 221, 93, 260, 129, 160, [72] = 25, 32, 82, 83, 45, 46, [79] = 17, 49,
        [91] = 52, [93] = 55, [95] = 166, [97] = 163, 165, 179, [102] = 174, [104] = 176, 146, 144, 175, 177, 154, 173, 155, 157, [115] = 158, 159, 147, [119] = 149, [126] = 91, [131] = 132,
        [137] = 43, 44, [140] = 141, 140, [144] = 119, [157] = 167, [186] = 178, [193] = 10, [196] = 13, [202] = 98, 122, 123, [217] = 61, [219] = 128, [221] = 223, 107, 110, [228] = 113,
        [231] = 94, 22, 21, 131, [247] = 95, [254] = 27, 28, [257] = 56, 34, [260] = 54, [262] = 79, 35, 38, 37, 36, 78, 53, 48, [273] = 99, [280] = 88, [283] = 85, [285] = 47, 86,
        [288] = 242, 74, 19, 20, [293] = 59, 26, 69, 70, [299] = 243, [302] = 261, [307] = 269, [309] = 168, [316] = 276, 277, 278, 279, [323] = 282, [326] = 285, 286, 287, 288, 289, [332] = 291, [334] = 293 };
    return n >= 424 ? n : here[n] ?: -1;
}
#if IN_PART(0)
FN i64 call_through(i64 (*through)(i64, ...), i64 n, i64 a, i64 b, i64 c, i64 d, i64 e, i64 f) {
    bool isNamed = n & BY_NAME, waits = (n &= ~BY_NAME) == 232 || n == 441;
    u64 room[512], *to = (ptr)(n == 262 ? c : b);
    if (n == 2) d = c, c = b, b = a, a = -100;
    if (n == 2 || n == 257 || n == 72 && b == 4 /* F_SETFL */) c = OPEN_FLAGS(c);
    if (n == 293 || n == 557 /* open */) b = OPEN_FLAGS(b);
    if (n == 437) memcpy(room, (ptr)c, 24), *room = OPEN_FLAGS(*room), c = (i64)room;
    if (n == 7 && !isNamed) room[0] = (i32)c / 1000, room[1] = (i32)c % 1000 * 1000000, c = (i32)c < 0 ? 0 : (i64)room, d = 0, e = 8;
    if (n == 33 && a == b && !isNamed) return supervisor_call(25 /* fcntl */, a, 1 /* F_GETFD */, 0, 0, 0, 0) < 0 ? -9 : b;
    if (n == 37) room[0] = room[1] = room[3] = 0, room[2] = a, a = 0, b = (i64)room;
    if (n == 233 && d) room[0] = *(u32*)d, memcpy(room + 1, (u32*)d + 1, 8), d = (i64)room; // An event takes 16 bytes, not 12.
    if (waits) b = (i64)room, c = c < 256 ? c : 256, f = n == 232 ? 8 : f;
    i64 said = isNamed ? through(a, b, c, d, e, f) : through ? through(number_of_call(n), a, b, c, d, e, f) : supervisor_call(number_of_call(n), a, b, c, d, e, f);
    for (i64 i = 0; waits && i < (i32)said; i++) memcpy((u32*)to + 3 * i, room + 2 * i, 4), memcpy((u32*)to + 3 * i + 1, room + 2 * i + 1, 8);
    if (n == 72 && b == 3 /* F_GETFL */ && (i32)said >= 0) said = OPEN_FLAGS(said);
    if ((n == 5 || n == 262) && !(i32)said) { // `struct stat` is shorter, and has another order.
        u64 modeAndLinks = to[2], owners = to[3];
        to[5] = to[4], to[4] = owners >> 32, to[3] = (u32)modeAndLinks | owners << 32, to[2] = modeAndLinks >> 32, to[7] = (i32)to[7];
    }
    return said;
}
#endif
INLINE void touch_page(char* at) {
    register char* x0 __asm__("x0") = at;
    if (getauxval(AT_HWCAP) & 256 /* atomics */) __asm__ volatile(".inst 0x383f301f" : : "r"(x0));
}
// Those of libc hide the addresses by a number of the process.
#define KEPT_BY_CALLS(op) op " x19,x20,[x0]; " op " x21,x22,[x0,16]; " op " x23,x24,[x0,32]; " op " x25,x26,[x0,48]; " op " x27,x28,[x0,64]; " op " x29,x30,[x0,80]; " \
    op " d8,d9,[x0,96]; " op " d10,d11,[x0,112]; " op " d12,d13,[x0,128]; " op " d14,d15,[x0,144]; "
static __attribute__((naked, returns_twice)) int note_place(ptr to) { __asm__(KEPT_BY_CALLS("stp") "mov x9,sp; str x9,[x0,160]; mov w0,0; ret"); }
static __attribute__((naked, noreturn)) void go_back(ptr to, int with) { __asm__(KEPT_BY_CALLS("ldp") "ldr x9,[x0,160]; mov sp,x9; mov w0,w1; ret"); }
#endif

// -- woven code: bun/cc/opt/arm64/words.ts --

enum { LOW_16, HIGH_16, LOW_AGAIN, LOW_WITH_SIGN, HIGH_WITH_SIGN, LOW_FOR, HIGH_FOR, USER, OF_FRAME, USER_OF_SUM, UP, DOWN, AROUND };
#define GOES_FAR(word) (((word) & 0x0a000000) == 0x08000000 /* a load or a store */ && (((word) >> 5 & 31) == 17 || ((word) >> 5 & 31) == 19))
// The instruction takes a number from a register. The same with the number in it, or 0.
static u32 holding(u32 word, i32 v) {
    u32 log = (word & 0x04800000) == 0x04800000 ? 4 : word >> 30, size = v < 0 ? -(u32)v : v;
    if (!(word >> 28 & 1)) return size < 4096 ? (word & 0xe00003ff ^ (v < 0) << 30) | 0x11000000 | size << 10 : 0;
    if ((u32)v >> log < 4096 && !(v & ~(-1u << log))) return word & 0xc4c003ff | 0x39000000 | v >> log << 10;
    return (u32)v + 256 < 512 ? word & 0xc4c003ff | 0x38000000 | (v & 511) << 12 : 0;
}
static bool is_needless(const u32* at, u32 piece, i32 v) {
    bool isShort = v >> 16 == v >> 31;
    return piece == USER_OF_SUM ? !v : piece == HIGH_16 ? !(v >> 16) : piece == LOW_AGAIN ? !(u16)v : piece == LOW_FOR ? holding(at[2], v) : isShort || piece == HIGH_FOR && holding(at[1], v);
}
static u32 with_number(u32 word, u32 piece, i32 v, bool hasNone) {
    u32 most = word >> 31 ? 63 : 31;
    if (piece == USER || piece == USER_OF_SUM) return hasNone ? holding(word, v) : word;
    if (piece >= UP) return piece == UP ? word - ((v & most) << 10) | (-v & most) << 16 : word | (v & most) << (piece == DOWN ? 16 : 10);
    if (piece == OF_FRAME) return word | (v + 15 & 0xff0) << 10;
    if ((piece == LOW_WITH_SIGN || piece == LOW_FOR) && v < 0) word ^= 1 << 30 /* movn */, v = ~v;
    return word | (u16)(piece == HIGH_16 || piece == HIGH_WITH_SIGN || piece == HIGH_FOR ? v >> 16 : v) << 5;
}
// That of a lane, or by how much lanes are shifted. `how`: where, above that which bits, and the sign if it counts backwards.
static u32 with_small_number(u32 word, i32 how, u32 v) { return word ^ (word ^ (how < 0 ? -v : v) << (how & 31)) & (how >> 8 & 63) << (how & 31); }
// It loads or stores where the two operands of the sum lead.
static u32 in_place_of(u32 sum, u32 user) { return user & ~0x1ff3e0 | sum & 0x1fe3e0 | !!(sum & 0x1c00) << 12; }
static i32 pages_in(u32 word) { return (i32)(word << 8) >> 13 << 2 | word >> 29 & 3; }
// In pages for `adrp`.
static u32 aimed(u32 word, i64 by) {
    if (word >> 31 && (word & 0x1f000000) == 0x10000000) return word & 0x9f00001f | (by & 3) << 29 | (by & 0x1ffffc) << 3;
    return (word & 0x7c000000) == 0x14000000 ? word & 0xfc000000 | by >> 2 & 0x3ffffff : word & 0xff00001f | (by & 0x1ffffc) << 3;
}

// -- vectors. Those of 256 bits take two registers. Functions that need more are left out, see compiler/emit.ts --

typedef int64x2_t __m128i;
typedef float32x4_t __m128;
typedef float64x2_t __m128d;
#define WORDS(x) ((__m128i)(x))
#define BYTES(x) ((uint8x16_t)(x))
typedef i64 __m256i __attribute__((vector_size(32), aligned(8)));
typedef f32 __m256 __attribute__((vector_size(32), aligned(8)));
typedef union { __m256i all; __m128i half[2]; } BothHalves;
#define HALF(x, i) ((BothHalves){ (__m256i)(x) }).half[i]
#define _mm256_set_m128i(high, low) ((BothHalves){ .half = { WORDS(low), WORDS(high) } }).all
#define OF_TWO(name, T, how) INLINE __m128i _mm_##name(__m128i x, __m128i y) { T a = (T)x, b = (T)y; return WORDS(how); } \
    INLINE __m256i _mm256_##name(__m256i a, __m256i b) { return _mm256_set_m128i(_mm_##name(HALF(a, 1), HALF(b, 1)), _mm_##name(HALF(a, 0), HALF(b, 0))); }
#define BY_LANES(name, how) OF_TWO(name##_epu8, uint8x16_t, how##_u8(a, b)) OF_TWO(name##_epi8, int8x16_t, how##_s8(a, b)) OF_TWO(name##_epu16, uint16x8_t, how##_u16(a, b)) \
    OF_TWO(name##_epi16, int16x8_t, how##_s16(a, b)) OF_TWO(name##_epu32, uint32x4_t, how##_u32(a, b)) OF_TWO(name##_epi32, int32x4_t, how##_s32(a, b))
BY_LANES(min, vminq) BY_LANES(max, vmaxq) BY_LANES(adds, vqaddq) BY_LANES(subs, vqsubq) BY_LANES(avg, vrhaddq)
#define ZIPS(L, T) OF_TWO(unpacklo_epi##L, T, vzip1q_u##L(a, b)) OF_TWO(unpackhi_epi##L, T, vzip2q_u##L(a, b))
ZIPS(8, uint8x16_t) ZIPS(16, uint16x8_t) ZIPS(32, uint32x4_t) ZIPS(64, uint64x2_t)
OF_TWO(andnot_si128, uint8x16_t, b & ~a)
OF_TWO(packs_epi16, int16x8_t, vqmovn_high_s16(vqmovn_s16(a), b))
OF_TWO(packs_epi32, int32x4_t, vqmovn_high_s32(vqmovn_s32(a), b))
OF_TWO(packus_epi16, int16x8_t, vqmovun_high_s16(vqmovun_s16(a), b))
OF_TWO(packus_epi32, int32x4_t, vqmovun_high_s32(vqmovun_s32(a), b))
OF_TWO(mul_epu32, uint64x2_t, vmull_u32(vmovn_u64(a), vmovn_u64(b)))
OF_TWO(mul_epi32, int64x2_t, vmull_s32(vmovn_s64(a), vmovn_s64(b)))
OF_TWO(mulhi_epu16, uint16x8_t, vuzp2q_u16((uint16x8_t)vmull_u16(vget_low_u16(a), vget_low_u16(b)), (uint16x8_t)vmull_high_u16(a, b)))
OF_TWO(mulhrs_epi16, int16x8_t, vrshrn_high_n_s32(vrshrn_n_s32(vmull_s16(vget_low_s16(a), vget_low_s16(b)), 15), vmull_high_s16(a, b), 15))
OF_TWO(mulhi_epi16, int16x8_t, vuzp2q_s16((int16x8_t)vmull_s16(vget_low_s16(a), vget_low_s16(b)), (int16x8_t)vmull_high_s16(a, b)))
#define _mm_abs_epi16(a) vabsq_s16((int16x8_t)(a))
#define _mm256_abs_epi16(a) _mm256_set_m128i(_mm_abs_epi16(HALF(a, 1)), _mm_abs_epi16(HALF(a, 0)))
OF_TWO(madd_epi16, int16x8_t, vpaddq_s32(vmull_s16(vget_low_s16(a), vget_low_s16(b)), vmull_high_s16(a, b)))
OF_TWO(maddubs_epi16, int16x8_t, vqaddq_s16((a & 255) * (b << 8 >> 8), (int16x8_t)((uint16x8_t)a >> 8) * (b >> 8)))
OF_TWO(sad_epu8, uint8x16_t, vpaddlq_u32(vpaddlq_u16(vpaddlq_u8(vabdq_u8(a, b)))))
OF_TWO(shuffle_epi8, uint8x16_t, vqtbl1q_u8(a, b & 0x8f))
OF_TWO(sllv_epi32, uint32x4_t, vshlq_u32(a, (int32x4_t)vminq_u32(b, vdupq_n_u32(32))))
OF_TWO(srlv_epi32, uint32x4_t, vshlq_u32(a, -(int32x4_t)vminq_u32(b, vdupq_n_u32(32))))
OF_TWO(sllv_epi64, uint64x2_t, vshlq_u64(a, (int64x2_t)b) & (b < 64))
OF_TWO(srlv_epi64, uint64x2_t, vshlq_u64(a, -(int64x2_t)b) & (b < 64))
#define BYTES_OF_LANES(i, most) BYTES(((uint32x4_t)(i) & most) * 0x04040404 + 0x03020100)
#define _mm_permutevar_ps(a, i) vqtbl1q_u8(BYTES(a), BYTES_OF_LANES(i, 3))
#define _mm_blend_epi32(a, b, n) __builtin_shufflevector((uint32x4_t)(a), (uint32x4_t)(b), ((n) & 1) * 4, ((n) >> 1 & 1) * 4 + 1, ((n) >> 2 & 1) * 4 + 2, ((n) >> 3 & 1) * 4 + 3)
#define _mm_alignr_epi8(high, low, n) ((n) == 16 ? BYTES(high) : vextq_u8(BYTES(low), BYTES(high), (n) & 15))
#define _mm_srli_si128(a, n) WORDS(vextq_u8(BYTES(a), vdupq_n_u8(0), n))
#define _mm_shuffle_ps(a, b, n) __builtin_shufflevector(a, b, (n) & 3, (n) >> 2 & 3, 4 + ((n) >> 4 & 3), 4 + ((n) >> 6 & 3))
#define _mm_shuffle_epi32(a, n) ({ __m128 a_ = (__m128)(a); _mm_shuffle_ps(a_, a_, n); })
#define _mm_cvtepu8_epi16(a) vmovl_u8(vget_low_u8(BYTES(a)))
#define _mm_cvtepu16_epi32(a) vmovl_u16(vget_low_u16((uint16x8_t)(a)))
#define _mm_cvtepi16_epi32(a) vmovl_s16(vget_low_s16((int16x8_t)(a)))
#define _mm_cvtepu8_epi32(a) _mm_cvtepu16_epi32(_mm_cvtepu8_epi16(a))
#define _mm_testz_si128(a, b) !vmaxvq_u32((uint32x4_t)((a) & (b)))
#define _mm_minpos_epu16(a) vminvq_u16((uint16x8_t)(a))
#define _mm_cvtsi128_si32(x) (x)
INLINE u32 _mm_movemask_epi8(__m128i a) {
    uint8x16_t bits = BYTES((int8x16_t)a >> 7) & (uint8x16_t){ 1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128 };
    return vaddvq_u16((uint16x8_t)vzip1q_u8(bits, vextq_u8(bits, bits, 8)));
}
#define _mm_movemask_ps(a) vaddvq_u32((uint32x4_t)(a) >> 31 << (uint32x4_t){ 0, 1, 2, 3 })
#define _mm_load1_ps(p) vdupq_n_u32(*(UNALIGNED(u32)*)(p))
#define _mm_crc32_u8 __crc32cb
#define _mm_crc32_u64 __crc32cd
#define _mm_aesenc_si128(a, key) (vaesmcq_u8(vaeseq_u8(BYTES(a), vdupq_n_u8(0))) ^ BYTES(key))
#define _mm_aesenclast_si128(a, key) (vaeseq_u8(BYTES(a), vdupq_n_u8(0)) ^ BYTES(key))
#define _mm_aesdec_si128(a, key) (vaesimcq_u8(vaesdq_u8(BYTES(a), vdupq_n_u8(0))) ^ BYTES(key))
#define _mm_aesdeclast_si128(a, key) (vaesdq_u8(BYTES(a), vdupq_n_u8(0)) ^ BYTES(key))
#define _mm_clmulepi64_si128(a, b, n) vreinterpretq_u8_p128(vmull_p64((a)[(n) & 1], (b)[(n) >> 4]))
// Of four rounds, the first two have become the last two words.
#define LANES(x) ((uint32x4_t)(x))
#define _mm_sha256rnds2_epu32(cdgh, abef, w) ({ uint32x4_t x_ = LANES(abef), y_ = LANES(cdgh), w_ = LANES(w), abcd_ = __builtin_shufflevector(x_, y_, 3, 2, 7, 6), efgh_ = __builtin_shufflevector(x_, y_, 1, 0, 5, 4); \
    __builtin_shufflevector(vsha256h2q_u32(efgh_, abcd_, w_), vsha256hq_u32(abcd_, efgh_, w_), 3, 2, 7, 6); })
#define _mm_sha256msg1_epu32(a, b) vsha256su0q_u32(LANES(a), LANES(b))
#define _mm_sha256msg2_epu32(a, b) vsha256su1q_u32(LANES(a), vdupq_n_u32(0), vsetq_lane_u32(0, LANES(b), 0))
#define BACKWARDS(x) LANES(_mm_shuffle_epi32(x, 0x1b))
#define _mm_sha1rnds4_epu32(abcd, w, f) ({ uint32x4_t s_ = BACKWARDS(abcd), w_ = BACKWARDS(w) + (u32[]){ 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6 }[f]; \
    BACKWARDS((f) == 0 ? vsha1cq_u32(s_, 0, w_) : (f) == 2 ? vsha1mq_u32(s_, 0, w_) : vsha1pq_u32(s_, 0, w_)); })
#define _mm_sha1nexte_epu32(abcd, w) (LANES(w) + vsetq_lane_u32(vsha1h_u32(LANES(abcd)[3]), vdupq_n_u32(0), 3))
#define _mm_sha1msg1_epu32(a, b) (BYTES(a) ^ vextq_u8(BYTES(b), BYTES(a), 8))
#define _mm_sha1msg2_epu32(a, b) BACKWARDS(vsha1su1q_u32(BACKWARDS(a), BACKWARDS(b)))
#define WITH_POINT(s, T, U, L) \
    INLINE T _mm_add_p##s(T a, T b) { return a + b; } INLINE T _mm_sub_p##s(T a, T b) { return a - b; } INLINE T _mm_mul_p##s(T a, T b) { return a * b; } INLINE T _mm_div_p##s(T a, T b) { return a / b; } \
    INLINE U _mm_cmpeq_p##s(T a, T b) { return a == b; } INLINE U _mm_cmplt_p##s(T a, T b) { return a < b; } INLINE U _mm_cmple_p##s(T a, T b) { return a <= b; } \
    INLINE T _mm_min_p##s(T a, T b) { return vbslq_f##L(a < b, a, b); } INLINE T _mm_max_p##s(T a, T b) { return vbslq_f##L(a > b, a, b); } INLINE T _mm_sqrt_p##s(T a) { return vsqrtq_f##L(a); } \
    INLINE T _mm_round_p##s(T a, int how) { return how == 8 ? vrndnq_f##L(a) : how == 9 ? vrndmq_f##L(a) : how == 10 ? vrndpq_f##L(a) : vrndq_f##L(a); }
WITH_POINT(s, __m128, uint32x4_t, 32) WITH_POINT(d, __m128d, uint64x2_t, 64)
#define _mm_cvtepi32_ps(a) vcvtq_f32_s32((int32x4_t)(a))
#define _mm_cvtepi32_pd(a) vcvtq_f64_s64(vmovl_s32(vget_low_s32((int32x4_t)(a))))
#define _mm_cvtps_pd(a) vcvt_f64_f32(vget_low_f32(a))
#define _mm_cvtpd_ps(a) vcombine_f32(vcvt_f32_f64(a), vdup_n_f32(0))
// What does not fit becomes the least number.
INLINE __m128i _mm_cvttps_epi32(__m128 a) { return WORDS(vbslq_s32(a < 0x1p31f, vcvtq_s32_f32(a), vdupq_n_s32(1u << 31))); }
INLINE __m128i _mm_cvttpd_epi32(__m128d a) { return WORDS(vcombine_s32(vqmovn_s64(vbslq_s64(a < 0x1p31, vcvtq_s64_f64(a), vdupq_n_s64(INT64_MIN))), vdup_n_s32(0))); }
INLINE i64 _mm_cvttsd_si64(f64 a) { i64 r; __asm__("fcvtzs %0,%d1; cmn %0,1; fccmp %d1,%d1,1,vc; csel %0,%2,%0,vs" : "=&r"(r) : "w"(a), "r"(INT64_MIN) : "cc"); return r; }
#define _mm_set_sd(a) (a)
#define EACH_HALF(name, T, a, b, high, low) _mm256_set_m128i(_mm_##name((T)HALF(a, 1), (T)HALF(b, 1), high), _mm_##name((T)HALF(a, 0), (T)HALF(b, 0), low))
#define _mm256_alignr_epi8(a, b, n) EACH_HALF(alignr_epi8, __m128i, a, b, n, n)
#define _mm256_shuffle_ps(a, b, n) EACH_HALF(shuffle_ps, __m128, a, b, n, n)
#define _mm256_shuffle_epi32(a, n) EACH_HALF(shuffle_ps, __m128, a, a, n, n)
#define _mm256_blend_epi32(a, b, n) EACH_HALF(blend_epi32, __m128i, a, b, (n) >> 4, n)
#define _mm256_andnot_si256 _mm256_andnot_si128
#define _mm256_add_ps(a, b) ((a) + (b))
#define _mm256_mul_ps(a, b) ((a) * (b))
#define _mm256_cvttps_epi32(a) _mm256_set_m128i(_mm_cvttps_epi32((__m128)HALF(a, 1)), _mm_cvttps_epi32((__m128)HALF(a, 0)))
#define _mm_fmadd_ps(a, b, c) vfmaq_f32(c, a, b)
#define _mm256_fmadd_ps(a, b, c) _mm256_set_m128i(_mm_fmadd_ps((__m128)HALF(a, 1), (__m128)HALF(b, 1), (__m128)HALF(c, 1)), _mm_fmadd_ps((__m128)HALF(a, 0), (__m128)HALF(b, 0), (__m128)HALF(c, 0)))
#define _mm256_cvtepi32_ps(a) _mm256_set_m128i(_mm_cvtepi32_ps(HALF(a, 1)), _mm_cvtepi32_ps(HALF(a, 0)))
#define _mm256_broadcastsi128_si256(a) _mm256_set_m128i(a, a)
#define _mm256_broadcast_ss(p) ((u32x8){ 0 } + *(UNALIGNED(u32)*)(p))
#define _mm256_extracti128_si256 HALF
#define _mm256_castsi256_si128(a) HALF(a, 0)
#define _mm256_cvtepu8_epi16(a) _mm256_set_m128i(vmovl_high_u8(BYTES(a)), _mm_cvtepu8_epi16(a))
#define _mm256_cvtepu16_epi32(a) _mm256_set_m128i(vmovl_high_u16((uint16x8_t)(a)), _mm_cvtepu16_epi32(a))
#define _mm256_cvtepi16_epi32(a) _mm256_set_m128i(vmovl_high_s16((int16x8_t)(a)), _mm_cvtepi16_epi32(a))
#define _mm256_cvtepu8_epi32(a) _mm256_cvtepu16_epi32(_mm_cvtepu8_epi16(a))
#define _mm256_permute4x64_epi64(a, always0xd8) _mm256_set_m128i(vzip2q_s64(HALF(a, 0), HALF(a, 1)), vzip1q_s64(HALF(a, 0), HALF(a, 1)))
#define _mm256_permute2x128_si256(a, b, n) _mm256_set_m128i(HALF(b, (n) >> 4 & 1), HALF(a, (n) & 1)) // the lower half is always from `a`, the upper from `b`
#define _mm256_testz_si256(a, b) _mm_testz_si128(HALF((a) & (b), 0) | HALF((a) & (b), 1), vdupq_n_s64(-1))
#define _mm256_movemask_ps(a) (_mm_movemask_ps(HALF(a, 0)) | _mm_movemask_ps(HALF(a, 1)) << 4)
#define _mm256_movemask_epi8(a) (_mm_movemask_epi8(HALF(a, 0)) | _mm_movemask_epi8(HALF(a, 1)) << 16)
INLINE uint8x16_t of_both(__m256i a, uint8x16_t bytes) { return vqtbx1q_u8(vqtbl1q_u8(BYTES(HALF(a, 0)), bytes), BYTES(HALF(a, 1)), bytes ^ 16); }
#define _mm256_permutevar8x32_epi32(a, i) _mm256_set_m128i(of_both(a, BYTES_OF_LANES(HALF(i, 1), 7)), of_both(a, BYTES_OF_LANES(HALF(i, 0), 7)))
#endif
