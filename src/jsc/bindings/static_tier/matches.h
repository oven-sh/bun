// clang-format off
// The shortcuts of patterns that make more than a list or a string: named groups, replacers and "matchAll".

// Named groups

static V named_match(V re, V s) {
  release_region();
  V match = latest_match_list<IN_HEAP, IN_HEAP>(s);
  if (GroupNames known = group_names(re); LIKELY(known.shape)) {
    V groups = known.object([&](u32 n) -> V { return ELEMENT(match, n); });
    return part_store(body_of(V_P(match))->slots + 16, groups), match;
  }
  V names = *throwing ? 0 : helper(GROUP_NAMES, re);
  if (*throwing) return 0;
  u32 count = 0;
  for (u32 n = 0; n < LEN(names); n++) count += is_text(ELEMENT(names, n));
  V groups = P_V(dyn_object(REALM->empty_shape, 0, std::min(count, 32u)));
  for (u32 n = 0; n < LEN(names); n++)
    // Groups in different alternatives may have the same name.
    if (V name = ELEMENT(names, n), text = ELEMENT(match, n); is_text(name) && (text || !has_key(groups, key_of(name)))) put_member(groups, name, text);
  return part_store(body_of(V_P(match))->slots + 16, groups), match;
}
// For "exec" and "match".
OUTLINE V execute_named(SIX) {
  auto [re, s] = is_text(self) ? std::pair { a, self } : std::pair { self, a };
  V match = advance(re, s, flags_of_pattern(re)) ? named_match(re, s) : 1;
  PROPAGATE;
  return match;
}

// Replacers

// More than this is added up, so that a long result is not in memory twice, and may be a rope.
constexpr i64 MOST_BUFFERED = 4096, MOST_AT_ONCE = 512;
// Calls it for the latest match, and converts the result.
template<u32 frame, B is_quiet> INLINE V replacement_by(V replacer, V s, const GroupNames& names) {
  release_region();
  V args[MAX_REPLACED_GROUPS + 3];
  u32 count = matched_groups<is_quiet>();
  for (u32 n = 0; n < count; n++) {
    const i32* range = matched_ranges<is_quiet>() + 2 * n;
    args[n] = range[1] < 0 ? 0 : slice_of(s, range[0], range[1]);
  }
  args[count] = f64_V(matched_ranges<is_quiet>()[0]), args[count + 1] = s, args[count + 2] = UNLIKELY(names.shape) ? names.object([&](u32 n) { return args[n]; }) : 0;
  state.call = count + 2 + !!names.shape, state.arguments = args;
  V result = call_in_frame<frame, AS_ANNOUNCED>(replacer, 0, args[0], args[1], args[2], args[3]);
  if (UNLIKELY(*throwing) || LIKELY(is_text(result))) return result;
  return is_simple(result) ? P_V(to_string(result)) : in_frame<frame>(helper(TO_STRING, result));
}
// What is done, what is buffered, a range of the subject and a replacement. 0 if that is too long, or does not fit.
OUTLINE V with_buffered(V out, i64 begin, i64 at, V s, i64 from, i64 to, V piece) {
  P buffered = text_end(begin, at);
  if (!buffered) return 0;
  if (u64 length = (u64)LEN(out) + LEN(buffered) + (to - from) + LEN(piece); UNLIKELY(length > HUGE_TEXT / 16)) {
    if (length >= TOO_LONG) return 0;
    if (is_tight_sum(length, out, buffered, s, piece)) return P_V(tight_sum(V_P(out), buffered, str_slice_any(V_P(s), from, to), V_P(piece)));
  }
  return add_texts(add_texts(add_texts(out, P_V(buffered)), slice_of(s, from, to)), piece);
}
// As replaceMatches of runtime/regexp.js, from the latest match on. The replacer may use the buffer too, behind what is there.
template<B is_all, B is_quiet> INLINE P replaced_by_calls(V s, V re, V replacer) {
  B goes_on = flags_of_pattern(re) & IS_GLOBAL;
  GroupNames names = !is_quiet && UNLIKELY(traits_of(re) & HAS_NAMES) ? group_names(re) : GroupNames {};
  // The replacer may compile the pattern again.
  if (goes_on) re = copy_of_pattern(re);
  V out = P_V(EMPTY);
  for (i64 begin = text_begin(), at = begin, from = 0;;) {
    i64 start = matched_ranges<is_quiet>()[0], end = matched_ranges<is_quiet>()[1];
    V piece = replacement_by<is_all ? REPLACE_ALL_FRAME : REPLACE_FRAME, is_quiet>(replacer, s, names);
    if (UNLIKELY(*throwing)) return text_reset(begin), nullptr;
    if (!goes_on || !search<is_quiet>(re, s, i64_max(end, start + 1), 0)) {
      if (!LEN(out) && at == begin && !from) return str_splice(V_P(s), start, end, V_P(piece));
      if (!LEN(out) && LEN(s) - from + LEN(piece) <= MOST_AT_ONCE)
        return text_end(begin, text_copy_range(text_replace(at, V_P(s), from, start, V_P(piece)), V_P(s), end, LEN(s)));
      out = with_buffered(out, begin, at, s, from, start, piece);
      return out ? str_splice(V_P(s), 0, end, V_P(out)) : nullptr;
    }
    if (LIKELY(at - begin <= MOST_BUFFERED && start - from + LEN(piece) <= MOST_AT_ONCE)) at = text_replace(at, V_P(s), from, start, V_P(piece));
    else if ((out = with_buffered(out, begin, at, s, from, start, piece))) begin = at = text_begin();
    else return nullptr;
    from = end;
  }
}
template<B is_all, B is_quiet> OUTLINE V replace_by_calls(SIX) {
  P out = replaced_by_calls<is_all, is_quiet>(self, a, b);
  PROPAGATE;
  if (UNLIKELY(!out)) TAIL counted<too_long<V, V, V, V, V, V>>(f, self, a, b, c, d);
  return P_V(out);
}

// A MatchSteps of runtime/regexp.js, with one more slot.

enum { MATCHES_PATTERN, MATCHES_TEXT, MATCHES_FROM, MATCHES_REGEXP };
// As there.
constexpr i64 BEHIND_ALL_MATCHES = 1l << 31;
SHORTCUT(match_all) {
  NEED(is_text(self));
  NEED_PATTERN(a, IS_STICKY | HAS_INDICES);
  NEED(flags & IS_GLOBAL && FIELD(a, LAST_INDEX) == f64_V(0));
  if (UNLIKELY(is_rope(self)) && !str_can_be_flat(V_P(self))) TAIL counted<too_long<V, V, V, V, V, V>>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul);
  return new_object(shapes.matches, 4, with((V)FIELD(a, PATTERN), self, f64_V(0), a), parts.matches_prototype);
}
INLINE B are_plain_matches(V v) { return has_shape(v, shapes.matches) && look(v, parts.iterator_symbol) == parts.own_iterator && look(v, parts.next_key) == parts.matches_next; }
// Not if the pattern has been changed since.
INLINE B can_match_next(V steps) {
  if (!has_shape(steps, shapes.matches)) return false;
  V re = FIELD(steps, MATCHES_REGEXP);
  return !(flags_of_pattern(re) & (IS_FOREIGN | IS_UNPREPARED)) && FIELD(re, PATTERN) == FIELD(steps, MATCHES_PATTERN);
}
// A hole at the end.
OUTLINE V next_match(V steps) {
  V re = FIELD(steps, MATCHES_REGEXP), s = FIELD(steps, MATCHES_TEXT);
  B is_found = search(re, s, V_i64(FIELD(steps, MATCHES_FROM)), 0);
  FIELD(steps, MATCHES_FROM) = i64_V(is_found ? behind_match() : BEHIND_ALL_MATCHES);
  return !is_found ? HOLE : flags_of_pattern(re) & HAS_NAMES ? named_match(re, s) : latest_match_list<IN_HEAP, IN_HEAP>(s);
}
