// Each way to use a list on each kind of list, and then on another.
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = v => JSON.stringify(v, (_, x) => (x === undefined ? "u" : Object.is(x, -0) ? "-0" : typeof x === "number" && !isFinite(x) ? "" + x : typeof x === "bigint" ? x + "n" : ArrayBuffer.isView(x) ? Array.from(x) : x));
const fresh = (names, body) => new Function(names, `/* ${"-".repeat(++serial)} */ ${body}`);
class Heir extends Array {}
const some = () => [5, 3.5, 8, -1, 0, 2 ** 31, 3.5];
const packed = () => { const a = fresh("", "return new Array(7);")(), sum = fresh("a", "let s = 0; for (let r = 0; r < 200; r++) for (let i = 0; i < a.length; i++) s += a[i] * 0.5; return s;"); some().forEach((v, i) => (a[i] = v)); sum(a); sum(a); return a; };
const kinds = [
  some, packed, () => [4, , 2, , 9, 1, ,], () => [3, undefined, 1, 2, 7, 5], () => Object.freeze(some()), () => Object.seal(some()), () => Object.assign(some(), { w: 1 }), () => Object.assign(some(), { "-1": "below", "4294967295": "far" }),
  () => Object.assign(some(), { constructor: { [Symbol.species]: Heir } }), () => Heir.from(some()), () => { const a = Array.from({ length: 60 }, (_, i) => i % 9); for (let i = 0; i < 52; i++) a.shift(); return a; },
  () => [0, -0, 0, -0, 1, -1], () => [Infinity, 1, -Infinity, Infinity, 2], () => [1, NaN, 0, 5, 2], () => ["3", 1, 2, "10"], () => [2n, 1n, 3n, 0n], () => [], () => [1], () => Array.from({ length: 13 }, (_, i) => (i * 5) % 13),
  () => Float64Array.from(some()), () => Uint8Array.from(some()), () => new Int16Array(new ArrayBuffer(64), 8, 5).fill(3), () => new Float32Array(new ArrayBuffer(16, { maxByteLength: 64 })).fill(0.5), () => new Int32Array(0),
  () => { const a = new Int32Array(4); a.buffer.transfer(); return a; }, () => new BigInt64Array(3), () => (function () { return arguments; })(...some()), () => ({ length: 2, 0: 1, 1: 2, "-1": 3 }), () => new Proxy(some(), {}), () => "text", () => null,
];
const ways = [
  "for (let i = -2; i < 9; i++) out.push(i in a)", "for (let i = 0; i < 9; i++) if (i in a) out.push(a[i])", "for (const k of [0, -0, 1.5, 4294967295, 2 ** 31, '1', 'length']) out.push(k in a)", "for (let i = 0; i < 3; i++) out.push((i - 1 >>> 0) in a)",
  "for (let i = -9; i < 9; i++) out.push(a.at(i))", "out.push(a.at(-1), a.at(0), a.at(k), a.at(-k))", "out.push(Int8Array.prototype.at.call(a, 0))", "out.push(Array.prototype.at.call(a, -1))",
  "for (const e of a.entries()) out.push(e)", "for (const [i, v] of a.entries()) out.push(i, v)", "for (const i of a.keys()) out.push(i)", "for (const v of a.values()) out.push(v)",
  "const it = k & 1 ? a.values() : a[Symbol.iterator](); for (const v of it) out.push(v)", "const it = a.values(); for (let n = it.next(); !n.done; n = it.next()) out.push(n.value)", "const it = a.entries(); it.next(); for (const [i, v] of it) out.push(i, v); out.push(it.next())",
  "const m = a.map(v => v + v); out.push(m, m.constructor.name, Object.keys(m))", "const m = a.map((v, i) => (i & 1 ? i : i / 4)); out.push(m, 1 in m)", "const m = a.filter(v => v > 1); out.push(m, m.constructor.name)", "out.push(Array.from(a, v => [v]), Array.from({ length: k }, (_, i) => i / 2))",
  "out.push(a.map((v, i) => (i === 1 && (a.length = 2), v)))", "for (let i = 0; i < 9; i++) out.push(a[i + 1] ?? 'none')", "for (let i = 0; i < 9; i++) a[i + 2] = i; out.push(a.length)",
  "out.push(a.sort((x, y) => x - y) === a)", "a.sort((x, y) => y - x)", "out.push([a[0], a[1], a[2], a[3], k].sort((x, y) => x - y))", "out.push([a[1], k, a[0], 2, a[2]].sort(down))", "a.sort((x, y) => x - y + 0)", "a.sort((x, y) => (out.push(1), x - y)); out.length = Math.min(out.length, 1)",
  "for (const T of [Float64Array, Float32Array, Int32Array, Uint8Array, Int16Array, Uint8ClampedArray]) out.push(new T(a), T.from(a)); const t = new Float32Array(16).fill(7); t.set(a, 1); out.push(t)",
  "for (let i = 0; i < 4; i++) switch (true) { case a[i] < 1: out.push(0); break; case a[i] < 4: out.push(1); break; case a[i]: out.push(2); break; default: out.push(3); }", "for (let i = 0; i < 4; i++) out.push(true === a[i] < 4, false === a[i] < 4, (a[i] < 4) !== true)",
];
const down = (x, y) => y - x;
for (const way of ways) {
  const all = [];
  for (const [n, make] of kinds.entries()) {
    const f = fresh("a, k, down", `const out = []; ${way}; return out;`);
    const tried = (a, k) => { try { return show([f(a, k, down), a]); } catch (e) { return e.name; } };
    for (let r = 0; r < 24; r++) all.push(tried(make(), r & 7));
    for (const step of [1, 5, 11, 19]) all.push(tried(kinds[(n + step) % kinds.length](), step), tried(make(), 2));
  }
  console.log(way.slice(0, 60), hash(all.join()));
}

const named = {}, numbers = [-1, -70000, 1.5, -0, 0, NaN, Infinity, 2 ** 31, 2 ** 32 - 1, 2 ** 53, 1e21, 1e-7, -(2 ** 31), 0.1 + 0.2];
for (let r = 0; r < 400; r++) for (const x of numbers) named[x * (1 + (r % 300))] = (named[x * (1 + (r % 300))] ?? 0) + 1;
console.log(Object.keys(named).length, hash(show(named)), numbers.map(x => named[x]).join());
const bytes = new Uint8Array(4);
for (const key of ["-1", "-10", "-01", "-", "-1e3", "-123456789012345", "-1234567890123456789012", "-0", "-1.5"]) (bytes[key] = 9), console.log(key, bytes[key], key in bytes);
console.log([5e-324, 1e-300, -1e-300, 2 ** -75, 2 ** -76, 4e-20, 5e-20, 6e-20, 0, -0, -1e-30].map(x => [0, 2, 19, 20, 25].map(d => x.toFixed(d))).join("\n"));
const beside = [1, 2.5, "t", 2 ** 31 - 1, -0, null, undefined, true, 3n, { valueOf: () => 4 }, NaN, 2 ** 53];
for (const way of ["o.v += k > 2", "o.v -= k > 2", "o.v *= k > 2", "o.v |= k > 2", "o.v <<= k > 2", "o.v = (k > 2) + o.v", "o.v = o.v < (k > 2)", "o.v = o.v == (k > 2)", "o.v = (k > 2) != o.v", "o.v += true", "o.v = o.v >= false", "o.v %= k > 2", "o.v /= k > 2"]) {
  const all = [];
  for (const first of beside) {
    const f = fresh("o, k", `${way}; return o.v;`), tried = (v, k) => { try { return show(f({ v }, k)); } catch (e) { return e.name; } };
    for (let r = 0; r < 24; r++) all.push(tried(first, r & 7));
    for (const v of beside) all.push(tried(v, 1), tried(v, 5));
  }
  console.log(way, hash(all.join()));
}
for (const way of ["(k * 987654321 >>> 0) % o.v", "(k * 987654321 * 64) % o.v", "k % (o.v >>> 0)", "(k - 3 >>> 0) % (o.v >>> 0)", "+o.v", "[k, 1, 2][+o.v]", "+o.v + k", "o.v++ + k", "Number(k > 2) + Number(o.v)", "[isNaN(k > 2), isFinite(k > 2), Number.isFinite(k > 2), parseInt(k > 2)]"]) {
  const all = [], these = [7, 0, -3, 2.5, "2", "", " 1 ", "0x10", "1e3", "-0", "x", "4294967296", ...beside];
  for (const first of these) {
    const f = fresh("o, k", `return ${way};`), tried = (v, k) => { try { return show(f({ v }, k)); } catch (e) { return e.name; } };
    for (let r = 0; r < 24; r++) all.push(tried(first, r & 7));
    for (const v of these) all.push(tried(v, 1), tried(v, 5));
  }
  console.log(way, hash(all.join()));
}
function counted(k, v, lists) {
  const is = k > 2, out = [is | v, v & is, is ^ v, v << is, is >> v, is >>> v, is | 4, is << 3, is * 3, -is, ~is, is / v, v % is, is ** v, is < v, v <= is, is > v, v >= is, is == v, v != is];
  for (const list of lists) (list[k & 1] = is), out.push(list[k & 1]);
  return out;
}
for (const v of [3, 0.5, "1", null, undefined, true, -0]) {
  let last;
  for (let r = 0; r < 200; r++) last = counted(r & 7, r < 150 ? 2 : v, [new Uint8Array(2), new Float32Array(2), new Float64Array(2), new Uint8ClampedArray(2), new Int32Array(2), new BigInt64Array(2)]);
  console.log(show(last));
}
function wrapped(i, n) { return [((i % n) + n) % n, (i % n) + 0, 1 / (i % n), n + (i % n), (i % n) * 2, i % n]; }
for (const [i, n] of [[-7, 5], [-10, 5], [-(2 ** 31), 7], [-(2 ** 31), 2], [-3, -5], [-4, 0], [-4, -0], [-4, "2"], [7, 5], [-0, 5], [-2.5, 2]]) {
  let last;
  for (let r = 0; r < 200; r++) last = r < 150 ? wrapped(r - 100, 9) : wrapped(i, n);
  console.log(show(last));
}
function turn(n) { let [a, b, c, d, x, y, z] = [1, 2, 3, 4, 0.5, 1.5, 2.5]; for (let i = 0; i < n; i++) ([a, b, c, d] = [d, a, b, c]), ([x, y, z] = [y, z, x]); return [a, b, c, d, x, y, z]; }
console.log(show([0, 1, 2, 3, 501, 502, 1003].map(turn)));
const assigner = () => fresh("f", '"use strict"; try { unheardOf = f(); return unheardOf; } catch (e) { return e.name; }'), assign = assigner(), told = [];
const late = by => (delete globalThis.unheardOf, by(() => (globalThis.unheardOf = 5)));
globalThis.unheardOf = 0;
for (let r = 0; r < 60; r++) told.push(assign(() => r));
console.log(told.at(-1), assign(() => delete globalThis.unheardOf), late(assign) === late(assigner()), assign(() => 6));
const weigh = fresh("c, x", "let s = 0, t = 1; for (let i = 0; i < c.length; i++) (s += c[i] * x), (t = 1 / c[i]); return [s, t];");
console.log(show([[1, 2, 3, 4], [1, 2, 3, -0], [5, 6, -0, 7], [0.5, 1.5, 2, -0], [-0, -0, -0, -0], [1, 2, 3, "4"]].map(c => { let last; for (let r = 0; r < 40; r++) last = weigh(c, r); return last; })));
const grown = fresh("n, f", "const a = []; for (let i = 0; i < n; i++) a.push(f(i)); return a;"), norm = fresh("a", "let s = 0; for (let r = 0; r < 60; r++) for (let i = 0; i < a.length; i++) s += a[i] * 0.5; return s;");
const lists = [grown(20, i => i / 3), grown(20, i => i), grown(0, i => i), grown(30, i => i / 7), ...JSON.parse(JSON.stringify([grown(9, i => i / 8), grown(12, i => i), grown(8, i => -i / 3)]))];
for (let r = 0; r < 6; r++) console.log(show(lists.map(norm)), lists.push(grown(10 + r, i => (r === 4 && i === 5 ? "5" : i / 2)), JSON.parse(`[${r},0.5,1,2,3,4,5,${r === 3 ? "null" : 6},7]`)), hash(show(lists)));
Object.defineProperty(Array.prototype, 1, { get: () => "above", configurable: true });
console.log(1 in [0, , 2], show([...[0, , 2].values()]), show(new Float64Array([0, , 2])), show(Int8Array.from([0, , 2])));
