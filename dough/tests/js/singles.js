// What is rounded to single precision at every step
const f = Math.fround;
const show = v => (Object.is(v, -0) ? "-0" : String(v));
const odd = [0, -0, 1, -1, 0.1, 1 / 3, 1e-45, -1e-45, 1e-39, 1e-320, 3.4028234663852886e38, 3.5e38, -1e300, 16777217, 2 ** 31, Infinity, -Infinity, NaN, "2.5", null, undefined];
let serial = 0;
const made = body => new Function("f", `/* ${++serial} */ return ${body}`)(f);
function run(name, body) {
  const it = made(body), all = [];
  let sum = 0;
  for (let r = 0; r < 120; r++) sum += it(r * 0.37 + 0.01, 1.5 - r / 7, 3 + (r & 3), false);
  for (const x of odd) for (const y of odd) all.push(show(it(x, y, 3, false)), show(it(x, y, 4, true)));
  let h = 0;
  for (const c of all.join()) h = (h * 31 + c.charCodeAt(0)) | 0;
  console.log(name, sum, h);
}
for (const op of ["+", "-", "*", "/"]) {
  run("chain " + op, `(x, y, n) => { let s = f(x); const k = f(y); for (let i = 0; i < n; i++) s = f(f(s ${op} k) ${op} f(k * k)); return s; }`);
  run("turned " + op, `(x, y, n) => { let s = f(x); const k = f(y); for (let i = 0; i < n; i++) s = f(k ${op} f(-s)); return s; }`);
  run("constant " + op, `(x, y, n) => { let s = f(x); for (let i = 0; i < n; i++) s = f(f(f(s ${op} 0.5) ${op} 0.1) ${op} 16777217); return s + y; }`);
  run("twice " + op, `(x, y, n) => { let s = f(x), t = 0; const k = f(y); for (let i = 0; i < n; i++) { const w = s ${op} k; s = f(f(w) * k); t += w; } return s + t; }`);
  run("whole " + op, `(x, y, n) => { let s = f(x); for (let i = 0; i < n; i++) s = f(f(s ${op} (i & 255)) ${op} ((y | 0) + 16777216)); return s; }`);
  run("left " + op, `(x, y, n, late) => { let s = f(x), t = f(y), u = f(0); for (let i = 0; i < n; i++) { s = f(s ${op} t); t = f(t + s); u = f(u - t); if (late && i === 2) return [s, t, u].join(); } return f(s + u); }`);
  run("called " + op, `(x, y, n, late) => { let s = f(x), t = f(y); for (let i = 0; i < n; i++) { s = f(f(s ${op} t) + t); t = f(f(t * t) - s); JSON.parse("1"); if (late) y = { valueOf: () => i }; s = f(s + f(+y)); } return s; }`);
}
for (const one of ["Math.sqrt(s)", "Math.abs(s)", "-s", "Math.min(s, k)", "Math.max(s, k)", "Math.min(k, s, 2)", "Math.max(s, 0)", "Math.min(s, -0)", "Math.floor(s)", "s % k", "s | 0", "s > k ? s : k", "s ** 2"]) {
  run(one, `(x, y, n) => { let s = f(x); const k = f(y); for (let i = 0; i < n; i++) s = f(f(f(${one}) + k) * s); return s; }`);
  run("bare " + one, `(x, y, n) => { let s = f(x); const k = f(y); for (let i = 0; i < n; i++) { s = f(f(s * k) + k); s = ${one}; } return s; }`);
}
run("ways", `(x, y, n, late) => { let s = f(x), t; const k = f(y); for (let i = 0; i < n; i++) { if (i & 1) t = f(s * k); else if (late) t = x; else t = 0.25; s = f(f(s + t) * k); } return s; }`);
run("not all ways", `(x, y, n) => { let s = f(x), t = 0; const k = f(y); for (let i = 0; i < n; i++) { s = f(f(s * k) + k); t = i & 1 ? s : y * 0.1; } return t; }`);
run("kept", `(x, y, n) => { let s = f(x); const k = f(y), o = { s: 0 }, l = [], a = new Float32Array(2), b = new Float64Array(2); for (let i = 0; i < n; i++) { s = f(f(s * k) + k); o.s = s; l.push(s); a[i & 1] = s; b[i & 1] = s; } return o.s + l[1] + a[0] + b[1]; }`);
run("swapped", `(x, y, n) => { let s = f(x), t = f(y); for (let i = 0; i < n; i++) [s, t] = [f(t + s), f(f(s * s) - t)]; return s - t; }`);
run("crowd", `(x, y, n, late) => { let a = f(x), b = f(y), c = f(1), d = f(2), e = f(3), g = f(4), h = f(5), j = f(6), k = f(7), l = f(8), m = f(9);
  for (let i = 0; i < n; i++) { a = f(a + b); b = f(b * c); c = f(c - d); d = f(d / e); e = f(e + g); g = f(g * h); h = f(h - j); j = f(j + k); k = f(k * l); l = f(l - m); m = f(m + a); if (late && i === 1) return [a, b, c, d, e, g, h, j, k, l, m].join(); }
  return a + b + c + d + e + g + h + j + k + l + m; }`);
const bits = new Uint32Array([0xffffffff, 0x7fc00001, 0xff800001, 0x7fffffff, 0x3fc00000, 1]), floats = new Float32Array(bits.buffer);
const nans = made(`(a, i) => { const s = f(f(a[i] * a[i]) + a[i]), t = f(-s); return [s, t, f(f(s + t) * t), Math.abs(t)]; }`);
for (let r = 0; r < 200; r++) nans(floats, 4 + (r & 1));
console.log([0, 1, 2, 3, 4, 5].map(i => nans(floats, i).map(v => typeof v + v).join()).join(" "));
function* steps(x) { let s = f(x); for (let i = 0; i < 4; i++) { s = f(f(s * s) + f(s * 0.5)); yield s; s = f(s - 0.25); } }
let total = 0;
for (let r = 0; r < 200; r++) for (const v of steps(r / 190)) total += v;
console.log(total);

// What is stored is rounded anyway
for (const op of ["+", "-", "*", "/"]) {
  for (const body of [`o[k] = a[0] ${op} a[1]; return o[k];`, `const t = a[0] ${op} a[1]; o[k] = t; return t;`, `return (o[k] = a[0] ${op} a[1]);`, `let t = a[0] ${op} a[1]; const u = f(t); o[k] = t; if (o[k] === undefined) return u; return 0;`, `const t = a[0] ${op} a[1]; o[k] = t; if (o[k] === undefined) return t; return 0;`,
    `const put = x => { o[k] = x; if (late) throw 1; }; const t = a[0] ${op} a[1]; try { put(t); } catch { return t; } return 0;`, `const t = a[0] ${op} a[1]; o[k] = t; return late ? t : 0;`,
    `for (let i = 0; i < 3; i++) o[k + i] = a[i] ${op} a[i + 1]; return o[1];`, `for (let i = 0; i < 3; i++) o[i] ${op}= a[i]; return o[2];`, `o[0] = a[0]; o[1] = -a[1]; o[2] = Math.sqrt(a[2]); o[k] = Math.abs(a[3]); return o[1];`]) {
    const it = made(`(o, a, k, late) => { ${body} }`), a = Float32Array.of(0.1, 0.7, 1e-40, 3e38), seen = [];
    for (let r = 0; r < 100; r++) it(new Float32Array(4).fill(0.3), a, r & 1, false);
    for (const o of [new Float32Array(4), new Float64Array(4), [0, 0, 0, 0], new Float32Array(1), new Int32Array(4), {}]) for (const k of [0, 1, 7, -1, 0.5]) seen.push(show(it(o, a, k, true)), Object.values(o).map(show).join());
    seen.push(show(it(floats.slice(), floats, 1, true)), new Uint32Array(Float32Array.from(floats, x => (x === x ? x : 0)).buffer).join());
    console.log(op, seen.join(" ").split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0));
  }
}
for (const big of [16777217, -16777219, 255]) run("range " + big, `(x, y, n) => { let s = f(x); for (let i = 0; i < n; i++) s = f(f((${big} * (i & 15)) / f(y)) / s); return s; }`);
// A heap that stays where it is
const heap = new Float32Array(new ArrayBuffer(1 << 20));
function filter(from, to, n) {
  let z = f(0), y = f(0);
  const k = f(heap[0]), l = f(heap[1]);
  do {
    const x = f(heap[from >> 2]);
    y = f(f(k * x) + z);
    z = f(f(l * x) - f(k * y));
    heap[to >> 2] = y;
    heap[(to + 4) >> 2] = heap[to >> 2] + x;
    (from = (from + 4) | 0), (to = (to + 4) | 0);
  } while (--n);
  return z;
}
heap.set([0.3, 0.7]);
for (let i = 16; i < 4096; i++) heap[i] = Math.sin(i);
let last = 0;
for (let r = 0; r < 300; r++) last += filter(64, 65536 + r * 4, 4000);
console.log(last, heap[17000], filter(64, (1 << 20) - 40, 20), filter((1 << 20) - 40, 64, 20));
