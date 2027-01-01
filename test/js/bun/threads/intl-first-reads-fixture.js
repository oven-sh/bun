// Prints what four readers get from ICU. With "together" they are Threads that begin each step at once, in a process that has not yet made it.
const [mode, group] = process.argv.slice(2);
const readers = [0, 1, 2, 3];
const locales = ["de", "sv", "ja", "ar-EG", "th", "pl", "tr", "zh-Hant", "en-IN", "he"];
const zones = ["America/New_York", "Asia/Kolkata", "Europe/Dublin", "Australia/Lord_Howe", "UTC"];
const calendars = ["gregory", "hebrew", "japanese", "chinese", "islamic-umalqura", "persian"];
const words = ["Ärger", "ạ̈b", "ıİi", "straße", "한글", "東京都に行く", "ภาษาไทยง่าย", "ﬁ①", "a10", "a9", "👨‍👩‍👧"];

function inputsFrom(seed) {
  const below = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % limit;
  const pick = list => list[below(list.length)];
  const text = () => `${pick(words)} ${pick(words)}. ${pick(words)}`;
  return { below, pick, text, number: () => below(1e7) / 8, time: () => below(1e7) * 2e5 };
}

const dateOptions = ({ pick }) => ({ timeZone: pick(zones), calendar: pick(calendars) });
const numberOptions = [
  { notation: "compact" },
  { style: "currency", currency: "EUR", currencyDisplay: "name" },
  { style: "unit", unit: "kilometer-per-hour" },
];

// How to make something for a locale, and how to read it.
const groups = {
  Collator: [
    (locale, { below }) => new Intl.Collator(locale, { numeric: !below(2) }),
    (it, { text }) => [it.compare(text(), text()), words.toSorted(it.compare), it.resolvedOptions()],
  ],
  NumberFormat: [
    (locale, { pick }) => new Intl.NumberFormat(locale, pick(numberOptions)),
    (it, { number }) => [it.format(number()), it.formatToParts(-number()), it.formatRange(number(), number())],
  ],
  DateTimeFormat: [
    (locale, inputs) =>
      new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "full", ...dateOptions(inputs) }),
    (it, { time }) => [
      it.format(time()),
      it.formatToParts(time()),
      it.formatRange(time(), time()),
      it.resolvedOptions(),
    ],
  ],
  RelativeTimeFormat: [
    locale => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }),
    (it, { below, number }) => [it.format(below(5) - 2, "day"), it.formatToParts(number(), "hour")],
  ],
  DurationFormat: [
    locale => new Intl.DurationFormat(locale, { style: "long" }),
    (it, { below }) => it.format({ days: below(30), hours: below(24), seconds: below(60) }),
  ],
  PluralRules: [
    locale => new Intl.PluralRules(locale),
    (it, { below }) => [it.select(below(30)), it.selectRange(below(3), 3 + below(30)), it.resolvedOptions()],
  ],
  ListFormat: [locale => new Intl.ListFormat(locale), (it, { text }) => it.formatToParts([text(), text(), text()])],
  DisplayNames: [locale => new Intl.DisplayNames(locale, { type: "language" }), (it, { pick }) => it.of(pick(locales))],
  Locale: [
    locale => new Intl.Locale(locale),
    it => [`${it.maximize()}`, `${it.minimize()}`, it.baseName, it.getCalendars(), it.getWeekInfo()],
  ],
  Segmenter: [
    (locale, { pick, text }) => {
      const segmenter = new Intl.Segmenter(locale, { granularity: pick(["word", "word", "grapheme", "sentence"]) });
      return { segmenter, segments: segmenter.segment(text()) };
    },
    (it, { below, text }) => [
      it.segments.containing(below(8)).segment,
      Array.from(it.segments, each => each.index),
      Array.from(it.segmenter.segment(text()), each => each.segment),
    ],
  ],
  localeCompare: [
    (locale, { text }) => ({ locale, text: text() }),
    (it, { text }) => [
      it.text.localeCompare(text()),
      it.text.localeCompare(text(), it.locale),
      it.text.toLocaleUpperCase(it.locale),
    ],
  ],
  normalize: [(_, { text }) => text(), it => ["NFC", "NFD", "NFKC", "NFKD"].map(form => it.normalize(form))],
  Date: [
    (locale, { time }) => ({ locale, date: new Date(time()) }),
    ({ locale, date }, inputs) => [
      date.toString(),
      date.toLocaleString(),
      date.toLocaleDateString(locale, dateOptions(inputs)),
      new Date(inputs.time()).toLocaleTimeString(locale),
    ],
  ],
};

const arrivals = new Int32Array(new SharedArrayBuffer(4));

function meet() {
  if (mode !== "together") return;
  const all = (Math.floor(Atomics.add(arrivals, 0, 1) / readers.length) + 1) * readers.length;
  Atomics.notify(arrivals, 0);
  // One that has slept comes too late for the race.
  for (let seen, spins = 0; (seen = Atomics.load(arrivals, 0)) < all; spins++) {
    if (spins > 5000) Atomics.wait(arrivals, 0, seen);
  }
}

const [make, read] = groups[group];
const shared = new Array(2 * locales.length).fill(null);

function readAll(reader) {
  const inputs = inputsFrom(1000 + reader);
  const lines = [];
  for (let round = 0; round < shared.length; round++) {
    // All make one, so that they race for the data of the locale too.
    meet();
    const made = make(locales[round % locales.length], inputsFrom(round));
    if (reader === 0) shared[round] = made;
    meet();
    for (const it of [shared[round], shared[round], made]) lines.push(JSON.stringify(read(it, inputs)));
  }
  return lines.join("\n");
}

// The first error ends the process, although the others still wait for that reader.
const answers =
  mode === "together"
    ? await Promise.all(readers.map(reader => new Thread(readAll, reader).asyncJoin()))
    : readers.map(readAll);
console.log(answers.join("\n"));
