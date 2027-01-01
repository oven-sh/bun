// clang-format off
// Estimates how much of the heap is alive, in short slices between turns. For lull.h, which would otherwise stop a program for a collection in vain.
//
// It changes nothing and needs no barrier, since only that decision depends on it. What it misses passes for dead: all that only the stack
// or the runtime's variables lead to. Anything may be freed between two slices, so each address is only a guess when its turn comes.

// That of the bridge. It is from the build, so it neither moves nor dies.
NO_ROOT P list_of_handles;
static void weak_note_handles(P list) { if (P_V(list) < first_own() && !is_prebuilding) list_of_handles = list; }
// Otherwise all its objects pass for alive, as in a collection that is not complete. To read them makes them resident.
static B is_build_worth_reading(void) { return STRESSING ? collections % 2 : marked_bytes + marked_bulk > i64_min(4l * program.heap_size, 64 << 20); }
// What was dropped may hang on a dead object of the image or the build. Returns whether the next full collection will look for those.
OUTLINE B doubt_build(void) {
  if (is_image_search_due = true; is_build_worth_reading()) complete_at = -1;
  return program.piece_count || (program.heap_size && complete_at < 0);
}

struct Scout {
  static constexpr u64 MAX_OBJECTS = 1 << 22, MAX_LISTS = 1 << 16, BATCH = 32, NEAR = 1 << 14;
  // Of "Outline::Step".
  static constexpr u16 VALUE = 0, WORD = 32;
  struct Places { Address at; u32 count; u16 stride, shift; };

  // It only counts the cells from "low" up to "high".
  u64 low, high, end, object_count, list_count;
  // The second is what the engine has behind the handles that have been reached.
  i64 live, held;
  struct { u64 passes, table, entry; i64 live_before; } weak;
  u64 next_handle, next_target;
  // Whether to look for a registered target that has died, and whether there is one. Its callback may let go of any amount.
  B minds_targets, has_lost_target;
  MonotonicTime paused_at;
  R objects[MAX_OBJECTS];
  Places lists[MAX_LISTS];
  // The pages of the executable that it keeps away from. See appraisal.h.
  std::bitset<(1ul << 32) / SMALLEST_PAGE> absent;
  u64 seen[];

  static u64 size_for(u64 end) { return sizeof(Scout) + end / GRANULE / 8 + 8; }
  static Scout* make(void) {
    u64 end = page_top * PAGE;
    auto* made = (Scout*)mmap(0, size_for(end), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (made == MAP_FAILED) return nullptr;
    madvise(made, size_for(end), MADV_NOHUGEPAGE);
    return made->high = made->end = end, made;
  }
  static Scout* start(void) {
    Scout* made = make();
    if (!made) return nullptr;
    made->low = is_build_worth_reading() ? HEAP : HEAP + program.heap_size;
    if (made->low == HEAP) end_survey();
    return made->add_roots(), made->read_near_roots(), made->paused_at = MonotonicTime::now(), made;
  }
  void stop(void) { munmap(this, size_for(end)); }

  B is_absent(V p) { return p < HEAP + program.heap_size && absent[p / SMALLEST_PAGE]; }
  // See "enclose_shapes". Not all of that can be read, and each shape would pass for the whole of it.
  B is_in_use(V p) { return p - HEAP < end - HEAP && page_state[p / PAGE] == USED && (p < HEAP_END || p >= FIRST_UPPER); }
  B is_cell(Address p) {
    if (!is_in_use(p) || start_of_cell(p) != p) return false;
    // As in "cell_at". What is in a span is never read.
    Page& page = *PAGE_OF(p);
    return !page.size || is_span(page) || p % PAGE < SWEPT(page) || (p % PAGE < page.carved && (HAS_PARTS && !are_ages_forgotten ? has_bit(older_bits, p) || has_bit(ripe_bits, p) : has_bit(live_bits, p)));
  }
  ALWAYS_INLINE B count(V p) {
    if (p % (p < UPPER ? 4 : 16) || p - low >= high - low || !is_in_use(p) || has_bit(seen, p)) return false;
    return put_bit(seen, p, true), live += p < first_own() ? 0 : size_of_cell(p), true;
  }
  void push(Address p) { if (object_count < MAX_OBJECTS && !is_absent(p)) objects[object_count++] = p; }
  ALWAYS_INLINE void add(V p) { if (count(p) && Marker::leads_on[PAGE_OF(p)->bin]) push(p); }
  [[gnu::noinline]] void read(Places list) {
    for (; list.count-- && is_in_use(list.at); list.at += list.stride)
      if (!is_absent(list.at)) add(list.shift ? +UNTYPED(R, R_P(list.at)) : UNTYPED(V, R_P(list.at)));
  }
  void read_some(void) {
    Places &rest = lists[list_count - 1], part = rest;
    part.count = std::min<u32>(rest.count, 4 * BATCH), rest.at += part.count * part.stride, list_count -= !(rest.count -= part.count);
    read(part);
  }
  // Those in the image are among the roots.
  void add_all(const void* at, u32 count, u16 stride = 8, u16 shift = VALUE) {
    if (count <= BATCH) read({ (Address)at, count, stride, shift });
    else if (list_count < MAX_LISTS) lists[list_count++] = { (Address)at, count, stride, shift };
  }
  void add_body(Body* b) {
    Shape* s = SHAPE(b);
    if (add(b->proto); b->room & 1) count(b->slots);
    if (b->room) add_all(R_P(b->slots), s->count);
    if (count(P_V((P)s))) count(s->properties), count(s->index), add_all(PROPERTIES(s), s->count, sizeof(*PROPERTIES(s)), WORD);
  }
  void add_storage(P a) { if (Address cell = Marker::any_storage_of(a); count(cell) && is_typed(a) && is_outside(BYTES_OF(a))) live += KEEPER(cell).size(); }
  void add_table(Table* t) {
    Table* keys = keys_of(t);
    B is_new = count(P_V((P)keys));
    if (is_new) count(keys->index), add_all(&keys->entries->key, keys->length, sizeof(*keys->entries), WORD);
    if (is_tray(t)) count(P_V((P)t)), add_all(((Tray*)t)->values, keys->length);
    else add_all(&t->entries->value, t->length, sizeof(*t->entries));
  }
  // Outside parts, an array has room for a second bit.
  B is_weak(P list) { return list == list_of_handles || (HAS_PARTS ? is_weak_table(list) : has_bit(seen, P_V(list) + GRANULE)); }
  // See "drain_as" in tracing.h.
  void visit(P p) {
    u32 tag = TAG(p);
    if (tag == STRING_TAG) return !(EXTRA(p) & VIEW) ? void() : is_rope(p) ? (add(ROPE(p)->left), add(ROPE(p)->right)) : (void)count(OWNER(p));
    if ((u64)p >= HEAP && !has_objects(*PAGE_OF(p))) return;
    if (tag >= (program.realm ? SYMBOL_TAG : OBJECT_TAG)) {
      const Outline& o = OUTLINE_OF(p);
      auto* steps = (Outline::Step*)R_P(o.steps);
      for (auto step : std::span(steps, o.fields)) add(follow(p, step));
      if (!o.has_storage) return;
      if (o.element_size) add_storage(p);
      for (auto step : std::span(steps + o.fields, o.element_steps)) if (!is_weak(p)) add_all(DATA(p) + step.offset, LEN(p), o.element_size, step.shift);
      for (u32 offset : o.tables) if (Table* t = offset ? TABLE((TableRef*)(p + offset)) : 0) add_table(t);
    } else if (is_asleep(p)) {
      if (add(prototype_of_sleeper(p)); !sleeps_packed(p) && body_of_sleeper(p).room & 1) count(BODY(p)->slots);
      each_value_of_sleeper(p, [&](V v, P) { add(v); });
    } else if (tag - OBJECT_TAG < 2) {
      if (!is_bodiless(p)) add_body((Body*)(p + 4));
      if (!has_fields(p)) return;
      FieldRange d = range_of_fields(p);
      add_all(p + d.start, d.values), add_all(p + d.start + 8 * d.values, d.halves, 4, WORD);
    } else if (tag - FUNCTION_TAG < 2) add_body((Body*)(p + 4)), add_all(p + 24, INFO(p)->captures);
    else if (tag == CELL_TAG) add_all(p + 8, LEN(p));
    else if (tag - ARRAY_TAG <= BYTES_TAG - ARRAY_TAG) {
      add_storage(p), add_body((Body*)(p + 16));
      if (tag < I8_TAG && !is_weak(p)) add_all(DATA(p), LEN(p));
    }
  }

  // These three come when all else has been read, and return false once they are done. Only the lists of the collector are sure to be up to date.
  B is_reached(V p) { return p < low || !is_in_use(p) || has_bit(seen, p); }
  [[gnu::noinline]] B add_weak_values(void) {
    constexpr u64 MAX_PASSES = 4;
    if (weak.passes == MAX_PASSES) return false;
    auto item = [](VectorOf<R>& v, u64 n) { return n < v.length ? R_P(v.items[n]) : nullptr; };
    auto& [young, old] = weak_tables_made;
    P keys = HAS_PARTS ? item(old, weak.table) ?: item(young, weak.table - old.length) : item(weak_lists, 2 * weak.table);
    // A value may lead to another key.
    if (!keys) return weak = { live - weak.live_before > live / 64 ? weak.passes + 1 : MAX_PASSES, 0, 0, live }, true;
    P values = HAS_PARTS ? keys : item(weak_lists, 2 * weak.table + 1);
    u64 length = is_reached(P_V(keys)) ? std::min(LEN(keys), LEN(values)) : 0;
    for (u64 &n = weak.entry, stop = std::min(n + 4 * BATCH, length); n < stop; n += 1 + HAS_PARTS)
      if (is_reached(Elements(keys).key(n))) Elements(values).each(n + HAS_PARTS, [&](V value) { add(value); });
    if (weak.entry >= length) weak.table++, weak.entry = 0;
    return true;
  }
  [[gnu::noinline]] B weigh_handles(void) {
    u64 length = list_of_handles ? std::min<u64>(LEN(list_of_handles), BRIDGE.sizes.size()) : 0;
    for (u64 &id = next_handle, stop = std::min(id + 4 * BATCH, length); id < stop; id++)
      if (V handle = Elements(list_of_handles).first(id); is_in_use(handle) && has_bit(seen, handle)) held += BRIDGE.sizes[id];
    return next_handle < length;
  }
  [[gnu::noinline]] B find_lost_target(void) {
    auto& registered = target_lists[OF_REGISTRIES].all;
    u64 length = !minds_targets || has_lost_target ? 0 : registered.length;
    for (u64 &n = next_target, stop = std::min(n + 4 * BATCH, length); n < stop; n++) has_lost_target |= !is_reached(registered.items[n].object);
    return next_target < length;
  }

  // See "scan_words" in tracing.h.
  void add_card(Address card, auto is_dead) {
    P at = R_P(card);
    auto guess = [&](Address p) { if (is_cell(p) && may_refer(p, at)) add(p); };
    for (; at < R_P(card) + CARD; at += 4)
      if ((UNTYPED(u32, at) - low < high - low || upper_size) && !is_dead(P_V(at)) && !is_number(at)) if (guess(UNTYPED(u32, at)); upper_size) each_upper_reading(at, guess);
  }
  // What has been stored in the cells of the build, of those that pass for roots.
  void add_cards_of_build(auto is_root) {
    for (Address card = HEAP; card < HEAP + program.heap_size; card += CARD) {
      if (!was_written(card) || !is_in_use(card) || has_no_references(*PAGE_OF(card))) continue;
      if (!has_objects(*PAGE_OF(card))) add_card(card, [&](Address p) { return !is_root(start_of_cell(p)); });
      else for (Address cell = start_of_cell(card); cell < card + CARD; cell += PAGE_OF(card)->size) if (is_root(cell)) push(cell);
    }
  }
  [[gnu::noinline]] void add_roots(B with_links = true) {
    end_runs();
    for (Address list : std::span(weak_lists.items, weak_lists.length)) put_bit(seen, list + GRANULE, true);
    if (with_links) for (R link : attic.links()) add(link.word);
    {
      std::optional<ImageSearch> image;
      if (program.piece_count) image.emplace().run_without_heap();
      auto is_dead = [&](Address p) { return image && image->is_unreached(p); };
      // These come first, since a guess does not look into storage.
      for (u32* o = (u32*)R_P(program.objects); *o; o++)
        if ((was_written(*o) || was_written(*o + 28)) && !is_absent(*o) && HEADER(R_P(*o)) && !is_dead(*o)) visit(R_P(*o));
      for (Address card = IMAGE; card < IMAGE + program.data_size; card += CARD) if (was_written(card)) add_card(card, is_dead);
      if (low != HEAP) add_cards_of_build([](Address) { return true; });
      else for (Address card : std::span(cards_of_build.items, cards_of_build.length)) if (!is_absent(card)) add_card(card, is_dead);
    }
    Scratch::release();
  }
  // The way to an async function that waits, and so to all its variables, may be gone in the next turn. But it is short, so this goes breadth first.
  [[gnu::noinline]] void read_near_roots(void) {
    for (u64 n = 0, most = STRESSING ? BATCH : std::min(object_count, 4 * NEAR) + NEAR; n < std::min(object_count, most); n++)
      if (Address p = std::exchange(objects[n], R {}); is_cell(p) && Marker::leads_on[PAGE_OF(p)->bin]) visit(R_P(p));
  }
  // What waits may have become any other cell, or a part of one.
  void invent_stale_addresses(void) {
    for (u64 tries = 64; tries--;)
      if (Address p = page_top * PAGE - 1 - stress.below(std::min<u64>(2 * state.used_pages * PAGE + 1, 1 << 24)); is_in_use(p))
        push(start_of_cell(p)), add(p), read({ p & -8, 4, 8, tries % 2 ? VALUE : WORD });
  }
  // Returns whether it has finished. The loop does not wait meanwhile, so a long pause has been a long turn.
  [[gnu::noinline]] B run_slice(void) {
    if (end_runs(); tests_scouts()) invent_stale_addresses();
    auto start = MonotonicTime::now(), deadline = start + (STRESSING ? 0_us : std::clamp((start - paused_at) / 32, 250_us, 30_ms));
    for (u64 round = 1; object_count || list_count || add_weak_values() || weigh_handles() || find_lost_target(); round++) {
      if (round % 16 == 0 && (paused_at = MonotonicTime::now()) >= deadline) return false;
      if (list_count && (object_count < BATCH || list_count > MAX_LISTS / 64)) {
        if (read_some(); list_count > MAX_LISTS / 64) continue;
      }
      Address batch[BATCH], *last = batch;
      while (last < std::end(batch) && object_count) __builtin_prefetch(R_P(*last++ = objects[--object_count]));
      for (Address p : std::span(batch, last)) if (is_cell(p) && Marker::leads_on[PAGE_OF(p)->bin]) visit(R_P(p));
    }
    return true;
  }
};
