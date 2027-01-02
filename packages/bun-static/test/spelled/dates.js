import { below, pick, report } from "../hosts/random.js";

const time = () =>
  pick(1, -1) *
  pick(
    below(1e7) * 4e5,
    below(1e7) * 1e7,
    below(1e7) * 8.64e8,
    below(1e7),
    8.64e15 - 1e11,
    8.64e15 - below(4) * 2e7,
    1616e9 + below(999) * 18e5,
    NaN,
  );
const field = () =>
  pick(
    below(12),
    below(99),
    below(3000),
    1900 + below(200),
    -below(400),
    below(99) / 4,
    below(9) ? 1 : pick(NaN, 1e10, -Infinity, -0.5),
  );
for (let i = 0; i < 600; i++) {
  const [t, a, b, c] = [time(), field(), field(), field()];
  const d = () => new Date(t);
  const show = (name, f) => report(`${name} ${[t, a, b, c]}`, f);
  show("get", () => [
    d().getFullYear(),
    d().getMonth(),
    d().getDate(),
    d().getDay(),
    d().getHours(),
    d().getSeconds(),
    d().getYear(),
    d().getTimezoneOffset(),
  ]);
  show("utc", () => [
    d().getUTCFullYear(),
    d().getUTCDay(),
    d().getUTCMilliseconds(),
    d().toUTCString(),
    d().toISOString(),
  ]);
  show("text", () => [
    `${d()}`,
    d().toDateString(),
    Date.parse(d().toDateString()),
    Date.parse("é"),
    Date().length > 9,
  ]);
  show("make", () => [
    +new Date(a, b, c),
    Date.UTC(a),
    Date.UTC(),
    Date.UTC(a, b, c, a, b, c, a),
    +new Date(2021, 2, 14, a / 99),
    +new Date(1960, 9, 30, 0, a),
  ]);
  show("set", () => [
    d().setFullYear(a, b),
    d().setUTCFullYear(a),
    d().setMonth(b, c),
    d().setDate(c),
    d().setHours(a, b, c),
    d().setUTCSeconds(a),
    d().setMinutes(),
  ]);
}
