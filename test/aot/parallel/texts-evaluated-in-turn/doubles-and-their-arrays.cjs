const { fullGC } = require("bun:jsc");
globalThis.collect = () => void fullGC();
globalThis.compiledNumber = i => i * 0.25;
globalThis.compiledTake = x => {
  let s = 0;
  for (let k = 0; k < 3; k++) s += x;
  return [s, x === 1, [10, 20, 30][x], x | 0];
};
globalThis.CompiledPoint = class {
  constructor(x) {
    this.x = x;
    this.y = 1;
  }
};
for (let k = 0; k < 4; k++) new CompiledPoint(k);
globalThis.compiledDoubles = [0.5, 1.5, 2.5];
const text =
  'const lines = []; const show = v => Array.isArray(v) ? "[" + v.map(show) + "]" : typeof v === "symbol" ? "sym" : typeof v === "bigint" ? v + "n" : Object.is(v, -0) ? "-0" : typeof v === "object" && v ? "o" : String(v) + (typeof v)[0]; const attempt = f => { try { lines.push(show(f())); } catch (e) { lines.push(e.name); } };\nconst nan2 = new Float64Array(new BigUint64Array([0xfff8000000000001n]).buffer)[0], f64 = new Float64Array([0.5, -0, 3, 1e9]), list = ["l0", "l1", "l2", "l3"], doubles = [0.5, 1.5, -0, 3.5, 4], mixed = [0.5, 1, 2], holes = [0.5, , 2.5, NaN], frozen = Object.freeze([1.5, 2.5]), sub = new (class extends Array {})(); sub.push(1.5, 2.5);\nconst ops = [(a, b, i) => sub[a], (a, b, i) => { let s = a; s += b; s -= 1; s += 0.5; return s; }, (a, b, i) => { const d = [1.5, 2.5]; d[a & 3] = b; return [d[0], d[1], d[2], d.length]; }, (a, b, i) => list[a - b], (a, b, i) => (a + b) | 0, (a, b, i) => { switch (a + b) { case 1: return "one"; case 0: return "zero"; case 2.5: return "two and a half"; default: return "none"; } }, (a, b, i) => { const d = [NaN, 1.5]; return [d[0], d[1]]; }, (a, b, i) => a + b === a - -b, (a, b, i) => typeof (a - b)];\nfor (let i = 0, n = 0; n < 10; n++, i++) { for (const a of [-2147483648, -2147483648, Symbol.iterator, 10n, 5e-324, -0]) for (const b of ["", 1, 1, 1e308]) for (const op of ops) attempt(() => op(a, b, i)); mixed[1] = 0.25; if (lines.length > 30000) break; }\nfor (let i = -3, n = 0; n < 4; n++, i++) { for (const a of [4294967295, 2147483647, false, -Infinity, 5e-324, false]) for (const b of [-0, f64[i & 3], "", 4294967295]) for (const op of ops) attempt(() => op(a, b, i)); if (n === 2) holes[1] = 7; if (lines.length > 30000) break; }\nfor (let i = 0, n = 0; n < 4; n++, i++) { for (const a of [1e308, true, Symbol.iterator, i, Infinity, f64[i & 3], 1, "x", 9007199254740993, 5e-324]) for (const b of [compiledNumber(i), -0.5, 9007199254740993, "3"]) for (const op of ops) attempt(() => op(a, b, i)); if (n === 3) collect(); if (lines.length > 30000) break; }\nfor (let i = 0, n = 0; n < 24; n++, i++) { for (const a of [undefined, NaN, -Infinity, 10n, "", "", compiledNumber(i), 4294967295, -Infinity, 9007199254740991]) for (const b of [i + 0.5, 1e308, nan2, [4]]) for (const op of ops) attempt(() => op(a, b, i)); mixed[1] = 0.25; if (lines.length > 30000) break; }\nfor (let i = 0, n = 0; n < 10; n++, i++) { for (const a of [-Infinity, i * 0.1, -1]) for (const b of [0.5, [4], 0.5, false]) for (const op of ops) attempt(() => op(a, b, i)); doubles.push(i); if (lines.length > 30000) break; }\nfor (let i = 0, n = 0; n < 24; n++, i++) { for (const a of [5e-324, null, f64[i & 3], ({ valueOf() { return 2.5; } }), -0.5, -1, Infinity, compiledNumber(i), i + 0.5, null]) for (const b of [-Infinity, 10n, NaN, 0.5]) for (const op of ops) attempt(() => op(a, b, i)); mixed[1] = 0.25; if (lines.length > 30000) break; }\nlines.length + " " + lines.reduce((h, l) => { for (let k = 0; k < l.length; k++) h = (Math.imul(h, 31) + l.charCodeAt(k)) | 0; return h; }, 0) + "\\n" + lines.slice(0, 2000).join("\\n");';
for (let t = 0; t < 2; t++)
  try {
    console.log((0, eval)("{" + text + "\n}//" + t));
  } catch (e) {
    console.log("THROWN " + e.name + ": " + e.message);
  }
