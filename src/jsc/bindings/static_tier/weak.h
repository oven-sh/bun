// clang-format off
// What a collection does not take for a reference: the keys of weak collections, the targets of weak references, and the tables of the bridge.
//
// A weak collection in parts is a table that the marker knows by its shape. In other programs it is a Map whose two arrays are listed here.
// A full collection overwrites their dead entries, and "sweep" in runtime/library.js takes those out later.

// It equals no value. A comparison may read its tag, which is that of no class.
constexpr V DEAD_KEY = STATE + offsetof(State, mask);
static void weak_watch(P keys, P values) { vector_push(&weak_lists, P_R(keys)), vector_push(&weak_lists, P_R(values)); }
struct Elements {
  static constexpr Outline::Step ANY_VALUE {};
  P data;
  u64 size = 8;
  std::span<const Outline::Step> steps { &ANY_VALUE, 1 };
  Elements(P list) : data(DATA(list)) {
    if (auto& o = OUTLINE_OF(list); !is_dynamic(list)) size = o.element_size, steps = { (Outline::Step*)R_P(o.steps) + o.fields, o.element_steps };
  }
  P at(u64 n) { return data + n * size; }
  V first(u64 n) { return steps.empty() ? 0 : follow(at(n), steps[0]); }
  // A list of symbols has no steps.
  V key(u64 n) { return steps.empty() && size >= 4 ? +UNTYPED(R, at(n)) : first(n); }
  // Of a list that has a single reference in each element.
  void set(u64 n, V o) { size == 4 ? (void)(UNTYPED(R, at(n)) = o) : (void)(UNTYPED(V, at(n)) = o); }
  void each(u64 n, auto visit) { for (auto step : steps) visit(follow(at(n), step)); }
};
// Takes a list with a pattern, and puts in its place one that is still alive and has the hash of that source and those flags, if there is any.
static void re_share(P list, P source, P flags, u64 is_new) {
  NO_ROOT u64 misses;
  if (!is_indexed(list) || (is_new ? saves_room && !is_worth_a_look(misses) : !live_patterns.count)) return;
  Elements elements(list);
  u32 hash = (31 * str_hash(source) + str_hash(flags)) << 1 | 1;
  V pattern = elements.first(0);
  // Only the collector may free it.
  if (elements.steps.size() != 1 || elements.size > 8 || !V_is_ref(pattern) || pattern < first_own()) return;
  auto& entry = (live_patterns.make_room(), live_patterns.find(hash));
  if (!entry.pattern && !is_new) return;
  if (!entry.pattern) live_patterns.count++, live_patterns.taken += !entry.hash, entry = { pattern, hash }, vector_push(&live_patterns.young, hash);
  else if (SHORT_TAG(R_P(entry.pattern)) == SHORT_TAG(pattern)) elements.set(0, entry.pattern), note_store(DATA(list)), misses = 0;
}
static B re_shares(void) { return saves_room; }
static B weak_is_dead(P key) { return (V)key == DEAD_KEY; }
// Or -1.
static i64 weak_next_dead(P list, u64 from) {
  // Or the room that dead entries take would put off the collection that finds them.
  if (!from && LEN(list) >= 4096 && 256l * LEN(list) > full_work) collect(FULLY);
  for (Elements keys(list); from < LEN(list); from++) if (keys.key(from) == DEAD_KEY) return from;
  return -1;
}
// Fills a table of a Map with those of the first entries of another that are not deleted. They may be the same.
static void weak_link(P table, P old, u64 length) {
  u32 buckets = LEN(table) / 3, count = 0;
  i32 *heads = (i32*)BYTES_OF(table), *to = heads + buckets, *from = (i32*)BYTES_OF(old) + LEN(old) / 3;
  if (table == old) memset(heads, 0, 4ul * buckets);
  for (i32* end = from + 2 * std::min<u64>(length, LEN(old) / 3); from < end && count < buckets; from += 2)
    if (i32 hash = *from; hash >= 0) to[0] = hash, to[1] = std::exchange(heads[hash & (buckets - 1)], ++count), to += 2;
}

// Arrays that look empty while a collection marks.
struct Hidden { R list; u32 length; };
static Hidden hide(Marker& m, R list) { return m.set(m.storage_of(R_P(list))), Hidden { list, std::exchange(LEN(R_P(list)), 0) }; }
static std::span<Hidden> hidden_lists;
// An entry holds its value once its key is marked. "values" is 0 in a table. For a place in the lists of targets.h, so is "keys", and "at" is its code.
struct Waiting {
  R key, keys, values;
  u32 at;
  P place(void) { return DATA(R_P(keys)) + 8ul * at; }
  void each_value(auto visit) { LIKELY(keys.word) ? Elements(R_P(values ?: keys)).each(at + !values, visit) : at & 1 ? visit(+target_of_code(at).object) : (void)0; }
};
// Which objects would be dead but for these arrays. "answer" is called when all else is marked.
static struct Question {
  Hidden lists[1];
  WTF::Function<void(Marker&, std::span<Waiting>)> answer;
}* question;
static void ask(Question asked) { question = &asked, collect(FULLY), question = nullptr; }

// The marker does not see symbols. So it sets aside the entries of those that are not known to be in use, and notes what only their values lead to.
static struct SymbolSearch {
  SymbolSet is_used;
  WTF::Vector<Waiting> entries {};
  // As "live_bits", from "first_own" on.
  WTF::Vector<u64> aside {};
  B is_aside(Address cell) {
    u64 n = (cell - first_own()) / GRANULE;
    return n / 64 < aside.size() && aside[n / 64] >> n % 64 & 1;
  }
  UNSANITIZED void scan(P at, u64 size) {
    for (P end = at + size; at + 4 <= end; at += 4) each_symbol_at(at, end, [&](Address symbol) { is_used[symbol_number(symbol)] = true; });
  }
  // The values of these entries, and the small cells that have been marked since "aside" was copied. What this misses takes another round.
  void follow(std::span<const Waiting> ready, std::span<const u64> bits) {
    for (Waiting w : ready) if (Elements values(R_P(w.values ?: w.keys)); values.size) scan(values.at(w.at + !w.values), values.size);
    for (u64 n = 0; n < bits.size(); n++)
      for (u64 added = bits[n] & ~aside[n]; added; added &= added - 1)
        // A cell may start in the middle of a granule.
        if (Address last = first_own() + (64 * n + std::countr_zero(added) + 1) * GRANULE - 1; PAGE_OF(last)->size && !has_no_references(*PAGE_OF(last))) scan(R_P(start_of_cell(last)), PAGE_OF(last)->size);
  }
}* symbol_search;
static void clear_entry(Waiting w) {
  Elements keys(R_P(w.keys)), values(R_P(w.values ?: w.keys));
  if (w.values) UNTYPED(R, keys.at(w.at)) = DEAD_KEY, memset(values.at(w.at), 0, values.size);
  // An array of the image may have been visited twice.
  else if (keys.first(w.at) != HOLE) remove_entry(w.keys, keys.at(w.at), 1);
}
// A full collection has to follow before any symbol is used again, since a weak reference may still lead to one of the values.
RARE void drop_symbol_entries(void) {
  SymbolSearch search { no_symbols() };
  // The engine may still have these.
  if (the_bridge) for (Address own : BRIDGE.own_symbols.values()) if (is_new_symbol(own)) search.is_used[symbol_number(own)] = true;
  auto is_used = [&](Waiting w) -> B { return search.is_used[symbol_number(w.key)]; };
  auto is_searched = [](Address cell) { return is_marked_cell(cell) && !symbol_search->is_aside(cell); };
  B has_targets = note_shown_symbols(search.is_used);
  symbol_search = &search;
  // Each round follows some more steps from a value to a key. The last takes all values for alive.
  for (u32 rounds = 6; rounds--;) {
    search.entries.shrink(0), collect(AMID_OBJECT | FULLY);
    if (search.entries.isEmpty() && !has_targets) break;
    if (!rounds) search.aside.clear();
    WTF::Vector<std::pair<P, u32>> blanked;
    blanked.reserveInitialCapacity(search.entries.size());
    auto blank = [&](R list, u32 at) {
      Elements all(R_P(list));
      for (P word = all.at(at); word + 4 <= all.at(at + 1); word += 4)
        each_symbol_at(word, all.at(at + 1), [&](Address) { if (u32 was = UNTYPED(u32, word)) blanked.append({ word, was }), UNTYPED(u32, word) = 0; });
    };
    for (Waiting w : search.entries) if (blank(w.keys, w.at); rounds) blank(w.values ?: w.keys, w.at + !w.values);
    note_used_symbols(search.is_used, (P)__builtin_frame_address(0), is_searched);
    for (auto [word, was] : blanked) UNTYPED(u32, word) = was;
    // Their values have not been searched, and may lead to a target.
    if (!has_targets && std::ranges::all_of(search.entries, is_used)) break;
    if (rounds && std::ranges::any_of(search.entries, is_used)) continue;
    for (rounds = 0; Waiting w : search.entries) if (!is_used(w)) clear_entry(w);
    each_symbol_target([&](u32 code, Target t) { if (!search.is_used[symbol_number(t.object)]) clear_target(code); });
    // Such a target could bring back a symbol without its entries.
    auto& targets = target_lists[OF_REFERENCES].all;
    for (u32 at = 0; at < targets.length; at++) if (search.is_aside(targets.items[at].object)) clear_target(code_of_place(OF_REFERENCES, at, false));
  }
  symbol_search = nullptr;
}

// See joint.h. The second takes what sifts, and what goes on marking. That takes whether a key should mark its value at once from then on, which needs a table.
OUTLINE void begin_joint(Marker&), end_joint(Marker&, const List<Waiting>&, const WTF::ScopedLambda<void()>&, const WTF::ScopedLambda<void(B)>&);
static void hide_weak_lists(Marker& m) {
  if (question || symbol_search) m.idle_limit = 0;
  if (UNLIKELY(is_connected())) begin_joint(m);
  if (m.is_young()) return;
  hidden_lists = { (Hidden*)Scratch::malloc(weak_lists.length * sizeof(Hidden)), weak_lists.length };
  for (u64 n = 0; n < weak_lists.length; n++) hidden_lists[n] = hide(m, weak_lists.items[n]);
  if (question) for (Hidden& h : question->lists) if (h.list) h = hide(m, h.list);
}
static void show_weak_lists(Marker& m) {
  static u64 old;
  for (Hidden h : std::exchange(hidden_lists, {})) LEN(R_P(h.list)) = m.is_dead(h.list) ? 0 : h.length;
  for (u64 n = old *= m.keeps_marks(); n < weak_lists.length; n += 2)
    if (R keys = weak_lists.items[n], values = weak_lists.items[n + 1]; !m.is_dead(keys) && !m.is_dead(values)) weak_lists.items[old++] = keys, weak_lists.items[old++] = values;
  weak_lists.length = old;
}
OUTLINE void sift(Marker&, List<Waiting>&, List<Hidden*>&, const WTF::ScopedLambda<void()>&);
// A target waits for its WeakRef if that keeps it, and otherwise for itself.
OUTLINE void list_targets(Marker& m, ShownTargets& shown, List<Waiting>& waiting) {
  u64 most = waiting.size() + target_lists[OF_REFERENCES].count(m) + target_lists[OF_REGISTRIES].count(m);
  for (u32 n : { OF_REFERENCES, OF_REGISTRIES })
    target_lists[n].each(m, [&](u32 at, Target t) {
      if (!m.is_dead(t.object)) return;
      B is_kept = (!clears_targets && !HAS_PARTS) || (n == OF_REFERENCES && shown.keeps(t.stamp, t.object));
      // Its smaller versions would not be freed.
      if (UNLIKELY(waiting.size() == waiting.capacity()) && waiting.size() > most / 16) waiting.reserveCapacity(most);
      waiting.append({ is_kept ? t.holder : t.object, 0, 0, code_of_place(n, at, is_kept) });
    });
}
// Marks what the marked WeakRefs keep, if that is anything new.
OUTLINE B mark_kept_targets(Marker& m, ShownTargets& shown) {
  B has_marked = false;
  target_lists[OF_REFERENCES].each(m, [&](u32, Target t) {
    if (!m.is_dead(t.holder) && m.is_dead(t.object) && shown.keeps(t.stamp, t.object)) m.mark(t.object), has_marked = true;
  });
  return has_marked;
}
OUTLINE void mark_target(Marker& m, Waiting w) { m.mark(w.key), w.each_value([&](V v) { m.mark(v); }); }
static void settle_weakly(Marker& m) {
  ShownTargets shown { m };
  List<Waiting> waiting;
  // Most unmarked targets are dead, and take more memory in that list than they did alive. So they only join it once something reads it.
  B lacks_targets = false;
  auto all_waiting = [&]() -> List<Waiting>& {
    if (UNLIKELY(std::exchange(lacks_targets, false))) list_targets(m, shown, waiting);
    return waiting;
  };
  List<Hidden*> unreached;
  for (u64 n = 0; n < hidden_lists.size(); n += 2) unreached.append(&hidden_lists[n]);
  auto mark = [&](V v) { m.mark(v); };
  SymbolSearch* search = m.verifies ? nullptr : symbol_search;
  auto mark_entry = [&](Waiting w) __attribute__((always_inline)) {
    if (w.values) m.mark(w.key), Elements(R_P(w.values)).each(w.at, mark);
    else if (LIKELY(w.keys.word)) m.mark_at(w.place()), m.mark_at(w.place() + 8);
    else mark_target(m, w);
  };
  auto take_entry = [&](Waiting w) __attribute__((noinline)) {
    if (UNLIKELY(search) && is_new_symbol(w.key)) search->entries.append(w);
    else mark_entry(w);
  };
  auto try_entry = [&](Waiting w) __attribute__((always_inline)) {
    if (m.work += 8; m.is_dead(w.key)) return false;
    return take_entry(w), true;
  };
  auto try_lists = [&](Hidden* h) {
    if (m.is_dead(h[0].list) && m.is_dead(h[1].list)) return false;
    m.mark(h[0].list), m.mark(h[1].list);
    Elements keys(R_P(h[0].list)), values(R_P(h[1].list));
    // An entry may be half made.
    u32 whole = std::min(h[0].length, h[1].length);
    for (u32 n = 0; n < whole; n++) if (Waiting w { (R)keys.key(n), h[0].list, h[1].list, n }; !try_entry(w)) waiting.append(w);
    for (u32 n = whole; n < h[0].length; n++) keys.each(n, mark);
    for (u32 n = whole; n < h[1].length; n++) values.each(n, mark);
    return true;
  };
  auto link_entries = [&] {
    m.weak_edges.shrink(0), m.weak_heads.resize(std::bit_ceil(all_waiting().size() + 1)), std::ranges::fill(m.weak_heads, 0);
    for (Waiting w : waiting)
      w.each_value([&](V v) { if (m.is_dead(v)) m.weak_edges.append({ w.key, (R)v, std::exchange(m.weak_head(w.key), m.weak_edges.size() + 1) }); });
  };
  auto settle_entries = [&] {
    for (u64 round = 0, changes = 1; changes || m.weak_tables.size(); round++, m.finish()) {
      // A long chain of entries, or of collections, would take a round for each.
      if (round == 16) for (Hidden* h : unreached) m.mark(h->list);
      if (round >= 4 && std::has_single_bit(round)) link_entries();
      changes = m.weak_tables.size() ?: all_waiting().removeAllMatching(try_entry);
      changes += unreached.removeAllMatching(try_lists);
      for (R t : m.weak_tables)
        for (u32 n = 0; n < LEN(R_P(t)); n += 2) if (Waiting w { (R)ELEMENT(R_P(t), n), t, 0, n }; !try_entry(w)) waiting.append(w);
      m.weak_tables.shrink(0);
    }
  };
  if (!m.verifies && (note_firm_bytes(), has_shown_targets)) follow_turns_of_engine();
  settle_entries();
  B has_targets = UNLIKELY(has_shown_targets || listed_targets()) && !m.verifies;
  if (has_targets) {
    // There may be no room to wait for a review.
    clears_targets |= is_pressed || is_relieving_both || marked_bytes + marked_bulk > 1 << 30;
    B keeps_all = !clears_targets && !HAS_PARTS, weighs = !m.is_young() && (keeps_all || (has_shown_targets && !showings.is_promising)), is_settled = false;
    i64 before = weighs ? most_marked_bytes() : 0;
    for (u32 round = 0; HAS_PARTS && round < 3 && !(is_settled = !has_shown_targets || !mark_kept_targets(m, shown)); round++) m.finish(), settle_entries();
    lacks_targets = true;
    if (u64 others = waiting.size(); !is_settled && all_waiting().size() > others) settle_entries();
    i64 kept = weighs && (keeps_all || shown.is_suspect) ? most_marked_bytes() - before : 0;
    if (keeps_all && kept > 1 << 20) clears_targets = is_review_overdue = true;
    showings.is_promising |= kept > before / 8 + (256 << 10);
  }
  auto sift_idle = [&] { if (m.idle_limit = 0; m.idle.size()) sift(m, all_waiting(), unreached, [&] { m.finish(), settle_entries(); }); };
  u64 joints = joint_collections;
  if (UNLIKELY(is_joint)) end_joint(m, all_waiting(), [&] { sift_idle(); }, [&](B links) { m.finish(), settle_entries(), links ? link_entries() : (void)0; });
  sift_idle();
  if (search) {
    std::span bits(live_bits + first_own() / GRANULE / 64, live_bits + page_top * PAGE / GRANULE / 64);
    // A stale word in a value makes a chain too.
    for (u32 steps = 0; search; steps++) {
      WTF::Vector<Waiting> ready;
      search->aside = std::span<const u64>(bits);
      search->entries.removeAllMatching([&](Waiting w) { return search->is_used[symbol_number(w.key)] && (ready.append(w), true); });
      for (Waiting w : ready) mark_entry(w);
      if (ready.isEmpty()) search = nullptr;
      else if (m.finish(), settle_entries(); steps < 128) search->follow(ready.span(), bits);
    }
    for (Waiting w : symbol_search->entries) mark_entry(w);
    m.finish(), settle_entries();
    for (u64 n = 0; n < bits.size(); n++) symbol_search->aside[n] ^= bits[n];
  }
  if (question && !m.verifies) {
    for (Hidden h : question->lists) if (h.list) m.mark(h.list);
    m.finish();
    for (Hidden h : question->lists) if (h.list) LEN(R_P(h.list)) = h.length;
    question->answer(m, all_waiting().mutableSpan());
    for (Hidden h : question->lists) if (h.list) *m.top++ = h.list.word;
    m.finish(), settle_entries();
  }
  m.weak_edges.shrink(0);
  for (Waiting w : waiting) if (w.keys) clear_entry(w);
  if (shown.is_suspect) showings.is_suspect = true, showings.suspects_engine |= question || joints != joint_collections;
  if (STRESSING && HAS_PARTS && has_targets && has_shown_targets && mark_kept_targets(m, shown)) report_misuse("a target that has been shown is about to be cleared", 0);
  if (has_targets && has_shown_targets) shown.note_orphans();
  if (has_targets) sweep_targets(m);
}

// Empties the elements that nothing else leads to.
static void dyn_drop_unheld(P list) {
  forget_everything();
  ask({ { { P_R(list) } }, [&](Marker& m, auto) { for (u32 n = 0; n < LEN(list); n++) if (m.is_dead(ELEMENT(list, n))) ELEMENT(list, n) = 0; } });
}

// The bridge

// See "weak_note_tables" in joint.h.
enum { EXPOSED, EXPOSED_IDS, HANDLES, IDS };
static R bridge_tables[4];
// Of a typed array.
static void clear_references(P o) {
  if (is_dynamic(o)) {
    Body* b = body_of(o);
    if (b->room) memset(R_P(b->slots), 0, 8ul * SHAPE(b)->count);
    if (b->proto >= HEAP) b->proto = 0;
    return;
  }
  const Outline& outline = OUTLINE_OF(o);
  for (auto step : std::span((Outline::Step*)R_P(outline.steps), outline.fields)) memset(o + step.offset, 0, step.shift ? 4 : 8);
  for (u32 offset : outline.tables) if (offset) memset(o + offset, 0, sizeof(TableRef));
}
static void each_reference(P o, auto visit) {
  auto each = [&](P at, u64 count) { for (u64 n = 0; n < count; n++) visit(UNTYPED(V, at + 8 * n)); };
  if (TAG(o) == STRING_TAG) return;
  if (TAG(o) == CELL_TAG) return each(o + 8, LEN(o));
  if (is_indexed(o) && is_dynamic(o) && is_list(o)) each(DATA(o), LEN(o));
  if (is_indexed(o) && !is_dynamic(o) && !has_only_numbers(o)) for (u32 n = 0; n < LEN(o); n++) Elements(o).each(n, visit);
  if (const Outline& outline = OUTLINE_OF(o); !is_dynamic(o)) {
    for (auto step : std::span((Outline::Step*)R_P(outline.steps), outline.fields)) visit(follow(o, step));
    if (outline.tables[0]) each_in_table(TABLE((TableRef*)(o + outline.tables[0])), [&](Key, V value) { visit(value); });
    return;
  }
  if (Body* b = body_of(o); visit(b->proto), b->room) each(R_P(b->slots), SHAPE(b)->count);
  for (const Field& f : fields_of(o)) visit(value_in(o, f));
  for (R half : halves_of_promise(o)) visit(half);
  if (is_function(P_V(o))) each(o + 24, INFO(o)->captures);
}
