// Loops that are written out, elements that are remembered, sums that are cut short, large objects. The profile is only of the first part.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? Array.prototype.join.call(x) : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const late = n => n > 150;
let calls = 0;
const counted = v => ({ valueOf() { calls++; return v; } });

function mix(h, w, k, n) {
  let a = h[0], b = h[1], c = h[2];
  for (let i = 0; i < n; i++) {
    let t;
    if (i < 4) t = w[i];
    else {
      const x = w[(i + 1) & 3], y = w[(i + 2) & 3];
      t = w[i & 3] = ((x >>> 7) ^ (x << 25) ^ (x >>> 3) ^ (y >>> 17) ^ (y << 15)) + w[i & 3] + w[(i + 3) & 3] | 0;
    }
    t = t + c + ((a >>> 6) ^ (a >>> 11) ^ (a << 26) ^ (a << 21)) + k[i];
    c = b;
    b = a;
    a = (t + ((b & c) ^ (a >>> 2) ^ (a << 30))) | 0;
  }
  h[0] = (h[0] + a) | 0;
  h[1] = (h[1] + b) | 0;
  h[2] = (h[2] + c) | 0;
  return h;
}
function stops(a, n, at) { let t = 0, i = 0; for (; i < n; i++) { if (i === at) break; t += a[i]; } return t + " " + i; }
function skips(a, n, at) { let t = 0; for (let i = 0; i < n; i++) { if (i === at) continue; t = t * 2 + a[i]; } return t; }
function nested(a, rows, n) { let t = 0; for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) t = (t * 5 + a[i] + r) | 0; return t; }
function throws(a, n) { let i = 0; try { for (; i < n; i++) a[i].toFixed(); } catch { return -i; } return i; }
function captures(n) { const f = []; for (let i = 0; i < n; i++) f.push(() => i); return f.map(g => g()); }
function backwards(a, n) { let t = ""; for (let i = n; i > 0; i--) t += a[i - 1]; return t; }

function aliases(a, b, i, j) { const x = a[i]; b[j] = x + 1; const y = a[i]; a[j] = y * 2; return x + " " + y + " " + a[i] + " " + b[i]; }
function meddles(a, f) { const x = a[1]; f(a); const y = a[1]; a[1] = 7; f(a); return x + " " + y + " " + a[1]; }
function shortens(a, n) { const x = a[2]; a.length = n; const y = a[2]; a.push(x); return x + " " + y + " " + a[2] + " " + a.length; }
function pops(a) { a[3] = 9; const x = a.pop(); const y = a[3]; a.shift(); return x + " " + y + " " + a[0]; }
function retypes(a, v) { a[0] = 1; const x = a[0]; a[0] = v; const y = a[0]; a[0] = x; return typeof y + " " + a[0]; }
function branches(a, b, c) { a[0] = 3; if (c) b[0] = 4; else a[1] = 5; return a[0] + " " + a[1]; }
function again(a, b, n) { let t = 0; a[0] = 1; for (let i = 0; i < n; i++) { t += a[0]; b[0] = t; } return t; }

const left = (x, n) => (x << n) | (x >>> (32 - n));
const turns = (x, y) => [(x << 5) | (x >>> 27), (x >>> 9) ^ (x << 23), (x << 5) ^ y ^ (x >>> 27), (x << 5) | (x >>> 26), (x << 5) | (y >>> 27), (x << 7) + (x >>> 25), (x << 4) ^ (x >> 28), left(x, y & 31)];
const sums = (a, b, c) => [(a + b + c) | 0, (a - b - c) >>> 0, (a + b + c) & 0xffff, (a + b) + c, ((a + b) | 0) + c, (a + 0x7fffffff + b + 0x7fffffff) | 0, (a + b - (a + c)) >> 1, -(a + b) | 0];
function floats(a, n, s) { let x = s, y = 0; for (let i = 0; i < n; i++) { x = x * 0.5 + a[i]; if (x > 6) y = x | 0; else y = x; } return show(x) + " " + show(y) + " " + show(1 / x); }
function whole(a, n, s) { let x = s; for (let i = 0; i < n; i++) x += a[i] / 2; return show(x) + " " + [5, 6, 7, 8][x & 3] + " " + { [x]: 1 }[x] + " " + Object.is(x, x | 0); }

function joins(f, more) { const a = [f, f + 0.5], b = a.concat(more); b[0] += 0.25; return b.length + ":" + b[0] + ":" + b[b.length - 1] + ":" + a[0] + ":" + (2 in b); }
function cuts(f, from, to) { const a = [f, 1.5, 2.5, 3.5], b = a.slice(from, to); a[1] = 0; let t = 0; for (let i = 0; i < b.length; i++) t += b[i]; return t + ":" + b.length; }
function twins(f, g) { const a = [f, f + 0.5, f + 1.5]; let t = a[0] + a[1] + a[2]; a.forEach((x, i) => { t += x * i; g(a, i); }); return t + ":" + a.map(x => x * 2) + ":" + a.reduce((x, y) => x + y) + ":" + (1 in a); }
function stacks(f, v) { const a = []; for (let i = 0; i < 5; i++) a.push(f + i); a.push(v); const x = a.pop(); let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t + ":" + x + ":" + a.pop(); }
function walks(f, isThrough) { const a = [f, f + 1]; let t = 0; for (let i = 0; i < 8; i++) t += a[i & 1]; if (isThrough) { for (const x of a) t += x; const [p, q] = a; t += Math.max(...a) + p - q; } return t; }

function parts(v, n, f) { let t = 0; for (let i = 0; i < n; i++) { v[i] = i + t; t += v[i] | 0; if (i === 2) f(v); } return t + " " + v.length; }

const names = Array.from({ length: 130 }, (_, i) => "f" + i);
const Large = new Function("n", "o", names.map((f, i) => `this.${f} = ${["n + " + i, "o", "n / 7", '"s" + n', "null"][i % 5]};`).join(""));
const Larger = new Function("n", names.map((f, i) => `this.${f}x = ${i % 2 ? "{ n }" : "n"};`).join("") + names.map(f => `this.${f}y = [n];`).join(""));
function reads(o) { return o.f0 + o.f125 + o.f126.n + o.f127 + o.f128 + o.f129; }
function writes(o, v) { o.f125 = o.f0 + 1; o.f126 = v; o.f129 = { n: v.n + 1 }; o.f64 = [v]; return o.f129.n + o.f64[0].n; }
function far(o) { o.f129y = [o.f0x + o.f129x.n]; return o.f129y[0] + o.f100y[0]; }
const kept = [];

const edges = [0, 1, -1, 2, 3, 5, 9, 13, 2 ** 31 - 1, -(2 ** 31), 2 ** 32 - 1, 1.5, -0, NaN, 2 ** 53, -(2 ** 53), Infinity];
const spoil = [a => a, a => ((a[1] = 0.5), a), a => ((a[2] = counted(3)), a), a => (Reflect.deleteProperty(a, 3), a), a => ((a[0] = 2 ** 31), a), a => ((a[1] = "1"), a), a => Int32Array.from(a)];
const meddling = [() => {}, a => (a[1] = 8), a => (a.length = 1), a => a.reverse(), a => Object.defineProperty(a, 1, { get: () => ++calls, set() {} }), a => Object.freeze(a), a => a.unshift(0.5)];
const moving = [() => {}, v => v.buffer.transfer(), v => v.buffer.resizable && v.buffer.resize(12), v => v.buffer.resizable && v.buffer.resize(64), v => v.fill(1)];

for (let round = 0; round < (process.env.DOUGH_PROFILE ? 150 : 600); round++) {
  const k = round - 151;
  const list = n => Array.from({ length: n }, (_, i) => (i + 1 + round) * 7919);
  const make = n => (late(round) ? spoil[k % 7](list(n)) : list(n));
  const edge = (usual, shift) => (late(round) && (k >> shift) % 3 !== 0 ? edges[(k + shift * 5 + ((k / 17) | 0) * shift) % edges.length] : usual);
  const few = (usual, shift) => Math.min(edge(usual, shift), 14);
  say(mix(make(4), make(4), make(12), few(12, 0)), stops(make(8), few(6, 1), edge(9, 0)), skips(make(8), few(6, 0), edge(2, 1)), nested(make(8), few(3, 1), few(4, 0)));
  say(throws(make(5), few(5, 0)), captures(few(3, 1)), backwards(make(5), few(4, 0)), calls);
  const one = make(5), other = late(round) && k & 1 ? one : make(5);
  say(aliases(one, other, few(1, 0), few(2, 1)), attempt(() => meddles(make(4), meddling[late(round) ? k % 7 : 0])), attempt(() => shortens(make(4), few(3, 1))), pops(list(late(round) ? 2 + (k % 4) : 4)));
  say(retypes(make(4), late(round) ? [0.5, "x", null, {}, 2][k % 5] : 2), branches(one, other, round & 2), again(one, other, few(4, 2)), calls);
  say(turns(edge(round * 0x1234567, 0), edge(round * 77, 1)), sums(edge(round << 22, 0), edge(round << 23, 1), edge(round * 99, 2)));
  say(floats(make(6), few(6, 1), edge(0.25, 0)), whole(make(6), few(6, 0), edge(0.5, 1)), calls);
  const more = late(round) ? [[], [1], 2.5, "s", [, 1.5], [0.5, "t"], { length: 1, 0: 4, [Symbol.isConcatSpreadable]: true }, [[1]]][k % 8] : [round + 0.5, 1];
  say(joins(edge(0.5, 2), more), cuts(edge(0.5, 0), edge(1, 1), edge(3, 2)), attempt(() => twins(edge(0.5, 1), late(round) ? (a, i) => i === 0 && meddling[k % 7](a) : () => {})));
  say(stacks(edge(0.5, 0), late(round) ? ["v", 1, undefined, 2.5][k & 3] : 1.5), walks(edge(0.5, 1), late(round) && k & 1), calls);
  const block = late(round) && k % 3 === 0 ? new ArrayBuffer(40, { maxByteLength: 64 }) : new ArrayBuffer(40);
  say(parts(new Int32Array(block, late(round) ? 4 * (k % 4) : 8, late(round) && k % 6 === 0 ? undefined : 6), few(6, 2), moving[late(round) ? k % 5 : 0]));
  const o = new Large(edge(round, 0), { n: round }), p = new Larger(edge(round, 1));
  if (late(round) && k % 11 === 0) delete o.f3;
  if (late(round) && k % 13 === 0) p.extra = o.extra = 1;
  if (late(round) && k % 7 === 0) (o.f0 = "z"), (p.f0x = 0.5);
  kept[round % 40] = [o, p];
  const [q, r] = kept[(round * 7) % kept.length] ?? [o, p];
  say(reads(o), writes(o, { n: edge(1, 2) }), far(p), reads(q).length, far(r), q.f121.n, r.f127x.n, r.f5y[0]);
}
console.log(out.join("\n"));
