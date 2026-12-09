// Counters that only grow, loops over arrays that are entered half way, few things sorted by keys, short wide texts. The profile is only of the first part.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : Array.isArray(x) ? x.map(show).join() : typeof x === "string" ? JSON.stringify(x) : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const odd = [0.5, -0, NaN, "3", null, undefined, -(2 ** 31), 2 ** 31, 2 ** 32 + 1, -1, { valueOf: () => 2 }];

function packs(from, to, step) { const w = []; let left = 40; for (let i = from; i < to && left-- > 0; i += step) w[(i >> 5) & 7] |= 1 << i % 32; return w; }
function eighths(from, to) { let s = 0; for (let i = from; i < to; i += 8) s += i / 8 + (i % 8) + (i >> 3); return s; }
function high(from, n) { let s = 0; for (let i = from; i <= from + n; i++) s = (s + (i % 7) + (i >>> 30)) | 0; return s; }
function turns(n, at) { let s = 0; for (let i = 0; i < n; i++) { s += i % 5; if (i === at) (i += -9), (at = 99); } return s; }
function leavesAt(a, from, n) { let i = from, s = 0; for (; i < n; i++) s += a[i]; return [i, s]; }
function either(c, x, y) { const v = c ? x & 255 : y >>> 4; return v % 16 + (v >> 2); }

function nest(rows, visit) { let s = 0; for (const row of rows) for (const x of row) s = (s * 3 + visit(x, row, rows)) % 1000003; return s; }
function deep(cube, visit) { let s = 0; for (const rows of cube) { for (const row of rows) { for (const x of row) s = (s + visit(x, row, rows)) % 1000003; s++; } s *= 2; } return s; }
function stops(rows, at) { let s = 0; all: for (const row of rows) for (const x of row) { if (x === at) continue all; if (x === at + 1) break all; if (x === at + 2) throw new RangeError(); s += x; } return s; }
function guarded(rows, visit) { let s = 0; for (const row of rows) { try { for (const x of row) s += visit(x, row, rows); } catch (e) { s += 1000; } finally { s++; } } return s; }
function pairsOf(rows) { let s = 0; for (const row of rows) for (const [a, b] of row) s += a * 2 - b; return s; }
function inTurn(a, b) { let s = 0; for (let k = 0; k < 30; k++) { for (const x of a) s += x; for (const y of b) s -= y * 2; } return s; }

const rank = c => { const r = c.codePointAt(0) & 15; return r === 1 ? 15 : r; };
function byRank(a) { return a.slice().sort((x, y) => rank(y) - rank(x)); }
function byKey(a) { return a.slice().sort((x, y) => x.k - y.k).map(o => o.id); }
function points(s) { let t = 0; for (let i = 0; i <= s.length; i++) t = (t * 31 + s.codePointAt(i)) | 0; return t; }
function pieces(s, from, to) { const p = s.slice(from, to); return [p, s.indexOf(p), s.indexOf(p, from + 1), s.lastIndexOf(p), s.includes(p + p), p === s.substring(from, to), s.startsWith(p, from)]; }

const grid = (h, w, f = (i, j) => (i * 7 + j * 3) % 11) => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => f(i, j)));
const cards = Array.from({ length: 40 }, (_, i) => String.fromCodePoint(0x1f0a1 + (i % 4) * 16 + ((i * 5) % 13)));
const texts = ["\u{1f0a1}\u{1f0b1}\u{1f0a2}\u{1f0a2}x", "ab\ud83c", "\udca1\ud83c🂡", "中ab中ab中é", "plain text", "", "é中".repeat(20), "\ud83c"];

function round(n) {
  const isLate = n > 60, x = isLate ? odd[n % odd.length] : n, y = isLate ? odd[(n >> 1) % odd.length] : 8;
  say(packs(0, 200, 8), attempt(() => packs(isLate ? -40 : 0, 99, y)), attempt(() => packs(x, 150, 8)), packs(0, 99, isLate ? -3 : 3), packs(isLate ? 2 ** 31 - 20 : 5, isLate ? 2 ** 31 + 40 : 60, 8));
  say(eighths(0, 400), attempt(() => eighths(x < -99 ? -50 : x, 100)), eighths(isLate ? -33 : 16, 80), eighths(isLate ? 2 ** 31 - 17 : 0, isLate ? 2 ** 31 + 30 : 64));
  say(high(isLate ? 2 ** 31 - 9 : 3, isLate ? n % 20 : 30), high(isLate ? -7 : 0, 20), turns(40, isLate ? 3 : -1), either(n & 1, x, y), either(n & 2, -n, -n));
  say(leavesAt([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, isLate ? x : 20, 21], isLate ? (n % 5) - 2 : 0, isLate ? 15 + (n % 9) : 21));

  let calls = 0;
  const meddle = [v => v, (v, row) => (row.length < 40 && row.push(1), v), (v, row) => (row.pop(), v), (v, row, rows) => (rows.length = 3), (v, row) => (delete row[3], v | 0),
    v => { if (++calls % 50 === 0) throw new TypeError(); return v; }, (v, row) => ((row[5] = x), 1), (v, row, rows) => (rows.length < 50 && rows.push([2]), v)][isLate ? n % 8 : 0];
  const other = rows => (!isLate || n % 3 ? rows : rows.map((row, i) => (i < 9 ? row : [new Set(row), Uint8Array.from(row), row.values(), { *[Symbol.iterator]() { yield* row; } }, null][(n + i) % (n % 2 ? 4 : 5)])));
  say(attempt(() => nest(grid(30, 30), meddle)), attempt(() => nest(other(grid(20, 40)), v => v)), attempt(() => nest(isLate && n % 2 ? new Set(grid(20, 30)) : grid(20, 30), v => v)));
  say(attempt(() => deep([grid(9, 20), grid(9, 20), grid(9, 20)], meddle)), attempt(() => deep([other(grid(12, 20)), grid(0, 0), grid(5, 0)], v => v)));
  say(attempt(() => stops(grid(30, 30, (i, j) => i * 30 + j), isLate ? (n * 13) % 900 : -5)), attempt(() => stops(grid(30, 30, (i, j) => i * 30 + j + (j > 7 ? 2 : 0)), isLate ? n - (n % 30) + 7 : -5)));
  say(guarded(grid(30, 30), meddle), attempt(() => guarded(other(grid(20, 30)), v => v)), attempt(() => pairsOf(grid(20, 20, (i, j) => (isLate && i === 15 ? [[j], "12", x, new Set([1, 2])][n % 4] : [i, j])))));
  say(attempt(() => inTurn(grid(1, 30)[0], isLate && n % 2 ? new Set([1, 2, 3]) : [1, 2, 3])));

  const hand = cards.slice(n % 20, (n % 20) + 1 + (n % 10));
  say(byRank(hand), attempt(() => byRank(isLate ? [...hand, ["", "a", "\ud83c", 5][n % 4]] : hand)), byRank(isLate ? hand.map(c => (c + "x".repeat(30)).slice(0, 25)) : hand).length);
  const keys = !isLate ? [3, 1, 2, 1] : [3, Infinity, -Infinity, 0, -0, 1e308, -1e308, 5e-324, 0.1 + 0.2, 0.3, 3];
  say(byKey(Array.from({ length: 1 + (n % 18) }, (_, id) => ({ id, k: keys[(id * (1 + (n % 3)) + n) % (n % 2 ? keys.length : 1 + (n % keys.length))] })).filter((o, i, a) => isFinite(o.k) || !a.some((p, j) => j < i && p.k === o.k))));
  const text = texts[isLate ? n % texts.length : 0];
  say(points(text), points(isLate ? text + text : text), points(isLate ? (text.repeat(9) + "中").slice(3) : text), pieces(text, n % 5, (n % 5) + (n % 7)), pieces(text.repeat(3), n % 9, (n % 9) + (n % 19)));
  if (n === 110) Object.getPrototypeOf([][Symbol.iterator]()).return = () => (calls++, {});
  if (n === 115) Object.getPrototypeOf([][Symbol.iterator]()).next = () => ({ done: true });
}

const rounds = process.env.DOUGH_PROFILE === undefined ? 120 : 60;
for (let n = 0; n < rounds; n++) round(n);
console.log(out.join("\n"));
