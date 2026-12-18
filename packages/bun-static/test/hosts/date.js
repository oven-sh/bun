import { below, pick, report } from "./random.js";
const some = () => (below(12) ? below(70) - 9 : pick(NaN, 0.5, undefined, 1e9, "3"));
const two = limit => `${below(limit)}`.padStart(2, "0");
for (let round = 0; round < 300; round++) {
  // The second is a day on which clocks change.
  const time = pick(below(2e6) * 1e6 + below(1e6), 1710028800000 + below(96) * 18e5, (below(9e6) - 1e6) * 4e7, NaN);
  const [d, a, b, year] = [new Date(time), some(), some(), pick(1960 + below(90), below(3000))];
  const text = `${year}-${two(14)}-${two(33)}${pick("", `T${two(25)}:${two(61)}:00${pick("Z", ".123Z", "")}`)}`;
  [
    () => [
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getDay(),
      d.getHours(),
      d.getMinutes(),
      d.getSeconds(),
      d.getMilliseconds(),
      d.getTimezoneOffset(),
    ],
    () => [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCDay(), d.getUTCHours(), d.toUTCString()],
    () => d.toISOString(),
    () => [
      d.setHours(a, b),
      d.setUTCSeconds(a, b, 1),
      d.setDate(b, 1),
      d.setUTCMonth(a),
      d.setFullYear(year, b),
      d.setMinutes(),
      d.setTime(a),
    ],
    () => [+new Date(year, a, b, a), Date.UTC(year), Date.UTC(year, b, a, 1, 2, 3, 4), +new Date(a), Date.parse(text)],
  ].forEach((f, n) => report([n, time, a, b, text], f));
}
