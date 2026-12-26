// The texts of dates and numbers. See formats.h.
import { fullTable as table } from "./show.mjs";

const TIMES = [0, -1, 1, 432e5, 4e10, 9.5e11, 1710054000000, 1710053999999, 1730613600000, 1325239200000, 1.72e12];
TIMES.push(2.1e12, 4e12 - 1, 4e12, 25e13 - 1, 25e13, 2534023e8 + 8e5, 8.64e15, -3e12, NaN);
const NUMBERS = [0, -0, 1, -1, 0.5, 1.005, 2.5, -0.0001, 999.9995, 999999.9999, 1e-6, 1e-7, 1e21, 1e21 - 2 ** 17];
NUMBERS.push(NaN, Infinity, 2 ** 53, 2 ** 63, 0.1 + 0.2, 1.2345678901234567e-6, 5n, Object(1234.5), "1", null);
for (let n = 1; n < 40; n++) NUMBERS.push((-3.7) ** n / 1e4, n * 1234.0625);
const LOCALES = [
  undefined,
  "en",
  "en-US",
  "de",
  "en-GB",
  "en-US-u-nu-arab",
  ["en-US"],
  "",
  "undefined",
  null,
  "en-US\n",
];
const PAIRS = [undefined, 0, 2, 4, 20, 21, 258, -0, -1, 1.5, "2", null, true, NaN].flatMap(n => [
  { minimumFractionDigits: n },
  { maximumFractionDigits: n },
  { minimumFractionDigits: 2, maximumFractionDigits: n },
  { style: "currency", currency: "USD", maximumFractionDigits: n },
  { style: "currency", currency: "USD", minimumFractionDigits: n },
]);
let reads = 0;
const OTHERS = [
  undefined,
  null,
  1,
  {},
  [],
  { style: "currency" },
  { currency: "USD" },
  { style: "currency", currency: "EUR" },
  { style: "decimal", useGrouping: false },
  { style: "percent" },
  { toJSON: () => ({}), style: "percent" },
  { __proto__: { style: "percent" } },
  { __proto__: null, maximumFractionDigits: 1 },
  Object.defineProperty({}, "style", { value: "percent" }),
  Object.defineProperty({}, "maximumFractionDigits", { get: () => reads++ % 3, enumerable: true }),
  new Proxy({}, { get: (_, key) => (key === "style" ? "percent" : undefined) }),
];
const DATE_OPTIONS = [
  undefined,
  {},
  { month: "short", day: "numeric" },
  { timeZone: "Europe/Oslo", dateStyle: "short", timeStyle: "medium" },
  { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false },
];
const number = (x, locales, options) => Number.prototype.toLocaleString.call(x, locales, options);
const inLocale = (date, locales, options) => [
  date.toLocaleString(locales, options),
  new Intl.DateTimeFormat(locales, options).formatToParts(+date || 0).map(part => part.type + part.value),
  options?.dateStyle ?? [date.toLocaleDateString(locales, options), date.toLocaleTimeString(locales, options)],
];
const texts = date => [date.toString(), date.toUTCString(), date.toDateString(), date.toTimeString(), date.getHours()];

setTimeout(() => {
  const dates = TIMES.map(time => new Date(time));
  table("texts", texts, dates);
  table("dates", inLocale, dates, LOCALES.slice(0, 6), DATE_OPTIONS);
  table("fields", date => [date.getDate(), date.setHours(30), date.getDate(), date.getDay(), date.getMonth()], dates);
  table("digits", number, NUMBERS, ["en"], PAIRS);
  table("numbers", number, NUMBERS, LOCALES.slice(0, 4), OTHERS);
  const format = (options, x) => new Intl.NumberFormat("en-US", options).format(x);
  table("formats", format, [...PAIRS, ...OTHERS], NUMBERS);
  table("locales", number, [1234.5], LOCALES, OTHERS);

  process.env.TZ = "Asia/Tokyo";
  table("another zone", date => [date.getHours(), texts(date), inLocale(date, "en", {})], [new Date(1.7e12)]);
});
