// clang-format off
// The messages of errors, as JavaScriptCore words them.

// Not makeString, since the first use of Bun's allocator takes a third more memory than a small program has.
static P joined_views(std::initializer_list<StringView> parts) {
  u64 length = 0, at = 0;
  B is_wide = false;
  for (auto part : parts) length += part.length(), is_wide |= !part.is8Bit() && !WTF::charactersAreAllLatin1(part.span16());
  if (length >= TOO_LONG) return str_ascii("Out of memory");
  P out = str_new(length, is_wide);
  for (auto part : parts)
    if (!is_wide && part.is8Bit()) copy_bytes(DATA(out) + at, (P)part.span8().data(), part.length()), at += part.length();
    else for (char16_t c : part.codeUnits()) is_wide ? ((u16*)DATA(out))[at++] = c : DATA(out)[at++] = c;
  return out;
}
template<typename... Parts> INLINE P joined(Parts... parts) { return joined_views({ StringView(parts)... }); }

// As in src/wording.ts: what a quoted expression is, and the last character of a message, which says how to add that.
enum { SITE_PLAIN, SITE_CALL, SITE_TAIL_CALL, SITE_NEW, SITE_SPREAD, SITE_KEY, SITE_UPDATE, SITE_IMPLIED_SUPER };
enum { QUOTES_ACCESS = 1, QUOTES_CALLEE, QUOTES_CALLER, QUOTES_CALLBACK, QUOTES_IN, QUOTES_ITERABLE, QUOTES_CLASS, QUOTES_APPLIED, QUOTES_NOTHING };
struct Quote { StringView text; u32 site; };
// In the program's own source it has a span instead of its text, since that takes time to expand and many messages do without it.
struct LazyQuote : Quote {
  u32 from = 0, length = 0, pc_in_part = 0;
  B is_of_system(void) const {
    B is_so = false;
    if (pc_in_part) each_frame(pc_in_part, [&](const Frame& f) {
      const u8* at = f.file;
      u32 size = next_number(at);
      std::string_view file((const char*)at, size);
      if (!(f.flags & OF_BUILTIN)) is_so = file.starts_with("node:") || file.starts_with("internal:");
    });
    return is_so;
  }
  StringView read(void) const { return length ? source_view(from, from + length) : text; }
};
static Quote quote_of(const Evaluation&);
// What the innermost frame of the program is evaluating. In the engine, one that has made a tail call is gone.
static LazyQuote current_quote(B is_in_callee) {
  auto rows = quote_rows();
  std::optional<LazyQuote> found;
  auto is_wanted = [&](u32 site) { return !found && !(is_in_callee && site == SITE_TAIL_CALL); };
  auto offer = [&](Quote quote) { if (is_wanted(quote.site)) found = LazyQuote { quote }; };
  auto offer_span = [&](u32 from, u32 length, u32 site) { if (is_wanted(site)) found = LazyQuote { { ""_s, site }, from, length }; };
  each_call(32, [&](u32 pc, u64) {
    if (found) return;
    static struct { u32 pc, first, count; } recent[32];
    auto& known = recent[pc * 0x9e3779b1 >> 27];
    if (known.pc != pc) if (auto same = std::ranges::equal_range(rows, pc, {}, &QuoteRow::key); true) known = { pc, same.begin() - rows.begin(), same.size() };
    if (!program.parts) for (auto& row : rows.subspan(known.first, known.count)) offer_span(row.from, row.length, row.site);
    else if (is_in_part(pc) && program.source_length) {
      // A span is found by reading those that come before it.
      static struct { u32 pc; CallSpan span; } last;
      if (last.pc != pc) use_note(pc), last = { pc, CallSpan::at(pc) };
      offer_span(last.span.from, last.span.length, last.span.site);
      if (found) found->pc_in_part = pc;
    }
  }, [&](const Evaluation& e) { if (!found) offer(quote_of(e)); });
  return found.value_or(LazyQuote {});
}
static P quoted_text(void) { return as_written(str_of(current_quote(false).read())); }
// Or null. Like the engine, this counts parentheses in strings too.
static StringView callee_in(StringView call) {
  if (!call.endsWith(')')) return {};
  for (u32 at = call.length(), depth = 0; --at;)
    if (!(depth += (call[at] == ')') - (call[at] == '('))) return call.left(at - 2 * call.left(at).endsWith("?."_s));
  return {};
}
static P worded(StringView form, StringView value, B is_instance, B quotes) {
  u32 how = form[form.length() - 1];
  LazyQuote quote = current_quote(how != QUOTES_ACCESS && how != QUOTES_CALLEE && how != QUOTES_APPLIED);
  u32 site = quote.site;
  StringView start = form[0] ? ""_s : value, rest = form.left(form.length() - 1).substring(!form[0]), text, callee;
  if (rest == " is not an object"_s) {
    if (site == SITE_SPREAD) return joined("Spread syntax requires ...iterable not be null or undefined"_s);
    if (site == SITE_UPDATE) return joined("Cannot access property of undefined or null"_s);
    if (site == SITE_KEY) return (text = quote.read()).isEmpty() ? joined("Cannot destructure null or undefined value"_s) : joined("Cannot destructure property '"_s, text, "' from null or undefined value"_s);
  }
  if (how == QUOTES_ITERABLE) return joined(site == SITE_SPREAD ? "Spread syntax requires ...iterable[Symbol.iterator] to be a function"_s : site == SITE_NEW ? "Type error"_s : rest);
  quotes = quotes || rest == " is not a function"_s || rest.endsWith(" is not a constructor"_s);
  if (!quotes || how == QUOTES_NOTHING || (how == QUOTES_CALLBACK && site != SITE_PLAIN)) return joined(start, rest);
  text = quote.read();
  if ((site == SITE_CALL || site == SITE_TAIL_CALL) && how != QUOTES_CALLER) callee = callee_in(text);
  if (site == SITE_IMPLIED_SUPER) text = "super(...args)"_s;
  B is_applied = how == QUOTES_APPLIED && (callee.endsWith(".call"_s) || callee.endsWith(".apply"_s)) && !callee.startsWith("Function.prototype."_s);
  if (text.isEmpty() || (how == QUOTES_APPLIED && !is_applied)) return joined(start, rest);
  if (how == QUOTES_CALLEE || how == QUOTES_CALLBACK || (is_applied && !form[0])) {
    if (!(callee = callee_in(text))) return joined(start, rest, " (near '..."_s, text, "...')"_s);
    // Bun's own modules have the private names of "call" and "apply".
    u32 at = (callee.endsWith(".call"_s) || callee.endsWith(".apply"_s)) && quote.is_of_system() ? callee.reverseFind('.') + 1 : 0;
    StringView holder = callee.left(at), mark = at ? "@"_s : ""_s;
    return joined(holder, mark, callee.substring(at), " is not a function. (In '"_s, holder, mark, text.substring(at), "', '"_s, holder, mark, callee.substring(at), "' is "_s, is_instance ? "an instance of "_s : ""_s, !is_instance && value.startsWith("Symbol("_s) ? "a Symbol"_s : value, ")"_s);
  }
  if (how == QUOTES_IN || how == QUOTES_CLASS) {
    StringView word = how == QUOTES_IN ? "in"_s : "instanceof"_s;
    if (size_t at = text.find(word); at != notFound && at == text.reverseFind(word))
      return joined(text.substring(at + word.length() + 1), how == QUOTES_IN ? rest : rest.substring(1), how == QUOTES_IN ? ""_s : "."_s, " (evaluating '"_s, text, "')"_s);
  }
  return joined(start, rest, " (evaluating '"_s, how == QUOTES_ACCESS && callee ? callee : text, "')"_s);
}
// A NUL at the start of `form` stands for `value`.
static P word_error(P form, P value, u64 is_instance, u64 quotes) {
  return !LEN(form) || str_code(form, LEN(form) - 1) > QUOTES_NOTHING ? (form) : as_written(worded(view_of(form), view_of(value), is_instance, quotes));
}

// Why a text is no JSON. This follows LiteralParser, which cannot run without a VM.
struct JSONChecker {
  enum { FAILED = -1, END = -2, STRING = -3, VALUE = -4, NAME = -5 };
  StringView text;
  u32 at = 0, start = 0;
  P problem = 0;
  i32 peek() { return at < text.length() ? text[at] : END; }
  B eat(std::string_view any) { return peek() > 0 && peek() < 128 && any.contains((char)peek()) && ++at; }
  B digits() { u32 from = at; while (eat("0123456789")) {} return at > from; }
  template<typename... Parts> i32 fail(Parts... parts) { return problem = problem ?: joined("JSON Parse error: "_s, parts...), FAILED; }
  i32 string() {
    while (!eat("\"")) {
      if (peek() < 32) return fail("Unterminated string"_s);
      if (text[at++] != '\\' || eat("\"\\/bfnrt")) continue;
      if (peek() == END) return fail("Unterminated string"_s);
      if (!eat("u")) return fail("Invalid escape character "_s, text.substring(at, 1));
      if (text.length() - at < 4) return fail("\\u must be followed by 4 hex digits"_s);
      for (u32 n = 0; n < 4; n++) if (!isASCIIHexDigit(text[at + n])) return fail("\"\\"_s, text.substring(at - 1, 5), "\" is not a valid unicode escape"_s);
    }
    return STRING;
  }
  i32 number() {
    if (eat("-"), !eat("0") && !digits()) return fail("Invalid number"_s);
    if (eat(".") && !digits()) return fail("Invalid digits after decimal point"_s);
    u32 end = at;
    return at = !eat("eE") || (eat("+-"), digits()) ? at : end, VALUE;
  }
  i32 next() {
    while (eat(" \t\r\n")) {}
    i32 c = (start = at, peek());
    if (c == END || eat("[]{}(),:.=;")) return c;
    if (eat("\"")) return string();
    if (c == '-' || isASCIIDigit(c)) return number();
    for (StringView word : { "true"_s, "false"_s, "null"_s }) if (text.substring(at).startsWith(word)) return at += word.length(), VALUE;
    while (isASCIIAlphanumeric(peek()) || peek() == '_' || peek() == '$' || (at > start && peek() >> 1 == 0x1006)) at++;
    return at > start ? NAME : c == '\'' ? fail("Single quotes (') are not allowed in JSON"_s) : fail("Unrecognized token '"_s, text.substring(at, 1), "'"_s);
  }
  i32 check() {
    WTF::Vector<char, 256> ends;
    for (i32 token = next();;) {
      if (token == '[' || token == '{') {
        ends.append(token + 2);
        if ((token = next()) != ends.last() && ends.last() == ']') continue;
        if (token != ends.last() && token != STRING) return fail("Expected '}'"_s);
        if (token == STRING) goto member;
        ends.removeLast();
      } else if (token == NAME) return fail("Unexpected identifier \""_s, text.substring(start, std::min(at - start, 200u)), at - start > 200 ? "...\""_s : "\""_s);
      else if (token != STRING && token != VALUE) return token == END ? fail("Unexpected EOF"_s) : fail("Unexpected token '"_s, text.substring(start, 1), "'"_s);
      for (; token = next(), token != ',' || ends.isEmpty(); ends.removeLast()) {
        if (ends.isEmpty()) return token == END ? END : fail("Unable to parse JSON string"_s);
        if (token != ends.last()) return fail(ends.last() == ']' ? "Expected ']'"_s : "Expected '}'"_s);
      }
      if ((token = next()) == ']' && ends.last() == ']') return fail("Unexpected comma at the end of array expression"_s);
      if (ends.last() == ']') continue;
      if (token != STRING) return fail("Property name must be a string literal"_s);
    member:
      if (next() != ':') return fail("Expected ':' before value in object property definition"_s);
      token = next();
    }
  }
};
static P json_problem(P text) {
  JSONChecker checker { view_of(text) };
  return checker.check(), checker.problem ?: EMPTY;
}
