import { fresh, noisy, NUMBERS, ODD, steps, table } from "./show.mjs";

const FIELDS = ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds"];
const fieldsOf = d =>
  [
    [d.getFullYear(), d.getMonth(), d.getDate(), d.getDay()],
    [d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()],
    [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCDay()],
    [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()],
    [d.getTime(), d.valueOf(), 1 / d.getTimezoneOffset(), d.toJSON()],
  ].join();
const operate = (a, b) => [a - b, a / b, a < b, a <= b, a > b, a >= b, a == b, +a, -a, a * b];

setTimeout(() => {
  const times = [0, -1, 1.9, -1.9, 951782400000, 1709210096789, -3e12, -62198755200001, 253402300800000];
  times.push(8.64e15, -8.64e15, 8.6e15 - 1, 8.64e15 + 1, NaN);
  table("fields", time => fieldsOf(new Date(time)), [...times, ...NUMBERS, ...ODD.filter(x => typeof x !== "symbol")]);
  table("text", time => new Date(time).toISOString(), times);
  table("copy", time => new Date(new Date(time)).getTime(), times);

  // The days on which a zone of the test changes its offset.
  for (const day of [
    "2024-03-10",
    "2024-11-03",
    "2024-04-07",
    "2024-10-06",
    "2011-12-30",
    "1986-01-01",
    "1883-11-18",
  ]) {
    const [year, month, date] = day.split("-").map(Number);
    const halves = Array.from({ length: 240 }, (_, n) => 30 * (n - 96));
    table(
      day,
      minutes => {
        const d = new Date(year, month - 1, date, 0, minutes);
        const text = new Date(Date.UTC(year, month - 1, date, 0, minutes)).toISOString().slice(0, -1);
        return [fieldsOf(d), Date.parse(text), d.setHours(2, 15), d.setDate(d.getDate() + 1), d.setMinutes(-1)].join();
      },
      halves,
    );
  }

  const values = [...NUMBERS, ...ODD, 99, 100, 2024, -9999999, 9999999, 275760, 1e7];
  for (const name of [...FIELDS.flatMap(field => ["set" + field, "setUTC" + field]), "setTime"])
    table(
      name,
      (time, count, x) => {
        const d = new Date(time);
        return [d[name](...[x, 2, x, 4, 5].slice(0, count)), d.getTime()];
      },
      [1709210096789, -1, 8.59e15, NaN],
      [0, 1, 2, 3, 4, 5],
      values,
    );
  for (let count = 1; count < 8; count++)
    table(
      "arguments",
      (at, x) => {
        const args = [2024, 1, 29, 12, 34, 56, 789].with(at, x).slice(0, count);
        return [Date.UTC(...args), new Date(...args).getTime()];
      },
      [...Array(count).keys()],
      values,
    );
  table("written out", x => [+new Date(2024, x), +new Date(2024, 1, 2, 3, 4, 5, x), Date.UTC(x, 1, 2, 3, x)], values);

  const texts = ["2024-02-29", "2023-02-29", "2024-13-01", "2024-00-10", "2024-01-32", "0000-01-01", "2024/02/29"];
  texts.push("2024-02-29T12:34:56Z", "2024-02-29T24:00:00Z", "2024-02-29T24:00:01Z", "2024-02-29T12:34:60Z");
  texts.push(
    "2024-02-29T12:34:56.789Z",
    "2024-02-29T12:34:56.7890",
    "2024-02-29T12:34:56+0900",
    "2024-02-29 12:34:56Z",
  );
  texts.push(
    "2024-02-29T12:34",
    "Feb 29 2024",
    "Thu, 29 Feb 2024 12:34:56 GMT",
    "Feb\xa029 2024",
    "Feb 29 2024 (\u3042)",
  );
  texts.push("+275760-09-13T00:00:00.000Z", "+275760-09-13T00:00:00.001Z", "-000001-01-01T00:00:00", "2024-02-2x");
  table("parse", text => [Date.parse(text), +new Date(text)], [...texts, ...texts.map(fresh), ...ODD]);

  class Later extends Date {
    field = 1;
    valueOf() {
      return super.valueOf() + 1000;
    }
  }
  const dates = [
    new Date(5),
    new Date(NaN),
    new Later(5),
    new (class extends Date {})(2024, 1),
    Reflect.construct(Date, [5], Object),
    Object.freeze(new Date(6)),
    Object.assign(new Date(7), { more: 1 }),
    Object.assign(new Date(8), noisy("own", 1)),
    Object.assign(new Date(8), { toISOString: () => "own" }),
    Object.defineProperty(new Date(9), Symbol.toPrimitive, { value: hint => (steps.push(hint), 2) }),
    Object.defineProperty(new Date(9), "valueOf", { get: () => (steps.push("getter"), Date.prototype.valueOf) }),
    Object.setPrototypeOf(new Date(10), null),
    Object.create(Date.prototype),
    new Proxy(new Date(12), {}),
  ];
  const operands = [...dates, 5, "5", null, undefined, noisy("other", 5)];
  table("operators", operate, operands, operands);
  const names = ["getTime", "getDay", "getUTCDate", "getTimezoneOffset", "toISOString", "setTime", "setHours"];
  table("receivers", (d, name) => Date.prototype[name].call(d, 5), [...operands, new Map(), []], names);
  table("JSON", d => JSON.stringify(d), dates);
  table("call", () => typeof Date(5));

  if (!process.env.TZ) return;
  const kept = new Date(1709210096789);
  for (const zone of ["Asia/Tokyo", "Europe/London"]) {
    process.env.TZ = zone;
    console.log(fieldsOf(kept), +new Date(2024, 6, 1), Date.parse("2024-07-01T00:00"), kept.setHours(1));
  }
  const [prototype, { getTime }] = [Object.getPrototypeOf(kept), kept];
  for (const key of ["toISOString", "valueOf", Symbol.toPrimitive]) {
    const value = function () {
      return (steps.push(String(key)), getTime.call(this) % 1000);
    };
    Object.defineProperty(prototype, key, { value });
    table("changed", () => [operate(kept, new Date(1)), kept.toJSON(), getTime.call(new Date(kept))]);
  }
});
