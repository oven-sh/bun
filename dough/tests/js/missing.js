// Elements and arguments that are integers, or not there. The second part is left out while the profile is taken.
const isProfiling = process.env.DOUGH_PROFILE !== undefined;
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? JSON.stringify(x) : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const nothing = () => {};

function pack(text) { const bin = []; for (let i = 0; i < text.length * 8; i += 8) bin[i >> 5] |= (text.charCodeAt(i / 8) & 255) << i % 32; return bin; }
function add(x, y) { const low = (x & 0xffff) + (y & 0xffff), high = (x >> 16) + (y >> 16) + (low >> 16); return (high << 16) | (low & 0xffff); }
function step(a, x, t) { return add(add(a, 7), add(x, t)); }
function digest(x, n) { let a = 1732584193; for (let i = 0; i < n; i++) a = step(a, x[i], -680876936); return a; }
function mixed(w, n) { let h = 0; for (let j = 3; j < n; j++) h ^= w[j - 3] ^ (w[j - 1] << 1) ^ ~w[j] ^ (w[j - 2] >>> 3); return h; }
function moved(a, i) { const v = a[i], w = v; return (w | 1) + (v & 6); }
function alsoAdded(a, i) { const v = a[i]; return [v | 0, (v + 1) | 0].join(); }
function alsoShown(a, i) { const v = a[i]; return (v & 3) + " " + v; }
function alsoReturned(a, i, whole) { const v = a[i]; return whole ? v : v ^ 5; }
function alsoCaught(a, i, f) { const v = a[i]; try { return f() | v; } catch { return typeof v; } }
function alsoInLoop(a, i) { const v = a[i]; let t = v | 0; for (let k = 0; k < 2; k++) t += v === undefined ? 10 : 1; return t; }
function between(a, i, f) { const v = a[i]; f(a); return v | 8; }
function tested(a, i) { return a[i] & 4 ? "yes" : "no"; }
function signed(a, i) { return +a[i] | 0; }
function counted(a, i) { return 1 << a[i]; }
function counts(a, i) { return (a[i] = (a[i] | 0) + 1); }
function* paused(a, i) { const v = a[i]; yield 1; yield v | 2; }
function cut(x) { return x & 255; }
function cutAndSeen(x) { return (x & 255) + " " + arguments[0] + " " + arguments.length; }
function cutAndKept(x) { return [x | 0, () => x]; }
function cutOrDefault(x = 9) { return x & 255; }
function cutThree(x, y, z) { return (x & 1) | (y & 2) | (z & 4); }
function cutThenSet(x, f) { const low = x & 15; x = f(); return low + " " + x; }
function cutInLoop(x, n) { while (n-- > 0) x = (x ^ n) + 1; return x; }
const [spied, mapped] = new Function(`
  function spied(x) { return (x | 1) + " " + spied.arguments[0]; }
  function mapped(x) { const low = x & 7, was = arguments[0]; arguments[0] = 3; return [low, was, x | 0].join(); }
  return [spied, mapped];`)();
function things(a, i) { const v = a[i]; return v === undefined ? "none" : v.name; }
function lastOf(a) { let n = 0; while (a[n]) n++; return n; }
function walk(s, f) { let h = 0; for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; if (i === 150) f(s); } return h; }
function unitAt(s, i) { return s.charCodeAt(i); }
function walkBy(s, t) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + unitAt(s, i) - unitAt(t, s.length - i)) | 0; return h; }
function walkOn(s) { let h = 0; for (let i = 0; i < 300; i++) { if (i > 5) h ^= s.charCodeAt(i) << (i & 7); if (i === 200) s = s.slice(3) + s; } return h; }
function large(a, b, rounds) { for (let i = 0; i < rounds; i++) { a = (a + b) | 0; b = (b ^ a) + 1 | 0; } return a + " " + b; }
function literals(x) { return [x / 2 ** 32 | 0, 2 ** 32 - 1 + x, x * (3 - 5), 1 / (0 * (1 - 2)), 1 / (0 * 5), 1 / 0 - x, 0 / 0, 1 << 31, 7 % 4 + x, x + 1 + 2, 1 + 2 + x, 2 ** 0.5, 5 >>> 1, 1 + 2 + "3"].join(); }
function within(t, near, far) { return (t < near ? 1 : 0) + (t > far ? 2 : 0) + (t <= near ? 4 : 0) + (far >= t ? 8 : 0) + (!(t < far) ? 16 : 0) + (near < far ? 32 : 0) + (t < undefined ? 64 : 0) + (null <= t ? 128 : 0); }
function cutNothing(x) { return [x | undefined, null ^ x, ~x, x >>> null, undefined << x].join(); }
const holey = n => { const a = [1, 2, 3, -4, 5]; a[8 + (n & 1)] = 70000; return a; };
const named = () => [{ name: "a" }, , { name: "c" }];
const ways = [moved, alsoAdded, alsoShown, tested, signed, counted, alsoInLoop];

function all(a, i, v) {
  say(ways.map(f => attempt(() => show(f(a, i)))).join(), attempt(() => alsoReturned(a, i, true)), attempt(() => alsoReturned(a, i, false)));
  say(attempt(() => alsoCaught(a, i, () => 16)), alsoCaught(a, i, () => null.x), attempt(() => between(a, i, nothing)), attempt(() => [...paused(a, i)].join()));
  say(attempt(() => cut(v)), attempt(() => cutAndSeen(v)), attempt(() => show(cutAndKept(v)[1]())), attempt(() => cutOrDefault(v)), attempt(() => add(v, 65537)));
  say(attempt(() => cutThree(v, v, v)), attempt(() => cutThree(3, v)), attempt(() => cutThenSet(v, nothing)), attempt(() => show(cutInLoop(v, i & 1))), attempt(() => spied(v)), attempt(() => mapped(v)));
  say(attempt(() => digest(a, a.length + 1)), attempt(() => mixed(a, a.length + 1)));
}

let text = "The quick brown fox jumps over the lazy dog. ";
const at = (t, i) => t[i];
const masked = [(a, i) => a[i & 7], (a, i) => a[i & 7] | 0, (a, i) => at(a, i & 7), (a, i) => ((a[i & 7] |= 4), a[i & 7])];
const table = new Uint8Array(16).fill(3);
for (let i = 0; i < 4; i++) text += text;
for (let n = 0; n < 300; n++) {
  const a = holey(n), before = out.length;
  all(a, n % (a.length + 1), a[n % (a.length + 1)]);
  say(digest(pack(text + n), 200 + (n & 3) - 19), counts(a, n % (a.length + 1)), cut(), cutThree(), things(named(), n & 3), lastOf([1, 2, 3].slice(n & 3)));
  say(walk(text + n, nothing), walk((text + n).slice(7, 400), nothing), walkBy(text + n, n + text), walkOn(n + text), large(2 ** 31 + n, 2 ** 32 - 1 - n, n & 7), literals(n * 2 ** 26));
  say(within(n / 4 - 2, [undefined, 1, null, -0.5][n & 3], [2.5, undefined, 0, null, 7][n % 5]), cutNothing([undefined, n, null, n / 2][n & 3]));
  say(masked.map(f => f(holey(n), n)), masked[2](table, n), at(table, n % 20));
  if (n >= 24) out.length = before;
}

const odd = [1.5, -0, 2 ** 32 + 5, NaN, null, true, "12", "x", 5n, Symbol.iterator, { valueOf: () => (out.push("asked"), 6) }, { valueOf() { throw new RangeError(); } }, undefined];
if (!isProfiling) {
  for (const v of odd) {
    const a = holey(0);
    a[2] = v;
    all(a, 2, v);
    say(attempt(() => counts(a, 2)));
  }
  for (const i of [-1, 9, 10, 1e6, 1.5, "1", "length", 2 ** 31, NaN]) all(holey(0), i, 3);
  all(Object.assign(holey(0), { "-1": 8 }), -1, 3);
  for (const short of [[1, 2, 3], [1, , 3], new Uint8Array([1, 2, 3]), []]) for (const i of [0, 1, 2, 3, 7]) say(masked.map(f => f(short.slice(), i)));
  const far = holey(0);
  far[1e8] = 3;
  for (const i of [0, 6, 1e8, 1e8 + 1]) say(ways.map(f => show(f(far, i))).join(), between(far, i, nothing));
  for (const list of [new Int32Array([1, 2, 3]), new Float64Array([1.5]), "123", { 0: 5, length: 1 }, Object.freeze(holey(0)), null]) for (const i of [0, 6]) say(ways.map(f => attempt(() => show(f(list, i)))).join());
  const got = holey(0);
  Object.defineProperty(got, 6, { get: () => (out.push("got"), 77) });
  all(got, 6, 1);
  const heir = Object.setPrototypeOf(holey(0), Object.create(Array.prototype, { 6: { value: 66 }, 9: { value: 99 } }));
  all(heir, 6, 1);
  all(heir, 9, 1);
  say(things([{ name: "z" }, 5], 1), things(heir, 6), attempt(() => things([null], 0)), lastOf(far), lastOf(heir));
  say(pack("€é" + text).slice(0, 3), pack(text.slice(130)).slice(0, 3), pack((text + "€").slice(3, 400)).slice(0, 3), pack(""), pack("a"));
  const kept = [], uses = [s => kept.push(s + "x"), s => kept.push({ [s]: 1 }), s => kept.push(new Map([[s, 1]])), s => { s += "more"; s += s; kept.push(s.charCodeAt(s.length - 1)); }, s => kept.push(Symbol.for(s), s.slice(140))];
  for (const f of [...uses, () => { for (let i = 0; i < 3e4; i++) kept[i & 7] = [text + i, i]; }]) say(walk(text + "a", f), walk((text + "b").slice(9, 500), f), walk(text.slice(200), f));
  for (const s of [text + "\u20ac", ("\u20ac" + text).slice(1), (text + "\u20ac").slice(0, 300), "flat", "", text.slice(0, 20) + text.slice(5, 30)]) say(walk(s, nothing), walkBy(s, text), walkBy(text + 1, s), walkOn(s));
  for (const v of odd) say(attempt(() => within(1, v, 2)), attempt(() => within(v, undefined, v)), attempt(() => within(0, null, v)), attempt(() => cutNothing(v)));
  for (const v of odd) say(attempt(() => large(v, 1, 2)), attempt(() => large(5, v, 0)), attempt(() => literals(v)));
  say(between(holey(0), 6, a => { a[6] = 1; }), between(holey(0), 6, () => { Array.prototype[6] = 64; }), between(holey(0), 6, nothing));
  all(holey(0), 6, 1);
  Object.defineProperty(Object.prototype, 7, { get: () => 128, set(v) { out.push("set " + v); }, configurable: true });
  all(holey(0), 7, 1);
  say(pack(text).slice(4, 10), things(named(), 7), counts(holey(0), 7));
  delete Array.prototype[6];
  delete Object.prototype[7];
}
console.log(out.join("\n"));
