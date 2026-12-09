// `in` where shapes give different answers, and objects that are the same each time at places that have seen others.
class A { constructor() { this.x = 1; } }
class B { constructor() { this.y = 1; } }
class C { constructor() { this.z = 1; } get x() { return 3; } }
const lots = { two: [new A(), new B()], three: [new A(), new B(), new C()], literal: [{ x: 1 }, { y: 1 }, { y: 1, x: undefined }], many: [new A(), new B(), new C(), { x: 1 }, { q: 1 }, [], () => 0] };
const late = { none() {}, above: () => (B.prototype.x = 5), top: () => (Object.prototype.x = 6), gone: l => delete l[0].x, more: l => (l[1].x = 7), other: l => l.push(new Proxy({}, { has: () => true })), wrong: l => l.push(1), reparent: l => Object.setPrototypeOf(l[1], A.prototype) };
for (const name in lots) for (const change in late) {
  const list = lots[name].map(o => (typeof o === "function" || Array.isArray(o) ? o : Object.assign(Object.create(Object.getPrototypeOf(o)), o)));
  const ask = new Function("o", `return "x" in o ? o.x : "y" in o; // ${name} ${change}`);
  let said = "";
  for (let i = 0; i < 600; i++) {
    if (i === 400) late[change](list);
    let v;
    try { v = ask(list[i % list.length]); } catch (e) { v = e.name; }
    if (i % 100 > 92) said += v + " ";
  }
  delete B.prototype.x, delete Object.prototype.x;
  console.log(name, change, said);
}
const [get, put, lazily] = ["o.v", "o.v = v", "o.w ??= v"].map(it => new Function("o", "v", "return " + it));
for (const o of [{ v: 1 }, { a: 1, v: 2 }, { a: 1, b: 2, v: 3 }, Object.create({ v: 4 })]) for (let i = 0; i < 50; i++) get(o), put(o, i), lazily(o, i);
const changes = { none() {}, adds: o => (o.more = 1), drops: o => delete o.v, freezes: o => Object.freeze(o), getter: o => Object.defineProperty(o, "v", { get: () => -1, set() {}, configurable: true }), forgets: o => delete o.w, flips: (o, i) => (i & 1 ? delete o.w : (o.w = i)) };
for (const name in changes) {
  const only = { k: 0, v: 0 }, loop = new Function("o", "get", "put", "lazily", "change", `return n => { let s = 0; for (let i = 0; i < n; i++) { if (i >= 700) change(o, i); put(o, i); s += (get(o) | 0) + lazily(o, i); } return s; } // ${name}`);
  console.log(name, loop(only, get, put, lazily, changes[name])(900), JSON.stringify(only));
}
