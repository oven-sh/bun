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
  if (__builtin_cpu_supports("x86-64-v3")) avx2();
  if (__builtin_cpu_supports("x86-64-v4")) avx512();
}
#else
static void check(void) { CHECK(uint32_t, castagnoli(0, clamp(1, 0, 0), 8), 0); }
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
