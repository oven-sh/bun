// Prints the same in every engine.
var seed = +(1);
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) / 8388608; }
function pick(a) { return a[Math.floor(rnd() * a.length)]; }
var out = typeof print === "function" ? print : console.log;
var keys = ["a", "b", "c", "id", "type", "name", "value", "x y", "", "0", "7", "12", "4294967294", "__proto__", "toJSON", "length", "é", "中", "q\"q", "n\n", "k".repeat(27), "k".repeat(28), "k".repeat(29), "l".repeat(57), "l".repeat(58), "l".repeat(59), "l".repeat(61), "m".repeat(70), "children", "data", "url"];
var texts = ["", "a", "7", "ab", "click", "12345678", "123456789", "https://example.org/a/b/c.js", "x".repeat(15), "x".repeat(16), "x".repeat(31), "x".repeat(32), "x".repeat(33), "y".repeat(63), "y".repeat(64), "y".repeat(65), "z".repeat(127), "z".repeat(128), "z".repeat(129), "w".repeat(255), "w".repeat(256), "w".repeat(257), "v".repeat(700), "é", "ÿþ", "中", "a中b", "😀", "\ud800", "\udc00x", "\"", "\\", "\n", "\t\r\b\f", "\0", "\x1f", "\x7f", "a\"b\\c\nd", "p".repeat(63) + "\"", "p".repeat(64) + "\n", "p".repeat(100) + "\x01" + "q".repeat(100), "/", " "];
function num() {
  switch (Math.floor(rnd() * 14)) {
    case 0: return Math.floor(rnd() * 10); case 1: return Math.floor(rnd() * 1000); case 2: return Math.floor(rnd() * 1e6); case 3: return Math.floor(rnd() * 3e9);
    case 4: return -Math.floor(rnd() * 1e5); case 5: return rnd() * rnd(); case 6: return (rnd() - 0.5) * Math.pow(10, Math.floor(rnd() * 44) - 22); case 7: return Math.floor(rnd() * 1e5) / 100;
    case 8: return pick([0, -0, NaN, Infinity, -Infinity, 0.5, 0.25, 1e21, 1e-7, 1e-6, 123456789012345680000, 999999, 1000000, 99999999, 100000000, 2147483647, -2147483648, 2147483648, 5e-324, 1.7976931348623157e308, 9007199254740991, 9007199254740992, 0.1, 0.000001234, 1e20]);
    case 9: return Math.floor(rnd() * 1e6) * 1e7 + Math.floor(rnd() * 1e7); case 10: return rnd() * 100; case 11: return Math.pow(2, Math.floor(rnd() * 120) - 60); case 12: return (rnd() * 1e9 + rnd()) * Math.pow(2, Math.floor(rnd() * 200) - 100);
    default: return Math.floor(rnd() * 1e8);
  }
}
function text() { var t = pick(texts); return rnd() < 0.2 ? t + Math.floor(rnd() * 1000) : rnd() < 0.1 ? (t + t + "abc").slice(1, -1) : rnd() < 0.1 ? t + pick(texts) : t; }
var templates = []; for (var i = 0; i < 12; i++) { var t = [], n = Math.floor(rnd() * (i === 3 ? 80 : 9)); for (var j = 0; j < n; j++) t.push(rnd() < 0.7 ? pick(keys.slice(0, 7)) + (j > 5 ? j : "") : pick(keys)); templates.push(t); }
var log = [];
function odd(d) {
  switch (Math.floor(rnd() * 16)) {
    case 0: return undefined; case 1: return function () {}; case 2: return Symbol("s"); case 3: return new Date(Math.floor(rnd() * 2e12)); case 4: return new Number(num()); case 5: return new String(text());
    case 6: return { toJSON: function (k) { log.push("t" + k); return value(d + 1, true); } }; case 7: return new Proxy(value(d + 1, true) || {}, {}); case 8: return [1, , 3];
    case 9: return Object.defineProperty({ a: 1 }, "g", { enumerable: true, get: function () { log.push("g"); return text(); } });
    case 10: return Object.defineProperty({ a: 1, z: 2 }, "h", { value: 3, enumerable: false }); case 11: return Object.create({ inherited: 1 });
    case 12: { var o = { a: 1, b: { toJSON: function () { delete o.c; o.e = 5; return 2; } }, c: 3, d: 4 }; return o; }
    case 13: { var a = [1, { toJSON: function () { a.length = 1; return "cut"; } }, 3, 4]; return a; }
    case 14: return new Map([[1, 2]]); default: return new Uint8Array(3);
  }
}
function value(d, odds) {
  var r = rnd();
  if (odds && r < 0.04) { try { return odd(d); } catch (e) { return null; } }
  if (d > 5 || r < 0.5) { r = rnd(); return r < 0.4 ? text() : r < 0.85 ? num() : pick([true, false, null]); }
  if (r < 0.7) { var n = rnd() < 0.05 ? Math.floor(rnd() * 200) : Math.floor(rnd() * 7), a = []; for (var i = 0; i < n; i++) a.push(value(d + (n > 10 ? 3 : 1), odds)); return a; }
  var o = {}, t = pick(templates), m = rnd() < 0.8 ? t.length : Math.floor(rnd() * t.length);
  for (var j = 0; j < m; j++) Object.defineProperty(o, t[j], { value: value(d + (m > 10 ? 3 : 1), odds), enumerable: true, writable: true, configurable: true });
  return o;
}
function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return s.length + ":" + h; }
function show(v) { if (typeof v === "string") return "'" + v + "'"; if (v === null || typeof v !== "object") return Object.is(v, -0) ? "-0" : String(v); if (Array.isArray(v)) return "[" + v.map(show).join() + "]"; return "{" + Reflect.ownKeys(v).map(function (k) { return k + "=" + show(Object.getOwnPropertyDescriptor(v, k).value); }).join() + "}"; }
function attempt(f) { try { return f(); } catch (e) { return e.name + (e instanceof SyntaxError ? "" : ""); } }
var junk = ["", ",", "]", "}", "[", "{", "\"", ":", " ", "\n", "\t", "0", "-", ".", "e", "E+", "t", "true", "nul", "\\", "\0", "\\u12", "'", "01", "1.", "-0", "1e5", "中", "\x0b", "\xa0"];
for (var round = 0; round < 90; round++) {
  var big = round % 40 === 0, v = value(big ? -2 : 1, false);
  if (big) { v = []; for (var k = 0; k < 150; k++) v.push(value(1, false)); }
  var gap = pick([undefined, undefined, undefined, 2, 4, 1, 10, "\t", "ab", " ", "中"]);
  var s = JSON.stringify(v, null, gap);
  out("s " + hash(s));
  if (typeof gap === "string" && /[a-z中]/.test(gap)) s = JSON.stringify(v);
  for (var again = 0; again < 3; again++) out("p " + hash(show(JSON.parse(s))));
  if (s.length < 40000) for (var m = 0; m < 8; m++) {
    var at = Math.floor(rnd() * (s.length + 1)), cut = Math.floor(rnd() * 3), bad = rnd() < 0.15 ? s.slice(0, at) : s.slice(0, at) + pick(junk) + s.slice(at + cut);
    out("m " + attempt(function () { return hash(show(JSON.parse(bad))); }));
  }
  log = [];
  var w = value(0, true);
  out("o " + attempt(function () { return hash(String(JSON.stringify(w, null, gap))); }) + " " + log.join(""));
}
function deep(n, make) { var v = 1; for (var i = 0; i < n; i++) v = make(v, i); return v; }
[10, 62, 63, 64, 65, 66, 127, 128, 129, 300, 1000].forEach(function (n) {
  [undefined, 1, 2, 10].forEach(function (g) { var s = JSON.stringify(deep(n, function (v, i) { return i % 3 ? { a: v, b: i } : [i, v]; }), null, g); out("d " + hash(s) + " " + hash(JSON.stringify(JSON.parse(s)))); });
  var c = { x: 1 }, top = deep(n, function (v, i) { return i ? { n: v } : c; }), calls = 0; c.back = top; out("c " + attempt(function () { return JSON.stringify(top); }));
  var e = { get y() { calls++; return 1; } }, t2 = deep(n, function (v, i) { return i ? [v] : { e: e, z: null }; }), inner = t2; while (Array.isArray(inner)) inner = inner[0]; inner.z = t2; out("c " + attempt(function () { return JSON.stringify(t2); }) + calls);
});
Object.prototype.toJSON = function () { return "all"; }; out(JSON.stringify([{ a: 1 }])); delete Object.prototype.toJSON; out(JSON.stringify([{ a: 1 }]));
Array.prototype.toJSON = function () { return "arr"; }; out(JSON.stringify({ a: [1] })); delete Array.prototype.toJSON; out(JSON.stringify({ a: [1] }));
out(JSON.stringify([{ a: { toJSON: function () { Object.prototype.toJSON = function () { return 7; }; return 1; } }, b: {} }, {}])); delete Object.prototype.toJSON;
Array.prototype[1] = "proto"; out(JSON.stringify([0, , 2])); delete Array.prototype[1];
for (var x = 0; x < 6000; x++) { var d = num(); if (String(d) !== (isFinite(d) ? JSON.stringify([d]).slice(1, -1) : String(d)) && !Object.is(d, -0)) out("differs " + d); log.push(String(d)); if (isFinite(d) && JSON.parse("[" + d + "]")[0] !== d) out("reads wrong " + d); }
out(hash(log.join()));
var bits = ["a", "ab", "abc", "12345678", "x".repeat(14), "y".repeat(30), "z".repeat(61), "w".repeat(250), "\\n", "\\\"", "\\\\", "\\/", "\\b", "\\f", "\\r", "\\t", "\\u0041", "\\u00e9", "\\u00E9", "\\u4e2d", "\\ud83d\\ude00", "\\u0000", "é", "\x7f", "\xff"];
var wrong = ["\0", "\n", "\x1f", "\\x", "\\u12", "\\u12g4", "\\", "\\U0041", "\"", "中", "Ā", "😀"];
function raw() { var s = ""; for (var n = rnd() < 0.03 ? 300 : Math.floor(rnd() * 4); n > 0; n--) s += pick(bits); return s; }
for (var round = 0; round < 200; round++) {
  var pool = []; for (var i = 0; i < 6; i++) pool.push(raw());
  var parts = [], count = Math.floor(rnd() * 60), broken = rnd() < 0.5 ? Math.floor(rnd() * count) : -1, k1 = pick(["a", "id", "name", "a longer key"]), sp = pick(["", "", " "]);
  for (var i = 0; i < count; i++) {
    var one = pick(pool), two = rnd() < 0.3 ? raw() : pick(pool);
    if (i === broken) { var at = rnd() < 0.5 ? one.length : Math.floor(rnd() * one.length); one = one.slice(0, at) + pick(wrong) + one.slice(at); }
    parts.push(rnd() < 0.7 ? '{"' + k1 + '":' + sp + '"' + one + '",' + sp + '"l":["' + two + '","' + pick(pool) + '"],"n":' + i + "}" : '"' + one + '"');
  }
  var all = "[" + parts.join("," + sp) + "]";
  out("r " + attempt(function () { var v = JSON.parse(all); return hash(show(v)) + " " + hash(JSON.stringify(v)); }));
}
