// clang-format off
// Most collections take the objects of the image and of the build for alive, and so all that has been stored in them. To find the dead ones takes time
// and makes all of them resident, so it waits until the heap has grown a lot. See "complete_at" and mortal.h. But room may run out before that.
//
// So they are suspected, which makes the next collection look for them, however small the heap is:
// - Whenever much of the last room has gone, for what cannot be refused. That is "suspects_build" and "suspects_build_while_it_fits" for memory,
//   and "review_addresses" and "review_room_of_engine" for the other limits.
// - Before something large is refused. See "is_room_behind_build".
//
// All of those go through "suspect_build", which bounds the cost if none is dead:
// - There has to be memory for all of the build. It is read in any order, so otherwise each object could wait for the disk.
// - While the heaps get no larger than they have been, it has a tenth of the time, unless the program would end without it.

NO_ROOT struct {
  // The most that both heaps have had at a suspicion, since a dead object was last found.
  i64 most_bytes;
  B is_repeated;
  // The last two are when those in vain have had a tenth of the time, and the latest of them a hundredth.
  MonotonicTime began_at, paid_at, amply_paid_at;
} suspicion;

static B may_suspect_build(void) { return (program.piece_count || program.heap_size) && !is_prebuilding && !has_finished; }
static i64 size_of_build(void) { return program.heap_size + (program.piece_count ? (i64)program.data_size : 0); }
static i64 size_of_heaps(void) { return pages_in_use() * PAGE + (is_connected() ? engine_size() : 0); }
RARE B has_memory_for_build(void) {
  // Under stress, a run has to be the same on any machine.
  if (STRESSING || feigns_pressure) return true;
  auto level = Natives::Memory::measure(size_of_build());
  // A limit that the process is far beyond is not enforced.
  return !level.reserve || level.room() >= size_of_build() || level.room() < -level.reserve;
}
// Returns whether it does. It does not collect.
RARE B suspect_build(B is_vital) {
  if (!may_suspect_build() || is_build_suspected) return is_build_suspected;
  if (std::exchange(has_found_dead_in_build, false) || STRESSING || feigns_pressure) suspicion = {};
  i64 bytes = size_of_heaps();
  suspicion.is_repeated = bytes < suspicion.most_bytes + (256 << 10), suspicion.began_at = MonotonicTime::now();
  if ((suspicion.is_repeated && !is_vital && suspicion.began_at < suspicion.paid_at) || !has_memory_for_build()) return false;
  if (!suspicion.is_repeated) suspicion.most_bytes = bytes;
  return is_build_suspected = true;
}
// Before that collection. The memory may be gone by then.
RARE void begin_suspicion(void) { if ((is_build_suspected = has_memory_for_build())) complete_at = -1, suspicion.began_at = MonotonicTime::now(); }
RARE void end_suspicion(void) {
  auto now = MonotonicTime::now();
  Seconds took = now - suspicion.began_at;
  // A program may well be refused a few times before it drops something.
  if (suspicion.is_repeated) suspicion.paid_at = std::min(std::max(suspicion.paid_at, now - 1_s - took * 40), now) + took * 10;
  suspicion.amply_paid_at = now + took * 100, is_build_suspected = false;
}
// For "check_memory". By the time that memory is short, there is none for a large build.
RARE B suspects_build_while_it_fits(MemoryLevel level, i64 coming) {
  // The least since the last time.
  NO_ROOT i64 least;
  i64 size = size_of_build(), left = level.left - coming;
  least = i64_min(least, level.own);
  if (level.left < size || 2 * left > 3 * size || left + level.own < 0 || level.own + coming < least + size / 4) return false;
  if (collection_stage == AMID_COLLECTION || (!has_found_dead_in_build && MonotonicTime::now() < suspicion.amply_paid_at)) return false;
  return suspect_build() && (least = level.own + coming, true);
}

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
  // Neither says so again, so one that has to wait stays due.
  NO_ROOT B is_due;
  if (!may_suspect_build()) return;
  is_due |= end_of_heap.is_closer(room_in_heap(), marked_inside()) || is_feigned(16, true);
  if ((UNLIKELY(lean.is_on) && approaches_limit()) || is_due) is_due = !suspect_build();
}

// Takes an attempt to find so many bytes, which collects fully and has just failed. Returns whether it succeeds with the build suspected.
RARE B is_room_behind_build(u64 bytes, B attempt(u64), B is_vital) {
  if (!may_suspect_build() || is_collecting || ((u64)__builtin_frame_address(0) >= HEAP && !is_in_malloc)) return false;
  // A peer can ask again and again for what would not fit in an empty heap either.
  if (bytes > (lean.is_on ? free_under_limit() : room_in_heap()) + (u64)size_of_heaps()) return false;
  SetForScope repeats(is_second_attempt, true);
  return suspect_build(is_vital) && attempt(bytes);
}
