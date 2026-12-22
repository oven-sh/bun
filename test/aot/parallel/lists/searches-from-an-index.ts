// indexOf and includes with an index to begin at: every kind of storage, values and indexes that are no plain integers, in loops.
const out: string[] = [];
const show = (name: string, f: () => unknown) => {
  let r: unknown;
  try {
    r = f();
  } catch (e: any) {
    r = e.constructor.name + ": " + e.message;
  }
  out.push(name + " " + String(r));
};
const object = { x: 1 },
  symbol = Symbol("s");
const values: any[] = [
  0,
  -0,
  1,
  2,
  3,
  7,
  0.5,
  1.5,
  NaN,
  Infinity,
  2 ** 31,
  undefined,
  null,
  true,
  "a",
  "b",
  "a".repeat(1),
  3n,
  object,
  {},
  symbol,
];
const froms: any[] = [
  0,
  1,
  2,
  3,
  5,
  16,
  17,
  100,
  -1,
  -2,
  -3,
  -100,
  0.5,
  1.9,
  -0.5,
  NaN,
  Infinity,
  -Infinity,
  2 ** 31,
  2 ** 32,
  2 ** 32 + 1,
  -(2 ** 32),
  undefined,
  null,
  "1",
  true,
  {
    valueOf() {
      return 1;
    },
  },
];
const lists: Record<string, any[]> = {
  empty: [],
  ints: [1, 2, 3, 2, 1, 0],
  doubles: [0.5, 1.5, 0, 2, 1.5],
  negative: [-0, 0, 1],
  mixed: [1, "a", undefined, null, object, symbol, 3n, NaN, "b", true, 0.5],
  holes: [1, , 3, , undefined, 2],
  holesOfDoubles: [0.5, , 1.5],
  texts: ["a", "b", "a"],
  objects: [object, {}, object],
  nan: [NaN, 1.5, NaN],
  long: Array.from({ length: 40 }, (_, i) => i % 9),
  longDoubles: Array.from({ length: 40 }, (_, i) => (i % 9) * 0.5),
  longValues: Array.from({ length: 40 }, (_, i) => (i % 3 ? object : i)),
  sixteen: Array.from({ length: 16 }, (_, i) => i),
  seventeen: Array.from({ length: 17 }, (_, i) => i),
  written: [1, 2, 3],
};
function ofNumbers(list: number[], searched: number, from: number) {
  let r = 0;
  for (let i = 0; i < 2; i++) r = r * 100 + list.indexOf(searched, from);
  let s = 0;
  for (let i = 0; i < 2; i++) if (list.includes(searched, from)) s++;
  return r + " " + s;
}
function ofAny(list: any[], searched: any, from: any) {
  let r = 0;
  for (let i = 0; i < 2; i++) r = r * 100 + list.indexOf(searched, from);
  let s = 0;
  for (let i = 0; i < 2; i++) if (list.includes(searched, from)) s++;
  return r + " " + s;
}
function ofUnknown(list: any, searched: any, from: any) {
  let r = "";
  for (let i = 0; i < 2; i++) r += list.indexOf(searched, from) + "," + list.includes(searched, from) + ";";
  return r;
}
function ofObjects(list: object[], searched: object, from: number) {
  let r = 0;
  for (let i = 0; i < 2; i++) r = r * 100 + list.indexOf(searched, from) + (list.includes(searched, from) ? 50 : 0);
  return r;
}
function written(list: number[], searched: number) {
  let r = "";
  for (let i = 0; i < 2; i++)
    r +=
      list.indexOf(searched, 1) +
      "," +
      list.indexOf(searched, -2) +
      "," +
      list.includes(searched, 2) +
      "," +
      list.indexOf(searched, i) +
      ";";
  return r;
}
for (const name of Object.keys(lists)) {
  const list = lists[name];
  for (const searched of values) {
    const told =
      name +
      " " +
      (typeof searched === "object" && searched ? "object" : Object.is(searched, -0) ? "-0" : String(searched));
    show(told + " any", () => froms.map(from => ofAny(list, searched, from)).join("|"));
    show(told + " unknown", () => froms.map(from => ofUnknown(list, searched, from)).join("|"));
    if (typeof searched === "number") {
      show(told + " numbers", () =>
        froms
          .filter(f => typeof f === "number")
          .map(from => ofNumbers(list, searched, from))
          .join("|"),
      );
      show(told + " written", () => written(list, searched));
    }
  }
  show(name + " objects", () =>
    froms
      .filter(f => typeof f === "number")
      .map(from => ofObjects(list, object, from))
      .join("|"),
  );
}
show("view", () => [new Uint8Array([1, 2, 3]).indexOf(3, 1), new Float64Array([NaN, 1]).includes(NaN, 1)].join());
show("text", () => ["abcabc".indexOf("c", 3), "abcabc".includes("a", 4)].join());
show("heir", () => {
  class List extends Array {}
  const l = List.from([1, 2, 1]);
  return ofUnknown(l, 1, 1);
});
show("changes while it converts", () => {
  const l: any[] = [1, 2, 3];
  return ofUnknown(l, 3, {
    valueOf() {
      l.length = 1;
      return 0;
    },
  });
});
for (const line of out) console.log(line);
