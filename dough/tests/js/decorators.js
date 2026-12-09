const log = (...a) => console.log(...a);
const show = c => JSON.stringify({ keys: Object.keys(c), kind: c.kind, name: typeof c.name === "symbol" ? c.name.toString() : c.name, tn: typeof c.name, static: c.static, private: c.private, access: c.access && Object.keys(c.access), md: typeof c.metadata, proto: Object.getPrototypeOf(c) === Object.prototype });
const d = n => (log("eval", n), function (v, c) { "use strict"; log("call", n, typeof this, arguments.length, typeof v === "object" ? Object.keys(v) : typeof v, v?.name, show(c)); c.addInitializer(function () { log("extra", n, typeof this, this?.name) }); if (c.kind === "field") return function (x) { log("init", n, x, typeof this); return x }; if (c.kind === "accessor") return { init(x) { log("ainit", n, x); return x } } });
const k = n => (log("key", n), n);
const o = { f: d("o.f"), g: { h: d("o.g.h") } };
log(typeof Symbol.metadata);
@d("c1") @d("c2") class A extends (log("extends"), Object) {
  @d("f1") @d("f1b") [k("f1")] = log("value f1") ?? 1;
  @d("sf") static [k("sf")] = log("value sf", this.name) ?? 2;
  @d("m") [k("m")]() {}
  @d("sm") static [k("sm")]() {}
  @d("g") get g() { return 1 } @d("s") set g(v) {}
  @d("acc") accessor acc = log("value acc") ?? 3;
  @d("sacc") static accessor sacc = log("value sacc") ?? 4;
  @d("#f") #f = 5; @d("#m") #m() {} @d("#g") get #g() { return 1 } @d("#s") set #g(v) {} @d("#a") accessor #a = 6; @d("s#m") static #sm() {} @d("s#f") static #sf = 7;
  @o.f mm() {} @o.g.h mn() {} @(o.f) mo() {} @d("sym") [Symbol.iterator]() {} @d("num") 5() {}
  plain = log("value plain"); static { log("static block", this === A) }
  constructor() { log("ctor before"); super(); log("ctor") }
}
log("after"); new A(); log(Reflect.ownKeys(A).map(String), Reflect.ownKeys(A.prototype).map(String), Object.getOwnPropertyDescriptor(A, Symbol.metadata ?? Symbol.for("Symbol.metadata")));
{ // replacement
  let orig; const rep = (v, c) => { orig = v; return class R extends v { static r = 1 } };
  @rep class B { static self = B; static th = this; static #p = 1; static hasP(o) { return #p in o } static m() { return B } static #q() {} static hasQ(o) { return #q in o } static x = 1; }
  log(B.name, B.self === B, B.th === B, B.th === orig, orig.m() === B, B.hasP(B), B.hasP(orig), B.hasQ(B), B.hasQ(orig), Object.keys(B), Object.keys(orig));
  const E = @rep class { static n = this.name }; log(E.name, orig.name, E.n);
  const F = @rep class G { static s = G }; log(F.name, orig.name, F.s === F);
}
{ const t = (n, f) => { try { f(); log(n, "ok") } catch (e) { log(n, e.name, e.message) } };
  t("m1", () => { class A { @(() => 1) m() {} } }); t("f1", () => { class A { @(() => 1) f } }); t("a1", () => { class A { @(() => 1) accessor f } }); t("a2", () => { class A { @(() => ({ get: 1 })) accessor f } }); t("a3", () => { class A { @(() => ({ init: 1 })) accessor f } }); t("a4", () => { class A { @(() => () => {}) accessor f } });
  t("c1", () => { @(() => 1) class A {} }); t("c2", () => { @(() => null) class A {} }); t("nf", () => { @(1) class A {} }); t("nf2", () => { class A { @(undefined) m() {} } }); t("ai", () => { class A { @((v, c) => c.addInitializer(1)) m() {} } });
  t("late", () => { let cc; class A { @((v, c) => { cc = c }) m() {} } cc.addInitializer(() => {}) }); t("tdz", () => { class A { @((v, c) => { A }) m() {} } }); t("tdz2", () => { @((v, c) => { A }) class A {} }); t("tdz3", () => { @(A) class A {} }); t("aiundef", () => { class A { @((v, c) => c.addInitializer()) m() {} } });
}
{ let acc = {}; const g = (v, c) => { acc[String(c.name) + c.kind] = c.access };
  class A { @g x = 1; @g #y = 2; @g m() { return 3 } @g #n() { return 4 } @g get p() { return 5 } @g set p(v) { log("set p", v) } @g accessor q = 6; @g accessor #r = 7; @g get #s() { return 8 } @g set #s(v) { log("set s", v) } }
  const a = new A(); for (const [n, x] of Object.entries(acc)) { log(n, x.has(a), x.has({}), x.get?.(a)?.toString().length, x.has.name, x.has.length, x.get?.name, x.set?.length); x.set?.(a, 9); log(x.get?.(a) === 9); try { x.get?.({}) ; log("nothrow") } catch (e) { log(e.name) } }
}
{ const md = (k, v) => (_, c) => { c.metadata[k] = v }; const M = Symbol.metadata ?? Symbol.for("Symbol.metadata");
  @md("a", 1) class A { @md("b", 2) m() {} } @md("c", 3) class B extends A {} class C extends A {} class D { m() {} }
  log(A[M], B[M], Object.getPrototypeOf(B[M]) === A[M], Object.getPrototypeOf(A[M]), C[M] === A[M], Object.hasOwn(C, M), D[M], Function.prototype[M]);
}
{ const w = (v, c) => c.kind === "accessor" ? { get() { return v.get.call(this) + 1 }, set(x) { v.set.call(this, x * 2) }, init: x => x + 100 } : c.kind === "field" ? x => x + 1 : function (...a) { return "w" + v.apply(this, a) };
  class A { @w @w m() { return "m" } @w #n() { return "n" } n() { return this.#n() } @w @w accessor a = 1; @w accessor #b = 1; b() { this.#b = 5; return this.#b } @w @w f = 1; @w get g() { return "g" } @w get #h() { return "h" } h() { return this.#h } @w static s() { return "s" } @w dup() { return 1 } dup() { return 2 } dup2() { return 1 } @w dup2() { return 2 } @w async am() {} @w *gen() {} sup() { return super.toString === Object.prototype.toString } @w sup2() { return super.toString === Object.prototype.toString } }
  const a = new A(); log(a.m(), a.n(), a.a, (a.a = 3, a.a), a.b(), a.f, a.g, a.h(), A.s(), a.dup(), a.dup2(), a.sup2(), Object.getOwnPropertyDescriptor(A.prototype, "m"), Object.getOwnPropertyDescriptor(A.prototype, "a"));
  const order = []; const i = n => (v, c) => c.kind === "field" ? x => (order.push(n), x + n) : { init: x => (order.push(n), x + n) }; class B { @i("1") @i("2") f = ""; @i("3") @i("4") accessor g = "" } const b = new B(); log(b.f, b.g, order);
  class N { @w fn = function () {}; @(() => {}) an = () => {}; @(() => {}) static cn = class {}; @(() => {}) accessor q = () => {} } log(new N().an.name, N.cn.name, new N().q.name);
}
