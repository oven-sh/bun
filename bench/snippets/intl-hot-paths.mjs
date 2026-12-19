// Repeated calls of what reaches ICU, with arguments that change, each case in a process of its own.
//
//   bun intl-hot-paths.mjs main=<executable> branch=<executable> node=node
//
// The other columns are compared with the first. A column can name several builds of the same source, with commas between
// them: the order in which functions are linked moves a case by more than most changes do.
//
//   FILTER=<regex>   the cases to run
//   RUNS=<count>     processes for each case and build
//   JOBS=<count>     processes at a time
//   MS=<count>       milliseconds to measure, after half as many to warm up. One more process finds out how many calls
//                    the first build makes, and the others make as many unless that takes under half or over twice as long
//   FIRST=<counts>   instead: the time of the first so many calls of the process, such as 1,10,100, in the time zone of
//                    the machine. Each column gets RUNS processes for each of 16 or more states of Bun's heap
//   APART=1          with FIRST: without the calls up to the count before, so that the first call hides no later one
import { execFile } from "node:child_process";
import { once as nextEvent } from "node:events";
import { mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { domainToASCII, domainToUnicode, fileURLToPath } from "node:url";
import { inspect, promisify } from "node:util";
import { isMainThread, parentPort, threadId, Worker, workerData } from "node:worker_threads";

const randomFrom = state => limit => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 8) % limit;

// The call in which a size of block reaches a new page has a page fault more. malloc does not touch a zeroed block.
if (process.env.HEAP && process.versions.bun) {
  const [random, kept] = [randomFrom(Number(process.env.HEAP) + threadId), (globalThis.kept = [])];
  for (let size = 8; size <= 4096; size += Math.max(8, size >> 3)) {
    for (let left = random(16384); (left -= size) > 0;) kept.push(new Uint8Array(new ArrayBuffer(size)).fill(1));
  }
}

const sentences = {
  en: "All human beings are born free and equal in dignity and rights. They are endowed with reason and conscience. ",
  fr: "Où l'été dernier, près de la forêt, Éloïse a goûté un pâté créé à Besançon. ",
  vi: "Tất cả mọi người sinh ra đều được tự do và bình đẳng về nhân phẩm và quyền lợi. ",
  ru: "Все люди рождаются свободными и равными в своем достоинстве и правах. ",
  el: "Η γρήγορη καφετιά αλεπού πηδά πάνω από τον τεμπέλη σκύλο. ",
  ar: "يولد جميع الناس أحرارًا متساوين في الكرامة والحقوق. ",
  hi: "सभी मनुष्यों को गौरव और अधिकारों के मामले में जन्मजात स्वतन्त्रता और समानता प्राप्त है। ",
  ko: "모든 인간은 태어날 때부터 자유로우며 그 존엄과 권리에 있어 동등하다. ",
  ja: "今日はいい天気ですね。東京タワーまで歩いて行きましょう。",
  zh: "人人生而自由，在尊严和权利上一律平等。他们赋有理性和良心。",
  th: "เป็นมนุษย์สุดประเสริฐเลิศคุณค่ากว่าบรรดาฝูงสัตว์เดรัจฉาน",
  lo: "ມະນຸດເກີດມາມີສິດເສລີພາບ ແລະ ສະເໝີໜ້າກັນໃນທາງກຽດຕິສັກ",
  km: "មនុស្សទាំងអស់កើតមកមានសេរីភាពនិងសមភាព",
  my: "လူတိုင်းသည် တူညီလွတ်လပ်သော ဂုဏ်သိက္ခာဖြင့် လည်းကောင်း",
};
const withoutSpaces = ["ja", "zh", "th", "lo", "km", "my"];
const sorted = ["de", "sv", "pl", "cs", "tr", "uk", "he", "dz", "zh-TW", ...Object.keys(sentences)];
const normalized = ["en", "fr", "vi", "el", "ko", "ja"];
const hosts = ["bücher", "例え", "пример", "مثال", "παράδειγμα", "उदाहरण", "실례", "ตัวอย่าง"].map(
  it => it + ".example",
);

/** All executables get the same, whatever their version of ICU, and do not have to call ICU to make them. */
function makeInputs() {
  const random = randomFrom(1);
  const some = (count, make) => Array.from({ length: count }, make);
  const letters = some(26, (_, i) => String.fromCharCode(65 + i));
  const names = type => new Intl.DisplayNames("en", { type, fallback: "none" });
  const file = readFileSync(new URL("../../test/js/web/intl/icu-locales.txt", import.meta.url), "utf8");
  const locales = file.split(/\r?\n/).filter(tag => /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-\d{3})?$/.test(tag));
  const codes = {
    region: letters.flatMap(a => letters.map(b => a + b)).filter(code => names("region").of(code)),
    language: locales,
    currency: Intl.supportedValuesOf("currency"),
    script: ["Latn", "Cyrl", "Grek", "Arab", "Hebr", "Deva", "Thai", "Hans", "Hant", "Jpan", "Kore", "Ethi", "Geor"],
    calendar: Intl.supportedValuesOf("calendar"),
    dateTimeField: ["era", "year", "quarter", "month", "weekOfYear", "weekday", "day", "hour", "minute", "second"],
  };
  const words = {};
  for (const locale of sorted) {
    const of = type => codes[type].map(code => new Intl.DisplayNames(locale, { type, fallback: "none" }).of(code));
    const all = [...new Set([...of("region"), ...of("language"), ...of("currency")].filter(Boolean))];
    words[locale] = some(1024, () => all[random(all.length)]);
  }
  for (const [name, first, count] of [
    ["Han", 0x4e00, 0x5200],
    ["rare Han", 0x20000, 0xa6e0],
    ["Hangul", 0xac00, 11172],
    ["emoji", 0x1f300, 0x350],
    ["symbols", 0x2190, 0x900],
    ["many scripts", 0x250, 0x1b00],
    ["Adlam", 0x1e900, 0x44],
  ]) {
    words[name] = some(1024, () => String.fromCodePoint(...some(1 + random(3), () => first + random(count))));
  }
  const respell = (all, change) => {
    const changed = all.filter(word => change(word) !== word);
    return [changed, changed.map(change)];
  };
  const ligatures = words.en.map(word => word.replace(/[aeiou]/g, vowel => "ĳﬃǆ½㎒"["aeiou".indexOf(vowel)]));
  const normalize = form =>
    Object.fromEntries(
      normalized.map(locale => {
        // The first call has to reach ICU.
        const first = words[locale].find(word => word.normalize("NFD") !== word);
        return [locale, words[locale].with(0, first).map(word => word.normalize(form))];
      }),
    );
  return {
    codes,
    locales,
    words,
    spellings: {
      vi: respell(words.vi, word => word.normalize("NFD")),
      cs: respell(words.cs, word => word.replace(/[rsz]|c(?!h)/g, "$&\u0323\u0301")),
      he: respell(words.he, word => word.replace(/[א-ת]/g, "$&\u05bc\u05b8")),
      ligatures: respell(ligatures, word => word.normalize("NFKD")),
    },
    forms: { NFC: normalize("NFC"), NFD: normalize("NFD") },
    asciiHosts: hosts.map(domainToASCII),
    zones: Intl.supportedValuesOf("timeZone"),
    units: Intl.supportedValuesOf("unit"),
    systems: Intl.supportedValuesOf("numberingSystem"),
    numbers: some(256, () => ((random(2e6) - 5e5) * 10 ** random(6)) / 1000),
    counts: some(256, () => random(130)),
    times: some(256, () => Date.UTC(1990 + random(45), random(12), 1 + random(28), random(24), random(60), random(60))),
  };
}

const inputs = process.env.INPUTS ? JSON.parse(readFileSync(process.env.INPUTS, "utf8")) : makeInputs();
const { codes, locales, words, spellings, forms, asciiHosts, zones, units, systems, numbers, counts, times } = inputs;
/** The number of calls after which all arguments have had their turn. */
let period = 1;
const at = (list, i) => {
  if (list.length > period) period = list.length;
  return list[i % list.length];
};
const dates = times.map(time => new Date(time));
const timeZone = "America/Los_Angeles";
const few = ["en-US", "de-DE", "ja-JP", "ar-EG"];
const popular = [...few, "en-GB", "fr-FR", "es-ES", "es-MX", "pt-BR", "it-IT", "nl-NL", "sv-SE", "pl-PL", "ru-RU"];
popular.push("uk-UA", "tr-TR", "he-IL", "hi-IN", "th-TH", "vi-VN", "id-ID", "ko-KR", "zh-CN", "zh-TW");
// ICU drops what has not been used from caches with more than 1,000 entries.
const tooMany = ["", "-u-nu-latn", "-u-nu-arab", "-u-kn"].flatMap(keyword => locales.map(locale => locale + keyword));
const longText = (locale, all = words) => all[locale].slice(0, 400).join(withoutSpaces.includes(locale) ? "" : " ");
/** Resolves ropes. */
const flat = strings => JSON.parse(JSON.stringify(strings));
const count = segments => {
  let found = 0;
  for (const _ of segments) found++;
  return found;
};

/** By group and name: a function that returns what is measured, which gets the number of the call. */
const cases = {};
const add = (group, name, setUp) => (cases[`${group}: ${name}`] = setUp);
const now = () => performance.now() * 1e6;
/** With FIRST, the set-up counts as part of the first call, unless it starts the clock again. */
let started;
const startClock = () => (started = now());
const reuse = (service, locale, options, name, call) =>
  add(service, `${name} ${locale}`, () => call.bind(undefined, new Intl[service](locale, options)));

const numberStyles = {
  "decimal": {},
  "percent": { style: "percent" },
  "currency": { style: "currency", currency: "EUR" },
  "currency name": { style: "currency", currency: "USD", currencyDisplay: "name" },
  "compact": { notation: "compact" },
  "compact long": { notation: "compact", compactDisplay: "long" },
  "unit": { style: "unit", unit: "kilometer-per-hour", unitDisplay: "long" },
  "scientific": { notation: "scientific" },
};
const dateStyles = {
  "default": {},
  "medium": { dateStyle: "medium", timeStyle: "short" },
  "full": { dateStyle: "full", timeStyle: "full", timeZone },
  "fields": { weekday: "short", month: "long", day: "numeric", hour: "numeric" },
  "generic zone": { hour: "numeric", timeZoneName: "longGeneric", timeZone },
  "generic zone, UTC": { hour: "numeric", timeZoneName: "longGeneric", timeZone: "UTC" },
  "day period": { hour: "numeric", dayPeriod: "long" },
};
const timeUnits = ["second", "minute", "hour", "day", "week", "month", "quarter", "year"];
const duration = i => ({ days: at(counts, i), hours: at(counts, i + 1) % 24, minutes: at(counts, i + 2) % 60 });
const list = i => words.en.slice(i % 64, (i % 64) + 2 + (i % 4));

for (const locale of few) {
  for (const [name, options] of Object.entries(numberStyles)) {
    reuse("NumberFormat", locale, options, `format ${name}`, (it, i) => it.format(at(numbers, i)));
  }
  reuse("NumberFormat", locale, numberStyles.currency, "formatToParts", (it, i) => it.formatToParts(at(numbers, i)));
  reuse("NumberFormat", locale, numberStyles.unit, "formatRange", (it, i) => it.formatRange(i % 9, 9 + at(counts, i)));
  for (const [name, options] of Object.entries(dateStyles)) {
    reuse("DateTimeFormat", locale, options, `format ${name}`, (it, i) => it.format(at(times, i)));
  }
  reuse("DateTimeFormat", locale, dateStyles.full, "formatToParts", (it, i) => it.formatToParts(at(times, i)));
  reuse("DateTimeFormat", locale, dateStyles.medium, "formatRange", (it, i) =>
    it.formatRange(at(times, i), at(times, i) + at(counts, i) * 36e6),
  );
  for (const numeric of ["always", "auto"]) {
    reuse("RelativeTimeFormat", locale, { numeric }, `format ${numeric}`, (it, i) =>
      it.format((at(counts, i) % 7) - 3, at(timeUnits, i)),
    );
  }
  for (const type of ["conjunction", "unit"]) {
    reuse("ListFormat", locale, { type }, `format ${type}`, (it, i) => it.format(list(i)));
  }
  reuse("ListFormat", locale, {}, "formatToParts", (it, i) => it.formatToParts(list(i)));
  for (const style of ["long", "narrow", "digital"]) {
    reuse("DurationFormat", locale, { style }, `format ${style}`, (it, i) => it.format(duration(i)));
  }
  for (const [type, all] of Object.entries(codes)) {
    reuse("DisplayNames", locale, { type }, `of ${type}`, (it, i) => it.of(at(all, i)));
  }
}
for (const calendar of [
  "buddhist",
  "chinese",
  "coptic",
  "hebrew",
  "indian",
  "islamic-umalqura",
  "japanese",
  "persian",
]) {
  reuse("DateTimeFormat", "en-US", { calendar, dateStyle: "full" }, `format ${calendar}`, (it, i) =>
    it.format(at(times, i)),
  );
}
for (const locale of ["en", "ru", "ar", "cy"]) {
  reuse("PluralRules", locale, {}, "select", (it, i) => it.select(at(counts, i)));
  reuse("PluralRules", locale, { type: "ordinal" }, "select ordinal", (it, i) => it.select(at(counts, i)));
  reuse("PluralRules", locale, {}, "selectRange", (it, i) => it.selectRange(i % 5, 5 + at(counts, i)));
}

const collations = [
  ...sorted.map(locale => [locale, locale]),
  ...["en", "ja", "ko", "zh", "zh-TW", "zh-u-co-zhuyin"].map(locale => [locale, "Han"]),
  ...["en", "ko", "zh", "zh-TW"].map(locale => [locale, "rare Han"]),
  ...["en", "ko"].map(locale => [locale, "Hangul"]),
  ...["en", "en-u-co-emoji"].map(locale => [locale, "emoji"]),
  ["en", "symbols"],
  ["en", "many scripts"],
  ...["en", "ff-Adlm"].map(locale => [locale, "Adlam"]),
  ["de-u-co-phonebk", "de"],
  ["fr-CA", "fr"],
];
for (const [locale, text] of collations) {
  const all = words[text];
  reuse("Collator", locale, {}, `compare ${text} in`, (it, i) => it.compare(at(all, i), at(all, i + 1)));
  const parts = [0, 200, 400, 600, 800].map(start => all.slice(start, start + 200));
  reuse("Collator", locale, {}, `sort ${text} in`, (it, i) => at(parts, i).toSorted(it.compare));
  const [lower, upper] = ["q", "Q"].map(first => [first, ...parts[0]].join(" "));
  reuse("Collator", locale, {}, `compare long ${text} in`, it => it.compare(lower, upper));
}
// The same letters in two spellings, which are read to the end.
for (const [locale, name, text] of [
  ["en", "marks in order", "vi"],
  ["vi", "marks in order", "vi"],
  ["cs", "marks after contractions", "cs"],
  ["he", "marks out of order", "he"],
  ["en", "ligatures", "ligatures"],
]) {
  const [all, others] = spellings[text];
  reuse("Collator", locale, {}, `compare ${name} in`, (it, i) => it.compare(at(all, i), at(others, i)));
  const [left, right] = [all, others].map(list => list.slice(0, 200).join(" "));
  reuse("Collator", locale, {}, `compare long ${name} in`, it => it.compare(left, right));
}
for (const options of [{ numeric: true }, { sensitivity: "base" }, { ignorePunctuation: true }, { usage: "search" }]) {
  for (const locale of ["fr", "ru", "ja"]) {
    reuse("Collator", locale, options, `compare ${Object.entries(options)[0].join(" ")}`, (it, i) =>
      it.compare(at(words[locale], i), at(words[locale], i + 1)),
    );
  }
}
for (const [locale, prefix, zero] of [
  ["en", "report-", 0x30],
  ["fr", "résumé-", 0x30],
  ["ru", "отчёт-", 0x30],
  ["ar", "تقرير-", 0x660],
  ["ja", "報告書", 0xff10],
  ["ff-Adlm", "𞤆𞤵𞤤𞤢𞤪-", 0x1e950],
]) {
  for (const [name, all] of Object.entries({ counts, times })) {
    add("Collator", `sort ${name} as numbers ${locale}`, () => {
      const digits = number => String.fromCodePoint(...Array.from(String(number), digit => zero + Number(digit)));
      const files = flat(all.map(number => `${prefix}${digits(number)}.txt`));
      startClock();
      const { compare } = new Intl.Collator(locale, { numeric: true });
      return () => files.toSorted(compare);
    });
  }
}
for (const [locale, text] of [
  ["ru", "ru"],
  ["en", "Han"],
  ["ko", "Han"],
  ["en", "many scripts"],
]) {
  add("Collator", `compare ${text} in ${locale}, after all others`, () => {
    let others = "";
    for (let c = 0x33400; c >= 0xe000; c -= 32) others += String.fromCodePoint(c);
    for (const other of locales) {
      for (const collation of ["default", "emoji", "stroke", "unihan", "zhuyin"]) {
        new Intl.Collator(other.split("-")[0], { collation }).compare("a" + others, "A" + others);
      }
    }
    startClock();
    const [{ compare }, all] = [new Intl.Collator(locale), words[text]];
    return i => compare(at(all, i), at(all, i + 1));
  });
}
for (const text of ["ru", "ar", "ja", "Han", "emoji", "rare Han", "many scripts"]) {
  add("Collator", `compare ${text} in en, after other text`, () => {
    const [{ compare }, all] = [new Intl.Collator("en"), words[text]];
    words.el.toSorted(compare);
    startClock();
    return i => compare(at(all, i), at(all, i + 1));
  });
}

for (const [locale, sentence] of Object.entries(sentences)) {
  const text = longText(locale);
  for (const granularity of ["grapheme", "word", "sentence"]) {
    reuse("Segmenter", locale, { granularity }, `${granularity} short`, it => count(it.segment(sentence)));
    reuse("Segmenter", locale, { granularity }, `${granularity} long`, it => count(it.segment(text)));
  }
}
for (const text of ["Han", "rare Han", "emoji", "many scripts"]) {
  const all = words[text].join("");
  for (const granularity of ["grapheme", "word"]) {
    reuse("Segmenter", "zh", { granularity }, `${granularity} ${text} in`, it => count(it.segment(all)));
  }
}
for (const locale of withoutSpaces) {
  reuse("Segmenter", locale, { granularity: "word" }, "word names", (it, i) => count(it.segment(at(words[locale], i))));
  reuse("Segmenter", locale, { granularity: "word" }, "containing", (it, i) =>
    it.segment(sentences[locale]).containing(i % 24),
  );
}

for (const method of [
  "maximize",
  "minimize",
  "getCalendars",
  "getCollations",
  "getHourCycles",
  "getNumberingSystems",
]) {
  add("Locale", method, () => i => new Intl.Locale(at(popular, i))[method]());
}
for (const method of ["getTextInfo", "getTimeZones", "getWeekInfo"]) {
  add("Locale", method, () => i => new Intl.Locale(at(popular, i))[method]());
}
add("Locale", "getCanonicalLocales", () => i => Intl.getCanonicalLocales(at(locales, i)));
add("Locale", "getCanonicalLocales, alias", () => () => Intl.getCanonicalLocales("SH-latn-rs-u-CA-islamicc"));
add("Locale", "supportedLocalesOf", () => i => Intl.DateTimeFormat.supportedLocalesOf(at(locales, i)));
for (const key of ["calendar", "collation", "currency", "numberingSystem", "timeZone", "unit"]) {
  add("Locale", `supportedValuesOf ${key}`, () => () => Intl.supportedValuesOf(key));
}

add("toLocaleString", "Number", () => i => at(numbers, i).toLocaleString());
add("toLocaleString", "BigInt", () => i => BigInt(at(times, i)).toLocaleString());
add("toLocaleString", "Array", () => i => [at(numbers, i), at(dates, i)].toLocaleString());
for (const method of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) {
  add("toLocaleString", `Date ${method}`, () => i => at(dates, i)[method]());
  add("toLocaleString", `Date ${method} de-DE`, () => i => at(dates, i)[method]("de-DE"));
}
for (const locale of few) {
  add("toLocaleString", `Number ${locale}`, () => i => at(numbers, i).toLocaleString(locale));
  for (const name of ["currency", "compact", "unit"]) {
    add(
      "toLocaleString",
      `Number ${name} ${locale}`,
      () => i => at(numbers, i).toLocaleString(locale, numberStyles[name]),
    );
  }
  for (const name of ["medium", "full", "fields"]) {
    add("toLocaleString", `Date ${name} ${locale}`, () => i => at(dates, i).toLocaleString(locale, dateStyles[name]));
  }
}

for (const locale of ["en", "fr", "ru", "ko", "ja", "zh"]) {
  const all = words[locale];
  add("String", `localeCompare ${locale}`, () => i => at(all, i).localeCompare(at(all, i + 1)));
  add("String", `localeCompare ${locale} in ${locale}`, () => i => at(all, i).localeCompare(at(all, i + 1), locale));
  add(
    "String",
    `localeCompare ${locale}, options`,
    () => i => at(all, i).localeCompare(at(all, i + 1), locale, { numeric: true }),
  );
}
for (const locale of normalized) {
  for (const form of ["NFC", "NFD", "NFKC", "NFKD"]) {
    const other = forms[form.endsWith("C") ? "NFD" : "NFC"];
    const text = longText(locale, other);
    add("String", `normalize ${form} ${locale} short`, () => i => at(other[locale], i).normalize(form));
    add("String", `normalize ${form} ${locale} long`, () => () => text.normalize(form));
  }
}
for (const locale of ["fr", "tr", "ru", "el"]) {
  const text = longText(locale);
  for (const method of ["toUpperCase", "toLowerCase", "toLocaleUpperCase", "toLocaleLowerCase"]) {
    add("String", `${method} ${locale} short`, () => i => at(words[locale], i)[method](locale));
    add("String", `${method} ${locale} long`, () => () => text[method](locale));
  }
}
for (const name of ["fr", "ru", "ja", "emoji"]) {
  const all = words[name].slice(0, 100);
  add("String", `util.inspect ${name}`, () => () => inspect(all));
}
add("String", "identifiers", () => {
  const names = [...words.Han, ...words.Hangul].join();
  startClock();
  return i => new Function(`var ${names}, _${i};`);
});

add("Date", "getHours", () => i => new Date(at(times, i)).getHours());
add("Date", "getTimezoneOffset", () => i => new Date(at(times, i)).getTimezoneOffset());
add("Date", "new, fields", () => i => new Date(1950 + at(counts, i), i % 12, 1 + (i % 28), i % 24));
add("Date", "setHours", () => i => new Date(at(times, i)).setHours(i % 24));
add("Date", "toString", () => i => new Date(at(times, i)).toString());
add("Date", "parse, local time", () => {
  const all = flat(dates.map(date => date.toISOString().slice(0, 19)));
  startClock();
  return i => Date.parse(at(all, i));
});

add("URL", "new", () => i => new URL(`https://${at(hosts, i)}/`));
add("URL", "domainToASCII", () => i => domainToASCII(at(hosts, i)));
add("URL", "domainToUnicode", () => {
  const all = asciiHosts.map(host => Buffer.from(host).toString("latin1"));
  startClock();
  return i => domainToUnicode(at(all, i));
});

const instant = i => Temporal.Instant.fromEpochMilliseconds(at(times, i));
add("Temporal", "toZonedDateTimeISO", () => i => instant(i).toZonedDateTimeISO(timeZone).hour);
add("Temporal", "toZonedDateTimeISO, each zone", () => i => instant(i).toZonedDateTimeISO(at(zones, i)).hour);
add("Temporal", "ZonedDateTime add", () => i => instant(i).toZonedDateTimeISO(timeZone).add({ days: 40 }).offset);
add(
  "Temporal",
  "getTimeZoneTransition",
  () => i => instant(i).toZonedDateTimeISO(timeZone).getTimeZoneTransition("next"),
);
add("Temporal", "Now", () => () => Temporal.Now.zonedDateTimeISO().hour);
add("Temporal", "toLocaleString", () => i => instant(i).toZonedDateTimeISO(timeZone).toLocaleString("de-DE"));
for (const calendar of ["chinese", "hebrew", "islamic-umalqura", "japanese", "persian"]) {
  add("Temporal", `add, ${calendar}`, () => {
    const day = Temporal.PlainDate.from("2024-01-15").withCalendar(calendar);
    return i => day.add({ months: at(counts, i) }).monthCode;
  });
}

const once = {
  Collator: (locale, i) => new Intl.Collator(locale).compare(at(words.fr, i), at(words.fr, i + 1)),
  DateTimeFormat: (locale, i) => new Intl.DateTimeFormat(locale, dateStyles.full).format(at(times, i)),
  DisplayNames: (locale, i) => new Intl.DisplayNames(locale, { type: "region" }).of(at(codes.region, i)),
  DurationFormat: (locale, i) => new Intl.DurationFormat(locale, { style: "long" }).format(duration(i)),
  ListFormat: (locale, i) => new Intl.ListFormat(locale).format(list(i)),
  NumberFormat: (locale, i) => new Intl.NumberFormat(locale, numberStyles.currency).format(at(numbers, i)),
  PluralRules: (locale, i) => new Intl.PluralRules(locale).select(at(counts, i)),
  RelativeTimeFormat: (locale, i) => new Intl.RelativeTimeFormat(locale).format(at(counts, i), at(timeUnits, i)),
  Segmenter: locale => count(new Intl.Segmenter(locale, { granularity: "word" }).segment(sentences.ja)),
};
for (const [service, call] of Object.entries(once)) {
  for (const locale of few)
    add(
      "new",
      `${service} ${locale}`,
      () => () => new Intl[service](locale, { type: service === "DisplayNames" ? "region" : undefined }),
    );
  for (const all of [popular, locales, tooMany]) {
    add("new, and one call", `${service}, ${all.length} locales in turn`, () => i => call(at(all, i), i));
  }
  add("4 threads", `new ${service}, and one call`, () => i => call(at(popular, i), i));
}
for (const locale of [...few, "bs-Cyrl", "zh-Hans-CN"]) {
  for (const [name, all, make] of [
    ["currency symbol", codes.currency, currency => ({ style: "currency", currency })],
    ["currency", codes.currency, currency => ({ style: "currency", currency, currencyDisplay: "name" })],
    ["unit", units, unit => ({ style: "unit", unit, unitDisplay: "long" })],
    ["numbering system", systems, numberingSystem => ({ numberingSystem })],
  ]) {
    add(
      "new, and one call",
      `each ${name} ${locale}`,
      () => i => new Intl.NumberFormat(locale, make(at(all, i))).format(at(counts, i)),
    );
  }
  for (const [name, all, make] of [
    ["zone", zones, timeZone => ({ timeZone, timeZoneName: "long" })],
    ["generic zone", zones, timeZone => ({ timeZone, timeZoneName: "longGeneric" })],
    ["calendar", codes.calendar, calendar => ({ calendar, dateStyle: "full" })],
  ]) {
    add(
      "new, and one call",
      `each ${name} ${locale}`,
      () => i => new Intl.DateTimeFormat(locale, make(at(all, i))).format(at(times, i)),
    );
  }
}
const allNames = type => locale => {
  const names = new Intl.DisplayNames(locale, { type });
  return codes[type].map(code => names.of(code));
};
for (const type of ["currency", "language", "region"]) {
  for (const locale of ["cs", "hr", "nn"]) {
    add("new, and one call", `all names, ${type} ${locale}`, () => allNames(type).bind(undefined, locale));
  }
}
// With FIRST: what a locale costs when others have paid for what they share.
for (const [name, call, some] of [
  ["Collator", once.Collator, ["ja", "ko"]],
  ["Collator, Han", (locale, i) => new Intl.Collator(locale).compare(at(words.ja, i), at(words.Han, i)), ["ja", "ko"]],
  ["DateTimeFormat", once.DateTimeFormat, ["nds", "rwk"]],
  ["DurationFormat", once.DurationFormat, ["haw", "nds"]],
  ["RelativeTimeFormat", once.RelativeTimeFormat, ["kl", "sah"]],
  ["Segmenter", locale => count(new Intl.Segmenter(locale, { granularity: "sentence" }).segment(sentences.el)), ["el"]],
  ["all names, currency", allNames("currency"), ["bm", "mfe"]],
  ["all names, language", allNames("language"), ["dyo", "yi"]],
  ["all names, region", allNames("region"), ["bm", "seh"]],
]) {
  for (const locale of some) {
    add("new, and one call", `${name} ${locale}, after other locales`, () => {
      for (const other of popular) if (!other.startsWith(locale + "-")) call(other, 0);
      startClock();
      return i => call(locale, i);
    });
  }
}
// With FIRST: what a service costs when others have opened the bundles of the locale.
const number = options => (locale, i) => new Intl.NumberFormat(locale, options).format(at(numbers, i));
const rareCurrencyName = number({ ...numberStyles["currency name"], currency: "THB" });
for (const locale of ["en-US", "en-AU", "de-DE", "ar-EG", "ko-KR", "vi-VN", "zh-HK"]) {
  const chinese = { calendar: "chinese", dateStyle: "long" };
  for (const [name, call] of [
    ...["DurationFormat", "ListFormat", "RelativeTimeFormat"].map(service => [service, once[service]]),
    ...["currency", "currency name", "compact"].map(style => [style, number(numberStyles[style])]),
    ["rare currency", number({ ...numberStyles.currency, currency: "ZAR" })],
    ["rare currency name", rareCurrencyName],
    ["Chinese date", (locale, i) => at(dates, i).toLocaleDateString(locale, chinese)],
  ]) {
    add("new, and one call", `${name} ${locale}, after other services`, () => {
      new Intl.NumberFormat(locale, { style: "currency", currency: "SEK" }).format(1);
      for (const service of ["DateTimeFormat", "DisplayNames", "PluralRules"]) once[service](locale, 0);
      startClock();
      return i => call(locale, i);
    });
  }
}
// With FIRST: the worst case for data that are expanded piece by piece. Another locale has made the same calls, and a
// call in this locale has read from the same file of ICU4C's package.
const date = options => (locale, i) => new Intl.DateTimeFormat(locale, options).format(at(times, i));
const nameOf = (type, code) => locale => new Intl.DisplayNames(locale, { type }).of(code);
const zoneName = timeZone => date({ hour: "numeric", timeZoneName: "long", timeZone });
for (const [name, before, call] of [
  ["date, after a number", number({}), date(dateStyles.medium)],
  ["Islamic date, after a date", date(dateStyles.medium), date({ calendar: "islamic-umalqura", dateStyle: "long" })],
  ["DurationFormat, after a unit", number(numberStyles.unit), once.DurationFormat],
  ["unit, after DurationFormat", once.DurationFormat, number(numberStyles.unit)],
  ["calendar name, after a language", nameOf("language", "pt"), nameOf("calendar", "hebrew")],
  ["script name, after a language", nameOf("language", "pt"), nameOf("script", "Cyrl")],
  ["second language name", nameOf("language", "pt"), nameOf("language", "nso")],
  ["second region name", nameOf("region", "JP"), nameOf("region", "TV")],
  ["second zone name", zoneName("Europe/Paris"), zoneName("Asia/Dubai")],
  ["rare currency name, after a symbol", number(numberStyles.currency), rareCurrencyName],
]) {
  for (const locale of ["en", "ko", "pl", "sv"]) {
    add("new, and one call", `${name} ${locale}`, () => {
      for (const it of [before, call]) it("it", 0);
      before(locale, 0);
      startClock();
      return i => call(locale, i);
    });
  }
}
for (const name of [
  "Collator: sort ru in ru",
  "Collator: sort Han in zh",
  "Collator: sort many scripts in en",
  "DateTimeFormat: format full de-DE",
  "DateTimeFormat: format generic zone de-DE",
  "DateTimeFormat: format generic zone, UTC de-DE",
  "DisplayNames: of language de-DE",
  "Segmenter: word long ja",
  "Segmenter: word long th",
]) {
  add("4 threads", name.replace(":", ""), cases[name]);
}

const firstCalls = process.env.FIRST?.split(",").map(Number);
const apart = process.env.APART === "1";

/** Returns nanoseconds. */
function measure(setUp) {
  startClock();
  const call = setUp();
  let [i, results] = [0];
  if (firstCalls) {
    let [last, slowest] = [started, 0];
    results = firstCalls.map(calls => {
      const from = apart ? last : started;
      while (i < calls) {
        globalThis.sink = call(i);
        const time = now();
        if (i++ > 0) slowest = Math.max(slowest, time - last);
        last = time;
      }
      return last - from;
    });
    results.push(slowest);
  } else {
    const run = calls => {
      const start = now();
      for (const end = i + calls; i < end; i++) globalThis.sink = call(i);
      return now() - start;
    };
    // With as many calls the collector has as much to do in all builds.
    const pace = Number(process.env.PACE ?? 0);
    const spent = (calls, time) => (pace ? Math.min(Math.max(calls * pace, time / 2), time * 2) : time);
    while (i <= period) run(1);
    let batch = period;
    while (spent(batch, Math.min(run(batch), run(batch))) < 1e6) batch *= 2;
    const average = duration => {
      let [calls, time] = [0, 0];
      do time += run(batch);
      while (spent((calls += batch), time) < duration);
      return time / calls;
    };
    const duration = Number(process.env.MS ?? 200) * 1e6;
    average(duration / 2);
    results = [average(duration)];
  }
  // The last thread does not get the locks to itself.
  if (workerData) for (Atomics.sub(workerData, 1, 1); Atomics.load(workerData, 1) > 0; i++) globalThis.sink = call(i);
  return results;
}

const mean = values => values.reduce((a, b) => a + b) / values.length;

async function compare() {
  const columns = process.argv.slice(2).map(argument => argument.split("="));
  if (columns.length === 0) columns.push([process.execPath]);
  let builds = columns.map(column => column.at(-1).split(","));
  const runs = Number(process.env.RUNS ?? (firstCalls ? 3 : 9));
  const directory = mkdtempSync(join(tmpdir(), "intl-hot-paths-"));
  const env = { ...process.env, INPUTS: join(directory, "inputs.json"), TZ: "Europe/London", LC_ALL: "en_US.UTF-8" };
  if (firstCalls) {
    const length = Math.max(16, ...builds.map(column => column.length));
    builds = builds.map(column => Array.from({ length }, (_, y) => at(column, y)));
    // Bun looks it up when it starts, which is before the clock.
    delete env.TZ;
    // This throws if it is no link. ICU4C would search all zones then.
    if (process.platform !== "win32") console.log(`Time zone: ${readlinkSync("/etc/localtime")}\n`);
  }
  writeFileSync(env.INPUTS, JSON.stringify(inputs));

  process.on("exit", () => rmSync(directory, { recursive: true }));

  /** Returns for each column the mean of the lower quartiles of its builds and a standard error, or nothing if it fails. */
  async function time(name) {
    const times = builds.map(column => column.map(() => []));
    const turns = builds.flatMap((column, x) => column.map((executable, y) => [executable, x, y]));
    const failed = new Set();
    const heaps = firstCalls ? builds[0].map(() => String(Math.floor(Math.random() * 2 ** 31))) : [];
    const start = async (executable, pace, heap = "") => {
      const options = { env: { ...env, CASE: name, PACE: String(pace), HEAP: heap } };
      return JSON.parse((await promisify(execFile)(executable, [fileURLToPath(import.meta.url)], options)).stdout);
    };
    for (let run = 0; run < runs; run++) {
      let pace = 0;
      for (const [executable] of firstCalls ? [] : builds) pace ||= (await start(executable, 0).catch(() => [0]))[0];
      const shuffled = turns.map(turn => [Math.random(), ...turn]).sort(([a], [b]) => a - b);
      for (const [, executable, x, y] of shuffled) {
        if (failed.has(x)) continue;
        try {
          times[x][y].push(await start(executable, pace, heaps[y]));
        } catch (error) {
          failed.add(x);
          console.error(
            `${executable} fails in ${name}: ${/^\w*error.*/im.exec(error.stderr) ?? error.signal ?? error}`,
          );
        }
      }
    }
    return times.map((column, x) => {
      if (failed.has(x)) return;
      return column[0][0].map((_, i) => {
        const sorted = column.map(results => results.map(result => result[i]).sort((a, b) => a - b));
        const quartiles = sorted.map(it => it[runs >> 2]);
        const samples = column.length > 1 ? quartiles : sorted[0];
        const variance = mean(samples.map(it => (it - mean(samples)) ** 2)) / Math.max(samples.length - 1, 1);
        return { mean: mean(quartiles), error: Math.sqrt(variance) };
      });
    });
  }

  const names = Object.keys(cases).filter(name => new RegExp(process.env.FILTER ?? "").test(name));
  const results = {};
  const waiting = [...names];
  const job = async () => {
    for (let name; (name = waiting.shift());) results[name] = await time(name);
  };
  await Promise.all(Array.from({ length: Number(process.env.JOBS ?? 1) }, job));

  const row = cells => console.log(`| ${cells.join(" | ")} |`);
  const header = cells => (row(cells), row(cells.map(() => "---")));
  const percent = ratio => `${ratio >= 1 ? "+" : ""}${(100 * (ratio - 1)).toFixed(1)}%`;
  const show = ns =>
    ns < 1e4 ? `${ns.toFixed(0)} ns` : ns < 1e7 ? `${(ns / 1e3).toFixed(1)} µs` : `${(ns / 1e6).toFixed(1)} ms`;
  const [[first], ...others] = columns;
  const titleOf = (calls, i) => (apart && i > 0 ? `Calls ${firstCalls[i - 1] + 1} to ${calls}` : `First ${calls}`);
  const titles = firstCalls?.map(titleOf) ?? ["One call"];
  if (firstCalls?.at(-1) > 1) titles.push("Slowest after the first");
  for (const [i, title] of titles.entries()) {
    header([title, first, ...others.flatMap(([other]) => [other, `to ${first}`])]);
    const groups = { __proto__: null };
    for (const name of names) {
      const [base, ...rest] = results[name].map(column => column?.[i]);
      const cells = rest.flatMap((it, x) => {
        if (!base || !it) return [it ? show(it.mean) : "", ""];
        const [ratio, error] = [it.mean / base.mean, Math.hypot(it.error, base.error) / base.mean];
        ((groups[name.split(":")[0]] ??= [])[x] ??= []).push({ ratio, error });
        return [show(it.mean), `${percent(ratio)} ± ${(100 * error).toFixed(1)}`];
      });
      row([name, base ? show(base.mean) : "", ...cells]);
    }
    console.log();
    header([title, ...others.flatMap(([other]) => ["cases", `${other} to ${first}`, "worst", "slower"])]);
    for (const [group, ratios] of Object.entries(groups)) {
      const cells = others.flatMap((_, x) => {
        if (!ratios[x]) return ["", "", "", ""];
        const all = ratios[x].map(it => it.ratio);
        const slower = ratios[x].filter(it => it.ratio - 1 > Math.max(0.01, 2 * it.error));
        return [all.length, percent(Math.exp(mean(all.map(Math.log)))), percent(Math.max(...all)), slower.length];
      });
      row([group, ...cells]);
    }
    console.log("\nGeometric means. Slower: by more than 1% and two standard errors.\n");
  }
}

const { CASE } = process.env;
if (!CASE) {
  await compare();
} else if (!CASE.startsWith("4 threads")) {
  console.log(JSON.stringify(measure(cases[CASE])));
} else if (isMainThread) {
  /** The signal to start, and the number of threads that still measure. */
  const go = new Int32Array(new SharedArrayBuffer(8));
  const workers = Array.from({ length: 4 }, () => new Worker(new URL(import.meta.url), { workerData: go }));
  const messages = () => Promise.all(workers.map(async worker => (await nextEvent(worker, "message"))[0]));
  await messages();
  const measured = messages();
  Atomics.store(go, 1, workers.length);
  Atomics.store(go, 0, 1);
  Atomics.notify(go, 0);
  const results = await measured;
  console.log(JSON.stringify(results[0].map((_, i) => mean(results.map(result => result[i])))));
} else {
  parentPort.postMessage("ready");
  if (Atomics.wait(workerData, 0, 0, 1e4) === "timed-out") throw new Error("A thread is missing");
  parentPort.postMessage(measure(cases[CASE]));
}
