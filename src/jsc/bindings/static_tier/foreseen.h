// clang-format off
// Functions from strings that the build has compiled, since a recorded run has made them. See src/parts/foreseen.ts.

// All of this is in the image, so an address has 32 bits.
// Sorted by their length and their checksum, so that a search reads only the text that it finds.
struct ForeseenText { u32 length, checksum, opening, text, maker; };
// "sloppy_ends" is a list that ends with 0.
struct Foreseen { u32 sloppy_ends, count; ForeseenText texts[]; };
INLINE const Foreseen* foreseen(void) { return HAS_PARTS ? (Foreseen*)R_P(parts.foreseen) : nullptr; }

// A function that makes a new function with that text, or undefined. "opening" is where its body starts.
static V dyn_foreseen(V given, i64 opening) {
  P text = V_P(given);
  if (!foreseen()) return 0;
  auto alike = std::ranges::equal_range(std::span(foreseen()->texts, foreseen()->count), (u32)LEN(text), {}, &ForeseenText::length);
  u32 checksum = 0;
  for (u32 at = 0; alike.size() > 1 && at < LEN(text); at++) checksum = 31 * checksum + str_code(text, at);
  if (alike.size() > 1) alike = std::ranges::equal_range(alike, checksum, {}, &ForeseenText::checksum);
  for (const ForeseenText& known : alike) if (known.opening == opening && str_equals(R_P(known.text), text)) return known.maker;
  return 0;
}
static B is_foreseen_sloppy(V f) {
  if (foreseen()) for (const u32* end = (u32*)R_P(foreseen()->sloppy_ends); *end; end++) if (*end == INFO(f)->to) return true;
  return false;
}

// Each once, and no more than a build could use.
RARE void record_text(P text) {
  static auto* seen = new HashSet<String>;
  static u64 total;
  if (total > 2 << 20 || !view_of(text).left(26).contains(" anonymous("_s) || !seen->add(view_of(text).toString()).isNewEntry) return;
  total += LEN(text) + 100;
  StringBuilder line;
  line.appendQuotedJSONString(view_of(text).toString()), line.append('\n');
  add_to_profile(".texts", line);
}
