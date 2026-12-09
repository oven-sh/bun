// An object is put between a prototype and what it has inherited from, or a property on the prototype.
const N = 30000;
function between(o, props) {
  const it = Object.create(Object.getPrototypeOf(o), props);
  Object.setPrototypeOf(o, it);
  return it;
}
function check(name, run, change) {
  let before;
  for (let i = 0; i < N; i++) before = run(i);
  change();
  let after;
  for (let i = 0; i < 3; i++) after = run(i);
  console.log(name, before, after);
}
const value = v => ({ value: v, writable: true, configurable: true, enumerable: true });
{
  class A {} class B extends A {} function Q() {}
  Q.prototype = Object.create(A.prototype);
  new Q();
  const b = new B();
  check("instanceof, made here", () => new B() instanceof Q, () => Object.setPrototypeOf(B.prototype, Q.prototype));
  check("instanceof, still", () => b instanceof A && b instanceof B, () => between(B.prototype, {}));
}
{
  class A {} class B extends A {} class C extends B {} class D extends B {}
  const all = [new C(), new D(), new B(), new A()];
  check("instanceof among many", i => all.map(o => o instanceof B).join() + (all[i & 3] instanceof B ? "" : ""), () => between(B.prototype, {}));
  check("and once more", i => [all[0] instanceof C, all[1] instanceof C, all[i & 1] instanceof A].join(), () => between(C.prototype, { x: value(1) }));
}
{
  class A { static [Symbol.hasInstance](v) { return Function.prototype[Symbol.hasInstance].call(this, v); } }
  function Q() {}
  const top = {}, middle = Object.create(top), low = Object.create(middle, { [Symbol.hasInstance]: value(undefined) });
  Q.prototype = Object.create(Object.prototype);
  new Q();
  function Low() {}
  Low.prototype = low;
  check("past one that has the symbol", () => new Low() instanceof Q, () => Object.setPrototypeOf(top, Q.prototype));
}
{
  class A { m() { return "A"; } get g() { return "a"; } } class B extends A {} class C extends B { m() { return super.m() + super.g; } }
  const c = new C(), b = new B();
  check("method", () => b.m() + b.g + c.m(), () => between(B.prototype, { m: value(() => "Q"), g: value("q") }));
  check("super", () => c.m(), () => between(C.prototype, { m: value(() => "R"), g: value("r") }));
}
{
  class A {} class B extends A {}
  const b = new B();
  let q;
  check("absent", () => [b.later, "later" in b].join(), () => { q = between(B.prototype, {}); q.later = 1; });
  check("absent, far", () => [b.far, "far" in b].join(), () => { between(q, {}).far = 2; });
  let log = "";
  check("a setter", i => { const o = new B(); o.put = i; return Object.keys(o).join() + log; }, () => between(B.prototype, { put: { set(v) { log = "set"; } } }));
  check("read only", i => { const o = new B(); try { o.fixed = i; } catch {} return Object.keys(o).join(); }, () => between(A.prototype, { fixed: { value: 1 } }));
  check("keys", () => { let s = ""; for (const k in b) s += k; return s; }, () => between(B.prototype, { more: value(1) }));
  check("elements", i => [b[1], 1 in b].join(), () => between(B.prototype, { 1: value("one") }));
  check("primitive", () => `${b}` + (b + 1), () => between(B.prototype, { [Symbol.toPrimitive]: value(() => "p") }));
  check("json", () => JSON.stringify(b), () => between(B.prototype, { toJSON: value(() => "j") }));
  check("tag", () => Object.prototype.toString.call(b), () => between(B.prototype, { [Symbol.toStringTag]: value("T") }));
  check("ancestors", () => { let n = 0; for (let o = b; o; o = Object.getPrototypeOf(o)) n++; return n; }, () => between(A.prototype, {}));
  const p = Object.create(Object.prototype);
  check("isPrototypeOf", () => p.isPrototypeOf(b), () => Object.setPrototypeOf(Object.getPrototypeOf(Object.getPrototypeOf(A.prototype)), p));
}
function scenes(how, put, check, value) {
  {
    function* g() { yield 1; yield 2; }
    check(how + ": next of generators", () => { let s = 0; for (const x of g()) s += x; return s; }, () => put(g.prototype, "next", () => ({ done: true })));
  }
  {
    function* g() { yield 1; yield 2; }
    check(how + ": iterator of generators", () => { let s = 0; for (const x of g()) s += x; return s; }, () => put(g.prototype, Symbol.iterator, () => [7][Symbol.iterator]()));
  }
  {
    function* g() { yield 1; yield 2; }
    let n = 0;
    check(how + ": return of generators", () => { for (const x of g()) break; return n; }, () => put(g.prototype, "return", () => (n++, {})));
  }
  {
    function* g() { yield 1; yield 2; }
    check(how + ": spread of generators", () => [...g()].join() + Math.max(...g()), () => put(g.prototype, "next", () => ({ done: true })));
  }
  {
    function* g() { yield 1; yield 2; }
    function* h() { yield* g(); }
    check(how + ": delegation", () => [...h()].join(), () => put(g.prototype, "next", () => ({ done: true })));
  }
  {
    function* g() { yield 1; yield 2; }
    check(how + ": destructuring", () => { const [a, b] = g(); return a + b; }, () => put(g.prototype, "next", () => ({ value: 5, done: false })));
  }
  {
    class L extends Array {}
    const l = L.of(1, 2);
    check(how + ": lists", () => { let s = 0; for (const x of l) s += x; return s + [...l].join(); }, () => put(L.prototype, Symbol.iterator, () => [7][Symbol.iterator]()));
  }
  {
    class F { static make() { return "F"; } } class G extends F {} class H extends G {}
    check(how + ": statics", () => H.make() + G.make(), () => put(G, "make", () => "Q"));
  }
  {
    const it = { [Symbol.iterator]() { let i = 0; return Object.create(base, { next: value(() => ({ value: i, done: i++ > 2 })) }); } }, base = {};
    let n = 0;
    check(how + ": return of iterators", () => { for (const x of it) break; return n; }, () => put(base, "return", () => (n++, {})));
  }
}
const ways = {
  between: (o, key, v) => between(o, { [key]: value(v) }),
  defined: (o, key, v) => Object.defineProperty(o, key, value(v)),
  assigned: (o, key, v) => Object.assign(o, { [key]: v }),
};
for (const how in ways) new Function(`return ${scenes} // ${how}`)()(how, ways[how], check, value);
check("numbers", i => [(i * 0).later, (0.5).later].join(), () => between(Number.prototype, { later: value("n") }));
check("texts", i => ["a".later, ("b" + (i & 1)).later].join(), () => between(String.prototype, { later: value("t") }));
check("booleans", i => [(i < 0).later].join(), () => between(Boolean.prototype, { later: value("b") }));
check("wrapped", i => new Number(2) * 3, () => between(Number.prototype, { [Symbol.toPrimitive]: value(() => 10) }));
check("functions", () => { function Z() {} return {} instanceof Z; }, () => between(Function.prototype, { unrelated: value(1) }));
{
  let n = 0;
  check("return of arrays' iterators", () => { for (const x of [1, 2]) break; return n; }, () => between(Object.getPrototypeOf([][Symbol.iterator]()), { return: value(() => (n++, {})) }));
}
check("holes", () => [1, , 3].map(x => x).join(), () => between(Array.prototype, { 0: value("h"), 1: value("i") }));
check("thenables", () => typeof new Map().then, () => between(Map.prototype, { then: value(1) }));
check("descriptors", () => { const o = {}; Object.defineProperty(o, "x", { value: 1 }); return Object.keys(o).join(); }, () => { Object.prototype.enumerable = true; });
delete Object.prototype.enumerable;
check("like lists", () => Array.from({ length: 2 }, (v, i) => i).join(), () => { Object.prototype[Symbol.iterator] = function* () { yield 7; }; });
