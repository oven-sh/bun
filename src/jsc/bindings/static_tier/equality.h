// clang-format off
// Deep equality of plain data. It runs none of the program's code, and only answers where every kind of comparison agrees.

struct DataComparison {
  enum Result { DIFFERENT = -1, UNKNOWN, EQUAL };
  static constexpr u32 MAX_DEPTH = 40;
  Key tag_key;
  R date_prototype, plain_prototype = 0;
  u32 depth = 0;
  // The first pair also keeps all the rest alive.
  struct { P a, b; } open[MAX_DEPTH];

  ALWAYS_INLINE Result values(V a, V b) {
    if (a == b) return EQUAL;
    if (a == HOLE || b == HOLE) return UNKNOWN;
    if (V_is_number(a) && V_is_number(b)) return std::isnan(V_f64(a)) && std::isnan(V_f64(b)) ? EQUAL : DIFFERENT;
    if (!V_is_ref(a) || !V_is_ref(b)) return DIFFERENT;
    if (!is_object(a) || !is_object(b)) return collect_between_items(), dyn_same_text(V_P(a), V_P(b)) ? EQUAL : DIFFERENT;
    return objects(V_P(a), V_P(b));
  }
  NEVER_INLINE Result objects(P a, P b) {
    if (TAG(a) != TAG(b) || depth == MAX_DEPTH || is_stopping()) return UNKNOWN;
    for (auto pair : std::span(open, depth))
      if (pair.a == a || pair.b == b) return UNKNOWN;
    open[depth++] = { a, b };
    Result result = TAG(a) == OBJECT_TAG ? records(a, b) : TAG(a) == ARRAY_TAG ? lists(a, b) : TAG(a) == U8_TAG || TAG(a) == BUFFER_TAG ? bytes(a, b) : UNKNOWN;
    return depth--, result;
  }

  Result lists(P a, P b) {
    for (P list : { a, b })
      if (state.list_flags || LAYOUT(list + 16) != layout_of(REALM->empty_shape, REALM->array)) return UNKNOWN;
    if (LEN(a) != LEN(b)) return UNKNOWN;
    for (u32 n = 0; n < LEN(a); n++)
      if (Result result = values(ELEMENT(a, n), ELEMENT(b, n)); result != EQUAL) return result;
    return EQUAL;
  }
  static Result bytes(P a, P b) {
    R proto = body_of(a)->proto;
    B are_plain = proto == body_of(b)->proto && is_builtin(proto) && has_only_slots(a) && has_only_slots(b);
    return are_plain && LEN(a) && LEN(a) == LEN(b) && !memcmp(BYTES_OF(a), BYTES_OF(b), LEN(a)) ? EQUAL : UNKNOWN;
  }
  static Result dates(P a, P b) {
    if (shape_of(a) != shape_of(b) || shape_of(a)->count != 1 || !has_only_slots(a)) return UNKNOWN;
    V time = SLOT(body_of(a), 0);
    return time == SLOT(body_of(b), 0) && V_is_number(time) && !std::isnan(V_f64(time)) ? EQUAL : UNKNOWN;
  }
  Result tables(V a, V b, u32 width) {
    if (!a || !b) return a == b ? EQUAL : UNKNOWN;
    if (TABLE_SIZE(a) != TABLE_SIZE(b)) return UNKNOWN;
    for (u32 n = 0; n < LEN(a); n += 1 << width) {
      V key = ELEMENT(a, n);
      if (key == HOLE) continue;
      P entry = search_table(b, key, width);
      // The prelude decides these.
      if (width && !ELEMENT(a, n + 1) && is_object(key)) return UNKNOWN;
      if (!entry || (width && values(ELEMENT(a, n + 1), STORED(entry + 8)) != EQUAL)) return UNKNOWN;
    }
    return EQUAL;
  }
  Result records(P a, P b) {
    if (!is_ordinary(a) || !is_ordinary(b)) return UNKNOWN;
    Body *x = body_of(a), *y = body_of(b);
    if (x->proto != y->proto) return UNKNOWN;
    if (x->proto == date_prototype) return dates(a, b);
    Shape *s = SHAPE(x), *t = SHAPE(y);
    for (TableKind kind : { MAP_TABLE, SET_TABLE })
      if (x->shape == shapes.tables[kind]) return s == t && is_builtin(x->proto) ? tables(SLOT(x, 0), SLOT(y, 0), width_of(kind)) : UNKNOWN;
    i64 count = count_data(s);
    if (count < 0 || (s != t && count != count_data(t)) || !is_plain_chain(x->proto)) return UNKNOWN;
    for (u32 n = 0; n < s->count; n++) {
      Key key = PROPERTIES(s)[n].key;
      if (!key) continue;
      i64 at = n < t->count && PROPERTIES(t)[n].key == key ? n : shape_find(t, key);
      if (at < 0) return UNKNOWN;
      if (Result result = values(SLOT(x, n), SLOT(y, at)); result != EQUAL) return result;
    }
    return EQUAL;
  }

  static std::span<Property> properties_of(Shape* s) { return { PROPERTIES(s), s->count }; }
  static B is_ordinary(P o) { return TAG(o) == OBJECT_TAG && !is_packed(o) && !(shape_of(o)->flags & (EXOTIC | BUILTIN)); }
  static B is_builtin(R o) { return o && shape_of(R_P(o))->flags & BUILTIN; }
  static B has_only_slots(P o) { return std::ranges::all_of(properties_of(shape_of(o)), [](Property p) { return !p.key || is_hidden(p.key); }); }
  // -1 if it has anything else.
  i64 count_data(Shape* s) {
    i64 count = 0;
    for (Property p : properties_of(s)) {
      if (!p.key) continue;
      if (p.flags & ~(READ_ONLY | PERMANENT) || is_hidden(p.key) || p.key == REALM->constructor_key || p.key == tag_key) return -1;
      count++;
    }
    return count;
  }
  // As that of a class of the program: it has no tag, and nothing that is listed.
  B is_plain_chain(R first) {
    for (R proto = first; proto && proto != REALM->object && proto != plain_prototype; proto = body_of(R_P(proto))->proto) {
      if (!is_ordinary(R_P(proto))) return false;
      for (Property p : properties_of(shape_of(R_P(proto))))
        if (p.key && (!(p.flags & UNLISTED) || is_hidden(p.key) || p.key == tag_key || (p.key == REALM->constructor_key && p.flags & ACCESSOR))) return false;
    }
    if (first != REALM->object) plain_prototype = first;
    return true;
  }
};
static i64 dyn_compare_data(V a, V b, V tag_symbol, P date_prototype) {
  DataComparison comparison;
  comparison.tag_key = tag_symbol, comparison.date_prototype = P_V(date_prototype);
  return comparison.values(a, b);
}
