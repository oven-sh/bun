// clang-format off
// Dropping data takes no allocation, so nothing else may ever collect it, and a later call of the engine could not have its memory.
// Bun collects fully 10 seconds, 2 minutes and 10 minutes after its heap has last grown, and after many requests.
// So does a program whose heaps have much of the memory. But as that stops it, a scout first looks whether much of them is dead.

// The times are in milliseconds of the coarse clock.
NO_ROOT struct Lull {
  static constexpr i64 FIRST_WAIT = 11e3, LATER_WAITS[] = { 110e3, 480e3, 1800e3 }, MANY_TURNS = 1 << 14, CREDIT = 60e3;
  // Of the next look. Work puts off the first, but not the second. Both are 0 while the heaps are small.
  i64 soon, late, stage, turns;
  // Whether the first is still to come after this look.
  B is_busy;
  // Until then, many turns alone bring no collection for the sake of a registry.
  i64 targets_paid_at;
  // All this gets one percent of the time.
  i64 paid_at;
  f64 cost;
  // At the last turn.
  i64 size, allocated;
  // The bytes of this second, and the most of any since the last lull.
  i64 second, bytes, most;
} lull;
static i64 all_memory(void) { return known_level.own + known_level.others + known_level.left; }
// Returns about how many bytes both heaps have handed out since the last call.
static i64 take_new_bytes(void) {
  i64 size = (pages_in_use() + dirty_pages) * PAGE + (is_connected() ? engine_size() : 0), allocated = earlier_allocated + allowance - until_collection;
  return std::max<i64>({ size - std::exchange(lull.size, size), allocated - std::exchange(lull.allocated, allocated), 0 });
}
OUTLINE i64 until_look(void) {
  i64 more = take_new_bytes();
  if (lull.size < all_memory() / 8) return lull.soon = lull.late = lull.most = 0, NO_LULL;
  i64 now = Natives::Loop::coarseTime();
  if (std::exchange(lull.second, now >> 10) != now >> 10) lull.bytes = 0;
  lull.most = i64_max(lull.most, lull.bytes += more);
  if (!lull.late || (more && lull.bytes > i64_max(lull.most / 4, 1 << 20))) lull.soon = now + Lull::FIRST_WAIT;
  if (!lull.late) lull.late = lull.soon + Lull::LATER_WAITS[lull.stage = 0], lull.paid_at = i64_max(lull.paid_at, lull.soon);
  if (++lull.turns >= Lull::MANY_TURNS) lull.late = now, lull.stage = -1;
  i64 wait = i64_min(i64_max(lull.soon, lull.paid_at - Lull::CREDIT), i64_max(lull.late, lull.paid_at)) - now;
  if (wait > 0) return wait;
  lull.stage = now >= lull.soon ? 0 : i64_min(lull.stage + 1, 2), lull.is_busy = now < lull.soon && lull.soon != INT64_MAX;
  return 0;
}
RARE void plan_next_look(void) {
  i64 now = Natives::Loop::coarseTime(), before = lull.size;
  take_new_bytes(), lull.turns = 0, lull.late = now + Lull::LATER_WAITS[lull.stage];
  if (!lull.is_busy) lull.soon = INT64_MAX, lull.bytes = lull.most = 0;
  // Only the share that was in vain counts.
  lull.paid_at = i64_max(lull.paid_at, now) + 100 * std::exchange(lull.cost, 0) * i64_min(lull.size, before) / (before + 1);
}
OUTLINE void time_look(B has_ended) { lull.cost += has_ended ? thread_time() : -thread_time(); }
// False while the scout has more to do. Without one, anything may be dead.
OUTLINE B is_much_dead(void) {
  if (!scout) return (lean.is_on || FENCING || program.inspects || Natives::Memory::measure(0).room() < lull.size / 32 || !(scout = Scout::start())) && !lull.is_busy;
  scout->minds_targets = minds_looks && !lull.is_busy && (lull.turns < Lull::MANY_TURNS || (i64)Natives::Loop::coarseTime() > lull.targets_paid_at);
  if (!scout->run_slice()) return false;
  B has_lost_target = scout->has_lost_target;
  i64 live = scout->live, held = scout->held, dead = marked_bytes + marked_bulk - live, least = all_memory() / 16;
  std::exchange(scout, nullptr)->stop();
  if (has_lost_target) return lull.targets_paid_at = Natives::Loop::coarseTime() + Lull::LATER_WAITS[0], true;
  // The usual garbage is left to the usual collections.
  if (lull.is_busy) return dead > i64_max(least, live / 2);
  dead = i64_max(dead + young_bulk + allowance - until_collection, 0);
  // As much of the engine's objects may go with their handles, and any of its long texts and buffers that no live one stands for.
  if (auto* heap = is_connected() ? &BRIDGE.realm->vm().heap : nullptr)
    dead += (f64)heap->objectSpace().capacity() * dead / (live + dead + 1) + i64_max(heap->extraMemorySize(), BRIDGE.held_bytes) - held;
  if (dead > i64_max(least, live / 8)) return true;
  if ((i64)(dirty_pages * PAGE) > least) give_back(0);
  return false;
}
// Between two turns. Returns the milliseconds until it has to be called again. No time or size may be in its frame, where it could pass for an address.
OUTLINE f64 collect_in_lull(void) {
  if (has_finished || is_prebuilding) return NO_LULL;
  if (!scout && !tests_scouts()) if (i64 wait = until_look()) return wait;
  time_look(false);
  if (minds_looks && !scout && !HAS_PARTS) tell_of_look();
  B collects = is_much_dead();
  if ((u64)__builtin_frame_address(0) < HEAP) scrub_stack();
  if (tests_scouts()) return NO_LULL;
  if (collects && quiet_for_rest()) is_touring ? void() : begin_tour();
  else if (collects) {
    // What was dropped may hang on a dead object of the image or the build.
    if (is_image_search_due = true; is_build_worth_reading()) complete_at = 0;
    if (sys_wipe(), relieve_for_clients(); has_cleared_pieces) relieve_for_clients();
  }
  if (minds_looks && !scout) tell_of_look();
  time_look(true);
  return scout ? 0 : (plan_next_look(), minds_looks ? 0 : until_look());
}
OUTLINE void look_in_busy_turn(void) {
  auto before = collections;
  forgets_peak = true, sys_lull(), forgets_peak = false;
  // Such a loop always has many turns. If its data swells and dies in waves, or the scout cannot see it, it would be stopped again and again.
  if (collections != before) lull.turns = INT64_MIN;
}
// In the place of "sys_wipe", for a turn that will not wait. There may be millions in a second, so it only asks when that has seen the clock tick.
static void sys_busy_turn(void) {
  NO_ROOT u64 tick;
  if (lull.turns++, sys_wipe(); UNLIKELY(tick != tick_of_wipe || scout)) tick = tick_of_wipe, look_in_busy_turn();
}
