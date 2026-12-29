// clang-format off
// Frees what only the idle parameters of waiting functions lead to, without letting a weak reference notice. See "Idle parameters" in DESIGN.md.
//
// A collection that "sifts" empties those slots before it reads them. Nothing can see or change what is left unmarked behind one,
// unless that is a key of a weak table. So a list of the live objects that it leads to, its "remains", will always keep the same keys.

struct Sieve {
  Marker& m;
  // Each dead object is reached from one of the roots. The mark stack has the others, and "rim" the references that lead out of them.
  List<R> roots, rim;
  List<u32> ends;
  // What the collector has to look at after all.
  List<R> held;
  // Estimates.
  i64 freed = 0, work = 0;
  // It gives up when the remains outgrow what they replace by this much, as with copies of one long list.
  i64 max_loss = (STRESSING || program.inspects) && collections % 7 == 0 ? 0 : (64 << 10) + (m.is_young() ? 0 : state.used_pages * PAGE / 16);

  static void flip(u64* bits, u64 n) { bits[n / 64] ^= 1ul << n % 64; }
  static void flip_marks(std::span<R> all) { for (u64 *bits = live_bits, shift = 3 + HAS_PARTS; R p : all) flip(bits, p >> shift); }
  // Keeps the first of each from this position on, if its mark has this value. That is then the other.
  static void flip_once(List<R>& list, u64 from, B value) {
    for (R p : list.mutableSpan().subspan(from)) if (has_bit(live_bits, p) == value) put_bit(live_bits, list[from++] = p, !value);
    list.shrink(from);
  }
  // Of so many values in front of this address, how many are left.
  [[gnu::noinline, gnu::flatten]] static u64 skip_numbers(u32 end, u64 count, u32 size) {
    while (count > 16 && !Marker::has_any_of_sixteen(u32(end - 8 * count), (u32)HEAP, size)) count -= 16;
    return count;
  }
  // The marks are only borrowed.
  R* walk(R root, R* start) {
    u64 first = rim.size(), size = page_top * PAGE - HEAP, low = m.low, *bits = live_bits, shift = 3 + HAS_PARTS, bytes = 0, values = 0, last = 0;
    R* end = start;
    auto reach = [&](V v) __attribute__((always_inline)) {
      if (v - HEAP >= size || v == last) return;
      B is_dead = v >= low && !(bits[(v >> shift) / 64] >> (v >> shift) % 64 & 1);
      if (!has_objects(*PAGE_OF(v))) bytes += is_dead ? PAGE_OF(v)->size ?: PAGE : 0;
      else if (is_dead) flip(bits, v >> shift), *end++ = v, __builtin_prefetch(V_P(v));
      else rim.append(last = v);
    };
    auto reach_all = [&](P at, u64 count) __attribute__((always_inline)) {
      for (values += count; count; count--, at += 8) {
        if (UNLIKELY(count > 16) && count % 16 == 1 && !upper_size) at += 8 * count, count = skip_numbers(P_R(at), count, size), at -= 8 * count;
        reach(UNTYPED(V, at));
      }
    };
    auto reach_body = [&](Body* b) __attribute__((always_inline)) { if (reach(b->proto); b->room) reach_all(R_P(b->slots), SHAPE(b)->count); };
    // As in "drain_as".
    for (R* next = start; P p = R_P(root); root = next < end ? *next++ : R(0)) {
      if (u32 tag = TAG(p); tag - OBJECT_TAG < 2) {
        if (!lacks_body(p)) reach_body((Body*)(p + 4));
        if (!has_fields(p)) continue;
        if (is_asleep(p)) {
          if (has_tickets(p)) held.append(P_R(p));
          reach(prototype_of_sleeper(p)), each_value_of_sleeper(p, [&](V v, P) __attribute__((always_inline)) { reach(v); });
          continue;
        }
        FieldRange d = range_of_fields(p);
        for (u32 k = 0; k < d.halves; k++) reach(UNTYPED(R, p + d.start + 8 * d.values + 4 * k));
        reach_all(p + d.start, d.values);
      } else if (tag >= SYMBOL_TAG) {
        const Outline& o = OUTLINE_OF(p);
        auto* steps = (Outline::Step*)R_P(o.steps);
        for (auto step : std::span(steps, o.fields)) reach(follow(p, step));
        for (auto step : std::span(steps + o.fields, o.element_steps)) for (u64 n = 0; n < LEN(p); n++) reach(follow(DATA(p) + n * o.element_size, step));
        for (u32 offset : o.tables) if (offset) each_in_table(TABLE((TableRef*)(p + offset)), [&](Key key, V value) { reach(key & 1 ? Key(0) : key), reach(value); });
        if (values += o.fields; o.element_size) bytes += (u64)LEN(p) * o.element_size;
      } else if (tag - FUNCTION_TAG < 2) reach_body((Body*)(p + 4)), reach_all(p + 24, INFO(p)->captures);
      else if (tag == CELL_TAG) reach_all(p + 8, LEN(p));
      else if (UNLIKELY(is_weak_table(p))) held.append(P_R(p));
      else if (tag - ARRAY_TAG <= BYTES_TAG - ARRAY_TAG) reach_body((Body*)(p + 16)), tag < I8_TAG ? reach_all(DATA(p), LEN(p)) : (void)(bytes += LEN(p));
    }
    freed += 16 * (end - start + 1) + 8 * values + bytes, work += 32 * (end - start) + 2 * values + 16 * (rim.size() - first);
    if (rim.size() > first) {
      // What the build has made has no marks.
      R* own = std::partition(rim.begin() + first, rim.end(), [=](R p) { return p < low; });
      R* spare = (std::sort(rim.begin() + first, own), std::unique(rim.begin() + first, own));
      rim.removeAt(first = spare - rim.begin(), own - spare);
      flip_marks({ start, end }), flip_once(rim, first, true), flip_marks(rim.mutableSpan().subspan(first)), flip_marks({ start, end });
    }
    return ends.append(rim.size()), end;
  }
  // While the marks are borrowed.
  void hold_keys(List<Waiting>& waiting) { for (work += 4 * waiting.size(); Waiting w : waiting) if (!m.is_dead(w.key)) held.append(w.key); }
  // Whether each dead object of the rim is a root, and none of the others can be seen. What two roots lead to is added to "shared".
  B try_roots(List<Waiting>& waiting, List<Hidden*>& unreached, List<R>& shared) {
    rim.shrink(0), ends.shrink(0), held.shrink(0), freed = 0;
    flip_once(roots, 0, false);
    u64 count = roots.size();
    R* end = (R*)mark_stack;
    work += 200 * count;
    for (u64 n = 0; n < count; n++) {
      __builtin_prefetch(R_P(roots[std::min(n + 8, count - 1)])), end = walk(roots[n], end);
      if (24 * (i64)rim.size() > freed + max_loss) return flip_marks({ (R*)mark_stack, end }), flip_marks(roots.mutableSpan()), roots.shrink(0), false;
    }
    hold_keys(waiting);
    for (Hidden* h : unreached) if (!m.is_dead(h->list)) held.append(h->list);
    flip_marks({ (R*)mark_stack, end });
    for (R p : rim) if (m.is_dead(p)) shared.append(p);
    flip_marks(roots.mutableSpan().first(count));
    return held.isEmpty() && roots.size() == count;
  }
  // Meanwhile, a root has its number for a header.
  void list_remains(void) {
    vector_push(&remains, roots.size());
    for (u32 n = 0; n < roots.size(); n++) mark_stack[n] = std::exchange(HEADER(R_P(roots[n])), n);
    for (u32 n = 0; u32 end : ends)
      for (vector_push(&remains, end - n); n < end; n++) vector_push(&remains, m.is_dead(rim[n]) ? R(HEADER(R_P(rim[n]))) : (m.pin(rim[n]), rim[n]));
    for (auto& [place, value] : m.idle)
      if (m.is_dead(value)) m.pin(place), vector_push(&remains, place), vector_push(&remains, HEADER(R_P(std::exchange(value, 0))));
    for (u32 n = 0; n < roots.size(); n++) HEADER(R_P(roots[n])) = mark_stack[n];
  }
};
// "settle" marks what follows from the weak tables, and leaves the entries with dead keys, and the dead weak lists.
OUTLINE void sift(Marker& m, List<Waiting>& waiting, List<Hidden*>& unreached, const WTF::ScopedLambda<void()>& settle) {
  Sieve s { m };
  for (auto [place, value] : m.idle) if (m.is_dead(value)) s.roots.append(value);
  auto mark_held = [&] { if (s.held.size()) std::ranges::for_each(s.held, [&](R p) { m.mark(p); }), settle(); };
  // A root that is a key needs no walk.
  if (s.roots.size()) s.flip_once(s.roots, 0, false), s.hold_keys(waiting), s.flip_marks(s.roots.mutableSpan()), mark_held();
  B is_closed = false;
  // In a tangle, new roots would never end. A later collection may get further.
  for (u32 round = 0; round < 4 && s.roots.size() && !(is_closed = s.try_roots(waiting, unreached, round ? s.held : s.roots)); round++) mark_held();
  i64 gain = is_closed ? i64_max(s.freed - 96 * s.roots.size() - 24 * s.rim.size(), 0) : 0;
  if (gain || (is_closed && (STRESSING || program.inspects) && collections % 5)) s.list_remains();
  sifting[m.is_young()].gain += gain, sifting[m.is_young()].debt += i64_max(s.work - 8 * gain, 0);
  for (auto [place, value] : m.idle) UNTYPED(V, R_P(place)) = value, m.mark_at(R_P(place));
  m.idle.shrink(0), settle();
}
// After the collection, as the program would. Its slots are empty until then.
OUTLINE void leave_remains(void) {
  // A longer list goes on in its last item.
  static constexpr u32 MAX_ITEMS = 255;
  auto make = [](u32 count) {
    u32 bin = bin_of(8 + 8 * (count = std::min(count, MAX_ITEMS))) + BINS;
    if (!has_cell(bin)) next_run(bin, NEVER);
    P list = take_from_run(bin);
    return HEADER(list) = CELL_TAG, LEN(list) = count, P_V(list);
  };
  VectorOf<Address> plan = std::exchange(remains, {}), lists {};
  Address* at = plan.items + 1;
  for (; lists.length < *plan.items; at += 1 + *at) vector_push(&lists, !*at ? 0 : *at == 1 && at[1] >= HEAP ? at[1] : make(*at));
  if (is_feigned(4)) provoke_pressure();
  for (at = plan.items + 1; V list : std::span(lists.items, lists.length))
    if (u32 left = *at++; left == 1 && *at >= HEAP) at++;
    else for (u32 n = 1; left; left--, n++, at++) {
      if (n == MAX_ITEMS && left > 1) list = UNTYPED(V, list + 8 * std::exchange(n, 1)) = make(left);
      UNTYPED(V, list + 8 * n) = *at < HEAP ? lists.items[*at] : *at;
    }
  for (; at < plan.items + plan.length; at += 2) if (V list = lists.items[at[1]]) STORED(R_P(*at)) = list;
  free(plan.items), free(lists.items), end_runs();
}
