// clang-format off
// The rows and the parameters of SQLite, for sqlite.js and node-sqlite.js in runtime/system.

namespace Databases = Natives::Databases;
// As in sqlite.js.
enum { WITH_BIGINTS = 1, AS_BYTES = 2, WITHOUT_HUGE = 4, AS_LIST = 8, ONE_ROW = 16, ONLY_EXACT = 32 };

// Undefined if it is too large for this heap, or ONLY_EXACT for a number.
static V value_of_column(const Databases::Column& c, u64 how) {
  using Type = Databases::Column::Type;
  if (c.type == Type::Null) return 1;
  if (c.type == Type::Blob || UNLIKELY(how & AS_BYTES)) {
    if (c.size >= MAX_LENGTH || !has_room(c.size)) return 0;
    V bytes = new_bytes(U8_TAG, parts.bytes_prototype, c.size);
    return copy_bytes(BYTES_OF(bytes), c.type <= Type::Float ? (P)&c.integer : (P)c.bytes, c.size), bytes;
  }
  if (c.type == Type::Integer) return how & WITH_BIGINTS ? new_bigint(c.integer) : UNLIKELY(fabs((f64)c.integer) >= 0x1p53) && how & ONLY_EXACT ? 0 : i64_V(c.integer);
  if (c.type == Type::Float) return f64_V(purify(c.real));
  return !c.size ? P_V(EMPTY) : str_fits(c.size, WIDE) ? P_V(str_decode(c.bytes, c.size)) : 0;
}
// A name that is its own key is found much faster the next time.
INLINE Key key_at(V names, u64 n) {
  Key key = key_of(ELEMENT(names, n));
  if (!(key & 1) && key != ELEMENT(names, n)) ELEMENT(names, n) = key;
  return key;
}
// The first row shows whether the others can have its shape.
OUTLINE V record_by_names(Databases::Row& row, u64 how, V names, R prototype) {
  u64 count = row.columns.size();
  V o = new_object(REALM->empty_shape, room_for_record(count), with(), prototype);
  for (u64 n = 0; n < count; n++) {
    V x = value_of_column(row.columns[n], how);
    if (!x) return 0;
    put_member(o, (key_at(names, n), ELEMENT(names, n)), x);
  }
  if (Shape* s = SHAPE(BODY(o)); !s->flags && s->count == count && count <= MAX_LATE_KEYS) row.shape = word_for(P_R((P)s));
  return o;
}
// Unless it is a list, it has the prototype of the model. "names" is an array in which this keeps those of the columns.
// If a column is too large, that is undefined WITHOUT_HUGE, and otherwise the row is.
static V make_row(i64 statement, u64 how, V names, V model) {
  Databases::Row* row = Databases::rowOf(statement);
  RELEASE_ASSERT(row);
  u64 count = row->columns.size();
  if (how & AS_LIST) {
    V list = new_list(count);
    for (auto& column : row->columns) if (!part_push(list, value_of_column(column, how)) && !(how & WITHOUT_HUGE)) return 0;
    return list;
  }
  if (!is_record(model)) return 0;
  for (; LEN(names) < count; row->shape = 0) part_push(names, P_V(str_of(Databases::nameOfColumn(statement, LEN(names)))));
  if (!row->shape) return record_by_names(*row, how, names, BODY(model)->proto);
  RELEASE_ASSERT(((Shape*)R_P(address_for(row->shape)))->count == count);
  V o = new_object(address_for(row->shape), count, with_all(0, 0, count), BODY(model)->proto);
  for (u64 n = 0; n < count; n++) if (V x = value_of_column(row->columns[n], how); set_field(o, n, x), !x) return 0;
  return o;
}
static V part_sqlite_values(V statement, V how) { return make_row(V_i64(statement), V_i64(how) | AS_LIST, 0, 0); }
// Returns the next row, or adds all of them to "rows". The result is null at the end and false after a failure.
// It is undefined if the caller has to make the current row itself.
ONLY_COUNTED(sqlite_rows, V f, V id, V flags, V names, V model, V rows) {
  using Databases::Step;
  RELEASE_ASSERT(is_tagged(names, ARRAY_TAG, ARRAY_TAG) && (!rows || is_tagged(rows, ARRAY_TAG, ARRAY_TAG)));
  Callback scope(f);
  for (i64 statement = V_i64(id), how = V_i64(flags);;) {
    Step step = Databases::takeStep(statement);
    if (step <= Step::End) return step == Step::End ? 1 : boolean(false);
    if (step == Step::RowWithOtherNames) LEN(names) = 0;
    // No handler will run, and a write that stayed on its row would keep the database locked.
    if (UNLIKELY(is_stopping())) return Databases::reset(statement), *throwing ? 0 : overflow_counted(0);
    V row = *throwing ? 0 : make_row(statement, how, names, model);
    if (!row) return 0;
    // For INSERT ... RETURNING, the reset is the commit.
    if (!rows) return how & ONE_ROW && !Databases::reset(statement) ? boolean(false) : row;
    part_push(rows, row);
  }
}

// Returns whether SQLite took it. That is undefined for an object other than a static typed array, a BigInt of more than 64 bits, and a text that is too long.
static V bind_value(i64 statement, int index, V x) {
  Databases::Parameter value;
  if (V_is_number(x)) {
    // This leaves out -0, which would lose its sign.
    if (i64 n = V_i64(x); i64_V(n) == x && fabs(V_f64(x)) < 0x1p53) value.emplace<int64_t>(n);
    else value.emplace<double>(V_f64(x));
  } else if (is_text(x)) value = view_of(V_P(x));
  else if (x == boolean(false) || x == boolean(true)) value.emplace<int64_t>(x == boolean(true));
  else if (is_tagged(x, I8_TAG, BUFFER_TAG)) value.emplace<std::span<const u8>>(bytes_in(x));
  else if (is_tagged(x, BIGINT_TAG, ZERO_TAG)) {
    P words = R_P(UNTYPED(R, x + 4));
    if (WORD_COUNT(words) > 1) return 0;
    value.emplace<int64_t>(big_word(words, 0));
  } else if (x > 1) return 0;
  auto is_taken = Databases::setParameter(statement, index, value);
  if (UNLIKELY(!is_taken)) return keep(x), 0;
  // SQLite keeps a copy for as long as the statement lasts.
  if ((is_text(x) || is_tagged(x, I8_TAG, BUFFER_TAG)) && UNLIKELY(LEN(x) > 4096)) part_count_native(i64_V(LEN(x)));
  return keep(x), boolean(*is_taken);
}
static V part_sqlite_bind(V statement, V index, V x) { return bind_value(V_i64(statement), V_i64(index), x); }
// The usual cases of "bind" in sqlite.js, which run no code and throw nothing. After false, that starts afresh.
// If there are "names", they have two for each parameter, in the order in which they are tried. An object with "prototype" is as good as a plain one.
static V part_sqlite_bind_all(V id, V given, V names, V is_strict, V prototype) {
  if (!is_plain_list(given)) return boolean(false);
  if (!LEN(given)) return boolean(true);
  i64 statement = V_i64(id);
  V first = ELEMENT(given, 0), values = is_plain_list(first) ? first : given;
  if (is_record(first) && (BODY(first)->proto == object_prototype || BODY(first)->proto == prototype) && is_plain_list(names)) {
    u64 count = Databases::clearParameters(statement);
    RELEASE_ASSERT(LEN(names) == 2 * count);
    for (u64 n = 0; n < count; n++) {
      i64 at = plain_position(SHAPE(BODY(first)), key_at(names, 2 * n), false, n);
      if (at == ABSENT) at = plain_position(SHAPE(BODY(first)), key_at(names, 2 * n + 1), false, n);
      if (at == ABSENT ? is_true(is_strict) : at < 0 || bind_value(statement, n + 1, FIELD(first, at)) != boolean(true)) return boolean(false);
    }
    return boolean(true);
  }
  if (Databases::clearParameters(statement) != LEN(values)) return boolean(false);
  for (u64 n = 0; n < LEN(values); n++) if (bind_value(statement, n + 1, ELEMENT(values, n)) != boolean(true)) return boolean(false);
  return boolean(true);
}
