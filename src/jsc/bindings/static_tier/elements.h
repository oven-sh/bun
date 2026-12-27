// clang-format off
// Built-ins that work on many elements at once. These clamp their ranges. The `format` of a typed array is its position among the tags of dynamic.h.

enum { CLAMPED_FORMAT = CLAMPED_TAG - I8_TAG, FIRST_FLOAT = F32_TAG - I8_TAG };
INLINE u64 format_of(P view) { return (TAG(view) >= BUFFER_TAG ? U8_TAG : TAG(view)) - I8_TAG; }
INLINE u64 format_size(u64 format) { return "\1\1\1\2\2\4\4\4\10"[format]; }
INLINE auto with_elements(P view, u64 format, auto action) {
  switch (P data = BYTES_OF(view); format + I8_TAG) {
  case I8_TAG: return action((i8*)data);
  case I16_TAG: return action((i16*)data);
  case U16_TAG: return action((u16*)data);
  case I32_TAG: return action((i32*)data);
  case U32_TAG: return action((u32*)data);
  case F32_TAG: return action((f32*)data);
  case F64_TAG: return action((f64*)data);
  default: return action((u8*)data);
  }
}
INLINE void with_bits(P view, u64 size, auto action) {
  P data = BYTES_OF(view);
  size == 1 ? action((u8*)data) : size == 2 ? action((u16*)data) : size == 4 ? action((u32*)data) : action((u64*)data);
}
// For a copy of bytes while a built-in works. It does not collect.
INLINE P alloc_spare(u64 size) { return (goes_outside(size) ? alloc_outside(size, false) : nullptr) ?: alloc(size, OF_NUMBERS); }

// Sorting

// Stable. "key" gives an unsigned integer, of which those bits differ. Returns which of the two has the result.
// With "may_change", it does not rely on the counts for its bounds.
template<B may_change, typename T> INLINE T* radix_passes(T* from, T* to, u64 count, u64 differing, auto key) {
  for (u64 shift; differing; differing &= ~(255ul << shift), std::swap(from, to)) {
    shift = std::countr_zero(differing);
    u32 starts[256] = {};
    for (u64 n = 0; n < count; n++) starts[key(from[n]) >> shift & 255]++;
    for (u32 sum = 0; u32& start : starts) sum += std::exchange(start, sum);
    for (u64 n = 0; n < count; n++) {
      T item = from[n];
      if (u32 place = starts[key(item) >> shift & 255]++; !may_change || LIKELY(place < count)) to[place] = item;
    }
  }
  return from;
}
template<typename T> static void radix_sort(T* items, u64 count, auto key) {
  T* spare = (T*)alloc(count * sizeof(T));
  u64 differing = 0;
  for (u64 n = 0; n < count; n++) differing |= key(items[n]) ^ key(items[0]);
  if (radix_passes<false>(items, spare, count, differing, key) == spare) memcpy(items, spare, count * sizeof(T));
  dealloc((P)spare);
}
// std::sort only gets a copy, and the spare is filled before anything is moved.
template<typename T> static void sort_by_digits(T* items, T* spare, u64 count) {
  T differing = 0, first = *items;
  for (u64 n = 0; n < count; n++) differing |= (spare[n] = items[n]) ^ first;
  B is_odd = false;
  for (u64 left = differing; left; left &= ~(255ul << std::countr_zero(left))) is_odd = !is_odd;
  radix_passes<true>(is_odd ? spare : items, is_odd ? items : spare, count, differing, std::identity());
}
// A quicksort, down to what fits in the spare. Its last resort is a heapsort, which has no sentinel either.
template<typename T> static void sort_in_parts(T* items, u64 count, std::span<T> spare, u32 depth) {
  if (std::is_sorted(items, items + count)) return;
  if (std::is_sorted(items, items + count, std::greater())) return std::reverse(items, items + count);
  if (count <= spare.size()) return sort_by_digits(items, spare.data(), count);
  if (!depth) return std::partial_sort(items, items + count, items + count);
  constexpr u64 SAMPLES = 255;
  for (u64 n = 0; n < SAMPLES; n++) spare[n] = items[mix(mix(n + count)) % count];
  std::sort(&spare[0], &spare[SAMPLES]);
  // Those that equal the middle one go to the side that has fewer.
  T middle = spare[SAMPLES / 2];
  auto [first, last] = std::equal_range(&spare[0], &spare[SAMPLES], middle);
  T highest = middle - (middle && first - &spare[0] + depth % 2 > &spare[SAMPLES] - last);
  u64 low = 0;
  for (T& item : std::span(items, count)) {
    T x = item;
    item = items[low], items[low] = x, low += x <= highest;
  }
  sort_in_parts(items, low, spare, depth - 1), sort_in_parts(items + low, count - low, spare, depth - 1);
}
template<typename T> OUTLINE void sort_many(T* items, u64 count, u64 most_copied = 1 << 28) {
  if (std::is_sorted(items, items + count)) return;
  if (sizeof(T) == 1 && count > 2048) {
    u32 counts[256] = {};
    for (T x : std::span(items, count)) counts[(u8)x]++;
    for (u32 x = 0; x < 256; items += counts[x++]) memset(items, x, counts[x]);
    return;
  }
  u64 room = STRESSING && count > 256 && stress.below(2) ? 256 : count * sizeof(T) <= (lean.is_on ? std::min(most_copied, 8ul << 20) : most_copied) ? count : (1 << 18) / sizeof(T);
  if (lacks_pages_for(room * sizeof(T)) && !goes_outside(room * sizeof(T))) room = std::min(room, (1 << 17) / sizeof(T));
  T* spare = (T*)alloc_spare(room * sizeof(T));
  room == count ? sort_by_digits(items, spare, count) : sort_in_parts(items, count, { spare, room }, STRESSING ? stress.below(20) : 40);
  dealloc_bytes((P)spare);
}
static void typed_sort(P view, u64 format) {
  with_bits(view, format_size(format), [=]<typename T>(T* items) {
    constexpr T sign = (T)1 << (8 * sizeof(T) - 1), infinity = (T)(sizeof(T) == 8 ? 0x7fful << 52 : 0xfful << 23);
    u64 count = LEN(view);
    B is_float = sizeof(T) == 8 || (sizeof(T) == 4 && format >= FIRST_FLOAT);
    T flipped = with_elements(view, format, []<typename E>(E*) { return std::is_signed_v<E>; }) ? sign : 0;
    auto sort_in = [=](T* keys, auto sort) __attribute__((always_inline)) {
      std::transform(items, items + count, keys, [=](T x) -> T { return !is_float ? x ^ flipped : (x & ~sign) > infinity ? sign | infinity | infinity >> 1 : x & sign ? ~x : x | sign; });
      sort();
      std::transform(keys, keys + count, items, [=](T x) -> T { return !is_float || x & sign ? x ^ flipped : ~x; });
    };
    if (T few[32 * sizeof(T)]; count < std::size(few)) sort_in(few, [&] { set_apart(few), std::sort(few, few + count); });
    else sort_in(items, [=] { sort_many(items, count); });
  });
}
// Of an Int32Array whose pairs are BigInts.
static void typed_sort_words(P view, u64 is_signed) {
  if (TAG(view) != I32_TAG) return;
  std::span items((u64*)BYTES_OF(view), LEN(view) / 2);
  auto flip = [&] { for (u64& x : items) x ^= is_signed << 63; };
  flip(), sort_many(items.data(), items.size()), flip();
}
// Fills an Int32Array with the positions of as many strings, in their order.
static void text_order(P order, P list) {
  struct Item { u64 start; R text; u32 position; } few[32];
  u64 count = i64_min(LEN(order), LEN(list)), wide = 0;
  B is_tight = is_much(2 * count * sizeof(Item)) && (expect_memory(2 * count * sizeof(Item)), !has_memory_for(2 * count * sizeof(Item)));
  Item *items = count <= std::size(few) ? few : (Item*)alloc(count * sizeof(Item)), *end = items + count;
  for (u32 n = 0; n < count; n++) items[n] = { 0, UNTYPED(R, DATA(list) + 4ul * n), n }, wide |= IS_WIDE(R_P(items[n].text));
  for (Item& item : std::span(items, end))
    if (P s = R_P(item.text); wide) for (u64 n = 0; n < 4; n++) item.start = item.start << 16 | (n < LEN(s) ? str_code(s, n) : 0);
    else item.start = __builtin_bswap64(UNTYPED(u64, CHARS(s))) & (LEN(s) < 8 ? ~(~0ul >> 8 * LEN(s)) : ~0ul);
  auto is_before = [](const Item& a, const Item& b) { return a.start != b.start ? a.start < b.start : (str_compare(R_P(a.text), R_P(b.text)) ?: (i64)a.position - b.position) < 0; };
  B by_digits = count >= 256 && !is_tight && !lacks_pages_for(count * sizeof(Item));
  if (by_digits) radix_sort(items, count, [](const Item& item) { return item.start; });
  for (Item *from = items, *to; from < end; from = to) {
    to = !by_digits ? end : std::find_if(from, end, [=](const Item& item) { return item.start != from->start; });
    if (!std::is_sorted(from, to, is_before)) std::sort(from, to, is_before);
  }
  for (u64 n = 0; n < count; n++) UNTYPED(u32, BYTES_OF(order) + 4 * n) = items[n].position;
  if (items != few) dealloc((P)items);
}
constexpr u64 FORM_OF_VALUES = 6;
// Sorts a list as a comparator that only subtracts would, unless it has NaN or anything but numbers. The forms are as in emit.ts.
static B sort_by_difference(P list, i64 direction, u64 form) {
  enum { BYTES, WORDS, OPTIONAL_WORDS, INTEGERS, OPTIONAL_INTEGERS, DOUBLES };
  u64 count = LEN(list);
  auto sort = [&]<typename T>(T* items, auto to_key, auto from_key) {
    T flipped = direction < 0 ? ~(T)0 : 0;
    for (T& x : std::span(items, count)) x = to_key(x) ^ flipped;
    sort_many(items, count, 8 << 20);
    for (T& x : std::span(items, count)) x = from_key((T)(x ^ flipped));
    return true;
  };
  auto sort_integers = [&]<typename T>(T* items) {
    auto flip = [](T x) -> T { return x ^ (T)1 << (8 * sizeof(T) - 1); };
    // The lowest few stand for other values.
    return !(form % 2 == 0 && std::any_of(items, items + count, [&](T x) { return flip(x) < 8; })) && sort(items, flip, flip);
  };
  if (form == BYTES) return sort((u8*)DATA(list), std::identity(), std::identity());
  if (form < DOUBLES) return form < INTEGERS ? sort_integers((u32*)DATA(list)) : sort_integers((u64*)DATA(list));
  std::span items((u64*)DATA(list), count);
  u64 bias = form == FORM_OF_VALUES ? f64_V(0) : 0, sign = 1ul << 63, zeros = 0, signs = 0;
  for (u64 x : items) {
    if (x < bias || std::isnan(from_bits(x - bias))) return false;
    zeros += !((x - bias) << 1), signs |= x - bias == sign;
  }
  // The two zeros tie, so they keep their order.
  P is_negative = signs ? alloc(zeros) : 0, at = is_negative;
  if (signs) for (u64 x : items) if (!((x - bias) << 1)) *at++ = x != bias;
  sort(items.data(), [=](u64 x) { return (x -= bias) & sign ? -x : x | sign; }, [=](u64 x) { return (x & sign ? x ^ sign : -x) + bias; });
  if (!signs) return true;
  for (at = is_negative; u64& x : items) if (x == bias) x += *at++ * sign;
  return dealloc(is_negative), true;
}

// Searching, in steps of 1 or -1

template<typename T> INLINE i64 find_element(const T* items, i64 length, i64 at, i64 step, auto matches) {
  constexpr i64 block = 128 / sizeof(T);
  if (at < 0 || at >= length) return -1;
  for (; step > 0 ? at + block <= length : at >= block; at += step * block) {
    std::conditional_t<sizeof(T) == 8, u64, u32> hits = 0;
    for (const T& item : std::span(items + (step > 0 ? at : at + 1 - block), block)) hits += matches(item);
    if (hits) break;
  }
  for (; at >= 0 && at < length; at += step) if (matches(items[at])) return at;
  return -1;
}
// This finds NaN too.
static i64 typed_find(P view, u64 format, f64 x, i64 from, i64 step) {
  return with_elements(view, format, [=]<typename T>(T* items) -> i64 {
    if (x != x) return find_element(items, LEN(view), from, step, [](T item) { return item != item; });
    T wanted = std::is_floating_point_v<T> ? (T)x : (T)(fabs(x) < 0x1p32 ? (i64)x : 0);
    if (wanted != x || (u64)from >= LEN(view)) return -1;
    if (sizeof(T) > 1) return find_element(items, LEN(view), from, step, [=](T item) { return item == wanted; });
    return step > 0 ? find_byte((u8*)items, from, LEN(view), wanted, false) : find_byte((u8*)items, 0, from + 1, wanted, true);
  });
}
// These three are for the same arrays as typed_sort_words.
static i64 typed_find_words(P view, u64 low, u64 high, i64 from, i64 step) {
  u64 wanted = high << 32 | (u32)low;
  return TAG(view) != I32_TAG ? -1 : find_element((u64*)BYTES_OF(view), LEN(view) / 2, from, step, [=](u64 item) { return item == wanted; });
}
static void typed_reverse_words(P view) {
  if (TAG(view) == I32_TAG) std::ranges::reverse(std::span((u64*)BYTES_OF(view), LEN(view) / 2));
}
static P typed_join_words(P view, u64 is_signed) {
  if (TAG(view) != I32_TAG || LEN(view) < 2) return EMPTY;
  WTF::Vector<u8, 256> text;
  for (u64 x : std::span((u64*)BYTES_OF(view), LEN(view) / 2)) {
    char digits[21], *end = (is_signed ? std::to_chars(digits, digits + 20, (i64)x) : std::to_chars(digits, digits + 20, x)).ptr;
    *end++ = ',';
    text.append(std::span((const u8*)digits, end - digits));
  }
  return str_decode(text.span().data(), text.size() - 1);
}
// For a value that equals nothing with other bits.
static i64 dyn_find(P list, V x, i64 from, i64 step) {
  typedef V Pair __attribute__((vector_size(sizeof(Chunk))));
  auto hits = [&](i64 n) __attribute__((always_inline)) { return (Chunk)((Pair)CHUNK(DATA(list) + 8 * (from + n)) == x); };
  if (step > 0 && from >= 0) {
    while (from + 8 <= LEN(list) && !hits_of(hits(0) | hits(2) | hits(4) | hits(6))) from += 8;
    while (from < LEN(list) && ELEMENT(list, from) != x) from++;
    return from < LEN(list) ? from : -1;
  }
  return find_element((V*)DATA(list), LEN(list), from, step, [=](V item) { return item == x; });
}

// Copying

static void store_numbers(P view, u64 format, u64 at, const f64* numbers, u64 count, B are_small) {
  with_elements(view, format, [=]<typename T>(T* items) {
    if constexpr (std::is_floating_point_v<T>) std::copy(numbers, numbers + count, items + at);
    else if (format == CLAMPED_FORMAT) std::transform(numbers, numbers + count, items + at, clamp_byte);
    else if (are_small) std::transform(numbers, numbers + count, items + at, [](f64 x) { return (i32)x; });
    else std::transform(numbers, numbers + count, items + at, [](f64 x) { return LIKELY(fabs(x) < 0x1p62) ? f64_i64(x) : wrap_int32(x); });
  });
}
static void typed_convert(P to, u64 format, u64 at, P from, u64 given) {
  if (at >= LEN(to)) return;
  u64 count = i64_min(LEN(from), LEN(to) - at), size = format_size(format);
  if (format == given || (size == format_size(given) && format < FIRST_FLOAT && given < FIRST_FLOAT && (format != CLAMPED_FORMAT || given))) return typed_move(to, at, from, 0, count, size);
  f64 few[256];
  B overlaps = BYTES_OF(to) + at * size < BYTES_OF(from) + count * format_size(given) && BYTES_OF(from) < BYTES_OF(to) + (at + count) * size;
  Typed source { {}, count, BYTES_OF(from) };
  if (u64 bytes = count * format_size(given); overlaps) source.bytes = (P)memcpy(alloc_spare(bytes), source.bytes, bytes);
  for (u64 done = 0, room; done < count; done += room) {
    room = i64_min(std::size(few), count - done);
    with_elements((P)&source, given, [&](auto* items) { std::copy(items + done, items + done + room, few); });
    store_numbers(to, format, at + done, few, room, given + I8_TAG <= I32_TAG);
  }
  if (overlaps) dealloc_bytes(source.bytes);
}
static void typed_reverse(P view, u64 size) { with_bits(view, size, [=](auto* items) { std::reverse(items, items + LEN(view)); }); }
static P str_of_units(P view) {
  std::span units((u16*)BYTES_OF(view), LEN(view));
  if (units.size() < 2) return units.size() ? str_unit(units[0]) : EMPTY;
  u16 all = 0;
  for (u16 unit : units) all |= unit;
  P s = str_new(units.size(), all > 255);
  all > 255 ? (void)std::ranges::copy(units, (u16*)DATA(s)) : (void)std::ranges::copy(units, (u8*)DATA(s));
  return s;
}

// Dynamic arrays, which have to be regular

// It has room for the slot of its buffer.
static P dyn_view_like(P model, u64 count) {
  P view = new_cell(40, true);
  *(Typed*)view = Typed { { (i32)TAG(model) }, 0, view + 32 };
  set_body(view + 16, REALM->empty_shape, body_of(model)->proto, P_R(view + 32), 1 << 1);
  if (count) array_zeroed(view, count, format_size(format_of(view)));
  return view;
}
// Returns how many there were in front of the first element that is no number.
static i64 dyn_copy_numbers(P view, u64 at, P list) {
  f64 numbers[256];
  u64 done = 0, count = at < LEN(view) ? i64_min(LEN(list), LEN(view) - at) : 0;
  for (u64 n = std::size(numbers); n == std::size(numbers); done += n) {
    for (n = 0; n < std::size(numbers) && done + n < count && V_is_number(ELEMENT(list, done + n)); n++) numbers[n] = V_f64(ELEMENT(list, done + n));
    store_numbers(view, format_of(view), at + done, numbers, n, false);
  }
  return done;
}
static void dyn_append(P out, P list, u64 from, i64 to, B keeps_holes) {
  if (from >= LEN(list) || (i64)from >= to) return;
  u64 count = i64_min(to, LEN(list)) - from;
  array_reserve(out, LEN(out) + count, 8);
  V *end = (V*)DATA(out) + LEN(out), *items = is_list(list) ? (V*)DATA(list) + from : nullptr;
  if (!is_list(list)) with_elements(list, format_of(list), [=](auto* numbers) { for (u64 n = 0; n < count; n++) end[n] = f64_V(purify(numbers[from + n])); });
  else for (u64 n = 0; n < count; n++) end[n] = V_is_number(items[n]) ? items[n] : items[n] == HOLE && !keeps_holes ? 0 : items[n];
  LEN(out) += count, note_stores(end, 8 * count);
}
static void dyn_reverse(P list) { std::ranges::reverse(std::span((V*)DATA(list), LEN(list))), note_stores(DATA(list), 8ul * LEN(list)); }
static void dyn_fill(P list, V value, u64 from, i64 to) {
  P data = DATA(list);
  for (u64 end = std::clamp<i64>(to, 0, LEN(list)); from < end; from++) replace_at(data + 8 * from, value);
}
static void dyn_move(P list, u64 to, u64 from, i64 count) {
  if (to >= LEN(list) || from >= LEN(list) || count <= 0) return;
  count = i64_min(count, LEN(list) - i64_max(to, from));
  note_stores(memmove(DATA(list) + 8 * to, DATA(list) + 8 * from, 8 * count), 8 * count);
}
