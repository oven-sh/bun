// The engine looks for keys that an object may lack.
import vm from "node:vm";

console.log("run time");
const read = vm.runInThisContext("(o, key) => o[key]");
const readUnspelled = vm.runInThisContext("o => [o.unspelled, o.unspelleD, o.ab\\u0101, typeof o.hasOwnProperty]");
const made = (...parts) => parts.join(process.argv[9] ?? "");
const [unspelled, wide] = [made("unsp", "elled"), made("a", "b\u0101")];
const narrow = made("\u0101unsp", "elled").slice(1);
const keys = [
  "size",
  "sizE",
  "siz",
  "sizes",
  "0",
  "-1",
  "",
  "stack",
  "lastIndex",
  "exports",
  "length",
  unspelled,
  wide,
];
const many = count => Object.fromEntries(Array.from({ length: count }, (_, n) => ["k" + n, n]));
const removed = { first: 1, size: 2, last: 3 };
delete removed.size;
const objects = [
  {},
  { size: 1 },
  { size: undefined, sizE: 2 },
  { [unspelled]: 3 },
  { [narrow]: 4 },
  { [wide]: 5 },
  { 0: 6, [-1]: 7, [Symbol("size")]: 8 },
  { ...many(31), size: 9 },
  { ...many(40), size: 10 },
  Object.defineProperty({}, "size", { get: () => 11 }),
  Object.defineProperty({}, unspelled, { value: 12 }),
  Object.create({ size: 13, [unspelled]: 14 }),
  Object.create(null),
  Object.freeze({ size: 15 }),
  Object.setPrototypeOf(/a/g, Object.prototype),
  Object.setPrototypeOf(new String("ab"), Object.prototype),
  Object.setPrototypeOf([1], Object.prototype),
  new Proxy({}, { get: (_, key) => key }),
  removed,
];
function show() {
  for (const o of objects) console.log(keys.map(key => read(o, key)).join(), readUnspelled(o).join());
}
show();
objects[0].siz = 16;
show();
