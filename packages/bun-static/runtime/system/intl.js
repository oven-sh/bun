// The usual forms of Intl, through ICU as in JavaScriptCore. Each function here returns undefined for what is left to the engine.
// See also numerals.js, plurals.js, collation.js and names.js.

function canonicalLocale(tag) {
  const found = tag === "en" || tag === "en-US" ? tag : $sys.icuCanonicalLocale(tag);
  if (!found) throw new RangeError(`invalid language tag: ${tag}`);
  return found;
}
/** A language, with at most a script and a region. */
const PLAIN_TAG = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i;
/** Undefined unless all are strings without extensions. */
function tagsIn(given = []) {
  const isList = $isObject(given) && $prelude.kindToPrint(given) === "Array";
  const tags = isList ? Array.from({ length: given.length }, (_, n) => $prelude.ownValue(given, `${n}`)) : [given];
  const texts = tags.map(tag => localeStates?.get(tag)?.locale ?? tag);
  return texts.every(tag => typeof tag === "string" && !hasExtension(tag)) ? texts : undefined;
}
/** A pattern would change RegExp.$1 for the program. */
function hasExtension(tag) {
  for (let at = 0; (at = tag.indexOf("-", at) + 1);) if (tag[at + 1] === "-") return true;
  return tag.length > 7 && tag.toLowerCase().includes("-posix");
}
const matches = new Map();
/** The longest start of the tag that ICU has data for, or "". */
function matchOf(tag, isForCollation) {
  const key = isForCollation ? `${tag} ` : `${tag}.`;
  if (matches.has(key)) return matches.get(key);
  const parts = canonicalLocale(tag).split("-");
  const isKnown = start => (isForCollation ? $sys.intlHasCollation(start) : $sys.icuHasLocale(start));
  while (parts.length && !isKnown(parts.join("-"))) parts.pop();
  if (matches.size > 64) matches.clear();
  return matches.set(key, parts.join("-")).get(key);
}
const isEnglish = tag => tag === "en" || tag === "en-US";
function localeFor(given, isForCollation) {
  if (given === undefined || isEnglish(given)) return given ?? $prelude.usualLocale();
  const found = tagsIn(given)?.map(tag => (isEnglish(tag) ? tag : matchOf(tag, isForCollation)));
  return found && (found.find(Boolean) ?? $prelude.usualLocale());
}
function supportedLocales(given, options) {
  const tags = tagsIn(given)?.map(canonicalLocale);
  return tags && optionsFrom(options, {}) && [...new Set(tags)].filter(tag => isEnglish(tag) || matchOf(tag));
}
const numberingSystemOf = locale => (isEnglish(locale) ? "latn" : $sys.intlNumberingSystem(locale));

const ALL_OPTIONS = $data.intlOptions;
/** JavaScriptCore checks these, and they make no difference. */
const MATCHERS = { localeMatcher: ["lookup", "best fit"], formatMatcher: ["basic", "best fit"] };
/** A copy of those that are set, if the table has a list or a test that takes each that means something to Intl. */
function optionsFrom(given, table) {
  const options = { __proto__: null };
  if ($prelude.isPolluted() && ALL_OPTIONS.some(key => key in Object.prototype)) return;
  if (given === undefined) return options;
  if (!$isObject(given) || $prelude.kindToPrint(given) !== "Object") return;
  const above = Object.getPrototypeOf(given);
  if (above && above !== Object.prototype) return;
  for (const key of Object.getOwnPropertyNames(given)) {
    if (!Object.hasOwn(table, key) && !ALL_OPTIONS.includes(key)) continue;
    const { value, get } = Object.getOwnPropertyDescriptor(given, key);
    if (get) return;
    if (value === undefined) continue;
    const allowed = table[key] ?? MATCHERS[key] ?? [];
    if (!(Array.isArray(allowed) ? allowed.includes(value) : allowed(value))) return;
    options[key] = value;
  }
  return options;
}
/** Without the members that are objects. */
function flatCopyOf(x) {
  if (!$isObject(x)) return x;
  const copy = Array.isArray(x) ? [] : {};
  for (const key of Object.keys(x)) {
    const value = $prelude.ownValue(x, key);
    if (!$isObject(value)) copy[key] = value;
  }
  return copy;
}
const isCopyOf = (copy, x) => copy === x || ($isObject(x) && $prelude.compareData(copy, x) > 0);
const MAX_RECENT = 16;
/** Keeps what the function has returned lately, since toLocaleString() is called with the same options again and again. */
function withRecent(prepare) {
  const recent = [];
  let [count, misses] = [0, 0];
  return (locales, given, kind) => {
    // While the arguments are always new, it seldom looks.
    if (++misses > 4 * MAX_RECENT && misses % MAX_RECENT) return prepare(locales, given, kind);
    for (let n = 0; n < recent.length; n++) {
      const known = recent[n];
      if (known.kind === kind && isCopyOf(known.locales, locales) && isCopyOf(known.given, given))
        return ((misses = 0), known.state);
    }
    const state = prepare(locales, given, kind);
    if (!state || ($prelude.isPolluted() && ($isObject(locales) || $isObject(given)))) return state;
    const known = { locales: flatCopyOf(locales), given: flatCopyOf(given), kind, state };
    if (isCopyOf(known.locales, locales) && isCopyOf(known.given, given)) recent[count++ % MAX_RECENT] = known;
    return state;
  };
}

let localeStates;
/** Where an object keeps its format, if an old-style subclass has called the constructor on it. */
const LEGACY = Symbol("IntlLegacyConstructedSymbol");
const { isPrototypeOf } = Object.prototype;
/** "members" get the state that "prepare" made, and return null for undefined. The other members are those of an object of the engine,
 * as are all if it made none. */
function intlClass(name, prepare, members) {
  const [key, states] = [`Intl.${name}`, new WeakMap()];
  if (name === "Locale") localeStates = states;
  const isFormat = name === "DateTimeFormat" || name === "NumberFormat";
  const { [name]: C } = {
    [name]: function (...args) {
      if (!new.target) return isFormat ? inHeir(this, new C(...args)) : $leaveToEngine(key);
      const [locales, options] = args;
      const state = prepare(locales, options);
      const real = state ? undefined : Reflect.construct($inEngine(key), args);
      states.set(this, real ? { __proto__: null, real } : { ...state });
      $prelude.crossesAs(this, () => real ?? makeReal(state));
    },
  };
  const isHeir = o => isPrototypeOf.call(C.prototype, o);
  const inHeir = (o, value) => (isHeir(o) ? Object.defineProperty(o, LEGACY, { __proto__: null, value }) : value);
  const makeReal = state =>
    new ($inEngine(key))(
      Object.hasOwn(state, "tag") ? state.tag : state.locale,
      state.zone ? { timeZone: state.zone, ...state.options } : state.options,
    );
  let enginePrototype;
  function inEngine(o, member, isGetter, args) {
    const state = states.get(o);
    const real = state ? (state.real ??= makeReal(state)) : o;
    // JavaScriptCore keeps the calendar that it has looked up for these, and formats ranges with it.
    if (state?.wasResolved) (real.resolvedOptions(), (state.wasResolved = false));
    const value = Reflect.get((enginePrototype ??= $inEngine(`${key}.prototype`)), member, real);
    return isGetter ? value : Reflect.apply(value, real, args);
  }
  for (const [member, isGetter, length] of $data.intlMembers[name]) {
    const ours = Object.hasOwn(members, member) && members[member];
    const acceptsHeir = isFormat && (member === "format" || member === "resolvedOptions");
    const { [member]: f } = {
      [member](...args) {
        const o = acceptsHeir && !states.has(this) && isHeir(this) ? (this[LEGACY] ?? this) : this;
        const state = states.get(o);
        if (state && isGetter && member === "format")
          return (state.format ??= state.locale
            ? x => ours(state, x) ?? inEngine(o, member, false, [x])
            : inEngine(o, member, true, args));
        const [a, b] = args;
        const found = ours && state?.locale ? ours(state, a, b) : undefined;
        return found === undefined ? inEngine(o, member, isGetter, args) : (found ?? undefined);
      },
    };
    Object.defineProperty(member === "constructor" ? C : f, "length", { value: length });
    if (isGetter) Object.defineProperty(f, "name", { value: `get ${member}` });
    if (member !== "constructor")
      Object.defineProperty(
        C.prototype,
        member,
        isGetter ? { get: f, configurable: true } : { value: f, writable: true, configurable: true },
      );
  }
  Object.defineProperty(C.prototype, Symbol.toStringTag, { value: key, configurable: true });
  Object.defineProperty(C, "prototype", { writable: false });
  const supportedLocalesOf = (locales, options = undefined) =>
    supportedLocales(locales, options) ?? $leaveToEngine(`${key}.supportedLocalesOf`, locales, options);
  if (name !== "Locale")
    Object.defineProperty(C, "supportedLocalesOf", { value: supportedLocalesOf, writable: true, configurable: true });
  return $standsFor(C, key);
}
function stateFor(locales, given, table) {
  const locale = localeFor(locales);
  const options = locale && optionsFrom(given, table);
  return options && { locale, options };
}
const NUMBERING_SYSTEMS = $data.numberingSystems;
/** The same for a class that has digits. "system" is what the options or the tag ask for, and "tag" is the locale with that. */
function stateWithDigits(locales, given, table) {
  const [start, system, more] = typeof locales === "string" && hasExtension(locales) ? locales.split("-u-nu-") : [];
  const hasSystem = more === undefined && NUMBERING_SYSTEMS.includes(system) && !hasExtension(start);
  const isInTag = hasSystem && $sys.icuCanonicalLocale(start) && matchOf(start);
  const state = stateFor(isInTag ? start : locales, given, table);
  if (!state) return;
  state.system = state.options.numberingSystem ?? (isInTag ? system : undefined);
  state.tag = isInTag && state.system === system ? `${state.locale}-u-nu-${system}` : state.locale;
  return state;
}

// Dates

const WIDTHS = ["long", "short", "narrow"];
const COUNTS = ["numeric", "2-digit"];
const STYLES = ["full", "long", "medium", "short"];
const ZONE_NAMES = {
  short: "z",
  long: "zzzz",
  shortOffset: "O",
  longOffset: "OOOO",
  shortGeneric: "v",
  longGeneric: "vvvv",
};
const PERIODS = { short: "B", long: "BBBB", narrow: "BBBBB" };
const CYCLES = { h11: "K", h12: "h", h23: "H", h24: "k" };
const LETTERS = { weekday: "E", era: "G", year: "y", month: "M", day: "d", hour: "j", minute: "m", second: "s" };
const REPEATS = [undefined, ...COUNTS, "short", "long", "narrow"];
// prettier-ignore
const DATE_OPTIONS = {
  weekday: WIDTHS, era: WIDTHS, year: COUNTS, month: REPEATS, day: COUNTS, hour: COUNTS, minute: COUNTS, second: COUNTS, fractionalSecondDigits: [1, 2, 3],
  dayPeriod: WIDTHS, calendar: ["gregory"], numberingSystem: NUMBERING_SYSTEMS,
  timeZoneName: Object.keys(ZONE_NAMES), hourCycle: Object.keys(CYCLES), hour12: [true, false], dateStyle: STYLES, timeStyle: STYLES,
  timeZone: x => typeof x === "string" && !/^[+-]/.test(x),
};
/** By UDateFormatField. */
// prettier-ignore
const PARTS = { 0: "era", 1: "year", 2: "month", 3: "day", 4: "hour", 5: "hour", 6: "minute", 7: "second", 8: "fractionalSecond", 9: "weekday", 14: "dayPeriod", 15: "hour",
  16: "hour", 17: "timeZoneName", 19: "weekday", 24: "timeZoneName", 25: "weekday", 26: "month", 31: "timeZoneName", 35: "dayPeriod", 36: "dayPeriod" };
/** "kind" is what is between "toLocale" and "String", or undefined for a DateTimeFormat. */
function prepareDates(locales, given, kind) {
  const state = recentDates(locales, given, kind);
  // The zone of the process may have changed since.
  if (state && (state.options.timeZone || !$prelude.hasOtherZone())) return state;
}
const recentDates = withRecent((locales, given, kind) => {
  const state = stateWithDigits(locales, given, DATE_OPTIONS);
  if (!state) return;
  const { timeZone, hour12, hourCycle, dateStyle, timeStyle, ...others } = state.options;
  const { calendar, numberingSystem, localeMatcher, formatMatcher, ...fields } = others;
  Object.setPrototypeOf(fields, null);
  const extension = (calendar ? `-ca-${calendar}` : "") + (state.system ? `-nu-${state.system}` : "");
  state.id = extension ? `${state.locale}-u${extension}` : state.locale;
  state.zone =
    timeZone === undefined
      ? require("./dates").hostZone()
      : timeZone === "UTC"
        ? timeZone
        : $sys.icuZoneNamed(timeZone);
  if (!state.zone && timeZone !== undefined) throw new RangeError(`invalid time zone: ${timeZone}`);
  if (!state.zone) return;
  // The formats with these options share it.
  state.shared = { pattern: undefined };
  state.digits = undefined;
  if (dateStyle || timeStyle) {
    const clashes = Object.keys(fields).length || (kind === "Time" && dateStyle) || (kind === "Date" && timeStyle);
    return clashes ? undefined : state;
  }
  const hasDate = kind !== "Time" && (fields.weekday ?? fields.year ?? fields.month ?? fields.day);
  const hasTime =
    kind !== "Date" &&
    (fields.dayPeriod ?? fields.hour ?? fields.minute ?? fields.second ?? fields.fractionalSecondDigits);
  if (!hasDate && !hasTime && kind !== "Time") fields.year = fields.month = fields.day = "numeric";
  if (!hasDate && !hasTime && (kind === "Time" || kind === "")) fields.hour = fields.minute = fields.second = "numeric";
  const hour = (hour12 ?? hourCycle) === undefined ? "j" : (hour12 ?? hourCycle < "h2") ? "h" : "H";
  state.skeleton = "";
  for (const name of Object.keys(LETTERS))
    state.skeleton += (name === "hour" ? hour : LETTERS[name]).repeat(REPEATS.indexOf(fields[name]));
  state.skeleton += PERIODS[fields.dayPeriod] ?? "";
  state.skeleton += "S".repeat(fields.fractionalSecondDigits) + (ZONE_NAMES[fields.timeZoneName] ?? "");
  state.digits = digitsFor(state);
  return state;
});
/** The usual American forms. ICU takes a megabyte to set up any pattern. */
function digitsFor({ locale, skeleton, options, system = "latn" }) {
  if (!isEnglish(locale) || system !== "latn" || options.hourCycle === "h11" || options.hourCycle === "h24") return;
  let at = skeleton.startsWith("yMd") ? 3 : 0;
  const count = letter => (skeleton.charAt(at) === letter ? (at++, 1 + count(letter)) : 0);
  const [hasDay, of24] = [at, count("H")];
  const [hour, minute, second] = [of24 || count("j") || count("h"), count("m"), count("s")];
  if (at && at === skeleton.length && (hour ? minute : !minute && !second)) return { hasDay, of24, hour, second };
}
function inDigits({ hasDay, of24, hour, second }, zone, time) {
  if (!(time >= 0 && time < 4e12)) return;
  // The methods of Date may go by newer rules for the zone.
  if (zone !== "UTC" && !((time += $sys.icuZoneAt(zone, time, false)) >= 0)) return;
  const day = hasDay && dayInDigits((time / 864e5) | 0);
  if (!hour) return day;
  const digits = (n, width = 2) => (n < 10 && width > 1 ? "0" : "") + (n | 0);
  const [hours, rest] = [
    ((time / 36e5) | 0) % 24,
    `:${digits((time / 6e4) % 60)}${second ? ":" + digits((time / 1e3) % 60) : ""}`,
  ];
  const clock = of24 ? digits(hours) + rest : `${digits(hours % 12 || 12, hour)}${rest} ${hours < 12 ? "AM" : "PM"}`;
  return day ? `${day}, ${clock}` : clock;
}
/** It counts from March of 1968. Until 2100, each fourth year is a leap year. */
function dayInDigits(days) {
  const quarters = 4 * (days + 671) + 3;
  const fifths = 5 * ((quarters % 1461) >> 2) + 2;
  const month = ((fifths / 153) | 0) + 2;
  return `${(month % 12) + 1}/${(((fifths % 153) / 5) | 0) + 1}/${1968 + ((quarters / 1461) | 0) + (month > 11 ? 1 : 0)}`;
}
function formatDate(state, date = Date.now(), wantsFields) {
  if (typeof date !== "number" && !(date instanceof Date)) return;
  const time = Math.trunc(date);
  if (!(Math.abs(time) <= 8.64e15))
    throw new RangeError(`date value is not finite in DateTimeFormat format${wantsFields ? "ToParts" : ""}()`);
  const text = !wantsFields && state.digits && inDigits(state.digits, state.zone, time);
  if (text) return text;
  const pattern = patternOf(state);
  return pattern && $sys.icuFormatDate(state.id, state.zone, pattern, time, !wantsFields);
}
const patternOf = state => (state.shared.pattern ??= patternFor(state));
const withoutQuotes = pattern => pattern.replace(/'[^']*'/g, " ");
function patternFor({ id, skeleton, options: { dateStyle, timeStyle, hour12, hourCycle } }) {
  let pattern = $sys.icuDatePattern(id, skeleton, STYLES.indexOf(dateStyle), STYLES.indexOf(timeStyle));
  const isOf12 = hour12 ?? (hourCycle && hourCycle < "h2");
  if (pattern && timeStyle && isOf12 !== undefined && (isOf12 ? /[Hk]/ : /[hK]/).test(withoutQuotes(pattern))) {
    const other = $sys.intlSkeletonOf(pattern)?.replace(/[hHj]/g, isOf12 ? "h" : "H");
    pattern = other && $sys.icuDatePattern(id, other);
  }
  if (hour12 !== undefined || !hourCycle) return pattern;
  return pattern?.replace(/'[^']*'|[hHkK]/g, text => (text.length === 1 ? CYCLES[hourCycle] : text));
}
/** The resolved options that a pattern tells. */
function optionsIn(pattern, hasStyles) {
  const runs = withoutQuotes(pattern).match(/([a-zA-Z])\1*/g) ?? [];
  const runOf = letters => runs.findLast(run => letters.includes(run[0])) ?? "";
  const count = letters => COUNTS[runOf(letters).length - 1];
  const width = letters => runOf(letters) && REPEATS[Math.max(runOf(letters).length, 3)];
  const keyFor = (table, value) => Object.keys(table).find(key => table[key] === value);
  const hourCycle = keyFor(CYCLES, runOf("hHkK")[0]);
  const fields = {
    weekday: width("Eec"),
    era: width("G"),
    year: count("y"),
    month: REPEATS[runOf("ML").length],
    day: count("d"),
    dayPeriod: width("bB"),
    hour: count("hHkK"),
    minute: count("m"),
    second: count("s"),
    fractionalSecondDigits: runOf("S").length,
    timeZoneName: keyFor(ZONE_NAMES, runOf("zOvV").replaceAll("V", "v")),
  };
  return {
    ...(hourCycle && { hourCycle, hour12: hourCycle < "h2" }),
    ...(!hasStyles && Object.fromEntries(Object.entries(fields).filter(([, value]) => value))),
  };
}
$provideLazily("Intl.DateTimeFormat", () =>
  intlClass("DateTimeFormat", prepareDates, {
    format: (state, date) => formatDate(state, date),
    formatToParts(state, date) {
      // The text is in front of them.
      const fields = formatDate(state, date, true);
      if (!fields) return;
      const text = fields[0];
      const parts = [];
      for (let n = 1, at = 0; ; at = fields[n + 2], n += 3) {
        const type = n < fields.length && PARTS[fields[n]];
        const from = n < fields.length ? fields[n + 1] : text.length;
        if (from > at) parts.push({ type: "literal", value: text.slice(at, from) });
        if (!type) return n < fields.length ? undefined : parts;
        parts.push({ type, value: text.slice(from, fields[n + 2]) });
      }
    },
    resolvedOptions(state) {
      const { locale, zone: timeZone, skeleton, options } = state;
      state.wasResolved = true;
      const { calendar = isEnglish(locale) ? "gregory" : $sys.intlCalendar(locale), dateStyle, timeStyle } = options;
      const start = {
        locale: state.tag,
        calendar,
        numberingSystem: state.system ?? numberingSystemOf(locale),
        timeZone,
      };
      // Programs mostly ask this for the zone and the locale.
      if (skeleton === "yMd" && isEnglish(locale))
        return { ...start, year: "numeric", month: "numeric", day: "numeric" };
      const pattern = patternOf(state);
      const styles = { ...(dateStyle && { dateStyle }), ...(timeStyle && { timeStyle }) };
      return pattern && { ...start, ...optionsIn(pattern, !skeleton), ...styles };
    },
  }),
);
function dateInLocale(time, name, locales, options) {
  if (time !== time) return "Invalid Date";
  const state = prepareDates(locales, options, name.slice("toLocale".length, -"String".length));
  return state && formatDate(state, time);
}

// The rest

const UNITS = ["year", "quarter", "month", "week", "day", "hour", "minute", "second"];
const widthOf = options => WIDTHS.indexOf(options.style ?? "long");
$provideLazily("Intl.RelativeTimeFormat", () =>
  intlClass(
    "RelativeTimeFormat",
    (locales, given) => stateFor(locales, given, { style: WIDTHS, numeric: ["always", "auto"] }),
    {
      format({ locale, options }, x, name) {
        const unit = typeof name === "string" ? UNITS.indexOf(name.endsWith("s") ? name.slice(0, -1) : name) : -1;
        if (unit >= 0 && Number.isInteger(x) && (Math.abs(x) < 1000 || locale === "en" || locale === "en-US"))
          return $sys.icuFormatRelative(locale, widthOf(options), options.numeric !== "auto", x, unit);
      },
      resolvedOptions: ({ locale, options: { style = "long", numeric = "always" } }) => ({
        locale,
        style,
        numeric,
        numberingSystem: numberingSystemOf(locale),
      }),
    },
  ),
);
const LISTS = ["conjunction", "disjunction", "unit"];
$provideLazily("Intl.ListFormat", () =>
  intlClass("ListFormat", (locales, given) => stateFor(locales, given, { style: WIDTHS, type: LISTS }), {
    format({ locale, options }, given = []) {
      const items = [];
      for (const item of given) if (items.push(item) && typeof item !== "string") break;
      if (items.some(item => typeof item !== "string" || item.includes("\0")))
        return new ($inEngine("Intl.ListFormat"))(locale, options).format(items);
      return (
        $sys.icuFormatList(locale, LISTS.indexOf(options.type ?? LISTS[0]), widthOf(options), items.join("\0")) ??
        new ($inEngine("Intl.ListFormat"))(locale, options).format(items)
      );
    },
    resolvedOptions: ({ locale, options: { type = LISTS[0], style = "long" } }) => ({ locale, type, style }),
  }),
);
$provideLazily("Intl.Locale", () => {
  function prepare(tag, options) {
    const locale =
      typeof tag === "string" && options === undefined && PLAIN_TAG.test(tag) && $sys.icuCanonicalLocale(tag);
    // A name that ICU replaces may be resolved in another way.
    return locale && locale.toLowerCase() === tag.toLowerCase() && !locale.startsWith("und") && { locale };
  }
  const part = (n, { locale }) => PLAIN_TAG.exec(locale)[n] ?? null;
  function likely(isMaximal, { locale }) {
    const tag = $sys.intlLikelyTag(locale.replaceAll("-", "_"), isMaximal);
    return tag && new Locale(tag);
  }
  const [whole, absent] = [({ locale }) => locale, () => null];
  const Locale = intlClass("Locale", prepare, {
    language: state => part(1, state),
    script: state => part(2, state),
    region: state => part(3, state),
    maximize: state => likely(true, state),
    minimize: state => likely(false, state),
    baseName: whole,
    toString: whole,
    calendar: absent,
    caseFirst: absent,
    collation: absent,
    hourCycle: absent,
    numberingSystem: absent,
    numeric: () => false,
    getWeekInfo({ locale }) {
      const [firstDay, ...weekend] = $sys.intlWeek(locale.replaceAll("-", "_")) ?? [];
      return firstDay && { firstDay, weekend };
    },
  });
  return Locale;
});
$provide("Intl.getCanonicalLocales", function getCanonicalLocales(given) {
  const tags = typeof given === "string" ? [given] : given;
  if (
    !Array.isArray(tags) ||
    Object.getPrototypeOf(tags) !== Array.prototype ||
    tags.findIndex(tag => typeof tag !== "string") >= 0
  )
    return $leaveToEngine("Intl.getCanonicalLocales", given);
  return [...new Set(tags.map(canonicalLocale))];
});

class Segments {
  #input;
  #isWords;
  #items = [];
  #end = 0;
  #jumps = 0;
  constructor(input, isWords) {
    this.#input = input;
    this.#isWords = isWords;
  }
  #add(list, from, to) {
    const input = this.#input;
    const isWords = this.#isWords;
    let index = from;
    const breaks = $sys.icuBreaks(input.slice(from, to), isWords);
    if (!breaks) throw new RangeError("Out of memory");
    for (const signed of breaks) {
      const end = from + Math.abs(signed);
      const segment = input.slice(index, end);
      list.push(isWords ? { segment, index, input, isWordLike: signed > 0 } : { segment, index, input });
      index = end;
    }
    return list;
  }
  #cover(at) {
    if (at >= this.#end && at < this.#input.length)
      this.#add(this.#items, this.#end, (this.#end = this.#cut(1024 + 4 * at, 1)));
    return this.#items;
  }
  /** The nearest position that no rule looks across. */
  #cut(at, step) {
    const input = this.#input;
    for (; at > 0 && at < input.length; at += step) {
      const before = input.charCodeAt(at - 1);
      if (before === 10 || (before === 32 && this.#isWords && (input.charCodeAt(at) - 33) >>> 0 < 94)) break;
    }
    return Math.min(at, input.length);
  }
  containing(given) {
    const at = Math.trunc(given) || 0;
    if (at < 0 || at >= this.#input.length) return;
    const jumps = at > this.#end + 1024 && ++this.#jumps < 5;
    const list = jumps ? this.#add([], this.#cut(at, -1), this.#cut(at + 1, 1)) : this.#cover(at);
    let low = 0;
    for (let high = list.length - 1; low < high;) {
      const middle = (low + high + 1) >> 1;
      list[middle].index > at ? (high = middle - 1) : (low = middle);
    }
    return { ...list[low] };
  }
  /** The program may change what it gets, so each iterator has a list of its own. */
  [Symbol.iterator]() {
    const own = new Segments(this.#input, this.#isWords);
    const items = own.#cover(0);
    return own.#end < own.#input.length ? $prelude.segmentSteps(items, () => own.#cover(own.#end)) : items.values();
  }
}
delete Segments.prototype.constructor;
/** The prelude has graphemes. */
function newSegmenter(locales, given) {
  const { locale, options } = stateFor(locales, given, { granularity: ["word", "sentence"] }) ?? {};
  if (!options?.granularity || (locale !== "en" && locale !== "en-US")) return;
  const isWords = options.granularity === "word";
  function segment(text) {
    return new Segments(`${text}`, isWords);
  }
  const segmenter = Object.create(Intl.Segmenter.prototype, {
    segment: { __proto__: null, value: segment, writable: true, configurable: true },
  });
  return $prelude.crossesAs(segmenter, () => $prelude.engine("new", Intl.Segmenter, locale, options));
}

module.exports = {
  matchOf,
  dateInLocale,
  newSegmenter,
  canonicalLocale,
  intlClass,
  isEnglish,
  localeFor,
  numberingSystemOf,
  optionsFrom,
  stateFor,
  stateWithDigits,
  withRecent,
  NUMBERING_SYSTEMS,
  PLAIN_TAG,
  WIDTHS,
};
