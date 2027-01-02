// clang-format off
// What the streams, bodies and headers of the system library do most. Each gives undefined for what it leaves to the library.

// Promises

static V part_pending_promise(void) { return new_promise(); }
// It has to be pending.
static V part_try_fulfill(V promise, V value) { return has_shape(promise, shapes.promise) && has_no_then(value) ? fulfill(promise, value), boolean(true) : 0; }
// As `then`, without its result.
static V part_try_react(V promise, V fulfilled, V rejected) {
  if (!can_subscribe(promise)) return 0;
  return subscribe_with(promise, reaction_with(0, fulfilled, rejected, context_handle)), boolean(true);
}

// Bytes

// No other thread can change them, and their "length" is the true one.
static V part_are_usual_bytes(V v) {
  Body* b = (Body*)(v + 16);
  return boolean(is_bytes(v) && (b->proto == parts.bytes_prototype || b->proto == parts.buffer_prototype) && !is_connected() && shape_find(SHAPE(b), REALM->length_key) < 0);
}
// Writes bytes or a short text, if all of it fits, and returns the count.
static V part_put_chunk(V room, V start, V chunk) {
  P piece = is_bytes(room) && V_is_number(start) ? bytes_of_chunk(chunk) : nullptr;
  u64 at = piece ? clamped(start, LEN(room), 0) : 0;
  if (!piece || LEN(piece) > LEN(room) - at) return 0;
  return memmove(BYTES_OF(room) + at, start_of_bytes(piece), LEN(piece)), i64_V(LEN(piece));
}
static V part_put_range(V room, V start, V bytes, V first, V end) {
  if (!is_bytes(room) || !is_bytes(bytes) || !V_is_number(start) || !V_is_number(first) || !V_is_number(end)) return 0;
  u64 at = clamped(start, LEN(room), 0), to = clamped(end, LEN(bytes), 0), from = clamped(first, to, 0);
  return to - from > LEN(room) - at ? 0 : (memmove(BYTES_OF(room) + at, BYTES_OF(bytes) + from, to - from), boolean(true));
}
// The same for the first so many bytes, which are lost.
static V part_move_range(V room, V start, V bytes, V count) {
  if (!is_bytes(room) || !is_bytes(bytes) || !V_is_number(start) || !V_is_number(count)) return 0;
  u64 at = clamped(start, LEN(room), 0), size = clamped(count, LEN(bytes), 0);
  return size > LEN(room) - at ? 0 : (hand_over(BYTES_OF(room) + at, BYTES_OF(bytes), size, LEN(room)), boolean(true));
}
// Zeroed bytes that will soon be filled. The constructor takes pages for an array that may stay blank, which cost more.
static V part_room_for(V count) {
  u64 size = V_is_number(count) ? clamped(count, MAX_LENGTH, 0) : 0;
  V room = size && size <= 16 * MB && !is_prebuilding && has_room_for_bytes(size) ? new_bytes(U8_TAG, parts.bytes_prototype, size) : 0;
  return room ? memset(BYTES_OF(room), 0, size), room : 0;
}
// Zero unless all are bytes, and none is empty.
static u64 size_of_pieces(V list, B must_be_ascii) {
  u64 size = 0;
  for (u32 n = 0; is_plain_list(list) && n < LEN(list); n++) {
    V piece = ELEMENT(list, n);
    if (!is_bytes(piece) || !LEN(piece) || (must_be_ascii && !is_ascii(BYTES_OF(piece), LEN(piece)))) return 0;
    size += LEN(piece);
  }
  return size;
}
// Those that are "spent" are lost.
static void gather_pieces(V list, P at, u64 size, B are_spent) {
  for (u32 n = 0; n < LEN(list); n++) {
    V piece = ELEMENT(list, n);
    are_spent ? hand_over(at, BYTES_OF(piece), LEN(piece), size) : (void)memcpy(at, BYTES_OF(piece), LEN(piece));
    at += LEN(piece);
  }
  // Not before, since one may be in the list twice.
  for (u32 n = 0; are_spent && n < LEN(list); n++) part_free_bytes(ELEMENT(list, n));
}
static V part_join_spent(V list) {
  u64 size = size_of_pieces(list, false);
  // A single one that has had no view only needs to be no Buffer.
  V only = size && LEN(list) == 1 ? +ELEMENT(list, 0) : 0;
  if (Body* b = (Body*)(only + 16); only && owns_bytes(V_P(only)) && b->shape == REALM->empty_shape && part_are_usual_bytes(only) == boolean(true) && !may_have_borrower(only))
    return SHORT_TAG(only) = U8_TAG, b->proto = parts.bytes_prototype, only;
  if (!size || size >= MAX_LENGTH / 2 || is_prebuilding || !has_room_for_bytes(size)) return 0;
  V whole = new_bytes(U8_TAG, parts.bytes_prototype, size);
  return gather_pieces(list, BYTES_OF(whole), size, true), whole;
}
// The pages of a long array become those of a string. Null if they cannot.
static P text_in_place_of(V bytes) {
  P cell = BYTES_OF(bytes);
  u64 length = LEN(bytes);
  if (FENCING || length >= TOO_LONG || !may_take_bytes(bytes) || is_outside(cell) || (u64)cell < first_own_page * PAGE || PAGE_OF(cell)->size) return 0;
  if (size_of_cell(P_R(cell)) < 16 + length && !grow_in_place(cell, usable_size(16 + length))) return 0;
  note_length(length), set_bytes(V_P(bytes), 0, V_P(bytes) + 32, 0), memmove(cell + 16, cell, length);
  return as_text(cell, length);
}
static V part_join_ascii(V list, V are_spent) {
  u64 size = size_of_pieces(list, true);
  if (P text = size && are_spent == boolean(true) && LEN(list) == 1 ? text_in_place_of(ELEMENT(list, 0)) : 0) return P_V(text);
  if (size < 2 || !str_fits(size, 0)) return 0;
  P text = str_new(size, 0);
  return gather_pieces(list, DATA(text), size, are_spent == boolean(true)), P_V(text);
}

// Forms

INLINE B is_escape_at(std::span<const u8> field, u64 n) { return field[n] == '%' && n + 2 < field.size() && isASCIIHexDigit(field[n + 1]) && isASCIIHexDigit(field[n + 2]); }
// Null unless it is UTF-8.
static P text_of_field(std::span<const u8> field) {
  if (field.empty()) return EMPTY;
  if (std::ranges::none_of(field, [](u8 c) { return c == '%' || c == '+'; })) return str_latin1((const char*)field.data(), field.size());
  WTF::Vector<u8, 256> out(field.size());
  u64 count = 0;
  for (u64 n = 0; n < field.size(); n++)
    if (is_escape_at(field, n)) out[count++] = toASCIIHexValue(field[n + 1], field[n + 2]), n += 2;
    else out[count++] = field[n] == '+' ? ' ' : field[n];
  return simdutf::validate_utf8((const char*)out.span().data(), count) ? str_decode(out.span().data(), count) : nullptr;
}
INLINE const u8* byte_or_end(const u8* at, const u8* end, u8 c) { return (const u8*)memchr(at, c, end - at) ?: end; }
OUTLINE P text_of_any_field(const u8* at, const u8* end) {
  if (at == end) return EMPTY;
  if (byte_or_end(at, end, '%') == end && byte_or_end(at, end, '+') == end) return str_decode(at, end - at);
  u64 size = end - at;
  P s = str_new(size, 0);
  u8 *start = (u8*)DATA(s), *out = start;
  while (at < end) {
    u8* first = out;
    for (; at < end && is_escape_at({ at, end }, 0); at += 3) *out++ = toASCIIHexValue(at[1], at[2]);
    if (out == first) do {
      if (*out++ = *at == '+' ? ' ' : *at; ++at == end || *at == '%') continue;
      for (; end - at >= 16; at += 16, out += 16) {
        Chunk c = CHUNK(at);
        CHUNK(out) = c ^ ((Chunk)(c == '+') & u8('+' ^ ' '));
        if (u64 hits = hits_of(c == '%')) {
          at += first_of(hits), out += first_of(hits);
          break;
        }
      }
    } while (at < end && !is_escape_at({ at, end }, 0));
    // Bun decodes before it unescapes, so no character has bytes of both kinds.
    if (*first >> 6 == 2) *first = 0xff;
  }
  u64 count = LEN(s) = out - start;
  P text = 2 * count > size && is_ascii((P)start, count) ? s : str_decode(start, count);
  return keep(P_V(s)), text;
}
// Through Bun's parser, a long field would be copied five times. That refuses to decode a gigabyte, and an invalid byte counts as three.
OUTLINE V long_pairs(V bytes) {
  u64 size = LEN(bytes);
  if (size >= 1 << 30 || (3 * size >= 1 << 30 && !simdutf::validate_utf8(BYTES_OF(bytes), size)) || !has_room(3 * size)) return 0;
  V list = new_list(16);
  const u8 *at = (u8*)BYTES_OF(bytes), *last = at + size, *end;
  for (at += memcmp(at, "\xef\xbb\xbf", 3) ? 0 : 3; at < last; at = end + 1) {
    if (end = byte_or_end(at, last, '&'); end == at) continue;
    const u8* sign = byte_or_end(at, end, '=');
    part_push(list, P_V(text_of_any_field(at, sign)));
    part_push(list, P_V(text_of_any_field(sign + (sign < end), end)));
  }
  return keep(bytes), list;
}
// The names and values of a query, in turn. A short one has to be in ASCII.
static V part_plain_pairs(V bytes) {
  if (!is_bytes(bytes)) return 0;
  if (UNLIKELY(LEN(bytes) > 1 << 17)) return long_pairs(bytes);
  if (!is_ascii(BYTES_OF(bytes), LEN(bytes))) return 0;
  V list = new_list(16);
  for (const u8 *at = (u8*)BYTES_OF(bytes), *last = at + LEN(bytes), *end; at < last; at = end + 1) {
    if (end = std::find(at, last, '&'); end == at) continue;
    const u8* sign = std::find(at, end, '=');
    for (auto field : { std::span(at, sign), std::span(sign + (sign < end), end) })
      if (P text = text_of_field(field)) part_push(list, P_V(text));
      else return 0;
  }
  return keep(bytes), list;
}

// Headers

// The keys and values of an object in turn, if all are strings.
static V part_texts_of_record(V o) {
  Shape* s = record_shape(o);
  for (u32 n = 0; s && n < s->count; n++) if (!is_text(SLOT(BODY(o), n))) return 0;
  return s ? P_V(list_from(2 * s->count, [&](u64 n) -> V { return n & 1 ? +SLOT(BODY(o), n / 2) : +PROPERTIES(s)[n / 2].key; })) : 0;
}
// Whether it is a string that is valid, and needs no trimming.
static V part_is_field_value(V v) {
  if (!is_text(v) || (flatten(v), IS_WIDE(v)) || !LEN(v)) return 0;
  std::span text((u8*)DATA(v), LEN(v));
  u8 least = 255;
  for (u8 c : text) least = std::min(least, c);
  return boolean(least >= ' ' && text.front() != ' ' && text.back() != ' ');
}

// Of a whole head of a response that has nothing unusual: where it ends, its status, its reason, and its names and values in turn.
static V part_plain_head(V bytes) {
  if (!is_bytes(bytes)) return 0;
  std::string_view rest((const char*)BYTES_OF(bytes), std::min<u64>(LEN(bytes), 1 << 16));
  auto skip = [&](std::string_view text) { return rest.starts_with(text) && (rest.remove_prefix(text.size()), true); };
  auto take = [&](auto test) {
    auto taken = rest.substr(0, std::ranges::find_if_not(rest, test) - rest.begin());
    return rest.remove_prefix(taken.size()), taken;
  };
  auto is_visible = [](u8 c) { return c >= ' ' && c < 127; };
  auto string = [](std::string_view text) { return P_V(text.empty() ? EMPTY : str_latin1(text.data(), text.size())); };
  auto digits = skip("HTTP/1.1 ") ? take(isASCIIDigit<char>) : "";
  if (digits.size() != 3 || digits[0] == '0' || !skip(" ") || skip(" ")) return 0;
  V reason = string(take(is_visible)), lines = new_list(16);
  while (!skip("\r\n\r\n")) {
    auto name = skip("\r\n") ? take([](u8 c) { return isASCIIAlphanumeric(c) || c == '-' || c == '_'; }) : "";
    if (name.empty() || !skip(":")) return 0;
    auto value = (skip(" "), take(is_visible));
    if (value.starts_with(' ') || value.ends_with(' ')) return 0;
    part_push(lines, string(name)), part_push(lines, string(value));
  }
  V head = new_list(4);
  part_push(head, i64_V(rest.data() - (const char*)BYTES_OF(bytes))), part_push(head, i64_V(100 * digits[0] + 10 * digits[1] + digits[2] - 111 * '0'));
  return part_push(head, reason), part_push(head, lines), head;
}

// structuredClone

// What the clone that is under way has met. Its argument and its result keep all of that alive, and nothing moves amid a job.
static struct Cloning {
  struct Pair { R original, copy; };
  static constexpr u32 FIRST_ROOM = 16, LAYOUTS = 8;
  // An open table that is at most half full. It is null while that is `first_pairs`.
  Pair* pairs;
  u32 growth, count, met;
  Pair first_pairs[FIRST_ROOM];
  // Of some objects that `is_cloned_as_literal`.
  u64 layouts[LAYOUTS];

  u64 room(void) const { return (u64)FIRST_ROOM << growth; }
  [[gnu::always_inline]] Pair& pair_of(V o) {
    Pair* all = pairs ?: first_pairs;
    for (u64 at = o * 0x9e3779b97f4a7c15 >> (60 - growth), step = 0;; at = (at + ++step) & (room() - 1))
      if (!all[at].original || all[at].original == o) return all[at];
  }
  // It may collect.
  [[gnu::noinline]] void grow(void) {
    u32 bits = room() < 4096 ? 2 : 1;
    u64 size = sizeof(Pair) * room() << bits;
    Pair* larger = (Pair*)memset(alloc(size, OF_NUMBERS), 0, size);
    std::span old(std::exchange(pairs, larger) ?: first_pairs, room());
    growth += bits;
    for (Pair pair : old) if (pair.original) pair_of(pair.original) = pair;
    if (old.data() != first_pairs) dealloc((P)old.data());
  }
  [[gnu::always_inline]] void add(Pair& empty, V o, V copy) {
    empty = { o, copy };
    if (UNLIKELY(2 * ++count >= room())) grow(), keep(copy);
  }
} cloning;
static V dyn_known_copy(V o) { return cloning.pair_of(o).copy; }
static void dyn_note_copy(V o, V copy) { cloning.add(cloning.pair_of(o), o, copy); }
static i64 dyn_count_original(void) { return ++cloning.met; }
static void dyn_end_clone(V original) {
  if (cloning.pairs) dealloc((P)cloning.pairs);
  cloning = {}, keep(original);
}
// Whether it has only plain members, and inherits from nothing that might be a built-in class. That depends only on its layout.
OUTLINE B is_cloned_as_literal(V o) {
  Shape* s = record_shape(o);
  if (!s || s->flags & IRREGULAR) return false;
  // A prototype may be packed.
  for (V base = body_of(V_P(o))->proto; V_is_ref(base) && base != REALM->object; base = body_of(V_P(base))->proto)
    if (TAG(V_P(base)) != OBJECT_TAG || shape_of(V_P(base))->flags & (EXOTIC | BUILTIN | IRREGULAR) || own_flags(V_P(base), parts.tag_symbol) >= 0) return false;
  return true;
}
// One with the same members, or 0.
INLINE V plain_copy(V o) {
  if (is_plain_list(o)) return P_V(list_from(LEN(o), [&](u64 n) -> V { return ELEMENT(o, n); }));
  if (!has_tag(o, OBJECT_TAG, OBJECT_TAG)) return 0;
  u64 layout = LAYOUT(o + 4), &known = cloning.layouts[hash_bits(layout) % Cloning::LAYOUTS];
  if (UNLIKELY(known != layout) && !is_cloned_as_literal(o)) return 0;
  return known = layout, part_clone(o, 0);
}
static V clone_into(Cloning::Pair& empty, V o, P clone_of, V copies, u64 depth) {
  V copy = plain_copy(o);
  if (!copy) return 0;
  cloning.add(empty, o, copy), depth++;
  B is_list = TAG(V_P(copy)) == ARRAY_TAG;
  auto member = [&](u32 n) { return P_V(is_list ? DATA(copy) : R_P(BODY(copy)->slots)) + 8ul * n; };
  for (u32 n = 0, count = is_list ? LEN(copy) : shape_of(V_P(copy))->count; n < count; n++) {
    V v = UNTYPED(V, member(n)), made;
    if (v == HOLE) continue;
    // Every NaN arrives with the same bits.
    if (V_is_number(v) && std::isnan(V_f64(v))) part_store(member(n), f64_V(NAN));
    if (!V_is_ref(v)) continue;
    if (is_text(v)) {
      if (LEN(v) > 256 || (made = P_V(str_excerpt(V_P(v), 0, LEN(v)))) == v) continue;
    } else if (auto& pair = cloning.pair_of(v); !(made = pair.copy)) {
      // Now and then, "cloneOf" has to check the depth, the stack and the room.
      if (LIKELY(++cloning.met % 4096 && depth % 8)) made = clone_into(pair, v, clone_of, copies, depth);
      if (!made) cloning.met--, made = call<3>(P_V(clone_of), 0, v, copies, i64_V(depth));
      if (*throwing || made == copies) return copies;
    }
    part_store(member(n), made);
  }
  return copy;
}
// As "cloneOf", which it calls for members that are not plain. The result is 0 if the object itself is not.
static V dyn_clone_plainly(V o, P clone_of, V copies, u64 depth) { return program.has_system ? clone_into(cloning.pair_of(o), o, clone_of, copies, depth) : 0; }
