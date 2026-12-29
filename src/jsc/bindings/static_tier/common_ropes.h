// clang-format off
// A sum may only be made to be passed, as in `log("body: " + body)`. To flatten each would take quadratic time, although nothing reads them.
// So once most of a rope lies in common cells, it crosses as a rope over those, and only the rest is copied. See common_text.h.
//
// That rest has to stay short while the string inside of the sum grows. So some of the rope is flattened, but far enough down to be a part of the next one too.

// So many sums at the top of a rope may be gone by the next time. If one of them took the room of a buffer, the string that lasts could not grow there.
// Each time that happens all the same, twice as many are left alone above the next cell.
constexpr u64 PASSING_SUMS = 8;
// To go through a sum takes as long as to copy so many characters.
constexpr u64 SUM_COST = 256;
INLINE u64 most_sums(u64 length) { return 2 * PASSING_SUMS + length / SUM_COST; }
// A string of either side, and its share of the whole rope.
template<typename Text> struct RopePiece { Text text; u64 at, length; };
// A common string that is no buffer passes that on to its first sum.
static B is_first_sum_of(P owner) { return !(EXTRA(owner) & BUFFER) && is_common(owner) && !PAGE_OF(owner)->outgrown && (PAGE_OF(owner)->outgrown = true); }

// Those of the latest message that were left as ropes. See "prepare_for_engine".
NO_ROOT struct { u64 count, bytes; } waiting_sums;

// The ropes of the two sides. "in_common" takes a piece that is no sum, and returns a flat string that starts with it, or null.
// "flatten_in_common" returns the same for a sum. It only takes a new cell if the old one is outgrown, or if it is told to.
struct OwnRopes {
  typedef RopePiece<P> Piece;
  static constexpr B IS_PICKED_WHEN_FLAT = true;
  // A repetition of a long unit is a sum of those. What is left of the last one is copied. See repeats.h.
  static B has_pieces(P s) { return is_sum(s) || (is_rope(s) && is_repeat(s) && may_be_common(ROPE(s)->split, IS_WIDE(unit_of(s)))); }
  static B is_wide(P s) { return IS_WIDE(s); }
  static void each_piece(Piece sum, auto take) {
    Rope rope = *ROPE(sum.text);
    if (is_repeat(sum.text)) for (u64 at = 0; at + rope.split <= sum.length; at += rope.split) take(Piece { R_P(rope.left), sum.at + at, rope.split });
    else take(Piece { R_P(rope.left), sum.at, rope.split }), take(Piece { R_P(rope.right), sum.at + rope.split, sum.length - rope.split });
  }
  // Nothing can collect between the pieces. So they stay as they are once a collection is owed, unless there is no other way.
  static B may_flatten(void) { return !is_collection_owed || BRIDGE.must_share; }
  // Nor may one take the room that has been made for the whole sums. If it is most of them, its own is not going to need that.
  static B has_room_for(P piece) {
    u64 bytes = bytes_of_text(piece), all = BRIDGE.must_share ? 0 : waiting_sums.bytes;
    return can_make_common(bytes) && !cannot_get_pages_for(2 * bytes + (2 * bytes < all ? all : all - std::min(all, bytes)) + ROOM_FOR_ERROR);
  }
  static P in_common(Piece piece) {
    // Unlike other drafts, a repetition does not become flat however often it is copied.
    if (P s = piece.text; is_rope(s) && is_repeat(s) && may_flatten() && (BRIDGE.must_share || is_picked_for_common(bytes_of_text(s))) && has_room_for(s))
      flatten(s), make_common(owner_of_text(s));
    if (is_rope(piece.text) || !becomes_common(piece.text, piece.length)) return nullptr;
    return HISTORY(owner_of_text(piece.text)).is_piece = true, piece.text;
  }
  static P flatten_in_common(P s, Growth sum, B must_move) {
    if (!may_flatten()) return nullptr;
    if (!flattens_in_place(s)) {
      B is_outgrown = sum.growing && PAGE_OF(sum.buffer)->outgrown < MAX_OUTGROWN;
      if (!(is_outgrown || is_first_sum_of(sum.buffer) || must_move) || !has_room_for(s)) return nullptr;
      flatten(s);
    }
    return has_own_characters(owner_of_text(s), DATA(s)) ? (make_common(owner_of_text(s)), s) : nullptr;
  }
  // See "is_ripe".
  static void shorten(P) {}
};
JSC::JSString* piece_of(JSC::JSRopeString*, unsigned);
template<auto fiber> struct RopePieces {
  friend JSC::JSString* piece_of(JSC::JSRopeString* rope, unsigned n) { return (rope->*fiber)(n); }
};
template struct RopePieces<&JSC::JSRopeString::fiber>;
struct EngineRopes {
  typedef RopePiece<JSC::JSString*> Piece;
  // By then its characters are in the engine's memory, so even a single sum needs its chance.
  static constexpr B IS_PICKED_WHEN_FLAT = false;
  static B has_pieces(JSC::JSString* s) { return s->isNonSubstringRope(); }
  static B is_wide(JSC::JSString* s) { return !s->is8Bit(); }
  static void each_piece(Piece sum, auto take) {
    JSC::JSString* piece;
    for (u32 n = 0; n < JSC::JSRopeString::s_maxInternalRopeLength && (piece = piece_of(sum.text->asRope(), n)); n++, sum.at += piece->length()) take(Piece { piece, sum.at, piece->length() });
  }
  static P in_common(Piece piece) {
    P s = string_in_common(piece.text->tryGetView());
    // The engine has this buffer anyway, and would otherwise leave its room for a copy.
    if (s && EXTRA(owner_of_text(s)) & BUFFER && has_room_in_common(bytes_of_text(s))) make_common(owner_of_text(s));
    return s && becomes_common(s, piece.length) ? s : nullptr;
  }
  // The characters of a rope, from its start.
  struct Reader {
    JSC::JSRopeString::LeafIterator leaves;
    StringView rest;
    Reader(JSC::JSString* rope) : leaves(rope) {}
    // Without a target, it skips them.
    void read(P to, u64 wide, u64 count) {
      for (u64 at = 0, step; at < count; at += step, rest = rest.substring(step)) {
        if (rest.isEmpty()) rest = leaves.next();
        step = std::min<u64>(rest.length(), count - at);
        if (to) wide ? rest.left(step).getCharacters(std::span((char16_t*)to + at, step)) : rest.left(step).getCharacters(std::span((Latin1Character*)to + at, step));
      }
    }
  };
  static P flatten_in_common(JSC::JSString* rope, Growth sum, B must_move) {
    if (Reader reader(rope); sum.claims_room())
      reader.read(sum.data, sum.wide, sum.before), reader.read(nullptr, sum.wide, sum.middle), reader.read(sum.data + ((sum.before + sum.middle) << sum.wide), sum.wide, sum.after);
    else if (can_make_common(sum.length << sum.wide) && (sum.outgrows() || is_first_sum_of(sum.buffer) || must_move)) sum.move(str_new), reader.read(sum.data, sum.wide, sum.length);
    else return nullptr;
    P s = str_view(sum.buffer, sum.data, sum.length);
    return rope->asRope()->resolveBySharing(*common_text(s, sum.length).impl()), s;
  }
  // For a rope that is about to be copied. The engine would never flatten the string inside of it, however many tiny pieces that gets.
  static void shorten(JSC::JSString* s) {
    u64 length = s->length();
    if (length <= MAX_COPIED || length > 2 * HUGE_TEXT || !has_pieces(s) || !is_one_in(64)) return;
    JSC::JSString* inner = nullptr;
    Piece next { s, 0, length };
    for (u64 depth = 0, at = s->vm().random().getUint32() % length; has_pieces(next.text); depth++) {
      if (depth == PASSING_SUMS) inner = next.text;
      if (depth == most_sums(length)) return (void)inner->tryGetValue();
      each_piece(next, [&](Piece piece) { if (at - piece.at < piece.length) next = piece; });
    }
  }
};

// A rope and the one that it has crossed as. Neither is kept alive by this.
// If each crossing made a new one, the other side would flatten the same sum over and over, and might keep all of those. Bun does so once.
struct CrossedSum : RefCounted<CrossedSum> {
  JSC::JSString* theirs;
  JSC::Weak<JSC::JSString> handle;
  // Or null.
  P ours;
  // Whether one that is gone had characters of its own by then.
  B was_read = false;
  B is_finalized = false;

  // A dead cell stays as it is until its handle has been finalized.
  B is_read(void) { return was_read |= !is_finalized && !theirs->isRope() && !theirs->getValueImpl()->isExternal(); }
  void forget_theirs(void) { is_read(), is_finalized = true; }
  void forget_ours(void) { was_read |= !is_rope(ours) && !is_common(owner_of_text(ours)), ours = nullptr; }
};
struct CrossedSums final : JSC::WeakHandleOwner {
  // By the address of either.
  HashMap<void*, RefPtr<CrossedSum>> all;
  RefPtr<CrossedSum> latest;
  // Of its main piece, or null.
  P latest_cell = nullptr;
  u64 latest_turn = 0;

  FinalizeResult finalize(JSC::Handle<JSC::Unknown>, void* sum) final { return ((CrossedSum*)sum)->forget_theirs(), FinalizeResult::KeepImpl; }
  CrossedSum* find(void* rope) {
    auto* sum = all.get(rope);
    return sum && (sum->ours == rope || sum->handle.get() == rope) ? sum : nullptr;
  }
  void add(JSC::JSString* theirs, P ours, P cell) {
    if (auto* earlier = find(ours); earlier && all.get(earlier->theirs) == earlier) all.remove(earlier->theirs);
    latest = adoptRef(new CrossedSum), latest_cell = cell, latest_turn = BRIDGE.turns, until_collection -= 256;
    latest->theirs = theirs, latest->handle = { theirs, this, latest.get() }, latest->ours = ours;
    all.set(theirs, latest), all.set(ours, latest);
  }
  // Sums that are read each time are better off flat, above all in the room of their cell.
  void look_at_latest(B may_wait) {
    if (!latest) return;
    B is_read = latest->is_read() || (latest->ours && !is_rope(latest->ours));
    // An earlier argument of the same call has had no chance to be read.
    if (may_wait && !is_read && latest_turn == BRIDGE.turns) return;
    if (latest = nullptr; !latest_cell || !is_common(latest_cell)) return;
    auto& history = HISTORY(latest_cell);
    if (is_read) history.sums_above = 0, history.flat_sums = 1 << history.reads, history.reads += history.reads < 7;
    else history.reads = 0;
  }
};
INLINE CrossedSums& crossed_sums(void) { return *(BRIDGE.crossed_sums = BRIDGE.crossed_sums ?: new CrossedSums); }
// Empty unless the engine still has what it has crossed as.
OUTLINE JSValue crossed_sum_of(P rope) {
  auto* known = has_crossed_sums() ? crossed_sums().find(rope) : nullptr;
  return known && known->handle ? known->handle.get() : JSValue();
}
// Once all is marked.
RARE void sweep_crossed_sums(Marker& m) {
  auto& sums = *BRIDGE.crossed_sums;
  auto is_lost = [&](P p) { return p && (m.reason & MOVING || m.is_dead(P_V(p))); };
  for (auto& sum : sums.all.values()) if (is_lost(sum->ours)) sum->forget_ours();
  if (is_lost(sums.latest_cell)) sums.latest_cell = nullptr;
  m.work += 32 * sums.all.size();
}
// After a collection.
RARE void release_crossed_sums(void) {
  if (is_in_malloc) return;
  InHeap in_heap;
  // It must not outlast its entries, since only those are swept.
  crossed_sums().look_at_latest(false);
  crossed_sums().all.removeIf([](auto& entry) {
    auto& sum = *entry.value;
    B is_there = entry.key == sum.theirs ? sum.handle && sum.theirs->isRope() : sum.ours && is_rope(sum.ours);
    return !is_there || !((sum.ours && sum.handle) || sum.is_read());
  });
}

// Finds the pieces of a long rope that need no copy. That may flatten it. Neither heap may be collected meanwhile.
template<typename Ropes> struct CommonPieces {
  typedef Ropes::Piece Piece;
  WTF::Vector<RopePiece<P>, 4> found;
  // The third is what it costs to go through the sums and to share the pieces, in characters.
  u64 length, covered = 0, effort = 0;
  P main_cell = nullptr;

  CommonPieces(Piece rope) : length(rope.length) { crossed_sums().look_at_latest(true), search(rope), std::ranges::sort(found, {}, &RopePiece<P>::at); }
  B are_most(void) { return 2 * covered >= length; }
  // In order, with what lies between them. That has no string.
  void each(auto take) {
    u64 at = 0;
    auto reach = [&](u64 end) { if (at < end) take(nullptr, at, end - at); };
    for (auto piece : found) reach(piece.at), take(piece.text, piece.at, piece.length), at = piece.at + piece.length;
    reach(length);
  }

  static B is_long(Piece piece) { return may_be_common(piece.length, Ropes::is_wide(piece.text)); }
  // The string is that of the main piece, if that is common.
  static P flatten(Piece sum, Piece main, P s, B must_move) {
    return Ropes::flatten_in_common(sum.text, { s ?: EMPTY, main.at - sum.at, main.length, sum.length, Ropes::is_wide(sum.text) }, must_move);
  }
  // It returns the longest piece.
  static Piece descend(Piece sum, auto take_other) {
    Piece longest {};
    Ropes::each_piece(sum, [&](Piece piece) {
      if (piece.length > longest.length) std::swap(piece, longest);
      if (piece.length > MAX_COPIED) take_other(piece);
    });
    return longest;
  }
  // Flattens the sum that is so far below the top, which then takes the place of its pieces.
  B settle(Piece sum, u64 depth, Piece main, P s, B must_move, u64 passing) {
    while (depth-- && Ropes::has_pieces(sum.text)) sum = descend(sum, [](Piece) {});
    // Another piece may have had the same sum.
    P flat = Ropes::has_pieces(sum.text) ? flatten(sum, main, s, must_move) : nullptr;
    if (!flat) return false;
    found.removeAllMatching([&](auto piece) { return piece.at - sum.at < sum.length && (covered -= piece.length, true); });
    return found.append({ flat, sum.at, sum.length }), covered += sum.length, HISTORY(owner_of_text(flat)).sums_above = s ? passing : 0, true;
  }
  // It follows the longest piece of each sum. The others have half the length at most, and take the recursion.
  void search(Piece top, B is_whole = true) {
    WTF::Vector<Piece, 4> others;
    Piece main = top;
    u64 depth = 0, covered_before = covered, effort_before = effort;
    for (; Ropes::has_pieces(main.text) && is_long(main) && depth < most_sums(top.length); depth++)
      main = descend(main, [&](Piece other) { is_long(other) ? others.append(other) : Ropes::shorten(other.text); });
    P s = !is_long(main) ? (Ropes::shorten(main.text), nullptr) : Ropes::has_pieces(main.text) ? nullptr : Ropes::in_common(main);
    if (is_whole && s) {
      auto& history = HISTORY(main_cell = owner_of_text(s));
      B is_read = history.flat_sums && history.flat_sums--;
      // Mostly it is the string that grows, which is better off flat.
      if ((2 * main.length > length && !history.sums_above && flatten(top, main, s, false)) || (is_read && !BRIDGE.must_share)) return;
    }
    if (s) found.append({ s, main.at, main.length }), covered += main.length;
    for (Piece other : others) search(other, false);
    if (effort += SUM_COST * (depth + 4); depth <= (is_whole && Ropes::IS_PICKED_WHEN_FLAT)) return;
    u64 known = s ? HISTORY(owner_of_text(s)).sums_above : 0, passing = std::max(known, PASSING_SUMS), rest = top.length - (covered - covered_before);
    B is_due = s && depth >= 2 * passing;
    if (is_due && settle(top, passing, main, s, false, passing)) return;
    // Where most is common already, a new cell comes once the rest has cost eight times as much.
    if (2 * rest > top.length ? is_picked_for_common(top.length << Ropes::is_wide(top.text)) : is_one_in(1 + 8 * top.length / (rest + effort - effort_before)))
      settle(top, depth / 2, main, s, true, is_due && known ? std::min(2 * known, MAX_SUMS_ABOVE) : passing);
  }
};

// Before a message. The engine may flatten its sums, and cannot collect then. So if they would not fit, the garbage since the last time goes first.
RARE void make_room_for_flat(i64 coming) {
  NO_ROOT i64 least;
  if (coming <= (i64)HUGE_TEXT || !is_much(coming)) return;
  auto level = Natives::Memory::measure(coming);
  least = i64_min(least, level.own);
  if (level.left - coming > level.reserve || level.own - least < i64_max(coming / 4, work_of_both())) return;
  begin_pressure(coming, true), (u64)__builtin_frame_address(0) >= HEAP ? (void)collect_both() : collect(AMID_OBJECT);
  least = Natives::Memory::measure(coming).own;
}
static i64 size_of_waiting_sums(auto counts) {
  i64 bytes = 0;
  for (auto& item : BRIDGE.outgoing.subspan(BRIDGE.start))
    if (P s = item.pointer; (u64)s >= HEAP && TAG(s) == STRING_TAG && OwnRopes::has_pieces(s) && counts(s)) bytes += size_when_flat(s);
  return bytes;
}
// Either side may be about to flatten those that have not crossed yet. So this does for all of them what "makes_room_to_read" does for one.
RARE void make_room_for_sums(void) {
  BRIDGE.has_waiting_sums = false;
  i64 coming = size_of_waiting_sums([](P s) { return !crossed_sum_of(s); });
  // A string that only grows needs no copy, and must not collect each time.
  if (fresh_bytes + coming > FIRST_CHECK)
    if (auto level = Natives::Memory::measure(coming); level.reserve && level.left - coming < level.reserve)
      coming = size_of_waiting_sums([](P s) { return !crossed_sum_of(s) && !flattens_in_place(s); });
  coming && is_collection_urgent(coming) ? collect(AMID_OBJECT | FULLY) : collect_between_items();
  if (has_little_memory) make_room_for_flat(size_of_waiting_sums([](P s) { return LEN(s) > HUGE_TEXT; }));
}
// As it joins a message. A long sum stays a rope for now. If it then does not cross in its pieces, it is flattened where nothing can collect.
// So only a few of each message wait, and the room for those is made here.
RARE void prepare_for_engine(P rope) {
  auto& [count, bytes] = waiting_sums;
  if (!the_bridge || !may_be_common(LEN(rope), IS_WIDE(rope)) || !OwnRopes::has_pieces(rope)) return flatten_first(rope);
  if (crossed_sums(); !std::exchange(BRIDGE.has_waiting_sums, true)) count = bytes = 0;
  if (++count > 8) return (void)gets_flat(rope);
  is_collection_overdue() ? collect(AMID_OBJECT | FULLY) : collect_between_items();
  if (bytes += size_when_flat(rope); lacks_pages_for(bytes) && is_rope(rope) && !flattens_in_place(rope)) finds_room(bytes);
}
RARE JSC::JSString* sum_for_engine(P s) {
  if (!OwnRopes::has_pieces(s) || !StringImpl::isValidLength<char16_t>(LEN(s))) return nullptr;
  InHeap in_heap;
  // A message cannot throw if a limit leaves no room to flatten it.
  SetForScope sharing(BRIDGE.must_share, lean.is_on && lacks_pages_for(size_when_flat(s)) && is_beyond_limit(size_when_flat(s), spare_room() + HUGE_PAGE));
  if (auto* known = crossed_sums().find(s); known && (known->handle || (known->is_read() && !BRIDGE.must_share))) return known->handle.get();
  CommonPieces<OwnRopes> pieces({ s, 0, LEN(s) });
  // Each copy between two pieces goes through the sums again.
  if (!pieces.are_most() || pieces.found.size() * pieces.effort > 16ul * LEN(s)) return nullptr;
  note_copy_for_engine((LEN(s) - pieces.covered) << IS_WIDE(s));
  auto& vm = BRIDGE.realm->vm();
  JSC::JSRopeString::RopeBuilder<WTF::RecordOverflow> builder(vm);
  pieces.each([&](P common, u64 at, u64 length) {
    auto copy = [&](auto units) {
      SetForScope is_copying(BRIDGE.is_copying_string, true);
      String text = String::createUninitialized(length, units);
      return copy_range((P)units.data(), IS_WIDE(s), s, at, length), text;
    };
    builder.append(common ? JSC::jsOwnedString(vm, common_text(common, length).impl()) : JSC::jsString(vm, (IS_WIDE(s) ? copy(std::span<char16_t>()) : copy(std::span<Latin1Character>())).releaseImpl()));
  });
  auto* sum = builder.release();
  return crossed_sums().add(sum, s, pieces.main_cell), sum;
}
RARE P long_sum_from_engine(JSC::JSString* s) {
  if (room_for_long(s, s->length()) >= UPPER_END) return nullptr;
  if (auto* known = crossed_sums().find(s); known && (known->ours || known->is_read())) return known->ours;
  JSC::DeferGC deferred(s->vm());
  CommonPieces<EngineRopes> pieces({ s, 0, s->length() });
  if (!pieces.are_most() || !program.has_ropes) return nullptr;
  EngineRopes::Reader reader(s);
  P sum = nullptr;
  pieces.each([&](P common, u64, u64 length) {
    P piece = common ?: str_new(length, !s->is8Bit());
    reader.read(common ? nullptr : DATA(piece), IS_WIDE(piece), length);
    if (!common) piece = shared_copy(piece);
    sum = sum ? rope_of_two(sum, piece) : piece;
  });
  return note_spared(pieces.covered), crossed_sums().add(s, sum, pieces.main_cell), sum;
}
OUTLINE P sum_from_engine(JSC::JSString* s) {
  if (P sum = may_be_common(s->length(), !s->is8Bit()) && !s->isSubstring() ? long_sum_from_engine(s) : nullptr) return sum;
  return EngineRopes::shorten(s), nullptr;
}
