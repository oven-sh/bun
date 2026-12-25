// clang-format off
// The targets of WeakRefs and of registries.
//
// A target that a WeakRef has shown stays for the rest of the turn, but only while some WeakRef could show it again.
// So each has the number of the last turn in which it has shown its target, and the collector looks at that.
// A turn ends once no job is left. With the engine, that is also whenever its own WeakRefs let go.

NO_ROOT struct Showings {
  // It comes round again, which keeps some targets for one more turn. A larger number could pass for an address.
  static constexpr u32 TURNS = 1 << 22;
  u32 turn;
  // Of the engine's WeakRefs at the start of the turn, plus 1. It is 0 if there was no engine.
  u64 version;
  // The engine may run those behind a tick, and changes its version first. See "leaveTicks" in runtime/open/system.js.
  B has_left_jobs;
  // The words of the targets that have outlived the WeakRef that has shown them in this turn.
  HashSet<u32>* orphans;
  B has_orphan_symbol;
  // In this turn, a collection has kept a target only for that reason.
  B has_kept;

  // A review is a full collection between two turns. Without one, a target that each turn looks at would never die.
  // There is a reason for one once the heaps have grown.
  B is_suspect;
  // That target may be the engine's, or have a wrapper.
  B suspects_engine;
  // Such targets have much of the static heap, or the last review has freed much. Most programs only keep a few small ones, which can wait for long.
  B is_promising;
  // Nothing tells what those of the engine have, so a few reviews have to find out.
  u32 vain_reviews;
  // Of both heaps, from when their growth has made a review due until that has ended.
  i64 due_bytes;
  // The static heap after the last full collection, and the least that both have had since the last review.
  i64 firm_bytes, least_bytes;
  // Since the last review: the WeakRefs that were made and cleared, and how often one has shown its target in a later turn.
  i64 made, cleared, repeats;
  u32 fruitless_reviews;

  // Never 0. It is odd if the WeakRef is from an earlier turn.
  u32 stamp(void) { return 2 * turn + 2; }
  B is_current(u32 other) { return (other & ~1) == stamp(); }
} showings;
// With the system library, a WeakRef has a weak table with one key. Any other weak table has 0 here.
#define STAMP_OF(t) FIRST_KEPT(t)

OUTLINE void end_showings(void) {
  if (!std::exchange(has_shown_targets, false)) return;
  showings.turn = (showings.turn + 1) % Showings::TURNS, showings.has_kept = showings.has_orphan_symbol = false;
  delete std::exchange(showings.orphans, nullptr);
}
// The engine has started in a job, and goes on with the others.
static void dyn_hand_over_turn(void) { showings.version = 0; }
OUTLINE void end_showings_if_idle(void) {
  if (!LEN(R_P(parts.jobs)) && host_microtasks() <= 0) is_between_jobs() ? end_showings() : (void)0;
  else if (!job_loop.engine) dyn_hand_over_turn();
  else if (!host_runs_ticks()) showings.has_left_jobs = true;
}
OUTLINE void take_version_of_engine(u64 now) {
  u64 before = std::exchange(showings.version, now);
  B goes_on = std::exchange(showings.has_left_jobs, false) && now == before + 1 && host_runs_ticks();
  if (before && !goes_on) end_showings();
}
INLINE void follow_turns_of_engine(void) {
  if (!is_connected()) return;
  if (u64 now = BRIDGE.realm->vm().currentWeakRefVersion() + 1; UNLIKELY(now != showings.version)) take_version_of_engine(now);
}
INLINE void note_showing(u32& stamp) {
  follow_turns_of_engine(), has_shown_targets = true;
  if (!showings.is_current(stamp)) (stamp ? showings.repeats : showings.made)++, stamp = showings.stamp() | !!stamp;
}

// In an open program, the targets are in these lists, and runtime/open/targets.js has their places.
struct Target {
  // The first stands for the WeakRef, if any. Without the second, the place is free or is among "gone_targets".
  R holder, object;
  // For a free place, this has FREE and the next one.
  u32 stamp;
  static constexpr u32 FREE = 1u << 31;
};
static struct TargetList {
  VectorOf<Target> all;
  // The places that a young collection looks at. One may be here twice.
  Vector young;
  // Counts from 1.
  u32 first_free;
  u32 add(Target target) {
    u32 at = first_free ? first_free - 1 : all.length;
    if (at >= 1 << 30) die("out of memory: too many weak references");
    first_free ? (void)(first_free = std::exchange(all.items[at], target).stamp - Target::FREE) : vector_push(&all, target);
    if (!young.length || young.items[young.length - 1] != at) vector_push(&young, at);
    return at;
  }
  void remove(u32 at) { all.items[at] = { 0, 0, Target::FREE | std::exchange(first_free, at + 1) }; }
  void each(Marker& m, auto visit) {
    for (u64 n = 0, count = m.is_young() ? young.length : all.length; n < count; n++)
      if (u32 at = m.is_young() ? young.items[n] : n; all.items[at].object.word) visit(at, all.items[at]);
  }
  // The lowest places are taken first, so that the list can get shorter.
  void trim(void) {
    while (all.length && all.items[all.length - 1].stamp & Target::FREE) all.length--;
    first_free = 0;
    for (u32 at = all.length; at--;) if (all.items[at].stamp & Target::FREE) remove(at);
    fit(all), fit(young);
  }
  template<typename T> static void fit(VectorOf<T>& v) {
    if (u64 capacity = 2 * v.length + (1 << 17); v.capacity > 2 * capacity)
      if (T* items = (T*)grow_storage(v.items, v.length * sizeof(T), capacity * sizeof(T))) v.items = items, v.capacity = capacity;
  }
} target_lists[2];
enum { OF_REFERENCES, OF_REGISTRIES };
INLINE u64 listed_targets(void) { return target_lists[OF_REFERENCES].all.length + target_lists[OF_REGISTRIES].all.length; }
// The places of the registered targets that have died. The program has taken the first so many.
static Vector gone_targets;
static u64 taken_targets;
// A variable may die sooner than in Bun. So nothing in those lists is cleared until that saves much, or the program asks for it.
static B clears_targets, is_review_overdue;
// As "loose_targets".
static Vector loose_places;
// One number for a place, its list, and whether the WeakRef keeps the target.
INLINE u32 code_of_place(u32 list, u32 at, B is_kept) { return at << 2 | list << 1 | is_kept; }
// The list gets shorter at the end of a collection.
INLINE B has_place(u32 code) { return code >> 2 < target_lists[code >> 1 & 1].all.length; }
INLINE Target& target_of_code(u32 code) {
  RELEASE_ASSERT(has_place(code));
  return target_lists[code >> 1 & 1].all.items[code >> 2];
}
static void clear_target(u32 code) {
  if (!target_of_code(code).object.word) return;
  if (code & 2) target_of_code(code).object = 0, vector_push(&gone_targets, code >> 2);
  else target_lists[OF_REFERENCES].remove(code >> 2), showings.cleared++;
}

// For one collection.
struct ShownTargets {
  Marker& m;
  // Those that were not marked yet, in order. It is only filled for a WeakRef that has not shown its target itself.
  List<u32> unmarked {};
  B is_listed = false;
  // Whether it has kept one for a WeakRef of an earlier turn.
  B is_suspect = false;
  // Takes the WeakRef or its table, and the target.
  void each(auto visit) {
    target_lists[OF_REFERENCES].each(m, [&](u32, Target t) { if (showings.is_current(t.stamp)) visit(t.holder, t.object); });
    for (u32 n = 0; program.has_system && n <= !m.is_young(); n++)
      for (V t : std::span(weak_tables_made[n].items, weak_tables_made[n].length))
        if (m.is_dead(t) && showings.is_current(STAMP_OF(t))) visit(t, ELEMENT(t, 0));
  }
  [[gnu::noinline]] B has_other_shown(R target) {
    if (showings.has_orphan_symbol && is_new_symbol(target)) return true;
    if (!std::exchange(is_listed, true)) each([&](V, V other) { if (m.is_dead(other) || is_new_symbol(other)) unmarked.append(word_for(other)); }), std::ranges::sort(unmarked);
    return std::ranges::binary_search(unmarked, target.word) || (showings.orphans && showings.orphans->contains(target.word));
  }
  // Of a WeakRef whose target has not been marked.
  B keeps(u32 stamp, R target) {
    if (!has_shown_targets || !stamp || !(showings.is_current(stamp) || has_other_shown(target))) return false;
    return is_suspect |= stamp != showings.stamp(), showings.has_kept = true;
  }
  // Once all is marked. An orphan that has died young only keeps whatever gets its address.
  [[gnu::noinline]] void note_orphans(void) {
    auto*& orphans = showings.orphans;
    V recent[61] = {};
    each([&](V holder, V target) {
      if (!m.is_dead(holder) || m.is_dead(target) || std::exchange(recent[(u32)target % std::size(recent)], target) == target) return;
      if (is_new_symbol(target)) showings.has_orphan_symbol = true;
      else if (target - HEAP < UPPER_END - HEAP) (orphans = orphans ?: new HashSet<u32>)->add(word_for(target));
    });
    if (orphans && !m.is_young()) orphans->removeIf([&](u32 word) { return m.is_dead(address_for(word)) || (m.pin(address_for(word)), false); });
  }
};
// Once all is marked. Outside parts, what has a mark is old.
OUTLINE void sweep_targets(Marker& m) {
  for (u32 n : { OF_REFERENCES, OF_REGISTRIES }) {
    TargetList& list = target_lists[n];
    list.each(m, [&](u32 at, Target t) {
      if (m.is_dead(t.holder)) list.remove(at);
      else if (m.is_dead(t.object)) clear_target(code_of_place(n, at, false));
      // A WeakRef could bring back what its one owner gives up.
      else if (m.reason & FOR_OWNERS && t.holder && m.is_inside(t.object)) put_bit(lone_bits, t.object, false);
    });
    if (list.young.length = 0; !m.is_young()) list.trim();
  }
}

// Reviews

INLINE void note_firm_bytes(void) { if (was_full) showings.firm_bytes = marked_bytes + marked_bulk; }
INLINE i64 firm_bytes_of_engine(void) { return is_connected() ? BRIDGE.realm->vm().heap.sizeAfterLastFullCollection() : 0; }
INLINE i64 firm_bytes_of_both(void) { return note_firm_bytes(), showings.firm_bytes + firm_bytes_of_engine(); }
INLINE B has_outgrown(i64 size, i64& least, B is_promising) {
  least = i64_min(least, size);
  if (size <= least + (least >> (ceiling_bytes ? 3 : 1)) + (is_connected() ? 8 << 20 : 2 << 20)) return false;
  return is_promising || size > 2 * least + (48 << 20) || ceiling_bytes || (known_level.reserve && known_level.left < 2 * size);
}
// No WeakRef has shown its target in this turn, or the program has asked for it.
static void dyn_review_targets(void) {
  Showings& s = showings;
  end_showings(), s.made = s.cleared = s.repeats = s.is_suspect = s.suspects_engine = is_review_overdue = false;
  collect_all();
  s.least_bytes = firm_bytes_of_both(), s.fruitless_reviews = s.cleared >= 64 ? 0 : std::min(s.fruitless_reviews + 1, 6u);
  if (i64 before = std::exchange(s.due_bytes, 0)) {
    // The callbacks have yet to let go.
    s.is_promising = s.least_bytes < before - before / 8 || gone_targets.length >= taken_targets + 64;
    s.vain_reviews = s.is_promising ? 0 : s.vain_reviews + 1;
  }
}
// Between two turns. Returns whether the engine has to collect too, and leaves the review to the caller then.
static B review_targets_if_due(void) {
  Showings& s = showings;
  i64 size = firm_bytes_of_both();
  B has_grown = has_outgrown(size, s.least_bytes, s.is_promising || (s.suspects_engine && s.vain_reviews < 2)) && (s.is_suspect || s.suspects_engine);
  if (has_grown) s.due_bytes = size;
  if (has_grown && is_connected() && (s.suspects_engine || 4 * firm_bytes_of_engine() > size)) return s.least_bytes = size, true;
  // Even small targets take time, if the program goes through all of them over and over.
  if (has_grown || is_review_overdue || (s.made >= 64 && s.repeats > (full_work / 2 + (1 << 16)) << s.fruitless_reviews)) {
    // What the engine has is not reviewed.
    auto before = std::tuple(s.is_suspect, s.suspects_engine, s.least_bytes);
    if (clears_targets = true, dyn_review_targets(); is_connected() && !has_grown) std::tie(s.is_suspect, s.suspects_engine, s.least_bytes) = before;
  }
  return false;
}
// Only the program can let go of what waits for a callback, or of the engine's targets. If it has any such, lull.h gives it a turn for that.
NO_ROOT B minds_looks, has_looked;
OUTLINE void tell_of_look(void) {
  // As in runtime/protocol.js.
  constexpr i32 TIMER_OP = 32, TIMER_OF_LULL = -2;
  if (has_looked = true; (u64)__builtin_frame_address(0) < HEAP || BRIDGE.start) return;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (!scope.exception()) call_part(PART(Request), { JSC::jsNumber(TIMER_OP), JSC::jsNumber(TIMER_OF_LULL) }), scope.clearExceptionExceptTermination();
}
// As in runtime/open/targets.js and runtime/system/references.js.
enum { NEEDS_REVIEW = 1, HAS_GONE_TARGETS = 2, NEEDS_JOB = 4 };

// For runtime/system/references.js

// Before a WeakRef is made or asked. The argument says whether there is a reason for a review that the collector cannot see.
static V part_target_news(V is_suspect) {
  follow_turns_of_engine(), showings.suspects_engine |= is_suspect == boolean(true);
  // Nothing tells of the end of a callback that has left no job.
  if (LIKELY(has_shown_targets)) return i64_V(std::exchange(showings.has_kept, false) * NEEDS_JOB);
  B needs_review = review_targets_if_due();
  return has_shown_targets = true, i64_V(needs_review * NEEDS_REVIEW);
}
// Takes a WeakSet that has had one key, unless the program has replaced a built-in.
static V part_show_target(V cell) {
  V t = begins_like(cell, shapes.tables[WEAK_SET_TABLE]) ? +FIELD(cell, 0) : 0, target = t && LEN(t) ? +ELEMENT(t, 0) : HOLE;
  return target == HOLE ? 0 : (note_showing(STAMP_OF(t)), target);
}
// Whether a registry should look at its targets, for the sake of what its callbacks let go of.
// The argument says whether it may pay to make the engine collect first.
static V part_registry_news(V is_promising) {
  NO_ROOT i64 least, least_for_engine, turns;
  i64 size = firm_bytes_of_both();
  // With few messages, few targets can have crossed.
  if (is_connected() && has_outgrown(size, least_for_engine, is_promising == boolean(true) && (i64)BRIDGE.turns > turns + 128))
    return least = least_for_engine = size, turns = BRIDGE.turns, i64_V(NEEDS_REVIEW);
  return i64_V(has_outgrown(size, least, true) ? (least = size, HAS_GONE_TARGETS) : 0);
}
// Since the last call.
static V part_has_looked(void) { return minds_looks = true, boolean(std::exchange(has_looked, false)); }
static V part_end_showings(void) { return end_showings(), 0; }
static V part_review_targets(void) { return dyn_review_targets(), 0; }

// For runtime/open/targets.js

static void dyn_clear_targets(void) { end_showings(), clears_targets = true; }
// Before a target is added.
static B dyn_clears_targets(void) {
  return minds_looks = true, clears_targets || (clears_targets = listed_targets() > 4096 || marked_bytes + marked_bulk + firm_bytes_of_engine() / 2 > 8 << 20);
}
// These return the place.
static i64 dyn_refer_weakly(P holder, P object) {
  u32 stamp = 0;
  return dyn_clears_targets(), note_showing(stamp), target_lists[OF_REFERENCES].add({ P_R(holder), P_R(object), stamp });
}
static i64 dyn_register_target(P object) { return dyn_clears_targets(), target_lists[OF_REGISTRIES].add({ 0, P_R(object), 0 }); }
// The place of one that has been cleared is used again.
static V dyn_show_target(P holder, u64 at) {
  auto& all = target_lists[OF_REFERENCES].all;
  return at < all.length && R_P(all.items[at].holder) == holder ? (note_showing(all.items[at].stamp), +all.items[at].object) : 0;
}
// For a target that is in no list. Returns a number for the turn.
static i64 dyn_note_showing(void) { return follow_turns_of_engine(), has_shown_targets = minds_looks = true, showings.turn; }
// That number, or -1 unless those of earlier turns should go now.
static i64 dyn_turn_if_pressed(void) { return std::exchange(has_looked, false) || is_relieving_both ? (follow_turns_of_engine(), showings.turn) : -1l; }
static V dyn_registered_target(u64 at) { return at < target_lists[OF_REGISTRIES].all.length ? +target_lists[OF_REGISTRIES].all.items[at].object : 0; }
// One that has gone keeps its place until that is taken.
static void dyn_unregister_target(u64 at) { if (dyn_registered_target(at)) target_lists[OF_REGISTRIES].remove(at); }
static i64 dyn_gone_targets(void) { return gone_targets.length - taken_targets; }
// Or -1.
static i64 dyn_take_gone_target(void) {
  if (!dyn_gone_targets()) return -1;
  u32 at = gone_targets.items[taken_targets++];
  if (u64 left = dyn_gone_targets(); left < taken_targets) std::copy_n(gone_targets.items + std::exchange(taken_targets, 0), gone_targets.length = left, gone_targets.items), TargetList::fit(gone_targets);
  return target_lists[OF_REGISTRIES].remove(at), at;
}
// Between callbacks. The second argument is as in "part_target_news".
static i64 dyn_target_news(u64 ends_turn, u64 is_suspect) {
  ends_turn ? end_showings() : follow_turns_of_engine(), showings.suspects_engine |= !!is_suspect;
  B needs_review = !has_shown_targets && review_targets_if_due();
  return needs_review * NEEDS_REVIEW | !!dyn_gone_targets() * HAS_GONE_TARGETS;
}
