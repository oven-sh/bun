#include <stdint.h>
#include <stdio.h>
#include <string.h>

#define NOINLINE __attribute__((noinline))
static int checks;
// `lane` is what the lane number `i` of type `T` has to be.
#define CHECK(T, value, lane)                                       \
  do {                                                              \
    __auto_type got = (value);                                      \
    T lanes[sizeof got / sizeof(T)];                                \
    memcpy(lanes, &got, sizeof got);                                \
    for (int i = 0; i < (int)(sizeof got / sizeof(T)); i++)         \
      if (lanes[i] != (T)(lane)) {                                  \
        printf("%d: %s is wrong in lane %d\n", __LINE__, #value, i); \
        break;                                                      \
      }                                                             \
    checks++;                                                       \
  } while (0)

static union data {
  _Alignas(64) int8_t i8[64];
  uint8_t u8[64];
  int16_t i16[32];
  uint16_t u16[32];
  int32_t i32[16];
  uint32_t u32[16];
  int64_t i64[8];
  uint64_t u64[8];
} a, b, c;
static _Alignas(64) float fa[16], fb[16], fc[16];
static _Alignas(64) double da[8], db[8];
static int clamp(int x, int low, int high) { return x < low ? low : x > high ? high : x; }
static uint32_t castagnoli(uint32_t crc, uint64_t data, int bits) {
  while (bits--) crc = crc >> 1 ^ (-((crc ^ data) & 1) & 0x82f63b78), data >>= 1;
  return crc;
}

#ifdef __x86_64__
#include <x86intrin.h>
#define TARGET(features) __attribute__((noinline, target(features)))

static inline __attribute__((always_inline)) __m128i rotate(__m128i x, const int by) {
  return _mm_or_si128(_mm_slli_epi32(x, by), _mm_srli_epi32(x, 32 - by));
}
static inline __attribute__((always_inline)) __m128i lanes_in_order(__m128i x, const int order) {
  return _mm_shuffle_epi32(x, order);
}

NOINLINE static void sse(void) {
  __m128i x = _mm_load_si128((__m128i *)&a), y = _mm_loadu_si128((__m128i *)&b);
  __m128 f = _mm_load_ps(fa), g = _mm_loadu_ps(fb);
  __m128d d = _mm_load_pd(da), e = _mm_loadu_pd(db);
  CHECK(int8_t, _mm_adds_epi8(x, y), clamp(a.i8[i] + b.i8[i], -128, 127));
  CHECK(uint16_t, _mm_subs_epu16(x, y), clamp(a.u16[i] - b.u16[i], 0, 65535));
  CHECK(uint8_t, _mm_avg_epu8(x, y), (a.u8[i] + b.u8[i] + 1) / 2);
  CHECK(int16_t, _mm_mulhi_epi16(x, y), a.i16[i] * b.i16[i] >> 16);
  CHECK(int32_t, _mm_madd_epi16(x, y), (uint32_t)(a.i16[2 * i] * b.i16[2 * i]) + a.i16[2 * i + 1] * b.i16[2 * i + 1]);
  CHECK(uint64_t, _mm_mul_epu32(x, y), (uint64_t)a.u32[2 * i] * b.u32[2 * i]);
  CHECK(int8_t, _mm_packs_epi16(x, y), clamp(i < 8 ? a.i16[i] : b.i16[i - 8], -128, 127));
  CHECK(uint8_t, _mm_andnot_si128(x, y), ~a.u8[i] & b.u8[i]);
  CHECK(int8_t, _mm_cmplt_epi8(x, y), -(a.i8[i] < b.i8[i]));
  CHECK(uint8_t, _mm_srli_si128(x, 5), i < 11 ? a.u8[i + 5] : 0);
  CHECK(uint16_t, _mm_slli_epi16(x, b.u8[0] & 31), (b.u8[0] & 31) > 15 ? 0 : a.u16[i] << (b.u8[0] & 31));
  CHECK(uint32_t, rotate(x, 7), a.u32[i] << 7 | a.u32[i] >> 25);
  CHECK(uint32_t, lanes_in_order(x, _MM_SHUFFLE(0, 1, 2, 3)), a.u32[3 - i]);
  CHECK(uint8_t, _mm_shuffle_epi8(x, y), b.i8[i] < 0 ? 0 : a.u8[b.u8[i] & 15]);
  CHECK(uint8_t, _mm_alignr_epi8(x, y, 3), i < 13 ? b.u8[i + 3] : a.u8[i - 13]);
  CHECK(uint8_t, _mm_blendv_epi8(x, y, _mm_load_si128((__m128i *)&c)), c.i8[i] < 0 ? b.u8[i] : a.u8[i]);
  CHECK(int32_t, _mm_cvtepi8_epi32(x), a.i8[i]);
  CHECK(uint16_t, _mm_insert_epi16(x, 77, 5), i == 5 ? 77 : a.u16[i]);
  CHECK(int, _mm_extract_epi8(x, 9), a.u8[9]);
  CHECK(int, _mm_movemask_ps(f), (fa[0] < 0) | (fa[1] < 0) << 1 | (fa[2] < 0) << 2 | (fa[3] < 0) << 3);
  CHECK(int, _mm_testz_si128(x, y), !((a.u64[0] & b.u64[0]) | (a.u64[1] & b.u64[1])));
  CHECK(int, _mm_cmpistri(_mm_set1_epi8('l'), _mm_loadu_si128((__m128i *)"hello, world....."), _SIDD_CMP_EQUAL_ANY), 2);
  CHECK(uint32_t, _mm_crc32_u8(a.u32[0], b.u8[0]), castagnoli(a.u32[0], b.u8[0], 8));
  CHECK(uint64_t, _mm_crc32_u64(a.u32[0], b.u64[0]), castagnoli(a.u32[0], b.u64[0], 64));
  CHECK(int32_t, _mm_set_epi32(3, 2, 1, a.i32[0]), i ? i : a.i32[0]);
  CHECK(int16_t, _mm_setr_epi16(0, 1, 2, 3, 4, 5, 6, 7), i);
  CHECK(int64_t, _mm_loadl_epi64((__m128i *)&a), i ? 0 : a.i64[0]);
  CHECK(float, _mm_add_ss(f, g), i ? fa[i] : fa[0] + fb[0]);
  CHECK(float, _mm_min_ps(f, g), fa[i] < fb[i] ? fa[i] : fb[i]);
  CHECK(float, _mm_hadd_ps(f, g), i < 2 ? fa[2 * i] + fa[2 * i + 1] : fb[2 * i - 4] + fb[2 * i - 3]);
  CHECK(float, _mm_round_ps(f, _MM_FROUND_TO_ZERO | _MM_FROUND_NO_EXC), (int)fa[i]);
  CHECK(float, _mm_shuffle_ps(f, g, _MM_SHUFFLE(0, 3, 1, 2)), ((float[]){fa[2], fa[1], fb[3], fb[0]}[i]));
  CHECK(float, _mm_cvtpd_ps(d), i < 2 ? da[i] : 0);
  CHECK(double, _mm_cvtsi64_sd(d, a.i64[0]), i ? da[1] : (double)a.i64[0]);
  CHECK(double, _mm_sqrt_pd(_mm_mul_pd(d, d)), da[i] < 0 ? -da[i] : da[i]);
  CHECK(int64_t, _mm_cmpnle_pd(d, e), -!(da[i] <= db[i]));
  CHECK(int, _mm_comilt_sd(d, e), da[0] < db[0]);
  CHECK(int, _mm_cvttss_si32(f), fa[0]);
  CHECK(int16_t, __builtin_ia32_pmulhw128((__v8hi)x, (__v8hi)y), a.i16[i] * b.i16[i] >> 16);
  CHECK(uint8_t, _mm_adds_pu8((__m64)a.i64[0], (__m64)b.i64[0]), clamp(a.u8[i] + b.u8[i], 0, 255));
  _mm_empty();
  __m128 h = _mm_load_ps(fa + 4), k = _mm_load_ps(fb + 4);
  _MM_TRANSPOSE4_PS(f, g, h, k);
  CHECK(float, g, ((float[]){fa[1], fb[1], fa[5], fb[5]}[i]));
  union data stored = c;
  _mm_storel_epi64((__m128i *)&stored, x), _mm_stream_si32(&stored.i32[3], 5), _mm_sfence();
  CHECK(int32_t, stored, i < 2 ? a.i32[i] : i == 3 ? 5 : c.i32[i]);
  unsigned mode = _MM_GET_ROUNDING_MODE();
  _MM_SET_ROUNDING_MODE(_MM_ROUND_UP);
  CHECK(int, _mm_cvtss_si32(*(volatile __m128 *)fa), (int)fa[0] + (fa[0] > (int)fa[0]));
  _MM_SET_ROUNDING_MODE(mode);
  unsigned long long low;
  CHECK(uint8_t, _addcarry_u64(1, a.u64[0], b.u64[0], &low), ((unsigned __int128)a.u64[0] + b.u64[0] + 1) >> 64);
  CHECK(uint64_t, low, a.u64[0] + b.u64[0] + 1);
  CHECK(uint32_t, _rotl(a.u32[0], 3), a.u32[0] << 3 | a.u32[0] >> 29);
  _mm_prefetch((char *)&a, _MM_HINT_T0), _mm_pause(), _mm_lfence();
}

TARGET("pclmul,aes") static void cryptography(void) {
  __m128i x = _mm_load_si128((__m128i *)&a);
  CHECK(uint64_t, _mm_clmulepi64_si128(x, _mm_cvtsi32_si128(6), 1), i ? a.u64[1] >> 63 ^ a.u64[1] >> 62 : a.u64[1] << 1 ^ a.u64[1] << 2);
  CHECK(uint8_t, _mm_aesdeclast_si128(_mm_aesenclast_si128(x, _mm_setzero_si128()), _mm_setzero_si128()), a.u8[i]);
}

#ifndef __clang__
TARGET("avx2,fma") static void names_of_gcc(void) {
  __m128i x = _mm_load_si128((__m128i *)&a), y = _mm_load_si128((__m128i *)&b);
  __m256i wide = _mm256_load_si256((__m256i *)&a);
  __m128 f = _mm_load_ps(fa), g = _mm_load_ps(fb);
  CHECK(uint32_t, __builtin_ia32_pslldi128((__v4si)x, 3) + 1, (a.u32[i] << 3) + 1);
  CHECK(uint64_t, __builtin_ia32_psrlqi128(x, 3), a.u64[i] >> 3);
  CHECK(uint8_t, __builtin_ia32_pminub128((__v16qi)x, (__v16qi)y), a.u8[i] < b.u8[i] ? a.u8[i] : b.u8[i]);
  CHECK(uint8_t, __builtin_ia32_palignr128(x, y, 24), i < 13 ? b.u8[i + 3] : a.u8[i - 13]);
  CHECK(uint32_t, __builtin_ia32_psrlv8si((__v8si)wide, (__v8si)wide & 31), a.u32[i] >> (a.u32[i] & 31));
  CHECK(uint64_t, __builtin_ia32_permdi256(wide, 0x1b), a.u64[3 - i]);
  CHECK(float, __builtin_ia32_vfmaddps(f, g, f), fa[i] * fb[i] + fa[i]);
  CHECK(float, __builtin_ia32_roundps(f, 11), (int)fa[i]);
  CHECK(int, __builtin_ia32_comilt(f, g), fa[0] < fb[0]);
  CHECK(int, __builtin_ia32_cvttss2si(f), fa[0]);
  CHECK(uint16_t, __builtin_ia32_psubw((__v4hi)a.i64[0], (__v4hi)b.i64[0]) + 1, a.u16[i] - b.u16[i] + 1);
  CHECK(uint8_t, __builtin_ia32_punpckhbw((__v8qi)a.i64[0], (__v8qi)b.i64[0]), (i & 1 ? b : a).u8[4 + i / 2]);
  _mm_empty();
}
#else
static void names_of_gcc(void) {}
#endif

// Microsoft's compiler does not ask.
#ifdef __clang__
TARGET("avx")
#endif
NOINLINE static void without_target(void) {
  static volatile __m256 sum;
  sum = _mm256_add_ps(_mm256_load_ps(fa), _mm256_set1_ps(1000));
  sum = _mm256_setzero_ps();
  CHECK(float, sum, 0);
}

TARGET("avx2") NOINLINE static long long through_whole_addresses(long long *p) {
  *p = 3;
  __m256i got = _mm256_i64gather_epi64(0, _mm256_set1_epi64x((long long)p), 1);
  *p = 8;
  return _mm256_extract_epi64(got, 2);
}

TARGET("avx2,fma,bmi,bmi2,f16c,lzcnt") static void avx2(void) {
  __m256i x = _mm256_load_si256((__m256i *)&a), y = _mm256_loadu_si256((__m256i *)&b);
  __m256 f = _mm256_load_ps(fa), g = _mm256_loadu_ps(fb);
  CHECK(int8_t, _mm256_adds_epi8(x, y), clamp(a.i8[i] + b.i8[i], -128, 127));
  CHECK(int8_t, _mm_adds_epi8(_mm256_castsi256_si128(x), _mm256_extracti128_si256(y, 1)), clamp(a.i8[i] + b.i8[i + 16], -128, 127));
  CHECK(uint32_t, _mm256_permutevar8x32_epi32(x, y), a.u32[b.u32[i] & 7]);
  CHECK(uint64_t, _mm256_permute4x64_epi64(x, 0x1b), a.u64[3 - i]);
  CHECK(uint64_t, _mm256_permute2x128_si256(x, y, 0x21), i < 2 ? a.u64[i + 2] : b.u64[i - 2]);
  CHECK(uint32_t, _mm256_sllv_epi32(x, _mm256_and_si256(y, _mm256_set1_epi32(31))), a.u32[i] << (b.u32[i] & 31));
  CHECK(int32_t, _mm256_i32gather_epi32(a.i32, _mm256_srli_epi32(y, 28), 4), a.i32[b.u32[i] >> 28]);
  CHECK(long long, through_whole_addresses(&(long long){ 0 }), 3);
  CHECK(int32_t, _mm256_maskload_epi32(a.i32, y), b.i32[i] < 0 ? a.i32[i] : 0);
  CHECK(int32_t, _mm256_cvtepu8_epi32(_mm256_castsi256_si128(x)), a.u8[i]);
  CHECK(int64_t, _mm256_set_m128i(_mm256_castsi256_si128(x), _mm256_castsi256_si128(y)), i < 2 ? b.i64[i] : a.i64[i - 2]);
  CHECK(float, _mm256_fmadd_ps(f, g, _mm256_load_ps(fc)), fa[i] * fb[i] + fc[i]);
  CHECK(float, _mm256_fnmsub_ps(f, g, f), -fa[i] * fb[i] - fa[i]);
  CHECK(int32_t, _mm256_cmp_ps(f, g, _CMP_GE_OQ), -(fa[i] >= fb[i]));
  CHECK(float, _mm256_broadcast_ss(&fa[3]), fa[3]);
  CHECK(float, _mm256_cvtph_ps(_mm256_cvtps_ph(f, _MM_FROUND_TO_NEAREST_INT)), fa[i]);
  CHECK(double, _mm256_cvtps_pd(_mm256_extractf128_ps(f, 1)), fa[i + 4]);
  CHECK(uint64_t, _pdep_u64(_pext_u64(a.u64[0], b.u64[0]), b.u64[0]), a.u64[0] & b.u64[0]);
  CHECK(uint32_t, _bextr_u32(a.u32[0], 5, 9), a.u32[0] >> 5 & 511);
  CHECK(uint64_t, _bzhi_u64(a.u64[0], 13), a.u64[0] & 8191);
  CHECK(uint32_t, _tzcnt_u32(0) + _lzcnt_u32(1), 63);
}

TARGET("avx512f,avx512vl,avx512bw,avx512dq") static void avx512(void) {
  __m512i x = _mm512_load_si512(&a), y = _mm512_loadu_si512(&b), z = _mm512_load_si512(&c);
  __m512 f = _mm512_load_ps(fa), g = _mm512_loadu_ps(fb);
  __mmask64 k = c.u64[0];
  CHECK(uint8_t, _mm512_mask_add_epi8(z, k, x, y), k >> i & 1 ? a.u8[i] + b.u8[i] : c.u8[i]);
  CHECK(uint16_t, _mm512_maskz_sub_epi16(k, x, y), k >> i & 1 ? a.u16[i] - b.u16[i] : 0);
  CHECK(uint32_t, _mm_mask_mullo_epi32(_mm512_castsi512_si128(x), k, _mm512_castsi512_si128(x), _mm512_castsi512_si128(y)),
        k >> i & 1 ? a.u32[i] * b.u32[i] : a.u32[i]);
  CHECK(uint64_t, _mm512_ternarylogic_epi64(x, y, z, 0x96), a.u64[i] ^ b.u64[i] ^ c.u64[i]);
  CHECK(int8_t, _mm512_movm_epi8(_mm512_cmplt_epu8_mask(x, y)), -(a.u8[i] < b.u8[i]));
  CHECK(int32_t, _mm512_movm_epi32(_mm512_mask_cmp_ps_mask(k, f, g, _CMP_LT_OS)), -(k >> i & 1 && fa[i] < fb[i]));
  CHECK(uint32_t, _mm512_permutex2var_epi32(x, z, y), (c.u32[i] & 16 ? b : a).u32[c.u32[i] & 15]);
  CHECK(int8_t, _mm512_cvtsepi32_epi8(x), clamp(a.i32[i], -128, 127));
  CHECK(uint64_t, _mm512_rol_epi64(x, 9), a.u64[i] << 9 | a.u64[i] >> 55);
  CHECK(float, _mm512_mask3_fmadd_ps(f, g, _mm512_load_ps(fc), k), k >> i & 1 ? fa[i] * fb[i] + fc[i] : fc[i]);
  CHECK(int32_t, _mm512_cvt_roundps_epi32(f, _MM_FROUND_TO_ZERO | _MM_FROUND_NO_EXC), fa[i]);
  CHECK(float, _mm512_maskz_add_round_ps(k, f, g, _MM_FROUND_CUR_DIRECTION), k >> i & 1 ? fa[i] + fb[i] : 0);
  CHECK(int64_t, _mm512_reduce_add_epi64(_mm512_srai_epi64(x, 63)), -__builtin_popcount(_mm512_movepi64_mask(x)));
  CHECK(uint16_t, _kandn_mask16(k, k >> 16), ~k & k >> 16);
  union data stored = c;
  _mm512_mask_storeu_epi16(&stored, k, x);
  CHECK(uint16_t, stored, k >> i & 1 ? a.u16[i] : c.u16[i]);
  _mm512_i32scatter_epi32(&stored, _mm512_setr_epi32(15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0), x, 4);
  CHECK(uint32_t, stored, a.u32[15 - i]);
}

#ifdef _MSC_VER
#include <windows.h>
unsigned __int64 __rdtsc(void);
static const __m128i bytes = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}, words = {.m128i_u32 = {1, 2, 3, 4}};
static void processor(void) {
  int registers[4];
  __cpuid(registers, 1);
  CHECK(int, !!__builtin_cpu_supports("aes"), registers[2] >> 25 & 1);
  __m128 f = _mm_load_ps(fa);
  f.m128_f32[1] = f.m128_f32[3];
  CHECK(float, f, fa[i == 1 ? 3 : i]);
  CHECK(int, _mm_add_epi8(bytes, words).m128i_u8[4] + words.m128i_i16[6], 5 + 2 + 4);
  CHECK(int, __rdtsc() != 0 && _mm_getcsr() != 0, 1);
  YieldProcessor();
  PreFetchCacheLine(PF_TEMPORAL_LEVEL_1, &a);
}
#else
#include <cpuid.h>
static void processor(void) {
  unsigned eax, ebx, ecx = 0, edx;
  __get_cpuid(1, &eax, &ebx, &ecx, &edx);
  CHECK(int, !!__builtin_cpu_supports("aes"), !!(ecx & bit_AES));
}
#endif

static void check(void) {
  processor();
  void *block = _mm_malloc(100, 256);
  CHECK(int, (int)((uintptr_t)block % 256), 0);
  _mm_free(block);
  sse();
  if (__builtin_cpu_supports("aes") && __builtin_cpu_supports("pclmul")) cryptography();
  if (__builtin_cpu_supports("x86-64-v3")) without_target(), names_of_gcc(), avx2();
  if (__builtin_cpu_supports("x86-64-v4")) avx512();
}
#else
#include <arm_acle.h>
#include <arm_neon.h>

static inline __attribute__((always_inline)) uint32x4_t rotate(uint32x4_t x, const int by) {
  return vsriq_n_u32(vshlq_n_u32(x, by), x, 32 - by);
}

NOINLINE static void integers(void) {
  int8x16_t x8 = vld1q_s8(a.i8), y8 = vld1q_s8(b.i8);
  uint8x16_t u8 = vld1q_u8(a.u8), v8 = vld1q_u8(b.u8), w8 = vld1q_u8(c.u8);
  int16x8_t x16 = vld1q_s16(a.i16), y16 = vld1q_s16(b.i16), z16 = vld1q_s16(c.i16);
  uint32x4_t u32 = vld1q_u32(a.u32), v32 = vld1q_u32(b.u32);
  uint64x2_t u64 = vld1q_u64(a.u64), v64 = vld1q_u64(b.u64);
  CHECK(int8_t, vqaddq_s8(x8, y8), clamp(a.i8[i] + b.i8[i], -128, 127));
  CHECK(uint8_t, vrhaddq_u8(u8, v8), (a.u8[i] + b.u8[i] + 1) / 2);
  CHECK(uint8_t, vabdq_u8(u8, v8), a.u8[i] > b.u8[i] ? a.u8[i] - b.u8[i] : b.u8[i] - a.u8[i]);
  CHECK(uint8_t, vbslq_u8(w8, u8, v8), (c.u8[i] & a.u8[i]) | (~c.u8[i] & b.u8[i]));
  CHECK(uint8_t, vbicq_u8(u8, v8), a.u8[i] & ~b.u8[i]);
  CHECK(uint8_t, vmvnq_u8(u8), ~a.u8[i]);
  CHECK(uint8_t, vcntq_u8(u8), __builtin_popcount(a.u8[i]));
  CHECK(uint8_t, vcleq_u8(u8, v8), a.u8[i] <= b.u8[i] ? 255 : 0);
  CHECK(uint8_t, vcltzq_s8(x8), a.i8[i] < 0 ? 255 : 0);
  CHECK(uint8_t, vextq_u8(u8, v8, 5), i < 11 ? a.u8[i + 5] : b.u8[i - 11]);
  CHECK(uint32_t, vextq_u32(u32, v32, 3), i < 1 ? a.u32[3] : b.u32[i - 1]);
  CHECK(int16_t, vmlaq_s16(z16, x16, y16), c.i16[i] + a.i16[i] * b.i16[i]);
  CHECK(int16_t, vmulq_n_s16(x16, b.i16[3]), a.i16[i] * b.i16[3]);
  CHECK(int16_t, vmlsq_laneq_s16(z16, x16, y16, 6), c.i16[i] - a.i16[i] * b.i16[6]);
  CHECK(uint32_t, vmulq_lane_u32(u32, vget_high_u32(v32), 1), a.u32[i] * b.u32[3]);
  CHECK(int32_t, vmull_s16(vget_low_s16(x16), vget_high_s16(y16)), a.i16[i] * b.i16[i + 4]);
  CHECK(int32_t, vmull_high_n_s16(x16, b.i16[0]), a.i16[i + 4] * b.i16[0]);
  CHECK(uint64_t, vmlal_high_u32(u64, u32, v32), a.u64[i] + (uint64_t)a.u32[i + 2] * b.u32[i + 2]);
  CHECK(uint16_t, vaddw_u8(vld1q_u16(a.u16), vld1_u8(b.u8)), a.u16[i] + b.u8[i]);
  CHECK(int16_t, vmovl_high_s8(x8), a.i8[i + 8]);
  CHECK(uint16_t, vshll_n_u8(vget_low_u8(u8), 3), a.u8[i] << 3);
  CHECK(uint16_t, vshll_n_u8(vget_low_u8(u8), 8), a.u8[i] << 8);
  CHECK(int8_t, vqmovn_s16(x16), clamp(a.i16[i], -128, 127));
  CHECK(uint8_t, vqmovun_high_s16(vget_low_u8(v8), x16), i < 8 ? b.u8[i] : clamp(a.i16[i - 8], 0, 255));
  CHECK(int8_t, vshrn_n_s16(x16, 4), a.i16[i] >> 4);
  CHECK(int16_t, vrshrq_n_s16(x16, 3), (a.i16[i] + 4) >> 3);
  CHECK(int16_t, vsraq_n_s16(x16, y16, 2), a.i16[i] + (b.i16[i] >> 2));
  CHECK(uint32_t, vshlq_u32(u32, vdupq_n_s32(-7)), a.u32[i] >> 7);
  CHECK(uint32_t, rotate(u32, 9), a.u32[i] << 9 | a.u32[i] >> 23);
  CHECK(int16_t, vpaddlq_s8(x8), a.i8[2 * i] + a.i8[2 * i + 1]);
  CHECK(uint32_t, vpaddq_u32(u32, v32), (i < 2 ? &a : &b)->u32[i % 2 * 2] + (i < 2 ? &a : &b)->u32[i % 2 * 2 + 1]);
  CHECK(uint32_t, vaddvq_u32(u32), a.u32[0] + a.u32[1] + a.u32[2] + a.u32[3]);
  CHECK(uint32_t, vaddv_u32(vget_low_u32(u32)), a.u32[0] + a.u32[1]);
  CHECK(uint64_t, vaddvq_u64(u64), a.u64[0] + a.u64[1]);
  CHECK(int32_t, vaddlv_s16(vget_low_s16(x16)), a.i16[0] + a.i16[1] + a.i16[2] + a.i16[3]);
  CHECK(uint8_t, vmaxvq_u8(vsetq_lane_u8(255, u8, 9)), 255);
  CHECK(int8_t, vminvq_s8(vsetq_lane_s8(-128, x8, 3)), -128);
  CHECK(uint64_t, vceqq_u64(u64, vcopyq_laneq_u64(v64, 1, u64, 1)), i ? -1 : 0);
  CHECK(uint64_t, vadd_u64(vget_low_u64(u64), vget_high_u64(v64)), a.u64[0] + b.u64[1]);
  CHECK(uint64_t, veor_u64(vcreate_u64(a.u64[2]), vdup_n_u64(b.u64[2])), a.u64[2] ^ b.u64[2]);
  CHECK(int8_t, vqaddb_s8(a.i8[0], b.i8[0]), clamp(a.i8[0] + b.i8[0], -128, 127));
  CHECK(int16_t, vqmovns_s32(a.i32[0] >> 14), clamp(a.i32[0] >> 14, -32768, 32767));
  CHECK(int64_t, vshrd_n_s64(a.i64[0], 9), a.i64[0] >> 9);
  CHECK(int, (int)vgetq_lane_s8(x8, 13), a.i8[13]);
  CHECK(int, (int)vgetq_lane_u16(vreinterpretq_u16_s8(x8), 5), a.u16[5]);
  CHECK(int16_t, vdupq_laneq_s16(x16, 7), a.i16[7]);
  CHECK(uint8_t, vrev32q_u8(u8), a.u8[i ^ 3]);
  CHECK(int16_t, vzip2q_s16(x16, y16), (i & 1 ? &b : &a)->i16[4 + i / 2]);
  CHECK(int16_t, vuzpq_s16(x16, y16), (i % 8 < 4 ? &a : &b)->i16[i % 4 * 2 + i / 8]);
  CHECK(uint32_t, vtrnq_u32(u32, v32), (i & 1 ? &b : &a)->u32[(i & 2) + i / 4]);
  CHECK(uint32_t, vcombine_u32(vget_high_u32(u32), vget_low_u32(v32)), i < 2 ? a.u32[i + 2] : b.u32[i - 2]);
}

NOINLINE static void floats(void) {
  float32x4_t f = vld1q_f32(fa), g = vld1q_f32(fb), h = vld1q_f32(fc);
  float64x2_t d = vld1q_f64(da), e = vld1q_f64(db);
  CHECK(float, vfmaq_f32(h, f, g), fc[i] + fa[i] * fb[i]);
  CHECK(float, vfmsq_laneq_f32(h, f, g, 2), fc[i] - fa[i] * fb[2]);
  CHECK(float, vmlaq_n_f32(h, f, fb[5]), fc[i] + fa[i] * fb[5]);
  CHECK(float, vmulq_n_f32(f, fb[1]), fa[i] * fb[1]);
  CHECK(float, vdivq_f32(g, f), fb[i] / fa[i]);
  CHECK(float, vmaxq_f32(f, g), fa[i] > fb[i] ? fa[i] : fb[i]);
  CHECK(float, vsqrtq_f32(vmulq_f32(f, f)), fa[i] < 0 ? -fa[i] : fa[i]);
  CHECK(float, vrndmq_f32(f), a.i8[i] >> 2);
  CHECK(float, vaddvq_f32(f), fa[0] + fa[1] + fa[2] + fa[3]);
  CHECK(float, vgetq_lane_f32(vsetq_lane_f32(fb[7], f, 2), 2), fb[7]);
  CHECK(float, vmuls_laneq_f32(fa[9], g, 3), fa[9] * fb[3]);
  CHECK(uint32_t, vcagtq_f32(f, g), __builtin_fabsf(fa[i]) > __builtin_fabsf(fb[i]) ? -1 : 0);
  CHECK(int32_t, vcvtq_s32_f32(f), (int)fa[i]);
  CHECK(int32_t, vcvtq_n_s32_f32(f, 3), fa[i] * 8);
  CHECK(int32_t, vcvtms_s32_f32(fa[4]), a.i8[4] >> 2);
  CHECK(float, vcvtq_f32_u32(vdupq_n_u32(a.u16[0])), a.u16[0]);
  CHECK(double, vcvt_high_f64_f32(f), fa[i + 2]);
  CHECK(float, vcvt_high_f32_f64(vget_low_f32(f), d), i < 2 ? fa[i] : da[i - 2]);
  CHECK(float, vcvt_f32_f16(vcvt_f16_f32(f)), fa[i]);
  CHECK(double, vfmaq_laneq_f64(d, e, d, 1), da[i] + db[i] * da[1]);
  CHECK(double, vfma_f64(vget_low_f64(d), vget_high_f64(d), vget_low_f64(e)), da[0] + da[1] * db[0]);
  CHECK(double, vpaddd_f64(d), da[0] + da[1]);
}

#define U8(it) vld1q_u8(it.u8)
#define S8(it) vld1q_s8(it.i8)
#define U16(it) vld1q_u16(it.u16)
#define S16(it) vld1q_s16(it.i16)
#define U32(it) vld1q_u32(it.u32)
#define S32(it) vld1q_s32(it.i32)
#define F32(it) vld1q_f32(it)
static volatile union { uint8_t u8[16]; long double l; } real = { .l = 1.5L };
#define EITHER(n) (i < n ? &a : &b)
// There is one instruction for some of these. Each has a function of its own, so that nothing else uses its parts.
#define COMPOSED(X) \
  X(spliced, uint32_t, vorrq_u32(vshrq_n_u32(U32(b), 23), vshlq_n_u32(U32(a), 9)), a.u32[i] << 9 | b.u32[i] >> 23) \
  X(overlapping, uint32_t, vaddq_u32(vshrq_n_u32(U32(b), 22), vshlq_n_u32(U32(a), 9)), (a.u32[i] << 9) + (b.u32[i] >> 22)) \
  X(with_sign, int32_t, vorrq_s32(vshrq_n_s32(S32(b), 23), vshlq_n_s32(S32(a), 9)), a.u32[i] << 9 | b.i32[i] >> 23) \
  X(one_lane, uint64_t, vorr_u8((uint8x8_t)vget_low_u64(vshlq_n_u64(vld1q_u64(a.u64), 9)), (uint8x8_t)vget_low_u64(vshrq_n_u64(vld1q_u64(b.u64), 55))), a.u64[0] << 9 | b.u64[0] >> 55) \
  X(long_double, uint8_t, ({ union { long double l; uint8x16_t v; } it = { .v = { 0 } }; it.l = 1.5L; vceqq_u8(vshlq_n_u8(U8(a), 7), it.v); }), -((uint8_t)(a.u8[i] << 7) == real.u8[i])) \
  X(reversed, uint32_t, veorq_u32(vshlq_n_u32(U32(a), 16), vshrq_n_u32(U32(a), 16)), a.u32[i] << 16 | a.u32[i] >> 16) \
  X(halves, uint32_t, veorq_u32(vshlq_n_u32(U32(a), 16), vshrq_n_u32(U32(b), 16)), a.u32[i] << 16 | b.u32[i] >> 16) \
  X(shift_added, int16_t, vaddq_s16(vshrq_n_s16(S16(a), 3), S16(b)), (a.i16[i] >> 3) + b.i16[i]) \
  X(product_taken, int16_t, vsubq_s16(S16(c), vmulq_s16(S16(a), S16(b))), c.i16[i] - a.i16[i] * b.i16[i]) \
  X(taken_from_product, int16_t, vsubq_s16(vmulq_s16(S16(a), S16(b)), S16(c)), a.i16[i] * b.i16[i] - c.i16[i]) \
  X(other_lanes, uint16_t, vaddq_u16(vreinterpretq_u16_u8(vshrq_n_u8(U8(a), 1)), U16(b)), (a.u16[i] >> 1 & 0x7f7f) + b.u16[i]) \
  X(distances, uint16_t, vaddq_u16(U16(c), vabdl_u8(vget_high_u8(U8(a)), vget_high_u8(U8(b)))), c.u16[i] + __builtin_abs(a.u8[i + 8] - b.u8[i + 8])) \
  X(low_and_high, uint16_t, vabdl_u8(vget_low_u8(U8(a)), vget_high_u8(U8(b))), __builtin_abs(a.u8[i] - b.u8[i + 8])) \
  X(pairs_added, int32_t, vaddq_s32(vpaddlq_s16(S16(a)), vshrq_n_s32(S32(b), 1)), a.i16[2 * i] + a.i16[2 * i + 1] + (b.i32[i] >> 1)) \
  X(both_extended, int16_t, vsubq_s16(vmovl_high_s8(S8(a)), vmovl_high_s8(S8(b))), a.i8[i + 8] - b.i8[i + 8]) \
  X(mixed_signs, int16_t, vmulq_s16(vmovl_high_s8(S8(a)), vreinterpretq_s16_u16(vmovl_high_u8(U8(b)))), a.i8[i + 8] * b.u8[i + 8]) \
  X(taken_from_extended, uint16_t, vsubq_u16(vmovl_u8(vld1_u8(a.u8)), U16(b)), a.u8[i] - b.u16[i]) \
  X(shifted_a_little, uint32_t, vshlq_n_u32(vmovl_high_u16(U16(a)), 15), a.u16[i + 4] << 15) \
  X(shifted_much, uint32_t, vshlq_n_u32(vmovl_high_u16(U16(a)), 17), (uint32_t)a.u16[i + 4] << 17) \
  X(neighbours, uint32_t, vaddq_u32(vuzp2q_u32(U32(a), U32(b)), vuzp1q_u32(U32(a), U32(b))), EITHER(2)->u32[i % 2 * 2] + EITHER(2)->u32[i % 2 * 2 + 1]) \
  X(strangers, uint32_t, vaddq_u32(vuzp2q_u32(U32(b), U32(a)), vuzp1q_u32(U32(a), U32(b))), EITHER(2)->u32[i % 2 * 2] + (i < 2 ? &b : &a)->u32[i % 2 * 2 + 1]) \
  X(zero_is_greater, uint8_t, vcgtq_s8(vdupq_n_s8(0), S8(a)), -(a.i8[i] < 0)) \
  X(greater_than_ones, uint8_t, vcgtq_s8(S8(a), vdupq_n_s8(-1)), -(a.i8[i] >= 0)) \
  X(not_greater, uint8_t, vmvnq_u8(vcgtq_u8(vshrq_n_u8(U8(a), 6), vshrq_n_u8(U8(b), 6))), -(a.u8[i] >> 6 <= b.u8[i] >> 6)) \
  X(not_positive, uint8_t, vmvnq_u8(vcgtzq_s8(vshrq_n_s8(S8(a), 6))), -(a.i8[i] >> 6 <= 0)) \
  X(not_greater_or_unordered, uint32_t, vmvnq_u32(vcgtq_f32(vsqrtq_f32(F32(fa)), F32(fb))), -!(__builtin_sqrtf(fa[i]) > fb[i])) \
  X(in_common, uint8_t, vmvnq_u8(vceqq_u8(vandq_u8(U8(a), vshrq_n_u8(U8(b), 6)), vdupq_n_u8(0))), -((a.u8[i] & b.u8[i] >> 6) != 0)) \
  X(without, uint8_t, vandq_u8(vmvnq_u8(U8(a)), U8(b)), ~a.u8[i] & b.u8[i]) \
  X(mask_inverted, uint8_t, vbslq_u8(vmvnq_u8(U8(c)), U8(a), U8(b)), (~c.u8[i] & a.u8[i]) | (c.u8[i] & b.u8[i])) \
  X(mask_again, uint8_t, vaddq_u8(vbslq_u8(U8(c), U8(a), U8(b)), U8(c)), ((c.u8[i] & a.u8[i]) | (~c.u8[i] & b.u8[i])) + c.u8[i]) \
  X(mask_and_other, uint8_t, vaddq_u8(vbslq_u8(U8(c), U8(a), U8(b)), veorq_u8(U8(b), U8(c))), ((c.u8[i] & a.u8[i]) | (~c.u8[i] & b.u8[i])) + (b.u8[i] ^ c.u8[i])) \
  X(upper_bits, uint8_t, vshrn_high_n_u16(vshrn_n_u16(U16(a), 8), U16(b), 8), EITHER(8)->u16[i % 8] >> 8) \
  X(other_bits, uint8_t, vshrn_high_n_u16(vshrn_n_u16(U16(a), 7), U16(b), 8), EITHER(8)->u16[i % 8] >> (7 + i / 8)) \
  X(lower_bits, uint8_t, vmovn_high_u16(vmovn_u16(U16(a)), U16(b)), EITHER(8)->u16[i % 8]) \
  X(upper_bits_of_sum, uint8_t, vshrn_n_u16(vsubq_u16(U16(a), U16(b)), 8), (a.u16[i] - b.u16[i]) >> 8) \
  X(lane_spread, int32_t, vmulq_s32(vdupq_n_s32(vgetq_lane_s16(S16(a), 3)), vdupq_n_s32(vgetq_lane_s32(S32(b), 2))), (uint32_t)a.i16[3] * b.u32[2]) \
  X(part_of_a_lane, uint8_t, vsetq_lane_u8(vgetq_lane_u32(U32(a), 3), U8(b), 5), i == 5 ? a.u8[12] : b.u8[i]) \
  X(more_than_a_lane, uint32_t, vsetq_lane_u32(vgetq_lane_u8(U8(a), 3), U32(b), 1), i == 1 ? a.u8[3] : b.u32[i]) \
  X(by_a_lane, float, vfmsq_f32(F32(fc), vdupq_lane_f32(vget_high_f32(F32(fa)), 1), F32(fb)), fc[i] - fa[3] * fb[i]) \
  X(difference, float, vabsq_f32(vsubq_f32(F32(fa), F32(fb))), __builtin_fabsf(fa[i] - fb[i])) \
  X(upper_pair, float, ({ float32x4_t f = vmulq_f32(F32(fa), F32(fb)); f[3] + f[2]; }), fa[2] * fb[2] + fa[3] * fb[3]) \
  X(no_pair, float, ({ float32x4_t f = vmulq_f32(F32(fa), F32(fb)); f[1] + f[2]; }), fa[1] * fb[1] + fa[2] * fb[2]) \
  X(saturated, int8_t, ({ int8x16_t x = vshlq_n_s8(S8(a), 6); vbslq_s8(vcltzq_s8(x), vbslq_s8(vceqq_s8(x, vdupq_n_s8(-128)), vdupq_n_s8(127), vnegq_s8(x)), x); }), "\0\100\177\100"[a.u8[i] & 3]) \
  X(nearly_saturated, int8_t, ({ int8x16_t x = vshlq_n_s8(S8(a), 6); vbslq_s8(vceqq_s8(x, vdupq_n_s8(-128)), vdupq_n_s8(126), vnegq_s8(x)); }), "\0\300\176\100"[a.u8[i] & 3]) \
  X(constants, uint32_t, (U32(a) ^ 0x7fff7fff) + (U32(b) & 0xffff00ff) + (U32(c) | 0x12ffff) + 0x3f800000, (a.u32[i] ^ 0x7fff7fff) + (b.u32[i] & 0xffff00ff) + (c.u32[i] | 0x12ffff) + 0x3f800000) \
  X(more_constants, uint64_t, (vld1q_u64(a.u64) ^ 0xff0000ffff00ff00) + (vld1q_u64(b.u64) ^ 0xc010000000000000) + 0x2121212121212121, (a.u64[i] ^ 0xff0000ffff00ff00) + (b.u64[i] ^ 0xc010000000000000) + 0x2121212121212121) \
  X(lane_converted, float, (float)vgetq_lane_s32(vshrq_n_s32(S32(a), 9), 2), a.i32[2] >> 9) \
  X(narrow_lane_converted, float, (float)vgetq_lane_s16(vaddq_s16(S16(a), S16(b)), 2), (int16_t)(a.i16[2] + b.i16[2])) \
  X(from_fraction, float, vmulq_n_f32(vcvtq_f32_u32(U32(a)), 0x1p-32f), a.u32[i] / 65536.f / 65536) \
  X(from_too_small_a_fraction, float, vmulq_n_f32(vcvtq_f32_s32(S32(a)), 0x1p-33f), a.i32[i] / 65536.f / 131072) \
  X(from_unlike_fractions, float, vmulq_f32(vcvtq_f32_s32(S32(a)), (float32x4_t){ .5f, .5f, .25f, .5f }), a.i32[i] / (i == 2 ? 4.f : 2.f)) \
  X(from_fraction_in_lane, float, vmulq_laneq_f32(vcvtq_f32_s32(S32(a)), ((float32x4_t){ .5f, .25f, 5, 7 }), 1), a.i32[i] / 4.f) \
  X(from_no_fraction, float, vmulq_laneq_f32(vcvtq_f32_s32(S32(a)), ((float32x4_t){ .5f, 3, 5, 7 }), 1), a.i32[i] * 3.f) \
  X(to_fraction, int32_t, vcvtq_s32_f32(vmulq_n_f32(F32(fa), 4)), fa[i] * 4) \
  X(to_no_fraction, int32_t, vcvtq_s32_f32(vmulq_laneq_f32(F32(fa), ((float32x4_t){ 256, 3, 5, 7 }), 2)), fa[i] * 5) \
  X(to_limited_fraction, uint32_t, (uint32_t)(fc[0] * 0x1p30f), fc[0] < 0 ? 0 : fc[0] < 4 ? (uint32_t)fc[0] << 30 : ~0u)
#define DEFINE(name, T, value, lane) NOINLINE static void name(void) { CHECK(T, value, lane); }
COMPOSED(DEFINE)
#define CALL(name, ...) name();

NOINLINE static uint8x16x3_t backwards(uint8x16x3_t it) { return (uint8x16x3_t){{it.val[2], it.val[1], it.val[0]}}; }

NOINLINE static void structures(void) {
  union data out = c;
  uint8x16_t index = vandq_u8(vld1q_u8(c.u8), vdupq_n_u8(0x4f));
  uint8x8_t few = vand_u8(vld1_u8(c.u8), vdup_n_u8(31)), other = vld1_u8(b.u8);
  CHECK(uint16_t, vld2q_u16(a.u16), a.u16[i % 8 * 2 + i / 8]);
  CHECK(uint8_t, backwards(vld3q_u8(a.u8)), a.u8[i % 16 * 3 + 2 - i / 16]);
  CHECK(uint32_t, vld4q_u32(a.u32), a.u32[i % 4 * 4 + i / 4]);
  CHECK(uint32_t, vld2_dup_u32(a.u32), a.u32[i / 2]);
  CHECK(uint64_t, vld3_u64(a.u64), a.u64[i]);
  CHECK(uint32_t, vld2q_lane_u32(a.u32, vld1q_u32_x2(b.u32), 1), i % 4 == 1 ? a.u32[i / 4] : b.u32[i]);
  CHECK(uint16_t, vld1q_dup_u16(a.u16 + 1), a.u16[1]);
  CHECK(uint16_t, vld1q_lane_u16(a.u16, vld1q_u16(b.u16), 3), i == 3 ? a.u16[0] : b.u16[i]);
  vst4q_u8(out.u8, vld1q_u8_x4(a.u8));
  CHECK(uint8_t, out, a.u8[i % 4 * 16 + i / 4]);
  vst1q_u32_x3(out.u32 + 1, vld1q_u32_x3(b.u32));
  vst1q_lane_u32(out.u32, vld1q_u32(b.u32), 2);
  vst3q_lane_u32(out.u32 + 13, vld1q_u32_x3(a.u32), 1);
  CHECK(uint32_t, out, i == 0 ? b.u32[2] : i < 13 ? b.u32[i - 1] : a.u32[(i - 13) * 4 + 1]);
  CHECK(uint8_t, vqtbl1q_u8(vld1q_u8(a.u8), index), index[i] < 16 ? a.u8[index[i]] : 0);
  CHECK(uint8_t, vqtbl4q_u8(vld1q_u8_x4(a.u8), vaddq_u8(index, vdupq_n_u8(48))), index[i] < 16 ? a.u8[index[i] + 48] : 0);
  CHECK(uint8_t, vqtbl3q_u8(vld1q_u8_x3(a.u8), vaddq_u8(index, vdupq_n_u8(30))), index[i] < 16 ? a.u8[index[i] + 30] : 0);
  CHECK(uint8_t, vqtbx2q_u8(vld1q_u8(b.u8), vld1q_u8_x2(a.u8), index), index[i] < 32 ? a.u8[index[i]] : b.u8[i]);
  CHECK(uint8_t, vtbl3_u8(vld1_u8_x3(a.u8), few), few[i] < 24 ? a.u8[few[i]] : 0);
  CHECK(uint8_t, vtbx1_u8(other, vld1_u8(a.u8), few), few[i] < 8 ? a.u8[few[i]] : b.u8[i]);
  CHECK(uint8_t, vtbx3_u8(other, vld1_u8_x3(a.u8), few), few[i] < 24 ? a.u8[few[i]] : b.u8[i]);
}

NOINLINE static void cryptography(void) {
  uint8x16_t x = vld1q_u8(a.u8), key = vld1q_u8(b.u8), zero = vdupq_n_u8(0);
  CHECK(uint8_t, vaesdq_u8(vaesimcq_u8(vaesmcq_u8(vaeseq_u8(x, key))), zero), a.u8[i] ^ b.u8[i]);
  CHECK(uint64_t, vmull_p64(a.u64[0], 0x10001), i ? a.u64[0] >> 48 : a.u64[0] ^ a.u64[0] << 16);
  CHECK(uint32_t, vsha1h_u32(a.u32[0]), a.u32[0] << 30 | a.u32[0] >> 2);
}

static void check(void) {
  integers();
  floats();
  COMPOSED(CALL)
  structures();
  if (__builtin_cpu_supports("aes") && __builtin_cpu_supports("sha2")) cryptography();
  CHECK(uint32_t, __crc32cd(a.u32[0], b.u64[0]), castagnoli(a.u32[0], b.u64[0], 64));
  CHECK(uint32_t, __crc32cb(a.u32[0], b.u8[0]), castagnoli(a.u32[0], b.u8[0], 8));
  CHECK(uint32_t, __rbit(__rbit(a.u32[0]) & 0xffff), a.u32[0] & 0xffff0000);
  CHECK(uint64_t, __rev16ll(a.u64[0]), (a.u64[0] >> 8 & 0x00ff00ff00ff00ff) | (a.u64[0] & 0x00ff00ff00ff00ff) << 8);
  CHECK(uint32_t, __clz(a.u32[0] & 0), 32);
  CHECK(uint32_t, __clsll(a.i64[0] >> 20), __builtin_clrsbll(a.i64[0] >> 20));
  CHECK(uint32_t, __ror(a.u32[0], b.u32[0]), ((uint64_t)a.u32[0] << 32 | a.u32[0]) >> b.u32[0] % 32);
  CHECK(uint32_t, __arm_rsr("fpcr") >> 22 & 3, 0);
  __dmb(11), __isb(15), __yield(), __pldx(1, 0, 0, &a);
}
#endif

int main(void) {
  uint64_t state = 88172645463325252u;
  for (int turn = 0; turn < 40; turn++) {
    for (int i = 0; i < 24; i++) {
      state ^= state << 13, state ^= state >> 7, state ^= state << 17;
      (i < 8 ? &a : i < 16 ? &b : &c)->u64[i % 8] = state;
    }
    for (int i = 0; i < 16; i++) fa[i] = a.i8[i] / 4.f + 0.125f, fb[i] = b.i8[i] / 4.f, fc[i] = c.i8[i];
    for (int i = 0; i < 8; i++) da[i] = a.i16[i] / 8., db[i] = b.i16[i] / 8.;
    check();
  }
  printf("%s\n", checks ? "checked" : "nothing");
}
