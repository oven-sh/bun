// clang-format off
// The runtime of code that is compiled in parts. src/parts of packages/bun-static is the other side.
//
// Such code has nothing to clean up, and an exception unwinds it by tables. All other code tests the flag.

enum { ADD, SUB, MUL, DIV, MOD, POW, AND, OR, XOR, SHL, SAR, SHR, LT, LE, GT, GE, INCREMENT, DECREMENT, NEGATE, INVERT, TO_NUMBER, TO_NUMERIC, TO_STRING,
  LOOSE_EQUALS, COMPLAIN, SPREAD, APPEND, ITERATE, NEXT, CLOSE, ABANDON, TAKE, TAKEN, AWAIT, AWAITED, CONTEXT, PATTERN_AT, PREPARE_PATTERN, REFRESH_PATTERN, KEEP_PATTERN, PATTERN_SOURCE, GROUP_NAMES, COPY_EXCEPT, REJECT, NOTE_HANDLER, FULFILL,
  STEPS_OF, CHECK_RESULT, TO_KEY, AFTER_FINALLY, AGGREGATE, RETURN_QUIETLY, FLATTEN, SKIP, LEAD_MARK, ANNOUNCE_LEAD, HELPERS };
enum { IS_UNDEFINED, IS_BOOLEAN, IS_NUMBER, IS_STRING, IS_SYMBOL, IS_BIGINT, IS_FUNCTION, IS_OBJECT, KINDS };
// The notes begin with the address of each function or piece of one, then have where the note of each is.
typedef struct Parts {
  u32 code, functions, runtime;
  u32 thrown, starts, variables, lane, first_lane, profile, declarations, observations, foreseen, modules, progress, arguments, kinds[KINDS], helpers[HELPERS];
#define X(name, link) u32 name;
  PART_LINKS(X)
#undef X
} Parts;
// Only a constructor has a declaration, and only a build that records or has doubts needs the id.
struct PartInfo : FunctionInfo {
  u32 name, declaration;
  u32 id(void) const { return UNTYPED(u32, (u64)this - 8); }
};
// As "constructs" of a FunctionKind: its caller makes the object.
enum { TAKES_THIS = 2 };
static Parts parts;
static P throwing;
static u64 list_layout;
static R object_prototype;
static B is_sealed;
INLINE void dyn_sealed(void) { is_sealed = true; }

#define TAIL [[clang::musttail]] return
#define SIX V f, V self, V a, V b, V c, V d
#define DIRECT(f) ((V (*)(V, V, V, V, V, V))(u64)INFO(f)->direct)
// No dynamic value has a longer tag.
#define SHORT_TAG(v) (*(u8*)(v))
INLINE B is_tagged(V v, u32 first, u32 last) { return check_alive(v), V_is_ref(v) && SHORT_TAG(v) - first <= last - first; }
INLINE B is_text(V v) { return is_tagged(v, STRING_TAG, STRING_TAG); }
INLINE B on_heap(V v) { return v - HEAP < UPPER_END - HEAP && (check_alive(v), true); }

[[clang::preserve_most]] OUTLINE void make_room(u32 bin) {
#if defined(__aarch64__)
  // Seven saved registers would leave a word of its frame that nothing ever overwrites.
  asm volatile("" : : : "x19");
#endif
  next_run(bin, 0);
  // Generated code may fill the rest of the object, behind the detour.
  if (Run& run = state.runs[bin]; detoured_address) memset(R_P(run.first + __builtin_ctzl(run.free) * run.size), 0, run.size);
}
// It saves these even if they are not in use. A small loop never overwrites them, so a stale address would be a root for as long as that runs.
INLINE void clear_spare_registers(B has_few_values = false) {
#if defined(__aarch64__)
  asm volatile("mov x13, 0; mov x14, 0; mov x15, 0" : : : "x13", "x14", "x15");
  if (has_few_values) asm volatile("mov x12, 0" : : : "x12");
#else
  asm volatile("xor %%r10d, %%r10d" : : : "r10");
  if (has_few_values) asm volatile("xor %%r8d, %%r8d; xor %%r9d, %%r9d" : : : "r8", "r9");
#endif
}
INLINE P alloc_by_bin(u32 bin, B has_few_values = false) {
  bin += BINS;
  if (UNLIKELY(!has_cell(bin))) clear_spare_registers(has_few_values), make_room(bin);
  return take_from_run(bin);
}
INLINE P part_alloc(u64 size) {
  if (size > MAX_SMALL) die("unsupported: an object of more than 8 KB");
  return alloc_by_bin(bin_of(size), __builtin_constant_p(size) && size <= 48);
}
// Of the first zone of zones.h.
static u64 end_of_common_cells;
static void advise(u64 from, u64 to, int advice) {
  if (from = (from + SEGMENT - 1) & -SEGMENT; from < (to &= -SEGMENT)) madvise((P)from, to - from, advice);
}
static void start_from_build(void);
static void start_parts(void) {
  parts = *(Parts*)R_P(program.parts);
  if (parts.runtime && parts.runtime != (u64)state.functions[0]) die("the static program was linked for another executable");
  throwing = &THROWING;
  shape_places = (u32*)R_P(parts.shape_places);
  if (program.code_size > 16 << 20) use_all_memos();
  state.plain_layout = list_layout = layout_of(REALM->empty_shape, REALM->array), object_prototype = REALM->object;
  advise(start_of_huge_pages() + delay_of_huge_pages(), mapped_end() + SEGMENT * lean.is_on, MADV_HUGEPAGE);
  // Each page would fault twice, for a read and for a write.
  if (memo_masks[READS] == 16 * (MEMOS - 1)) advise((u64)memos, (u64)std::end(memos), POPULATE_WRITE);
  // The first collection would read each of these with a fault.
  if (program.data_size > 8 << 20) advise(CARDS + IMAGE / CARD, CARDS + (IMAGE + program.data_size) / CARD, POPULATE_READ);
  start_from_build();
  if (program.prebuilt != PREBUILDS) start_with_small_pages();
  if (has_large_build()) is_launching = !STRESSING;
  if (program.reads) read_soon(HEAP, ahead.end_of_common_cells = end_of_common_cells);
  if (!parts.lane) return;
  int fd = open(R_P(parts.profile), O_RDWR | O_CLOEXEC);
  // profile.ts has the layout. Only the lane takes room in the image.
  u32* words = (u32*)mmap(0, parts.first_lane, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  if (words == MAP_FAILED || lseek(fd, 0, SEEK_END) < parts.first_lane) die("cannot map the profile");
  u64 size_of_lane = words[3], lane = parts.first_lane + __atomic_fetch_add(words + 2, 1, __ATOMIC_RELAXED) % LANES * size_of_lane;
  count_as_built(0), marks = (u32*)R_P(parts.lane), fact_rows = (Facts*)(words + 4);
  if (pwrite(fd, "", 1, lane + size_of_lane - 1) < 0 || mmap(marks, size_of_lane, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_FIXED, fd, lane) == MAP_FAILED) die("cannot map the profile");
  close(fd);
}
// The top-level code of a part, or undefined behind the last one.
static void verify_end(u32 module);
static V dyn_start(u64 n) { return verify_end(0), ((R*)R_P(parts.starts))[n]; }

// Notes and exceptions

static P noted_text(const u8* at, u64 length, B wide) {
  P s = length ? str_new(length, wide) : EMPTY;
  return copy_bytes(DATA(s), (P)at, length << wide), s;
}
INLINE u32 next_number(const u8*& at) {
  for (u32 value = 0, shift = 0;; shift += 7)
    if (value |= (*at & 127) << shift; *at++ < 128) return value;
}
INLINE i32 next_signed(const u8*& at) {
  u32 n = next_number(at);
  return n >> 1 ^ -(n & 1);
}
static P name_at(const u8* at) {
  u32 word = next_number(at);
  return noted_text(at, word >> 1, word & 1);
}
// Its entry in the table of addresses.
static const u32* function_at(u64 pc) { return std::lower_bound((u32*)notes, (u32*)notes + parts.functions, pc) - 1; }
INLINE void use_note(u64 pc) {
  if (UNLIKELY(marks)) note_use(function_at(pc) - (u32*)notes);
}
constexpr u32 BOUND_INFOS = 10, SHARED_LENGTHS = 8;
INLINE B is_bound(P f) { return (u64)INFO(f) - parts.bound_infos < BOUND_INFOS * sizeof(PartInfo); }
// Until now, the slot of a bound function has the name of its target, unless that was lazy too.
static P lazy_name(P f, V slot) {
  if (is_bound(f)) return str_add(R_P(parts.bound_text), slot ? V_P(slot) : lazy_name(V_P(CAPTURE(f, 0)), 0));
  return use_note(INFO(f)->direct + 1), name_at(notes + ((const PartInfo*)INFO(f))->name);
}
// Until now, the slot has what the new object is to inherit from.
static P lazy_prototype(P f, V slot) { return use_note(INFO(f)->direct + 1), dyn_create(slot); }
INLINE B is_in_part(u64 pc) { return pc > parts.code && pc <= CODE + program.code_size; }
// A function of the image that is written to counts as named, and so shares its page with others that are.
RARE void note_written(const Body* b) {
  P f = (P)b - 4;
  if ((u64)f - IMAGE >= program.data_size || HEADER(f) != (IMMORTAL | FUNCTION_TAG)) return;
  // In front of the body of an array, that may only look like a header.
  if ((u64)INFO(f) - IMAGE < program.data_size && is_in_part(INFO(f)->direct + 1)) use_note(INFO(f)->direct + 1);
}
// See "noteOf" in src/parts/assemble.ts.
struct CallNote {
  const u8* saves;
  u32 handler = 0;
  const u32* start;
  // It ends up behind the 0 if "until" is behind all calls.
  const u8* at;
  CallNote(u64 pc, u64 until) : start(function_at(pc)), at(notes + start[parts.functions]) {
    u32 name = next_number(at);
    at += name >> 1 << (name & 1);
    saves = at;
    for (u32 n = 2 * next_number(at); n; n--) next_number(at);
    for (u64 end = *start; end < until;) {
      u32 word = next_number(at);
      handler = word & 1 ? *start + next_number(at) : 0;
      if (!word) break;
      end += word >> 1;
    }
  }
};
// The expression of a call. Only a build that keeps the source or records has it.
struct CallSpan {
  u32 from, length, site;
  static CallSpan at(u64 pc) {
    CallNote note(pc, -1);
    u64 end = *note.start;
    while (u32 code = next_number(note.at)) {
      u32 size = next_number(note.at);
      if (end + code >= pc) break;
      end += code, note.at += size;
    }
    CallSpan span {};
    for (u32 gap; end < pc && (gap = next_number(note.at)); end += gap) span = { span.from + next_signed(note.at), next_number(note.at), next_number(note.at) };
    return span;
  }
};
template<typename... Values> INLINE V enter_helper(u32 which, Values... values) {
  V args[] = { (V)values... };
  return enter(R_P(parts.helpers[which]), 0, sizeof...(values), args, 0);
}
// Inlined, its list would be a hole in the frames of stubs that seldom come here, with some stale word in it.
template<typename... Values> OUTLINE V helper(u32 which, Values... values) { return enter_helper(which, values...); }
// An error whose message quotes the source. Only the unwinder knows where that is.
enum { NOT_AN_OBJECT = 1, NOT_A_FUNCTION, NOT_A_CONSTRUCTOR, UNINITIALIZED, NOT_BRANDED };
static struct { u32 kind; V value; } complaint;
RARE V complain(u32 kind, V value) { return complaint = { kind, value }, *throwing = true, 0; }

// The notes of a long function take long to read, and the same few calls throw over and over.
static struct { u32 pc, handler; const u8* saves; } recent_handlers[256];
// Changes the registers to those of the first frame that has a handler or tests the flag, and returns where that goes on.
static u64 find_handler(u64* registers, u64 pc) {
  u64 &sp = registers[isX86_64() ? 4 : 31], &fp = registers[isX86_64() ? 5 : 29];
  pc = past_detour(pc);
  if (UNLIKELY(marks)) count_as_built(0);
  if (auto [kind, value] = std::exchange(complaint, {}); kind) {
    *throwing = false;
    helper(COMPLAIN, i64_V(kind), value);
  }
  for (; is_in_part(pc); pc = return_address((u64*)fp), sp = fp + 16, fp = *(u64*)fp) {
    auto& known = recent_handlers[key_hash(pc) % std::size(recent_handlers)];
    if (known.pc != pc) if (CallNote found(pc, pc); true) use_note(pc), known = { pc, found.handler, found.saves };
    auto note = known;
    if (note.handler) return note.handler;
    for (u32 n = next_number(note.saves); n; n--) {
      u32 which = next_number(note.saves);
      registers[which] = *(u64*)(fp - next_number(note.saves));
    }
  }
  return pc;
}
// Takes the function above. It is only jumped to, so the registers and the return address are those of the frame that has thrown.
NAKED V unwind(V) {
#if CPU(X86_64)
  asm("mov %rdi, %rax; mov (%rsp), %rsi; lea 8(%rsp), %rcx; sub $136, %rsp; mov %rbx, 24(%rsp); mov %rcx, 32(%rsp); mov %rbp, 40(%rsp);"
      "mov %r12, 96(%rsp); mov %r13, 104(%rsp); mov %r14, 112(%rsp); mov %r15, 120(%rsp); mov %rbp, 128(%rsp); lea 128(%rsp), %rbp; mov %rsp, %rdi; call *%rax; mov %rax, %rcx;"
      "mov 24(%rsp), %rbx; mov 40(%rsp), %rbp; mov 96(%rsp), %r12; mov 104(%rsp), %r13; mov 112(%rsp), %r14; mov 120(%rsp), %r15;"
      "mov 32(%rsp), %rsp; xor %eax, %eax; jmp *%rcx");
#else
#define BY_NUMBER(op) op " x19, x20, [sp, 152]\n" op " x21, x22, [sp, 168]\n" op " x23, x24, [sp, 184]\n" op " x25, x26, [sp, 200]\n" op " x27, x28, [sp, 216]\n" \
  op " x29, x30, [sp, 232]\n" op " d8, d9, [sp, 320]\n" op " d10, d11, [sp, 336]\n" op " d12, d13, [sp, 352]\n" op " d14, d15, [sp, 368]\n"
  asm("mov x2, x0\n mov x3, sp\n sub sp, sp, 384\n" BY_NUMBER("stp") "str x3, [sp, 248]\n add x29, sp, 232\n mov x0, sp\n mov x1, x30\n blr x2\n"
      BY_NUMBER("ldp") "ldr x3, [sp, 248]\n mov sp, x3\n mov x30, x0\n mov x0, 0\n ret");
#endif
}
// The way into code that tests the flag.
template<auto body, typename... Values> OUTLINE V counted(V first, Values... rest) {
  V result = body(first, rest...);
  keep(first), (keep(rest), ...);
  if (LIKELY(!*throwing)) return result;
  auto leave = (V (*)(V, Values...))(void*)unwind;
  asm("" : "+r"(leave));
  TAIL leave((V)find_handler, rest...);
}
template<u32 which, typename... Values> INLINE V helped(Values... values) { return enter_helper(which, values...); }
#define COUNTED(name, ...) INLINE V name##_counted(__VA_ARGS__)
template<auto body> constexpr auto through = []<typename... Values>(V (*)(V, Values...)) { return counted<body, Values...>; }(body);
#define ONLY_COUNTED(name, ...) COUNTED(name, __VA_ARGS__); constexpr auto part_##name = through<name##_counted>; COUNTED(name, __VA_ARGS__)

template<typename... Values> INLINE V too_long(Values...) { return helper(COMPLAIN, f64_V(-1)); }
ONLY_COUNTED(throw, V error) { return UNTYPED(V, R_P(parts.thrown)) = error, *throwing = true, 0; }
static V part_catch(void) {
  V error = UNTYPED(V, R_P(parts.thrown));
  return *throwing = false, UNTYPED(V, R_P(parts.thrown)) = 0, error;
}
ONLY_COUNTED(nonnull, V v) { return complain(NOT_AN_OBJECT, v); }
ONLY_COUNTED(uninitialized, V) { return complain(UNINITIALIZED, 0); }
// Other proofs rest on the same facts, so nothing may catch this.
RARE V end_by_fact(void* at, const char* message) {
  if (is_prebuilding) leave_step("removed", 0);
  const u8* note = notes + function_at((u64)at)[parts.functions];
  u32 name = next_number(note);
  dprintf(2, "in %.*s()\n", name & 1 ? 0 : name >> 1, note);
  die(message);
}
// In place of code that is proven not to run.
RARE V part_removed(void) { return end_by_fact((void*)OWN_RETURN_ADDRESS, "the program has reached code that its build removed. Build it with --without solver"); }
INLINE B is_stopping(void) { return (i64)__atomic_load_n(&state.stack_limit, __ATOMIC_RELAXED) < 0; }
// That, or the stack is low.
INLINE B is_at_limit(void) { return UNLIKELY((u64)currentStackPointer() < __atomic_load_n(&state.stack_limit, __ATOMIC_RELAXED)); }
// See recursion.h.
RARE void note_overflow(void);
RARE B is_call_refused(u64 pc);
static void allow_whole_stack(void);
INLINE B is_own_stack_low(void) { return UNLIKELY((u64)currentStackPointer() < state.own_stack_limit); }
ONLY_COUNTED(overflow, V) { return state.waiter = 0, note_overflow(), is_stopping() ? throw_counted(P_V(str_ascii("Script execution was terminated"))) : helper(COMPLAIN, 0); }
ONLY_COUNTED(catch_unless_stopped, V) { return is_stopping() ? (*throwing = true, 0) : part_catch(); }

// Objects and variables

// See region.h.
enum Home { IN_HEAP, IN_REGION };
template<Home home> INLINE P alloc_in(u64 size) { return home == IN_HEAP ? part_alloc(size) : owned_cell<SMALL_OBJECTS>(size); }

template<typename Fill> INLINE V object_at(P o, V shape, u32 room, Fill fill, R proto = object_prototype) {
  HEADER(o) = OBJECT_TAG;
  set_body(o + 4, shape, proto, P_R(o + 20), room << 1);
  return fill(o + 20), P_V(o);
}
template<Home home = IN_HEAP, typename Fill> INLINE V new_object(V shape, u32 room, Fill fill, R proto = object_prototype) {
  return object_at(alloc_in<home>(20 + 8 * room), shape, room, fill, proto);
}
template<typename Fill> INLINE V closure_at(P f, V address, Fill fill) {
  const FunctionKind* kind = ((PartInfo*)address)->kind();
  HEADER(f) = FUNCTION_TAG;
  LAYOUT(f + 4) = LAYOUT(kind), UNTYPED(u64, f + 12) = kind->slots;
  UNTYPED(R, f + 20) = address;
  return fill(f + 24), P_V(f);
}
template<Home home = IN_HEAP, typename Fill> INLINE V new_closure(V address, u32 captures, Fill fill) { return closure_at(alloc_in<home>(24 + 8 * captures), address, fill); }
template<typename... Values> INLINE auto with(Values... values) {
  return [=](P at) __attribute__((always_inline)) { ((UNTYPED(V, at) = values, at += 8), ...); };
}
// A list that is left on the stack would pin its values for as long as its frame lasts.
// The masked stores of memset would make a load of the caller's saved registers wait for all earlier stores.
INLINE void wipe(V count, V values) {
#pragma nounroll
  for (u64 n = 0; values >= STACK_BOTTOM && n < count; n++) ((volatile V*)values)[n] = 0;
}
INLINE auto with_all(V count, V values, u64 total) {
  return [=](P at) {
#pragma nounroll
    for (u64 n = 0; n < count; n++) {
      UNTYPED(V, at + 8 * n) = UNTYPED(V, values + 8 * n);
      if (values >= STACK_BOTTOM) UNTYPED(V, values + 8 * n) = 0;
    }
#pragma nounroll
    for (u64 n = count; n < total; n++) *(volatile u64*)(at + 8 * n) = 0;
  };
}
template<typename... Values> static V object_of(V shape, Values... values) {
  if (!sizeof...(values) && UNLIKELY(fits_objects)) return P_V(fitted_object(shape, object_prototype, OWN_RETURN_ADDRESS));
  return new_object(shape, sizeof...(values) ?: 4, with(values...));
}
template<typename... Values> static V closure_of(V info, Values... values) { return new_closure(info, sizeof...(values), with(values...)); }
INLINE V list_at(P a, u32 room, u32 length) {
  set_sequence(a, ARRAY_TAG, length, P_R(a + 32), room << 2);
  return LAYOUT(a + 16) = list_layout, UNTYPED(u64, a + 24) = 0, P_V(a);
}
template<Home home = IN_HEAP> INLINE V new_list(u64 room) {
  u64 inside = room <= (home == IN_HEAP ? 28 : 1000) ? room : 0;
  V a = list_at(alloc_in<home>(32 + 8 * inside), inside, 0);
  if (room > inside) array_move(V_P(a), room, 8);
  return a;
}
// So that it does not wait for a collection.
INLINE void discard_list(V list) { array_free(V_P(list)), LEN(list) = EXTRA(list) = 0, set_data(V_P(list), V_P(list) + 16); }
template<typename... Values> static V array_of(Values... values) {
  V a = new_list(sizeof...(values) ?: 4);
  return with(values...)(V_P(a) + 32), LEN(a) = sizeof...(values), a;
}
template<Home home = IN_HEAP> OUTLINE V list_of(u64 count, const void* values) {
  V list = new_list<home>(count);
  for (u64 n = 0; n < count; n++) UNTYPED(V, DATA(list) + 8 * n) = UNTYPED(V, (P)values + 8 * n);
  return LEN(list) = count, list;
}
#define UP_TO_FOUR(name) constexpr auto part_##name##0 = name##_of<>; constexpr auto part_##name##1 = name##_of<V>; constexpr auto part_##name##2 = name##_of<V, V>; \
  constexpr auto part_##name##3 = name##_of<V, V, V>; constexpr auto part_##name##4 = name##_of<V, V, V, V>;
UP_TO_FOUR(object) UP_TO_FOUR(closure) UP_TO_FOUR(array)
// The last operand is the fifth value, or the address of all from that on. A loop over them would be mispredicted.
template<u32 count> INLINE auto with_more(V a, V b, V c, V d, V rest) {
  return [=](P at) __attribute__((always_inline)) {
    with(a, b, c, d)(at);
    if (count == 5) return with(rest)(at + 32);
    for (u32 n = 4; n < count; n++) UNTYPED(V, at + 8 * n) = ((volatile V*)rest)[n - 4];
    if (rest >= STACK_BOTTOM) memset(V_P(rest), 0, 8 * (count - 4));
  };
}
#define X(count) static V part_object##count(SIX) { return new_object(f, count, with_more<count>(self, a, b, c, d)); } \
  static V part_closure##count(SIX) { return new_closure(f, count, with_more<count>(self, a, b, c, d)); }
X(5) X(6) X(7) X(8) X(9) X(10)
#undef X
constexpr auto part_array5 = array_of<V, V, V, V, V>;
static V part_roomy_object(V shape, V room, V a, V b, V c, V d) { return new_object(shape, room, with(a, b, c, d)); }
static V part_object(V shape, V count, V values, V room) { return new_object(shape, room, with_all(count, values, count)); }
static V part_closure(V info, V count, V values) { return new_closure(info, ((PartInfo*)info)->captures, with_all(count, values, ((PartInfo*)info)->captures)); }
static V part_array(V count, V values) {
  if (values < STACK_BOTTOM && count > 8) {
    V list = new_list(count);
    return memcpy(DATA(list), V_P(values), 8 * count), LEN(list) = count, list;
  }
  V list = list_of(count, V_P(values));
  return wipe(count, values), list;
}
static V part_arguments(V list) { return SHORT_TAG(list) = ARGUMENTS_TAG, memcpy(V_P(list) + 16, R_P(parts.arguments) + 4, offsetof(Body, room)), list; }
template<Home home = IN_HEAP, typename Fill> INLINE V new_record(u32 count, Fill fill) {
  P cell = alloc_in<home>(8 + 8 * count);
  HEADER(cell) = CELL_TAG;
  LEN(cell) = count;
  return fill(cell + 8), P_V(cell);
}
static V part_cell(V value) { return new_record(1, with(value)); }
static V part_record(V count) { return new_record(count, with_all(0, 0, count)); }
// See src/parts/records.
template<Home home, typename... Values> static V record_of(Values... values) { return new_record<home>(sizeof...(values), with(values...)); }
#define MAKES_RECORDS(name, home) constexpr auto name##1 = record_of<home, V>; constexpr auto name##2 = record_of<home, V, V>; constexpr auto name##3 = record_of<home, V, V, V>; \
  constexpr auto name##4 = record_of<home, V, V, V, V>; constexpr auto name##5 = record_of<home, V, V, V, V, V>; constexpr auto name##6 = record_of<home, V, V, V, V, V, V>; \
  static V name(V count, V values) { return new_record<home>(count, with_all(count, values, count)); }
MAKES_RECORDS(part_make, IN_HEAP)
// Adds a row, and returns where that ends.
static V part_add_row(V list, V size) {
  array_reserve(V_P(list), LEN(list) + size, 8);
  for (u32 n = 0; n < size; n++) UNTYPED(V, DATA(list) + 8ul * LEN(list)++) = 0;
  return LEN(list);
}
static f64 big_number(P a);
// Where that row ends, or 0. The key is no string and no object.
static V part_row(V length, V key, V size) {
  double n = V_is_number(key) ? V_f64(key) : is_tagged(key, BIGINT_TAG, ZERO_TAG) ? big_number(R_P(UNTYPED(R, key + 4))) : -1;
  return n >= 0 && n * size < length && n == (u64)n ? ((u64)n + 1) * size : 0;
}
static V part_stamp_record(V type) {
  static u32 count;
  return i64_V(type | (u64)(++count % (1 << 20)) << 32);
}
static V part_check_record(V stamp, V borrowed, V type) {
  if (!stamp) die("a record is used after its move, or before it is there");
  if (!V_is_number(stamp) || (u32)(u64)V_f64(stamp) != type) die("a record is of another type");
  if (stamp != borrowed) die("a record was replaced while it was borrowed");
  return 0;
}
INLINE V part_store(V at, V value) { return STORED(at) = value, 0; }
INLINE V part_push(V list, V value) {
  array_reserve(V_P(list), LEN(list) + 1, 8);
  return ELEMENT(list, LEN(list)++) = value;
}
// False if it finds no room.
INLINE B pushes(V list, V value) { return LIKELY(list_takes(V_P(list), 1)) && (ELEMENT(list, LEN(list)++) = value, true); }
INLINE B is_plain_list(V v) { return is_tagged(v, ARRAY_TAG, ARRAY_TAG) && LAYOUT(v + 16) == state.plain_layout; }
INLINE V element_or_undefined(V list, u64 n) { return ELEMENT(list, n) == HOLE ? 0 : +ELEMENT(list, n); }
ONLY_COUNTED(create, V proto) { return P_V(dyn_create(proto)); }
ONLY_COUNTED(prototype, V o) { return P_V(dyn_prototype(o)); }
// "how" is a kind of dyn_member, plus its flags << 2.
ONLY_COUNTED(member, V o, V name, V f, V how) {
  if (how >> 2) make_unique(body_of(V_P(o)));
  return dyn_member(V_P(o), name, f, how & 3, how >> 2), 0;
}

// A module is its code or 0, then the numbers of those that it imports, up to a 0. See outline.ts for its progress.
typedef struct Progress { u16 steps, has_failed; } Progress;
#define PROGRESS(n) ((Progress*)R_P(parts.progress))[n]
constexpr u16 ALL_STEPS = -1;
static V module_errors;
static void note_start(u32 subject);
static V part_initialized(V subject) { return state.counting.cause == subject && (count_as_built(0), true); }
// The address of its code, then the numbers of its imports and a 0.
#define MODULE(n) ((u32*)R_P(((R*)R_P(parts.modules))[n]))
#define EACH_IMPORT(other, n) for (const u16* at = (u16*)(MODULE(n) + 1); u32 other = next_import(at);)
INLINE u32 next_import(const u16*& at) { return LIKELY(*at != 0xffff) ? *at++ : +UNTYPED(u32, (at += 3) - 2); }
// By module, what is left of its list from "withhold_variables", or 0. Each pause has pairs of an address and a value, up to a 0.
static u32* withheld;
// Only for a collection of the build's heap, which does not look there.
[[gnu::used]] static V withheld_values;
// If not 0, "withheld" has a second entry for each module from here on, for when it starts.
static u32 withheld_starts;
OUTLINE void hand_over(u32 module) {
  if (!withheld || !withheld[module]) return;
  const u32* at = (u32*)R_P(withheld[module]);
  for (; *at; at += 3) UNTYPED(V, R_P(*at)) = +UNTYPED(V, at + 1);
  withheld[module] = P_R((P)(at + 1));
}
static V run_module(V n) {
  if (PROGRESS(n).has_failed) return throw_counted(ELEMENT(module_errors, n));
  if ((u64)__builtin_frame_address(0) < STACK_BOTTOM + STACK_GUARD) return overflow_counted(0);
  const u32* module = MODULE(n);
  PROGRESS(n).steps = 1;
  // Nearly all have begun and not failed.
  const Progress* all = &PROGRESS(0);
  EACH_IMPORT(other, n) if (UNLIKELY(std::bit_cast<u32>(all[other]) - 1 >= ALL_STEPS) && (run_module(other), *throwing)) break;
  if (UNLIKELY(withheld_starts) && !*throwing) hand_over(withheld_starts + n);
  if (!*throwing && (PROGRESS(n).steps = *module ? 2 : ALL_STEPS, *module)) note_start(n), generated<V>(*module), part_initialized(n), verify_end(n);
  if (!*throwing) return hand_over(n), 0;
  if (!module_errors) module_errors = new_list(0);
  resize(V_P(module_errors), i64_max(LEN(module_errors), n + 1));
  return PROGRESS(n).has_failed = true, part_store(P_V(DATA(module_errors)) + 8 * n, UNTYPED(V, R_P(parts.thrown)));
}
static void prebuild_module(u32 n);
static V part_module(V n) {
  if (UNLIKELY(is_prebuilding)) return prebuild_module(n), 0;
  if (PROGRESS(n).steps && !PROGRESS(n).has_failed) return 0;
  TAIL counted<run_module>(n);
}
// The code of a closure, for a program that takes the wrapper of a module as a value.
static V part_module_wrapper(V f) { TAIL part_module(V_i64(CAPTURE(f, 0))); }

#include "structs.h"
#include "declared.h"

// Properties. Code that is not hot has no sites, only keys.

// A symbol, a BigInt or a very long string or view is taken for an object, for which no memo or site is found.
INLINE Body* quick_body(V v) { return check_alive(v), (Body*)(LIKELY(LEN(v) >= IMAGE) ? v + 4 : SHORT_TAG(v) == STRING_TAG ? parts.string_prototype + 4 : SHORT_TAG(v) <= BYTES_TAG ? v + 16 : v); }
// Or a hole. A private name that is missing is never remembered.
INLINE V remembered(V v, Key key) { return LIKELY(V_is_ref(v)) ? recall(is_packed(V_P(v)) ? body_of(V_P(v)) : quick_body(v), key) : HOLE; }
// The same after a lookup, unless that could run code. The key is an atom, and no length.
OUTLINE V look_up(V v, Key key) {
  if (V found = remembered(v, key); found != HOLE) return found;
  P start = start_of(v), o = start;
  i64 n = -1;
  if (const Field* f = field_of(o, key)) return read_field(o, *f);
  if (is_replaced(start, key)) return HOLE;
  for (; o; o = R_P(body_of(o)->proto)) {
    if (shape_of(o)->flags & EXOTIC) return HOLE;
    if ((n = find_own(o, key)) >= 0) break;
  }
  if (o && PROPERTIES(shape_of(o))[n].flags & ACCESSOR) return HOLE;
  return remember_read(start, key, o, n, false), o ? +SLOT(body_of(o), n) : 0;
}
// "v" is a reference.
OUTLINE V get_exotic(V v, V key, V site, V, V, V);
INLINE V look(V v, Key key) {
  Body* b = quick_body(v);
  Memo* m = first_memo(READS, LAYOUT(b), key);
  return LIKELY(is_for(m, LAYOUT(b), key)) ? value_by(m, b) : look_up(v, key);
}
// The same if the first memo has it, and otherwise a hole. This calls nothing.
INLINE V glance(V v, Key key) {
  Body* b = quick_body(v);
  Memo* m = first_memo(READS, LAYOUT(b), key);
  return LIKELY(is_for(m, LAYOUT(b), key)) ? value_by(m, b) : HOLE;
}
INLINE B lacks_private(V v, Key key) { return UNLIKELY(is_hidden(key)) && !dyn_has(v, key, false); }
INLINE V get_named(V v, Key key, Site* site) {
  return v < 2 ? complain(NOT_AN_OBJECT, v) : lacks_private(v, key) ? complain(NOT_BRANDED, v) : get_key(start_of(v), key, v, site);
}
// These have room for the arguments of a getter, so that they can jump to it.
#define SPARE V, V, V, V
COUNTED(get, V v, V key, V site, V, V, V) { return get_named(v, key, (Site*)site); }
OUTLINE V get_packed(V v, V key, V site, V, V, V) {
  if (V found = recent_field(V_P(v), key) ? HOLE : recall(body_of(V_P(v)), key); found != HOLE) return found;
  if (const Field* f = field_of(V_P(v), key)) return read_field(V_P(v), *f);
  TAIL through<get_counted>(v, key, site, 0, 0, 0);
}
// For good, since Object.prototype gets no keys in a sealed program.
INLINE B inherits_nothing(const Body* b, Key key) { return b->proto == object_prototype && is_sealed && !is_hidden(key) && shape_find(shape_of(R_P(object_prototype)), key) < 0; }
// The slow path starts over for a key that may be inherited.
INLINE B may_search_twice(const Body* b) { return SHAPE(b)->count <= 32 || (b->proto == object_prototype && is_sealed); }
COUNTED(get_inherited, V v, V key, SPARE) { return get_key(R_P(((Body*)(v + 4))->proto), key, v, 0); }
// Of a dictionary that is not worth memos. All with the same prototype share those of the prototype.
OUTLINE V get_without_memo(V v, V key, SPARE) {
  Body* b = (Body*)(v + 4);
  if (i64 n = shape_search(SHAPE(b), key); n >= 0) {
    if (V found = plain_value(b, n); LIKELY(found != HOLE)) return keep(v), found;
  } else if (!is_hidden(key)) {
    if (!b->proto) return 0;
    if (SHORT_TAG(V_P(b->proto)) == OBJECT_TAG) {
      if (V found = recall((Body*)R_P(b->proto + 4), key); LIKELY(found != HOLE)) return found;
      TAIL through<get_inherited_counted>(v, key, 0, 0, 0, 0);
    }
  }
  TAIL through<get_counted>(v, key, 0, 0, 0, 0);
}
// No memo has the key for this object, which has a Body of its own. That is true of most reads while a program starts.
OUTLINE V get_first(V v, V key, V site, V, V, V) {
  Body* b = (Body*)(v + 4);
  Shape* s = SHAPE(b);
  if (s->flags & EXOTIC) TAIL get_exotic(v, key, site, 0, 0, 0);
  if (UNLIKELY(s->flags & BUILTIN && replaced_members)) TAIL through<get_counted>(v, key, site, 0, 0, 0);
  if (goes_without_memo(READS, s, key)) TAIL get_without_memo(v, key, 0, 0, 0, 0);
  if (s->flags & UNIQUE || !may_search_twice(b)) TAIL through<get_counted>(v, key, site, 0, 0, 0);
  i64 n = search_by_address(s, key);
  if (n < 0 ? !inherits_nothing(b, key) : PROPERTIES(s)[n].flags & (+ACCESSOR | LAZY)) TAIL through<get_counted>(v, key, site, 0, 0, 0);
  remember_for_good(READS, b, key, n < 0 ? REALM->undefined : 8 * n, false);
  return keep(v), n < 0 ? 0 : +SLOT(b, n);
}
OUTLINE V get_rarely(V v, V key, V site, V, V, V) {
  if (Memo* m = V_is_ref(v) && !is_bodiless(V_P(v)) ? find_memo(READS, quick_body(v), key) : 0) {
    V found = value_by(m, quick_body(v));
    if (m->key == key && !site) return found;
    if (V getter = m->key != key ? +ELEMENT(found, 0) : 0; getter && !is_at_limit()) {
      state.call = 0;
      TAIL DIRECT(getter)(getter, v, 0, 0, 0, 0);
    }
  } else if (V_is_ref(v) && is_packed(V_P(v))) TAIL get_packed(v, key, site, 0, 0, 0);
  else if (is_tagged(v, OBJECT_TAG, OBJECT_TAG) && is_atom(key)) TAIL get_first(v, key, site, 0, 0, 0);
  else if (V found = v >= 2 && !V_is_ref(v) && !is_hidden(key) ? recall(body_of(start_of(v)), key) : HOLE; found != HOLE) return found;
  TAIL through<get_counted>(v, key, site, 0, 0, 0);
}
#define IF_REMEMBERED(v, key, found) \
  if (LIKELY(V_is_ref(v))) if (Body* body = quick_body(v); true) if (Memo* m = first_memo(READS, LAYOUT(body), key); LIKELY(is_for(m, LAYOUT(body), key))) if (V found = value_by(m, body); true)
// The same if the Body is right behind the header. What anything else has there is no shape.
#define IF_REMEMBERED_OF_OBJECT(v, key, found) \
  if (LIKELY(V_is_ref(v))) if (Body* body = (check_alive(v), (Body*)(v + 4)); true) if (Memo* m = first_memo(READS, LAYOUT(body), key); LIKELY(is_for(m, LAYOUT(body), key))) if (V found = value_by(m, body); true)
// One of the others in the row. Two that take turns would do nothing but trade places, so that is left to "find_memo" only now and then.
INLINE Memo* other_memo(Memo* first, u64 layout, Key key) {
  static u8 turn;
#pragma unroll
  for (u64 n = 1; n < 4; n++) if (Memo* m = beside(first, n); is_for(m, layout, key)) return __builtin_assume(m), LIKELY(turn += 16) ? m : 0;
  return 0;
}
INLINE Memo* any_memo(Access access, const Body* b, Key key) {
  Memo* first = first_memo(access, LAYOUT(b), key);
  return is_for(first, LAYOUT(b), key) ? first : other_memo(first, LAYOUT(b), key);
}
OUTLINE V get_again(V v, V key, SPARE) {
  if (LIKELY(V_is_ref(v))) if (Body* b = quick_body(v); Memo* m = any_memo(READS, b, key)) return value_by(m, b);
  TAIL get_rarely(v, key, 0, 0, 0, 0);
}
INLINE V part_get(V v, V key, SPARE) {
  IF_REMEMBERED_OF_OBJECT(v, key, found) return found;
  TAIL get_again(v, key, 0, 0, 0, 0);
}
// Some declared struct has this key, and the program does not observe.
static V part_get_declared(V v, V key, SPARE) {
  if (const Field* f = V_is_ref(v) ? recent_field(V_P(v), key) : 0) return value_in(V_P(v), *f);
  TAIL part_get(v, key, 0, 0, 0, 0);
}
// Where the profile has found it. The value need not wait for the check, and many keys share the lines of one shape.
static V part_get_field(V v, V key, V position, V, V, V) {
  if (Body* b = (Body*)(v + 4); LIKELY(is_tagged(v, OBJECT_TAG, OBJECT_TAG) && position < SHAPE(b)->count && UNTYPED(u64, PROPERTIES(SHAPE(b)) + position) == key)) return SLOT(b, position);
  TAIL get_rarely(v, key, 0, 0, 0, 0);
}
// The profile has seen one shape, of which the linker or "place_for" makes sure.
static V part_get_slot(V v, V key, V shape, V position, V, V) {
  if (Body* b = (Body*)(v + 4); LIKELY(V_is_ref(v) && b->shape == (u32)shape)) return SLOT(b, position);
  TAIL part_get(v, key, 0, 0, 0, 0);
}
// Only in a sealed program, where Object.prototype gets no keys.
static V part_get_absent(V v, V key, V shape, V, V, V) {
  if (LIKELY(V_is_ref(v) && LAYOUT(v + 4) == layout_of(shape, object_prototype))) return 0;
  TAIL part_get(v, key, 0, 0, 0, 0);
}
// A column has the positions of one key in many shapes. The low bits of a shape's address say which entry,
// and that is the address xor the position, or for ABSENT xor COLUMN_ABSENT. Generated code has missed.
INLINE i32& entry_for(V v, V column) { return ((i32*)column)[LEN(v) / 4 % COLUMN]; }
INLINE B wants_entry(V v, V column) { return is_tagged(v, OBJECT_TAG, HOST_FUNCTION_TAG) && (entry_for(v, column) == -1 || !(++site_misses % 16)); }
template<auto then> OUTLINE V fill_column(V v, V key, V column, V, V, V) {
  i32& entry = entry_for(v, column);
  i64 n = plain_position(SHAPE((Body*)(v + 4)), key, false);
  // Either way, it is no longer empty.
  entry = n == ABSENT ? LEN(v) ^ COLUMN_ABSENT : (u64)n < COLUMN_ABSENT ? LEN(v) ^ n : entry == -1 ? -2 : entry;
  if (Body* b = (Body*)(v + 4); then == part_get && !is_packed(V_P(v))) {
    if ((u64)n < COLUMN_ABSENT) return SLOT(b, n);
    if (n == ABSENT && SHAPE(b)->count <= MAX_SHARED_KEYS && inherits_nothing(b, key)) return 0;
  }
  TAIL then(v, key, 0, 0, 0, 0);
}
static V part_get_column(V v, V key, V column, V, V, V) {
  // The column has nothing to learn from a string, an array or a dictionary.
  IF_REMEMBERED(v, key, found) if ((V)body != v + 4 || SHAPE(body)->flags & UNIQUE || entry_for(v, column) == (i32)(LEN(v) ^ COLUMN_ABSENT)) return found;
  if (wants_entry(v, column)) TAIL fill_column<part_get>(v, key, column, 0, 0, 0);
  TAIL part_get(v, key, 0, 0, 0, 0);
}
COUNTED(instance, V target, V) { return P_V(dyn_instance(V_P(target))); }
// Where a function has it, behind `length` and `name`. Null unless it is there, and has been made.
constexpr u32 PROTOTYPE_AT = 2;
INLINE const Property* prototype_property(V f) {
  const Shape* s = SHAPE((Body*)(f + 4));
  const Property* p = PROPERTIES(s) + PROTOTYPE_AT;
  return LIKELY(s->count > PROTOTYPE_AT && p->key == REALM->prototype_key && !(p->flags & (+ACCESSOR | LAZY))) ? p : 0;
}
// Or a hole.
INLINE V own_prototype(V f) { return prototype_property(f) ? +SLOT((Body*)(f + 4), PROTOTYPE_AT) : HOLE; }
INLINE B fits(const Mold& mold, V target) { return mold.left && mold.target == target && (!mold.may_change || own_prototype(target) == mold.proto); }
template<Home home = IN_HEAP> INLINE V cast_in(Mold& mold) {
  // A collection empties the mold.
  auto [root, proto, room] = std::tuple { mold.root, mold.proto, +mold.room };
  return mold.left--, object_at(home == IN_HEAP ? alloc_by_bin(mold.bin) : alloc_in<home>(20 + 8 * room), root, room, with(), proto);
}
// Even the first one has room for the fields of its class.
template<Home home> INLINE V instance_with(V target, V proto, u32 fields) {
  Shape* above = shape_of(V_P(proto));
  if (UNLIKELY(!(above->flags & UNIQUE) || !above->declared)) above = make_unique(own_body(V_P(proto))), above->declared = declare_struct(target, V_P(proto));
  const Struct* s = above->declared == NO_STRUCT ? 0 : structs + above->declared;
  Mold made { target, s ? s->root : R(REALM->empty_shape), proto, i64_max(above->expected, s ? s->room : fields ?: 2), false, 0, MOLD_USES }, &mold = mold_of(target);
  above->credit = std::min(255u, above->credit + 1 + (mold.proto == proto && mold.left < MOLD_USES ? MOLD_USES - mold.left : 0));
  // There is nothing left to count.
  if (above->credit == 255) made.left = 255;
  if (const Property* p = above->credit > 4 && 20 + 8 * made.room <= MAX_SMALL && SHORT_TAG(target) == FUNCTION_TAG && !is_framed(target) && !is_framed(proto) ? prototype_property(target) : 0)
    made.may_change = !!(~p->flags & (READ_ONLY | PERMANENT)), made.bin = bin_of(20 + 8 * made.room), mold = made;
  return new_object<home>(made.root, made.room, with(), proto);
}
template<Home home> OUTLINE V instance_without_mold(V target, V fields) {
  V proto = look(target, REALM->prototype_key);
  if (UNLIKELY(!is_tagged(proto, OBJECT_TAG, OBJECT_TAG))) TAIL counted<instance_counted>(target, fields);
  return instance_with<home>(target, proto, fields);
}
template<Home home> static V new_instance(V target, V fields) {
  Mold& mold = mold_of(target);
  if (UNLIKELY(!fits(mold, target))) TAIL instance_without_mold<home>(target, fields);
  return cast_in<home>(mold);
}
constexpr auto part_instance = new_instance<IN_HEAP>;
static V part_get_accessor(V v, V key, SPARE) {
  if (LIKELY(V_is_ref(v))) if (Body* b = quick_body(v); true) if (Memo* m = first_memo(READS, LAYOUT(b), key); LIKELY(is_for(m, LAYOUT(b), key + UNUSUAL)))
    if (V getter = ELEMENT(value_by(m, b), 0); LIKELY(getter && !is_at_limit())) {
      state.call = 0;
      TAIL DIRECT(getter)(getter, v, 0, 0, 0, 0);
    }
  TAIL get_rarely(v, key, 0, 0, 0, 0);
}
// Such a site only ever finds the pair of an accessor.
static V part_get_accessor_at(V v, V site, SPARE) {
  Key key = ((Site*)site)->answer.key;
  if (Memo* m = is_tagged(v, OBJECT_TAG, HOST_FUNCTION_TAG) ? find_memo(READS, (Body*)(v + 4), key) : 0; m) {
    if (m->key == key) return value_by(m, (Body*)(v + 4));
    fill((Site*)site, m);
  }
  TAIL part_get_accessor(v, key, 0, 0, 0, 0);
}
OUTLINE V answer_site(V result, V site, V memo, V, V, V) { return refill_site((Site*)site, (Memo*)memo), result; }
static V part_get_at(V v, V site, SPARE) {
  Key key = ((Site*)site)->answer.key;
  if (LIKELY(V_is_ref(v))) if (Body* b = quick_body(v); true) if (Memo* m = first_memo(READS, LAYOUT(b), key); LIKELY(LAYOUT(m) == LAYOUT(b))) {
    if (LIKELY(m->key == key)) {
      if (wants_answer((Site*)site)) TAIL answer_site(value_by(m, b), site, (V)m, 0, 0, 0);
      return value_by(m, b);
    }
    if (V getter = m->key == key + UNUSUAL ? +ELEMENT(value_by(m, b), 0) : 0; getter && !is_at_limit()) {
      state.call = 0;
      TAIL DIRECT(getter)(getter, v, 0, 0, 0, 0);
    }
  }
  if (wants_answer((Site*)site)) TAIL get_rarely(v, key, site, 0, 0, 0);
  TAIL get_again(v, key, 0, 0, 0, 0);
}
// The site is for what the column cannot have.
static V part_get_column_at(V v, V site, V column, V, V, V) {
  if (wants_entry(v, column)) TAIL fill_column<part_get>(v, ((Site*)site)->answer.key, column, 0, 0, 0);
  TAIL part_get_at(v, site, 0, 0, 0, 0);
}

INLINE void fill_builtin_cell(V address) {
  BuiltinCell* cell = (BuiltinCell*)address;
  if (V holder = UNTYPED(V, R_P(cell->holder)); UNTYPED(V, cell) == HOLE && !is_hidden(cell->key) && dyn_state(holder) & BUILTIN) {
    if (Memo* m = find_memo(READS, body_of(V_P(holder)), cell->key); m && m->key == cell->key && is_own(m))
      STORED(cell) = value_by(m, body_of(V_P(holder))), cell->next = std::exchange(builtin_cells, address);
    else if (UNLIKELY(replaced_members)) fill_replaced_cell(cell, V_P(holder));
  }
}
// Reads a member of a built-in, and leaves it in the cell for the next time.
static V part_get_builtin(V v, V address, SPARE) {
  BuiltinCell* cell = (BuiltinCell*)address;
  // Without a profile, a method that strings have too is taken for theirs.
  if (UNTYPED(V, cell) != HOLE || is_tagged(v, ARRAY_TAG, BYTES_TAG) || (is_tagged(v, OBJECT_TAG, OBJECT_TAG) && !(SHAPE((Body*)(v + 4))->flags & BUILTIN))) TAIL part_get(v, cell->key, 0, 0, 0, 0);
  fill_builtin_cell(address);
  TAIL part_get(v, cell->key, 0, 0, 0, 0);
}

// What a recording build learns about each read. profile.ts has the other side.
// "usual" is the name of a shape and the position there. It gains a vote each time that it is seen, and loses one otherwise.
typedef struct Facts { u32 place, from, changes, kinds, position, callee; u64 usual; u32 votes, count; } Facts;
enum { OF_OBJECT = 1, OF_LIST = 2, OF_STRING = 4, OF_OTHER = 8, RUNS_CODE = 16, FINDS_CLOSURE = 32, OF_ARRAY = 64 };
enum { IS_OWN = 1 << 16, IS_ABSENT = 2 << 16, IS_ELSEWHERE = 4 << 16, HAS_MOVED = 8 << 16, IS_PACKED = 16 << 16 };
static u32 shortcut_of(V f);
// Two reads in one row would make a false claim about a shape, and no check for that would pass.
static Facts* row_at(u32 place, u32 from, B adds) {
  for (u32 n = 0; fact_rows && n < 64; n++) {
    Facts* at = fact_rows + (key_hash(place) + n) % FACT_ROWS;
    if (!at->place) return adds ? (at->from = from, at->place = place, at) : 0;
    if (at->place == place && at->from == from) return at;
  }
  return 0;
}
static Facts* facts_at(u64 pc, Key key) {
  // The build runs a recording program too.
  if (!fact_rows || state.counting.cause) return 0;
  static HashMap<u64, Facts*>* places = new HashMap<u64, Facts*>;
  return places->ensure(pc << 16 >> 16, [&]() -> Facts* {
    auto note = CallSpan::at(pc << 16 >> 16);
    return row_at((note.from * 251 + note.length) * 61 + (key.word < 256 ? key.word : name_of_key(key)) ?: 1, note.from, true);
  }).iterator->value;
}
INLINE void merge(u32& known, u32 seen) { known = !known || known == seen ? seen : ~0u; }
// Returns whether the usual one has been seen three times out of four.
static B vote(Facts* facts, u64 seen) {
  if (!(facts->count >> 31)) {
    if (facts->count++, (i32)facts->votes <= 0) facts->usual = seen;
    facts->votes += facts->usual == seen ? 1 : -1;
  }
  return 2 * facts->votes >= facts->count;
}
#include "packing.h"
// Unique shapes have no names. This mostly tells them apart, for reads that are to share a site.
static u32 likeness_of(const Shape* s) {
  u32 name = s->name > NOT_ASCENDING ? s->name : 0;
  for (u32 n = 0; s->flags & UNIQUE && n < std::min(s->count, 4u); n++) name = name_after(name, PROPERTIES(s)[n].key, 0);
  return name;
}
static u32 id_of_callee(V f) { return !is_function(f) ? ~0u : is_in_part(INFO(f)->direct + 1) ? ((PartInfo*)INFO(f))->id() : shortcut_of(f); }
static void note_shape(Facts* facts, V v, Key key, B writes, B may_lack) {
  Shape* s = is_tagged(v, OBJECT_TAG, HOST_FUNCTION_TAG) ? SHAPE((Body*)(v + 4)) : 0;
  if (s && (field_of(V_P(v), key) || (may_lack && is_bodiless(V_P(v))))) return facts->kinds |= IS_ELSEWHERE | IS_PACKED, (void)vote(facts, declaration_for(V_P(v)).name | ~0ul << 32);
  i64 n = s ? plain_position(s, key, writes) : -1;
  u32 claims = n < 0 ? 0 : CLAIMS_INSIDE * (writes && n == ABSENT ? is_of_struct(s) && s->count < structs[s->declared].room : has_slots_inside(s));
  if (n == ABSENT && !late_structs[s->declared] && !is_hidden(key)) {
    Inherited member = inherited_by(s, key);
    if (!member.is_plain) claims |= member.kind;
  }
  B is_of_class = writes ? claims == (CLAIMS_INSIDE | CLAIMS_NOTHING_ABOVE) : claims & CLAIMS_ABOVE;
  u64 slot = writes && n == ABSENT ? ABSENT + s->count : n;
  if (n == ABSENT && !may_lack) n = -1;
  facts->kinds |= n < 0 ? IS_ELSEWHERE : n == ABSENT ? IS_ABSENT : IS_OWN;
  if (s && n >= 0 && n != ABSENT && ((Body*)(v + 4))->slots != v + 20) facts->kinds |= HAS_MOVED;
  R proto = s && n < 0 ? body_of(V_P(v))->proto : R(0);
  // A store that adds the key notes where that will be.
  vote(facts, !s ? 0 : n >= 0 || is_of_class ? s->name | (slot | claims << 10) << 32 : likeness_of(s) + (proto ? likeness_of(shape_of(R_P(proto))) : 0) | ~0ul << 32);
}
INLINE B inherits_no(V v, Key key) { return is_tagged(v, OBJECT_TAG, OBJECT_TAG) && body_of(V_P(v))->proto == object_prototype && shape_find(shape_of(R_P(object_prototype)), key) < 0; }
OUTLINE void note_read(u64 pc, V v, Key key) {
  Facts* facts = facts_at(pc, key);
  if (!facts || v < 2 || lacks_private(v, key)) return;
  note_shape(facts, v, key, false, inherits_no(v, key)), note_field(facts, v, key, HOLE);
  V found = look_up(v, key);
  Body* b = body_of(start_of(v));
  i64 position = is_tagged(v, OBJECT_TAG, OBJECT_TAG) ? shape_find(SHAPE(b), key) : -1;
  // Each run has its own addresses.
  static u32* layouts = (u32*)calloc(FACT_ROWS, 4);
  u32 layout = b->shape.word + 5 * b->proto.word, last = std::exchange(layouts[facts - fact_rows], layout);
  facts->changes += last && last != layout;
  facts->kinds |= is_tagged(v, OBJECT_TAG, HOST_FUNCTION_TAG) ? OF_OBJECT : is_object(v) ? OF_LIST : is_text(v) ? OF_STRING : OF_OTHER;
  merge(facts->position, position < 0 || PROPERTIES(SHAPE(b))[position].flags ? ~0u : position + 1);
  if (found == HOLE && !plain_target(start_of(v))) {
    // The callee is then the getter.
    facts->kinds |= RUNS_CODE;
    Memo* m = find_memo(READS, b, key);
    if (!m || m->key == key) return;
    found = ELEMENT(value_by(m, b), 0);
  }
  facts->kinds |= found >= HEAP ? FINDS_CLOSURE : 0;
  merge(facts->callee, id_of_callee(found));
}
static V part_noting_callee(V f, V key) {
  Facts* facts = facts_at(OWN_RETURN_ADDRESS, key);
  if (!facts) return 0;
  facts->callee = vote(facts, id_of_callee(f) | (u64)(f >= STACK_BOTTOM) << 32) ? facts->usual : ~0u;
  return facts->kinds = facts->usual >> 32 ? FINDS_CLOSURE : 0;
}
static V part_count_block(V counters, V id) { return ((u32*)counters)[id] = (((u32*)counters)[id] + state.counting.step) | state.counting.bit, 0; }
static V part_count_call(V counters, V clock) { return ((u32*)counters)[-1] = ++*(u32*)clock, part_count_block(counters, 0); }
// See seen.ts. "key" is a small number that tells the operands of one place apart.
static V part_noting_value(V v, V key) {
  static u64 noise;
  Facts* facts = facts_at(OWN_RETURN_ADDRESS, key);
  u32 shift = 4 * (v < 16 ? v >= 2 : V_is_number(v) ? 2 : is_text(v) ? 3 + (v >= HEAP) : SHORT_TAG(v) == OBJECT_TAG ? 5 : SHORT_TAG(v) == ARRAY_TAG ? 6 : 7);
  noise = noise * 6364136223846793005 + 1;
  if (u32 logarithm = facts ? facts->kinds >> shift & 15 : 15; logarithm < 15 && std::countl_zero(noise) >= logarithm) facts->kinds += 1 << shift;
  return 0;
}
static V part_noting_get(V v, V key, SPARE) {
  note_read(OWN_RETURN_ADDRESS, v, key);
  TAIL get_rarely(v, key, 0, 0, 0, 0);
}
COUNTED(length, V v) {
  i64 count = has_tag(v, HOST_TAG, HOST_TAG) ? host_byte_count(id_of_handle(v)) : -1;
  return count > MAX_LENGTH ? f64_V(count) : get_named(v, REALM->length_key, 0);
}
// See proxies.h.
static V big_view_length(V);
OUTLINE V exotic_length(V v) {
  if (V length = big_view_length(v); length != HOLE) return length;
  TAIL counted<length_counted>(v);
}
INLINE JSC::JSArrayBufferView* plain_host_view(V handle);
OUTLINE V length_in_host(V v) {
  if (auto* view = plain_host_view(v)) return i64_V(view->lengthRaw());
  TAIL counted<length_counted>(v);
}
static V part_length(V v) {
  if (is_tagged(v, ARRAY_TAG, BYTES_TAG) ? !(SHAPE((Body*)(v + 16))->flags & IRREGULAR) : is_text(v)) return f64_V(LEN(v));
  if (is_tagged(v, OBJECT_TAG, OBJECT_TAG) || is_tagged(v, FUNCTION_TAG, FUNCTION_TAG)) IF_REMEMBERED(v, parts.length_key, found) return found;
  if (is_tagged(v, OBJECT_TAG, OBJECT_TAG) && SHAPE((Body*)(v + 4))->flags & EXOTIC) TAIL exotic_length(v);
  if (is_tagged(v, HOST_TAG, HOST_TAG)) TAIL length_in_host(v);
  if (Body* b = (Body*)(v + 16); is_plainly_sparse(v) && PROPERTIES(SHAPE(b))[0].key == REALM->far_key) return SLOT(b, 0);
  TAIL counted<length_counted>(v);
}
static V part_noting_length(V v) {
  if (Facts* facts = facts_at(OWN_RETURN_ADDRESS, parts.length_key)) facts->kinds |= is_text(v) ? OF_STRING : is_tagged(v, ARRAY_TAG, ARRAY_TAG) ? OF_ARRAY : is_tagged(v, ARRAY_TAG, BYTES_TAG) ? OF_LIST : OF_OTHER;
  TAIL part_length(v);
}
COUNTED(get_computed, V v, V name, SPARE) { return v < 2 ? complain(NOT_AN_OBJECT, v) : dyn_get_for(v, name, v); }
// The target of process.env is watched.
INLINE B lacks_variable(Key key) {
  Body* b = body_of(V_P(SLOT((Body*)R_P(environment + 4), 0)));
  return shape_search(SHAPE(b), key) < 0 && inherits_nothing(b, key);
}
// The name is in the image, and "v" has the tag of an ordinary object.
OUTLINE V get_by_atom(V v, V name, SPARE) {
  if (is_packed(V_P(v))) {
    if (const Field* f = field_of(V_P(v), name)) return list_field(V_P(v), f);
    if (V found = recall(body_of(V_P(v)), name); found != HOLE) return found;
  } else {
    if (Memo* m = find_memo(READS, (Body*)(v + 4), name)) {
      if (LIKELY(m->key == name)) return value_by(m, (Body*)(v + 4));
      TAIL get_rarely(v, name, 0, 0, 0, 0);
    }
    if (v == environment && is_plain_name(name) && lacks_variable(name)) return unset_variable(name) = name, 0;
    // It may also be a private name, a BigInt or an object.
    Key key = is_text(name) || is_tagged(name, SYMBOL_TAG, SYMBOL_TAG) ? key_of(name) : Key(0);
    if (key == name) TAIL get_first(v, key, 0, 0, 0, 0);
    if (V found = key & 1 ? get_unremembered(V_P(v), key) : HOLE; found != HOLE) return keep(v), found;
  }
  TAIL through<get_computed_counted>(v, name, 0, 0, 0, 0);
}
// The same for a string of the heap.
#include "dictionaries.h"
OUTLINE V search_by_heap_text(V v, V name, SPARE) {
  if (UNLIKELY(SHAPE((Body*)(v + 4))->flags & (EXOTIC ^ DECOY)) && v != environment) TAIL through<get_computed_counted>(v, name, 0, 0, 0, 0);
  Key atom = 0;
  if (V found = get_by_text(V_P(v), V_P(name), [&](Key key) { return atom = key, (V)HOLE; }); found != HOLE) return keep(v), found;
  if (!atom) TAIL through<get_computed_counted>(v, name, 0, 0, 0, 0);
  if (Memo* m = first_memo(READS, LAYOUT(v + 4), atom); LIKELY(is_for(m, LAYOUT(v + 4), atom))) return value_by(m, (Body*)(v + 4));
  TAIL get_by_atom(v, atom, 0, 0, 0, 0);
}
OUTLINE V get_by_recent_text(V v, V name, SPARE) {
  __builtin_assume(name < UPPER_END);
  Body* b = (Body*)(v + 4);
  if (Key key = recognized_key(name); key.word >= HEAP) {
    if (i64 n = guess_lasting_key(SHAPE(b), key, name); LIKELY(n >= 0)) return SLOT(b, n);
  } else if (key) {
    if (Memo* m = first_memo(READS, LAYOUT(b), key); LIKELY(is_for(m, LAYOUT(b), key))) return value_by(m, b);
    TAIL get_by_atom(v, key, 0, 0, 0, 0);
  }
  TAIL search_by_heap_text(v, name, 0, 0, 0, 0);
}
OUTLINE V get_by_heap_text(V v, V name, SPARE) {
  Body* b = (Body*)(v + 4);
  if (UNLIKELY(!gets_hash(name))) TAIL search_by_heap_text(v, name, 0, 0, 0, 0);
  if (i64 n = guess_text_key(SHAPE(b), name); n >= 0 && LIKELY(!(PROPERTIES(SHAPE(b))[n].flags & ACCESSOR))) return SLOT(b, n);
  TAIL get_by_recent_text(v, name, 0, 0, 0, 0);
}
OUTLINE V get_computed_rarely(V v, V name, SPARE) {
  // As in "table[text[n]]" at the end of the text.
  if (name < HOLE && V_is_ref(v)) name = P_V(to_string(name));
  // What the first memo of a row lacks.
  if (V found = is_tagged(v, FUNCTION_TAG, BYTES_TAG) && name - IMAGE < CODE - IMAGE && name != parts.length_key ? recall(quick_body(v), name) : HOLE; found != HOLE) return found;
  if (V found = get_quickly(v, name); LIKELY(found != HOLE)) return found;
  if (is_plain_list(v) && is_text(name) && (u64)short_index(V_P(name)) < MAX_LENGTH) return 0;
  TAIL through<get_computed_counted>(v, name, 0, 0, 0, 0);
}
// Where the indices of ordinary objects were last found. The key there decides, so an entry may be wrong.
static u16 index_positions[2048];
INLINE u16& last_position(Shape* s, u64 index) { return index_positions[(((u32)P_R((P)s) * 0x9e3779b1u >> 21) + index) % std::size(index_positions)]; }
// As find_index, but it does not search.
INLINE i64 guess_index(Shape* s, u64 index) {
  auto is_at = [&](u64 n) __attribute__((always_inline)) { return n < s->count && PROPERTIES(s)[n].key.word == 2 * index + 1 && !PROPERTIES(s)[n].flags; };
  if (is_at(index)) return index;
  if (s->count <= std::size(index_positions) && is_at(last_position(s, index))) return last_position(s, index);
  // They may be in order behind some names.
  u64 from_end = s->count ? s->count - 1 + index - (PROPERTIES(s)[s->count - 1].key.word >> 1) : 0;
  return is_at(from_end) ? (i64)from_end : -1;
}
// An integer that is no element of "v", and fits a key.
OUTLINE V get_by_integer(V v, V name, u64 integer, V, V, V) {
  if (is_plainly_sparse(v)) if (V found = get_far(V_P(v), integer); found != HOLE) return keep(v), found;
  if (V found = get_unremembered(start_of(v), 2 * integer + 1); LIKELY(found != HOLE)) return keep(v), found;
  TAIL get_computed_rarely(v, name, 0, 0, 0, 0);
}
// See proxies.h.
OUTLINE V get_exotic_element(V v, V name, u64 index, V, V, V);
static B set_exotic_element(V v, u64 index, V value);
OUTLINE V search_numbered(V v, V name, u64 index, V, V, V) {
  Shape* s = shape_of(V_P(v));
  if (s->flags & EXOTIC) TAIL get_exotic_element(v, name, index, 0, 0, 0);
  i64 at = s->has_heap_keys && !(s->flags & UNIQUE) && !(known_summary(s) & WATCHED) ? -1 : shape_find(s, 2 * index + 1);
  // The collector would take two larger positions for an address.
  if (at >= 0 && s->count <= std::size(index_positions)) last_position(s, index) = at;
  if (at >= 0 && !PROPERTIES(s)[at].flags) return SLOT(body_of(V_P(v)), at);
  if (at < 0 && body_of(V_P(v))->proto == REALM->object && !state.list_flags && !(s->flags & EXOTIC)) return 0;
  if (V found = at < 0 && !(s->flags & EXOTIC) ? get_unremembered(R_P(body_of(V_P(v))->proto), 2 * index + 1) : HOLE; found != HOLE) return keep(v), found;
  TAIL get_computed_rarely(v, name, 0, 0, 0, 0);
}
// A typed array may be the engine's because it is long.
INLINE u8* host_byte_at(V v, V name) {
  auto* view = plain_host_view(v);
  u64 n = V_i64(name);
  return LIKELY(view && view->type() == JSC::Uint8ArrayType && n < view->lengthRaw() && i64_V(n) == name) ? (u8*)view->vector() + n : nullptr;
}
OUTLINE V get_in_host(V v, V name, SPARE) {
  if (V found = i64_V(V_i64(name)) == name ? host_element(V_P(v), V_i64(name)) : HOLE; found != HOLE) return found;
  TAIL get_computed_rarely(v, name, 0, 0, 0, 0);
}
OUTLINE V get_numbered(V v, V name, SPARE) {
  if (u64 n = V_i64(name); V_is_ref(v) && fits_key(n) && i64_V(n) == name) {
    if (TAG(V_P(v)) == OBJECT_TAG) {
      if (n >= MAX_LENGTH) TAIL get_by_integer(v, name, n, 0, 0, 0);
      if (i64 at = guess_index(shape_of(V_P(v)), n); at >= 0) return SLOT(body_of(V_P(v)), at);
      TAIL search_numbered(v, name, n, 0, 0, 0);
    }
    if (is_tagged(v, ARRAY_TAG, ARRAY_TAG)) {
      if (n < MAX_LENGTH && (n >= LEN(v) || ELEMENT(v, n) == HOLE) && !(list_flags(V_P(v)) & IRREGULAR)) return 0;
      TAIL get_by_integer(v, name, n, 0, 0, 0);
    }
    if (is_text(v)) {
      if (n >= LEN(v)) TAIL get_by_integer(v, name, n, 0, 0, 0);
      if (P unit = is_rope(v) ? 0 : ready_unit(str_code(V_P(v), n))) return P_V(unit);
    }
  }
  // An index of a long string may be no integer key.
  if (u64 n = V_i64(name); is_text(v) && n < LEN(v) && i64_V(n) == name && !is_rope(v))
    if (P unit = ready_unit(str_code(V_P(v), n))) return P_V(unit);
  TAIL get_computed_rarely(v, name, 0, 0, 0, 0);
}
// Of process.env.
OUTLINE V get_variable(V v, V name, SPARE) {
  if (unset_variable(name) == name) return 0;
  IF_REMEMBERED(v, name, found) {
    if (m->where == REALM->undefined) unset_variable(name) = name;
    return found;
  }
  TAIL get_by_atom(v, name, 0, 0, 0, 0);
}
static V part_get_computed(V v, V name, SPARE) {
  if (UNLIKELY(!V_is_ref(v))) TAIL get_computed_rarely(v, name, 0, 0, 0, 0);
  if (check_alive(v); LIKELY(name - IMAGE < CODE - IMAGE)) {
    if (UNLIKELY(v == environment)) TAIL get_variable(v, name, 0, 0, 0, 0);
    IF_REMEMBERED_OF_OBJECT(v, name, found) return found;
    if (SHORT_TAG(v) == OBJECT_TAG) {
      if (Memo* m = other_memo(first_memo(READS, LAYOUT(v + 4), name), LAYOUT(v + 4), name)) return value_by(m, (Body*)(v + 4));
      TAIL get_by_atom(v, name, 0, 0, 0, 0);
    }
    if (name != parts.length_key) IF_REMEMBERED(v, name, found) return found;
    TAIL get_computed_rarely(v, name, 0, 0, 0, 0);
  }
  if (!V_is_number(name)) {
    if (UNLIKELY(SHORT_TAG(v) != OBJECT_TAG || !is_text(name))) TAIL get_computed_rarely(v, name, 0, 0, 0, 0);
    if (EXTRA(name) >> 3 && !(SHAPE((Body*)(v + 4))->flags & UNIQUE)) TAIL get_by_recent_text(v, name, 0, 0, 0, 0);
    TAIL get_by_heap_text(v, name, 0, 0, 0, 0);
  }
  if (u64 n = V_i64(name); is_tagged(v, ARRAY_TAG, ARRAY_TAG) && n < LEN(v) && i64_V(n) == name && ELEMENT(v, n) != HOLE) return ELEMENT(v, n);
  if (u64 n = V_i64(name); is_tagged(v, I8_TAG, BYTES_TAG) && n < LEN(v) && i64_V(n) == name) return typed_get(V_P(v), n);
  if (is_tagged(v, HOST_TAG, HOST_TAG)) {
    if (u8* byte = host_byte_at(v, name)) return i64_V(*byte);
    TAIL get_in_host(v, name, 0, 0, 0, 0);
  }
  TAIL get_numbered(v, name, 0, 0, 0, 0);
}
// It notes the usual tag of what is indexed in place of a position, or 0 for a name. The kind only says whether there has ever been no such element.
// In place of the changes there is a bit for each tag of a list or a typed array that has had an index, and one for all else.
static void note_index(u64 pc, V v, V name, Key key, V value = HOLE) {
  Facts* facts = facts_at(pc, key);
  if (!facts || !V_is_ref(v)) return;
  note_field(0, v, name < HEAP && is_text(name) ? name : 0, value);
  facts->position = vote(facts, 1 + V_is_number(name) * SHORT_TAG(v)) ? facts->usual : ~0u;
  facts->changes |= V_is_number(name) && is_tagged(v, ARRAY_TAG, BYTES_TAG) ? 2 << (SHORT_TAG(v) - ARRAY_TAG) : 1;
  u64 n = V_i64(name);
  B is_inside = (is_text(v) || is_tagged(v, ARRAY_TAG, BYTES_TAG)) && i64_V(n) == name && n < LEN(v);
  if (!is_inside || (is_tagged(v, ARRAY_TAG, ARRAY_TAG) && ELEMENT(v, n) == HOLE)) facts->kinds |= OF_OTHER;
}
static V part_noting_get_computed(V v, V name, SPARE) {
  note_index(OWN_RETURN_ADDRESS, v, name, 0);
  TAIL part_get_computed(v, name, 0, 0, 0, 0);
}
COUNTED(get_for, V v, V name, V receiver) { return dyn_get_for(v, name, receiver); }
static V part_get_for(V v, V name, V receiver) {
  if (name - IMAGE < CODE - IMAGE && name != parts.length_key) IF_REMEMBERED(v, name, found) return found;
  TAIL counted<get_for_counted>(v, name, receiver);
}
INLINE B store_by(const Answer* a, Body* b, V value) {
  if (UNLIKELY(a->offset >= 8 * (b->room >> 1))) return false;
  if (!a->mask) return part_store(b->slots + a->offset, value), true;
  set_shape(b, a->mask);
  return STORED(R_P(b->slots) + a->offset) = value, true;
}
INLINE B store_by(const Memo* m, Body* b, V value) {
  u32 where = m->where;
  Address slots = b->slots;
  if (is_own(m)) return LIKELY(where / 4 + 1 < b->room) && (part_store(slots + where, value), true);
  u32 count = SHAPE(b)->count;
  return LIKELY(2 * count + 1 < b->room) && (set_shape(b, where), part_store(slots + 8 * count, value), true);
}
template<B defines, B has_site, B quiet> INLINE V store_counted(V v, V where, V value) {
  Key key = has_site ? +((Site*)where)->answer.key : where;
  if (v < 2 || (!defines && lacks_private(v, key))) return complain(v < 2 ? NOT_AN_OBJECT : NOT_BRANDED, v);
  is_quiet = quiet;
  return set_key(v, key, value, defines, has_site ? (Site*)where : 0), is_quiet = false;
}
template<B has_site, B quiet> OUTLINE V store_packed(V v, V where, V value) {
  if (const Field* f = field_of(V_P(v), has_site ? +((Site*)where)->answer.key : where); LIKELY(f && write_field(V_P(v), *f, value))) return 0;
  TAIL counted<store_counted<false, has_site, quiet>>(v, where, value);
}
// The memo is for this object, which lacks the room.
OUTLINE V store_growing(V v, V memo, V value) {
  Answer answer = store_answer((Memo*)memo);
  return store_as(&answer, (Body*)(v + 4), value), keep(v), 0;
}
INLINE V call_on(V f, V self, u64 count, const V* args, V target);
COUNTED(setter, V v, V setter, V value) { return call_on(setter, v, 1, &value, 0), 0; }
// A stale word in the frames that allocate would keep the last such array through the collection for the next one.
COUNTED(lengthen, V v, V length, V) {
  scrub_stack();
  [[clang::noinline]] set_length(V_P(v), length);
  return keep(v), 0;
}
// The result of a match, a list of nodes with its position, or the length.
template<B defines, B has_site, B quiet> OUTLINE V store_in_array(V v, V where, V value) {
  Body* b = (Body*)(v + 16);
  Key key = has_site ? +((Site*)where)->answer.key : where;
  if (key == parts.length_key) {
    if (u64 n = V_i64(value); !defines && !list_flags(V_P(v)) && n <= LEN(v) && i64_V(n) == value) return resize(V_P(v), n), keep(v), 0;
    else if (!defines && b->shape == REALM->empty_shape && n > FREELY_PADDED && n <= MAX_PADDED && i64_V(n) == value) TAIL counted<lengthen_counted>(v, n, value);
  } else if (Memo* m = first_memo(STORES, LAYOUT(b), key); is_for(m, LAYOUT(b), key + UNUSUAL * defines)) {
    Answer answer = store_answer(m);
    return store_as(&answer, b, value), keep(v), 0;
  }
  TAIL counted<store_counted<defines, has_site, quiet>>(v, where, value);
}
template<B defines, B has_site, B quiet = false> static V store_named(V v, V where, V value) {
  if (LIKELY(is_tagged(v, OBJECT_TAG, HOST_FUNCTION_TAG))) {
    Body* b = (Body*)(v + 4);
    Site* site = (Site*)where;
    if (has_site && LIKELY(applies(&site->answer, b) && store_by(&site->answer, b, value))) return 0;
    Key key = has_site ? +site->answer.key : where;
    if (Memo* m = first_memo(STORES, LAYOUT(b), key); LIKELY(is_for(m, LAYOUT(b), key + UNUSUAL * defines))) {
      if (LIKELY(store_by(m, b, value))) return has_site && wants_answer(site) ? answer_site(0, where, (V)m, 0, 0, 0) : 0;
      TAIL store_growing(v, (V)m, value);
    }
    if (!defines && is_packed(V_P(v))) TAIL store_packed<has_site, quiet>(v, where, value);
    // As in `set_key`.
    if (Memo* m = first_memo(READS, LAYOUT(b), key); !defines && is_for(m, LAYOUT(b), key + UNUSUAL) && SHORT_TAG(v) == OBJECT_TAG && !(SHAPE(b)->flags & (EXOTIC | BUILTIN)))
      if (V setter = ELEMENT(value_by(m, b), 1)) TAIL counted<setter_counted>(v, setter, value);
  } else if (is_tagged(v, ARRAY_TAG, ARRAY_TAG)) TAIL store_in_array<defines, has_site, quiet>(v, where, value);
  TAIL counted<store_counted<defines, has_site, quiet>>(v, where, value);
}
constexpr auto part_set = store_named<false, false>, part_set_at = store_named<false, true>, part_define = store_named<true, false>, part_define_at = store_named<true, true>;
COUNTED(set_computed, V v, V name, V value) { return v < 2 ? complain(NOT_AN_OBJECT, v) : (dyn_set(v, name, value, false), 0); }
OUTLINE V set_typed(V v, V n, V value) { return typed_set(V_P(v), n, V_f64(value)), 0; }
template<auto otherwise> OUTLINE V set_packed_element(V v, V name, V value) {
  if (const Field* f = field_of(V_P(v), name); f && write_field(V_P(v), *f, value)) return 0;
  TAIL counted<otherwise>(v, name, value);
}
template<auto otherwise> static V set_element(V v, V name, V value);
// A store that leaves so few holes does not make an array sparse.
constexpr u64 MAX_SKIPPED = 16;
OUTLINE V set_behind_end(V list, u64 n, V value) {
  if (UNLIKELY(!list_takes(V_P(list), n + 1 - LEN(list)))) TAIL counted<too_long<V, V, V>>(0ul, 0ul, 0ul);
#pragma clang loop vectorize(disable) unroll(disable)
  for (u64 at = LEN(list); at < n; at++) UNTYPED(V, DATA(list) + 8 * at) = HOLE;
  return ELEMENT(list, n) = value, LEN(list) = n + 1, 0;
}
// As in a for...in.
template<auto otherwise> OUTLINE V set_spelled_element(V v, V name, V value) {
  u64 n = short_index(V_P(name));
  if (n < MAX_LENGTH && !list_flags(V_P(v))) [[clang::noinline]] TAIL set_element<otherwise>(v, i64_V(n), value);
  TAIL counted<otherwise>(v, name, value);
}
template<auto otherwise> OUTLINE V set_by_integer(V v, V name, V value) {
  if (append_index((Body*)(v + 4), V_i64(name), value) || LIKELY(set_unremembered((Body*)(v + 4), 2 * V_i64(name) + 1, value, false)) || set_exotic_element(v, V_i64(name), value)) return keep(v), 0;
  TAIL counted<otherwise>(v, name, value);
}
// After an assignment. If that has added a lasting key to a shared shape, it gets a memo.
// That is only for plain objects. Other prototypes may be new each time, like the scopes of an interpreter, and watching them would cost more than it saves.
INLINE void note_lasting_addition(V v, const Body& before) {
  Shape* s = SHAPE((Body*)(v + 4));
  if ((before.proto && before.proto != REALM->object) || s->flags || s->parent != before.shape || has_ended_additions) return;
  Key key = PROPERTIES(s)[s->count - 1].key;
  // An array may have the same layout. And in a memo, the word of an upper key would pass for the definition of a lower one.
  if (!key_on_heap(key) || may_be_index(key) || key & UNUSUAL || find_memo(STORES, &before, key)) return;
  if (Shape* above = shape_of(R_P(REALM->object)); !above->has_heap_keys && !(above->flags & EXOTIC))
    watch_up_to(V_P(v), 0), remember_for_good(STORES, &before, key, ((Body*)(v + 4))->shape.word, false);
}
// "v" has the tag of an ordinary object.
template<auto otherwise, B is_shared = false> OUTLINE V search_and_set_by_text(V v, V name, V value) {
  Key atom = 0;
  Body* b = (Body*)(v + 4);
  if (Body before { b->shape, b->proto }; set_by_text(b, V_P(name), value, false, atom)) {
    if (is_shared) note_lasting_addition(v, before);
    return keep(v), 0;
  }
  if (atom) TAIL set_element<otherwise>(v, atom, value);
  TAIL counted<otherwise>(v, name, value);
}
template<auto otherwise> OUTLINE V set_by_heap_text(V v, V name, V value) {
  Body* b = (Body*)(v + 4);
  if (UNLIKELY(!gets_hash(name))) TAIL search_and_set_by_text<otherwise>(v, name, value);
  if (SHAPE(b)->flags) {
    if (i64 n = guess_text_key(SHAPE(b), name); n >= 0 && LIKELY(is_changeable(SHAPE(b)) && replace_plainly(b, n, value))) return 0;
  } else if (Key key = recognized_key(name)) {
    if (Memo* m = first_memo(STORES, LAYOUT(b), key); is_for(m, LAYOUT(b), key)) {
      if (LIKELY(store_by(m, b, value))) return 0;
      TAIL store_growing(v, (V)m, value);
    }
    if (key.word < HEAP) [[clang::noinline]] TAIL set_element<otherwise>(v, key, value);
    if (i64 n = guess_lasting_key(SHAPE(b), key, name); n >= 0 && LIKELY(n < b->room >> 1)) return part_store(b->slots + 8 * n, value);
    TAIL search_and_set_by_text<otherwise, true>(v, name, value);
  }
  TAIL search_and_set_by_text<otherwise>(v, name, value);
}
template<auto otherwise> OUTLINE V set_in_host(V v, V name, V value) {
  if (i64_V(V_i64(name)) == name && V_is_number(value) && host_set_byte(V_P(v), V_i64(name), V_f64(value))) return 0;
  TAIL counted<otherwise>(v, name, value);
}
template<auto otherwise> OUTLINE V set_numbered(V v, V name, V value) {
  if (u64 n = V_i64(name); has_tag(v, OBJECT_TAG, OBJECT_TAG) && n < MAX_LENGTH && i64_V(n) == name && !dyn_state(v))
    if (i64 at = guess_index(shape_of(V_P(v)), n); at >= 0) return part_store(body_of(V_P(v))->slots + 8 * at, value);
  if (i64 n = V_i64(name); is_tagged(v, OBJECT_TAG, OBJECT_TAG) && i64_V(n) == name && fits_key(n)) TAIL set_by_integer<otherwise>(v, name, value);
  if (!is_tagged(v, HOST_TAG, HOST_TAG)) TAIL counted<otherwise>(v, name, value);
  if (u8* byte = i64_V(V_i64(value)) == value && fits_key(V_i64(value) >> 8) ? host_byte_at(v, name) : nullptr) return *byte = V_i64(value), 0;
  TAIL set_in_host<otherwise>(v, name, value);
}
template<auto otherwise> OUTLINE V set_other_element(V v, V name, V value) {
  if (is_text(name) && is_tagged(v, OBJECT_TAG, OBJECT_TAG)) TAIL set_by_heap_text<otherwise>(v, name, value);
  if (u64 n = V_i64(name); LIKELY(is_tagged(v, ARRAY_TAG, BYTES_TAG) && i64_V(n) == name)) {
    if (SHORT_TAG(v) == ARRAY_TAG && !list_flags(V_P(v))) {
      if (n < LEN(v)) return V_is_number(value) ? UNTYPED(V, DATA(v) + 8 * n) = value, 0 : part_store(P_V(DATA(v)) + 8 * n, value);
      if (n == LEN(v) && n < EXTRA(v) >> 2) return ELEMENT(v, n) = value, LEN(v) = n + 1, 0;
      if (n - LEN(v) <= MAX_SKIPPED && n < 1 << 17) TAIL set_behind_end(v, n, value);
    } else if (SHORT_TAG(v) >= I8_TAG && n < LEN(v) && V_is_number(value)) TAIL set_typed(v, n, value);
  } else if (V_is_number(name)) TAIL set_numbered<otherwise>(v, name, value);
  else if (is_tagged(v, ARRAY_TAG, ARRAY_TAG) && is_text(name)) TAIL set_spelled_element<otherwise>(v, name, value);
  TAIL counted<otherwise>(v, name, value);
}
template<auto otherwise> static V set_element(V v, V name, V value) {
  if (UNLIKELY(name - IMAGE >= CODE - IMAGE) || UNLIKELY(!is_tagged(v, OBJECT_TAG, OBJECT_TAG))) TAIL set_other_element<otherwise>(v, name, value);
  Body* b = (Body*)(v + 4);
  if (Memo* m = first_memo(STORES, LAYOUT(b), name); LIKELY(is_for(m, LAYOUT(b), name)) || (m = other_memo(m, LAYOUT(b), name))) {
    if (LIKELY(store_by(m, b, value))) return 0;
    TAIL store_growing(v, (V)m, value);
  }
  if (is_packed(V_P(v))) TAIL set_packed_element<otherwise>(v, name, value);
  TAIL counted<otherwise>(v, name, value);
}
constexpr auto part_set_computed = set_element<set_computed_counted>;
// Of sloppy code.
constexpr auto part_offer = store_named<false, false, true>, part_offer_at = store_named<false, true, true>;
template<auto store> static V store_declared(V v, V key, V value) {
  if (const Field* f = V_is_ref(v) ? recent_field(V_P(v), key) : 0; f && LIKELY(f->size && !f->is_read_only && is_of_type(value, f->type))) return put_in(V_P(v), *f, value), 0;
  TAIL store(v, key, value);
}
constexpr auto part_set_declared = store_declared<part_set>, part_offer_declared = store_declared<part_offer>;
// Its place differs from that of a read in the same expression.
template<auto store, B defines> static V noting_named_store(V v, V key, V value) {
  if (Facts* facts = facts_at(OWN_RETURN_ADDRESS, name_of_key(key) << 1 | 1)) note_shape(facts, v, key, true, defines), note_field(defines ? 0 : facts, v, key, value);
  TAIL store(v, key, value);
}
constexpr auto part_noting_set = noting_named_store<part_set, false>, part_noting_offer = noting_named_store<part_offer, false>, part_noting_define = noting_named_store<part_define, true>;
static V part_noting_fields(V v, V key, V fields) {
  Facts* facts = facts_at(OWN_RETURN_ADDRESS, key);
  Shape *s = shape_of(V_P(v)), *keys = (Shape*)fields;
  B fits = is_of_struct(s) && s->count + keys->count <= structs[s->declared].room;
  for (u32 n = 0; fits && n < keys->count; n++) fits = shape_find(s, PROPERTIES(keys)[n].key) < 0;
  if (facts) vote(facts, fits ? s->name | (u64)(ABSENT + s->count | CLAIMS_INSIDE << 10) << 32 : 0);
  return 0;
}
template<B defines> INLINE V store_spare(V v, V key, V value, V, V) { return store_counted<defines, false, false>(v, key, value); }
static V part_set_slot(V v, V key, V value, V shape, V position) {
  if (Body* b = (Body*)(v + 4); LIKELY(V_is_ref(v) && b->shape == (u32)shape)) return part_store(b->slots + 8 * position, value);
  TAIL counted<store_spare<false>>(v, key, value, 0ul, 0ul);
}
// Defines a key of an object. The profile has seen that lead to the shape "next".
static V part_extend(V v, V key, V value, V next, V position) {
  Body* b = (Body*)(v + 4);
  if (UNLIKELY(((Shape*)next)->parent != b->shape || !b->shape || ((Shape*)next)->count != position + 1 || position >= b->room >> 1)) TAIL counted<store_spare<true>>(v, key, value, 0ul, 0ul);
  return set_shape(b, next), SLOT(b, position) = value;
}
COUNTED(offer_computed, V v, V name, V value) { return v < 2 ? complain(NOT_AN_OBJECT, v) : (dyn_offer(v, name, value), 0); }
constexpr auto part_offer_computed = set_element<offer_computed_counted>;
template<auto store> static V noting_store(V v, V name, V value) {
  note_index(OWN_RETURN_ADDRESS, v, name, 0, value);
  TAIL store(v, name, value);
}
constexpr auto part_noting_set_computed = noting_store<part_set_computed>, part_noting_offer_computed = noting_store<part_offer_computed>;
// The site of a computed key is for the first symbol that it meets. Until then, its key is the empty string and it has no answer.
INLINE B is_site_for(V site, V v, V name) {
  Key& key = ((Site*)site)->answer.key;
  if (!is_tagged(name, SYMBOL_TAG, SYMBOL_TAG) || !is_tagged(v, OBJECT_TAG, FUNCTION_TAG)) return false;
  if (UNLIKELY(key != name) && SHORT_TAG((V)key) != SYMBOL_TAG) key = name;
  return key == name;
}
static V part_get_by_symbol(V v, V name, V site, V, V, V) {
  if (UNLIKELY(name >= HEAP)) TAIL part_get_computed(v, name, 0, 0, 0, 0);
  if (LIKELY(name == ((Site*)site)->answer.key && ((Site*)site)->next && is_tagged(v, OBJECT_TAG, OBJECT_TAG)))
    if (Memo* m = first_memo(READS, LAYOUT(v + 4), name); LIKELY(is_for(m, LAYOUT(v + 4), name))) {
      if (wants_answer((Site*)site)) TAIL answer_site(value_by(m, (Body*)(v + 4)), site, (V)m, 0, 0, 0);
      return value_by(m, (Body*)(v + 4));
    }
  if (is_site_for(site, v, name)) TAIL part_get_at(v, site, 0, 0, 0, 0);
  TAIL part_get_computed(v, name, 0, 0, 0, 0);
}
template<auto at_site, auto computed> static V store_by_symbol(V v, V name, V value, V site) {
  B fits = is_site_for(site, v, name);
  // A tail call needs the same parameters. These ignore the last one.
  void* store = fits ? (void*)at_site : (void*)computed;
  asm("" : "+r"(store));
  TAIL ((V (*)(V, V, V, V))store)(v, fits ? site : name, value, 0);
}
constexpr auto part_set_by_symbol = store_by_symbol<part_set_at, part_set_computed>, part_offer_by_symbol = store_by_symbol<part_offer_at, part_offer_computed>;
ONLY_COUNTED(define_computed, V v, V name, V value) { return dyn_set(v, name, value, true), 0; }
// Whether a memo would tell if "v" has this name of the image.
INLINE B suits_memo(V v, V name) { return is_tagged(v, OBJECT_TAG, OBJECT_TAG) || is_tagged(v, FUNCTION_TAG, FUNCTION_TAG) || (is_tagged(v, ARRAY_TAG, ARRAY_TAG) && name != parts.length_key); }
INLINE void remember_if_suited(V v, V name) {
  // A lookup would make the name or the prototype of a function.
  B may_be_lazy = is_function(v) && (name == parts.name_key || name == REALM->prototype_key);
  if (suits_memo(v, name) && name < HEAP && name != parts.length_key && !may_be_lazy && (is_text(name) ? *DATA(name) > '9' || *DATA(name) == '$' : is_tagged(name, SYMBOL_TAG, SYMBOL_TAG))) look_up(v, name);
}
COUNTED(has, V v, V name, SPARE) {
  if (name - IMAGE < CODE - IMAGE && V_is_ref(v) && !parts.observations && field_of(V_P(v), name)) return true;
  remember_if_suited(v, name);
  return dyn_has(v, name, false);
}
static V part_has(V v, V name, SPARE);
// The name is a string or a number, and "v" has the tag of an ordinary object.
OUTLINE V has_unremembered(V v, V name, SPARE) {
  Body* b = (Body*)(v + 4);
  B is_by_text = on_heap(name) && !(SHAPE(b)->flags & EXOTIC);
  if (is_by_text && (guess_text_key(SHAPE(b), name) >= 0 || find_heap_key(SHAPE(b), V_P(name)) >= 0)) return keep(v), true;
  Key key = (is_by_text ? recognized_key(name) : Key(0)) ?: key_of(name);
  P start = is_by_text && key_on_heap(key) ? R_P(b->proto) : V_P(v);
  if (is_atom(key) && key != name) TAIL part_has(v, key, 0, 0, 0, 0);
  if (!is_atom(key) || goes_without_memo(READS, SHAPE((Body*)(v + 4)), key))
    if (V answer = search_chain(start, key, [](Body*, u32) { return 1ul; }, [] { return 0ul; }, [] { return (V)HOLE; }); LIKELY(answer != HOLE)) return keep(v), answer;
  TAIL through<has_counted>(v, name, 0, 0, 0, 0);
}
OUTLINE V has_rarely(V v, V name, SPARE) {
  if (V_is_number(name) && is_tagged(v, ARRAY_TAG, ARRAY_TAG)) if (u64 n = V_i64(name); n < LEN(v) && i64_V(n) == name && ELEMENT(v, n) != HOLE) return true;
  if (name - IMAGE < CODE - IMAGE && suits_memo(v, name))
    if (Memo* m = find_memo(READS, body_of(V_P(v)), name)) return m->where != REALM->undefined;
  if (is_tagged(v, OBJECT_TAG, OBJECT_TAG) && (is_text(name) || V_is_number(name))) TAIL has_unremembered(v, name, 0, 0, 0, 0);
  TAIL through<has_counted>(v, name, 0, 0, 0, 0);
}
static V part_has(V v, V name, SPARE) {
  if (LIKELY(name - IMAGE < CODE - IMAGE)) if (LIKELY(V_is_ref(v)) && (check_alive(v), LIKELY((SHORT_TAG(v) | 2) == FUNCTION_TAG)))
    if (Memo* m = first_memo(READS, LAYOUT(v + 4), name); LIKELY(is_for(m, LAYOUT(v + 4), name))) return m->where != REALM->undefined;
  TAIL has_rarely(v, name, 0, 0, 0, 0);
}
static V part_has_column(V v, V key, V column, V, V, V) {
  if (wants_entry(v, column)) TAIL fill_column<part_has>(v, key, column, 0, 0, 0);
  TAIL part_has(v, key, 0, 0, 0, 0);
}
static V part_noting_has(V v, V name, SPARE) {
  if (Facts* facts = name < HEAP && is_text(name) ? facts_at(OWN_RETURN_ADDRESS, name) : 0) note_shape(facts, v, name, false, inherits_no(v, name)), note_field(0, v, 0, HOLE);
  TAIL part_has(v, name, 0, 0, 0, 0);
}
COUNTED(delete, V v, V name) { return dyn_delete(v, name), 0; }
static V part_delete(V v, V name) {
  if (Body* b = (Body*)(v + 4); is_tagged(v, OBJECT_TAG, OBJECT_TAG) && !is_packed(V_P(v)))
    if (Removal known = removal_for(b->shape, name); known.from == b->shape && known.key == name && known.position < b->room >> 1)
      return SLOT(b, known.position) = 0, set_shape(b, known.to), 0;
  TAIL through<delete_counted>(v, name);
}
static V part_truthy(V);
COUNTED(instanceof, V v, V f) {
  // The prelude reads both keys through sites of its own, so it would never replace a memo that has been pushed out.
  if (Body* b = (Body*)(f + 4); is_tagged(f, FUNCTION_TAG, FUNCTION_TAG)) {
    if (!find_memo(READS, b, REALM->has_instance_key)) look_up(f, REALM->has_instance_key);
    if (!find_memo(READS, b, REALM->prototype_key))
      if (i64 n = shape_find(SHAPE(b), REALM->prototype_key); n >= 0 && !(PROPERTIES(SHAPE(b))[n].flags & LAZY)) look_up(f, REALM->prototype_key);
  }
  V method = is_tagged(f, FUNCTION_TAG, FUNCTION_TAG) && is_tagged(v, OBJECT_TAG, OBJECT_TAG) ? recall((Body*)(f + 4), REALM->has_instance_key) : 0;
  if (method == REALM->has_instance || !is_tagged(method, FUNCTION_TAG, FUNCTION_TAG)) return dyn_instanceof(v, f);
  V answer = call_on(method, f, 1, &v, 0);
  return !*throwing && (answer < 16 ? answer == 3 : part_truthy(answer));
}
// Or a hole. Only the last of a chain can be exotic.
INLINE V has_above(V v, V wanted) {
  if (!is_tagged(v, OBJECT_TAG, BYTES_TAG)) return false;
  // The next prototype of an ordinary object need not wait for its header.
  while (LIKELY((LIKELY(LEN(v) >= SHAPES) || (LEN(v) >= IMAGE && !is_typed(V_P(v)))) && !is_bodiless(V_P(v)) && ((Body*)(v + 4))->proto)) {
    if ((v = ((Body*)(v + 4))->proto) == wanted) return true;
    if (v == object_prototype) return false;
  }
  for (Body* b = body_of(V_P(v));; b = body_of(R_P(b->proto))) {
    if (b->proto == wanted || b->proto == object_prototype) return b->proto == wanted;
    if (!b->proto) return SHAPE(b)->flags & EXOTIC ? HOLE : false;
  }
}
// The library's own version of Symbol.hasInstance, which only differs for an object of the engine.
static const FunctionInfo* library_test;
static void dyn_note_instance_test(P test) {
  if (HAS_PARTS && TAG(test) == FUNCTION_TAG) library_test = INFO(test);
}
INLINE B is_usual_test(V test, V v) {
  if (LIKELY(test == REALM->has_instance)) return true;
  return is_tagged(test, FUNCTION_TAG, FUNCTION_TAG) && INFO(test) == library_test && !is_tagged(v, HOST_TAG, HOST_TAG) && !is_tagged(v, HOST_FUNCTION_TAG, HOST_FUNCTION_TAG);
}
// The global object has no such variable, and cannot get one unseen until the engine leads.
static B knows_absent_globals;
static void dyn_note_absent_global(P global, V name) {
  if (!HAS_PARTS || is_prebuilding || fact_rows || name >= HEAP || !is_atom(name) || !is_cacheable(global, name)) return;
  P remote = R_P(body_of(global)->proto), top = R_P(REALM->object);
  if (!remote || !(shape_of(remote)->flags & EXOTIC) || find_own(global, name) >= 0 || find_own(top, name) >= 0) return;
  knows_absent_globals = true, watch(own_body(global)), watch(own_body(top));
  remember(READS, body_of(global), name, REALM->undefined, false);
}
static void dyn_forget_absent_globals(void) {
  if (std::exchange(knows_absent_globals, false)) forget_everything();
}
// What the answer depends on: its prototype, or 2 for a primitive. It is 0 if that is not known.
INLINE R ancestor_of(V v) {
  if (!is_tagged(v, OBJECT_TAG, BYTES_TAG)) return 2;
  return is_bodiless(V_P(v)) ? R(0) : SHORT_TAG(v) < ARRAY_TAG ? ((Body*)(v + 4))->proto : ((Body*)(v + 16))->proto;
}
INLINE auto& descents_of(R ancestor, V f) { return descents[(ancestor.word + 4 * (u32)f) * 0x3779b1b1 >> 25]; }
// It lasts until the next collection, or until one of the objects that it goes by changes in a way that matters.
OUTLINE V note_descent(V v, V f) {
  V answer = has_above(v, look(f, REALM->prototype_key));
  R ancestor = ancestor_of(v);
  if (!ancestor || (ancestor | f) >= UPPER || is_framed(ancestor) || is_framed(f) || shape_find(shape_of(V_P(f)), REALM->bound_key) >= 0) return answer;
  // A store to a property without attributes may go unnoticed. An arrow function can be given such a prototype.
  if (!own_flags(V_P(f), REALM->prototype_key)) return answer;
  // Some programs make classes all the time.
  static u32 watches_left = 1024;
  for (R first : { ancestor == 2 ? R(0) : ancestor, (R)f })
    for (P o = R_P(first); o; o = R_P(body_of(o)->proto)) {
      Shape* s = shape_of(o);
      if (s->flags & EXOTIC || is_packed(o)) return answer;
      // A new value would go unnoticed.
      if (i64 n = find_atom(s, REALM->has_instance_key); n >= 0 && (~PROPERTIES(s)[n].flags & (READ_ONLY | PERMANENT) || SLOT(body_of(o), n) != REALM->has_instance)) return answer;
      if (s->flags & WATCHED) continue;
      B seems_to_last = TAG(o) == FUNCTION_TAG || (u64)o < HEAP || s->flags & ABOVE_STRUCT || (s->flags & UNIQUE && s->declared) || find_atom(s, REALM->constructor_key) >= 0;
      if (!seems_to_last || !watches_left) return answer;
      watches_left--, watch(own_body(o));
    }
  auto& pair = descents_of(ancestor, f);
  return has_descents = true, pair = { Descent { ancestor.word | 1, u32(f | answer) }, pair[0] }, answer;
}
OUTLINE V find_descent(V v, V f) {
  // Watching takes memory, which only pays for the tests that are frequent.
  constexpr u32 MISSES_PER_NOTE = 23;
  static u32 misses;
  if (LIKELY(is_tagged(f, FUNCTION_TAG, FUNCTION_TAG))) {
    Body* b = (Body*)(f + 4);
    Memo *method = first_memo(READS, LAYOUT(b), REALM->has_instance_key), *member = first_memo(READS, LAYOUT(b), REALM->prototype_key);
    if (LIKELY(is_for(method, LAYOUT(b), REALM->has_instance_key) && is_for(member, LAYOUT(b), REALM->prototype_key) && is_own(member) && is_usual_test(value_by(method, b), v))) {
      V wanted = value_by(member, b);
      if (V answer = is_object(wanted) ? has_above(v, wanted) : HOLE; LIKELY(answer != HOLE)) {
        if (LIKELY(++misses < MISSES_PER_NOTE)) return answer;
        misses = 0;
        TAIL note_descent(v, f);
      }
    }
  }
  TAIL counted<instanceof_counted>(v, f);
}
static V part_instanceof(V v, V f) {
  R ancestor = LIKELY(V_is_ref(v) && (HEADER(v) & (IS_BODILESS | 255)) == OBJECT_TAG) ? ((Body*)(v + 4))->proto : ancestor_of(v);
  for (const Descent& known : descents_of(ancestor, f)) if (LIKELY(known.proto == (ancestor.word | 1) && (known.function ^ f) < 2)) return known.function ^ f;
  TAIL find_descent(v, f);
}
// For a built-in class of a sealed program, and the cell of its prototype.
COUNTED(instanceof_builtin, V v, V f, V cell) { return part_get_builtin(f, cell, 0, 0, 0, 0), dyn_instanceof(v, f); }
static V part_instanceof_builtin(V v, V f, V cell) {
  if (V prototype = UNTYPED(V, cell), answer = has_above(v, prototype); LIKELY(answer != HOLE && prototype != HOLE)) return answer;
  TAIL counted<instanceof_builtin_counted>(v, f, cell);
}

// Calls. The "direct" code of a function takes the callee, this, and four arguments, with state.call set.

#define FIRST(n) n > 0 ? a : 0, n > 1 ? b : 0, n > 2 ? c : 0, n > 3 ? d : 0
INLINE B is_callable(V f) { return is_tagged(f, FUNCTION_TAG, HOST_FUNCTION_TAG); }
OUTLINE V construct_plainly(V f, V target, V a, V b, V c, V d) {
  auto [call, args] = std::pair { state.call, state.arguments };
  V proto = look(target, REALM->prototype_key);
  V self = LIKELY(is_tagged(proto, OBJECT_TAG, OBJECT_TAG)) ? instance_with<IN_HEAP>(target, proto, 0) : P_V(dyn_instance(V_P(target)));
  if (*throwing) return 0;
  state.call = call, state.arguments = args;
  V result = DIRECT(f)(f, self, a, b, c, d);
  return *throwing || is_object(result) ? result : self;
}
INLINE B is_stack_low(u64 needed = 0) { return UNLIKELY((u64)currentStackPointer() < STACK_BOTTOM + STACK_GUARD + needed); }
INLINE V call_unchecked(V f, V self, u64 count, const V* args, V target) {
  state.call = count | target << TARGET_SHIFT;
  state.arguments = args;
  auto at = [&](u64 n) { return n < count ? UNTYPED(V, args + n) : 0; };
  B is_plain = UNLIKELY(target) && INFO(f)->kind()->constructs == TAKES_THIS;
  return (is_plain ? construct_plainly : DIRECT(f))(f, is_plain ? target : self, at(0), at(1), at(2), at(3));
}
RARE V call_at_limit(V f, V self, u64 count, const V* args, V target);
INLINE V call_on(V f, V self, u64 count, const V* args, V target) {
  if (is_at_limit()) return call_at_limit(f, self, count, args, target);
  return call_unchecked(f, self, count, args, target);
}
// A function may allocate before it reads state.arguments, which is no root, and its caller may be done with the list.
OUTLINE V call_and_keep(V f, V self, u64 count, const V* args, V target) {
  V result = call_on(f, self, count, args, target);
  return keep((V)args), result;
}
// The entry of every function of a part.
static V part_enter(V f, V self, u64 count, const V* args, V target) {
  if (release_region(); UNLIKELY(count > 4)) TAIL call_and_keep(f, self, count, args, target);
  return call_on(f, self, count, args, target);
}
// The direct code of every other function.
OUTLINE V part_call_counted(SIX) {
  // See sealed.h.
  if (UNLIKELY(SHORT_TAG(f) == STRING_TAG)) f = look_up(self, f);
  {
    V held[] = { a, b, c, d, f, self, new_target() };
    u32 count = argument_count();
    V result = generated<V>(INFO(f)->kind()->entry, f, self, (u64)count, count > 4 ? state.arguments : held, held[6]);
    if (LIKELY(!*throwing)) return result;
  }
  auto leave = (V (*)(SIX))(void*)unwind;
  asm("" : "+r"(leave));
  TAIL leave((V)find_handler, 0, 0, 0, 0, 0);
}
// For a shortcut that gives up.
OUTLINE V call_slowly(SIX) {
  release_region();
  TAIL part_call_counted(f, self, a, b, c, d);
}
template<u32 kind> INLINE V refuse_callee(SIX) { return complain(kind, f); }
static V overflow_in_call(SIX) { return overflow_counted(0); }
static V part_check_stack(SIX) {
  if (LIKELY((u64)currentStackPointer() >= state.stack_limit)) return 0;
  TAIL counted<overflow_in_call>(f, self, a, b, c, d);
}
static V part_check_own_stack(SIX) {
  if (LIKELY((u64)currentStackPointer() - LIBRARY_STACK >= state.stack_limit)) return 0;
  TAIL counted<overflow_in_call>(f, self, a, b, c, d);
}
INLINE B is_stack_deep(void) { return UNLIKELY((u64)currentStackPointer() < DEEP); }
#define OWN_FRAME ((u64*)__builtin_frame_address(0))
static B may_loop(u64* fp, V f, V self, u32 count = 0, const V* args = nullptr);
OUTLINE B may_loop_with(u64* fp, V f, V self, V list) { return may_loop(fp, f, self, 1, &list); }
OUTLINE V loop_tail_call(u64* fp, V f, V self, V list), call_deeply(SIX);
// Its caller need not check the stack.
template<u32 n> static V call_with(SIX) {
  if (UNLIKELY(!is_callable(f))) TAIL counted<refuse_callee<NOT_A_FUNCTION>>(f, self, a, b, c, d);
  if (n <= 4) state.call = n;
  if (UNLIKELY(is_stack_deep())) TAIL call_deeply(f, self, FIRST(n));
  TAIL DIRECT(f)(f, self, FIRST(n));
}
INLINE V has_thrown(SIX) { return 0; }
OUTLINE V construct_by_mold(V f, V target, V a, V b, V c, V d) {
  Mold& mold = mold_of(target);
  if (UNLIKELY(!fits(mold, target))) TAIL counted<construct_plainly>(f, target, a, b, c, d);
  V self = cast_in(mold);
  // See "provoke".
  if (keep(target); STRESSING) state.call |= target << TARGET_SHIFT;
  V result = DIRECT(f)(f, self, a, b, c, d);
  if (UNLIKELY(*throwing)) TAIL counted<has_thrown>(0ul, 0ul, 0ul, 0ul, 0ul, 0ul);
  return UNLIKELY(result) && is_object(result) ? result : self;
}
// "self" is new.target.
template<u32 n> static V new_with(SIX) {
  if (UNLIKELY(!is_callable(f) || !INFO(f)->kind()->constructs)) TAIL counted<refuse_callee<NOT_A_CONSTRUCTOR>>(f, self, a, b, c, d);
  state.call = (n <= 4 ? n : state.call) | self << TARGET_SHIFT;
  if (INFO(f)->kind()->constructs == TAKES_THIS) TAIL construct_by_mold(f, self, FIRST(n));
  TAIL DIRECT(f)(f, 0, FIRST(n));
}
// "f" is the key of a method.
template<u32 n> OUTLINE V invoke_slowly(SIX) {
  f = get_named(self, f, 0);
  if (UNLIKELY(*throwing)) TAIL counted<has_thrown>(f, self, FIRST(0));
  TAIL call_with<n>(f, self, FIRST(n));
}
template<u32 n> OUTLINE V invoke_again(SIX) {
  if (LIKELY(V_is_ref(self))) if (Body* body = quick_body(self); Memo* m = any_memo(READS, body, f)) TAIL call_with<n>(value_by(m, body), self, FIRST(n));
  TAIL invoke_slowly<n>(f, self, FIRST(n));
}
template<u32 n> static V invoke_with(SIX) {
  IF_REMEMBERED(self, f, method) TAIL call_with<n>(method, self, FIRST(n));
  TAIL invoke_again<n>(f, self, FIRST(n));
}
#define BY_COUNT(name) constexpr auto part_##name##0 = name##_with<0>, part_##name##1 = name##_with<1>, part_##name##2 = name##_with<2>, part_##name##3 = name##_with<3>, part_##name##4 = name##_with<4>;
BY_COUNT(call) BY_COUNT(new) BY_COUNT(invoke)
#include "rosters.h"
#include "stretches.h"
constexpr auto part_need_class = part_new0;
// Their caller has set state.call and state.arguments.
constexpr auto part_call = call_with<5>, part_new = new_with<5>;
INLINE V call_with_many(V f, V self, V list, V target) {
  ManyArguments many(LEN(list));
  return many.are_too_many() ? overflow_counted(0) : call_on(f, self, LEN(list), (V*)DATA(list), target);
}
// Only tail calls can have more arguments than the engine's stack holds. Further ones take room on this one until it is deep, where such calls keep no lists.
OUTLINE V call_on_many(V f, V self, V list, V target) {
  B takes_room = ManyArguments::in_use > 2 * MAX_ARGUMENTS && LEN(list) < MAX_ARGUMENTS / 2 && !is_stack_deep();
  void* room = __builtin_alloca(takes_room ? 8 * LEN(list) : 0);
  V result = call_with_many(f, self, list, target);
  return keep((V)room), result;
}
INLINE V call_on_list(V f, V self, V list, V target) {
  return UNLIKELY(LEN(list) >= 1024) ? call_on_many(f, self, list, target) : call_on(f, self, LEN(list), (V*)DATA(list), target);
}
COUNTED(apply, V f, V self, V list, V is_new, V, V) {
  if (is_new ? !dyn_is_constructor(f) : !is_callable(f)) return complain(is_new ? NOT_A_CONSTRUCTOR : NOT_A_FUNCTION, f);
  if (is_stack_deep() && !is_new && may_loop_with(OWN_FRAME, f, self, list)) return loop_tail_call(OWN_FRAME, f, self, list);
  return call_on_list(f, is_new ? 0 : self, list, is_new ? self : 0);
}
static V part_apply(V f, V self, V list, V is_new, V, V) {
  u64 count = LEN(list);
  if (count > 4 || is_stack_deep()) TAIL counted<apply_counted>(f, self, list, is_new, 0ul, 0ul);
  auto at = [=](u64 n) { return n < count ? +ELEMENT(list, n) : 0; };
  state.call = count;
  if (is_new) TAIL new_with<5>(f, self, at(0), at(1), at(2), at(3));
  TAIL call_with<5>(f, self, at(0), at(1), at(2), at(3));
}
// A function that only reads or forwards its arguments leaves four of them in registers. It has their number or else their list.
static V part_rest(SIX);
static V part_rest0(V, V, V a, V b, V c, V d) {
  u32 count = argument_count();
  if (count > 4) return list_of(count, state.arguments);
  return count == 1 ? array_of(a) : count == 2 ? array_of(a, b) : count == 3 ? array_of(a, b, c) : count ? array_of(a, b, c, d) : array_of();
}
static V part_many0(void) { return argument_count() <= 4 ? i64_V(argument_count()) : list_of(argument_count(), state.arguments); }
static V part_many(V from, V, V a, V b, V c, V d) { return argument_count() <= 4 ? i64_V(i64_max(argument_count() - from, 0)) : part_rest(from, 0, a, b, c, d); }
static V part_listed(V given, V from, V a, V b, V c, V d) { return V_is_number(given) ? (state.call = V_i64(given), part_rest(from, 0, a, b, c, d)) : given; }
// Or a hole. As a V, a list is less than any number.
static V part_argument_at(V given, V index, V a, V b, V c, V d) {
  if (LIKELY(index < given)) return index == f64_V(0) ? a : index == f64_V(1) ? b : index == f64_V(2) ? c : index == f64_V(3) ? d : HOLE;
  if (index - f64_V(0) >= f64_V(MAX_ARGUMENTS) - f64_V(0)) return HOLE;
  u32 n = V_f64(index);
  if (n != V_f64(index)) return HOLE;
  return V_is_number(given) ? (state.list_flags ? HOLE : 0) : n < LEN(given) ? +ELEMENT(given, n) : HOLE;
}
static V part_rest(V from, V, V a, V b, V c, V d) {
  u32 count = argument_count();
  if (count <= from) return array_of();
  if (count > 4) return list_of(count - from, state.arguments + from);
  for (count -= from; from--;) a = b, b = c, c = d;
  return count == 1 ? array_of(a) : count == 2 ? array_of(a, b) : count == 3 ? array_of(a, b, c) : array_of(a, b, c, d);
}

static B re_is_valid(P source, P flags) {
  auto view = [](P s) { return flatten(s), IS_WIDE(s) ? StringView(std::span((const char16_t*)DATA(s), LEN(s))) : StringView(std::span((const Latin1Character*)DATA(s), LEN(s))); };
  return !JSC::Yarr::hasError(JSC::Yarr::checkSyntax(view(source), view(flags)));
}

// Operators. A test returns 0 or 1.

static V part_truthy(V v) {
  if (LIKELY(v < 16)) return v == 3;
  if (V_is_number(v)) return f64_truthy(V_f64(v));
  return SHORT_TAG(v) == STRING_TAG ? !!LEN(v) : SHORT_TAG(v) != ZERO_TAG;
}
INLINE V part_kind(V v) {
  if (!V_is_ref(v)) return V_is_number(v) ? IS_NUMBER : !v ? IS_UNDEFINED : v == 1 ? IS_OBJECT : IS_BOOLEAN;
  u32 tag = SHORT_TAG(v);
  return tag == STRING_TAG ? IS_STRING : tag - FUNCTION_TAG < 2 ? IS_FUNCTION : tag < SYMBOL_TAG ? IS_OBJECT : tag == SYMBOL_TAG ? IS_SYMBOL : IS_BIGINT;
}
// For src/parts/chaos.ts. "type" has the bits of flow.ts, and a number has each that it fits.
// For FICKLE of src/parts/chaos.ts.
OUTLINE V part_holds(void) {
  static u16 random;
  return (random = random * 25173 + 13849) >= 1 << 13;
}
RARE V part_expect(V v, V type) {
  if (*throwing) die("the runtime has returned to a part with an exception");
  if (type >= 255) return 0;
  constexpr u8 BY_KIND[KINDS] = { 1, 2, 16, 32, 64, 128, 64, 64 };
  u32 bits = v == 1 || v == HOLE ? 1 : BY_KIND[part_kind(v)];
  if (f64 x = V_f64(v); V_is_number(v) && fabs(x) <= SAFE && i64_V(f64_i64(x)) == v) bits |= x >= -0x1p31 && x < 0x1p32 ? 4 | 8 : 8;
  if (bits & type) return 0;
  P name = name_at(notes + function_at(OWN_RETURN_ADDRESS)[parts.functions]);
  fprintf(stderr, "in %.*s, a value of type %u was proven to have type %lu\n", (int)LEN(name), DATA(name), bits, type);
  die("the compiler has made a mistake");
}
static V part_typeof(V v) { return parts.kinds[part_kind(v)]; }
OUTLINE V has_same_content(V a, V b) { return (a >= HEAP || b >= HEAP) && dyn_same_text(V_P(a), V_P(b)); }
INLINE V part_seq(V a, V b) {
  if (LIKELY((a | b) < 1 << 30)) return a == b;
  if (UNLIKELY(V_is_number(a | b))) return V_f64(a) == V_f64(b);
  if (a == b) return true;
  if (std::min(a, b) < 16) return false;
  if (UNLIKELY(SHORT_TAG(a) != STRING_TAG)) return SHORT_TAG(a) >= BIGINT_TAG ? has_same_content(a, b) : 0;
  if (LEN(a) != LEN(b) || SHORT_TAG(b) != STRING_TAG) return false;
  if (UNLIKELY(LEN(a) > sizeof(Chunk) || IS_WIDE(a) | IS_WIDE(b))) return has_same_content(a, b);
  return !hits_of((Chunk)(CHUNK(DATA(a)) != CHUNK(DATA(b))) & first_bytes(LEN(a)));
}
INLINE B is_simple(V v) { return !is_tagged(v, OBJECT_TAG, ZERO_TAG); }
COUNTED(leq, V a, V b) { return is_simple(a) && is_simple(b) ? loose_equals(a, b) : helper(LOOSE_EQUALS, a, b) == 3; }
// Two values of one type are not converted.
static V part_leq(V a, V b) {
  if (a < 2 || b < 2) return (a | b) < 2;
  if (V_is_ref(a) && V_is_ref(b) ? SHORT_TAG(a) == SHORT_TAG(b) : V_is_number(a) ? V_is_number(b) : (a | b) < 4) return part_seq(a, b);
  TAIL counted<leq_counted>(a, b);
}
INLINE i32 to_int32(f64 x) { return LIKELY(fabs(x) < 0x1p62) ? f64_i64(x) : x != x ? 0 : wrap_int32(x); }
template<u32 op> INLINE V on_numbers(f64 x, f64 y) {
  switch (op) {
  case ADD: return f64_V(x + y);
  case SUB: return f64_V(x - y);
  case MUL: return f64_V(x * y);
  case DIV: return f64_V(x / y);
  case MOD: return f64_V(f64_mod(x, y));
  case POW: return f64_V(f64_pow(x, y));
  case AND: return f64_V(to_int32(x) & to_int32(y));
  case OR: return f64_V(to_int32(x) | to_int32(y));
  case XOR: return f64_V(to_int32(x) ^ to_int32(y));
  case SHL: return f64_V((i32)((u32)to_int32(x) << (to_int32(y) & 31)));
  case SAR: return f64_V(to_int32(x) >> (to_int32(y) & 31));
  case SHR: return f64_V((u32)to_int32(x) >> (to_int32(y) & 31));
  case LT: return x < y;
  case LE: return x <= y;
  case GT: return x > y;
  case GE: return x >= y;
  case INCREMENT: return f64_V(x + 1);
  case DECREMENT: return f64_V(x - 1);
  case NEGATE: return f64_V(-x);
  case INVERT: return f64_V(~to_int32(x));
  default: return f64_V(x);
  }
}
OUTLINE V time_or_same(V v);
template<u32 op> INLINE V operate_counted(V a, V b) {
  constexpr B compares = op >= LT && op <= GE;
  if (op == ADD && is_text(a) && is_text(b)) return LEN(a) + LEN(b) >= TOO_LONG ? too_long() : P_V(str_add(V_P(a), V_P(b)));
  if (!is_simple(a) || !is_simple(b)) {
    if (compares || op == SUB || op == DIV || op == TO_NUMBER)
      if (V x = time_or_same(a), y = V_is_number(x) ? time_or_same(b) : 0; V_is_number(y)) return on_numbers<op>(V_f64(x), V_f64(y));
    V result = helper(op, a, b);
    return op == ADD && !*throwing && is_text(result) ? P_V(unowned(V_P(result))) : result - 2 * compares;
  }
  if (compares && is_text(a) && is_text(b)) return on_numbers<op>(str_compare(V_P(a), V_P(b)), 0);
  if (op != ADD || !(is_text(a) || is_text(b))) return on_numbers<op>(to_number(a), to_number(b));
  P x = to_string(a), y = to_string(b);
  return LEN(x) + LEN(y) >= TOO_LONG ? too_long() : P_V(str_add(x, y));
}
OUTLINE V add_any_texts(V a, V b) {
  P sum = str_add(V_P(a), V_P(b));
  return keep(a), keep(b), P_V(sum);
}
// Most long sums add a little to a string that grows, which takes no call either.
OUTLINE V add_texts(V a, V b) {
  u64 left = LEN(a), more = LEN(b);
  if (left <= MAX_COPIED || more - 1 >= MAX_COPIED || IS_WIDE(b) || !can_grow(V_P(a), more) || FENCING) TAIL add_any_texts(a, b);
  P buffer = R_P(OWNER(a)), data = DATA(a);
  if (UNLIKELY(HEADER(buffer) & IS_PILED || !has_cell(bin_of(VIEW_SIZE)))) TAIL add_any_texts(a, b);
  P sum = str_view(buffer, data, left + more);
  return LEN(buffer) += more, copy_chunks(data + left, DATA(b), more), P_V(sum);
}
// The usual sum takes no call: it is short, it is Latin-1, and a cell is at hand. Otherwise 0.
template<typename... Values> INLINE V short_sum(u64 length, V first, Values... rest) {
  u64 at = LEN(first);
  if (UNLIKELY((IS_WIDE(first) | ... | IS_WIDE(rest)) || length > MAX_COPIED)) return 0;
  if (length <= sizeof(Chunk)) {
    Chunk units = CHUNK(DATA(first));
    ((units = followed_by(units, at, V_P(rest)), at += LEN(rest)), ...);
    return LIKELY(has_short_cell()) ? P_V(str_short(units, length)) : 0;
  }
  u32 bin = state.bins[(length + 47) / 16 * 4];
  if (UNLIKELY(!has_cell(bin) || FENCING)) return 0;
  P out = str_in(bin, length);
  copy_chunks(out + 16, DATA(first), at);
  ((copy_chunks(out + 16 + at, DATA(rest), LEN(rest)), at += LEN(rest)), ...);
  return P_V(out);
}
OUTLINE V any_numeral(V v) { return P_V(str_number(V_f64(v))); }
OUTLINE V new_numeral(V v) {
  u64 n = V_i64(v);
  if (n < std::size(small_integers) || n >= 1000000 || i64_V(n) != v || !has_short_cell()) TAIL any_numeral(v);
  return P_V(str_numeral(numeral_of(n, false)));
}
static V part_numeral(V integer) { return P_V(str_integer(integer)); }
INLINE V numeral(V v) {
  u64 n = V_i64(v);
  return LIKELY(n < std::size(small_integers) && i64_V(n) == v && small_integers[n]) ? +small_integers[n] : new_numeral(v);
}
template<u32 op> static V operate(V a, V b);
// One is a string.
OUTLINE V add_numeral(V a, V b) {
  if (V_is_number(a)) TAIL operate<ADD>(numeral(a), b);
  TAIL operate<ADD>(a, numeral(b));
}
template<u32 op> OUTLINE V compare_texts(V a, V b) {
  // The image begins with the strings of one Latin-1 character, in order.
  i64 order = std::max(a, b) < IMAGE + 20 * 256 ? a - b : str_compare(V_P(a), V_P(b));
  return keep(a), keep(b), op == LT ? order < 0 : op == LE ? order <= 0 : op == GT ? order > 0 : order >= 0;
}
INLINE B is_bigint(V v) { return is_tagged(v, BIGINT_TAG, ZERO_TAG); }
template<u32 op> OUTLINE V operate_bigints(V a, V b);
// Each is a number, a boolean, null or undefined, like an element that is missing.
OUTLINE V as_numbers(V a, V b, V (*operate)(V, V)) {
  auto number_of = [](V v) { return V_is_number(v) ? v : v ? i64_V(v == 3) : f64_V(NAN); };
  return operate(number_of(a), number_of(b));
}
template<u32 op> static V operate(V a, V b) {
  if (op >= INCREMENT) b = i64_V(op == NEGATE || op == INVERT ? -1 : 1);
  if (LIKELY(V_is_number(a) && V_is_number(b))) return on_numbers<op>(V_f64(a), V_f64(b));
  if (op >= LT && op <= GE && (a ? !b && V_is_number(a) : V_is_number(b))) return false;
  if (op == ADD && is_text(a) && is_text(b) && LEN(a) + LEN(b) < TOO_LONG) {
    if (!LEN(a) || !LEN(b)) return P_V(unowned(V_P(LEN(a) ? a : b)));
    if (V sum = short_sum(LEN(a) + LEN(b), a, b); LIKELY(sum)) return sum;
    TAIL add_texts(a, b);
  }
  if (op == ADD && (V_is_number(b) ? is_text(a) : V_is_number(a) && is_text(b))) TAIL add_numeral(a, b);
  if constexpr (op >= LT && op <= GE) if (is_text(a) && is_text(b)) TAIL compare_texts<op>(a, b);
  if (is_bigint(a)) TAIL operate_bigints<op>(a, b);
  if ((a < HOLE || V_is_number(a)) && (b < HOLE || V_is_number(b))) return as_numbers(a, b, operate<op>);
  TAIL counted<operate_counted<op>>(a, b);
}
constexpr auto part_add = operate<ADD>, part_sub = operate<SUB>, part_mul = operate<MUL>, part_div = operate<DIV>, part_mod = operate<MOD>, part_pow = operate<POW>,
  part_and = operate<AND>, part_or = operate<OR>, part_xor = operate<XOR>, part_shl = operate<SHL>, part_sar = operate<SAR>, part_shr = operate<SHR>,
  part_lt = operate<LT>, part_le = operate<LE>, part_gt = operate<GT>, part_ge = operate<GE>, part_increment = operate<INCREMENT>, part_decrement = operate<DECREMENT>,
  part_negate = operate<NEGATE>, part_invert = operate<INVERT>, part_tonumber = operate<TO_NUMBER>, part_tonumeric = operate<TO_NUMERIC>;
COUNTED(tostring, V v) { return is_simple(v) ? P_V(to_string(v)) : helper(TO_STRING, v); }
// What is added to a string is converted without a hint.
COUNTED(addend, V v) { return is_simple(v) ? P_V(to_string(v)) : helper(ADD, P_V(EMPTY), v); }
template<auto otherwise> static V text_of_operand(V v) {
  if (LIKELY(is_text(v))) return v;
  if (V_is_number(v)) return numeral(v);
  TAIL counted<otherwise>(v);
}
constexpr auto part_tostring = text_of_operand<tostring_counted>, part_addend = text_of_operand<addend_counted>;
// Whether the other operands are empty, so that it need not be copied. An owner may still drop it.
INLINE B is_whole_sum(P s, u64 length) { return UNLIKELY(LEN(s) == length) && !(HEADER(s) & IS_PILED); }
OUTLINE V concat_measured(V count, V texts, u64 length) { return P_V(concat_quickly(count, (P*)texts, length)); }
static V part_concat(V count, V texts) {
  u64 length = narrow_length(count, (P*)texts);
  if (UNLIKELY(length % ANY_WIDE >= TOO_LONG)) TAIL counted<too_long<V, V>>(0ul, 0ul);
  P first = *std::find_if((P*)texts, (P*)texts + count - 1, [](P s) { return LEN(s); });
  return P_V(is_whole_sum(first, length % ANY_WIDE) ? first : concat_quickly(count, (P*)texts, length));
}
template<typename... Values> OUTLINE V concat_slowly(Values... values) {
  u64 length = ((u64)LEN(values) + ...);
  if (UNLIKELY(length >= TOO_LONG)) TAIL counted<too_long<Values...>>(values...);
  P texts[] = { V_P(values)... };
  return concat_measured(sizeof...(values), (V)texts, length | (IS_WIDE(values) | ...) * ANY_WIDE);
}
template<typename... Values> static V concat_of(Values... values) {
  u64 length = ((u64)LEN(values) + ...);
  if (V whole; (is_whole_sum(V_P(whole = values), length) || ...)) return whole;
  if (V sum = short_sum(length, values...); LIKELY(sum)) return sum;
  TAIL concat_slowly(values...);
}
constexpr auto part_concat2 = concat_of<V, V>;
constexpr auto part_concat3 = concat_of<V, V, V>;
constexpr auto part_concat4 = concat_of<V, V, V, V>;
