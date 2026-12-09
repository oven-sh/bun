// Typed arrays that hold NaNs of all sorts, through arithmetic, stores, tests, lists, fields, calls and ways out
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
const wide = [0xfffe000000000001n, 0xffffffffffffffffn, 0xfffc000041414140n, 0xfffd7fff41414148n, 0x7ff0000000000001n, 0x7ff8000000000000n, 0xfff0000000000001n, 0x7fffffffffffffffn];
const narrow = [0xffffffff, 0xfff00001, 0x7f800001, 0xffc00000, 0xffe41414, 0x7fffffff, 0xff800001, 0x7fc00000];
const ways = ["x", "x + y", "x - y", "x * y", "x / y", "-x", "Math.sqrt(x)", "Math.fround(x)", "y + x * 2", "(x + y) * (x - y)", "Math.abs(x)", "Math.max(x, y)", "x < y ? x : y", "Math.floor(x)", "x % y", "x | 0", "x >>> 0", "(t += x)", "(t = t * 0.5 + x * y)", "a[1] * x", "a[i & 3] + a[0]"];
const uses = ["out[i] = v;", "list[i] = v;", "o.f = v;", "kept = v;", "s += show(v);", "if (v > 1) s += 'a'; else if (v <= 1) s += 'b'; else s += 'c';", "if (v === v) s += 'e'; if (v !== y) s += 'n';", "s += typeof v;", "ints[i] = v;", "s += [v, y].length + show([v][0]);",
  "if (i === n) odd.p; out[i] = v; s += i === n ? show(v) : '';", "try { if (i === n) throw v; out[i] = v; } catch (e) { s += show(e); }", "if (i === n) return show(v) + show(t); out[i] = v;", "s += far(v); out[i] = v;", "s += new Map([[v, 1]]).get(v) + ':' + Object.is(v, NaN);", "s += `${v}`;", "out[i] = v; out[i + 1] = v * v;"];
let serial = 0;
for (const [Floats, Bits, all] of [[Float64Array, BigUint64Array, wide], [Float32Array, Uint32Array, narrow]]) {
  for (const way of ways) {
    const seen = [];
    for (const use of uses) {
      const run = new Function("a", "b", "out", "n", "odd", `/* ${++serial} */ const show = v => (typeof v === "number" ? String(v) : "no number"), far = v => JSON.stringify([v]), list = [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], ints = new Int32Array(8), o = { f: 0.5 };
        let s = "", kept = 0.5, t = 0.25; const look = () => kept;
        for (let i = 0; i < 8; i++) { const x = a[i], y = b[i], v = ${way}; ${use} }
        return s + show(t) + list.map(show) + show(o.f) + show(look()) + ints + Array.from(out, show);`);
      const usual = () => Floats.from({ length: 8 }, (_, i) => i + 1.25), odd = () => new Floats(Bits.from(all).buffer);
      for (let r = 0; r < 12; r++) seen.push(run(usual(), usual(), new Floats(9), 99, { p: 1 }));
      for (const n of [99, 0, 3]) seen.push(run(odd(), usual(), new Floats(9), n, { q: 1, p: 1 }), run(usual(), odd(), new Floats(9), n, { p: 1 }), run(odd(), odd(), new Floats(9), n, [n]));
    }
    console.log(Floats.name, way, hash(seen.join()));
  }
}
