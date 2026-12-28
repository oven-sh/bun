// clang-format off
// bun:ffi without the engine, for runtime/system/ffi.js. The conversions are those of FFIConversions.cpp in JavaScriptCore.

namespace Foreign {

enum Type : u8 { CHAR, I8, U8, I16, U16, I32, U32, I64, U64, F64, F32, BOOL, POINTER, VOID, CSTRING, I64_FAST, U64_FAST, FUNCTION,
  // Only for "read.ptr" and "read.intptr".
  U64_AS_NUMBER, I64_AS_NUMBER,
  BUFFER, BUFFER_LENGTH };

// To "serve" of ffi.js.
enum { START, CONVERT, BYTES_OF, LEAVE_TO_ENGINE };

using Evaluator::is_truthy, Natives::Foreign::Words;
constexpr u32 MAX_PARAMETERS = 32;

// Gives the place of each argument in turn.
struct Placer {
  u32 integers = 0, floats = Words::firstFloat, others = Words::firstOnStack;
  u32 next(u8 type) { return type == F64 || type == F32 ? floats < Words::endOfFloats ? floats++ : others++ : integers < Words::integers ? integers++ : others++; }
};

struct Entry {
  WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Entry);
  // A list that starts with the function. Once the callback is closed, only its JSCallback and the calls that wait keep that. It is 0 in a free entry.
  V record;
  B is_open, is_threadsafe;
  std::atomic<u32> waiting_calls;
  u8 count, result, types[MAX_PARAMETERS];
  UTF8CString returned_text;
};

struct Signal {
  // Null unless the call is waiting.
  std::atomic<Entry*> entry;
  siginfo_t info;
};

struct World {
  WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(World);
  V serve;
  Entry* entries[Natives::Foreign::entryCount];
  u32 entry_count, recently_closed;
  Deque<u32> free_entries;
  // For the entries that other threads call.
  std::mutex lock;
  // As in the bridge. See keep_addressed and keep_recent_bytes there. Typed arrays do not move.
  WTF::Vector<Addressed<V>> addressed, addressed_by_modules;
  // Each is a view, or the cell of its bytes plus ONLY_BYTES.
  WTF::Vector<V> recent_views, earlier_views;
  u64 recent_size;
  u32 recent_positions[64];
  Signal signals[NSIG - 1];
};

RARE B start(V serve) {
  if (is_prebuilding) leave_step("foreign", 0);
  V serve_outings = ask_of(serve, START);
  if (!*throwing) prepare_outings(serve_outings);
  if (!*throwing) world = new World(), world->serve = serve;
  return world;
}

// Each function that the program gets has the library's as its first capture.
INLINE B is_ready(V f) { return LIKELY(world) || start(CAPTURE(f, 0)); }

// Values

INLINE B is_view(V v) { return is_tagged(v, I8_TAG, BYTES_TAG); }
INLINE u64 byte_length(V view) { return SHORT_TAG(view) == BYTES_TAG ? +LEN(view) : (u64)LEN(view) * element_size(view); }

// The typed array behind a usual DataView or, if that is wanted, a usual ArrayBuffer. Otherwise the value itself.
INLINE V view_in(V v, B takes_buffer) {
  if (!is_tagged(v, OBJECT_TAG, OBJECT_TAG)) return v;
  if (has_shape(v, shapes.data_view) && is_view(FIELD(v, 0))) return FIELD(v, 0);
  return takes_buffer && contents_of(v) ? P_V(contents_of(v)) : v;
}

// Of a view or a buffer of the engine's.
INLINE std::optional<std::span<const u8>> bytes_in_engine(V v, B takes_buffer) {
  if (!is_tagged(v, HOST_TAG, HOST_TAG) || BRIDGE.hosts[id_of_handle(v)].is_parked()) return {};
  if (auto* view = view_at(id_of_handle(v))) return std::span((const u8*)view->vector(), view->byteLength());
  if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(BRIDGE.hosts[id_of_handle(v)].get()); buffer && takes_buffer) return buffer->impl()->span();
  return {};
}

// The C strings of a call.
struct Texts {
  u32 used = 0;
  WTF::Vector<UTF8CString> long_ones;
  char short_ones[256];

  const char* add(P s) {
    StringView text = view_of(s);
    if (B is_plain = text.is8Bit() && is_ascii(DATA(s), LEN(s)); !is_plain || text.length() >= sizeof short_ones - used)
      return long_ones.append(is_plain ? UTF8CString(byteCast<char8_t>(text.span8())) : makeUTF8CString(text)), (const char*)long_ones.last().data();
    char* at = short_ones + std::exchange(used, used + text.length() + 1);
    return copy_bytes(at, DATA(s), LEN(s)), at[text.length()] = 0, at;
  }
};

INLINE u64 narrowed(u8 type, u64 word) {
  switch (type) {
  case CHAR: case I8: return (int8_t)word;
  case U8: return (u8)word;
  case I16: return (int16_t)word;
  case U16: return (uint16_t)word;
  case I32: return (i32)word;
  case U32: return (u32)word;
  default: return word;
  }
}

INLINE u64 word_of_number(u8 type, V v) {
  if (type <= U32) return narrowed(type, LIKELY(fabs(V_f64(v)) < 0x1p63) ? (i64)V_f64(v) : wrap_int32(V_f64(v)));
  if (type == F64) return std::bit_cast<u64>(V_f64(v));
  if (type == F32) return std::bit_cast<u32>((float)V_f64(v));
  if (type == BOOL) return is_truthy(v);
  if (LIKELY(fabs(V_f64(v)) < 0x1p63)) return (i64)V_f64(v);
  if (type != POINTER && type != CSTRING && type != FUNCTION) return JSC::toInt64(V_f64(v));
  return JSC::isX86_64() || V_f64(v) < 0 ? INT64_MIN : V_f64(v) > 0 ? INT64_MAX : 0;
}

// It may throw, and run the program's code. There are no texts for the result of a callback.
OUTLINE u64 word_of_other(u8 type, V v, Texts* texts) {
  if (type == BOOL) return is_truthy(v);
  B is_float = type == F64 || type == F32, is_address = type == POINTER || type == CSTRING || type == FUNCTION;
  auto word_of_view = [&](V view) { return type == BUFFER_LENGTH ? byte_length(view) : (u64)BYTES_OF(view); };
  // An empty one may be detached.
  if (V view = is_address || type >= BUFFER ? view_in(v, is_address) : 0; is_view(view) && LEN(view)) return word_of_view(view);
  if (auto bytes = is_address || type >= BUFFER ? bytes_in_engine(v, is_address) : std::nullopt) return type == BUFFER_LENGTH ? bytes->size() : (u64)bytes->data();
  if (type == CSTRING && is_text(v)) return (u64)texts->add(V_P(v));
  if (type < BUFFER) {
    if (V_is_number(v)) return word_of_number(type, v);
    if (v < HOLE && (type <= U32 || is_float)) return word_of_number(type, f64_V(special_numbers[v]));
    if (v < boolean(false) && is_address && type != FUNCTION) return 0;
    if (is_tagged(v, BIGINT_TAG, ZERO_TAG) && !is_float) return narrowed(type, big_word(R_P(UNTYPED(R, v + 4)), 0));
  }
  v = ask_of(world->serve, CONVERT, v, i64_V(type));
  return *throwing ? 0 : is_view(v) ? word_of_view(v) : word_of_other(type >= BUFFER && !is_tagged(v, HOST_TAG, HOST_TAG) ? +U64 : type, v, texts);
}

INLINE u64 word_of(u8 type, V v, Texts* texts) {
  if (LIKELY(V_is_number(v) && type < BUFFER)) return word_of_number(type, v);
  return (type == POINTER || type == BUFFER) && is_attached_view(v) ? (u64)BYTES_OF(v) : word_of_other(type, v, texts);
}

OUTLINE V text_at(const char* at) {
  u64 size = strlen(at);
  if (!str_fits(size, 0)) return too_long();
  return P_V(is_ascii((P)at, size) ? str_latin1(at, size) : str_of(String::fromUTF8WithLatin1Fallback(std::span(at, size))));
}

INLINE V value_of(u8 type, u64 word) {
  constexpr u64 MAX_SAFE = (1ul << 53) - 1;
  constexpr V NOTHING = 1;
  switch (type) {
  case I32: return i64_V((i32)word);
  case VOID: return 0;
  case BOOL: return boolean((u8)word);
  case F64: return f64_V(purify(from_bits(word)));
  case F32: return f64_V(purify(std::bit_cast<float>((u32)word)));
  case I64: return new_bigint((i64)word);
  case U64: return new_bigint(word);
  case I64_FAST: return word + MAX_SAFE <= 2 * MAX_SAFE ? f64_V((i64)word) : new_bigint((i64)word);
  case U64_FAST: return word < MAX_SAFE ? f64_V((i64)word) : new_bigint(word);
  case U64_AS_NUMBER: return f64_V(word);
  case I64_AS_NUMBER: return f64_V((i64)word);
  case CSTRING: return word ? text_at((const char*)word) : NOTHING;
  case POINTER: case FUNCTION: case BUFFER: return !word ? NOTHING : word <= MAX_SAFE ? f64_V((i64)word) : new_bigint(word);
  default: return i64_V(narrowed(type, word));
  }
}

// Calls

// The other captures are the address, and a string with the type of the result and then those of the parameters.
INLINE V call_function(SIX) {
  u32 count = argument_count();
  const V first[] = { a, b, c, d }, *args = count > 4 ? state.arguments : first;
  const u8* types = (const u8*)DATA(CAPTURE(f, 2)) + 1;
  u32 wanted = LEN(CAPTURE(f, 2)) - 1;
  // A conversion may change the list that has the arguments, and they have to stay until the function returns.
  volatile V given[MAX_PARAMETERS + 1];
  for (u32 n = 0; n < wanted; n++) given[n] = n < count ? UNTYPED(V, args + n) : 0;
  given[wanted] = f;
  if (!is_ready(f)) return 0;
  u64 words[Words::firstOnStack + MAX_PARAMETERS];
  // The registers that the function does not take get whatever is there.
  asm("" : "=m"(words));
  Placer placer;
  Texts texts;
  for (u32 n = 0; n < wanted; n++) if (words[placer.next(types[n])] = word_of(types[n], given[n], &texts); UNLIKELY(*throwing)) return 0;
  u64 address = V_i64(CAPTURE(f, 1));
  u8 result = types[-1];
  go_outside([address, &words, on_stack = placer.others - Words::firstOnStack] { Natives::Foreign::call(words, address, on_stack, &returnAddressOfLibraries); });
  V value = *throwing ? 0 : value_of(result, words[result == F64 || result == F32 ? Words::firstFloat : 0]);
  for (u32 n = 0; n < wanted; n++) given[n] = 0;
  return value;
}

// Callbacks

static V call_entry(Entry& entry, const u64* words, const String* texts) {
  V args[MAX_PARAMETERS];
  // This keeps a closed one.
  volatile V record = entry.record;
  for (u32 n = 0; n < entry.count && !*throwing; n++) args[n] = texts && !texts[n].isNull() ? P_V(str_of(texts[n])) : value_of(entry.types[n], words[n]);
  V result = *throwing ? 0 : call_on(ELEMENT(record, 0), 0, entry.count, args, 0);
  return wipe(entry.count, (V)args), result;
}

// The caller's strings may not outlast the call.
static void post_call(Entry& entry, const u64* words) {
  WTF::Vector<String> texts;
  if (memchr(entry.types, CSTRING, entry.count))
    for (u32 n = 0; n < entry.count; n++) texts.append(entry.types[n] == CSTRING && words[n] ? String::fromUTF8WithLatin1Fallback(unsafeSpan((const char*)words[n])) : String());
  entry.waiting_calls++;
  post([&entry, words = WTF::Vector<u64, 4>(std::span(words, entry.count)), texts = WTF::move(texts)] {
    call_entry(entry, words.span().data(), texts.span().data());
    entry.waiting_calls--;
  });
}

static void post_signal(u32 index) {
  post([index] {
    // The program has long left the context of the signal.
    ucontext_t context {};
    siginfo_t info = world->signals[index].info;
    Entry& entry = *world->signals[index].entry.exchange(nullptr);
    u64 words[MAX_PARAMETERS] = { index + 1, (u64)&info, (u64)&context };
    call_entry(entry, words, nullptr);
    entry.waiting_calls--;
  });
}

// In the handler. As with a blocked signal, one call stands for all that arrive until it runs.
RARE void defer_signal(Entry& entry, u32 number, const siginfo_t* info) {
  if (number - 1 >= std::size(world->signals) || world->signals[number - 1].entry) return;
  SetForScope keep_error(errno, errno);
  Signal& signal = world->signals[number - 1];
  if (struct sigaction action; info && !sigaction(number, nullptr, &action) && action.sa_flags & SA_SIGINFO && entry.count > 1) signal.info = *info;
  entry.waiting_calls++, signal.entry = &entry;
  posts->post_signal = post_signal, posts->signals |= 1ul << (number - 1), eventfd_write(posts->bell, 1);
}

OUTLINE u64 word_of_returned(Entry& entry, P text) { return (u64)(entry.returned_text = makeUTF8CString(view_of(text))).data(); }
static u64 enter_callback(u32 index, const u64* passed) {
  Entry& entry = *world->entries[index];
  u64 words[MAX_PARAMETERS], returned = 0;
  Placer placer;
  std::optional<std::lock_guard<std::mutex>> locker;
  if (entry.is_threadsafe) locker.emplace(world->lock);
  for (u32 n = 0; n < entry.count; n++) words[n] = passed[placer.next(entry.types[n])];
  if (locker) return entry.is_open && entry.is_threadsafe ? post_call(entry, words) : void(), 0;
  // In Bun, another thread waits for the engine's lock, which it never gets.
  while (UNLIKELY(!pthread_equal(pthread_self(), own_thread))) pause();
  RELEASE_ASSERT(entry.record);
  if (UNLIKELY(interrupts_program(index, passed[0]))) return defer_signal(entry, passed[0], (siginfo_t*)passed[1]), 0;
  come_inside([&] {
    [[maybe_unused]] volatile V record = entry.record;
    V result = call_entry(entry, words, nullptr);
    if (*throwing || entry.result == VOID) return;
    returned = entry.result == CSTRING && is_text(result) ? word_of_returned(entry, V_P(result)) : word_of(entry.result, result, nullptr);
    record = 0;
  });
  return returned;
}

// Returns its index, or -1 if all are taken.
static i64 open_entry(V record, V signature, B is_threadsafe) {
  if (world->entry_count == std::size(world->entries) && world->free_entries.isEmpty() && world->recently_closed > std::size(world->entries) / 4)
    // A full collection is only worth it if it may spare the start of the engine.
    if (world->recently_closed = 0, collect(0); world->free_entries.isEmpty() && !is_connected()) collect(FULLY);
  // The address of a closed one is given out again as late as possible.
  B is_new = world->entry_count < std::size(world->entries);
  if (!is_new && world->free_entries.isEmpty()) return -1;
  u32 index = is_new ? world->entry_count++ : world->free_entries.takeFirst();
  Entry& entry = *(is_new ? world->entries[index] = new Entry() : world->entries[index]);
  std::lock_guard locker(world->lock);
  entry.record = record, entry.is_open = true, entry.is_threadsafe = is_threadsafe, entry.count = LEN(signature) - 1, entry.result = *BYTES_OF(signature);
  memcpy(entry.types, BYTES_OF(signature) + 1, entry.count);
  return Natives::Foreign::enter = enter_callback, index;
}

// Pointers

static void keep_recent(V view) {
  u64 size = byte_length(view);
  auto& recent = world->recent_views;
  u32& position = world->recent_positions[view / 8 % std::size(world->recent_positions)];
  if (size > 64 * KB || (position < recent.size() && recent[position] == view)) return;
  if (world->recent_size > MB) recent.swap(world->earlier_views), recent.shrink(0), world->recent_size = 0;
  position = recent.size(), recent.append(view), world->recent_size += 128 + size;
}

INLINE void keep_view(V view) {
  keep_recent(view);
  if (V* kept = place_of_addressed(world->addressed, world->addressed_by_modules, __builtin_frame_address(0))) *kept = view;
}

// An integer that can be added to an address. Undefined and null are 0.
INLINE std::optional<i64> offset_in(V v) {
  if (v < boolean(false)) return 0;
  return V_is_number(v) && fabs(V_f64(v)) < 0x1p53 ? std::optional((i64)V_f64(v)) : std::nullopt;
}

// 0 unless both are usual.
INLINE u64 address_in(V pointer, V offset) {
  i64 base = V_is_number(pointer) ? V_f64(pointer) >= 1 && V_f64(pointer) < 0x1p62 ? (i64)V_f64(pointer) : 0 : 0;
  if (UNLIKELY(is_tagged(pointer, BIGINT_TAG, BIGINT_TAG)))
    if (P words = R_P(UNTYPED(R, pointer + 4)); fabs(big_number(words)) < 0x1p62) base = big_word(words, 0);
  auto distance = offset_in(offset);
  return base > 0 && distance && base + *distance > 0 ? base + *distance : 0;
}

// The second capture of these three is their path in Bun.FFI.
RARE V leave_to_engine(V f, V a, V b, V c = 0) { return ask_of(world->serve, LEAVE_TO_ENGINE, CAPTURE(f, 1), a, b, c); }

// Undefined if that takes a request.
INLINE V pointer_in_engine(V handle, V offset) {
  auto [bytes, distance] = std::pair(bytes_in_engine(handle, true), offset_in(offset));
  auto* view = view_at(id_of_handle(handle));
  // The bytes of a view without a buffer may yet move.
  if (!bytes || bytes->empty() || !distance || (u64)*distance > bytes->size() || (view && !view->hasArrayBuffer())) return 0;
  keep_addressed(JSC::asObject(BRIDGE.hosts[id_of_handle(handle)].get()), __builtin_frame_address(0));
  return f64_V((i64)bytes->data() + *distance);
}

INLINE V pointer_to(V f, V bytes, V offset) {
  if (!is_ready(f)) return 0;
  if (V address = UNLIKELY(is_tagged(bytes, HOST_TAG, HOST_TAG)) ? pointer_in_engine(bytes, offset) : 0) return address;
  V view = view_in(bytes, true);
  if (UNLIKELY(!is_view(view)) && (view = ask_of(world->serve, BYTES_OF, bytes), *throwing)) return 0;
  auto distance = offset_in(offset);
  if (UNLIKELY(!is_view(view) || !LEN(view) || !distance || (u64)*distance > byte_length(view))) return leave_to_engine(f, bytes, offset);
  return keep_view(view), f64_V((i64)BYTES_OF(view) + *distance);
}

INLINE V read_at(V f, V pointer, V offset) {
  if (!is_ready(f)) return 0;
  P at = (P)address_in(pointer, offset);
  if (UNLIKELY(!at)) return leave_to_engine(f, pointer, offset);
  u8 type = V_i64(CAPTURE(f, 2));
  return value_of(type, type <= U8 ? (u8)*at : type <= U16 ? WTF::unalignedLoad<uint16_t>(at) : type <= U32 || type == F32 ? WTF::unalignedLoad<u32>(at) : WTF::unalignedLoad<u64>(at));
}

INLINE V string_at(V f, V pointer, V offset, V length) {
  if (!is_truthy(pointer)) return P_V(EMPTY);
  if (!is_ready(f)) return 0;
  u64 at = address_in(pointer, is_truthy(offset) ? offset : 0);
  B has_length = V_is_number(length) && fabs(V_f64(length)) < 0x1p53 && V_f64(length) == trunc(V_f64(length));
  if (!at || at == 0xdeadbeef || at == 0xaaaaaaaa || (has_length && V_f64(length) < 1)) return leave_to_engine(f, pointer, offset, length);
  u64 size = has_length ? V_i64(length) : strlen((P)at);
  return size > MAX_LENGTH || !str_fits(size, WIDE) ? leave_to_engine(f, pointer, offset, length) : P_V(str_decode((const u8*)at, size));
}

// Collections

constexpr V ONLY_BYTES = 1;
// To keep the view would show if the program demands a collection. But foreign bytes, and those of WebAssembly, only last with their buffer.
RARE UNSANITIZED V without_view(Marker& m, V view) {
  if (view & ONLY_BYTES || is_asleep(view) || !LEN(view) || (HAS_WASM && !owns_bytes(V_P(view)))) return view;
  P bytes = BYTES_OF(view);
  Address cell = is_outside(bytes) ? outside->keeper_at(bytes) : m.cell_at((u64)bytes);
  return cell && !has_objects(*PAGE_OF(cell)) ? cell + ONLY_BYTES : view;
}

RARE UNSANITIZED void mark(Marker& m, P frame) {
  m.guess(world->serve);
  for (Entry* entry : std::span(world->entries, world->entry_count)) if (entry->is_open || entry->waiting_calls) m.guess(entry->record);
  drop_addressed(world->addressed, (u64)frame);
  for (auto* all : { &world->addressed, &world->addressed_by_modules }) for (auto& one : *all) m.guess(one.buffer);
  for (auto* all : { &world->recent_views, &world->earlier_views })
    for (V& view : *all) {
      if (m.reason & ON_REQUEST) view = without_view(m, view);
      m.guess(view & ~ONLY_BYTES);
    }
}

// Once the marks are final.
RARE void review(Marker& m) {
  for (u32 n = 0; n < world->entry_count; n++)
    if (Entry& entry = *world->entries[n]; m.is_dead(entry.record)) entry.record = 0, entry.returned_text = {}, world->free_entries.append(n);
    else m.pin(entry.record);
}

// As in ffi.js.
enum { NEW_FUNCTION, NEW_PTR, NEW_READER, NEW_CSTRING, OPEN_ENTRY, CLOSE_ENTRY, END_TURN };

}

ONLY_COUNTED(foreign_function, SIX) { return Foreign::call_function(f, self, a, b, c, d); }
ONLY_COUNTED(foreign_ptr, SIX) { return Foreign::pointer_to(f, argument_count() ? a : 0, argument_count() > 1 ? b : 0); }
ONLY_COUNTED(foreign_reader, SIX) { return Foreign::read_at(f, argument_count() ? a : 0, argument_count() > 1 ? b : 0); }
ONLY_COUNTED(foreign_cstring, SIX) { return Foreign::string_at(f, argument_count() ? a : 0, argument_count() > 1 ? b : 0, argument_count() > 2 ? c : 0); }

static V part_foreign(V step, V serve, V a, V b, V c) {
  using namespace Foreign;
  u64 which = V_i64(step);
  RELEASE_ASSERT((which != NEW_FUNCTION && which != OPEN_ENTRY) || (is_bytes(b) && LEN(b) - 1 <= MAX_PARAMETERS));
  // A built-in that the program has replaced may have seen the array.
  if (which == NEW_FUNCTION) b = P_V(str_latin1((const char*)BYTES_OF(b), LEN(b)));
  if (which <= NEW_CSTRING) return closure_of(std::array { parts.foreign_function, parts.foreign_ptr, parts.foreign_reader, parts.foreign_cstring }[which], serve, a, b);
  if (!Foreign::world && !Foreign::start(serve)) return 0;
  auto& world = *Foreign::world;
  if (which == OPEN_ENTRY) return i64_V(open_entry(a, b, is_truthy(c)));
  if (which == END_TURN) return world.addressed_by_modules.clear(), world.recent_views.shrink(0), world.earlier_views.clear(), world.recent_size = 0;
  std::lock_guard locker(world.lock);
  return world.entries[V_i64(a)]->is_open = false, world.recently_closed++, 0;
}
