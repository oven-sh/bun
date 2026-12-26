// Numbers, dates and order in a locale.

import { pick, repeat, text } from "./common.js";

const LOCALES = ["en-US", "de"];
const formats = LOCALES.flatMap(locale => [
  new Intl.NumberFormat(locale),
  new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }),
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Asia/Tokyo" }),
  new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "numeric", timeZone: "UTC" }),
]);
const [plurals, collator] = [new Intl.PluralRules("en"), new Intl.Collator("sv")];
await repeat(4000, n => {
  const [locale, date] = [pick(LOCALES, n), new Date(n * 1e8)];
  (pick(formats, n).format(n * 1.5), formats[2].formatToParts(date), plurals.select(n));
  (date.toLocaleString(locale), date.toLocaleDateString(), n.toLocaleString(locale, { style: "percent" }));
  (collator.compare(text(n), text(n + 1)), text(n).localeCompare(text(n + 1), "sv"));
});
