import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import { checkpoint, log } from "../system/common.js";

// The same options, with other values.
const [ofNumbers, ofDates, ofOrder] = [{}, { timeZone: "UTC" }, {}];
const date = new Date(1e12);
const formats = [];
for (let n = 0; n < 40; n++) {
  if (n === 30) checkpoint();
  const locale = ["en", "de", "sv"][(n >> 2) % 3];
  ofNumbers.minimumFractionDigits = (n >> 1) % 5;
  ofDates.timeZone = n & 4 ? "UTC" : "Asia/Tokyo";
  n & 2 ? (ofDates.hour = "numeric") : delete ofDates.hour;
  ofOrder.numeric = n % 2 > 0;
  formats.push(new Intl.NumberFormat(locale, ofNumbers), new Intl.DateTimeFormat(locale, ofDates));
  log((1234.5).toLocaleString(locale, ofNumbers), "ä10".localeCompare("ä9", locale, ofOrder));
  log(["", "Date", "Time"].map(kind => date[`toLocale${kind}String`](locale, ofDates)));
}
log(formats.map(({ format }) => format(1e12)));
log(new Set(formats.map(({ format }) => format)).size);

const [locales, loose] = [[], { style: "percent", signDisplay: undefined, other: 1 }];
for (const change of [
  () => {},
  () => locales.push("de"),
  () => (locales[0] = "sv"),
  () => (loose.signDisplay = "always"),
  () => (locales[0] = new Intl.Locale("tr")),
  () => (locales[0] = new Intl.Locale("de")),
  () => (loose.other = {}),
  () => locales.pop(),
]) {
  change();
  log((12.5).toLocaleString(locales, loose), (25).toLocaleString(locales, loose));
}

for (const name of ["IntBE", "IntLE", "UIntBE", "UIntLE"])
  for (let size = 1; size <= 6; size++) {
    const [bytes, least] = [Buffer.alloc(8, 9), name[0] === "I" ? 256 ** size / -2 : 0];
    for (const x of [least, least + 1, 0, least + 256 ** size - 1, least + Math.floor(256 ** size / 7)])
      log(bytes["write" + name](x, 1, size), bytes.toString("hex"), bytes["read" + name](1, size));
  }

log(hostname(), await readFile().catch(error => [error.name, error.code, error.message]));
for (const path of ["./build/Release/missing", "../build/Debug/missing.node"])
  try {
    require(path.slice(+!process.argv.length));
  } catch (error) {
    log(error.code, error.specifier, error.message.split("\n")[0]);
  }
