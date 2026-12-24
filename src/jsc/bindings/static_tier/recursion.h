// clang-format off
// The stack takes several times as many calls as the engine's, and each may hold memory. So the collector ends an endless recursion sooner.

// No recursion gets further in the engine. AOT may do two rounds in a frame of 16 bytes, but not if each needs a value after its call.
constexpr u32 ENGINE_STACK = (5 << 20) - (128 << 10), MOST_ROUNDS = ENGINE_STACK / 8, MOST_HOLDING_ROUNDS = ENGINE_STACK / 16;
// Any recursion gets this far there.
constexpr u32 FEW_CALLS = 1000;
constexpr u32 MOST_ATTEMPTS = 16;

// A row of collections that have each found the stack deeper.
NO_ROOT struct {
  // The bytes of the stack and the pages of the heap before it, and what the latest step has added.
  u32 first_depth, first_pages, new_depth, new_pages;
  u32 depth, steps;
  // The next call may be one whose error the recursion ignores. So an attempt lasts until it refuses one that the earlier ones have not.
  u32 attempts, refused[MOST_ATTEMPTS];
  B refuses, wants_full, was_weighed;
} descent;

static void limit_own_frames(u64 lowest) {
  state.own_stack_limit = lowest;
  // A script that has to stop goes first.
  if (u64 seen = __atomic_load_n(&state.stack_limit, __ATOMIC_RELAXED); HAS_PARTS && (i64)seen >= 0)
    __atomic_compare_exchange_n(&state.stack_limit, &seen, lowest - LIBRARY_STACK, false, __ATOMIC_RELAXED, __ATOMIC_RELAXED);
}
static void allow_whole_stack(void) { descent.refuses = false, limit_own_frames(STACK_BOTTOM + STACK_GUARD + (HAS_PARTS ? LIBRARY_STACK : 0)); }
RARE void note_overflow(void) {
  if (!descent.refuses) return;
  // Inferred code gets here through a procedure.
  u32 call = 0;
  each_return(HAS_PARTS ? 2 : 3, [&](u32 pc, u64) { call = call * 0x9e3779b1 + pc; });
  if (std::ranges::contains(std::span(descent.refused).first(descent.attempts - 1), call)) return;
  descent.refused[descent.attempts - 1] = call, allow_whole_stack();
}

INLINE B is_own_frame(const Frame& f) { return !(f.flags & (OF_BUILTIN | OF_SYSTEM | UNSEEN)); }
// For a call that leaves its check to the runtime.
RARE B is_call_refused(u64 pc) {
  B is_own = false;
  if (descent.refuses && is_in_part(pc)) each_frame(pc, [&](const Frame& f) { is_own = is_own_frame(f); });
  return is_own;
}

// The program's calls that fill most of the stack.
struct Recursion {
  u32 calls = 0, rounds = 0;
  u64 innermost = 0;

  [[gnu::noinline]] Recursion(void) {
    struct { u32 pc, frames, samples, count; B needs_frame; } sites[256] {};
    auto site_for = [&](u32 pc) { return &sites[pc * 0x9e3779b1 >> 24]; };
    // The innermost frames may be those of a helper.
    u64* from = OWN_FRAME;
    while (has_own_caller(from) && *from > (u64)from && *from < state.stack_top - descent.depth / 8 * 7) from = (u64*)*from;
    each_return(FEW_CALLS / 2, [&](u32 pc, u64) {
      auto* site = site_for(pc);
      if (!site->pc) each_frame(pc, [&](const Frame& f) { if (is_own_frame(f)) site->pc = pc, site->frames++, site->needs_frame |= f.action != DOES_TAIL_CALL; });
      site->samples += site->pc == pc;
    }, from);
    each_return(-1, [&](u32 pc, u64 frame) { if (auto* site = site_for(pc); site->pc == pc && site->samples > 1) site->count++, calls += site->frames, innermost = innermost ?: frame; });
    for (auto* e = innermost_evaluation; e; e = e->outer) calls++, innermost = innermost ?: e->frame;
    // AOT may have one frame for all functions of a round.
    for (auto& site : sites) if (site.samples >= 8 && site.needs_frame) rounds = std::min(rounds ?: site.count, site.count);
  }
};

// Before a collection. Returns "is_descending".
OUTLINE B follow_descent(u32& reason) {
  u32 depth = is_prebuilding || has_finished ? 0 : state.stack_top - (u64)OWN_FRAME;
  // One call may allocate enough for several.
  B is_undecided = std::exchange(descent.wants_full, false) || descent.refuses, is_deeper = depth > descent.depth;
  if (descent.refuses) allow_whole_stack();
  if (depth < std::max(16 * FEW_CALLS, descent.depth / 8 * 7)) {
    // What those frames have held is old by now.
    if (descent.attempts) reason |= FULLY;
    return descent = { .first_depth = depth, .first_pages = (u32)(marked_bytes / PAGE), .depth = depth }, false;
  }
  descent.first_pages = i64_min(descent.first_pages, marked_bytes / PAGE);
  if (is_undecided || (is_deeper && descent.attempts)) reason |= FULLY;
  if (is_deeper) descent.new_pages = i64_max(allowance - until_collection, 0) / PAGE, descent.new_depth = depth - std::exchange(descent.depth, depth), descent.steps++;
  return is_deeper || is_undecided;
}
static void collect_within(i64 bytes) { if (bytes += 128 << 10; until_collection > bytes) allowance -= until_collection - bytes, until_collection = bytes; }
// If the latest collection was not full, the next one will be, and soon.
static B knows_what_lives(void) { return was_full || (descent.wants_full = true, collect_within(0), false); }
RARE B is_memory_used_up(void) {
  // A collection lists what the stack points at.
  auto spare = [](MemoryLevel level) {
    return level.isFatal && level.left > -level.reserve ? level.left - level.reserve / 8 - i64_min(level.reserve / 2, 8 << 20) - 32l * cells_on_stack - descent.depth / 2 : PLENTY;
  };
  i64 left = spare(Natives::Memory::measure());
  if (!has_free_kilobytes(((4 << 20) + marked_bytes / 64) >> 10) || (left < 0 && (left = spare(give_back(0))) < 0)) return knows_what_lives();
  // Nothing else notices that the stack grows.
  return collect_within(left / 2 / (1 + descent.new_pages + 2 * descent.new_depth / PAGE) * descent.new_pages), false;
}
// After such a collection. An error may have ended one recursion since the last, and this may be another. So only what holds now counts.
RARE void review_descent(void) {
  if (descent.attempts == MOST_ATTEMPTS) return;
  u32 attempts = std::exchange(descent.attempts, 0);
  i64 growth = marked_bytes + descent.depth - (i64)descent.first_pages * PAGE;
  B is_to_blame = descent.steps > 1 && descent.depth > descent.first_depth / 2 * 3 && growth > marked_bytes / 16;
  B ends = is_to_blame && is_memory_used_up();
  if (!ends && descent.depth < ENGINE_STACK / 2) return;
  Recursion found;
  // Inferred code also holds what it only has to free.
  B is_heavy = HAS_PARTS && growth > 64 << 20 && program.live_words && !STRESSING && !descent.was_weighed;
  if (!ends && is_heavy && found.rounds > MOST_HOLDING_ROUNDS) {
    // Only a full one skips the words that nothing will read.
    if (cells_on_stack > MOST_HOLDING_ROUNDS && !knows_what_lives()) return;
    ends = cells_on_stack > MOST_HOLDING_ROUNDS, descent.was_weighed = !ends;
  }
  if ((ends && found.calls > FEW_CALLS) || found.rounds > MOST_ROUNDS) {
    descent.refused[attempts] = 0, descent.attempts = attempts + 1, descent.refuses = true;
    return limit_own_frames(found.innermost), collect_within(0);
  }
  if (i64 step = (i64)found.rounds * descent.new_depth / descent.depth) {
    i64 left = (is_heavy && !descent.was_weighed ? MOST_HOLDING_ROUNDS : MOST_ROUNDS) - found.rounds;
    collect_within((left + FEW_CALLS) * descent.new_pages * PAGE / step);
  }
}
