// Numbers, dates, plurals, lists and order in a locale, through ICU as in JavaScriptCore.
// Spelled, without the system library: \bIntl\b|\btoLocale(Date|Time)?String\b|\blocaleCompare\([^)]*,

// A setup is a locale and options as text, with a line for each name and each value. The engine can take it too, and exposes nothing that way.

/** Undefined unless all of it is plain. */
function setupOf(locales, options) {
  const tag =
    $is(locales, "array") && locales.length < 2 ? (locales.length ? (locales[0] ?? null) : undefined) : locales;
  let setup = tag === undefined ? usualLocale() : textOnly(tag);
  if (!setup || setup.includes("\n")) return;
  if (options === undefined) return setup;
  if (
    typeof options !== "object" ||
    !options ||
    $is(options, "indexed") ||
    $is(options, "remote") ||
    !isOrdinaryData(options)
  )
    return;
  if ($prototypeOf(options) !== Object.prototype && $prototypeOf(options) !== null) return;
  for (const key of ownNames(options)) {
    const found = plainOwnValue(options, key);
    const x = found ? found[0] : null;
    if (typeof x === "string" && isPlainName(key) && !x.includes("\n")) setup += `\n${key}\n"${x}`;
    else if ((typeof x === "boolean" || (typeof x === "number" && x === (x | 0))) && isPlainName(key))
      setup += `\n${key}\n${x}`;
    else if (x !== undefined) return;
  }
  return setup;
}
function localeFor(tag) {
  if (tag === "en" || tag === "en-US") return tag;
  const parts = nativeText(Native.icuCanonicalLocale, tag)?.split("-");
  if (!parts || parts.some(part => part.length < 2)) return "";
  for (; parts.length; parts.pop()) if (nativeNumber(Native.icuHasLocale, parts.join("-"))) return parts.join("-");
  return usualLocale();
}
class Format {
  /** Declared, since Object.prototype may have a setter by this name. */
  locale = "";
  constructor(setup) {
    "use shared";
    this.setup = setup;
    this.lines = setup.split("\n");
    this.locale = localeFor(textOnly(this.lines[0]));
    /** The engine does it unless this ends as 0. */
    this.unread = this.locale ? this.lines.length >> 1 : -1;
    this.pattern = this.zone = "";
    this.number = 0;
    this.recent = new Map();
  }
  /** The text of a number or a time. JavaScriptCore keeps the latest ones too. */
  remember(x, text) {
    "use shared";
    if (this.recent.size > 30) this.recent.clear();
    return (x && this.recent.set(x, text), text);
  }
  /** A string has a quote in front. */
  take(name) {
    "use shared";
    for (let at = 1; at < this.lines.length; at += 2)
      if (this.lines[at] === name) return (this.unread--, textOnly(this.lines[at + 1]));
    return "";
  }
  /** Its position, or -1 if it is absent. */
  choice(name, choices) {
    "use shared";
    const given = this.take(name);
    const at = choices.split(" ").indexOf(choices === "false true" ? given : given.slice(1));
    return (this.expect(!given || at >= 0), at);
  }
  count(name, least, most) {
    "use shared";
    const given = this.take(name);
    return given && this.expect(+given >= least && +given <= most) ? +given | 0 : undefined;
  }
  expect(condition) {
    "use shared";
    return condition || ((this.unread = -1), false);
  }
}
/** Keeps the latest formats of one kind. */
function formatsOf(prepare) {
  const known = new Map();
  return setup => {
    "use shared";
    const found = known.get(setup);
    if (found) return found;
    if (known.size > 4096) known.clear();
    const format = new Format(setup);
    return (prepare(format), known.set(setup, format), format);
  };
}
/** Any other setup gets the engine's object, as do the other members. */
function provideFormat(name, formatFor, members) {
  const path = `Intl.${name}`;
  const needsNew = !/^(Number|Date|Collator)/.test(name);
  const followsZone = format => name === "DateTimeFormat" && !!format.number;
  // The zone may have changed since.
  const wholeSetup = format => (followsZone(format) ? `${format.setup}\ntimeZone\n"${format.zone}` : format.setup);
  const C = (HOST[path] = function (locales, options) {
    if (($runtimeOnly(), !(this instanceof C))) return needsNew ? refuse("Intl", name) : new C(locales, options);
    const setup = setupOf(locales, options);
    const format = setup === undefined ? undefined : formatFor(setup);
    this.$$format = format?.unread === 0 && !(followsZone(format) && hasOtherZone()) ? format : undefined;
    this.$$realFormat = this.$$format ? undefined : hostOnly(engine("new", C, locales, options));
    this.$$bound = undefined;
    return this;
  });
  const realOf = o =>
    $is(o, "host") ? o : (o.$$realFormat ??= hostOnly(engine("format", name, wholeSetup(o.$$format ?? badReceiver()))));
  const bound = name === "Collator" ? "compare" : needsNew ? "" : "format";
  for (const key of Object.getOwnPropertyNames(Intl[name].prototype)) {
    if (key === "constructor") continue;
    const ours = members[key];
    const narrow = key === "compare" ? numberOnly : /Parts|Options/.test(key) ? hostOnly : textOnly;
    const takesList = name === "ListFormat" && key !== "resolvedOptions";
    function method(given, b) {
      // The engine cannot iterate over what it is only shown.
      const a =
        takesList && $is(given, "object") && !$is(given, "array") && !$is(given, "host") ? itemsToFormat(given) : given;
      const format = ($runtimeOnly(), $is(this, "host") ? undefined : this.$$format);
      // An open program may have replaced the method in the engine's prototype too.
      return (
        (ours && format ? ours(format, a, b) : undefined) ??
        narrow(showTo(__open && key !== bound ? method : realOf(this)[key], realOf(this), a, b))
      );
    }
    function get() {
      if ($is(this, "host")) return hostOnly(this[key]);
      if (__open && !($is(this, "object") && $hasOwn(this, "$$bound"))) return badReceiver();
      return (this.$$bound ??= key === "compare" ? (a, b) => $call(method, this, a, b) : a => $call(method, this, a));
    }
    Object.defineProperty(get, "name", { value: `get ${key}` });
    Object.defineProperty(
      (HOST[`${path}.prototype`] ??= {}),
      key,
      key === bound ? { get, configurable: true } : hidden(method),
    );
  }
  addUnlisted(`${path}.prototype`, Symbol.toStringTag, path);
}

// Numbers

const numberFormat = formatsOf(format => {
  const [style, currency] = [format.choice("style", "decimal percent currency"), format.take("currency").slice(1)];
  const [isCompact, isLong] = [
    format.choice("notation", "standard compact") > 0,
    format.choice("compactDisplay", "short long") > 0,
  ];
  const [least, most] = [format.count("minimumFractionDigits", 0, 20), format.count("maximumFractionDigits", 0, 20)];
  const [fewest, exact] = [
    format.count("minimumSignificantDigits", 1, 21),
    format.count("maximumSignificantDigits", 1, 21),
  ];
  const [width, grouping] = [format.count("minimumIntegerDigits", 1, 21), format.choice("useGrouping", "false true")];
  const isKnown = "USD EUR GBP CAD AUD CHF CNY INR BRL MXN JPY KRW".split(" ").includes(currency);
  if (
    !format.expect(
      !(least > most) &&
        !(fewest > exact) &&
        (style === 2 ? isKnown && !isCompact : !format.setup.includes("\ncurrency\n")),
    )
  )
    return;
  const usual = style === 2 && currency !== "JPY" && currency !== "KRW" ? 2 : 0;
  const from = least ?? Math.min(usual, most ?? usual);
  const to = most ?? Math.max(from, style > 0 ? usual : 3);
  format.pattern = [
    style === 2 ? `currency/${currency}` : style === 1 ? "percent scale/100" : "",
    "rounding-mode-half-up",
    width ? `integer-width/*${"0".repeat(width)}` : "",
    fewest || exact
      ? "@".repeat(fewest ?? 1).padEnd(exact ?? 21, "#")
      : isCompact && (least ?? most) === undefined
        ? "./@#r"
        : `.${"0".repeat(from).padEnd(to, "#")}`,
    isCompact ? `compact-${isLong ? "long" : "short"}` : "",
    grouping > 0 ? "group-on-aligned" : grouping === 0 ? "group-off" : isCompact ? "group-min2" : "",
  ]
    .filter(Boolean)
    .join(" ");
});
const formatNumber = (format, x) =>
  typeof x === "number" && !format.unread
    ? (format.recent.get(x) ??
      format.remember(x, nativeText(Native.icuFormatNumber, format.locale, format.pattern, x === x ? x : NaN)))
    : undefined;
provideFormat("NumberFormat", numberFormat, { format: formatNumber });
const numberInEnglish = __implementation(Number.prototype.toLocaleString);
implement(Number.prototype, {
  toLocaleString(locales, options) {
    const setup = setupOf(locales, options);
    if (setup === undefined) return textOnly(onBytes(Number.prototype.toLocaleString, this, locales, options));
    if (setup === "en-US" && Number.isSafeInteger(this) && !Object.is(this, -0))
      return $call(numberInEnglish, this, "en-US");
    return formatNumber(numberFormat(setup), this) ?? ask("this use of Intl", setup, "Number", "toLocaleString", this);
  },
});

// Dates

let hostZone;
/** `kind` is what is between "toLocale" and "String". */
const dateFormats = kind =>
  formatsOf(format => {
    const zone = format.take("timeZone");
    if (!zone) hostZone ??= zoneOffset(1e12) < DAY ? nativeText(Native.icuHostZone) : undefined;
    format.zone = textOnly(zone ? nativeText(Native.icuZoneNamed, zone.slice(1)) : hostZone);
    format.number = +!zone;
    const count = name => format.choice(name, "numeric 2-digit") + 1;
    const width = name => [0, 3, 4, 5][format.choice(name, "short long narrow") + 1] | 0;
    let [year, month, day] = [
      count("year"),
      format.choice("month", "numeric 2-digit short long narrow") + 1,
      count("day"),
    ];
    let [hour, minute, second] = [count("hour"), count("minute"), count("second")];
    const [weekday, era, fraction] = [
      width("weekday"),
      width("era"),
      format.count("fractionalSecondDigits", 1, 3) ?? 0,
    ];
    const zoneName = ["", "z", "zzzz", "O", "OOOO"][
      format.choice("timeZoneName", "short long shortOffset longOffset") + 1
    ];
    const [isTwelve, cycle] = [format.choice("hour12", "false true"), format.choice("hourCycle", "h11 h12 h23 h24")];
    const [dateStyle, timeStyle] = ["dateStyle", "timeStyle"].map(name =>
      format.choice(name, "full long medium short"),
    );
    const hasStyle = dateStyle >= 0 || timeStyle >= 0;
    if (
      !hasStyle &&
      !(kind !== "Time" && weekday + year + month + day) &&
      !(kind !== "Date" && hour + minute + second + fraction)
    ) {
      if (kind !== "Time") year = month = day = 1;
      if (kind === "Time" || kind === "") hour = minute = second = 1;
    }
    const letters = `EGyMd${isTwelve < 0 && cycle < 0 ? "j" : (isTwelve < 0 ? cycle < 2 : isTwelve) ? "h" : "H"}msS`;
    const skeleton =
      [weekday, era, year, month, day, hour, minute, second, fraction]
        .map((n, at) => letters.charAt(at).repeat(n))
        .join("") + zoneName;
    const clashes =
      skeleton || (kind === "Time" && dateStyle >= 0) || (timeStyle >= 0 && (kind === "Date" || isTwelve + cycle > -2));
    if (!format.expect(!!format.zone && !format.unread && !(hasStyle && clashes))) return;
    let isQuoted = false;
    for (const c of textOnly(nativeText(Native.icuDatePattern, format.locale, skeleton, dateStyle, timeStyle))) {
      if (c === "'") isQuoted = !isQuoted;
      format.pattern += !isQuoted && isTwelve < 0 && cycle >= 0 && "KhHk".includes(c) ? "KhHk".charAt(cycle) : c;
    }
    format.expect(!!format.pattern);
  });
/** NaN if the engine has to do it. */
function timeFor(format, date = now()) {
  if (format.unread || (format.number && hasOtherZone())) return NaN;
  return clipTime(numberOnly(!$is(date, "host") && date instanceof Date ? date.valueOf() : date));
}
/** The count of the results: the text, and then each field with where it starts and ends. */
const formatTime = (format, time) =>
  time === time && callNative(Native.icuFormatDate, format.locale, format.zone, format.pattern, time);
function formatDate(format, date) {
  const time = timeFor(format, date);
  return (
    format.recent.get(time) ?? (formatTime(format, time) ? format.remember(time, $c_native_take_text(0)) : undefined)
  );
}
/** By UDateFormatField. */
const PARTS =
  "era year month day hour hour minute second fractionalSecond weekday     dayPeriod hour hour timeZoneName  weekday     timeZoneName weekday month     timeZoneName    dayPeriod dayPeriod".split(
    " ",
  );
provideFormat("DateTimeFormat", dateFormats("Format"), {
  format: formatDate,
  formatToParts(format, date) {
    const [count, text, parts] = [+formatTime(format, timeFor(format, date)), textOnly($c_native_take_text(0)), []];
    for (let n = 1, at = 0; count; n += 3) {
      const [type, from] =
        n < count ? [PARTS[$c_native_take_number(n) | 0], $c_native_take_number(n + 1)] : ["", text.length];
      if (from > at) $push(parts, { type: "literal", value: text.slice(at, from) });
      if (!type) return n < count ? undefined : parts;
      $push(parts, { type, value: text.slice(from, (at = $c_native_take_number(n + 2))) });
    }
  },
  /** Programs mostly ask this for the zone and the locale. */
  resolvedOptions({ locale, zone: timeZone, pattern }) {
    if (pattern === "M/d/y" && (locale === "en" || locale === "en-US") && !hasOtherZone())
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
});
for (const kind of ["", "Date", "Time"]) {
  const [name, formatFor] = [`toLocale${kind}String`, dateFormats(kind)];
  const { [name]: method } = {
    [name](locales = undefined, options) {
      const time = $is(this, "host") ? numberOnly(forward(Date.prototype.getTime, this)) : timeOf(this);
      if (time !== time) return "Invalid Date";
      const setup = setupOf(locales, options);
      if (setup === undefined) return textOnly(showTo(method, new Date(time), locales, options));
      return formatDate(formatFor(setup), time) ?? ask("this use of Intl", setup, "Date", name, time);
    },
  };
  Date.prototype[name] = method;
}

// The rest

const collator = formatsOf(format => {
  const [level, isNumeric] = [
    $max(format.choice("sensitivity", "variant base accent case"), 0),
    format.choice("numeric", "false true") > 0,
  ];
  const [first, skips] = [
    format.choice("caseFirst", "upper lower") + 1,
    format.choice("ignorePunctuation", "false true"),
  ];
  format.choice("usage", "sort");
  if (format.unread) return;
  // The complement of the options of `str_collate`, which copies no text.
  const isEnglish = collation(format.locale) === 0 && !first && skips < 1;
  format.number = isEnglish
    ? ~(level | (isNumeric << 2))
    : nativeNumber(Native.icuOpenCollator, format.locale, level, isNumeric, first, skips);
  format.expect(format.number === format.number);
});
const compare = ({ number }, a, b) =>
  number < 0 ? collate(`${a}`, `${b}`, ~number) : nativeNumber(Native.icuCollate, number, `${a}`, `${b}`);
if (!__open) provideFormat("Collator", collator, { compare });
implement(String.prototype, {
  localeCompare(other, locales, options) {
    const [a, b, how] = [textOf(this), `${other}`, collation(locales, options)];
    if (how !== undefined) return collate(a, b, how);
    const setup = setupOf(locales, options);
    const format = setup && collator(setup);
    return format && !format.unread
      ? compare(format, a, b)
      : numberOnly(onBytes(String.prototype.localeCompare, a, b, locales, options));
  },
});
provideFormat(
  "PluralRules",
  formatsOf(format => {
    const isOrdinal = format.choice("type", "cardinal ordinal") > 0;
    format.expect(
      !format.unread && (format.number = nativeNumber(Native.icuOpenPlurals, format.locale, isOrdinal)) > 0,
    );
  }),
  {
    select: (format, x) =>
      isUpTo(Math.abs(numberOnly(x) * 8), 2 ** 31) ? nativeText(Native.icuPlural, format.number, x) : undefined,
  },
);
const widthOf = format => $max(format.choice("style", "long short narrow"), 0);
provideFormat(
  "ListFormat",
  formatsOf(
    format => (format.number = widthOf(format) + 4 * $max(format.choice("type", "conjunction disjunction unit"), 0)),
  ),
  {
    format: ({ locale, number }, items) =>
      $is(items, "array") && [...items].every(item => typeof item === "string" && !item.includes("\0"))
        ? nativeText(Native.icuFormatList, locale, number >> 2, number & 3, items.map(textOnly).join("\0"))
        : undefined,
  },
);
const UNITS = ["year", "quarter", "month", "week", "day", "hour", "minute", "second"];
provideFormat(
  "RelativeTimeFormat",
  formatsOf(format => (format.number = widthOf(format) + 4 * (format.choice("numeric", "always auto") > 0))),
  {
    format({ locale, number }, x, name) {
      const unit = UNITS.indexOf(textOnly(name).endsWith("s") ? textOnly(name).slice(0, -1) : textOnly(name));
      if (unit >= 0 && isUpTo(Math.abs(numberOnly(x)), 999))
        return nativeText(Native.icuFormatRelative, locale, number & 3, number < 4, x, unit);
    },
  },
);
/** Up to the first that the engine will refuse. */
function itemsToFormat(source) {
  const items = [];
  for (const item of source) if (($push(items, item), typeof item !== "string")) break;
  return items;
}
