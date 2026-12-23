// clang-format off
// Only a key below HEAP is cached, so a new symbol goes behind the image. Once there are many, those that no word points at are used again.

#define NEW_SYMBOLS ((P)IMAGE + program.data_size)
static u64 symbol_bytes;
// The length of the descriptions since the last search, and no less than that of the longest.
static i64 described, longest_description;
// By their distance from NEW_SYMBOLS, in steps of 16 bytes.
static Vector unused_symbols;
// Those that have found no room there. They are cells that are never freed and never move.
NO_ROOT Vector far_symbols;
INLINE P numbered_symbol(u64 n) { return NEW_SYMBOLS + 16 * n; }
// A bit for each number, up to that of the last far one.
NO_ROOT Vector far_bits;
INLINE B is_far_symbol(u64 n) { return n / 32 < far_bits.length && far_bits.items[n / 32] >> n % 32 & 1; }
// A shared shape keeps its keys for good, and a program that makes very many symbols mostly adds each to a few objects.
// So those behind "lasting_bytes" are refused one a few times, which is counted for each. If that was wrong, the limit doubles.
static u64 lasting_bytes = SEGMENT;
static Vector refusals;
static B is_passing_symbol(Key key) {
  u32 offset = key - P_R(NEW_SYMBOLS);
  if (offset < lasting_bytes || offset >= symbol_bytes) return key >= HEAP && !(key & 1) && !key_on_heap(key);
  // Many symbols need not mean many keys.
  if (static u32 spare_shapes = 256; spare_shapes) return spare_shapes--, false;
  while (refusals.length <= offset / 16) vector_push(&refusals, 0);
  if (refusals.items[offset / 16]++ < 8) return true;
  return lasting_bytes = 2 * (u64)offset, false;
}
static B is_marked_cell(R);
RARE void find_unused_symbols(B has_much_text = false, u32 reason = FULLY) {
  u64 earlier = collections;
  if (!has_much_text) collect(AMID_OBJECT | reason);
  WTF::Vector<B> is_used(symbol_bytes / 16, [](size_t) { return false; });
  typedef u32 Words __attribute__((vector_size(256), aligned(1), may_alias));
  u32 first = P_R(NEW_SYMBOLS), size = symbol_bytes;
  auto skip = [=](P at, P end) UNSANITIZED {
    while (at + sizeof(Words) <= end && __builtin_reduce_min(*(Words*)at - first) >= size) at += sizeof(Words);
    return at;
  };
  std::vector<bool> is_seen(far_symbols.length ? 1 << 28 : 0);
  auto scan = [=, &is_used, &is_seen](P at, P end) UNSANITIZED {
    for (P p = at; UNLIKELY(far_symbols.length) && p < end; p += 4) is_seen[UNTYPED(u32, p) / 16] = true;
    while (at < end) {
      at = skip(at, end);
      for (P stop = at + i64_min(end - at, 4 * sizeof(Words)); at < stop; at += 4) if (u32 offset = UNTYPED(u32, at) - first; UNLIKELY(offset < size)) is_used[offset / 16] = true;
    }
  };
  scan((P)__builtin_frame_address(0), (P)state.stack_top);
  scan((P)IMAGE, NEW_SYMBOLS);
  auto scan_heap = [&](B of_text) {
    for (u64 n = FIRST_PAGE; (n = past_gap(n)) < page_top; n++)
      if (Page& page = state.pages[n]; page_state[n] == USED && collections != earlier && page.size) {
        if (!far_symbols.length && skip(PAGE_START(n), PAGE_START(n + 1)) == PAGE_START(n + 1)) continue;
        for (P cell = PAGE_START(n); cell < PAGE_START(n) + page.carved; cell += page.size) if (is_marked_cell(P_R(cell))) scan(cell, cell + page.size);
      } else if (page_state[n] == USED && of_text == (has_much_text && TAG(PAGE_START(state.pages[n].size ? n : state.pages[n].head)) == STRING_TAG)) scan(PAGE_START(n), PAGE_START(n + 1));
  };
  if (scan_heap(false); has_much_text) {
    // Without the pages that start with a string, it may already be clear that there is little to free. The next search can then wait.
    if (8 * (i64)(std::ranges::count(is_used, false) + far_symbols.length - unused_symbols.length) * longest_description < described)
      return (void)(described = -i64_min(state.used_pages, (PAGE_LIMIT - FIRST_PAGE - state.used_pages) / 8) * (i64)PAGE / 2);
    scan_heap(true);
  }
  described = unused_symbols.length = 0;
  for (u64 n = 0; n < refusals.length; n++) refusals.items[n] *= is_used[n];
  for (u32 n : std::span(far_symbols.items, far_symbols.length))
    if (P s = numbered_symbol(n); !is_seen[P_R(s) / 16] && !is_seen[(u32)P_V(s) / 16]) vector_push(&unused_symbols, n), memset(s + 4, 0, 12);
  for (u64 n = is_used.size(); n--;) if (!is_used[n]) vector_push(&unused_symbols, n), memset(NEW_SYMBOLS + 16 * n + 4, 0, 12);
}
static void add_far_symbols(P example, u32 count) {
  while (count--) {
    P symbol = (P)memset(new_cell(16, true), 0, 16);
    HEADER(symbol) = HEADER(example);
    u64 n = (symbol - NEW_SYMBOLS) / 16;
    for (Vector* list : { &far_symbols, &unused_symbols }) vector_push(list, n);
    while (far_bits.length <= n / 32) vector_push(&far_bits, 0);
    far_bits.items[n / 32] |= 1u << n % 32;
  }
}
RARE void add_symbols(P example) {
  // After the last search, and after the last one with a full collection.
  static u64 used_bytes, live_bytes;
  B is_full = NEW_SYMBOLS + symbol_bytes >= (P)WIDE_UNITS || (program.acts_large && may_go_outside() && !FENCING);
  u64 least = is_prebuilding && !CHECKING ? 1 << 20 : 0, all_bytes = symbol_bytes + 16 * far_symbols.length;
  if (is_full ? is_prebuilding || all_bytes > used_bytes + used_bytes / 2 + (8 << 20) : INSPECTS(THE_REST) || symbol_bytes >= 2 * used_bytes + least + ((page_top - FIRST_PAGE - pages_in_gap) * PAGE + program.data_size) / 16) {
    // Old garbage would keep symbols, whose descriptions would make the heap grow, with room for more garbage.
    B is_thorough = is_full || used_bytes > live_bytes + symbol_bytes / 8 || (symbol_bytes < 1 << 20 && (u64)marked_bytes < 6 * symbol_bytes);
    find_unused_symbols(false, is_thorough ? FULLY : 0);
    used_bytes = all_bytes - 16 * unused_symbols.length;
    if (is_thorough || used_bytes < live_bytes) live_bytes = used_bytes;
    if (unused_symbols.length) return;
  }
  if (is_full && !is_prebuilding) return add_far_symbols(example, PAGE / 16);
  if (is_prebuilding) lasting_bytes = symbol_bytes + 2 * SEGMENT;
  // The marker reads 64 bits for each field, even for the last one.
  if (is_full || mprotect(NEW_SYMBOLS + symbol_bytes, SEGMENT + sizeof(R), PROT_READ | PROT_WRITE)) die("out of memory: too many symbols");
}
// It may still have the fields of an earlier one.
INLINE P take_symbol(P example) {
  P symbol = NEW_SYMBOLS + (unused_symbols.length ? 16ul * unused_symbols.items[--unused_symbols.length] : (symbol_bytes += 16) - 16);
  if (HEADER(symbol) != HEADER(example)) memset(symbol, 0, 16);
  HEADER(symbol) = HEADER(example);
  return symbol;
}
INLINE B lacks_symbols(void) { return !unused_symbols.length && !(symbol_bytes % SEGMENT); }
OUTLINE P search_and_take_symbol(P example, B has_much_text) {
  __builtin_unwind_init();
  if (has_much_text) find_unused_symbols(true);
  if (STRESSING && stress.seed && stress.credit > 0 && !unused_symbols.length && !stress.below(4)) find_unused_symbols(), stress.credit -= (program.data_size + state.used_pages * PAGE) / 16;
  if (lacks_symbols()) add_symbols(example);
  return take_symbol(example);
}
static P symbol_new(P example, P description) {
  // One that many symbols share takes no room of its own.
  if (static P latest; UNLIKELY(LEN(description) > 64) && std::exchange(latest, description) != description) {
    longest_description |= LEN(description);
    if ((described += LEN(description)) > (8 << 20) + (i64)((state.used_pages * PAGE + program.data_size) / 4)) return search_and_take_symbol(example, true);
  }
  return UNLIKELY(STRESSING || lacks_symbols()) ? search_and_take_symbol(example, false) : take_symbol(example);
}
// The new one at that distance, or undefined if that is not in use.
static P symbol_behind(P example, i64 distance) {
  u32 offset = example + distance - NEW_SYMBOLS;
  P symbol = NEW_SYMBOLS + offset;
  return (offset < symbol_bytes || is_far_symbol(offset / 16)) && !(offset % 16) && HEADER(symbol) == HEADER(example) && (UNTYPED(u32, symbol + 4) || UNTYPED(u64, symbol + 8)) ? symbol : 0;
}
// The symbols are the first objects of the image. Undefined behind the last one.
static P symbol_at(P example, u64 n) {
  P o = R_P(((R*)R_P(program.objects))[n]);
  return o && TAG(o) == TAG(example) ? o : 0;
}
