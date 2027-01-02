// clang-format off
// node:path, for paths in Latin-1 that do not need the working directory.

constexpr u64 MAX_JOINED = sizeof DESK.paths[0] - 32;
INLINE B is_narrow(V v) { return is_text(v) && !IS_WIDE(v) && !is_rope(v); }
INLINE B is_absolute(V path) { return LEN(path) && *DATA(path) == '/'; }
// Takes out ".", ".." and empty names. The path has a slash in front of each name and one behind its end. Returns its new length.
OUTLINE u64 tidy_path(P path, u64 end, B keeps_parents) {
  u64 length = 0, parents = 0;
  for (u64 at = 0; at < end;) {
    u64 start = length;
    do path[length++] = path[at++];
    while (path[at] != '/');
    u64 size = length - start - 1;
    if (size > 2 || (size && (path[start + 1] != '.' || path[length - 1] != '.'))) continue;
    if (size == 2 && keeps_parents && start == parents) parents = length;
    else for (length = start; size == 2 && length && path[--length] != '/';) {}
  }
  return path[length] = '/', length;
}
// Also notes whether there may be something to tidy.
INLINE u64 add_to_path(P path, u64 length, V more, u64& odd) {
  P from = DATA(more);
  u64 count = LEN(more) - (from[LEN(more) - 1] == '/');
  odd |= *from == '.' && (count == 1 || (from[1] | 1) == '/');
  path[length] = '/', length += *from != '/';
#pragma nounroll
  for (u64 at = 0; at < count; at += 16) {
    Chunk first = CHUNK(path + length + at) = CHUNK(from + at), second = CHUNK(from + at + 1), third = CHUNK(from + i64_min(at + 2, count));
    odd |= hits_of((Chunk)((first == '/') & ((second == '/') | ((second == '.') & ((third | 1) == '/')))) & first_bytes(i64_min(count - at, 16)));
  }
  return odd |= from[LEN(more) - 1] == '.', path[length + count] = '/', length + count;
}
template<B resolves, Home home, Home> static V join_path(SIX) {
  u64 count = state.call, length = 0, first = 0, last = 0, odd = 0;
  NEED(count < 32);
  P out = DESK.paths[0];
#pragma nounroll
  for (u64 n = 0; n < count; n++) {
    V path = n == 0 ? a : n == 1 ? b : n == 2 ? c : n == 3 ? d : UNTYPED(V, state.arguments + n);
    NEED(is_narrow(path) && length + LEN(path) < MAX_JOINED);
    if (!LEN(path)) continue;
    if (!first || (resolves && is_absolute(path))) first = path, length = 0;
    length = add_to_path(out, length, last = path, odd);
  }
  NEED(first && (!resolves || is_absolute(first)));
  B is_relative = !is_absolute(first);
  if (UNLIKELY(odd) && !(length = tidy_path(out, length, is_relative)) && is_relative) memcpy(out, "/./", 3), length = 2;
  length += (!length || (!resolves && DATA(last)[LEN(last) - 1] == '/')) - is_relative;
  if (count == 1 && length == LEN(a)) return P_V(unowned(V_P(a)));
  if (length > MAX_COPIED) return P_V(str_latin1(out + is_relative, length));
  P joined = roomy_text<home>(length);
  return copy_chunks(joined + 16, out + is_relative, length), P_V(joined);
}
WITH_HOMES(path_join, join_path, false) WITH_HOMES(path_resolve, join_path, true)
MAKER(path_normalize) { NEED(state.call == 1); TAIL join_path<false, home, inner>(f, self, a, b, c, d); }
// Where a path is tidied, or null. The pieces of a long one would take many times its size.
OUTLINE P room_for_path(P s) { return !LEN(s) || IS_WIDE(s) || LEN(s) > MAX_LENGTH / 4 || !has_room(5ul * LEN(s)) ? 0 : (flatten(s), DATA(str_new(LEN(s) + 32, 0))); }
// As add_to_path, but empty names and "." take no room meanwhile.
RARE u64 copy_names(P path, P s, u64& odd) {
  u64 length = 0;
  for (P at = DATA(s), last = at + LEN(s), end; at < last; at = end + 1) {
    for (end = at; end < last && *end != '/';) end++;
    if (end - at > (*at == '.')) path[length++] = '/', memcpy(path + length, at, end - at), length += end - at;
  }
  return odd = 1, path[length] = '/', length;
}
INLINE P path_tidied_in(P out, P s, B resolves) {
  u64 odd = 0, length = is_much(LEN(s)) ? copy_names(out, s, odd) : add_to_path(out, 0, P_V(s), odd);
  B is_relative = !is_absolute(P_V(s));
  if (odd && !(length = tidy_path(out, length, is_relative)) && is_relative) memcpy(out, "/./", 3), length = 2;
  length += (!length || (!resolves && DATA(s)[LEN(s) - 1] == '/')) - is_relative;
  return length == LEN(s) ? str_excerpt(s, 0, length) : str_latin1(out + is_relative, length);
}
INLINE P path_between_in(P from, P to, V a, V b) {
  if (!is_narrow(a) || !is_narrow(b) || !is_absolute(a) || !is_absolute(b)) return 0;
  u64 odd = 0, from_end = add_to_path(from, 0, a, odd), to_end = add_to_path(to, 0, b, odd), common = 0;
  if (UNLIKELY(odd)) from_end = tidy_path(from, from_end, false), to_end = tidy_path(to, to_end, false);
  for (u64 n = 0; n <= std::min(from_end, to_end) && from[n] == to[n]; n++) common = from[n] == '/' ? n : common;
  u64 up = 3 * std::count(from + common, from + from_end, '/'), length = up + to_end - common;
  if (!length) return EMPTY;
  P out = str_new(length, 0);
  for (u64 n = 0; n < up; n += 3) memcpy(out + 16 + n, "../", 3);
  return copy_bytes(out + 16 + up, to + common + 1, to_end - common), LEN(out)--, out;
}
OUTLINE P long_path_tidied(P s, B resolves) {
  P out = room_for_path(s);
  return out ? path_tidied_in(out, s, resolves) : 0;
}
OUTLINE P long_path_between(P a, P b) {
  P from = room_for_path(a), to = from ? room_for_path(b) : 0;
  return to ? path_between_in(from, to, P_V(a), P_V(b)) : 0;
}
// These two are for the prelude too, and may leave it to that.
static P path_tidied(P s, B resolves) {
  if (UNLIKELY(LEN(s) - 1ul >= MAX_JOINED - 1)) return long_path_tidied(s, resolves);
  return is_narrow(P_V(s)) ? path_tidied_in(DESK.paths[0], s, resolves) : 0;
}
static P path_between(P a, P b) { return UNLIKELY((LEN(a) | LEN(b)) >= MAX_JOINED) ? long_path_between(a, b) : path_between_in(DESK.paths[0], DESK.paths[1], P_V(a), P_V(b)); }
SHORTCUT(path_relative) {
  P out = is_text(a) && is_text(b) ? path_between(V_P(a), V_P(b)) : 0;
  NEED(out);
  return P_V(out);
}
INLINE i64 last_in(V path, char c) { return str_find_last(V_P(path), str_unit(c), LEN(path)); }
// Where the last name begins.
#define NEED_NAME NEED(is_narrow(a) && (LEN(a) < 2 || DATA(a)[LEN(a) - 1] != '/')); i64 start = last_in(a, '/') + 1
SHORTCUT(path_is_absolute) { NEED(is_narrow(a)); return boolean(is_absolute(a)); }
MAKER(path_basename) { NEED(!b); NEED_NAME; return slice_of<home>(a, start, LEN(a)); }
MAKER(path_dirname) { NEED_NAME; return start ? slice_of<home>(a, 0, start - (start > 2 || !is_absolute(a))) : P_V(str_unit('.')); }
MAKER(path_parse) {
  NEED_NAME;
  i64 dot = last_in(a, '.');
  NEED(dot + 1 < LEN(a));
  V root = slice_of<inner>(a, 0, is_absolute(a)), dir = start > 1 ? slice_of<inner>(a, 0, start - 1) : root, base = slice_of<inner>(a, start, LEN(a));
  V extension = slice_of<inner>(a, dot > start ? dot : LEN(a), LEN(a)), name = dot > start ? slice_of<inner>(a, start, dot) : base;
  return new_object<home>(parts.path_shape, 5, with(root, dir, base, extension, name));
}
