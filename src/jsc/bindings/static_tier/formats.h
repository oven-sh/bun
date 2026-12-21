// clang-format off
// Shortcuts for the usual texts of dates and numbers, which are all in American English. The rest is left to runtime/host.js and system/intl.js.

INLINE B is_word(V v, std::string_view word) { return is_text(v) && LEN(v) == word.size() && !IS_WIDE(v) && same_bytes(DATA(v), word.data(), word.size()); }
// As "localeFor" of intl.js.
INLINE B is_american(V locales) { return !locales || is_word(locales, "en-US") || is_word(locales, "en"); }
// ICU may be given other data, which need not agree.
PROCESS_VARIABLES
static i8 sign_of_usual_data;
KEPT_VARIABLES
static B has_usual_data(void) { return (sign_of_usual_data = sign_of_usual_data ?: getenv("ICU_DATA") ? -1 : 1) > 0; }

// Dates

// The letters of the form are those of strftime. "n", "e" and "l" are the month, the day and the hour without a zero in front. The year has four digits.
OUTLINE P date_in_form(f64 shown, std::string_view form, i32 offset = 0) {
  u32 fields[DATE_WEEKDAY + 1];
#pragma unroll
  for (u32 n = 0; n <= DATE_WEEKDAY; n++) fields[n] = date_field(shown, n);
  auto [year, month, day, hours, minutes, seconds, _, weekday] = fields;
  char text[64], *at = text;
  auto two = [&](u32 n) { *at++ = '0' + n / 10, *at++ = '0' + n % 10; };
  auto up_to_two = [&](u32 n) { n < 10 ? (void)(*at++ = '0' + n) : two(n); };
  auto name = [&](const char* names, u32 n) { at = std::copy_n(names + 3 * n, 3, at); };
  for (char letter : form) switch (letter) {
    case 'Y': two(year / 100), two(year % 100); break;
    case 'b': name("JanFebMarAprMayJunJulAugSepOctNovDec", month); break;
    case 'n': up_to_two(month + 1); break;
    case 'd': two(day); break;
    case 'e': up_to_two(day); break;
    case 'a': name("SunMonTueWedThuFriSat", weekday); break;
    case 'H': two(hours); break;
    case 'l': up_to_two(hours % 12 ?: 12); break;
    case 'p': *at++ = hours < 12 ? 'A' : 'P', *at++ = 'M'; break;
    case 'M': two(minutes); break;
    case 'S': two(seconds); break;
    case 'Z': name("GMT", 0); break;
    case 'z': *at++ = offset <= -60000 ? '-' : '+', two(abs(offset) / 3600000), two(abs(offset) / 60000 % 60); break;
    default: *at++ = letter;
  }
  return str_latin1(text, at - text);
}
SHORTCUT(utc_text) { NEED(has_short_year(time_of(self))); return P_V(date_in_form(time_of(self), "a, d b Y H:M:S Z")); }
SHORTCUT(day_text) {
  f64 shown = shown_time<true>(self);
  NEED(has_short_year(shown));
  return P_V(date_in_form(shown, "a b d Y"));
}
static P sys_zone_name(f64 time);
template<B has_day> static V text_with_zone(SIX) {
  f64 time = time_of(self), offset = usual_offset(time);
  P zone = has_short_year(time + offset) ? sys_zone_name(time) : 0;
  NEED(zone);
  P start = date_in_form(time + offset, has_day ? "a b d Y H:M:S Zz (" : "H:M:S Zz (", offset);
  return part_concat3(P_V(start), P_V(zone), P_V(str_unit(')')));
}
constexpr auto part_local_text = text_with_zone<true>, part_clock_text = text_with_zone<false>;

// Whether "hostZone" of dates.js has found that ICU and the engine agree on it.
PROCESS_VARIABLES
static B has_named_zone;
KEPT_VARIABLES
static void dyn_names_zone(void) { has_named_zone = true; }
template<B has_day, B has_clock> static V date_in_locale(SIX) {
  f64 time = time_of(self);
  NEED(has_named_zone && is_american(a) && !b && time >= 0 && time < 4e12 && is_in_first_zone() && has_usual_data());
  // The other methods may go by newer rules for the zone.
  time += sys_zone_offset_anywhen(time, false);
  NEED(time >= 0);
  return P_V(date_in_form(time, !has_clock ? "n/e/Y" : has_day ? "n/e/Y, l:M:S p" : "l:M:S p"));
}
constexpr auto part_date_in_locale = date_in_locale<true, true>, part_day_in_locale = date_in_locale<true, false>, part_clock_in_locale = date_in_locale<false, true>;

// Options

// The object or a copy of it, if it has nothing but listed data and inherits nothing unusual. Otherwise 0.
static V plain_options(V o) {
  if (!V_is_ref(o) || !(is_in_order(o, ACCESSOR) || is_in_order(o = unpacked(o), ACCESSOR)) || BODY(o)->proto != object_prototype) return 0;
  if (shape_of(R_P(object_prototype))->count != keys_of_object_prototype || dyn_inherits_keys(V_P(o))) return 0;
  return std::ranges::all_of(std::span(PROPERTIES(SHAPE(BODY(o))), SHAPE(BODY(o))->count), is_listed) ? o : 0;
}

// Numbers

// The options that need no ICU, resolved as in numerals.js.
struct NumberForm {
  i8 least = -1, most = -1;
  B is_money = false, has_dollars = false;
  B take(V key, V value) {
    auto take_count = [&](i8& count) { return count = V_i64(value) & 31, i64_V(count) == value && count <= 20; };
    if (!value) return true;
    if (is_word(key, "minimumFractionDigits")) return take_count(least);
    if (is_word(key, "maximumFractionDigits")) return take_count(most);
    if (is_word(key, "currency")) return has_dollars = is_word(value, "USD");
    return is_word(key, "style") && ((is_money = is_word(value, "currency")) || is_word(value, "decimal"));
  }
  B resolve(V options) {
    if (options && !(options = plain_options(options))) return false;
    for (u32 n = 0; options && n < SHAPE(BODY(options))->count; n++)
      if (!take(PROPERTIES(SHAPE(BODY(options)))[n].key, FIELD(options, n))) return false;
    if (least < 0) least = std::min<u32>(2 * is_money, most);
    if (most < 0) most = std::max<i8>(3 - is_money, least);
    return least <= most && has_dollars >= is_money;
  }
};
// Or null.
static P dyn_number_in_form(V number, i64 packed) {
  f64 x = V_f64(number), size = fabs(x);
  auto form = std::bit_cast<NumberForm>((u32)packed);
  // The text of such a number has no exponent.
  if (!V_is_number(number) || (x && !(size >= 1e-6 && size < 1e21)) || !has_usual_data()) return 0;
  // ICU rounds those digits, and not the exact value. The zero in front is for a carry.
  P shortest = str_number(size);
  std::string_view given(DATA(shortest), LEN(shortest));
  u64 point = std::min(given.find('.'), given.size());
  char digits[64], text[64], *first = digits, *fraction = digits + 1 + point, *end = fraction + form.most, *at = text;
  memset(digits, '0', sizeof digits), given.copy(digits + 1, point), given.copy(fraction, form.most + 1, std::min(point + 1, given.size()));
  for (char* digit = end; *end >= '5' && ++*--digit > '9';) *digit = '0';
  while (end > fraction + form.least && end[-1] == '0') end--;
  if (signbit(x)) *at++ = '-';
  if (form.is_money) *at++ = '$';
  for (first += *first == '0'; first < end;) {
    if (first == fraction) *at++ = '.';
    if (*at++ = *first++; first < fraction && (fraction - first) % 3 == 0) *at++ = ',';
  }
  return at == text + 1 ? str_unit(*text) : str_latin1(text, at - text);
}
// Or -1.
static i64 dyn_number_form(V options) {
  NumberForm form;
  return form.resolve(options) ? std::bit_cast<i32>(form) : -1;
}
SHORTCUT(number_in_locale) {
  i64 form = is_american(a) && !is_prebuilding ? dyn_number_form(b) : -1;
  P text = form < 0 ? 0 : dyn_number_in_form(self, form);
  NEED(text);
  return P_V(text);
}
