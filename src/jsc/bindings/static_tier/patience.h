// clang-format off
// A full collection of a large heap takes seconds, and there are many reasons to ask for one.
// Those that are unlikely to free anything wait.

NO_ROOT struct Patience {
  // If the last full one has freed next to nothing: when the program will have run for some times as long.
  MonotonicTime vain_until;
  // The same for the last one that could find old handles, and the least that has survived in the engine since.
  MonotonicTime settled_until;
  u64 engine_bytes;
  // The number of the last joint one that was full in both heaps.
  u64 whole_at;
} patience;
// About a tenth of a second.
INLINE B is_marking_long(void) { return UNLIKELY(full_work > 128 << 20) && !is_prebuilding && !has_finished; }
RARE B has_time_to_wait(void) {
  auto level = Natives::Memory::measure(0), heap = level_of_heap();
  return !is_pressed_hard && (!level.reserve || level.left > level.reserve / 4) && !lean.is_on && heap.left > heap.reserve;
}
INLINE u64 engine_survivors(void) { return is_connected() ? BRIDGE.realm->vm().heap.sizeAfterLastCollection() : 0; }
static i64 size_of_pairs(void);
// Whether this collection has freed the dead handles, and the others hold next to nothing.
// In parts, "settle" also finds the files and requests that were dropped, which a joint collection does not.
INLINE B has_settled_jointly(void) { return patience.whole_at == collections && !HAS_PARTS && size_of_pairs() < marked_bytes / 64; }
// Takes the bytes that a young one would have left, and the reason. That one frees little right after another says nothing about the next.
RARE void note_long_collection(i64 before, u32 reason, MonotonicTime start, B is_repeated) {
  auto now = MonotonicTime::now();
  if (!is_repeated || patience.vain_until) patience.vain_until = marked_bytes > before - before / 64 ? now + 4 * (now - start) : MonotonicTime();
  if (reason & FOR_OWNERS || has_settled_jointly()) patience.settled_until = now + 16 * (now - start), patience.engine_bytes = engine_survivors();
}
// Otherwise each other full collection would be followed by one for the handles.
RARE B may_settle_later(void) {
  if (!is_connected()) return false;
  patience.engine_bytes = std::min(patience.engine_bytes, engine_survivors());
  return MonotonicTime::now() < patience.settled_until && engine_survivors() < patience.engine_bytes + marked_bytes / 8;
}
// If memory is short. A joint collection follows that of "relieve_both".
RARE B may_relieve_later(void) {
  if (!is_marking_long()) return false;
  if (is_relieving_both && !is_pressed) return true;
  return MonotonicTime::now() < patience.vain_until && has_time_to_wait();
}
// A young collection first lists each old object that has been written to. This goes by a sample of the pages.
RARE B lacks_room_for_written(void) {
  u64 first = first_own() / PAGE, step = (page_top - first) / 128 | 1, bytes = 0;
  for (u64 n = first; n < page_top; n += step)
    if (Page& page = state.pages[n]; page_state[n] == USED && page.size && page.used && has_objects(page))
      bytes += 4 * step * page.used * (PAGE / CARD - std::count(card_of(n * PAGE), card_of(n * PAGE + PAGE), 0)) / (PAGE / CARD);
  return bytes > 16 << 20 && !has_memory_for(bytes);
}
// It works in the middle of a collection. A cell in a span counts as one of the largest.
RARE i64 most_marked_bytes(void) {
  i64 bytes = 0;
  for (u64 n = first_own() / PAGE; n < page_top; n++)
    if (Page& page = state.pages[n]; page_state[n] == USED) bytes += is_span(page) ? count_bits(live_bits, n) * 4 * PAGE : page.size ? count_bits(live_bits, n) * page.size : has_bit(live_bits, page.head * PAGE) * PAGE;
  return bytes;
}
