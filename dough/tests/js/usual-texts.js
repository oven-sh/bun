// sums of texts, prefixes, texts of integers, quick look-ups, the first few, parts of arrays
const out = []; const show = v => JSON.stringify(v, (k, x) => x === undefined ? "U" : typeof x === "symbol" ? x.toString() : typeof x === "function" ? "F" : typeof x === "bigint" ? x + "n" : typeof x === "number" && !isFinite(x) ? String(x) : Object.is(x, -0) ? "-0" : x);
const N = 3000; function run(name, f) { let r, last, changes = []; for (let i = 0; i < N; i++) { try { r = show(f(i)); } catch (e) { r = e.name + ": " + e.message; } if (r !== last) changes.length < 12 && changes.push(i + "=" + r); last = r; } out.push(name + " " + changes.join(" ; ")); }
const fresh = t => t.split("").join(""), T = ["", "a", "é", "\u{1f600}", "abcdefgh", "x".repeat(30), "y".repeat(61), "ü中".repeat(20), "z".repeat(130), "ab".repeat(20) + "cd".repeat(20), ("q".repeat(200) + "r").slice(20)];
const sum = t => { let h = t.length; for (let k = 0; k < t.length; k++) h = (h * 31 + t.charCodeAt(k)) | 0; return h; };
run("three", i => T.map(a => T.map(b => sum(`${a}-${b}`) ^ sum(a + b + a) ^ sum("<" + a + ">")).join()).join());
run("five", i => T.map(a => T.map(b => sum(`${a}-${b}:${a}`)).join()).join());
run("six to twelve", i => T.map(a => T.map(b => [sum(`<${a}-${b}:${a}`), sum(`<${a}-${b}:${a}>`), sum(`${a}1${b}2${a}3${b}4`), sum(`0${a}1${b}2${a}3${b}4`), sum(`0${a}1${b}2${a}3${b}4${a}5${b}`), sum(a + "," + b + "," + a + "," + b + "," + a + "," + b + "," + a)].join()).join()).join());
run("order", i => { const log = [], o = n => ({ toString() { log.push(n); if (i === 2000 && n === 6) throw new Error("six"); return "" + n; } }); try { return [`${o(1)}${o(2)}${o(3)}${o(4)}${o(5)}${o(6)}${o(7)}${o(8)}${o(9)}${o(10)}`, log]; } catch (e) { return log; } });
run("symbol part", i => { const s = i < 2000 ? "s" : Symbol("s"); return `a${s}b${1}c${2}d${3}`; });
run("kinds", i => `${null}|${undefined}|${i & 1 ? 1.5 : 1.5}|${-0}|${1n}|${true}|${[1, 2]}|${{}}`);
function* gen() { return `a${yield 1}b${yield 2}c${yield 3}d${yield 4}e${yield 5}`; } run("yields", i => { const g = gen(); let r = g.next(); while (!r.done) r = g.next(r.value); return r.value; });
run("concat method", i => [T[1].concat(T[2]), T[1].concat(T[2], T[3]), T[1].concat(), T[1].concat(1, null), T[4].concat(i < 2000 ? "a" : 5), "".concat(T[1], T[1], T[1])]);
run("ints", i => [0, 1, 9, 10, 1023, 1024, -1, 2147483647, -2147483648, (i >> 10) * 1000].map(v => "" + (v | 0)).join());
const P = ["", "/", "/u", "/us", "/usr", "/usr/", "/usr/loca", "/usr/local/bin/node", "/usr/local/bin/nodé", "中/usr", "/usr中", ("pad" + "/usr/local/bin/" + "x".repeat(200) + "node").slice(3), "/usr/local/" + "bin/".repeat(10) + "node", "node", "ode"].map((t, k) => k < 11 ? fresh(t) : t);
run("starts", i => P.map(t => [t.startsWith("/u"), t.startsWith("/us"), t.startsWith("/usr"), t.startsWith("/usr/"), t.startsWith("/usr/loc"), t.startsWith("/usr/loca"), t.startsWith("/usr/local/bin/n"), t.startsWith("/usr/local/bin/no"), t.startsWith("中/"), t.startsWith("")].map(Number).join("")).join());
run("ends", i => P.map(t => [t.endsWith("de"), t.endsWith("ode"), t.endsWith("node"), t.endsWith("/node"), t.endsWith("bin/node"), t.endsWith("dé"), t.endsWith("r中"), t.endsWith("us", 3), t.endsWith("cal/bin/node"), t.endsWith("")].map(Number).join("")).join());
run("starts at", i => P.map(t => [0, 1, 4, 5, 15, 16, 100, -1, 2147483647].map(p => +t.startsWith("usr", p) + 2 * t.startsWith("/l", p & 15) + 4 * t.startsWith("node", p >>> 1)).join("")).join());
run("starts other", i => (i < 2000 ? "/usr" : { startsWith: () => "mine" }).startsWith("/u"));
{ const m = new Map(), o = [{}, {}, {}], s = new Set(); for (let k = 0; k < 40; k++) m.set(k, k * 2), s.add(k); m.set(50.5 - 0.5, "fifty"); m.set("a", 1); m.set(o[0], "o"); m.set(NaN, "nan"); m.set(1n, "big"); s.add("a"); s.add(o[1]);
  run("int keys", i => { if (i === 1000) m.delete(3); if (i === 1500) m.set(3, "back"); if (i === 2500) m.set(64, 1); return [m.get(3), m.get(50), m.get(64), m.has(39), m.has(40), s.has(5), s.has(99), m.get(i < 2000 ? 1 : -0), m.get(i < 2000 ? 2 : 2.5)]; });
  run("other keys", i => [m.get("a"), m.get(i < 2000 ? "a" : fresh("aa").slice(1)), m.get(o[0]), m.get(o[1]), s.has(o[1]), s.has(i < 2000 ? o[0] : "a"), m.get(i < 2000 ? 7 : NaN), m.get(i < 2000 ? 7 : 1n), m.get(i < 2000 ? 7 : undefined)]);
  run("cleared", i => { if (i === 2000) m.clear(), s.clear(); return [m.get(1), s.has(1)]; }); }
{ const s = new Set([1, 2, 3]), m = new Map([["a", 1], ["b", 2]]);
  run("first few", i => { if (i === 1000) s.delete(1); if (i === 1500) s.delete(3); if (i === 2000) s.clear(); if (i === 2500) s.add(undefined).add(7); const [a] = s, [b, c] = s, [d, e, f, g] = s; return [a, b, c, d, e, f, g]; });
  run("first of map", i => { if (i === 1000) m.delete("a"); if (i === 2000) m.clear(); const [k] = m.keys(), [v, w] = m.values(), [e] = m, [x] = m.entries(); return [k, v, w, e, x, m.keys().next(), m.values().next().value]; });
  const t = new Set([1, 2]); run("defaults", i => { const [a = 5, b = t.add(9).size, c] = t; t.delete(9); return [a, b, c]; });
  run("targets", i => { const o = { set x(v) { t.add(4); } }; let b, c; [o.x, b, c] = t; t.delete(4); return [b, c]; });
  run("captured", i => { const [a, b] = t; return (() => a + b)(); }); run("hole and rest", i => { const [, a] = t, [b, ...r] = t, [] = t; return [a, b, r]; });
  run("itself", i => { let u = t; [u] = u; return u; }); run("other source", i => { const [a] = i < 2000 ? t : i < 2500 ? [8] : "xy"; return a; });
  class Mine extends Set { *[Symbol.iterator]() { yield "mine"; } } const mine = new Mine([1]); run("subclass", i => { const [a] = i < 2000 ? t : mine; return a; });
  const proto = Object.getPrototypeOf(t.values()), next = proto.next;
  run("patched next", i => { if (i === 2000) proto.next = () => ({ value: "p", done: false }); if (i === 2100) proto.next = next; const [a] = t; return a; });
  run("patched return", i => { let n = 0; if (i === 2000) proto.return = () => (out.closed = 1, {}); if (i === 2100) delete proto.return, out.closed = 0; const [a] = t; return [a, out.closed]; }); }
{ const a = [1, 2, 3, 4, 5], big = Array.from({ length: 40 }, (_, k) => k);
  run("parts", i => [[0, 2], [1, -1], [-2, 9], [3, 1], [9, 12], [-9, 2], [0, -9], [2147483647, 1], [-2147483648, 2147483647]].map(([x, y]) => a.slice(x, y)).concat([a.slice(), a.slice(1), a.slice(-1), big.slice(5, 30).length, big.slice(3)[0]]));
  run("parts holes", i => { const h = i < 2000 ? [1, 2, 3] : [1, , 3], p = h.slice(0, 2); return [p, 1 in p]; }); run("parts own", i => { const p = a.slice(0, 2); p.push(9); p[0] = 7; return [p, a]; });
  run("parts other", i => (i < 1000 ? a : i < 1500 ? "text" : i < 2000 ? new Uint8Array(3) : i < 2500 ? [1.5, 2.5, 3.5] : Object.freeze([1, 2, 3])).slice(1, 2)); run("parts odd", i => a.slice(i < 2000 ? 1 : 1.7, i < 2500 ? 3 : "2"));
  class A extends Array {} run("parts species", i => (i < 2000 ? a : A.of(1, 2)).slice(0, 1).constructor.name); }
{ const o = { a: 1, b: 2 }; run("keys read", i => [Object.keys(o).includes("a"), Object.keys(o).indexOf("b"), Object.keys(o).at(-1), Object.keys(o).includes("z"), Object.keys(o).lastIndexOf("a"), Object.keys(o).includes("a", { valueOf: () => 1 })]);
  run("keys kept", i => { const k = Object.keys(o); const r = k.includes("a"); k.push("x"); return [r, k, Object.keys(o)]; }); run("keys changed", i => [Object.keys(o).reverse(), Object.keys(o).fill(0), Object.keys(o).slice(1), Object.keys(o).pop(), Object.keys(o)]); }
run("extend", i => { const t = i < 2000 ? {} : i < 2500 ? Object.defineProperty({}, "a", { value: 0, writable: false, enumerable: true }) : { set a(v) { this.z = v; } }; for (const s of [{ a: 1, b: 2 }, { b: 3, c: 4 }]) for (const k in s) t[k] = s[k]; return t; });
run("rounds", i => { const f = []; for (let k = 0; k < 3; k++) { f.push(() => k); if (i > 2000) k++; } for (let k = 0, j = 5; k < 2; k++, j--) f.push(() => k + j * 10); return f.map(g => g()); });
run("reduce into", i => ["a", "b", "a"].reduce((r, k) => (r[k] = (r[k] | 0) + 1, r), i < 2000 ? {} : { a: 5 }));
console.log(out.join("\n"));
