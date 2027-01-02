// clang-format off
// Strings in the region. Each has the form that it would have on the heap, since it may stay.

INLINE B fits_text(u64 bytes) { return LIKELY(bytes <= MAX_COPIED); }
// With room for a chunk behind it.
INLINE P take_text(u64 length, u32 wide) {
  P s = fenced(owned_cell<SHORT_TEXTS>(32 + (length << wide)), 32 + (length << wide));
  return set_sequence(s, STRING_TAG | IS_PILED, length, P_R(s + 16), wide), s;
}
// Or 0.
OUTLINE P owned_text(u64 length, u32 wide) { return length << wide < HUGE_TEXT / 4 ? take_text(length, wide) : 0; }
template<Home home> INLINE P new_text(u64 length, u32 wide) { return (home == IN_REGION ? owned_text(length, wide) : 0) ?: str_new(length, wide); }
// Of Latin-1, with room for a chunk behind it.
template<Home home> INLINE P roomy_text(u64 length) { return home == IN_HEAP ? str_in(roomy_bin(length), length) : take_text(length, 0); }
// The range is inside of the string, or is empty.
template<Home home = IN_HEAP> INLINE V slice_of(V s, i64 from, i64 to) {
  if (home == IN_REGION && to - from == LEN(s)) return s;
  P slice;
  // A short piece of a wide string may turn out to be narrow.
  if (i64 length = to - from; home == IN_HEAP || length <= 1 + 23 * IS_WIDE(s) || is_rope(s)) slice = str_slice(V_P(s), from, to);
  else if (length > 24) slice = str_view(EXTRA(s) & VIEW ? R_P(OWNER(s)) : V_P(s), DATA(s) + (from << IS_WIDE(s)), length, true);
  else slice = take_text(length, 0), copy_chunks(slice + 16, DATA(s) + from, length);
  return keep(s), P_V(slice);
}

OUTLINE V long_concat(u64 count, P* pieces, u64 length, u32 wide) {
  for (P s : std::span(pieces, count)) if (is_whole_sum(s, length)) return P_V(s);
  // One that goes on growing needs a buffer.
  auto grows = [&](P s) { return 2 * LEN(s) > length && (EXTRA(s) & VIEW ? is_rope(s) || EXTRA(R_P(OWNER(s))) & BUFFER : HEADER(s) & IS_PILED && top_of(LONG_TEXTS) > 2); };
  // Nothing tells whether it gets read there, so now and then one is a rope.
  B is_long = suits_rope(length);
  for (u64 n = 0; UNLIKELY(may_share_operands()) && !is_long && n < count; n++)
    if (!grows(pieces[n]) && is_shared_operand(pieces[n], length)) return P_V(rope_of(count, pieces, n));
  P out = length && (!is_long || copying_credit >= 0) && std::none_of(pieces, pieces + count, grows) ? owned_text(length, wide) : 0;
  if (!out) return P_V(str_concat(count, pieces));
  copying_credit -= is_long * length;
  for (u64 n = 0, at = 0; n < count; at += LEN(pieces[n++])) str_copy(out, at, pieces[n]);
  return P_V(out);
}
OUTLINE V owned_concat(u64 count, P* pieces, u64 length, u32 wide) {
  if (!length || !fits_text(length << wide)) return long_concat(count, pieces, length, wide);
  P out = take_text(length, wide), to = out + 16;
  if (!wide) copy_parts(to, pieces, pieces + count);
  else for (u64 n = 0; n < count; n++) to = copy_wide(to, pieces[n]);
  return P_V(out);
}
static V part_owned_concat(V count, V texts) {
  u64 length = narrow_length(count, (P*)texts);
  if (UNLIKELY(length % ANY_WIDE >= TOO_LONG)) TAIL counted<too_long<V, V>>(0ul, 0ul);
  return owned_concat(count, (P*)texts, length % ANY_WIDE, length / ANY_WIDE);
}
template<typename... Values> static V owned_concat_of(Values... values) {
  u64 length = ((u64)LEN(values) + ...);
  if (UNLIKELY(length >= TOO_LONG)) TAIL counted<too_long<Values...>>(values...);
  P texts[] = { V_P(values)... };
  return owned_concat(sizeof...(values), texts, length, (IS_WIDE(values) | ...));
}
constexpr auto part_owned_concat2 = owned_concat_of<V, V>;
constexpr auto part_owned_concat3 = owned_concat_of<V, V, V>;
constexpr auto part_owned_concat4 = owned_concat_of<V, V, V, V>;
static V part_owned_add(V a, V b) {
  if (!is_text(a) || !is_text(b) || !LEN(a) || !LEN(b) || LEN(a) + LEN(b) >= TOO_LONG) TAIL part_add(a, b);
  if (UNLIKELY(IS_WIDE(a) | IS_WIDE(b)) || !fits_text(LEN(a) + LEN(b))) [[clang::noinline]] TAIL part_owned_concat2(a, b);
  P out = take_text(LEN(a) + LEN(b), 0);
  return copy_chunks(out + 16, DATA(a), LEN(a)), copy_chunks(out + 16 + LEN(a), DATA(b), LEN(b)), P_V(out);
}

// A row of additions. A concatenation copies all but its longest operand, so long texts are added one by one after all, which may share them.
INLINE B is_long_sum(u64 length, u32 wide) { return UNLIKELY(length << wide > MAX_COPIED) && length < TOO_LONG; }
template<auto add> OUTLINE V sum_in_steps(V count, V texts) {
  V *operands = (V*)texts, sum = *operands;
  u64 length = 0, longest = 0;
#pragma clang loop unroll(disable) vectorize(disable)
  for (V s : std::span(operands, count)) length += LEN(s), longest = std::max<u64>(longest, LEN(s));
  if (length - longest <= MAX_COPIED) TAIL part_concat(count, texts);
  for (u64 n = 1; n < count - 1; n++) sum = add_texts(sum, operands[n]);
  return add(sum, operands[count - 1]);
}
template<auto add, typename... Values> OUTLINE V sum_in_steps_of(Values... values) {
  V texts[] = { values... };
  return sum_in_steps<add>(sizeof...(values), (V)texts);
}
template<auto add, auto at_once> static V sum_of_list(V count, V texts) {
  u64 length = narrow_length(count, (P*)texts);
  if (is_long_sum(length % ANY_WIDE, length / ANY_WIDE)) TAIL sum_in_steps<add>(count, texts);
  TAIL at_once(count, texts);
}
template<auto add, auto at_once, typename... Values> static V sum_of(Values... values) {
  if (is_long_sum(((u64)LEN(values) + ...), (IS_WIDE(values) | ...))) TAIL sum_in_steps_of<add>(values...);
  TAIL at_once(values...);
}
constexpr auto part_sum = sum_of_list<part_add, part_concat>, part_owned_sum = sum_of_list<part_owned_add, part_owned_concat>;
constexpr auto part_sum3 = sum_of<part_add, part_concat3, V, V, V>, part_owned_sum3 = sum_of<part_owned_add, part_owned_concat3, V, V, V>;
constexpr auto part_sum4 = sum_of<part_add, part_concat4, V, V, V, V>, part_owned_sum4 = sum_of<part_owned_add, part_owned_concat4, V, V, V, V>;

// An append to a variable. "own" is where its frame has the string that nothing else has, or a hole. See src/parts/appends.ts.
INLINE B takes_more(P s, u64 more) {
  if (!(EXTRA(s) & VIEW)) return ((LEN(s) + more) << IS_WIDE(s)) + 32 <= room_of_cell((P)s);
  P buffer = R_P(OWNER(s));
  if (!(EXTRA(buffer) & BUFFER) || LEN(buffer) + more + 16 > EXTRA(buffer) >> 3 || !ends_buffer(s, buffer, IS_WIDE(s))) return false;
  return LEN(buffer) += more, true;
}
OUTLINE V extend_slowly(V a, V b, V own) {
  u64 left = LEN(a), length = left + LEN(b), wide = IS_WIDE(a) | IS_WIDE(b);
  P out = V_P(a);
  if (a != UNTYPED(V, own) || wide != IS_WIDE(a) || !takes_more(out, LEN(b))) {
    if (a != UNTYPED(V, own) || length > MAX_COPIED) return UNTYPED(V, own) = add_texts(a, b);
    str_copy(out = str_new(length_at_stop(length, 2 * length + 16, wide) + 16, wide), 0, V_P(a));
  }
  return LEN(out) = length, EXTRA(out) &= 7, str_copy(out, left, V_P(b)), UNTYPED(V, own) = P_V(out);
}
COUNTED(extend_other, V a, V b, V) { return operate_counted<ADD>(a, b); }
static V part_extend_text(V a, V b, V own);
OUTLINE V extend_by_number(V a, V b, V own) { TAIL part_extend_text(a, numeral(b), own); }
OUTLINE V extend_rarely(V a, V b, V own) {
  if (is_text(a) && V_is_number(b)) TAIL extend_by_number(a, b, own);
  if (UNLIKELY(!is_text(a) || !is_text(b) || LEN(a) + LEN(b) >= TOO_LONG)) TAIL counted<extend_other_counted>(a, b, own);
  u64 left = LEN(a);
  if (!left || !LEN(b)) return P_V(unowned(V_P(left ? a : b)));
  if (a == UNTYPED(V, own) && LEN(b) <= MAX_COPIED && a != b && grows_own_wide(V_P(a), LEN(b))) return copy_wide(DATA(a) + 2 * left, V_P(b)), a;
  TAIL extend_slowly(a, b, own);
}
INLINE B is_own_text(V a, V own) { return a == UNTYPED(V, own) && a != HOLE; }
template<auto otherwise> INLINE V extend_in_place(V a, V b, V own) {
  if (UNLIKELY(!is_own_text(a, own) || !is_text(b))) TAIL otherwise(a, b, own);
  u64 left = LEN(a), more = LEN(b);
  if (!more) return a;
  if (UNLIKELY(IS_WIDE(a) || IS_WIDE(b) || more > MAX_COPIED || !takes_more(V_P(a), more))) TAIL otherwise(a, b, own);
  return LEN(a) = left + more, EXTRA(a) &= 7, copy_chunks(DATA(a) + left, DATA(b), more), a;
}
static V part_extend_text(V a, V b, V own) { TAIL extend_in_place<extend_rarely>(a, b, own); }
OUTLINE V extend_by_sum(V a, V b, V own) {
  if (is_text(a) && LEN(a) <= MAX_COPIED) {
    V sum = is_text(b) && LEN(a) && LEN(b) ? short_sum(LEN(a) + LEN(b), a, b) : 0;
    if (UNTYPED(V, own) = sum ?: HOLE; sum) return sum;
    if (is_text(b) && (IS_WIDE(a) | IS_WIDE(b)) && LEN(a) && LEN(b) && LEN(a) + LEN(b) < 96) {
      P parts[] = { V_P(a), V_P(b) };
      return P_V(concat_wide(2, parts, LEN(a) + LEN(b)));
    }
  }
  TAIL extend_rarely(a, b, own);
}
// The same for a string that may well be kept as it is. It gets no more room than a sum would.
static V part_extend_tightly(V a, V b, V own) { TAIL extend_in_place<extend_by_sum>(a, b, own); }
template<typename... Values> OUTLINE V extend_wide_by_all(V a, Values... texts) {
  u64 left = LEN(a), more = ((u64)LEN(texts) + ...);
  if (more > MAX_COPIED / 2 || !grows_own_wide(V_P(a), more)) return false;
  P parts[] = { V_P(texts)... };
  return copy_wide_parts(DATA(a) + 2 * left, parts, std::end(parts)), true;
}
// For "s += x + y". If it is quick to do, this appends the operands, so that their sum is not needed. Returns whether it has.
template<typename... Values> static V extend_by_all(V a, V own, Values... texts) {
  if (!is_own_text(a, own) || !((is_text(texts) && texts != a) && ...)) return false;
  if (UNLIKELY((EXTRA(a) | ... | EXTRA(texts)) & WIDE)) return extend_wide_by_all(a, texts...);
  u64 left = LEN(a), more = ((u64)LEN(texts) + ...);
  if (more > MAX_COPIED || !takes_more(V_P(a), more)) return false;
  LEN(a) = left + more, EXTRA(a) &= 7;
  P to = DATA(a) + left;
  return (copy_chunks(std::exchange(to, to + LEN(texts)), DATA(texts), LEN(texts)), ...), true;
}
// These are known to be strings.
static V part_extend_by(V a, V own, V count, V list) {
  P *parts = (P*)list, *end = parts + count;
  if (!is_own_text(a, own)) return false;
  u64 left = LEN(a), more = 0, extras = EXTRA(a);
#pragma clang loop unroll(disable) vectorize(disable)
  for (P s : std::span(parts, end)) {
    if (UNLIKELY(P_V(s) == a)) return false;
    more += LEN(s), extras |= EXTRA(s);
  }
  if (UNLIKELY(more > MAX_COPIED) && std::any_of(parts, end, is_rope<P>)) return false;
  if (UNLIKELY(extras & WIDE)) return grows_own_wide(V_P(a), more) && (copy_wide_parts(DATA(a) + 2 * left, parts, end), true);
  if (!takes_more(V_P(a), more)) return false;
  LEN(a) = left + more, EXTRA(a) &= 7;
#pragma nounroll
  for (P to = DATA(a) + left; P s : std::span(parts, end)) copy_chunks(std::exchange(to, to + LEN(s)), DATA(s), LEN(s));
  return true;
}
constexpr auto part_extend_by2 = extend_by_all<V, V>;
constexpr auto part_extend_by3 = extend_by_all<V, V, V>;
constexpr auto part_extend_by4 = extend_by_all<V, V, V, V>;
