import { checkpoint, log } from "./common.js";

let seed = process.argv.length;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[random(list.length)];
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return `${error.name}: ${error.message}`;
  }
}
const hasEngine = !!process.env.ENGINE_AT;

// Patterns
const TEXT = "Éa 日本語 😀x aa bB ſK <b>12</b>\n👨‍👩‍👧";
// prettier-ignore
const ATOMS = ["\\p{L}", "\\P{Lu}", "\\p{sc=Han}", "[\\p{N}<]", "(a)", "(?<n>\\w)", "(?<=\\s)", "(?<!b)", "\\1", "(?i:b)", "\\b", ".", "😀", "(x|)", "^", "$", "\\p{RGI_Emoji}", "(", "[z-a]", "k"];
const patterns = [];
for (let n = 0; n < 2500; n++) {
  const source = Array.from(
    { length: 1 + random(3) },
    () => pick(ATOMS) + pick(["", "", "", "+", "*?", "?", "|"]),
  ).join("");
  const re = attempt(() => new RegExp(source, pick(["u", "gu", "giu", "gv", "g", "y", "dm", "gsy"])));
  typeof re === "string" ? log(source, re) : patterns.push(re);
}
const use = re => [
  `${re}`,
  TEXT.replace(re, "[$1]"),
  TEXT.split(re),
  TEXT.match(re),
  re.exec(TEXT)?.groups,
  re.exec(TEXT)?.indices,
  re.lastIndex,
];
for (const re of patterns) log(use(re));
const many = new RegExp("(.)".repeat(700));
log(
  many.exec("ab".repeat(400)).slice(-2),
  RegExp.$2,
  attempt(() => RegExp("a", "gg")),
);
log(
  /(?<a>x)|(?<a>y)/.exec("y").groups,
  /(?i:a)b/.test("Ab"),
  RegExp("(?<\\u0061>.)").exec("z").groups,
  "ΟΔΟΣ Σ".toLowerCase(),
);

// Memory
const shared = new SharedArrayBuffer(32);
const [words, bigs] = [new Int32Array(shared), new BigInt64Array(new ArrayBuffer(64), 8)];
const format = new Intl.DateTimeFormat("en-GB", { month: "long", day: "numeric", timeZone: "Asia/Tokyo" });
checkpoint();
for (const re of patterns.slice(0, 20)) log(use(re));
log(
  shared.byteLength,
  shared instanceof ArrayBuffer,
  `${shared}`,
  words.buffer === shared,
  Buffer.from(shared, 4).length,
  new DataView(shared).byteLength,
);
for (const name of "store add sub and or xor exchange compareExchange load notify".split(" "))
  log(name, Atomics[name](words, 1, 6, 9), words[1]);
log(Atomics.wait(words, 0, 0, 2), Atomics.wait(words, 0, 1, 2));
bigs.fill(-2n, 1, -1).copyWithin(4, 0, 2).fill(0n, 2, 3)[6] = 2n ** 63n + 5n;
bigs.set(bigs.subarray(-2), 0);
log(
  bigs,
  bigs.length,
  bigs[7],
  new BigUint64Array(bigs.buffer)[2],
  ArrayBuffer.isView(bigs),
  bigs instanceof BigInt64Array,
  `${new Int32Array(bigs.buffer)}`,
);
if (hasEngine) {
  log(
    [...bigs],
    bigs.map(x => x + 1n).join(),
    bigs.reverse() === bigs,
    format.resolvedOptions(),
    shared.slice(4).byteLength,
  );
  const { Worker } = process.getBuiltinModule("node:worker_threads");
  const code =
    "const { workerData } = process.getBuiltinModule('worker_threads'); Atomics.store(workerData, 5, 7); Atomics.notify(workerData, 5)";
  await new Promise(done => new Worker(code, { eval: true, workerData: words }).on("exit", done));
  log(words[5]);
}

const bytes = Uint8Array.fromHex("0301fe02");
log(
  bytes.toHex(),
  Uint8Array.fromBase64(bytes.toBase64()),
  bytes.toSorted(),
  bytes.toReversed(),
  Buffer.from(bytes).swap16().swap32(),
);
log(bytes.buffer.resizable, many.unicodeSets, [...Iterator.from([1, 2]).flatMap((x, n) => [x, n].values())]);

// Disposal
for (const [C, key] of [
  [DisposableStack, Symbol.dispose],
  [AsyncDisposableStack, Symbol.asyncDispose],
]) {
  const stack = new C();
  stack.use({ [Symbol.dispose]: () => log("used") });
  log(
    stack.use(null),
    stack.adopt(3, log),
    attempt(() => stack.defer(1)).split(":")[0],
    attempt(() => stack.use({})).split(":")[0],
  );
  for (const n of [1, 2])
    stack.defer(() => {
      throw n;
    });
  const moved = stack.move();
  log(
    `${stack}`,
    stack.disposed,
    moved.disposed,
    attempt(() => stack.defer(log)),
  );
  await (async () => moved[key]())().catch(error => log(error.name, error.error, error.suppressed));
  log(moved.disposed, await moved[key]());
}

// Dates
const TIMES = [0, -1, 1772953200000, 1793512800000, 1793511000000, -3e12, 4.2e12, 8.64e15, -8e15, NaN];
log(process.env.TZ?.length > 99, Intl.DateTimeFormat().resolvedOptions());
for (const time of TIMES) {
  const date = new Date(time);
  log(
    attempt(() => date.toISOString()),
    date.getFullYear(),
    date.getDay(),
    date.getHours(),
    date.getTimezoneOffset(),
    date.toLocaleString(),
    date.toLocaleDateString(),
  );
  if (!(Math.abs(time) > 1e14)) log(`${date}`, date.toUTCString(), date.toLocaleTimeString());
  log(date.setHours(2, 30), date.setUTCMonth(14, 0), date.setMinutes(1.5), date.setFullYear(1950), date.setDate());
}
log(
  new Date(2026, 2, 8, 2, 30),
  new Date(2026, 10, 1, 1, 30),
  new Date(50, 1),
  Date.UTC(-5, 100),
  new Date("1960-03-08T02:30"),
  new Date(1e9, 1),
  Date.UTC(),
);

// Intl
const LOCALES = [
  undefined,
  "en-US",
  "en",
  "en-GB",
  "ja-JP",
  "de-DE",
  "sv-SE",
  "zh-TW",
  "fr-XY",
  "ar-EG",
  "th-TH",
  "es",
  ["pt-br"],
  "zz",
  "C",
];
const some = table =>
  Object.fromEntries(Object.entries(table).flatMap(([key, values]) => (random(3) ? [] : [[key, pick(values)]])));
const [WIDTHS, COUNTS, STYLES] = [
  ["long", "short", "narrow"],
  ["numeric", "2-digit", undefined],
  ["full", "long", "medium", "short"],
];
for (let n = 0; n < 400; n++) {
  const [locale, date, x] = [
    pick(LOCALES),
    new Date(pick(TIMES.slice(0, 7))),
    pick([0, -0, 0.5, 2.345, -1234.5675, 999950, 15250, 1e21, NaN, Infinity]),
  ];
  // prettier-ignore
  const fields = some({ weekday: WIDTHS, era: WIDTHS, year: COUNTS, month: [...WIDTHS, ...COUNTS], day: COUNTS, hour: COUNTS, minute: COUNTS, second: COUNTS, fractionalSecondDigits: [1, 3],
    timeZoneName: ["short", "long", "longOffset", "shortGeneric"], hour12: [true, false], hourCycle: ["h11", "h12", "h23", "h24"], timeZone: ["UTC", "asia/tokyo", "America/New_York", "Asia/Calcutta", "Nowhere"] });
  const styles = some({ dateStyle: STYLES, timeStyle: STYLES });
  log(
    attempt(() => [
      date[pick(["toLocaleString", "toLocaleDateString", "toLocaleTimeString"])](locale, fields),
      new Intl.DateTimeFormat(locale, styles).format(date),
    ]),
    locale,
    fields,
  );
  log(attempt(() => new Intl.DateTimeFormat(locale, fields).formatToParts(date).map(Object.values).join()));
  const digits = {
    ...pick([{}, { notation: "compact" }, { style: "percent" }, { style: "currency", currency: pick(["USD", "JPY"]) }]),
    ...some({
      minimumFractionDigits: [0, 1],
      maximumFractionDigits: [1, 4],
      useGrouping: [true, false],
      compactDisplay: ["long"],
    }),
  };
  log(
    attempt(() => [
      x.toLocaleString(locale, digits),
      x.toLocaleString(),
      [x].map(Intl.NumberFormat(locale, digits).format),
    ]),
    locale,
    digits,
  );
  log(
    attempt(() =>
      new Intl.RelativeTimeFormat(locale, some({ style: WIDTHS, numeric: ["auto"] })).format(
        pick([0, -0, 1, -1, 30]),
        pick(["day", "hours", "quarter", "second"]),
      ),
    ),
  );
  log(
    attempt(() =>
      new Intl.ListFormat(locale, some({ style: WIDTHS, type: ["unit", "disjunction"] })).format(
        ["a", "é", "", "語"].slice(random(5)).values(),
      ),
    ),
  );
}
// These do without the patterns of ICU.
for (const timeZone of ["UTC", "Asia/Almaty", "Africa/Monrovia", "America/Asuncion"])
  log(
    Array.from({ length: 800 }, (_, n) =>
      new Date(n * (n % 2 ? 4999999937 : 864e5) - 1).toLocaleString("en", { timeZone }),
    ).join(),
  );
for (const time of [...TIMES, 432e5, 1e12, 3e12, 981173106007])
  for (const cycle of [
    {},
    { hour12: true },
    { hour12: false },
    ...["h11", "h12", "h23", "h24"].map(hourCycle => ({ hourCycle })),
  ])
    for (const hour of [undefined, ...COUNTS]) {
      const clock = hour && { hour, minute: pick(COUNTS), second: pick([undefined, ...COUNTS]) };
      const options = { ...cycle, ...clock, timeZone: pick([undefined, "UTC", "Asia/Tokyo"]) };
      log(
        ["", "Date", "Time"].map(kind =>
          new Date(time)[`toLocale${kind}String`](pick([undefined, "en", "en-US"]), options),
        ),
      );
    }
log(
  LOCALES.slice(1).map(tag => attempt(() => Intl.getCanonicalLocales(tag))),
  new Intl.Locale("en-US").language,
  format.format(0),
  format instanceof Intl.DateTimeFormat,
  `${format}`,
);
for (const granularity of ["word", "sentence"]) {
  const segments = new Intl.Segmenter(undefined, { granularity }).segment("It's 3.5 o'clock. 今日は晴れ 😀");
  log([...segments], segments.containing(6), segments.containing(99));
}
log(import.meta.dirname + "/" + import.meta.file === import.meta.path, typeof window, globalThis.nothing);

{
  const fixed = [];
  for (const value of [1, 2, 3]) Object.defineProperty(fixed, fixed.length, { value, enumerable: true });
  Object.freeze(fixed);
  log(
    fixed.some(x => x > 2),
    fixed.map((x, n, all) => [x, n, all === fixed]),
    fixed.find(x => !x),
    fixed.slice(1),
  );
  log(
    fixed.reduce((sum, x) => sum + x),
    fixed.join(),
    fixed.includes(2),
    [...fixed],
    fixed,
  );

  // As the output of TypeScript copies a module.
  function bind(to, m, k) {
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) desc = { get: () => m[k] };
    Object.defineProperty(to, k, desc);
  }
  const copy = {};
  for (const key of Object.getOwnPropertyNames(process)) bind(copy, process, key);
  log(copy.platform, { ...Buffer }.poolSize);
}
log(typeof require("bun:jsc").fullGC(), typeof (await import("bun:jsc")).edenGC());
