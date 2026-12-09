// Objects with fields that get properties beside them, at places that see many kinds.
const out = [];
const say = (...a) => out.push(a.join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.constructor.name; } };
function Base(k) { this.kind = k; this.from = 0; }
Base.prototype.name = function () { return "base"; };
const kinds = [];
for (let i = 0; i < 24; i++) {
  kinds.push(new Function("Base", `function K${i}(v) { Base.call(this, ${i}); this.own${i} = v; this.to = v + 1; } K${i}.prototype = Object.create(Base.prototype); return K${i};`)(Base));
}
function A(v) { Base.call(this, -1); this.a = v; this.to = v + 1; }
function B(v) { Base.call(this, -2); this.to = v + 1; this.b = v; }
function C(v) { this.kind = -3; this.extra = v; this.from = 0; this.to = v; }
for (const K of [A, B, C]) K.prototype = Object.create(Base.prototype);
function span(n) { return n.to - n.from + n.kind; }
function extra(n) { return n.extra; }
function mark(n, v) { n.extra = v; }
function markMore(n, v) { n.more = v; n.most = v + 1; }
function finish(n, v) { "use strict"; n.to = v; }
function named(n, key) { return n[key]; }
function setNamed(n, key, v) { n[key] = v; }
function describe(n) { return Object.keys(n).join("") + JSON.stringify(n).length + n.name() + ("extra" in n) + n.hasOwnProperty("more"); }
function Late(v, leak) { this.first = v; leak(this); this.second = v + 1; leak(this); this.third = v + 2; }
function ofLate(o) { return [o.first, o.second, o.third, o.beside, Object.keys(o).join("")].join(); }
function withGetter(v) { return Object.defineProperty({ plain: v }, "got", { get() { return this.plain + 1; }, set(w) { this.plain = w; } }); }
function literalGetter(v) { return { get got() { return v; }, plain: v }; }
function got(o) { o.got = 5; return o.got; }
const values = [1, 2.5, "s", null, undefined, {}, -0, 2 ** 31, true];
const spoil = [
  n => { delete n.extra; }, n => { delete n.from; }, n => { Object.freeze(n); }, n => { Object.preventExtensions(n); }, n => { n[0] = 1; }, n => { n.name = () => "own"; },
  n => { Object.defineProperty(n, "extra", { get: () => "got", set(v) { this.from = 5; }, configurable: true }); }, n => { Object.defineProperty(n, "to", { writable: false }); },
  n => { Object.setPrototypeOf(n, { name: () => "other", set more(v) { this.from = 9; } }); }, n => { Object.create(n); }, n => { n[Symbol.iterator] = 1; },
];
for (let round = 0; round < 260; round++) {
  const isLate = round > 150;
  let t = 0;
  let line = "";
  for (const K of isLate ? [A, B, C, ...kinds] : [A, B, C]) {
    const n = new K(round);
    t += span(n);
    if (isLate || K === C) mark(n, isLate ? values[round % values.length] : round);
    line += String(extra(n));
    if (!isLate) continue;
    if (round % 3 === 0) spoil[(round / 3) % spoil.length](n);
    markMore(n, round);
    mark(n, values[(round + 1) % values.length]);
    line += attempt(() => finish(n, values[(round + 2) % values.length])) + span(n) + String(extra(n)) + n.more + n.most;
    for (const key of ["kind", "to", "extra", "more", "none"]) line += String(named(n, key));
    setNamed(n, "k" + (round % 4), round);
    setNamed(n, "from", round);
    line += describe(n);
  }
  line += got(withGetter(round)) + got(literalGetter(round)) + (isLate ? got({ got: round }) + got(new A(round)) : 0);
  let leaks = 0;
  const late = new Late(round, o => { if (isLate && leaks++ === round % 3) o.beside = round; if (round > 200 && round % 5 === 0) o.third = "early"; });
  if (round === 220) Object.defineProperty(Base.prototype, "more", { set(v) { this.from = -1; }, get: () => "inherited", configurable: true });
  if (round === 230) delete Base.prototype.more;
  if (round === 240) Object.defineProperty(Base.prototype, "extra", { value: "fixed", writable: false });
  if (round % 10 === 0 || isLate) say(round, t, line, ofLate(late));
}
console.log(out.join("\n"));
