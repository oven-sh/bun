// clang-format off
// What a collection does not take for a reference: the keys of weak collections, the targets of weak references, and the tables of the bridge.
//
// A weak collection in parts is a table that the marker knows by its shape. In other programs it is a Map whose two arrays are listed here.
// A full collection overwrites their dead entries, and "sweep" in runtime/library.js takes those out later.

// It equals no value. A comparison may read its tag, which is that of no class.
constexpr V DEAD_KEY = STATE + offsetof(State, mask);
// Pairs of keys and values.
static Vector weak_lists;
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
  void each(u64 n, auto visit) { for (auto step : steps) visit(follow(at(n), step)); }
};
// Or -1.
static i64 weak_next_dead(P list, u64 from) {
  // Or the room that dead entries take would put off the collection that finds them.
  if (!from && LEN(list) >= 4096 && 256l * LEN(list) > full_work) collect(FULLY);
  for (Elements keys(list); from < LEN(list); from++) if (keys.first(from) == DEAD_KEY) return from;
  return -1;
}
// Fills a table of a Map with those of the first entries of another that are not deleted. They may be the same.
static void weak_link(P table, P old, u64 length) {
  u32 buckets = LEN(table) / 3, count = 0;
  i32 *heads = (i32*)DATA(table), *to = heads + buckets, *from = (i32*)DATA(old) + LEN(old) / 3;
  if (table == old) memset(heads, 0, 4ul * buckets);
  for (i32* end = from + 2 * std::min<u64>(length, LEN(old) / 3); from < end && count < buckets; from += 2)
    if (i32 hash = *from; hash >= 0) to[0] = hash, to[1] = std::exchange(heads[hash & (buckets - 1)], ++count), to += 2;
}

// Arrays that look empty while a collection marks.
struct Hidden { R list; u32 length; };
static Hidden hide(Marker& m, R list) { return m.set(m.storage_of(R_P(list))), Hidden { list, std::exchange(LEN(R_P(list)), 0) }; }
static std::span<Hidden> hidden_lists;
// An entry holds its value once its key is marked. "values" is 0 in a table.
struct Waiting {
  R key, keys, values;
  u32 at;
  P place(void) { return DATA(R_P(keys)) + 8ul * at; }
  void each_value(auto visit) { Elements(R_P(values ?: keys)).each(at + !values, visit); }
};
// Which objects would be dead but for these arrays. "answer" is called when all else is marked.
static struct Question {
  Hidden lists[4];
  WTF::Function<void(Marker&, std::span<Waiting>)> answer;
  // For "answer": marks the values of all entries, whatever their keys.
  WTF::Function<void()> hold_entries {};
}* question;
// The arrays of the two maps of objects that the bridge has exposed, and that of its handles. Only for the next question.
static Hidden bridge_lists[3];
static void ask(Question asked) { std::ranges::fill(bridge_lists, Hidden {}), question = &asked, collect(FULLY), question = nullptr; }

static void hide_weak_lists(Marker& m) {
  if (question) m.idle_limit = 0;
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
static void settle_weakly(Marker& m) {
  List<Waiting> waiting;
  List<Hidden*> unreached;
  for (u64 n = 0; n < hidden_lists.size(); n += 2) unreached.append(&hidden_lists[n]);
  auto mark = [&](V v) { m.mark(v); };
  auto try_entry = [&](Waiting w) {
    if (m.work += 8; m.is_dead(w.key)) return false;
    return w.values ? (m.mark(w.key), w.each_value(mark)) : (m.mark_at(w.place()), m.mark_at(w.place() + 8)), true;
  };
  auto try_lists = [&](Hidden* h) {
    if (m.is_dead(h[0].list) && m.is_dead(h[1].list)) return false;
    m.mark(h[0].list), m.mark(h[1].list);
    Elements keys(R_P(h[0].list)), values(R_P(h[1].list));
    // An entry may be half made.
    u32 whole = std::min(h[0].length, h[1].length);
    for (u32 n = 0; n < whole; n++) if (Waiting w { (R)keys.first(n), h[0].list, h[1].list, n }; !try_entry(w)) waiting.append(w);
    for (u32 n = whole; n < h[0].length; n++) keys.each(n, mark);
    for (u32 n = whole; n < h[1].length; n++) values.each(n, mark);
    return true;
  };
  auto settle_entries = [&] {
    for (u64 round = 0, changes = 1; changes || m.weak_tables.size(); round++, m.finish()) {
      // A long chain of entries, or of collections, would take a round for each.
      if (round == 16) for (Hidden* h : unreached) m.mark(h->list);
      if (round >= 4 && std::has_single_bit(round)) {
        m.weak_edges.shrink(0), m.weak_heads.resize(std::bit_ceil(waiting.size() + 1)), std::ranges::fill(m.weak_heads, 0);
        for (Waiting w : waiting)
          w.each_value([&](V v) { if (m.is_dead(v)) m.weak_edges.append({ w.key, (R)v, std::exchange(m.weak_head(w.key), m.weak_edges.size() + 1) }); });
      }
      changes = m.weak_tables.size() ?: waiting.removeAllMatching(try_entry);
      changes += unreached.removeAllMatching(try_lists);
      for (R t : m.weak_tables)
        for (u32 n = 0; n < LEN(R_P(t)); n += 2) if (Waiting w { (R)ELEMENT(R_P(t), n), t, 0, n }; !try_entry(w)) waiting.append(w);
      m.weak_tables.shrink(0);
    }
  };
  if (settle_entries(), m.idle_limit = 0; m.idle.size()) sift(m, waiting, unreached, [&] { m.finish(), settle_entries(); });
  if (question && !m.verifies) {
    for (Hidden h : question->lists) if (h.list) m.mark(h.list);
    m.finish();
    for (Hidden h : question->lists) if (h.list) LEN(R_P(h.list)) = h.length;
    question->hold_entries = [&] {
      List<Waiting> seen;
      for (Hidden* h : unreached) m.mark(h->list);
      for (; m.finish(), settle_entries(), waiting.size(); waiting.shrink(0))
        for (Waiting w : waiting) w.each_value(mark), seen.append(w);
      for (Waiting w : seen) waiting.append(w);
    };
    question->answer(m, waiting.mutableSpan());
    for (Hidden h : question->lists) if (h.list) *m.top++ = h.list;
    m.finish(), settle_entries();
  }
  m.weak_edges.shrink(0);
  for (Waiting w : waiting) {
    Elements keys(R_P(w.keys)), values(R_P(w.values ?: w.keys));
    if (w.values) UNTYPED(R, keys.at(w.at)) = DEAD_KEY, memset(values.at(w.at), 0, values.size);
    // An array of the image may have been visited twice.
    else if (keys.first(w.at) != HOLE) remove_entry(w.keys, keys.at(w.at), 1);
  }
}

// Empties the elements that nothing else leads to.
static void dyn_drop_unheld(P list) {
  forget_everything();
  ask({ { { P_R(list) } }, [&](Marker& m, auto) { for (u32 n = 0; n < LEN(list); n++) if (m.is_dead(ELEMENT(list, n))) ELEMENT(list, n) = 0; } });
}

// The bridge

static void weak_note_tables(P objects, P ids, P handles) {
  for (u32 n = 0; P map : { objects, ids }) bridge_lists[n++].list = HAS_PARTS ? (R)FIELD(P_V(map), 0) : P_R(map);
  bridge_lists[2].list = P_R(handles);
}
// Takes ids and their objects. One that nothing else leads to cannot be sent again, so the engine's next collection may take its wrapper.
static void dyn_hold_owned(P pairs) {
  WTF::Vector<i64> held;
  // The bridge settles before and after this. Only some of those have to be full collections too.
  i64 credit = settling_work - full_work / 4;
  ask({ { { P_R(pairs) }, bridge_lists[0], bridge_lists[1] }, [&](Marker& m, auto) {
    // One of them may lead to another.
    for (u32 n = 1; n < LEN(pairs); n += 2) if (m.is_dead(ELEMENT(pairs, n))) *m.top++ = ELEMENT(pairs, n);
    // The engine may still have the key of a weak entry, or lead to its collection.
    question->hold_entries();
    for (u32 n = 0; n < LEN(pairs); n += 2) if (!m.is_dead(ELEMENT(pairs, n + 1))) held.append(V_i64(ELEMENT(pairs, n)));
  } });
  end_round(), settling_work = credit;
  for (i64 id : held) wrapper_at(id);
}
static void each_reference(P o, auto visit) {
  auto each = [&](P at, u64 count) { for (u64 n = 0; n < count; n++) visit(UNTYPED(V, at + 8 * n)); };
  if (TAG(o) == STRING_TAG) return;
  if (TAG(o) == CELL_TAG) return each(o + 8, LEN(o));
  if (is_indexed(o) && (!is_dynamic(o) || is_list(o))) for (u32 n = 0; n < LEN(o); n++) Elements(o).each(n, visit);
  if (const Outline& outline = OUTLINE_OF(o); !is_dynamic(o)) {
    for (auto step : std::span((Outline::Step*)R_P(outline.steps), outline.fields)) visit(follow(o, step));
    if (outline.tables[0]) EACH_ENTRY(e, TABLE((TableRef*)(o + outline.tables[0]))) visit(+e->value);
    return;
  }
  if (Body* b = body_of(o); visit(b->proto), b->room) each(R_P(b->slots), SHAPE(b)->count);
  for (const Field& f : fields_of(o)) visit(value_in(o, f));
  if (is_function(P_V(o))) each(o + 24, INFO(o)->captures);
}
// For cycles through both heaps. The result has about the number of objects that stay alive, then for each of "held" its address
// if only the tables keep it alive or else 0, then the edges among all such objects.
static P dyn_trace(P held) {
  Vector words {};
  ask({ { { P_R(held) }, bridge_lists[0], bridge_lists[1], bridge_lists[2] }, [&](Marker& m, std::span<Waiting> waiting) {
    List<R> loose;
    u64* seen = m.new_bits();
    auto reach = [&](V v) -> R {
      if (!m.is_dead(v) || TAG(v) == STRING_TAG) return 0;
      if (!has_bit(seen, v)) put_bit(seen, v, true), loose.append(v);
      return v;
    };
    auto edge_from = [&](R from) { return [&, from](V to) { if (reach(to)) vector_push(&words, from), vector_push(&words, to); }; };
    vector_push(&words, m.work / 48);
    for (u32 n = 0; n < LEN(held); n++) vector_push(&words, reach(ELEMENT(held, n)));
    // The engine may still have the key of such an entry, or the collection.
    for (Waiting w : waiting) w.each_value(edge_from(w.key));
    for (Hidden h : hidden_lists) LEN(R_P(h.list)) = h.length;
    for (u64 n = 0; n < loose.size(); n++) each_reference(R_P(loose[n]), edge_from(loose[n]));
    for (Hidden h : hidden_lists) LEN(R_P(h.list)) = 0;
    prune_edges(words, LEN(held));
  } });
  P out = dyn_array(words.length);
  for (u64 n = 0; n < words.length; n++) ELEMENT(out, LEN(out)++) = f64_V(words.items[n]);
  return free(words.items), out;
}
