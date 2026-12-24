// clang-format off
// A pattern as a graph of steps, which automata.h follows along all of its ways at once. It is made from the instructions of regexp.js or from Yarr's terms.
// The characters that no set of the pattern tells apart are one letter.

// The letter beyond either end of the text.
constexpr u32 EDGE = 0;
using Letters = std::bitset<256>;
struct PatternStep {
  // Each of the first four is also the number of its only step. The first two begin a match, anywhere or only here.
  // What follows a DOUBT is left to backtracking. No way gets from an ENTER to a LEAVE without a character.
  enum Kind : u8 { SEARCH, ATTEMPT, DONE, DOUBT, TAKE, BEHIND, AHEAD, BOUNDARY, FORK, LOOK, JUMP, SAVE, ENTER, LEAVE };
  // A bit for each letter that may come next, modulo 64.
  u64 first;
  // The second is a set, the other way of a FORK, or the body of a LOOK. That of a SAVE is twice its register, and one more to unset that.
  u16 next, other;
  // Of a LOOK, its first states.
  u16 starts;
  Kind kind;
  // The last says that the letter which has just been read may matter.
  B is_negated : 1, is_backward : 1, needs_context : 1;
  B has_set(void) const { return kind >= TAKE && kind <= BOUNDARY; }
};
constexpr u32 FIRST_STEP = PatternStep::DOUBT + 1;
// A loop with a high limit has none in the graph. It begins with a SAVE of this, and ends with a higher one. The difference, less 2, is how many characters
// are sure to be within the limit. No way is lost by that, so a match that keeps to them is the right one.
constexpr u32 LIMITED = 1 << 15;
static_assert(2 * RE_REGISTERS <= LIMITED);
// For three characters in a row, a byte for each low and each high nibble. A match only starts where all six share a bit. 255 stands for all that are above it.
constexpr u32 SIEVE_LENGTH = 3;
struct StartSieve {
  u8 nibbles[SIEVE_LENGTH][2][16];
  // It leaves out the ways that need the start or the end of the text, and so is no good for so many characters there.
  u8 head, tail;
};

// Most of its pages are never touched.
struct PatternGraph {
  using enum PatternStep::Kind;
  static constexpr u32 MAX_STEPS = 1 << 13, MAX_SETS = 1 << 10, MAX_RANGES = 1 << 14, MAX_ROUNDS = 256, MAX_DEPTH = 128, END_OF_POINTS = 0x110000;
  u32 groups, count, set_count, range_count, cut_count, letter_count;
  B is_unicode, is_refused;
  // Of the part that is being read.
  B is_backward, is_in_look, has_saved;
  u32 depth, limited_loops;
  // The ranges are in any order, and may overlap. The bits are those of the sieve.
  struct Set { u16 from, to; B is_negated, has_edge, is_context; u8 bits[SIEVE_LENGTH]; Letters letters; } sets[MAX_SETS];
  struct Range { u32 from, to; } ranges[MAX_RANGES];
  PatternStep steps[MAX_STEPS];

  // Returns its number.
  u32 add(PatternStep::Kind kind, u32 other = 0) {
    if (count == MAX_STEPS) is_refused = true, count--;
    return steps[count] = { .next = count + 1, .other = other, .kind = kind }, count++;
  }
  void jump(u32 to) { steps[add(JUMP)].next = to; }
  void save(u32 n, B unsets = false) { is_in_look ? (void)(has_saved = true) : (void)add(SAVE, 2 * n + unsets); }
  void add_range(u32 first, u32 last) { range_count == MAX_RANGES ? (void)(is_refused = true) : (void)(ranges[range_count++] = { first, last + 1 }); }
  // Of the ranges that have been added since the last one.
  u32 end_set(B is_negated = false, B has_edge = false) {
    u32 from = set_count ? sets[set_count - 1].to : 0;
    for (Set& s : std::span(sets, set_count))
      if (s.to - s.from == range_count - from && s.is_negated == is_negated && s.has_edge == has_edge && !memcmp(ranges + s.from, ranges + from, (s.to - s.from) * sizeof(Range)))
        return range_count = from, &s - sets;
    if (set_count == MAX_SETS) return is_refused = true, 0;
    return sets[set_count] = { from, range_count, is_negated, has_edge }, set_count++;
  }
  void add_anchor(PatternStep::Kind kind, B is_multiline) {
    if (is_multiline) add_range(10, 10), add_range(13, 13), add_range(0x2028, 0x2029);
    u32 set = end_set(false, true);
    sets[set].is_context |= steps[add(kind, set)].needs_context = is_backward == (kind == AHEAD);
  }
  // See "at_boundary".
  void add_boundary(B is_negated, B folds) {
    add_range('0', '9'), add_range('A', 'Z'), add_range('_', '_'), add_range('a', 'z');
    if (folds) add_range(0x17f, 0x17f), add_range(0x212a, 0x212a);
    PatternStep& step = steps[add(BOUNDARY, end_set())];
    step.is_negated = is_negated, sets[step.other].is_context = step.needs_context = true;
  }
  void add_look(B is_negated, B goes_back, auto add_body) {
    PatternStep& look = steps[add(LOOK, count + 1)];
    B was_backward = std::exchange(is_backward, goes_back), was_in_look = std::exchange(is_in_look, true);
    has_saved &= was_in_look, is_refused |= ++depth > MAX_DEPTH, add_body(), depth--, jump(DONE);
    is_backward = was_backward, is_in_look = was_in_look;
    look.next = count, look.is_negated = is_negated, look.is_backward = goes_back;
    if ((look.needs_context = goes_back != was_backward) && !is_refused)
      for (PatternStep& step : std::span(&look, steps + count)) if (step.has_set()) sets[step.other].is_context = true;
    // All that an automaton finds out is whether the body matches.
    if (has_saved && !is_negated && !is_in_look) jump(DOUBT);
  }
  void repeat(u32 least, u32 most, B is_lazy, B may_be_empty, auto add_round) {
    for (u32 n = 0; n < std::min(least, MAX_ROUNDS) && !is_refused; n++) if (u32 before = count; add_round(), count == before) break;
    if (least > MAX_ROUNDS) return jump(DOUBT);
    // Until the end is known, each fork has the one before.
    u32 fork = 0, rest = most >= RE_UNBOUNDED ? 1 : most - least, entry = rest > 2 && !is_in_look ? add(JUMP) : 0, outside = limited_loops;
    B is_limited = false;
    for (u32 n = 0; n < rest && n <= MAX_ROUNDS && !is_refused && !is_limited; n++) {
      fork = add(FORK, fork);
      n == MAX_ROUNDS ? jump(DOUBT) : may_be_empty ? add(ENTER), add_round(), (void)add(LEAVE) : add_round();
      is_limited = entry && (rest >= 16 || rest * (count - entry) > 256);
    }
    if (most >= RE_UNBOUNDED || is_limited) jump(fork);
    while (fork && !is_refused)
      if (PatternStep& step = steps[fork]; fork = std::exchange(step.other, count), is_lazy) std::swap(step.next, step.other);
    // A search only remembers where the innermost one has begun.
    if (is_limited) steps[entry].kind = SAVE, steps[entry].other = LIMITED, add(SAVE, limited_loops++ == outside ? std::min(LIMITED + 2 + rest, 0xffffu) : LIMITED + 1);
  }

  // Instructions

  static u32 size_at(const i32* pc) { return *pc == RE_RUN || *pc == RE_POINT || *pc == RE_LOOK ? pc[1] : 2; }
  u32 set_of(const i32* run) {
    for (u32 c = 0, first; (first = c) < 256; c++) {
      while (c < 256 && in_set(run, c)) c++;
      if (c > first) add_range(first, c - 1);
      else if (!((u32)run[4 + c / 32] >> c % 32)) c |= 31;
    }
    if (run[1] == 13) run = (const i32*)(u64)run[12];
    for (i32 n = 12; n < run[1]; n += 2) if (run[n + 1] > 255) add_range(std::max(run[n], 256), run[n + 1]);
    return end_set();
  }
  // Of each step, the instruction that it is for.
  const i32* sources[MAX_STEPS];
  // Up to the next MATCH.
  void add_instructions(const i32* start) {
    u32 first = count;
    const i32* pc = start;
    for (; *pc != RE_MATCH && !is_refused; pc += size_at(pc)) {
      u32 own = count, operand = pc[1];
      switch (*pc) {
      case RE_CHAR: add_range(operand, operand), add(TAKE, end_set()); break;
      case RE_RUN:
      case RE_POINT: repeat(pc[2], pc[3], false, false, [&, set = set_of(pc)] { add(TAKE, set); }); break;
      case RE_FORK:
      case RE_FORK_LAZY:
      case RE_PEEK: add(FORK); break;
      case RE_JUMP: add(JUMP); break;
      case RE_SAVE: operand < 2 * groups ? save(operand) : (void)add(ENTER); break;
      case RE_UNSET: save(operand, true); break;
      case RE_PROGRESS: add(LEAVE); break;
      case RE_START:
      case RE_END: add_anchor(*pc == RE_END ? AHEAD : BEHIND, operand); break;
      case RE_BOUNDARY: operand == 2 ? (void)(is_unicode = true) : add_boundary(!(operand & 1), operand & 4); break;
      case RE_BACKREF: jump(DOUBT); break;
      case RE_LOOK: {
        const i32* step = pc + 3;
        while (*step != RE_MATCH && *step != RE_STEP) step += size_at(step);
        add_look(!pc[2], *step == RE_STEP, [&] { add_instructions(pc + 3); });
      }
      }
      std::fill(sources + own, sources + count, pc);
    }
    auto step_of = [&](const i32* pc) { return std::lower_bound(sources + first, sources + count, pc) - sources; };
    for (pc = start; *pc != RE_MATCH && !is_refused; pc += size_at(pc)) {
      if (*pc != RE_FORK && *pc != RE_FORK_LAZY && *pc != RE_PEEK && *pc != RE_JUMP) continue;
      PatternStep& step = steps[step_of(pc)];
      if (step.other = step_of(pc + pc[1]); *pc == RE_FORK_LAZY || *pc == RE_JUMP) std::swap(step.next, step.other);
    }
  }

  // Yarr's terms

  u32 set_of(const JSC::Yarr::CharacterClass& members, B is_negated) {
    for (auto* list : { &members.m_matches8, &members.m_matches32 }) for (char32_t c : *list) add_range(c, c);
    for (auto* list : { &members.m_ranges8, &members.m_ranges32 }) for (auto [first, last] : *list) add_range(first, last);
    return is_refused |= members.hasStrings(), end_set(is_negated);
  }
  void add_term(const JSC::Yarr::PatternTerm& term) {
    using Type = JSC::Yarr::PatternTerm::Type;
    u32 most = term.quantityMaxCount, least = term.quantityType == JSC::Yarr::QuantifierType::FixedCount ? most : term.quantityMinCount.value();
    B is_lazy = term.quantityType == JSC::Yarr::QuantifierType::NonGreedy;
    auto repeat_set = [&](u32 set) { repeat(least, most, is_lazy, false, [&] { add(TAKE, set); }); };
    switch (term.type) {
    case Type::AssertionBOL: return add_anchor(BEHIND, term.multiline());
    case Type::AssertionEOL: return add_anchor(AHEAD, term.multiline());
    case Type::AssertionWordBoundary: return add_boundary(term.invert(), is_unicode && term.ignoreCase());
    case Type::CharacterClass: return repeat_set(set_of(*term.characterClass, term.invert()));
    case Type::PatternCharacter:
      // Any other that has two cases has become a class.
      if (char32_t c = term.patternCharacter; add_range(c, c), term.ignoreCase() && isASCIIAlpha(c)) add_range(c ^ 32, c ^ 32);
      return repeat_set(end_set());
    case Type::ParentheticalAssertion: return add_look(term.invert(), term.matchDirection() == JSC::Yarr::Backward, [&] { add_alternatives(*term.parentheses.disjunction); });
    case Type::ParenthesesSubpattern:
      return repeat(least, most, is_lazy, true, [&, group = term.parentheses.subpatternId] {
        // A lookbehind has copies of a group, but its captures do not count.
        if (most > 1) for (u32 n = 2 * (group + term.capture()); n < 2 * term.parentheses.lastSubpatternId + 2; n++) save(n, true);
        if (term.capture()) save(2 * group);
        add_alternatives(*term.parentheses.disjunction);
        if (term.capture()) save(2 * group + 1);
      });
    // This one moves the start of the match back.
    case Type::DotStarEnclosure: return (void)(is_refused = true);
    default: return jump(DOUBT);
    }
  }
  void add_alternatives(const JSC::Yarr::PatternDisjunction& disjunction) {
    auto all = disjunction.m_alternatives.span();
    if ((is_refused |= all.empty() || ++depth > MAX_DEPTH)) return;
    // Behind those are copies without their anchors.
    while (all[0]->onceThrough() && !all.back()->onceThrough()) all = all.first(all.size() - 1);
    u32 exit = 0;
    for (auto& alternative : all) {
      u32 fork = &alternative == &all.back() ? 0 : add(FORK);
      for (auto& terms = alternative->m_terms; auto& term : terms) if (!is_refused) add_term(is_backward ? terms[&terms.last() - &term] : term);
      if (fork) exit = add(JUMP, exit), steps[fork].other = count;
    }
    for (depth--; exit && !is_refused; exit = steps[exit].other) steps[exit].next = count;
  }

  // Letters

  // Where each stretch of characters starts that all sets treat alike, and its letter. The first 256 have one character each.
  static constexpr u32 MAX_CUTS = 2 * MAX_RANGES + 258;
  u32 cuts[MAX_CUTS];
  u16 letters[MAX_CUTS], renamed[1 << 16];
  void each_stretch(const Set& set, auto visit) {
    auto find = [&](u32 c) { return c <= 256 ? c : std::lower_bound(cuts + 256, cuts + cut_count, c) - cuts; };
    for (auto [from, to] : std::span(ranges + set.from, ranges + set.to)) for (u16& letter : std::span(letters + find(from), letters + find(to))) visit(letter);
  }
  B find_letters(void) {
    for (; cut_count <= 256; cut_count++) cuts[cut_count] = cut_count;
    for (auto [from, to] : std::span(ranges, range_count)) for (u32 c : { from, to }) if (c > 256 && c < (is_unicode ? END_OF_POINTS : 0x10000)) cuts[cut_count++] = c;
    std::sort(cuts + 256, cuts + cut_count), cut_count = std::unique(cuts + 256, cuts + cut_count) - cuts;
    // Each set gives new names to the stretches in it, the same to those that had the same.
    u32 names = 1;
    std::fill_n(letters, cut_count, renamed[0] = 0);
    for (Set& set : std::span(sets, set_count)) {
      if (names + cut_count > std::size(renamed)) return false;
      each_stretch(set, [&, first = names](u16& name) { if (name < first) name = renamed[name] = renamed[name] < first ? (renamed[names] = 0, names++) : renamed[name]; });
    }
    std::fill_n(renamed, names, 0), letter_count = EDGE + 1;
    for (u16& name : std::span(letters, cut_count)) name = renamed[name] = renamed[name] ?: letter_count++;
    if (letter_count > 256) return false;
    for (Set& set : std::span(sets, set_count)) {
      if (each_stretch(set, [&](u16 letter) { set.letters[letter] = true; }); set.is_negated) set.letters.flip();
      set.letters[EDGE] = set.has_edge;
    }
    for (u16 letter : std::span(letters + 256, letters + cut_count)) wide_letters[letter] = true;
    return true;
  }
  Letters wide_letters;
  // The first letter that is as good as this one once it has been read.
  u32 context_of(u32 letter) {
    Letters alike = ~Letters();
    for (Set& set : std::span(sets, set_count)) if (set.is_context) alike &= set.letters[letter] ? set.letters : ~set.letters;
    for (letter = 0; !alike[letter];) letter++;
    return letter;
  }
  void find_firsts(void) {
    for (PatternStep& step : std::span(steps, count) | std::views::reverse) {
      while (steps[step.next].kind == JUMP) step.next = steps[step.next].next;
      while ((step.kind == FORK || step.kind == LOOK) && steps[step.other].kind == JUMP) step.other = steps[step.other].next;
      if (step.kind == TAKE) step.first = folded(sets[step.other].letters);
    }
    steps[DONE].first = steps[DOUBT].first = ~0ul;
    for (B grows = true; std::exchange(grows, false);)
      for (PatternStep& step : std::span(steps, count) | std::views::reverse) {
        if (step.kind == TAKE || step.kind == DONE || step.kind == DOUBT) continue;
        const PatternStep &next = steps[step.next], &other = step.kind == FORK || step.kind == LOOK ? steps[step.other] : next;
        u64 first = step.kind == FORK ? next.first | other.first : next.first;
        B needs_context = step.needs_context || next.needs_context || other.needs_context;
        grows |= first != step.first || needs_context != step.needs_context, step.first = first, step.needs_context = needs_context;
      }
  }
  static u64 folded(const Letters& all) { auto words = std::bit_cast<std::array<u64, 4>>(all); return words[0] | words[1] | words[2] | words[3]; }

  // The sieve. The ways that start with the same set have the same bit.

  // The bits of the ways that get to a step after so many characters. Those that have taken none have the lowest.
  u8 arrivals[MAX_STEPS][SIEVE_LENGTH + 2];
  // Returns whether a match can start behind the start of the text.
  B fill_sieve(StartSieve& sieve) {
    u32 ways = 0;
    // For each position: the bits that any character has there, and those of the second half of a pair.
    u8 of_any[SIEVE_LENGTH] {}, of_trails[SIEVE_LENGTH + 1] {};
    memset(arrivals, 0, count * sizeof *arrivals), arrivals[steps[SEARCH].next][0] = 1;
    for (u32 at = 0; at < SIEVE_LENGTH; at++) {
      for (B grows = true; std::exchange(grows, false);)
        for (u32 n = 0; n < count; n++) {
          u8 bits = arrivals[n][at];
          if (!bits) continue;
          const PatternStep& step = steps[n];
          auto go_to = [&](u32 to) { grows |= to < n && bits & ~arrivals[to][at], arrivals[to][at] |= bits; };
          if (step.kind == DONE || step.kind == DOUBT) of_any[at] |= bits, arrivals[DONE][at + 1] |= bits;
          else if (step.kind == TAKE || step.kind == AHEAD) {
            Set& set = sets[step.other];
            if (step.kind == AHEAD) sieve.tail = at;
            if (!at) bits = set.bits[0] ?: 1 << ways++ % 8;
            set.bits[at] |= bits, arrivals[step.kind == TAKE ? step.next : +DONE][at + 1] |= bits;
            if (is_unicode && step.kind == TAKE && (set.letters & wide_letters).any()) of_trails[at + 1] |= bits, arrivals[step.next][at + 2] |= bits;
          } else if (step.kind == FORK) go_to(step.next), go_to(step.other);
          else if (step.kind == LOOK && !step.is_negated && !step.is_backward && std::popcount(steps[step.other].first) < std::popcount(step.first)) go_to(step.other);
          else if (step.kind == BEHIND && sets[step.other].to == sets[step.other].from) sieve.head = 1;
          else go_to(step.next);
        }
      auto allow = [&](u32 c, u8 bits) { sieve.nibbles[at][0][c & 15] |= bits, sieve.nibbles[at][1][c >> 4] |= bits; };
      u8 of_letters[256] {};
      for (Set& set : std::span(sets, set_count))
        for (u32 letter = 0; set.bits[at] && letter < letter_count; letter++) of_letters[letter] |= set.letters[letter] * set.bits[at];
      for (u32 n = 0; n < cut_count; n++) allow(std::min(n, 255u), of_letters[letters[n]] | of_any[at]);
      allow(255, of_trails[at]);
    }
    return ways || of_any[0];
  }

  // Takes the typed array of a program, and returns whether it has a graph.
  B read(P code) {
    memset((void*)this, 0, offsetof(PatternGraph, sets));
    for (auto kind : { SEARCH, ATTEMPT, DONE, DOUBT }) steps[add(kind)].next = FIRST_STEP;
    auto* p = (YarrProgram*)BYTES_OF(code);
    if (groups = p->groups; p->mark != YARR_MARK) add_instructions((i32*)p + 1 + ((i32*)p)[2]);
    else
      in_yarr([&, apart = source_apart(p, code)] {
        auto [source, flags] = yarr_source(p, false, apart);
        auto error = JSC::Yarr::ErrorCode::NoError;
        JSC::Yarr::YarrPattern pattern(source, flags, error);
        if (!(is_refused = hasError(error) || pattern.hasDuplicateNamedCaptureGroups())) is_unicode = pattern.eitherUnicode(), add_alternatives(*pattern.m_body);
      });
    if (STRESSING && p->mark == YARR_MARK) Natives::onThreadStack(scrub_thread_stack, nullptr);
    return save(1), jump(DONE), !is_refused;
  }
};
