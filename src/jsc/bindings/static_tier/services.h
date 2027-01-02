// clang-format off
// Calls from the prelude to the functions in natives/, and to Bun's encoders. Arguments and results are copies.

struct NativeCall { Natives::Value given[Natives::maxArguments]; Natives::List results; };
INLINE NativeCall& native_state(void) {
  static NeverDestroyed<NativeCall> call;
  return call;
}
INLINE Natives::Value& native_argument(u64 n) { return native_state().given[n % Natives::maxArguments]; }
static void native_number(u64 n, f64 x) { native_argument(n) = x; }
static void native_text(u64 n, P s) { native_argument(n) = text_of(s); }
static void native_bytes(u64 n, P bytes) { native_argument(n) = Natives::Buffer(std::span((const u8*)BYTES_OF(bytes), LEN(bytes))); }
// Returns how many results there are. Undefined is none.
INLINE i64 native_call_with(u64 number, u64 count, auto lend) {
  Natives::Argument given[Natives::maxArguments];
  RELEASE_ASSERT(count <= std::size(given));
  for (u64 n = 0; n < count; n++) {
    auto* held = &native_argument(n).held;
    if (auto* x = std::get_if<double>(held)) given[n].number = *x;
    if (auto* x = std::get_if<String>(held)) given[n].text = *x;
    if (auto* x = std::get_if<Natives::Buffer>(held)) given[n].bytes = x->mutableSpan();
  }
  lend(given);
  Natives::Value result = Natives::call(number, { given, count });
  for (u64 n = 0; n < count; n++) native_argument(n) = {};
  auto& results = native_state().results;
  results.clear();
  if (auto* list = std::get_if<Natives::List>(&result.held)) results = std::move(*list);
  else if (result.held.index()) results.push_back(std::move(result));
  return std::min<u64>(results.size(), MAX_LENGTH);
}
// The arguments at two positions may be the program's own bytes.
static i64 native_call_on(u64 number, u64 count, u64 first, P input, u64 second, P output) {
  return native_call_with(number, count, [&](Natives::Argument* given) {
    if (first < count && second < count) given[first].bytes = { (u8*)BYTES_OF(input), LEN(input) }, given[second].bytes = { (u8*)BYTES_OF(output), LEN(output) };
  });
}
// Or one may be its own text.
static i64 native_call_on_text(u64 number, u64 count, u64 at, P s) {
  return native_call_with(number, count, [&](Natives::Argument* given) { given[at % Natives::maxArguments].text = view_of(s); });
}
static i64 native_call(u64 number, u64 count) { return native_call_on(number, count, -1, 0, -1, 0); }
template<typename T> INLINE T* native_result(u64 n) { return n < native_state().results.size() ? std::get_if<T>(&native_state().results[n].held) : nullptr; }
INLINE auto native_result_bytes(u64 n) { return n < native_state().results.size() ? native_state().results[n].bytes() : std::nullopt; }
// For bytes, their count.
static f64 native_take_number(u64 n) {
  if (auto* x = native_result<double>(n)) return purify(*x);
  if (auto* x = native_result<bool>(n)) return *x;
  return native_result_bytes(n) ? (f64)native_result_bytes(n)->size() : NAN;
}
static P native_take_text(u64 n) { return native_result<String>(n) ? take_text(*native_result<String>(n)) : 0; }
// The last argument of "hand_over" for a result. With hardly any memory left, what a burst of reads leaves behind in malloc matters as much as a huge one.
INLINE u64 bytes_of_burst(void) { return (UNLIKELY(has_little_memory) && std::abs(known_level.left) < 32 << 20) || STRESSING ? UINT64_MAX : 0; }
// Null if there may be no room to decode it. Then the bytes stay.
RARE P take_large_text(void) {
  // Under a limit on addresses, other threads may take that room while the bytes move, and then it would be too late to throw.
  // In parts, a Buffer has huge pages too, and invalid text would be copied once more.
  if (lean.is_on || HAS_PARTS) return 0;
  auto bytes = native_result_bytes(0);
  P s = bytes && has_own_bytes(native_state().results[0]) ? sys_blank_text(bytes->size()) : 0;
  if (!s) return 0;
  // Where huge pages are the default, its end would bring in up to 2 MB that it does not need.
  if (int error = errno; madvise((P)(((u64)DATA(s) + bytes->size()) & -HUGE_PAGE), HUGE_PAGE, MADV_NOHUGEPAGE)) errno = error;
  hand_over(DATA(s), (P)bytes->data(), bytes->size(), bytes_of_burst()), native_state().results[0] = {};
  return sys_filled_text(s, true);
}
// Of a file that a thread of the engine has read.
static P native_take_read_text(void) {
  if (UNLIKELY(native_result<bool>(2))) return take_large_text();
  auto* text = native_result<String>(0);
  return text && text->sizeInBytes() > MAX_SMALL && bytes_of_burst() ? str_of_spent(WTF::move(*text), bytes_of_burst()) : native_take_text(0);
}
// These take the first result, which may be a room. The text is null if it is bytes, or if there is no memory to decode it.
static B native_has_room(void) { return native_result<Natives::Block>(0) && native_result<Natives::Block>(0)->kind == Natives::Block::Room; }
static void native_take_room(P to) {
  RELEASE_ASSERT(native_has_room() && !LEN(to));
  auto& room = *native_result<Natives::Block>(0);
  bytes_free(to), set_bytes(to, room.size, take_room(room), OWNS_BYTES), native_state().results[0] = {};
}
static P native_take_content(void) {
  auto* room = native_result<Natives::Block>(0);
  if (!room || room->kind < Natives::Block::ASCII) return native_take_text(0);
  P s = room->kind == Natives::Block::ASCII ? take_room(*room) : sys_filled_text(take_room(*room), true);
  return native_state().results[0] = -1, s;
}
// For sys_status_field.
static void native_take_status(void) {
  struct statx s {};
  if (auto x = native_result_bytes(0); x && x->size() == sizeof s) memcpy(&s, x->data(), sizeof s);
  keep_status(s);
}
INLINE void take_result_bytes(u64 n, P to, u64 all, B is_file = false) {
  auto x = native_result_bytes(n);
  if (!x) return;
  if (LEN(to) >= x->size() && has_own_bytes(native_state().results[n]))
    UNLIKELY(is_file && x->size() > 3 * HUGE_PAGE) && !Natives::Files::mayBeFiltered() ? hand_over_file(BYTES_OF(to), (P)x->data(), x->size(), all) : hand_over(BYTES_OF(to), (P)x->data(), x->size(), all);
  else std::ranges::copy(x->first(std::min<u64>(x->size(), LEN(to))), BYTES_OF(to));
  native_state().results[n] = Natives::Buffer();
}
static void native_take_bytes(u64 n, P to) { take_result_bytes(n, to, 0); }
static void native_take_read_bytes(P to) { take_result_bytes(0, to, bytes_of_burst(), true); }

// As Buffer.prototype.write, with a BufferEncodingType.
static i64 bytes_encode(P bytes, u64 at, u64 most, P s, u64 encoding) {
  if (at >= LEN(bytes) || !(most = std::min(most, LEN(bytes) - at)) || !LEN(s)) return 0;
  u8* to = (u8*)BYTES_OF(bytes) + at;
  // ASCII is written as Latin-1.
  encoding -= encoding == 4;
  return flatten(s), IS_WIDE(s) ? Bun__encoding__writeUTF16((const char16_t*)DATA(s), LEN(s), to, most, encoding & 7) : Bun__encoding__writeLatin1((const Latin1Character*)DATA(s), LEN(s), to, most, encoding & 7);
}
// The same from the start, as decodeKeyString() does it.
static i64 bytes_encode_key(P bytes, P s, u64 encoding) {
  if (flatten(s); !IS_WIDE(s) || !LEN(s) || !LEN(bytes) || (encoding != 5 && encoding != 6)) return bytes_encode(bytes, 0, LEN(bytes), s, encoding);
  Natives::Buffer narrowed(LEN(s));
  std::copy_n((const u16*)DATA(s), LEN(s), narrowed.begin());
  i64 size = Bun__encoding__writeLatin1((const Latin1Character*)narrowed.begin(), narrowed.size(), (u8*)BYTES_OF(bytes), LEN(bytes), encoding);
  memset(narrowed.begin(), 0, narrowed.size());
  asm volatile("" : : "r"(narrowed.begin()) : "memory");
  return size;
}
static f64 num_fused(f64 a, f64 b, f64 c) { return purify(fma(a, b, c)); }
static f64 num_half(f64 x) { return purify(static_cast<f64>(Float16 { x })); }

// In milliseconds, at a time that is universal or local. NaN if the engine may take TZ for another zone than ICU does.
static f64 sys_zone_offset_anywhen(f64 time, B is_local) {
  static UCalendar* calendar = getenv("TZ") && isnan(sys_zone_offset(1e12)) ? nullptr : open_local_calendar();
  if (!calendar || !(fabs(time) < 9e15)) return NAN;
  auto offset_at = [](f64 time, B is_local) {
    UErrorCode error = U_ZERO_ERROR;
    i32 standard = 0, summer = 0;
    ucal_setMillis(calendar, time, &error);
    if (is_local) ucal_getTimeZoneOffsetFromLocal(calendar, UCAL_TZ_LOCAL_FORMER, UCAL_TZ_LOCAL_FORMER, &standard, &summer, &error);
    else standard = ucal_get(calendar, UCAL_ZONE_OFFSET, &error), summer = ucal_get(calendar, UCAL_DST_OFFSET, &error);
    return standard + summer;
  };
  if (is_local) return offset_at(fabs(time) > WTF::maxECMAScriptTime ? WTF::equivalentTime(time) : time, true);
  static const B is_universal = [] {
    WTF::Vector<char16_t, 32> zone;
    return U_SUCCESS(callBufferProducingFunction(ucal_getHostTimeZone, zone)) && JSC::toPrimaryIanaTimeZoneIdentifier(zone.span()) == "UTC"_s;
  }();
  if (is_universal) return 0;
  static struct { u64 key; i32 first, last; } recent[251];
  f64 day = floor(time / 864e5);
  u64 key = day + 2e8;
  auto& entry = recent[key % std::size(recent)];
  if (entry.key != key) entry = { key, offset_at(864e5 * day, false), offset_at(864e5 * (day + 1) - 1, false) };
  return entry.first == entry.last ? entry.first : offset_at(time, false);
}

// What needs no request. The first two leave the value as a message to the program, if they return true.

static B put_quietly(JSValue x) {
  auto* text = x && x.isString() ? JSC::asString(x)->tryGetValueImpl() : nullptr;
  if (!x || (text ? !str_fits(text->length(), !text->is8Bit()) : x.isCell() && !x.isObject())) return false;
  // Noting that an error crosses allocates, and so does looking for a built-in.
  if (JSObject* o = x.getObject(); o && (o->isErrorInstance() || may_be_unnamed(o))) return false;
  start_message();
  return text ? (put(Tag::String), BRIDGE.incoming.append(Bridge::Item { 0, str_of_kept(*const_cast<StringImpl*>(text)) })) : put_value(x), true;
}
#define EACH_VIEW X(Int8, i8) X(Uint8, u8) X(Int16, i16) X(Uint16, u16) X(Int32, i32) X(Uint32, u32) X(Float32, f32) X(Float64, f64)
static B host_read_element(u64 id, u64 n) {
  JSObject* o = BRIDGE.hosts[id].get();
  if (o && (JSC::isJSArray(o) || o->type() == JSC::FinalObjectType)) return n < MAX_LENGTH && o->canGetIndexQuickly(n) && put_quietly(o->getIndexQuickly(n));
  auto* view = view_at(id);
  switch (view && n < view->length() ? view->type() : JSC::ObjectType) {
#define X(name, type) case JSC::name##ArrayType: return put_quietly(JSC::jsNumber(purify(((type*)view->vector())[n])));
  EACH_VIEW
#undef X
  default: return false;
  }
}
// False unless it is a view of numbers that has some.
static B dyn_append_view(P out, P handle) {
  auto* view = view_at(id_of_handle(P_V(handle)));
  u64 count = view ? view->length() : 0;
  switch (count && count + LEN(out) < MAX_LENGTH / 2 ? view->type() : JSC::ObjectType) {
#define X(name, type) case JSC::name##ArrayType: array_reserve(out, LEN(out) + count, 8); for (type x : std::span((type*)view->vector(), count)) ELEMENT(out, LEN(out)++) = f64_V(purify(x)); return true;
  EACH_VIEW
#undef X
  default: return false;
  }
}
INLINE JSValue known_member(JSObject* o, Bridge::Member& member, P key) {
  if (member.kind >= Bridge::Member::GETTER || !(o = member.holder_for(o, P_R(key)))) return {};
  // An open program may have given the key to its own version of a prototype.
  if (member.kind == Bridge::Member::MISSING) return program.realm ? JSValue() : JSC::jsUndefined();
  JSValue x = o->getDirect(member.offset);
  return x && replacements_of(x) ? JSValue() : x;
}
static B host_read_member(u64 id, P key) {
  JSObject* o = BRIDGE.hosts[id].get();
  if (i64 n = short_index(key); n >= 0) return host_read_element(id, n);
  if (!o || (u64)key >= HEAP) return false;
  if (JSC::isJSArray(o) && view_of(key) == "length"_s) return put_quietly(JSC::jsNumber(uncheckedDowncast<JSC::JSArray>(o)->length()));
  if (o->structure() == BRIDGE.realm->typedArrayStructureConcurrently(JSC::TypeUint8, false) && view_of(key) == "byteLength"_s) return put_quietly(JSC::jsNumber(uncheckedDowncast<JSC::JSUint8Array>(o)->length()));
  return put_quietly(known_member(o, member_for(o, P_R(key)), key));
}
// The id of an inherited function that has one already, -1 for a getter, or 0. For a closed program.
static i64 host_method(u64 id, P key) {
  JSObject* o = BRIDGE.hosts[id].get();
  if (!o || (u64)key >= HEAP) return 0;
  auto& member = member_for(o, P_R(key));
  if (member.kind >= Bridge::Member::GETTER && member.key == P_R(key) && member.structure.get() == o->structure()) return -1;
  JSValue x = member.above.size() ? known_member(o, member, key) : JSValue();
  if (!x || !x.isCell() || x.asCell()->type() != JSC::JSFunctionType) return 0;
  if (member.id >= BRIDGE.hosts.size() || BRIDGE.hosts.slots[member.id].object != x.asCell()) member.id = std::max(BRIDGE.hosts.id_of(JSC::asObject(x)), 0);
  return BRIDGE.hosts.use(member.id);
}
static B host_write_element(u64 id, u64 n, f64 x) {
  auto* view = real_view_at(id);
  switch (view && n < view->length() ? view->type() : JSC::ObjectType) {
#define X(name, type) case JSC::name##ArrayType: return ((type*)view->vector())[n] = std::is_integral_v<type> ? (type)JSC::toInt32(x) : (type)x, true;
  EACH_VIEW
#undef X
  default: return false;
  }
}
#undef EACH_VIEW
// Copies an element of an array of BigInts to or from 8 bytes. Returns whether it is signed, or -1.
static i64 host_move_word(u64 id, u64 n, P bytes, B writes) {
  auto* view = view_at(id);
  if (!view || n >= view->length() || LEN(bytes) < 8 || (view->type() != JSC::BigInt64ArrayType && view->type() != JSC::BigUint64ArrayType)) return -1;
  P word = (P)view->vector() + 8 * n;
  return memcpy(writes ? word : BYTES_OF(bytes), writes ? BYTES_OF(bytes) : word, 8), view->type() == JSC::BigInt64ArrayType;
}
// Returns its place among the "results" of host.js.
static i64 host_keep_result(void) { return BRIDGE.results++; }
// As `HostKind` in host.js.
static i64 host_kind(u64 id) {
  JSObject* o = BRIDGE.hosts[id].get();
  if (!o || !JSC::isJSArray(o)) return o && o->type() == JSC::FinalObjectType;
  return 2 * (BRIDGE.realm->isOriginalArrayStructure(o->structure()) && BRIDGE.realm->isArrayPrototypeIteratorProtocolFastAndNonObservable());
}
// As `Origin` in host.js.
static i64 host_origin(u64 id) {
  JSObject* f = BRIDGE.has_realms && BRIDGE.hosts[id] ? Binding::origin_of(BRIDGE.hosts[id].get()) : nullptr;
  return !f ? 0 : f->structure()->realm() != BRIDGE.realm ? 1 : handler_of(f) ? 2 : 0;
}
extern "C" uint16_t WebStream__pollForStaticTier(JSC::EncodedJSValue possibleStream);
static i64 host_poll_stream(u64 id) { return BRIDGE.hosts[id] ? WebStream__pollForStaticTier(JSValue::encode(BRIDGE.hosts[id].get())) : 0; }
static B host_runs_code(void) { return is_connected() && BRIDGE.may_tie; }
// Whether the engine's code has surely not made a global variable of this name. It has to have been sent once.
static B host_lacks_global(P key) {
  auto* known = is_connected() && (u64)key < HEAP && LEN(key) && !isASCIIDigit(str_code(key, 0)) ? BRIDGE.constants.get(P_R(key)) : nullptr;
  auto* name = known ? known->string->tryGetValueImpl() : nullptr;
  if (!name || !name->isAtom() || BRIDGE.realm->symbolTable()->contains((UniquedStringImpl*)name)) return false;
  for (JSObject* o = BRIDGE.realm; o; o = o->getPrototypeDirect().getObject())
    if (o->type() == JSC::ProxyObjectType || o->structure()->getConcurrently((UniquedStringImpl*)name) != JSC::invalidOffset) return false;
  return true;
}

static i64 sys_write_bytes(i64 fd, P bytes) { return write_all(fd, BYTES_OF(bytes), LEN(bytes)); }

// Without a chain of calls, for loops over the bytes of the engine. Null if it is no Uint8Array of a fixed length.
INLINE JSC::JSArrayBufferView* plain_bytes(u64 id) {
  JSObject* o = BRIDGE.hosts[id].get();
  auto* view = o && o->type() == JSC::Uint8ArrayType ? uncheckedDowncast<JSC::JSArrayBufferView>(o) : nullptr;
  return view && !view->isResizableOrGrowableShared() && view->lengthRaw() < INT32_MAX ? view : nullptr;
}
static i64 host_byte_count(u64 id) { return BRIDGE.hosts[id].is_parked() ? BRIDGE.hosts[id].length() : plain_bytes(id) ? plain_bytes(id)->lengthRaw() : -1l; }
static i64 host_byte(u64 id, u64 n) {
  if (auto& slot = BRIDGE.hosts[id]; slot.is_parked()) return n < slot.length() ? ((u8*)slot.bytes())[n] : -1;
  return plain_bytes(id) && n < plain_bytes(id)->lengthRaw() ? ((u8*)plain_bytes(id)->vector())[n] : -1;
}

// Of such bytes or of an array, or -1.
static i64 host_length(u64 id) {
  if (BRIDGE.hosts[id].is_parked()) return BRIDGE.hosts[id].length();
  JSObject* o = BRIDGE.hosts[id].get();
  u64 length = o && JSC::isJSArray(o) ? uncheckedDowncast<JSC::JSArray>(o)->length() : host_byte_count(id);
  return length <= MAX_LENGTH ? length : -1l;
}

// Methods of the engine that static code runs itself.

// The name that a native function was made with, if `holder` has it under that name.
static String native_name(JSObject* f, JSObject* holder) {
  auto* function = f && holder && f->classInfo() == JSC::JSFunction::info() ? uncheckedDowncast<JSC::JSFunction>(f) : nullptr;
  if (!function || !function->isHostFunction() || function->isCompiledClosure()) return {};
  AtomString name(function->name(BRIDGE.realm->vm()));
  auto offset = name.isEmpty() ? JSC::invalidOffset : holder->structure()->getConcurrently(name.impl());
  return offset != JSC::invalidOffset && holder->getDirect(offset) == f ? name.string() : String();
}
// As `Walk` in protocol.js, or 0.
static i64 host_walker(u64 id) {
  for (u32 n = 0; PART(Walkers)->canGetIndexQuickly(n); n++) if (PART(Walkers)->getIndexQuickly(n) == BRIDGE.hosts[id].get()) return n + 1;
  return 0;
}
static B host_is_walkable(u64 id) { return host_kind(id) == 2 && host_length(id) > 8 && BRIDGE.realm->arraySpeciesWatchpointSet().isStillValid(); }
// As `Access` in host.js. The lowest two bits are the logarithm of the size.
enum { SIGNED_ACCESS = 4, FLOAT_ACCESS = 8, BIG_ACCESS = 16, WRITING_ACCESS = 32, BUFFER_ACCESS = 64, VIEW_ACCESS = 128, NO_ACCESS = 1 };
RARE u8 access_of(JSObject* f, JSObject* view) {
  String name = native_name(f, view->getPrototypeDirect().getObject());
  StringView rest = name;
  auto eat = [&](ASCIILiteral word) { return rest.startsWith(word) && (rest = rest.substring(word.length()), true); };
  u8 access = eat("read"_s) ? BUFFER_ACCESS : eat("write"_s) ? BUFFER_ACCESS | WRITING_ACCESS : eat("get"_s) ? VIEW_ACCESS : eat("set"_s) ? VIEW_ACCESS | WRITING_ACCESS : 0;
  if (eat("Double"_s) || eat("Float64"_s)) access |= FLOAT_ACCESS | 3;
  else if (eat("Float32"_s) || eat("Float"_s)) access |= FLOAT_ACCESS | 2;
  else if (B is_signed = eat("Int"_s); !is_signed && !eat("UInt"_s) && !eat("Uint"_s)) return NO_ACCESS;
  else if (access |= SIGNED_ACCESS * is_signed | (eat("16"_s) ? 1 : 2 * eat("32"_s)); !(access & 3) && !eat("8"_s)) return NO_ACCESS;
  if (!eat("LE"_s) && eat("BE"_s)) access |= BIG_ACCESS;
  return rest.isEmpty() && access >= BUFFER_ACCESS ? access : NO_ACCESS;
}
// Reads or writes a number in a Buffer or a DataView. An argument that is no number is NaN, and `truths` has a bit for the second and the third.
// Returns Infinity for undefined, and NaN if the engine has to.
static f64 host_access_as(u64 access, u64 id, f64 a, f64 b, u64 truths) {
  JSObject* o = BRIDGE.hosts[id].get();
  B is_view = access & VIEW_ACCESS, writes = access & WRITING_ACCESS;
  if (!o || (writes && BRIDGE.hosts[id].is_parked()) || access < BUFFER_ACCESS || o->type() != (is_view ? JSC::DataViewType : JSC::Uint8ArrayType)) return NAN;
  auto* view = uncheckedDowncast<JSC::JSArrayBufferView>(o);
  u64 size = 1 << (access & 3), spare = 64 - 8 * size, bits = 0;
  f64 at = writes && !is_view ? b : a, value = is_view ? b : a;
  B is_big = is_view ? !(truths >> writes & 1) : access & BIG_ACCESS;
  if (view->isResizableOrGrowableShared() || !view->vector() || !(at >= 0 && at + size <= view->lengthRaw()) || at != (i64)at) return NAN;
  P place = (P)view->vector() + (i64)at;
  auto as_integer = [&](u64 bits) -> i64 { return access & SIGNED_ACCESS ? (i64)(bits << spare) >> spare : bits << spare >> spare; };
  if (!writes) {
    bits = in_order(size == 4 ? UNTYPED(u32, place) : size == 8 ? UNTYPED(u64, place) : size == 2 ? UNTYPED(u16, place) : (u8)*place, size, is_big);
    value = !(access & FLOAT_ACCESS) ? as_integer(bits) : size == 4 ? (f64) __builtin_bit_cast(f32, (u32)bits) : from_bits(bits);
    return value < INFINITY ? value : NAN;
  }
  bits = !(access & FLOAT_ACCESS) ? JSC::toInt32(value) : size == 4 ? __builtin_bit_cast(u32, (f32)value) : __builtin_bit_cast(u64, value);
  if (value != value || (!is_view && !(access & FLOAT_ACCESS) && as_integer(bits) != value)) return NAN;
  bits = in_order(bits, size, is_big);
  return copy_bytes(place, (P)&bits, size), is_view ? INFINITY : at + size;
}
// The same for a function of the engine.
static f64 host_access(u64 function, u64 id, f64 a, f64 b, u64 truths) {
  JSObject* o = BRIDGE.hosts[id].get();
  if (!o || (o->type() != JSC::DataViewType && o->type() != JSC::Uint8ArrayType) || is_crumb(function)) return NAN;
  u8& access = BRIDGE.accesses[function];
  return host_access_as(access = access ?: access_of(BRIDGE.hosts[function].get(), o), id, a, b, truths);
}

// Atomics. The operations are in the order of spelled/atomics.js. These return the old value, or NaN if the engine has to.

template<typename T> INLINE f64 atomically(void* data, u64 at, u64 operation, f64 given, f64 next) {
  T *place = (T*)data + at, x = JSC::toInt32(given);
  if ((u64)place % sizeof(T)) return NAN;
  switch (operation) {
  case 0: return __atomic_load_n(place, __ATOMIC_SEQ_CST);
  case 1: case 2: return __atomic_exchange_n(place, x, __ATOMIC_SEQ_CST);
  case 3: return __atomic_compare_exchange_n(place, &x, (T)JSC::toInt32(next), false, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST), x;
  case 4: return __atomic_fetch_add(place, x, __ATOMIC_SEQ_CST);
  case 5: return __atomic_fetch_sub(place, x, __ATOMIC_SEQ_CST);
  case 6: return __atomic_fetch_and(place, x, __ATOMIC_SEQ_CST);
  case 7: return __atomic_fetch_or(place, x, __ATOMIC_SEQ_CST);
  default: return __atomic_fetch_xor(place, x, __ATOMIC_SEQ_CST);
  }
}
// The format is the size of an element, negated if it is signed.
OUTLINE f64 atomically_as(i64 format, void* data, u64 at, u64 operation, f64 x, f64 y) {
  switch (format) {
#define X(type) case (std::is_signed_v<type> ? -1 : 1) * (i64)sizeof(type): return atomically<type>(data, at, operation, x, y);
  X(i8) X(u8) X(i16) X(u16) X(i32) X(u32)
#undef X
  default: return NAN;
  }
}
static f64 typed_atomically(P view, i64 format, u64 at, u64 operation, f64 x, f64 y) { return at < LEN(view) ? atomically_as(format, BYTES_OF(view), at, operation, x, y) : NAN; }
// Copies two elements of an Int32Array at once, so that no thread sees half of that.
static void typed_copy_pair(P to, u64 at, P from, u64 from_at) {
  typedef volatile u64 __attribute__((aligned(4), may_alias)) Pair;
  if (at < LEN(to) / 2 && from_at < LEN(from) / 2) ((Pair*)BYTES_OF(to))[at] = ((Pair*)BYTES_OF(from))[from_at];
}
static f64 host_atomically(u64 id, u64 at, u64 operation, f64 x, f64 y) {
  auto* view = real_view_at(id);
  auto type = view && at < view->length() ? JSC::typedArrayType(view->type()) : JSC::NotTypedArray;
  if (!JSC::isInt(type) || JSC::isClamped(type)) return NAN;
  return atomically_as((JSC::isSigned(type) ? -1 : 1) * (i64)JSC::elementSize(type), view->vector(), at, operation, x, y);
}

#include "gifts.h"
#include "stepping.h"
#include "messages.h"
#include "peeking.h"
#include "records.h"
#include "plain.h"
