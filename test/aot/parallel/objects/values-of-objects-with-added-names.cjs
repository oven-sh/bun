// Object.values() of instances with names added under keys computed at run time, on a value that the compiler knows nothing of and as a value itself: the list is made at once, in the order of the keys.
const { edenGC } = require("bun:jsc");
class Row {
  constructor(id) {
    this.id = id;
    this.note = null;
  }
}
class Loud extends Row {
  get double() {
    return this.id * 2;
  }
}
const sym = Symbol("hidden"),
  rows = [];
for (let i = 0; i < 60; i++) {
  const row = i % 7 === 3 ? new Loud(i) : i % 5 === 2 ? { id: i, kind: "literal" } : new Row(i);
  row["f" + i] = i;
  if (i & 1) row["g" + i] = "text";
  if (i % 11 === 0) row[i] = "element";
  if (i % 13 === 0) row[sym] = 1;
  rows.push(row);
}
let sum = 0,
  text = "";
const list = value => Object.values(value);
const ways = [
  list,
  Object.values,
  value => [value].map(Object.values)[0],
  value => Reflect.apply(Object.values, undefined, [value]),
];
for (let turn = 0; turn < 30; turn++) {
  for (const row of rows) {
    const values = ways[turn % ways.length](row);
    for (const value of values) sum = (sum * 31 + (typeof value === "number" ? value : String(value).length)) | 0;
    values.push("mine");
    values[0] = "changed";
    if (
      row.id !==
      Object.values(row)[row[0] === undefined && Object.keys(row)[0] === "id" ? 0 : Object.keys(row).indexOf("id")]
    )
      sum = -1;
  }
  if (turn === 6) for (let i = 0; i < rows.length; i += 4) delete rows[i]["f" + i];
  if (turn === 9)
    for (let i = 1; i < rows.length; i += 6) Object.defineProperty(rows[i], "g" + i, { enumerable: false });
  if (turn === 12)
    for (let i = 2; i < rows.length; i += 9)
      Object.defineProperty(rows[i], "read", {
        get() {
          return this.id + 1;
        },
        enumerable: true,
      });
  if (turn === 15) edenGC();
  if (turn === 18)
    for (let i = 3; i < rows.length; i += 8) {
      rows[i].late = turn;
      rows[i].id = rows[i].id;
    }
  if (turn === 21) for (let i = 0; i < rows.length; i += 10) Object.freeze(rows[i]);
}
for (const row of rows) text += Object.values(row).join() + ";";
console.log(sum, text);
for (const value of [
  [1, 2],
  "ab",
  5,
  true,
  new Map([[1, 2]]),
  Object.create({ above: 1 }, { own: { value: 1, enumerable: true } }),
  new Proxy(rows[4], {}),
])
  console.log(list(value).join());
for (const value of [null, undefined])
  try {
    list(value);
  } catch (error) {
    console.log(error.constructor.name);
  }
