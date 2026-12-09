// Writes lib/usual/intl-*.txt and clocks*.txt: what `Intl` says in some languages, for programs without an engine. `bun tools/usual-intl.ts`
import { readFileSync, writeFileSync } from "node:fs";

const LOCALES =
  "en-US en en-GB en-CA en-AU en-NZ en-IE en-IN en-ZA en-SG de-DE de de-AT de-CH fr-FR fr fr-CA fr-CH fr-BE es-ES es es-MX es-AR es-US it-IT it pt-BR pt pt-PT nl-NL nl nl-BE sv-SE sv da-DK da nb-NO nb no fi-FI fi pl-PL pl cs-CZ cs ru-RU ru uk-UA uk tr-TR tr ja-JP ja ko-KR ko zh-CN zh zh-TW hi-IN hi id-ID id".split(
    " ",
  );
const INTO = process.argv[2] ?? import.meta.dir + "/../lib/usual";
const CATEGORIES = ["one", "two", "few", "many", "other"] as const;

function mustLack(marks: string, all: string[]): string[] {
  for (const s of all) for (const c of marks + "\n") if (s.includes(c)) throw new Error(`${JSON.stringify(s)} has ${c}`);
  return all;
}

/** Those that say the same share a line. */
function write(name: string, make: (locale: string) => string[], before: string[] = []): void {
  const lines = new Map<string, string[]>();
  if (process.argv[3] !== undefined && process.argv[3] !== name) return;
  for (const locale of LOCALES) {
    const text = mustLack("|", make(locale)).join("|");
    lines.set(text, [...(lines.get(text) ?? []), locale]);
  }
  const all = [...before, ...[...lines].map(([text, names]) => ` ${names.join(" ")} |${text}`)].join("\n") + "\n";
  writeFileSync(`${INTO}/intl-${name}.txt`, all);
  console.log(name, lines.size, Buffer.byteLength(all));
}

const DIGITS = ["integer", "group", "decimal", "fraction"];

/** `#` for the digits, `¤` for the currency, `-` for the sign */
function patternOf(parts: { type: string; value: string }[]): string {
  return parts.map((p, i) => (DIGITS.includes(p.type) ? (i > 0 && DIGITS.includes(parts[i - 1].type) ? "" : "#") : p.type === "currency" ? "¤" : p.type === "minusSign" ? "-" : p.value)).join("");
}

function number(locale: string, options: Intl.NumberFormatOptions, x: number): Intl.NumberFormatPart[] {
  return new Intl.NumberFormat(locale, options).formatToParts(x);
}

function part(parts: { type: string; value: string }[], type: string): string {
  return parts.find(p => p.type === type)!.value;
}

/** For each category that differs from the last, its first letter (`t` for two) and the text */
function byCategory(locale: string, samples: number[], make: (x: number) => string): string {
  const rules = new Intl.PluralRules(locale), found = new Map<string, string>();
  for (const x of samples) if (!found.has(rules.select(x))) found.set(rules.select(x), make(x));
  const other = found.get("other") ?? found.get("many")!;
  return mustLack("~;", [...CATEGORIES.filter(c => c !== "other" && found.has(c) && found.get(c) !== other).map(c => c[0] + found.get(c)), other]).join("~");
}

const SAMPLES = [1, 2, 3, 5, 1.5, 11, 21, 22, 25, 100, 101, 102, 105, 100.5, 10.5, 1000000];
const CURRENCIES = Intl.supportedValuesOf("currency");

function symbols(locale: string, currencyDisplay: "symbol" | "narrowSymbol", otherwise: (code: string) => string): string {
  const all = CURRENCIES.map(currency => [currency, part(number(locale, { style: "currency", currency, currencyDisplay }, 1), "currency")]);
  return mustLack(";", all.filter(([code, symbol]) => symbol !== otherwise(code)).map(([code, symbol]) => code + symbol)).join(";");
}

function compact(locale: string, options: Intl.NumberFormatOptions): string {
  const all: string[] = [];
  for (let power = 3; power < 20; power++) {
    const at = (x: number) => number(locale, { ...options, notation: "compact", maximumFractionDigits: 1, useGrouping: false }, x);
    const shift = power + 1 - part(at(2 * 10 ** power), "integer").length, low = 10 ** (power - shift);
    const samples = [1.5, ...SAMPLES].map(x => (power === 19 ? x * low : x)).filter(x => x >= low && x < low * 10), form = (x: number) => patternOf(at(Number(x + "e" + shift)));
    const exact = low === 1 && !form(1).includes("#") ? "1" + form(1) + "~" : "";
    all.push(shift === 0 ? "0" : shift.toString(36) + exact + byCategory(locale, [...samples, low * 2, low * 5, low * 1.5 + 0.5], form));
  }
  return all.join(";");
}

const euro = { style: "currency", currency: "EUR", currencyDisplay: "narrowSymbol" } as const;
const narrowInEnglish = new Map(CURRENCIES.map(currency => [currency, part(number("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" }, 1), "currency")]));
const digitsOf = (currency: string) => new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;

write(
  "numbers",
  locale => {
    const plain = number(locale, {}, -12345678.5), money = number(locale, euro, -12345678.5);
    const science = number(locale, { notation: "scientific" }, 1.5e-7);
    return [
      part(plain, "decimal") + part(plain, "group") + part(money, "decimal") + part(money, "group"),
      part(plain, "minusSign") + part(number(locale, { signDisplay: "always" }, 1), "plusSign"),
      (number(locale, {}, 1000).length === 1 ? "2" : "1") + [plain, money, number(locale, { ...euro, currencySign: "accounting" }, 12345678.5)].map(all => all.filter(p => p.type === "integer")[1].value.length).join(""),
      part(number(locale, {}, NaN), "nan"),
      part(science, "exponentSeparator"),
      ...[1, -1].map(x => patternOf(number(locale, {}, x))),
      ...[1, -1].map(x => patternOf(number(locale, { style: "percent" }, x))),
      ...[1, -1].map(x => patternOf(number(locale, euro, x))),
      ...[1, -1].map(x => patternOf(number(locale, { ...euro, currencySign: "accounting" }, x))),
      ...[1, -1].map(x => patternOf(number(locale, { ...euro, currencyDisplay: "code" }, x))),
      ...[1, -1].map(x => patternOf(number(locale, { ...euro, currencyDisplay: "code", currencySign: "accounting" }, x))),
      symbols(locale, "symbol", code => code),
      symbols(locale, "narrowSymbol", code => narrowInEnglish.get(code)!),
    ];
  },
  [CURRENCIES.filter(c => digitsOf(c) !== 2).map(c => c + digitsOf(c)).join(";"), symbols("en", "narrowSymbol", code => code)],
);

write("compact", locale => [compact(locale, {}), compact(locale, { compactDisplay: "long" }), compact(locale, euro)]);

const UNITS = [...Intl.supportedValuesOf("unit"), "kilometer-per-hour", "mile-per-hour", "meter-per-second", "mile-per-gallon", "liter-per-kilometer"];
write(
  "units",
  locale => {
    const widths = ["short", "long", "narrow"] as const, five = (unit: string, unitDisplay: (typeof widths)[number]) => patternOf(number(locale, { style: "unit", unit, unitDisplay }, 5));
    const own = widths.map(unitDisplay => UNITS.map(unit => byCategory(locale, SAMPLES, x => patternOf(number(locale, { style: "unit", unit, unitDisplay }, x)))).join(";"));
    return [...own, ...widths.map(width => Intl.supportedValuesOf("unit").map(unit => five("bit-per-" + unit, width).replace(five("bit", width), "#")).join(";"))];
  },
  [UNITS.join(";")],
);

const WIDTHS = ["long", "short", "narrow"] as const;
write("lists", locale =>
  (["conjunction", "disjunction", "unit"] as const).flatMap(type =>
    WIDTHS.map(style => {
      const between = (items: string[]) => new Intl.ListFormat(locale, { type, style }).format(items).split("0");
      const [before, start, middle, end, after] = between(["0", "0", "0", "0"]), two = between(["0", "0"]);
      return mustLack(";", [before, start, middle, end, after, ...two]).join(";");
    }),
  ),
);

const SPANS = ["year", "quarter", "month", "week", "day", "hour", "minute", "second"] as const;
write("relative", locale =>
  WIDTHS.flatMap(style =>
    SPANS.map(unit => {
      const always = new Intl.RelativeTimeFormat(locale, { style }), auto = new Intl.RelativeTimeFormat(locale, { style, numeric: "auto" });
      const counted = [1, -1].map(sign => byCategory(locale, SAMPLES, x => patternOf(always.formatToParts(sign * x, unit))));
      return [...counted, ...mustLack(";", [-2, -1, 0, 1, 2].map(x => (auto.format(x, unit) === always.format(x, unit) ? "" : auto.format(x, unit))))].join(";");
    }),
  ),
);

const NAMED = [undefined, "long", "short", "narrow"] as const, COUNTED = [undefined, "numeric", "2-digit"] as const, MONTHS = [...COUNTED, "long", "short", "narrow"] as const;
const CYCLES = [{ hourCycle: "h12" }, { hourCycle: "h23" }] as const;
const STYLES = [undefined, "full", "long", "medium", "short"] as const;
const EXTRAS = [{ timeZoneName: "short" }, { timeZoneName: "long" }, { timeZoneName: "shortOffset" }, { timeZoneName: "longOffset" }, { fractionalSecondDigits: 1 }] as const;
const WHEN = Date.UTC(2001, 1, 3, 4, 5, 6);

const dates = NAMED.flatMap(weekday => COUNTED.flatMap(year => MONTHS.flatMap(month => COUNTED.map(day => ({ weekday, year, month, day })))));
const hours = [{}, ...CYCLES.flatMap(cycle => COUNTED.slice(1).map(hour => ({ ...cycle, hour })))];
const times = hours.flatMap(hour => COUNTED.flatMap(minute => COUNTED.map(second => ({ ...hour, minute, second }))));
const nth = (all: string[], s: string): number => (all.includes(s) ? all.indexOf(s) : all.push(s) - 1);
const LETTERS = { year: "y", month: "M", day: "d", hour: "h", minute: "m", second: "s" };

write("dates", locale => {
  const tables: string[] = [], patterns: string[] = [""];
  const table = (f: Intl.DateTimeFormat, type: string, count: number, when: (i: number) => number): string =>
    String.fromCharCode(97 + nth(tables, mustLack(";", Array.from({ length: count }, (_, i) => part(f.formatToParts(when(i)), type))).join(";")));
  /** A field is `{`, a letter, and its width or the letter of a table */
  const pattern = (options: Intl.DateTimeFormatOptions): string => {
    const f = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
    return f.formatToParts(WHEN).map(({ type, value }) => {
      const isNumber = /^\d+$/.test(value);
      if (type === "literal") return mustLack("{;", [value])[0];
      if (type === "month" && !isNumber) return "{N" + table(f, type, 12, i => Date.UTC(2001, i, 3));
      if (type === "weekday") return "{E" + table(f, type, 7, i => Date.UTC(2001, 3, 1 + i));
      if (type === "dayPeriod") return "{P" + table(f, type, 24, i => Date.UTC(2001, 1, 3, i, 5, 6));
      if (type === "timeZoneName") return value === "UTC" || options.timeZoneName !== undefined ? "{zs" : "{zl";
      if (type === "fractionalSecond") return "{f1";
      if (type === "era") return mustLack("{;", [value])[0];
      if (!isNumber) throw new Error(locale + " " + type + " " + value);
      return "{" + LETTERS[type] + (value.length === 4 ? 1 : value.length);
    }).join("");
  };
  const mark = (s: string): string => String.fromCharCode(0x100 + nth(patterns, s));
  const cycles = [{}, { hour12: true }, { hour12: false }].map(o => new Intl.DateTimeFormat(locale, { ...o, hour: "numeric" }).resolvedOptions().hourCycle).join("");
  const isEmpty = (o: object) => Object.entries(o).every(([key, value]) => value === undefined || key === "hourCycle");
  const odd: string[] = [];
  /** The patterns of each alone, how they are put together, and where that is not so */
  const both = (first: object[], second: object[], tag: string): string[] => {
    const a = first.map(o => (isEmpty(o) ? "" : pattern(o))), b = second.map(o => (isEmpty(o) ? "" : pattern(o)));
    const glues = first.map((o, i) => {
      if (a[i] === "") return "";
      const wholes = second.map((p, k) => (b[k] === "" ? "" : pattern({ ...o, ...p }))), counts = new Map<string, number>();
      wholes.forEach((whole, k) => {
        const glue = whole.replace(a[i], "{D").replace(b[k], "{T");
        if (b[k] !== "" && glue.split("{").length === 3 && glue.includes("{D") && glue.includes("{T")) counts.set(glue, (counts.get(glue) ?? 0) + 1);
      });
      const glue = [...counts].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "{D{T";
      wholes.forEach((whole, k) => b[k] !== "" && whole !== glue.replace("{D", a[i]).replace("{T", b[k]) && odd.push(tag + String.fromCharCode(0x100 + i, 0x100 + k) + mark(whole)));
      return glue;
    });
    return [a.map(mark).join(""), b.map(mark).join(""), glues.map(mark).join("")];
  };
  const fields = both(dates, times, "f");
  const styles = both(STYLES.map(dateStyle => ({ dateStyle })), CYCLES.flatMap(cycle => STYLES.map(timeStyle => ({ ...cycle, timeStyle }))), "s");
  /** With the name of the zone or parts of a second: times alone, and what follows a date alone. Only the usual ones are looked at together. */
  const extras = EXTRAS.map((extra, nth) => {
    const alone = times.map(o => (isEmpty(o) || (nth === 4 && o.second === undefined) ? "" : pattern({ ...o, ...extra })));
    const plain = { year: "numeric", month: "numeric", day: "numeric" } as const, afterDate = nth === 4 ? "" : pattern({ ...plain, ...extra }).replace(pattern(plain), "{D");
    dates.forEach((o, i) => {
      if (o.weekday === "narrow" || o.year === "2-digit" || o.month === undefined || o.month === "narrow" || o.day === undefined) return;
      const date = patterns[fields[0].charCodeAt(i) - 0x100], glue = patterns[fields[2].charCodeAt(i) - 0x100];
      times.forEach((p, k) => {
        if (k === 0 ? nth === 4 : k < 9 || p.minute === undefined || alone[k] === "") return;
        const whole = pattern({ ...o, ...p, ...extra });
        if (whole !== (k === 0 ? afterDate : glue).replace("{D", date).replace("{T", alone[k])) odd.push(nth + String.fromCharCode(0x100 + i, 0x100 + k) + mark(whole));
      });
    });
    return mark(afterDate) + alone.slice(1).map(mark).join("");
  });
  const inZone = (timeZone: string, timeZoneName: "long" | "short" | "shortOffset" | "longOffset") => part(new Intl.DateTimeFormat(locale, { timeZone, timeZoneName }).formatToParts(WHEN), "timeZoneName");
  const zones = [inZone("UTC", "long"), inZone("UTC", "shortOffset"), inZone("UTC", "longOffset"), inZone("Asia/Kolkata", "shortOffset"), inZone("America/St_Johns", "longOffset"), inZone("+00:00", "short"), inZone("+00:00", "long")];
  if (odd.length > 0) console.log(locale, odd.length, "odd");
  return [...fields, ...styles, ...extras, odd.join(""), patterns.join(";"), tables.join("~"), mustLack(";", zones).join(";"), cycles];
});

/** By the largest field that differs: year, month, day, half of the day, hour, minute, second */
const ENDS = [[2002, 2, 4, 5, 6, 7], [2001, 2, 4, 5, 6, 7], [2001, 1, 4, 5, 6, 7], [2001, 1, 3, 17, 6, 7], [2001, 1, 3, 5, 6, 7], [2001, 1, 3, 4, 6, 7], [2001, 1, 3, 4, 5, 7]];
const SIDES = { startRange: "{<0", shared: "{=0", endRange: "{>0" };

/** The first pattern is for what is not known, the second for what looks like a single date. */
write("ranges", locale => {
  const line = readFileSync(`${INTO}/intl-dates.txt`, "utf8").split("\n").find(it => it.split("|")[0].includes(` ${locale} `))!.split("|").slice(1);
  const tables = line[13].split("~"), known = tables.length, patterns = ["", "="];
  const moved = (time: number, unit: string, by: number) => {
    const d = new Date(time);
    return unit === "month" ? d.setUTCMonth((d.getUTCMonth() + by) % 12) : d.setUTCDate(d.getUTCDate() + by);
  };
  const pattern = (options: Intl.DateTimeFormatOptions, differs: number): string => {
    const f = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }), end = Date.UTC(...(ENDS[differs] as [number])), parts = f.formatRangeToParts(WHEN, end);
    if (parts.map(p => p.value).join("").replace(/[\u202f\u2009]/g, " ") !== f.formatRange(WHEN, end)) throw new Error(locale + " " + f.formatRange(WHEN, end));
    if (parts.every(p => p.source === "shared")) return f.format(WHEN) === f.formatRange(WHEN, end) ? "=" : "";
    const table = (at: number, count: number, placeOf: (d: Date) => number): string => {
      const all: string[] = [];
      for (let by = 0; by < count; by++) {
        const [a, b] = [WHEN, end].map(time => moved(time, parts[at].type, by));
        all[placeOf(new Date(parts[at].source === "endRange" ? b : a))] = f.formatRangeToParts(a, b)[at].value;
      }
      return String.fromCharCode(97 + nth(tables, mustLack(";~", all).join(";")));
    };
    let side = "shared", isOdd = false;
    const all = parts.map(({ type, value, source }, at) => {
      const head = source === side ? "" : SIDES[(side = source)], isNumber = /^\d+$/.test(value);
      if (type === "literal" || type === "era") return head + mustLack("{;", [value])[0];
      if (type === "month" && !isNumber) return head + "{N" + table(at, 12, d => d.getUTCMonth());
      if (type === "weekday") return head + "{E" + table(at, 7, d => d.getUTCDay());
      if (type === "timeZoneName") return head + (value === "UTC" ? "{zs" : "{zl");
      if (type === "dayPeriod") {
        const found = tables.findIndex(it => it.split(";").length === 24 && [...Array(24).keys()].every(hour => it.split(";")[hour] === part(f.formatToParts(Date.UTC(2001, 1, 3, hour, 5, 6)), type)));
        isOdd ||= found < 0 || tables[found].split(";")[new Date(source === "endRange" ? end : WHEN).getUTCHours()] !== value;
        return head + "{P" + String.fromCharCode(97 + found);
      }
      isOdd ||= !isNumber;
      return head + "{" + LETTERS[type] + (value.length === 4 ? 1 : value === "17" ? part(parts, type).length : value.length);
    });
    return isOdd ? "" : all.join("");
  };
  const mark = (s: string): string => String.fromCharCode(0x100 + nth(patterns, s)), each = (count: number, make: (i: number) => string) => Array.from({ length: count }, (_, i) => make(i));
  const isUsual = (o: (typeof dates)[0]) => o.weekday !== "narrow" && o.month !== "narrow" && (o.year ?? o.month ?? o.day ?? o.weekday) !== undefined;
  const ofTimes = times.map((o, k) => each(7, differs => (k === 0 ? "" : pattern(o, differs))));
  const inner = ofTimes.map(all => /\{[hP].*?(?=\{=0)/.exec(all[2])?.[0] ?? ""), fits = times.map((p, k) => k >= 9 && p.minute !== undefined);
  /** With `{T` for the time, or for both of them on the same day. It is what most times agree on, the others do not fit. */
  const around = (o: (typeof dates)[0], differs: number, hasSeconds: boolean): string => {
    if (!isUsual(o) || o.year === "2-digit" || o.month === undefined || o.day === undefined) return "";
    const found: [number, string][] = [];
    times.forEach((p, k) => {
      if (k < 9 || p.minute === undefined || (p.second !== undefined) !== hasSeconds) return;
      for (const now of differs < 3 ? [differs] : [3, 4, 5, 6]) {
        const whole = pattern({ ...o, ...p }, now), time = differs < 3 ? inner[k] : ofTimes[k][now];
        if (time !== "=" || whole !== "=") found.push([k, time !== "" && whole.includes(time) ? whole.replaceAll(time, "{T") : ""]);
      }
    });
    const most = [...Map.groupBy(found, it => it[1])].sort((x, y) => y[1].length - x[1].length)[0][0];
    for (const [k, glue] of found) fits[k] &&= glue === most;
    return most;
  };
  const styles = STYLES.flatMap(dateStyle => CYCLES.flatMap(cycle => STYLES.map(timeStyle => ({ dateStyle, ...cycle, timeStyle }))));
  const fields = [
    dates.flatMap(o => each(3, differs => (isUsual(o) ? pattern(o, differs) : ""))),
    ofTimes.flat(),
    dates.flatMap(o => each(8, i => around(o, i >> 1, i % 2 === 1))),
    styles.flatMap(o => each(7, differs => ((o.dateStyle ?? o.timeStyle) === undefined ? "" : pattern(o, differs)))),
    inner,
  ].map(all => all.map(mark).join(""));
  return [...fields, fits.map(Number).join(""), patterns.join(";"), tables.slice(known).join("~")];
});

const ZONES = [...new Set([...Intl.supportedValuesOf("timeZone"), "Asia/Kolkata", "Europe/Kyiv", "Asia/Ho_Chi_Minh", "Asia/Kathmandu", "Asia/Yangon", "America/Argentina/Buenos_Aires", "Etc/GMT", "GMT"])];
const named = new Map<string, Intl.DateTimeFormat>();
function zoneName(locale: string, timeZone: string, timeZoneName: string, time: number): string {
  const key = locale + timeZone + timeZoneName;
  if (!named.has(key)) named.set(key, new Intl.DateTimeFormat(locale, { timeZone, timeZoneName } as object));
  return part(named.get(key)!.formatToParts(time), "timeZoneName");
}

/** For each zone, from which hour on it goes by which names at which offset. A name is known by where it has first been seen. */
function zoneLines(): { lines: string; seen: [string, number][] } {
  const seen: [string, number][] = [], names: string[] = [], FROM = Date.UTC(1990, 0, 1), TO = Date.UTC(2038, 0, 1), STEP = 14 * 864e5;
  const look = (zone: string, time: number): [string, string] => [zoneName("en", zone, "longOffset", time).slice(3), ["long", "short"].flatMap(how => ["en", "en-GB", "de", "pt"].map(locale => zoneName(locale, zone, how, time))).join("|")];
  const lines = ZONES.map(zone => {
    const spans: [number, Map<string, number>][] = [[FROM, new Map()]];
    for (let time = FROM; time < TO; time += STEP) {
      const [offset, name] = look(zone, time), fits = (at: [string, string]) => names[spans.at(-1)![1].get(at[0]) ?? -1] === at[1];
      if (spans.at(-1)![1].has(offset) && !fits([offset, name])) {
        let [low, high] = [time - STEP, time];
        while (high - low > 36e5) fits(look(zone, Math.floor((low + high) / 72e5) * 36e5)) ? (low = Math.floor((low + high) / 72e5) * 36e5) : (high = Math.floor((low + high) / 72e5) * 36e5);
        spans.push([high, new Map()]);
      }
      if (!names.includes(name)) seen.push([zone, time]);
      spans.at(-1)![1].set(offset, nth(names, name));
    }
    return zone + spans.map(([from, all]) => " " + (from / 36e5).toString(36) + [...all].map(([offset, name]) => `,${offset || "+00:00"}=${name.toString(36)}`).join("")).join("");
  });
  return { lines: lines.join(";"), seen };
}

if ((process.argv[3] ?? "zones") === "zones") {
  const { lines, seen } = zoneLines();
  /** Empty if it is the offset */
  const names = (locale: string, how: string) => mustLack(";", seen.map(([zone, time]) => (zoneName(locale, zone, how, time) === zoneName(locale, zone, how + "Offset", time) ? "" : zoneName(locale, zone, how, time)))).join(";");
  write("zones", locale => [names(locale, "short"), names(locale, "long")], [lines]);
}

/** What `Date.prototype.toString` calls them, in winter and in summer. Those whose summers depend on who has written the files are left out. */
if ((process.argv[3] ?? "clocks") === "clocks") {
  const lines = new Map<string, string[]>(), alike = new Map<string, string[]>(), sums: string[] = [], apart = readFileSync("/usr/share/zoneinfo/zone1970.tab", "utf8").split(/\s/);
  for (const zone of Intl.supportedValuesOf("timeZone")) {
    process.env.TZ = zone;
    const history = Array.from({ length: 237 * 12 }, (_, i) => +new Date(1800, i, 15)).join();
    alike.set(history, [...(alike.get(history) ?? []), zone]);
    const all = Array.from({ length: 137 * 12 }, (_, i) => new Date(Date.UTC(1900, i, 15))).map(it => [/\((.*)\)/.exec(String(it))![1], it.getTimezoneOffset()] as const);
    const turn = all.findLastIndex((it, i) => i > 0 && it[0] !== all[i - 1][0] && it[1] !== all[i - 1][1]), both = turn < 0 ? [all[0]] : all.slice(turn - 1, turn + 1).sort((a, b) => b[1] - a[1]);
    const text = /Dublin|Casablanca|El_Aaiun|Windhoek|Prague|Bratislava/.test(zone) ? "" : both.map(([name]) => (/^GMT([+-]|$)/.test(name) ? "" : name)).join("|");
    lines.set(text, [...(lines.get(text) ?? []), zone]);
    let sum = 0;
    for (const c of zone) sum = Math.imul(sum ^ c.charCodeAt(0), 16777619);
    const ofName = sum, short = (n: number) => ((n >>> 0) % 36 ** 3).toString(36).padStart(3, "0");
    for (let day = -25567; day < 24800; day += day < 0 ? 30 : 7) {
      const it = new Date(day * 864e5), offset = Date.UTC(it.getFullYear(), it.getMonth(), it.getDate(), it.getHours(), it.getMinutes(), it.getSeconds()) - +it;
      sum = Math.imul(sum ^ (offset + Number(text.split("|")[0] !== "" && !String(it).includes(`(${both[0][0]})`))), 16777619);
    }
    sums.push(short(ofName) + short(sum));
  }
  const merged = [...alike.values()].filter(all => all.length > 1 && all.filter(it => apart.includes(it)).length === 1);
  writeFileSync(`${INTO}/clocks-alike.txt`, merged.map(all => ` ${all.filter(it => !apart.includes(it)).join(" ")} |${all.find(it => apart.includes(it))}\n`).join("") + ` ${sums.join(" ")} \n`);
  writeFileSync(`${INTO}/clocks.txt`, [...lines].map(([text, zones]) => ` ${zones.join(" ")} |${text}|\n`).join(""));
}

const pairs = (locale: string, type: "region" | "language" | "currency" | "script", codes: string[]) => {
  const names = new Intl.DisplayNames(locale, { type, fallback: "none" });
  return mustLack(";=", codes.map(code => names.of(code) ?? "")).join(";");
};
const ALPHABET = [..."abcdefghijklmnopqrstuvwxyz"], TWO = ALPHABET.flatMap(a => ALPHABET.map(b => a + b)), isNamed = (type: "region" | "language", code: string) => pairs("en", type, [code]) !== "";
const REGIONS = [...TWO.map(it => it.toUpperCase()), ...Array.from({ length: 420 }, (_, i) => `${i}`.padStart(3, "0"))].filter(code => isNamed("region", code));
const LANGUAGES = [...new Set([...TWO.filter(code => isNamed("language", code)), ...LOCALES, "zh-Hans", "zh-Hant", "es-419", "fil", "yue", "haw", "gsw"])];
const SCRIPTS = "Latn Cyrl Arab Hans Hant Hebr Grek Deva Jpan Kore Thai Hira Kana Hang Beng Taml Armn Geor Ethi".split(" ");
write(
  "names",
  locale => [pairs(locale, "region", REGIONS), pairs(locale, "language", LANGUAGES), pairs(locale, "currency", CURRENCIES), pairs(locale, "script", SCRIPTS)],
  [REGIONS, LANGUAGES, CURRENCIES, SCRIPTS].map(all => all.join(";")),
);

const COMMON = "USD EUR GBP JPY CNY CHF CAD AUD NZD SEK NOK DKK PLN CZK HUF RUB UAH TRY INR IDR KRW BRL MXN ARS ZAR SGD HKD TWD THB ILS AED SAR EGP NGN KES PHP VND MYR CLP COP PEN RON BGN ISK KWD BHD".split(" ");
write(
  "currencies",
  locale => COMMON.map(currency => byCategory(locale, [...SAMPLES, 0, 0.5], x => number(locale, { style: "currency", currency, currencyDisplay: "name", minimumFractionDigits: 0 }, x).map((p, i, all) => (DIGITS.includes(p.type) ? patternOf([p]).repeat(+!DIGITS.includes(all[i - 1]?.type)) : p.value)).join(""))),
  [COMMON.join(";")],
);

/** What is between two numbers, what says "about", and the category of a range by those of its ends */
write("spans", locale => {
  const rules = new Intl.PluralRules(locale), samples = new Map([0, 0.5, ...SAMPLES].reverse().map(x => [rules.select(x), x]));
  const all = [...samples].flatMap(([a, x]) => [...samples].map(([b, y]) => `${a}-${b}=${rules.selectRange(x, y)}`));
  return [new Intl.NumberFormat(locale).formatRange(1, 2).slice(1, -1), new Intl.NumberFormat(locale).formatRange(1, 1).slice(0, -1), all.join(";"), ...(["cardinal", "ordinal"] as const).map(type => new Intl.PluralRules(locale, { type }).resolvedOptions().pluralCategories.join(";")), new Intl.Locale(locale).maximize().toString()];
});

if ((process.argv[3] ?? "known") === "known") {
  const canonical = (tag: string) => Intl.getCanonicalLocales(tag)[0], THREE = TWO.flatMap(a => ALPHABET.map(b => a + b)), PLACES = [...TWO.map(it => it.toUpperCase()), ...Array.from({ length: 1000 }, (_, i) => `${i}`.padStart(3, "0"))];
  const SERVICES = [Intl.NumberFormat, Intl.DateTimeFormat, Intl.PluralRules, Intl.ListFormat, Intl.RelativeTimeFormat, Intl.Collator, Intl.Segmenter, Intl.DisplayNames];
  const spoken = [...TWO, ...THREE].filter(it => canonical(it) === it), support = (it: string) => SERVICES.filter(service => service.supportedLocalesOf(it).length > 0).length;
  const supported = spoken.filter(it => support(it) === SERVICES.length), places = PLACES.filter(it => isNamed("region", it) && canonical("und-" + it) === "und-" + it);
  const week = (it: string) => Object.values((new Intl.Locale("und-" + it) as any).getWeekInfo()).flat().join("");
  const most = (it: string) => new Intl.Locale(it).maximize().toString(), follows = (it: string, more: string) => most(it).split("-").with(more.length === 4 ? 1 : 2, more).join("-");
  /** With a region or a script, only what does not follow from the language */
  const tags = [...supported, ...supported.flatMap(it => [...places, ...SCRIPTS].filter(more => most(it + "-" + more) !== follows(it, more)).map(more => it + "-" + more))];
  /** Empty if more than the part itself changes, or if it depends on the rest */
  const renamed = (all: string[], before: string[], now: (tag: string) => string) => all.map(it => [it, ...new Set(before.map(first => now(canonical(first + it))))]).filter(it => it[0] !== it[1]).map(it => it[0] + "=" + (it.length > 2 || it[1].includes("-") ? "" : it[1]));
  const lines = {
    languages: renamed([...TWO, ...THREE], [""], it => it),
    regions: renamed(PLACES, ["und-", "ru-", "hy-", "sr-", "nl-", "sk-"], it => it.split("-")[1]),
    aliased: "yes gregorian ethiopic-amete-alem islamicc phonebook traditional dictionary gb2312han big5han primary tertiary".split(" "),
    likely: tags.map(it => it + "=" + most(it)),
    parts: [...places, ...SCRIPTS],
    leftwards: [...new Set(spoken.map(most).filter(it => (new Intl.Locale(it) as any).getTextInfo().direction === "rtl").map(it => it.split("-")[1]))].filter(Boolean),
    weeks: places.filter(it => week(it) !== "167").map(it => it + "=" + week(it)),
    supported,
    partly: spoken.filter(it => support(it) > 0 && support(it) < SERVICES.length),
    ...Object.fromEntries((["calendar", "collation", "currency", "numberingSystem", "timeZone", "unit"] as const).map(key => [key, Intl.supportedValuesOf(key)])),
  };
  writeFileSync(`${INTO}/intl-known.txt`, Object.entries(lines).map(([name, all]) => name + " " + all.join(";") + "\n").join(""));
}

if (process.argv[3] === undefined || process.argv[3] === "tags") {
  const systems = Intl.supportedValuesOf("numberingSystem"), digits = (it: string) => [..."0123456789"].map(c => new Intl.NumberFormat("en-u-nu-" + it).format(+c)).join("");
  const places = ["", ...[...TWO.map(it => it.toUpperCase()), "001", "150", "419"].map(it => "-" + it)], there = (of: any, tags: string[]) => ` ${tags.filter(it => new of(it).resolvedOptions().locale === it).join(" ")} `;
  const lines = [...new Set(LOCALES.map(it => it.split("-")[0]))].map(it => {
    const tags = ["", "-Latn", "-Cyrl", "-Hans", "-Hant"].filter(script => Intl.NumberFormat.supportedLocalesOf(it + script).length > 0).flatMap(script => places.map(place => it + script + place));
    return ` ${it} |${there(Intl.NumberFormat, tags)}|${there(Intl.Collator, tags)}`;
  });
  const simple = systems.filter(it => digits(it).length === 10 && !it.startsWith("arab"));
  const heads = [[...TWO, ...TWO.flatMap(a => ALPHABET.map(b => a + b))].filter(it => [Intl.NumberFormat, Intl.PluralRules, Intl.Collator].some(of => of.supportedLocalesOf(it).length > 0)), systems, simple.map(it => it + "=" + digits(it))];
  writeFileSync(`${INTO}/intl-tags.txt`, [...heads.map(it => `- ${it.join(" ")} `), ...lines].join("\n") + "\n");
}
