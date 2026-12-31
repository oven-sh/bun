// clang-format off
// The targets of WeakRefs and of registries.
//
// A target that a WeakRef has shown stays for the rest of the turn, but only while some WeakRef could show it again.
// So each has the number of the last turn in which it has shown its target, and the collector looks at that.
// As in Bun, a turn ends wherever all jobs are run, whether or not there are any. With the engine, that is also whenever its own WeakRefs let go.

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

OUTLINE void end_showings(void) {
  if (!std::exchange(has_shown_targets, false)) return;
  showings.turn = (showings.turn + 1) % Showings::TURNS;
  delete std::exchange(showings.orphans, nullptr);
}
// Only where a job would have run by now. That is between two requests or messages, too, although they have come in one event.
static void sys_end_turn(void) { if (UNLIKELY(has_shown_targets)) end_showings(); }
// The engine has started in a job, and goes on with the others.
static void dyn_hand_over_turn(void) { showings.version = 0; }
OUTLINE void end_showings_if_idle(void) {
  if (!LEN(R_P(parts.jobs)) && host_microtasks() <= 0) end_showings();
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

// The targets are in these lists, and runtime/open/targets.js or runtime/system/references.js has their places.
// No marker reads them. A collection clears what has died and follows what has moved, which "verify_targets" and the inspector check.
struct Target {
  // The first stands for the WeakRef, if any. Without the second, the place is free or is among "gone_targets".
  R holder, object;
  // For a registry, this is the program's label. For a free place it tells the next one, and is 0 if that is its neighbor.
  u32 stamp;
  static constexpr u32 LABELS = 512, SEEN = 1 << 30, GONE = 1u << 31;
  B is_free(void) { return !object.word && !(stamp & GONE); }
  // Whether a young collection could free either.
  B is_young(void) { return std::ranges::any_of(std::array<Address, 2> { holder, object }, [](Address p) { return p >= first_own() && !is_old(p); }); }
};
static struct TargetList {
  VectorOf<Target> all;
  // The places that a young collection looks at. One may be here twice.
  Vector young;
  // Counts from 1.
  u32 first_free;
  u32 add(Target target) {
    // The lists are of the process.
    if (UNLIKELY(is_prebuilding)) leave_step("weak target", 0);
    u32 at = first_free ? first_free - 1 : all.length;
    if (at >= 1 << 30) die("out of memory: too many weak references");
    first_free ? (void)(first_free = std::exchange(all.items[at], target).stamp ^ (at + 2)) : vector_push(&all, target);
    if (!young.length || young.items[young.length - 1] != at) vector_push(&young, at);
    return at;
  }
  u32 link(u32 at) { return std::exchange(first_free, at + 1) ^ (at + 2); }
  void remove(u32 at) { all.items[at] = { 0, 0, link(at) }; }
  u64 count(Marker& m) { return m.is_young() ? young.length : all.length; }
  void each(Marker& m, auto visit) {
    for (u64 n = 0, end = count(m); n < end; n++)
      if (u32 at = m.is_young() ? young.items[n] : n; all.items[at].object.word) visit(at, all.items[at]);
  }
  void forget_old(void) {
    for (u32 at : std::span(young.items, std::exchange(young.length, 0)))
      if (Target& t = all.items[at]; t.object.word && !(t.stamp & Target::SEEN) && t.is_young()) t.stamp |= Target::SEEN, young.items[young.length++] = at;
    for (u32 at : std::span(young.items, young.length)) all.items[at].stamp -= Target::SEEN;
  }
  // The lowest places are taken first, so that the list can get shorter. Until then, a long run of free ones needs no memory, since it has only zeros.
  void trim(void) {
    while (all.length && all.items[all.length - 1].is_free()) all.length--;
    first_free = 0;
    for (u32 at = all.length; at--;) {
      B has_changed = false;
      Target* end = all.items + at;
      while (at && all.items[at - 1].is_free())
        if (u32 stamp = link(--at); stamp != all.items[at].stamp) all.items[at].stamp = stamp, has_changed |= !stamp;
      if (u64 from = ((u64)(all.items + at) + SEGMENT) & -SEGMENT, to = (u64)(end - 1) & -SEGMENT; has_changed && to > from + (1 << 20)) madvise((P)from, to - from, MADV_DONTNEED);
    }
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
// A variable may die sooner than in Bun. So an open program clears nothing in those lists until that saves much, or the program asks for it.
static B clears_targets, is_review_overdue;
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
  if (code & 2) target_of_code(code).object = 0, target_of_code(code).stamp |= Target::GONE, vector_push(&gone_targets, code >> 2);
  else target_lists[OF_REFERENCES].remove(code >> 2), showings.cleared++;
}

static B has_had_symbol_target;
// The marker does not see symbols. One is in use while it is in a list, and only "drop_symbol_entries" takes it out. Takes the code and the target.
INLINE void each_symbol_target(auto visit) {
  if (!has_had_symbol_target) return;
  for (u32 n : { OF_REFERENCES, OF_REGISTRIES })
    for (u32 at = 0; at < target_lists[n].all.length; at++)
      if (Target t = target_lists[n].all.items[at]; is_new_symbol(t.object)) visit(code_of_place(n, at, false), t);
}
static void note_symbol_targets(SymbolSet& is_used) { each_symbol_target([&](u32, Target t) { is_used[symbol_number(t.object)] = true; }); }
// Returns whether there are others.
static B note_shown_symbols(SymbolSet& is_used) {
  B has_others = false;
  if (has_shown_targets) follow_turns_of_engine();
  each_symbol_target([&](u32, Target t) {
    if (t.holder && (showings.is_current(t.stamp) || (showings.orphans && showings.orphans->contains(t.object.word)))) is_used[symbol_number(t.object)] = true;
    else has_others = true;
  });
  return has_others;
}

// For one collection.
struct ShownTargets {
  Marker& m;
  // Those that were not marked yet, in order. It is only filled for a WeakRef that has not shown its target itself.
  List<u32> unmarked {};
  B is_listed = false;
  // Whether it has kept one for a WeakRef of an earlier turn.
  B is_suspect = false;
  // Takes the WeakRef and the target.
  void each(auto visit) { target_lists[OF_REFERENCES].each(m, [&](u32, Target t) { if (showings.is_current(t.stamp)) visit(t.holder, t.object); }); }
  [[gnu::noinline]] B has_other_shown(R target) {
    if (!std::exchange(is_listed, true)) each([&](V, V other) { if (m.is_dead(other)) unmarked.append(word_for(other)); }), std::ranges::sort(unmarked);
    return std::ranges::binary_search(unmarked, target.word) || (showings.orphans && showings.orphans->contains(target.word));
  }
  // Of a WeakRef whose target has not been marked.
  B keeps(u32 stamp, R target) {
    if (!has_shown_targets || !(showings.is_current(stamp) || has_other_shown(target))) return false;
    return is_suspect |= stamp != showings.stamp(), true;
  }
  // Once all is marked. An orphan that has died young only keeps whatever gets its address.
  [[gnu::noinline]] void note_orphans(void) {
    auto*& orphans = showings.orphans;
    V recent[61] = {};
    each([&](V holder, V target) {
      if (!m.is_dead(holder) || m.is_dead(target) || std::exchange(recent[(u32)target % std::size(recent)], target) == target) return;
      if (target - HEAP < UPPER_END - HEAP || is_new_symbol(target)) (orphans = orphans ?: new HashSet<u32>)->add(word_for(target));
    });
    if (orphans && !m.is_young()) orphans->removeIf([&](u32 word) { return m.is_dead(address_for(word)) || (m.pin(address_for(word)), false); });
  }
};
// Once all is marked.
OUTLINE void sweep_targets(Marker& m) {
  for (u32 n : { OF_REFERENCES, OF_REGISTRIES }) {
    TargetList& list = target_lists[n];
    list.each(m, [&](u32 at, Target t) {
      if (m.is_dead(t.holder)) list.remove(at);
      else if (m.is_dead(t.object)) clear_target(code_of_place(n, at, false));
      // A WeakRef could bring back what its one owner gives up. In parts, nothing else keeps the bridge from giving up a handle.
      else if (m.reason & FOR_OWNERS && (t.holder || HAS_PARTS) && m.is_inside(t.object)) put_bit(lone_bits, t.object, false);
    });
    // What is young is as much work after a longer wait.
    if (HAS_PARTS && !m.is_young()) m.work += 4 * list.all.length;
    if (list.forget_old(); !m.is_young()) list.trim();
  }
}
OUTLINE void forward_targets(Marker& m, const WTF::ScopedLambda<Address(Address)>& forwarded) {
  for (auto& list : target_lists) list.each(m, [&](u32, Target& t) { t.holder = forwarded(t.holder), t.object = forwarded(t.object); });
}
INLINE B can_be_target(V v) { return is_object(v) || is_tagged(v, SYMBOL_TAG, SYMBOL_TAG); }
// Under stress, at the end of each collection.
static void verify_targets(Marker& m) {
  for (auto& [all, young, first_free] : target_lists) {
    std::vector<bool> is_listed(all.length);
    for (u32 at : std::span(young.items, young.length)) is_listed.at(at) = true;
    i64 free = 0;
    for (u32 at = 0; at < all.length; at++) {
      Target t = all.items[at];
      for (Address p : { t.holder, t.object })
        if (p && (m.is_dead(p) || !can_be_target(p) || (p >= HEAP && start_of_cell(p) != p))) report_misuse("a list of targets has a free cell", R_P(p));
      if (free += t.is_free(); t.is_young() && !is_listed[at]) report_misuse("a young target is not listed", R_P(t.object));
    }
    for (u32 next = first_free; next && free-- >= 0; next = all.items[next - 1].stamp ^ (next + 1)) RELEASE_ASSERT(next <= all.length && all.items[next - 1].is_free());
    RELEASE_ASSERT(!free);
    stress.credit -= 4 * all.length;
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
static void review_targets(u32 reason) {
  Showings& s = showings;
  end_showings(), s.made = s.cleared = s.repeats = s.is_suspect = s.suspects_engine = is_review_overdue = false;
  collect(FULLY | ON_REQUEST | reason);
  s.least_bytes = firm_bytes_of_both(), s.fruitless_reviews = s.cleared >= 64 ? 0 : std::min(s.fruitless_reviews + 1, 6u);
  if (i64 before = std::exchange(s.due_bytes, 0)) {
    // The callbacks have yet to let go.
    s.is_promising = s.least_bytes < before - before / 8 || gone_targets.length >= taken_targets + 64;
    s.vain_reviews = s.is_promising ? 0 : s.vain_reviews + 1;
  }
}
static void dyn_review_targets(void) { review_targets(0); }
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
    if (clears_targets = true, review_targets(AMID_WORK); is_connected() && !has_grown) std::tie(s.is_suspect, s.suspects_engine, s.least_bytes) = before;
  }
  return false;
}
// Only the program can let go of what waits for a callback, or of the engine's targets. If it has any such, lull.h gives it a turn for that.
NO_ROOT B minds_looks, has_looked;
// As in runtime/protocol.js, and in "serveOwnTask".
constexpr i32 TIMER_OF_LULL = -2, TIMER_OF_DESCRIPTORS = -3;
// Between two turns of the engine.
static void give_turn(i32 timer) {
  if ((u64)__builtin_frame_address(0) < HEAP || BRIDGE.start) return;
  auto scope = DECLARE_TOP_EXCEPTION_SCOPE(BRIDGE.realm->vm());
  if (!scope.exception()) call_part(PART(Request), { JSC::jsNumber(TIMER_OP), JSC::jsNumber(timer) }), scope.clearExceptionExceptTermination();
}
OUTLINE void tell_of_look(void) { has_looked = true, give_turn(TIMER_OF_LULL); }
RARE void tell_of_descriptors(void) { if (program.has_system && is_connected() && !has_finished) give_turn(TIMER_OF_DESCRIPTORS); }
// As in runtime/open/targets.js and runtime/system/references.js.
enum { NEEDS_REVIEW = 1, HAS_GONE_TARGETS = 2 };

// The place of one that has been cleared is used again.
INLINE Target* target_of_reference(Address holder, u64 at) {
  auto& all = target_lists[OF_REFERENCES].all;
  return at < all.length && +all.items[at].holder == holder ? all.items + at : nullptr;
}
static V dyn_show_target(P holder, u64 at) {
  Target* t = target_of_reference(P_V(holder), at);
  return t ? (note_showing(t->stamp), +t->object) : 0;
}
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

// For runtime/system/references.js

// It may collect.
INLINE void admit_target(V object) {
  RELEASE_ASSERT(!is_framed(object) && can_be_target(object));
  if (UNLIKELY(!is_object(object))) has_had_symbol_target = true, symbol_weaken(V_P(object));
}
// The compiler has no model for these two, so it takes their objects for escaped, and gives them no owner. They return the place.
static V part_refer_weakly(V holder, V object) {
  RELEASE_ASSERT(!is_framed(holder));
  u32 stamp = 0;
  return admit_target(object), note_showing(stamp), i64_V(target_lists[OF_REFERENCES].add({ (R)holder, (R)object, stamp }));
}
static V part_register_target(V object, V label) {
  admit_target(object);
  return minds_looks = true, i64_V(target_lists[OF_REGISTRIES].add({ 0, (R)object, (u32)V_i64(label) % Target::LABELS }));
}
static V part_show_target(V holder, V at) { return dyn_show_target(V_P(holder), V_i64(at)); }
static V part_peek_at_target(V holder, V at) {
  Target* t = target_of_reference(holder, V_i64(at));
  return t ? +t->object : 0;
}
static V part_registered_target(V at) { return dyn_registered_target(V_i64(at)); }
static V part_unregister_target(V at) { return dyn_unregister_target(V_i64(at)), 0; }
static V part_gone_targets(void) { return i64_V(dyn_gone_targets()); }
// Of the one that is taken next.
static V part_gone_label(void) { return i64_V(dyn_gone_targets() ? target_lists[OF_REGISTRIES].all.items[gone_targets.items[taken_targets]].stamp % Target::LABELS : 0); }
static V part_take_gone_target(void) { return i64_V(dyn_take_gone_target()); }

// Before a WeakRef is made or asked. The argument says whether there is a reason for a review that the collector cannot see.
static V part_target_news(V is_suspect) {
  follow_turns_of_engine(), showings.suspects_engine |= is_suspect == boolean(true);
  if (LIKELY(has_shown_targets)) return i64_V(0);
  B needs_review = review_targets_if_due();
  return has_shown_targets = true, i64_V(needs_review * NEEDS_REVIEW);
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
// Between callbacks. The second argument is as in "part_target_news".
static i64 dyn_target_news(u64 ends_turn, u64 is_suspect) {
  ends_turn ? end_showings() : follow_turns_of_engine(), showings.suspects_engine |= !!is_suspect;
  B needs_review = !has_shown_targets && review_targets_if_due();
  return needs_review * NEEDS_REVIEW | !!dyn_gone_targets() * HAS_GONE_TARGETS;
}
