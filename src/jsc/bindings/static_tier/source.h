// clang-format off
// The source of the program, for the text of functions and the messages of errors. src/source.ts has compressed it in blocks.

// The low or the high bytes of the latest block, as far as they have been asked for.
struct SourcePlane {
  static constexpr u64 MAX_LITERALS = 15, LONG_MATCH = 63;
  const u8 *stream, *next;
  u64 size;
  u8 bytes[SOURCE_BLOCK + LONG_MATCH + 1];

  // Some packages read the text of all their functions at their start, so this is made for speed. Bun's codecs would also start its allocator.
  // A step starts with three bytes: how many literal bytes follow (4 bits), and the length (6) and distance (14) of a match behind those.
  // A long match has its length in two bytes behind the literals. No match is longer than its distance.
  [[gnu::noinline]] const u8* expand(const u8* wanted, u64 until) {
    if (stream != wanted) stream = next = wanted, size = 0;
    const u8* from = next;
    u8* to = bytes + size;
    while (to < bytes + until) {
      u64 head = UNTYPED(u32, from) & 0xffffff, literals = head & MAX_LITERALS, length = head >> 4 & LONG_MATCH, distance = head >> 10;
      // It is faster to copy too much than to look at the sizes.
      memcpy(to, from + 3, MAX_LITERALS + 1), from += 3 + literals, to += literals;
      if (length < LONG_MATCH) memmove(to, to - distance, LONG_MATCH + 1);
      else length = UNTYPED(u16, from), from += 2, memcpy(to, to - distance, length);
      to += length;
    }
    return next = from, size = to - bytes, bytes;
  }
};

// See "QuoteTable" in src/wording.ts. The source is behind the rows.
struct QuoteRow { u32 key, from, site : 3, length : 29; };
INLINE std::span<const QuoteRow> quote_rows(void) { return { (const QuoteRow*)(notes + program.quotes), (const QuoteRow*)(notes + program.source) }; }

// It keeps the excerpts and not their blocks, so that thousands of places that throw fit, however far apart they are.
struct SourceCache {
  static constexpr u64 SLOTS = 4096, MAX_EXCERPTS = SLOTS * 3 / 4, MAX_KEPT = 192 << 10, MAX_MISSES = 4 * SLOTS;
  struct Excerpt { u32 from, to, start : 31, is_wide : 1; };
  // Of "texts", so many bytes are kept. Behind them comes the latest excerpt, however long, if that is not. A miss is a block that was read for such a one.
  u64 count, kept, misses;
  Excerpt latest;
  SourcePlane low, high;
  Excerpt slots[SLOTS];
  u8 texts[];

  static u64 size(void) { return sizeof(SourceCache) + MAX_KEPT + 2ul * program.source_length; }
  Excerpt expand(u32 from, u32 to) {
    const u8* source = notes + program.source;
    auto starts = [&](u64 at) { return (const u32*)source + at / SOURCE_BLOCK * 2; };
    B is_wide = false;
    for (u64 at = from & -SOURCE_BLOCK; at < to; at += SOURCE_BLOCK) is_wide |= starts(at)[1] < starts(at)[2];
    u8* out = texts + kept;
    for (u64 at = from, length; at < to; at += length, out += length << is_wide) {
      u64 first = at % SOURCE_BLOCK, end = first + (length = std::min(to - at, SOURCE_BLOCK - first));
      const u8* bytes = low.expand(source + starts(at)[0], end) + first;
      is_wide ? (void)std::copy_n(bytes, length, (char16_t*)out) : (void)memcpy(out, bytes, length);
      if (starts(at)[1] == starts(at)[2]) continue;
      bytes = high.expand(source + starts(at)[1], end) + first;
      for (u64 n = 0; n < length; n++) ((char16_t*)out)[n] |= bytes[n] << 8;
    }
    return { from, to, (u32)kept, is_wide };
  }
  Excerpt find(u32 from, u32 to) {
    u64 n = (from * 0x9e3779b97f4a7c15 + to) * 0x9e3779b97f4a7c15 >> (64 - std::countr_zero(SLOTS));
    for (; slots[n].to; n = (n + 1) % SLOTS) if (slots[n].from == from && slots[n].to == to) return slots[n];
    if (latest.from == from && latest.to == to) return latest;
    latest = expand(from, to);
    u64 end = (kept + ((u64)(to - from) << latest.is_wide) + 1) & -2;
    if (count < MAX_EXCERPTS && end <= MAX_KEPT) slots[n] = latest, count++, kept = end;
    else misses += 1 + (to - from) / SOURCE_BLOCK;
    return latest;
  }
};
PROCESS_VARIABLES
static SourceCache* source_cache;
KEPT_VARIABLES
OUTLINE void forget_source(void) {
  if (source_cache) munmap(std::exchange(source_cache, nullptr), SourceCache::size());
}
// It lasts until the next one, or the next rest.
OUTLINE StringView source_view(u64 from, u64 to) {
  if (from >= (to = std::min<u64>(to, program.source_length))) return ""_s;
  // A full cache only starts anew after a while, or a loop over a little more than fits would never find anything.
  if (source_cache && source_cache->misses > SourceCache::MAX_MISSES) forget_source();
  if (!source_cache) {
    source_cache = (SourceCache*)mmap(nullptr, SourceCache::size(), PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    source_cache == MAP_FAILED ? die("out of memory") : (void)madvise(source_cache, SourceCache::size(), MADV_NOHUGEPAGE);
  }
  auto excerpt = source_cache->find(from, to);
  const u8* start = source_cache->texts + excerpt.start;
  if (excerpt.is_wide) return std::span((const char16_t*)start, to - from);
  return std::span((const Latin1Character*)start, to - from);
}
