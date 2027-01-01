// clang-format off
// A long sum that cannot be written in place is only copied once something reads it. See "Ropes" in DESIGN.md.
//
// - No string of up to MAX_COPIED characters is a rope, and nothing in the image, the build or the region.
// - Flattening makes it a view, at least until the job ends or, with thawed.h, while a root has it. That does not collect, and leaves a cell in each run that has one, so it can happen wherever a string is read.
//   Only an operation that has not begun yet makes room for it, with "flatten_first", "gets_flat" or "str_can_be_flat". Any other collects on its way back, or before its next item. See returns.h.
//   With dikes.h, "flatten_first" may also collect after it has flattened.
// - It may take the room of a buffer, as the sums would have. So an append has to claim its room before it reads its operands.
// - A flat piece may be longer than its share, since an append lengthens it in place or a slice shortens the rope. No piece of a sum is ever handed out.

// It has the flags of a view, and lies among the objects.
struct __attribute__((may_alias)) Rope { Sequence head; R left, right; u32 split; u16 uses, kind; };
#define ROPE(s) ((Rope*)(s))
constexpr u64 MAX_USES = 24, REPEATED = 0xfffd, SHELVED = 0xfffe, COMPRESSED = 0xffff;
// Of a rope. See cold.h, shelf.h, drafts.h and repeats.h. To its readers, a shelved one is compressed.
INLINE B is_shelved(P rope) { return ROPE(rope)->kind == SHELVED; }
INLINE B is_compressed(P rope) { return ROPE(rope)->kind >= SHELVED; }
INLINE B is_repeat(P rope) { return ROPE(rope)->kind == REPEATED; }
INLINE P unit_of(P repeat) { return R_P(ROPE(repeat)->left); }
// A search takes it for a sum, as "s + s" looks like one.
INLINE B has_long_unit(P rope) { return is_repeat(rope) && ROPE(rope)->split > MAX_SMALL / 2; }
INLINE B is_draft(P rope) { return ROPE(rope)->kind >= REPEATED || TAG(R_P(ROPE(rope)->right)) != STRING_TAG; }
INLINE B is_sum(P s) { return is_rope(s) && !is_draft(s); }
static B has_reading_credit(P), stays_cold(P, u64 count), may_copy_cold(P, u64 count);
// Whether flattening takes no time, and there has been no need to keep it from that.
INLINE B is_at_hand(P rope) { return is_shelved(rope) && !has_reading_credit(rope); }
INLINE B stays_shelved(P s) { return UNLIKELY(is_rope(s)) && is_shelved(s) && has_reading_credit(s); }
static B matches_on_shelf(P, P part, u64 at);
static i64 find_in_cold(P, P part, u64 from);
// Counts a read of so many characters. A rope that is read over and over is better off flat.
INLINE B is_seldom_read(P rope, u64 count) { return is_compressed(rope) ? stays_cold(rope, count) : (ROPE(rope)->uses = std::min(ROPE(rope)->uses + std::clamp<u64>(32 * count / LEN(rope), 1, 8), MAX_USES)) < MAX_USES; }
// The same for a draft that may be one of many pieces, between which nothing can collect. To read it whole takes no longer than to flatten it.
INLINE B stays_draft(P s, u64 count) { return is_seldom_read(s, count) || (is_collection_owed && count == LEN(s) && !is_compressed(s)); }
INLINE B may_share_operands(void);
// A short one only has as many left as take the time to flatten it, unless memory matters more.
INLINE u16 first_uses(u64 length) { return may_share_operands() ? 0 : MAX_USES - std::min(8 + 16 * length / MAX_SMALL, MAX_USES); }
RARE P doubled_as_rope(P s);
OUTLINE void copy_repeated(P to, u32 wide, P unit, u64 period, u64 from, u64 count);
static void copy_draft(P to, u32 wide, P s, u64 from, u64 count), encode_rope(P to, u64 size, P s), hash_rope(P context, u64 size, P s), expand(P s), flatten_repeat(P s);
static B has_whole_pieces(P s);
static u64 size_of_rope(P s);
// Whether it can be turned into UTF-8 as a rope. Otherwise it is flat now.
INLINE B stays_rope(auto s) { return (UNLIKELY(is_rope(s)) && has_whole_pieces((P)s)) || (flatten(s), false); }

OUTLINE void copy_range(P to, u32 wide, P s, u64 from, u64 count) {
  if (!count) return;
  // The shorter side takes the recursion.
  while (is_rope(s)) {
    P left = R_P(ROPE(s)->left), right = R_P(ROPE(s)->right);
    if (is_repeat(s)) return copy_repeated(to, wide, left, ROPE(s)->split, from, count);
    if (is_draft(s) && stays_draft(s, count)) return copy_draft(to, wide, s, from, count);
    if (is_draft(s)) flatten(s);
    else if (i64 first = ROPE(s)->split - from; first <= 0) s = right, from = -first;
    else if (count <= first) s = left;
    else if (2 * first < count) copy_range(to, wide, left, from, first), s = right, from = 0, to += first << wide, count -= first;
    else copy_range(to + (first << wide), wide, right, 0, count - first), s = left, count = first;
  }
  if (CHECKING && (from + count > LEN(s) || IS_WIDE(s) > wide)) die("a piece does not fit its rope");
  if (wide == IS_WIDE(s)) copy_bytes(to, DATA(s) + (from << wide), count << wide);
  else std::copy_n((u8*)DATA(s) + from, count, (u16*)to);
}
// How many characters owned sums may copy at once, since others have been read. See "long_concat".
static i64 copying_credit;
static u64 last_flattened;
static P string_apart(u64 length, u32 wide);
static P long_string(u64 length, u32 wide) {
  is_flattening = true;
  u64 size = 16 + (length << wide);
  P s = (suits_span(size) ? take_from_span(size) : 0) ?: alloc_pages(size, false, true);
  is_flattening = false, PAGE_OF(s)->has_only_numbers = PAGE_OF(s)->is_string = !PAGE_OF(s)->size;
  return *(Sequence*)s = Sequence { { STRING_TAG }, length, P_R(s + 16), wide }, s;
}
static u64 digest_of_other_runs(u32 bin) {
  u64 sum = 0;
  for (Run& run : state.runs)
    if (&run != state.runs + bin) sum = (std::rotl((sum ^ run.free) * 0x9e3779b97f4a7c15, 32) + run.first) * 0x9e3779b97f4a7c15;
  return sum;
}
// This may come between any look at a run and "take_from_run": a run that had a cell still has one. Generated code only knows those of objects, which stay as they are.
static P take_unnoticed(u32 bin) {
  u64 others = CHECKING ? digest_of_other_runs(bin) : 0;
  // Under stress, a run has a single cell, which is hardly ever left.
  if (STRESSING && collections % 2 && !has_cell(bin)) next_run(bin, NEVER);
  B had_cell = has_cell(bin);
  if (!had_cell) next_run(bin, NEVER);
  P cell = take_from_run(bin);
  if (had_cell && !has_cell(bin)) next_run(bin, NEVER);
  if (CHECKING && (bin >= BINS || had_cell > has_cell(bin) || others != digest_of_other_runs(bin))) die("flattening has disturbed a run");
  return cell;
}
// It gets the cell that "str_new" would take, since a page of its own would never fill the holes of others.
static P string_in_hole(u64 length, u32 wide) {
  is_flattening = true;
  u32 size = 16 + (length << wide);
  P s = (suits_span(size) ? take_from_span(size) : 0) ?: take_unnoticed(bin_of(size));
  return is_flattening = false, set_sequence(s, STRING_TAG, length, P_R(s + 16), wide), s;
}
// Short ropes would take a page each. To take one of the last pages for cells may collect, which only parts allow here.
static P string_for_rope(u64 length, u32 wide) {
  B shares_page = HAS_PARTS || (length > MAX_COPIED && !is_prebuilding && page_top * PAGE + (2 << 20) < heap_end());
  u64 size = with_fence(16 + (length << wide)), room = FENCING ? (size - 16) >> wide : length, pages = state.used_pages;
  P s = !shares_page ? long_string(room, wide) : size > MAX_TABULATED && size <= MAX_SMALL && !is_collecting ? string_in_hole(room, wide) : string_apart(room, wide);
  if (FENCING) LEN(s) = length, fenced(s, 16 + (length << wide), 16);
  // The next read could not collect for its room, as "str_new" would.
  if (state.used_pages > pages && UNLIKELY(is_short_of(2 * size + ROOM_FOR_ERROR) || lacks_pages_for(size))) owe_collection();
  return s;
}
// The longer piece of a sum, of that piece and so on, while they are a good part of it. These are the earlier states of a string that grows.
struct Spine {
  P piece;
  u64 from = 0, length = LEN(piece), least = length / 4;
  B is_long() { return length >= least; }
  void descend() {
    if (u64 split = ROPE(piece)->split; 2 * split >= length) piece = R_P(ROPE(piece)->left), length = split;
    else piece = R_P(ROPE(piece)->right), from += split, length -= split;
  }
};
// How many more characters of the rope another sum has put behind the main piece. See "repeated_sum".
static u64 repeated_length(P s, Growth sum) {
  u64 behind = LEN(sum.buffer) - sum.offset - sum.middle, same = std::min(sum.after, behind);
  // As many as the rope has could be the room that an append has claimed for it, with nothing in it yet.
  if (!(EXTRA(sum.buffer) & BUFFER) || IS_WIDE(sum.buffer) != sum.wide || !same || same >= MAX_LENGTH || behind >= LEN(s)) return 0;
  WTF::Vector<char> rest(same << sum.wide);
  copy_range(rest.mutableSpan().data(), sum.wide, s, sum.before + sum.middle, same);
  return memcmp(rest.span().data(), DATA(sum.main) + (sum.middle << sum.wide), rest.size()) ? 0 : same;
}
// A rope that gets no room to grow, and that stays one unless a copy fits or it needs none.
static struct { P rope; B fits; } cramped;
// What the last full collection has left. A young one also keeps the characters of each old rope that has been read and dropped.
NO_ROOT i64 fully_marked_bytes;
// A loop may read and drop one rope after another, and allocate nothing else.
INLINE B is_collection_overdue(void) { return is_pressed || -until_collection > (32 << 20) + 2 * fully_marked_bytes; }
RARE void count_read(void);
RARE __attribute__((preserve_most)) void flatten_rope(P s) {
  InHeap in_heap;
  if (is_collection_overdue()) owe_collection();
  if (STRESSING && stress.counts_reads && !is_collecting) count_read();
  if (is_compressed(s)) return expand(s);
  if (is_repeat(s)) return flatten_repeat(s);
  u64 length = LEN(s), wide = IS_WIDE(s);
  Spine main { s };
  while (main.is_long() && is_sum(main.piece)) main.descend();
  if (is_rope(main.piece) && is_at_hand(main.piece)) expand(main.piece);
  P flat = main.is_long() && !is_rope(main.piece) ? main.piece : EMPTY;
  main.length += repeated_length(s, { flat, main.from, main.length, length, wide });
  Growth sum { flat, main.from, main.length, length, wide };
  if (u64 end = main.from + main.length; sum.claims_room()) copy_range(sum.data, wide, s, 0, main.from), copy_range(sum.data + (end << wide), wide, s, end, length - end);
  else {
    if (UNLIKELY(s == cramped.rope) && (sum.growing = false, !cramped.fits)) return;
    sum.outgrows(), sum.move(string_for_rope), (is_draft(s) ? copy_draft : copy_range)(sum.data, wide, s, 0, length);
    copying_credit = i64_min(copying_credit + 32 * length, 16 << 20), last_flattened = length << wide;
    if (may_need_dike(last_flattened)) owe_dike(last_flattened);
  }
  for (Spine next { s }; next.is_long() && is_rope(s = next.piece) && !is_compressed(s) && !is_repeat(s) && IS_WIDE(s) == wide;) {
    P data = sum.data + (next.from << wide);
    if (!is_draft(s)) next.descend();
    if (LEN(sum.buffer) >= HUGE_TEXT) PAGE_OF(data)->starts_view = true;
    point_data(s, data), ROPE(s)->left = P_R(sum.buffer), ROPE(s)->right = 0, note_store(s + 16);
  }
}
// The last chance to collect before a new rope is copied, which may well get as long as the last one.
static void collect_before_rope(u64 bytes) {
  static u64 pages_then;
  bytes = std::max(bytes, std::exchange(last_flattened, 0));
  if (state.used_pages > (pages_then = std::min(pages_then, state.used_pages)) + bytes / 2 / PAGE) collect_before(bytes), pages_then = state.used_pages;
}
INLINE u64 size_when_flat(P s) { return 16 + ((u64)LEN(s) << IS_WIDE(s)); }
static B is_shallow(P s, u32 depth) { return !is_rope(s) || is_repeat(s) || (depth && is_sum(s) && is_shallow(R_P(ROPE(s)->left), depth - 1) && is_shallow(R_P(ROPE(s)->right), depth - 1)); }
// In the room of its buffer.
static B flattens_in_place(P rope) {
  if (!is_draft(rope)) cramped = { rope, false }, flatten_rope(rope), cramped = {};
  return !is_rope(rope);
}
// Before a copy of so many bytes.
static B is_collection_urgent(u64 bytes) {
  if (!is_collection_overdue() && fresh_bytes + (i64)bytes > FIRST_CHECK) check_memory(bytes);
  return is_collection_overdue();
}
// As "has_room", for what has a slower way. That does not pay for a collection each time.
RARE B finds_room(u64 bytes) {
  NO_ROOT u64 refused_pages, refused_after;
  if (refused_after == collections + 1 && bytes / PAGE >= refused_pages) return false;
  return has_pages_for(bytes) || (refused_pages = bytes / PAGE, refused_after = collections + 1, false);
}
// False if the rope finds no room. Otherwise it is flat, or may be flattened. It may collect.
OUTLINE B makes_room_to_read(P s, B asks(u64)) {
  u64 bytes = size_when_flat(s);
  if (STRESSING && stress.seed && (provoke(), until_collection < 0)) collect(AMID_OBJECT);
  if (INSPECTS(THE_REST)) Fast::inspect_large_cell(true);
  auto is_cramped = [&] { return lacks_pages_for(2 * bytes + ROOM_FOR_ERROR); };
  if (!is_collection_overdue() && fresh_bytes + (i64)bytes <= FIRST_CHECK && !is_cramped()) return true;
  if (flattens_in_place(s)) return true;
  if (!is_shelved(s) && is_collection_urgent(bytes)) collect(AMID_OBJECT | FULLY);
  if (!is_cramped()) return true;
  if (asks(bytes) && is_rope(s)) cramped = { s, true }, flatten_rope(s), cramped = {};
  return !is_rope(s);
}
// For what is about to read all of a string, and can throw.
OUTLINE B str_can_be_flat(P s) { return !is_rope(s) || makes_room_to_read(s, has_pages_for); }
// Only false where reading it would end the program. While the limit leaves room for it, this changes nothing.
static B str_can_be_read(P s) {
  u64 bytes = size_when_flat(s);
  auto is_within_limit = [&] { return !is_rope(s) || !is_beyond_limit(bytes, bytes / 16 + 2 * HUGE_PAGE); };
  if (is_within_limit() || str_can_be_flat(s) || is_within_limit()) return true;
  // Close to the limit, only an attempt tells. The pages are then taken at once, since a collection could give them back.
  return maps_pages_if_needed((bytes + PAGE - 1) / PAGE) && (flatten(s), true);
}
// For what can do without. A shelved text mostly has its room.
static B gets_flat(P rope) { return (is_shelved(rope) || makes_room_to_read(rope, finds_room)) && (flatten(rope), true); }
RARE __attribute__((preserve_most)) void flatten_rope_first(P s) {
  is_shelved(s) || str_can_be_flat(s), flatten(s);
  // The caller is about to read it. It has to be on the stack, so that the collection leaves it flat and its characters where they are.
  if (may_need_dike(size_when_flat(s))) raises_dike(0), keep(P_V(s));
}
static P str_flatten(P s) { return flatten_first(s), DATA(s); }
// A few characters go to "DESK.window", and the rope stays one.
OUTLINE B fills_window(P s, u64 from, u64 count) {
  static_assert(sizeof DESK.window >= 2 * MAX_COPIED + 16);
  if (count - 1 >= MAX_COPIED || !is_seldom_read(s, 1)) return false;
  for (u64 at : { from, from + count - 1 }) {
    P piece = s, third = s;
    for (u32 steps = 0; is_sum(piece) && steps < 40; third = ++steps == 2 ? piece : third)
      piece = R_P(at < ROPE(piece)->split ? ROPE(piece)->left : (at -= ROPE(piece)->split, ROPE(piece)->right));
    // The next sum probably has that piece too. A huge one must not be copied twice, with no collection in between.
    if (is_sum(piece) && !cannot_get_pages_for(size_when_flat(s) + ROOM_FOR_ERROR)) flatten(LEN(s) > 4 * HUGE_TEXT ? s : third);
  }
  return copy_range(DESK.window, IS_WIDE(s), s, from, count), true;
}
// How much of it is in repetitions, as far as a look into so many sums shows.
static u64 length_of_repeats(P s, u32& sums) {
  if (!is_sum(s) || !sums) return is_rope(s) && is_repeat(s) ? LEN(s) : 0;
  u64 right = length_of_repeats(R_P(ROPE(s)->right), --sums);
  return right + length_of_repeats(R_P(ROPE(s)->left), sums);
}
INLINE B is_mostly_repeated(P s, u32 sums = 40) { return 2 * length_of_repeats(s, sums) >= LEN(s); }
RARE i64 str_rope_code(P s, u64 n) {
  if (n >= LEN(s)) return str_code(s, n);
  // Writing a short repetition takes as long as a few of these reads. And a loop only gets on its track if the string is flat after two rounds. See hoisting.ts.
  NO_ROOT u64 next, earlier_reads;
  u64 at = (u64)s << 32 | n, difference = at ^ std::exchange(next, at + 1);
  earlier_reads = difference >> 32 ? 0 : earlier_reads + 1;
  if ((!difference || earlier_reads == 2 + LEN(s) / 2048) && is_mostly_repeated(s) && gets_flat(s)) return str_code(s, n);
  if (is_repeat(s) && !is_rope(unit_of(s))) return is_seldom_read(s, 1) || !gets_flat(s) ? str_code(unit_of(s), (u32)n % ROPE(s)->split) : str_code(s, n);
  if (!fills_window(s, n, 1)) {
    if (gets_flat(s)) return str_code(s, n);
    copy_range(DESK.window, IS_WIDE(s), s, n, 1);
  }
  return IS_WIDE(s) ? UNTYPED(u16, DESK.window) : (u8)*DESK.window;
}
// For a character that may well be the only one to be read. It may collect.
INLINE i64 str_lone_code(P s, u64 n) { return UNLIKELY(is_rope(s)) ? str_rope_code(s, n) : str_code(s, n); }

INLINE B suits_rope(u64 length, u64 most = MAX_SMALL) { return length > (STRESSING && stress.seed > 1 && !stress.below(4) ? MAX_COPIED : most) && program.has_ropes && !is_prebuilding; }
// Beyond HUGE of the prelude, a built-in throws if the heap has no room for its result, which a later read could not. That is no loss if the memory ends first.
RARE B may_defer_huge(u64 length) {
  // A small process only looks for its limit once it asks about many bytes. These may never come, so they cause no pressure.
  if (!memory_ends_first && fresh_bytes + (i64)length > FIRST_CHECK) Natives::Memory::measure(length), check_memory(0);
  return memory_ends_first;
}
INLINE B may_defer(u64 length) { return LIKELY(length <= 1 << 20) || may_defer_huge(length); }
// A part of a text would keep all of it. The rest of a buffer is likely to be in use anyway.
INLINE B is_most_of_text(P s) { return !(EXTRA(s) & VIEW) || is_rope(s) || LEN(s) >= LEN(R_P(OWNER(s))) / 4 * (EXTRA(R_P(OWNER(s))) & BUFFER ? 1 : 3); }
// Many sums with the same operand would fill the heap with its copies. So they are ropes while a large heap grows with them, unless ropes have been read lately.
PROCESS_VARIABLES
static struct { u32 key, copied; } recent_operands[1024];
// For when there are more of those: what has been copied from each megabyte of the heap in an era of 16 full collections.
static struct { u64 era; u32 copied[1024]; } operand_areas;
// What sums with a long operand have taken since that collection, and apart from them those that outgrow its buffer.
static struct { i64 collection, marked_then, taken; B seem_kept; } long_sums, growing_sums;
KEPT_VARIABLES
static B is_marked_cell(Address);
// Whether more than so much of that has been copied. Otherwise it counts another copy.
static B exceeds_copies(u64 id, u64 most, u32 length) {
  u32 key = id * 0x9e3779b97f4a7c15 >> 32;
  auto& entry = recent_operands[key % std::size(recent_operands)];
  if (entry.key != key) entry = { key, 0 };
  return entry.copied > most || (entry.copied += length, false);
}
OUTLINE B is_frequent_operand(P s) {
  // The address of a new string is soon that of another.
  if (!is_marked_cell(P_R(s))) return false;
  if (STRESSING || exceeds_copies(P_V(s), std::max<u32>(LEN(EXTRA(s) & VIEW ? R_P(OWNER(s)) : s), 8 * std::min<u32>(LEN(s), 1 << 23)), LEN(s))) return true;
  if (LEN(s) > MAX_SMALL || !is_most_of_text(s)) return false;
  if (u64 era = full_collections / 16; std::exchange(operand_areas.era, era) != era) std::ranges::fill(operand_areas.copied, 0);
  u32& copied = operand_areas.copied[((u64)DATA(s) >> 20) % std::size(operand_areas.copied)];
  return copied > 4 << 20 || (copied += LEN(s), false);
}
// Keeping a text costs less than many copies of its long parts, such as those around each of its edits.
OUTLINE B is_part_often_copied(P s) { return is_marked_cell(OWNER(s)) && exceeds_copies(OWNER(s) + 1ul, 4ul * LEN(R_P(OWNER(s))), LEN(s)); }
// Of an operand that cannot grow: whether that is since its buffer goes on in another way.
static B is_branching(P s, u64 length) {
  if (!(EXTRA(s) & VIEW && EXTRA(R_P(OWNER(s))) & BUFFER) || length - LEN(s) > length / 8 || !is_most_of_text(s)) return false;
  // Once is no sign in a new one, as in "text.slice(0, -1) + end".
  return is_marked_cell(P_R(s)) || exceeds_copies(P_V(R_P(OWNER(s))) + 2 + (collections << 36), 0, 1);
}
INLINE B is_worth_sharing(auto& sums, P s, u64 length, auto is_common) {
  if (sums.collection != collections) sums = { collections, marked_bytes, 0, sums.taken && 2 * ((i64)marked_bytes - sums.marked_then) > sums.taken };
  // The next collection may only come when they have filled the heap.
  sums.seem_kept |= (sums.taken += length) > room_in_heap();
  if (!sums.seem_kept && !STRESSING) return false;
  if (is_rope(s) || !program.has_ropes || is_prebuilding || !is_common()) return false;
  if (STRESSING) return stress.below(2);
  return copying_credit < 0 ? (sums.taken -= length - sizeof(Rope), true) : (copying_credit -= length, false);
}
OUTLINE B has_many_copies(P s, u64 length) { return is_worth_sharing(long_sums, s, length, [&] { return is_branching(s, length) || is_frequent_operand(s) || (EXTRA(s) & VIEW && is_part_often_copied(s)); }); }
// Only a long buffer counts that by itself.
OUTLINE B is_often_outgrown(P s, u64 length) { return LEN(s) < MAX_SMALL && is_frequent_operand(s) && is_worth_sharing(growing_sums, s, length, [] { return true; }); }
INLINE B may_share_operands(void) { return marked_bytes > 128 << 20 || (marked_bytes > 16 << 20 && has_little_memory) || (STRESSING && stress.seed > 1); }
INLINE B are_sums_kept(void) { return long_sums.seem_kept && may_share_operands(); }
INLINE B is_shared_operand(P s, u64 length, B is_growing = false) {
  return UNLIKELY(may_share_operands()) && LEN(s) > MAX_COPIED && (is_growing ? is_often_outgrown(s, length) : has_many_copies(s, length));
}
INLINE B suits_piece(P s) { return is_most_of_text(s) || (UNLIKELY(may_share_operands()) && LEN(s) > MAX_SMALL && is_part_often_copied(s)); }
// Sums with one part of a text after another may never be read. Once their copies have cost far more than all of it, they keep it instead.
OUTLINE B is_often_copied(P part) {
  NO_ROOT u64 latest, copied;
  P whole = R_P(OWNER(part));
  // The address of a new text is soon that of another.
  if (u64 key = P_V(whole) << 32 | LEN(whole); std::exchange(latest, key) != key || (P_V(whole) >= HEAP && !is_marked_cell(P_R(whole)))) copied = 0;
  return (copied += LEN(part)) > 64ul * LEN(whole);
}
static P as_piece(P s) {
  if (suits_piece(s)) return unowned(s);
  P copy = str_new(LEN(s), IS_WIDE(s));
  return str_copy(copy, 0, s), copy;
}
// Whether it is only a few sums above a cell whose room is best left to the bridge. See common_ropes.h.
RARE B is_left_to_bridge(P rope) {
  Spine main { rope };
  for (u32 n = 0; n < 4 * MAX_SUMS_ABOVE && is_sum(main.piece); n++) main.descend();
  return !is_rope(main.piece) && EXTRA(main.piece) & VIEW && is_common(R_P(OWNER(main.piece))) && HISTORY(R_P(OWNER(main.piece))).sums_above;
}
// Whether a sum should flatten this operand. It then copies 128 characters on average, and a rope has about that many for each node.
// Chance decides, since a count would stay at its limit in a rope that many sums start from.
static B is_ripe(P rope) {
  NO_ROOT u64 random;
  if (is_draft(rope)) return is_compressed(rope) && (!suits_rope(LEN(rope)) || is_at_hand(rope));
  // "kind" counts those sums.
  ROPE(rope)->kind += ROPE(rope)->kind < 2;
  // A short one shares an operand with many others, which a few more sums should not undo, nor any that go on branching. See "has_many_copies".
  if (P piece = rope; UNLIKELY(LEN(rope) <= MAX_SMALL))
    for (u32 sums = std::min<u32>(LEN(rope) / 64, 24); sums; sums--)
      if (!is_sum(piece = R_P(is_sum(R_P(ROPE(piece)->left)) ? ROPE(piece)->left : ROPE(piece)->right)) || (ROPE(piece)->kind == 2 && are_sums_kept())) return false;
  // Without a second sum, a buffer is worth more, since nothing else would take its room.
  P earlier = R_P(is_sum(R_P(ROPE(rope)->left)) ? ROPE(rope)->left : ROPE(rope)->right);
  return is_sum(earlier) && ((random = random * 6364136223846793005 + 1442695040888963407) >> 32) * LEN(rope) >> 32 < (ROPE(earlier)->kind < 2 ? 1024 : 128) &&
    !(may_be_common(LEN(rope), IS_WIDE(rope)) && is_left_to_bridge(rope));
}
// Whether a sum is a rope although its operand keeps growing. To move to a larger buffer takes twice the memory, which there may not be.
RARE B has_long_pieces(P s, u64 length) {
  if (length << IS_WIDE(s) < std::min<u64>(MAX_LENGTH, WTF::ramSize() / 16)) return false;
  Spine earlier { s };
  for (u32 n = 0; n < 4 && is_sum(earlier.piece); n++) earlier.descend();
  return length - earlier.length >= (is_sum(s) ? 5 : 1) * (length < MAX_LENGTH ? 4 : 1) * sizeof(Rope);
}
INLINE B grows_in_pieces(P s, u64 length) { return UNLIKELY(length > 4 * HUGE_TEXT) && has_long_pieces(s, length); }
INLINE P start_of_flat(P s, u64 length) { return str_view(EXTRA(s) & VIEW ? R_P(OWNER(s)) : s, DATA(s), length); }
OUTLINE P concat(u64 count, P* parts);
static P rope_of_two(P left, P right) {
  u64 length = LEN(left) + LEN(right);
  note_length(length);
  P s = new_cell(sizeof(Rope), true);
  return *ROPE(s) = Rope { { { STRING_TAG }, length, 0, IS_WIDE(left) | IS_WIDE(right) | VIEW }, P_R(left), P_R(right), LEN(left), first_uses(length), 0 }, s;
}
OUTLINE P rope_of(u64 count, P* parts, u64 longest) {
  auto piece_of = [](u64 count, P* parts) { return as_piece(count > 1 ? concat(count, parts) : *parts); };
  collect_before_rope(LEN(parts[longest]) << IS_WIDE(parts[longest]));
  P main = unowned(parts[longest]), sum = main;
  // Two short pieces at the end fit in one cell, and need only one rope.
  if (UNLIKELY(is_frugal) && count == 2 && !longest && is_sum(main) && LEN(parts[1]) && LEN(main) - ROPE(main)->split + LEN(parts[1]) <= 16)
    if (P left = R_P(ROPE(main)->left), ends[] = { R_P(ROPE(main)->right), parts[1] }; LEN(left) == ROPE(main)->split && LEN(left) + LEN(*ends) == LEN(main)) return rope_of_two(left, piece_of(2, ends));
  if (P front = longest ? piece_of(longest, parts) : EMPTY; LEN(front)) sum = rope_of_two(front, sum);
  if (P back = ++longest < count ? piece_of(count - longest, parts + longest) : EMPTY; LEN(back)) sum = rope_of_two(sum, back);
  // The result is new in any case.
  return sum != main ? sum : is_rope(main) ? rope_of_two(main, EMPTY) : start_of_flat(main, LEN(main));
}
// Or null, and then it is flat.
OUTLINE P slice_for_lack_of_room(P s, u64 from, u64 length) {
  if (gets_flat(s)) return 0;
  while (is_sum(s) && (from >= ROPE(s)->split || from + length <= ROPE(s)->split))
    s = R_P(from < ROPE(s)->split ? ROPE(s)->left : (from -= ROPE(s)->split, ROPE(s)->right));
  if (length <= MAX_COPIED) return copy_range(DESK.window, IS_WIDE(s), s, from, length), IS_WIDE(s) ? str_narrowed(DESK.window, length) : str_latin1(DESK.window, length);
  if (!is_rope(s)) return str_view(EXTRA(s) & VIEW ? R_P(OWNER(s)) : s, DATA(s) + (from << IS_WIDE(s)), length);
  P copy = str_new(length, IS_WIDE(s));
  return copy_range(DATA(copy), IS_WIDE(s), s, from, length), copy;
}
// Or null, if it has to be flattened.
OUTLINE P slice_of_rope(P s, u64 from, u64 length) {
  if (is_at_hand(s)) return 0;
  if (fills_window(s, from, length)) return IS_WIDE(s) ? str_narrowed(DESK.window, length) : str_latin1(DESK.window, length);
  if (P copy = length > MAX_COPIED && (is_compressed(s) ? may_copy_cold(s, length) : length <= LEN(s) / 4 && is_draft(s) && (!is_repeat(s) || is_seldom_read(s, length))) ? str_new(length, IS_WIDE(s)) : 0) return copy_range(DATA(copy), IS_WIDE(s), s, from, length), copy;
  // What is left is to take back the last few characters.
  if (from || length <= MAX_COPIED || LEN(s) - length > MAX_COPIED) return 0;
  while (is_sum(s) && length <= ROPE(s)->split) s = R_P(ROPE(s)->left);
  if (!is_rope(s)) return start_of_flat(s, length);
  if (is_draft(s) || is_rope(R_P(ROPE(s)->right)) || !is_seldom_read(s, length)) return 0;
  P shorter = new_cell(sizeof(Rope), true);
  return *ROPE(shorter) = Rope { { { STRING_TAG }, length, 0, IS_WIDE(s) | VIEW }, ROPE(s)->left, ROPE(s)->right, ROPE(s)->split, ROPE(s)->uses, 0 }, shorter;
}
