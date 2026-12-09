// DOUGH_FORESEE=1   As foreseen.js: words that stay wide, tables made on first use, remainders, names in turn, signs of zero, numbers in memory.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? Array.prototype.map.call(x, show).join() : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const numbers = [1, 2.5, 0, -0, NaN, 2 ** 31, -(2 ** 31) - 1, 1e300, -3, 2 ** 53, 2 ** 32, 2 ** 32 - 1, -(2 ** 63), 2 ** 63, 2 ** 64 + 4096, -Infinity, 1e21];
const odd = ["", "7", null, undefined, true, 5n, [], { valueOf: () => -0 }];
const any = n => (n % 3 === 1 ? odd[(n >> 1) % odd.length] : numbers[n % numbers.length]);

let kept = 0;
const box = { word: 0 };
function shift(seed, n) { let x = seed >>> 0; for (let i = 0; i < n; i++) { x ^= x << 13; x = (x ^ (x >>> 17)) >>> 0; x = (x ^ (x << 5)) >>> 0; } return x; }
function carried(words) { let low = 0, high = 0; for (let i = 0; i < words.length; i++) { const sum = (low >>> 0) + (words[i] >>> 0); high = (high + ((sum / 2 ** 32) | 0)) | 0; low = sum >>> 0; } return [high, low]; }
function passed(x) { return (x & 255) + (x >>> 24); }
function passes(words) { let t = 0; for (let i = 0; i < words.length; i++) t += passed(words[i]); return t; }
function stored(words) { for (let i = 0; i < words.length; i++) { kept = words[i]; box.word = (kept ^ i) >>> 0; } return [kept, box.word, kept + box.word, kept * 2, -kept]; }
function scaled(words, k) { let t = 0; for (let i = 0; i < words.length; i++) t = (t + words[i] * k) >>> 0; return t; }
function largest(words, from) { let m = from; for (let i = 0; i < words.length; i++) if (words[i] > m) m = words[i]; return m; }
function turns(a, b, n) { for (let i = 0; i < n; i++) { const t = a; a = b; b = (t + b) >>> 0; } return [a, b]; }
function leaves(x, n) { let w = x >>> 0; for (let i = 0; i < n; i++) w = i === 5 ? w + 0.5 : i === 7 ? -w : (w * 3) >>> 0; return w; }
function bits(list) { let t = 0; for (let i = 0; i < list.length; i++) t = (t ^ list[i]) + (list[i] >> 1) | 0; return t; }
function spelt(words) { let s = ""; for (let i = 0; i < 3; i++) s += words[i] + ":" + (words[i] >>> 0).toString(16) + typeof words[i]; return s; }
function indexed(list, w) { return list[w >>> 0]; }

let table, halves;
function squares() { if (!table) { table = []; for (let i = 0; i < 8; i++) table[i] = i * i; } return table; }
function prepare() { halves = []; for (let i = 0; i < 4; i++) halves[i] = i * 0.5; }
function fromTables(i) { if (halves === undefined) prepare(); return squares()[i] + halves[i & 3]; }
function leaping() { const t = []; for (let i = 0; i < 4; i++) { t[i] = i * 0.5; t[i + 4] = i * 1.5; } let s = 0; for (let i = 0; i < 8; i++) s += t[i]; return s; }

function ring(i, n) { return (i + 1) % n; }
function wide(a, b, m) { return [(a * b) % m, Math.floor((a * b) / m)]; }
function within(t, near, far) { return t < near || t > far ? 1 : t <= near ? 2 : t >= far ? 3 : 4; }
function pairOf(x, y) { const p = new Array({}, {}); p[0].a = x; p[1].b = y; return p[0].a + p[1].b; }
function told(rows) { let s = ""; for (let i = 0; i < rows.length; i++) s += "[" + rows[i] + "]"; return s; }
function encoded(text) { return new TextEncoder().encode(text).length; }

function values(o, other) { let s = ""; for (const k in o) s += k + o[k] + other[k]; return s; }
function meddles(o, f) { let s = ""; for (var k in o) { f(o, k); s += o[k]; k += "x"; s += o[k]; } return s; }
function nested(o, p) { let s = ""; for (const k in o) for (const j in p) s += o[k] + ":" + p[j] + o[j]; return s; }
function firstOf(o) { for (const k in o) return o[k]; }
function early(n, calls) { if (calls) return rest(n); var by = 1000, part = 0.25; function rest(x) { return [(x * 7) % by, x * part]; } return rest(n); }
function appended(text, least) { let s = ""; for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c > least) s += String.fromCharCode(c); } return s; }
function halved(x, y) { const low = (x & 0xffff) + (y & 0xffff), high = (x >> 16) + (y >> 16) + (low >> 16); return (high << 16) | (low & 0xffff); }
function halved3(x, y, z) { const low = (x & 0xffff) + (y & 0xffff) + (z & 0xffff), high = (x >>> 16) + (y >>> 16) + (z >>> 16) + (low >>> 16); return (high << 16) | (low & 0xffff); }
function notQuite(x, y) { const low = (x & 0xffff) + (y & 0xffff), high = (x >> 16) + (x >> 16) + (low >> 16); return [(high << 16) | (low & 0xffff), (high << 16) | (x & 0xffff)]; }
function halves32(x, y) { let t = 0; for (let i = 0; i < 3; i++) t = halved(halved(t, x), -1732584194) ^ halved3(t, y, i); return t; }
class Spot { constructor(a, b) { this.a = a; this.b = b; } }

function weighted(list, k) { let t = 0; for (let i = 0; i < list.length; i++) t += list[i] * k; return t; }
function lessened(list, k) { let t = 0; for (let i = 0; i < list.length; i++) t -= list[i] * k; return t; }
function prefixed(p, a, b) { let t = 0; for (let i = 0; i < 1; i++) t = p + t; return t - a * b; }
function fromNothing(list, k) { let t = -0; for (let i = 0; i < list.length; i++) t += list[i] * k; return t; }
function signs(a, b, c) { return [(a * b) / c, 1 / (a * b * c), c / (a * b), (a * b * c) | 0]; }
function evenly(text, step) { let t = 0; for (let i = 0; i < text.length * 8; i += step) t += text.charCodeAt(i / 8); return t; }
function whole(n) { const r = n % 26; return (n - r) / 26; }
function padded(list, n) { list[(n >> 1) + 3] = n; let t = 0; for (let i = 0; i < list.length; i++) t = (t + list[i]) | 0; return [t, list.length]; }
function cutFour(a, b, c, d) { let t = 0; for (let i = 0; i < 3; i++) t += ((a + i) << 0) + ((b + i) << 8) + ((c + i) << 16) + ((d + i) << 24); return t; }

let count = 0, half = 0.5;
function counts(n, f) { for (let i = 0; i < n; i++) { count++; if (i & 1) count += 2; else half *= 1.5; if (i === 6) f(); } return [count, half]; }
class Reader { constructor(list) { this.list = list; this.at = 0; this.sum = 0.5; } next() { return this.list[this.at++]; } }
function reads(r, other, n) { let t = 0; for (let i = 0; i < n; i++) { t += r.next(); r.sum += 0.25; other.at += i & 1; } return [t, r.at, r.sum, other.at]; }
function doubles(n) { let a = 1; const grow = () => (a = a * 3 + 1); for (let i = 0; i < n; i++) grow(); return a; }
function tallies(list, i, j, n) { for (let k = 0; k < n; k++) { list[i]++; list[j] += 2; } return list; }
const outside = new Function("n", "f", "for (step = 0; step < n; step++) { total = total + step; if (step === 3) f(); } return total;");
globalThis.total = 0;

function round(n) {
  const isLate = n >= 60;
  const x = isLate ? any(n) : n, y = isLate ? any(n * 5 + 3) : n + 1, z = isLate ? any(n * 7 + 1) : 3;
  const typed = Uint32Array.from({ length: 6 }, (_, i) => Math.imul(n + i, 0x9e3779b1));
  const words = !isLate ? typed : [typed, Array.from(typed), [x, y, z], new Int32Array(typed), new Float64Array([-0, 2 ** 32, 0.5])][n % 5];
  for (const f of [carried, passes, stored, bits, spelt]) say(attempt(() => f(words)));
  say(attempt(() => shift(x, 9)), attempt(() => scaled(words, isLate ? y : 3)), scaled(typed, isLate ? 2 ** (n % 40) + 1 : 5), attempt(() => largest(words, x)));
  say(attempt(() => turns(x, y, n % 70)), attempt(() => leaves(x, isLate ? n % 11 : 4)), attempt(() => indexed([1, 2, 3], isLate ? x : n % 3)));
  say(bits([2 ** 31 + n, -(2 ** 31) - n, isLate ? numbers[n % numbers.length] : 0.5, n * 1e10]));

  if (n === 70) table = [x, y, 1.5];
  if (n === 80) halves = undefined;
  if (n === 90) halves = [1, , "a"];
  say(attempt(() => fromTables(n % 8)), leaping());

  say(ring(n % 7, 7), attempt(() => ring(x, y)), ring(2147483647 - (isLate ? n % 2 : 5), 9), ring(-n - 1, isLate ? n : 5), ring(n, isLate ? n % 2 : 3));
  say(wide(n * 1000003, 999983, 1000000007), attempt(() => wide(x, y, z)), wide(n, isLate ? 2 ** 31 : 9, isLate ? 2 ** 32 + n : 7), wide(n, 7, isLate ? 0 : 1));
  say(within(n * 0.5, n % 2 ? 1.5 : undefined, n % 3 ? 20.5 : undefined), attempt(() => within(x, y, z)), within(undefined, n, n));
  say(attempt(() => pairOf(x, y)), attempt(() => told([[1, 2.5], n, isLate ? [x, [y]] : [n], isLate ? Object.assign([1], { toString: () => z }) : 0])));
  say(attempt(() => encoded(isLate ? x : "é" + n)));

  const plain = { a: x, b: y, c: 1 };
  say(attempt(() => values(plain, isLate ? [{ c: 1, a: 2 }, plain, [x], "ab", Object.create(plain), new Proxy(plain, {}), null][n % 7] : { a: 1, b: 2, c: 3 })));
  say(attempt(() => values(new Spot(x, y), new Spot(1, 2))), attempt(() => values(isLate ? { get a() { return z; }, b: 1 } : { a: 1, b: 2 }, plain)), nested({ a: 1, b: 2 }, isLate ? { b: 3, a: 4 } : { a: 5, b: 6 }));
  say(attempt(() => firstOf(isLate ? x : plain)), firstOf({}), early(n, isLate && n % 2), attempt(() => early(x, false)));
  say(appended("abcdefgh".repeat(n % 5) + n, 99), appended(isLate ? "é中a".repeat(n % 7) + "xyz".slice(n % 3) : "zz", isLate ? n : 50), attempt(() => appended(isLate ? x : "q", y)));
  say(attempt(() => halved(x, y)), halved(typed[0], typed[1]), halved3(typed[0], -n, typed[2]), notQuite(typed[0] | 0, n), attempt(() => halves32(x, y)), halves32(typed[3], typed[4]));
  const ways = [() => {}, (o, k) => delete o[k], (o, k) => (o[k + "x"] = n), o => delete o.b, (o, k) => Object.defineProperty(o, k, { get: () => "got" }), o => Object.setPrototypeOf(o, { bx: 1 })];
  say(attempt(() => meddles({ a: 1, b: x, ax: 3 }, ways[isLate ? n % 6 : 0])), values(Object.defineProperty({ a: 1 }, "b", { value: 2, enumerable: !isLate }), plain === null ? {} : { a: 1, b: 2 }));

  say(weighted([0, 0], isLate ? -n : n), lessened([0, 0], isLate ? -n : n), attempt(() => weighted([x, y], z)), attempt(() => lessened([x, y], z)), fromNothing([0, 0], isLate ? -1 : 1), fromNothing([], 1));
  say(prefixed(isLate ? "-" : 1, 0, -1), prefixed(isLate ? "-" : 1, 0, 1), signs(isLate ? 0 : n + 1, -3, 2), signs(isLate ? 0 : 2, 3, isLate ? -2 : 2), attempt(() => signs(x, y, z)));
  say(evenly("abcdef", isLate ? 1 + (n % 9) : 8), attempt(() => whole(x)), whole(-n), whole(n * 1e9));
  say(attempt(() => padded(!isLate ? [1, 2, 3, 4, 5] : [[1], new Uint8Array(4), Object.freeze([1]), [0.5, 1.5], { length: 2 }, "ab"][n % 6], isLate ? n * (n % 3) * 40 : n % 9)));
  say(cutFour(n + 0.5, 1.5, 2.5, 3.5), attempt(() => cutFour(0.5, x, y, z)), cutFour(0.5, isLate ? NaN : 1.5, isLate ? 1e30 : 0.5, isLate ? -(2 ** 40) - 0.5 : 0.5));

  count = isLate && n % 4 === 0 ? 2147483640 : 0;
  half = 0.5;
  say(attempt(() => counts(9, !isLate ? () => {} : [() => (count = x), () => (half = y), () => (count -= 0.5), () => { throw new RangeError(); }][n % 4])), attempt(() => [count, half]));
  const reader = new Reader([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  if (isLate && n % 5 === 0) reader.at = x;
  if (isLate && n % 5 === 1) Object.defineProperty(reader, "sum", { get: () => 7, set(v) { reader.at = 0; } });
  say(attempt(() => reads(reader, isLate && n % 2 ? reader : new Reader([]), 6)), doubles(isLate ? n % 45 : 9), tallies([0, 0, 0], 1, isLate ? n % 4 : 2, 7));
  const spoil = [() => {}, () => (globalThis["new" + n] = 1), () => (total = x), () => (step = 5), () => delete globalThis.step, () => Object.defineProperty(globalThis, "total", { get: () => 4, set(v) { kept = v; }, configurable: true })];
  say(attempt(() => outside(8, spoil[isLate ? n % 6 : 0])), attempt(() => kept));
  Object.defineProperty(globalThis, "total", { value: n, writable: n !== 110, configurable: true });
  if (n === 100) Array.prototype.toString = () => "changed";
}

const rounds = process.env.DOUGH_PROFILE === undefined ? 120 : 0;
for (let n = 0; n < rounds; n++) round(n);
console.log(out.join("\n"));
