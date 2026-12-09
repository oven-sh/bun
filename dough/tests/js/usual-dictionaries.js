// objects that are watched, or dictionaries for another reason, and are listed
const out = []; const show = v => JSON.stringify(v, (k, x) => x === undefined ? "U" : typeof x === "symbol" ? x.toString() : typeof x === "function" ? "F" : typeof x === "number" && !isFinite(x) ? String(x) : Object.is(x, -0) ? "-0" : x);
const N = 3000; function run(name, f) { let r, last, changes = []; for (let i = 0; i < N; i++) { try { r = show(f(i)); } catch (e) { r = e.name + ": " + e.message; } if (r !== last) changes.length < 12 && changes.push(i + "=" + r); last = r; } out.push(name + " " + changes.join(" ; ")); }
const mk = () => ({ a: 1, b: "x", c: [1], d: { e: null } });
{ const o = mk(); run("spread watched", i => { const t = o.d.e; if (i === 1000) o.z = 1; if (i === 1500) delete o.b; if (i === 2000) o.a = 9; if (i === 2500) o.b = 3; return { ...o, t }; }); }
{ const o = mk(); run("keys watched", i => { const t = o.d; if (i === 1000) o.z = 1; if (i === 1500) delete o.a; if (i === 2000) Object.defineProperty(o, "c", { enumerable: false }); if (i === 2500) o[3] = 1; return Object.keys(o); }); }
{ const o = mk(); run("keys length watched", i => { const t = o.d; if (i % 700 === 699) o["k" + i] = 1; return Object.keys(o).length; }); }
{ const o = mk(); run("adds in the loop", i => { const t = o.d; let n = 0; for (let k = 0; k < 3; k++) { n += Object.keys(o).length; if (i === 2000 && k === 1) o.late = 1; } return n; }); }
{ const o = mk(); run("spread adds in the loop", i => { const t = o.d; let r; for (let k = 0; k < 3; k++) { r = { ...o }; if (i === 2000 && k === 1) o["la" + "te" + k] = 1; } return r; }); }
{ const o = mk(); run("for in watched", i => { const t = o.d, r = []; for (const k in o) { r.push(k, o[k]); if (i === 1000 && k === "a") o.z = 5; if (i === 1500 && k === "a") delete o.c; if (i === 2000 && k === "a") { delete o.d; o.d = {}; } } return r; }); }
{ const o = mk(); run("for in proto", i => { const t = o.d, r = []; if (i === 1000) Object.setPrototypeOf(o, { up: 1 }); if (i === 2000) Object.getPrototypeOf(o).more = 2; for (const k in o) r.push(k); return r; }); }
{ const o = mk(); run("entries values", i => { const t = o.d; if (i === 1000) Object.defineProperty(o, "a", { get() { return 7; } }); if (i === 2000) o[Symbol.for("s")] = 1; return [Object.entries(o), Object.values(o), Reflect.ownKeys(o), Object.getOwnPropertyNames(o), Object.getOwnPropertySymbols(o)]; }); }
{ const o = mk(); run("assign from", i => { const t = o.d; if (i === 1000) o.q = 1; if (i === 2000) o[Symbol.for("s")] = 2; const r = Object.assign({ first: 1 }, o); return [r, r[Symbol.for("s")]]; }); }
{ const o = mk(); run("assign setter adds", i => { const t = o.d; const to = i === 2000 ? { set a(v) { o.n = 1; delete o.c; } } : {}; return Object.assign(to, o); }); }
{ const o = mk(); run("rest", i => { const t = o.d; if (i === 1000) o.z = 1; if (i === 2000) delete o.b; const { a, ...rest } = o; return rest; }); }
{ const o = mk(); run("freeze", i => { const t = o.d; Object.keys(o); if (i === 1000) Object.preventExtensions(o); if (i === 1500) Object.seal(o); if (i === 2000) Object.freeze(o); o.a = i >> 9; o.n = 1; return [{ ...o }, Object.isFrozen(o), Object.isSealed(o)]; }); }
{ const o = mk(); let on = false; o.c = { get x() { if (on) o.more = 1; return 1; } }; run("clone", i => { const t = o.d; Object.keys(o); on = i === 2000; return structuredClone(o); }); }
{ const o = Object.create(null); run("bare dictionary", i => { if (i % 500 === 0) o["k" + i] = i; if (i === 1700) delete o.k500; const r = []; for (const k in o) r.push(k, o[k]); return [r, Object.keys(o), { ...o }]; }); }
{ const o = {}; for (let k = 0; k < 300; k++) o["p" + k] = k; run("large", i => { if (i === 1000) o.x = 1; if (i === 2000) delete o.p5; let t = 0; for (const k in o) t += o[k]; return [t, Object.keys(o).length, Object.values(o)[5], Object.keys({ ...o }).length]; }); }
{ const o = { value: 1, writable: true, enumerable: true, more: {} }; run("descriptor", i => { const t = o.more; if (i === 1000) o.configurable = true; if (i === 2000) delete o.writable; return Object.getOwnPropertyDescriptor(Object.defineProperty({}, "k", o), "k"); }); }
{ const o = mk(); run("becomes proto", i => { const t = o.d; if (i === 1000) Object.create(o); if (i === 2000) o.w = 1; return [Object.keys(o), { ...o }]; }); }
{ const o = mk(); run("spread of nothing", i => ({ ...null, ...undefined, ...(i & 1), ...true, a: 1 })); run("rest of number", i => { const { x, ...r } = 5; return r; }); run("spread text", i => ({ ...(i < 2000 ? 1 : "ab") })); }
// lengths
run("lengthen", i => { const a = []; a.length = 3; a[1] = 1; return [a, 0 in a, a.length]; });
run("lengthen far", i => { const a = [1]; a.length = i < 2000 ? 5 : 5000; return [a.length, 4 in a]; });
run("bad length", i => { const a = [1, 2]; a.length = i < 2000 ? 1 : -1; return a; });
run("frozen length", i => { "use strict"; const a = [1, 2]; if (i > 2000) Object.freeze(a); a.length = 4; return a.length; });
run("fixed length", i => { "use strict"; const a = [1, 2]; if (i > 2000) Object.defineProperty(a, "length", { writable: false }); a.length = 4; return a.length; });
run("closed length", i => { const a = [1, 2]; if (i > 2000) Object.preventExtensions(a); a.length = 4; a[3] = 1; return [a.length, a]; });
run("unshift", i => { const a = i < 2000 ? [] : [, 1]; const n = a.unshift(1); a.unshift(x => x); return [n, a, 2 in a]; });
run("unshift frozen", i => { const a = i < 2000 ? [1] : Object.freeze([1]); return [a.unshift(0), a]; });
run("unshift long", i => { const a = i < 2000 ? [1] : new Array(300).fill(1); return [a.unshift(0), a[0], a[1], a.length]; });
run("unshift reads", i => { const a = [1, 2]; const f = a[0]; a.unshift(9); return [f, a[0], a[1], a.length]; });
run("sort twice", i => { const a = [3, 1, 2].sort((x, y) => x - y), b = [9, 8].sort((x, y) => x - y); return [a, b]; });
run("sort nested", i => [3, 1, 2].sort((x, y) => [y, x].sort((p, q) => p - q)[0] === x ? -1 : 1));
run("sort throws", i => { const a = [3, 1, 2]; try { a.sort((x, y) => { if (i % 1000 === 999) throw 1; return x - y; }); } catch { return ["t", [5, 4].sort((x, y) => x - y)]; } return a; });
run("sort changes", i => { const a = [3, 1, 2]; a.sort((x, y) => { if (i === 2000) a.length = 1; if (i === 2500) a.push(0); return x - y; }); return a.slice(0, 3); });
run("toSorted kept", i => { const a = [3, 1, 2].toSorted((x, y) => x - y); [7, 6].sort((x, y) => x - y); return a; });
const any = [1, 1.5, NaN, Infinity, "1", null, undefined, {}, 2 ** 53, 2 ** 53 - 1, -0, 1n, true, Symbol.iterator, 1e308];
run("about numbers", i => any.map(v => [Number.isInteger(v), Number.isSafeInteger(v), Number.isFinite(v), Number.isNaN(v)].map(Number).join("")).join());
run("about nothing", i => [Number.isInteger(), Number.isNaN(), Number.isFinite(), Number.isSafeInteger()]);
run("same value", i => any.map(v => any.map(w => +Object.is(v, w)).join("")).join() + Object.is(1n, BigInt(1)) + Object.is("ab", "a" + String.fromCharCode(98)) + Object.is(0, -0) + Object.is(i / 1, i + 0.5 - 0.5));
const texts = ["abc", "123", "", "a1", "é1", "\u{1f600}a", "12345678901234567890", "ab\ncd", "x".repeat(70) + "/y", "a/b/c", "/"];
run("anchored", i => texts.map(t => [/^\d+$/.test(t), /^[a-z]+$/i.test(t), /^(?:a|1)/.test(t), /^$/.test(t), /^cd/m.test(t), /^a|1$/.test(t), /^(a)(.)/.test(t) && RegExp.$2 + RegExp.lastMatch + RegExp.rightContext].join()).join("|"));
{ const y = /a/y, g = /a/g; run("sticky global", i => { const r = [y.test("aab"), y.lastIndex, g.test("baa"), g.lastIndex]; if (i % 3 === 2) y.lastIndex = g.lastIndex = 0; return i % 3 === 0 ? r : 0; }); }
run("backtracks", i => /^(a+)+b/.test("a".repeat(12) + (i < 2000 ? "b" : "c")));
run("last place", i => texts.map(t => [t.lastIndexOf("/"), t.lastIndexOf("a"), t.lastIndexOf("é"), t.lastIndexOf("\ud83d"), (t + t).lastIndexOf("1"), t.slice(1).lastIndexOf("c"), t.lastIndexOf("a", 0)].join()).join("|"));
run("integer names", i => { const o = {}; o[1] = "a"; o[0] = "b"; o[i & 3] = "c"; return [o, Object.keys(o)]; });
run("integer names setter", i => { if (i === 2000) Object.defineProperty(Object.prototype, 7, { set(v) { out.hit = v; }, configurable: true }); const o = {}; o[7] = 1; const r = [Object.keys(o), out.hit]; if (i === 2100) delete Object.prototype[7]; return r; });
run("integer names closed", i => { const o = i < 2000 ? {} : Object.preventExtensions({}); o[2] = 1; return o; });
run("negative names", i => { const o = {}; o[i < 2000 ? 1 : -1] = 1; return Object.keys(o); });
run("computed", i => { const k = i < 1000 ? "a" : i < 1500 ? 1 : i < 2000 ? "__proto__" : i < 2500 ? Symbol.for("q") : "0"; const o = { z: 1, [k]: 2 }; return [Reflect.ownKeys(o), Object.getPrototypeOf(o) === Object.prototype]; });
run("computed over accessor", i => { const k = i & 1 ? "a" : "b"; const o = { get a() { return 1; }, [k]: 2 }; return i < 4 || i > N - 3 ? Object.getOwnPropertyDescriptors(o) : 0; });
run("from mapper", i => [Array.from({ length: 3 }, (_, k) => k), Array.from([1, 2], v => v * 2), Array.from(new Set([1]), v => v), Array.from("ab", c => c + c), i > 2000 ? Array.from({ length: 1, 0: 5 }, v => v) : 0]);
console.log(out.join("\n"));
