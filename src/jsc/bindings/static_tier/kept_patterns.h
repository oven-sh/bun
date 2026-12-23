// clang-format off
// "new RegExp" in a function that runs over and over. From the third time on it makes a copy, as a literal does.
// Most patterns are made once, so at first only a tag of the source and the flags is noted.

// An entry is a list.
enum { KEPT_SOURCE, KEPT_FLAGS, KEPT_OBJECT };
constexpr u32 KEPT_SETS = 256, KEPT_WAYS = sizeof(WideChunk) / 2, MAX_KEPT_SOURCE = 2048, MAX_KEPT_TEXT = 1 << 17;
// A wide string with the tags and a list of the entries, each made when it is first needed.
static struct { V tags, entries; u32 turn, characters; } kept_patterns;

// A copy may have been compiled since.
INLINE void refresh_pattern(V re) {
  if (UNLIKELY(traits_of(re) & IS_UNPREPARED) && !is_prebuilding) release_region(), helper(REFRESH_PATTERN, re);
}
// That one of these has dropped out is no reason to keep more patterns compiled.
INLINE void excuse_miss(V re) {
  if (traits_of(re) & (IS_FOREIGN | IS_UNPREPARED)) return;
  auto* p = (YarrProgram*)BYTES_OF(FIELD(re, PATTERN_CODE));
  if (p->mark == YARR_MARK && p->serial && yarr_entries[p->serial & (yarr_room - 1)].serial != p->serial) p->serial = 0;
}
OUTLINE V note_pattern(u32 set, u16 tag) {
  auto& kept = kept_patterns;
  if (!kept.tags) part_store((V)&kept.tags, P_V(str_new(KEPT_SETS * KEPT_WAYS, WIDE))), memset(DATA(kept.tags), 0, 2 * LEN(kept.tags));
  u16* tags = (u16*)DATA(kept.tags) + set;
  u64 free = hits_of(*(WideChunk*)tags == 0);
  return tags[free ? first_of(free) / 2 : mix(++kept.turn) % KEPT_WAYS] = tag, 0;
}
OUTLINE V keep_pattern(u32 place, V source, V flags) {
  auto& kept = kept_patterns;
  release_region();
  source = P_V(without_owner(unowned(V_P(source))));
  V re = helper(KEEP_PATTERN, source, P_V(unowned(V_P(flags))));
  if (*throwing || !has_shape(re, shapes.regexp)) return 0;
  if (!kept.entries || (kept.characters += LEN(source)) > MAX_KEPT_TEXT) {
    V entries = new_list(LEN(kept.tags));
    memset(DATA(entries), 0, 8 * (LEN(entries) = LEN(kept.tags)));
    part_store((V)&kept.entries, entries), kept.characters = 0;
  }
  V entry = array_of(source, flags, re);
  return ELEMENT(kept.entries, place) = entry, re;
}
// The object to copy, or 0. It may throw.
static V kept_pattern(V source, V flags) {
  auto& kept = kept_patterns;
  if (LEN(flags) > 8 || LEN(source) > MAX_KEPT_SOURCE || is_prebuilding || shapes.regexp == ~0u) return 0;
  u32 hash = mix(str_hash(V_P(source))) + 0x9e3779b1 * str_hash(V_P(flags)), set = hash % KEPT_SETS * KEPT_WAYS;
  u16 tag = hash / KEPT_SETS | 1;
  u64 hits = kept.tags ? hits_of(*(WideChunk*)(DATA(kept.tags) + 2 * set) == tag) : 0;
  if (!hits) return note_pattern(set, tag);
  u32 place = set + first_of(hits) / 2;
  V entry = kept.entries ? +ELEMENT(kept.entries, place) : 0, re;
  auto is_same = [](V a, V b) { return a == b || part_seq(a, b); };
  auto [call, args] = std::pair { state.call, state.arguments };
  if (!entry || !is_same(ELEMENT(entry, KEPT_SOURCE), source) || !is_same(ELEMENT(entry, KEPT_FLAGS), flags)) re = keep_pattern(place, source, flags);
  else refresh_pattern(re = ELEMENT(entry, KEPT_OBJECT)), excuse_miss(re);
  return state.call = call, state.arguments = args, re;
}
SHORTCUT(regexp_new) {
  B is_new = state.call >> 32 == f;
  NEED((is_new || !(state.call >> 32)) && (!b || is_text(b)));
  V source = a;
  if (!is_text(a)) {
    NEED(!(flags_of_pattern(a) & IS_FOREIGN) && (is_new || b) && look(a, parts.match_symbol) == parts.regexp_match);
    if (!b) refresh_pattern(a);
    PROPAGATE;
    if (!b) return copy_of_pattern(a);
    auto [call, args] = std::pair { state.call, state.arguments };
    release_region(), source = helper(PATTERN_SOURCE, a), state.call = call, state.arguments = args;
    PROPAGATE;
  }
  V re = kept_pattern(source, b ?: P_V(EMPTY));
  PROPAGATE;
  NEED(re);
  return copy_of_pattern(re);
}
// For a method of strings that makes a pattern of a string.
template<auto shortcut> OUTLINE V with_kept_pattern(SIX) {
  V re = kept_pattern(a, P_V(EMPTY));
  PROPAGATE;
  NEED(re);
  TAIL shortcut(f, self, copy_of_pattern(re), b, c, d);
}
