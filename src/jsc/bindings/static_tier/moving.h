// clang-format off
// Empties sparse pages into the holes of others, at the end of a collection between two jobs of a program in parts. See "Moving" in DESIGN.md.
//
// Only a cell in a loose page moves, and only if the marker has reached it in no other way than through the places that it has listed.
// Whatever else marks a cell, or merely looks like its address, pins it.

// Whether the stack has only the loop of the prelude. No code of the program or the runtime is then at work, or waits for the engine.
static B is_between_jobs(void) {
  B is_below_prelude = false, is_below_native = false;
  for (auto fp = (const u64*)__builtin_frame_address(0); has_own_caller(fp); fp = (const u64*)*fp) {
    u64 pc = return_address(fp);
    if (pc - CODE > program.code_size) is_below_native = is_below_prelude;
    else if (is_below_prelude = true; is_below_native || is_in_part(pc)) return false;
  }
  return true;
}

static void list_stale_words(Marker&, const u64* left_bits);
OUTLINE void forward_targets(Marker&, const WTF::ScopedLambda<Address(Address)>&);
class Mover {
  friend class UpperMover;
  Marker& m;
  // Of each size: the pages that take cells, and how far the first of them has been filled.
  struct { u32 page, offset; } targets[ALL_BINS] {};
  // The cells that have the address of another instead. They keep their marks until that has been read.
  u64* left_bits = m.new_bits();
  // See cold.h.
  i64 credit = compression_credit(m.reason), saved = 0;
  P parcel = (P)Scratch::malloc(PARCEL_ROOM);
  // A parcel is there twice for a moment, which a process must be able to afford.
  B takes_tomes = program.compresses_tomes && m.reason & TIGHTLY && !is_move_needed && !has_little_memory && !lean.is_on, has_left_tome = false;
  // See "loosen_pages".
  static inline i64 sparse_credit, text_credit;
  static inline u64 last_text;
  // Nothing is freed before the sweep, so each copy adds to the peak. What does not fit is left to the next move.
  u64 most_bytes = INT64_MAX;
  B has_room_for(u64 bytes) { return state.used_pages * PAGE + bytes <= most_bytes; }

  // For any address in a cell that was marked.
  u32 forwarded(u32 p) {
    if (!m.is_inside(p) || !PAGE_OF(p)->is_loose) return p;
    u32 cell = start_of_cell(p);
    return has_bit(left_bits, cell) ? forwarded(((FreeCell*)R_P(cell))->next + (p - cell)) : p;
  }
  void leave(u32 from, u32 to) {
    // What holds an old cell needs no card.
    if (STRESSING && is_old(from) && !is_old(to)) report_misuse("a young cell takes the place of an old one", R_P(to));
    if (diary.tick) diary.births[to / 16] = std::exchange(diary.births[from / 16], 0);
    *(FreeCell*)R_P(from) = { 0, to }, put_bit(left_bits, from, true);
  }
  u32 take_hole(u32 bin) {
    for (auto& [n, offset] = targets[bin];; n = state.pages[n].next, offset = 0) {
      if (!n) n = new_page(bin) - state.pages;
      for (Page& page = state.pages[n]; page.used * page.size < page.carved;)
        if (u32 cell = n * PAGE + std::exchange(offset, offset + page.size); !has_bit(live_bits, cell)) return page.used++, SWEPT(page) = page.carved, page_contents[n] = UNSEARCHED, cell;
    }
  }
  // For an unpinned cell. Among the text, that is a string.
  static B is_flat_string(P p, const Page& page) { return page.bin < BINS && !(EXTRA(p) & (VIEW | BUFFER)); }
  // A short string has often been given room to spare.
  static u32 bin_for(P p, const Page& page) { return is_flat_string(p, page) ? bin_of(16 + (LEN(p) << IS_WIDE(p))) : page.bin; }
  // Its slots, elements or characters may be in the cell itself. If it has room for none, they are at its end.
  static void point_at_itself(P p, u32 from, const Page& page) {
    auto follow = [&](u32& at) { at += at - from <= page.size ? P_R(p) - from : 0; };
    if (has_storage(page) || TAG(p) == CELL_TAG) return;
    if (is_asleep(p)) return sleeps_packed(p) || body_of_sleeper(p).room & 1 ? (void)0 : follow(BODY(p)->slots.word);
    if (TAG(p) == STRING_TAG ? !(EXTRA(p) & VIEW) : TAG(p) == ARRAY_TAG && !(EXTRA(p) & OWNS_DATA)) follow(((Sequence*)p)->data_word);
    if (TAG(p) != STRING_TAG && !is_bodiless(p) && !(body_of(p)->room & 1)) follow(body_of(p)->slots.word);
  }
  void move(u32 from, const Page& page) {
    u32 bin = bin_for(R_P(from), page), size = cell_size(bin), to = take_hole(bin);
    copy_bytes(R_P(to), R_P(from), size), point_at_itself(R_P(to), from, page);
    for (u64* bits : { live_bits, older_bits, ripe_bits }) put_bit(bits, to, has_bit(bits, from));
    // It may hold young cells.
    for (u64 at = from & -CARD; at < from + size; at += CARD) if (*card_of(at) || (card_ages[from / PAGE] && earlier_cards[at / CARD])) note_stores(R_P(to), size);
    leave(from, to);
  }
  void each_movable(u64 n, auto visit) {
    for (u64 at = n * WORDS_OF_PAGE; at < (n + 1) * WORDS_OF_PAGE; at++)
      for (u64 bits = live_bits[at] & ~m.pin_bits[at] & ~left_bits[at]; bits; bits &= bits - 1) visit(R_P(start_of_cell((64 * at + __builtin_ctzl(bits) + 1) * GRANULE - 1)));
  }
  // Of a string, which holds nothing. An old object is about to point at it.
  static void make_old(u32 s) { for (u64* bits : { live_bits, older_bits, ripe_bits }) put_bit(bits, s, true); }
  // There are no targets yet, so it goes to a new page.
  P new_string(P data, u64 length, u32 wide) {
    u64 size = 16 + (length << wide);
    P s = size <= MAX_SMALL ? R_P(take_hole(bin_of(size))) : take_pages(size, false);
    if (!PAGE_OF(s)->size) PAGE_OF(s)->is_string = PAGE_OF(s)->has_only_numbers = true;
    *(Sequence*)s = Sequence { { STRING_TAG }, length, P_R(s + 16), wide };
    return copy_bytes(s + 16, data, size - 16), make_old(P_R(s)), s;
  }
  void give_characters(P view) { OWNER(view) = P_R(new_string(DATA(view), LEN(view), IS_WIDE(view))), ((Sequence*)view)->data_word = OWNER(view) + 16; }
  B is_pinned(u32 p) { return !PAGE_OF(p)->is_loose || has_bit(m.pin_bits, p); }
  B is_cold(u32 s) { return credit > 0 && !is_pinned(s) && (m.reason & TIGHTLY || STRESSING || is_old(s)) && suits_compression(R_P(s), takes_tomes); }
  // Takes a flat string or a view, and returns whether it has left.
  B compress(u32 from) {
    P s = R_P(from);
    // A hash of zero would have to be computed again when a table is indexed.
    if (!is_cold(from) || !has_room_for(0) || !str_hash(s) || (STRESSING && stress.seed && !stress.below(4))) return false;
    // What has been expanded is probably read again.
    if (was_compressed(s) && !(m.reason & TIGHTLY) && !STRESSING && (str_hash(s) + text_moves) % 4) return false;
    return UNLIKELY(is_tome(s)) ? pack_tome(from) : pack(from, parcel);
  }
  [[gnu::noinline]] B pack_tome(u32 from) {
    i64 bytes = bytes_of_text(R_P(from));
    if (!has_room_for(2 * bytes)) return false;
    if (bytes > credit) return has_left_tome = true, false;
    if (!may_shrink(parcel, R_P(from))) return credit -= 4 * cold_block(), false;
    P room = map_room(bytes + BLOCK_ROOM);
    B has_left = pack(from, room);
    return munmap(room, bytes + BLOCK_ROOM), has_left;
  }
  B pack(u32 from, P room) {
    P s = R_P(from);
    u64 bytes = bytes_of_text(s), size = pack_text(room, s);
    // Each frame takes a while to set up.
    if (credit -= bytes + 2048; !size) return false;
    u32 to = take_hole(BINS + bin_of(sizeof(Rope)));
    *ROPE(R_P(to)) = cold_rope(s, room, size, [&](P data, u64 length) { return new_string(data, length, 0); });
    if (was_compressed(s)) cold_uses(R_P(to)).thaws = cold_uses(s).thaws;
    // What the program keeps reading would make it rest over and over.
    saved += was_compressed(s) ? 0 : bytes - size;
    return make_old(to), leave(from, to), true;
  }
  // Views that are all that is left of a much longer text get their own characters, and so do short ones of a text that may be compressed.
  void settle_views(void) {
    auto owner_of = [](u32 view) -> u32 { return OWNER(R_P(view)); };
    auto bytes_of = [](u32 view) { return 16ul + (LEN(R_P(view)) << IS_WIDE(R_P(view))); };
    auto may_grow = [&](u32 view) { return EXTRA(R_P(owner_of(view))) & BUFFER && 8ul * LEN(R_P(view)) > LEN(R_P(owner_of(view))) && !is_old(view) && !(m.reason & TIGHTLY) && !STRESSING; };
    // Whatever has pinned either may have the address of the characters.
    for (u32 view : m.views) if (is_pinned(view) || is_pinned(owner_of(view)) || may_grow(view)) m.set(owner_of(view));
    auto lonely = std::ranges::partition(m.views, [&](u32 view) { return !m.is_dead(owner_of(view)) && !is_cold(owner_of(view)); });
    std::ranges::sort(lonely, {}, owner_of);
    for (auto first = lonely.begin(), end = first; (first = end) != lonely.end();) {
      u64 total = 0, owner = owner_of(*first);
      for (; end != lonely.end() && owner_of(*end) == owner; end++) total += usable_size(bytes_of(*end));
      if (4 * total > (m.is_dead(owner) ? 3 : 1) * size_of_cell(owner) || !has_room_for(total)) {
        if (!m.is_dead(owner) || end != first + 1 || !compress(*first)) m.set_loosely(owner);
        continue;
      }
      for (u32 view : std::span(first, end)) if (!compress(view)) give_characters(R_P(view));
    }
    m.views.removeAllMatching([&](u32 view) { return has_bit(left_bits, view); });
    for (u32 view : m.views) start_of_cell(P_R(DATA(R_P(view)))) == owner_of(view) ? (void)(m.list_place(view + 8, false), m.list_place(view + 16, false)) : m.pin(owner_of(view));
  }
  // Of equal strings, one stays. Only a frame on the stack appends to one in place.
  void merge_strings(void) {
    u64 count = 1;
    each_page([&](u64 n, Page& page) { count += page.is_loose && page.bin < BINS ? count_bits(live_bits, n) : 0; });
    while (count > 1024 && !has_room_for(Namesakes::bytes_for(count))) count /= 2;
    Namesakes known(count);
    each_page([&](u64 n, Page& page) {
      if (page.is_loose && page.bin < BINS) each_movable(n, [&](P s) {
        if (!is_flat_string(s, page)) return;
        u32 other = known.find_or_add(P_R(s), LEN(s) > 1024 ? hash_of_samples(DATA(s), bytes_of_text(s)) : str_hash(s), [&](u32 other) {
          P t = R_P(other);
          return LEN(t) == LEN(s) && !((EXTRA(t) ^ EXTRA(s)) & 7) && same_bytes(DATA(t), DATA(s), bytes_of_text(s));
        });
        if (!other) return;
        // Either may have its hash.
        EXTRA(R_P(other)) |= EXTRA(s), make_old(other), leave(P_R(s), other);
      });
    });
  }
  void compress_strings(void) {
    // A view needs the characters of its owner. The credit only goes down.
    for (u32 view : m.views) if (u32 owner = forwarded(OWNER(R_P(view))); is_cold(owner)) m.pin(owner);
    // The longest gain most.
    for (B is_large : { true, false })
      each_page([&](u64 n, Page& page) {
        if (page.is_loose && page.bin < BINS && (is_large ? !page.size : page.size > MAX_COPIED)) each_movable(n, [&](P s) { if (is_flat_string(s, page)) compress(P_R(s)); });
      });
  }
  // See shelf.h. The cell itself stays, but for a while it has the address of its rope in place of its header.
  struct Kept { u32 cell; u64 head; };
  List<Kept> shelve_cells(void) {
    List<Kept> kept;
    auto owner_of = [](u32 view) -> u32 { return OWNER(R_P(view)); };
    for (u32 view : m.views) if (is_pinned(view) || PAGE_OF(owner_of(view))->size) m.set(owner_of(view));
    m.views.removeAllMatching([&](u32 view) { return is_pinned(owner_of(view)) && (m.set(owner_of(view)), true); });
    std::ranges::sort(m.views, {}, owner_of);
    each_page([&](u64 n, Page& page) {
      u32 cell = n * PAGE;
      if (page.size || page.head != n || is_pinned(cell)) return;
      u64 first = m.views.size(), size = size_of_cell(cell), total = 0;
      while (first && owner_of(m.views[first - 1]) == cell) total += bytes_of_text(R_P(m.views[--first]));
      u64 count = m.views.size() - first;
      B is_seen = !m.is_dead(cell), is_parcel = size <= MAX_TOME && UNTYPED(u32, R_P(cell) + 16) == Parcel::MARK;
      if (count) m.set_loosely(cell);
      // Each view takes a cell now, and a copy of its own later.
      B suits = count <= 4 + size / (STRESSING ? 64 : 32 << 10) && total <= 4 * size && first_own() / PAGE + state.used_pages + BINS + count / 8 < last_heap_end() / PAGE;
      if (suits && !is_parcel && (is_seen ? LEN(R_P(cell)) > MAX_COPIED && is_flat_string(R_P(cell), page) : count)) {
        auto shelve = [&](u32 from) {
          u32 rope = take_hole(BINS + bin_of(sizeof(Rope)));
          put_on_shelf(rope, R_P(from), cell), make_old(rope), make_old(cell), leave(from, rope), page.used = EVICTABLE;
        };
        for (u32 view : m.views.subspan(first)) LEN(R_P(view)) > MAX_COPIED ? shelve(view) : give_characters(R_P(view));
        if (is_seen) kept.append({ cell, UNTYPED(u64, R_P(cell)) }), shelve(cell);
      }
      m.views.shrink(first);
    });
    if (m.views.size()) die("a view has lost its owner");
    return kept;
  }
  // Those that will be emptied, from the top: that leaves room for large cells there. The others become targets.
  List<u32> choose_pages(void) {
    List<u32> chosen;
    i64 holes[ALL_BINS] {};
    each_page([&](u64 n, Page& page) { if (page.size && !is_span(page) && (page.used = count_bits(live_bits, n))) holes[page.bin] += page.carved - page.used * page.size; });
    auto should_go = [&](u64 n, Page& page) -> B {
      if (INSPECTOR_WANTS(TO_MOVE)) return true;
      if (STRESSING && stress.seed) return stress.below(8);
      if (count_bits(m.pin_bits, n)) return false;
      u32 needed = 0;
      page.bin < BINS ? each_movable(n, [&](P p) { needed += cell_size(bin_for(p, page)); }) : (void)(needed = page.used * page.size);
      return needed < page.carved - PAGE / 8 && (holes[page.bin] >= page.carved || (m.reason & TIGHTLY && needed + PAGE / 8 < page.used * page.size));
    };
    each_page([&](u64 n, Page& page) {
      if (!page.size || !page.used) return;
      if (page.is_loose && should_go(n, page)) holes[page.bin] -= page.carved, chosen.append(n);
      else page.next = std::exchange(targets[page.bin].page, n);
    });
    return chosen;
  }
  // Whether a cell has left is hard to predict, so the places are sorted out without a branch.
  void mend(u32* first, u32* end) {
    u32* out = first;
    for (u32& place : std::span(first, end)) __builtin_prefetch(R_P(place = forwarded(place)), 1);
    for (u32 place : std::span(first, end))
      if (u32 p = UNTYPED(u32, R_P(place)); m.is_inside(p)) *out = place, out += PAGE_OF(p)->is_loose && has_bit(left_bits, start_of_cell(p));
    for (u32* at = first; at < out; at++) {
      if (at + 12 < out) __builtin_prefetch(R_P(UNTYPED(u32, R_P(at[12]))));
      UNTYPED(u32, R_P(*at)) = forwarded(UNTYPED(u32, R_P(*at)));
    }
  }
  // The hash of an object is that of its address.
  B has_moved_key(V t) {
    P entries = R_P(forwarded(P_R(DATA(t))));
    for (u32 n = 0; n < LEN(t); n += 1 + TABLE_WIDTH(t))
      if (V key = UNTYPED(V, entries + 8ul * n); m.is_inside(key) && has_objects(*PAGE_OF(key)) && forwarded(key) != key) return true;
    return false;
  }

public:
  Mover(Marker& m) : m(m) {}
  static void each_page(auto visit) {
    for (u64 n = page_top; n-- > first_own() / PAGE;) if (page_state[n] == USED) visit(n, state.pages[n]);
  }
  // Before the marking. Listing the places that point into a page takes time and memory. A large cell never moves, but may be merged.
  static void loosen_pages(u32 reason) {
    u32 most = reason & TIGHTLY ? PAGE * 7 / 8 : PAGE / 2;
    auto has_views = [left = (i64)((16 << 20) / PAGE)](Page& page) mutable { return (page.bin == bin_of(VIEW_SIZE) || page.bin == BINS + bin_of(sizeof(Rope))) && left-- > 0; };
    // A large heap takes several rests, or one would make a new peak.
    sparse_credit = reason & SHELVING ? 0 : reason & TIGHTLY ? (32 << 20) + state.used_pages * PAGE / 64 : INT64_MAX;
    auto is_sparse = [&](Page& page) { return page.used * page.size < (page.bin < BINS && !is_move_needed ? PAGE / 4 : most) && (sparse_credit -= page.used * page.size) > 0; };
    each_page([&](u64, Page& page) {
      page.is_loose = !page.size ? state.pages[page.head].is_string : is_span(page) ? true : STRESSING ? !stress.seed || stress.below(16) : has_views(page) || is_sparse(page) || INSPECTOR_WANTS(TO_MOVE);
    });
    if (reason & SHELVING) return;
    // All of the other short texts may go to new pages, and hashing them is slow. So if there are many, they take turns.
    text_credit = (reason & TIGHTLY ? 24 << 20 : 6 << 20) + state.used_pages * PAGE / 64;
    for (u64 end : { last_text, page_top })
      each_page([&](u64 n, Page& page) {
        if (n < end && text_credit > 0 && page.size && page.bin < BINS && !page.is_loose && !STRESSING)
          page.is_loose = true, last_text = n, text_credit -= page.used * page.size;
      });
  }
  void move_cells(void) {
    most_bytes = state.used_pages * PAGE + room_for_move();
    settle_views();
    merge_strings();
    if (credit > 0) compress_strings();
    has_more_to_compress = (credit <= 0 || has_left_tome) && saved > 2 << 20;
    text_after_move = credit <= 0 && saved > 512 << 10 ? 0 : INT64_MAX, text_moved_at = MonotonicTime::now(), text_moves++;
    memset(targets, 0, sizeof targets);
    List<u32> chosen = choose_pages();
    u64 used = state.used_pages, emptied = 0;
    // Only text may need new pages.
    for (u32 n : chosen | std::views::reverse)
      if (Page& page = state.pages[n]; page.bin >= BINS || has_room_for(0)) emptied++, each_movable(n, [&](P p) { move(P_R(p), page); });
    has_more_to_compress |= i64_min(sparse_credit, text_credit) <= 0 && used + emptied > state.used_pages + (2 << 20) / PAGE;
  }
  static void prepare(Marker& m) {
    // Caches have the addresses of their slots.
    for (auto& bodies : unique_bodies) for (Address b : std::span(bodies.items, bodies.length)) m.pin(b), m.pin(((Body*)R_P(b))->slots);
    Natives::Loop::eachTextOfJobs([&](const void* text) { m.pin((V)text); });
    pin_prototypes_of_crates(m);
    if (state.cold_key) state.cold_key = 0;
  }
  void run(void) {
    prepare(m);
    List<Kept> kept = m.reason & SHELVING ? shelve_cells() : (move_cells(), List<Kept>());
    for (u32& t : m.hashed_tables) if (t = forwarded(t); !has_moved_key(t)) t = 0;
    m.places.take_all([&](u32* first, u32* end) { mend(first, end); });
    each_address_in_attic([&](u32& p) { p = forwarded(p); });
    for (auto [cell, head] : kept) UNTYPED(u64, R_P(cell)) = head, put_bit(left_bits, cell, false);
    for (u32 t : m.hashed_tables) if (t) index_again(t);
    for (auto& tables : weak_tables_made) for (R& t : std::span(tables.items, tables.length)) t = forwarded(t);
    forward_targets(m, [&](Address p) -> Address { return forwarded(p); });
    if (STRESSING) list_stale_words(m, left_bits);
    finish(m, left_bits);
  }
  static void finish(Marker& m, const u64* left_bits) {
    each_page([&](u64 n, Page& page) {
      for (u64 at = n * WORDS_OF_PAGE; page.is_loose && (page.size || page.head == n) && at < (n + 1) * WORDS_OF_PAGE; at++) live_bits[at] &= ~left_bits[at];
      page.is_loose = false;
    });
    m.reason &= ~MOVING, m.size = page_top * PAGE - m.low + 1;
  }
};

// Those in this thread's pages of the main heap. The allocator only lists them in its dump.
static void each_malloc_block(auto visit) {
  u64 own = (u64)mi_zalloc(8);
  char *dump = mi_heap_dump_json(true, false), *at = dump;
  RELEASE_ASSERT(dump);
  auto after = [&](const char* text) { return strtoul(strstr(at, text) + strlen(text), &at, 10); };
  std::map<u64, u64> threads;
  do { u64 page = after("\"id\":"); threads[page] = after("\"thread_id\":"); } while (at[1] == ',');
  auto thread_of = [&](u64 block) { return std::prev(threads.upper_bound(block))->second; };
  threads[0] = ~0ul, at = strchr(at, '[') + 1;
  do {
    u64 block = after("["), size = after(",");
    // With the sanitizer, its own block ends with a canary, which is another number each time.
    if (block != (u64)dump && block != own && thread_of(block) == thread_of(own)) visit((P)block, size);
  } while (at[1] == ',');
  mi_free(dump), mi_free((P)own);
}

// Of a string of the engine. Only one value is listed for all blocks of a size, so such a constant would hide the others, or count with them.
static UNSANITIZED bool is_hash_or_text(P block, u64 at, u64 size) {
  struct [[gnu::packed]] Head { u32 hash, references; u64 characters; u32 length; };
  static_assert(offsetof(Head, hash) == WTF::StringImpl::hashAndFlagsOffset() && offsetof(Head, characters) == WTF::StringImpl::dataOffset());
  static_assert(offsetof(Head, length) == WTF::StringImpl::lengthMemoryOffset());
  if ((at && at < 16) || size < sizeof(Head)) return false;
  Head own = { UNTYPED(u32, block), 0, UNTYPED(u64, block + 8), UNTYPED(u32, block + 16) };
  // A WTF::StringImpl that is followed by its characters.
  if (own.characters == (u64)block + sizeof own) return at < sizeof own + own.length;
  // The buffer of a WTF::CString has its length there.
  if (u64 end = 16; own.characters < size - 16) {
    while (end < size && isASCIIPrintable(block[end])) end++;
    return at && at < end && end == 16 + own.characters && !block[end];
  }
  // The characters of a literal, a symbol or a substring are elsewhere. In any other block, that address may not be readable.
  char16_t text[512];
  B is_narrow = own.hash & WTF::StringImpl::flagIs8Bit();
  iovec to = { text, own.length * (is_narrow ? 1ul : 2ul) }, from = { (P)own.characters, to.iov_len };
  if (at || to.iov_len > sizeof text || process_vm_readv(getpid(), &to, 1, &from, 1, 0) != (i64)to.iov_len) return false;
  StringView view = is_narrow ? StringView(std::span((const Latin1Character*)text, own.length)) : StringView(std::span<const char16_t>(text, own.length));
  return view.hash() == own.hash >> WTF::StringHasher::flagCount;
}

// For BUN_STATIC_STALE: where there still is an address in a cell that has left. See "Stress" in DEVELOPING.md.
static UNSANITIZED void list_stale_words(Marker& m, const u64* left_bits) {
  static const char* path = getenv("BUN_STATIC_STALE");
  static FILE* file = path ? fopen(path, "ae") : 0;
  static std::bitset<1 << 20>* is_listed = file ? new std::bitset<1 << 20> : 0;
  if (!file) return;
  auto is_stale = [&](u32 word) { return m.is_inside(word) && PAGE_OF(word)->is_loose && has_bit(left_bits, start_of_cell(word)); };
  auto is_foreign = [](P block, u64 at, u64 size) UNSANITIZED {
    // The cells of the engine have hashes and scrambled links. An address would be a whole pointer there, or an integer.
    if (the_bridge && BRIDGE.realm && BRIDGE.realm->vm().heap.objectSpace().blocks().set().contains((JSC::MarkedBlock*)block))
      return at % 8 || (UNTYPED(u32, block + at + 4) && !JSC::JSValue::decode(UNTYPED(u64, block + at)).isInt32());
    if (the_bridge && BRIDGE.realm)
      for (auto* random : { &BRIDGE.realm->vm().random(), &BRIDGE.realm->vm().heapRandom() }) if ((u64)(block + at - (P)random) < sizeof *random) return true;
    // A bucket of WTF's ParkingLot has random numbers for fairness. They follow their seed, which is its own address.
    if (size >= 120 && size <= 128 && at - 40 < 16 && UNTYPED(u32, block + 32) == (u32)(u64)block) return true;
    // Nothing writes or reads the end of a block of weak handles, which has what was there before.
    if (the_bridge && BRIDGE.realm && size == JSC::WeakBlock::blockSize && at >= size - size % sizeof(JSC::WeakImpl) && &((JSC::WeakBlock*)block)->heap() == &BRIDGE.realm->vm().heap) return true;
    if (is_hash_or_text(block, at, size)) return true;
    // Half of a time, in seconds or milliseconds. It would get a new chance at each move.
    if (f64 time = at + 8 > size ? 0 : UNTYPED(f64, block + at); time > 1e-3 && time < 1e13) return true;
    // A packed pointer has six bytes, at any offset.
    u8 is_resident;
    for (u64 start = at - std::min<u64>(at, 4); start <= at + 2 && start + 6 <= size; start++) {
      u64 p = (u64)UNTYPED(u16, block + start + 4) << 32 | UNTYPED(u32, block + start);
      // The static atoms are variables of Bun, so they have low addresses.
      if (start == at + 2 && p >= (u64)__data_start && p + sizeof(WTF::StringImpl) <= (u64)_end && is_hash_or_text((P)p, 0, sizeof(WTF::StringImpl))) return true;
      // In the table of atoms, one may follow an empty slot, which has what was there before. Unless it points near the table, it may be the top of a tagged value.
      if (start == at + 2 && std::abs((i64)(p - (u64)block)) >> 32) break;
      if (p >> 40 && !mincore((P)(p & -getpagesize()), 1, &is_resident)) return true;
    }
    return false;
  };
  auto search = [&](const char* where, u64 kind, P from, u64 size, u32 except = 0) UNSANITIZED {
    for (u64 at = 0; at + 4 <= size; at += 4) {
      u32 word = UNTYPED(u32, from + at);
      // The engine has flags in the top bytes of its pointers.
      if (!is_stale(word) || word == except || (at % 8 && !(u16)word) || is_foreign(from, at, size)) continue;
      // The name of a shape is a hash.
      u64 place = kind ? at : (u64)from + at;
      if (auto was = (*is_listed)[mix(kind << 40 | place << 8 | *where) % (1 << 20)]; !was) was = true, fprintf(file, "%s %lu %#lx = %#x\n", where, kind, place, word);
    }
  };
  // These only matter within a call.
  std::ranges::fill(state.pair, state.call = 0), state.arguments = 0;
  SetForScope no_noise(stress.random, 0);
  search("image", 0, (P)IMAGE, program.data_size), search("state", 0, (P)STATE, offsetof(State, cold_key)), search("variable", 0, __data_start, _end - __data_start);
  for (u64 n = FIRST_PAGE; n * PAGE < HEAP + program.heap_size; n++)
    if (page_state[n] == USED && !state.pages[n].size && state.pages[state.pages[n].head].used == FOREVER) search("build", 0, PAGE_START(n), PAGE);
  for (auto& cells : permanent_cells) for (u32 p : std::span(cells.items, cells.length)) if (p >= HEAP) search("permanent", size_of_cell(p), R_P(p), size_of_cell(p));
  each_object(HEAP, [&](P p, B) {
    if (m.is_dead(P_V(p)) || is_stale(P_R(p)) || !HEADER(p)) return;
    // Its values are left to "verify_marks".
    u32 tag = TAG(p), size = PAGE_OF(p)->size, head = tag == CELL_TAG ? 8 : tag - OBJECT_TAG < 2 ? 20 : tag - FUNCTION_TAG < 2 ? 24 : is_dynamic(p) ? 32 : size;
    search("object", tag, p, std::min(head, size), P_R(p) + size);
  });
  // What lists have once held.
  [](auto*... v) { (std::fill(v->items + v->length, v->items + v->capacity, 0), ...); }(weak_tables_made, weak_tables_made + 1, unique_bodies, &shapes_of_owned, &retired_shapes);
  auto wipe = [](auto& list, u64 taken) UNSANITIZED { for (u64 n = 0; n < list.capacity(); n++) if (n < taken || n >= list.size()) list.begin()[n].pointer = 0; };
  if (the_bridge) wipe(BRIDGE.incoming, BRIDGE.taken), wipe(BRIDGE.outgoing, 0);
  // That empties the engine's free lists, each of which has a random secret.
  std::optional<JSC::HeapIterationScope> pause;
  if (the_bridge && BRIDGE.realm) pause.emplace(BRIDGE.realm->vm().heap);
  each_malloc_block([&](P block, u64 size) { search("malloc", size, block, size); });
  fflush(file);
}
