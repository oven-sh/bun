// clang-format off
// Calls from code in parts to the functions in natives/.

static V new_bytes(u32 tag, R prototype, u64 count) {
  P bytes = part_alloc(32);
  *(Sequence*)bytes = Sequence { { tag }, 0, P_R(bytes + 32), 0 };
  set_body(bytes + 16, REALM->empty_shape, prototype, 0, 0);
  return array_zeroed(bytes, count, 1), P_V(bytes);
}
INLINE B is_bytes(V v) { return V_is_ref(v) && (SHORT_TAG(v) == U8_TAG || SHORT_TAG(v) == BUFFER_TAG); }
// These two make a Uint8Array, or give undefined.
static V part_copy_of_bytes(V bytes, V start, V end) {
  if (!is_bytes(bytes) || !V_is_number(start) || !V_is_number(end)) return 0;
  i64 to = clamped(end, LEN(bytes), 0), from = clamped(start, to, 0);
  V copy = new_bytes(U8_TAG, parts.bytes_prototype, to - from);
  return memcpy(DATA(copy), DATA(bytes) + from, to - from), keep(bytes), copy;
}
static V part_join_bytes(V list) {
  if (!is_plain_list(list)) return 0;
  u64 size = 0;
  for (u32 n = 0; n < LEN(list); n++) size += is_bytes(ELEMENT(list, n)) ? LEN(ELEMENT(list, n)) ?: MAX_LENGTH : MAX_LENGTH;
  if (size >= MAX_LENGTH / 2 || !has_room(size)) return 0;
  V whole = new_bytes(U8_TAG, parts.bytes_prototype, size);
  for (u64 n = 0, at = 0; n < LEN(list); at += LEN(ELEMENT(list, n)), n++) memcpy(DATA(whole) + at, DATA(ELEMENT(list, n)), LEN(ELEMENT(list, n)));
  return whole;
}
// The system takes back the pages of that range, so what they have had is lost.
static V part_discard_bytes(V bytes, V start, V end) {
  if (!is_bytes(bytes) || !V_is_number(start) || !V_is_number(end) || (u64)DATA(bytes) < std::max<u64>(HEAP, first_own_page * PAGE)) return 0;
  return advise((u64)DATA(bytes) + clamped(start, LEN(bytes), 0), (u64)DATA(bytes) + clamped(end, LEN(bytes), 0), MADV_DONTNEED), 0;
}
// Fills the bytes with the UTF-8 of a well-formed text from "start" on, and leaves a rope as it is. Returns where it has got to in both.
static V part_encode_piece(V text, V start, V bytes) {
  if (!is_text(text) || !V_is_number(start) || !is_bytes(bytes)) return 0;
  u64 at = clamped(start, LEN(text), 0), passed = 0, size = 0;
  auto room = [&] { return LEN(bytes) - size; };
  auto take = [&](P s, u64 from = 0) {
    for (u64 to; from < LEN(s) && room() >= 6; at += to - from, from = to) {
      to = std::min<u64>(LEN(s), from + room() / 3), to -= is_pair(s, to - 1);
      size += IS_WIDE(s) ? simdutf::convert_utf16_to_utf8((char16_t*)DATA(s) + from, to - from, DATA(bytes) + size) : simdutf::convert_latin1_to_utf8(DATA(s) + from, to - from, DATA(bytes) + size);
    }
    return room() >= 6;
  };
  stays_rope(text), every_piece(V_P(text), LEN(text), [&](P piece) {
    if (at == passed && is_rope(piece) && is_compressed(piece) && !has_reading_credit(piece)) flatten(piece);
    // The room runs out before the end of that range, which might split a pair.
    if (u64 from = at - passed; from < LEN(piece)) is_rope(piece) ? write_draft(piece, from, from + room(), take) : (void)take(piece, from);
    return passed += LEN(piece), room() >= 6;
  });
  V both = new_list(4);
  return part_push(both, i64_V(at)), part_push(both, i64_V(size)), both;
}
// It uses up the bytes.
static V value_of(const Natives::Value& value) {
  if (auto* x = std::get_if<double>(&value.held)) return f64_V(purify(*x));
  if (auto* x = std::get_if<bool>(&value.held)) return boolean(*x);
  if (auto* x = std::get_if<String>(&value.held)) return P_V(str_of(*x));
  if (auto x = value.bytes()) {
    V bytes = new_bytes(BUFFER_TAG, parts.buffer_prototype, x->size());
    // A huge result would be in memory twice. But if one follows another, the allocator needs those pages again.
    NO_ROOT MonotonicTime last_huge;
    B drops = x->size() >= 64 * MB && !is_prebuilding && std::exchange(last_huge, MonotonicTime::now()) + Seconds(x->size() / 250e6) < MonotonicTime::now();
    for (u64 at = 0, step = 8 * MB; at < x->size(); at += step) {
      const u8* from = x->data() + at;
      if (memcpy(DATA(bytes) + at, from, std::min(step, x->size() - at)); drops && at + step <= x->size()) advise((u64)from, (u64)from + step, MADV_DONTNEED);
    }
    return bytes;
  }
  auto* items = std::get_if<Natives::List>(&value.held);
  if (!items) return 0;
  V list = new_list(items->size() ?: 4);
  for (auto& item : *items) part_push(list, std::holds_alternative<double>(item.held) ? f64_V(purify(*std::get_if<double>(&item.held))) : value_of(item));
  return list;
}
INLINE std::span<u8> bytes_in(V x) { return { (u8*)DATA(x), (u64)LEN(x) * "\1\1\1\2\2\4\4\4\10\1"[SHORT_TAG(x) - I8_TAG] }; }
// Those that give the same in every process, and keep nothing.
static WTF::Vector<u32>* pure_natives;
static V call_native(V number, u64 count, P values) {
  if (UNLIKELY(is_prebuilding) && !pure_natives->contains(number)) leave_step("native", number);
  alignas(Natives::Argument) char room[Natives::maxArguments * sizeof(Natives::Argument)];
  auto* given = (Natives::Argument*)room;
  RELEASE_ASSERT(count <= Natives::maxArguments);
  for (u32 n = 0; n < count; n++) {
    V x = UNTYPED(V, values + 8 * n);
    std::construct_at(given + n);
    if (is_text(x)) given[n].text = view_of(V_P(x));
    else if (is_tagged(x, I8_TAG, BUFFER_TAG)) given[n].bytes = bytes_in(x);
    // Bytes that have no room in this heap are the engine's, and a native would see none.
    else if (UNLIKELY(is_tagged(x, HOST_TAG, HOST_TAG))) return std::destroy_n(given, n + 1), too_long();
    else given[n].number = V_is_number(x) ? V_f64(x) : x == boolean(true);
  }
  V result = value_of(Natives::call(number, { given, count }));
  return std::destroy_n(given, count), result;
}
OUTLINE V apply_native(V number, V list) { return call_native(number, LEN(list), DATA(list)); }
ONLY_COUNTED(native, V number, V list) { return apply_native(number, list); }
ONLY_COUNTED(native_with, V number, V count, V values) {
  V result = call_native(number, count, V_P(values));
  return wipe(count, values), result;
}
// The function that the innermost native may call, and the frame that has called the native.
// There is none while that function runs, since the compiler takes a plain call of a native not to run any code.
static struct Callback* callback_of_native;
static double call_from_native(std::span<const Natives::Value>);
INLINE void allow_callback(Callback* callback) { callback_of_native = callback, Natives::callback = callback ? call_from_native : nullptr; }
struct Callback {
  V f;
  u64 frame;
  // It may be called again once it has thrown. The first error is kept meanwhile.
  B goes_on, has_failed = false;
  V error = 0;
  ALWAYS_INLINE Callback(V f, B goes_on = false) : f(f), frame((u64)__builtin_frame_address(0)), goes_on(goes_on) { allow_callback(this); }
  ~Callback() { allow_callback(nullptr); }
};
static double call_from_native(std::span<const Natives::Value> values) {
  Callback* own = callback_of_native;
  if (!is_callable(own->f) || *throwing) return NAN;
  V args[Natives::maxArguments];
  RELEASE_ASSERT(values.size() <= Natives::maxArguments);
  // The frames in between may be those of a library that does not link them.
  auto* link = (volatile u64*)__builtin_frame_address(0);
  u64 caller = *link;
  *link = own->frame;
  for (u32 n = 0; n < values.size(); n++) args[n] = value_of(values[n]);
  allow_callback(nullptr);
  V result = call_on(own->f, 0, values.size(), args, 0);
  allow_callback(own);
  *link = caller;
  if (wipe(values.size(), (V)args); !*throwing) return V_is_number(result) ? V_f64(result) : result == boolean(true);
  if (!own->goes_on) return NAN;
  if (V error = part_catch(); !std::exchange(own->has_failed, true)) own->error = error;
  return NAN;
}
ONLY_COUNTED(calling_back, V f, V number, V list) {
  RELEASE_ASSERT(is_callable(f) && V_is_number(number) && is_plain_list(list));
  if (UNLIKELY(is_prebuilding)) leave_step("native", (u64)V_f64(number));
  Callback own(f, true);
  V result = apply_native((u64)V_f64(number), list);
  return own.has_failed ? throw_counted(own.error) : result;
}
// The same without a list, for a native that stops at the first error. It need not have a function.
ONLY_COUNTED(calling_from_sql, V f, V number, V a, V b, V c) {
  Callback scope(f);
  V values[] = { a, b, c };
  return call_native(V_i64(number), 3, (P)values);
}
// Memory outside the heap brings the next collection closer too. Returns how many there have been.
static V part_count_native(V bytes) {
  until_collection -= std::clamp<i64>(V_i64(bytes), 0, allowance + 2 * MB);
  if (until_collection < -(i64)MB) collect(AMID_OBJECT);
  return i64_V(collections);
}
