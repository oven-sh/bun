// clang-format off
// Stack traces. An error keeps return addresses, and the table of src/frames.ts is only read when it is asked for its stack.

enum { DOES_OTHER, DOES_CALL, DOES_TAIL_CALL, DOES_NEW, DOES_SUPER, DOES_ACCESS, DOES_START, DOES_CALLBACK };
enum { OF_MODULE = 1, OF_CONSTRUCTOR = 2, OF_BUILTIN = 4, WRITTEN_IN_JS = 8, MAKES_TRACE = 16, UNSEEN = 32, OF_ACCESSOR = 64, RESUMES = 256, TRACKED = 512,
  IS_CONSTRUCTING = 1024, IS_AWAITING = 2048, OF_SYSTEM = 4096, STANDS_FOR_NEW = 8192, SERVES_ENGINE = 16384, REFUSES = 32768, SHOWS_HEIRS = 65536, GENERATES = 131072, BORROWS_NAME = 262144, SEEKS_HTTPS = 524288, IGNORES_ADDED_NAMES = 1048576, OF_TEXT = 1 << 30 };
struct [[gnu::packed, gnu::may_alias]] Frame {
  const u8 *name, *file;
  u32 flags, end, line, column, action;
  V callee;
};
// A trace is a string of words: the limit, then keys. Those are return addresses, from the innermost, and the position of each `await` that waits for them.
// In parts, an `await` has the return address of its call with this bit. The key 0 is the engine running its jobs, and the next few are shortcuts.
constexpr u32 AWAITS_THERE = 1u << 31;
#define KEY_AT(trace, n) UNTYPED(u32, CHARS(trace) + 4 + 4 * (n))
INLINE u32 keys_in(P trace) { return LEN(trace) / 4 - 1; }

// A running function of evaluator.h. It notes each instruction that may throw.
static const struct Evaluation {
  const Evaluation* outer;
  V function;
  const int16_t* instruction;
  u64 frame;
}* innermost_evaluation;
// The key of such an instruction is its position plus this, and only means something together with the function.
constexpr u32 IN_TEXT = 7 << 28;
static_assert(IN_TEXT > STATE && STATE > CODE);
struct InText { u32 key; V function; };
static InText place_in_text(const Evaluation&), place_in_text(V frame);
static Frame frame_in_text(InText);
static V without_variables(V function);

// Where code of the system library starts and ends, in turn.
INLINE std::span<const u32> library_borders(void) { return { (const u32*)(notes + program.frames) + 1, UNTYPED(u32, notes + program.frames) }; }
INLINE const u32* frame_table(void) { return library_borders().data() + library_borders().size(); }
INLINE const u8* frame_bytes(void) { return (const u8*)(frame_table() + 2 * *frame_table() + 2); }
// A place in the table, and the sums up to there.
struct FrameCursor {
  u32 at, end, key, owner, line;
  // Returns the column and the action.
  u32 advance(const u8* all) {
    const u8* in = all + at;
    key += next_number(in);
    u32 kind = *in++;
    if (kind & 1) owner += next_signed(in);
    line += next_signed(in);
    u32 column = next_number(in);
    return at = in - all, column << 3 | kind >> 1;
  }
};
// It ends behind the last frame of that key.
OUTLINE FrameCursor find_frames(u32 key) {
  // The build is still making the table.
  if (is_prebuilding) leave_step("dyn_frames", 0);
  const u32 *table = frame_table(), count = *table++, *blocks = table + count;
  u32 block = std::upper_bound(table, blocks, key) - table;
  if (!block--) return {};
  FrameCursor next { blocks[block], blocks[block + 1], table[block], 0, 0 }, first = next;
  u32 end = 0;
  while (next.at < next.end && (next.advance(frame_bytes()), next.key <= key)) next.key < key ? void(first = next) : void(end = next.at);
  return first.end = end, first;
}
static struct { u32 key_plus_one; FrameCursor first; } recent_frames[64][4];
// From the outermost of those that were inlined.
template<typename Action> static void each_frame(u32 key, Action action) {
  auto& row = recent_frames[key * 0x9e3779b1 >> 26];
  auto* known = std::ranges::find_if(row, [&](auto& entry) { return entry.key_plus_one == key + 1; });
  if (known == std::end(row)) std::shift_right(row, known, 1), *(known = row) = { key + 1, find_frames(key) };
  for (FrameCursor next = known->first; next.at < next.end;) {
    u32 word = next.advance(frame_bytes());
    const u8 *owner = frame_bytes() + UNTYPED(u32, frame_bytes() - 4) + next.owner, *facts = owner;
    u32 flags = next_number(facts), source_end = next_number(facts), callee = next_number(facts), file = next_number(facts);
    Frame f { facts, owner - file, flags, source_end, next.line, word >> 3, word & 7, callee ? IMAGE + callee : 0 };
    action(f);
  }
}
// Most frames of the prelude are not shown, and neither is one that makes a tail call.
INLINE u64 depth_for(u64 limit) { return 24 + 4 * limit; }
// On ARM64 it is a move to the zero register.
constexpr u32 FRAME_MARK = 0xd29bd41f;
// The key of a shortcut that shows as a frame, from the mark behind its call. Otherwise 0.
static u32 marked_frame(u64 pc) {
  // Two frames of one stack often have the same hash.
  static u64 unmarked[32][2];
  auto& [known, earlier] = unmarked[(u32)pc * 0x9e3779b1 >> 27];
  if (known == pc || earlier == pc) return 0;
  for (u64 at = pc; at < pc + 24; at += isX86_64() ? 1 : 4)
    if (u32 word = UNTYPED(u32, at); (word & ~(31 << 5)) == FRAME_MARK) return word >> 5 & 31;
  return earlier = std::exchange(known, pc), 0;
}
template<typename Action> INLINE void each_return(u64 count, Action action, void* from = nullptr, u64 end = HEAP - 16) {
  B is_below_part = false;
  for (u64 *fp = (u64*)(from ?: __builtin_frame_address(0)), *last = 0; count && fp > last && (u64)fp <= end; last = std::exchange(fp, (u64*)*fp))
    if (u64 pc = return_address(fp); pc - CODE <= program.code_size) action(pc, *fp), count--, is_below_part = program.parts;
    else if (u32 key = is_below_part && *fp > (u64)fp && *fp < HEAP ? marked_frame(pc) : 0) action(key, *fp), count--;
}
// The same, with the evaluated functions in between.
template<typename Action, typename ForEvaluated> INLINE void each_call(u64 count, Action action, ForEvaluated for_evaluated) {
  const Evaluation *evaluated = innermost_evaluation, *beyond = evaluated;
  // Their return addresses do not count, so the walk would pass any number of them.
  for (u64 n = 0; UNLIKELY(beyond) && n < count; n++) beyond = beyond->outer;
  auto reach = [&](u64 fp) { for (; UNLIKELY(evaluated) && count && evaluated->frame < fp; evaluated = evaluated->outer) for_evaluated(*evaluated), count--; };
  each_return(count, [&](u32 pc, u64 fp) { if (reach(fp), count) action(pc, fp), count--; }, nullptr, beyond ? beyond->frame : HEAP - 16);
  if (beyond) reach(beyond->frame);
}
// A generator whose `yield*` has passed a step on without resuming its frame. See "pass_on" of steps.h.
static const struct Relay { const Relay* outer; u64 frame; u32 key; }* innermost_relay;
template<typename Action> INLINE void each_key_with_relays(u64 count, Action action) {
  const Relay* relay = innermost_relay;
  auto at = [&](u64 fp, u32 key, u64 owner) {
    for (; relay && count && relay->frame < fp; relay = relay->outer) action(relay->key, 0), count--;
    if (count) action(key, owner), count--;
  };
  each_call(count, [&](u32 pc, u64 fp) { at(fp, pc, fp); }, [&](const Evaluation& e) { at(e.frame, place_in_text(e).key, e.function); });
}
// For an instruction of an evaluated function, the action gets the function in place of a frame pointer. For a relay it gets 0.
template<typename Action> INLINE void each_key(u64 count, Action action) {
  if (UNLIKELY(innermost_relay)) return each_key_with_relays(count, action);
  if (LIKELY(!innermost_evaluation)) return each_return(count, action);
  each_call(count, action, [&](const Evaluation& e) { action(place_in_text(e).key, e.function); });
}
// Errors are mostly made at the same few places, so they share their traces and lists. Nothing changes a shared one. Each collection empties this.
NO_ROOT struct { u32 hash; R cell; } recent_traces[512][2];
static B has_recent_traces;
// The latest one, if it has only been handed out once.
NO_ROOT R unshared_frames;
INLINE void forget_traces(void) { if (std::exchange(has_recent_traces, false)) memset(recent_traces, 0, sizeof recent_traces), unshared_frames = 0; }
[[gnu::flatten]] INLINE P shared_frames(u32 hash, auto is_equal, auto make) {
  auto& [known, earlier] = recent_traces[hash * 0x9e3779b1 >> 23];
  if (auto& found = known.hash == hash ? known : earlier; found.hash == hash && is_equal(R_P(found.cell))) return unshared_frames = 0, R_P(found.cell);
  P made = make();
  return has_recent_traces = true, earlier = std::exchange(known, { hash, P_R(made) }), unshared_frames = known.cell, made;
}
// The hash of a trace ends in 1, and that of a list in 10.
INLINE P trace_with(const u32* words, u64 count, u32 hash) {
  // Loading several at once has to wait for their stores, which only pays for many.
  auto each = [&](auto action) {
#pragma clang loop unroll(disable) vectorize(disable)
    for (u64 n = 0; n < count; n++) if (!action(n, *(const volatile u32*)&words[n])) return false;
    return true;
  };
  auto is_equal = [&](P known) {
    if (LEN(known) != 4 * count) return false;
    if (count > 8) return same_bytes(DATA(known), (P)words, 4 * count);
    return each([data = DATA(known)](u64 n, u32 word) { return UNTYPED(u32, data + 4 * n) == word; });
  };
  return shared_frames(2 * hash + 1, is_equal, [&] {
    P trace = str_new(4 * count, 0);
    if (count > 8) return copy_bytes(DATA(trace), (P)words, 4 * count), trace;
    return each([data = DATA(trace)](u64 n, u32 word) { return UNTYPED(u32, data + 4 * n) = word, true; }), trace;
  });
}
constexpr u32 MAX_SHARED_WORDS = 128;
OUTLINE P any_trace(u64 limit, u64 depth, V awaits) {
  auto each = [&](auto action) {
    each_key(depth, action);
    for (u32 n = 0; awaits && n < LEN(V_P(awaits)); n++) {
      V waiter = ELEMENT(V_P(awaits), n);
      action(V_is_number(waiter) ? (u32)V_f64(waiter) : place_in_text(waiter).key | AWAITS_THERE, 0);
    }
  };
  u32 few[MAX_SHARED_WORDS], count = 1, hash = few[0] = limit;
  each([&](u32 key, u64) { few[count++ % MAX_SHARED_WORDS] = key, hash = std::rotl(hash, 5) + key; });
  if (count <= MAX_SHARED_WORDS) return trace_with(few, count, hash);
  P trace = str_new(4 * count, 0);
  return UNTYPED(u32, DATA(trace)) = limit, count = 0, each([&](u32 key, u64) { KEY_AT(trace, count++) = key; }), trace;
}
INLINE P new_trace(u64 limit, u64 depth, V awaits) {
  if (UNLIKELY(awaits || innermost_relay || innermost_evaluation || depth >= MAX_SHARED_WORDS)) return any_trace(limit, depth, awaits);
  u32 few[MAX_SHARED_WORDS], *end = few + 1, hash = few[0] = limit;
  each_return(depth, [&](u32 key, u64) { *end++ = key, hash = std::rotl(hash, 5) + key; });
  return trace_with(few, end - few, hash);
}
// Some processors are slow with a jump that crosses 32 bytes. With this, that does not depend on where the linker puts these loops.
[[gnu::aligned(32)]] static P frames_capture(u64 limit) { return new_trace(limit, depth_for(limit) / 2, 0); }
// See src/compile.ts.
INLINE B is_of_bridge(StringView place) { return place.contains("-static-engine/"_s); }
INLINE u64 requests_in_progress(void);
INLINE JSC::JSGlobalObject* engine_realm(void);
// The frames of the engine that lead to its latest request, from the outermost: flags, line and column, then the name and the file as the table has them.
static V engine_frames(void) {
  WTF::Vector<u8> bytes;
  Natives::onThreadStack([&] {
    auto& vm = engine_realm()->vm();
    JSC::DeferGCForAWhile defer(vm);
    WTF::Vector<JSC::StackFrame> frames;
    vm.interpreter.getStackTrace(engine_realm(), frames, 0, 16);
    auto number = [&](u32 n) { for (; n > 127; n >>= 7) bytes.append(n | 128); bytes.append(n); };
    auto text = [&](const String& s) { auto utf8 = Bun::UTF8View::tryCreate(s); utf8 ? (number(utf8->bytes().size()), bytes.append(utf8->bytes())) : number(0); };
    auto files = frames.map([&](auto& frame) { return Zig::hasSourcePosition(frame) ? Zig::displayPath(vm, frame) : emptyString(); });
    size_t first = 0, end;
    while (first < files.size() && (files[first].isEmpty() || is_of_bridge(files[first]))) first++;
    for (end = first; end < files.size() && !is_of_bridge(files[end]);) end++;
    while (end > first && files[end - 1].isEmpty()) end--;
    while (end-- > first) {
      unsigned flags = 0;
      String name = Zig::functionName(vm, frames[end], &flags);
      B is_placed = Zig::hasSourcePosition(frames[end]);
      auto place = is_placed ? Zig::lineAndColumn(frames[end]) : JSC::LineColumn {};
      number(files[end].isEmpty() ? OF_BUILTIN | (is_placed ? WRITTEN_IN_JS : 0) : flags & Zig::FunctionNameFlags::Constructor ? IS_CONSTRUCTING : 0);
      number(place.line), number(place.column), text(name), text(files[end]);
    }
  });
  return bytes.isEmpty() ? 0 : P_V(str_latin1((P)&bytes[0], bytes.size()));
}
// A list of a trace, `above`, the engine's frames, and for each key the function object if its frame has that. It ends with the last of those.
// A spare list differs only in `above`, and may become the result.
INLINE P list_of_frames(V trace, V above, V of_engine, std::span<const V> functions = {}, P spare = nullptr) {
  auto at = [&](u64 n) { return n > 2 ? UNTYPED(V, &functions[n - 3]) : n > 1 ? of_engine : n ? above : trace; };
  auto is_equal = [&](P known) {
    if (LEN(known) != 3 + functions.size() || ELEMENT(known, 0) != trace || ELEMENT(known, 1) != above || ELEMENT(known, 2) != of_engine) return false;
    return same_bytes(DATA(known) + 24, (P)functions.data(), functions.size_bytes());
  };
  return shared_frames(4 * (trace + 3 * above) + 2, is_equal, [&] { return spare ? (ELEMENT(spare, 1) = above, spare) : list_from(3 + functions.size(), at); });
}
OUTLINE P with_functions_of(P list, V above) {
  P shared = list_of_frames(ELEMENT(list, 0), above, ELEMENT(list, 2), { (const V*)DATA(list) + 3, LEN(list) - 3 });
  return keep(P_V(list)), shared;
}
static P dyn_frames_above(P list, V above) {
  if (LEN(list) > 3) TAIL with_functions_of(list, above);
  return list_of_frames(ELEMENT(list, 0), above, ELEMENT(list, 2), {}, list == R_P(unshared_frames) ? list : nullptr);
}
// `awaits` is a list of keys or undefined.
// `walk` is 0 to leave the stack out, 1 for its return addresses (and in parts the engine's frames), 2 for its functions and the engine's frames too, and 3 to go far.
static P dyn_frames(u64 limit, V above, u64 walk, V awaits) {
  B has_callees = walk >= 2;
  // Below the first request there is only the event loop.
  V of_engine = (has_callees || (walk && program.parts)) && requests_in_progress() > (walk < 3) ? engine_frames() : 0;
  u32 waiting = awaits ? LEN(V_P(awaits)) : 0;
  P trace = new_trace(limit, walk ? depth_for(limit) << (walk == 3 ? 5 : 0) : 0, awaits);
  u32 count = keys_in(trace) - waiting;
  u32 listed = has_callees || innermost_evaluation ? count : 0, next = 0;
  P out = nullptr;
  auto add = [&](u32 n, V function) {
    if (!function) return;
    if (!out) out = dyn_array(3 + listed), ELEMENT(out, 0) = P_V(trace), ELEMENT(out, 1) = 0, ELEMENT(out, 2) = of_engine, LEN(out) = 3;
    for (array_reserve(out, n + 4, 8); LEN(out) < n + 3;) ELEMENT(out, LEN(out)++) = 0;
    ELEMENT(out, LEN(out)++) = function;
  };
  if (listed) each_key(listed, [&](u32 pc, u64 fp) {
    if (pc >= IN_TEXT || !has_callees) return add(next++, pc >= IN_TEXT ? fp : 0);
    // Reading the table takes far longer than walking the stack.
    static struct { u32 pc, offset_at; } recent[128];
    auto& known = recent[key_hash(pc) % std::size(recent)];
    if (known.pc != pc) known = { pc, 0 }, each_frame(pc, [&](const Frame& f) { if (f.flags & TRACKED) known.offset_at = f.callee; });
    add(next++, known.offset_at && fp ? +UNTYPED(R, fp + UNTYPED(i32, R_P(known.offset_at))) : 0);
  });
  for (u32 n = 0; n < waiting; n++) if (V waiter = ELEMENT(V_P(awaits), n); !V_is_number(waiter)) add(count + n, place_in_text(waiter).function);
  if (!out) return list_of_frames(P_V(trace), above, of_engine);
  V last = 0, kept = 0;
  for (u32 n = 3; n < LEN(out); n++)
    if (V f = ELEMENT(out, n); (KEY_AT(trace, n - 3) & ~AWAITS_THERE) >= IN_TEXT && f != above) {
      if (f != std::exchange(last, f)) kept = without_variables(f);
      replace_at(DATA(out) + 8 * n, kept);
    }
  return with_functions_of(out, above);
}

static P frame_text(const u8* at) {
  u32 length = next_number(at);
  return length ? str_decode((u8*)at, length) : EMPTY;
}
// An own property that is a string with something in it.
static P own_text(V f, const char* name) {
  static Key atoms[2];
  Key& atom = atoms[*name == 'n'];
  Key key = atom ?: key_of(P_V(str_latin1((P)name, strlen(name))));
  if (is_atom(key)) atom = key;
  i64 n = shape_find(shape_of(V_P(f)), key);
  V found = n < 0 || PROPERTIES(shape_of(V_P(f)))[n].flags & LAZY ? 0 : +SLOT(body_of(V_P(f)), n);
  return V_is_ref(found) && TAG(V_P(found)) == STRING_TAG && LEN(V_P(found)) ? V_P(found) : 0;
}
// Whether a name came from a function that the table has, and not the trace.
static B has_named_constant;
static P name_of(const Frame& f) {
  has_named_constant |= f.callee && f.callee < HEAP;
  P declared = frame_text(f.name), given = f.callee ? own_text(f.callee, "name") : 0;
  if (f.flags & OF_TEXT && f.flags & OF_ACCESSOR) return str_slice(given, 4, LEN(given));
  // The engine only stores the name that a function is made with once that has been looked at.
  bool is_original = given && LEN(declared) && LEN(given) == LEN(declared) + (f.flags & OF_ACCESSOR ? 4 : 0) && str_matches(given, declared, LEN(given) - LEN(declared));
  if (f.callee && (!given || is_original)) given = own_text(f.callee, "displayName");
  return given ?: declared;
}
static B is_frame_of(const Frame& f, V function) {
  if (f.callee == function || (f.end && f.end == INFO(function)->to)) return true;
  P wanted = own_text(function, "name"), name = name_of(f);
  B is_same = wanted && str_equals(wanted, name);
  return is_same;
}
// The frames that the engine would show, from the innermost. `list` is what dyn_frames gives, or null. `room` gives storage for so many frames.
template<typename Room, typename Action> static void each_shown(const u8* keys, u32 length, u32 limit, P list, Room room, Action action, u32 window = 0) {
  // Reading the table is slow, so the innermost keys are tried first.
  u32 all = std::exchange(length, std::min(length, window ?: limit + 8));
  Frame* frames = nullptr;
  u32 count = 0, outer_action = DOES_OTHER, below_awaits = 0;
  V started = 0, above = list ? +ELEMENT(list, 1) : 0;
  B is_in_builtin = false, is_outermost = true;
  std::optional<Frame> left;
  auto add = [&](const Frame& f) { frames = room(count + 1), frames[count++] = f, left.reset(); };
  P of_engine = list ? V_P(ELEMENT(list, 2)) : nullptr;
  u32 served = -1;
  for (u32 n = 0; of_engine && n < std::min(length, served); n++) each_frame(UNTYPED(u32, keys + 4 * n), [&](const Frame& f) { if (f.flags & SERVES_ENGINE) served = n; });
  for (u32 n = length; n--;) {
    u32 key = UNTYPED(u32, keys + 4 * n);
    auto visit = [&](Frame f) {
      if (f.flags & TRACKED) f.callee = list && n + 3 < LEN(list) ? +ELEMENT(list, n + 3) : 0;
      if (n == served && f.flags & SERVES_ENGINE) {
        // A built-in in front of them stands for the first.
        if (std::exchange(is_outermost, false)) count = 0;
        else if (is_in_builtin && count) count--;
        for (const u8 *at = (const u8*)CHARS(of_engine), *end = at + LEN(of_engine); at < end;) {
          auto text = [&] { const u8* start = at; u32 length = next_number(at); return at += length, start; };
          u32 flags = next_number(at), line = next_number(at), column = next_number(at);
          add({ text(), text(), flags, 0, line, column, DOES_CALL, 0 });
        }
      }
      // A tail call that is refused has not left its frame.
      if (f.flags & REFUSES && left) add(*left), outer_action = DOES_OTHER;
      if (!key) return void((add(f), below_awaits = count));
      // The error that native code rejects with only has those that await it, by the names that they were written with.
      if (u32 first = UNTYPED(u32, keys); f.flags & BORROWS_NAME && (program.parts ? first & AWAITS_THERE : first < CODE)) f.name = (const u8*)"";
      if ((key < CODE && !(f.flags & OF_BUILTIN)) || key & AWAITS_THERE) return void(f.flags & (OF_MODULE | OF_SYSTEM | GENERATES) || (f.flags |= IS_AWAITING, f.callee = f.flags & OF_TEXT ? f.callee : 0, add(f), true));
      // Those that await only count if a job has resumed what they wait for.
      if (!(f.flags & (UNSEEN | OF_BUILTIN)) && std::exchange(is_outermost, false) && (!(f.flags & RESUMES) || f.action == DOES_START)) count = below_awaits;
      // The first call of an async function has two frames, and only the outer one knows the function.
      if (f.action == DOES_START) return void(started = f.callee);
      if (started) f.callee = std::exchange(started, 0);
      B constructs = outer_action == DOES_NEW || outer_action == DOES_SUPER;
      B is_called = outer_action != DOES_OTHER && (outer_action != DOES_ACCESS || f.flags & OF_ACCESSOR);
      if (f.flags & UNSEEN || (f.flags & OF_BUILTIN && (is_in_builtin || !is_called))) return void(f.action == DOES_NEW && is_called && (outer_action = DOES_NEW));
      // The system library stands for native code. `above` is true to see inside of it.
      if (f.flags & OF_SYSTEM && above != 3) {
        f.flags = is_in_builtin || !is_called || !*f.name || f.name[1] == '_' ? UNSEEN : OF_BUILTIN;
        return f.file = (const u8*)"", f.line = 0, is_in_builtin = true, outer_action = f.action, add(f);
      }
      // A call of Reflect.construct that is written out is an instruction, unless it fails.
      if (f.flags & STANDS_FOR_NEW && constructs && f.action == DOES_NEW) return;
      is_in_builtin = f.flags & OF_BUILTIN && f.action != DOES_CALLBACK, outer_action = f.action;
      if (constructs && f.flags & OF_CONSTRUCTOR) f.flags |= IS_CONSTRUCTING;
      else if (f.action == DOES_TAIL_CALL) return void(left = f);
      add(f);
    };
    if ((key & ~AWAITS_THERE) < IN_TEXT) each_frame(key & ~AWAITS_THERE, visit);
    else if (list && n + 3 < LEN(list)) visit(frame_in_text({ key & ~AWAITS_THERE, ELEMENT(list, n + 3) }));
  }
  // Only Error itself leaves out the constructors of its subclasses.
  B hides_heirs = true;
  if (count && frames[count - 1].flags & MAKES_TRACE) hides_heirs = !(frames[--count].flags & SHOWS_HEIRS);
  if (is_function(above)) while (count && !is_frame_of(frames[--count], above)) {}
  else while (hides_heirs && count && frames[count - 1].action == DOES_SUPER) count--;
  if (length < all && (u32)std::count_if(frames, frames + count, [](const Frame& f) { return !(f.flags & (UNSEEN | OF_BUILTIN)); }) <= limit) return each_shown(keys, all, limit, list, room, action, 3 * length);
  while (limit && count--) if (!(frames[count].flags & UNSEEN)) action(frames[count]), limit--;
}
template<typename Action> static void each_shown(P trace, P list, Action action) {
  Frame few[32], *frames = few;
  P storage = EMPTY;
  each_shown((const u8*)CHARS(trace) + 4, keys_in(trace), UNTYPED(u32, CHARS(trace)), list, [&](u32 count) {
    u32 size = LEN(storage) ?: sizeof few;
    if (count * sizeof(Frame) > size) storage = str_new(2 * size, 0), copy_bytes(DATA(storage), (P)frames, size), frames = (Frame*)DATA(storage);
    return frames;
  }, action);
}
// Those of all frames in the latest text.
static u32 flags_in_text;
static P text_of_frames(P trace, P list, B is_report) {
  flags_in_text = 0;
  P out = EMPTY;
  // In UTF-8, as the table has it.
  char pending[1024];
  u32 used = 0;
  auto append = [&](P part) { out = str_append(out, part); };
  auto flush = [&] { if (used) append(str_decode((u8*)pending, std::exchange(used, 0))); };
  auto say = [&](std::string_view part) {
    if (used + part.size() > sizeof pending - 16) flush();
    if (part.size() > sizeof pending - 16) append(str_decode((u8*)part.data(), part.size()));
    else copy_bytes(pending + used, part.data(), part.size()), used += part.size();
  };
  auto quote = [&](const u8* at) { u32 length = next_number(at); say({ (const char*)at, length }); };
  auto count = [&](u32 n) { char digits[10], *at = std::end(digits); do *--at = '0' + n % 10; while (n /= 10); say({ at, std::end(digits) }); };
  auto add = [&](P part) {
    if (std::string_view text(CHARS(part), LEN(part)); !IS_WIDE(part) && std::ranges::all_of(text, [](u8 c) { return c < 128; })) say(text);
    else flush(), append(part);
  };
  each_shown(trace, list, [&](const Frame& f) {
    if (is_report && !f.line) return;
    flags_in_text |= f.flags;
    say(is_report ? "\n      at " : "\n    at ");
    if (!(f.flags & OF_MODULE)) {
      P name = name_of(f);
      if (f.flags & IS_AWAITING) say("async ");
      if (f.flags & IS_CONSTRUCTING && LEN(name)) say("new ");
      LEN(name) ? add(name) : say("<anonymous>"), say(" (");
    }
    *f.file ? quote(f.file) : say(is_report ? "" : f.flags & WRITTEN_IN_JS ? "native" : "unknown");
    if (f.line) say(*f.file || !is_report ? ":" : ""), count(f.line), say(":"), count(f.column);
    if (!(f.flags & OF_MODULE)) say(")");
  });
  return flush(), out;
}
static P frames_text(P trace, u64 is_report) { return text_of_frames(trace, 0, is_report); }

// The package "agent-base", which most agents for proxies extend, tells the scheme of a request by looking for "node:https:" in a stack trace.
// Where the tiers call each other, a trace may lose that frame. So a function with that text gets one more while such a call is in progress.

enum class Scheme { None, Http, Https };
INLINE Scheme scheme_of(StringView file) { return file == "node:https"_s ? Scheme::Https : file == "node:http"_s ? Scheme::Http : Scheme::None; }
// That of the innermost frame of either module.
static Scheme static_scheme(void* from = nullptr) {
  Scheme found {};
  each_return(256, [&](u32 pc, u64) {
    static u32 of_neither[128];
    u32& known = of_neither[key_hash(pc) % std::size(of_neither)];
    if (found != Scheme::None || known == pc) return;
    each_frame(pc, [&](const Frame& f) {
      const u8* file = f.file;
      u32 length = next_number(file);
      if (Scheme own = scheme_of(std::span { (const Latin1Character*)file, length }); own != Scheme::None) found = own;
    });
    if (found == Scheme::None) known = pc;
  }, from);
  return found;
}
template<typename Test> static B has_engine_frame(u32 depth, Test test) {
  auto& vm = engine_realm()->vm();
  JSC::DeferGCForAWhile defer(vm);
  WTF::Vector<JSC::StackFrame> frames;
  return vm.interpreter.getStackTrace(engine_realm(), frames, 0, depth), frames.containsIf(test);
}
static Scheme engine_scheme(void) {
  Scheme found {};
  has_engine_frame(64, [&](auto& frame) { return Zig::hasSourcePosition(frame) && (found = scheme_of(Zig::displayPath(engine_realm()->vm(), frame))) != Scheme::None; });
  return found;
}
// If each tier has a call of another module, nothing tells which is the inner one.
INLINE B is_https(Scheme a, Scheme b) { return a != Scheme::Http && b != Scheme::Http && (a == Scheme::Https || b == Scheme::Https); }
// StringView::contains is slow, and with memmem the whole program is.
INLINE B has_part(StringView text, ASCIILiteral part) { return text.is8Bit() ? std::string_view((const char*)text.span8().data(), text.length()).contains(part.characters()) : text.contains(part); }
INLINE B seeks_https(StringView function) { return function.length() < 2048 && has_part(function, "node:https:"_s); }
static StringView running_text(const Evaluation&);
INLINE B text_seeks_https(void) { return UNLIKELY(innermost_evaluation) && seeks_https(running_text(*innermost_evaluation)); }
INLINE B shows_scheme(StringView trace) { return has_part(trace, "node:http:"_s) || has_part(trace, "node:https:"_s); }
OUTLINE B static_is_in_https(void) {
  Scheme own = static_scheme(), other {};
  if (own != Scheme::Http && requests_in_progress()) Natives::onThreadStack([&] { other = engine_scheme(); });
  return is_https(own, other);
}
static B engine_needs_https(StringView trace = {}) {
  B seeks = has_engine_frame(1, [](auto& frame) -> bool {
    auto* code = frame.codeBlock();
    if (code) return !code->unlinkedCodeBlock()->isBuiltinFunction() && seeks_https(code->source().view());
    // It may be a function of the program that AOT has compiled. The frame of the key 0 has the flag if any of those does.
    bool may_seek = false;
    return each_frame(0, [&](const Frame& f) { may_seek = f.flags & SEEKS_HTTPS; }), may_seek;
  });
  return seeks && !shows_scheme(trace) && is_https(static_scheme((u64*)programStack + SAVED_FRAME), engine_scheme());
}
constexpr auto HTTPS_FRAME = "\n    at request (node:https:1:1)"_s;

// Errors are mostly made at the same few places, by functions of the same names.
INLINE P recent_frames_text(P list, u64 is_report) {
  static struct { R trace, text; u32 flags, facts[32]; } recent[4];
  static u32 turn;
  P trace = V_P(ELEMENT(list, 0));
  u32 facts[32] {}, count = 0;
  B is_fixed = !is_report && !ELEMENT(list, 2) && LEN(trace) < 512;
  for (u32 n = 1; is_fixed && n < LEN(list); n++) {
    V f = ELEMENT(list, n);
    if (!f || !(is_fixed = is_function(f) && count < 30 && (n < 3 || (KEY_AT(trace, n - 3) & ~AWAITS_THERE) < IN_TEXT))) continue;
    P name = own_text(f, "name");
    is_fixed = P_V(name) < HEAP && !own_text(f, "displayName");
    facts[count++] = 2 * n + (f == ELEMENT(list, 1)), facts[count++] = word_for(P_R(name)), facts[count++] = INFO(f)->to;
  }
  for (auto& known : recent)
    if (is_fixed && known.trace && str_equals(R_P(known.trace), trace) && !memcmp(known.facts, facts, sizeof facts)) return flags_in_text = known.flags, V_P(known.text);
  has_named_constant = false;
  P text = text_of_frames(trace, list, is_report);
  if (!is_fixed || has_named_constant) return text;
  auto& known = recent[turn++ % std::size(recent)];
  known.trace = P_V(trace), known.text = P_V(text), known.flags = flags_in_text;
  return memcpy(known.facts, facts, sizeof facts), text;
}
INLINE StringView view_of(P);
static P dyn_frames_text(P list, u64 is_report) {
  P text = recent_frames_text(list, is_report);
  if (LIKELY(!(flags_in_text & SEEKS_HTTPS) && !text_seeks_https()) || is_report) return text;
  return shows_scheme(view_of(text)) || !static_is_in_https() ? text : str_add(text, str_latin1((P)HTTPS_FRAME.characters(), HTTPS_FRAME.length()));
}
// For each frame, a list of its name, file, line, column and flags.
static P dyn_sites(P list) {
  const Frame https { (const u8*)"\7request", (const u8*)"\12node:https", 0, 0, 1, 1, DOES_CALL, 0 };
  P out = dyn_array(0);
  B has_https = false, seeks = text_seeks_https();
  auto add = [&](const Frame& f) {
    seeks |= !!(f.flags & SEEKS_HTTPS), has_https |= *f.file == *https.file && !memcmp(f.file, https.file, 1 + *https.file);
    V facts[] = { P_V(name_of(f)), P_V(frame_text(f.file)), i64_V(f.line), i64_V(f.column), i64_V(f.flags) };
    P site = dyn_list(std::size(facts), facts);
    array_reserve(out, LEN(out) + 1, 8);
    ELEMENT(out, LEN(out)++) = P_V(site);
  };
  each_shown(V_P(ELEMENT(list, 0)), list, add);
  if (UNLIKELY(seeks) && !has_https && static_is_in_https()) add(https);
  return out;
}

// An error of the engine has frames of the bridge where those of static code belong. This runs on the engine's stack, and so stays out of the static heap.

INLINE const JSC::Identifier& trace_name(JSC::VM& vm) { return WebCore::builtinNames(vm).bunNativePtrPrivateName(); }
static B host_runs_ticks(void);
static u32 latest_trace_limit;
INLINE u32 engine_trace_limit(void) { return latest_trace_limit = std::min(engine_realm()->stackTraceLimit().value_or(0), 1000u) ?: 10; }
static String waiting_returns(void) {
  WTF::Vector<u32, 64> keys;
  const Relay* relay = innermost_relay;
  u64 depth = depth_for(engine_trace_limit());
  each_return(depth, [&](u32 pc, u64 fp) {
    for (; relay && keys.size() < depth && relay->frame < fp; relay = relay->outer) keys.append(relay->key);
    if (keys.size() < depth) keys.append(pc);
  }, (u64*)programStack + SAVED_FRAME);
  // As "awaitingPositions" in open/parts.js.
  if (program.parts && (Natives::Guest::isDraining() || host_runs_ticks())) keys.append(0);
  return std::span { (const Latin1Character*)keys.span().data(), 4 * keys.size() };
}
// Error.captureStackTrace replaces those of "note_crossing" too.
static void note_capture(JSC::JSObject* error) {
  auto& vm = error->vm();
  // A StaticTierError has its proxy under that name.
  if (auto noted = error->getDirect(vm, trace_name(vm)); noted && noted.isString()) error->putDirect(vm, trace_name(vm), JSC::jsString(vm, waiting_returns().impl()), (unsigned)JSC::PropertyAttribute::DontEnum);
}
static String engine_text(const u8* at) {
  u32 length = next_number(at);
  return String::fromUTF8ReplacingInvalidSequences(std::span { (const char8_t*)at, length });
}
static String returns_of(JSC::JSObject* error) {
  JSC::JSValue noted = error && error->isErrorInstance() ? error->getDirect(error->vm(), trace_name(error->vm())) : JSC::JSValue();
  return noted && noted.isString() ? String(JSC::asString(noted)->tryGetValue().data.get()) : waiting_returns();
}
// Those that follow so many frames of the engine. They are "cut" if one of the bridge came next.
template<typename Action> static void each_static_frame(String keys, u32 limit, u32 kept, B is_cut, B shows_ticks, Action action) {
  // Otherwise they have processTicksAndRejections already.
  if (!is_cut && keys.endsWith(StringView("\0\0\0\0"_span8))) keys = keys.left(keys.length() - 4);
  WTF::Vector<Frame, 32> frames;
  B is_first = true;
  each_shown((const u8*)keys.span8().data(), keys.length() / 4, limit + 1, 0, [&](u32 count) { return frames.resize(count), &frames[0]; }, [&](const Frame& f) {
    // That is the engine's function once more. Of the built-ins, only processTicksAndRejections has a later line.
    if (!(std::exchange(is_first, false) && f.flags & OF_BUILTIN && (f.line <= 1 || shows_ticks)) && kept++ < limit) action(f);
  });
}
constexpr auto FRAME_START = "\n    at "_s;
// The text has `count` frames. `was_cut`: any of the bridge are gone already.
static String with_frames_of(const String& keys, u32 limit, const String& stack, u32 count, B was_cut = false) {
  size_t end = stack.length(), kept = count;
  for (size_t at, to = end; count-- && to && (at = stack.reverseFind(FRAME_START, to - 1)) != notFound; to = at)
    if (is_of_bridge(StringView(stack).substring(at, to - at))) end = at, kept = count;
  StringBuilder out { OverflowPolicy::RecordOverflow };
  out.append(StringView(stack).left(end));
  B shows_ticks = StringView(stack).left(end).contains("at processTicksAndRejections ("_s);
  each_static_frame(keys, limit, kept, was_cut ? !shows_ticks : end < stack.length(), shows_ticks, [&](const Frame& f) {
    out.append(FRAME_START);
    if (!(f.flags & OF_MODULE)) *f.name ? out.append(f.flags & IS_CONSTRUCTING ? "new "_s : ""_s, engine_text(f.name), " ("_s) : out.append("<anonymous> ("_s);
    *f.file ? out.append(engine_text(f.file)) : out.append(f.flags & WRITTEN_IN_JS ? "native"_s : "unknown"_s);
    if (f.line) out.append(':', +f.line, ':', +f.column);
    if (!(f.flags & OF_MODULE)) out.append(')');
  });
  return out.hasOverflowed() ? stack : out.toString();
}
static String with_static_frames(JSC::JSObject* error, const String& stack, u32 count) {
  String all = with_frames_of(returns_of(error), engine_trace_limit(), stack, count);
  if (!error || LIKELY(!engine_needs_https(all))) return all;
  String longer = tryMakeString(all, HTTPS_FRAME);
  return longer.isNull() ? all : longer;
}
// The same for Error.prepareStackTrace.
static void add_static_sites(JSC::JSObject* error, JSC::MarkedArgumentBuffer& sites) {
  using enum Zig::CallSite::Flags;
  auto text = [](JSC::JSValue x) { return x.isString() ? String(JSC::asString(x)->tryGetValue().data.get()) : emptyString(); };
  u32 count = sites.size(), kept = 0;
  B shows_ticks = false;
  for (; kept < count; kept++) {
    auto* site = uncheckedDowncast<Zig::CallSite>(sites.at(kept));
    if (is_of_bridge(site->displayPath(text(site->sourceURL())))) break;
    shows_ticks |= text(site->functionName()) == "processTicksAndRejections"_s;
  }
  while (sites.size() > kept) sites.removeLast();
  each_static_frame(returns_of(error), engine_trace_limit(), kept, kept < count, shows_ticks, [&](const Frame& f) {
    WTF::OptionSet flags { IsStrict };
    flags.set(IsFunction, !(f.flags & OF_MODULE)), flags.set(IsConstructor, f.flags & IS_CONSTRUCTING), flags.set(IsNative, f.flags & OF_BUILTIN && !*f.file);
    // As "fileOfSite" of open/traces.js.
    String file = *f.file ? engine_text(f.file) : f.line ? "[unknown]"_s : "[native code]"_s;
    u32 at = 0;
    while (file.hasInfixStartingAt("../"_s, at) || file.hasInfixStartingAt("./"_s, at)) at = file.find('/', at) + 1;
    auto* site = Zig::CallSite::create(error->globalObject(), engine_text(f.name), at ? makeString("/$bunfs/root/"_s, file.substring(at)) : file, flags);
    if (f.line) site->setLineNumber(OrdinalNumber::fromOneBasedInt(f.line)), site->setColumnNumber(OrdinalNumber::fromOneBasedInt(f.column));
    sites.appendWithCrashOnOverflow(site);
  });
  if (LIKELY(!engine_needs_https())) return;
  for (u32 n = 0; n < sites.size(); n++)
    if (text(uncheckedDowncast<Zig::CallSite>(sites.at(n))->sourceURL()) == "node:https"_s) return;
  auto* site = Zig::CallSite::create(error->globalObject(), "request"_s, "node:https"_s, { IsStrict, IsFunction });
  site->setLineNumber(OrdinalNumber::fromOneBasedInt(1)), site->setColumnNumber(OrdinalNumber::fromOneBasedInt(1));
  sites.appendWithCrashOnOverflow(site);
}
// If one of an error's functions dies, the engine's collector turns its frames into text, by a hook that is not told whose they are. So the static ones follow later.
struct EarlyFrames final : JSC::HeapObserver {
  struct Error : JSC::ErrorInstance { using ErrorInstance::m_rareData; };
  JSC::VM& vm;
  B has_any = false;
  EarlyFrames(JSC::VM& engine) : vm(engine) {
    vm.heap.addObserver(this);
    vm.setOnComputeErrorInfo([this, format = WTF::move(vm.onComputeErrorInfo())](JSC::VM&, WTF::Vector<JSC::StackFrame>& frames, unsigned& line, unsigned& column, String& url) {
      return has_any = true, with_frames_of(emptyString(), 0, format(vm, frames, line, column, url), frames.size());
    });
  }
  // Where the previous error had its keys. Finding that is slow.
  struct Place { JSC::Structure* structure; JSC::PropertyOffset offset; };
  static void complete(JSC::VM& vm, JSC::ErrorInstance* error, Place& last) {
    auto& rare = error->*&Error::m_rareData;
    if (!rare || error->hasMaterializedErrorInfo() || error->framesBesideReturnAddresses() || error->returnAddresses()) return;
    String text = rare->stackString.get();
    if (text.isNull() || (text.length() && !text.startsWith(FRAME_START))) return;
    auto& [structure, offset] = last;
    if (structure != error->structure()) structure = error->structure(), offset = structure->getConcurrently(trace_name(vm).impl());
    JSC::JSValue keys = JSC::isValidOffset(offset) ? error->getDirect(offset) : JSC::jsUndefined();
    if (!keys || !keys.isString() || !JSC::asString(keys)->length()) return;
    u32 count = 0;
    for (size_t at = 0; (at = text.find(FRAME_START, at)) != notFound; at++) count++;
    // Asking for the limit may allocate.
    String whole = with_frames_of(JSC::asString(keys)->tryGetValue().data.get(), latest_trace_limit, text, count, true);
    Locker locker { error->cellLock() };
    rare->stackString = whole.releaseImpl(), error->putDirectWithoutBarrier(offset, JSC::jsEmptyString(vm));
  }
  void willGarbageCollect(void) final {}
  // The program's thread is stopped.
  void didGarbageCollect(JSC::CollectionScope) final {
    Place last {};
    if (auto* errors = vm.heap.errorInstanceSpace<JSC::SubspaceAccess::Concurrently>(); std::exchange(has_any, false) && errors)
      errors->forEachMarkedCell([&](JSC::HeapCell* cell, JSC::HeapCell::Kind) { complete(vm, static_cast<JSC::ErrorInstance*>(cell), last); });
  }
};
// When it first crosses. `is_new`: the request that is being answered may have made it.
OUTLINE void note_crossing(JSC::JSObject* o, B is_new) {
  auto& vm = o->vm();
  auto* error = uncheckedDowncast<JSC::ErrorInstance>(o);
  if (error->hasMaterializedErrorInfo() || error->getDirect(vm, trace_name(vm))) return;
  error->putDirect(vm, trace_name(vm), JSC::jsString(vm, is_new ? waiting_returns().impl() : StringImpl::empty()), (unsigned)JSC::PropertyAttribute::DontEnum);
  EarlyFrames::Place none {};
  EarlyFrames::complete(vm, error, none);
}

// Tail calls on a deep stack. See src/tails.ts.

// The first frame above that of the caller which `is_loop` accepts, provided that only tail calls lead from there to here.
template<typename Test> INLINE u64 find_loop(Test is_loop) {
  for (u64* fp = *(u64**)__builtin_frame_address(0); *fp > (u64)fp && *fp < DEEP; fp = (u64*)*fp) {
    static struct { u32 pc, loop; B is_tail; } recent[64];
    u64 pc = return_address(fp);
    if (pc - CODE > program.code_size) {
      if (is_loop(*fp, 0)) return *fp;
      continue;
    }
    auto& known = recent[key_hash(pc) % std::size(recent)];
    if (known.pc != pc) known = { pc, 0, false }, each_frame(pc, [&](const Frame& f) { if (f.flags & UNSEEN) known.loop |= f.end, known.is_tail = f.action == DOES_TAIL_CALL; });
    if (!known.is_tail) break;
    if (is_loop(*fp, known.loop)) return *fp;
  }
  return 0;
}
static u64 tail_loop(u64 id) { return find_loop([=](u64, u32 loop) { return loop == id; }); }
static V dyn_tail_loop(P f, V self, u64 count, const V* args, V target, P is_looped) {
  static u64 innermost;
  // The arguments, the function and `this`.
  static P waiting;
  if (!target && find_loop([](u64 fp, u32) { return fp == innermost; })) {
    P list = dyn_array(count + 2);
    for (u64 n = 0; n < count + 2; n++) ELEMENT(list, n) = n < count ? UNTYPED(V, args + n) : n == count ? P_V(f) : self;
    return LEN(list) = count + 2, waiting = list, 0;
  }
  u64 outer = std::exchange(innermost, target ? 0 : (u64)__builtin_frame_address(0));
  V result = (*is_looped = true, enter(f, self, count, args, target));
  while (P list = std::exchange(waiting, nullptr)) {
    count = LEN(list) - 2, *is_looped = true;
    result = enter(V_P(ELEMENT(list, count)), ELEMENT(list, count + 1), count, (V*)DATA(list), 0);
  }
  return innermost = outer, result;
}
