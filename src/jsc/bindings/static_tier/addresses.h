// clang-format off
// Under a limit, this heap and malloc take from the same addresses. What one has free or dead is of no use to the other until it has been unmapped,
// and a dead string of the engine may be all that keeps a cell. So neither gives up before the other has made way. See lean.h and growth.h.
//
// - Before this heap refuses, it has the engine collected, and malloc unmaps what is free.
// - Before malloc fails, this heap is collected, and vacates what is free.
// - The engine cannot collect in malloc. So it does before its turn, once much of the room is gone.

// What either could have without a collection.
RARE i64 room_under_limit(void) { return look_at_limits(), growth.left + vacate(UNLIMITED, true) + mi_unmap_free_groups(true); }
// Whether so many bytes would leave too little.
RARE B would_exhaust_limit(u64 bytes) {
  if (STRESSING && stress.seed) return !stress.below(4);
  return look_unless_recent(1_ms), growth.left < 4 * (bytes + LEAST_LEFT) && room_under_limit() < (i64)bytes + LEAST_LEFT;
}
// A collection ends the program if it finds no memory for itself, so none of these starts with less.
// The engine's stack takes all the elements of an array at once, and there are the lists of joint.h.
static i64 needed_to_collect_both(void) {
  return needed_to_collect() + BRIDGE.realm->vm().heap.objectSpace().capacity() / 4 + 64 * BRIDGE.wrappers.size() + 32 * BRIDGE.hosts.size() + (3 << 20);
}
// Takes a collection that returns whether it has helped. A program may go on asking for too much, so those in vain only get a tenth of the time.
static B unless_in_vain(auto collection) {
  NO_ROOT MonotonicTime paid_at;
  auto start = MonotonicTime::now();
  if (start < paid_at) return false;
  return collection() || (paid_at = std::max(paid_at, start - 1_s) + (MonotonicTime::now() - start) * 10, false);
}

// For this heap, once a collection of its own has not helped.
RARE B gets_pages_from_malloc(u64 bytes) {
  auto fits = [&] { return unmap_free_groups(), look_at_limits(), !lacks_pages_for(bytes); };
  if (!lean.is_on || is_in_malloc) return false;
  if (fits()) return true;
  if (!is_connected() || has_finished) return false;
  // As with "collect", not on the engine's stack. That is amid a message, whose cells may have no roots yet. See "program_has_room".
  B may_collect = (u64)__builtin_frame_address(0) < HEAP && room_under_limit() > needed_to_collect_both();
  if (may_collect && unless_in_vain([&] { return makes_room_beside_heap(0), collect_both(), fits(); })) return true;
  // It may go as far as small cells would, look by look. Otherwise it could not get back what it has vacated for malloc.
  return !is_beyond_limit(bytes + ROOM_FOR_ERROR, needed_to_collect() + LEAST_LEFT + bytes / 16) && fits_if_needed(bytes);
}

// Called by malloc, on any thread, for as long as it fails and this returns true.
RARE bool make_way_for_malloc(size_t bytes, u32 attempt) {
  SetForScope error(errno, errno);
  if (!attempt) return mi_unmap_free_groups(false), true;
  // The runtime itself may call malloc amid a change of the pages.
  if (attempt > 2 || bytes >> 40 || !pthread_equal(pthread_self(), Natives::Memory::threadOfProgram) || !waiting_frame || is_in_malloc || is_collecting || has_finished) return false;
  SetForScope is_inside(is_in_malloc, true);
  // If it is going to fail anyway, the pages are better left to the program, which may catch that.
  auto vacates = [&] {
    InHeap in_heap;
    return room_under_limit() > (i64)bytes && (makes_room_beside_heap(bytes), true);
  };
  if (attempt == 1) return vacates(), true;
  return !HAS_WASM && room_under_limit() > needed_to_collect() + (1 << 20) && unless_in_vain([&] { return collect_for_foreign_code(), vacates(); });
}
RARE void start_making_way(void) {
  static constexpr bool (*helper)(size_t, u32) = make_way_for_malloc;
  if (program.prebuilt != PREBUILDS) Natives::Memory::mi_set_on_failure(&helper);
}

// The most room since the engine was last collected for this, and since both heaps were in full.
NO_ROOT i64 most_room, most_room_since_full;
static i64 note_room_under_limit(void) {
  i64 room = room_under_limit();
  return most_room = i64_max(most_room, room), most_room_since_full = i64_max(most_room_since_full, room), room;
}
// After this heap has mapped pages. Small cells cannot be refused, and may take the rest before the engine's next turn.
RARE void review_room_of_heap(void) {
  if (3 * (i64)growth.left >= most_room_since_full || !is_connected() || has_finished || is_collecting) return;
  if (i64 room = note_room_under_limit(); 3 * room < most_room_since_full && room > needed_to_collect_both()) most_room = most_room_since_full = room, begin_pressure(0, true);
}
// The copy of a long string that is alive stays, or to make it again would lead to the next collection.
RARE void collect_for_room(u32 extent) {
  for (auto& entry : BRIDGE.long_strings) if (entry.string && entry.text.impl()->isExternal()) forget_long(entry);
  makes_room_beside_heap(0);
  BRIDGE.keeps_long_strings = true, collect_jointly(extent | SWEEPING, AMID_OBJECT), BRIDGE.keeps_long_strings = false;
  for (auto& entry : BRIDGE.long_strings) if (!entry.string && !entry.is_used_by_engine()) forget_long(entry);
}
// The next review comes once this heap uses more pages, the engine has allocated more bytes, or a message takes more.
NO_ROOT u64 pages_of_next_review, bytes_of_next_review, message_of_next_review;
// Takes the bytes that the message is about to take.
RARE void review_room_of_engine(u64 coming) {
  constexpr u32 FULL = OLD_IN_PROGRAM | OLD_IN_ENGINE;
  i64 room = note_room_under_limit(), gone = most_room - room, needed = needed_to_collect_both(), wanted = needed + coming;
  auto gain_of = [&](u32 extent) {
    collect_for_room(extent);
    if (most_room = 0; extent == FULL) most_room_since_full = 0;
    i64 before = std::exchange(room, note_room_under_limit());
    return room - before;
  };
  if (2 * gone > room - wanted && gone > i64_max(room / 8, 1 << 20) && room > needed) {
    // After a third, old cells are only marked where the growth has paid for it. If that leaves two thirds gone, all of them are.
    gain_of((4 * marking_work() < gone) * OLD_IN_PROGRAM | (4 * (work_of_both() - marking_work()) < gone) * OLD_IN_ENGINE);
    if (gone = most_room_since_full - room; gone > i64_max(2 * (room - wanted), room / 8)) unless_in_vain([&] { return gain_of(FULL) > gone / 8; });
  }
  u64 step = i64_max(room / 32, 128 << 10);
  pages_of_next_review = state.used_pages + step / PAGE, bytes_of_next_review = BRIDGE.realm->vm().heap.totalBytesAllocated() + step, message_of_next_review = coming + step;
}
OUTLINE void make_room_for_message(void) {
  if (!BRIDGE.realm) return make_room_for_engine();
  if (has_finished) return;
  u64 coming = 0;
  for (u64 n = BRIDGE.start; n < BRIDGE.outgoing.size(); n++) {
    P s = BRIDGE.outgoing[n].pointer;
    if ((u64)s < HEAP || TAG(s) != STRING_TAG || LIKELY(LEN(s) < 1 << 18)) continue;
    // Nothing collects for it once the message is being read.
    if (is_sum(s) && lacks_pages_for(size_when_flat(s)) && !flattens_in_place(s)) finds_room(size_when_flat(s));
    coming += size_when_flat(s) << is_sum(s);
  }
  if (STRESSING && stress.seed && !stress.below(16 + BRIDGE.turns / 64)) collect_for_room(stress.below(2) * OLD_IN_PROGRAM | stress.below(2) * OLD_IN_ENGINE), unmap_free_groups();
  if (state.used_pages > pages_of_next_review || BRIDGE.realm->vm().heap.totalBytesAllocated() > bytes_of_next_review || coming > message_of_next_review) review_room_of_engine(coming);
}
