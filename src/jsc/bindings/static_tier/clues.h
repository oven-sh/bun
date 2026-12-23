// clang-format off
// A list of rules tries many patterns on one short text, and nearly all of them fail. The pairs of neighboring characters in that text are noted once.
// They rule out each pattern that needs a word which is not there, without a search. races.h decides which patterns are tested that way.

constexpr u32 PAIR_BITS = 10, MAX_NOTED_LENGTH = 512;
// It ignores case.
INLINE auto hash_of_pairs(auto pairs) { return decltype(pairs)((pairs | 0x2020) * 0x6b3d) >> (16 - PAIR_BITS); }
struct NotedText {
  // 255 stands for all that are above it. The address of a string says nothing, since its owner may use that again at any time.
  alignas(16) u8 characters[MAX_NOTED_LENGTH + 32];
  u32 length;
  // A pair may be in the text if it has this.
  u8 stamp, pairs[1 << PAIR_BITS];

  // Sixteen characters, with zeros behind the end.
  template<typename Unit> ALWAYS_INLINE static Chunk last_chunk(const Unit* units, u64 count) {
    if (sizeof(Unit) == 1 || count >= 8) return saturated(units) & first_bytes(count);
    Chunk halves[] = { CHUNK(units), {} };
    return saturated((const Unit*)halves) & first_bytes(count);
  }
  ALWAYS_INLINE void each_chunk(P s, auto visit) {
    auto go_through = [&](auto* units) __attribute__((always_inline)) {
      u64 at = 0;
#pragma nounroll
      for (; at + 16 < LEN(s); at += 16) visit(characters + at, saturated(units + at));
      visit(characters + at, last_chunk(units + at, LEN(s) - at));
    };
    UNLIKELY(IS_WIDE(s)) ? go_through((u16*)DATA(s)) : go_through((u8*)DATA(s));
  }
  ALWAYS_INLINE B is(P s) {
    Chunk differences {};
    return LEN(s) == length && (each_chunk(s, [&](u8* known, Chunk c) __attribute__((always_inline)) { differences |= CHUNK(known) ^ c; }), !hits_of(differences != 0));
  }
  void note(P s) {
    if (!++stamp) memset(pairs, 0, sizeof pairs), stamp++;
    Chunk before {};
    each_chunk(s, [&, stamp = stamp](u8* known, Chunk c) __attribute__((always_inline)) {
      Chunk shifted = __builtin_shufflevector(before, c, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30);
      WideChunk even = hash_of_pairs((WideChunk)c), odd = hash_of_pairs((WideChunk)shifted);
      for (u32 n = 0; n < 8; n++) pairs[even[n]] = pairs[odd[n]] = stamp;
      CHUNK(known) = before = c;
    });
    length = LEN(s);
  }
};

// Every match has a word of each of a few groups.
struct Clues {
  static constexpr u32 MOST = 11, MAX_WORD = 24;
  // The second has a bit for each.
  u8 count, groups;
  // Of each word: three of its pairs, and its group.
  struct __attribute__((packed)) { u32 first : PAIR_BITS, middle : PAIR_BITS, last : PAIR_BITS, group : 2; } all[MOST];

  ALWAYS_INLINE B rule_out(const NotedText& text) const {
    u32 found = 0;
#pragma clang loop unroll(disable) vectorize(disable)
    for (auto [first, middle, last, group] : std::span(all, count))
      found |= !((text.pairs[first] ^ text.stamp) | (text.pairs[middle] ^ text.stamp) | (text.pairs[last] ^ text.stamp)) << group;
    return found != groups;
  }

  // The character of a set that has only one, in any case. Otherwise 0.
  static u32 character_of(PatternGraph& g, const PatternGraph::Set& set) {
    u32 c = g.ranges[set.from].from | 32;
    auto has_only_that = [&](auto range) { return range.to == range.from + 1 && (range.from | 32) == c; };
    return !set.is_negated && set.to > set.from && c < 255 && std::all_of(g.ranges + set.from, g.ranges + set.to, has_only_that) ? c : 0;
  }
  // The characters that every way from this step starts with, and the step behind them.
  struct Word { u8 characters[MAX_WORD]; u32 length, end; };
  static Word word_at(PatternGraph& g, u32 n) {
    Word word { .end = n };
    for (; word.length < MAX_WORD && word.end >= FIRST_STEP && g.steps[word.end].kind != g.FORK; word.end = g.steps[word.end].next) {
      if (g.steps[word.end].kind != g.TAKE) continue;
      if (!(word.characters[word.length] = character_of(g, g.sets[g.steps[word.end].other]))) break;
      word.length++;
    }
    return word;
  }
  // Of the first word so long on each way from these steps, if all have one. The steps are then those behind the words.
  B add_group(PatternGraph& g, WTF::Vector<u16, MOST>& starts, u32 least) {
    std::bitset<PatternGraph::MAX_STEPS> seen;
    u16 stack[PatternGraph::MAX_STEPS + MOST], *top = std::ranges::copy(starts, stack).out;
    WTF::Vector<u16, MOST> ends;
    while (top > stack)
      for (u32 n = *--top; !seen[n]; n = g.steps[n].next) {
        if (seen[n] = true; n < FIRST_STEP) return false;
        if (g.steps[n].kind == g.FORK) *top++ = g.steps[n].other;
        Word word = g.steps[n].kind == g.TAKE ? word_at(g, n) : Word {};
        if (word.length < least) continue;
        // Further groups are only worth a few more tests.
        if (count + ends.size() >= (count ? MOST / 2 : MOST)) return false;
        auto pair_at = [&](u32 at) { return hash_of_pairs(UNTYPED(u16, word.characters + at)); };
        all[count + ends.size()] = { pair_at(0), pair_at(word.length / 2 - 1), pair_at(word.length - 2), std::popcount(groups) }, ends.append(word.end);
        break;
      }
    return count += ends.size(), groups = 2 * groups + 1, starts = ends, true;
  }
  void find(PatternGraph& g) {
    WTF::Vector<u16, MOST> starts { FIRST_STEP };
    while (groups < 7 && (add_group(g, starts, 4) || add_group(g, starts, 3) || add_group(g, starts, 2)));
  }
};
