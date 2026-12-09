// Stores that only have to tell the collector for long, and then meet all else.
function put(a, i, v) { a[i] = v; return a.length; }
function swap(a, i, j) { const t = a[i]; a[i] = a[j]; a[j] = t; }
function keyed(a, k, v) { for (let n = 0; n < 3; n++) a[k] = v; }
const tried = f => { try { return f(); } catch (e) { return String(e); } };
let out = [], old = Array.from({ length: 3000 }, (_, i) => ({ i }));
for (let r = 0; r < 60; r++) { for (let i = 0; i < 3000; i++) { put(old, i, { i, r }); swap(old, i, (i * 7) % 3000); keyed(old, i, { r }); } }
const kinds = () => [[1, 2, 3], [, 1], Object.freeze([1, 2]), new Uint8Array(2), [1.5, 2.5], (a => (a.shift(), a.shift(), a))(Array.from({ length: 300 }, (_, i) => i)), new Array(5), { length: 0 }, Object.preventExtensions([1]), Object.defineProperty([1, 2], "length", { writable: false })];
for (let r = 0; r < 300; r++) for (const i of [0, 1, 2, 3, 299, 1000, -1, 1.5, "x"]) kinds().forEach((a, k) => { const n = [tried(() => put(a, i, r)), tried(() => swap(a, 0, 1)), tried(() => keyed(a, i, "k"))]; if (r % 100 === 0) out.push(k + ":" + n + ":" + a[0] + ":" + a[1] + ":" + a[i] + ":" + Object.keys(a).length); });
Object.defineProperty(Array.prototype, "1", { set(v) { out.push("set " + v); }, get() { return "p"; }, configurable: true });
for (let r = 0; r < 3; r++) { const a = [0, , 2]; put(a, 1, r); keyed(a, 1, r); swap(a, 0, 1); out[out.length] = a.hasOwnProperty(1) + "" + a[0]; }
console.log(out.join("\n"));
