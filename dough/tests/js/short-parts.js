// Parts of texts that are made in place, and groups of matches that are read once, often or not at all.
const long = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ\xe9\xff".repeat(3);
let piece = "";
for (let i = 0; i < 40; i++) piece += i;
const texts = ["", "a", "ab", "0123456789abcdef", "0123456789abcdefg", long, long.slice(70, 170), long.slice(100), "€uro and more text", piece, piece + long];
const places = [0, 1, 2, 3, 15, 16, 17, 18, 63, 64, 65, 35, 42, 43, 44, 99, 100, 101, 180, 191, 192, 193, 200, 384, 385, 386, 388, -1, -2, -16, -17, -500, 2147483647, -2147483648];
const ways = { slice: (s, a, b) => s.slice(a, b), substring: (s, a, b) => s.substring(a, b), from: (s, a) => s.slice(a), rest: (s, a) => s.substring(a), inner: s => s.slice(1, -1) };
const mix = (h, s) => { for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h * 31 + s.length) | 0; };
const wide = long + "\u2013" + long + "\u0100\ud83d\ude00";
texts.push(wide, wide.slice(150, 300), wide.slice(185));
for (const [name, f, usual] of Object.entries(ways).flatMap(([n, f]) => [[n, f, long], [n + " of wide", (0, eval)("(" + f + ")"), wide]])) {
  for (let i = 0; i < 3000; i++) f(usual, i & 7, 9 + (i & 3));
  let h = 0;
  for (const s of texts) for (const a of places) for (const b of places) h = mix(h, f(s, a, b));
  console.log(name, h);
}
const keys = { ab: 1, 12: 2, a: 3, "": 4 }, map = new Map([["ab", 5], ["12", 6]]), by = (a, b) => (keys["xab12".slice(a, b)] ?? 0) + (map.get("xab12".slice(a, b)) ?? 0);
let found = 0;
for (let i = 0; i < 4000; i++) found += by(i % 5, i % 7);
console.log(found);

const subjects = ["k=v;", "key=value;", "=;", "a_rather_long_key_indeed=and a long value with it;", "k=€;", "none", long.slice(80) + "x=y;", piece + "p=q;"];
const reads = {
  none: m => m.index, first: m => m[1], both: m => m[1] + "|" + m[2], all: m => { let s = ""; for (let i = 0; i < m.length; i++) s += m[i] + ","; return s; },
  often: m => m[1] + m[1] + m[1] + m[2] + m[2] + m[2] + m[0] + m[0] + m[0] + m[3], beyond: m => m[3] + "" + m[4] + m[400], same: m => m[1] === m[1],
  changed: m => { const a = m[1]; m[1] = "new"; return a + m[1] + m[2] + m.length; }, cut: m => { const a = m[2]; m.length = 1; return a + m[1] + m[0]; },
  later: m => { /z/.exec("z"); /(q)(r)/.exec("qr"); return m[2] + m[1]; }, pushed: m => { m.push(1); return m[4] + m[1]; },
};
for (const [name, read] of Object.entries(reads)) {
  const re = new RegExp("([a-z_]*)=([^;]*);(x)?");
  let h = 0;
  for (let i = 0; i < 3000; i++) h = mix(h, String(read(re.exec(subjects[i & 1]))));
  for (let i = 0; i < 3000; i++) { const m = re.exec(subjects[i % subjects.length]); if (m) h = mix(h, String(read(m))); }
  console.log(name, h);
}
const many = /(a)/, kept = many.exec("a");
let n = 0;
for (let i = 0; i < 3000; i++) n += kept[i & 1].length;
Array.prototype[5] = "inherited";
console.log(n, reads.beyond(many.exec("a")), many.exec("a")[5]);
const units = [0, 65, 255, 256, 0xd83d, 0xde00, 65536 + 66, -1, 1.5, NaN, "67", null], two = (a, b) => String.fromCharCode(a, b), three = (a, b, c) => String.fromCharCode(a, b, c);
let made = 0;
for (let i = 0; i < 3000; i++) made = mix(mix(made, two(65 + (i & 7), 66)), three(i & 127, 48, 49));
for (const a of units) for (const b of units) made = mix(mix(made, two(a, b)), three(b, a, b));
console.log(made);
const lines = "a\n" + "b".repeat(15) + "\n" + "c".repeat(16) + "\n" + "d".repeat(47) + "\n" + "e".repeat(100) + "\n" + "f".repeat(1100) + "\n" + "g".repeat(70);
let at = 0;
for (const s of [lines, lines.slice(1, 1200), lines.slice(0, 1183), lines.slice(100, 170)]) for (let i = -1; i <= s.length + 1; i++) at = (at * 31 + s.indexOf("\n", i)) | 0;
console.log(at);
const m = new WeakMap();
const ks = [{}, {}, {}], ms = [new WeakMap(), new WeakMap()], Ms = [new Map(), new Map()], ss = [new WeakSet(), new WeakSet()];
const cases = {
  a: k => m.set(k, k), b: k => { if (m.has(k)) m.set(k, k); else m.set(k, 1); return m.get(k); }, c: w => w.set(w, w), d: w => w.has(w) && w.get(w), e: w => w.get(w), f: w => w.set(w, 1), g: (w, k) => w.set(k, w),
  h: w => { if (!w.has(w)) w.set(w, w); return w.get(w) === w; }, i: (w, k, x) => x.has(x), j: (w, k, x, y) => (y.set(y, y), y.get(y), y.has(y)), k: (w, k, x, y) => y.set(k, k).get(k),
};
for (const [n, f] of Object.entries(cases)) { let r; for (let i = 0; i < 3000; i++) r = n < "c" ? f(ks[i % 3]) : f(ms[i & 1], ks[i % 3], ss[i & 1], Ms[i & 1]); console.log(n, typeof r); }
const t = ["abcdef", "xyz"], u = { sl: (s, i) => s.slice(i, i), su: (s, i) => s.substring(i, i), sb: (s, i) => s.substr(i, i), io: s => s.indexOf(s), c: s => s + s + s, fc: (s, i) => String.fromCharCode(i, i), fc3: (s, i) => String.fromCharCode(i, i, i), sw: s => s.startsWith(s), g: (s, i) => /(a)(b)?/.exec("ab")[i] };
for (const [n, f] of Object.entries(u)) { let r; for (let i = 0; i < 3000; i++) r = f(t[i & 1], i & 1); console.log(n, JSON.stringify(r)); }
