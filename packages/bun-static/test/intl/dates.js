import { checkpoint, log } from "../system/common.js";
import { LOCALES, pick, ROUNDS, someOf, WIDTHS } from "./cases.js";

const COUNTS = ["numeric", "2-digit"];
const STYLES = ["full", "long", "medium", "short"];
const FIELDS = {
  weekday: WIDTHS,
  era: WIDTHS,
  year: COUNTS,
  month: [...COUNTS, ...WIDTHS],
  day: COUNTS,
  dayPeriod: WIDTHS,
  hour: COUNTS,
  minute: COUNTS,
  second: COUNTS,
  fractionalSecondDigits: [1, 3],
  timeZoneName: ["short", "long", "shortOffset", "longOffset", "shortGeneric", "longGeneric"],
};
const SETTINGS = {
  timeZone: ["UTC", "utc", "Asia/Tokyo", "america/new_york", "Asia/Calcutta", "Europe/Berlin", "Etc/GMT+5"],
  hour12: [true, false],
  hourCycle: ["h11", "h12", "h23", "h24"],
  calendar: ["gregory"],
  numberingSystem: ["latn"],
  formatMatcher: ["basic"],
  locale: ["ignored"],
};
const TIMES = [0, 43200000, 1718454896789, new Date(951782400000), -1e14];

for (let n = 0; n < ROUNDS; n++) {
  const form = n % 3 ? someOf(FIELDS, 0.3) : someOf({ dateStyle: STYLES, timeStyle: STYLES }, 0.6);
  const [locale, options, time] = [pick(LOCALES), { ...form, ...someOf(SETTINGS, 0.35) }, pick(TIMES)];
  const format = new Intl.DateTimeFormat(locale, options);
  if (n === 20) checkpoint();
  log(locale, options, format.format(time), new Date(time).toLocaleString(locale, options));
  log(format.formatToParts(time));
  log(locale, options, format.resolvedOptions());
}
for (const name of ["format", "formatToParts"])
  try {
    new Intl.DateTimeFormat()[name](new Date(NaN));
  } catch (error) {
    log(`${error}`);
  }
