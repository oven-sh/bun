// The dates that the prelude leaves out: far from now, near a change of the clocks, or in a zone that only ICU knows.

const DAY = 864e5;
const FIELDS = ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds", "Day"];
/** The calendar repeats after 400 years. */
const ERA = 146097 * DAY;
let zone;
/** Undefined if the engine has to be asked. */
function hostZone() {
  if (zone === undefined) {
    zone = $sys.icuHostZone() ?? "";
    // A pattern that matches would change RegExp.$1 for the program.
    if (/^(?!UTC$|[A-Z]\w+\/)/.test(zone)) zone = "";
    else $prelude.namesZone();
  }
  if (zone && !$prelude.hasOtherZone()) return zone;
}
const offsetAt = (time, isLocal) => (Math.abs(time) < 9e15 ? $sys.icuZoneAt(hostZone(), time, isLocal) : NaN);
const clipped = time => (Math.abs(time) <= 8.64e15 ? time + 0 : NaN);
function fieldsOf(time) {
  const eras = Math.floor(time / ERA);
  const date = new Date(time - eras * ERA);
  return FIELDS.map((name, n) => date[`getUTC${name}`]() + (n ? 0 : 400 * eras));
}
function timeOf(fields, isLocal) {
  const [year, month = 0, day = 1, hours = 0, minutes = 0, seconds = 0, ms = 0] = fields.map(Math.trunc);
  const months = (year - 2000) * 12 + month;
  if (!(Math.abs(months) < 1e9)) return NaN;
  const eras = Math.floor(months / 4800);
  const start = Date.UTC(2000, months - 4800 * eras) + eras * ERA;
  const time = start + (day - 1) * DAY + (hours * 36e5 + minutes * 6e4 + seconds * 1e3 + ms);
  return clipped(isLocal ? time - offsetAt(time, true) : time);
}

function makeDate(how, first, ...rest) {
  if (how !== "UTC" && !hostZone()) return;
  if (how !== "parse")
    return timeOf([first > -1 && first < 100 ? 1900 + Math.trunc(first) : first, ...rest], how === "new");
  if (/[^\0-\x7f]/.test(first)) return;
  const time = $prelude.parseLocalDate(first);
  return clipped(time - offsetAt(time, true));
}
function callMethod(time, name, ...given) {
  if (name.startsWith("toLocale")) return require("./intl").dateInLocale(time, name);
  const isLocal = !name.includes("UTC") && !name.includes("ISO") && !name.includes("GMT");
  if (isLocal && !hostZone()) return;
  const offset = isLocal ? offsetAt(time, false) : 0;
  const field = FIELDS.indexOf(name.slice(isLocal ? "get".length : "getUTC".length));
  if (name === "getTimezoneOffset") return -Math.trunc(offset / 6e4);
  if (time !== time && name === "toISOString") throw new RangeError("Invalid Date");
  if (time !== time && name.startsWith("to")) return "Invalid Date";
  const fields = fieldsOf(time !== time && !field && given.length ? 0 : time + offset);
  if (field >= 0 && name[0] === "g") return fields[field];
  if (field >= 0) return given.length ? timeOf(fields.toSpliced(field, given.length, ...given), isLocal) : NaN;
  const year = fields[0];
  if (name[0] !== "t" || ((year < 0 || year > 9999) && name !== "toISOString")) return;
  const digits = (n, count) => `${Math.abs(n)}`.padStart(count, "0");
  const alike = new Date((((time + offset) % ERA) + ERA) % ERA);
  if (name === "toISOString")
    return (
      (year < 0 || year > 9999 ? (year < 0 ? "-" : "+") + digits(year, 6) : digits(year, 4)) +
      alike.toISOString().slice(4)
    );
  const words = alike.toUTCString().split(" ").with(3, digits(year, 4));
  if (!isLocal) return words.join(" ");
  const minutes = Math.trunc(offset / 6e4);
  const day = `${words[0].slice(0, 3)} ${words[2]} ${words[1]} ${words[3]}`;
  const zoneName = $sys.icuZoneAt(hostZone(), time, false, true);
  if (zoneName === undefined) return;
  const clock = `${words[4]} GMT${minutes < 0 ? "-" : "+"}${digits(Math.trunc(minutes / 60), 2)}${digits(minutes % 60, 2)} (${zoneName})`;
  return name === "toString" ? `${day} ${clock}` : name === "toDateString" ? day : clock;
}

module.exports = { hostZone, makeDate, callMethod };
