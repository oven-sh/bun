// A computed name is found again after others have taken its place among the recent ones.
const crowd = Array.from({ length: 6000 }, (_, i) => ({ ["c" + i]: 1, ["d" + i]: 2, ["e" + i]: 3 })), names = crowd.map(Object.keys);
function pushOut() {
  let sum = 0;
  for (let i = 0; i < crowd.length; i++) for (const name of names[i]) sum += crowd[i][name];
  return sum;
}
const { hasOwnProperty } = Object.prototype, mark = Symbol("mark"), log = [];
const get = (o, k) => o[k], has = (o, k) => k in o, owns = (o, k) => hasOwnProperty.call(o, k);
function set(o, k, v) {
  "use strict";
  o[k] = v;
}
const alike = () => ({ a: 1, b: 2, c: 3, [mark]: 4 }), usual = alike(), keys = ["a", "b", "c"], made = ["a", "b"].map(k => [k, ""].join(""));
function asUsual(times) {
  let sum = 0;
  for (let i = 0; i < times; i++) {
    const k = keys[i % 3];
    set(usual, k, i & 7);
    sum += get(usual, k) + has(usual, k) + has(usual, "none") + owns(usual, k) + owns(usual, "none");
  }
  return sum;
}
const map = { a: 1, gone: 2, 12: 3, b: 4 };
delete map.gone;
const large = Object.fromEntries(Array.from({ length: 700 }, (_, i) => ["a" + i, i]));
const odd = [
  [usual, "a"], [usual, made[0]], [usual, made[1]], [usual, mark], [alike(), "none"], [alike(), "toString"], [alike(), "12"],
  [{ get a() { return log.push("get"), 5; }, set a(v) { log.push("set " + v); } }, "a"],
  [Object.create({ set a(v) { log.push("inherited " + v); } }), "a"],
  [Object.create({ a: 6 }), "a"], [Object.create(Object.freeze({ a: 6 })), "a"],
  [Object.freeze({ a: 7 }), "a"], [Object.preventExtensions({ b: 1 }), "a"], [Object.defineProperty({}, "a", { value: 8 }), "a"],
  [new Proxy({ a: 9 }, new Proxy({}, { get: (_, trap) => void log.push(trap) })), "a"],
  [Object.create(new Proxy({}, { has: () => true, get: () => 10 })), "a"],
  [(function (a) { return arguments; })(11), "length"], [(function (a) { return arguments; })(11), "0"],
  [[1, 2, 3], "length"], [[1, 2, 3], "1"], [new Uint8Array(2), "1"], [new Uint8Array(2), "1.5"], [new Uint8Array(2), "length"],
  [new String("ab"), "length"], [new String("ab"), "1"], [function f(a, b) {}, "length"], [function f() {}, "prototype"], [class { static a = 12 }, "a"],
  [/x/g, "lastIndex"], [new Error("e"), "message"], [globalThis, "Map"], [globalThis, "none"], [globalThis, "TextEncoder"],
  [map, "a"], [map, "gone"], [map, "12"], [map, "toString"], [large, "a600"], [large, "none"], [Object.create(null), "a"],
];
let all = 0;
for (const [o, k] of odd) {
  all += asUsual(30000) + pushOut();
  const seen = [get, has, owns].map(f => (pushOut(), f(o, k))), before = seen[0];
  pushOut();
  try {
    set(o, k, o === globalThis ? before : 1);
  } catch (e) {
    seen.push(e.name);
  }
  pushOut();
  console.log(String(k), ...[...seen, get(o, k), has(o, k), owns(o, k)].map(v => (typeof v === "function" || typeof v === "object" ? typeof v : v)), log.splice(0).join());
}
console.log(all);
