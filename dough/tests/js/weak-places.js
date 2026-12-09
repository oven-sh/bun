// has, get and set of weak maps that share a search, and lists of symbols that are taken to be empty.
const sum = (f, n) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s; };
const check = (o, m) => m.has(o) || fail("no"), fail = text => { throw TypeError(text); };
const get = (o, m) => (check(o, m), m.get(o)), set = (o, m, v) => (check(o, m), m.set(o, v), v);
const x = new WeakMap(), y = new WeakMap();
class A {
  constructor(v) { x.set(this, v); y.set(this, { v }); }
  inc() { return set(this, x, get(this, x) + 1); }
  both() { return get(this, x) + get(this, y).v; }
}
const all = [new A(1), new A(2), new A(3)];
console.log(sum(i => all[i % 3].inc(), 3000), sum(i => all[i % 3].both(), 3000));
for (const other of [{}, 1, "a", null, undefined, Symbol("s"), Symbol.for("r"), () => 1, [1], new Proxy({}, {})]) {
  try { console.log(A.prototype.inc.call(other)); } catch (e) { console.log(e.name, e.message); }
}
const keys = [{}, [], () => 1, new Map(), new Uint8Array(1), new Proxy({}, {}), Symbol("k"), globalThis, /a/, new Error("e")], m = new WeakMap();
const count = k => { if (m.has(k)) m.set(k, m.get(k) + 1); else m.set(k, 1); return m.get(k); };
console.log(sum(i => count(keys[0]), 3000), sum(i => count(keys[i % keys.length]), 3000));
const put = (to, k, v) => to.set(k, v) === to;
console.log(sum(i => put(m, keys[i & 1], i), 3000));
for (const [to, k] of [[m, 1], [m, "a"], [m, Symbol.for("r")], [m, null], [new Map(), 1], [{ set: WeakMap.prototype.set }, {}], [m, Symbol()]]) {
  try { console.log(put(to, k, 1)); } catch (e) { console.log(e.name); }
}
const between = (k, how) => { if (!m.has(k)) return -1; how(k); return m.get(k) ?? -2; };
const ways = [() => {}, k => m.delete(k), k => { m.delete(k); m.set({}, 9); }, k => { for (let i = 0; i < 40; i++) m.set({}, i); }, k => { m.delete(k); m.set({}, 1); m.set(k, 5); }];
for (const how of ways) console.log(sum(i => { const k = {}; m.set(k, 2); return between(k, how); }, 2000));
const inline = k => { if (!m.has(k)) return -1; m.delete(k); const a = m.get(k); m.set({}, 7); m.set(k, 3); return (a ?? 10) + m.get(k); };
console.log(sum(i => { const k = {}; m.set(k, 2); return inline(k); }, 3000));
let kept;
const lastUse = i => { const k = {}; m.set(k, i); if (!m.has(k)) return -1; for (let n = 0; n < 50; n++) kept = new Array(40).fill(n); return m.get(k); };
console.log(sum(lastUse, 3000));
const memo = new WeakMap(), once = k => { let v = memo.get(k); if (v === undefined) memo.set(k, (v = { n: 0 })); return ++v.n; };
console.log(sum(i => once(all[i % 3]), 3000), sum(i => once({}), 3000));
WeakMap.prototype.set = function () { return 5; };
console.log(put(m, {}, 1), all[0].inc(), all[0].inc());

const symbols = Object.getOwnPropertySymbols, s = Symbol("s"), hidden = Symbol("h");
const many = o => { let n = 0; for (const k of symbols(o)) n += k.description.length; return n; };
const plain = [{ a: 1 }, { a: 1, b: 2 }, {}, Object.create(null), new A(1)];
console.log(sum(i => many(plain[i % 5]), 3000), sum(i => symbols(plain[i % 5]).length, 3000));
const lists = [];
sum(i => lists.push(symbols(plain[0])), 3000);
lists[0].push(1);
console.log(lists[1].length, lists[2999].length, lists[2998] === lists[2999], Array.isArray(lists[2999]));
const dict = {};
for (let i = 0; i < 300; i++) dict["k" + i] = i;
delete dict.k5;
console.log(sum(() => many(dict), 3000), (dict[s] = 1), sum(() => many(dict), 3000), delete dict[s], sum(() => many(dict), 3000));
plain[1][s] = 1;
Object.defineProperty(plain[2], hidden, { value: 1 });
console.log(sum(i => many(plain[i % 5]), 3000));
const added = o => { const before = many(o); o[s] = 1; return before + 10 * many(o); };
console.log(sum(() => added({ a: 1 }), 3000));
for (const other of [[1], "a", 1, () => 1, new Proxy({}, { ownKeys: () => [s] }), Math, globalThis.JSON, class { static [s] = 1; }, (function () { return arguments; })()]) console.log(many(other));
for (const nothing of [null, undefined]) try { many(nothing); } catch (e) { console.log(e.name); }
const late = o => { const list = symbols(o); let n = 0; for (const k of list) n++; list.push(1); for (const k of list) n++; return n + list.length; };
console.log(sum(() => late(plain[0]), 3000));
Array.prototype[Symbol.iterator] = function* () { yield s; };
console.log(many(plain[0]));
