// Names behind a `with`.
globalThis.outer = "global";
var log = [];
const bodies = ["with (o) { return a; }", "with (o) { return [a, typeof b, up, Math.abs(-1), outer]; }", "with (o) { return m(1); }", "with (o) { a = i; } return [o.a, a];", "with (o) { b = i; } return [o.b, b];", "with (o) { a += 1; a++; return a; }", "with (o) { var a = i; } return [o.a, a];", "with (o) { return function () { return [a, b]; }; }", "with (o) { return (function () { 'use strict'; a = i; return [a, typeof none]; })(); }",
  "with (o) { return [1, 2].map(function (x) { return m(x) + a; }); }", "with (o) { with (p) { return [a, c, m(2)]; } }", "with (p) { with (o) { return [a, c, m(2)]; } }", "with (o) { let a = 'let'; return [a, m(3)]; }", "with (o) { { let t = a; return (() => [t, a])(); } }", "with (o) { a = (delete o.a, i); } return [o.a, a];", "with (o) { return (function () { 'use strict'; a = (delete o.a, i); return o.a; })(); }", "with (o) { b = (o.b = 0, i); } return [o.b, b];",
  "with (o) { return delete a; }", "with (o) { return late; } let late = 1;", "with (o) { fixed = 2; } return fixed;", "with (o) { return none; }", "with (o) { return g; }", "with (o) { s = i; return o.set; }", "with (o) { for (var k = 0, t = 0; k < 3; k++) t += a; return t; }", "for (var k = 0, t = []; k < 3; k++) with (k === 1 ? p : o) t.push(a); return t;", "try { with (o) { throw a; } } catch (e) { return [e, a]; }", "x: with (o) { if (i & 1) break x; return a; } return a;",
  "with ([1, 2]) { return [length, typeof values, typeof join, join('-')]; }", "with ('ab') { return [length, charAt(1)]; }", "with (i) { return toFixed(1); }", "with (null) { return 1; }", "with ({ a: i, b: 2 }) { return a + b; }", "with ({ a: i }) { a = 5; return [a, b]; }", "with (o) { return `${a}${b}`; }", "with (o) { return m`x`; }", "with (o) { return new K(a).v; }", "with (o) { return this === undefined ? 0 : arguments[1]; }", "with (o) { [a, b] = [b, a]; return [a, b]; }", "with (o) { return eval('a'); }", "with (o) { function h() { return a; } return h(); }", "with (globalThis) { return [outer, a]; }"];
class Base { m(x) { return [this.a, String(x)].join(); } get g() { return "got" + this.a; } set s(v) { this.set = v; } }
Base.prototype.K = class { constructor(v) { this.v = v; } };
const traced = o => new Proxy(o, { has: (t, k) => (log.push("has " + String(k)), k in t), get: (t, k, r) => (log.push("get " + String(k)), Reflect.get(t, k, r)), set: (t, k, v, r) => (log.push("set " + String(k)), Reflect.set(t, k, v, r)) });
const make = () => Object.assign(new Base(), { a: 1 }), hide = (where, name) => Object.defineProperty(where, Symbol.unscopables, { value: { [name]: true }, configurable: true });
const steps = { same: [make], own: [make, () => hide(make(), "a")], above: [make, make, () => hide(Base.prototype, "m"), () => delete Base.prototype[Symbol.unscopables]], top: [make, make, () => hide(Object.prototype, "a"), () => delete Object.prototype[Symbol.unscopables]], other: [make, () => ({ b: "b", m: x => "other" })], more: [make, () => Object.assign(make(), { b: "own", up: "own", none: 0, late: 0 })],
  inherits: [make, make, () => (Base.prototype.b = Base.prototype.up = "inherited"), () => (delete Base.prototype.b, delete Base.prototype.up)], loses: [make, make, () => ((Base.m = Base.prototype.m), delete Base.prototype.m), () => (Base.prototype.m = Base.m)], proxy: [make, () => traced(make())], below: [make, () => Object.create(traced(make()))], frozen: [make, () => Object.freeze(make())], bare: [() => ({ __proto__: null, a: 1 }), make], getter: [make, () => Object.defineProperty(make(), "a", { get: () => (log.push("a"), 7), configurable: true })] };
for (const body of bodies) {
  const out = [];
  for (const [name, [first, then = first, change = () => {}, undo = () => {}]] of Object.entries(steps)) {
    const f = new Function("up", `var a = "a", b = "b"; const fixed = 1, p = { a: "p", c: "c" }; return function (o, i) { ${body} };`)("up");
    let last;
    const run = made => { for (let i = 0; i < 80; i++) { log = []; try { const r = f(made(), i); last = JSON.stringify(typeof r === "function" ? r() : r); } catch (e) { last = e.name; } } out.push(last + log.join()); };
    run(first), change(), run(then), undo(), run(first);
  }
  console.log(body, "=>", out.join(" "));
}
