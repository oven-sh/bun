// clang-format off
// A roster lists the shapes that live up to some claims, for code that does not know their names. They are enrolled as the code meets them.
// src/parts/rosters.ts is the other side.

// Its keys follow. With CLAIMS_ANSWER, "function" is a FunctionInfo, and "answer" the closure of it that all the shapes inherit.
// Without a function, that kind is of own keys whose positions are learned, and "answer" is 1 once they have been.
struct Roster {
  struct Listed { Key key; u16 position, kind; };
  Stored answer;
  R function, entries;
  u16 count, misses;
  std::span<Listed> keys() const { return { (Listed*)(this + 1), count }; }
  B learns() const { return keys()[0].kind & CLAIMS_ANSWER; }
  R& entry_for(V v) const { return ((R*)R_P(entries))[LEN(v) / 4 % COLUMN]; }
};
// A prime, so that each of the misses of a loop gets its turn.
constexpr u32 MISSES_PER_TRY = 61;
constexpr u32 MAX_RELIED_KEYS = 1 << 15, MAX_WATCHED_ENTRIES = 1 << 12;
INLINE B is_due(R entry) {
  static u32 misses;
  return UNLIKELY(entry == NO_ENTRY || (++misses == MISSES_PER_TRY && !(misses = 0)));
}
INLINE B may_enroll(V v, const Roster* roster) { return is_tagged(v, OBJECT_TAG, OBJECT_TAG) && is_due(roster->entry_for(v)); }
// Whether it takes no more than a load, or with CLAIMS_WRITES a store. A memo would say the same.
static B has_plainly(const Shape* s, Roster::Listed listed) {
  if (listed.position >= s->count || PROPERTIES(s)[listed.position].key != listed.key) return false;
  if (s->flags & UNIQUE && !(s->flags & WATCHED && is_atom(listed.key))) return false;
  if (listed.kind & CLAIMS_WRITES && s->flags & ABOVE_STRUCT) return false;
  // With attributes, that of a unique shape may be or become the method of a struct.
  u32 harmless = !(listed.kind & CLAIMS_WRITES) ? UNLISTED | READ_ONLY | PERMANENT : s->flags & UNIQUE ? 0 : UNLISTED | PERMANENT;
  return !(PROPERTIES(s)[listed.position].flags & ~harmless);
}
// Takes those of this shape, and turns the others out. That gets rarer each time.
static B learn_positions(Shape* s, Roster* roster) {
  if (!roster->learns() || !std::has_single_bit(++roster->misses)) return false;
  auto found_in = [s](Roster::Listed listed) { return listed.position = find_atom(s, listed.key), listed; };
  for (auto listed : roster->keys()) if (!has_plainly(s, found_in(listed))) return false;
  R* entries = (R*)R_P(roster->entries);
  if (std::exchange(roster->answer, 1))
    for (u32 n = 0; n < COLUMN; n++) if (entries[n].word < REFUSED_ENTRY && entries[n].word / 4 % COLUMN == n) entries[n] = REFUSED_ENTRY;
  for (auto& listed : roster->keys()) listed = found_in(listed);
  return true;
}
static B has_own_keys(Shape* s, Roster* roster, R& entry) {
  if (s->flags & ~(+FIXED_LENGTH | READ_ONLY | PERMANENT | CLOSED | UNIQUE | WATCHED | ABOVE_STRUCT)) return false;
  B has_positions = !roster->learns() || roster->answer;
  if (!(has_positions && std::ranges::all_of(roster->keys(), [s](auto listed) { return has_plainly(s, listed); })) && !learn_positions(s, roster)) return false;
  if (!(s->flags & UNIQUE)) return true;
  if (watched_entries.length == MAX_WATCHED_ENTRIES) forget_entries();
  vector_push(&watched_entries, P_R((P)&entry));
  for (auto listed : roster->keys()) {
    u32 n = key_hash(listed.key) % BUCKETS;
    buckets_of_entries[n] = true;
    if (listed.kind & CLAIMS_WRITES) buckets_of_stores[n] = true;
  }
  return true;
}
// Or 0. The entry is emptied when that may change.
static V watched_member(Shape* s, Claim claim, R& entry) {
  if (!is_of_struct(s) || s->flags & DECLARED || relied_keys.length > 2 * MAX_RELIED_KEYS || !holds(claim, s, true)) return 0;
  Inherited member = inherited_by(s, claim.key, claim.kind & CLAIMS_ANSWER ? R(0) : claim.where);
  if (u32 n = member.is_plain ? key_hash(claim.key) % BUCKETS : 0; member.is_plain && buckets_of_stores[n]) buckets_of_stores[n] = false, clear_bucket(n);
  return rely_on(claim.key, P_R((P)&entry)), member.function;
}
static B inherits_member(Shape* s, Roster* roster, R& entry) {
  auto [key, position, kind] = roster->keys()[0];
  V f = watched_member(s, { key, position, kind, roster->function }, entry);
  if (f && kind & CLAIMS_ANSWER) {
    if (roster->answer ? f != roster->answer : (u64)INFO(f) != roster->function) return false;
    roster->answer = f;
  }
  return f;
}
OUTLINE void enroll(V v, Roster* roster) {
  if (wakes_up(V_P(v))) return;
  R& entry = roster->entry_for(v);
  Shape* s = SHAPE((Body*)(v + 4));
  if (entry == NO_ENTRY) entry = REFUSED_ENTRY;
  if (!is_packed(V_P(v)) && !may_be_length(P_R((P)s)) && (roster->function ? inherits_member(s, roster, entry) : has_own_keys(s, roster, entry))) entry = P_R((P)s);
}

// Generated code has missed.
template<auto then, u32 object, u32 roster> OUTLINE V enrolling(SIX) {
  V all[] = { f, self, a, b };
  enroll(all[object], (Roster*)all[roster]);
  TAIL then(f, self, a, b, c, d);
}
template<auto then, u32 object, u32 roster> static V unlisted(SIX) {
  if (V all[] = { f, self, a, b }; may_enroll(all[object], (Roster*)all[roster])) TAIL enrolling<then, object, roster>(f, self, a, b, c, d);
  TAIL then(f, self, a, b, c, d);
}
template<auto store> INLINE V store_with_spares(V v, V key, V value, V, V, V) { return store(v, key, value); }
// "f" is the roster of a method.
template<u32 n> INLINE V invoke_claimed(SIX) { TAIL invoke_with<n>(((Roster*)f)->keys().data()->key, self, a, b, c, d); }
constexpr auto part_get_unlisted = unlisted<part_get, 0, 2>, part_set_unlisted = unlisted<store_with_spares<part_set>, 0, 3>, part_offer_unlisted = unlisted<store_with_spares<part_offer>, 0, 3>;
constexpr auto part_get_accessor_at_unlisted = unlisted<part_get_accessor_at, 0, 2>;
template<u32 n> constexpr auto invoke_unlisted_with = unlisted<invoke_claimed<n>, 1, 0>;
BY_COUNT(invoke_unlisted)

// The same where it has tried a site too. That stays empty until the roster refuses a shape.
// Code that finds an evicted shape there would not come here again, and so would keep to its slow way for good.
template<auto with_site, auto without_site, u32 roster> OUTLINE V before_first_answer(SIX) {
  V all[] = { f, self, a, b };
  R& entry = ((Roster*)all[roster])->entry_for(f);
  if (is_due(entry))
    if (enroll(f, (Roster*)all[roster]); entry.word != LEN(f)) TAIL with_site(f, self, a, b, c, d);
  TAIL without_site(f, ((Site*)self)->answer.key, a, b, c, d);
}
template<auto with_site, auto without_site, u32 roster> static V unlisted_at(SIX) {
  if (UNLIKELY(((Site*)self)->answer.shape == NO_SHAPE) && is_tagged(f, OBJECT_TAG, OBJECT_TAG)) TAIL before_first_answer<with_site, without_site, roster>(f, self, a, b, c, d);
  TAIL unlisted<with_site, 0, roster>(f, self, a, b, c, d);
}
constexpr auto part_get_at_unlisted = unlisted_at<part_get_at, part_get, 2>;
constexpr auto part_set_at_unlisted = unlisted_at<store_with_spares<part_set_at>, store_with_spares<part_set>, 3>;
constexpr auto part_offer_at_unlisted = unlisted_at<store_with_spares<part_offer_at>, store_with_spares<part_offer>, 3>;

// A menu has the method that each shape inherits under one key.
struct MenuEntry { R shape, method; };
INLINE MenuEntry& entry_in(V menu, V v) { return *(MenuEntry*)(menu + (LEN(v) & (4 * COLUMN - sizeof(MenuEntry)))); }
OUTLINE V fill_menu(V v, V site, V menu, V, V, V) {
  MenuEntry& entry = entry_in(menu, v);
  if (entry.shape == NO_ENTRY) entry.shape = REFUSED_ENTRY;
  Claim claim { ((Site*)site)->answer.key, ABSENT, CLAIMS_METHOD };
  if (V f = is_packed(V_P(v)) ? 0 : watched_member(SHAPE((Body*)(v + 4)), claim, entry.shape)) return entry = { (R)LEN(v), (R)f }, note_store(&entry.method), f;
  TAIL part_get_at(v, site, 0, 0, 0, 0);
}
static V part_get_method(V v, V site, V menu, V, V, V) {
  if (is_tagged(v, OBJECT_TAG, OBJECT_TAG) && is_due(entry_in(menu, v).shape)) TAIL fill_menu(v, site, menu, 0, 0, 0);
  TAIL part_get_at(v, site, 0, 0, 0, 0);
}
