// clang-format off
// The cards of the image are roots, even in an object that has died. The first node of a linked queue would keep all later ones.
// So as the heap of a closed or open program grows, a search finds the dead objects of the image and clears them. In parts, a complete collection does that.
//
// The marker cannot tell, since a reference to the image needs no barrier, and it does not follow those.
// A single number that passes for the address of a dead node keeps the queue, and a large heap always has one. So the search only guesses where the marker does.

// See "piece" in src/image.ts. They are in the order of their addresses. The rest of the image is always in use.
struct ImagePiece {
  enum Kind : u32 { OBJECT, STORAGE, BYTES };
  u32 at;
  u32 kind : 2, size : 30;

  B is_cleared_object(void) const { return kind == OBJECT && !HEADER(R_P(at)); }
  // Whether it keeps any cell alive.
  UNSANITIZED B is_root(void) const {
    for (u32 p = at; p < at + size; p += 4)
      if (!was_written(p)) p |= CARD - 4;
      else if (upper_size || UNTYPED(u32, R_P(p)) - first_own() < page_top * PAGE - first_own()) return true;
    return false;
  }
  void clear(void) const {
    // It may be among the "unique_bodies".
    Body* body = kind == OBJECT && program.realm && is_object(at) ? body_of(R_P(at)) : nullptr;
    R shape = body ? body->shape : R(0);
    if (memset(R_P(at), 0, size); body) body->shape = shape;
    // Its keys would stay with that.
    if (Shape* s = (Shape*)R_P(shape); (u64)s >= HEAP && s->flags & UNIQUE) forget_tally(s), s->count = 0, s->properties = s->index = 0;
  }
};

// Right after a collection.
struct ImageSearch {
  // One that may be the last resort cannot count on room for its own.
  B borrows_bits = false;
  std::span<const ImagePiece> pieces { (ImagePiece*)R_P(program.pieces), program.piece_count };
  // Those that will be cleared unless they are reached. The search ends when there are none.
  B* is_suspect = (B*)Scratch::calloc(pieces.size());
  u64 suspects = 0;
  // A bit for each word of the pieces that have not been reached, and for each cell that has.
  u8* unreached = (u8*)Scratch::calloc(program.data_size / 32 + 1);
  u64 low = first_own(), size = page_top * PAGE - low;
  // Most searches touch little of it.
  std::span<char> room_of_seen = borrows_bits ? std::span<char>() : std::span(map_room(size / GRANULE / 8 + 8), size / GRANULE / 8 + 8);
  u64* seen = borrows_bits ? borrow_bits() : (u64*)room_of_seen.data() - low / GRANULE / 64;
  ~ImageSearch() { if (!borrows_bits) munmap(room_of_seen.data(), room_of_seen.size()); }
  // Without parts, nothing reads these between the end of a full collection and the start of the next, which clears them.
  u64* borrow_bits(void) {
    RELEASE_ASSERT(!HAS_PARTS && !is_collecting);
    return clear_sparingly(older_bits + low / GRANULE / 64, older_bits + (low + size) / GRANULE / 64), older_bits;
  }
  // The long ones come last, since the search makes resident what it reads, and may end without them.
  List<u32> pending, long_pending;
  R* top = (R*)mark_stack;
  // With the lists of "scan_roots". It may be the last resort, so no long list grows by doubling.
  static u64 most_scratch(P frame) { return 5ul * program.piece_count + program.data_size / 16 + (first_frame - frame) / 4 * (upper_size ? 13 : 5) + PAGE; }

  void flip(const ImagePiece& piece) {
    for (u32 n = (piece.at - IMAGE) / 4, end = n + piece.size / 4; n < end; n = (n | 7) + 1) unreached[n / 8] ^= ((1 << std::min(end - n, 8u)) - 1) << n % 8;
  }
  [[gnu::noinline]] void reach_piece(u32 p) {
    u32 n = std::ranges::upper_bound(pieces, p, {}, &ImagePiece::at) - pieces.begin() - 1;
    flip(pieces[n]), (pieces[n].size > PAGE ? long_pending : pending).append(n), suspects -= std::exchange(is_suspect[n], false);
  }
  static B may_be_at(Address p, P at) { return !at || (!is_number(at) && !is_in_canary(at) && may_refer(p, at)); }
  // A guess comes with its place.
  ALWAYS_INLINE void reach(Address p, P at = nullptr) {
    if (u64 n = (p - IMAGE) / 4; n < program.data_size / 4) return unreached[n / 8] >> n % 8 & 1 && may_be_at(p, at) ? reach_piece(p) : void();
    if (p - low >= size || page_state[p / PAGE] != USED) return;
    Address cell = start_of_cell(p);
    if (has_bit(live_bits, cell) && !has_bit(seen, cell) && !has_no_references(*PAGE_OF(cell)) && may_be_at(p, at)) put_bit(seen, cell, true), *top++ = cell;
  }
  [[gnu::noinline]] UNSANITIZED void scan(const void* from, const void* to) {
    work += 64 + ((P)to - (P)from);
    for (P at = (P)(((u64)from + 3) & -4); at + 4 <= to; at += 4)
      if (reach(UNTYPED(u32, at), at); UNLIKELY(upper_size)) each_upper_reading(at, [&](Address p) { reach(p, at); });
  }
  void scan_vector(const auto& v) { for (Address p : std::span(v.items, v.length)) work += 4, reach(p); }
  // About the time that it has taken, in cycles.
  u64 work = program.data_size;
  // For "mark_bridge".
  B is_inside(V v) { return V_is_ref(v); }
  void guess(Address p) { reach(p); }
  [[gnu::noinline]] void mark(V v) { if (work += 8; V_is_ref(v)) reach(v); }

  // Returns whether its owner is to read it. Any other is a piece or a root.
  B is_own_storage(Address p) { return p >= low || (reach(p), false); }
  UNSANITIZED void read_values(P at, u64 count) { for (; count--; at += 8) mark(UNTYPED(V, at)); }
  UNSANITIZED void read_inferred(P o) {
    const Outline& outline = OUTLINE_OF(o);
    for (auto steps : { outline.traced_steps(false), outline.fixed_steps(false) }) for (auto step : steps) mark(follow(o, step));
    if (outline.element_size && !outline.is_typed && is_own_storage(P_V(DATA(o))))
      for (auto steps : { outline.traced_steps(true), outline.fixed_steps(true) })
        for (auto step : steps) for (u64 n = 0; n < LEN(o); n++) mark(follow(DATA(o) + n * outline.element_size, step));
    for (u32 offset : outline.tables)
      if (Table* t = offset ? TABLE((TableRef*)(o + offset)) : 0; is_own_storage(P_V((P)t))) each_in_table(t, [&](Key key, V value) { mark(key & 1 ? 0 : +key), mark(value); });
  }
  UNSANITIZED void read_dynamic(P o) {
    Body* b = body_of(o);
    if (reach(b->shape), reach(b->proto); b->room && is_own_storage(b->slots)) read_values(R_P(b->slots), SHAPE(b)->count);
    if (is_function(P_V(o))) read_values(o + 24, INFO(o)->captures);
    else if (is_list(o) && is_own_storage(P_V(DATA(o)))) read_values(DATA(o), LEN(o));
  }
  // An object has to be finished. Storage only gets here if something other than its owner points at it.
  UNSANITIZED void read(Address cell) {
    P o = R_P(cell);
    Page& page = *PAGE_OF(cell);
    if (work += 64; page.size && page.bin == bin_of(VIEW_SIZE)) return EXTRA(o) & VIEW ? mark(OWNER(o)) : void();
    u32 tag = has_objects(page) ? TAG(o) : 0;
    if (tag >= OBJECT_TAG && is_typed(o) && (u64)BYTES_OF(o) < low) reach((u64)BYTES_OF(o));
    if (tag == STRING_TAG) is_rope(o) ? (mark(ROPE(o)->left), mark(ROPE(o)->right)) : EXTRA(o) & VIEW ? mark(OWNER(o)) : void();
    else if (tag == CELL_TAG) read_values(o + 8, LEN(o));
    else if (tag >= OBJECT_TAG && !is_dynamic(o)) read_inferred(o);
    else if (tag >= OBJECT_TAG && !lacks_body(o) && !has_fields(o)) read_dynamic(o);
    else scan(o, o + size_of_cell(cell));
  }

  B find_suspects(B suspects_all) {
    for (u64 n = 0; n < pieces.size(); n++) suspects += is_suspect[n] = pieces[n].kind != ImagePiece::BYTES && (suspects_all || pieces[n].is_root()) && !pieces[n].is_cleared_object();
    if (!suspects) return false;
    for (auto& piece : pieces) if (piece.kind != ImagePiece::BYTES) flip(piece);
    return pending.reserveCapacity(pieces.size()), true;
  }
  void scan_between_pieces(void) {
    u32 from = IMAGE;
    for (auto& piece : pieces) scan(R_P(std::exchange(from, piece.at + piece.size)), R_P(piece.at));
    // The lists of all objects and of the pieces come last.
    scan(R_P(from), R_P(program.objects));
  }
  // For scout.h.
  B is_unreached(Address p) { u64 n = (p - IMAGE) / 4; return n < program.data_size / 4 && unreached[n / 8] >> n % 8 & 1; }
  // It gives up on what is far from the variables, or it would stop the program to make all of a large table resident.
  void run_without_heap(void) {
    // The system maps a block at a time.
    constexpr u64 BLOCK = 64 << 10, MAX_BLOCKS = 32;
    if (size = 0; !find_suspects(false)) return;
    scan_between_pieces();
    B* is_read = (B*)Scratch::calloc(program.data_size / BLOCK + 1);
    for (u64 next = 0, blocks = 0; suspects && (next < pending.size() || long_pending.size());) {
      const ImagePiece* piece = &pieces[next < pending.size() ? pending[next++] : long_pending.takeLast()];
      if (!was_written(piece->at)) {
        B& is_known = is_read[(piece->at - IMAGE) / BLOCK];
        u64 more = !is_known + piece->size / BLOCK;
        if (blocks + more > MAX_BLOCKS) continue;
        blocks += more, is_known = true;
      }
      scan(R_P(piece->at), R_P(piece->at) + piece->size);
    }
  }
  void scan_roots(P frame) {
    SkippedWords skipped { frame };
    each_stale_word([&](P at) { if (skipped.covers(at)) skipped.add(at); });
    skipped.each_range_between([&](P start, P end) { scan(start, end); });
    // The objects that the stack points at may be unfinished.
    List<R> pinned;
    pinned.reserveCapacity(top - (R*)mark_stack);
    top = std::remove_if((R*)mark_stack, top, [&](R cell) { return has_objects(*PAGE_OF(cell)) && (pinned.append(cell), true); });
    for (R cell : pinned) scan(R_P(cell), R_P(cell) + size_of_cell(cell));
    scan_between_pieces(), scan(NEW_SYMBOLS, NEW_SYMBOLS + symbol_bytes);
    scan(KEPT(start, bss), KEPT(stop, bss)), scan(KEPT(start, data), KEPT(stop, data)), scan(state.pair, &state.region);
    scan_vector(arena_chunks), scan_vector(permanent_cells[0]), scan_vector(remains);
    for (R link : attic.links()) work += 4, reach(link.word);
    // The "weak_lists" are no roots: one that has been cleared stays listed, and is empty. But "drop_symbol_entries" has yet to read these entries.
    if (symbol_search) for (Waiting w : symbol_search->entries) work += 8, reach(w.keys), reach(w.values);
    for (auto& list : target_lists) for (Target t : std::span(list.all.items, list.all.length)) work += 4, reach(t.object);
    if (the_bridge) mark_bridge(*this);
  }
  // Whether a piece that has not been reached leads to a very long chain of cells that have not either.
  B starts_chain(const ImagePiece& piece) {
    constexpr u32 LONG = 1 << 12;
    R* next = top = (R*)mark_stack;
    u32 depth = 0;
    for (scan(R_P(piece.at), R_P(piece.at) + piece.size); next < top && depth < LONG; depth++)
      for (R* end = top; next < end; next++) read(*next);
    // Another piece may lead there too.
    if (depth == LONG) for (R cell : std::span((R*)mark_stack, top)) put_bit(seen, cell, false);
    return depth == LONG;
  }
  // Returns whether it has cleared any.
  B run(P frame, B suspects_all) {
    if (!find_suspects(suspects_all)) return false;
    for (scan_roots(frame); suspects && (pending.size() || long_pending.size() || top > (R*)mark_stack);) {
      // Mostly, the image leads to all of them without the heap.
      if (auto& list = pending.size() ? pending : long_pending; list.size()) {
        const ImagePiece* piece = &pieces[list.takeLast()];
        scan(R_P(piece->at), R_P(piece->at) + piece->size);
        continue;
      }
      R batch[32], *end = batch;
      while (end < std::end(batch) && top > (R*)mark_stack) __builtin_prefetch(R_P(*end++ = *--top));
      for (R cell : std::span(batch, end)) read(cell);
    }
    // See "keepUnread" in src/image.ts, which cannot look into every object.
    if (suspects && program.sees_deaths) {
      memset(unreached, 0, program.data_size / 32 + 1);
      for (u64 n = 0; n < pieces.size(); n++) if (is_suspect[n] && !starts_chain(pieces[n])) is_suspect[n] = false, suspects--;
    }
    for (u64 n = 0; n < pieces.size(); n++) if (is_suspect[n]) pieces[n].clear();
    return suspects;
  }
};

static B awaits_marks(void) { return question || symbol_search || doubts || census; }
// A few handles may keep most of the engine's memory.
static i64 kept_bytes(void) { return marked_bytes + marked_bulk + (is_connected() ? engine_size() : 0); }
OUTLINE void clear_dead_pieces(void) {
  // In pages, since a number of bytes could pass for an address.
  static u32 due;
  // A cache that is replaced leaves the heap about twice as large, and no more. So allocation pays for a search too, more slowly while those are in vain.
  // If memory is short, there may be no room for that much. A search that is short for the size of the heap then waits for none.
  static i64 paid_at, barely_paid_at, fruitless;
  u32 live = kept_bytes() / PAGE, next = live + i64_min(3 * live, (last_page_limit() - FIRST_PAGE - state.used_pages) / 3);
  if (std::exchange(has_cleared_pieces, false)) due = std::min(due, next);
  if (std::exchange(is_image_search_due, false)) paid_at = barely_paid_at = 0;
  // The build does not see an addon whose path is computed.
  if (Bun__process_dlopen_count && !program.sees_deaths) return;
  // A check then notices the use of any piece that the search has missed.
  B is_test = (STRESSING || program.inspects) && (collections < 4 || !(collections % 32) || (is_pressed && is_feigned(2)));
  // The search makes the image resident. But the longer a queue gets until then, the likelier a stale word points at one of its nodes.
  B waits = !is_test && (!was_full || (live <= due && state.allocated / (i64)PAGE < (is_pressed || is_relieving_both ? barely_paid_at : paid_at)) || live * PAGE < (512 << 10) + i64_min(4 * program.data_size, 32 << 20));
  if (waits && !is_build_suspected) return;
  u64 spare = 0;
  // On suspicion, the lists of a large image may borrow the last room.
  if (u64 bytes = ImageSearch::most_scratch((P)__builtin_frame_address(0)); UNLIKELY(lean.is_on) && bytes > scratch_size)
    for (bytes += 512 << 10, spare = spare_count(); !makes_room_beside_heap(bytes) && growth.left < bytes;)
      if (!is_build_suspected || !gives_spare_piece()) return map_spare_pieces(spare);
  {
    ImageSearch search { true };
    has_cleared_pieces = search.run((P)__builtin_frame_address(0), is_test) || is_feigned(2);
    has_found_dead_in_build |= has_cleared_pieces;
    fruitless = has_cleared_pieces ? 0 : i64_min(fruitless + (live <= due), 3);
    paid_at = (state.allocated + (128 << fruitless) * (i64)search.work) / (i64)PAGE;
    barely_paid_at = (state.allocated + 4 * (i64)search.work) / (i64)PAGE - live / 8;
  }
  if (is_test || live > due) due = next;
  if (Scratch::release(); spare) map_spare_pieces(spare);
  // A full collection frees what they have kept. If it came any later, the next queue would pass for live data, and each would get longer than the last.
  if (has_cleared_pieces) allowance -= std::exchange(until_collection, 0);
}
