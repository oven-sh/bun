// clang-format off
// The collector's loops for a program in parts, with AVX2. Each does what its counterpart in tracing.h does, for eight objects, words or pages at a time.
// Instead of branching on what one of them is, they sort them into lists.
// A change to what an object, a function, an array, a cell or a string holds has to be made both in "drain_as" and in "drain_round".
// With 512 bits, some processors lower their clock by more than is gained. Four lanes, as with NEON, are no faster than none.
// scripts/verify-baseline-static needs to know each function that is not inlined.

namespace InLanes {
#define ON_LANES INLINE LANES_TARGET
#define LANES_LAMBDA LANES_TARGET __attribute__((always_inline))
constexpr u32 LANE_COUNT = 8;
typedef u32 Lanes __attribute__((vector_size(4 * LANE_COUNT), aligned(1), may_alias));
typedef i32 Signed __attribute__((vector_size(4 * LANE_COUNT)));
constexpr Lanes LANE_NUMBERS = { 0, 1, 2, 3, 4, 5, 6, 7 };

// A set of lanes has a bit for each.
ON_LANES u32 lanes_where(Signed test) { return _mm256_movemask_ps((__m256)test); }
ON_LANES u32 first_lanes(u64 count) { return (1u << std::min<u64>(count, LANE_COUNT)) - 1; }
ON_LANES Lanes pick_lanes(Lanes words, Lanes numbers) { return (Lanes)_mm256_permutevar8x32_epi32((__m256i)words, (__m256i)numbers); }
// Of sixteen words.
ON_LANES Lanes pick_words(const Lanes* words, Lanes numbers) { return (Signed)(numbers << 28) < 0 ? pick_lanes(words[1], numbers) : pick_lanes(words[0], numbers); }
ON_LANES Lanes read_bytes(const void* at) { return (Lanes)_mm256_cvtepu8_epi32(_mm_loadu_si64(at)); }
// Appends those that are wanted, and writes all eight.
ON_LANES u32* append_lanes(u32* out, Lanes words, u32 wanted) {
  static constexpr auto orders = [] {
    std::array<std::array<u8, LANE_COUNT>, 1 << LANE_COUNT> orders {};
    for (u32 set = 0; set < orders.size(); set++) for (u32 n = 0, at = 0; n < LANE_COUNT; n++) if (set >> n & 1) orders[set][at++] = n;
    return orders;
  }();
  return *(Lanes*)out = pick_lanes(words, read_bytes(&orders[wanted])), out + std::popcount(wanted);
}
// Takes eight places, and gives the first four words of all.
ON_LANES void transpose(Lanes* words, auto place) {
  __m256i rows[4];
#pragma unroll
  for (u32 n = 0; n < 4; n++) rows[n] = _mm256_loadu2_m128i((__m128i_u*)place(n + 4), (__m128i_u*)place(n));
  __m256i a = _mm256_unpacklo_epi32(rows[0], rows[1]), b = _mm256_unpacklo_epi32(rows[2], rows[3]), c = _mm256_unpackhi_epi32(rows[0], rows[1]), d = _mm256_unpackhi_epi32(rows[2], rows[3]);
  words[0] = (Lanes)_mm256_unpacklo_epi64(a, b), words[1] = (Lanes)_mm256_unpackhi_epi64(a, b), words[2] = (Lanes)_mm256_unpacklo_epi64(c, d), words[3] = (Lanes)_mm256_unpackhi_epi64(c, d);
}
// Of what is collected. AVX2 only compares signed numbers.
struct Bounds {
  u32 low, size;
  Bounds(Marker& m) : low(m.low ^ 1u << 31), size(m.size ^ 1u << 31) { asm("" : "+r"(low), "+r"(size)); }
  [[gnu::always_inline]] LANES_TARGET Signed have(Lanes words) const { return (Signed)(words - low) < (i32)size; }
};

// Allocation

WITH_LANES void search_run(u32 bin) {
  Run& run = state.runs[bin];
  for (Page* page = state.current[bin]; !run.free;) {
    if (SWEPT(*page) >= page->carved) [[clang::always_inline]] page = next_page(bin);
    // The upper heap may have started with this very page.
    u64 n = page - state.pages, first = n * PAGE + SWEPT(*page);
    u32 size = page->size, count = std::min((page->carved - SWEPT(*page)) / size, 64u);
    __builtin_prefetch(R_P(first), 1);
    // A new page has no marks, and they are seldom in the cache.
    alignas(64) static constexpr PageBits none {};
    auto* marks = (const Lanes*)(__builtin_unpredictable(page->used) ? &BITS_OF_PAGE(live_bits, n) : &none);
    u64 marked = 0;
    Lanes cells = SWEPT(*page) + LANE_NUMBERS * size;
    // Whether one page is new is hard to predict, but not whether those of all of the last sixteen runs were.
    NO_ROOT u16 were_used;
    if ((were_used = 2 * were_used + !!page->used))
#pragma unroll
      for (u32 k = 0; k < 64; k += LANE_COUNT, cells += LANE_COUNT * size) marked |= (u64)lanes_where((Signed)(pick_words(marks, cells / 16 / 32) << ~cells / 16 % 32)) << k;
    SWEPT(*page) += count * size, run = { ~marked & ~0ul >> (64 - count), first, size };
    if (should_wipe(bin)) wipe_run(run);
  }
  end_search();
}

// Marking

constexpr u32 AHEAD = 4 * LANE_COUNT;
ON_LANES void fetch_heads(const u32* objects) {
#pragma unroll
  for (u32 n = 0; n < LANE_COUNT; n++) __builtin_prefetch(R_P(objects[n])), __builtin_prefetch(R_P(objects[n]) + 44);
}
// The first eight words of each object. A body starts at the second, or in an array at the fifth. A function has its info in the sixth, and a view its owner in the fifth.
ON_LANES void read_heads(const u32* objects, Lanes* words) {
  static_assert(offsetof(Sequence, length) == 4 && offsetof(Sequence, data_word) == 8 && offsetof(Sequence, extra) == 12 && offsetof(Rope, left) == 16 && offsetof(Rope, right) == 20);
  static_assert(offsetof(Body, shape) == 0 && offsetof(Body, proto) == 4 && offsetof(Body, slots) == 8 && offsetof(Body, room) == 12);
  transpose(words, [&](u32 n) { return R_P(objects[n]); }), transpose(words + 4, [&](u32 n) { return R_P(objects[n]) + 16; });
  fetch_heads(objects + AHEAD);
}
ON_LANES u32* append_inside(u32* out, const u32* at, const u32* end, Bounds bounds) {
  for (; at + LANE_COUNT < end; at += LANE_COUNT) out = append_lanes(out, *(Lanes*)at, lanes_where(bounds.have(*(Lanes*)at)));
  return append_lanes(out, *(Lanes*)at, lanes_where(bounds.have(*(Lanes*)at)) & first_lanes(end - at));
}
// Of edges that are all inside.
WITH_LANES u32* flush_inside(Marker& m, u32* end) {
  if (STRESSING) return m.flush(end);
  return m.mark_edges<16>(end), m.top = append_inside(m.top, m.edges, end, m), m.edges;
}
WITH_LANES u32* flush(Marker& m, u32* end) { return flush_inside(m, append_inside(m.edges, m.edges, end, m)); }

// The lists of a round. They come before the marker's own.
struct Round {
  // An object has two lists of values at most, and two cells that lead nowhere else.
  typedef u32 List[2 * Marker::ROUND + 4 * LANE_COUNT];
  List starts, counts, leaves, packed;
};
static_assert((5 * Marker::MAX_EDGES + 4 * Marker::ROUND) * sizeof(u32) + sizeof(Round) <= SEGMENT);
// Of the first four values of two lists. It reads those even if a list has fewer.
ON_LANES u32* add_eight(u32* out, u32 first, u32 second, Lanes counts, u32 lane, Bounds bounds) {
  constexpr Lanes lists = { 0, 0, 1, 1, 0, 0, 1, 1 };
  constexpr Signed positions = { 0, 1, 0, 1, 2, 3, 2, 3 };
  Lanes a = *(Lanes*)R_P(first), b = *(Lanes*)R_P(second), low = __builtin_shufflevector(a, b, 0, 2, 8, 10, 4, 6, 12, 14), high = __builtin_shufflevector(a, b, 1, 3, 9, 11, 5, 7, 13, 15);
  return append_lanes(out, low, lanes_where((positions < (Signed)pick_lanes(counts, lane + lists)) & (high == 0) & bounds.have(low)));
}
// Four values of each list at a time, until none has any left. One that would take many more turns, or have them to itself, is finished at once.
ON_LANES u32* add_lists(Marker& m, u32* out, Round& round, u64 length, Bounds bounds) {
  u32 *full = m.edges + Marker::MAX_EDGES, *starts = round.starts, *counts = round.counts;
  for (u64 left; length; length = left) {
    *(Lanes*)(starts + length) = Lanes {} + (u32)P_R(EMPTY), *(Lanes*)(counts + length) = Lanes {};
    for (u64 n = left = 0; n < length; n += LANE_COUNT) {
      Lanes start = *(Lanes*)(starts + n), count = *(Lanes*)(counts + n);
#pragma unroll
      for (u32 k = 0; k < LANE_COUNT; k++) __builtin_prefetch(R_P(starts[n + k + 2 * LANE_COUNT]) + 24);
#pragma unroll
      for (u32 k = 0; k < LANE_COUNT; k += 2) out = add_eight(out, starts[n + k], starts[n + k + 1], count, k, bounds);
      if (UNLIKELY(out >= full)) out = flush_inside(m, out);
      u32 have_more = lanes_where((Signed)count > 4), are_long = length <= LANE_COUNT / 2 ? have_more : lanes_where((Signed)count > 32);
      for (have_more ^= are_long; UNLIKELY(are_long); are_long &= are_long - 1)
        for (i64 k = n + __builtin_ctz(are_long), at = starts[k] + 32, rest = counts[k] - 4; rest > 0; at += 64, rest -= 8)
          if (out = add_eight(out, at, rest > 4 ? at + 32 : at, (u32)rest - 4 * LANE_NUMBERS, 0, bounds); UNLIKELY(out >= full)) out = flush_inside(m, out);
      append_lanes(starts + left, start + 32, have_more), append_lanes(counts + left, count - 4, have_more), left += std::popcount(have_more);
    }
  }
  return out;
}
// Marks what the usual objects of a round hold. They lie above the marker's top. Returns how many others it has put into the batch.
WITH_LANES u64 drain_round(Marker& m, u32* batch, u64 length) {
  const Bounds bounds(m);
  const u32 idle_limit = m.idle_limit, weak_shape = parts.weak_table_shape, deferred = m.defers_owners ? VIEW : 0;
  Round& round = ((Round*)(m.edges - 4 * Marker::ROUND))[-1];
  u32 *out = m.edges, *others = batch, *leaves = round.leaves, *packed = round.packed, *end = m.top + length;
  u64 lists = 0, all_values = 0;
  auto add = [&](u32*& to, Lanes cells, Signed wanted) LANES_LAMBDA { to = append_lanes(to, cells, lanes_where(wanted & bounds.have(cells))); };
  // The length of a list is in the second word of something else, which takes its place for now.
  static_assert(offsetof(Shape, count) == 4 && offsetof(FunctionInfo, captures) == 4 && offsetof(Sequence, length) == 4);
  auto add_list = [&](Lanes start, Lanes holder, Signed wanted) LANES_LAMBDA {
    u32 set = lanes_where(wanted);
    append_lanes(round.starts + lists, start, set), append_lanes(round.counts + lists, holder, set), lists += std::popcount(set);
  };
  *(Lanes*)end = Lanes {} + (u32)P_R(EMPTY);
  const u32* first = (u32*)R_P(*m.top);
  u32 differ = 0;
  for (u32* at = m.top + LANE_COUNT; at < std::min(m.top + AHEAD, end); at += LANE_COUNT) fetch_heads(at);
  for (u32* at = m.top; at < end; at += LANE_COUNT) {
    Lanes w[8];
    read_heads(at, w);
    Lanes objects = *(Lanes*)at, tag = w[0] & 0xffff, count = w[1], data = w[2], extra = w[3];
    differ |= ~lanes_where((w[0] == first[0]) & (w[1] == first[1])) & first_lanes(end - at);
    Signed is_object = tag == (u32)OBJECT_TAG, is_cell = tag == (u32)CELL_TAG, is_string = (tag == (u32)STRING_TAG) & ((extra & deferred) == 0), is_function = (tag == (u32)FUNCTION_TAG) & (w[3] - 1 >= idle_limit);
    Signed is_array = (tag == (u32)ARRAY_TAG) & (count <= (u32)Marker::MAX_SHORT) & ((extra & (u32)SHIFTED) == 0) & (w[4] != weak_shape);
    Signed is_plain = is_object & ((w[0] & IS_BODILESS) == 0), is_view = is_string & ((extra & (u32)VIEW) != 0), is_rope = is_view & (data == 0);
    Lanes room = is_array ? w[7] : w[4], proto = is_array ? w[5] : w[2], storage = is_array ? data : w[3];
    add(out, proto, is_plain | is_function | is_array);
    add(leaves, is_string ? w[4] : storage, (is_plain & ((room & 1) != 0)) | (is_array & ((extra & (u32)OWNS_DATA) != 0)) | (is_view & ~is_rope));
    add_list(is_function ? objects + 24 : is_cell ? objects + 8 : storage, is_plain ? w[1] : is_function ? w[5] : objects, (is_plain & (room != 0)) | (is_array & (count != 0)) | is_function | is_cell);
    packed = append_lanes(packed, objects, lanes_where(is_object & ((w[0] & FIELD_BITS) != 0)));
    Signed has_slots_too = (is_array | is_function) & (room != 0), is_other = ~(is_object | is_cell | is_string | is_function | is_array);
    if (!lanes_where(has_slots_too | is_rope | is_other)) continue;
    Lanes slots = is_array ? w[6] : w[3];
    add(leaves, slots, has_slots_too & ((room & 1) != 0)), add_list(slots, is_array ? w[4] : w[1], has_slots_too);
    add(out, w[4], is_rope), add(out, w[5], is_rope), others = append_lanes(others, objects, lanes_where(is_other));
  }
  for (u64 n = 0; UNLIKELY(sleeping_pages) && n < lists; n++) if (is_cell_asleep(round.starts[n])) round.starts[n] = round.counts[n] = (u32)P_R(EMPTY);
#pragma clang loop vectorize(disable) unroll_count(4)
  for (u32& count : std::span(round.counts, lists)) all_values += count = UNTYPED(u32, R_P(count) + 4);
#pragma nounroll
  for (u64* bits = live_bits; u64 p : std::span(round.leaves, leaves)) bits[p / 16 / 64] |= 1ul << p / 16 % 64;
  for (u32* full = m.edges + Marker::MAX_EDGES; u32 o : std::span(round.packed, packed)) {
    FieldRange d = range_of_fields(R_P(o));
    u64 start = o + d.start, values = d.values;
    round.starts[lists] = start, round.counts[lists] = values, lists += !!values, all_values += values;
    i32 left = d.halves;
    auto* at = (const i32*)(start + 8 * values);
    do {
      // The next page may be asleep.
      auto halves = (Lanes)_mm256_maskload_epi32(at, (__m256i)((Signed)LANE_NUMBERS < left));
      out = append_lanes(out, halves, lanes_where(bounds.have(halves))), at += LANE_COUNT;
    } while (UNLIKELY((left -= LANE_COUNT) > 0));
    if (UNLIKELY(out >= full)) out = flush_inside(m, out);
  }
  flush_inside(m, add_lists(m, out, round, lists, bounds));
  // Branches are faster if all objects are alike, or if many are left to them anyway. They also read long objects in one pass, which suits the memory better.
  // The more often that happens, the more objects they get before the next try. Such rounds may take turns with those of their small children.
  if (differ && others < batch + length / 3 && all_values <= 10 * length) m.losses -= !!m.losses;
  else m.losses = std::min(m.losses + 4, 128u), m.until_lanes = m.losses / 4 * length - 1;
  return m.work += 4 * all_values, objects_in_lanes += length - (others - batch), others - batch;
}

// Roots

// Lists the offsets of those of so many words that are inside. The pattern has a bit for each of four words that counts.
// It reads nothing behind them, but the last eight words even if there are fewer.
WITH_LANES u32* find_words(Marker& m, u32* out, P at, u64 count, u32 pattern) {
  const Bounds bounds(m);
  Lanes offsets = 4 * LANE_NUMBERS;
  for (pattern *= 0x11; count > 4 * LANE_COUNT; count -= 4 * LANE_COUNT, at += 16 * LANE_COUNT, offsets += 16 * LANE_COUNT) {
    Signed hits[4];
    for (u32 n = 0; n < 4; n++) hits[n] = bounds.have(((Lanes*)at)[n]);
    if (lanes_where(hits[0] | hits[1] | hits[2] | hits[3]) & pattern) for (u32 n = 0; n < 4; n++) out = append_lanes(out, offsets + 4 * LANE_COUNT * n, lanes_where(hits[n]) & pattern);
  }
  for (; count > LANE_COUNT; count -= LANE_COUNT, at += 4 * LANE_COUNT, offsets += 4 * LANE_COUNT) out = append_lanes(out, offsets, lanes_where(bounds.have(*(Lanes*)at)) & pattern);
  return append_lanes(out, offsets, lanes_where(bounds.have(((Lanes*)(at + 4 * count))[-1])) >> (LANE_COUNT - count) & pattern);
}
// The marked cells of a page that a written granule may be part of. It writes up to three more.
ON_LANES u32* find_written_cells(u32* out, u64 n, const PageBits* written) {
  u32 size = state.pages[n].size, reach = (size - 1) / 16 + (size % 16 == 12);
  PageBits near = *written;
  auto spread = [&](u32 most) LANES_LAMBDA {
    u64 step = std::min(reach, most);
    reach -= step, near |= near >> step | __builtin_shufflevector(near, PageBits {}, 1, 2, 3, 4, 5, 6, 7, 8) << 1 << (63 - step);
  };
  for (spread(1), spread(2), spread(4); UNLIKELY(reach);) spread(8);
  PageBits hits = near & BITS_OF_PAGE(live_bits, n);
  typedef B Bits __attribute__((ext_vector_type(Marker::CARD_WORDS)));
  for (u64 words = __builtin_bit_cast(u8, __builtin_convertvector(hits != 0, Bits)), inverse = UINT32_MAX / size + 1ul; words; words &= words - 1) {
    u64 k = __builtin_ctzl(words), bits = hits[k];
    u32* at = std::exchange(out, out + std::popcount(bits));
    do
#pragma unroll
      for (u32 more = 4; more--; bits &= bits - 1) *at++ = n * PAGE + ((16 * (64 * k + std::countr_zero(bits)) + 15) * inverse >> 32) * size;
    while (at < out);
  }
  return out;
}
ON_LANES void scan_written_cells(Marker& m, u64 n, const PageBits* written) {
  u32* end = find_written_cells(m.top, n, written);
  if (has_objects(state.pages[n])) return (void)(m.top = end);
  auto clean_cards = [&](u32 half) LANES_LAMBDA -> u64 { return (u32)_mm256_movemask_epi8(_mm256_cmpeq_epi8((__m256i)((Lanes*)written)[half], __m256i {})); };
  u64 cards = ~(clean_cards(0) | clean_cards(1) << 32);
  for (u32 size = state.pages[n].size; u32 cell : std::span(m.top, end)) {
    if (size <= CARD) { m.scan_later(cell, cell + size); continue; }
    for (u64 left = cards & (~0ul << cell % PAGE / CARD) & ((2ul << (cell + size - 1) % PAGE / CARD) - 1), rest; left; left = rest) {
      rest = left & (left + (left & -left));
      u32 from = n * PAGE + std::countr_zero(left) * CARD, count = std::popcount(left ^ rest);
      m.work += 32 * count, m.scan_later(std::max(cell, from), std::min<u64>(cell + size, from + count * CARD));
    }
  }
}
WITH_LANES void scan_pages(Marker& m, std::span<u32> pages) {
  for (PageBits written; u64 n : pages) if (m.take_cards(n, &written)) state.pages[n].size ? scan_written_cells(m, n, &written) : m.scan_page(n, &written);
}
// Moves the objects that surely have little storage and are not pinned to the marker's stack. The others go to its edges.
WITH_LANES u32* pass_small_objects(Marker& m, const u32* at, const u32* end) {
  u32 *out = m.top, *others = m.edges;
  for (; at < end; at += LANE_COUNT) {
    Lanes objects = *(Lanes*)at, w[8];
    read_heads(at, w);
    Lanes tag = w[0] & 0xffff;
    Signed is_object = tag == (u32)OBJECT_TAG, has_few_slots = (is_object | (tag == (u32)FUNCTION_TAG)) & (w[4] <= 128);
    Signed is_short_array = (tag == (u32)ARRAY_TAG) & (w[1] <= (u32)Marker::MAX_RESCANNED) & (w[7] <= 128);
    u32 all = first_lanes(end - at), pinned = 0;
    // A gather is very slow on some processors.
#pragma unroll
    for (u32 n = LANE_COUNT; n--;) pinned = 2 * pinned + m.may_be_pinned[at[n] / 16 % 4096], ({ asm("" : "+r"(pinned)); });
    u32 small = lanes_where(has_few_slots | (is_object & ((w[0] & IS_BODILESS) != 0)) | is_short_array | (tag == (u32)CELL_TAG)) & ~pinned;
    out = append_lanes(out, objects, all & small), others = append_lanes(others, objects, all & ~small);
  }
  return m.top = out, others;
}

// Pages

// The first of eight pages that are all in the tables, and which of those are in this range.
ON_LANES std::pair<u32, u32> next_pages(u64 from, u64 to) {
  u64 first = std::min(from, PAGE_LIMIT - LANE_COUNT);
  return { first, first_lanes(to - first) & ~0u << (from - first) };
}
WITH_LANES u32* find_written_pages(u32* out, u64 from, u64 to, u8 ages) {
  for (u64 least = first_own() / PAGE; from < to; from += LANE_COUNT) {
    auto [first, wanted] = next_pages(from, to);
    if (first >= least && are_unused(first)) continue;
    // Packing halves the lanes that a page has, and leaves one of them set if any was.
    auto* cards = (Lanes*)&BITS_OF_PAGE(CARDS, first);
    auto two = [&](u32 n) LANES_LAMBDA { return _mm256_packs_epi32((__m256i)(cards[2 * n] | cards[2 * n + 1]), (__m256i)(cards[2 * n + 2] | cards[2 * n + 3])); };
    __m256i a = _mm256_packs_epi32(two(0), two(2)), b = _mm256_packs_epi32(two(4), two(6));
    Lanes written = (Lanes)(_mm256_blend_epi32(a, b, 0xf0) | _mm256_permute2x128_si256(a, b, 0x21)) | (read_bytes(card_ages + first) & ages);
    out = append_lanes(out, first + LANE_NUMBERS, lanes_where(written != 0) & wanted);
  }
  return out;
}
// Those of spans are not among the used ones.
struct Pages { Lanes numbers, size, swept, used, head; u32 are_used, are_spans, have_young; };
ON_LANES Pages read_pages(u64 from, u64 to) {
  static_assert(sizeof(Page) == 16 && offsetof(Page, bin) == 0 && offsetof(Page, size) == 2 && offsetof(Page, free) == 4 && offsetof(Page, used) == 6 && offsetof(Page, head) == 8);
  auto [first, wanted] = next_pages(from, to);
  Lanes w[4];
  transpose(w, [pages = state.pages + first](u32 n) { return pages + n; });
  Page young { .has_young = true };
  u32 are_used = lanes_where(read_bytes(page_state + first) == (u32)USED), have_young = lanes_where((w[0] & UNTYPED(u32, &young)) != 0);
  u32 are_spans = lanes_where((w[0] & 0xff) == (u32)SPAN_BIN);
  return { first + LANE_NUMBERS, w[0] >> 16, w[1] & 0xffff, w[1] >> 16, w[2], are_used & wanted & ~are_spans, are_used & wanted & are_spans, have_young & wanted };
}
ON_LANES B has_used_pages(u64 from, u64 to) { return !are_unused(next_pages(from, to).first); }
// The marker's stack is empty before and after marking.
WITH_LANES void review_survivors(B again) {
  for (u64 n = first_own() / PAGE, top = page_top; n < top;) {
    u32 *pages = mark_stack, *end = pages;
    for (Pages p; n < top && end < pages + PAGES_AT_ONCE; n += LANE_COUNT) if (has_used_pages(n, top)) p = read_pages(n, top), end = append_lanes(end, p.numbers, p.have_young);
    for (u64 young : std::span(pages, end)) review_page(young, again);
  }
}
ON_LANES Usage age_survivors(u64 n, u32 reason) {
  PageBits live = BITS_OF_PAGE(live_bits, n), a = BITS_OF_PAGE(older_bits, n), b = BITS_OF_PAGE(ripe_bits, n), newcomers = live & ~(a | b);
  reason & AMID_EPOCH ? (a = live & (a | ~b), b &= live) : (a = live & b, b = live);
  BITS_OF_PAGE(older_bits, n) = a, BITS_OF_PAGE(ripe_bits, n) = b;
  i64 counts = __builtin_reduce_add(__builtin_elementwise_popcount(live) | __builtin_elementwise_popcount(newcomers) << 16 | __builtin_elementwise_popcount(a ^ b) << 32);
  return state.pages[n].has_young = counts >> 32, Usage { .live = (u16)counts, .newcomers = (u16)(counts >> 16), .young = counts >> 32 };
}
WITH_LANES void sweep_pages(Marker& m, Usage& all, Usage& of_spans) {
  Usage usage {};
  u32 *pages = mark_stack, *others = pages + PAGES_AT_ONCE + LANE_COUNT, *spans = others + PAGES_AT_ONCE + LANE_COUNT, reason = m.reason, always = m.is_young() ? 0 : ~0u;
  for (u64 least = first_own() / PAGE, to = page_top, last_span = to, from; to > least; to = from) {
    from = std::max(to - PAGES_AT_ONCE, least);
    u32 *changed = pages, *heads = others, *in_spans = spans;
    u64 end = from;
    for (u64 n = from; n < to; n += LANE_COUNT) {
      if (!has_used_pages(n, to)) continue;
      Pages p = read_pages(n, to);
      end = std::min(n + LANE_COUNT, to);
      changed = append_lanes(changed, p.numbers, p.are_used & lanes_where(p.size != 0) & (lanes_where(p.swept != 0) | p.have_young | always));
      heads = append_lanes(heads, p.numbers, p.are_used & lanes_where((p.size == 0) & (p.head == p.numbers)));
      medium_pages += std::popcount(p.are_used & lanes_where((p.size >= (u32)MIN_MEDIUM) & (p.used != 0)));
      if (UNLIKELY(p.are_spans)) in_spans = append_lanes(in_spans, p.numbers, p.are_spans);
    }
    // The lowest may begin in front of these pages.
    while (in_spans-- > spans) if (*in_spans < last_span) last_span = sweep_span(m, *in_spans, of_spans);
    *(Lanes*)changed = Lanes {} + (u32)from;
    for (u32* at = pages; at < changed; at++) {
      for (u64* bits : { live_bits, older_bits, ripe_bits }) __builtin_prefetch(&BITS_OF_PAGE(bits, at[LANE_COUNT]));
      Page& page = state.pages[*at];
      Usage cells = age_survivors(*at, reason);
      SWEPT(page) = 0, page.used = cells.live, usage.newcomers += cells.newcomers * page.size, usage.young += cells.young * page.size;
    }
    for (u64 n : std::span(others, heads)) sweep_large_cell(n, reason, usage);
    u32 *with_holes = pages, *empty = others;
    Lanes live {};
    for (u64 n = from; n < end; n += LANE_COUNT) {
      if (!has_used_pages(n, to)) continue;
      Pages p = read_pages(n, to);
      u32 small = p.are_used & lanes_where(p.size != 0), kept = small & lanes_where(p.used != 0);
      Lanes bytes = p.used * p.size;
      live += bytes & (Lanes)((kept & 1 << LANE_NUMBERS) != 0), usage.used += std::popcount(kept) * PAGE;
      with_holes = append_lanes(with_holes, p.numbers, kept & lanes_where(bytes + __builtin_elementwise_max(p.size, Lanes {} + LEAST_HOLES) <= (u32)PAGE));
      for (u32 left = kept; left; left &= left - 1) pages_in_bin[state.pages[p.numbers[0] + std::countr_zero(left)].bin]++;
      empty = append_lanes(empty, p.numbers, small ^ kept);
    }
    usage.live += __builtin_reduce_add(live);
    for (u64 n : std::span(others, empty)) free_pages(n, 1);
    while (with_holes-- > pages) state.pages[*with_holes].next = std::exchange(partial[state.pages[*with_holes].bin], *with_holes);
  }
  all = usage;
}
}
