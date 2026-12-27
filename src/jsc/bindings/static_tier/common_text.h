// clang-format off
// A long string may cross again after each append, like a body that is put together from the chunks of a request. To copy it each time would take quadratic time.
// So its cell becomes common: the engine's strings point into it, and either side appends in its room.
//
// Nothing is remembered but a mark in a page of the cell, which a larger buffer inherits. So any number of strings may take turns, and only strings keep the cell alive.
// The characters that a string has never change, and "share_text" pins the cell.

// Most strings cross once, and are better off with a copy, since a common cell is only free once both heaps have been collected.
// A copy that comes back does not tell what it was a copy of, so this goes by chance. No order of requests can defeat that, as it could a count.
// On average it comes after 256 MB of copies, and at least 64 of them. It waits longer where addresses are limited, since pinned cells leave gaps.
// Where earlier cells have spared as much as those 64, it does not wait. To make copies beside common cells takes the memory of both.
static B is_picked_for_common(u64 bytes) {
  if (is_prebuilding || has_finished) return false;
  if (STRESSING && stress.seed) return stress.below(2);
  if (BRIDGE.spared_bytes >= 64 * bytes && !lean.is_on && !CHECKING) return BRIDGE.spared_bytes -= 64 * bytes, true;
  return BRIDGE.realm->vm().random().getUint32() % (CHECKING ? 2 : std::max((lean.is_on ? 2ul << 30 : 256ul << 20) / bytes, 64ul)) == 0;
}
// Most of the heap's addresses stay free for the program, as they would with copies.
static B has_room_in_common(u64 bytes) { return room_in_heap() > 3 * (i64)(BRIDGE.common_pages * PAGE + bytes); }
// Whether a string of so many characters may have them there. A small piece would keep too much alive.
INLINE B suits_common(P owner, P data, u64 length) {
  return (u64)owner >= first_own() && (u64)data >= first_own() && start_of_cell(P_R(data)) == P_R(owner) && 2 * length >= LEN(owner);
}

// To the engine

// Takes a flat string.
static B crosses_in_common(P s, B is_shared_anyway) {
  P owner = EXTRA(s) & VIEW ? R_P(OWNER(s)) : s;
  u64 bytes = (u64)LEN(s) << IS_WIDE(s);
  if (!suits_common(owner, DATA(s), LEN(s))) {
    // It could go on growing there. With a character taken at both ends, its next sum gets a cell of its own.
    if (EXTRA(owner) & BUFFER && is_picked_for_common(bytes))
      for (u64 before : { 0, 1 }) Growth { s, before, LEN(s), LEN(s) + 1ul, IS_WIDE(s) }.claims_room();
  } else if (SHARING(owner) > REPORTED_CELL || (has_room_in_common(bytes) && (SHARING(owner) || is_picked_for_common(bytes)))) {
    if (SHARING(owner) || !is_shared_anyway) return true;
    // No copy is spared yet, so it only gets the mark. The engine does not count it unless it crosses again.
    SHARING(owner) = COMMON_CELL;
  }
  // The engine may keep the copy. This heap reuses the gaps between common cells, so it takes no fresh pages that would lead to a check.
  if ((fresh_bytes += bytes) > FIRST_CHECK) check_memory(0);
  return false;
}
// The engine counts the cell once, as it would a copy, and what malloc gives to each string.
// If it counted it again after letting go, each collection would lead to the next.
static String common_text(P s) {
  P owner = EXTRA(s) & VIEW ? R_P(OWNER(s)) : s;
  String text = share_text(s, false);
  u64 size = size_of_cell(P_R(owner)), bytes = SHARING(owner) < REPORTED_CELL ? size : 0;
  if (SHARING(owner) <= REPORTED_CELL) SHARING(owner) = REPORTED_CELL + size / PAGE, BRIDGE.common_pages += size / PAGE;
  if (STRESSING && stress.seed && !stress.below(8)) purge_common_room();
  if (!bytes && BRIDGE.spared_bytes < 256ul * text.sizeInBytes()) BRIDGE.spared_bytes += text.sizeInBytes();
  return BRIDGE.realm->vm().heap.reportExtraMemoryAllocated(nullptr, bytes + 512), text;
}
// The engine has nothing left that points into it. It may be no string.
static void release_common(P owner) {
  if (TAG(owner) == STRING_TAG && is_common(owner) && SHARING(owner) > REPORTED_CELL) BRIDGE.common_pages -= std::exchange(SHARING(owner), REPORTED_CELL) - REPORTED_CELL;
}
// Under pressure. The engine may keep a string that has stopped growing, and its room takes memory if those pages have been used before.
RARE void purge_common_room(void) {
  if (!the_bridge || !BRIDGE.common_pages) return;
  auto discard = [page = (u64)getpagesize()](P start, P end) {
    if (u64 from = ((u64)start + page - 1) & -page, to = (u64)end & -page; from < to) SetForScope(errno, errno), madvise((P)from, to - from, MADV_DONTNEED);
  };
  for (P s : BRIDGE.shared.values())
    if (TAG(s) == STRING_TAG && EXTRA(s) & BUFFER && is_common(s))
      discard(s + 16, DATA(s)), discard(DATA(s) + ((u64)LEN(s) << IS_WIDE(s)), DATA(s) + ((u64)(EXTRA(s) >> 3) << IS_WIDE(s)));
}
// Cycles are collected once the engine's heap has grown by about so much. If the common cells that they hold counted here too, it never would have.
static u64 pages_of_program(void) { return i64_max(pages_in_use() - BRIDGE.common_pages, 0); }

// From the engine

// Or null.
static P string_in_common(StringView text) {
  P data = (P)text.rawCharacters();
  if ((u64)data < first_own() || (u64)data / PAGE >= page_top || page_state[(u64)data / PAGE] != USED || PAGE_OF(data)->size) return nullptr;
  P owner = R_P(start_of_cell(P_R(data)));
  // The bytes of a typed array may be the characters of a string too.
  if (!the_bridge || !BRIDGE.shared.contains(owner) || TAG(owner) != STRING_TAG || IS_WIDE(owner) == text.is8Bit() || !suits_common(owner, data, text.length())) return nullptr;
  return !(EXTRA(owner) & BUFFER) && text.length() == LEN(owner) ? owner : str_view(owner, data, text.length());
}
JSC::JSString* piece_of(JSC::JSRopeString*, unsigned);
template<auto fiber> struct RopePieces {
  friend JSC::JSString* piece_of(JSC::JSRopeString* rope, unsigned n) { return (rope->*fiber)(n); }
};
template struct RopePieces<&JSC::JSRopeString::fiber>;
// The flat piece that is most of a sum, and what comes before it. Null if there is none, or if so much has been added that a copy is paid for.
static JSC::JSString* main_piece(JSC::JSString* sum, u64& before) {
  u64 length = sum->length();
  for (u64 steps = length / 256; sum->isNonSubstringRope(); steps--) {
    auto* rope = sum->asRope();
    u32 n = 0;
    while (n < JSC::JSRopeString::s_maxInternalRopeLength && (sum = piece_of(rope, n)) && 2ul * sum->length() <= length) before += sum->length(), n++;
    if (n == JSC::JSRopeString::s_maxInternalRopeLength || !sum || !steps) return nullptr;
  }
  return sum;
}
// A common string that is no buffer passes that on to its first sum.
static B is_first_sum_of(P owner) { return !(EXTRA(owner) & BUFFER) && is_common(owner) && !PAGE_OF(owner)->outgrown && (PAGE_OF(owner)->outgrown = true); }
// For a long rope that is about to cross. If little has been added to a long string, it may become flat in a common cell, and not in the engine's memory.
RARE void flatten_in_common(JSC::JSRopeString* rope) {
  u64 length = rope->length(), wide = !rope->is8Bit(), before = 0;
  if (rope->isSubstring() || room_for_long(rope, length) >= UPPER_END) return;
  auto* piece = main_piece(rope, before);
  if (!piece) return;
  Growth sum { string_in_common(piece->tryGetView()) ?: EMPTY, before, piece->length(), length, wide };
  B fits = sum.claims_room();
  if (!fits) {
    if (!has_room_in_common(length << wide) || !(sum.outgrows() || is_first_sum_of(sum.buffer) || is_picked_for_common(length << wide))) return;
    // The room must not take what the other strings of the message need.
    u64 most = 2 * ((length << wide) + BRIDGE.asked_room) + ROOM_FOR_ERROR;
    if (lean.is_on ? lacks_pages_for(most) : cannot_get_pages_for(most)) return;
    sum.move(str_new);
  }
  u64 at = 0;
  for (JSC::JSRopeString::LeafIterator leaves(rope); !leaves.isAtEnd();) {
    StringView leaf = leaves.next();
    if (!fits || at != before) wide ? leaf.getCharacters(std::span((char16_t*)sum.data + at, leaf.length())) : leaf.getCharacters(std::span((Latin1Character*)sum.data + at, leaf.length()));
    at += leaf.length();
  }
  rope->resolveBySharing(*common_text(str_view(sum.buffer, sum.data, length)).impl());
}
