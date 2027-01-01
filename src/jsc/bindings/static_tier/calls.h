// clang-format off
// Calls from code in parts to the functions in natives/.

// The caller fills all of them.
static V new_bytes(u32 tag, R prototype, u64 count) {
  P bytes = part_alloc(32);
  *(Typed*)bytes = Typed { { tag }, 0, bytes + 32 };
  set_body(bytes + 16, REALM->empty_shape, prototype, 0, 0);
  return array_typed(bytes, count, 1, false), P_V(bytes);
}
INLINE B is_bytes(V v) { return V_is_ref(v) && (SHORT_TAG(v) == U8_TAG || SHORT_TAG(v) == BUFFER_TAG); }
static V copy_of_range(u32 tag, R prototype, V bytes, V start, V end) {
  if (!is_bytes(bytes) || !V_is_number(start) || !V_is_number(end)) return 0;
  i64 to = clamped(end, LEN(bytes), 0), from = clamped(start, to, 0);
  if (!has_room_for_bytes(to - from)) return 0;
  V copy = new_bytes(tag, prototype, to - from);
  return memcpy(BYTES_OF(copy), BYTES_OF(bytes) + from, to - from), keep(bytes), copy;
}
static V part_copy_as_buffer(V bytes, V start, V end) { return copy_of_range(BUFFER_TAG, parts.buffer_prototype, bytes, start, end); }
// These two make a Uint8Array, or give undefined.
static V part_copy_of_bytes(V bytes, V start, V end) { return copy_of_range(U8_TAG, parts.bytes_prototype, bytes, start, end); }
// Bytes, or the UTF-8 of a short text.
INLINE P bytes_of_chunk(V v) { return is_bytes(v) ? V_P(v) : is_text(v) && LEN(v) <= 1 << 14 ? (collect_between_items(), str_utf8(V_P(v))) : nullptr; }
static V part_join_bytes(V list) {
  if (!is_plain_list(list)) return 0;
  u64 size = 0;
  for (u32 n = 0; n < LEN(list); n++) {
    P piece = bytes_of_chunk(ELEMENT(list, n));
    if (!piece || !LEN(piece) || (size += LEN(piece)) >= MAX_LENGTH / 2 || !has_room_for_bytes(size)) return 0;
  }
  V whole = new_bytes(U8_TAG, parts.bytes_prototype, size);
  for (u64 n = 0, at = 0; n < LEN(list); n++) {
    P piece = bytes_of_chunk(ELEMENT(list, n));
    memcpy(BYTES_OF(whole) + at, start_of_bytes(piece), LEN(piece)), at += LEN(piece);
  }
  return whole;
}
// The system takes back the pages of that range, so what they have had is lost.
static V part_discard_bytes(V bytes, V start, V end) {
  if (!is_bytes(bytes) || !V_is_number(start) || !V_is_number(end) || (u64)BYTES_OF(bytes) < std::max<u64>(HEAP, first_own_page * PAGE)) return 0;
  u64 page = getpagesize(), from = ((u64)BYTES_OF(bytes) + clamped(start, LEN(bytes), 0) + page - 1) & -page, to = ((u64)BYTES_OF(bytes) + clamped(end, LEN(bytes), 0)) & -page;
  return from < to && madvise(open_bales((P)from, to - from), to - from, MADV_DONTNEED), 0;
}
// The arguments of the natives that may call back and have not returned.
static struct Lending { Natives::Arguments given; Lending* outer; }* lending;
static B some_native_may_have(Natives::Bytes all) {
  for (Lending* to = lending; to; to = to->outer) if (Natives::has(to->given, all)) return true;
  return Natives::Loop::someJobMayHave(all);
}
// From a long array that the library is done with. One that has had a view does not own them.
static B may_take_bytes(V bytes) {
  if (!is_bytes(bytes) || LEN(bytes) <= MAX_SMALL || !owns_bytes(V_P(bytes)) || is_prebuilding) return false;
  // A program that observes a prototype may have got the array, and given it to a native.
  return !some_native_may_have({ (u8*)BYTES_OF(bytes), +LEN(bytes) });
}
// What long buffers have had before a transfer(0). Their views keep that allocated. See "sweep_spent_bytes".
struct SpentBytes { P start; u64 size; SpentBytes* next; B is_given_back = false; };
// The second has old ones that have been given back, which only a full collection frees.
NO_ROOT SpentBytes* spent_bytes[2];
// Takes the storage of a buffer that has just been detached, and the size that it has had.
static void dyn_spend_bytes(P bytes, u64 size) {
  if (TAG(bytes) != BYTES_TAG || !owns_bytes(bytes) || is_prebuilding || (the_bridge && BRIDGE.shared.contains(bytes))) return;
  if ((u64)BYTES_OF(bytes) < std::max<u64>(HEAP, first_own_page * PAGE)) return;
  // This may collect.
  auto* entry = new SpentBytes;
  *entry = { BYTES_OF(bytes), size, spent_bytes[0] }, spent_bytes[0] = entry;
}
// Empties it, so that its pages need not wait for a collection.
static V part_free_bytes(V bytes) {
  if (!may_take_bytes(bytes)) return 0;
  P data = BYTES_OF(bytes);
  return set_bytes(V_P(bytes), 0, V_P(bytes) + 32, 0), dealloc_bytes(data), 0;
}
// Fills the bytes with the UTF-8 of a well-formed text from "start" on, and leaves a rope as it is. Returns where it has got to in both.
static V part_encode_piece(V text, V start, V bytes) {
  if (!is_text(text) || !V_is_number(start) || !is_bytes(bytes)) return 0;
  u64 at = clamped(start, LEN(text), 0), passed = 0, size = 0;
  auto room = [&] { return LEN(bytes) - size; };
  auto take = [&](P s, u64 from = 0) {
    for (u64 to; from < LEN(s) && room() >= 6; at += to - from, from = to) {
      to = std::min<u64>(LEN(s), from + room() / 3), to -= is_pair(s, to - 1);
      size += IS_WIDE(s) ? simdutf::convert_utf16_to_utf8((char16_t*)DATA(s) + from, to - from, BYTES_OF(bytes) + size) : simdutf::convert_latin1_to_utf8(DATA(s) + from, to - from, BYTES_OF(bytes) + size);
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
// As opposed to those that a native only lends.
INLINE B has_own_bytes(const Natives::Value& value) {
  auto* block = std::get_if<Natives::Block>(&value.held);
  return !block || block->start.use_count() == 1;
}
static V buffer_with(std::span<const u8> given, B is_plain, B is_spent) {
  V bytes = is_plain ? new_bytes(U8_TAG, parts.bytes_prototype, given.size()) : new_bytes(BUFFER_TAG, parts.buffer_prototype, given.size());
  return is_spent ? hand_over(BYTES_OF(bytes), (P)given.data(), given.size()) : copy_bytes(BYTES_OF(bytes), (P)given.data(), given.size()), bytes;
}
// What "readInput" has read without being given room, as a Buffer or a Uint8Array.
static V part_take_input(V wants_buffer) {
  V bytes = buffer_with(Natives::Input::untaken(), wants_buffer != boolean(true), true);
  return Natives::Input::dropUntaken(), bytes;
}
// The names and values of a request, from a line for each. They are copies, since a slice would keep all of the text.
static V part_fields_of_lines(V text) {
  if (!is_text(text) || IS_WIDE(text)) return 0;
  std::string_view rest(CHARS(text), LEN(text));
  u64 count = 0;
  for (size_t at = 0; (at = rest.find('\n', at)) != rest.npos; at++) count++;
  V list = new_list(count);
  for (size_t size; (size = rest.find('\n')) != rest.npos; rest.remove_prefix(size + 1))
    part_push(list, P_V(str_of(std::span((const Latin1Character*)rest.data(), size))));
  return keep(text), list;
}
// The headers of a request, from its names and values. Undefined if one of them is unusual, comes twice or becomes an array.
static V part_object_of_fields(V list) {
  if (!is_plain_list(list)) return 0;
  V o = new_object(REALM->empty_shape, i64_min(LEN(list) / 2, 96), with(), object_prototype);
  for (u32 n = 0; n + 1 < LEN(list); n += 2) {
    V name = ELEMENT(list, n), value = element_or_undefined(list, n + 1);
    if (!is_text(name) || IS_WIDE(name) || LEN(name) > 256 || !has_room(LEN(name))) return 0;
    Key key = key_of(part_lower_case(0, name, 0, 0, 0, 0));
    if (key & 1 || has_key(o, key) || has_key(object_prototype, key) || view_of(R_P(key)) == "set-cookie"_s) return 0;
    add_property(BODY(o), key, value, 0);
  }
  return o;
}
OUTLINE V list_of_items(std::span<const u64> words) {
  V list = new_list(std::min<u64>(words.size() / 2, 64));
  for (const u64 *item = words.data(), *end = item + words.size(); item < end;) {
    u64 kind = item[0], size = item[1];
    V value = f64_V(purify(std::bit_cast<f64>(size)));
    if (kind == Natives::Items::Latin1) value = P_V(str_of(std::span((const Latin1Character*)(item + 2), size)));
    else if (kind == Natives::Items::Bytes) value = new_bytes(BUFFER_TAG, parts.buffer_prototype, size), memcpy(BYTES_OF(value), item + 2, size);
    else if (kind == Natives::Items::Group) {
      RELEASE_ASSERT(size <= LEN(list));
      for (value = new_list(size); size; size--) part_push(value, ELEMENT(list, LEN(list) - size));
      LEN(list) -= LEN(value);
    } else size = 0;
    part_push(list, value), item += Natives::Items::wordsFor(size);
  }
  return list;
}
OUTLINE V value_of_room(const Natives::Block& room) {
  if (room.kind != Natives::Block::Room) return P_V(take_room(room));
  V bytes = buffer_with((P)room.start.get(), room.size);
  return take_room(room), bytes;
}
// It uses up the bytes, and a huge text that would not fit twice.
static V value_of(const Natives::Value& value) {
  if (auto* x = std::get_if<double>(&value.held)) return f64_V(purify(*x));
  if (auto* x = std::get_if<bool>(&value.held)) return boolean(*x);
  if (auto* x = std::get_if<String>(&value.held)) return P_V(str_of_result(*x));
  if (auto* x = room_in(value)) return value_of_room(*x);
  if (auto x = value.bytes()) return buffer_with(*x, false, has_own_bytes(value));
  if (auto* x = std::get_if<Natives::Items>(&value.held)) return list_of_items(x->words.span());
  auto* items = std::get_if<Natives::List>(&value.held);
  if (!items) return 0;
  V list = new_list(items->size() ?: 4);
  for (auto& item : *items) part_push(list, std::holds_alternative<double>(item.held) ? f64_V(purify(*std::get_if<double>(&item.held))) : value_of(item));
  return list;
}
INLINE V value_or_number(const Natives::Value& value) { return std::holds_alternative<double>(value.held) ? f64_V(purify(*std::get_if<double>(&value.held))) : value_of(value); }
INLINE V take_value(Natives::Value& value) { return std::holds_alternative<String>(value.held) ? P_V(take_text(*std::get_if<String>(&value.held))) : value_or_number(value); }
static B exceeds_lengths(const Natives::Value& value) {
  if (auto* x = std::get_if<String>(&value.held)) return x->length() >= TOO_LONG;
  if (auto x = value.bytes()) return x->size() > MAX_BYTES;
  auto* items = std::get_if<Natives::List>(&value.held);
  return items && std::ranges::any_of(*items, exceeds_lengths);
}
INLINE std::span<u8> bytes_in(V x) { return { (u8*)BYTES_OF(x), (u64)LEN(x) * "\1\1\1\2\2\4\4\4\10\1"[SHORT_TAG(x) - I8_TAG] }; }
// Bun.hash of a string or a typed array. A seed that is a number must be an integer.
static V part_quick_hash(V kind, V input, V seed, V is_short) {
  Natives::Argument given;
  if (is_text(input)) given.text = view_of(V_P(input));
  else if (is_tagged(input, I8_TAG, BUFFER_TAG)) given.bytes = bytes_in(input);
  else return 0;
  u64 start = V_is_number(seed) ? f64_i64(V_f64(seed)) : is_tagged(seed, BIGINT_TAG, ZERO_TAG) ? big_word(R_P(UNTYPED(R, seed + 4)), 0) : 0;
  u64 hash = Natives::Utilities::quickHash(V_f64(kind), given, start);
  return is_true(is_short) ? i64_V(hash) : new_bigint(hash);
}
// Roughly what "value_of" takes. A small cell is rounded up.
static u64 room_for(const Natives::Value& value) {
  auto cell = [](u64 size) { return 32 + size + std::min(size, PAGE); };
  if (auto* x = std::get_if<String>(&value.held)) return x->length() < TOO_LONG ? cell(x->sizeInBytes()) : UPPER_END;
  if (auto x = value.bytes()) return cell(room_in(value) || (goes_outside(x->size()) && makes_room_outside(x->size())) ? 0 : x->size());
  auto* items = std::get_if<Natives::List>(&value.held);
  u64 size = items ? cell(8 * items->size()) : 0;
  if (items) for (auto& item : *items) size += room_for(item);
  return size;
}
// Hardly any list takes three quarters of the heap.
INLINE B may_lack_room(const Natives::Value& value) {
  if (std::holds_alternative<double>(value.held)) return false;
  auto* text = std::get_if<String>(&value.held);
  return text ? text->length() > 1 << 19 : 4 * page_top > 3 * FIRST_PAGE + last_heap_end() / PAGE;
}
// A large result is only refused where that leaves nothing half done, as it would on a connection. Returns whether to throw.
OUTLINE B refuses_result(u32 number, Natives::Value& value) {
  static constexpr std::string_view throwers[] = { "fileCall", "codecOneShot", "bytesCopy", "bytesFromBase64", "formPairs", "formParts", "textStrip", "textWrap", "textSlice", "variablesIn", "markdownToHTML", "escapedHTML" };
  u64 size = room_for(value);
  if (LIKELY(has_room(size))) return false;
  auto name = Natives::nameOf(number);
  if (auto* job = std::get_if<Natives::List>(&value.held); job && (name == "takeJob" || name == "takeFile")) return refuses_result(std::get<double>((*job)[2].held), (*job)[1]), false;
  // These may run as jobs, which cannot throw. A decoder has to be closed first.
  if (name == "fileJob" || name == "awaitJob" || name == "codecWhole" || name == "decoderStep") value = -ENOMEM;
  if (name == "subtleUse") value = String("OperationError:Out of memory"_s);
  if (name == "contentOfDataURL" || name == "typeInLowerCase") return !fits_if_needed(size);
  return std::ranges::find(throwers, name) != std::end(throwers);
}
// A view that is too long for static code is the engine's. Only natives that send bytes of any length, and keep none, are lent those.
RARE B lend_host_bytes(u32 number, V handle, Natives::Bytes& bytes) {
  static constexpr std::string_view senders[] = { "writeSome", "sendBetween", "tlsWrite", "backlogAdd" };
  auto* view = view_at(id_of_handle(handle));
  if (!view || view->isResizableOrGrowableShared() || view->byteLength() <= MAX_LENGTH || std::ranges::find(senders, Natives::nameOf(number)) == std::end(senders)) return false;
  // A callback could detach it.
  return !Natives::callback && (bytes = { (u8*)view->vector(), view->byteLength() }, true);
}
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
    if (V_is_number(x)) given[n].number = V_f64(x);
    else if (is_text(x)) given[n].text = view_of(V_P(x));
    else if (is_tagged(x, I8_TAG, BUFFER_TAG)) given[n].bytes = lend_bytes(bytes_in(x));
    else if (UNLIKELY(is_tagged(x, HOST_TAG, HOST_TAG)) && !lend_host_bytes(number, x, given[n].bytes)) return std::destroy_n(given, n + 1), too_long();
    else given[n].number = x == boolean(true);
  }
  // The way back would be too late for what the native makes. If the detour has been dropped, this may be any native.
  // "given" has to be on the stack, so that the characters of its views stay where they are.
  if (UNLIKELY(is_dike_due) || (STRESSING && may_need_dike(0) && is_place_provoked())) raises_dike(0);
  if (Natives::callback) lending->given = { given, count };
  // Most give a number, which needs no destructor.
  union Made {
    Natives::Value value;
    ~Made() { if (!std::holds_alternative<double>(value.held)) std::destroy_at(&value); }
  } made { (__builtin_unwind_init(), waiting_frame = (u64)currentStackPointer() << 32 | (u64)__builtin_frame_address(0), Natives::call(number, { given, count })) };
  waiting_frame = 0;
  if (UNLIKELY(may_lack_room(made.value)) && refuses_result(number, made.value)) return std::destroy_n(given, count), too_long();
  V result = !std::holds_alternative<double>(made.value.held) && UNLIKELY(exceeds_lengths(made.value)) ? too_long() : take_value(made.value);
  return std::destroy_n(given, count), result;
}
OUTLINE V apply_native(V number, V list) {
  volatile V root = list;
  V result = call_native(number, LEN(list), DATA(list));
  return keep(+root), result;
}
ONLY_COUNTED(native, V number, V list) { return apply_native(number, list); }
ONLY_COUNTED(native_with, V number, V count, V values) {
  V result = call_native(number, count, V_P(values));
  return wipe(count, values), result;
}
// The function that the innermost native may call, and the frame that has called the native.
// There is none while that function runs, since the compiler takes a plain call of a native not to run any code.
static struct Callback* callback_of_native;
static double call_from_native(std::span<const Natives::Value>, Natives::Arguments, bool may_refuse);
INLINE void allow_callback(Callback* callback) { callback_of_native = callback, Natives::callback = callback ? call_from_native : nullptr; }
struct Callback {
  V f;
  u64 frame;
  // It may be called again once it has thrown. The first error is kept meanwhile.
  B goes_on, has_failed = false;
  V error = 0;
  Lending lent { {}, lending };
  ALWAYS_INLINE Callback(V f, B goes_on = false) : f(f), frame((u64)__builtin_frame_address(0)), goes_on(goes_on) { allow_callback(this), lending = &lent; }
  ~Callback() { allow_callback(nullptr), lending = lent.outer; }
};
RARE B has_room_for_lent(const Natives::Argument& lent) { return lent.text.isNull() ? has_room_for_copy(lent.bytes.size(), false) : has_room_for_copy(lent.text.sizeInBytes(), true); }
static double call_from_native(std::span<const Natives::Value> values, Natives::Arguments lent, bool may_refuse) {
  Callback* own = callback_of_native;
  InHeap in_heap;
  if (!is_callable(own->f) || *throwing) return NAN;
  V args[Natives::maxArguments];
  u64 count = 0;
  RELEASE_ASSERT(values.size() + lent.size() <= Natives::maxArguments);
  // The frames in between may be those of a library that does not link them.
  auto* link = (volatile u64*)__builtin_frame_address(0);
  u64 caller = *link;
  *link = own->frame;
  // On ARM64, up to ten more words of this frame lie above its link.
  NativeFrames frames { (P)(link + (JSC::isARM64() ? 12 : 2)), (P)(in_heap.outer >> 32), native_frames };
  SetForScope innermost(native_frames, &frames);
  if (may_refuse && !std::ranges::all_of(lent, has_room_for_lent)) return *link = caller, Natives::noRoom;
  for (auto& value : values) args[count++] = value_or_number(value);
  for (auto& [number, text, bytes] : lent) args[count++] = !text.isNull() ? P_V(str_of(text)) : bytes.data() ? buffer_with(bytes, number != 0, false) : f64_V(purify(number));
  allow_callback(nullptr);
  P outer = std::exchange(frames_of_callers, (P)args);
#if CPU(ARM64)
  // This frame then has the callers' numbers, such as the timeout of the poll. Otherwise a collection would save them in its own.
  asm volatile(".irp n, 8, 9, 10, 11, 12, 13, 14, 15\n movi d\\n, 0\n .endr" ::: "d8", "d9", "d10", "d11", "d12", "d13", "d14", "d15");
#endif
  V result = call_on(own->f, 0, count, args, 0);
  allow_callback(own), frames_of_callers = outer;
  *link = caller;
  if (wipe(count, (V)args); !*throwing) return V_is_number(result) ? V_f64(result) : result == boolean(true);
  if (!own->goes_on) return NAN;
  if (V error = part_catch(); !std::exchange(own->has_failed, true)) own->error = error;
  return NAN;
}
ONLY_COUNTED(calling_back, V f, V number, V list) {
  RELEASE_ASSERT(is_callable(f) && V_is_number(number) && is_tagged(list, ARRAY_TAG, ARRAY_TAG));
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
