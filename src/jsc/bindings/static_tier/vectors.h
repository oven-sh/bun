// clang-format off
// Loops over long texts. Those for AVX-512 are listed in scripts/verify-baseline-static.

// Whether so many bytes are worth a call of simdutf or Highway. Small programs stay away from their pages.
INLINE B is_bulk(i64 bytes) { return bytes > 128 && (HAS_PARTS || bytes > 1 << 14); }
#if CPU(X86_64)
#define WITH_AVX512 static __attribute__((noinline, target("avx512bw,avx512vl,avx512vbmi,avx512vbmi2,bmi,bmi2")))
PROCESS_VARIABLES
static u8 known_vector_size;
KEPT_VARIABLES
// simdutf has asked the processor, which is slow in a virtual machine. So SIMDUTF_FORCE_IMPLEMENTATION applies here too.
RARE u32 find_vector_size(void) { return known_vector_size = HAS_PARTS && simdutf::get_active_implementation()->name() == "icelake" ? 64 : 16; }
INLINE u32 vector_size(void) { return known_vector_size ?: find_vector_size(); }
#else
INLINE u32 vector_size(void) { return 16; }
#endif
// It reads nothing behind the end.
PURE B is_ascii(const char* at, u64 length) {
  if (is_bulk(length)) return !simdutf::validate_ascii_with_errors(at, length).error;
  if (length < 4) return !length || (u8)(at[0] | at[length / 2] | at[length - 1]) < 128;
  if (length < 8) return !((UNTYPED(u32, at) | UNTYPED(u32, at + length - 4)) & 0x80808080);
  if (length < 16) return !((UNTYPED(u64, at) | UNTYPED(u64, at + length - 8)) & 0x8080808080808080);
  Chunk all = CHUNK(at + length - 16);
  u64 n = 0;
  // None of these waits for another.
  Chunk b {}, c {}, d {};
#pragma nounroll
  for (; n + 64 < length; n += 64) all |= CHUNK(at + n), b |= CHUNK(at + n + 16), c |= CHUNK(at + n + 32), d |= CHUNK(at + n + 48);
#pragma nounroll
  for (; n + 16 < length; n += 16) all |= CHUNK(at + n);
  return !hits_of((all | b | c | d) > 127);
}
// Sixteen characters, with 255 for each that is above it.
template<typename Unit> INLINE Chunk saturated(const Unit* at) {
  if (sizeof(Unit) == 1) return CHUNK(at);
  typedef u16 Both __attribute__((vector_size(32), aligned(1), may_alias));
  return __builtin_convertvector(__builtin_elementwise_min(*(Both*)at, Both {} + 255), Chunk);
}

// JSON strings

// For each set of escaped characters among eight, where each byte of the result comes from. 8 stands for a backslash.
alignas(16) static constexpr auto expansions = [] {
  std::array<std::array<u8, 16>, 256> all {};
  for (u32 bits = 0; bits < 256; bits++)
    for (u32 n = 0, at = 0; n < 8; all[bits][at++] = n++) if (bits >> n & 1) all[bits][at++] = 8;
  return all;
}();
typedef u16 Units __attribute__((vector_size(32), aligned(1), may_alias));
typedef bool Hits __attribute__((ext_vector_type(16)));
template<typename Unit> using Sixteen = std::conditional_t<sizeof(Unit) == 1, Chunk, Units>;
INLINE u32 bits_of(auto hits) { return __builtin_bit_cast(u16, __builtin_convertvector(hits, Hits)); }
// Whether none of 64 characters is escaped. Flipping one bit puts the quote right behind the controls.
INLINE B is_plain_line(const u8* at) {
  auto odd = [&](u32 n) { return ((CHUNK(at + n) ^ 2) <= 32) | (CHUNK(at + n) == '\\'); };
  return !hits_of(odd(0) | odd(16) | odd(32) | odd(48));
}
// Writes up to 16 units past the end of the result.
template<typename To, typename From> OUTLINE To* escape_by_chunks(To* out, const From* at, const From* end) {
  auto store = [&](auto units) __attribute__((always_inline)) {
    auto copy = __builtin_convertvector(units, Sixteen<To>);
    memcpy(out, &copy, sizeof copy);
  };
  if constexpr (sizeof(From) == 1)
    for (; end - at >= 64 && is_plain_line(at); at += 64)
      for (u32 n = 0; n < 64; n += 16, out += 16) store(CHUNK(at + n));
  while (at < end) {
    Sixteen<From> units {};
    end - at > 8 || sizeof(From) == 1 ? memcpy(&units, at, sizeof units) : memcpy(&units, at, 16);
    auto odd = (units < 32) | (units == '"') | (units == '\\');
    if constexpr (sizeof(From) == 2) odd |= units >> 11 == 0x1b;
    u64 plain = __builtin_ctz(bits_of(odd) | 1 << i64_min(end - at, 16));
    if (store(units); plain == 16 ? (at += 16, out += 16, true) : (at += plain, out += plain, at == end)) continue;
    u32 c = *at++;
    if (c >> 10 == 0x36 && at < end && *at >> 10 == 0x37) *out++ = c, *out++ = *at++;
    else {
      char letter = c - 8 < 6 ? "btnufr"[c - 8] : c == '"' || c == '\\' ? c : 'u';
      *out++ = '\\', *out++ = letter;
      for (int shift = 12; UNLIKELY(letter == 'u') && shift >= 0; shift -= 4) *out++ = "0123456789abcdef"[c >> shift & 15];
    }
    // Where there is one escape there are more, and a branch for each would be mispredicted.
    for (; end - at >= 16; at += 16) {
      memcpy(&units, at, sizeof units);
      Chunk bytes = __builtin_convertvector(units, Chunk), is_control = (Chunk)(bytes < 14), slashes = Chunk {} + '\\';
      bytes = (bytes & ~is_control) | (look_up(Chunk { 0, 0, 0, 0, 0, 0, 0, 0, 'b', 't', 'n', 0, 'f', 'r' }, bytes) & is_control);
      if (UNLIKELY(hits_of(bytes < 32))) break;
      if constexpr (sizeof(From) == 2) if (UNLIKELY(bits_of(units > 255))) break;
      u32 bits = bits_of(is_control | (Chunk)(bytes == '"') | (Chunk)(bytes == '\\'));
      store(look_up(__builtin_shufflevector(bytes, slashes, 0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23), CHUNK(&expansions[bits & 255])));
      out += 8 + std::popcount(bits & 255);
      store(look_up(__builtin_shufflevector(bytes, slashes, 8, 9, 10, 11, 12, 13, 14, 15, 24, 25, 26, 27, 28, 29, 30, 31), CHUNK(&expansions[bits >> 8])));
      out += 8 + std::popcount(bits >> 8);
    }
  }
  return out;
}
#if CPU(X86_64)
// Each character gets a backslash or a zero in front, and the zeros are squeezed out.
template<typename To, typename From> WITH_AVX512 To* escape_by_lines(To* out, const From* at, const From* end) {
  alignas(64) static constexpr u16 letters[32] = { 0, 0, 0, 0, 0, 0, 0, 0, 'b', 't', 'n', 0, 'f', 'r' };
  if constexpr (sizeof(To) == 1)
    for (; end - at >= 512 && is_plain_line(at); at += 64, out += 64) memcpy(out, at, 64);
  for (const __m512i slashes = _mm512_set1_epi16('\\'); at < end; at += 32) {
    __builtin_prefetch((P)out + 1024), __builtin_prefetch((P)at + 512);
    u32 count = i64_min(end - at, 32), present = _bzhi_u32(-1, count);
    __m512i units = sizeof(From) == 1 ? _mm512_cvtepu8_epi16(_mm256_maskz_loadu_epi8(present, at)) : _mm512_maskz_loadu_epi16(present, at);
    u32 controls = _mm512_mask_cmplt_epu16_mask(present, units, _mm512_set1_epi16(32));
    u32 escaped = controls | _mm512_cmpeq_epi16_mask(units, slashes) | _mm512_cmpeq_epi16_mask(units, _mm512_set1_epi16('"'));
    units = _mm512_mask_permutexvar_epi16(units, controls, units, _mm512_load_si512(letters));
    if (LIKELY(!_mm512_mask_cmpgt_epu16_mask(present, _mm512_sub_epi16(units, _mm512_set1_epi16(1)), _mm512_set1_epi16(254)))) {
      __m512i pairs = _mm512_slli_epi16(units, 8);
      pairs = _mm512_mask_add_epi16(pairs, escaped, pairs, slashes);
      pairs = _mm512_mask_compress_epi8(pairs, _mm512_test_epi8_mask(pairs, pairs), pairs);
      if constexpr (sizeof(To) == 1) _mm512_storeu_si512(out, pairs);
      else {
        __m256i rest = _mm512_extracti64x4_epi64(pairs, 1);
        _mm512_storeu_si512(out, _mm512_cvtepu8_epi16(_mm512_castsi512_si256(pairs)));
        if (LIKELY(std::popcount(escaped) <= 8)) CHUNK(out + 32) = (Chunk)_mm_cvtepu8_epi16(_mm256_castsi256_si128(rest));
        else _mm512_storeu_si512(out + 32, _mm512_cvtepu8_epi16(rest));
      }
      out += count + std::popcount(escaped);
    } else if (sizeof(From) == 1 || _mm512_mask_testn_epi16_mask(present, units, units) || _mm512_cmpeq_epi16_mask(_mm512_srli_epi16(units, 11), _mm512_set1_epi16(0x1b))) {
      B splits_pair = end - at > 32 && at[31] >> 10 == 0x36;
      out = escape_by_chunks(out, at, at + count - splits_pair), at -= splits_pair;
    } else for (u32 half = 0; half < 2; half++, escaped >>= 16) {
      __m512i pairs = _mm512_slli_epi32(_mm512_cvtepu16_epi32(half ? _mm512_extracti64x4_epi64(units, 1) : _mm512_castsi512_si256(units)), 16);
      pairs = _mm512_mask_add_epi32(pairs, escaped, pairs, _mm512_set1_epi32('\\'));
      u32 kept = _mm512_test_epi16_mask(pairs, pairs);
      _mm512_storeu_si512(out, _mm512_mask_compress_epi16(pairs, kept, pairs)), out += std::popcount(kept);
    }
  }
  return out;
}
#endif
// What each letter behind a backslash stands for, without "u".
alignas(64) static constexpr auto escaped_codes = [] {
  std::array<u8, 128> all {};
  for (const char* pair = "\"\"\\\\//b\bt\tn\nf\fr\r"; *pair; pair += 2) all[*pair] = pair[1];
  return all;
}();
#if CPU(X86_64)
// Goes up to what is neither plain nor one of those, or nearly to the end. There has to be room for a unit for each byte.
template<typename To> WITH_AVX512 std::pair<To*, const u8*> unescape_by_lines(To* out, const u8* at, const u8* end, B only_ascii) {
  constexpr u64 ODD_BITS = 0xaaaaaaaaaaaaaaaa;
  // It is 1 behind a line that ends in the middle of an escape.
  u64 carry = 0;
  for (; end - at >= 64; at += 64) {
    __m512i bytes = _mm512_loadu_si512(at), codes = _mm512_permutex2var_epi8(_mm512_load_si512(&escaped_codes[0]), bytes, _mm512_load_si512(&escaped_codes[64]));
    u64 high = _mm512_movepi8_mask(bytes), slashes = _mm512_cmpeq_epi8_mask(bytes, _mm512_set1_epi8('\\')) & ~carry;
    // In a run of backslashes, every other one starts an escape. The subtraction tells the runs at odd places from the others.
    u64 starts = (((slashes << 1 | ODD_BITS) - slashes) ^ ODD_BITS) & slashes, letters = starts << 1 | carry;
    u64 odd = _mm512_cmplt_epu8_mask(bytes, _mm512_set1_epi8(32)) | (_mm512_cmpeq_epi8_mask(bytes, _mm512_set1_epi8('"')) & ~letters) | (high & -(u64)only_ascii);
    odd |= letters & (high | _mm512_testn_epi8_mask(codes, codes));
    bytes = _mm512_mask_mov_epi8(bytes, letters, codes), bytes = _mm512_mask_compress_epi8(bytes, ~starts, bytes);
    if constexpr (sizeof(To) == 1) _mm512_storeu_si512(out, bytes);
    else _mm512_storeu_si512(out, _mm512_cvtepu8_epi16(_mm512_castsi512_si256(bytes))), _mm512_storeu_si512(out + 32, _mm512_cvtepu8_epi16(_mm512_extracti64x4_epi64(bytes, 1)));
    if (u64 count = _tzcnt_u64(odd); odd) return { out + std::popcount(_bzhi_u64(~starts, count)), at + count - (letters >> count & 1) };
    out += std::popcount(~starts), carry = starts >> 63;
  }
  return { out, at - carry };
}
#endif
// So many units behind the result may be written to.
constexpr u64 ESCAPE_SLACK = 64;
template<typename To, typename From> INLINE To* escape(To* out, const From* at, const From* end) {
#if CPU(X86_64)
  if (vector_size() == 64) return escape_by_lines(out, at, end);
#endif
  return escape_by_chunks(out, at, end);
}
INLINE P escape(P out, B wide, P s, u64 from, u64 to) {
  const u8* bytes = (u8*)CHARS(s);
  return !wide ? (P)escape((u8*)out, bytes + from, bytes + to) : IS_WIDE(s) ? (P)escape((u16*)out, (u16*)bytes + from, (u16*)bytes + to) : (P)escape((u16*)out, bytes + from, bytes + to);
}
