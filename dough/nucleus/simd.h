// The instructions that lib/simd.ts declares. ../simd.ts says what they mean. R: the type of the result. P, M: how the intrinsics of this width begin, and what they
// take. L: the bits of a lane. S: the type with signed lanes. All arguments are variables or constants. A `Cpu` proves a feature, and has no other use.
#ifndef __aarch64__
#include <nmmintrin.h>
#endif
#define TARGET(list) __attribute__((target(BY_MACHINE("sse4.2,popcnt,prfchw" list, "crc,aes,sha2"))))
#define AT_LEAST __attribute__((target(BY_MACHINE("sse4.2,popcnt,prfchw", "crc"))))
#ifdef __clang__
#pragma clang attribute push(AT_LEAST, apply_to = function)
#define END_OF_FUNCTIONS _Pragma("clang attribute pop")
#define IF_CLANG(a, b) (a)
#else
#define END_OF_FUNCTIONS
#define IF_CLANG(a, b) (b)
#endif
#if defined __clang__ || defined __aarch64__
#define IN_REGISTER
#define EACH_BLOCK(R, P, m) P_v_repeat(R, P, , , , , m)
#else
#define IN_REGISTER , __needs_avx__
#define EACH_BLOCK(R, P, m) ({ R r_; __asm__(BY##P("movdqu", "vbroadcasti128", "vbroadcasti32x4") " %1,%0" : "=v"(r_) : "m"(m)); r_; })
#endif
#define CPU_1(X) X(avx2) X(fma) X(bmi) X(bmi2) X(lzcnt) X(movbe)
#define CPU_32(X) X(avx512f) X(avx512bw) X(avx512dq) X(avx512vl) X(avx512cd)
#define CPU_2(X) CPU_32(X) X(avx512vbmi) X(avx512vbmi2) X(avx512ifma) X(avx512bitalg) X(avx512vpopcntdq) X(avx512vnni)
#define CPU_4(X) X(aes) X(pclmul)
#define CPU_8(X) X(vaes) X(vpclmulqdq)
#define CPU_16(X) X(sha)
#define NAMED(x) "," #x
#define THERE(x) &&__builtin_cpu_supports(#x)
#define HAS(bit, name) (BY_MACHINE(1 CPU_##bit(THERE), !(bit & ~21) && !(~getauxval(AT_HWCAP) & (bit & 4) * 6 /* aes, pmull */ + (bit & 16) * 6 /* sha1, sha2 */)) && !strstr(without, name) ? bit : 0)
SHARED int cpu_has IS(0);
#define VECTOR(T, n) typedef T T##x##n __attribute__((vector_size(n * sizeof(T)), aligned(8) IN_REGISTER));
#define VECTORS(T, a, b, c) VECTOR(u##T, a) VECTOR(u##T, b) VECTOR(u##T, c) VECTOR(i##T, a) VECTOR(i##T, b) VECTOR(i##T, c)
VECTORS(8, 16, 32, 64) VECTORS(16, 8, 16, 32) VECTORS(32, 4, 8, 16) VECTORS(64, 2, 4, 8) VECTOR(f64, 2)
typedef unsigned __int128 u128 __attribute__((aligned(8)));
#define BY_mm(a, b, c) a
#define BY_mm256(a, b, c) b
#define BY_mm512(a, b, c) c
#define ONE(R, P, M, name, a) ((R)P##_##name((M)(a)))
#define TWO(R, P, M, name, a, b) ((R)P##_##name((M)(a), (M)(b)))
#define UNALIGNED(T) T __attribute__((aligned(1), may_alias))

// These six leave the check to lib/simd.ts, where it can be proven.
#define SPAN(s, i, n, size) ((char*)s.p + (i) * (size))
#define P_v_load(R, P, M, L, S, s, i, n) ({ typedef UNALIGNED(R) u_; *(u_*)SPAN(s, i, n, sizeof(R) / (n)); })
#define P_v_store(R, P, M, L, S, s, i, n, v) ({ typedef UNALIGNED(S) u_; *(u_*)SPAN(s, i, n, sizeof(S) / (n)) = (S)(v); (void)0; })
#define P_v_loadBlock(R, P, M, L, S, s, i) ({ typedef UNALIGNED(u8x16) u_; EACH_BLOCK(R, P, (*(u_*)SPAN(s, i, 16, 1))); })
#define P_v_loadSplat32(R, P, M, L, S, s, i, n) ((R)BY##P(_mm_load1_ps, _mm256_broadcast_ss, SPLAT512)((float*)SPAN(s, i, n, 4 / (n))))
#define P_v_prefetch(R, P, M, L, S, s, i) __builtin_prefetch((char*)((u64)s.p + (u64)(i)), 0, 3)
#define SPLAT512(p) _mm512_set1_epi32(*(UNALIGNED(int)*)(p))
#define P_v_loadPart(R, P, M, L, S, s, i, n) BY##P(PART_IN(R, s, i, n), PART_IN(R, s, i, n), (R)_mm512_maskz_loadu_epi8(_bzhi_u64(-1, n), SPAN(s, i, n, 1)))
#define P_v_storePart(R, P, M, L, S, s, i, n, v) BY##P(PART_OUT(s, i, n, v), PART_OUT(s, i, n, v), _mm512_mask_storeu_epi8(SPAN(s, i, n, 1), _bzhi_u64(-1, n), (M)(v)))
// What lies in the page of a byte that is there can be read. It is not looked at.
#if defined TSAN || __has_feature(address_sanitizer)
#define IN_ONE_PAGE(p, size) 0
#else
#define IN_ONE_PAGE(p, size) (((u64)(p) & 4095) <= 4096 - (size))
#endif
static const u64 EDGE[8] __attribute__((aligned(64))) = { -1, -1, -1, -1 };
#define PART_IN(R, s, i, n) ({ typedef UNALIGNED(R) u_; const char* p_ = (n) ? SPAN(s, i, n, 1) : (const char*)EDGE; R r_; if (IF_CLANG(1, 0)) __asm__("" : "+r"(p_)); \
    if (LIKELY(IN_ONE_PAGE(p_, sizeof(R)))) r_ = *(u_*)p_ & *(u_*)((char*)EDGE + 32 - (n)); else { char b_[sizeof(R)] = { 0 }; memcpy(b_, p_, n); r_ = *(u_*)b_; } r_; })
#define PART_OUT(s, i, n, v) ({ __typeof__(v) v_ = (v); memcpy(SPAN(s, i, n, 1), &v_, n); (void)0; })

#define P_v_splat8(R, P, M, L, S, d, x) ((R){ 0 } + (u8)(x))
#define P_v_splat16(R, P, M, L, S, d, x) ((R){ 0 } + (u16)(x))
#define P_v_splat32(R, P, M, L, S, d, x) ((R){ 0 } + (u32)(x))
#define P_v_splat64(R, P, M, L, S, d, x) ((R){ 0 } + (u64)(x))
#define P_v_u8x16(R, P, M, L, S, ...) ((R){ __VA_ARGS__ })
#define IN_mm(...) __VA_ARGS__
#define IN_mm256(...) __VA_ARGS__, __VA_ARGS__
#define IN_mm512(...) IN_mm256(IN_mm256(__VA_ARGS__))
#define P_v_inEachBlock(R, P, M, L, S, d, ...) ((R){ IN##P(__VA_ARGS__) })
#define P_v_u16x8(R, P, M, L, S, ...) ((R){ __VA_ARGS__ })
#define P_v_u32x4(R, P, M, L, S, ...) ((R){ __VA_ARGS__ })
#define P_v_u64x2(R, P, M, L, S, ...) ((R){ __VA_ARGS__ })
#define P_v_as8(R, P, M, L, S, a) ((R)(a))
#define P_v_as16(R, P, M, L, S, a) ((R)(a))
#define P_v_as32(R, P, M, L, S, a) ((R)(a))
#define P_v_as64(R, P, M, L, S, a) ((R)(a))
#define P_v_lane(R, P, M, L, S, a, i) ((R)(a)[(i) & (sizeof(S) * 8 / L - 1)])
#define P_v_withLane(R, P, M, L, S, a, i, x) ({ R r_ = (a); r_[(i) & (sizeof(S) * 8 / L - 1)] = (x); r_; })
#define P_v_repeat(R, P, M, L, S, d, a) ((R)BY##P((a), _mm256_broadcastsi128_si256((__m128i)(a)), _mm512_broadcast_i32x4((__m128i)(a))))
#define P_v_block(R, P, M, L, S, a, i) ((R)BY##P((a), _mm256_extracti128_si256((M)(a), (i) & 1), _mm512_extracti32x4_epi32((M)(a), i)))
#define P_v_low(R, P, M, L, S, a) ((R)LOWER(P, a))
#define P_v_high(R, P, M, L, S, a) ((R)UPPER(P, a))
#define P_v_join(R, P, M, L, S, d, a, b) ((R)BY##P(, _mm256_set_m128i((__m128i)(b), (__m128i)(a)), _mm512_inserti64x4(_mm512_castsi256_si512((__m256i)(a)), (__m256i)(b), 1)))

#define P_v_add(R, P, M, L, S, a, b) ((a) + (b))
#define P_v_sub(R, P, M, L, S, a, b) ((a) - (b))
#define P_v_mul(R, P, M, L, S, a, b) ((a) * (b))
#define P_v_and(R, P, M, L, S, a, b) ((a) & (b))
#define P_v_or(R, P, M, L, S, a, b) ((a) | (b))
#define P_v_xor(R, P, M, L, S, a, b) ((a) ^ (b))
#define P_v_andNot(R, P, M, L, S, a, b) ((R)BY##P(_mm_andnot_si128, _mm256_andnot_si256, _mm512_andnot_si512)((M)(b), (M)(a)))
#define P_v_xor3(R, P, M, L, S, a, b, c) ((a) ^ (b) ^ (c))
#define P_v_choose(R, P, M, L, S, m, a, b) ((a) & (m) | (b) & ~(m))
#define P_v_shl(R, P, M, L, S, a, n) ((a) << ((n) & (L - 1)))
#define P_v_shr(R, P, M, L, S, a, n) ((a) >> ((n) & (L - 1)))
#define P_v_shrSigned(R, P, M, L, S, a, n) ((R)((S)(a) >> ((n) & (L - 1))))
#define P_v_rotl32s(R, P, M, L, S, a, n) ((a) << (n) | (a) >> (-(n) & 31))
#define P_v_rotl64s(R, P, M, L, S, a, n) ((a) << (n) | (a) >> (-(n) & 63))
// In a function that has AVX-512.
#define P_x_loadPart(R, P, M, L, S, s, i, n) ((R)P##_maskz_loadu_epi8(_bzhi_u64(-1, n), SPAN(s, i, n, 1)))
#define P_x_xor3(R, P, M, L, S, a, b, c) ((R)P##_ternarylogic_epi64((M)(a), (M)(b), (M)(c), 0x96))
#define P_x_choose(R, P, M, L, S, m, a, b) ((R)P##_ternarylogic_epi64((M)(m), (M)(a), (M)(b), 0xca))
#define P_x_rotl32s(R, P, M, L, S, a, n) ((R)P##_rol_epi32((M)(a), n))
#define P_x_rotl64s(R, P, M, L, S, a, n) ((R)P##_rol_epi64((M)(a), n))
#define P_v_eq(R, P, M, L, S, a, b) ((R)((a) == (b)))
#define P_v_gt(R, P, M, L, S, a, b) ((R)((a) > (b)))
#define P_v_gtSigned(R, P, M, L, S, a, b) ((R)((S)(a) > (S)(b)))
#define P_v_min8(R, P, M, L, S, a, b) TWO(R, P, M, min_epu8, a, b)
#define P_v_max8(R, P, M, L, S, a, b) TWO(R, P, M, max_epu8, a, b)
#define P_v_min16(R, P, M, L, S, a, b) TWO(R, P, M, min_epu16, a, b)
#define P_v_max16(R, P, M, L, S, a, b) TWO(R, P, M, max_epu16, a, b)
#define P_v_min32(R, P, M, L, S, a, b) TWO(R, P, M, min_epu32, a, b)
#define P_v_max32(R, P, M, L, S, a, b) TWO(R, P, M, max_epu32, a, b)
#define P_v_minSigned8(R, P, M, L, S, a, b) TWO(R, P, M, min_epi8, a, b)
#define P_v_minSigned16(R, P, M, L, S, a, b) TWO(R, P, M, min_epi16, a, b)
#define P_v_maxSigned16(R, P, M, L, S, a, b) TWO(R, P, M, max_epi16, a, b)
#define P_v_minSigned32(R, P, M, L, S, a, b) TWO(R, P, M, min_epi32, a, b)
#define P_v_maxSigned32(R, P, M, L, S, a, b) TWO(R, P, M, max_epi32, a, b)
#define P_v_addSaturatedSigned(R, P, M, L, S, a, b) TWO(R, P, M, adds_epi8, a, b)
#define P_v_subSaturatedSigned(R, P, M, L, S, a, b) TWO(R, P, M, subs_epi8, a, b)
#define P_v_addSaturatedSigned16(R, P, M, L, S, a, b) TWO(R, P, M, adds_epi16, a, b)
#define P_v_subSaturatedSigned16(R, P, M, L, S, a, b) TWO(R, P, M, subs_epi16, a, b)
#define P_v_addSaturated16(R, P, M, L, S, a, b) TWO(R, P, M, adds_epu16, a, b)
#define P_v_subSaturated16(R, P, M, L, S, a, b) TWO(R, P, M, subs_epu16, a, b)
#define P_v_splatFloat(R, P, M, L, S, x) ((R){ x, x })
#define P_v_div(R, P, M, L, S, a, b) ((a) / (b))
#define P_v_floatBits(R, P, M, L, S, a) ((R)P##_cvtepi32_ps((M)(a)))
#define P_v_addFloats(R, P, M, L, S, a, b) ((R)P##_add_ps((FLOATS(P))(a), (FLOATS(P))(b)))
#define P_v_mulFloats(R, P, M, L, S, a, b) ((R)P##_mul_ps((FLOATS(P))(a), (FLOATS(P))(b)))
#define P_v_subFloats(R, P, M, L, S, a, b) ((R)_mm_sub_ps((__m128)(a), (__m128)(b)))
#define P_v_divFloats(R, P, M, L, S, a, b) ((R)_mm_div_ps((__m128)(a), (__m128)(b)))
#define P_v_lesserFloats(R, P, M, L, S, a, b) ((R)_mm_min_ps((__m128)(a), (__m128)(b)))
#define P_v_greaterFloats(R, P, M, L, S, a, b) ((R)_mm_max_ps((__m128)(a), (__m128)(b)))
#define P_v_eqFloats(R, P, M, L, S, a, b) ((R)_mm_cmpeq_ps((__m128)(a), (__m128)(b)))
#define P_v_ltFloats(R, P, M, L, S, a, b) ((R)_mm_cmplt_ps((__m128)(a), (__m128)(b)))
#define P_v_leFloats(R, P, M, L, S, a, b) ((R)_mm_cmple_ps((__m128)(a), (__m128)(b)))
#define P_v_addDoubles(R, P, M, L, S, a, b) ((R)_mm_add_pd((__m128d)(a), (__m128d)(b)))
#define P_v_mulDoubles(R, P, M, L, S, a, b) ((R)_mm_mul_pd((__m128d)(a), (__m128d)(b)))
#define P_v_subDoubles(R, P, M, L, S, a, b) ((R)_mm_sub_pd((__m128d)(a), (__m128d)(b)))
#define P_v_divDoubles(R, P, M, L, S, a, b) ((R)_mm_div_pd((__m128d)(a), (__m128d)(b)))
#define P_v_lesserDoubles(R, P, M, L, S, a, b) ((R)_mm_min_pd((__m128d)(a), (__m128d)(b)))
#define P_v_greaterDoubles(R, P, M, L, S, a, b) ((R)_mm_max_pd((__m128d)(a), (__m128d)(b)))
#define P_v_eqDoubles(R, P, M, L, S, a, b) ((R)_mm_cmpeq_pd((__m128d)(a), (__m128d)(b)))
#define P_v_ltDoubles(R, P, M, L, S, a, b) ((R)_mm_cmplt_pd((__m128d)(a), (__m128d)(b)))
#define P_v_leDoubles(R, P, M, L, S, a, b) ((R)_mm_cmple_pd((__m128d)(a), (__m128d)(b)))
#define P_v_sqrtFloats(R, P, M, L, S, a) ((R)_mm_sqrt_ps((__m128)(a)))
#define P_v_sqrtDoubles(R, P, M, L, S, a) ((R)_mm_sqrt_pd((__m128d)(a)))
#define P_v_roundFloats(R, P, M, L, S, a, how) ((R)_mm_round_ps((__m128)(a), 8 | (how)))
#define P_v_roundDoubles(R, P, M, L, S, a, how) ((R)_mm_round_pd((__m128d)(a), 8 | (how)))
#define P_v_intsOfFloats(R, P, M, L, S, a) ((R)P##_cvttps_epi32((FLOATS(P))(a)))
#define P_v_intsOfDoubles(R, P, M, L, S, a) ((R)_mm_cvttpd_epi32((__m128d)(a)))
#define P_v_doublesOfInts(R, P, M, L, S, a) ((R)_mm_cvtepi32_pd((__m128i)(a)))
#define P_v_doublesOfFloats(R, P, M, L, S, a) ((R)_mm_cvtps_pd((__m128)(a)))
#define P_v_floatsOfDoubles(R, P, M, L, S, a) ((R)_mm_cvtpd_ps((__m128d)(a)))
#define P_v_mix32(R, P, M, L, S, a, b, i, j, k, l) ((R)_mm_shuffle_ps((__m128)(a), (__m128)(b), (i) | (j) << 2 | (k) << 4 | (l) << 6))
#define P_v_average8(R, P, M, L, S, a, b) TWO(R, P, M, avg_epu8, a, b)
#define P_v_average16(R, P, M, L, S, a, b) TWO(R, P, M, avg_epu16, a, b)
#define P_v_maxSigned8(R, P, M, L, S, a, b) TWO(R, P, M, max_epi8, a, b)
#define P_v_mulWideSigned32(R, P, M, L, S, a, b) TWO(R, P, M, mul_epi32, a, b)
#define P_v_topBits32(R, P, M, L, S, a) ((u64)BY##P(_mm_movemask_ps((__m128)(a)), _mm256_movemask_ps((__m256)(a)), _mm512_movepi32_mask((M)(a))))
#define P_v_addSaturated(R, P, M, L, S, a, b) TWO(R, P, M, adds_epu8, a, b)
#define P_v_subSaturated(R, P, M, L, S, a, b) TWO(R, P, M, subs_epu8, a, b)
#define P_v_mulHigh16(R, P, M, L, S, a, b) TWO(R, P, M, mulhi_epu16, a, b)
#define P_v_mulWide32(R, P, M, L, S, a, b) TWO(R, P, M, mul_epu32, a, b)
#define P_v_mulAdd8(R, P, M, L, S, a, b) TWO(R, P, M, maddubs_epi16, a, b)
#define P_v_mulRounded16(R, P, M, L, S, a, b) TWO(R, P, M, mulhrs_epi16, a, b)
#define P_v_mulHighSigned16(R, P, M, L, S, a, b) TWO(R, P, M, mulhi_epi16, a, b)
#define P_v_magnitude16(R, P, M, L, S, a) ((R)P##_abs_epi16((M)(a)))
#define P_v_mulAdd16(R, P, M, L, S, a, b) TWO(R, P, M, madd_epi16, a, b)
#define P_v_sum8(R, P, M, L, S, a) TWO(R, P, M, sad_epu8, a, (M){ 0 })
#define P_v_distance8(R, P, M, L, S, a, b) TWO(R, P, M, sad_epu8, a, b)
#define P_v_topBits(R, P, M, L, S, a) ((u64)BY##P((u32)_mm_movemask_epi8, (u32)_mm256_movemask_epi8, _mm512_movepi8_mask)((M)(a)))
#define P_v_equalBits(R, P, M, L, S, a, b) ((u64)BY##P((u32)_mm_movemask_epi8((M)((a) == (b))), (u32)_mm256_movemask_epi8((M)((a) == (b))), _mm512_cmpeq_epi8_mask((M)(a), (M)(b))))
#define P_v_least16(R, P, M, L, S, a) ((R)(uint16_t)_mm_cvtsi128_si32(_mm_minpos_epu16((__m128i)(a))))
#define P_v_isZero(R, P, M, L, S, a) ((bool)BY##P(_mm_testz_si128((M)(a), (M)(a)), _mm256_testz_si256((M)(a), (M)(a)), !_mm512_test_epi64_mask((M)(a), (M)(a))))

#define P_v_shuffle(R, P, M, L, S, a, b) TWO(R, P, M, shuffle_epi8, a, b)
#define P_v_slide(R, P, M, L, S, a, b, n) ((R)P##_alignr_epi8((M)(b), (M)(a), n))
#define P_v_pick32(R, P, M, L, S, a, i, j, k, l) ((R)P##_shuffle_epi32((M)(a), (i) | (j) << 2 | (k) << 4 | (l) << 6))
#define P_v_zipLow(R, P, M, L, S, a, b) TWO(R, P, M, unpacklo_epi##L, a, b)
#define P_v_zipHigh(R, P, M, L, S, a, b) TWO(R, P, M, unpackhi_epi##L, a, b)
#define P_v_pack16(R, P, M, L, S, a, b) TWO(R, P, M, packus_epi16, a, b)
#define P_v_pack32(R, P, M, L, S, a, b) TWO(R, P, M, packus_epi32, a, b)
#define P_v_packSigned16(R, P, M, L, S, a, b) TWO(R, P, M, packs_epi16, a, b)
#define P_v_packSigned32(R, P, M, L, S, a, b) TWO(R, P, M, packs_epi32, a, b)
#define FLOATS(P) BY##P(__m128, __m256, __m512)
#define P_v_evens32(R, P, M, L, S, a, b) ((R)P##_shuffle_ps((FLOATS(P))(a), (FLOATS(P))(b), 0x88))
#define P_v_odds32(R, P, M, L, S, a, b) ((R)P##_shuffle_ps((FLOATS(P))(a), (FLOATS(P))(b), 0xdd))
#define LOWER(P, a) BY##P((__m128i)(a), _mm256_castsi256_si128((__m256i)(a)), _mm512_castsi512_si256((__m512i)(a)))
#define UPPER(P, a) BY##P(_mm_srli_si128((__m128i)(a), 8), _mm256_extracti128_si256((__m256i)(a), 1), _mm512_extracti64x4_epi64((__m512i)(a), 1))
#define P_v_widenLow8(R, P, M, L, S, a) ((R)P##_cvtepu8_epi16(LOWER(P, a)))
#define P_v_widenHigh8(R, P, M, L, S, a) ((R)P##_cvtepu8_epi16(UPPER(P, a)))
#define P_v_widenLow16(R, P, M, L, S, a) ((R)P##_cvtepu16_epi32(LOWER(P, a)))
#define P_v_widenHigh16(R, P, M, L, S, a) ((R)P##_cvtepu16_epi32(UPPER(P, a)))
#define P_v_widenLowSigned16(R, P, M, L, S, a) ((R)P##_cvtepi16_epi32(LOWER(P, a)))
#define P_v_widenHighSigned16(R, P, M, L, S, a) ((R)P##_cvtepi16_epi32(UPPER(P, a)))
#define P_v_widenTwice(R, P, M, L, S, d, a) ((R)BY##P(_mm_cvtepu8_epi32, _mm256_cvtepu8_epi32, _mm512_cvtepu8_epi32)((__m128i)(a)))
#define P_v_unzip64(R, P, M, L, S, a) ((R)BY##P((a), _mm256_permute4x64_epi64((M)(a), 0xd8), _mm512_permutexvar_epi64((M){ 0, 2, 4, 6, 1, 3, 5, 7 }, (M)(a))))
#define P_v_evenBlocks(R, P, M, L, S, a, b) ((R)BY##P((a), _mm256_permute2x128_si256((M)(a), (M)(b), 0x20), _mm512_shuffle_i32x4((M)(a), (M)(b), 0x88)))
#define P_v_oddBlocks(R, P, M, L, S, a, b) ((R)BY##P((b), _mm256_permute2x128_si256((M)(a), (M)(b), 0x31), _mm512_shuffle_i32x4((M)(a), (M)(b), 0xdd)))
#define P_v_blocksBefore(R, P, M, L, S, a, b) ((R)BY##P((a), _mm256_permute2x128_si256((M)(a), (M)(b), 0x21), _mm512_alignr_epi64((M)(b), (M)(a), 6)))
#define P_v_shlEach32(R, P, M, L, S, d, a, b) TWO(R, P, M, sllv_epi32, a, b)
#define P_v_shrEach32(R, P, M, L, S, d, a, b) TWO(R, P, M, srlv_epi32, a, b)
#define P_v_shlEach64(R, P, M, L, S, d, a, b) TWO(R, P, M, sllv_epi64, a, b)
#define P_v_shrEach64(R, P, M, L, S, d, a, b) TWO(R, P, M, srlv_epi64, a, b)
#define P_v_blend32(R, P, M, L, S, d, a, b, n) ((R)BY##P(_mm_blend_epi32((M)(a), (M)(b), (n) & 15), _mm256_blend_epi32((M)(a), (M)(b), n), _mm512_mask_blend_epi32((n) * 257, (M)(a), (M)(b))))
#define P_v_permute32(R, P, M, L, S, d, a, b) ((R)BY##P(_mm_permutevar_ps((__m128)(a), (M)(b)), _mm256_permutevar8x32_epi32((M)(a), (M)(b)), _mm512_permutexvar_epi32((M)(b), (M)(a))))

#define P_v_compress32(R, P, M, L, S, d, a, bits) ((R)P##_maskz_compress_epi32(bits, (M)(a)))
#define P_v_compress(R, P, M, L, S, d, a, bits) ((R)P##_maskz_compress_epi##L(bits, (M)(a)))
#define P_v_expand(R, P, M, L, S, d, a, bits) ((R)P##_maskz_expand_epi##L(bits, (M)(a)))
#define P_v_lessBits(R, P, M, L, S, d, a, b) ((u64)P##_cmplt_epu##L##_mask((M)(a), (M)(b)))
#define P_v_sameBits(R, P, M, L, S, d, a, b) ((u64)P##_cmpeq_epu##L##_mask((M)(a), (M)(b)))
#define P_v_chooseBits(R, P, M, L, S, d, bits, a, b) ((R)P##_mask_blend_epi##L(bits, (M)(b), (M)(a)))
#define P_v_permute8(R, P, M, L, S, d, a, b) TWO(R, P, M, permutexvar_epi8, b, a)
#define P_v_permute32x2(R, P, M, L, S, d, a, b, c) ((R)P##_permutex2var_epi32((M)(a), (M)(c), (M)(b)))
#define P_v_permute8x2(R, P, M, L, S, d, a, b, c) ((R)P##_permutex2var_epi8((M)(a), (M)(c), (M)(b)))
#define P_v_multiShift(R, P, M, L, S, d, a, b) TWO(R, P, M, multishift_epi64_epi8, b, a)
#define P_v_mulAdd52Low(R, P, M, L, S, d, a, b, c) ((R)P##_madd52lo_epu64((M)(a), (M)(b), (M)(c)))
#define P_v_mulAdd52High(R, P, M, L, S, d, a, b, c) ((R)P##_madd52hi_epu64((M)(a), (M)(b), (M)(c)))
#define P_v_dot8(R, P, M, L, S, d, a, b, c) ((R)P##_dpbusd_epi32((M)(a), (M)(b), (M)(c)))
#define P_v_dot16(R, P, M, L, S, d, a, b, c) ((R)P##_dpwssd_epi32((M)(a), (M)(b), (M)(c)))
#define P_v_slide64(R, P, M, L, S, d, a, b, n) ((R)P##_alignr_epi64((M)(b), (M)(a), (n) & (sizeof(M) / 8 - 1)))

#define AES(R, P, M, name, a, b) ((R)BY##P(_mm_##name##_si128, _mm256_##name##_epi128, _mm512_##name##_epi128)((M)(a), (M)(b)))
#define P_v_aesRound(R, P, M, L, S, d, a, b) AES(R, P, M, aesenc, a, b)
#define P_v_aesLast(R, P, M, L, S, d, a, b) AES(R, P, M, aesenclast, a, b)
#define P_v_aesInverseRound(R, P, M, L, S, d, a, b) AES(R, P, M, aesdec, a, b)
#define P_v_aesInverseLast(R, P, M, L, S, d, a, b) AES(R, P, M, aesdeclast, a, b)
#define P_v_clmul(R, P, M, L, S, d, a, i, b, j) ((R)BY##P(_mm_clmulepi64_si128, _mm256_clmulepi64_epi128, _mm512_clmulepi64_epi128)((M)(a), (M)(b), (i) | (j) << 4))
#define P_v_sha1Rounds(R, P, M, L, S, d, a, b, f) ((R)_mm_sha1rnds4_epu32((M)(a), (M)(b), f))
#define P_v_sha1Next(R, P, M, L, S, d, a, b) TWO(R, P, M, sha1nexte_epu32, a, b)
#define P_v_sha1Message1(R, P, M, L, S, d, a, b) TWO(R, P, M, sha1msg1_epu32, a, b)
#define P_v_sha1Message2(R, P, M, L, S, d, a, b) TWO(R, P, M, sha1msg2_epu32, a, b)
#define P_v_sha256Rounds(R, P, M, L, S, d, a, b, c) ((R)_mm_sha256rnds2_epu32((M)(a), (M)(b), (M)(c)))
#define P_v_sha256Message1(R, P, M, L, S, d, a, b) TWO(R, P, M, sha256msg1_epu32, a, b)
#define P_v_sha256Message2(R, P, M, L, S, d, a, b) TWO(R, P, M, sha256msg2_epu32, a, b)

#define P_v_fused(R, P, M, L, S, d, a, b, c) __builtin_fma(a, b, c)
#define P_v_fusedFloats(R, P, M, L, S, d, a, b, c) ((R)P##_fmadd_ps((FLOATS(P))(a), (FLOATS(P))(b), (FLOATS(P))(c)))
#define P_v_crc32c8(R, P, M, L, S, crc, x) ((R)_mm_crc32_u8(crc, x))
#define P_v_crc32c64(R, P, M, L, S, crc, x) ((R)_mm_crc32_u64(crc, x))
#define P_v_popcount64(R, P, M, L, S, x) __builtin_popcountll(x)
#define P_v_rotl32(R, P, M, L, S, x, n) ((R)__builtin_rotateleft32(x, n))
#define P_v_rotl64(R, P, M, L, S, x, n) __builtin_rotateleft64(x, n)
#define P_v_either(R, P, M, L, S, c, a, b) ((uint32_t)(__builtin_unpredictable(c) ? (uint32_t)(a) : (uint32_t)(b)))
#define P_v_either64(R, P, M, L, S, c, a, b) ((uint64_t)(__builtin_unpredictable(c) ? (uint64_t)(a) : (uint64_t)(b)))
#define P_v_swap32(R, P, M, L, S, x) ((R)__builtin_bswap32(x))
#define P_v_swap64(R, P, M, L, S, x) __builtin_bswap64(x)
#define P_v_wide(R, P, M, L, S, x) ((u128)(x))
#define P_v_join128(R, P, M, L, S, l, h) ((u128)(h) << 64 | (u64)(l))
#define P_v_low64(R, P, M, L, S, x) ((u64)(x))
#define P_v_shr128(R, P, M, L, S, x, n) ((u64)((x) >> (n)))
#if defined __clang__ || defined __aarch64__
#define P_v_mulWide(R, P, M, L, S, a, b) ((u128)(a) * (b))
#define P_v_mulWideSigned(R, P, M, L, S, a, b) ((u128)((__int128)(int64_t)(a) * (int64_t)(b)))
#define P_v_add128(R, P, M, L, S, a, b) ((a) + (b))
#define CARRIED(R, name, a, b, c) ({ unsigned long long c_, s_ = __builtin_##name##cll(a, b, (c) & 1, &c_); (R){ .f0 = s_, .f1 = c_ }; })
#define P_x_mulWide P_v_mulWide
#define CHAIN(R, name, ops, c, EACH, ...) ({ R r_; unsigned long long c_ = (c) & 1; EACH(LINK, __builtin_##name##cll, __VA_ARGS__, ) r_.LAST_##EACH = c_; r_; })
#define ENDING(R, name, ops, c, EACH, ...) ({ R r_; unsigned long long c_ = (c) & 1; EACH(LINK, __builtin_##name##cll, __VA_ARGS__, ) r_; })
#define LINK(step, i, a, b) r_.f##i = step(a, b, c_, &c_);
#define TWICE(R, EACH, ...) CHAIN(R, add, , 0, EACH, __VA_ARGS__, __VA_ARGS__)
#define P_x_times2 P_v_times2
#define P_x_times3 P_v_times3
#define P_x_times4 P_v_times4
#else
#define P_x_mulWide(R, P, M, L, S, a, b) ({ u64 l_, h_; __asm__("mulx %3,%0,%1" : "=r"(l_), "=r"(h_) : "d"(a), "rm"(b)); (u128)h_ << 64 | l_; })
#define P_x_times2(R, P, M, L, S, x, a, b) ({ u64 p_, q_, r_, t_; __asm__("mulx %5,%0,%1; mulx %6,%3,%2; addq %3,%1; adcq $0,%2" \
    : "=&r"(p_), "=&r"(q_), "=r"(r_), "=&r"(t_) : "d"(x), "rm"(a), "rm"(b) : "cc"); (R){ .f0 = p_, .f1 = q_, .f2 = r_ }; })
#define P_x_times3(R, P, M, L, S, x, a, b, c) ({ u64 p_, q_, r_, s_, t_; __asm__("mulx %6,%0,%1; mulx %7,%4,%2; addq %4,%1; mulx %8,%4,%3; adcq %4,%2; adcq $0,%3" \
    : "=&r"(p_), "=&r"(q_), "=&r"(r_), "=r"(s_), "=&r"(t_) : "d"(x), "rm"(a), "rm"(b), "rm"(c) : "cc"); (R){ .f0 = p_, .f1 = q_, .f2 = r_, .f3 = s_ }; })
#define P_x_times4(R, P, M, L, S, x, a, b, c, d) ({ u64 p_, q_, r_, s_, u_, t_; \
    __asm__("mulx %7,%0,%1; mulx %8,%5,%2; addq %5,%1; mulx %9,%5,%3; adcq %5,%2; mulx %10,%5,%4; adcq %5,%3; adcq $0,%4" \
    : "=&r"(p_), "=&r"(q_), "=&r"(r_), "=&r"(s_), "=r"(u_), "=&r"(t_) : "d"(x), "rm"(a), "rm"(b), "rm"(c), "rm"(d) : "cc"); (R){ .f0 = p_, .f1 = q_, .f2 = r_, .f3 = s_, .f4 = u_ }; })
#define CHAIN(R, name, ops, c, EACH, ...) ({ R r_; u64 c_ = (c) & 1; EACH(START, , __VA_ARGS__, ) \
    if (__builtin_constant_p(c) && !(c)) __asm__(EACH(AT_FIRST, ops, __VA_ARGS__, ) "setc %b[c_]; movzbl %b[c_],%k[c_]" : EACH(OUT, , __VA_ARGS__, ), [c_] "=r"(c_) : "n"(0) EACH(IN, , __VA_ARGS__, ) : "cc"); \
    else __asm__("negq %[c_];" EACH(LATER, ops, __VA_ARGS__, ) "setc %b[c_]; movzbl %b[c_],%k[c_]" : EACH(OUT, , __VA_ARGS__, ), [c_] "+&r"(c_) : "n"(0) EACH(IN, , __VA_ARGS__, ) : "cc"); \
    EACH(END, , __VA_ARGS__, ) r_.LAST_##EACH = c_; r_; })
#define ENDING(R, name, ops, c, EACH, ...) ({ R r_; u64 c_ = (c) & 1; EACH(START, , __VA_ARGS__, ) \
    if (__builtin_constant_p(c) && !(c)) __asm__(EACH(AT_FIRST, ops, __VA_ARGS__, ) : EACH(OUT, , __VA_ARGS__, ) : "n"(0) EACH(IN, , __VA_ARGS__, ) : "cc"); \
    else __asm__("negq %[c_];" EACH(LATER, ops, __VA_ARGS__, ) : EACH(OUT, , __VA_ARGS__, ), [c_] "+&r"(c_) : "n"(0) EACH(IN, , __VA_ARGS__, ) : "cc"); \
    EACH(END, , __VA_ARGS__, ) r_; })
#define TWICE(R, EACH, ...) ({ R r_; u64 c_; EACH(START, , __VA_ARGS__, __VA_ARGS__, ) \
    __asm__(EACH(ITSELF, ("addq", "adcq"), __VA_ARGS__, __VA_ARGS__, ) "setc %b[c_]; movzbl %b[c_],%k[c_]" : EACH(OUT, , __VA_ARGS__, __VA_ARGS__, ), [c_] "=r"(c_) : : "cc"); \
    EACH(END, , __VA_ARGS__, __VA_ARGS__, ) r_.LAST_##EACH = c_; r_; })
#define ITSELF(ops, i, a, b) PICK_##i ops " %[io" #i "],%[io" #i "];"
#define START(x, i, a, b) u64 w##i##_ = (a);
#define AT_FIRST(ops, i, a, b) PICK_##i ops " %[in" #i "],%[io" #i "];"
#define LATER(ops, i, a, b) PICK_1 ops " %[in" #i "],%[io" #i "];"
#define OUT(x, i, a, b) PICK_##i(, COMMA) [io##i] "+&r"(w##i##_)
#define IN(x, i, a, b) , [in##i] "rme"(b)
#define END(x, i, a, b) r_.f##i = w##i##_;
#define COMMA ,
#define PICK_0(first, next) first
#define PICK_1(first, next) next
#define PICK_2 PICK_1
#define PICK_3 PICK_1
#define PICK_4 PICK_1
#define PICK_5 PICK_1
#define P_v_mulWide(R, P, M, L, S, a, b) ({ u64 l_, h_; __asm__("mulq %3" : "=a"(l_), "=d"(h_) : "a"(a), "rm"(b) : "cc"); (u128)h_ << 64 | l_; })
#define P_v_mulWideSigned(R, P, M, L, S, a, b) ({ u64 l_, h_; __asm__("imulq %3" : "=a"(l_), "=d"(h_) : "a"(a), "rm"(b) : "cc"); (u128)h_ << 64 | l_; })
#define P_v_add128(R, P, M, L, S, a, b) ({ u64 l_ = (a), h_ = (a) >> 64; __asm__("addq %2,%0; adcq %3,%1" : "+&r"(l_), "+r"(h_) : "rm"((u64)(b)), "rm"((u64)((b) >> 64)) : "cc"); (u128)h_ << 64 | l_; })
#define CARRIED(R, name, a, b, c) ({ unsigned long long s_, c_ = _##name##_u64((c) & 1, a, b, &s_); (R){ .f0 = s_, .f1 = c_ }; })
#define _add_u64 _addcarry_u64
#define _sub_u64 _subborrow_u64
#endif
#define OF_2(X, x, a, b, p, q, _) X(x, 0, a, p) X(x, 1, b, q)
#define OF_3(X, x, a, b, c, p, q, r, _) X(x, 0, a, p) X(x, 1, b, q) X(x, 2, c, r)
#define OF_4(X, x, a, b, c, d, p, q, r, s, _) X(x, 0, a, p) X(x, 1, b, q) X(x, 2, c, r) X(x, 3, d, s)
#define OF_5(X, x, a, b, c, d, e, p, q, r, s, t, _) X(x, 0, a, p) X(x, 1, b, q) X(x, 2, c, r) X(x, 3, d, s) X(x, 4, e, t)
#define OF_6(X, x, a, b, c, d, e, f, p, q, r, s, t, u, _) OF_5(X, x, a, b, c, d, e, p, q, r, s, t, ) X(x, 5, f, u)
#define LAST_OF_2 f2
#define LAST_OF_3 f3
#define LAST_OF_4 f4
#define LAST_OF_6 f6
#define P_v_twice4(R, P, M, L, S, ...) TWICE(R, OF_4, __VA_ARGS__)
#define P_v_twice6(R, P, M, L, S, ...) TWICE(R, OF_6, __VA_ARGS__)
#define P_v_add2(R, P, M, L, S, c, ...) CHAIN(R, add, ("addq", "adcq"), c, OF_2, __VA_ARGS__)
#define P_v_add3(R, P, M, L, S, c, ...) CHAIN(R, add, ("addq", "adcq"), c, OF_3, __VA_ARGS__)
#define P_v_add4(R, P, M, L, S, c, ...) CHAIN(R, add, ("addq", "adcq"), c, OF_4, __VA_ARGS__)
#define P_v_sub2(R, P, M, L, S, c, ...) CHAIN(R, sub, ("subq", "sbbq"), c, OF_2, __VA_ARGS__)
#define P_v_sub3(R, P, M, L, S, c, ...) CHAIN(R, sub, ("subq", "sbbq"), c, OF_3, __VA_ARGS__)
#define P_v_sub4(R, P, M, L, S, c, ...) CHAIN(R, sub, ("subq", "sbbq"), c, OF_4, __VA_ARGS__)
#define P_v_sum2(R, P, M, L, S, c, ...) ENDING(R, add, ("addq", "adcq"), c, OF_2, __VA_ARGS__)
#define P_v_sum3(R, P, M, L, S, c, ...) ENDING(R, add, ("addq", "adcq"), c, OF_3, __VA_ARGS__)
#define P_v_sum4(R, P, M, L, S, c, ...) ENDING(R, add, ("addq", "adcq"), c, OF_4, __VA_ARGS__)
#define P_v_sum5(R, P, M, L, S, c, ...) ENDING(R, add, ("addq", "adcq"), c, OF_5, __VA_ARGS__)
#define P_v_less2(R, P, M, L, S, c, ...) ENDING(R, sub, ("subq", "sbbq"), c, OF_2, __VA_ARGS__)
#define P_v_less3(R, P, M, L, S, c, ...) ENDING(R, sub, ("subq", "sbbq"), c, OF_3, __VA_ARGS__)
#define P_v_less4(R, P, M, L, S, c, ...) ENDING(R, sub, ("subq", "sbbq"), c, OF_4, __VA_ARGS__)
#define P_v_less5(R, P, M, L, S, c, ...) ENDING(R, sub, ("subq", "sbbq"), c, OF_5, __VA_ARGS__)
#define NEXT(to, x, a, from) u128 to = P_v_mulWide(, , , , , x, a), from##h_ = from >> 64; to = P_v_add128(, , , , , to, from##h_);
#define P_v_times2(R, P, M, L, S, x, a, b) ({ u128 p_ = P_v_mulWide(, , , , , x, a); NEXT(q_, x, b, p_) (R){ .f0 = p_, .f1 = q_, .f2 = q_ >> 64 }; })
#define P_v_times3(R, P, M, L, S, x, a, b, c) ({ u128 p_ = P_v_mulWide(, , , , , x, a); NEXT(q_, x, b, p_) NEXT(r_, x, c, q_) (R){ .f0 = p_, .f1 = q_, .f2 = r_, .f3 = r_ >> 64 }; })
#define P_v_times4(R, P, M, L, S, x, a, b, c, d) ({ u128 p_ = P_v_mulWide(, , , , , x, a); NEXT(q_, x, b, p_) NEXT(r_, x, c, q_) NEXT(s_, x, d, r_) \
    (R){ .f0 = p_, .f1 = q_, .f2 = r_, .f3 = s_, .f4 = s_ >> 64 }; })
#define P_v_addCarry(R, P, M, L, S, a, b, c) CARRIED(R, add, a, b, c)
#define P_v_subBorrow(R, P, M, L, S, a, b, c) CARRIED(R, sub, a, b, c)

// Secrets. With SHOWS_SECRETS, instructions that do nothing tell tools/taint where they begin and end.
#ifdef SHOWS_SECRETS
#define MARK_AS(text) text
#else
#define MARK_AS(text) ""
#endif
#define P_mask(c) P_opaque(0 - (u64)(c))
#define P_opaque(x) ({ u64 x_ = (x); __asm__("" : "+r"(x_)); x_; })
#define P_hide(s) ({ __asm__ volatile(MARK_AS("nopl 0x5ec00001(%0,%1)") : : "r"(s.p), "r"(s.len) : "memory"); })
#define P_openBytes(T, K, D, Z, s) ({ (void)cx; __asm__ volatile(MARK_AS("nopl 0x5ec00002(%0,%1)") : : "r"(s.p), "r"(s.len * sizeof(T)) : "memory"); s; })
#define P_openWord(x) ({ u64 x_ = (x); __asm__(MARK_AS("nopl 0x5ec00003(%0)") : "+r"(x_)); x_; })
#define P_openVector(x) BY_MACHINE(({ __typeof__(x) x_ = (x); __asm__(MARK_AS("nopl 0x5ec00004(%%rax); vmovdqa64 %0,%0") : "+v"(x_)); x_; }), \
    ({ union { __typeof__(x) all; __m128i half[sizeof(x) / 16]; } x_ = { x }; __asm__("" : "+w"(*x_.half)); __asm__("" : "+w"(x_.half[sizeof(x) / 16 - 1])); x_.all; }))
#define WIPE(s, size) ({ if (s.p) { memset(s.p, 0, s.len * size); __asm__ volatile("" :: "r"(s.p) : "memory"); } })
