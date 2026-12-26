// clang-format off
// What leads from a function of evaluator.h back to its text: for toString(), the wording of errors, and stack traces.

namespace Evaluator {
INLINE P source_of(V unit) { return V_P(ELEMENT(ELEMENT(unit, UNIT_SOURCE), SOURCE_TEXT)); }
struct Quoted { u32 from; Quote quote; };
static Quoted quoted_at(V f, u32 position) {
  V unit = CAPTURE(f, ITS_UNIT);
  const Routine* routine = routine_of(unit);
  Bookmark mark = row_at<Bookmark>(routine, routine->bookmarks, routine->quotes, position);
  u32 from = mark.offset ? mark.from : routine->from, rest = 0, row = mark.position;
  for (const u8* at = (u8*)routine + routine->quotes + mark.offset; (row += next_number(at)) <= position;) {
    u32 step = next_number(at);
    from += step >> 1 ^ -(step & 1), rest = next_number(at);
  }
  return { from, { view_of(source_of(unit)).substring(from, rest >> 3), rest & 7 } };
}
INLINE u32 position_of(const Evaluation& e) { return e.instruction - routine_of(CAPTURE(e.function, ITS_UNIT))->code; }
template<typename Action> INLINE void behind_each_line(StringView text, Action action) {
  for (u32 at = 1; at <= text.length(); at++)
    if (u32 c = text[at - 1]; c == '\n' || c == 0x2028 || c == 0x2029 || (c == '\r' && (at == text.length() || text[at] != '\n'))) action(at);
}
// Where each line but the first starts.
static std::span<const u32> lines_of(V unit) {
  V source = ELEMENT(unit, UNIT_SOURCE);
  if (!ELEMENT(source, SOURCE_LINES)) {
    u64 count = 0;
    behind_each_line(view_of(source_of(unit)), [&](u32) { count++; });
    P lines = str_new(4 * std::exchange(count, 0), 0);
    behind_each_line(view_of(source_of(unit)), [&](u32 at) { UNTYPED(u32, DATA(lines) + 4 * count++) = at; });
    replace_at(DATA(source) + 8 * SOURCE_LINES, P_V(lines));
  }
  P lines = V_P(ELEMENT(source, SOURCE_LINES));
  return { (const u32*)CHARS(lines), LEN(lines) / 4ul };
}
}

// Or null.
static P evaluated_source(P f) {
  using namespace Evaluator;
  if (!is_evaluated(f)) return nullptr;
  V unit = CAPTURE(f, ITS_UNIT);
  return str_slice(source_of(unit), routine_of(unit)->from, routine_of(unit)->to);
}
static StringView running_text(const Evaluation& e) {
  using namespace Evaluator;
  V unit = CAPTURE(e.function, ITS_UNIT);
  return view_of(source_of(unit)).substring(routine_of(unit)->from, routine_of(unit)->to - routine_of(unit)->from);
}
static Quote quote_of(const Evaluation& e) { return Evaluator::quoted_at(e.function, Evaluator::position_of(e)).quote; }

static B is_evaluated_frame(V f) { return INFO(f) == &Evaluator::descriptions[Evaluator::FRAME].info && LEN(CAPTURE(f, Evaluator::FRAME_SAVED)); }
static InText place_in_text(const Evaluation& e) { return { IN_TEXT + Evaluator::position_of(e), e.function }; }
static InText place_in_text(V frame) {
  V saved = CAPTURE(frame, Evaluator::FRAME_SAVED);
  return { IN_TEXT + (u32)V_i64(ELEMENT(saved, LEN(saved) - 1)) - 1, ELEMENT(saved, Evaluator::CALLEE) };
}
// What a stack trace keeps in place of a function, whose variables it must not keep alive.
static V without_variables(V f) {
  V other = Evaluator::new_function(CAPTURE(f, Evaluator::ITS_UNIT), 0);
  P name = own_text(f, "name") ?: own_text(f, "displayName") ?: EMPTY;
  return SLOT((Body*)(other + 4), 1) = P_V(name), other;
}
RARE Frame frame_in_text(InText place) {
  using namespace Evaluator;
  auto [at, quote] = quoted_at(place.function, place.key - IN_TEXT);
  auto [text, site] = quote;
  u32 form = routine_of(CAPTURE(place.function, ITS_UNIT))->form;
  V file = ELEMENT(ELEMENT(CAPTURE(place.function, ITS_UNIT), UNIT_SOURCE), SOURCE_FILE);
  Frame frame { .name = (const u8*)"", .file = (const u8*)BYTES_OF(V_P(file ?: +ELEMENT(support, FILE_NAME))), .callee = place.function };
  frame.flags = form >= FUNCTION ? OF_CONSTRUCTOR : form == ASYNC ? RESUMES : form == ASYNC_GENERATOR ? RESUMES | GENERATES : 0;
  if (P name = own_text(place.function, "name"); name && form == METHOD && (view_of(name).startsWith("get "_s) || view_of(name).startsWith("set "_s))) frame.flags = OF_ACCESSOR;
  frame.flags |= OF_TEXT;
  frame.action = site == SITE_CALL ? DOES_CALL : site == SITE_TAIL_CALL ? DOES_TAIL_CALL : site == SITE_IMPLIED_SUPER ? DOES_SUPER : site != SITE_NEW ? DOES_ACCESS : text.startsWith("super"_s) ? DOES_SUPER : DOES_NEW;
  // The engine points at the parenthesis of a call, at the dot of a member, and past a variable.
  if (frame.action != DOES_ACCESS) at += callee_in(text).length();
  else if (size_t mark = text.reverseFind(text.endsWith(']') ? '[' : '.'); mark != notFound) at += mark;
  else if (site == SITE_PLAIN && text.find([](char16_t c) { return isASCII(c) && !isASCIIAlphanumeric(c) && c != '_' && c != '$'; }) == notFound) at += text.length();
  auto lines = lines_of(CAPTURE(place.function, ITS_UNIT));
  u32 before = std::ranges::upper_bound(lines, at) - lines.begin();
  frame.line = 1 + before, frame.column = 1 + at - (before ? lines[before - 1] : 0);
  return frame;
}
