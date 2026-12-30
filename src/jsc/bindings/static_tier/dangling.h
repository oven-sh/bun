// clang-format off
// For a build with --check and BUN_STATIC_DANGLING=1. It ends the program once anything has an object that its owner has dropped.
// That shares nothing with the proofs, and next to nothing with the collector. See "Dangling references" in DEVELOPING.md.
//
// A cell that is dropped gets a header of its own, and only the collector uses it again. So a reference to it stays recognizable:
// generated code tests each operand, and a search from the roots finds what the program or the runtime has kept without looking at it.

struct Dropped { i32 header; u32 length, tag, pc; };
constexpr i32 DROPPED = 0x6ed00000 | CELL_TAG;
INLINE B is_lent(V v) { return v - (V)dangling.frames < LENT_FRAMES * LENT_SIZE; }
// Takes any word.
static B is_cell(V v) { return is_lent(v) ? (v - (V)dangling.frames) % LENT_SIZE == 0 : v - HEAP < page_top * PAGE - HEAP && page_state[v / PAGE] == USED && start_of_cell(v) == v && !has_storage(*PAGE_OF(v)); }
// A closure that is only called stays in its frame.
INLINE B has_lost_frame(V v) { return v - STACK_BOTTOM < (V)__builtin_frame_address(0) - STACK_BOTTOM; }
INLINE B is_dropped(V v) { return v - (V)dangling.frames < page_top * PAGE - (V)dangling.frames && HEADER(v) == DROPPED && is_cell(v); }

static void print_function(const char* before, u64 pc) {
  if (!is_in_part(pc)) return;
  const u8* note = notes + function_at(pc)[parts.functions];
  u32 name = next_number(note);
  dprintf(2, "%s%.*s()\n", before, name & 1 ? 0 : name >> 1, note);
}
// Of the innermost function of the program but so many, or 0.
static u64 program_counter(u32 skipped = 0) {
  for (auto fp = (const u64*)__builtin_frame_address(0); has_own_caller(fp); fp = (const u64*)*fp)
    if (is_in_part(return_address(fp)) && !skipped--) return return_address(fp);
  return 0;
}
static void begin_report(void) { if (dangling.log) dup2(open(dangling.log, O_WRONLY | O_APPEND), 2); }
[[noreturn]] RARE void report_dropped(V v, const char* what) {
  const Dropped& dropped = *(Dropped*)v;
  begin_report();
  if (is_dropped(v)) dprintf(2, "it had tag %u, in %s\n", dropped.tag, is_lent(v) ? "a frame" : "a cell"), print_function("dropped by ", dropped.pc);
  for (u32 n = 0; n < 6; n++) print_function("now in ", program_counter(n));
  die(what);
}

// All that the image and the runtime lead to has escaped. The stack is no root, since a dead object may well hold a dropped one.
struct DanglingSearch {
  // Each has been reached from the one at that position, or else from a root at that address.
  struct Step { R cell; u32 parent; const void* root; };
  static inline Step* steps;
  static inline u64* seen;
  u32 count = 0, parent = 0;
  const void* root = 0;
  // While a coroutine runs, its frame has dead registers too.
  B skips_coroutines = program_counter();

  void add(V v) {
    if (v == (V)state.pair || has_lost_frame(v) || is_dropped(v)) {
      begin_report();
      for (u32 n = parent; !root; root = steps[n].root, n = steps[n].parent) dprintf(2, "held by one with tag %u\n", TAG(R_P(steps[n].cell)));
      (u64)root - IMAGE < CODE - IMAGE ? dprintf(2, "held by the image at %p\n", root) : dprintf(2, "held by the runtime at %p\n", root);
      report_dropped(v, "a dropped object is still reachable");
    }
    if (v >= HEAP && is_cell(v) && !has_bit(seen, v)) put_bit(seen, v, true), steps[count++] = { (R)v, parent, root };
  }
  void add_all(P at, u64 length) { for (u64 n = 0; n < length; n++) add(UNTYPED(V, at + 8 * n)); }
  // An object must not have taken the storage that was inside of another.
  void add_storage(P at, u64 length) {
    V v = P_V(at), cell = is_lent(v) ? v - (v - (V)dangling.frames) % LENT_SIZE : v - HEAP < page_top * PAGE - HEAP ? start_of_cell(v) : 0;
    length && is_dropped(cell) ? add(cell) : add_all(at, length);
  }
  void add_body(Body* b) {
    if (add(b->proto); b->room) add_storage(R_P(b->slots), SHAPE(b)->count);
    for (auto [key, flags] : std::span(PROPERTIES(SHAPE(b)), SHAPE(b)->count)) add(key & 1 ? Key(0) : key);
  }
  void add_inferred(P p) {
    const Outline& o = OUTLINE_OF(p);
    for (u32 n = 0; n < o.fields; n++) add(follow(p, ((Outline::Step*)R_P(o.steps))[n]));
    for (u32 n = 0; n < o.element_steps; n++)
      for (u64 k = 0; k < LEN(p); k++) add(follow(DATA(p) + k * o.element_size, ((Outline::Step*)R_P(o.steps))[o.fields + n]));
    for (u32 offset : o.tables)
      if (Table* t = offset ? TABLE((TableRef*)(p + offset)) : 0) each_in_table(t, [&](Key key, V value) { add(key & 1 ? Key(0) : key), add(value); });
  }
  void visit(P p) {
    u32 tag = TAG(p);
    if (tag == STRING_TAG && EXTRA(p) & VIEW && ((u64)p < HEAP || !has_no_references(*PAGE_OF(p)))) return is_rope(p) ? add(ROPE(p)->left), add(ROPE(p)->right) : add(OWNER(p));
    if ((u64)p >= HEAP && !has_objects(*PAGE_OF(p))) return;
    if (tag >= SYMBOL_TAG) add_inferred(p);
    else if (tag == CELL_TAG) add_all(p + 8, LEN(p));
    else if (tag >= ARRAY_TAG) add_body((Body*)(p + 16)), tag < I8_TAG ? add_storage(DATA(p), LEN(p)) : is_outside(BYTES_OF(p)) ? (void)0 : add_storage(BYTES_OF(p), 0);
    else if (tag >= FUNCTION_TAG) add_body((Body*)(p + 4)), add_all(p + 24, skips_coroutines && !((Body*)(p + 4))->proto ? 0 : INFO(p)->captures);
    else if (tag >= OBJECT_TAG) {
      if (!is_bodiless(p)) add_body((Body*)(p + 4));
      if (!has_fields(p)) return;
      FieldRange d = range_of_fields(p);
      add_all(p + d.start, d.values);
      for (u32 n = 0; n < d.halves; n++) add(UNTYPED(R, p + d.start + 8 * d.values + 4 * n));
    }
  }
  // Whether it is the low half of a pointer to memory of malloc or mmap. With ASan, far too much is mapped to tell.
  static B is_foreign(const u32* at) {
    return !ASAN_ENABLED && (u64)at % 8 == 0 && at[1] && at[1] < 1 << 16 && !msync((void*)(((u64)at[1] << 32 | *at) & -(u64)getpagesize()), 1, MS_ASYNC);
  }
  // The heap starts where no text looks like an address, which leaves the low halves of numbers.
  void guess(const void* from, const void* to) {
    u32 low = (V)dangling.frames, size = page_top * PAGE - low;
    for (const u32* at = (u32*)((u64)from & -4); at < to; at++) {
      while (at + 8 < to && !hits_of(__builtin_elementwise_min(((Words*)at)[0] - low, ((Words*)at)[1] - low) < size)) at += 8;
      // These have no barrier, so what they have left over may have been freed.
      if ((u64)at - program.results < program.results_size || (u64)at == parts.thrown) continue;
      // The image says where it has numbers, such as the hash of a constructor's name.
      if (*at - low < size && kind_of_word((P)at) == NO_REFERENCE) continue;
      if (*at - low < size && (at[1] & INT32_MAX) - 0x3c000000 >= 0x8000000 && (*at >= dangling.heap || !at[1] || !is_dropped(*at)) && !is_foreign(at)) root = at, add(*at);
    }
  }
  void guess_variables(void) {
    auto span_of = [](auto& variable) { return std::pair((P)&variable, (P)(&variable + 1)); };
    // Nothing reads what these have left over, or they have no references.
    std::pair<P, P> skipped[] = { span_of(kept_piles), span_of(job_loop), span_of(latest_match.piece), span_of(json_steps), span_of(json_leaps), span_of(json_leap_numbers), span_of(copy_plans),
      { KEPT(stop, bss), nullptr } };
    std::ranges::sort(skipped);
    for (P at = KEPT(start, bss); auto [from, to] : skipped) if (at && from >= at) guess(std::exchange(at, to), from);
    guess(KEPT(start, data), KEPT(stop, data));
  }
  void run(void) {
    if (!steps) steps = (Step*)map_room(UPPER / 16 * sizeof(Step)), seen = (u64*)map_room(UPPER / 64);
    for (R* o = (R*)R_P(program.objects); *o; o++) root = R_P(*o), visit(R_P(*o));
    for (u64 at = IMAGE; at < (u64)NEW_SYMBOLS + symbol_bytes; at += CARD) if (was_written(at)) guess((P)at, (P)at + CARD);
    for (R at : std::span(cards_of_build.items, cards_of_build.length)) guess(R_P(at), R_P(at) + CARD);
    guess_variables(), root = &state, add(state.waiter & -4);
    for (auto& recent : recent_texts) root = &recent, add(recent.string);
    for (auto& entry : live_patterns.all) root = &entry, add(entry.pattern);
    if (root = the_bridge; root) {
      for (auto& entry : BRIDGE.long_strings) add(P_V(entry.string));
      for (auto& key : BRIDGE.long_keys) add(P_V(key.string));
      for (auto& text : BRIDGE.crossed_texts.values()) add(P_V(text.string));
      if (auto* all = BRIDGE.received_texts) for (auto& set : all->sets) for (auto& entry : set) add(entry.text);
      for (P p : BRIDGE.shared.values()) add(P_V(p));
    }
    for (root = target_lists; auto& list : target_lists) for (Target t : std::span(list.all.items, list.all.length)) for (V v : { t.holder, t.object }) if (is_dropped(v)) add(v);
    // The collector reads the shapes of these, even if they are dead.
    for (root = unique_bodies; R body : std::span(unique_bodies[0].items, unique_bodies[0].length)) if (body >= HEAP && is_dropped(start_of_cell(body))) add(start_of_cell(body));
    for (root = 0; parent < count; parent++) visit(R_P(steps[parent].cell));
    for (Step& step : std::span(steps, count)) put_bit(seen, step.cell, false);
  }
};
static void search_dangling(void) {
  f64 start = sys_clock(true);
  DanglingSearch().run();
  dangling.time += sys_clock(true) - start;
  if (std::has_single_bit(++dangling.searches) && dangling.named && !dangling.log) dprintf(2, "drops: %lu, searches: %lu in %.0f ms\n", dangling.drops, dangling.searches, dangling.time);
}
// A cache may soon forget what it has. So searches take up to a third of the time, and mostly follow drops of a kind that is seldom.
static void after_drops(void) {
  u32 kind = std::exchange(dangling.kind, 0);
  if (!kind) return;
  u16& visits = dangling_visits[key_hash(kind) % std::size(dangling_visits)];
  if (visits = visits < 8191 ? visits + 1 : 4096; std::has_single_bit(visits) && (visits > 1 ? 8 : 3) * dangling.time < sys_clock(true) + 100) search_dangling();
}
static void mark_dropped(P cell, u64 size) {
  u32 tag = TAG(cell), pc = program_counter();
  if (HEADER(cell) == DROPPED) report_dropped(P_V(cell), "a cell was dropped twice");
  if (u8* is_named = pc && dangling.named ? dangling.named + (function_at(pc) - (u32*)notes) : 0; is_named && !*is_named && (*is_named = true) && !dangling.log) print_function("owner: ", pc);
  dangling.drops++, dangling.kind = (pc * 61 + tag + (tag == STRING_TAG ? 8 * std::bit_width(LEN(cell)) + (EXTRA(cell) & 7) : 0)) | 1u << 31;
  if (FENCING) lift_fences(cell, size);
  memset(cell, 0xdb, size), *(Dropped*)cell = { DROPPED, 0, tag, pc };
}

// The objects of frames are elsewhere on the stack, where each stays as it was dropped for a while. One ends when its slot does, or gets another.
static void end_loan(u32 n) {
  auto [slot, size, cell] = dangling.loans[n];
  std::shift_left(dangling.loans + n, dangling.loans + dangling.lent--, 1);
  dangling.is_taken[(cell - P_R(dangling.frames)) / LENT_SIZE] = false, mark_dropped(R_P(cell), size);
}
INLINE void end_loans_below(void* sp) {
  while (dangling.lent && dangling.loans[dangling.lent - 1].slot < (u64)sp) end_loan(dangling.lent - 1);
}
static V end_loan_of(R cell) {
  for (u32 n = dangling.lent; n--;) if (dangling.loans[n].cell == cell) return end_loan(n), 0;
  return 0;
}
OUTLINE V part_lend_frame(V slot, V size) {
  if (!FINDS_DANGLING) return slot;
  end_loans_below((P)__builtin_frame_address(0) + 16);
  for (u32 n = dangling.lent; n--;) if (auto loan = dangling.loans[n]; loan.slot < slot + size && slot < loan.slot + loan.size) end_loan(n);
  if (dangling.lent == std::size(dangling.loans) || size > LENT_SIZE) return slot;
  while (std::exchange(dangling.is_taken[++dangling.turn % LENT_FRAMES], true)) {}
  P cell = dangling.frames + dangling.turn % LENT_FRAMES * LENT_SIZE;
  return dangling.loans[dangling.lent++] = { (R)slot, (u32)size, P_R(cell) }, HEADER(cell) = 0, P_V(cell);
}
// For each operand. Generated code has no object that is half made here, so this is also where a search starts.
OUTLINE V part_in_use(V v) {
  if (!FINDS_DANGLING) return 0;
  end_loans_below((P)__builtin_frame_address(0) + 16);
  if (v - HEAP < page_top * PAGE - HEAP && TAG(v) == STRING_TAG && EXTRA(v) & VIEW && !is_rope(v)) v = OWNER(v);
  if (has_lost_frame(v) || is_dropped(v)) report_dropped(v, "a dropped object is used");
  return after_drops(), 0;
}
static V drop_piles_for_good(u64 tops) {
  for (u32 pile = 0; pile < PILES; pile++)
    for (u64 n = top_of(pile, tops); n < top_of(pile); n++)
      if (R cell = std::exchange(piles[pile][n], 0); cell && (pile < VIEWS || HEADER(R_P(cell)) & IS_PILED)) mark_dropped(R_P(cell), size_of_cell(cell));
  return state.region = tops, refills = 0;
}
// A collection would otherwise save all that is in use from its drop. What exceptions have left behind fills the piles, though.
static B keep_piles(void) {
  u32 count = 0;
  std::ranges::fill(kept_piles, 0);
  for (u32 pile = 0; pile < PILES; pile++) if (top_of(pile) == limit_of(pile) || (count += top_of(pile)) > std::size(kept_piles) || !program_counter()) return false;
  for (u32 pile = count = 0; pile < PILES; count += top_of(pile++)) std::copy_n(piles[pile], top_of(pile), kept_piles + count);
  return true;
}

static void start_dangling(P frames) {
  dangling.frames = (P)memset(frames, 0, LENT_FRAMES * LENT_SIZE);
  if (getenv(names.statistics)) dangling.named = (u8*)map_room(parts.functions);
  char path[4096] = {};
  if (int fd = readlink(names.self, path, sizeof path - 16) > 0 ? open(strcat(path, ".dangling"), O_RDWR) : -1; fd >= 0) {
    void* flags = posix_fallocate(fd, 0, parts.functions) ? MAP_FAILED : mmap(0, parts.functions, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (close(fd), dangling.log = strdup(path); flags != MAP_FAILED) dangling.named = (u8*)flags;
  }
}
// Before the first cell of a run is made. Each process has other addresses, so a number that happens to be one does not come again.
static void move_heap_for_dangling(void) {
  if (!ASAN_ENABLED && !lean.is_on) allocate_from(page_top = first_own_page = (1ul << 31 >> PAGE_BITS) + 1024 + getpid() % 256), pages_in_gap = 0;
  dangling.heap = page_top * PAGE;
}
