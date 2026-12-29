// clang-format off
// Most collections take the objects of the image and of the build for alive, and so all that has been stored in them. To find the dead ones takes time
// and makes all of them resident, so it waits until the heap has grown a lot. See "complete_at" and mortal.h. But room may run out before that.
//
// So they are suspected, which makes the next collection look for them, whatever it costs:
// - Whenever much of the last room has gone, for what cannot be refused. That is "suspects_build" for memory,
//   and "review_addresses" and "review_room_of_engine" for the other limits.
// - Before something large is refused. See "is_room_behind_build".

static B may_suspect_build(void) { return (program.piece_count || program.heap_size) && !is_prebuilding && !has_finished; }
// Returns whether there is anything to suspect. It does not collect.
RARE B suspect_build(void) { return may_suspect_build() && (complete_at = -1, is_build_suspected = true); }

// As "LastResort", but in longer steps, since addresses end exactly where they seem to. The last time is when none are left.
struct Approach {
  i64 bar;
  B is_closer(i64 left, i64 reserve) {
    left = i64_max(left, 1), bar = i64_min(reserve, i64_max(bar ?: reserve, left / 4));
    return left < bar && (bar = i64_max(left / 4, 1), true);
  }
};
// The addresses that are not mapped yet, and those that are free for buffers and cells.
static i64 free_under_limit(void) {
  i64 inside = mapped_end() - vacant_bytes - first_own() - state.used_pages * PAGE;
  return growth.left + i64_max(inside, 0) + (outside ? outside->clean.bytes + outside->dirty_bytes() : 0);
}
RARE B approaches_limit(void) {
  NO_ROOT Approach limit;
  // The least since the last time.
  NO_ROOT i64 least_marked;
  look_unless_recent(10_ms);
  i64 marked = marked_bytes + marked_bulk, room = free_under_limit();
  // What the engine takes comes and goes, and is left to "review_room_of_engine".
  if (least_marked = i64_min(least_marked, marked); marked - least_marked < room / 16) return false;
  return limit.is_closer(room - needed_to_collect() - HUGE_PAGE, kept_bytes() + 2 * LEAST_LEFT) && (least_marked = marked, true);
}
// After each collection. It only makes the next one more thorough.
OUTLINE void review_addresses(void) {
  NO_ROOT Approach end_of_heap;
  if (!may_suspect_build()) return;
  B is_due = end_of_heap.is_closer(room_in_heap(), marked_inside()) || is_feigned(16, true);
  if ((UNLIKELY(lean.is_on) && approaches_limit()) || is_due) suspect_build();
}

// Takes an attempt to find so many bytes, which collects fully and has just failed. Returns whether it succeeds with the build suspected.
RARE B is_room_behind_build(u64 bytes, B attempt(u64)) {
  if (!may_suspect_build() || is_collecting || ((u64)__builtin_frame_address(0) >= HEAP && !is_in_malloc)) return false;
  // A peer can ask again and again for what would not fit in an empty heap either.
  if (bytes > (lean.is_on ? free_under_limit() : room_in_heap()) + pages_in_use() * PAGE + (is_connected() ? engine_size() : 0)) return false;
  auto again = [&] {
    SetForScope repeats(is_second_attempt, true);
    return suspect_build() && attempt(bytes);
  };
  return can_do_without ? unless_in_vain(again) : again();
}
