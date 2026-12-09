// What is counted on of an object that has left its fields, and every way to change it.
"use strict";
const one = () => 1, two = (globalThis.two = () => 2);
function M0(n) { this.n = n; this.p0 = one; this.p1 = one; this.p2 = one; this.p3 = one; this.p4 = one; this.g = one; this.inner0 = { n, f0: one }; }
function M1(n) { this.n = n; this.p5 = one; this.p6 = one; this.p7 = one; this.p8 = one; this.p9 = one; this.g = one; this.inner1 = { n, f1: one }; }
function M2(n) { this.n = n; this.p10 = one; this.p11 = one; this.p12 = one; this.p13 = one; this.p14 = one; this.g = one; this.inner2 = { n, f2: one }; }
function M3(n) { this.n = n; this.p15 = one; this.p16 = one; this.p17 = one; this.p18 = one; this.p19 = one; this.g = one; this.inner3 = { n, f3: one }; }
function M4(n) { this.n = n; this.p20 = one; this.p21 = one; this.p22 = one; this.p23 = one; this.p24 = one; this.g = one; this.inner4 = { n, f4: one }; }
function M5(n) { this.n = n; this.p25 = one; this.p26 = one; this.p27 = one; this.p28 = one; this.p29 = one; this.g = one; this.inner5 = { n, f5: one }; }
const makers = [n => new M0(n), n => new M1(n), n => new M2(n), n => new M3(n), n => new M4(n), n => new M5(n)];
const users = [
  o => o.n + o.p0() + o.p1() + o.p2() + o.p3() + o.p4() + o.g() + o.inner0.n + o.inner0.f0(),
  o => o.n + o.p5() + o.p6() + o.p7() + o.p8() + o.p9() + o.g() + o.inner1.n + o.inner1.f1(),
  o => o.n + o.p10() + o.p11() + o.p12() + o.p13() + o.p14() + o.g() + o.inner2.n + o.inner2.f2(),
  o => o.n + o.p15() + o.p16() + o.p17() + o.p18() + o.p19() + o.g() + o.inner3.n + o.inner3.f3(),
  o => o.n + o.p20() + o.p21() + o.p22() + o.p23() + o.p24() + o.g() + o.inner4.n + o.inner4.f4(),
  o => o.n + o.p25() + o.p26() + o.p27() + o.p28() + o.p29() + o.g() + o.inner5.n + o.inner5.f5(),
];
class Maker {
  constructor(n) {
    this.n = n;
    this.made = one;
  }
}
// P, INNER and F stand for names: one that has changed twice is not counted on again.
const changes = [
  `o.P = two`,
  `o["P" + ""] = two`,
  `Reflect.set(o, "P", two)`,
  `Object.assign(o, { P: two })`,
  `o.INNER.F = two`,
  `Object.defineProperty(o, "P", { value: two })`,
  `Object.defineProperty(o, "P", { get: () => two })`,
  `delete o.P, Object.setPrototypeOf(o, { P: two })`,
  `delete o.g, (o.P = two)`,
  `o.INNER = { n: 0, F: two }`,
  `({ P: o.P } = { P: two })`,
  `for (o.P of [two]);`,
  `Object.create(o), (o.P = two)`,
  `Object.freeze(o), Reflect.set(o, "P", two)`,
  `for (let i = 0; i < 20; i++) o["more" + i] = i; o.P = two`,
];
function spin(f, count) {
  let s = 0;
  for (let i = 0; i < count; i++) s += f();
  return s;
}
let sum = 0;
const kept = [];
for (let i = 0; i < 40000; i++) {
  kept[i & 7] = new Maker(i & 3);
  sum += kept[i & 7].n + kept[i & 7].made();
  for (let k = 0; k < 6; k++) sum += users[k]((kept[8 + k] = makers[k](i & 7)));
}
console.log(sum);
if (process.env.STOPS_EARLY) process.exit(0);
const leaver = of => { const o = makers[of](1); return delete o.n, (o.n = "left"), delete o["inner" + of].n, o; };
const leavers = Array.from({ length: 4 * changes.length }, (_, i) => leaver(Math.floor(i / 10)));
for (const end = performance.now() + 400; performance.now() < end; ) spin(() => users[0](kept[8]) + users[0](leavers[0]).length, 1000);
for (let k = 0; k < 2 * changes.length; k++) {
  const of = Math.floor(k / 5), named = text => text.replaceAll("INNER", "inner" + of).replace(/\bF\b/g, "f" + of).replace(/\bP\b/g, "p" + k);
  const reader = o => new Function("o", named("return () => o.P() + 10 * o.INNER.F()"))(o);
  const loop = new Function("o", named("return change => { let s = 0; for (let i = 0; i < 40000; i++) { s += o.P() + 10 * o.INNER.F(); if (i === 30000) change(o, two); } return s; }"));
  const change = new Function("o", "two", named(changes[k % changes.length]));
  const [a, b] = leavers.slice(2 * k), [call, inherits] = [reader(a), reader(k < changes.length ? a : Object.create(a))];
  const before = [spin(call, 20000), spin(inherits, 20000)];
  change(a, two);
  console.log(before.join(), call(), inherits(), spin(call, 1000), loop(b)(change));
}
const write = (o, v) => void (o.made = v);
const all = Array.from({ length: 6 }, (_, i) => new Maker(i));
for (const m of all) m.n = "left";
for (let i = 0; i < 40000; i++) write(all[i % 5], one);
const last = new Function("m", "return () => m.made()")(all[5]), first = new Function("m", "return () => m.made()")(all[0]);
console.log(spin(last, 30000), spin(first, 30000));
for (const m of all) write(m, two);
console.log(last(), first());
