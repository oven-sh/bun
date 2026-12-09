// What programs ask of Intl, with objects that they keep and with methods that take a locale
const { rounds } = require("./common.js");

let state = 3;
const random = below => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % below;
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const locales = ["en-US", "en-US", "en-GB", "es", "pt-BR", "it", "pl", "tr", "ar-EG", "hi", "ko", "zh-TW", "nl", "uk"];
const zones = ["UTC", "America/Chicago", "Europe/Madrid", "Asia/Seoul", "Australia/Sydney", "America/Sao_Paulo", "+02:00"];
const letters = ["abcdefghijklmnopqrstuvwxyzABC", "aàáäbcčçdeèéêiïłnñoöøsšßuüzž -", "абвгдеєжзиіїйклмнопрст", "0123456789ab._-", "가나다라마한글", "山川田中日本人大小", "कखगािुं्"];
const words = letters.map(from => times(600, () => times(2 + random(9), () => from[random(from.length)]).join("")));
const prose = ["It was 9.30 a.m., wasn't it? Mr. O'Neil paid $4,200.", "Où est l'été ? Ça dépend… 🇫🇷👩🏾‍💻", "今天天气很好，我们去公园散步。", "ภาษาไทยไม่มีช่องว่าง"].map(it => (it + " ").repeat(40));
const ofNumbers = [{}, { style: "percent" }, { style: "currency", currency: "GBP" }, { style: "currency", currency: "BRL", currencyDisplay: "name" }, { maximumFractionDigits: 1 },
  { notation: "compact" }, { style: "unit", unit: "megabyte" }, { style: "unit", unit: "hour", unitDisplay: "long" }, { maximumSignificantDigits: 3, signDisplay: "exceptZero" }];
const ofDates = [{}, { dateStyle: "medium" }, { dateStyle: "short", timeStyle: "short" }, { weekday: "long", month: "long", day: "numeric" }, { hour: "2-digit", minute: "2-digit", hour12: false },
  { year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "numeric", second: "numeric", timeZoneName: "short" }, { dateStyle: "long", calendar: "buddhist" }];
const ofOrders = [{}, { numeric: true }, { sensitivity: "base" }, { ignorePunctuation: true, caseFirst: "upper" }];

function round(i) {
  const locale = locales[i % locales.length], timeZone = zones[i % zones.length];
  for (const options of ofNumbers) {
    const it = new Intl.NumberFormat(locale, options);
    for (let k = 0; k < 150; k++) it.format((random(2e6) - 3e5) / 10 ** random(4));
    for (let k = 0; k < 20; k++) it.formatToParts(random(1e5) / 7), it.formatRange(k, k + random(50)), random(1e6).toLocaleString(locale, options), it.format(BigInt(random(1e7)) ** 3n);
  }
  for (const options of ofDates) {
    const it = new Intl.DateTimeFormat(locale, { ...options, timeZone }), from = 1.5e12 + random(4e5) * 1e6;
    for (let k = 0; k < 150; k++) it.format(from + k * random(9e6));
    for (let k = 0; k < 20; k++) it.formatToParts(from + k * 7e8), it.formatRange(from, from + 10 ** (4 + (k % 7))), new Date(from + k).toLocaleString(locale, { ...options, timeZone });
  }
  for (const some of words) {
    some.toSorted(new Intl.Collator(locale, ofOrders[random(ofOrders.length)]).compare);
    some.slice(0, 200).sort((a, b) => a.localeCompare(b, locale)).map(word => word.toLocaleUpperCase(locale));
  }
  for (const granularity of ["grapheme", "word", "sentence"]) for (const text of prose) for (const part of new Intl.Segmenter(locale, { granularity }).segment(text)) part.index;
  const plurals = new Intl.PluralRules(locale), ago = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }), list = new Intl.ListFormat(locale);
  const languages = new Intl.DisplayNames(locale, { type: "language" }), regions = new Intl.DisplayNames(locale, { type: "region" }), lasting = new Intl.DurationFormat(locale);
  for (let k = 0; k < 200; k++) {
    plurals.select(k), plurals.select(k / 4), ago.format(k - 100, ["minute", "day", "month"][k % 3]), list.format(words[1].slice(k, k + 1 + (k % 5)));
    if (k % 4 > 0) continue;
    languages.of(locales[k % locales.length]), regions.of(["JP", "BR", "ZA"][k % 3]), lasting.format({ days: k % 3, hours: k % 24, minutes: k });
    new Intl.Locale(locales[k % locales.length]).maximize().region, Intl.getCanonicalLocales(locales[k % locales.length]);
  }
  for (const some of words) some.slice(200, 500).sort((a, b) => a.localeCompare(b));
  for (let k = 0; k < 400; k++) (random(9e6) / 10 ** random(4)).toLocaleString(), new Date(1.6e12 + k * 7e8)[["toLocaleString", "toLocaleDateString", "toLocaleTimeString"][k % 3]]();
  process.env.TZ = zones[1 + (i % 5)];
  for (let k = 0; k < 300; k++) new Date(1e12 + k * 3e9).toString(), new Date(2000 + (k % 40), k % 12, 5).getTime();
}

rounds(140, round);
