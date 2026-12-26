// Most objects that only the bridge holds lead nowhere. The few that lead back to the engine keep what they lead to.
const [make, keep, kept] = (0, eval)(
  `/* bun:jsc */ class Made { constructor(n) { this.n = n; } }; const all = []; [n => new Made(n), o => all.push(o), n => all[n]] // ${process.argv.length}`,
);
const table = new WeakMap();
const wrap = (o, depth) => (depth ? wrap({ inner: o }, depth - 1) : o);
const unwrap = o => (o.inner ? unwrap(o.inner) : table.has(o) ? unwrap(table.get(o)) : o.n);
const behind = (key, value) => (table.set(key, value), key);
function fill(name) {
  let [count, sum] = [0, 0];
  for (let n = 0; n < 60000; n++) {
    const own = { n };
    own.self = own;
    behind(make(n), own);
    if (n % 97) continue;
    const shared = wrap(n & 1 ? make(n) : own, n % 11 ? n % 3 : 70);
    behind(make(-1), shared);
    count = keep([wrap(shared, 1), behind(make(-1), shared), behind({}, behind(make(-1), shared))][(n % 5) >> 1]);
  }
  for (let n = 0; n < count; n++) sum += unwrap(kept(n));
  console.log(name, count, sum);
}
fill("alone");
// The members of Reflect do not decide which methods of the bridge are traps.
Reflect.flags = Reflect.parent = Reflect.describe = Reflect.isImplicit = 1;
const { runInNewContext } = await import("node:vm");

// The guard of contexts remembers prototypes.
const use = runInNewContext(
  `o => [o.a, o.b, "b" in o, typeof o.constructor, (o.c = 1, Object.hasOwn(o, "c")), delete o.c].join()`,
);
const prototypeOf = runInNewContext("Object.getPrototypeOf");
console.log(prototypeOf({}) === Object.prototype, prototypeOf([]) === Array.prototype);
const unread = [{}, []].map(runInNewContext("o => o"));
for (const o of unread) console.log(use(Object.setPrototypeOf(o, null)), prototypeOf(o));
const middle = {};
const o = { __proto__: middle, a: 1 };
for (const changed of [middle, o])
  for (const prototype of [null, { b: 2 }, null, { __proto__: null, b: 3, set c(_) {} }, Object.prototype, null])
    console.log(Object.setPrototypeOf(changed, prototype) && use(o), use(o));
fill("with a context");
