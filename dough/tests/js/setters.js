// Stores that meet inherited accessors, and functions that get properties. The profile is only of the first part.
"use strict";
const out = [];
const log = [];
const accessor = name => ({ set: function (v) { log.push(name + v); }, configurable: true });
const top = Object.defineProperties({}, { a: accessor("top a"), b: accessor("top b"), c: accessor("top c"), d: accessor("top d"), e: accessor("top e") });
for (let i = 0; i < 30; i++) top["filler" + i] = i;
Object.defineProperty(top, "f", accessor("top f"));
const middle = Object.create(top);
const make = () => Object.create(middle);
const kept = make();
const attempt = f => {
  try {
    return f();
  } catch (e) {
    return e.name;
  }
};
const stores = [o => (o.a = 1), o => (o.b = 2), o => (o.c = 3), o => (o.d = 4), o => (o.e = 5), o => (o.f = 6)];
const url = new URL("http://a.b/");
const native = (o, n) => (o.pathname = "/" + n);
const above = (o, p) => (o.__proto__ = p);
function marked(n) {
  const f = function named(x, y) {};
  f.mark = n;
  return Reflect.ownKeys(f).join() + f.mark + f.name + f.length + (f.prototype.constructor === f);
}
const renamed = n => attempt(() => ((() => {}).name = n));

const changes = [
  () => Object.defineProperty(top, "a", accessor("other a")),
  () => Object.defineProperty(top, "b", { value: 0, writable: true }),
  () => delete top.c,
  () => Object.defineProperty(middle, "d", { value: 0, writable: false }),
  () => Object.defineProperty(top, "e", { get: () => 1, set: undefined }),
  () => { for (let i = 0; i < 30; i++) delete top["filler" + i]; },
  () => Object.defineProperty(kept, "f", { value: 0, writable: true }),
  () => Object.defineProperty(Function.prototype, "mark", accessor("function mark")),
  () => Object.defineProperty(URL.prototype, "pathname", accessor("url")),
  () => Object.setPrototypeOf(middle, new Proxy({}, { set: (t, k) => (log.push("proxy " + k), true) })),
];
for (let round = 0; round < (process.env.DOUGH_PROFILE ? 200 : 500); round++) {
  if (round > 200 && round % 20 === 0) changes.shift()?.();
  for (const o of [make(), kept]) out.push(stores.map(store => attempt(() => store(o))).join(), JSON.stringify(o));
  native(url, round);
  const o = {};
  above(o, round % 2 ? middle : null);
  out.push(url.href, Object.getPrototypeOf(o) === middle, marked(round), renamed(round), log.splice(0).join());
}
console.log(out.map(String).join("\n"));
