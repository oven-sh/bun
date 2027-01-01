// clang-format off
// A view only keeps its owner if that takes about as little as copies would. So whatever makes a string need not know how long it will be kept.
//
// A full collection leaves the owners of views unmarked at first. Then the views of each owner that nothing else has reached get their own characters,
// unless those would take most of its room. No cell moves. Whatever has the address of the characters has marked their owner, is a root that has the view, or is seen by "keep_borrowed".

class Owners {
  Marker& m;
  // Neighbors with the same owner, and the size of their copies.
  struct Stretch { u32 owner, bytes; };
  List<Stretch> stretches;
  Page* targets[BINS] {};
  // The least that has been marked since there was nothing to gain.
  static inline u64 settled_bytes;

  // That has a marked cell of its own, and an owner that is not marked. A stale word may have marked a cell that has never been filled, or has been freed.
  ALWAYS_INLINE void each_lonely_view(auto visit) {
    for (u64 n = first_own() / PAGE; (n = past_gap(n)) < page_top; n++)
      if (page_state[n] == USED && m.defers_owner_of(n * PAGE))
        for (Address at = n * PAGE, size = state.pages[n].size, end = at + state.pages[n].carved; at < end; at += size)
          if (P view = R_P(at); has_bit(live_bits, at) && EXTRA(view) & VIEW && m.is_dead(OWNER(view))) visit(view);
  }
  // An owned text is freed by its frame, and a shelved one takes no memory.
  B is_plain(Address owner) { return PAGE_OF(owner)->bin < BINS && has_no_references(*PAGE_OF(owner)) && (PAGE_OF(owner)->size || PAGE_OF(owner)->used != EVICTABLE) && !(HEADER(R_P(owner)) & IS_PILED); }
  static B is_plain(P view, Address owner) {
    Address data = ((Sequence*)view)->data();
    return TAG(view) == STRING_TAG && !(HEADER(view) & IS_PILED) && data >= owner + 16 && data + bytes_of_text(view) <= owner + size_of_cell(owner);
  }
  void add(Stretch stretch) {
    Address owner = address_for(stretch.owner);
    // Mostly the owner need not be read.
    if (m.cell_at(owner) == owner) 4ul * stretch.bytes <= 3 * size_of_cell(owner) ? stretches.append(stretch) : m.keep_cell(owner);
  }
  // The room of a buffer does not count. Without it, the next sum would need another buffer.
  static B are_copies_smaller(u64 bytes, Address owner) { return 4 * bytes <= 3 * std::min(size_of_cell(owner), bytes_of_text(R_P(owner))); }
  // Only the marks tell which other cells are free, and they are not final. So it goes to a new page.
  P take(u64 size) {
    if (P p = size > MAX_SMALL ? take_pages(size, false) : 0) return PAGE_OF(p)->is_string = PAGE_OF(p)->has_only_numbers = true, p;
    Page*& page = targets[bin_of(size)];
    if (!page || SWEPT(*page) == page->carved) page = new_page(bin_of(size));
    return PAGE_START(page - state.pages) + (SWEPT(*page) += page->size) - page->size;
  }
  void give_characters(P view, P owner) {
    P copy = take(size_when_flat(view));
    if (INSPECTS(THE_REST)) Fast::inspect_copy(copy);
    // A text that has been growing may go on.
    B grows = EXTRA(owner) & BUFFER && ends_buffer(view, owner, IS_WIDE(view));
    set_sequence(copy, STRING_TAG, LEN(view), P_R(copy + 16), IS_WIDE(view) | grows * as_buffer(LEN(view)));
    memcpy(copy + 16, DATA(view), bytes_of_text(view));
    // As an old cell, it needs no card.
    if (put_bit(live_bits, P_R(copy), true); HAS_PARTS) put_bit(older_bits, P_R(copy), true), put_bit(ripe_bits, P_R(copy), true);
    OWNER(view) = P_R(copy), point_data(view, copy + 16), m.work += 64 + bytes_of_text(view) / 8;
  }
  void keep_borrowed(void) {
    auto keep_if_owner = [&](Address cell) { if (cell && std::ranges::binary_search(stretches, word_for(cell), {}, &Stretch::owner)) m.keep_cell(cell); };
    for (Address cell : m.texts_before_words) keep_if_owner(cell);
    if (stretches.size()) Natives::Loop::eachTextOfJobs([&](const void* text) { keep_if_owner(m.cell_at((Address)text)); });
  }

public:
  Owners(Marker& m) : m(m) {}
  // A small heap has little to gain, and so has one that has not grown. A thawed string only gets this chance.
  static B is_due(void) {
    settled_bytes = std::min<u64>(settled_bytes, marked_bytes);
    return thawed.length || (state.used_pages > (4 << 20) / PAGE && (is_pressed || marked_bytes >= settled_bytes + settled_bytes / 16));
  }
  [[gnu::noinline]] void settle(void) {
    Stretch last {};
    each_lonely_view([&](P view) __attribute__((always_inline)) {
      if (last.bytes && last.owner != OWNER(view).word) add(std::exchange(last, {}));
      last = { OWNER(view).word, std::min<u64>(last.bytes + (size_when_flat(view) * 9 / 8 + 15) / 16 * 16, UINT32_MAX) };
    });
    if (last.bytes) add(last);
    std::ranges::sort(stretches, {}, &Stretch::owner), m.work += 64 * stretches.size(), keep_borrowed();
    if (thawed.length) std::ranges::sort(thawed.all(), {}, &Thawed::flat);
    // Nothing is freed before the sweep, so each copy adds to the peak. What does not fit is left to the next collection.
    u64 most = stretches.isEmpty() ? 0 : std::min<u64>(state.used_pages * PAGE / 8, memory_to_spare()), total = 0;
    for (auto at = stretches.begin(); at != stretches.end();) {
      u64 word = at->owner, owner = address_for(word), bytes = 0;
      while (at != stretches.end() && at->owner == word) bytes += at++->bytes;
      // The heap cannot be extended here. Each bin may need a page, and some are shunned.
      B fits = total + bytes <= most && !may_be_unmapped((page_top + BINS + 2 * ROUND_PAGES + shunned_count + 2) * PAGE + 2 * (total + bytes));
      if (fits && m.is_dead(owner) && is_plain(owner) && are_copies_smaller(bytes, owner) && may_copy_thawed(m, owner, bytes)) total += bytes, note_freed_text(size_of_cell(owner) - bytes);
      else m.keep_cell(owner);
    }
    if (total) each_lonely_view([&](P view) {
      Address owner = OWNER(view);
      if (m.cell_at(owner) == owner) is_plain(owner) && is_plain(view, owner) ? give_characters(view, R_P(owner)) : m.keep_cell(owner);
    });
    settled_bytes = total ? 0 : marked_bytes;
    m.defers_owners = false, m.finish();
  }
};
