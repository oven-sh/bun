// clang-format off
// A long repetition is only written once something reads it, as in the engine. That of a single character is always written.
//
// It is a rope of its own kind, and to ropes.h a draft. "left" is the unit, and "split" its share, as of any piece.
// - It may end within the unit.
// - It has the unit at least twice, and that is shallow. So a read does not go deep.

// In bytes, as in the engine. To write that much takes about as long as a rope does.
constexpr u64 MAX_REPEATED_AT_ONCE = 1024;

// Writes exactly so many bytes. The unit has "period" bytes, and may be their start.
OUTLINE void repeat_bytes(P to, u64 size, P unit, u64 period) {
  // For each period, where the bytes of a chunk are in the unit, and how many of them are whole units.
  static constexpr auto CYCLES = [] {
    std::array<std::array<u8, 17>, 16> all {};
    for (u32 n = 1; n <= 16; n++)
      for (u32 k = 0; k <= 16; k++) all[n - 1][k] = k < 16 ? k % n : 16 / n * n;
    return all;
  }();
  if (period == 1) return (void)memset(to, *unit, size);
  u64 done = 0;
  if (period <= 16 && size >= 16) {
    Chunk chunk = look_up(CHUNK(unit), CHUNK(CYCLES[period - 1].data()));
#pragma nounroll
    for (u64 step = CYCLES[period - 1][16], last = std::min(size, 256ul) - 16; done <= last; done += step) CHUNK(to + done) = chunk;
  } else if (u64 start = std::min(size, 320ul); 2 * period + 16 <= start) {
    // To read what has just been written would stall.
#pragma nounroll
    for (; done + period + 16 <= start; done += period) copy_chunks(to + done, unit, period);
  } else if (done = std::min(period, size); unit != to) copy_bytes(to, unit, done);
  // What is copied stays small enough for the cache.
  for (u64 step = done; done < size; done += step, step <<= step < MAX_SMALL) copy_bytes(to + done, to, std::min(step, size - done));
}
// As "copy_range", for so many characters of the unit that go on forever.
OUTLINE void copy_repeated(P to, u32 wide, P unit, u64 period, u64 from, u64 count) {
  if (CHECKING && (period > LEN(unit) || IS_WIDE(unit) > wide)) die("a piece does not fit its rope");
  if (u64 start = from ? (u32)from % (u32)period : 0, rest = std::min(count, period - start); start) copy_range(to, wide, unit, start, rest), to += rest << wide, count -= rest;
  if (!count) return;
  B is_ready = wide == IS_WIDE(unit) && !is_rope(unit);
  if (!is_ready) copy_range(to, wide, unit, 0, std::min(count, period));
  repeat_bytes(to, count << wide, is_ready ? DATA(unit) : to, period << wide);
}
// It gets no buffer, so that it is like one that was written at once.
static void flatten_repeat(P s) {
  P flat = string_for_rope(LEN(s), IS_WIDE(s));
  copy_repeated(DATA(flat), IS_WIDE(s), unit_of(s), ROPE(s)->split, 0, LEN(s));
  if (LEN(s) >= HUGE_TEXT) PAGE_OF(flat)->starts_view = true;
  point_data(s, DATA(flat)), ROPE(s)->left = P_R(flat), note_store(s + 16);
}
INLINE Sequence start_of_unit(P repeat, u64 count) { return { {}, count, P_R(CHARS(unit_of(repeat))), IS_WIDE(unit_of(repeat)) }; }
// Whether there is no lone surrogate in the unit, nor at the end.
static B has_whole_units(P s) {
  if (!IS_WIDE(unit_of(s))) return true;
  auto* units = (char16_t*)CHARS(unit_of(s));
  return !U16_IS_LEAD(units[(LEN(s) - 1) % ROPE(s)->split]) && simdutf::validate_utf16(units, ROPE(s)->split);
}
// As "write_draft". Each piece but the last ends with the unit.
static void write_repeat(P s, u64 from, u64 to, auto take) {
  constexpr u32 STEP = 4096;
  static_assert(sizeof DESK.escaped >= 2 * STEP + 16);
  u32 period = ROPE(s)->split, wide = IS_WIDE(unit_of(s));
  P units = CHARS(unit_of(s));
  to = std::min<u64>(to, LEN(s));
  if (u64 many = STEP / period * period; many > period) repeat_bytes(DESK.escaped, std::min(many, to) << wide, units, period << wide), units = DESK.escaped, period = many;
  for (u64 start = from ? from % period : 0; from < to; from += period - std::exchange(start, 0))
    if (Sequence piece { {}, std::min(period - start, to - from), P_R(units + (start << wide)), wide }; !take((P)&piece)) break;
  keep(P_V(s));
}

// A new rope, or null.
OUTLINE P unread_repeat(P unit, u64 length) {
  u32 period = LEN(unit), wide = IS_WIDE(unit);
  if (is_rope(unit) && is_repeat(unit) && period % ROPE(unit)->split == 0) period = ROPE(unit)->split, unit = unit_of(unit);
  else if (is_rope(unit) && !is_shallow(unit, 5) && !gets_flat(unit)) return 0;
  else if (period <= std::max(MAX_COPIED, length / 32)) unit = as_piece(unit);
  // It should not keep more than it saves.
  else if (!is_most_of_text(unit) && LEN(R_P(OWNER(unit))) > length && !is_part_often_copied(unit)) return 0;
  note_length(length), collect_before_rope(length << wide);
  P s = new_cell(sizeof(Rope), true);
  return *ROPE(s) = Rope { { { STRING_TAG }, length, 0, wide | VIEW }, P_R(unowned(unit)), 0, period, first_uses(length), REPEATED }, s;
}
INLINE P repeat_as_rope(P unit, u64 length) {
  return LEN(unit) > 1 && length >= 2ul * LEN(unit) && suits_rope(length, MAX_REPEATED_AT_ONCE >> IS_WIDE(unit)) && may_defer(length) ? unread_repeat(unit, length) : 0;
}
// For "s + s", unless that fits in its buffer. It needs no chunk to spare there.
RARE P doubled_as_rope(P s) { return (is_rope(s) ? is_repeat(s) : !can_grow(s, LEN(s) - sizeof(Chunk), IS_WIDE(s))) ? repeat_as_rope(s, 2ul * LEN(s)) : 0; }
// As many characters of `s`, over and over.
static P str_repeat(P s, i64 length) {
  if (length <= LEN(s) || !LEN(s)) return str_slice(s, 0, length);
  if (LEN(s) == 1 && length <= 16 && !IS_WIDE(s)) return str_short(Chunk {} + (u8)*DATA(s), length);
  if (UNLIKELY(length > MAX_COPIED)) {
    if (P rope = repeat_as_rope(s, length)) return rope;
    if (length < 2ul * LEN(s) && suits_rope(length) && may_defer(length)) return str_add(s, str_slice(s, 0, length - LEN(s)));
  }
  u32 wide = IS_WIDE(s);
  P out = str_new(length, wide);
  return UNLIKELY(is_rope(s)) ? copy_repeated(out + 16, wide, s, LEN(s), 0, length) : repeat_bytes(out + 16, length << wide, DATA(s), (u64)LEN(s) << wide), out;
}
// For much padding, which is then not in memory twice. Null if it does not fit.
RARE P str_pad(P s, P unit, u64 length, B at_end) {
  if (length <= LEN(s) || !LEN(unit)) return 0;
  u64 count = length - LEN(s);
  if (count < LEN(unit)) unit = str_slice(unit, 0, count);
  u64 wide = IS_WIDE(s) | IS_WIDE(unit), start = at_end ? LEN(s) : 0;
  if (!str_fits(length, wide)) return 0;
  if (P padding = LEN(unit) > 1 && may_defer(length) ? repeat_as_rope(unit, count) : 0) return at_end ? str_add(s, padding) : str_add(padding, s);
  P out = str_new(length, wide);
  return copy_repeated(DATA(out) + (start << wide), wide, unit, LEN(unit), 0, count), str_copy(out, at_end ? 0 : count, s), out;
}
