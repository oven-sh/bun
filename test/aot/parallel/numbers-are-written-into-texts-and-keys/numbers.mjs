// Numbers of every kind written into texts: in sums, templates, joins and by their methods, and as keys of objects, Maps and Sets, where one number comes again and again, where no number comes twice, and where neighbors share their low bits. What is printed is what plain Bun prints.
const any = (globalThis["id" + process.pid] = value => value);
const told = text => Buffer.from(text).toString("latin1");
const log = [];
let hash = 0;
const note = text => {
  text = String(text);
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return text;
};
const numbers = [
  0,
  -0,
  1,
  9,
  10,
  99,
  100,
  1023,
  1024,
  4096,
  65535,
  99999,
  1e6,
  123456789,
  2147483647,
  2147483648,
  4294967295,
  4294967296,
  9007199254740991,
  1e20,
  1e21,
  1.7976931348623157e308,
  -1,
  -9,
  -10,
  -1023,
  -1024,
  -99999,
  -2147483648,
  -2147483649,
  -1e21,
  0.5,
  1.5,
  -0.5,
  0.1,
  0.3,
  1 / 3,
  100.25,
  1e-6,
  1e-7,
  5e-324,
  123456.789,
  -123456.789,
  0.1 + 0.2,
  Math.PI,
  NaN,
  Infinity,
  -Infinity,
].map(any);
for (let i = 0; i < 40; i++) numbers.push(any(i + 0.5), any(-i * 1.25), any(2 ** (i * 13) + i / 8), any(-(2 ** i)));
const front = [
    "",
    "k",
    told("key "),
    "é",
    "世",
    "a long text in front of the number that is past what short keys hold, by a little",
    told("1"),
  ],
  behind = ["", "px", told(" of it"), "ж", told("2")];
const written = value =>
  [
    value + "",
    "" + value,
    `${value}`,
    String(value),
    value.toString(),
    [value, value].join(),
    value.toFixed(2),
    JSON.stringify([value]),
  ].join("|");
for (const value of numbers) {
  log.push(note(written(value)));
  for (const f of front)
    for (const b of behind) note(f + value) + note(value + b) + note(f + value + b) + note(`${f}${value}${b}${value}`);
}
for (const f of front) {
  const table = any({}),
    map = new Map(),
    set = new Set();
  for (let turn = 0; turn < 4; turn++) {
    for (const value of numbers) {
      const key = f + value;
      table[key] = (table[key] ?? 0) + 1;
      table[f + value + "x"] ??= turn;
      map.set(f + value, (map.get(`${f}${value}`) ?? 0) + 1);
      set.add(value + f);
      if (key in table !== true || !Object.hasOwn(table, `${f}${value}`) || !set.has(`${value}${f}`))
        log.push("lost " + key);
    }
    if (turn === 1) Bun.gc(true);
  }
  note(JSON.stringify(table));
  note([...map].join(";"));
  note([...set].join(";"));
  log.push(Object.keys(table).length + " " + map.size + " " + set.size);
}
let fresh = any({}),
  seen = 0;
for (let i = 0; i < 30000; i++) {
  fresh["r" + i / 8] = i;
  fresh["n" + -i] = i;
  fresh[`${i + 0.25}:${i}`] = i;
  seen +=
    ((fresh["r" + (any(i) >> 1) / 4] ?? 0) % 7) +
    (fresh["n" + (any(0) - i)] === i ? 1 : 0) +
    (fresh["r" + (i + 1) / 8] === undefined ? 1 : 0);
  if (i % 5000 === 4999) fresh = any({});
}
const counts = new Map();
for (let i = 0; i < 60000; i++) {
  const key = "bucket " + (i % 700) / 4;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
log.push(seen + " " + counts.size + " " + [...counts].slice(0, 9).join(" "));
const list = any([1.5, 2.5, 3.5]),
  record = any({ 1.5: "one and a half", "-1": "below", "2.5": "two" });
log.push(
  [
    list["" + 1.5],
    record["" + list[0]],
    record[list[0] + ""],
    record["-" + 1],
    record[`${any(-1)}`],
    record["2" + any(0.5).toString().slice(1)],
    list["0" + any(0.5)],
    list[any(0.5) * 2 + ""],
    list["" + any(-0)],
  ].join(),
);
console.log(log.length, hash);
console.log(log.join("\n"));
