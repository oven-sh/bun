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
  if (c.size == 1 && isASCII(*c.bytes)) return P_V(str_unit(*c.bytes));
  return !c.size ? P_V(EMPTY) : str_fits(c.size, WIDE) ? P_V(str_decode(c.bytes, c.size)) : 0;
}
// A name that is its own key is found much faster the next time.
INLINE Key key_at(V names, u64 n) {
  Key key = key_of(ELEMENT(names, n));
  if (!(key & 1) && key != ELEMENT(names, n)) ELEMENT(names, n) = key;
  return key;
}
// The values get a cell of their own if that saves much of the rounding. So do many, whose room would be lost if the row got another key.
INLINE V blank_row(R shape, u64 count, R prototype) {
  if (count < 8 && 10 * (usable_size(20) + usable_size(8 * count + !count)) > 9 * usable_size(20 + 8 * count)) return new_object(shape, count, with_all(0, 0, count), prototype);
  u64 room = usable_size(8 * count) / 8;
  P slots = alloc(8 * room, OF_VALUES);
  with_all(0, 0, count)(slots);
  // It is the newer one, so this needs no barrier.
  V o = new_object(shape, 0, with(), prototype);
  return BODY(o)->slots = P_R(slots), BODY(o)->room = room << 1 | 1, o;
}
// Rows are many, so they share a shape even with more than MAX_LATE_KEYS. They earn all of its steps at once.
RARE B earns_row_shape(V o) {
  std::span all(PROPERTIES(SHAPE(BODY(o))), SHAPE(BODY(o))->count);
  Shape* s = (Shape*)R_P(REALM->empty_shape);
  u32 hash = 0;
  for (auto [key, _] : all) {
    if (key & 1 || LEN(R_P(key)) > MAX_LASTING_LENGTH) return false;
    hash = std::rotl(hash, 9) ^ entry_hash(key);
  }
  if (!earns_shape(s, all[0].key, hash)) return false;
  grants_steps = true;
  for (auto [key, _] : all) {
    if (key_on_heap(key) && !lasting_key(key)) add_lasting_key(R_P(key));
    if (!(s = transition(s, key, 0))) break;
  }
  return grants_steps = false, keep(o), s;
}
// Whether the rows after this one can have its shape. If not, they have the same list.
static B shares_shape(V o, u64 count) {
  Shape* s = SHAPE(BODY(o));
  if (LIKELY(s->flags != UNIQUE)) return !s->flags && s->count == count;
  P holder = s->count > MAX_UNINDEXED_KEYS && s->count <= MAX_SHARED_KEYS && earns_row_shape(o) ? 0 : share_list(BODY(o));
  return held_lists.latest = P_R(holder), false;
}
// A blank row with the list of the latest one that has shared its list, if that has the same names. Otherwise undefined.
OUTLINE V row_like_latest(V names, u64 count, R prototype) {
  P holder = R_P(held_lists.latest);
  Shape* s = shape_of(holder);
  u32 at = 0;
  for (u64 n = 0; n < count; n++) {
    if (!ELEMENT(names, n)) continue;
    if (at == s->count) return 0;
    if (Key key = PROPERTIES(s)[at++].key; key & 1 || key != ELEMENT(names, n)) {
      if (!same_key(key, key_at(names, n))) return 0;
      if (!(key & 1)) ELEMENT(names, n) = key;
    }
  }
  if (at < s->count) return 0;
  if (at <= MAX_SHARED_KEYS && earns_row_shape(P_V(holder))) return held_lists.latest = 0, 0;
  P o = blank_dictionary(prototype, at);
  return take_list(shape_of(o), shape_of(holder)), P_V(o);
}
// The first row shows whether the others can have its shape.
OUTLINE V record_by_names(Databases::Row& row, u64 how, V names, R prototype) {
  u64 count = row.columns.size();
  V o = blank_row(REALM->empty_shape, count, prototype);
  for (u64 n = 0; n < count; n++) {
    V x = value_of_column(row.columns[n], how);
    if (!x) return 0;
    put_member(o, (key_at(names, n), ELEMENT(names, n)), x);
  }
  if (shares_shape(o, count)) row.shape = word_for(P_R((P)SHAPE(BODY(o))));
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
  RELEASE_ASSERT(!row->shape || ((Shape*)R_P(address_for(row->shape)))->count == count);
  V o = row->shape ? blank_row(address_for(row->shape), count, BODY(model)->proto) : held_lists.latest ? row_like_latest(names, count, BODY(model)->proto) : 0;
  if (!o) return record_by_names(*row, how, names, BODY(model)->proto);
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

// The rows of Postgres and MySQL, for sql-connections.js. As toJS in SQLClient.cpp, except for what JavaScript makes better:
// "unfinished" gets the holder, the key and the tag of each date, JSON text, Buffer and typed array, which is a number, a string or bytes so far.
struct SQLRows {
  using Cell = Bun::DataCell;
  using Tag = Bun::DataCellTag;
  V names, unfinished, rows;
  // That of the first row, if the others can have it.
  R shape = 0;

  static V bytes_of(const void* from, u64 size) {
    if (size >= MAX_LENGTH || !has_room_for_bytes(size)) return 0;
    V bytes = new_bytes(BUFFER_TAG, parts.buffer_prototype, size);
    return copy_bytes(BYTES_OF(bytes), (P)from, size), bytes;
  }
  // Nothing reads a cell twice.
  static V text_of(StringImpl& text) {
    if (text.length() == 1) return P_V(str_unit(text[0]));
    StringView view(text);
    if (!str_fits(text.length(), !text.is8Bit())) return 0;
    if (LIKELY(text.length() <= HUGE_TEXT) || !text.hasOneRef()) return P_V(str_of(view));
    P s = str_new(text.length(), !text.is8Bit());
    return hand_over(DATA(s), (P)view.rawCharacters(), view.sizeInBytes()), P_V(s);
  }
  // Undefined if it is too large for this heap.
  V value_of(const Cell& cell) {
    auto& x = cell.value;
    switch (cell.tag) {
    case Tag::Null: return 1;
    case Tag::Json: if (!x.json) return 1; [[fallthrough]];
    case Tag::String: return x.string && x.string->length() ? text_of(*x.string) : P_V(EMPTY);
    case Tag::Double: case Tag::Date: return f64_V(purify(x.number));
    case Tag::Integer: return i64_V(x.integer);
    case Tag::UnsignedInteger: return i64_V(x.unsigned_integer);
    case Tag::Bigint: return new_bigint(x.bigint);
    case Tag::UnsignedBigint: return new_bigint(x.unsigned_bigint);
    case Tag::Boolean: return boolean(x.boolean);
    case Tag::Bytea: return bytes_of(x.bytea.bytes, x.bytea.length);
    case Tag::Raw: return bytes_of(x.raw.ptr, x.raw.length);
    case Tag::Int32Array: case Tag::Float32Array: return bytes_of(x.raw.ptr, x.raw.length * 8);
    case Tag::Array: return list_of({ x.array.cells, x.array.length });
    case Tag::Numbers: break;
    }
    if (!has_room(x.numbers.length * sizeof(V))) return 0;
    V list = new_list(x.numbers.length);
    for (auto number : std::span { x.numbers.values, x.numbers.length }) part_push(list, number.isNumber() ? f64_V(purify(number.asNumber())) : 1);
    return list;
  }
  void note(V holder, V key, const Cell& cell) {
    if (Tag tag = cell.tag; tag == Tag::Date || tag >= Tag::Int32Array || (tag == Tag::Json && cell.value.json))
      part_push(unfinished, holder), part_push(unfinished, key), part_push(unfinished, i64_V((int)tag));
  }
  V list_of(std::span<const Cell> cells) {
    if (!has_room(cells.size() * sizeof(V))) return 0;
    V list = new_list(cells.size());
    for (auto& cell : cells)
      if (note(list, i64_V(LEN(list)), cell); !part_push(list, value_of(cell))) return 0;
    return list;
  }
  // A column has no name if a later one has taken it.
  V record_of(std::span<const Cell> cells) {
    RELEASE_ASSERT(cells.size() == LEN(names));
    u64 count = shape ? ((Shape*)R_P(shape))->count : cells.size(), at = 0;
    V o = shape ? blank_row(shape, count, object_prototype) : held_lists.latest ? row_like_latest(names, count, object_prototype) : 0;
    B has_keys = o;
    if (!o) o = blank_row(REALM->empty_shape, count, object_prototype);
    for (u64 n = 0; n < cells.size(); n++) {
      if (!ELEMENT(names, n)) continue;
      V x = value_of(cells[n]);
      if (!x) return 0;
      if (has_keys) set_field(o, at, x);
      else put_member(o, (key_at(names, n), ELEMENT(names, n)), x);
      note(o, ELEMENT(names, n), cells[n]), at++;
    }
    if (!has_keys && shares_shape(o, at)) shape = P_R((P)SHAPE(BODY(o)));
    return o;
  }
  static bool add(void* context, const Cell* cells, size_t count) {
    auto& self = *(SQLRows*)context;
    V row = self.names ? self.record_of({ cells, count }) : self.list_of({ cells, count });
    return row ? part_push(self.rows, row) : (self.rows = 0);
  }
};
// Those that come next in the input: lists, or objects if there are "names". Undefined if one is too large.
static V part_sql_rows(V session, V flags, V names, V unfinished) {
  RELEASE_ASSERT(is_tagged(unfinished, ARRAY_TAG, ARRAY_TAG) && (!names || is_tagged(names, ARRAY_TAG, ARRAY_TAG)));
  for (u64 n = 0; names && n < LEN(names); n++) RELEASE_ASSERT(!ELEMENT(names, n) || is_text(ELEMENT(names, n)));
  SQLRows made { names, unfinished, new_list(0) };
  Natives::Network::readRows(V_i64(session), { &made, SQLRows::add, !!(V_i64(flags) & AS_BYTES), !!(V_i64(flags) & WITH_BIGINTS) });
  return made.rows;
}
