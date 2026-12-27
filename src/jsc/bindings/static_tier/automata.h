// clang-format off
// Searches that read each character once, in tables that are filled in as they are needed. races.h decides which patterns get those. See "Automata" in DESIGN.md.
//
// A state is the list of the steps that the ways through the pattern have got to, in the order in which backtracking would try them.
// A move says which earlier way each one comes from, and what that has captured. A search notes those origins, and follows them back from its match.
// The body of a lookaround has states of its own. A few lookaheads at a time go along with the search. For any other, it stops and asks.

// All automata share one mapping, in blocks. A Spot is an address there, and counts its units.
typedef u16 Spot;
constexpr u64 ADDRESS_UNIT = 32, AUTOMATA_SIZE = ADDRESS_UNIT << 16, AUTOMATON_BLOCK = 1024, MAX_AUTOMATON = AUTOMATA_SIZE / 4;
NO_ROOT P automata_room;
template<typename T> INLINE T* at_address(u64 address) { return (T*)(automata_room + ADDRESS_UNIT * address); }
INLINE Spot address_of(const void* p) { return ((P)p - automata_room) / ADDRESS_UNIT; }
// The first blocks have the automaton of each.
INLINE std::span<Spot> owners_of_blocks(void) { return { at_address<Spot>(0), AUTOMATA_SIZE / AUTOMATON_BLOCK }; }
// Null unless there is plenty. A search can do without.
static P map_spare_room(u64 size) {
  if (UNLIKELY(lean.is_on) && (look_unless_recent(10_ms), growth.left < 16 * size)) return 0;
  P room = (P)mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  return room == MAP_FAILED ? nullptr : (madvise(room, size, MADV_NOHUGEPAGE), room);
}
// Takes the bytes on credit, and does not collect. See budget.h.
static B affords_aid(u64 bytes) {
  if ((fresh_bytes += bytes) > FIRST_CHECK) check_memory(bytes);
  return std::abs(known_level.left) >= known_level.reserve;
}
// They are cleared. Null if there is no room. Without an owner, they are for a new automaton.
static P take_blocks(u64 size, Spot owner) {
  if (!affords_aid(size) || (!automata_room && !(automata_room = map_spare_room(AUTOMATA_SIZE)))) return 0;
  auto owners = owners_of_blocks();
  auto first = std::search_n(owners.begin() + owners.size_bytes() / AUTOMATON_BLOCK, owners.end(), size / AUTOMATON_BLOCK, 0);
  if (first == owners.end()) return 0;
  P room = automata_room + (first - owners.begin()) * AUTOMATON_BLOCK;
  return std::fill_n(first, size / AUTOMATON_BLOCK, owner ?: address_of(room)), (P)memset(room, 0, size);
}

struct TableMove {
  // In place of a state. With the second, the origins are a LookQuestion. With the last two, the first way has come to its end.
  enum : Spot { UNKNOWN, ASKS, GIVES_UP, FAILS, DOUBTS, MATCHES };
  // In place of origins: each way keeps its place and captures nothing, or there is none but the search for a start.
  // Origins are at an even address if only the last of several such moves in a row matters.
  enum : Spot { UNCHANGED = 1, IDLE = 3 };
  Spot next, origins;
};
// The move depends on whether the body of a LOOK matches.
struct LookQuestion { TableMove answers[2]; u16 look; };
// Of one way. The second is how many words behind the origins its list of SAVEs is, which ends in 0.
struct Origin { u16 way, saves; };
constexpr u16 NEW_WAY = 0xffff;
// What is made only once for the same words, in a tree by the bits of their hash. A state has its moves behind this, and then the words. Origins are the words.
struct Unique { Spot children[2]; u16 length; Spot loop; };
// The characters with which a state leads to itself, as "re_skip" takes them, and the origins of that move.
struct SelfLoop { u8 members[48]; Spot origins; };

struct Automaton {
  using enum PatternStep::Kind;
  u16 groups, letter_count;
  B is_unicode, is_anchored;
  // It goes down by the characters that are read.
  i64 until_race;
  // A search that has read so many is left to backtracking. It never gets to a bound as high as RE_UNBOUNDED, which a graph leaves out.
  i64 reach;
  static constexpr i64 SHORT_REACH = 256, FULL_REACH = RE_UNBOUNDED / 2;
  // The first states of a search and of a sticky one, by the letter in front.
  Spot starts[2];
  // The sieve is used while this is positive. It goes by how far that gets.
  i32 luck;
  u32 races;
  u8 letters[256];
  StartSieve sieve;
  u8 contexts[256];
  // Of the characters beyond Latin-1.
  u32 cut_count, *cuts;
  u8* wide_letters;
  PatternStep* steps;
  Letters* sets;
  u32 step_count;
  Spot states, origins;
  // The rest of its latest blocks, and the size of all.
  P room, end_of_room;
  u64 size;
  // In nanoseconds: what it may still spend on new moves, and what a search has lately taken with it and without it.
  i64 credit, own_time, plain_time;
  // What it has lately saved in the searches beyond SHORT_REACH, and what the race of one has taken since the last round.
  i64 far_gain, far_time;

  // Memory is charged as time.
  static constexpr i64 COST_OF_BYTE = 8, COST_OF_MOVE = 100, COST_OF_STEP = 3;
  // Null if there is no room.
  P allocate(u64 bytes) {
    if (bytes = (bytes + ADDRESS_UNIT - 1) & -ADDRESS_UNIT; bytes > end_of_room - room) {
      u64 more = (bytes + AUTOMATON_BLOCK - 1) & -AUTOMATON_BLOCK;
      P blocks = size + more > MAX_AUTOMATON ? 0 : take_blocks(more, address_of(this));
      if (!blocks) return credit = -COST_OF_BYTE * size, nullptr;
      if (blocks != end_of_room) room = blocks;
      end_of_room = blocks + more, size += more, credit -= COST_OF_BYTE * more;
    }
    return std::exchange(room, room + bytes);
  }
  template<typename T> T* make(Spot& address, u64 count = 1) {
    if (LIKELY(address)) return at_address<T>(address);
    P made = allocate(count * sizeof(T));
    return address = made ? address_of(made) : 0, (T*)made;
  }
  // Null if there is no room. The graph has its letters.
  static Automaton* of(PatternGraph& g) {
    g.find_firsts();
    u64 cut_count = g.cut_count - 256, used = sizeof(Automaton) + g.count * sizeof(PatternStep) + g.set_count * sizeof(Letters) + 5 * cut_count, size = (used + AUTOMATON_BLOCK - 1) & -AUTOMATON_BLOCK;
    auto* a = (Automaton*)take_blocks(size, 0);
    if (!a) return 0;
    a->groups = g.groups, a->letter_count = g.letter_count, a->is_unicode = g.is_unicode, a->cut_count = cut_count, a->step_count = g.count;
    a->room = (P)a + ((used + ADDRESS_UNIT - 1) & -ADDRESS_UNIT), a->end_of_room = (P)a + size, a->size = size;
    a->sets = (Letters*)std::copy_n(g.steps, g.count, a->steps = (PatternStep*)(a + 1));
    a->cuts = (u32*)std::ranges::transform(g.sets, g.sets + g.set_count, a->sets, &PatternGraph::Set::letters).out;
    std::copy_n(g.letters + 256, cut_count, a->wide_letters = (u8*)std::copy_n(g.cuts + 256, cut_count, a->cuts)), std::copy_n(g.letters, 256, a->letters);
    for (u32 letter = 0; letter < g.letter_count; letter++) a->contexts[letter] = g.context_of(letter);
    a->is_anchored = !g.fill_sieve(a->sieve), a->luck = FIRST_LUCK, a->reach = FULL_REACH;
    return a;
  }
  static constexpr i32 FIRST_LUCK = 48, MAX_LUCK = 256, BAD_LUCK = -512, WORTHWHILE_LEAP = 5;
  void note_leap(i64 length) {
    if ((luck = i64_min(luck + length - WORTHWHILE_LEAP, MAX_LUCK)) <= 0) luck = BAD_LUCK;
  }
  B tries_sieve(void) { return luck > 0 || (!++luck && (luck = FIRST_LUCK)); }
  u32 wide_letter(u32 c) const {
    u32 at = 0;
    for (u32 left = cut_count; left > 1; left -= left / 2) at += cuts[at + left / 2] <= c ? left / 2 : 0;
    return wide_letters[at];
  }

  static TableMove* moves_of(Spot at) { return (TableMove*)(at_address<Unique>(at) + 1); }
  // The first has the letter that has been read, and these. Then come the states of the lookaheads that are under way, and the ways.
  // A way is its step, and above that the number of the word with the lookahead that it depends on, or 0.
  enum { IN_LOOK = 256, BACKWARD = 512, NEGATED = 1024, FIRST_WAY = 4 };
  std::span<u16> words_of(Spot at) { return { (u16*)(moves_of(at) + letter_count), at_address<Unique>(at)->length }; }
  static Origin* origins_at(Spot at) { return (Origin*)(at_address<Unique>(at) + 1); }
  // Or 0 if there is no room. A new one may have to be at an even or an odd address.
  Spot find(Spot* link, std::span<const u16> words, u64 gap, std::optional<B> is_odd = {}) {
    u64 hash = 0;
    for (u16 word : words) hash = (std::rotl(hash, 5) + word + 1) * 0x9e3779b97f4a7c15;
    for (Unique* known; *link; link = known->children + (hash >> 63), hash *= 2)
      if (known = at_address<Unique>(*link); known->length == words.size() && !memcmp((P)(known + 1) + gap, words.data(), words.size_bytes())) return *link;
    P made = allocate(sizeof(Unique) + gap + words.size_bytes() + is_odd.has_value() * ADDRESS_UNIT);
    if (!made) return 0;
    if (is_odd.has_value()) address_of(made) % 2 == *is_odd ? room -= ADDRESS_UNIT : made += ADDRESS_UNIT;
    ((Unique*)made)->length = words.size(), memcpy(made + sizeof(Unique) + gap, words.data(), words.size_bytes());
    return *link = address_of(made);
  }
  // Fills in the first word.
  Spot find_state(std::span<u16> words, u32 kind, u32 letter) {
    words[0] |= kind | (std::ranges::any_of(words.subspan(FIRST_WAY), [&](u16 way) { return steps[way % PatternGraph::MAX_STEPS].needs_context; }) ? contexts[letter] : 0);
    return find(&states, words, letter_count * sizeof(TableMove));
  }
  [[gnu::noinline, gnu::cold]] Spot learn_start(Spot& table, u16 step, u32 kind, u32 letter) {
    Spot* all = credit < 0 ? 0 : make<Spot>(table, letter_count);
    u16 words[FIRST_WAY + 1] {};
    words[FIRST_WAY] = step;
    return all ? all[letter] = find_state(words, kind, letter) : 0;
  }
  ALWAYS_INLINE Spot start(Spot& table, u16 step, u32 kind, u32 letter) {
    return (LIKELY(table) ? at_address<Spot>(table)[letter] : 0) ?: learn_start(table, step, kind, letter);
  }
  // Also after the state has got a new move.
  [[gnu::noinline, gnu::cold]] SelfLoop* learn_loop(Spot at, Spot origins) {
    SelfLoop* loop = credit < 0 ? 0 : make<SelfLoop>(at_address<Unique>(at)->loop);
    if (!loop) return 0;
    for (u32 c = 0; c < 256; c++)
      if (TableMove move = moves_of(at)[letters[c]]; move.next == at && move.origins == origins && c < 255) loop->members[(c & 15) + 16 * (c >> 7)] |= 1 << (c >> 4 & 7);
    for (u32 n = 0; n < 16; n++) loop->members[32 + n] = 1 << n % 8;
    return loop->origins = origins, loop;
  }
};

// Whether the body of each of these LOOKs matches at the position of a move.
struct Answers {
  static constexpr u32 MOST = 32;
  u32 count = 0;
  struct { u16 look; B matches; } all[MOST];
  std::optional<B> to(u32 look) const {
    for (auto answer : std::span(all, count)) if (answer.look == look) return answer.matches;
    return {};
  }
};
// Works out one move.
class MoveFinder {
  using enum PatternStep::Kind;
  static constexpr u32 MAX_WAYS = 512, MAX_SAVES = 2048, MAX_DEPTH = 512, MAX_STEPS = PatternGraph::MAX_STEPS, FIRST_WAY = Automaton::FIRST_WAY;
  Automaton& a;
  const Answers& answers;
  u32 kind, letter;
  // The letters ahead and behind.
  u32 sides[2];
  // The lookaheads that are still under way behind the letter, from 1 on. A way's condition is the number of one, or one of these.
  static constexpr i32 HOLDS = 0, IS_BROKEN = -1;
  struct Lookahead { Spot now; B is_negated; B operator==(const Lookahead&) const = default; } lookaheads[FIRST_WAY];
  u32 lookahead_count = 0, count = 0, save_count = 0, depth = 0;
  // No later way matters once one is done, or once the move has turned out to be this.
  B is_over = false;
  std::optional<TableMove> outcome;
  // The way that is being followed, and its SAVEs so far.
  u16 way, path[MAX_SAVES];
  u16 words[FIRST_WAY + MAX_WAYS + 1], saves[MAX_SAVES];
  Origin origins[MAX_WAYS + MAX_SAVES / 2];
  // Of each step, for each condition: whether a way has got there that may not LEAVE, one that may, and one that has taken the letter.
  u16 seen[MAX_STEPS];
  B is_first(u32 step, i32 condition, u32 how) {
    u32 bit = 1 << (3 * condition + how);
    return !(std::exchange(seen[step], seen[step] | bit) & (bit | 1 << how));
  }

  void end_with(TableMove move) { is_over = true, outcome = move; }
  void add_way(u32 step, i32 condition, u32 length) {
    if (count == MAX_WAYS || save_count + length >= MAX_SAVES) return end_with({ TableMove::GIVES_UP });
    origins[count] = { way, length ? 1 + save_count : 0 }, words[FIRST_WAY + count++] = step + MAX_STEPS * condition;
    if (length) *std::copy_n(path, length, saves + save_count) = 0, save_count += length + 1;
  }
  B holds(const PatternStep& step) {
    const Letters& set = a.sets[step.other];
    return step.kind == BOUNDARY ? (set[sides[0]] == set[sides[1]]) == step.is_negated : set[sides[step.kind == BEHIND]];
  }
  // Whether the body of a LOOK matches, as far as the two letters tell.
  enum Outlook { NO, MAYBE, YES };
  Outlook foresee(const PatternStep& step, B is_backward, i32& patience) {
    if (!(step.first >> sides[is_backward] % 64 & 1)) return NO;
    if (a.credit -= a.COST_OF_STEP; --patience < 0) return MAYBE;
    const PatternStep& next = a.steps[step.next];
    if (step.kind == TAKE) return !a.sets[step.other][sides[is_backward]] ? NO : next.kind == DONE || (next.kind == FORK && next.other == DONE) ? YES : MAYBE;
    if (step.kind == FORK) return std::max({ foresee(next, is_backward, patience), foresee(a.steps[step.other], is_backward, patience) });
    return step.has_set() ? (holds(step) ? foresee(next, is_backward, patience) : NO) : step.kind == DONE ? YES : MAYBE;
  }
  // These three return a condition.
  i32 ask(u32 look) {
    Spot question = 0;
    if (a.make<LookQuestion>(question)) at_address<LookQuestion>(question)->look = look;
    return end_with({ question ? TableMove::ASKS : TableMove::UNKNOWN, question }), IS_BROKEN;
  }
  i32 advance(Spot now, B is_negated) {
    if (!now) return end_with({}), IS_BROKEN;
    TableMove* move = a.moves_of(now) + letter;
    for (Answers own;;) {
      if (move->next == TableMove::UNKNOWN) *move = find(a, now, letter, own);
      if (move->next != TableMove::ASKS) break;
      LookQuestion& question = *at_address<LookQuestion>(move->origins);
      auto matches = answers.to(question.look);
      if (!matches) return ask(question.look);
      own.all[own.count++] = { question.look, *matches }, move = question.answers + *matches;
    }
    if (move->next <= TableMove::GIVES_UP || move->next == TableMove::DOUBTS) return end_with({ move->next ? TableMove::GIVES_UP : TableMove::UNKNOWN }), IS_BROKEN;
    if (move->next <= TableMove::MATCHES) return (move->next == TableMove::MATCHES) == is_negated ? IS_BROKEN : HOLDS;
    Lookahead next { move->next, is_negated }, *end = lookaheads + 1 + lookahead_count, *known = std::find(lookaheads + 1, end, next);
    return lookahead_count += known == end, *known = next, known - lookaheads;
  }
  i32 pass(u32 n, i32 condition) {
    PatternStep& look = a.steps[n];
    auto matches = answers.to(n);
    i32 patience = 256;
    if (Outlook outlook = matches ? MAYBE : foresee(a.steps[look.other], look.is_backward, patience); outlook != MAYBE) matches = outlook == YES;
    if (matches) return *matches == look.is_negated ? IS_BROKEN : condition;
    if (kind || condition || look.is_backward || 1 + lookahead_count == FIRST_WAY) return ask(n);
    return advance(a.start(look.starts, look.other, a.IN_LOOK, sides[1]), look.is_negated);
  }
  // Takes how many SAVEs the path has.
  void follow(u32 n, i32 condition, B may_leave, u32 length) {
    while (!is_over && condition != IS_BROKEN) {
      const PatternStep& step = a.steps[n];
      if (!(step.first >> letter % 64 & 1) || !is_first(n, condition, may_leave)) return;
      a.credit -= a.COST_OF_STEP;
      switch (step.kind) {
      case DONE:
      case DOUBT: return add_way(n, condition, length), (void)(is_over |= !condition);
      case TAKE:
        if (a.sets[step.other][letter] && is_first(step.next, condition, 2)) add_way(step.next, condition, length);
        return;
      case FORK:
        ++depth > MAX_DEPTH ? end_with({ TableMove::GIVES_UP }) : follow(step.next, condition, may_leave, length), depth--, n = step.other;
        continue;
      case SAVE: length == MAX_SAVES ? end_with({ TableMove::GIVES_UP }) : (void)(path[length++] = step.other); break;
      case ENTER: may_leave = false; break;
      case LOOK: condition = pass(n, condition); break;
      default: if (!(step.kind == LEAVE ? may_leave : holds(step))) return;
      }
      n = step.next;
    }
  }
  // Or 0 if there is no room.
  Spot find_origins(void) {
    B is_unchanged = true, is_repeatable = true;
    for (u32 n = 0; n < count; n++) {
      auto& [from, list] = origins[n];
      is_unchanged &= from == n && !list;
      is_repeatable &= from == NEW_WAY || from == n || (from < count && origins[from].way == from && !origins[from].saves);
      if (list) list += 2 * count - 1;
    }
    if (is_unchanged || kind) return count ? TableMove::UNCHANGED : TableMove::IDLE;
    memcpy(origins + count, saves, 2 * save_count);
    return a.find(&a.origins, { (u16*)origins, 2 * count + save_count }, 0, !is_repeatable);
  }
  // It keeps the lookaheads that a way depends on, in the order of the ways.
  Spot find_state(B searches) {
    u32 numbers[FIRST_WAY] {}, kept = 0;
    std::fill_n(words, FIRST_WAY, 0);
    for (u16& next : std::span(words + FIRST_WAY, count)) {
      u32 condition = next / MAX_STEPS;
      if (condition && !numbers[condition]) words[0] |= lookaheads[condition].is_negated * a.NEGATED << kept, words[numbers[condition] = ++kept] = lookaheads[condition].now;
      next = next % MAX_STEPS + MAX_STEPS * numbers[condition];
    }
    return a.find_state({ words, FIRST_WAY + count + searches }, kind, letter);
  }
  TableMove find(std::span<const u16> earlier) {
    i32 conditions[FIRST_WAY] {};
    for (u32 n = 1; n < FIRST_WAY && earlier[n] && !is_over; n++) conditions[n] = advance(earlier[n], earlier[0] & a.NEGATED << (n - 1));
    for (u32 n = FIRST_WAY; n < earlier.size(); n++)
      if (earlier[n] <= ATTEMPT) way = NEW_WAY, follow(a.steps[earlier[n]].next, HOLDS, true, 0);
      else way = n - FIRST_WAY, follow(earlier[n] % MAX_STEPS, conditions[earlier[n] / MAX_STEPS], true, 0);
    B searches = earlier.back() == SEARCH && !is_over && letter != EDGE;
    if (kind && std::ranges::contains(std::span(words + FIRST_WAY, count), DONE)) return { TableMove::MATCHES };
    if (outcome) return *outcome;
    if (!count && !searches) return { TableMove::FAILS };
    words[FIRST_WAY + count] = SEARCH;
    TableMove move { words[FIRST_WAY] == DONE ? +TableMove::MATCHES : words[FIRST_WAY] == DOUBT ? +TableMove::DOUBTS : find_state(searches), find_origins() };
    return move.origins ? move : TableMove {};
  }
  MoveFinder(Automaton& a, const Answers& answers, u32 first_word, u32 letter) : a(a), answers(answers), kind(first_word & (a.IN_LOOK | a.BACKWARD)), letter(letter) {
    sides[!(kind & a.BACKWARD)] = first_word & 255, sides[!!(kind & a.BACKWARD)] = letter;
    std::fill_n(seen, a.step_count, 0), a.credit -= a.COST_OF_MOVE;
  }
public:
  // It stays unknown if there is no room.
  [[gnu::noinline]] static TableMove find(Automaton& a, Spot from, u32 letter, const Answers& answers) {
    return MoveFinder(a, answers, a.words_of(from)[0], letter).find(a.words_of(from));
  }
};

// In place of a position: no match starts in front of this one, and backtracking is to go on from there.
INLINE i64 undecided_from(i64 at) { return -2 - at; }
template<typename Unit> class AutomatonSearch {
  Automaton& a;
  const Unit* units;
  // The second is where its reach ends.
  i64 length, limit;
  // The characters that lookarounds may still read. Backtracking has better ways to deal with those that go far each time.
  i64 patience = i64_min(4096 + 8 * length, a.reach);

  B splits_pair(i64 at) { return sizeof(Unit) == 2 && a.is_unicode && at > 0 && at < length && U16_IS_TRAIL(units[at]) && U16_IS_LEAD(units[at - 1]); }
  // Moves over a character, or beyond the edge.
  ALWAYS_INLINE u32 read(i64& at, B is_backward) {
    u64 n = at - is_backward;
    if (at += is_backward ? -1 : 1; n >= length) return EDGE;
    if (LIKELY(units[n] < 256)) return a.letters[units[n]];
    if (!splits_pair(at)) return a.wide_letter(units[n]);
    u32 c = U16_GET_SUPPLEMENTARY(units[at - 1], units[at]);
    return at += is_backward ? -1 : 1, a.wide_letter(c);
  }
  ALWAYS_INLINE u32 peek(i64 at, B is_backward) { return read(at, is_backward); }

  // Whether the body matches, as the last move.
  ALWAYS_INLINE Spot look(PatternStep& step, i64 at) {
    B is_backward = step.is_backward;
    Spot now = a.start(step.starts, step.other, a.IN_LOOK | is_backward * a.BACKWARD, peek(at, !is_backward));
    // The lookarounds inside this one use up the same patience.
    i64 count = 0;
    for (; now > TableMove::MATCHES && patience > 0; patience--, count++) {
      i64 here = at;
      u32 letter = read(at, is_backward);
      Spot next = a.moves_of(now)[letter].next;
      now = LIKELY(next > TableMove::ASKS) ? next : decide(now, letter, here).next;
    }
    return a.until_race -= count, now > TableMove::MATCHES ? +TableMove::GIVES_UP : now;
  }
  // For a move that is unknown or asks.
  [[gnu::noinline]] TableMove decide(Spot now, u32 letter, i64 at) {
    Answers answers;
    for (TableMove* move = a.moves_of(now) + letter;;) {
      if (UNLIKELY(move->next == TableMove::UNKNOWN)) {
        if (a.credit < 0 || (*move = MoveFinder::find(a, now, letter, answers)).next == TableMove::UNKNOWN) return { TableMove::GIVES_UP };
        if (Spot loop = at_address<Unique>(now)->loop; loop && move->next == now) a.learn_loop(now, at_address<SelfLoop>(loop)->origins);
      }
      if (move->next != TableMove::ASKS) return *move;
      LookQuestion& question = *at_address<LookQuestion>(move->origins);
      Spot answer = answers.count < answers.MOST ? look(a.steps[question.look], at) : +TableMove::GIVES_UP;
      if (answer != TableMove::MATCHES && answer != TableMove::FAILS) return { TableMove::GIVES_UP };
      answers.all[answers.count++] = { question.look, answer == TableMove::MATCHES }, move = question.answers + (answer == TableMove::MATCHES);
    }
  }

  // The first position at which the sieve lets a match start, or the end, or the limit.
  ALWAYS_INLINE i64 sift(i64 at) {
    auto chunk_at = [&](i64 n) __attribute__((always_inline)) -> Chunk {
      if (sizeof(Unit) == 1 || LIKELY(at + SIEVE_LENGTH + 8 <= length)) return saturated(units + i64_min(n, length));
      Chunk halves[] = { CHUNK(units + i64_min(n, length)), CHUNK(units + i64_min(n + 8, length)) };
      return saturated((const Unit*)halves);
    };
    i64 last = i64_max(at, i64_min(length - a.sieve.tail, limit));
#pragma nounroll
    for (; at < last; at += 16) {
      Chunk bits = ~Chunk {};
#pragma unroll
      for (u32 n = 0; n < SIEVE_LENGTH; n++) {
        Chunk c = chunk_at(at + n);
        bits &= look_up(CHUNK(a.sieve.nibbles[n][0]), c & 15) & look_up(CHUNK(a.sieve.nibbles[n][1]), c >> 4);
      }
      if (u64 hits = hits_of(bits != 0)) { at += first_of(hits); break; }
    }
    return at = i64_min(at, last), at + splits_pair(at);
  }
  // The position behind the characters with which a state goes on making this move.
  [[gnu::noinline]] i64 skip(Spot now, Spot origins, i64 at) {
    Spot known = at_address<Unique>(now)->loop;
    SelfLoop* loop = known ? at_address<SelfLoop>(known) : a.learn_loop(now, origins);
    return !loop || loop->origins != origins || at >= limit ? at : (sizeof(Unit) == 1 ? re_skip : re_skip_wide)((P)loop->members, (P)units, at, i64_min(length, limit));
  }

  // A move whose origins matter.
  struct Trace { u32 origins, at; };
  static constexpr i64 MAX_TRACES = 512, STRIDE = 12;
  // Follows the first way back, and returns where it has started, or -1 if that is no longer known.
  ALWAYS_INLINE static i64 retrace(const Trace* first, const Trace* end, auto visit_saves) {
    for (u32 way = 0; end-- > first;) {
      auto [origins, at] = *end;
      Origin origin = Automaton::origins_at(origins)[way];
      if (visit_saves(origins, origin.saves, at); (way = origin.way) == NEW_WAY) return at;
    }
    return -1;
  }
  // Fills in the registers, and returns the start and whether the way has kept to the limits of its loops. It uses up the traces.
  ALWAYS_INLINE std::pair<i64, B> capture(Trace* first, Trace* end) {
    i32* registers = state.re_registers;
    // These have the place of a list instead, in words.
    Trace* lists = end;
    i64 start = retrace(first, end, [&](u32 origins, u32 saves, u32 at) __attribute__((always_inline)) {
      lists[-1] = { (ADDRESS_UNIT * origins + sizeof(Unique)) / 2 + saves, at }, lists -= !!saves;
    });
    static_assert(RE_REGISTERS % 4 == 0);
#pragma clang loop unroll(disable)
    for (u32 n = 0, count = 2 * a.groups; n < count; n += 4) *(volatile Chunk*)(registers + n) = ~Chunk {};
    u32 begun = 0;
    for (auto [list, at] : std::span(lists, end))
      for (const u16* save = at_address<u16>(0) + list; *save; save++)
        if (LIKELY(*save < LIMITED)) registers[*save / 2] = at | -(*save & 1);
        else if (*save == LIMITED) begun = at;
        else if (at - begun + 2 > *save - LIMITED) return { start, false };
    return { registers[0] = start, true };
  }

public:
  AutomatonSearch(Automaton& a, P s) : a(a), units((const Unit*)DATA(s)), length(LEN(s)) {}
  // Returns where the match starts, -1, or "undecided_from".
  ALWAYS_INLINE i64 run(i64 from, B sticky) {
    if (UNLIKELY((u64)from > length || splits_pair(from))) return undecided_from(i64_max(from, 0));
    Trace traces[MAX_TRACES + STRIDE + 2], *trace = traces;
    const Unit* const units = this->units;
    const i64 length = this->length;
    const P moves = (P)a.moves_of(0);
    i64 at = from;
    u64 now, origins, repeated = 0, letter;
    // Such origins lead back to the sieve.
    u64 sifts_at = (sticky |= a.is_anchored) || !a.tries_sieve() ? 0 : TableMove::IDLE;
    auto note = [&] __attribute__((always_inline)) {
      trace -= origins == repeated, *trace = { origins, at }, trace += origins > TableMove::IDLE, repeated = origins | origins << 63;
    };
    a.until_race += from, limit = from + a.reach;
    if (sifts_at && at >= a.sieve.head) {
    idle:
      i64 before = std::exchange(at, sift(at));
      if (a.note_leap(at - before); a.luck < 0) sifts_at = 0;
      if (at == length && !(a.steps[a.SEARCH].first & 1 << EDGE)) return a.until_race -= at, -1;
      if (trace = traces, from = at; UNLIKELY(at >= limit)) return a.until_race -= at, undecided_from(from);
    }
    if (UNLIKELY(!(now = a.start(a.starts[sticky], sticky ? a.ATTEMPT : a.SEARCH, 0, peek(at, true))))) return a.until_race -= at, undecided_from(from);
    for (;;) {
      u64 before = now;
      for (i64 stop = i64_min(at + STRIDE, length); at < stop;) {
        u64 c = units[at];
        if (sizeof(Unit) == 2 && UNLIKELY(c > 255)) {
          if (U16_IS_LEAD(c)) goto unusual;
          letter = a.wide_letter(c);
        } else letter = a.letters[c];
        const TableMove* column = (TableMove*)moves + letter;
        // Only the state is waited for.
        asm("" : "+r"(column));
        const TableMove& move = *(TableMove*)((P)column + ADDRESS_UNIT * now);
        if (move.next <= TableMove::MATCHES) goto unusual;
        now = move.next, origins = move.origins, note(), at++;
        if (origins == sifts_at) goto idle;
      }
      if (at < length) {
        if (origins == TableMove::IDLE && a.tries_sieve() && (sifts_at = TableMove::IDLE)) goto idle;
        if (now == before && (origins <= TableMove::IDLE || origins == repeated))
          if (at = skip(now, origins, at); origins == repeated) trace[-1].at = at - 1;
      } else {
      unusual:
        i64 behind = at;
        TableMove move = a.moves_of(now)[letter = read(behind, false)];
        if (move.next <= TableMove::ASKS) move = decide(now, letter, at);
        now = move.next, origins = move.origins;
        if (now == TableMove::FAILS) return a.until_race -= at, -1;
        if (now == TableMove::GIVES_UP) return a.until_race -= at, undecided_from(from);
        if (note(), at = behind; now <= TableMove::MATCHES) break;
      }
      if (UNLIKELY(at >= limit)) return a.until_race -= at, undecided_from(from);
      if (i64 most = STRESSING ? 8 : MAX_TRACES; UNLIKELY(trace >= traces + most)) {
        // The first way is the oldest.
        from = a.words_of(now)[a.FIRST_WAY] == a.SEARCH ? at : i64_max(from, retrace(traces, trace, [](auto...) {}));
        trace = std::copy(trace - most / 2, trace, traces);
      }
    }
    auto [start, is_within_limits] = capture(traces, trace);
    return a.until_race -= at, LIKELY(now == TableMove::MATCHES && start >= 0 && is_within_limits) ? start : undecided_from(i64_max(from, start));
  }
};
template<typename Unit> OUTLINE __attribute__((aligned(64))) i64 re_follow(Automaton& a, P s, i64 from, B sticky) { return AutomatonSearch<Unit>(a, s).run(from, sticky); }
