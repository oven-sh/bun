// clang-format off
// Shortcuts, as in builtins.h, for BigInts and for the numbers in bytes.

// BigInts

INLINE P words_in(V bigint) { return R_P(UNTYPED(R, bigint + 4)); }
INLINE V bigint_of(P words) {
  B is_zero = LEN(words) == 8 && !big_word(words, 0);
  P box = new_cell(8, true);
  return HEADER(box) = (is_zero ? ZERO_TAG : BIGINT_TAG), UNTYPED(R, box + 4) = P_R(words), P_V(box);
}
static V new_bigint(i128 x) { return bigint_of(big_small(x)); }
// A longer one may need much of the stack, which the prelude checks.
constexpr u64 MAX_SHORT_WORDS = 64;
// A unary operator has 1 or -1 as its second operand.
template<u32 op> OUTLINE V operate_bigints(V a, V b) {
  if (op == TO_NUMERIC) return a;
  if (op >= LT && op <= GE) {
    auto is_exact = [](V v) { return V_is_number(v) || (is_bigint(v) && LEN(words_in(v)) == 8 && big_word(words_in(v), 0) + SAFE <= 2 * SAFE); };
    auto number = [](V v) { return V_is_number(v) ? V_f64(v) : (i64)big_word(words_in(v), 0); };
    if (is_bigint(a) && is_bigint(b)) return on_numbers<op>(big_compare(words_in(a), words_in(b)), 0);
    if (is_exact(a) && is_exact(b)) return on_numbers<op>(number(a), number(b));
  } else if (constexpr char code = "+-*/% &|^<>     +-*^  "[op]; code != ' ' && (op >= INCREMENT || is_bigint(b))) {
    P y = op >= INCREMENT ? big_small(V_i64(b)) : words_in(b), x = words_in(a);
    P words = LEN(x) + LEN(y) <= 8 * MAX_SHORT_WORDS ? big_operate_in_line(code, x, y) : 0;
    if (keep(P_V(y)); LIKELY(words)) return bigint_of(words);
  }
  TAIL counted<operate_counted<op>>(a, b);
}
SHORTCUT(to_bigint) {
  NEED(state.call == 1);
  if (is_bigint(a)) return a;
  P words = is_text(a) && LEN(a) <= MAX_SHORT_DIGITS ? big_parse_short(V_P(a)) : V_f64(a) - trunc(V_f64(a)) == 0 ? big_of_number(V_f64(a)) : 0;
  NEED(words);
  return bigint_of(words);
}
template<B is_signed> static V truncate_bigint(SIX) {
  NEED(V_f64(a) >= 0 && V_f64(a) <= 64 * MAX_WORDS && is_bigint(b));
  P words = big_truncate(words_in(b), V_i64(a), is_signed);
  return keep(b), bigint_of(words);
}
constexpr auto part_as_signed = truncate_bigint<true>, part_as_unsigned = truncate_bigint<false>;

// Numbers in bytes. src/parts/binary.ts has most of these in line.

template<typename T> constexpr B is_long = std::is_integral_v<T> && sizeof(T) == 8;
template<typename T> INLINE B is_storable(V v) { return is_long<T> ? is_bigint(v) : V_is_number(v); }
template<typename T> INLINE V number_at(P view, u64 at, B big) {
  if (std::is_floating_point_v<T>) return f64_V(bytes_get_float(view, at, sizeof(T), big));
  T x = bytes_get(view, at, sizeof(T), big);
  return is_long<T> ? new_bigint(x) : f64_V(x);
}
template<typename T> INLINE void put_number(P view, u64 at, B big, V v) {
  if (std::is_floating_point_v<T>) return bytes_set_float(view, at, sizeof(T), big, V_f64(v));
  bytes_set(view, at, sizeof(T), big, is_long<T> ? big_word(words_in(v), 0) : to_int32(V_f64(v)));
}
template<typename T, B stores> static V access_data(SIX) {
  NEED(has_shape(self, shapes.data_view) && is_tagged(FIELD(self, 0), U8_TAG, U8_TAG) && (!stores || is_storable<T>(b)));
  P view = V_P(FIELD(self, 0));
  NEED(V_f64(a) >= 0 && V_f64(a) + sizeof(T) <= LEN(view) && (stores ? c : b) < 16);
  B big = (stores ? c : b) != boolean(true);
  return stores ? put_number<T>(view, V_i64(a), big, b), 0 : number_at<T>(view, V_i64(a), big);
}
// A Buffer refuses what a DataView would wrap.
template<typename T> INLINE B is_in_range(V v) {
  using Limits = std::numeric_limits<T>;
  if (is_long<T>) return LEN(words_in(v)) <= 16 && big_low(words_in(v)) >= Limits::min() && big_low(words_in(v)) <= Limits::max();
  return std::is_floating_point_v<T> || (V_f64(v) >= (f64)Limits::min() && V_f64(v) <= (f64)Limits::max());
}
template<typename T, B big, B stores> static V access_buffer(SIX) {
  V position = (stores ? b : a) ?: f64_V(0);
  u32 at = V_i64(position);
  NEED(is_tagged(self, BUFFER_TAG, BUFFER_TAG) && i64_V(at) == position && at + sizeof(T) <= LEN(self));
  if (!stores) return number_at<T>(V_P(self), at, big);
  NEED(is_storable<T>(a) && is_in_range<T>(a));
  return put_number<T>(V_P(self), at, big, a), i64_V(at + sizeof(T));
}
#define X(T) [[maybe_unused]] constexpr auto part_get_##T = access_data<T, false>, part_set_##T = access_data<T, true>, \
  part_read_##T = access_buffer<T, false, false>, part_write_##T = access_buffer<T, false, true>, \
  part_read_big_##T = access_buffer<T, true, false>, part_write_big_##T = access_buffer<T, true, true>;
X(i8) X(u8) X(i16) X(u16) X(i32) X(u32) X(i64) X(u64) X(f32) X(f64)
#undef X
