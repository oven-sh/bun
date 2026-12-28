// clang-format off
// A list or a text that grows gets two to four times the room. That is the fastest, but if it is then kept, so is the room that it has not used.
// Nothing can take that back, since code may have the address of the elements. So where the heap is much of the memory, a sample tells at which sizes
// the kept ones have ended. Those are "stops": the next ones grow to such a size first, and only then beyond it. Any set of stops is correct.
//
// The same review turns on what else saves room at some cost in time: see "saves_room" and "fits_lists".

struct StopSurvey {
  static constexpr u64 PAGES = 256;
  // For each bin, the bytes that a stop would save in the sample.
  struct Savings {
    u64& stops;
    u32 bytes[BINS] {};
    void add(u64 needed, u64 taken) {
      if (needed > std::min(taken, MAX_SMALL) || !needed) return;
      // Short lists are copied by whole chunks.
      u32 bin = bin_of((needed + 15) & -16), size = bin_size(bin);
      // What has ended at a stop would have taken up to twice as much.
      bytes[bin] += stops >> bin & 1 ? size / 2 : std::clamp<u64>(taken, size, 4 * size) - size;
    }
    // A bin that is in use takes a page.
    ~Savings() { stops = 0; for (u32 bin = 0; bin < BINS; bin++) stops |= u64(bytes[bin] > PAGE) << bin; }
  } lists { list_stops }, texts { text_stops };

  // It follows no reference, so a cell may be unfinished, or have numbers that only look like a text.
  UNSANITIZED void read_page(u64 n) {
    const Page& page = state.pages[n];
    if (page.size < sizeof(Sequence) || is_span(page) || page.bin >= 2 * BINS) return;
    for (Address cell = n * PAGE; cell < n * PAGE + page.carved; cell += page.size) {
      P o = R_P(cell);
      if (!has_bit(live_bits, cell)) continue;
      if (!has_objects(page)) {
        if (TAG(o) == STRING_TAG && !is_rope(o) && DATA(o) == o + 16) texts.add(size_of_buffer(LEN(o), IS_WIDE(o)), page.size);
      } else if (TAG(o) >= OBJECT_TAG && is_indexed(o) && !is_typed(o) && !(HAS_PARTS && is_hashed_table(o)) && (EXTRA(o) & 3) == OWNS_DATA) {
        u64 size = is_dynamic(o) ? 8 : OUTLINE_OF(o).element_size;
        lists.add(LEN(o) * size, (EXTRA(o) >> 2) * size);
      }
    }
  }
};

RARE void survey_stops(void) {
  StopSurvey survey;
  // Steps of the golden ratio fall in with no pattern of the pages.
  u64 first = first_own() / PAGE, count = page_top - first;
  for (u32 step = 0; step < std::min(count, StopSurvey::PAGES); step++)
    if (u64 n = first + (step * 0x9e3779b9u * count >> 32); page_state[n] == USED) survey.read_page(n);
}
// At the end of a collection.
static void review_stops(i64 live) {
  if (STRESSING && stress.seed && !is_prebuilding && collections % 2) {
    for (u64* stops : { &list_stops, &text_stops })
      for (u32 n = *stops = 0; n < 8; n++) *stops |= 1ul << bin_of(16 + 16 * stress.below(4 << n));
    return;
  }
  // Either the heap has grown, or allocation has paid many times for reading the sample.
  NO_ROOT i64 grown_at, paid_at;
  if (saves_room) grown_at = i64_min(grown_at, live + live / 8);
  if (live <= grown_at && state.allocated < paid_at && !STRESSING) return;
  grown_at = live + live / 8, paid_at = state.allocated + 64 * StopSurvey::PAGES * PAGE;
  // What is loaded before the first look keeps all of its room, and that may be much of a small limit.
  if (live > FIRST_CHECK / 8 && !is_prebuilding) shorten_first_credit();
  (saves_room = is_much_of_memory<false>(live)) ? survey_stops() : void(list_stops = text_stops = 0);
  fits_lists = saves_room && program.realm && (fits_lists || list_stops || STRESSING);
}
