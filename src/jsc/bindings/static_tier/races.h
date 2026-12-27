// clang-format off
// An automaton takes memory, and backtracking is faster at simple patterns. So now and then a search is timed, and a pattern that takes long gets an automaton
// on trial. That races against backtracking on the same texts, at first and once in a while, and is dropped when it loses.
// One that keeps failing on the text of the search before gets clues, for as long as those rule it out. See "Automata" in DESIGN.md.

// What a busy pattern has got.
struct alignas(64) PatternAid {
  R pattern;
  u32 serial;
  // At the same gate, or among the free ones.
  u16 next;
  Spot automaton;
  // How often its clues have lately ruled it out, and how many searches the texts that it has noted have spared, both beyond their cost.
  i16 merit, luck;
  B is_used;
  Clues clues;
};
static_assert(sizeof(PatternAid) == 64);
// Of an automaton or of clues: how much of their cost they might have saved by now, and how often they have turned out useless.
struct Prospect {
  static constexpr i32 PAID = 1 << 22, HOPELESS = 16;
  i32 earned : 24;
  u32 losses : 8;
  // Takes nanoseconds, and returns whether a trial is due. No single search decides, since it may have been interrupted. Each loss puts off the next trial.
  B earns(i64 time, i64 cost) {
    earned = i64_max(earned + (std::clamp<i64>(time, INT64_MIN / PAID, cost / 3) * PAID / cost >> 2 * std::min(+losses, HOPELESS)), 0);
    return (earned > PAID || (STRESSING && !losses)) && (earned = 0, true);
  }
};
// A pattern that has been timed.
struct PatternWatch { R pattern; u32 serial; Prospect automaton, clues; };
constexpr u32 MAX_AIDS = 2048;
// Each search counts at the gate of its pattern, and takes a detour when that says DETOUR. "re_search" of src/primitives.ts knows the first two fields.
struct Gates {
  u8 counts[1 << GATE_BITS];
  // Of the latest search. It is only compared.
  P text;
  // Every so many searches are timed: SEARCHES_PER_SAMPLE, doubled this often.
  u8 pauses[1 << GATE_BITS];
  u16 first_aids[1 << GATE_BITS];
  PatternWatch watches[1 << GATE_BITS >> 3][4];
  NotedText noted;
  // From 1 on.
  PatternAid aids[MAX_AIDS];
};
LARGE_TABLE(Gates, pattern_gates, 1);
NO_ROOT struct {
  // It lasts until the next collection.
  PatternGraph* graph;
  u32 aid_count, free_aid, serials;
  // The aid that has noted the text, and the searches that this has spared.
  u32 noter, spared;
  // For BUN_STATIC_STATS.
  u32 automata_made, clues_found, shortened;
  u32 chance;
} racing;
INLINE u64 chance_below(u64 end) { return (racing.chance += 0x9e3779b9) * end >> 32; }
// It goes by the low half of the address, and not by its word.
INLINE u64 gate_of(Address pattern) { return (u32)pattern * GATE_FACTOR >> (32 - GATE_BITS); }
INLINE B takes_detour(P code, P s) { return UNLIKELY(++pattern_gates->counts[gate_of(P_R(code))] == DETOUR) || STRESSING || (pattern_gates->text = s, false); }
// In nanoseconds: the least that a search takes with an automaton and with clues, what each has to be worth, and what it takes to get to them.
constexpr i64 LEAST_SEARCH = 32, LEAST_TEST = 8, COST_OF_AUTOMATON = 200000, COST_OF_CLUES = 16000, COST_OF_DETOUR = 5;
constexpr u32 FIRST_RACES = 32, ROUND_OF_RACES = 16, SEARCHES_PER_SAMPLE = 64, MAX_PAUSE = 6, CHARACTERS_PER_ROUND = 256 << 10;

// Tells a pattern from the others that have had its address. Instructions have it in place of the bound of their first set, which is 1 until they are watched.
INLINE u32 serial_of(P code) {
  auto* p = (YarrProgram*)BYTES_OF(code);
  return p->mark == YARR_MARK ? 2 * p->serial : ((u32*)p)[4];
}
INLINE u32 new_serial(P code) {
  // Those of the image and of the build stay for good.
  B is_lasting = P_R(code) < CODE || (P_R(code) >= HEAP && P_R(code) < first_own());
  return serial_of(code) != 1 || is_lasting ? serial_of(code) : ((u32*)BYTES_OF(code))[4] = std::max(2 * ++racing.serials + 1, 3u);
}
static PatternWatch* find_watch(Address pattern, u32 serial) {
  for (auto& watch : pattern_gates->watches[gate_of(pattern) >> 3]) if (watch.pattern == pattern && watch.serial == serial) return &watch;
  return 0;
}
static PatternWatch& watch_of(Address pattern, u32 serial) {
  if (PatternWatch* watch = find_watch(pattern, serial)) return *watch;
  auto& all = pattern_gates->watches[gate_of(pattern) >> 3];
  // In the end, one that is no longer used makes room.
  for (auto& watch : all) watch.automaton.earned -= watch.automaton.earned / 16, watch.clues.earned -= watch.clues.earned / 16;
  auto weight = [](PatternWatch& watch) { return !!watch.pattern + watch.automaton.earned + watch.clues.earned + (watch.automaton.losses || watch.clues.losses) * Prospect::PAID / 4; };
  return *std::ranges::min_element(all, {}, weight) = { pattern, serial };
}
static void drop_automaton(PatternAid& aid) {
  if (aid.automaton) std::ranges::replace(owners_of_blocks(), std::exchange(aid.automaton, 0), 0);
}
RARE void drop_aid(PatternAid& aid) {
  u16 n = &aid - pattern_gates->aids, *link = pattern_gates->first_aids + gate_of(aid.pattern);
  while (*link != n) link = &pattern_gates->aids[*link].next;
  drop_automaton(aid), *link = aid.next, aid = { .next = std::exchange(racing.free_aid, n) };
}
static void drop_aids(auto is_unwanted) {
  for (PatternAid& aid : std::span(pattern_gates->aids + 1, racing.aid_count)) if (aid.pattern && is_unwanted(aid)) drop_aid(aid);
}
static void review_pattern_aids(Marker& m) {
  if (racing.graph) munmap(std::exchange(racing.graph, nullptr), sizeof(PatternGraph));
  if (m.is_young()) return;
  B drops_all = m.reason & TIGHTLY || is_pressed;
  drop_aids([&](PatternAid& aid) { return drops_all || m.is_dead(aid.pattern); });
  if (automata_room && drops_all) munmap(std::exchange(automata_room, nullptr), AUTOMATA_SIZE);
}
INLINE PatternAid* aid_of(P code) {
  for (u64 n = pattern_gates->first_aids[gate_of(P_R(code))]; n; n = pattern_gates->aids[n].next)
    if (PatternAid& aid = pattern_gates->aids[n]; LIKELY(aid.pattern == P_R(code) && aid.serial == serial_of(code))) return &aid;
  return 0;
}
// Gives it an automaton with so much credit, or else clues. If it cannot, it returns as how many losses that counts.
RARE u32 add_aid(P code, i64 credit) {
  // About what a graph touches.
  if (!affords_aid(racing.graph ? 0 : 64 << 10)) return 1;
  if (!racing.graph && !(racing.graph = (PatternGraph*)map_spare_room(sizeof(PatternGraph)))) return 1;
  drop_aids([&](PatternAid& other) { return other.pattern == P_R(code) && other.serial != serial_of(code); });
  if ((!racing.free_aid && racing.aid_count == MAX_AIDS - 1) || (credit && automata_room && std::ranges::count(owners_of_blocks(), 0) < owners_of_blocks().size() / 8))
    drop_aids([](PatternAid& other) { return !std::exchange(other.is_used, false); });
  PatternGraph& graph = *racing.graph;
  PatternAid* aid = aid_of(code);
  if (!aid && !racing.free_aid && racing.aid_count == MAX_AIDS - 1) return 1;
  if (!graph.read(code) || (credit && !graph.find_letters())) return Prospect::HOPELESS;
  if (!aid) {
    u32 n = racing.free_aid ? std::exchange(racing.free_aid, pattern_gates->aids[racing.free_aid].next) : ++racing.aid_count;
    *(aid = pattern_gates->aids + n) = { P_R(code), serial_of(code), std::exchange(pattern_gates->first_aids[gate_of(P_R(code))], n) };
  }
  if (!credit) aid->clues.find(graph), aid->merit = aid->luck = 64, racing.clues_found += !!aid->clues.count;
  else if (Automaton* a = Automaton::of(graph)) a->credit = credit, aid->automaton = address_of(a), racing.automata_made++;
  B has_it = credit ? aid->automaton : aid->clues.count;
  aid->automaton || aid->clues.count ? (void)(aid->is_used = true) : drop_aid(*aid);
  return has_it ? 0 : credit ? 1 : Prospect::HOPELESS;
}
static void report_pattern_aids(void) {
  if (const char* wanted = racing.aid_count ? getenv(names.statistics) : nullptr; wanted && !strcmp(wanted, "patterns"))
    fprintf(stderr, "automata: %u\nclues: %u\nshortened: %u\n", racing.automata_made, racing.clues_found, racing.shortened);
}

// All of these take the address of the pattern's matcher, or 0 if it may have none.
INLINE i64 re_backtrack(P code, P s, i64 from, i64 sticky, u32 matcher) {
  if (!matcher) matcher = UNTYPED(u32, BYTES_OF(code) + 4ul * (LEN(code) - 1));
  return matcher ? generated<i64>(matcher, s, from, sticky) : re_interpret(code, s, from, sticky);
}
// No match starts between the two positions.
OUTLINE i64 re_backtrack_rest(P code, P s, i64 from, i64 sticky, u32 matcher, i64 rest) {
  re_head_start = rest - i64_max(from, 0);
  i64 at = re_backtrack(code, s, rest, sticky, matcher);
  return re_head_start = 0, at;
}
INLINE i64 re_by_automaton(P code, P s, i64 from, i64 sticky, u32 matcher, Automaton& a) {
  i64 at = IS_WIDE(s) ? re_follow<u16>(a, s, from, sticky) : re_follow<u8>(a, s, from, sticky);
  return LIKELY(at >= -1) ? at : re_backtrack_rest(code, s, from, sticky, matcher, undecided_from(at));
}
// In nanoseconds, without what the clock takes.
INLINE i64 time_of_search(auto search) {
  auto before = MonotonicTime::now(), start = MonotonicTime::now();
  return search(), i64_max((MonotonicTime::now() - start - (start - before)).nanoseconds(), 0);
}
// With --check, backtracking makes each search as well. Takes the other result, and the registers of its match.
RARE i64 re_confirm(P code, P s, i64 from, i64 sticky, u32 matcher, i64 other) {
  const i32* registers = state.re_registers;
  WTF::Vector<i32> others(std::span(registers, other < 0 ? 0 : 2 * UNTYPED(u32, BYTES_OF(code))));
  i64 at, time = time_of_search([&] { at = re_backtrack(code, s, from, sticky, matcher); });
  B differs = at != other;
  for (u64 n = 0; n < others.size(); n++) differs |= others[n] != registers[n] && (others[n | 1] >= 0 || registers[n | 1] >= 0);
  // Yarr may have given up.
  if (differs && (at >= 0 || time < 1000000)) die("a search differs from backtracking");
  return at;
}
// In characters. Races that take long are seldom.
INLINE i64 pause_of_races(Automaton& a) { return 16 * a.plain_time + 64 * a.far_time; }
OUTLINE i64 re_race(P code, P s, i64 from, i64 sticky, u32 matcher, PatternAid& aid) {
  Automaton& a = *at_address<Automaton>(aid.automaton);
  // The later ones come in rounds, which begin by getting the backtracking into the caches again.
  B is_trial = a.races < FIRST_RACES;
  if (a.until_race = 0; !is_trial && a.races % ROUND_OF_RACES < ROUND_OF_RACES * 3 / 4) return a.races++, re_backtrack(code, s, from, sticky, matcher);
  i64 at, credit = a.credit;
  auto time_automaton = [&] { return time_of_search([&] { at = re_by_automaton(code, s, from, sticky, matcher, a); }); };
  // The first has to fetch the text.
  B is_first = a.races++ % 2;
  i64 own = is_first ? time_automaton() : 0, plain = time_of_search([&] { at = re_backtrack(code, s, from, sticky, matcher); });
  if (!is_first) own = time_automaton();
  // New moves are paid for from its credit, and the process may have been interrupted.
  if (a.credit < credit || own > plain + a.own_time) own = i64_min(own, time_automaton());
  // Each is the sum of about the last 16.
  a.own_time += own - a.own_time / 16, a.plain_time += i64_min(plain, 16 * (own + LEAST_SEARCH)) - a.plain_time / 16;
  // Long searches tell sooner.
  if (is_trial && a.races >= 6 && a.own_time > COST_OF_AUTOMATON / 8) a.races = FIRST_RACES;
  if (a.races % (is_trial ? FIRST_RACES : ROUND_OF_RACES) && a.own_time < a.plain_time + COST_OF_AUTOMATON) return at;
  a.until_race = CHARACTERS_PER_ROUND / 2 + chance_below(CHARACTERS_PER_ROUND) + pause_of_races(a), a.far_time = 0;
  // At first it has to win clearly, and to make up for the detour.
  if (a.own_time + (is_trial ? a.own_time / 4 + 16 * COST_OF_DETOUR : 0) <= a.plain_time) return at;
  watch_of(aid.pattern, aid.serial).automaton.losses++;
  return aid.clues.count ? drop_automaton(aid) : drop_aid(aid), at;
}
// A few long searches may take most of the time, and the rounds would hardly ever meet them. So the search that has made a round due runs a race of its own,
// if it has read far. That picks them by their length, and one stands for all since the last round. Once those lose, the automaton keeps to the short ones.
OUTLINE i64 re_race_far(P code, P s, i64 from, i64 sticky, u32 matcher, Automaton& a, i64 characters) {
  i64 at;
  auto time_automaton = [&] { return time_of_search([&] { at = re_by_automaton(code, s, from, sticky, matcher, a); }); };
  auto time_plain = [&] { return time_of_search([&] { at = re_backtrack(code, s, from, sticky, matcher); }); };
  i64 plain = time_plain(), own = time_automaton();
  // Cold caches or an interruption would count many times over.
  if (own > plain && characters < CHARACTERS_PER_ROUND) own = i64_min(own, time_automaton());
  if (plain < COST_OF_AUTOMATON) plain = i64_min(plain, time_plain());
  a.far_time = plain + own;
  f64 count = i64_max((CHARACTERS_PER_ROUND + pause_of_races(a)) / characters, 1), most = 8 * COST_OF_AUTOMATON;
  a.far_gain = std::clamp(a.far_gain + count * (plain - own), -most, most);
  if (a.far_gain == -most) a.reach = a.SHORT_REACH, a.far_time = 0, racing.shortened++;
  return at;
}
// A guess.
static B seems_anchored(P code) {
  auto* p = (YarrProgram*)BYTES_OF(code);
  return p->mark != YARR_MARK ? ((i32*)p)[1 + ((i32*)p)[2]] == RE_START : (p->length == SOURCE_APART ? source_apart(p, code)[0] : *(char16_t*)(p + 1)) == '^';
}
OUTLINE i64 re_sample(P code, P s, i64 from, i64 sticky, u32 matcher, B is_same_text) {
  if (!program.aids_patterns || is_prebuilding || marks) return re_backtrack(code, s, from, sticky, matcher);
  i64 at, time = time_of_search([&] { at = re_backtrack(code, s, from, sticky, matcher); });
  // An automaton would hardly beat a search that gets through four characters in a nanosecond.
  i64 length = at >= 0 ? state.re_registers[1] - from : sticky || seems_anchored(code) ? 0 : i64_max(LEN(s) - from, 0), gain_of_automaton = time - LEAST_SEARCH - length / 4;
  i64 gain_of_clues = at < 0 && is_same_text && LEN(s) <= MAX_NOTED_LENGTH ? time - LEAST_TEST : -2 * LEAST_TEST;
  u64 gate = gate_of(P_R(code));
  u8 before = pattern_gates->pauses[gate], &pause = pattern_gates->pauses[gate] = std::min(before + 1u, MAX_PAUSE);
  if (gain_of_automaton > 0 || gain_of_clues > 0 || STRESSING || find_watch(P_R(code), serial_of(code))) {
    PatternAid* aid = aid_of(code);
    auto& [pattern, serial, automaton, clues] = watch_of(P_R(code), new_serial(code));
    B lacks_clues = !aid || !aid->clues.count;
    if (gain_of_clues > 0 && lacks_clues && !clues.losses) pause = before / 2;
    if (gain_of_automaton > 0) pause = std::min<u32>(pause, 2 * automaton.losses);
    // About how long it takes to make the graph. Its size goes by that too.
    auto* p = (YarrProgram*)BYTES_OF(code);
    i64 reading = p->mark == YARR_MARK ? 1000l * yarr_entries[p->serial & (yarr_room - 1)].time : 16l * LEN(code), searches = SEARCHES_PER_SAMPLE << before;
    // The clock is too coarse to tell much about a short search. The clues may leave an automaton little to do.
    if (lacks_clues && clues.earns(i64_min(searches, 2 * SEARCHES_PER_SAMPLE) * gain_of_clues, COST_OF_CLUES + 4 * reading)) {
      if (u32 losses = add_aid(code, 0)) clues.losses += losses;
      else automaton.earned /= 2;
    } else if (automaton.earns(searches * gain_of_automaton, COST_OF_AUTOMATON + 4 * reading))
      automaton.losses += add_aid(code, (COST_OF_AUTOMATON + reading) << std::min(2 * automaton.losses, 4));
  }
  return pattern_gates->counts[gate] = DETOUR - (pattern_gates->first_aids[gate] ? 1 : SEARCHES_PER_SAMPLE << pause), at;
}
OUTLINE i64 re_without_clues(P code, P s, i64 from, i64 sticky, u32 matcher, PatternAid* aid) {
  B is_same_text = std::exchange(pattern_gates->text, s) == s;
  if (aid && (aid->is_used = true) && aid->clues.count && UNLIKELY(--aid->merit < 0) && !STRESSING) {
    watch_of(aid->pattern, aid->serial).clues.losses++, aid->clues = {};
    if (!aid->automaton) drop_aid(*aid);
  }
  // Even if the serials have come around, each register of a match is filled in.
  if (aid && aid->automaton && LIKELY(at_address<Automaton>(aid->automaton)->groups == UNTYPED(u32, BYTES_OF(code)))) {
    Automaton& a = *at_address<Automaton>(aid->automaton);
    if (STRESSING) a.reach = chance_below(5) ? a.FULL_REACH : mix(racing.chance) % 40;
    if (STRESSING) return a.credit += 1000, re_confirm(code, s, from, sticky, matcher, re_by_automaton(code, s, from, sticky, matcher, a));
    // It may spend a quarter of what backtracking would.
    a.credit += a.plain_time / 64;
    if (UNLIKELY((a.until_race -= 16) < 0)) return re_race(code, s, from, sticky, matcher, *aid);
    i64 before = a.until_race, at = re_by_automaton(code, s, from, sticky, matcher, a), characters = before - a.until_race;
    return UNLIKELY(a.until_race < 0) && characters > a.SHORT_REACH && a.reach == a.FULL_REACH ? re_race_far(code, s, from, sticky, matcher, a, characters) : at;
  }
  // A gate only counts to 256, and not at all while it stays open. A fixed step might always pick the same of several rules.
  u32 gate = gate_of(P_R(code)), counted = pattern_gates->first_aids[gate] ? 1 : 256;
  B is_sampled = STRESSING || chance_below(SEARCHES_PER_SAMPLE << pattern_gates->pauses[gate]) < counted;
  return is_sampled ? re_sample(code, s, from, sticky, matcher, is_same_text) : re_backtrack(code, s, from, sticky, matcher);
}
// The text has been noted.
INLINE i64 re_by_clues(P code, P s, i64 from, i64 sticky, u32 matcher, PatternAid& aid) {
  if (!aid.clues.rule_out(pattern_gates->noted)) return re_without_clues(code, s, from, sticky, matcher, &aid);
  return aid.is_used = true, aid.merit = std::min(aid.merit + 2, 1024), racing.spared++, pattern_gates->text = s, STRESSING ? re_confirm(code, s, from, sticky, matcher, -1) : -1;
}
OUTLINE i64 re_note_text(P code, P s, i64 from, i64 sticky, u32 matcher, PatternAid& aid) {
  NotedText& noted = pattern_gates->noted;
  if (!noted.is(s)) {
    if (LEN(s) > MAX_NOTED_LENGTH || (aid.luck < 0 && ++aid.luck && !STRESSING)) return re_without_clues(code, s, from, sticky, matcher, &aid);
    i16& luck = pattern_gates->aids[std::exchange(racing.noter, &aid - pattern_gates->aids)].luck;
    if ((luck = i64_min((i64)luck + std::exchange(racing.spared, 0) - 2 - noted.length / 64, 256)) < 0) luck = -64;
    noted.note(s);
  }
  return re_by_clues(code, s, from, sticky, matcher, aid);
}
// A collection may drop any aid. So this comes first: with a flat text, a search only collects under stress, where nothing uses an aid after backtracking.
OUTLINE i64 re_detour_for_rope(P code, P s, i64 from, i64 sticky, u32 matcher) { return flatten_first(s), re_detour(code, s, from, sticky, matcher); }
OUTLINE i64 re_detour(P code, P s, i64 from, i64 sticky, u32 matcher) {
  if (UNLIKELY(is_rope(s))) return re_detour_for_rope(code, s, from, sticky, matcher);
  PatternAid* aid = aid_of(code);
  if (u64 gate = gate_of(P_R(code)); aid || pattern_gates->first_aids[gate]) pattern_gates->counts[gate] = DETOUR - 1;
  if (!aid || !aid->clues.count) return re_without_clues(code, s, from, sticky, matcher, aid);
  if (UNLIKELY(IS_WIDE(s) || !pattern_gates->noted.is(s))) return re_note_text(code, s, from, sticky, matcher, *aid);
  return re_by_clues(code, s, from, sticky, matcher, *aid);
}
static i64 re_search(P code, P s, i64 from, i64 sticky) {
  return takes_detour(code, s) ? re_detour(code, s, from, sticky, 0) : re_backtrack(code, s, from, sticky, 0);
}
