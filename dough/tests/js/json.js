// Prints the same in every engine.
let seed = 1;
function rnd(n) { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; }
function hash(v) { const s = String(v); let h = s.length; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; }
const keys = ["a", "b", "id", "name", "0", "10", "__proto__", "toJSON", "", "a\"b", "a\\b", "é", "中", "length", "constructor", "aa", "ab", "a long key with spaces", "\n", "4294967294", "-1"];
const texts = ["", "x", "hello world", " ", "\ud800", "😀", "tab\there", "quote\"back\\slash", "0123456789abcdef0123456789", "\x7f\x80\xff", "\0\x1f"];
const numbers = [0, -0, 1, -1, 1.5, 1e21, 1e-7, 123456789012345, 1234567890123456789, 0.1, 2147483647, -2147483648, 2147483648, NaN, Infinity, 5e-324, 123.456, 0.000001];
class Point { constructor() { this.x = rnd(5); this.y = 2; } get z() { return 1; } }
function value(depth) {
  switch (rnd(depth > 3 ? 6 : 14)) {
    case 0: return texts[rnd(texts.length)];
    case 1: return numbers[rnd(numbers.length)];
    case 2: return rnd(100000) / [1, 10, 1000, 7][rnd(4)];
    case 3: return [true, false, null][rnd(3)];
    case 4: return [undefined, Symbol(), () => 1, new Number(3), new String("s"), new Boolean(false), new Date(rnd(1e6) * 1e6), Object(Symbol())][rnd(8)];
    case 5: return rnd(10);
    case 6: case 7: case 8: return Array.from({ length: rnd(5) }, () => value(depth + 1));
    case 9: return new Point();
    case 10: { const o = { a: { toJSON() { delete o.b; o.d = 4; o.c = 9; return 1; } }, b: 2, c: 3 }; return o; }
    case 11: return Array.from({ length: rnd(4) }, () => ({ id: rnd(9), name: texts[rnd(4)], a: value(depth + 2) }));
    default: { const o = rnd(9) === 0 ? Object.create(null) : {}; for (let i = rnd(rnd(30) === 0 ? 200 : 5); i > 0; i--) Object.defineProperty(o, keys[rnd(keys.length)] + (rnd(6) === 0 ? rnd(300) : ""), { value: value(depth + 1), enumerable: rnd(9) > 0, configurable: true, writable: true }); return o; }
  }
}
const junk = ['"', "\\", ",", ":", "{", "}", "[", "]", " ", "0", "-", ".", "e", "E", "+", "u", "\t", " ", "true", "nul", "\\u00", "\\u12aF", "\0", "1"];
let sum = 0;
function note(f) { let r; try { r = f(); } catch (e) { r = e.name; } sum = (Math.imul(sum, 33) + hash(r)) | 0; }
for (let round = 0; round < 40; round++) {
  for (let i = 0; i < 500; i++) {
    const text = JSON.stringify(value(0), null, [undefined, 2, "\t", "中"][rnd(7)]) ?? "null";
    note(() => text);
    note(() => JSON.stringify(JSON.parse(text)));
    note(() => JSON.stringify(JSON.parse(text, (k, v, c) => (typeof v === "number" ? c.source : rnd(9) === 0 ? undefined : v))));
    note(() => JSON.stringify(value(1), (k, v) => (typeof v === "number" ? v + 1 : v)));
    note(() => JSON.stringify(value(1), ["a", "id", 0, "name"], 1));
    const at = rnd(text.length + 1);
    note(() => JSON.stringify(JSON.parse(text.slice(0, at) + junk[rnd(junk.length)] + text.slice(at + rnd(2)))));
    note(() => JSON.stringify(JSON.parse(text.slice(0, at))));
    if (i === 250) Object.prototype.toJSON = round % 8 === 3 ? function () { return "x"; } : undefined;
    if (i === 260) delete Object.prototype.toJSON;
  }
  console.log(round + " " + sum);
}
for (let round = 0; round < 20; round++) {
  for (let i = 0; i < 300; i++) {
    const all = Array.from({ length: rnd(20) }, () => (rnd(2) ? -1 : 1) * (1 + rnd(1e6) / 999983) * 2 ** [rnd(2046) - 1074, rnd(60) - 30, 1020, -1070][rnd(4)]);
    note(() => Math.sumPrecise(all.concat(all.slice(0, rnd(9)).map(x => -x))));
  }
  console.log(round + " " + sum);
}
