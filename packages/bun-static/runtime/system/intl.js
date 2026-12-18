// The usual forms of Intl, through ICU as in JavaScriptCore. Each function here returns undefined for what is left to the engine.

function canonicalLocale(tag) {
  const found = tag === "en" || tag === "en-US" ? tag : $sys.icuCanonicalLocale(tag);
  if (!found) throw new RangeError(`invalid language tag: ${tag}`);
  return found;
}
function localeFor(given) {
  const tag = Array.isArray(given) && given.length < 2 ? given[0] : given;
  if (tag === undefined || tag === "en" || tag === "en-US") return tag ?? "en-US";
  if (typeof tag !== "string" || /-\w-|-posix/i.test(tag)) return;
  for (const parts = canonicalLocale(tag).split("-"); parts.length; parts.pop())
    if ($sys.icuHasLocale(parts.join("-"))) return parts.join("-");
  return "en-US";
}
/** A copy of those that are set, if the table has a list or a test that takes each. */
function optionsFrom(given = {}, table) {
  if (given === null || Object.getPrototypeOf(given) !== Object.prototype) return;
  const options = {};
  for (const key of Object.getOwnPropertyNames(given)) {
    const [value, allowed] = [given[key], Object.hasOwn(table, key) ? table[key] : []];
    if (value === undefined) continue;
    if (!(Array.isArray(allowed) ? allowed.includes(value) : allowed(value))) return;
    options[key] = value;
  }
  return options;
}

/** "members" get the state that "prepare" made. The other members are those of an object of the engine. */
function intlClass(name, prepare, members) {
  const [key, states] = [`Intl.${name}`, new WeakMap()];
  const { [name]: C } = {
    [name]: function (...args) {
      if (!new.target) return /^(Date|Number)/.test(name) ? new C(...args) : $leaveToEngine(key);
      const state = prepare(args[0], args[1]);
      if (!state) return Reflect.construct($inEngine(key), args, new.target === C ? $inEngine(key) : new.target);
      states.set(this, state);
      $prelude.crossesAs(this, () => makeReal(state));
    },
  };
  const makeReal = state =>
    new ($inEngine(key))(state.locale, state.zone ? { timeZone: state.zone, ...state.options } : state.options);
  function use(o, member, isGetter, args) {
    const state = states.get(o);
    const found = state && Object.hasOwn(members, member) ? members[member](state, ...args) : undefined;
    if (found !== undefined) return found;
    const real = state ? (state.real ??= makeReal(state)) : o;
    const value = Reflect.get($inEngine(`${key}.prototype`), member, real);
    return isGetter ? value : Reflect.apply(value, real, args);
  }
  for (const [member, isGetter] of $data.intlMembers[name]) {
    const { [member]: f } = {
      [member](...args) {
        if (!isGetter || member !== "format" || !states.has(this)) return use(this, member, isGetter, args);
        return (states.get(this).format ??= x => use(this, member, false, [x]));
      },
    };
    if (member !== "constructor")
      Object.defineProperty(
        C.prototype,
        member,
        isGetter ? { get: f, configurable: true } : { value: f, writable: true, configurable: true },
      );
  }
  Object.defineProperty(C.prototype, Symbol.toStringTag, { value: key, configurable: true });
  const supportedLocalesOf = (...args) => $leaveToEngine(`${key}.supportedLocalesOf`, ...args);
  if (name !== "Locale")
    Object.defineProperty(C, "supportedLocalesOf", { value: supportedLocalesOf, writable: true, configurable: true });
  return $standsFor(C, key);
}
function stateFor(locales, given, table) {
  const locale = localeFor(locales);
  const options = locale && optionsFrom(given, table);
  return options && { locale, options };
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
const CYCLES = { h11: "K", h12: "h", h23: "H", h24: "k" };
const LETTERS = { weekday: "E", era: "G", year: "y", month: "M", day: "d", hour: "j", minute: "m", second: "s" };
const REPEATS = [undefined, ...COUNTS, "short", "long", "narrow"];
// prettier-ignore
const DATE_OPTIONS = {
  weekday: WIDTHS, era: WIDTHS, year: COUNTS, month: REPEATS, day: COUNTS, hour: COUNTS, minute: COUNTS, second: COUNTS, fractionalSecondDigits: [1, 2, 3],
  timeZoneName: Object.keys(ZONE_NAMES), hourCycle: Object.keys(CYCLES), hour12: [true, false], dateStyle: STYLES, timeStyle: STYLES,
  timeZone: x => typeof x === "string" && !/^[+-]/.test(x),
};
/** By UDateFormatField. */
// prettier-ignore
const PARTS = { 0: "era", 1: "year", 2: "month", 3: "day", 4: "hour", 5: "hour", 6: "minute", 7: "second", 8: "fractionalSecond", 9: "weekday", 14: "dayPeriod", 15: "hour",
  16: "hour", 17: "timeZoneName", 19: "weekday", 24: "timeZoneName", 25: "weekday", 26: "month", 31: "timeZoneName", 35: "dayPeriod", 36: "dayPeriod" };
/** "kind" is what is between "toLocale" and "String", or undefined for a DateTimeFormat. */
function prepareDates(locales, given, kind) {
  const state = stateFor(locales, given, DATE_OPTIONS);
  if (!state) return;
  const { timeZone, hour12, hourCycle, dateStyle, timeStyle, ...fields } = state.options;
  state.zone =
    timeZone === undefined
      ? require("./dates").hostZone()
      : timeZone === "UTC"
        ? timeZone
        : $sys.icuZoneNamed(timeZone);
  if (!state.zone && timeZone !== undefined) throw new RangeError(`invalid time zone: ${timeZone}`);
  if (!state.zone) return;
  if (dateStyle || timeStyle) {
    const clashes =
      Object.keys(fields).length ||
      (kind === "Time" && dateStyle) ||
      (timeStyle && (kind === "Date" || (hour12 ?? hourCycle) !== undefined));
    return clashes ? undefined : state;
  }
  const hasDate = kind !== "Time" && (fields.weekday ?? fields.year ?? fields.month ?? fields.day);
  const hasTime = kind !== "Date" && (fields.hour ?? fields.minute ?? fields.second ?? fields.fractionalSecondDigits);
  if (!hasDate && !hasTime && kind !== "Time") fields.year = fields.month = fields.day = "numeric";
  if (!hasDate && !hasTime && (kind === "Time" || kind === "")) fields.hour = fields.minute = fields.second = "numeric";
  const hour = (hour12 ?? hourCycle) === undefined ? "j" : (hour12 ?? hourCycle < "h2") ? "h" : "H";
  state.skeleton = "";
  for (const name of Object.keys(LETTERS))
    state.skeleton += (name === "hour" ? hour : LETTERS[name]).repeat(REPEATS.indexOf(fields[name]));
  state.skeleton += "S".repeat(fields.fractionalSecondDigits) + (ZONE_NAMES[fields.timeZoneName] ?? "");
  return state;
}
/** The usual American forms. ICU takes a megabyte to set up any pattern. */
function inDigits({ locale, zone, skeleton = "", options }, time) {
  let at = skeleton.startsWith("yMd") ? 3 : 0;
  const count = letter => (skeleton[at] === letter ? (at++, 1 + count(letter)) : 0);
  const [hasDay, of24] = [at, count("H")];
  const [hour, minute, second] = [of24 || count("j") || count("h"), count("m"), count("s")];
  if (!at || at < skeleton.length || (hour ? !minute : minute || second) || !(time >= 0 && time < 4e12)) return;
  if ((locale !== "en" && locale !== "en-US") || options.hourCycle === "h11" || options.hourCycle === "h24") return;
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
  const [time, { dateStyle, timeStyle, hour12, hourCycle }] = [Math.trunc(date), state.options];
  if (!(Math.abs(time) <= 8.64e15)) return;
  const text = !wantsFields && inDigits(state, time);
  if (text) return [text];
  state.pattern ??= $sys
    .icuDatePattern(state.locale, state.skeleton, STYLES.indexOf(dateStyle), STYLES.indexOf(timeStyle))
    ?.replace(/'[^']*'|[hHkK]/g, text => (text.length === 1 && hour12 === undefined && CYCLES[hourCycle]) || text);
  return state.pattern && $sys.icuFormatDate(state.locale, state.zone, state.pattern, time);
}
$provideLazily("Intl.DateTimeFormat", () =>
  intlClass("DateTimeFormat", prepareDates, {
    format: (state, date) => formatDate(state, date)?.[0],
    formatToParts(state, date) {
      const [text, ...fields] = formatDate(state, date, true) ?? [];
      if (text === undefined) return;
      const parts = [];
      for (let n = 0, at = 0; ; at = fields[n + 2], n += 3) {
        const [type, from] = [PARTS[fields[n]], fields[n + 1] ?? text.length];
        if (from > at) parts.push({ type: "literal", value: text.slice(at, from) });
        if (!type) return n < fields.length ? undefined : parts;
        parts.push({ type, value: text.slice(from, fields[n + 2]) });
      }
    },
    /** Programs mostly ask this for the zone and the locale. */
    resolvedOptions({ locale, zone: timeZone, skeleton }) {
      if (skeleton === "yMd" && (locale === "en" || locale === "en-US"))
        return {
          locale,
          calendar: "gregory",
          numberingSystem: "latn",
          timeZone,
          year: "numeric",
          month: "numeric",
          day: "numeric",
        };
    },
  }),
);
function dateInLocale(time, name, locales, options) {
  if (time !== time) return "Invalid Date";
  const state = prepareDates(locales, options, name.slice("toLocale".length, -"String".length));
  return state && formatDate(state, time)?.[0];
}

// Numbers

const isDigits = x => Number.isInteger(x) && x >= 0 && x <= 20;
// prettier-ignore
const NUMBER_OPTIONS = {
  style: ["decimal", "percent", "currency"], currency: ["USD", "EUR", "GBP", "CAD", "AUD", "JPY"], notation: ["standard", "compact"], compactDisplay: ["short", "long"],
  minimumFractionDigits: isDigits, maximumFractionDigits: isDigits, useGrouping: [true, false],
};
function prepareNumbers(locales, given) {
  const state = stateFor(locales, given, NUMBER_OPTIONS);
  if (!state) return;
  const { style, currency, notation, compactDisplay = "short", useGrouping } = state.options;
  const { minimumFractionDigits: least, maximumFractionDigits: most } = state.options;
  const [isMoney, isCompact] = [style === "currency", notation === "compact"];
  if (least > most || (isMoney && (!currency || isCompact))) return;
  const usual = isMoney && currency !== "JPY" ? 2 : 0;
  const from = least ?? Math.min(usual, most ?? usual);
  const to = most ?? Math.max(from, isMoney || style === "percent" ? usual : 3);
  state.skeleton = [
    isMoney ? `currency/${currency}` : style === "percent" && "percent scale/100",
    "rounding-mode-half-up",
    isCompact && (least ?? most) === undefined ? "./@#r" : `.${"0".repeat(from)}${"#".repeat(to - from)}`,
    isCompact && `compact-${compactDisplay}`,
    useGrouping ? "group-on-aligned" : useGrouping === false ? "group-off" : isCompact && "group-min2",
  ]
    .filter(Boolean)
    .join(" ");
  return state;
}
const formatNumber = (state, x) =>
  state && typeof x === "number" ? $sys.icuFormatNumber(state.locale, state.skeleton, x === x ? x : NaN) : undefined;
$provideLazily("Intl.NumberFormat", () => intlClass("NumberFormat", prepareNumbers, { format: formatNumber }));

// The rest

const UNITS = ["year", "quarter", "month", "week", "day", "hour", "minute", "second"];
const widthOf = options => WIDTHS.indexOf(options.style ?? "long");
$provideLazily("Intl.RelativeTimeFormat", () =>
  intlClass(
    "RelativeTimeFormat",
    (locales, given) => stateFor(locales, given, { style: WIDTHS, numeric: ["always", "auto"] }),
    {
      format({ locale, options }, x, name) {
        const unit = typeof name === "string" ? UNITS.indexOf(name.replace(/s$/, "")) : -1;
        if (unit >= 0 && Number.isInteger(x) && (Math.abs(x) < 1000 || locale === "en" || locale === "en-US"))
          return $sys.icuFormatRelative(locale, widthOf(options), options.numeric !== "auto", x, unit);
      },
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
      return $sys.icuFormatList(locale, LISTS.indexOf(options.type ?? LISTS[0]), widthOf(options), items.join("\0"));
    },
  }),
);
$provideLazily("Intl.Locale", () =>
  intlClass(
    "Locale",
    (tag, options) =>
      typeof tag === "string" &&
      /^[a-z]{2}(-[A-Z]{2})?$/.test(tag) &&
      options === undefined &&
      canonicalLocale(tag) === tag && { locale: tag },
    {
      language: ({ locale }) => locale.split("-")[0],
      region: ({ locale }) => /[A-Z]{2}$/.exec(locale)?.[0],
      baseName: ({ locale }) => locale,
      toString: ({ locale }) => locale,
    },
  ),
);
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
    for (const signed of $sys.icuBreaks(input.slice(from, to), isWords)) {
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
    return list[low];
  }
  [Symbol.iterator]() {
    const items = this.#cover(0);
    return this.#end < this.#input.length ? $prelude.segmentSteps(items, () => this.#cover(this.#end)) : items.values();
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
    segment: { value: segment, writable: true, configurable: true },
  });
  return $prelude.crossesAs(segmenter, () => $prelude.engine("new", Intl.Segmenter, locale, options));
}

module.exports = {
  dateInLocale,
  newSegmenter,
  numberInLocale: (x, locales, options) => formatNumber(prepareNumbers(locales, options), x),
};
