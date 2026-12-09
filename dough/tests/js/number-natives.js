// parseInt, parseFloat, Number, isNaN and their like, where they are used to numbers and then get something else.
const show = v => (Object.is(v, -0) ? "-0" : String(v));
const ODD = [0, -0, 1, -1, 0.5, -0.5, 1e-6, 9.99e-7, -9.99e-7, 1e-7, 5e-324, 2147483647, 2147483648, -2147483648, -2147483649, 4294967295.5, 2 ** 53 - 1, 2 ** 53, 2 ** 53 + 2, 1e21, -1e21, 1.5e300,
  NaN, Infinity, -Infinity, "12", "12.5px", "", " 7", "0x1f", null, undefined, true, false, 10n, [], [3.5], {}, { valueOf: () => 4.5, toString: () => "9.5" }, Symbol.iterator];
const CALLS = ["parseInt(x)", "parseInt(x, 10)", "parseInt(x, undefined)", "parseInt(x, 16)", "parseInt(x, 0)", "Number.parseInt(x)", "parseFloat(x)", "Number(x)", "isNaN(x)", "isFinite(x)", "Number.isNaN(x)",
  "Number.isFinite(x)", "Number.isInteger(x)", "Number.isSafeInteger(x)", "isNaN(x) ? 1 : 2", "parseInt(x) + 1", "1 / parseFloat(x)", "parseInt()", "Number()", "new Number(x) + 1"];
for (const text of CALLS) {
  for (const [name, usual] of [["ints", i => i - 300], ["reals", i => (i - 300) / 7], ["both", i => (i & 1 ? i : i / 4)], ["texts", i => "" + i]]) {
    const out = [];
    for (const odd of ODD) {
      const f = new Function("x", "return " + text);
      let s = 0;
      for (let i = 0; i < 130; i++) s += +f(usual(i * 5));
      let it;
      try { it = show(f(odd)); } catch (e) { it = e.name; }
      out.push(it + (s === s ? "" : "!"));
    }
    console.log(text, name, out.join());
  }
}
function computed(a, b) { return [parseInt(a / b), parseInt(a * b), parseInt(a + b), parseFloat(a - b), Number(a >>> 0), Number.isInteger(a / b), Number.isSafeInteger(a * b), isFinite(a / b), isNaN(a % b), Number(a < b), parseInt(a < b), Number.isInteger(a < b), isNaN(a < b)].map(show).join(); }
let all = "";
for (let i = 0; i < 3000; i++) all = computed(i, 7);
console.log(all, computed(1, 0), computed(0, 0), computed(-1, 3), computed(0, -3), computed(2 ** 31, 2 ** 31), computed(1, 1e7), computed(-5, -5));
function turned(a) { const c = Math.cos(a), s = Math.sin(a); return [c, s]; }
function turnedTwice(a, b) { const s = Math.sin(a), t = Math.sin(b), o = { c: Math.cos(b) }; return [s, t, o.c, Math.cos(a), Math.sin(a)]; }
for (const f of [turned, turnedTwice]) {
  let all = "";
  for (let i = 0; i < 400; i++) for (const a of [0, -0, 1e-300, -1e-9, 0.5, 1, -2, 1e5, 1e22, NaN, Infinity]) all = f(a, -a).map(v => (Object.is(v, -0) ? "-0" : v.toPrecision(14))) + (i < 399 ? "" : "|" + all);
  console.log(f.name, all);
}
function alike(a, b, i) { const x = a[i], y = b[i], less = x < y; return (x == y ? 1 : 0) + (less == (i & 1) ? 2 : 0) + (less != x ? 4 : 0) + (i >>> 0 == y ? 8 : 0); }
{
  const a = new Float32Array([0, 1, NaN, -0, 4, 0.5]), b = new Float64Array([-0, 1, NaN, 3, 4, 0.75]);
  let all = 0;
  for (let n = 0; n < 3000; n++) all = (all * 3 + alike(a, b, n % 6)) % 1000003;
  console.log("alike", all, 1 ** 0.3, 1 ** Infinity, 1 ** NaN, Math.cos(1e-9), Math.sin(0.0119).toPrecision(15), Math.cos(0.0119).toPrecision(15));
}
function Counts() {}
Counts.calls = 0; Counts.limit = 5; Counts.tool = { by: 2 };
function counts(n) { try { ++Counts.calls; } catch {} return n * Counts.tool.by + Counts.limit + Counts.calls; }
{
  let all = 0;
  for (let n = 0; n < 4000; n++) {
    all = (all + counts(n)) % 1000003;
    if (n === 1000) Counts.limit = 7;
    if (n === 1500) Counts.tool = { by: 3 };
    if (n === 2000) Object.defineProperty(Counts, "limit", { get: () => 11 });
    if (n === 2500) Object.defineProperty(Counts, "calls", { writable: false });
    if (n === 3000) Object.defineProperty(Counts, "calls", { value: 1.5 });
    if (n === 3500) delete Counts.tool, (Function.prototype.tool = { by: 4 });
  }
  delete Function.prototype.tool;
  console.log("counts", all, Counts.calls);
}
function stepsLate(from, to, n) { let j = 0; for (let i = 0; i < n; i++) to[j++] = from[i] + 1; return j; }
function stepsDown(from, n, f) { let j = n, s = 0; while (j > 0) s += f(from[j--], j); return s + ":" + j; }
{
  const from = Array.from({ length: 50 }, (_, i) => i), out = [];
  for (let n = 0; n < 300; n++) {
    const to = n % 50 === 49 ? new Array(10).fill(0) : n % 70 === 69 ? Object.seal(new Array(50).fill(1)) : new Array(50).fill(0);
    if (n === 200) from[20] = 0.5;
    if (n === 250) from[30] = "x";
    out.push(stepsLate(from, to, 50), to.join().length);
    try { out.push(stepsDown(from, 49, (v, j) => { if (n === 280 && j === 7) throw new Error("at " + j); return j; })); } catch (e) { out.push(e.message); }
  }
  console.log("late", out.join().length, out.slice(-70).join());
}
