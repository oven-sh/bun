// clang-format off
// Map, Set, WeakMap and WeakSet of a program in parts. The first slot of one has its table or undefined.
//
// A table is an array of entries in the order of insertion, in which a deleted key is a hole. A large one has an index behind them.
// It never grows. An iterator finds its place in a later table by the serial number of its next entry.

enum TableKind { MAP_TABLE, SET_TABLE, WEAK_MAP_TABLE, WEAK_SET_TABLE };
constexpr u32 MAX_UNINDEXED = 8;
#define TABLE_SIZE(t) ((Body*)((t) + 16))->slots.word
// 0 until there is an iterator, and 1 until an entry has moved. Then a list of the first serial numbers, and the rest count up from its last.
#define SERIALS(t) ((Body*)((t) + 16))->proto
INLINE i64 serial_of(V t, u64 n) {
  P list = R_P(SERIALS(t));
  u64 known = P_is_ref(list) ? std::min<u64>(n, LEN(list) - 1) : 0;
  return (P_is_ref(list) ? V_i64(ELEMENT(list, known)) : 0) + n - known;
}
// The logarithm of the number of values in an entry.
INLINE u32 width_of(u32 kind) { return kind != SET_TABLE; }
INLINE u32 room_in(V t, u32 width) { return EXTRA(t) >> 2 >> width; }
INLINE V normal_key(V key) { return LIKELY(!V_is_number(key)) ? key : f64_V(purify(V_f64(key) + 0.0)); }
INLINE B has_content(V key) { return V_is_ref(key) && (SHORT_TAG(key) == STRING_TAG || SHORT_TAG(key) >= BIGINT_TAG); }
INLINE u32 table_hash(V key) { return !has_content(key) ? hash_bits(key) : str_hash(SHORT_TAG(key) == STRING_TAG ? V_P(key) : R_P(UNTYPED(R, key + 4))); }
// A word of the index has the number of an entry plus one, and the rest of its hash above that.
INLINE u32* index_in(V t) { return (u32*)(DATA(t) + 8ul * (EXTRA(t) >> 2)); }
// For a table without an index, a byte for each entry: the print of its key if that has content. It is in front of the entries.
#define PRINTS(t) UNTYPED(u64, (t) + 32)
// Also in there. Some key has content and is on the heap.
constexpr u64 HAS_HEAP_CONTENT = 128;
// One with an index has this there.
#define TABLE_WIDTH(t) UNTYPED(u32, (t) + 32)
// Behind it: only deleted entries are in front of this element.
#define FIRST_KEPT(t) UNTYPED(u32, (t) + 36)
// Of an array. No other has a small number in place of its slots.
INLINE B is_hashed_table(P p) { return TABLE_SIZE(p) - 1u < IMAGE - 1 && EXTRA(p) & OWNS_DATA; }
// Keys that are equal have the same print, which is not 0. It needs no hash and flattens no rope. Four of them do not look like an address.
constexpr u32 PRINT_MASK = 63;
static_assert((PRINT_MASK + 1ul) << 24 <= HEAP);
INLINE u32 print_of(V key) {
  if (UNLIKELY(SHORT_TAG(key) != STRING_TAG)) return PRINT_MASK;
  u64 length = LEN(key), wide = IS_WIDE(key);
  if (UNLIKELY(length - 1 >= MAX_COPIED)) return 1 + length % 32;
  const u8* bytes = (u8*)DATA(key);
  u32 sample = length | bytes[0] << 8 | bytes[length / 2 << wide] << 16 | bytes[(length - 1) << wide] << 24;
  return std::max(sample * 0x9e3779b1 >> 26, 1u);
}
// Eight of the bits between the prints tell the lengths of the keys, which is quicker to ask.
INLINE u64 length_bit(V key) {
  u32 length = SHORT_TAG(key) == STRING_TAG ? LEN(key) : 0;
  return 1ul << (0x37362f2e17160f0eul >> 8 * (length % 8) & 63);
}
// The top bit of each byte that has this print.
INLINE u64 matches_of(u64 prints, u32 print) {
  constexpr u64 ones = ~0ul / 255;
  return (128 * ones - ((prints & PRINT_MASK * ones) ^ print * ones)) & 128 * ones;
}
// Of a key with content and what an entry has. False if it takes a call to tell.
INLINE B is_plainly_same(V key, V other) { return key == other || (SHORT_TAG(key) == STRING_TAG && is_text(other) && is_same_short_text(V_P(key), V_P(other))); }
// The address of the entry, or null. A quick search is UNSURE where it would take more effort. One BY_ADDRESS makes no call, and has to come first.
#define UNSURE ((P)1)
RARE P search_far(V t, V key, u32 width);
enum Effort { BY_ADDRESS, BY_SHORT_TEXT, BY_ANY_CONTENT, HOWEVER_FAR };
template<Effort effort> INLINE P find_entry(V t, V key, u32 width) {
  constexpr B is_quick = effort <= BY_SHORT_TEXT, compares = effort >= BY_SHORT_TEXT, goes_far = effort == HOWEVER_FAR;
  if (!t) return 0;
  if (room_in(t, width) <= MAX_UNINDEXED) {
    if (!compares) {
      P end = DATA(t) + 8 * LEN(t);
      // A branch for each key would be mispredicted.
#pragma nounroll
      for (P at = DATA(t); at < end; at += 32 << width) {
        P found = end;
        for (int n = 3; n >= 0; n--) found = __builtin_unpredictable(UNTYPED(V, at + (8 * n << width)) == key) ? at + (8 * n << width) : found;
        if (found < end) return found;
      }
      // Two of the image are equal only if they are the same.
      return PRINTS(t) & (key < HEAP ? HAS_HEAP_CONTENT : ~0ul) && has_content(key) && PRINTS(t) & length_bit(key) ? UNSURE : 0;
    }
    // Looking into all keys would miss the cache.
    for (u64 left = matches_of(PRINTS(t), print_of(key)); left; left &= left - 1) {
      P at = DATA(t) + ((__builtin_ctzl(left) - 7ul) << width);
      V other = UNTYPED(V, at);
      if (is_quick ? is_plainly_same(key, other) : part_seq(key, other)) return at;
      if (is_quick && other != HOLE && (SHORT_TAG(key) != STRING_TAG || LEN(key) == LEN(other))) return UNSURE;
    }
    return 0;
  }
  u32 hash = compares ? table_hash(key) : !has_content(key) ? hash_bits(key) : SHORT_TAG(key) == STRING_TAG ? EXTRA(key) >> 3 : 0;
  if (!compares && !hash) return UNSURE;
  u32 mask = 2 * room_in(t, width) - 1;
  for (Probe probe { index_in(t), mask, hash }; u32 word = *probe;) {
    if ((word ^ hash) <= mask) {
      P at = DATA(t) + ((word & mask) - 1ul) * (8 << width);
      if (V other = UNTYPED(V, at); other == key || (compares && has_content(key) && (is_quick ? is_plainly_same(key, other) : part_seq(key, other)))) return at;
      if (is_quick) return UNSURE;
    }
    if (goes_far) probe.next(key);
    else if (probe.step()) return is_quick ? UNSURE : search_far(t, key, width);
  }
  return 0;
}
RARE P search_far(V t, V key, u32 width) { return find_entry<HOWEVER_FAR>(t, key, width); }
OUTLINE P search_any_content(V t, V key, u32 width) { return find_entry<BY_ANY_CONTENT>(t, key, width); }
INLINE P find_by_content(V t, V key, u32 width) {
  P at = is_text(key) && LEN(key) > MAX_SHORT_TEXT ? UNSURE : find_entry<BY_SHORT_TEXT>(t, key, width);
  return LIKELY(at != UNSURE) ? at : search_any_content(t, key, width);
}
template<u32 width> OUTLINE P search_by_content(V t, V key) { return find_by_content(t, key, width); }
INLINE P search_table(V t, V key, u32 width) {
  P at = find_entry<BY_ADDRESS>(t, key, width);
  return at != UNSURE ? at : width ? search_by_content<1>(t, key) : search_by_content<0>(t, key);
}
[[clang::preserve_most]] RARE void index_far_entry(V t, V key, u32 number);
template<B is_quick = true> INLINE void index_entry(V t, V key, u32 number, u32 width) {
  u32 mask = 2 * room_in(t, width) - 1, hash = table_hash(key);
  Probe probe { index_in(t), mask, hash };
  if (is_quick && LIKELY(!*probe)) return void(*probe = (hash & ~mask) | number);
  // A key that is deleted and added over and over takes the same word each time.
  for (u32 word; (word = *probe) && ((word ^ hash) > mask || ELEMENT(t, ((word & mask) - 1) << width) != HOLE);)
    if (!is_quick) probe.next(key);
    else if (probe.step()) return index_far_entry(t, key, number);
  *probe = (hash & ~mask) | number;
}
[[clang::preserve_most]] RARE void index_far_entry(V t, V key, u32 number) { index_entry<false>(t, key, number, TABLE_WIDTH(t)); }
static void index_again(V t) {
  u32 width = TABLE_WIDTH(t);
  memset(index_in(t), 0, 8ul * room_in(t, width));
  for (u32 n = 0; n < LEN(t) >> width; n++) if (V key = ELEMENT(t, n << width); key != HOLE) index_entry(t, key, n + 1, width);
}
// Takes both values.
INLINE void append_entry(V t, V key, V value, u32 width) {
  ELEMENT(t, LEN(t)++) = key;
  if (width) ELEMENT(t, LEN(t)++) = value;
  TABLE_SIZE(t)++;
  if (room_in(t, width) > MAX_UNINDEXED) index_entry(t, key, LEN(t) >> width, width);
  else if (has_content(key)) PRINTS(t) |= (u64)print_of(key) << 8 * ((LEN(t) >> width) - 1) | length_bit(key) | (key >= HEAP) * HAS_HEAP_CONTENT;
}
static void remove_entry(V t, P at, u32 width) {
  part_store(P_V(at), HOLE), TABLE_SIZE(t)--;
  if (width) part_store(P_V(at) + 8, 0);
}
// The young and the old ones. Only these tell one from a cell that is not filled yet.
static VectorOf<R> weak_tables_made[2];
template<Home home = IN_HEAP> INLINE V empty_table(u32 kind, u64 values) {
  V t = new_list<home>(values + 1);
  shift_data(t, 8), EXTRA(t) -= 4, PRINTS(t) = 0;
  if (kind >= WEAK_MAP_TABLE && home == IN_HEAP) vector_push(weak_tables_made, t);
  return LAYOUT(t + 16) = kind >= WEAK_MAP_TABLE ? parts.weak_table_shape : REALM->empty_shape, t;
}
constexpr u64 MAX_TABLE_ROOM = MAX_LENGTH / 8;
// With fewer holes, it would be rebuilt over and over. Bun's tables end earlier.
INLINE B is_at_its_end(V t) { return UNLIKELY(TABLE_SIZE(t) > MAX_TABLE_ROOM / 8 * 7); }
// Of a full one. It may collect.
RARE B cannot_grow(V t, u64 width) {
  u64 room = std::bit_ceil(TABLE_SIZE(t) * 3ul / 2 + 1);
  return is_at_its_end(t) || (room > room_in(t, width) && exceeds_limit((room << width) + room));
}
// Stray words often hit the storage of a long table, and the gaps that it leaves are too short for the next. So it grows in place or is freed at once.
template<B is_long> INLINE V replace_table(V o, u32 kind, u64 wanted) {
  u64 width = width_of(kind), room = std::bit_ceil(std::clamp(wanted, 4ul, MAX_TABLE_ROOM));
  V old = FIELD(o, 0);
  if (old && is_at_its_end(old)) die("out of memory: too many entries");
  // A cache gets here over and over. An iterator only needs the serial numbers of the old table, so that may hand over its storage.
  B reuses = old >= HEAP + program.heap_size && room == room_in(old, width) && 16 * room > MAX_SMALL && kind < WEAK_MAP_TABLE && !is_prebuilding;
  if (!reuses) collect_before((8 * room << width) + 8 * room);
  // This may collect, so it comes before two tables have one storage.
  V serials = old ? SERIALS(old) : R(0);
  if (serials && TABLE_SIZE(old) < LEN(old) >> width) {
    serials = new_list(TABLE_SIZE(old) + 1);
    for (u32 n = 0; n <= LEN(old); n += 1 + width) if (n == LEN(old) || ELEMENT(old, n) != HOLE) part_push(serials, i64_V(serial_of(old, n >> width)));
  }
  V t = empty_table(kind, room <= MAX_UNINDEXED ? room << width : 0);
  if (room > MAX_UNINDEXED) {
    // It may be long until the entries reach the old index.
    if (is_long && room > room_in(old, width) && (reuses = grow_in_place(DATA(old), (8 * room << width) + 8 * room)))
      advise((u64)index_in(old), (u64)index_in(old) + 8ul * room_in(old, width), MADV_DONTNEED);
    point_data(t, reuses ? DATA(old) : alloc((8 * room << width) + 8 * room, OF_VALUES));
    EXTRA(t) = room << width << 2 | OWNS_DATA, TABLE_WIDTH(t) = width;
    memset(index_in(t), 0, 8 * room);
  }
  if (serials) SERIALS(t) = serials;
  for (u32 n = 0; old && n < LEN(old); n += 1 + width)
    if (V key = ELEMENT(old, n), value = ELEMENT(old, n + width); key != HOLE) ELEMENT(old, n) = ELEMENT(old, n + width) = 0, width ? append_entry(t, key, value, 1) : append_entry(t, key, 0, 0);
  if (is_long && !reuses) array_free(V_P(old));
  if (reuses || is_long) LEN(old) = EXTRA(old) = 0, point_data(old, old + 40);
  return set_field(o, 0, t), t;
}
OUTLINE V rebuild_long_table(V o, u32 kind, u64 wanted) { return replace_table<true>(o, kind, wanted); }
OUTLINE V rebuild_table(V o, u32 kind, u64 wanted) {
  V old = FIELD(o, 0);
  if (old && UNLIKELY(room_in(old, width_of(kind)) >= (STRESSING ? 1 << 10 : 1 << 20)) && old >= HEAP + program.heap_size && kind < WEAK_MAP_TABLE && !is_prebuilding) TAIL rebuild_long_table(o, kind, wanted);
  return replace_table<false>(o, kind, wanted);
}
INLINE B is_weak_table(P p) { return TAG(p) == ARRAY_TAG && HAS_PARTS && ((Body*)(p + 16))->shape == parts.weak_table_shape; }
// If it `refuses`, this returns 0 for a new key of a table that cannot grow.
INLINE V put_entry_of(V o, u32 kind, V key, V value, B refuses = false) {
  V t = FIELD(o, 0);
  key = normal_key(key);
  if (!t) set_field(o, 0, t = width_of(kind) ? empty_table(kind, 8) : empty_table(kind, 4));
  else if (P at = search_table(t, key, width_of(kind))) return width_of(kind) && part_store(P_V(at) + 8, value), o;
  if (UNLIKELY(LEN(t) == EXTRA(t) >> 2)) {
    if (refuses && UNLIKELY(TABLE_SIZE(t) > 1 << 17) && cannot_grow(t, width_of(kind))) return 0;
    t = rebuild_table(o, kind, TABLE_SIZE(t) == MAX_UNINDEXED ? 4 * MAX_UNINDEXED : TABLE_SIZE(t) + TABLE_SIZE(t) / 2 + 1);
  }
  return append_entry(t, key, width_of(kind) ? value : 0, width_of(kind)), o;
}
// A width that is known saves registers and shifts. The result is 0 if the table is as large as one can be.
[[nodiscard]] OUTLINE V put_entry(V o, u32 kind, V key, V value) { return kind == SET_TABLE ? put_entry_of(o, SET_TABLE, key, value, true) : put_entry_of(o, kind, key, value, true); }
// For a part. The kind is in place of the function.
OUTLINE V put_or_throw(SIX) {
  if (LIKELY(f == SET_TABLE ? put_entry_of(self, SET_TABLE, a, 0, true) : put_entry_of(self, f, a, b, true))) return self;
  TAIL counted<too_long<V, V, V, V, V, V>>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul);
}

// As in runtime/open/parts.js.
enum TableOp { TABLE_GET, TABLE_HAS, TABLE_PUT, TABLE_DELETE, TABLE_CLEAR, TABLE_COUNT, TABLE_KEYS, TABLE_VALUES, TABLE_ENTRIES, TABLE_STEP, TABLE_FIRST };
enum { CURSOR_OWNER, CURSOR_TABLE, CURSOR_PLACE };
// The last slot of an iterator, which passes for a number.
struct __attribute__((may_alias)) Place { u32 at; u8 unused, op, width; };
constexpr u64 CURSOR_SIZE = 20 + 3 * 8;
INLINE V cursor_at(P at, V o, u64 op, u64 width) {
  // In a table that has had an iterator before, the first step is like any other.
  V t = FIELD(o, 0);
  return object_at(at, shapes.cursor, 3, with(o, t && SERIALS(t) ? t : 0, (op | width << 8) << 40), width ? parts.cursor_prototype : parts.set_cursor_prototype);
}
template<Home home = IN_HEAP> INLINE V on_table(u32 op, u32 kind, V o, V key, V value) {
  V t = FIELD(o, 0), width = width_of(kind);
  if (op == TABLE_COUNT) return f64_V(t ? TABLE_SIZE(t) : 0);
  if (op >= TABLE_KEYS) return cursor_at(alloc_in<home>(CURSOR_SIZE), o, op, width);
  if (op == TABLE_CLEAR) {
    for (u32 n = 0; t && TABLE_SIZE(t); n += 1 + width) if (ELEMENT(t, n) != HOLE) remove_entry(t, DATA(t) + 8ul * n, width);
    return t && room_in(t, width) > MAX_UNINDEXED && rebuild_table(o, kind, 0), 0;
  }
  P at = search_table(t, normal_key(key), width);
  if (op == TABLE_DELETE && at) {
    remove_entry(t, at, width);
    // Taking the first key over and over would pass ever more holes.
    if (LEN(t) >> width > 4 * TABLE_SIZE(t) + 32) rebuild_table(o, kind, 2 * TABLE_SIZE(t));
  }
  return op != TABLE_GET ? boolean(at) : at ? UNTYPED(V, at + 8) : 0;
}
// A hole at the end.
template<V pair(V, V) = array_of<V, V>> static V step_cursor(V cursor) {
  Place& place = *(Place*)&FIELD(cursor, CURSOR_PLACE);
  if (place.at == ~0u) return HOLE;
  V t = FIELD(FIELD(cursor, CURSOR_OWNER), 0), stride = 1 + place.width;
  if (V old = FIELD(cursor, CURSOR_TABLE); UNLIKELY(old != t)) {
    u32 low = 0;
    for (u32 high = old ? LEN(t) >> place.width : 0; low < high;)
      if (u32 middle = (low + high) / 2; serial_of(t, middle) < serial_of(old, place.at >> place.width)) low = middle + 1;
      else high = middle;
    place.at = low << place.width, SERIALS(t) = SERIALS(t) ?: R(1), set_field(cursor, CURSOR_TABLE, t);
  }
  // It may be a queue.
  if (UNLIKELY(!place.at && t && LEN(t) > 128 && ELEMENT(t, 0) == HOLE) && !is_prebuilding) {
    u32 first = FIRST_KEPT(t);
    while (first < LEN(t) && ELEMENT(t, first) == HOLE) first += stride;
    FIRST_KEPT(t) = place.at = first;
  }
  for (u32 n = place.at; t && n < LEN(t); n += stride)
    if (V key = ELEMENT(t, n), value = ELEMENT(t, n + place.width); key != HOLE) return place.at = n + stride, place.op == TABLE_KEYS ? key : place.op == TABLE_VALUES ? value : pair(key, value);
  return place.at = ~0u, set_field(cursor, CURSOR_TABLE, 0), HOLE;
}
// Whether the object was made like those of this shape, whatever it has got since.
INLINE B begins_like(V o, R shape) {
  return LIKELY(has_shape(o, shape)) || (is_tagged(o, OBJECT_TAG, OBJECT_TAG) && SHAPE(BODY(o))->count && PROPERTIES(SHAPE(BODY(o)))->key == PROPERTIES((Shape*)R_P(shape))->key);
}
// For the prelude. The end of a step is its "key". With a kind of 1 or 2, a step only tells what the cursor lists, or copies it.
static V dyn_table(u64 op, u64 kind, V o, V key, V value) {
  if (!begins_like(o, op == TABLE_STEP ? shapes.cursor : shapes.tables[kind & 3])) return enter(R_P(parts.bad_receiver), 0, 0, 0, 0);
  // All that the engine gets is put in a table of the image.
  if (op == TABLE_PUT && o < STACK_BOTTOM && (release_region(), is_framed(key))) die("an owned object is kept");
  if (op == TABLE_PUT) return put_entry_of(o, kind & 3, key, kind == WEAK_SET_TABLE ? 0 : value, true) ?: too_long();
  if (op == TABLE_FIRST) {
    for (V t = FIELD(o, 0), n = 0; t && n < LEN(t); n += 1 + width_of(kind & 3)) if (ELEMENT(t, n) != HOLE) return ELEMENT(t, n);
    return key;
  }
  if (op == TABLE_STEP && kind == 1) return f64_V(((Place*)&FIELD(o, CURSOR_PLACE))->op);
  if (op == TABLE_STEP && kind) return new_object(shapes.cursor, 3, with(FIELD(o, CURSOR_OWNER), FIELD(o, CURSOR_TABLE), FIELD(o, CURSOR_PLACE)), parts.cursor_prototype);
  V result = op == TABLE_STEP ? step_cursor(o) : on_table(op, kind & 3, o, key, value);
  return result == HOLE ? key : result;
}
INLINE V answer_at(u32 op, P entry) { return op == TABLE_HAS ? boolean(entry) : entry ? UNTYPED(V, entry + 8) : 0; }
template<TableOp op, u32 width> OUTLINE V read_table(V t, V key) {
  P at = find_by_content(t, key, width);
  return keep(t), answer_at(op, at);
}
// The same for a short name, without saving registers.
template<TableOp op, u32 width> INLINE V read_if_same_word(V t, V key, P at) {
  V other = UNTYPED(V, at);
  return LIKELY(is_text(other) && LEN(other) == LEN(key) && !IS_WIDE(other) && is_same_word(other, key)) ? (__builtin_assume(at), answer_at(op, at)) : read_table<op, width>(t, key);
}
template<TableKind kind, TableOp op, Home home = IN_HEAP> static V table_method(SIX) {
  NEED(begins_like(self, shapes.tables[kind]) && (kind < WEAK_MAP_TABLE || op != TABLE_PUT || is_tagged(a, OBJECT_TAG, BYTES_TAG)));
  if constexpr (op == TABLE_PUT) TAIL put_or_throw(kind, self, a, kind == WEAK_SET_TABLE ? 0 : b, c, d);
  else if constexpr (op > TABLE_HAS) return on_table<home>(op, kind, self, a, b);
  else {
    V t = FIELD(self, 0);
    if (!t) return answer_at(op, 0);
    if (room_in(t, width_of(kind)) <= MAX_UNINDEXED && (a >= HEAP || PRINTS(t) & HAS_HEAP_CONTENT) && is_word(a)) {
      u64 matches = matches_of(PRINTS(t), print_of(a));
      if (!matches) return answer_at(op, 0);
      P at = DATA(t) + ((__builtin_ctzl(matches) - 7ul) << width_of(kind));
      return UNTYPED(V, at) == a ? (__builtin_assume(at), answer_at(op, at)) : read_if_same_word<op, kind != SET_TABLE>(t, a, at);
    }
    V key = normal_key(a);
    P at = find_entry<BY_ADDRESS>(t, key, width_of(kind));
    return at == UNSURE ? read_table<op, kind != SET_TABLE>(t, key) : answer_at(op, at);
  }
}
// Nothing can have changed how these are iterated.
INLINE B is_sealed_table(V v, TableKind kind) { return is_sealed && V_is_ref(v) && LAYOUT(v + 4) == layout_of(shapes.tables[kind], (&parts.map_prototype)[kind]); }
INLINE B is_sealed_cursor(V o) {
  return is_sealed && BODY(o)->shape == shapes.cursor && BODY(o)->proto == (((Place*)&FIELD(o, CURSOR_PLACE))->width ? parts.cursor_prototype : parts.set_cursor_prototype);
}
static V plain_steps(V, P at = 0);
struct alignas(8) CursorRoom { char bytes[CURSOR_SIZE]; };
INLINE B has_room_to_drain(V list, V cursor) {
  V t = FIELD(FIELD(cursor, CURSOR_OWNER), 0);
  return !t || list_fits((u64)LEN(list) + TABLE_SIZE(t));
}
// Appends what the cursor has left.
OUTLINE void drain_cursor(V list, V cursor) {
  Place& place = *(Place*)&FIELD(cursor, CURSOR_PLACE);
  V t = FIELD(FIELD(cursor, CURSOR_OWNER), 0);
  if (t && !place.at) array_reserve(V_P(list), LEN(list) + TABLE_SIZE(t), 8);
  if (place.at || place.op == TABLE_ENTRIES) for (V value; (value = step_cursor(cursor)) != HOLE;) part_push(list, value);
  else for (u32 n = 0; t && n < LEN(t); n += 1 + place.width)
    if (ELEMENT(t, n) != HOLE) ELEMENT(list, LEN(list)++) = ELEMENT(t, n + (place.op == TABLE_VALUES ? place.width : 0));
  place.at = ~0u, FIELD(cursor, CURSOR_TABLE) = 0;
}
INLINE B has_only_pairs(V list) {
  for (u32 n = 0; n < LEN(list); n++) if (!is_usual(ELEMENT(list, n)) || LEN(ELEMENT(list, n)) < 2) return false;
  return true;
}
// To an empty table that has an index.
template<u32 width> OUTLINE void copy_entries(V t, V old) {
  // The index of a table of the build has other strides.
  if (room_in(t, width) == room_in(old, width) && TABLE_SIZE(old) == LEN(old) >> width && (u64)DATA(old) >= HEAP + program.heap_size) {
    memcpy(index_in(t), index_in(old), 8ul * room_in(t, width));
    return store_all(DATA(t), DATA(old), LEN(t) = LEN(old)), void(TABLE_SIZE(t) = TABLE_SIZE(old));
  }
  u32 count = 0;
  for (P from = DATA(old), end = from + 8ul * LEN(old), to = DATA(t); from < end; from += 8 << width)
    if (V key = UNTYPED(V, from); key != HOLE) {
      STORED(to) = key;
      if (width) STORED(to + 8) = UNTYPED(V, from + 8);
      to += 8 << width, index_entry(t, key, ++count, width);
    }
  LEN(t) = count << width, TABLE_SIZE(t) = count;
}
// Into a map or a set that is new.
template<TableKind kind> OUTLINE V copy_table(V o, V source) {
  V old = FIELD(source, 0), width = width_of(kind), count = old ? TABLE_SIZE(old) : 0;
  if (!count) return o;
  V t = +FIELD(o, 0) ?: rebuild_table(o, kind, count);
  if (count > MAX_UNINDEXED) copy_entries<kind != SET_TABLE>(t, old);
  else if (count << width == LEN(old) && room_in(old, width) <= MAX_UNINDEXED) store_all(DATA(t), DATA(old), LEN(t) = LEN(old)), TABLE_SIZE(t) = count, PRINTS(t) = PRINTS(old);
  else for (u32 n = 0; n < LEN(old); n += 1 + width)
    if (ELEMENT(old, n) != HOLE) append_entry(t, ELEMENT(old, n), width ? +ELEMENT(old, n + 1) : 0, width);
  return keep(source), o;
}
// Whether the table of a set would have to double for the key, and cannot. It may collect.
RARE B cannot_double_for(V t, V key) { return !search_table(t, normal_key(key), 0) && (2ul * LEN(t) > MAX_LENGTH / 8 || !has_room(32ul * LEN(t) + (1 << 20))); }
INLINE B is_stuck(V t, V key) { return LEN(t) == EXTRA(t) >> 2 && LEN(t) >> 16 && cannot_double_for(t, key); }
template<TableKind kind, Home home = IN_HEAP> OUTLINE V filled_table(SIX) {
  R proto = (&parts.map_prototype)[kind];
  NEED(kind == SET_TABLE ? is_sealed || look(proto, parts.add_key) == parts.set_add : kind == MAP_TABLE && (is_sealed || look(proto, parts.set_key) == parts.map_set));
  CursorRoom room;
  V items = plain_steps(a, room.bytes);
  B is_copy = items && has_shape(a, shapes.tables[kind]);
  if (!is_copy && kind == SET_TABLE && has_shape(items, shapes.cursor)) {
    V cursor = std::exchange(items, new_list<home>(8));
    drain_cursor(items, cursor);
  } else NEED(is_copy || (is_usual(items) && (kind == SET_TABLE || has_only_pairs(items))));
  V o = new_object<home>(shapes.tables[kind], 1, with(0ul), proto), width = width_of(kind);
  u64 count = !is_copy ? LEN(items) : FIELD(a, 0) ? TABLE_SIZE(FIELD(a, 0)) : 0;
  if (home == IN_REGION && count <= MAX_UNINDEXED) set_field(o, 0, empty_table<home>(kind, MAX_UNINDEXED << width));
  else if (!is_copy && count > 4) rebuild_table(o, kind, i64_min(count, 1024));
  if (is_copy) return copy_table<kind>(o, a);
  for (u32 n = 0; n < LEN(items); n++, collect_between_items())
    if (V item = element_or_undefined(items, n); width ? !put_entry(o, kind, element_or_undefined(item, 0), element_or_undefined(item, 1)) : (UNLIKELY(n >> 16) && is_stuck(FIELD(o, 0), item)) || !put_entry(o, kind, item, 0)) {
      too_long();
      PROPAGATE;
    }
  return keep(items), o;
}
template<TableKind kind> static V new_table(SIX) {
  NEED(new_target() == f);
  if (a >= 2) TAIL filled_table<kind>(f, self, a, b, c, d);
  return new_object(shapes.tables[kind], 1, with(0ul), (&parts.map_prototype)[kind]);
}
OUTLINE V object_from_map(SIX) {
  NEED(plain_steps(a, CursorRoom().bytes));
  V t = FIELD(a, 0);
  for (u32 n = 0; t && n < LEN(t); n += 2) NEED(is_simple(ELEMENT(t, n)));
  release_region();
  V o = new_object(REALM->empty_shape, std::clamp(t ? TABLE_SIZE(t) : 0, 4u, 96u), with());
  for (u32 n = 0; t && n < LEN(t); n += 2) if (ELEMENT(t, n) != HOLE) put_member(o, ELEMENT(t, n), ELEMENT(t, n + 1));
  return keep(a), o;
}
MAKER(from_entries) {
  if (has_shape(a, shapes.tables[MAP_TABLE])) TAIL object_from_map(f, self, a, b, c, d);
  NEED(is_usual(a) && has_only_pairs(a));
  for (u32 n = 0; n < LEN(a); n++) NEED(is_text(ELEMENT(ELEMENT(a, n), 0)) || V_is_number(ELEMENT(ELEMENT(a, n), 0)));
  V o = new_object<home>(REALM->empty_shape, std::clamp(+LEN(a), 4u, 96u), with());
  for (u32 n = 0; n < LEN(a); n++, collect_between_items()) put_member(o, ELEMENT(ELEMENT(a, n), 0), element_or_undefined(ELEMENT(a, n), 1));
  return o;
}
template<TableKind kind> static V owned_table(SIX) {
  NEED(new_target() == f);
  if (a >= 2) TAIL filled_table<kind, IN_REGION>(f, self, a, b, c, d);
  return new_object<IN_REGION>(shapes.tables[kind], 1, with(empty_table<IN_REGION>(kind, MAX_UNINDEXED << width_of(kind))), (&parts.map_prototype)[kind]);
}
constexpr auto part_owned_map_new = owned_table<MAP_TABLE>, part_owned_set_new = owned_table<SET_TABLE>;
#define X(name, kind) constexpr auto part_##name##_new = new_table<kind>, part_##name##_has = table_method<kind, TABLE_HAS>, part_##name##_put = table_method<kind, TABLE_PUT>, \
  part_##name##_delete = table_method<kind, TABLE_DELETE>;
X(map, MAP_TABLE) X(set, SET_TABLE) X(weak_map, WEAK_MAP_TABLE) X(weak_set, WEAK_SET_TABLE)
#undef X
constexpr auto part_map_get = table_method<MAP_TABLE, TABLE_GET>, part_weak_map_get = table_method<WEAK_MAP_TABLE, TABLE_GET>, part_map_size = table_method<MAP_TABLE, TABLE_COUNT>,
  part_set_size = table_method<SET_TABLE, TABLE_COUNT>, part_map_keys = table_method<MAP_TABLE, TABLE_KEYS>, part_map_values = table_method<MAP_TABLE, TABLE_VALUES>,
  part_map_entries = table_method<MAP_TABLE, TABLE_ENTRIES>, part_map_clear = table_method<MAP_TABLE, TABLE_CLEAR>, part_set_clear = table_method<SET_TABLE, TABLE_CLEAR>;
constexpr auto part_owned_map_keys = table_method<MAP_TABLE, TABLE_KEYS, IN_REGION>, part_owned_map_values = table_method<MAP_TABLE, TABLE_VALUES, IN_REGION>,
  part_owned_map_entries = table_method<MAP_TABLE, TABLE_ENTRIES, IN_REGION>;
