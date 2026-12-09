// What bundlers put in front of exports, and variables that each round of a loop has for itself.
const define = Object.defineProperty;
function copy(to, from) {
  for (let key of Object.getOwnPropertyNames(from)) define(to, key, { get: () => from[key], enumerable: true, configurable: true });
  return to;
}
const sum = (f, n) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s; };
function lib() {
  let step = 1, inc = x => x + step;
  const all = { inc: () => inc, step: () => step, change: () => change }, e = {};
  for (var name in all) define(e, name, { get: all[name], enumerable: true, configurable: true });
  function change(to) { step = to; inc = x => x - step; }
  return e;
}
const e = lib(), a = copy({}, e), b = copy({}, a);
const call = i => (0, b.inc)(i), read = i => b.step + i;
console.log("first", sum(call, 3000), sum(read, 3000));
b.change(5);
console.log("assigned", sum(call, 3000), sum(read, 3000));
define(e, "inc", { get: () => x => x * 2 });
console.log("other getter", sum(call, 3000));
define(a, "inc", { value: x => x * 3 });
console.log("value", sum(call, 3000));
define(a, "inc", { value: x => x * 4 });
console.log("other value", sum(call, 3000));
delete e.step;
console.log("deleted", sum(read, 3000));
Object.prototype.step = 7;
console.log("inherited", sum(read, 3000));
delete Object.prototype.step;

const plain = { f: x => x + 1, n: 2, 0: 9, length: 4 }, c = copy({}, plain);
const parts = i => c.f(i) + c.n + c[0] + c.length;
console.log("plain", sum(parts, 3000));
plain.f = x => x + 2, plain.n = 3.5, plain[0] = 1;
console.log("plain changed", sum(parts, 3000));
const odd = [[1, 2], function named(x, y) {}, new Uint8Array(3), new String("four")].map(o => copy({}, o));
console.log("odd", sum(() => odd[0].length + odd[1].length + odd[3].length + odd[0][1] + odd[2][0], 3000));

const throwing = copy({}, { get bad() { if (fails) throw new Error("bad"); return 1; } });
var fails = false;
const careful = () => { try { return throwing.bad; } catch { return 100; } };
console.log("throws", sum(careful, 3000), (fails = true, sum(careful, 3000)));

const made = [];
for (let i = 0; i < 3; i++) {
  let once = i * 10, twice = i, late, inner = 0;
  made.push({ once: () => once, twice: () => twice, late: () => late ?? -1, inner: () => inner, i: () => i, set: v => { twice = v; } });
  for (let k = 0; k < 2; k++) { console.log("round", i, k, sum(made[i].inner, 2000), sum(made[i].late, 2000)); inner = k + 1; }
  late = i + 1;
}
for (const m of made) console.log(sum(m.once, 2000), sum(m.twice, 2000), (m.set(9), sum(m.twice, 2000)), sum(m.late, 2000), sum(m.i, 2000));
let got = [];
for (let x = 1, first = () => x; x < 4; x++) got.push(sum(first, 2000), sum(() => x, 2000));
for (let y = 0, go = 3; go--; ) { const f = () => y; got.push(sum(f, 2000)); y = go; got.push(sum(f, 2000)); }
for (let z of [1, 2]) { const f = () => z; got.push(sum(f, 2000)); z += 5; got.push(sum(f, 2000)); }
let n = 0;
do { var shared = n; const f = () => shared; got.push(sum(f, 2000)); made.push(f); } while (++n < 3);
got.push(sum(made[3], 2000));
for (const p of [1, 2]) switch (p) { case 1: let q = 4; made.push(() => q); case 2: try { got.push(sum(() => q, 2000)); } catch (err) { got.push(err.name); } }
for (const p of [1, 2]) { let r = p; const f = () => r; got.push(sum(f, 2000)); eval("r = 8"); got.push(sum(f, 2000)); }
function* rounds() { for (const p of [1, 2]) { let s = yield p; const f = () => s; got.push(sum(f, 2000)); } }
for (const g = rounds(); !g.next(6).done; );
function again(k, fs) { "use strict"; const t = k * 2; fs.push(() => t + k); if (k === 0) return fs; return again(k - 1, fs); }
got.push(...again(3, []).map(f => sum(f, 2000)));
console.log(got.join());
