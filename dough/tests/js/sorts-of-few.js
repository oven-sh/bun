// Sorts of few values, where the order has a say
const out = [], R = +process.argv[2] || 40, withOrder = process.argv[3] === "order"; let x = 3; const next = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) >> 8;
const makers = { int: r => r % 9, real: r => (r % 9) / 2, text: r => "t" + (r % 9), rec: (r, k) => ({ w: r % 4, k }), mixed: r => [1, "2", 3.5, null, true, "x", -0, NaN, 7n][r % 8] };
const show = l => Array.from({ length: l.length }, (_, i) => (i in l ? (typeof l[i] === "object" && l[i] ? l[i].w + "/" + l[i].k : Object.is(l[i], -0) ? "-0" : String(l[i])) : "_")).join();
const key = v => (typeof v === "object" && v ? v.w : typeof v === "string" ? v.charCodeAt(v.length - 1) : Number(v) || 0);
const orders = { diff: "key(a) - key(b)", back: "key(b) - key(a)", tern: "key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0", real: "(key(a) - key(b)) / 3", none: "0", nan: "NaN", text: "String(key(a) - key(b))", box: "({ valueOf: () => key(a) - key(b) })", undef: "undefined" };
const deeds = { none: "", push: "l.push(0)", pop: "l.pop()", cut: "l.length = 0", write: "l[0] = 99", freeze: "Object.freeze(l)", fail: "fail()", inner: "[3, 1, 2].slice(a === b).sort((p, q) => p - q)", same: "when.at = -1, l.sort((p, q) => key(q) - key(p))",
  hole: "delete l[1]", far: "l[5000] = 1, l.length = 3", getter: "Object.defineProperty(l, 0, { get: () => 5, set(v) { log.push('set'); }, configurable: true })", fixed: "Object.defineProperty(l, 'length', { writable: false })", look: "log.push(show(l))" };
const fail = () => { throw new RangeError("no"); };
for (const [mn, make] of Object.entries(makers)) for (const [on, order] of Object.entries(orders)) { let said = "";
  for (const [dn, deed] of Object.entries(deeds)) { if (dn !== "none" && on !== "diff" && on !== "tern") continue; const log = [], when = { at: -1 };
    const f = new Function("key", "log", "when", "fail", "show", "withOrder", `return l => l.sort((a, b) => { if (when.at >= 0) { if (withOrder) log.push(key(a) + ":" + key(b)); if (when.at-- === 1) { ${deed}; when.at = 1e9; } } return ${order}; }) // ${mn} ${dn}`)(key, log, when, fail, show, withOrder);
    const list = n => Array.from({ length: n }, (_, k) => make(next(), k)); for (let r = 0; r < R; r++) f(list(r % 7));
    const odd = [[3, undefined, 1], [3, , 1], [undefined], [,], [], Object.freeze([2, 1]), Object.assign([2, 1], { more: 1 }), new (class extends Array {})(3, 2, 1), [2.5, 1.5, 0.5]];
    for (const l of [...[0, 1, 2, 3, 4, 5, 6, 7, 3, 8, 9, 5, 17, 2].map(list), ...odd]) { when.at = 1; try { said += f(l) === l; } catch (e) { said += e.name + e.message; } when.at = -1; said += show(l) + ";"; } said += log.join(); }
  let h = 0; for (let i = 0; i < said.length; i++) h = (h * 31 + said.charCodeAt(i)) | 0; out.push(mn + " " + on + " " + (process.argv[4] === mn + on ? said : h)); }
const where = e => e.stack.split("\n").slice(1, 4).map(l => l.trim().split(" ")[1].replace(/.*\//, "").replace(/:.*/, "")).join(), thrower = l => { l.sort(function by(a, b) { if (a === "x" || b === "x") throw new Error("x"); return a - b; }); return 1; };
for (let r = 0; r < R * 5; r++) thrower([r & 3, 2, r & 7, 1].slice()); try { thrower([1, "x", 2, 3].slice()); } catch (e) { out.push(where(e)); }
const up = (a, b) => a - b, both = (l, m) => l.sort(up)[0] + m.sort(up)[0]; let s = 0; for (let r = 0; r < R * 5; r++) s += both([r & 7, 3, 5].slice(), [9, r & 15].slice()); out.push(s);
const around = (l, n) => { let t = 0; for (let r = 0; r < n; r++) { for (let k = 0; k < l.length; k++) t = (t * 3 + l[k].w) | 0; l[r % l.length].w = (r * 7) & 15; l.sort((a, b) => a.w - b.w || a.k - b.k); t += l[0].w; for (let k = 0; k < l.length; k++) t = (t * 5 + l[k].k) | 0; l.push(l.shift()); } return t; };
for (const n of [1, 2, 5, 7, 12, 40, 70]) out.push(around(Array.from({ length: n }, (_, k) => ({ w: k, k })), R * 3));
const kept = [], lit = r => [3, 1, 2, 9].sort((a, b) => (a < b ? r : -r)); for (let r = 0; r < R * 5; r++) kept[r & 63] = lit(r & 1 ? 1 : -1); for (const l of kept) l.push(l.length); out.push(kept.join(""));
const plain = l => l.sort(), less = (a, b) => (a < b ? 1 : 0) + (a > b ? 2 : 0) + (a <= b ? 4 : 0) + (b >= a ? 8 : 0), words = ["", "a", "ab", "abc", "abcd", "abce", "abcdefgh", "abcdefghi", "abcdefgi", "\0", "a\0", "\xff", "\u0100", "a\u0100", "\ud800", "\uffff", "Z", "10", "9", "x".repeat(30) + "a", "x".repeat(30) + "b"];
let q = ""; for (let r = 0; r < R; r++) { q = ""; for (const a of words) q += less(a, words[r % words.length]); } for (const a of words) for (const b of words) q += less(a, b) + "" + less(a + "x".repeat(20), b + "x".repeat(20)); for (const [a, b] of [[1, "2"], ["a", 1], [2n, "3"], [null, "0"], [{}, "["], [new Date(1), new Date(2)], [undefined, ""], [1.5, 2]]) q += less(a, b); out.push(q);
const ints = [0, -0, 1, 10, 100, 9, 99, 2, 21, 2147483647, -2147483648, -1, -10, -2, 1000000000, 999999999, -999999999, 5, 50, 500, 2147483648, 1.5, 1e21];
for (const n of [2, 5, 16, 17, 20, 21, 23]) out.push(show(plain(ints.slice(0, n).reverse())), JSON.stringify(plain(words.slice(0, n).reverse())), show(ints.slice(0, n).toSorted()), show(plain([undefined, ...ints.slice(0, n), , "5"])));
Array.prototype[1] = 50; out.push(both([3, , 1], [2, 1])); delete Array.prototype[1];
console.log(out.join("\n"));
