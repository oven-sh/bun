// Literals that begin without a prototype, and objects that get more properties below another prototype.
function bare(i) { return { __proto__: null, a: i, b: i + 1 }; }
function late(i) { return { a: i, __proto__: null, b: i + 1 }; }
function kept(i, all) { const o = { __proto__: null }; if (i % 3 === 0) all.push(o); o["k" + (i % 4)] = i; return o.toString === undefined ? Object.keys(o).length : -1; }
function unborn(i) { const o = { __proto__: null, x: i }; return o.x + ("valueOf" in o ? 1000 : 0) + (o.constructor === undefined ? 1 : 0); }
function either(p, i) { return { __proto__: p, i }; }
let sum = 0;
const all = [], other = { inherited: 7 };
for (let i = 0; i < 3000; i++) {
  const [a, b, c] = [bare(i), late(i), either(i % 2 ? null : other, i)];
  sum += a.a + a.b + b.a + b.b + kept(i, all) + unborn(i > 2900 ? i + 0.5 : i) + (c.inherited ?? 0);
  if (Object.getPrototypeOf(a) !== null || Object.getPrototypeOf(b) !== null || "hasOwnProperty" in a) throw new Error("has a prototype");
}
console.log(sum, all.length, all.every(o => Object.getPrototypeOf(o) === null), JSON.stringify(bare(1)));

function Wide(i) { for (const k of "abcdefghijklmnop") this[k] = i; }
const [first, second] = [Object.create(Wide.prototype), Object.create(Wide.prototype)];
let seen = 0;
for (let i = 0; i < 3000; i++) {
  const o = new Wide(i);
  Object.setPrototypeOf(o, first);
  o.q = o.r = o.s = i;
  if (i % 5 === 0) Object.setPrototypeOf(o, second), (o.t = o.u = 1);
  if (i % 7 === 0) for (let k = 0; k < 60; k++) o["m" + k] = k;
  seen += Object.keys(o).length + o.a + o.p + o.s + (o.u ?? 0) + (o.m59 ?? 0);
}
console.log(seen);
