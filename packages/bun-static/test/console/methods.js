import { checkpoint } from "../system/common.js";

function attempt(run) {
  try {
    run();
  } catch (error) {
    console.log("threw", error.name, error.message);
  }
}
const custom = Symbol.for("nodejs.util.inspect.custom");

// prettier-ignore
const operands = [
  1, -0, 1.5, -1.5, 0.5, -0.5, 1e-7, 1e21, 2 ** 60, 1e20, -1e20, NaN, -Infinity, "12px", " 7 ", "", "é", "%s", true, null, undefined, 1n, Symbol("s"),
  [1], [1, 2], { a: { b: 1 } }, { toString: () => "text", valueOf: () => 3 }, Object.create(null), new String("s"), /a/, new Date(0).getTime(), new Map(),
];
for (const letter of "sdifjoOc%x")
  for (const operand of operands) {
    attempt(() => console.log(`a %${letter} b`, operand));
    attempt(() => console.log(`%${letter}%${letter}%${letter}`, operand, operand));
    attempt(() => console.error(1, `%${letter}`, operand, [operand]));
  }
const pieces = ["", "%", "%%", "%s", "%d", "a", "日"];
for (const a of pieces)
  for (const b of pieces)
    for (const c of pieces) (console.log(a + b + c, {}), console.log(a + b + c, "x", 2), console.log(a + b + c));
console.log(new String("%s"), 1);
console.log(/%s/, 1);
console.log("é".repeat(41), [1, 2]);
console.log(...Array.from({ length: 300 }, (_, n) => n));
for (const name of ["log", "info", "debug", "warn", "error", "dir", "dirxml", "table", "assert", "clear", "timeStamp"])
  for (const args of [[], [""], [0, "a"], ["%s", undefined, 1], [undefined]]) attempt(() => console[name](...args));

console.group("outer", { a: 1 });
console.log("a\nb", { a: [{}] });
console.groupCollapsed();
console.count();
checkpoint();
console.log();
console.error("text");
console.table([{ a: 1 }]);
console.count();
console.groupEnd();
console.log(1, new Map([[1, 2]]));
console.groupEnd();
console.groupEnd();
console.log("outside");

for (const label of [undefined, null, "", "a", 1, "a", { toString: () => "a" }, Symbol()])
  attempt(() => console.count(label));
console.countReset("a");
console.countReset("other");
console.count("a");
for (const label of [undefined, "", "a"]) {
  console.timeEnd(label);
  console.time(label);
  console.timeLog(label);
  console.timeLog(label, "%s", { a: 1 });
  console.timeEnd(label);
  console.timeLog(label);
}
console.assert(true, "holds");
console.assert(false, "%s", "fails", { a: 1 });
const deep = { a: { b: { c: { d: { e: 1 } } } } };
for (const depth of [undefined, null, 0, 1.9, -1, NaN, Infinity, 65536, "3"]) console.dir(deep, { depth });
for (const colors of [true, false, 1]) console.dir(deep, { colors }, "more");

// prettier-ignore
const tables = () => [
  [], {}, [1, "a", null], [[1, 2], [3]], [{ a: 1, b: "日本" }, { b: { c: [1, "d"] }, "😀": "\x1b[1mbold\x1b[0m" }, 5], { x: { a: 1 }, 日本: 2, "": [] }, [{ "": "" }],
  new Map([["a", { b: 1 }], [{}, ""]]), new Map([["", ""]]), new Map(), new Set([1, [2]]), [1, , 2], new Uint8Array(2), [1, 2].values(), (function* () { yield { a: 1 }; })(),
  [() => {}, new Date(0), /a/, new String("ab"), new Map([[1, 2]])], [{ a: new Map([[1, 2]]), get b() { return 1; }, c: deep, d: "a\nb", e: undefined }], () => {},
  Array.from({ length: 12 }, (_, n) => ({ n })), [Object.create({ a: 1 })],
];
for (const names of [undefined, [], ["b", "a", "a", 0, "length"], null, "a"])
  for (const table of tables()) attempt(() => console.table(table, names));
for (const args of [
  [],
  [["a"]],
  [{ colors: true }],
  [["c"], { depth: 0 }],
  [{ compact: false }],
  [undefined, { colors: true }],
])
  for (const table of [1, ...tables()]) console.log(Bun.inspect.table(table, ...args));

console.log("before", { a: { [custom]: () => (console.log("inner"), console.log([1]), "result") } }, "after");
attempt(() => console.log("before", [1, { [custom]: () => null.a }]));
/(b)/.test("abc");
console.log({ "a b": "c\n", d: [1.5, class E {}] }, "%s", 1);
console.log(RegExp.$1);
