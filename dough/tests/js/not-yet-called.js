function run(name, f, n = 4000) {
  let h = 0;
  for (let i = 0; i < n; i++) {
    let r;
    try { r = f(i); } catch (e) { r = e.name + e.message; }
    for (const c of String(r)) h = (h * 31 + c.charCodeAt(0)) | 0;
  }
  console.log(name, h);
}
let calls = 0;
const change = o => { calls++; o.a = "x" + o.a; o.more = calls; return o.b; };
const twice = x => { calls++; return x * 2; };
function Box(v) { calls++; this.v = v; }
const fail = x => { throw new RangeError("at " + x); };
for (let i = 0; i < 50; i++) change({ a: i, b: i }), twice(i), new Box(i);

function late(o, i, from) { let s = o.a; if (i > from) s = change(o); return s + o.a + o.b; }
run("late", i => late({ a: i, b: 1 }, i, 3500));
function nested(o, i) { let s = 0; if (i > 3000) { s += twice(i); if (i > 3300) { s += change(o); if (i > 3600) s += new Box(i).v; } } return s + o.a; }
run("nested", i => nested({ a: i, b: 2 }, i));
function inRow(i) { let s = i; if (i % 1000 === 999) { s = twice(s); s = twice(s); s = twice(s); } return s; }
run("in a row", inRow);
function either(i) { return i < 3200 ? twice(i) : change({ a: 1, b: i }); }
run("either", either);
const small = (i, f) => (i > 3400 ? f(i) : i);
run("in what is put in place", i => small(i, twice) + small(i + 100, twice));
function inLoop(n, from) { let s = 0; for (let k = 0; k < n; k++) { if (k > from) s += twice(k); else s += k; } return s; }
run("in a loop", i => inLoop(20, i > 3000 ? 15 : 30));
console.log("one long loop", inLoop(300000, 299000));
function caught(i) { try { if (i > 3500) fail(i); return i; } catch (e) { return twice(i) + e.message; } finally { calls++; } }
run("caught", caught);
run("thrown", i => { if (i > 3700) fail(i); return i; });
function byCase(i) { switch (i > 3000 ? i & 3 : 0) { case 0: return i; case 1: return twice(i); case 2: return new Box(i).v; default: return change({ a: 0, b: i }); } }
run("by case", byCase);
function* steps(i) { yield i; if (i > 3300) yield twice(i); yield calls; }
run("in a generator", i => [...steps(i)].join());
const or = (x, f) => x || f(3), and = (x, f) => x && f(x), unless = (x, f) => x ?? f(4);
run("short ways", i => or(i < 3500, twice) + ":" + and(i > 3600 && i, twice) + ":" + unless(i < 3700 ? i : null, twice));
run("with arguments that have been worked out", i => { let n = 0; const r = i > 3500 ? twice(n++ + i) + twice(n++) : 0; return r + ":" + n; });
run("what is no function", i => (i > 3900 ? or(0, i) : or(1, twice)));
function again(i, d) { if (d > 0 && i > 3500) return again(i, d - 1) + twice(d); return i; }
run("itself", i => again(i, 3));
console.log(calls);
const keys = [0, 1, 2, 7, 40, -1, 1.5, "1", "w1", "x", null, 3, "", "toString", "constructor", "g", "m", "w0", "3", 53, "up", 77];
for (let turn = 0; turn < 60; turn++) {
  const f = new Function("k", "stores", "const t = { w0: 0, w1: 1, w2: 2, w3: 3, w4: 4 }; let s = ''; for (let r = 0; r < 3; r++) { s += t[k]; if (stores) t[k] = r; } return s");
  for (let i = 0; i < 20 + 9 * turn; i++) f("w" + (i & 1), false);
  console.log("a key of either kind", [false, true, false, true].map(stores => keys.slice(turn % 15).map(k => f(k, stores)).join().length).join());
}
