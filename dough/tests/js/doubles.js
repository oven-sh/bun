// Arrays that have nothing but numbers for a long time. The profile is only of the first part.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? JSON.stringify(x) : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const late = n => n > 150;
const nothing = () => {};

function sized(n, f) { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = f(i); return a; }
function grown(n, f) { const a = []; for (let i = 0; i < n; i++) a[i] = f(i); return a; }
function pushed(n, f) { const a = []; for (let i = 0; i < n; i++) a.push(f(i)); return a; }
function filled(n, v) { return new Array(n).fill(v); }
function written(x, y) { return [x, y, 0.5]; }
function constant() { return [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5]; }
function given(x, y) { return new Array(x, y); }
function sum(a) { let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t; }
function scale(a, k) { for (let i = 0; i < a.length; i++) a[i] *= k; return a; }
function smooth(to, from, n) { for (let i = 1; i <= n; i++) to[i] = (from[i - 1] + from[i] + from[i + 1]) / 3; return to; }
function back(a, from, n) { let t = 0; while (--n >= 0) t = t * 0.5 + a[from--]; return t; }
function strides(a, n) { let t = 0; for (let i = 0, j = 0; i < n; i++, j += 3) t += a[j] - a[j + 2]; return t; }
function rows(a, w, h) { let t = 0; for (let y = 0; y < h; y++) { const row = y * w; for (let x = 0; x < w; x++) t += a[row + x] * (x + 1); } return t; }
function until(a, n, stop) { let i = 0; for (; i < n; i++) if (a[i] > stop) break; return i; }
function around(a, i, f) { const before = a[i]; f(a); a[i] = before + 0.25; return show(before) + " " + show(a[i]) + " " + a.length; }
function inLoop(a, n, f) { let t = 0; for (let i = 0; i < n; i++) { t += a[i]; if (i === 2) f(a); } return t; }
function puts(a, i, v) { a[i] = v; return a[i]; }
function either(list, n) { let h = 0; for (let i = 0; i < n; i++) h = (h + list[i & 7] + (list[(i + 1) & 7] >>> 3)) | 0; return h; }
function masked(table, x) { return table[x & 15] + table[(x >> 4) & 15]; }
function signs(a, b, c) { const p = a * b; return [1 / ((c >> 1) + a * b), 1 / (p + p), 1 / (a * b - 0), 1 / (c - a * b), [7][a * b], 1 / (a * 3)].join(); }
const looks = [
  a => a.slice(1, 3), a => a.concat(a, 1), a => a.map(x => x * 2), a => a.indexOf(1.5), a => a.join(), a => Math.max.apply(null, a), a => Math.max(...a),
  a => [...a], a => Object.keys(a), a => 1 in a, a => a.reduce((x, y) => x + y, 0), a => new Float32Array(a), a => structuredClone(a), a => a.at(-1),
  a => Object.getOwnPropertyDescriptor(a, 0), a => a.includes(undefined), a => Array.from(a), a => a.toSorted(), a => { let s = ""; for (const k in a) s += k; return s; },
];
const blows = [
  a => { a[1] = "x"; }, a => { a.length = 1; }, a => { a.length = 20; }, a => { delete a[2]; }, a => { a[30] = 1; }, a => { Object.freeze(a); }, a => { a.pop(); },
  a => { a.shift(); }, a => { a.unshift(0.5); }, a => { a.sort((x, y) => y - x); }, a => { a.reverse(); }, a => { a.splice(1, 2, 9); }, a => { a.push({}); },
  a => { a.name = 1; }, a => { Object.defineProperty(a, 2, { get: () => 5 }); }, a => { Object.defineProperty(a, "length", { writable: false }); },
  a => { Object.create(a); }, a => { a.fill(null); }, a => { a.fill(2, 3); }, a => { a.fill("x", 2, 2); }, a => { a.length = 30; a.fill(1, 25, 20); }, a => { a[-1] = 1; }, a => { a.copyWithin(0, 2); }, a => { Object.preventExtensions(a); }, a => { a.push(1, 2.5); },
  a => { Object.setPrototypeOf(a, { 3: "inherited", length: 2 }); }, a => { a[2] = NaN; }, a => { a[2] = -0; }, a => { Object.defineProperty(a, 1, { value: 3, enumerable: false }); },
];
const values = [i => i + 0.5, i => i, i => (i === 3 ? "s" : 0.5), i => (i === 2 ? undefined : 1.5), i => -0, i => (i & 1 ? NaN : Infinity), i => (i === 4 ? 1n : 0.25)];
const words = [[1, 2, 3, 4, 5, 6, 7, 2 ** 40], new Uint32Array([1, 2, 3, 4, 5, 6, 7, 2 ** 32 - 1])];
const odd = [[1, 2, 3, 4, 5, 6, 7, 0.5], [1, -0, 3, 4, 5, 6, 7, 2 ** 60], [1, 2], new Uint32Array(3), new Float64Array(8).fill(0.75), "12345678", [1, 2, 3, , 5, 6, 7, "8"]];

for (let round = 0; round < (process.env.DOUGH_PROFILE && !process.env.ALL ? 150 : 480); round++) {
  const k = round - 151;
  const f = late(round) ? values[k % values.length] : values[0];
  const blow = late(round) ? blows[k % blows.length] : nothing;
  const n = late(round) ? k % 13 : 9;
  if (round === 460) Array.prototype[4] = 0.125;
  if (round === 470) Object.defineProperty(Array.prototype, 5, { set(v) { out.push("set " + show(v)); }, get: () => 7, configurable: true });
  const all = [sized(9, f), grown(9, f), pushed(9, f), filled(9, f(3)), written(f(2), f(3)), constant(), given(f(3), f(4))];
  for (const a of all) say(attempt(() => sum(a)), attempt(() => sum(scale(a, 1.5))), attempt(() => around(a, 1, blow)), attempt(() => sum(a)), a.length);
  for (const make of [sized, grown, pushed]) {
    const a = make(9, values[0]);
    say(attempt(() => inLoop(a, 9, blow)), attempt(() => looks[late(round) ? k % looks.length : round % 3](a)), attempt(() => puts(a, late(round) ? n - 2 : 3, f(k & 7))));
    say(smooth(make(9, values[0]), constant(), late(round) ? n : 7), back(constant(), late(round) ? n - 1 : 8, late(round) ? k % 11 : 9), strides(constant(), late(round) ? n >> 1 : 3));
  }
  const half = new Array(6);
  for (let i = 0; i < (late(round) ? k % 7 : 6); i++) half[i] = 0.5;
  say(sum(half), half[4], half.length, rows(constant(), late(round) ? n - 3 : 3, 3), until(constant(), late(round) ? 1000 : 9, late(round) ? n : 5));
  say(either(late(round) ? odd[k % odd.length] : words[round & 1], 20), masked(late(round) ? grown(n + 5, values[1]) : grown(16, values[1]), round));
  say(signs(late(round) ? (k & 1) - (k & 2) : 2, late(round) ? ((k >> 2) & 1) - ((k >> 2) & 2) : 3, late(round) ? [0, -0, 1][k % 3] : 4));
}
console.log(out.join("\n"));
