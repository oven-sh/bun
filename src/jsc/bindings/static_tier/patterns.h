// clang-format off
// The patterns that a program with the system library makes at run time. Yarr compiles and matches them, which needs no VM.

// The program of one. Its source is behind this, in UTF-16.
struct __attribute__((packed, aligned(4))) YarrProgram { u32 groups, mark; u64 serial : 48, flags : 16; u32 length; };
static_assert(sizeof(YarrProgram) == 20);
// In place of a length. A long source is not copied: the string is the only property of the program's typed array.
constexpr u32 SOURCE_APART = ~0u;
// Null if it is behind the program.
static StringView source_apart(YarrProgram* p, P code) { return p->length == SOURCE_APART ? view_of(V_P(SLOT(body_of(code), 0))) : StringView(); }
// No destructor tells when a pattern is gone, so only the latest ones stay compiled. Each may be used as sticky or not.
struct YarrEntry {
  // These are bits of the serial, so that a search need not ask: with any of them, it goes to "yarr_form". See stowed_patterns.h.
  static constexpr u64 STOWED = 1ul << 63, UNUSED_SINCE_REVIEW = STOWED / 2, UNUSED_SINCE_KEYS = STOWED / 4, UNUSED = UNUSED_SINCE_REVIEW | UNUSED_SINCE_KEYS;
  u64 serial;
  union { JSC::Yarr::BytecodePattern* forms[2]; u64 offset; };

  B is_stowed(void) { return serial & STOWED; }
  B is_loose(void) { return serial && !is_stowed(); }
  B is_of(YarrProgram* p) { return p->serial && (serial & ~(STOWED | UNUSED)) == p->serial; }
};
LARGE_TABLE(YarrEntry, yarr_entries, 1 << 16);
static u32 yarr_room = 1024, yarr_misses;
// A lasting pattern keeps its number, so none may come again.
static u64 yarr_serials;
// See "share_ranges".
constexpr u32 MIN_SHARED_RANGES = 64;
#include "stowed_patterns.h"

// A class such as \p{L} takes kilobytes, and many patterns have the same ones. Yarr only reads these, so they can share a list.
using WideRanges = WTF::Vector<JSC::Yarr::CharacterRange>;
struct SharedRanges { WideRanges ranges; u32 users = 0; };
static struct YarrAllocator { WTF::BumpPointerAllocator frames; SharedRanges shared[64]; }* yarr_allocator;
static WideRanges* long_ranges_of(JSC::Yarr::BytecodePattern* form) {
  return form && form->m_flatProgram && form->m_flatProgram->wideRanges.size() >= MIN_SHARED_RANGES ? &form->m_flatProgram->wideRanges : nullptr;
}
static JSC::Yarr::BytecodePattern* share_ranges(JSC::Yarr::BytecodePattern* form) {
  WideRanges* own = long_ranges_of(form);
  if (!own) return form;
  auto& all = yarr_allocator->shared;
  SharedRanges* s = std::ranges::find_if(all, [&](SharedRanges& s) { return s.ranges.size() == own->size() && !memcmp(s.ranges.begin(), own->begin(), own->sizeInBytes()); });
  if (s == std::end(all) && (s = std::ranges::find(all, 0u, &SharedRanges::users)) == std::end(all)) return form;
  if (!s->users++) s->ranges = WTF::move(*own);
  // It does not own that buffer, so only "delete_form" may destroy it.
  return own->clear(), memcpy((void*)own, &s->ranges, sizeof *own), form;
}
static void delete_form(JSC::Yarr::BytecodePattern* form) {
  if (WideRanges* own = long_ranges_of(form))
    for (SharedRanges& s : yarr_allocator->shared)
      if (s.users && s.ranges.begin() == own->begin() && (std::construct_at(own), !--s.users)) s.ranges.clear();
  if (form) hold_of_patterns.loose -= form->m_extraMemorySize;
  delete form;
}
INLINE void reset_entry(YarrEntry& entry, u64 serial) {
  if (entry.is_stowed()) unstow(entry, {});
  for (auto* form : std::exchange(entry, { serial, {} }).forms) delete_form(form);
}
// They are compiled again when they are next used.
static void forget_yarr(void) { memset(yarr_entries, 0, yarr_room * sizeof *yarr_entries), std::ranges::fill(re_handed, Handed {}), yarr_allocator = nullptr; }

// Yarr reads a few options.
INLINE void with_yarr_options(auto run) {
  auto& options = g_jscConfig.options;
  B is_early = !options.isFinalized;
  if (is_early) options.allowUnfinalizedAccess = options.useRegExpAlternationFactoring = true, options.maxRegExpStackSize = 192 * MB;
  run();
  if (is_early) options.allowUnfinalizedAccess = false;
}
// It also checks the thread's own stack.
INLINE void in_yarr(auto run) { with_yarr_options([&] { Natives::onThreadStack(run); }); }
// Whether a valid source has a class, but none that needs the flag "v". With that flag, Yarr goes through each code point of a class.
static B has_only_plain_classes(StringView source) {
  B has_class = false, is_inside = false;
  for (u32 at = 0; at + 1 < source.length(); at += 1 + (source[at] == '\\')) {
    char16_t c = source[at], next = source[at + 1];
    if (is_inside && (c == '[' || (c == '\\' && next == 'q') || (c == next && (c == '-' || c == '&')))) return false;
    // A modifier may ignore case, which the two flags do differently.
    if (c == '(' && next == '?' && at + 2 < source.length() && isASCIIAlpha(source[at + 2])) return false;
    if (c == '[' || c == ']') has_class = true, is_inside = c == '[';
  }
  // The name of each property of strings has that.
  return has_class && !source.contains("_Emoji"_s) && !source.contains("_Sequence"_s);
}
static JSC::Yarr::BytecodePattern* yarr_form(YarrProgram* p, B sticky, StringView apart = {}) {
  using namespace JSC::Yarr;
  if (!yarr_allocator) yarr_allocator = new YarrAllocator;
  YarrEntry* entry = yarr_entries + (p->serial & (yarr_room - 1));
  if (!entry->is_of(p)) {
    // More patterns are in use than there is room for.
    if (p->serial && ++yarr_misses > yarr_room && yarr_room < std::size(yarr_entries)) yarr_room *= 2, yarr_misses = 0;
    entry = yarr_entries + ((p->serial = ++yarr_serials) & (yarr_room - 1));
    reset_entry(*entry, p->serial);
  }
  entry->serial &= ~YarrEntry::UNUSED;
  if (!entry->is_stowed() && entry->forms[sticky]) return entry->forms[sticky];
  make_room_for_form();
  auto flags = OptionSet<Flags>::fromRaw(p->flags);
  auto error = JSC::Yarr::ErrorCode::NoError;
  flags.set(Flags::Sticky, sticky);
  String source = apart.isNull() ? String(StringImpl::create8BitIfPossible(std::span((const char16_t*)(p + 1), p->length))) : apart.toStringWithoutCopying();
  if (entry->is_stowed() && (unstow(*entry, apart.isNull() ? source : String()), entry->forms[sticky])) return entry->forms[sticky];
  if (flags.contains(Flags::UnicodeSets) && !flags.contains(Flags::IgnoreCase) && has_only_plain_classes(source) && !hasError(checkSyntax(source, "u"_s)))
    flags = (flags - Flags::UnicodeSets) | Flags::Unicode;
  YarrPattern pattern(source, flags, error, ExecutionMode::IncludeSubpatterns, PatternAnalysis::Performed);
  if (hasError(error) || pattern.offsetsSize() > RE_REGISTERS) return 0;
  p->groups = pattern.m_numSubpatterns + 1;
  auto* form = byteCompile(pattern, &yarr_allocator->frames, error, nullptr, source).release();
  // Those characters may move or be freed. "yarr_interpret" lends them again.
  if (form && !apart.isNull()) form->m_source = {};
  return entry->forms[sticky] = share_ranges(count_form(form));
}
// A longer source is looked up by its length, and may stay a rope. link.ts and open/utilities.js have the same number.
constexpr u64 LONG_SOURCE = 8192;
// Of two strings of the same length. The second is flat.
static B is_same_source(P s, P known) {
  if (!is_sum(s) || IS_WIDE(s) > IS_WIDE(known) || !is_seldom_read(s, 1)) return s == known || str_matches(s, known, 0);
  u16 piece[4096];
  for (u64 at = 0, wide = IS_WIDE(known), count; (count = std::min(LEN(s) - at, std::size(piece))); at += count)
    if (copy_range((P)piece, wide, s, at, count); memcmp(piece, DATA(known) + (at << wide), count << wide)) return false;
  return true;
}
// What the build has compiled of a pattern that the profile has, or undefined.
static V re_recorded(P source, P flags) {
  if (!program.recorded_patterns) return 0;
  const u32 *table = (u32*)R_P(program.recorded_patterns), count = *table++;
  for (const u32& hash : std::ranges::equal_range(std::span(table, count), LEN(source) > LONG_SOURCE ? LEN(source) : (u32)str_hash(source))) {
    P list = R_P((&hash)[count]), own = V_P(ELEMENT(list, 1));
    B is_same = LEN(own) == LEN(flags) && LEN(ELEMENT(list, 0)) == LEN(source);
    for (u32 n = 0; n < LEN(own); n++) is_same &= view_of(flags).contains((char16_t)str_code(own, n));
    if (is_same && is_same_source(source, V_P(ELEMENT(list, 0)))) return P_V(list);
  }
  return 0;
}
// A line of JSON in a file beside the profile.
RARE void add_to_profile(const char* suffix, StringBuilder& line) {
  u64 length;
  P bytes = str_encode(str_of(line.toString()), &length);
  int fd = open((std::string(R_P(parts.profile)) + suffix).c_str(), O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0666);
  if (fd < 0 || write(fd, bytes, length) < 0 || close(fd)) die("cannot write to the profile");
  dealloc(bytes);
}
RARE void record_pattern(P source, P flags) {
  StringBuilder line;
  line.appendQuotedJSONString(makeString(view_of(flags), '/', view_of(source))), line.append('\n');
  add_to_profile(".patterns", line);
}
// A long source takes memory and time even if its pattern is never used.
static void re_note_new(P source, P flags) {
  if (marks && LEN(source) > LONG_SOURCE) record_pattern(source, flags);
}
INLINE u32 add_to_crc(u32 crc, u8 byte) {
  for (int n = (crc ^= byte, 0); n < 8; n++) crc = crc >> 1 ^ (crc & 1) * 0xedb88320;
  return crc;
}
// A pattern that keeps the interpreter busy gets the mark that its matcher would have set, and any other the next one. See "marksOfMatchers".
RARE void record_search(P pattern, P s) {
  static auto* costs = new HashMap<u64, u64>;
  u64& cost = costs->add(P_V(pattern) << 32 | 2 * LEN(pattern) | IS_WIDE(s), 0).iterator->value;
  constexpr u64 BUSY = 512;
  B is_first = !cost;
  if (state.counting.cause || cost >= BUSY || ((cost += LEN(s) + 16) < BUSY && !is_first)) return;
  u32 crc = ~0u;
  for (u64 at = 0, end = 4 * re_end((i32*)BYTES_OF(pattern), LEN(pattern)); at < end + 4; at++) crc = add_to_crc(crc, at < end ? BYTES_OF(pattern)[at] : 0);
  note_use(~crc + (cost < BUSY)), note_use((IS_WIDE(s) ? crc : ~crc) + (cost < BUSY));
}
INLINE void note_search(P pattern, P s) {
  if (UNLIKELY(marks)) record_search(pattern, s);
}
// Fills in a program that has room for the source and for a last word of 0. Returns whether it compiles.
// In parts, a program without room for the source keeps the string instead.
static B re_compile(P code, P source, P flags) {
  auto* p = (YarrProgram*)BYTES_OF(code);
  auto parsed = JSC::Yarr::parseFlags(view_of(flags));
  B has_room = 4ul * LEN(code) >= sizeof *p + 2ul * LEN(source) + 4;
  if (!parsed || (!has_room && (!HAS_PARTS || 4ul * LEN(code) < sizeof *p + 4 || shape_of(code)->count))) return false;
  if (!has_room) flatten(source), add_property(body_of(code), parts.value_key, P_V(without_owner(unowned(source))), 0);
  *p = { 0, YARR_MARK, 0, parsed->toRaw(), has_room ? LEN(source) : SOURCE_APART };
  if (has_room) for (u32 n = 0; n < LEN(source); n++) ((char16_t*)(p + 1))[n] = str_code(source, n);
  if (marks) record_pattern(source, flags);
  B compiles;
  StringView apart = source_apart(p, code);
  return in_yarr([&] { compiles = yarr_form(p, parsed->contains(JSC::Yarr::Flags::Sticky), apart); }), compiles;
}
OUTLINE i32 yarr_interpret(YarrProgram* p, P s, i64 from, B sticky, P code) {
  i32 at = -1;
  StringView apart = source_apart(p, code);
  in_yarr([&] {
    auto* form = yarr_form(p, sticky, apart);
    auto splits_pair = [&](i64 n) { return form->eitherUnicode() && n > 0 && n < LEN(s) && U16_IS_LEAD(str_code(s, n - 1)) && U16_IS_TRAIL(str_code(s, n)); };
    if (!form || (sticky && splits_pair(from))) return;
    // Yarr compiles the source again if the flat program gives up.
    B lends = !apart.isNull() && form->m_flatProgram;
    if (lends) form->m_source = apart.toStringWithoutCopying();
    do at = JSC::Yarr::interpret(form, view_of(s), from + splits_pair(from), (u32*)state.re_registers);
    while (splits_pair(from = at));
    if (lends) form->m_source = {};
  });
  return at;
}
// Nearly every pattern has a flat program. That does not recurse, so it runs on any stack.
INLINE i32 yarr_match(YarrProgram* p, P s, i64 from, B sticky, P code) {
  using enum JSC::Yarr::JSRegExpResult;
  YarrEntry& entry = yarr_entries[p->serial & (yarr_room - 1)];
  if (STRESSING) stow_by_turns(entry);
  auto* flat = entry.serial == p->serial && entry.forms[sticky] ? entry.forms[sticky]->m_flatProgram.get() : nullptr;
  auto may_split_pair = [&](u32 n) __attribute__((always_inline)) { return IS_WIDE(s) && flat->isInUnicodeMode && n < LEN(s) && U16_IS_TRAIL(((u16*)DATA(s))[n]); };
  if (UNLIKELY(!flat || may_split_pair(from))) return yarr_interpret(p, s, from, sticky, code);
  if (!IS_WIDE(s) && flat->firstUnits.isKnown && from < LEN(s) && !flat->firstUnits.contains((Latin1Character)(u8)DATA(s)[from])) return -1;
  u32* found = (u32*)state.re_registers;
  auto result = NoMatch;
  auto match = [&] __attribute__((always_inline)) {
    result = IS_WIDE(s) ? matchFlatProgram(*flat, view_of(s), from, found) : matchFlatProgram(*flat, std::span((const Latin1Character*)DATA(s), LEN(s)), from, found);
    if (UNLIKELY(result == JITCodeFailure)) result = matchFlatProgramBehindSurrogate(*flat, view_of(s), from, found);
  };
  // Compiling has set the options.
  ASSERT_ENABLED ? with_yarr_options(match) : match();
  return result == NoMatch ? -1 : LIKELY(result == Match && !may_split_pair(*found)) ? *found : yarr_interpret(p, s, from, sticky, code);
}
// The text is flat. The last argument is the typed array of the program, if it has one.
INLINE i64 yarr_run(YarrProgram* p, P s, i64 from, B sticky, P code = 0) {
  i32 at = (from = i64_max(from, 0)) > LEN(s) ? -1 : yarr_match(p, s, from, sticky, code);
  if (at < 0) return -1;
#pragma clang loop unroll(disable) vectorize(disable)
  for (u32 n = 2; n < 2 * p->groups; n += 2)
    if (i32* range = state.re_registers + n; range[0] < 0 || range[1] < range[0]) range[0] = range[1] = -1;
  return at;
}
// One that keeps Yarr busy is known by its source.
RARE void record_yarr_search(P code) {
  auto* p = (YarrProgram*)BYTES_OF(code);
  static auto* counts = new HashMap<YarrProgram*, u8>;
  if (++counts->add(p, 0).iterator->value) return;
  u32 crc = ~0u;
  if (p->length == SOURCE_APART) for (char16_t unit : source_apart(p, code).codeUnits()) crc = add_to_crc(add_to_crc(crc, unit), unit >> 8);
  else for (u8 byte : std::span((u8*)(p + 1), 2 * p->length)) crc = add_to_crc(crc, byte);
  note_use(~crc);
}
static i64 yarr_search(P code, P s, i64 from, B sticky) {
  if (UNLIKELY(marks)) record_yarr_search(code);
  return yarr_run((YarrProgram*)BYTES_OF(code), s, from, sticky, code);
}
// The first position that the texts of every match leave for one.
static i64 yarr_first_start(JSC::Yarr::BytecodePattern& form, P s, i64 from) {
  auto find = [&](auto units) -> i64 {
    if (auto* flat = form.m_flatProgram.get(); flat && flat->textOfEveryMatch)
      if (!flat->textOfEveryMatch->allowsEmptyMatchAtEnd && !holdsRequiredText(*flat->textOfEveryMatch, units, from)) return LEN(s) + 1l;
    JSC::Yarr::RequiredTextPlaces places {};
    if (form.m_requiredTexts.isEmpty()) return from;
    // The first answer allows for the alternatives that begin with "^".
    if (from && form.m_requiredTexts[0].isFirstAttemptAlwaysMade) nextStartWithRequiredTexts(form.m_requiredTexts, units, 0, places);
    return nextStartWithRequiredTexts(form.m_requiredTexts, units, from, places);
  };
  return view_of(s).is8Bit() ? find(view_of(s).span8()) : find(view_of(s).span16());
}
// The same, by a search that keeps a table of what has failed. On its own, Yarr does not take to that for runs that it reads again.
static i64 yarr_remembered_start(JSC::Yarr::FlatProgram* flat, P s, i64 from) {
  using namespace JSC::Yarr;
  if (!flat || !flat->runSuffixMemoRows || flat->jitCountsTurns || flat->captureKeyedMemoRows) return from;
  // These have better ways.
  if (flat->skipsStartsBehindFailedRuns || flat->programThatStepsBackwardByCharacter) return from;
  auto result = matchFlatProgram(*flat, view_of(s), from, (u32*)state.re_registers, FlatMatchPolicy::RemembersFromStart);
  return result == JSRegExpResult::NoMatch ? LEN(s) + 1l : result == JSRegExpResult::Match ? state.re_registers[0] : from;
}
// Whether Yarr would have to do without its table. As in "matchRemembering".
static B yarr_lacks_table(JSC::Yarr::FlatProgram* flat, u64 length) {
  return flat && flat->positionKeyedMemoRows * (length + 1) > 8 << 20;
}
// Where the match is, if Yarr finds out in a few steps for each character. It is behind the text if there is none.
static std::optional<i64> yarr_quick_start(JSC::Yarr::FlatProgram* flat, P s, i64 from) {
  using namespace JSC::Yarr;
  // Such a program stops after those steps. Any other starts over.
  B counted = std::exchange(flat->jitCountsTurns, true);
  auto result = matchFlatProgram(*flat, view_of(s), from, (u32*)state.re_registers);
  flat->jitCountsTurns = counted;
  if (result == JSRegExpResult::NoMatch) return LEN(s) + 1l;
  return result == JSRegExpResult::Match ? std::optional<i64>(state.re_registers[0]) : std::nullopt;
}
static void delete_program(YarrProgram* p) {
  if (YarrEntry& entry = yarr_entries[p->serial & (yarr_room - 1)]; entry.is_of(p)) reset_entry(entry, 0);
  fastFree(p);
}
// The rest of a search that has spent its budget. Yarr remembers what has failed, and gives up only where the engine does.
// The low bits say that the text is wide, and that this is early. Then Yarr only takes over if it can skip some of the text.
RARE i64 re_hand_over(const i32* code, u64 size_and_bits, P data, u64 origin_and_length, i64 from, i64 last) {
  u32 size = size_and_bits / 4, count = code[size - 3], length = origin_and_length;
  if (Vector& stack = state.re_stack; stack.capacity > 8 * re_max_stack(0)) advise((u64)(stack.items + stack.length), (u64)(stack.items + stack.capacity), MADV_DONTNEED);
  // See "withSharedSets" of src/patterns.ts.
  P source = code[size - 2] < 0 ? R_P(code[size - 4]) : 0;
  if (source) count = LEN(source);
  StringBuilder flags;
  for (char flag : { 'i', 'm', 's', 'u', 'v' }) if (code[size - 2] >> (flag - 'a') & 1) flags.append(flag);
  auto* p = new (fastMalloc(sizeof(YarrProgram) + 2 * count)) YarrProgram { 0, YARR_MARK, 0, JSC::Yarr::parseFlags(flags.toString())->toRaw(), count };
  for (u32 n = 0; n < count; n++) ((u16*)(p + 1))[n] = source ? str_code(source, n) : UNTYPED(u16, (P)(code + re_end(code, size)) + 2 * n);
  B is_interpreted = size_and_bits & RE_IS_INTERPRETED;
  B was_patient = std::exchange(re_is_patient, false);
  Handed known = std::exchange(handed_at(code), {});
  if (known.yarr) {
    B is_same = known.yarr->length == count && known.yarr->flags == p->flags && !memcmp(known.yarr + 1, p + 1, 2 * count);
    delete_program(is_same ? std::exchange(p, known.yarr) : known.yarr);
    // It has had the small budget of another pattern.
    if (!is_same && known.code == code && is_interpreted) return delete_program(p), re_is_patient = true, RE_GO_ON;
    if (!is_same || length >= known.hard_below) known = {};
  }
  Sequence text { { IMMORTAL | STRING_TAG }, length, P_R(data), size_and_bits / 2 & WIDE };
  // After one match that took the whole budget, the next one in that text is likely to. The addresses are only compared.
  static struct { const i32* code; P data; u64 length; i64 from; } spent;
  B follows = spent.code == code && spent.data == data && spent.length == length && spent.from < from;
  B is_early = size_and_bits & 1 && !follows, sticky = from == last;
  if (is_interpreted && was_patient && !(size_and_bits & 1)) known.hasty = 31;
  B takes_over = !is_early;
  i64 start = from;
  // How far the search had come when it got its latest budget, and the lengths of all that it has got.
  static struct { i64 from; u64 granted; } progress;
  if (size_and_bits & 1) progress = { from, 0 };
  in_yarr([&] {
    // A sticky one has no texts.
    auto* form = yarr_form(p, sticky && !is_early);
    if (!form) return;
    auto* flat = form->m_flatProgram.get();
    // Where Yarr counts turns, it may give up on a match that this search would find. So that is put off as long as possible.
    B is_thorough = flat && !flat->jitCountsTurns;
    // It is not worth waiting with hardly any of the text left.
    B is_near_end = length - from < length / 256;
    auto flat_of_search = [&] { return (form = yarr_form(p, sticky)) ? form->m_flatProgram.get() : nullptr; };
    if (is_early && is_thorough && is_near_end) is_early = false, takes_over = true, flat = flat_of_search();
    if (is_early) {
      start = yarr_first_start(*form, (P)&text, from);
      takes_over = is_thorough && !sticky && (start > from + 64 || flat->skipsStartsBehindFailedRuns);
      // If it counts turns, an answer that is not quick may take a million of them.
      if (!is_thorough && start <= last && (is_interpreted || is_near_end)) {
        if (!known.hard_below && (flat = flat_of_search()))
          if (auto found = yarr_quick_start(flat, (P)&text, start)) return takes_over = true, (void)(start = from = *found);
        known.hard_below = known.hard_below ?: is_interpreted * (2 * length + 16);
        re_is_patient = !known.hasty, known.hasty -= !!known.hasty;
      }
      if (!takes_over) return;
    } else if (!is_interpreted && from > progress.from && progress.granted < 1 << 22 && yarr_lacks_table(flat, length)) {
      // Yarr would make much the same search as compiled code, but slowly.
      if (auto found = progress.granted ? std::nullopt : yarr_quick_start(flat, (P)&text, from)) return (void)(start = from = *found);
      return takes_over = false, (void)(progress = { from, progress.granted + length + 512 });
    } else if (is_thorough) spent = { code, data, length, from };
    // Yarr always tries such a pattern where a search starts, and the engine may never get to this place.
    if (!sticky && std::ranges::any_of(form->m_requiredTexts, &JSC::Yarr::RequiredText::isFirstAttemptAlwaysMade)) from = origin_and_length >> 32;
    if (!is_early) start = from = yarr_remembered_start(flat, (P)&text, from);
  });
  i64 at = start > length ? -1 : !takes_over ? RE_GO_ON - (start - from) : yarr_run(p, (P)&text, from, sticky);
  // The latest one always stays, since compiling it takes far less than another budget.
  constexpr u64 MAX_KEPT_SOURCE = 1 << 15;
  u64 kept = count;
  for (Handed& other : re_handed)
    if (other.yarr && kept + other.yarr->length > MAX_KEPT_SOURCE) delete_program(std::exchange(other, {}).yarr);
    else if (other.yarr) kept += other.yarr->length;
  return handed_at(code) = { code, p, known.hard_below, known.hasty }, at;
}
// Why a pattern is invalid.
static P re_problem(P source, P flags) {
  if (!JSC::Yarr::parseFlags(view_of(flags))) return str_ascii("Invalid flags supplied to RegExp constructor.");
  return str_of(JSC::Yarr::errorMessage(JSC::Yarr::checkSyntax(view_of(source), view_of(flags))));
}

// The program may keep more different patterns than "recentPattern" of the prelude does, and would then get each of them over and over.
// These are no roots. The collector takes out those that die or may move, and leaves their hashes. See "re_share" in weak.h.
NO_ROOT struct LivePatterns {
  struct Entry { R pattern; u32 hash; };
  std::span<Entry> all;
  // Of the entries with a pattern, and of those with a hash.
  u32 count, taken;
  // The hashes of the patterns that a young collection may find dead.
  VectorOf<u32> young;

  Entry& find(u32 hash) {
    for (u32 n = mix(hash);; n++) if (Entry& entry = all[n & (all.size() - 1)]; !entry.hash || entry.hash == hash) return entry;
  }
  void make_room(void) {
    if (2 * taken < all.size()) return;
    u64 size = std::bit_ceil(3ul * count + 256);
    auto old = std::exchange(all, { (Entry*)fastZeroedMalloc(size * sizeof(Entry)), size });
    for (Entry entry : old) if (entry.pattern) find(entry.hash) = entry;
    fastFree(old.data()), taken = count;
  }
} live_patterns;
