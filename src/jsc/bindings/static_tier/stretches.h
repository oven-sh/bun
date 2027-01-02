// clang-format off
// What a stretch asks before it reads or stores. None of this runs code of the program, or throws. See src/parts/stretches.

// The property that a read or an assignment would meet. Nothing if an exotic object has a say.
struct Meeting { P holder; i64 flags; };
static std::optional<Meeting> meeting_of(P o, Key key) {
  for (i64 flags; o; o = next_holder(o, key)) {
    if (shape_of(o)->flags & EXOTIC || is_typed_index(o, key)) return {};
    if ((flags = own_flags(o, key)) >= 0) return Meeting { o, flags };
  }
  return Meeting {};
}
// The key is a name of the image.
static V part_reads_quietly(V v, V key) {
  if (v < 2 || is_tagged(v, HOST_TAG, HOST_TAG)) return false;
  // The read of a private name throws if the object lacks it.
  if (UNLIKELY(is_hidden(key))) {
    auto met = is_object(v) ? meeting_of(V_P(v), key) : std::nullopt;
    return met && met->holder && !(met->flags & ACCESSOR);
  }
  if (key != REALM->length_key && remembered(v, key) != HOLE && !(shape_of(start_of(v))->flags & EXOTIC)) return true;
  if (key == REALM->length_key && is_text(v)) return true;
  auto met = meeting_of(start_of(v), key);
  return met && !(met->flags & ACCESSOR);
}
static V part_indexes_quietly(V v, V index) {
  if (!V_is_number(index) || !(V_f64(index) >= 0 && V_f64(index) < 1 << 30) || (u32)V_f64(index) != V_f64(index)) return false;
  if (is_text(v) || is_tagged(v, I8_TAG, BUFFER_TAG)) return V_f64(index) < LEN(v);
  return is_plain_list(v);
}
// Or undefined.
static V part_getter_at(V v, V site) {
  Key key = ((Site*)site)->answer.key;
  if (!is_tagged(v, OBJECT_TAG, OBJECT_TAG) && !is_tagged(v, FUNCTION_TAG, FUNCTION_TAG)) return 0;
  Body* b = body_of(V_P(v));
  if (Memo* m = find_memo(READS, b, key)) {
    if (m->key == key) return 0;
    return fill((Site*)site, m), ELEMENT(value_by(m, b), 0);
  }
  auto met = meeting_of(V_P(v), key);
  if (!met || !(met->flags & ACCESSOR)) return 0;
  i64 n = find_own(met->holder, key);
  V getter = ELEMENT(V_P(SLOT(body_of(met->holder), n)), 0);
  return remember_read(V_P(v), key, met->holder, n, true), getter;
}
INLINE V heir_of(V proto) { return new_object(REALM->empty_shape, 1, with(), proto); }
// Whether an assignment to an heir that lacks the key is known to add it. The site has that prototype for as long as this is so.
static V part_adds_at(V proto, V site) {
  auto met = meeting_of(V_P(proto), ((Site*)site)->answer.key);
  if (!met || met->flags & (+ACCESSOR | READ_ONLY)) return false;
  auto learns = [=] { return store_named<false, true>(heir_of(proto), site, 0), ((Site*)site)->answer.proto == proto; };
  // The first may only leave a memo.
  return learns() || learns();
}
// Whether a prototype is known to have no such key. The site has its layout for as long as this is so.
static V part_lacks_at(V proto, V site) {
  auto met = meeting_of(V_P(proto), ((Site*)site)->answer.key);
  return met && !met->holder && !has_at_slowly(proto, (Site*)site, false);
}
OUTLINE V descends_slowly(V v, V f, V is_of_heir) {
  if (!is_tagged(f, FUNCTION_TAG, FUNCTION_TAG) || look(f, REALM->has_instance_key) != REALM->has_instance || shape_find(shape_of(V_P(f)), REALM->bound_key) >= 0) return HOLE;
  V wanted = look(f, REALM->prototype_key);
  if (!is_object(wanted)) return HOLE;
  V answer = is_of_heir && v == wanted ? true : has_above(v, wanted);
  // That takes note of the frequent tests.
  return answer == HOLE ? HOLE : part_instanceof(is_of_heir ? heir_of(v) : v, f);
}
// As `instanceof`, or a hole.
static V part_descends(V v, V f, V is_of_heir) {
  R ancestor = is_of_heir ? R(v) : ancestor_of(v);
  for (const Descent& known : descents_of(ancestor, f)) if (known.proto == (ancestor.word | 1) && (known.function ^ f) < 2) return known.function ^ f;
  TAIL descends_slowly(v, f, is_of_heir);
}
