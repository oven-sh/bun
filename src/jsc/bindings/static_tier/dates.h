// clang-format off
// Shortcuts for dates. They leave an invalid date, a change of the offset and any other zone than the first to runtime/host.js.

// In the order of date_field.
enum DateField { DATE_YEAR, DATE_MONTH, DATE_DAY, DATE_HOURS, DATE_MINUTES, DATE_SECONDS, DATE_MILLISECONDS, DATE_WEEKDAY };

// A local time is a little beyond its universal time, so this stops short of the ends.
INLINE B is_usual_time(f64 time) { return fabs(time) < 8.6e15; }
// As `syncTime` of open/host.js. Only the engine changes a copy, and only a collection puts another date in the place of one.
OUTLINE __attribute__((preserve_most)) void sync_date(V v, B has_changed) {
  NO_ROOT u64 latest, synced_at;
  if (u64 now = BRIDGE.turns + collections; (std::exchange(latest, ~v) ^ ~v) | (std::exchange(synced_at, now) ^ now) | has_changed)
    if (V id = dyn_table(TABLE_GET, 0, BRIDGE.exposed_ids, v, 0)) set_field(v, 0, f64_V(host_sync_time(V_i64(id), V_f64(FIELD(v, 0)), has_changed)));
}
// One that a script may have a copy of has another shape.
INLINE B is_current_date(V v) {
  return LIKELY(has_shape(v, shapes.date)) || (begins_like(v, shapes.date) && (!shares_dates || (BRIDGE.exposed_ids && (sync_date(v, false), true))));
}
// NaN for anything but a date.
INLINE f64 time_of(V v) { return is_current_date(v) ? V_f64(FIELD(v, 0)) : NAN; }
INLINE V set_time(V date, f64 time) {
  if (set_field(date, 0, f64_V(time)); UNLIKELY(shares_dates) && !has_shape(date, shapes.date)) sync_date(date, true);
  return f64_V(time);
}

// Local time

// The engine only hears of that once it has started.
static B has_set_zone;
static void dyn_sets_zone(void) { has_set_zone = true; }
static f64 sys_zone_offset_anywhen(f64 time, B is_local);
INLINE B is_in_first_zone(void) { return !has_set_zone && !is_prebuilding && !(the_bridge && host_has_other_zone()); }
// As zoneOffset of host.js: in milliseconds, or NaN.
OUTLINE f64 usual_offset(f64 time) {
  if (!is_usual_time(time) || !is_in_first_zone()) return NAN;
  f64 offset = sys_zone_offset(time);
  return offset == offset ? offset : sys_zone_offset_anywhen(time, false);
}
// Near a change of the offset, a local time may come twice or never.
INLINE f64 from_local(f64 time) {
  f64 offset = usual_offset(time - 864e5);
  return offset == usual_offset(time + 864e5) ? time - offset : NAN;
}
template<B is_local> INLINE f64 shown_time(V date) {
  f64 time = time_of(date);
  return is_local ? time + usual_offset(time) : time;
}

// Fields

struct DateFields {
  i64 values[DATE_WEEKDAY] = { 0, 0, 1 };
  // No sum of fields of this size is rounded.
  B take(u32 field, V v) { return fabs(V_f64(v)) < 1e7 && (values[field] = V_f64(v), true); }
  // As timeAt of host.js.
  f64 time(B is_local) const {
    auto [year, month, day, hours, minutes, seconds, milliseconds] = values;
    u64 months = (year + 4000000) * 12 + month - 2;
    if (months - 1 >= 99999999) return NAN;
    u32 years = (u32)months / 12;
    i64 days = 365l * years + years / 4 - years / 100 + years / 400 + (153 * ((u32)months % 12) + 2) / 5 - 1461689469 + day;
    if (llabs(days) > 100000000) return NAN;
    f64 time = days * 86400000 + ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds;
    return is_local ? from_local(time) : time;
  }
};
OUTLINE f64 time_of_arguments(B is_local, V a, V b, V c, V d) {
  DateFields fields;
  V args[] = { a, b, c, d };
  u32 count = argument_count();
  if (count < 2 || count > std::size(fields.values)) return NAN;
#pragma nounroll
  for (u32 n = 0; n < count; n++) if (!fields.take(n, UNTYPED(V, (count > 4 ? state.arguments : args) + n))) return NAN;
  // A smaller year may stand for one after 1900.
  return fields.values[DATE_YEAR] >= 100 ? fields.time(is_local) : NAN;
}
// "field" is that of the first argument. No setter goes on from the day to the hours.
OUTLINE f64 changed_time(f64 shown, u32 field, B is_local, V a, V b, V c, V d) {
  if (!is_usual_time(shown) || state.call - 1 >= (field < DATE_HOURS ? DATE_HOURS : DATE_WEEKDAY) - field) return NAN;
  DateFields fields;
  V args[] = { a, b, c, d };
#pragma unroll
  for (u32 n = 0; n < std::size(fields.values); n++) fields.values[n] = date_field(shown, n);
#pragma nounroll
  for (u32 n = 0; n < state.call; n++) if (!fields.take(field + n, args[n])) return NAN;
  return fields.time(is_local);
}
// Where a second local field is read, the others mostly follow.
PROCESS_VARIABLES
static struct { V time, read_once; f64 shown; i32 fields[DATE_WEEKDAY + 1]; } latest_date;
KEPT_VARIABLES
OUTLINE V note_date_fields(DateField wanted) {
#pragma unroll
  for (u32 n = 0; n <= DATE_WEEKDAY; n++) latest_date.fields[n] = date_field(latest_date.shown, n);
  return latest_date.time = latest_date.read_once, i64_V(latest_date.fields[wanted]);
}
template<DateField field> OUTLINE V get_first_field(SIX) {
  NEED(is_current_date(self));
  V time = FIELD(self, 0);
  if (time == latest_date.read_once && is_in_first_zone()) return time == latest_date.time ? i64_V(latest_date.fields[field]) : note_date_fields(field);
  f64 shown = shown_time<true>(self);
  NEED(is_usual_time(shown));
  return latest_date.read_once = time, i64_V(date_field(latest_date.shown = shown, field));
}
template<DateField field, B is_local> static V get_date_field(SIX) {
  if constexpr (is_local) {
    if (!begins_like(self, shapes.date) || FIELD(self, 0) != latest_date.time || has_set_zone || the_bridge) TAIL get_first_field<field>(f, self, a, b, c, d);
    return i64_V(latest_date.fields[field]);
  }
  NEED(is_usual_time(time_of(self)));
  return i64_V(date_field(time_of(self), field));
}
template<DateField field, B is_local> static V set_date_field(SIX) {
  f64 time = changed_time(shown_time<is_local>(self), field, is_local, a, b, c, d);
  NEED(is_usual_time(time));
  return set_time(self, time);
}
#define X(name, field) constexpr auto part_get_##name = get_date_field<field, true>, part_get_utc_##name = get_date_field<field, false>, \
  part_set_##name = set_date_field<field, true>, part_set_utc_##name = set_date_field<field, false>;
X(year, DATE_YEAR) X(month, DATE_MONTH) X(day, DATE_DAY) X(hours, DATE_HOURS) X(minutes, DATE_MINUTES) X(seconds, DATE_SECONDS) X(milliseconds, DATE_MILLISECONDS)
#undef X
constexpr auto part_get_weekday = get_date_field<DATE_WEEKDAY, true>, part_get_utc_weekday = get_date_field<DATE_WEEKDAY, false>;
SHORTCUT(get_time) { NEED(is_usual_time(time_of(self))); return FIELD(self, 0); }
SHORTCUT(set_time) { NEED(is_usual_time(time_of(self)) && is_usual_time(V_f64(a))); return set_time(self, V_i64(a)); }
SHORTCUT(get_zone_offset) {
  f64 offset = usual_offset(time_of(self));
  NEED(offset == offset);
  return i64_V(-f64_i64(offset) / 60000);
}

// New dates

// Where NaN leaves it to the prelude, this is known to be no date.
constexpr f64 INVALID_TIME = INFINITY;
INLINE B is_settled_time(f64 time) { return is_usual_time(time) || time == INVALID_TIME; }
INLINE V clipped_time(f64 time) { return time == INVALID_TIME ? f64_V(NAN) : i64_V(f64_i64(time)); }
OUTLINE f64 time_of_text(V s) {
  if (IS_WIDE(s) || LEN(s) > 64 || !is_ascii(CHARS(s), LEN(s))) return NAN;
  B is_local;
  f64 time = parsed_date(V_P(s), is_local);
  return keep(s), time != time ? INVALID_TIME : is_local ? from_local(time) : time;
}
SHORTCUT(date_new) {
  NEED(new_target() == f && !is_prebuilding);
  f64 time = argument_count() != 1 ? time_of_arguments(true, a, b, c, d) : V_is_number(a) ? V_f64(a) : is_text(a) ? time_of_text(a) : time_of(a);
  NEED(is_settled_time(time));
  return new_object(shapes.date, 1, with(clipped_time(time)), parts.date_prototype);
}
SHORTCUT(date_utc) {
  f64 time = time_of_arguments(false, a, b, c, d);
  NEED(is_usual_time(time));
  return f64_V(time);
}
SHORTCUT(parse_date) {
  f64 time = is_text(a) ? time_of_text(a) : NAN;
  NEED(is_settled_time(time));
  return clipped_time(time);
}

// Conversions

// The time of a date whose conversion to a number runs no code of the program, or else the same value.
OUTLINE V time_or_same(V v) {
  B is_plain = is_usual_time(time_of(v)) && look(v, parts.to_primitive_symbol) == parts.date_to_primitive && look(v, parts.value_of_key) == parts.date_value_of;
  return is_plain ? +FIELD(v, 0) : v;
}
INLINE B has_short_year(f64 time) { return time >= 0 && time < 25e13; }
INLINE B has_unsigned_year(f64 time) { return time > -62e12 && time < 25e13; }
SHORTCUT(iso_text) { NEED(has_unsigned_year(time_of(self))); return P_V(date_text(V_f64(FIELD(self, 0)))); }
INLINE B has_plain_iso_text(V v) { return has_unsigned_year(time_of(v)) && time_or_same(v) != v && look(v, parts.iso_text_key) == parts.iso_text; }
INLINE B has_plain_json(V date) { return look(date, parts.to_json_key) == parts.date_json && has_plain_iso_text(date); }
SHORTCUT(date_json) {
  NEED(has_plain_iso_text(self));
  return P_V(date_text(V_f64(FIELD(self, 0))));
}
