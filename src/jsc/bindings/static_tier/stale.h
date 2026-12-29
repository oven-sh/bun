// clang-format off
// Finds the words of the stack that generated code will not read again, or only as numbers. Such a word may last as long as its frame,
// and from a cell that has left a linked queue it would keep all that has been added since.

// What "packLive" in src/stale.ts says of a call.
struct LiveWords {
  // In units of eight bytes. The saved registers lie upward from the first, in the order of their numbers.
  u32 size, saves, first_save, registers, floats;
  // By the distance from the frame pointer: one of these for the upper half, and twice that for the lower one. See AOTStaticCode.h.
  enum { DEAD, ANYTHING, PART_OF_VALUE = 4, NUMBER };
  u8 halves[1024];

  B find(u64 pc, i64& work) {
    const u8* table = notes + program.live_words;
    const u32 count = *(u32*)table, *starts = (u32*)table + 1, *start = std::lower_bound(starts, starts + count, pc);
    if (start-- == starts) return false;
    const u8* at = table + start[count];
    if ((size = next_number(at)) >= std::size(halves)) return false;
    static constexpr u8 BY_RANK[2][15] = { { 3, 2, 1 }, { 9, 15, 3, 6, 10, 12, 2, 1, 5, 4, 7, 8, 11, 13, 14 } };
    u32 form = next_number(at);
    saves = form / 2, first_save = saves ? next_number(at) : 0, registers = saves ? next_number(at) << 3 : 0;
    floats = saves > (u32)std::popcount(registers) ? next_number(at) << 8 : 0;
    memset(halves, 0, size + 1);
    u64 end = *start;
    BitReader in { at };
    for (u32 gap; end < pc && (gap = in.number(5)); end += gap, work += 4)
      for (u32 pair = 0; in.bits(1); work += 4) {
        u32 step = in.number(0), rank = 0;
        for (; step >= size; step -= size) rank++;
        halves[pair += 1 + step] ^= BY_RANK[form % 2][rank];
      }
    return end == pc;
  }
};

// The outer frames are those that last. A larger heap pays for more.
constexpr u32 MOST_FRAMES = 256;

// Whether the latest collection has found a deep stack deeper than those before it, and how many cells that had. See recursion.h.
static B is_descending;
static u32 cells_on_stack;

// Each takes only as many of its "halves" as it needs.
LARGE_TABLE(u8, live_rows, (MOST_FRAMES + 32) * sizeof(LiveWords));
// A function is decoded from its start, and most frames are still there at the next collection.
static struct {
  // With no row if the table has none.
  struct { u32 pc, row_plus_one; } calls[1024];
  u32 count, used;

  void forget(void) { memset(calls, 0, sizeof calls), count = used = 0; }
  // The result lasts until the next call.
  const LiveWords* find(u64 pc, i64& work) {
    if (pc <= CODE || pc > CODE + program.code_size) return nullptr;
    if (count == std::size(calls) * 3 / 4 || used + sizeof(LiveWords) > sizeof live_rows) forget();
    u32 n = (u32)pc * 0x9e3779b1 >> 22;
    while (calls[n].pc && calls[n].pc != pc) n = (n + 1) % std::size(calls);
    if (!calls[n].pc) {
      calls[n].pc = pc, count++;
      if (auto* row = (LiveWords*)(live_rows + used); row->find(pc, work)) calls[n].row_plus_one = used + 1, used += offsetof(LiveWords, halves) + ((row->size + 4) & -4);
    }
    return calls[n].row_plus_one ? (LiveWords*)(live_rows + calls[n].row_plus_one - 1) : nullptr;
  }
} known_calls;

// A reference that has been unboxed is a little below zero, and a foreign pointer has 48 bits.
INLINE B is_top_of_number(u32 high) { return (high + (1 << 16)) >> 17; }

// Returns its work, as the marker counts that. The numbers are still needed.
template<B with_numbers = false, typename Visit> OUTLINE UNSANITIZED i64 each_stale_word(Visit visit, u32 more_frames = 0) {
  auto has_caller = [](u64* fp) { return has_own_caller(fp) && *fp > (u64)fp && *fp < state.stack_top; };
  u64* fp = (u64*)__builtin_frame_address(0);
  u32 depth = 0;
  // The inner frames may be what makes the heap so large.
  B takes_all = is_descending && state.used_pages > (16 << 20) / PAGE;
  for (u64* ahead = fp; !takes_all && has_caller(ahead); ahead = (u64*)*ahead) if (++depth > MOST_FRAMES + more_frames + state.used_pages / 4) fp = (u64*)*fp;

  for (NativeFrames* frames = native_frames; with_numbers && frames; frames = frames->outer)
    for (P at = frames->from; at < frames->to; at += 4) visit(at);
  if (!program.live_words) return 0;
  i64 work = 0;
  auto visit_dead = [&](u64* pair, u32 halves) {
    for (u32 n : { 0, 1 }) {
      P at = (P)pair + 4 * n;
      u32 kind = halves >> !n & LiveWords::NUMBER;
      B is_number = with_numbers && (kind == LiveWords::NUMBER || (kind == LiveWords::PART_OF_VALUE && is_top_of_number(UNTYPED(u32, at + 4))));
      if (kind == LiveWords::DEAD || is_number) visit(at);
    }
  };

  // Where the callees have put the registers of their caller.
  u64 *saved[48], known = 0;
  for (; has_caller(fp); fp = (u64*)*fp) {
    u64* frame = (u64*)*fp;
    if (detour_frame && fp == &detour_frame->link)
      for (u64* at = detour_frame->registers; u32 which : KEPT_REGISTERS) saved[which] = at++, known |= 1ul << which;
    const LiveWords* live = known_calls.find(return_address(fp), work);
    if (!live || frame - live->size < fp + 2) {
      known = 0;
      continue;
    }
    u64 registers = live->registers | (u64)live->floats << 32;
    for (u64 rest = registers, n = live->first_save; rest; rest &= rest - 1, n--) {
      u32 which = __builtin_ctzl(rest);
      if (known >> which & 1) visit_dead(saved[which], live->halves[n]);
      saved[which] = frame - n;
    }
    known |= registers, work += 4 * live->size;
    for (u32 n = 1; n <= live->size; n++) if (live->first_save - n >= live->saves) visit_dead(frame - n, live->halves[n]);
  }
  // Each page that is read brings its neighbors, and the next collection will be somewhere else.
  if (program.quotes - program.live_words > 128 << 10 && !STRESSING && !program.inspects && !mustKeepNotes) advise((u64)notes + program.live_words, (u64)notes + program.quotes, MADV_DONTNEED);
  // The code is not final yet.
  if (is_prebuilding) known_calls.forget();
  return work;
}

// Later frames have holes, and those of the runtime have no table. This keeps what shows through them from being older than the last collection.
// It ends at a long run of zeros, so it takes no longer than it has taken to write those frames.
OUTLINE UNSANITIZED void wipe_ended_frames(void) {
  constexpr u64 RED_ZONE = 256, STEP = 4 * sizeof(Chunk), LONG_RUN = 4096;
  u64 at = ((u64)currentStackPointer() - RED_ZONE) & -STEP;
  for (u64 end = at - LONG_RUN; at > end && at > STACK_BOTTOM + STACK_GUARD;) {
    auto* chunks = (volatile Chunk*)(at -= STEP);
    if (!hits_of((chunks[0] | chunks[1] | chunks[2] | chunks[3]) != 0)) continue;
    for (u32 n = 0; n < 4; n++) chunks[n] = Chunk {};
    end = at - LONG_RUN;
  }
}

// See reviews.h.
NO_ROOT B is_review_due;
OUTLINE void plan_review(void), review_roots(void);

// Between two turns of the event loop. A job would otherwise find the words of the last one in its holes, and keep all that this has dropped.
// Turns that come faster than a few in a tick of the clock have had no time to make much. Most of those do not even read the clock.
constexpr u64 WIPES_IN_TICK = 8;
NO_ROOT u64 turns_in_tick, tick_of_wipe, used_at_wipe;
OUTLINE void wipe_between_turns(u64 used) {
  timespec now;
  clock_gettime(CLOCK_MONOTONIC_COARSE, &now), used_at_wipe = used;
  if (u64 tick = now.tv_sec + now.tv_nsec; std::exchange(tick_of_wipe, tick) != tick || STRESSING) turns_in_tick = 0;
  if (turns_in_tick < WIPES_IN_TICK && (u64)__builtin_frame_address(0) < HEAP) wipe_ended_frames(), scrub_stack();
}
static void sys_wipe(void) {
  u64 used = state.used_pages * PAGE + state.outside_bytes;
  if (UNLIKELY(is_review_due)) review_roots();
  if (LIKELY(used < 16 << 20) && !STRESSING) return;
  if (++turns_in_tick <= WIPES_IN_TICK || turns_in_tick % 32 == 0 || used != used_at_wipe) wipe_between_turns(used);
}

// This tests the table. A zero stays, since "is_stray" looks at the upper half of an address.
// The inspector may take a page before the collection, which then skips the words of one more frame.
static void poison_stale_words(void) {
  each_stale_word([](P at) { if (UNTYPED(u32, at)) UNTYPED(u32, at) = 0xbad; }, 1);
}
