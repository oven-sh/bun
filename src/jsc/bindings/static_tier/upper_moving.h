// clang-format off
// What moving.h is for a heap that has passed 4 GB. When most of that has died, the survivors go to the lowest pages that are free.
//
// The same kinds move, and the same things pin them. But the marker only lists the objects that it has read, which are read twice more here.

class UpperMover {
  Marker& m;
  Page* targets[ALL_BINS] {};
  // The cells that have the address of another instead.
  u64* left_bits = m.new_bits();

  // Goes through what "drain_upper" marks without pinning it. The first function takes a reference and whether that is to storage, and returns the new one.
  static void each_reference(P o, auto follow, auto pin) {
    auto one = [&](auto& place, B is_storage = false) { if (Address from = place, to = follow(from, is_storage); to != from) place = to; };
    auto values = [&](P at, u64 count) { for (; count--; at += 8) one(UNTYPED(V, at)); };
    auto borrowed = [&](Address at) { if (P_V(o) < HEAP || at - P_V(o) > PAGE_OF(o)->size) pin(at); };
    auto body = [&](Body* b) {
      if (pin(b->proto); b->room) b->room & 1 ? one(b->slots, true) : borrowed(b->slots), values(R_P(b->slots), SHAPE(b)->count);
    };
    u32 tag = TAG(o);
    if (tag != OBJECT_TAG && tag != FUNCTION_TAG && tag != ARRAY_TAG && tag != CELL_TAG && tag != STRING_TAG) pin(P_V(o));
    if (tag >= SYMBOL_TAG) return;
    if (tag - OBJECT_TAG < 2) {
      if (!is_bodiless(o)) body((Body*)(o + 4));
      if (!has_fields(o)) return;
      FieldRange d = range_of_fields(o);
      for (u32 k = 0; k < d.halves; k++) one(UNTYPED(R, o + d.start + 8 * d.values + 4 * k));
      values(o + d.start, d.values);
    } else if (tag - FUNCTION_TAG < 2) values(o + 24, INFO(o)->captures), body((Body*)(o + 4));
    else if (tag == STRING_TAG) !(EXTRA(o) & VIEW) ? (void)0 : is_rope(o) ? (one(ROPE(o)->left), one(ROPE(o)->right)) : pin(OWNER(o));
    else if (tag - ARRAY_TAG < I8_TAG - ARRAY_TAG) {
      if (Address data = P_V(DATA(o)); tag != ARRAY_TAG || EXTRA(o) & SHIFTED) pin(P_V(o)), pin(Marker::storage_of(o) ?: data);
      else if (!(EXTRA(o) & OWNS_DATA)) borrowed(data);
      else if (Address to = follow(data, true); to != data) point(o, to);
      body((Body*)(o + 16)), values(DATA(o), LEN(o));
    } else if (tag == CELL_TAG) values(o + 8, LEN(o));
    else if (tag >= I8_TAG) pin(Marker::bytes_kept_by(o) ?: P_V(BYTES_OF(o))), body((Body*)(o + 16));
  }
  static void point(P p, Address data) {
    if (P_V(DATA(p)) >= UPPER) HEADER(p) &= ~DATA_IN_HEADER;
    ((Sequence*)p)->point_at(data);
  }
  void pin_parts(P o) {
    // Only the page tells "move" what a cell is, so it has to agree.
    auto check = [&](V v, B is_storage) { return m.is_inside(v) && has_storage(*PAGE_OF(v)) != is_storage ? (m.pin(v), v) : v; };
    if (each_reference(o, check, [&](V v) { m.pin(v); }); TAG(o) < SYMBOL_TAG) return;
    const Outline& outline = OUTLINE_OF(o);
    for (auto step : std::span((Outline::Step*)R_P(outline.steps), outline.fields)) m.pin(follow(o, step));
    if (outline.has_storage) m.add_storage<true>(o, nullptr);
  }
  Address take_cell(u32 bin) {
    Page*& page = targets[bin];
    if (!page || page->used * page->size == page->carved) {
      // The heap cannot be extended now.
      if (lacks_pages_for(PAGE)) return 0;
      page = new_page(bin), SWEPT(*page) = page->carved;
    }
    return (page - state.pages) * PAGE + page->used++ * page->size;
  }
  // A cell may have grown into its padding.
  static u32 bin_for(P p, const Page& page) {
    if (page.bin < BINS && (EXTRA(p) & VIEW || Mover::is_flat_string(p, page))) return Mover::bin_for(p, page);
    return page.size == cell_size(page.bin) ? page.bin : page.bin / BINS * BINS + bin_of(page.size);
  }
  void move(Address from, const Page& page) {
    u32 bin = bin_for(R_P(from), page), size = std::min<u32>(page.size, cell_size(bin));
    Address to = take_cell(bin);
    if (!to) return;
    P old = R_P(from), p = R_P(to);
    // Its slots, elements or characters may be in the cell itself. If it has room for none, they are at its end.
    if (memcpy(p, old, size); !has_storage(page) && TAG(p) != CELL_TAG) {
      if (TAG(p) == STRING_TAG ? !(EXTRA(p) & VIEW) : TAG(p) == ARRAY_TAG && !(EXTRA(p) & OWNS_DATA))
        if (u64 offset = DATA(old) - old; offset <= size) point(p, to + offset);
      // Without room, an odd word is a distance that still holds, or a number such as the size of a table.
      if (TAG(p) != STRING_TAG && !is_bodiless(p) && !((body_of(p)->room ?: body_of(p)->slots.word) & 1))
        if (u64 offset = body_of(old)->slots.tested() - from; offset <= size) body_of(p)->slots = to + offset;
    }
    for (u64* bits : { live_bits, older_bits, ripe_bits }) put_bit(bits, to, has_bit(bits, from));
    // It may hold young cells.
    for (u64 at = from & -CARD; at < from + size; at += CARD) if (*card_of(at) || (card_ages[from / PAGE] && earlier_cards[at / CARD])) note_stores(p, size);
    UNTYPED(Address, old) = to, put_bit(left_bits, from, true);
  }
  B should_go(u64 n, const Page& page) {
    if (STRESSING && stress.seed) return stress.below(8);
    return !count_bits(m.pin_bits, n) && count_bits(live_bits, n) * page.size < PAGE * 3 / 4;
  }
  V forwarded(V v) { return m.is_inside(v) && has_bit(left_bits, v) ? UNTYPED(Address, R_P(v)) : v; }

public:
  UpperMover(Marker& m) : m(m) {}
  [[gnu::cold, gnu::noinline]] static void loosen_pages(void) { Mover::each_page([](u64, Page& page) { page.is_loose = page.size && !is_span(page); }); }
  [[gnu::noinline]] void run(void) {
    Mover::prepare(m);
    for (u32 o : m.objects) pin_parts(R_P(address_for(o)));
    allocate_from(first_own() / PAGE);
    // In this order, neighbors stay so.
    for (u64 n = first_own() / PAGE, end = page_top; n < end; n++) {
      Page& page = state.pages[n];
      if (page_state[n] != USED || !page.is_loose || !should_go(n, page)) continue;
      for (Address cell = n * PAGE; cell < n * PAGE + page.carved; cell += page.size) if (has_bit(live_bits, cell) && !has_bit(m.pin_bits, cell)) move(cell, page);
    }
    List<V> tables;
    for (u32 word : m.objects) {
      P o = R_P(forwarded(address_for(word)));
      B has_moved = false;
      each_reference(o, [&](V v, B) { V to = forwarded(v); return has_moved |= to != v && has_objects(*PAGE_OF(v)), to; }, [](V) {});
      // The hash of an object is that of its address.
      if (has_moved && TAG(o) == ARRAY_TAG && is_hashed_table(o)) tables.append(P_V(o));
    }
    for (V t : tables) index_again(t);
    for (auto& made : weak_tables_made) for (R& t : std::span(made.items, made.length)) t = forwarded(t);
    forward_targets(m, [&](Address p) -> Address { return forwarded(p); });
    Mover::finish(m, left_bits);
  }
};

// Such a move reads all that is alive three times, in one pause, and has it twice until it ends.
// So it waits until that is little and a small part of the pages, and those have doubled since the last one.
constexpr i64 MOST_MOVED_ABOVE = 192 << 20;
static u64 pages_after_upper_move;
static B is_upper_move_due(void) {
  i64 pages = state.used_pages - enclosed_pages, live = marked_bytes - i64_min(state.outside_bytes, marked_bytes);
  pages_after_upper_move = i64_min(pages_after_upper_move, pages);
  return live < MOST_MOVED_ABOVE && pages * (i64)PAGE > i64_max(3 * live, 2 * pages_after_upper_move * PAGE) + (64 << 20);
}
