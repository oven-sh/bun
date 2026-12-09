// Loops that leave their arrays alone, and loops that only seem to.
const out = [];
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const often = (name, f, ...odd) => { let s = 0; const mix = v => { for (const c of String(v)) s = (s * 31 + c.charCodeAt(0)) | 0; };
  for (let i = 0; i < 1500; i++) mix(attempt(() => f(i))); for (const i of odd) mix(attempt(() => f(i))); for (let i = 0; i < 200; i++) mix(attempt(() => f(i))); out.push(name + " " + s); };
const KINDS = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
const fresh = text => new Function("return " + text)();

for (const Kind of [...KINDS, Array]) {
  const make = n => Kind.from({ length: n }, (_, k) => (k * 37) % 251 - 60 + (Kind === Array || Kind.name.startsWith("F") ? 0.5 : 0));
  const sum = fresh("function (a, from, to) { let s = 0; for (let i = from; i < to; i++) s += a[i]; return s; }");
  const scale = fresh("function (a, b, n) { for (let i = 0; i < n; i++) b[i] = a[i] * 3 + a[0] - b[n - 1 - i] + a[300]; return b.join(); }");
  const shift = fresh("function (a, n) { for (let i = 1; i < n; i++) a[i] = a[i - 1] + 1; return a.join(); }");
  often(Kind.name + " sum", i => (i < 0 ? sum(make(20), i, 5) : sum(make(20), 0, i > 9000 ? i - 9000 : 20)), -3, 9021, 9025, 9000);
  often(Kind.name + " scale", i => scale(make(301), make(i > 9000 ? i - 9000 : 12), 12), 9011, 9001, 9013);
  often(Kind.name + " same", i => { const a = make(301); return scale(a, i & 1 ? a : make(301), 9).length + a[3]; });
  often(Kind.name + " shift", i => shift(make(i === 9001 ? 0 : 7), i === 9002 ? 9 : 7), 9001, 9002);
}
{
  const heap = new ArrayBuffer(256), u8 = new Uint8Array(heap), u16 = new Uint16Array(heap), i32 = new Int32Array(heap), f32 = new Float32Array(heap), f64 = new Float64Array(heap);
  function mixed(p, n) { let s = 0; for (let k = 0; k < n; k++, p += 8) { i32[p >> 2] = k * 0x01010101; u16[(p + 4) >> 1] = u8[p] + 300; f32[(p + 4) >> 2] += 1; s = (s + u8[p + 3] + u16[p >> 1] + (f64[p >> 3] > 0 ? 1 : 0)) | 0; } return s; }
  often("one buffer", i => mixed(i > 9000 ? i - 9000 : i < 0 ? i : 0, 32), 9008, 9248, 9255, 9256, -8, -1);
  const odd = new ArrayBuffer(15), bytes = new Uint8Array(odd), halves = new Uint16Array(odd, 0, 7), part = new Uint16Array(odd, 2, 3);
  function edges(n) { let s = 0; for (let k = 0; k < n; k++) { bytes[k] = k; s += halves[k >> 1] + (part[k & 3] | 0); } return s; }
  often("odd sizes", i => edges(i > 9000 ? 17 : 14), 9001);
}
function rows(m, v, n) { let s = 0; for (let r = 0; r < m.length; r++) { const row = m[r]; for (let c = 0; c < n; c++) s += row[c] * v[c]; } return s; }
often("rows", i => { const m = [[1, 2, 3], [4.5, 5, 6], [7, 8, 9]]; if (i === 9001) m[1] = [1]; if (i === 9002) m[2] = new Float64Array(3).fill(2); if (i === 9003) m[1] = [1, , 3]; if (i === 9004) m[0] = "123"; return rows(m, [1, 2, 3], 3); }, 9001, 9002, 9003, 9004);
function many(a, b, c, d, e, f, g, h, n) { let s = 0; for (let i = 0; i < n; i++) s += a[i] + b[i] + c[i] + d[i] + e[i] + f[i] + g[i] + h[i]; return s; }
often("many", i => many(...KINDS.slice(0, 7).map(K => K.of(1, 2, 3)), [1, 2, 3], i === 9001 ? 4 : 3), 9001);

const LATE = 1400;
function meddled(a, what, when) { let s = 0; for (let i = 0; i < 8; i++) { s += a[i]; if (i === when) what(a); s += a[7 - i]; } return s; }
for (const [name, make, what] of [
  ["detached", () => new Int32Array(8).fill(3), a => a.buffer.transfer()],
  ["moved", () => new Float64Array(8).fill(3.5), a => a.buffer.transferToFixedLength(16)],
  ["resized", () => new Uint8Array(new ArrayBuffer(8, { maxByteLength: 16 })).fill(3), a => a.buffer.resize(2)],
  ["cut", () => [1, 2, 3, 4, 5, 6, 7, 8], a => (a.length = 2)],
  ["grown", () => [1, 2, 3, 4, 5, 6, 7, 8], a => { for (let k = 0; k < 100; k++) a.push(k); a[7] = 50; }],
  ["shifted", () => [1, 2, 3, 4, 5, 6, 7, 8], a => a.shift()],
  ["sparse", () => [1, 2, 3, 4, 5, 6, 7, 8], a => { a[1e7] = 1; a[6] = 9; }],
  ["frozen", () => [1.5, 2, 3, 4, 5, 6, 7, 8], a => Object.freeze(a)],
  ["mixed", () => { const a = new Array(8); for (let k = 0; k < 8; k++) a[k] = k + 0.5; return a; }, a => { a[5] = "x"; }],
]) { const f = fresh(meddled + ""); often(name, i => f(make(), what, i < LATE ? -1 : 3)); }
function coerced(a, by) { let s = 0; for (let i = 0; i < 8; i++) { s += a[i] * by; a[7 - i] = s; } return s + a.length; }
often("by valueOf", i => { const a = i & 1 ? new Int32Array(8).fill(2) : new Float32Array(8).fill(2); return coerced(a, i < LATE ? 2 : { valueOf() { if (a.length) a.buffer.transfer(); return 2; } }); });
function got(a, o) { let s = 0; for (let i = 0; i < 8; i++) s += a[i] + o.v + a[i]; return s; }
often("by a getter", i => { const a = [1, 2, 3, 4, 5, 6, 7, 8]; return got(a, i < LATE ? { v: 1 } : { get v() { a.length = 3; return 1; } }); });
function inLoop(a, n) { let s = 0; for (let i = 0; i < n; i++) { s += a[i]; if (i & 1) a.push(s); else if (i === 6) a.pop(), a.pop(); a[a.length] = i; } return s + a.join(); }
often("pushes", i => inLoop([1, 2], 9));
function stores(a, b, n) { for (let i = 0; i < n; i++) { a[i] = b[i] + 1; b[i] = a[i] * 2; a[(i + 1) % n] = { v: 1 }.v; } return a.join() + b.join(); }
often("stores", i => { if (i % 300 === 0) globalThis.gc?.(); return stores([1, 2, 3, 4], i === 9001 ? [1, 2] : [5, 6, 7, 8], 4); }, 9001);
function leaves(a, n) { let s = 0; outer: for (let i = 0; i < n; i++) { for (let k = 0; k < n; k++) { if (a[k] === 99) { s += JSON.stringify([s]).length; break outer; } if (a[k] === 98) return String(s) + a.length; if (a[k] === 97) throw new RangeError(); s += a[k] + a[i]; } } return s; }
often("ways out", i => leaves(Uint8Array.of(1, 2, i % 50 === 7 ? 99 : i % 50 === 8 ? 98 : i % 50 === 9 ? 97 : 3, 4), 4));
function again(a, b) { let s = 0; for (let round = 0; round < 3; round++) { for (let i = 0; i < 4; i++) s += a[i]; [a, b] = [b, a]; for (let i = 0; i < 4; i++) s -= b[i] * 2; s += String(round).length; } return s; }
often("again", i => again(Int16Array.of(1, 2, 3, 4), i === 9001 ? Int16Array.of(1) : Int16Array.of(5, 6, 7, 8)), 9001);
function* lazily(a) { let s = 0; for (let i = 0; i < 4; i++) { for (let k = 0; k < 4; k++) s += a[k]; yield s; } }
often("stops", i => { const a = Int32Array.of(1, 2, 3, 4); let s = ""; for (const x of lazily(a)) { s += x; if (i >= LATE && a.length) a.buffer.transfer(); } return s; });
function long(a) { let s = 0; for (let i = 0; i < 300000; i++) { s = (s + a[i & 1023]) | 0; a[(i * 7) & 1023] = s; } return s; }
out.push("entered at the loop " + long(new Int32Array(1024).fill(1)) + " " + long(new Int32Array(1000).fill(1)) + " " + long(new Array(1024).fill(1)));
console.log(out.join("\n"));

function popped(a) { let s = 0; for (let i = 0; i < 6; i++) { s += a[5 - (i >> 1)] | 0; a.pop(); } return s; }
function shifted(a) { let s = 0; for (let i = 0; i < 6; i++) { s += a[3] | 0; a.shift(); } return s; }
for (const f of [popped, shifted]) for (const step of [1, 1.5]) {
  let s = 0;
  for (let i = 0; i < 1500; i++) s += f(Array.from({ length: i > 1400 ? 7 : 12 }, (_, k) => k * step));
  console.log(f.name, s);
}

// Constant arrays, whose bytes move in the middle of it all.
for (const Kind of KINDS) {
  for (const [name, what] of [["transfer", b => b.transfer()], ["fixed", b => b.transferToFixedLength(8)], ["nothing", b => b]]) {
    const all = new Kind(40).fill(3), part = new Kind(all.buffer, 8 * Kind.BYTES_PER_ELEMENT, 8);
    const use = new Function("all", "part", "return (n, f) => { let s = 0; for (let i = 0; i < n; i++) { all[i] = all[i] + 1; s += part[i & 7] + all[39]; f(i); all[0] = i; s += all[0]; } return s + ',' + all[40] + all[-1] + part[8]; }")(all, part);
    let kept = null, s = "";
    for (let i = 0; i < 1500; i++) s = use(i === 1300 ? 45 : 20, k => { if (i === 1400 && k === 9) kept = what(all.buffer); });
    console.log(Kind.name, name, s, new Uint8Array(kept).slice(0, 8).join());
  }
}
