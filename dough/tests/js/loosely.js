// Comparisons of what nothing is known of, and of objects that have nothing to convert them
const show = v => (typeof v === "symbol" ? "symbol" : typeof v + " " + String(v));
const attempt = f => { try { return show(f()); } catch (e) { return e.name; } };
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
const values = [true, false, 0, 1, -0, 0.5, NaN, "", "0", "1", "true", null, undefined, 1n, 0n, {}, [], [0], [1], new Boolean(false), { valueOf: () => 0 }, { toString: () => "1" }, Symbol.iterator, () => 1];
const far = [x => x, x => x, x => x, x => x, x => x, x => x];
let serial = 0;
for (const test of ["a == false", "a == true", "false == a", "a != false", "a == b", "a != b", "a == (i > 2)", "!b == a", "a < b", "a >= b", "a > b", "a <= b"]) {
  const all = [];
  for (const usual of [[true, false], [false, false], [1, 2], [0.5, 1.5], [{}, {}], ["a", "b"], [null, {}]]) {
    const run = new Function("far", `return (p, q, i) => { /* ${++serial} */ const a = far[i % 6](p), b = far[(i + 1) % 6](q); return ${test} ? "y" : "n"; };`)(far);
    for (let i = 0; i < 300; i++) all.push(run(usual[i & 1], usual[(i >> 1) & 1], i));
    for (const [i, p] of values.entries()) for (const q of values) all.push(attempt(() => run(p, q, i)));
  }
  console.log(test, hash(all.join("")));
}
function reused(o, f) { var v = o.list, t = o.name, n = v.length + t.length; v = f(n); t = f(n + 1); return (t > v ? 1 : 0) + (v + t) + (v < 3 ? 2 : 0); }
let sum = 0;
for (let i = 0; i < 3000; i++) sum += reused({ list: [1, 2], name: "ab" }, far[i % 6]);
console.log(sum, reused({ list: "xy", name: "" }, String), reused({ list: [], name: [] }, () => ({})));

function A() {}
function B() {}
B.prototype = Object.create(A.prototype);
const ways = [(x, y) => x < y, (x, y) => x >= y, (x, y) => x + y, (x, y) => x - y, x => `${x}`, x => x == "[object Object]", x => ({ [x]: 1 })[x], x => +x, x => [x] + "", x => String(x)];
const look = name => { const all = []; for (let i = 0; i < 200; i++) for (const way of ways) for (const o of [new A(), new B(), {}, { a: 1 }]) all.push(attempt(() => way(o, new B()))); console.log(name, hash(all.join()), all.slice(20, 24).join()); };
const { toString, valueOf } = Object.prototype;
look("plain");
for (const [name, holder] of [["A", A.prototype], ["B", B.prototype], ["all", Object.prototype]]) {
  for (const [key, value] of [["toString", () => "t"], ["valueOf", () => 7], [Symbol.toStringTag, "Tag"], [Symbol.toPrimitive, hint => hint], ["toString", null], ["valueOf", undefined]]) {
    const was = Object.getOwnPropertyDescriptor(holder, key);
    Object.defineProperty(holder, key, { value, configurable: true, writable: true });
    look(name + " " + String(key));
    if (was) Object.defineProperty(holder, key, was);
    else delete holder[key];
    look("back");
  }
}
Object.prototype.toString = () => "set";
look("assigned");
Object.prototype.toString = toString;
Object.setPrototypeOf(A.prototype, Map.prototype);
look("under Map");
Object.setPrototypeOf(A.prototype, new Proxy({}, { get: (t, k) => (k === Symbol.toStringTag ? "P" : t[k]) }));
look("under a proxy");
Object.setPrototypeOf(A.prototype, null);
look("under nothing");
for (const o of [Object.create(Map.prototype), Object.create(Math), Object.create(JSON), Object.create(Promise.prototype), (function () { return arguments; })(), new Error("e"), /x/, Object.create(null), globalThis, Object.prototype]) console.log(attempt(() => o + ""), attempt(() => o < {}));
