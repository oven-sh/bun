// Large objects that get more properties in many orders, lose some, hide what they inherit, or change their kind.
function run(name, all, rounds = 900) {
  let h = 0;
  for (let i = 0; i < rounds; i++) for (const f of all) { let v; try { v = String(f(i)); } catch (e) { v = e.name; } for (const c of v) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log(name, h);
}
function family(size) {
  const body = Array.from({ length: size }, (_, k) => `this.f${k} = n + ${k};`).join("");
  const C = new Function("n", body);
  C.prototype.shared = 7;
  C.prototype.sum = function () { return this.f0 + this.f5 + this.f11; };
  Object.defineProperty(C.prototype, "twice", { get() { return this.f1 * 2; }, set(v) { this.f1 = v >> 1; }, configurable: true });
  const grown = k => { const o = new C(k); for (let j = 0; j < k % 5; j++) o["x" + ((j + k) % 6)] = j; return o; };
  return { C, grown, all: Array.from({ length: 30 }, (_, k) => grown(k)) };
}
const harms = [
  o => delete o.f5, o => delete o.f0, o => Object.freeze(o), o => Object.seal(o), o => Object.preventExtensions(o), o => Object.setPrototypeOf(o, { shared: 1, sum: () => 2, twice: 3 }),
  o => Object.defineProperty(o, "f5", { get: () => 55 }), o => Object.defineProperty(o, "f11", { writable: false }), o => (o.shared = "own"), o => (o.sum = () => "own sum"),
  o => Object.defineProperty(o, "twice", { value: "fixed" }), o => (o.absent = "there"), o => { delete o.f11; o.f11 = "last"; }, o => { for (let k = 0; k < 200; k++) o["many" + k] = k; },
  o => Object.defineProperty(o, "absent", { get() { return this.f2; } }), o => (o[3] = 4), o => Object.create(o), o => Object.defineProperty(o, "x9", { value: 1, enumerable: false }),
];
const strangers = f => [{ f0: 1, f5: 2, f11: 3 }, new Proxy(f.grown(1), {}), Object.create(f.grown(2)), [], "text", 5, null, undefined, f.C.prototype, () => 1, family(13).grown(3)];

for (const size of [12, 20, 40, 300]) {
  const make = source => new Function("o", "i", source);
  const uses = ["return o.f0 + o.f5 + o.f11", "o.f5 = i; return o.f5 + o.f0", "'use strict'; o.f11 = i; return o.f11", "return o.shared", "return o.sum()", "return o.twice", "o.twice = i; return o.f1",
    "return o.absent", "return o.x1", "o.x2 = i; return o.x2 + o.f0", "const a = o.absent; o.absent = i; return a + ',' + o.absent", "const a = o.shared; o.shared = i; return a + ',' + o.shared + o.f0",
    "let s = 0; for (let k = 0; k < 5; k++) { s += o.f0 + (o.late | 0); if (k === 2 && i % 50 === 0) o.late = k; } return s",
    "let s = ''; for (let k = 0; k < 4; k++) { s += o.sum(); if (k === 1 && i % 70 === 0) o.sum = () => 'mine'; } return s",
    `o.f${size - 1} += 1; return o.f${size - 1} + o.f${size - 2}`, "return 'f5' in o && !('nothing' in o) && Object.keys(o).length"];
  const calm = family(size);
  run("calm" + size, uses.map(make).map(use => i => use(i & 1 ? calm.all[i % 30] : calm.grown(i), i)), 500);
  const hurt = family(size);
  run("hurt" + size, uses.map(make).map(use => i => { const o = hurt.grown(i); if (i > 350 && i % 3 === 0) harms[(i / 3) % harms.length](o); return use(o, i); }), 600);
  const met = family(size), odd = strangers(met);
  run("met" + size, uses.map(make).map(use => i => use(i > 400 && i % 7 === 0 ? odd[(i / 7) % odd.length] : met.grown(i), i)), 600);
  const between = family(size), during = new Function("o", "harm", "const a = o.f5 + ',' + o.shared + o.absent + o.sum(); harm(o); o.f0 = 1; return a + o.f5 + o.shared + o.absent + o.sum() + o.f0 + o.twice");
  run("between" + size, [i => during(between.grown(i), i > 300 && i % 2 ? harms[(i >> 1) % harms.length] : Boolean)], 500);
  const above = family(size), reads = ["return o.shared", "return o.sum()", "return o.absent", "return o.twice"].map(make);
  run("above" + size, reads.map(use => i => {
    if (i === 300) above.C.prototype.shared++;
    if (i === 350) above.C.prototype.sum = () => "new";
    if (i === 400) Object.prototype.absent = "everywhere";
    if (i === 450) delete Object.prototype.absent, delete above.C.prototype.twice;
    return use(above.all[i % 30], i);
  }), 500);
}

const families = Array.from({ length: 50 }, () => family(14));
run("many", families.map(f => { const use = new Function("o", "return o.f3 + o.f13 + o.shared"); return i => use(f.all[i % 30]); }), 400);
function Partly(n, look) { for (let k = 0; k < 20; k++) { this["p" + k] = n + k; if (k > 11) look(this); } }
let seen = 0;
const look = o => (seen = (seen + o.p0 + o.p11 + (o.p15 | 0)) | 0);
run("partly", [i => (new Partly(i, look), seen)], 300);
