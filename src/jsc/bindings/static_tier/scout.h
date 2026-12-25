// clang-format off
// Estimates how much of the heap is alive, in short slices between turns. For lull.h, which would otherwise stop a program for a collection in vain.
//
// It changes nothing and needs no barrier, since only that decision depends on it. What it misses passes for dead: all that only the stack,
// the runtime's variables or a weak table lead to. Anything may be freed between two slices, so each address is only a guess when its turn comes.
struct Scout {
  static constexpr u64 MAX_OBJECTS = 1 << 22, MAX_LISTS = 1 << 16, BATCH = 32;
  // Of "Outline::Step".
  static constexpr u16 VALUE = 0, WORD = 32;
  struct Places { Address at; u32 count; u16 stride, shift; };

  u64 end, object_count, list_count;
  i64 live;
  R objects[MAX_OBJECTS];
  Places lists[MAX_LISTS];
  u64 seen[];

  static u64 size_for(u64 end) { return sizeof(Scout) + end / GRANULE / 8 + 8; }
  static Scout* start(void) {
    u64 end = page_top * PAGE;
    auto* made = (Scout*)mmap(0, size_for(end), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (made == MAP_FAILED) return nullptr;
    madvise(made, size_for(end), MADV_NOHUGEPAGE);
    return made->end = end, made->add_roots(), made;
  }
  void stop(void) { munmap(this, size_for(end)); }

  B is_in_use(V p) { return p - HEAP < end - HEAP && page_state[p / PAGE] == USED; }
  B is_cell(Address p) {
    if (!is_in_use(p) || start_of_cell(p) != p) return false;
    // As in "cell_at". What is in a span is never read.
    Page& page = *PAGE_OF(p);
    return !page.size || is_span(page) || p % PAGE < SWEPT(page) || (p % PAGE < page.carved && (HAS_PARTS ? has_bit(older_bits, p) || has_bit(ripe_bits, p) : has_bit(live_bits, p)));
  }
  ALWAYS_INLINE B count(V p) {
    if (p % 4 || !is_in_use(p) || has_bit(seen, p)) return false;
    return put_bit(seen, p, true), live += p < first_own() ? 0 : size_of_cell(p), true;
  }
  void push(Address p) { if (object_count < MAX_OBJECTS) objects[object_count++] = p; }
  ALWAYS_INLINE void add(V p) { if (count(p) && Marker::leads_on[PAGE_OF(p)->bin]) push(p); }
  [[gnu::noinline]] void read(Places list) {
    for (; list.count-- && is_in_use(list.at); list.at += list.stride) add(list.shift ? +UNTYPED(R, R_P(list.at)) : UNTYPED(V, R_P(list.at)));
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
      for (auto step : std::span(steps + o.fields, o.element_steps)) add_all(DATA(p) + step.offset, LEN(p), o.element_size, step.shift);
      for (u32 offset : o.tables) if (Table* t = offset ? TABLE((TableRef*)(p + offset)) : 0) add_table(t);
    } else if (tag - OBJECT_TAG < 2) {
      if (!is_bodiless(p)) add_body((Body*)(p + 4));
      if (!is_packed(p)) return;
      const Declaration& d = declaration_for(p);
      add_all(p + d.start, d.values), add_all(p + d.start + 8 * d.values, d.halves, 4, WORD);
    } else if (tag - FUNCTION_TAG < 2) add_body((Body*)(p + 4)), add_all(p + 24, INFO(p)->captures);
    else if (tag == CELL_TAG) add_all(p + 8, LEN(p));
    else if (tag - ARRAY_TAG <= BYTES_TAG - ARRAY_TAG) {
      add_storage(p), add_body((Body*)(p + 16));
      if (tag < I8_TAG && !is_weak_table(p)) add_all(DATA(p), LEN(p));
    }
  }

  [[gnu::noinline]] void add_roots(void) {
    end_runs(), recall_ages();
    for (Address list : std::span(weak_lists.items, weak_lists.length)) put_bit(seen, list, true);
    {
      std::optional<ImageSearch> image;
      if (program.piece_count) image.emplace().run_without_heap();
      auto is_dead = [&](Address p) { return image && image->is_unreached(p); };
      // These come first, since a guess does not look into storage.
      for (u32* o = (u32*)R_P(program.objects); *o; o++)
        if ((was_written(*o) || was_written(*o + 28)) && HEADER(R_P(*o)) && !is_dead(*o) && !has_bit(seen, *o)) visit(R_P(*o));
      auto guess = [&](Address p) { if (is_cell(p)) add(p); };
      auto add_card = [&](Address card) {
        for (P at = R_P(card); at < R_P(card) + CARD; at += 4)
          if (!is_dead(P_V(at)) && !is_number(at)) if (guess(UNTYPED(u32, at)); upper_size) each_upper_reading(at, guess);
      };
      for (Address card = IMAGE; card < IMAGE + program.data_size; card += CARD) if (was_written(card)) add_card(card);
      for (Address card : std::span(cards_of_build.items, cards_of_build.length)) add_card(card);
    }
    Scratch::release();
  }
  // Returns whether it has finished.
  [[gnu::noinline]] B run_slice(Seconds length) {
    end_runs(), recall_ages();
    auto deadline = MonotonicTime::now() + length;
    for (u64 round = 1; object_count || list_count; round++) {
      if (round % 16 == 0 && MonotonicTime::now() >= deadline) return false;
      if (list_count && (object_count < BATCH || list_count > MAX_LISTS / 64)) {
        Places &rest = lists[list_count - 1], part = rest;
        part.count = std::min<u32>(rest.count, 4 * BATCH), rest.at += part.count * part.stride, list_count -= !(rest.count -= part.count);
        if (read(part); list_count > MAX_LISTS / 64) continue;
      }
      Address batch[BATCH], *last = batch;
      while (last < std::end(batch) && object_count) __builtin_prefetch(R_P(*last++ = objects[--object_count]));
      for (Address p : std::span(batch, last)) if (is_cell(p) && Marker::leads_on[PAGE_OF(p)->bin]) visit(R_P(p));
    }
    return true;
  }
};
