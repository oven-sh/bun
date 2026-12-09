// What a copy remembers of one value is not true of the next one in the same register, or on another way to the same place.
const mix = (s, v) => (Math.imul(s, 31) + v) | 0;
const numbers = (n, k) => Array.from({ length: n }, (_, i) => i * k + n);
const say = (f, argsFor) => { let t = 0; for (let i = 0; i < 3000; i++) t = mix(t, f(...argsFor(i))); console.log(f.name, t); };

class List extends Array {}
function oneAfterAnother(a, b, d) {
  let s = 1;
  for (const x of a) { s = mix(s, x); for (const y of d) s = mix(s, y); }
  for (const x of b) { s = mix(s, x); for (const y of d) s = mix(s, y); }
  return s;
}
function crosswise(a, b) {
  let s = 1;
  for (const x of a) { s = mix(s, x); for (const y of b) s = mix(s, y); }
  for (const x of b) { s = mix(s, x); for (const y of a) s = mix(s, y); }
  return s;
}
for (const f of [oneAfterAnother, crosswise]) say(f, i => [List.from(numbers(2 + i % 5, 3)), List.from(numbers(2 + i % 7, 5)), numbers(2 + i % 3, 7)]);

const callees = [
  x => { if (x & 1) return x + 1; if (x & 2) return x + 2; if (x & 4) return x + 3; if (x & 8) return x + 4; return x; },
  x => { if (x & 1) return x * 3; if (x & 2) return x * 5; if (x & 4) return x * 7; if (x & 8) return x * 9; return -x; },
  x => { if (x & 1) return x ^ 85; if (x & 2) return x ^ 51; if (x & 4) return x ^ 15; if (x & 8) return x ^ 99; return x - 7; },
  x => { if (x & 1) return x << 1; if (x & 2) return x << 2; if (x & 4) return x << 3; if (x & 8) return x << 4; return x + 100; },
];
function twice(f, x) { f(x); return f(x + 1); }
function thrice(f, x) { let s = f(x); s ^= f(s & 15); return s ^ f(s & 31); }
function inRounds(f, x) { let s = 0; for (let i = 0; i < 4; i++) { f(x + i); s = mix(s, f(x - i)); } return s; }
for (const f of [twice, thrice, inRounds]) say(f, i => [callees[i % 4], i & 31]);

function grows(d, n) {
  let s = 1, text = "";
  for (const a of d) for (const b of d) { for (const c of d) { s = mix(s, c.length); if (n) return s; } for (const e of d) { text += e; if (n) break; } }
  return mix(mix(s, text.length), text.charCodeAt(text.length - 1));
}
function kindAfterCatch(d) {
  let s = 0;
  for (let i = 0; i < d.length; i++) s = mix(s, d[i]);
  for (let i = 0; i < d.length; i++) { s = mix(s, Array.isArray(d) ? 1 : 2); try { if (d[i] & 1) callees[9](); } catch { s = mix(s, 3); } }
  return s;
}
function loopAfterCatch(w, o) {
  let s = 0;
  try { s = mix(s, o.f(w[0])); } catch { s = mix(s, 4); }
  for (const x of w) s = mix(s, [x].length + String(x).length);
  return s;
}
function floors(f, x) { let s = 0; for (let i = 0; i < 9; i++) s = mix(s, f(x + i / 2)); return s; }
say(grows, i => [numbers(1 + i % 4, 3).map(String), undefined]);
say(kindAfterCatch, i => [i & 1 ? numbers(9, i) : Int16Array.from(numbers(9, i))]);
say(loopAfterCatch, i => [numbers(5 + i % 3, i), { f(x) { if (x % 3 === 0) throw new Error("no"); return x; } }]);
say(floors, i => [i < 2900 ? Math.floor : callees[i % 4], i]);
function bytesWritten(x, rare) {
  let s = 0;
  for (let i = 0; i < x.length; i++) { const old = x[i]; x[i] = old + 1; if (old === rare) s += 0.5; }
  return mix(s * 2, x[3] + x[5] * 256);
}
say(bytesWritten, i => [Uint8Array.from(numbers(8, 2)), i < 2990 ? 300 : 14 + (i & 4)]);
