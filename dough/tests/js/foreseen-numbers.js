// DOUGH_FORESEE=1   As foreseen.js: numbers that outgrow the guess, elements that are missing, views, names in brackets.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? Array.prototype.map.call(x, show).join() : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const numbers = [1, 2.5, 0, -0, NaN, 2 ** 31, -(2 ** 31) - 1, 1e300, -3, 2 ** 53, 46341, 94906267, -2147483648, 2147483647];
const odd = ["", "7", null, undefined, true, 5n, [], { valueOf: () => -0 }];
const any = n => (n % 3 === 1 ? odd[(n >> 1) % odd.length] : numbers[n % numbers.length]);

var cubed = 0, shared = 1;
function series(from, to) { let t = 0; for (let k = from; k <= to; k++) { const square = k * k; cubed = square * k; t += 1 / (cubed * Math.sin(k)) + 1 / square; } return t; }
function inverse(a, b) { return 1 / (a * b); }
function limb(a, b, carry) { const r = a * b + carry; return [r & 0x3ffffff, (r / 0x4000000) | 0]; }
function modular(a, b, m) { return (a * b) % m; }
function horner(digits, base) { let r = 0; for (let i = 0; i < digits.length; i++) { r *= base; r += digits[i]; } return r; }
function half(x) { return x * 0.5; }
function root(x, y) { return Math.sqrt(x) + Math.atan2(y, x); }
function below(x) { return x < 0.5 ? 1 : x >= 7.5 ? 2 : 3; }
function stretch(p, v) { const k = p.k; let t = 0.25; for (let i = 0; i < v.length; i++) t += v[i] * k; return t; }
function global(x) { return shared * x + 0.5; }
function stillIndex(a, i) { return a[i] + i * 0.5; }
function itself(x) { x = x * 0.5; return x / 3; }

function middle(a, n) { return a[n / 2]; }
function isEven(n) { return (n / 4) % 2 === 0; }
function rotate(x, k) { return (x << k) | (x >>> (32 - k)); }
function stir(a, b, c) { return rotate(a + b + c, 7); }
function most(a, b, c) { return [Math.max(a, b), Math.min(a, b), Math.max(a, b, c), Math.min(a, b, c)]; }
function power(n) { return Math.pow(2, n); }

function pack(text, step) { const bits = []; for (let i = 0; i < text.length * 8; i += step) bits[i >> 5] |= (text.charCodeAt(i / 8) & 255) << i % 32; return bits; }
function fold(bits, n) { let t = 0; for (let i = 0; i < n; i++) t = (t + ((bits[i] & 0xffff) + (bits[i] >> 16)) + (bits[i] << 2) + (bits[i] >>> 3) + (bits[i] ^ 5) + ~bits[i]) | 0; return t; }
function plus(bits, i) { return bits[i] + 1; }
function downwards(n) { const a = []; for (let i = n; i >= 0; i--) a[i] = i * 2; return a; }
function leaps() { const a = []; a[0] = 1; a[3] = 2; a[1] = 3; return a; }
function flags(order) { const seen = [false, false, false]; let t = 0; for (const i of order) { if (!seen[2]) { t += 10; seen[2] = i === 2; } if (!seen[i]) { t++; seen[i] = true; } } return t; }

function wordsOf(bytes) { return new Uint32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4)); }
function xor(to, from) { for (let i = 0; i < to.length; i++) to[i] ^= from[i]; return to; }
function sorted(list, from, to) { return list.subarray(from, to).sort(); }
function total(list) { let t = 0; for (let i = 0; i < list.length; i++) t += list[i]; return t; }
function three(n) { return total(new Uint8Array([n, 300])) + total(new Int16Array([n, 70000])) + total(new Float32Array([n, 0.5])); }
function sized(n) { return new Float64Array(n).length + new Uint8Array(n).length; }
function converted(list) { return Float32Array.from(list); }

function pairs(list) { let t = ""; for (const [a, b] of list) t += a + ":" + String(b) + ";"; return t; }
const defaults = { width: 1, name: "a", deep: null };
function options(given) { const all = { ...defaults, ...given }; return all.width + all.name + String(all.deep); }
function pick(o, keys) { let t = 0; for (let i = 0; i < keys.length; i++) t += o[keys[i]]; return t; }
function tagged(list) { return list.tag === undefined ? list.length : list.tag; }

function named(o, v) {
  const all = [o["a"], (o["b"] = v), o["a"]++, (o["a"] += 2), (o["c"] ??= 4), o["m"](1), o?.["a"], o["0"], o[""], "abc"["length"], delete o["b"], "b" in o, o["t"]`x`, new o["C"](v).v];
  [o["d"]] = [v];
  ({ e: o["e"] = 5 } = {});
  for (o["f"] of [1, 2]);
  return all.concat(o.d, o.e, o.f, arguments["length"], typeof o["none"], o["01"], o["-0"], o["4294967295"]);
}
function subject(n) { return { a: n, 0: "zero", "": "empty", "01": 1, "-0": 2, 4294967295: 3, m(k) { return this.a + k; }, t(s) { return s[0] + this.a; }, C: function (v) { this.v = v; } }; }
class Above { get x() { return 1; } set x(v) { this.y = v; } }
class Below extends Above { both(v) { super["x"] = v; return super["x"] + this["y"]; } }

function few(f) { const a = new Array(4); for (let i = 0; i < 4; i++) a[i] = f(i); return a[3] + a[0]; }
function untouched(i) { const a = new Array(3); a[1] = i; return [a[0], a[1], a[2], a.length, 0 in a, new Array(0).length, Array(2).length]; }
function escapes(i) { const a = new Array(2); a[i] = 1; return a; }
class List extends Array {}
function made(C) { const a = new C(3); return a.length + a.constructor.name; }
function vector(x, y, z) { return [x * 0.5, y, z]; }
function listed(x, y) { return new Array(x * 0.5, y, 1.5); }
function length(v) { return v[0] * v[0] + v[1] * v[1] + v[2] * v[2]; }

function mapped(list, f) { const a = list.map(f); let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return [t, a.length, a.constructor.name, a]; }
function kept(list, f) { const a = list.filter(f); let t = 0.5; for (let i = 0; i < a.length; i++) t += a[i]; return [t, a]; }
function filled(from, f) { const a = Array.from(from, f); let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return [t, a]; }
function typedFrom(from, f) { return Float32Array.from(from, f); }
function cut(a, b) { return [(a / b) | 0, (a / 8) | 0, (a / 10) >> 0, ~~(a / b), (a / b) >>> 0, Math.floor(a / b), Math.floor(a / 7), ((a / b) + 1) | 0]; }
function congruent(seed, a, c, m) { let t = 0; for (let i = 0; i < 5; i++) t += seed = (seed * a + c) % m; return t; }
function many(a, b, c, d, e, f, g, h, i, j, k, l, m, n) { for (let r = 0; r < 3; r++) { m = (m + a) | 0; n = (n ^ m) | 0; } return m + n + b; }

function anew(n, isLate) {
  function Point(x) { this.x = x; }
  if (isLate && n % 4 === 0) Point.prototype.x0 = 1;
  if (isLate && n % 4 === 1) Object.defineProperty(Point.prototype, "x", { set(v) { this.y = v; } });
  const all = [new Point(n), new Point(n + 1)];
  return all[0].x + all[1].x;
}
function staged(n) { const part = { a: n, index: 1 }; part.b = n + 1; return part; }
function finish(part) { part.table = part.index; delete part.index; return part; }
function use(part) { return part.a + part.b + part.table; }

function round(n) {
  const isLate = n >= 60;
  const x = isLate ? any(n) : n, y = isLate ? any(n * 5 + 3) : n + 1, z = isLate ? any(n * 7 + 1) : 3;
  for (const f of [inverse, limb, modular, half, root, below, global, itself, isEven, stir, most, power, sized, three, vector, listed]) say(attempt(() => f(x, y, z)));
  say(series(1 + n * n * 5, 9 + n * n * 5), cubed, inverse(0, -n), inverse(-n, 0), power(n * 20 - 1100), power(n + 970), power(-n - 1000));
  say(attempt(() => horner([1, 2, x, 4, y], isLate ? 100000 : 10)), attempt(() => stretch({ k: x }, [1, 2, y])), attempt(() => stillIndex([1, 2, 3], isLate ? x : n % 3)));
  if (isLate) shared = y;
  say(attempt(() => middle([1, 2, 3, 4], isLate ? x : (n & 3) * 2)), attempt(() => length(vector(x, y, z))), attempt(() => length(listed(x, y))));

  const bits = pack("abcdefghijklmnopqrstuvwxyz".slice(0, n % 26), isLate ? 8 << n % 4 : 8);
  if (isLate && n % 5 === 0) bits[1] = x;
  say(bits, attempt(() => fold(bits, 9)), attempt(() => plus(bits, n % 8)), downwards(n % 5), leaps(), flags([n % 3, 1, isLate ? 5 : 2, 0]));

  const bytes = Uint8Array.from({ length: 32 }, (_, i) => i * 37 + n), part = isLate ? bytes.subarray(n % 9, 24) : bytes;
  say(attempt(() => xor(wordsOf(part), wordsOf(bytes))), sorted(bytes, n % 4, isLate ? n % 40 : 12), attempt(() => converted(isLate ? [x, y] : [1, 2])));
  say(attempt(() => total(isLate ? [bytes, [x, y], "12", new BigInt64Array(1), new Float64Array([x === 5n ? 0 : x])][n % 5] : bytes)));

  say(attempt(() => pairs(!isLate ? [[1, "a"], [n, "b"]] : [[[1], [2, 3, 4]], ["ab", "c"], new Map([[1, x]]), [x], [new Set([1, 2])]][n % 5])));
  say(attempt(() => options(!isLate ? { width: n } : [{ name: x }, { deep: y, more: 1 }, null, { get width() { return z; } }][n % 4])));
  say(attempt(() => pick({ a: 1, b: 2, c: x }, isLate ? ["c", "d", 0, "toString"].slice(n % 4) : ["a", "b", "c"])));
  say(tagged([1, 2]), tagged(isLate ? Object.assign([1], { tag: x }) : []));
  say(attempt(() => named(isLate && n % 7 === 0 ? [null, Object.freeze(subject(n)), new Proxy(subject(n), {})][n % 3] : subject(x), y)), attempt(() => new Below().both(x)));

  say(attempt(() => few(isLate ? i => any(n + i) : i => i + n)), untouched(x), escapes(isLate ? n % 4 : n & 1), made(isLate ? [List, Array, Uint8Array][n % 3] : Array));
  const halves = vector(1, 2.5, 3.5), source = !isLate ? halves : [halves, [1, , 3], List.of(1, 2), [x, y], Object.assign([1.5], { constructor: { [Symbol.species]: Uint8Array } })][n % 5];
  const step = !isLate ? v => v * 0.5 : [v => v * 0.5, (v, i) => (i ? y : v), (v, i, all) => (all && (all.length = 1), 0.5)][n % 3];
  say(attempt(() => mapped(source, step)), attempt(() => kept(source, step)), attempt(() => filled(source, step)));
  const like = !isLate ? { length: 3 } : [{ length: 2, 1: x }, { length: x === 5n || x > 9 ? 1 : x }, Object.create([7, 8], { length: { value: 2 } }), { get length() { return 1; } }][n % 4];
  say(attempt(() => filled(like, (v, i) => (v === undefined ? i * 0.5 : v))), attempt(() => typedFrom(like, (v, i) => ((like[1] = 4), v === undefined ? i : v))));
  say(attempt(() => cut(x, y)), cut(-n * 3, 4), cut(n * 1e8, 3), cut(n, isLate ? -n % 4 : 3), cut(-2147483648, isLate ? -1 : 1));
  say(attempt(() => congruent(x, 3877, 29573, 139968)), congruent(n, isLate ? 1103515245 : 16807, 12345, 2147483647), congruent(n, isLate ? -7 : 7, 1, isLate ? n % 3 - 1 : 10));
  say(attempt(() => many(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, new Uint32Array([-n])[0], x)));
  say(anew(n, isLate), use(finish(staged(n))), use(isLate ? staged(n) : finish(staged(n))));
  if (n === 100) for (const i of [0, 2]) Object.defineProperty(Array.prototype, i, { get: () => 66, set(v) { shared = 3; }, configurable: true });
}

const rounds = process.env.DOUGH_PROFILE === undefined ? 120 : 0;
for (let n = 0; n < rounds; n++) round(n);
delete Array.prototype[0];
delete Array.prototype[2];
console.log(out.join("\n"));
