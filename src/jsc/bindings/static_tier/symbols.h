// clang-format off
// Only a key below HEAP is cached, so a new symbol goes behind the image. Once there are many, those that no word points at are used again.

#define NEW_SYMBOLS ((P)IMAGE + program.data_size)
static u64 symbol_bytes;
// The weight of the descriptions since the last search, and no less than that of the heaviest.
static i64 described, longest_description;
// By their distance from NEW_SYMBOLS, in steps of 16 bytes.
static Vector unused_symbols;
// Those that have found no room there. They are cells that are never freed and never move.
NO_ROOT Vector far_symbols;
INLINE P numbered_symbol(u64 n) { return NEW_SYMBOLS + 16 * n; }
// About how many the registry has got since the last search, which it does not keep.
static u64 numbered_symbols;
// A shared shape keeps its keys for good, and a program that makes very many symbols mostly adds each to a few objects.
// So those behind "lasting_bytes" are refused one a few times, which is counted for each. If that was wrong, the limit doubles.
static u64 lasting_bytes = SEGMENT;
static Vector refusals;
static B is_passing_symbol(Key key) {
  u64 offset = key - P_R(NEW_SYMBOLS);
  if (offset < lasting_bytes || offset >= symbol_bytes) return key.word >= HEAP && !(key & 1) && !key_on_heap(key);
  // Many symbols need not mean many keys.
  if (static u32 spare_shapes = 256; spare_shapes) return spare_shapes--, false;
  while (refusals.length <= offset / 16) vector_push(&refusals, 0);
  if (refusals.items[offset / 16]++ < 8) return true;
  return lasting_bytes = 2 * (u64)offset, false;
}
static B is_marked_cell(Address);
INLINE u64 symbol_number(V v) { return (v - (u64)NEW_SYMBOLS) / 16; }
// A bit for each number, up to that of the last far one.
NO_ROOT Vector far_bits;
INLINE B is_far_symbol(u64 n) { return n / 32 < far_bits.length && far_bits.items[n / 32] >> n % 32 & 1; }
INLINE B is_new_symbol(V v) { return v - (u64)NEW_SYMBOLS < symbol_bytes || is_far_symbol(symbol_number(v)); }
// Those that a word of an unknown kind may stand for, or be half of.
UNSANITIZED INLINE void each_symbol_at(P at, P end, auto visit) {
  auto consider = [&](Address p) { if (is_new_symbol(p) && !is_in_canary(at)) visit(p); };
  u32 word = UNTYPED(u32, at);
  if (UNLIKELY(upper_size) && at + 8 <= end && is_upper(UNTYPED(u64, at))) consider(UNTYPED(u64, at));
  if (UNLIKELY(upper_size) && word & 2 && is_upper(upper_address(word))) consider(upper_address(word));
  consider(word);
}
typedef std::vector<bool> SymbolSet;
INLINE SymbolSet no_symbols(void) { return SymbolSet(std::max<u64>(symbol_bytes / 16, 32 * far_bits.length)); }
// Right after a collection, "is_searched" tells the cells that count. False if it has given up.
RARE B note_used_symbols(SymbolSet& is_used, P frame, B (*is_searched)(Address), B has_much_text = false) {
  typedef u32 Words __attribute__((vector_size(256), aligned(1), may_alias));
  u32 first = P_R(NEW_SYMBOLS), size = 16 * is_used.size();
  B has_upper = first + 16 * is_used.size() >= UPPER;
  auto skip = [=](P at, P end) UNSANITIZED {
    while (!has_upper && at + sizeof(Words) <= end && __builtin_reduce_min(*(Words*)at - first) >= size) at += sizeof(Words);
    return at;
  };
  auto scan = [=, &is_used](P at, P end) UNSANITIZED {
    for (; UNLIKELY(has_upper) && at < end; at += 4) each_symbol_at(at, end, [&](Address symbol) { is_used[symbol_number(symbol)] = true; });
    while (at < end) {
      at = skip(at, end);
      for (P stop = at + i64_min(end - at, 4 * sizeof(Words)); at < stop; at += 4) if (u32 offset = UNTYPED(u32, at) - first; UNLIKELY(offset < size) && !is_in_canary(at)) is_used[offset / 16] = true;
    }
  };
  scan(frame, (P)state.stack_top);
  scan((P)IMAGE, NEW_SYMBOLS);
  scan((P)links_of_attic().data(), (P)std::to_address(links_of_attic().end()));
  auto scan_heap = [&](B of_text) {
    for (u64 n = FIRST_PAGE; (n = past_gap(n)) < page_top; n++)
      if (Page& page = state.pages[n]; page_state[n] == USED && is_searched && page.size) {
        if (skip(PAGE_START(n), PAGE_START(n + 1)) == PAGE_START(n + 1)) continue;
        for (P cell = PAGE_START(n); cell < PAGE_START(n) + page.carved; cell += page.size) if (is_searched(P_R(cell))) scan(cell, cell + page.size);
      } else if (page_state[n] == USED && of_text == (has_much_text && TAG(PAGE_START(state.pages[n].size ? n : state.pages[n].head)) == STRING_TAG)) {
        // A V may lie across two pages of a cell.
        scan(PAGE_START(n), PAGE_START(n + 1) + 4 * (has_upper && !page.size && n + 1 < page.head + state.pages[page.head].count));
      }
  };
  if (scan_heap(false); has_much_text) {
    // Without the pages that start with a string, it may already be clear that there is little to free. The next search can then wait.
    if (8 * (i64)(std::count(is_used.begin(), is_used.begin() + symbol_bytes / 16, false) + far_symbols.length - unused_symbols.length) * longest_description < described)
      return described = -i64_min(state.used_pages, (last_page_limit() - FIRST_PAGE - state.used_pages) / 8) * (i64)PAGE / 2, false;
    scan_heap(true);
  }
  return true;
}
// Any number in a message may be the id of one.
INLINE void each_symbol_under_way(auto visit) {
  for (auto items : { BRIDGE.outgoing.span(), BRIDGE.incoming.subspan(std::min<u64>(BRIDGE.taken, BRIDGE.incoming.size())) })
    for (auto item : items) if (Address own = item.number >= 1 && item.number <= INT32_MAX ? BRIDGE.own_symbols.get(item.number) : 0; is_new_symbol(own)) visit(own);
}
// Nobody can tell if a symbol of the engine arrives as another one the next time, once the program has lost the first.
RARE void unpair_symbols(SymbolSet& is_used) {
  each_symbol_under_way([&](Address own) { is_used[symbol_number(own)] = true; });
  BRIDGE.own_symbols.removeIf([&](auto& pair) {
    if (!is_new_symbol(pair.value) || is_used[symbol_number(pair.value)]) return false;
    if (auto* theirs = BRIDGE.symbols.take(table_key(pair.key))) BRIDGE.symbol_ids.remove(theirs), JSC::gcUnprotect(theirs);
    return BRIDGE.own_symbol_ids.remove(pair.value), true;
  });
}
// About how many new symbols have become weak keys since the last search, and the size of the heap at which to look for dead ones.
// A library that tries whether they can be makes one or two.
constexpr u64 MIN_WEAKENED = 8;
static u64 weakened_symbols, weak_symbols_due = 256;
// Or that many, since a few survivors on each page would put it off.
static u64 most_weakened = 1 << 15;
// What waits for the end of a symbol goes only later, so a limit of twice the heap would never come down.
INLINE void lower_weak_symbols_due(void) { weak_symbols_due = std::min<u64>(weak_symbols_due, pages_in_use() + pages_in_use() / 2 + 256); }
// The other way round, since a pair keeps the weak entries of its symbol.
RARE void unpair_lost_symbols(void) {
  auto& vm = BRIDGE.realm->vm();
  HashSet<u32> kept;
  each_symbol_under_way([&](Address own) { kept.add(BRIDGE.own_symbol_ids.get(own)); });
  each_weak_key([&](JSC::JSCell* key) { if (u32 id = key->isSymbol() ? BRIDGE.symbol_ids.get(JSC::asSymbol(key)) : 0) kept.add(id); }, INT64_MAX);
  // The key of a property is not a cell.
  WTF::Vector<std::pair<u32, Ref<WTF::SymbolImpl>>> loosened;
  for (auto& pair : BRIDGE.own_symbols)
    if (auto* theirs = is_new_symbol(pair.value) && !kept.contains(pair.key) ? BRIDGE.symbols.take(table_key(pair.key)) : nullptr)
      loosened.append({ pair.key, theirs->uid() }), BRIDGE.symbol_ids.remove(theirs), JSC::gcUnprotect(theirs);
  vm.heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
  for (auto& [id, uid] : loosened)
    if (uid->hasOneRef()) BRIDGE.own_symbol_ids.remove(BRIDGE.own_symbols.take(id)), weak_symbols_due = 0;
    else add_symbol(JSC::Symbol::create(vm, uid.get()), id);
  BRIDGE.lasting_symbols = BRIDGE.own_symbols.size(), BRIDGE.may_have_lost_symbols = false;
}
// If there are that many new ones, and they may be worth a collection of the engine.
static void suspect_pairs(u64 least) {
  if (u64 pairs = the_bridge ? BRIDGE.symbols.size() : 0; pairs && pairs > 2 * BRIDGE.lasting_symbols + least)
    BRIDGE.may_have_lost_symbols = 4 * (pages_in_use() * PAGE + 256 * pairs) > engine_size();
}
static void drop_symbol_entries(void), note_symbol_targets(SymbolSet&);
RARE void find_unused_symbols(B has_much_text = false, u32 reason = FULLY) {
  B has_weak_symbols = weakened_symbols >= MIN_WEAKENED;
  if (has_weak_symbols) drop_symbol_entries(), weakened_symbols = 0, has_much_text = false, reason = FULLY;
  u64 earlier = collections;
  if (!has_much_text) collect(AMID_OBJECT | reason);
  if (has_weak_symbols) weak_symbols_due = UINT64_MAX, lower_weak_symbols_due();
  SymbolSet is_used = no_symbols();
  note_symbol_targets(is_used);
  if (!note_used_symbols(is_used, (P)__builtin_frame_address(0), collections != earlier ? is_marked_cell : nullptr, has_much_text)) return;
  if (the_bridge) unpair_symbols(is_used);
  if (has_weak_symbols) suspect_pairs(4 * MIN_WEAKENED);
  described = unused_symbols.length = numbered_symbols = 0;
  for (u64 n = 0; n < refusals.length; n++) refusals.items[n] *= is_used[n];
  auto sweep = [&](u64 n) { if (!is_used[n]) vector_push(&unused_symbols, n), memset(numbered_symbol(n) + 4, 0, 12); };
  for (u32 n : std::span(far_symbols.items, far_symbols.length)) sweep(n);
  for (u64 n = symbol_bytes / 16; n--;) sweep(n);
  if (has_weak_symbols) most_weakened = (1 << 15) + 2 * (symbol_bytes / 16 + far_symbols.length - unused_symbols.length) + marked_bytes / 512;
}
// The marker reads 64 bits for each field, even for the last one.
static B provide_symbols(u64 bytes) {
  NO_ROOT u64 end;
  return provide_up_to(end = end ?: (u64)NEW_SYMBOLS, std::min((u64)NEW_SYMBOLS + bytes + sizeof(R), WIDE_UNITS));
}
static void add_far_symbols(P example, u32 count) {
  while (count--) {
    auto blank = [](u64 size) { return (P)memset(new_cell(size, true), 0, size); };
    P symbol = upper_size ? nullptr : blank(16);
    // A key of the upper heap is at a multiple of 32, like all the cells of its page. That heap may just have begun.
    if (upper_size) symbol = blank(32);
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
  B is_full = NEW_SYMBOLS + symbol_bytes >= (P)end_of_symbols() || (program.acts_large && may_go_outside() && !FENCING);
  u64 least = is_prebuilding && !CHECKING ? 1 << 20 : 0, all_bytes = symbol_bytes + 16 * far_symbols.length;
  // One that the engine or the registry has too takes far more room.
  u64 paired = 128 * (numbered_symbols + (the_bridge ? BRIDGE.own_symbols.size() : 0)), searched = ((page_top - FIRST_PAGE - pages_in_gap) * PAGE + program.data_size) / 16;
  if (is_full ? is_prebuilding || all_bytes > used_bytes + used_bytes / 2 + (8 << 20) : INSPECTS(THE_REST) || symbol_bytes >= 2 * used_bytes + least + searched - std::min(paired, searched - searched / 8)) {
    // Old garbage would keep symbols, whose descriptions would make the heap grow, with room for more garbage.
    B is_thorough = is_full || used_bytes > live_bytes + symbol_bytes / 8 || (symbol_bytes < 1 << 20 && (u64)marked_bytes < 6 * symbol_bytes);
    find_unused_symbols(false, is_thorough ? FULLY : 0);
    used_bytes = all_bytes - 16 * unused_symbols.length;
    if (is_thorough || used_bytes < live_bytes) live_bytes = used_bytes;
    if (unused_symbols.length) return;
  }
  if (is_full && !is_prebuilding) return add_far_symbols(example, PAGE / 16);
  if (is_prebuilding) lasting_bytes = symbol_bytes + 2 * SEGMENT;
  if (is_full || !provide_symbols(symbol_bytes + SEGMENT)) die("out of memory: too many symbols");
}
// It may still have the fields of an earlier one.
INLINE P take_symbol(P example) {
  P symbol = NEW_SYMBOLS + (unused_symbols.length ? 16ul * unused_symbols.items[--unused_symbols.length] : (symbol_bytes += 16) - 16);
  if (HEADER(symbol) != HEADER(example)) memset(symbol, 0, 16);
  HEADER(symbol) = HEADER(example);
  return symbol;
}
INLINE B lacks_symbols(void) { return !unused_symbols.length && !(symbol_bytes % SEGMENT); }
// A pair or a weak entry may keep any amount in either heap, so their number does not tell when to search. These are the ones since the last look.
NO_ROOT u32 new_ties;
constexpr u32 MANY_TIES = 64;
RARE void review_ties(void) {
  NO_ROOT u64 least;
  NO_ROOT B was_in_vain;
  if (new_ties = 0; !is_connected()) return;
  auto size = [] { return pages_in_use() * PAGE + engine_size(); };
  if (least = std::min(least ?: UINT64_MAX, size()); size() < least + (was_in_vain ? 3 * least : least / 2) + (32 << 20)) return;
  u64 unused = unused_symbols.length;
  find_unused_symbols(), BRIDGE.may_have_lost_symbols = true, least = size(), was_in_vain = unused_symbols.length < unused + MANY_TIES / 4;
  // The next message then frees the handles and wrappers that they have kept.
  if (!was_in_vain && BRIDGE.page_limit != UINT64_MAX) BRIDGE.page_limit = 0;
}
OUTLINE P search_and_take_symbol(P example, B has_much_text) {
  __builtin_unwind_init();
  if (new_ties >= MANY_TIES) review_ties();
  if (has_much_text) find_unused_symbols(true);
  if (STRESSING && stress.seed && stress.credit > 0 && !unused_symbols.length && !stress.below(4)) find_unused_symbols(), stress.credit -= (program.data_size + state.used_pages * PAGE) / 16;
  if (lacks_symbols()) add_symbols(example);
  return take_symbol(example);
}
// For a description. A symbol that is a key may stay for good, so a short part of a long text is copied. Null for any other.
static P str_apart(P s) {
  if (LIKELY(!(EXTRA(s) & VIEW)) || LEN(s) > MAX_COPIED || LEN(R_P(OWNER(s))) <= 64) return 0;
  // With that many symbols for one text, their number is a good enough measure.
  NO_ROOT u64 latest, count;
  if (count = std::exchange(latest, P_V(R_P(OWNER(s)))) == P_V(R_P(OWNER(s))) ? count + 1 : 0; count > LEN(R_P(OWNER(s))) / 16) return 0;
  P copy = str_new(LEN(s), IS_WIDE(s));
  return str_copy(copy, 0, s), copy;
}
// A longer part keeps its whole text. Many may share that, so no more of it counts than has been allocated.
OUTLINE i64 weight_of_description(P s) {
  NO_ROOT i64 counted;
  NO_ROOT V latest;
  P whole = EXTRA(s) & VIEW && !is_rope(s) ? R_P(OWNER(s)) : s;
  i64 kept = std::exchange(latest, P_V(whole)) == P_V(whole) ? 0 : (i64)LEN(whole) << (IS_WIDE(whole) + (is_rope(s) || EXTRA(whole) & BUFFER));
  counted = i64_max(counted, state.allocated - (i64)(state.used_pages * PAGE));
  counted += kept = i64_min(kept, i64_max(state.allocated - counted, 0));
  return i64_max(kept, LEN(s));
}
static P symbol_new(P example, P description) {
  // One that many symbols share takes no room of its own.
  if (static P latest; UNLIKELY(LEN(description) > 64) && std::exchange(latest, description) != description) {
    i64 weight = weight_of_description(description);
    longest_description |= weight;
    if ((described += weight) > (8 << 20) + (i64)((state.used_pages * PAGE + program.data_size) / 4)) return search_and_take_symbol(example, true);
  }
  return UNLIKELY(STRESSING || lacks_symbols() || new_ties >= MANY_TIES) ? search_and_take_symbol(example, false) : take_symbol(example);
}
// The new one at that distance in steps of 16 bytes, or undefined if that is not in use.
static P symbol_behind(P example, i64 distance) {
  numbered_symbols += !distance;
  u64 offset = (P_R(example) / 16 + distance) * 16 - P_R(NEW_SYMBOLS);
  P symbol = NEW_SYMBOLS + offset;
  return (offset < symbol_bytes || is_far_symbol(offset / 16)) && HEADER(symbol) == HEADER(example) && (UNTYPED(u32, symbol + 4) || UNTYPED(u64, symbol + 8)) ? symbol : 0;
}
// It is about to be a target, or the key of a weak entry, whose value may be large.
OUTLINE P symbol_weaken(P symbol) {
  __builtin_unwind_init();
  static u64 latest = -1;
  if (u64 n = symbol_number(P_V(symbol)); is_new_symbol(P_V(symbol)) && std::exchange(latest, n) != n) weakened_symbols++, new_ties++;
  if (weakened_symbols < MIN_WEAKENED || is_prebuilding) return symbol;
  suspect_pairs(8192 + 8 * state.used_pages);
  if (lower_weak_symbols_due(); pages_in_use() > weak_symbols_due || weakened_symbols > most_weakened) find_unused_symbols();
  return symbol;
}
static P symbol_pair(P symbol, i64 id) { return new_ties++, BRIDGE.own_symbols.set(id, P_R(symbol)), BRIDGE.own_symbol_ids.set(P_R(symbol), id), symbol; }
// Or undefined.
static P symbol_with_id(P, i64 id) { return R_P(BRIDGE.own_symbols.get(id)); }
static void host_symbol(P symbol) {
  u32 id = BRIDGE.own_symbol_ids.get(P_R(symbol));
  if (!id) symbol_pair(symbol, id = new_symbol_id());
  host_number(id);
}
// The symbols are the first objects of the image. Undefined behind the last one.
static P symbol_at(P example, u64 n) {
  P o = R_P(((R*)R_P(program.objects))[n]);
  return o && TAG(o) == TAG(example) ? o : 0;
}
