// clang-format off
// A long string may cross again after each append, like a body that is put together from the chunks of a request. To copy it each time would take quadratic time.
// So its cell becomes common: the engine's strings point into it, and either side appends in its room.
//
// It only takes a mark in a page of the cell, which a larger buffer inherits. So any number of strings may take turns, and only strings keep the cell alive.
// The characters that a string has never change, and "share_text" pins the cell.

// Tests get there soon.
static B is_one_in(u64 times) {
  if (is_prebuilding || has_finished) return false;
  return STRESSING && stress.seed ? stress.below(2) : BRIDGE.realm->vm().random().getUint32() % (CHECKING ? 2 : times) == 0;
}
// Most strings cross once, and are better off with a copy, since a common cell is only free once both heaps have been collected.
// A copy that comes back does not tell what it was a copy of, so this goes by chance. No order of requests can defeat that, as it could a count.
// On average it comes after 256 MB of copies, and at least 64 of the whole.
static B is_copied_too_often(u64 bytes, u64 whole) { return is_one_in(std::max(256ul << 20, 64 * whole) / bytes); }
// Where earlier cells have spared as much as those 64, it does not wait. To make copies beside common cells takes the memory of both.
static B is_picked_for_common(u64 bytes) {
  if (BRIDGE.spared_bytes >= 64 * bytes && !CHECKING && !has_finished) return BRIDGE.spared_bytes -= 64 * bytes, true;
  return is_copied_too_often(bytes, bytes);
}
INLINE void note_spared(u64 bytes) { if (BRIDGE.spared_bytes < 256 * bytes) BRIDGE.spared_bytes += bytes; }
// Most of the heap's addresses stay free for the program, as they would with copies.
// A limit on the process does not count here, since copies take from that too.
static B has_room_in_common(u64 bytes) { return room_in_heap() + i64_max(HEAP_END - heap_end(), 0) > 3 * (i64)(BRIDGE.common_pages * PAGE + bytes); }
// A new one must not take what the other strings of the message need.
static B can_make_common(u64 bytes) { return has_room_in_common(bytes) && !cannot_get_pages_for(2 * (bytes + BRIDGE.asked_room) + ROOM_FOR_ERROR); }
// Of a flat string.
INLINE P owner_of_text(P s) { return EXTRA(s) & VIEW ? R_P(OWNER(s)) : s; }
INLINE B has_own_characters(P owner, P data) { return can_be_common(owner) && (u64)data >= first_own() && start_of_cell(P_R(data)) == P_R(owner); }
// Whether a string of so many characters may have them there. A small part keeps much alive, so it is copied until that has cost far more.
static B suits_common(P owner, u64 length) {
  auto& history = HISTORY(owner);
  return 2 * length >= LEN(owner) || history.shares_parts || (history.shares_parts = is_copied_too_often(length << IS_WIDE(owner), bytes_of_text(owner)));
}
INLINE void make_common(P owner) { SHARING(owner) = SHARING(owner) ?: COMMON_CELL; }
// Takes a flat string, of which so many characters are about to cross.
static B becomes_common(P s, u64 length) {
  P owner = owner_of_text(s);
  u64 bytes = length << IS_WIDE(s);
  if (!has_own_characters(owner, DATA(s)) || !suits_common(owner, length)) return false;
  return SHARING(owner) > REPORTED_CELL || (has_room_in_common(bytes) && (SHARING(owner) || BRIDGE.must_share || is_picked_for_common(bytes)) && (make_common(owner), true));
}

// To the engine

// The engine may keep it. This heap reuses the gaps between common cells, so it takes no fresh pages that would lead to a check.
INLINE void note_copy_for_engine(u64 bytes) { if ((fresh_bytes += bytes) > FIRST_CHECK) check_memory(0); }
// Takes a flat string.
static B crosses_in_common(P s, B is_shared_anyway) {
  // If no copy is spared yet, it only gets the mark. The engine does not count it unless it crosses again.
  if (B spares = !is_shared_anyway || is_common(owner_of_text(s)); becomes_common(s, LEN(s)) && spares) return true;
  return note_copy_for_engine(bytes_of_text(s)), false;
}
// The engine counts the cell once, as it would a copy, and what malloc gives to each string.
// If it counted it again after letting go, each collection would lead to the next.
INLINE void count_common_text(P s, u64 length) {
  P owner = owner_of_text(s);
  u64 size = size_of_cell(P_R(owner)), bytes = SHARING(owner) < REPORTED_CELL ? size : 0;
  if (SHARING(owner) <= REPORTED_CELL) SHARING(owner) = REPORTED_CELL + size / PAGE, BRIDGE.common_pages += size / PAGE;
  if (STRESSING && stress.seed && !stress.below(8)) purge_common_room();
  if (!bytes) note_spared(length << IS_WIDE(s));
  BRIDGE.realm->vm().heap.reportExtraMemoryAllocated(nullptr, bytes + 512);
}
static String common_text(P s, u64 length) {
  String text = share_text(s, length);
  return count_common_text(s, length), text;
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

// The cell that the engine has these characters from, or null.
static P shared_owner_of(StringView text) {
  P data = (P)text.rawCharacters();
  if ((u64)data < first_own() || (u64)data / PAGE >= page_top || page_state[(u64)data / PAGE] != USED || PAGE_OF(data)->size) return nullptr;
  P owner = R_P(start_of_cell(P_R(data)));
  // The bytes of a typed array may be the characters of a string too.
  return BRIDGE.shared.contains(owner) && TAG(owner) == STRING_TAG && IS_WIDE(owner) != text.is8Bit() ? owner : nullptr;
}

// Null if these characters of the engine are to be copied.
static P string_in_common(StringView part) {
  // Only the characters tell their width. A slice keeps its flag when the engine swaps its base for an atom, which may have the other width.
  if (!is_connected() || !may_be_common(part.length(), !part.is8Bit())) return nullptr;
  P data = (P)part.rawCharacters(), owner = shared_owner_of(part);
  if (!owner || !suits_common(owner, part.length())) return nullptr;
  // A piece may still be lengthened in place. See ropes.h.
  return !(EXTRA(owner) & BUFFER) && part.length() == LEN(owner) && !HISTORY(owner).is_piece ? owner : str_view(owner, data, part.length());
}
