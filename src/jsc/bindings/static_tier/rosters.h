// clang-format off
// A roster lists the shapes that live up to some claims, for code that does not know their names. They are enrolled as the code meets them.
// src/parts/rosters.ts is the other side.

// Its keys follow. With CLAIMS_ANSWER, "function" is a FunctionInfo, and "answer" the closure of it that all the shapes inherit.
struct Roster {
  struct Listed { Key key; u16 position, kind; };
  R answer, zero, function, entries;
  u32 count;
  std::span<const Listed> keys() const { return { (const Listed*)(this + 1), count }; }
  R& entry_for(V v) const { return ((R*)R_P(entries))[LEN(v) / 4 % COLUMN]; }
};
// A prime, so that each of the misses of a loop gets its turn.
constexpr u32 MISSES_PER_TRY = 61;
constexpr u32 MAX_RELIED_KEYS = 1 << 15, MAX_WATCHED_ENTRIES = 1 << 12;
INLINE B may_enroll(V v, const Roster* roster) {
  static u32 misses;
  return is_tagged(v, OBJECT_TAG, OBJECT_TAG) && UNLIKELY(roster->entry_for(v) == NO_ENTRY || (++misses == MISSES_PER_TRY && !(misses = 0)));
}
// Whether it takes no more than a load, or with CLAIMS_WRITES a store. A memo would say the same.
static B has_plainly(const Shape* s, Roster::Listed listed) {
  if (listed.position >= s->count || PROPERTIES(s)[listed.position].key != listed.key) return false;
  if (s->flags & UNIQUE && !(s->flags & WATCHED && is_atom(listed.key))) return false;
  // With attributes, that of a unique shape may be or become the method of a struct.
  u32 harmless = !(listed.kind & CLAIMS_WRITES) ? UNLISTED | READ_ONLY | PERMANENT : s->flags & UNIQUE ? 0 : UNLISTED | PERMANENT;
  return !(PROPERTIES(s)[listed.position].flags & ~harmless);
}
static B has_own_keys(const Shape* s, const Roster* roster, R& entry) {
  if (s->flags & ~(+FIXED_LENGTH | READ_ONLY | PERMANENT | CLOSED | UNIQUE | WATCHED | ABOVE_STRUCT)) return false;
  for (auto listed : roster->keys()) if (!has_plainly(s, listed)) return false;
  if (!(s->flags & UNIQUE)) return true;
  if (watched_entries.length == MAX_WATCHED_ENTRIES) forget_entries();
  vector_push(&watched_entries, P_R((P)&entry));
  for (auto listed : roster->keys()) buckets_of_entries[key_hash(listed.key) % BUCKETS] = true;
  return true;
}
static B inherits_member(Shape* s, Roster* roster) {
  auto [key, position, kind] = roster->keys()[0];
  if (s->flags & DECLARED || relied_keys.length > 2 * MAX_RELIED_KEYS || !holds({ key, position, kind, roster->function }, s)) return false;
  if (kind & CLAIMS_ANSWER) {
    V f = inherited_by(s, key).function;
    if (roster->answer ? f != roster->answer : (u64)INFO(f) != roster->function) return false;
    roster->answer = f, note_store(&roster->answer);
  }
  return rely_on(key, s->declared), true;
}
OUTLINE void enroll(V v, Roster* roster) {
  R& entry = roster->entry_for(v);
  Shape* s = SHAPE((Body*)(v + 4));
  if (entry == NO_ENTRY) entry = REFUSED_ENTRY;
  if (!is_packed(V_P(v)) && (roster->function ? inherits_member(s, roster) : has_own_keys(s, roster, entry))) entry = P_R((P)s);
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
constexpr auto part_get_at_unlisted = unlisted<part_get_at, 0, 2>, part_get_accessor_at_unlisted = unlisted<part_get_accessor_at, 0, 2>;
template<u32 n> constexpr auto invoke_unlisted_with = unlisted<invoke_claimed<n>, 1, 0>;
BY_COUNT(invoke_unlisted)
