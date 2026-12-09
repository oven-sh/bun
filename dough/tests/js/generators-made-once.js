// The prototype of a generator function that is called once is only made if somebody can see it.
const proto = Object.getPrototypeOf, G = proto(function* () {}).prototype, A = proto(async function* () {}).prototype;
const kinds = { sync: [() => function* (a) { yield a; }, G], async: [() => async function* (a) { yield a; }, A] };
const show = (name, f) => { let r; try { r = f(); } catch (e) { r = e.name; } console.log(name, r); };
for (const [kind, [make, above]] of Object.entries(kinds)) {
  const each = (name, f) => { let last, same = true; for (let i = 0; i < 1500; i++) { const fn = make(), r = String(f(fn, fn(i))); same &&= i === 0 || r === last; last = r; } console.log(kind, name, last, same); };
  each("asked of the generator", (f, g) => [proto(g) === f.prototype, proto(proto(g)) === above, proto(g) !== proto(make()())]);
  each("asked of the function", (f, g) => [f.prototype === proto(g), g instanceof f, f.prototype.isPrototypeOf(g), g instanceof make()]);
  each("other ways", (f, g) => [g.__proto__ === f.prototype, Reflect.getPrototypeOf(g) === f.prototype, proto(new Proxy(g, {})) === f.prototype, proto(proto(Object.create(g))) === f.prototype]);
  each("added", (f, g) => { const before = g.extra; f.prototype.extra = 1; return [before, g.extra, "extra" in g, make()().extra]; });
  each("added from below", (f, g) => { proto(g).extra = 2; return [f.prototype.extra, f().extra, make()().extra]; });
  each("shadowed", (f, g) => { const next = g.next; f.prototype.next = () => 5; return [next === above.next, g.next()]; });
  each("replaced", (f, g) => { f.prototype = {}; return [proto(g) === f.prototype, proto(proto(g)) === above, proto(f()) === f.prototype]; });
  each("nothing", (f, g) => { f.prototype = null; return [proto(proto(g)) === above, proto(f()) === above]; });
  each("second", (f, g) => { const h = f(); return [proto(g) === proto(h), proto(f()) === f.prototype]; });
  each("moved", (f, g) => { const o = {}; Object.setPrototypeOf(g, o); return [proto(g) === o, f.prototype !== o, proto(g) === o, proto(f()) === f.prototype]; });
  each("own", (f, g) => { g.a = 1; g.b = 2; f.prototype.c = 3; return [g.a, g.b, g.c, Object.keys(g), proto(g) === f.prototype]; });
  each("frozen", (f, g) => { Object.freeze(g); f.prototype.c = 3; return [g.c, proto(g) === f.prototype, Object.isFrozen(g), Reflect.setPrototypeOf(g, f.prototype), Reflect.setPrototypeOf(g, {})]; });
  each("inherited from", (f, g) => { const o = Object.create(g), before = o.c; f.prototype.c = 3; return [before, o.c]; });
  each("named", (f, g) => [f.name, f.length, Object.getOwnPropertyNames(f), proto(g) === f.prototype]);
  each("listed", (f, g) => { let n = 0; for (const k in g) n++; f.prototype.c = 1; for (const k in g) n += 10; return n; });
  each("done", (f, g) => { g.return(); return [proto(g) === f.prototype]; });
  each("text", (f, g) => [Object.prototype.toString.call(g), require("util").inspect(g), Bun.inspect(g), g.constructor === above.constructor]);
  each("equal", (f, g) => [Bun.deepEquals(g, make()(), true), require("util").isDeepStrictEqual(g, make()())]);
}
const methods = () => ({ *m() { yield super.toString === Object.prototype.toString; }, async *[Symbol.asyncIterator]() { yield 1; } });
show("method", () => { const o = methods(), g = o.m(); return [g.next().value, proto(g) === o.m.prototype].join(); });
show("loop", () => { let n = 0; for (let i = 0; i < 3000; i++) for (const v of (function* () { yield i; yield 1; })()) n += v; return n; });
show("spread", () => { let n = 0; for (let i = 0; i < 3000; i++) n += [...(function* () { yield i; yield* (function* () { yield 2; })(); })()].length; return n; });
G.added = 7;
show("above", () => kinds.sync[0]()().added);
const next = G.next;
G.next = function () { return { done: true }; };
show("other next", () => [...kinds.sync[0]()(1)].length);
G.next = next;
const run = (self, args, f) => new Promise((ok, fail) => { const step = r => (r.done ? ok(r.value) : Promise.resolve(r.value).then(v => step(f.next(v)), fail)); step((f = f.apply(self, args)).next()); });
(async () => {
  let n = 0;
  for (let i = 0; i < 3000; i++) n += await run(null, [i], function* (a) { return (yield a) + (yield 1); });
  for (let i = 0; i < 1000; i++) for await (const v of methods()) n += v;
  const kept = kinds.sync[0](), ref = (() => { const o = {}; kept(o).next(); return new WeakRef(o); })();
  await new Promise(done => setTimeout(done, 1));
  Bun.gc(true);
  console.log(n, ref.deref() === undefined, proto(kept.prototype) === G, proto(kept()) === kept.prototype);
})();
const by = (o, name) => o[name], odd = [[1, 2], new Map([[1, 2]]), function f(a) {}, /a/g, new Error("m"), new Uint8Array(2), new Proxy({}, { get: (t, k) => k }), new String("ab"), (function () { return arguments; })(1), Math, globalThis];
for (const name of ["length", "size", "name", "lastIndex", "message", "callee", "PI", "push", "0", "-0", "constructor", "nothing"]) {
  const read = (0, eval)(`(by => o => by(o, ${JSON.stringify(name)}))`)(by);
  console.log(name, odd.map(o => { let v; for (let i = 0; i < 400; i++) v = read(o); return typeof v === "function" ? v.name : String(v); }).join());
}
