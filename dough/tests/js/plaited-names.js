{
  const from = [{ a: 1, b: "2" }, { a: 3, b: 4 }, { b: 5 }];
  const all = [
    i => JSON.stringify(Object.fromEntries(Object.entries(from[i > 200 ? i % 3 : i & 1]).map(([k, v]) => [k, v + i]))),
    i => JSON.stringify(Object.fromEntries([["x", i], ["y", [i]], ["x", 2]])) + JSON.stringify(Object.fromEntries([])),
    i => { const o = Object.fromEntries([["__proto__", { p: i }], ["1", 2], ["1.5", 3]]); return JSON.stringify(o) + o.p; },
    i => JSON.stringify(Object.fromEntries([["k" + (i & 1), i], ["one"], ["t", 1, 2]])) + JSON.stringify(Object.fromEntries([i > 220 ? 5 : ["q", 1]])),
    i => JSON.stringify(Object.fromEntries(Object.entries(from[i & 1]).filter(([k, v]) => v > 2))),
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("objects from pairs", h);
}
{
  const sym = Symbol("s"), log = [], some = [Object.defineProperty({ a: 1, [sym]: 2, b: 3 }, "c", { value: 4 }), { z: 1 }], list = [1, 2, 3, 4];
  class Hides { #p = 1; q = 2; }
  const bare = new Proxy(list, {}), told = new Proxy(list, { get: (t, k, r) => (log.push(typeof k + String(k)), Reflect.get(t, k, r)) }), lies = new Proxy(list, { get: (t, k) => (k === "length" ? 2 : 7) });
  const sum = a => { let t = 0; for (let k = 0; k < a.length; k++) t += a[k]; return t; }, sum2 = new Function("return " + sum)(), sum3 = new Function("return " + sum)();
  const all = [
    i => Reflect.ownKeys(some[i > 200 ? i & 1 : 0]).map(String).join() + Object.getOwnPropertyNames(some[0]) + Reflect.ownKeys(new Hides()) + Reflect.ownKeys({ i, 1: 1 }),
    i => { const ks = Reflect.ownKeys(some[0]); ks.push(i); return ks.length + "" + Reflect.ownKeys(some[0]).length; },
    i => sum(bare) + "" + bare[i > 210 ? -1 : 1] + bare[i > 220 ? 9 : 0],
    i => sum2(told) + log.splice(0).join() + told[i > 230 ? -1 : 2] + log.splice(0),
    i => { if (i === 240) delete list[1]; if (i === 250) list[1] = 5; if (i === 260) Object.defineProperty(list, "length", { writable: false }); if (i === 280) Object.freeze(list); return sum(bare); },
    i => { try { return sum3(lies); } catch (e) { return e.name; } },
    i => { try { return lies[i & 3]; } catch (e) { return e.name; } },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("own keys, and lists behind proxies", h);
}
{
  const names = ["a", "b", "c"], more = ["a", "b", "c", "d", "e", "f"], grows = ["x", "y"], turns = ["p", "q"], built = ["k" + names.length, "l"], holey = ["h", "i"];
  const from = [{ a: 1, b: 2, c: 3 }, { a: "4", b: null, c: 6.5 }, { c: 7, a: 8 }], log = [], told = { get a() { log.push(1); return log.length & 1; }, b: 2 };
  const all = [
    i => { const o = {}; for (const k of names) o[k] = from[i > 200 ? i % 3 : i & 1][k]; return JSON.stringify(o); },
    i => { const o = Object.create(null); for (let k = 0; k < more.length; k++) o[more[k]] = k + i; return JSON.stringify(o); },
    i => JSON.stringify(names.reduce((o, k) => ((o[k] = i), o), {})) + names.map(k => from[i & 1][k]).join() + names.every(k => k in from[i % 3]),
    i => { if (i === 210) grows.push("z"); if (i === 240) grows.length = 1; let t = ""; for (const k of grows) t += k; return t + grows.length; },
    i => { if (i === 220) turns[1] = "r"; if (i === 250) turns[0] = 5; const o = {}; for (const k of turns) o[k] = 1; return Object.keys(o).join() + turns[1]; },
    i => { let t = ""; for (const k of names) { if (i === 230 && k === "a") names.push("d"); t += k; } if (names.length > 3) names.pop(); return t; },
    i => { const o = {}; for (const k of built) o[k] = i; return JSON.stringify(o); },
    i => { if (i === 260) delete holey[0]; let t = ""; for (const k of holey) t += k; holey.forEach(k => (t += k)); return t; },
    i => Object.keys(from[i > 200 ? i % 3 : i & 1]).map(k => k + i).join() + Object.keys({ u: 1, v: i }).length,
    i => { const ks = Object.keys(from[i & 1]); let t = ""; for (let k = 0; k < ks.length; k++) t += from[0][ks[k]]; ks.push("n"); return t + ks; },
    i => { let t = ""; for (const [k, v] of Object.entries(from[i > 210 ? i % 3 : i & 1])) t += k + v; return t; },
    i => Object.values(from[i & 1]).join() + Object.values({ u: i, v: 0.5 }).reduce((a, b) => a + b) + JSON.stringify(Object.entries({ w: [i] })),
    i => Object.values(told).join() + Object.entries(told).join() + log.length,
    i => { const o = { a: 1, b: 2 }, vs = Object.values(o), es = Object.entries(o); o.a = i; o.c = 3; es[0][1]++; return vs + "|" + es + "|" + Object.keys(o); },
    i => { const o = { a: 1, b: 2, c: 3, d: 4, e: 5, f: i }, ks = Object.keys(o); ks.reverse(); return ks + Object.keys(o).sort().join(""); },
    i => { const o = Object.defineProperty({ a: 1, b: 2 }, "a", { enumerable: i < 220 }); return Object.values(o) + "" + Object.entries(o) + Object.keys(o); },
    i => { const o = { a: i }; return Object.hasOwn(o, "a") + "" + o.hasOwnProperty("b") + Object.prototype.hasOwnProperty.call(from[i % 3], "b") + o.hasOwnProperty("0"); },
    i => { if (i === 280) names[Symbol.iterator] = function* () { yield "own"; }; let t = ""; for (const k of names) t += k; return t; },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("lists of names", h);
}
{
  const has = Object.prototype.hasOwnProperty, log = [];
  class P { constructor(i) { this.x = i; this.y = "y" + i; } get z() { return 1; } }
  const pair = [{ a: 1, b: "2", c: null }, { a: 3, b: "4", c: {} }], hidden = Object.defineProperty({ a: 1, b: 2, [Symbol.iterator]: 3, c: 4 }, "b", { enumerable: false });
  const extend = (t, o) => { for (const k in o) if (has.call(o, k)) t[k] = o[k]; return t; };
  const same = (a, b) => { for (const k in a) if (a[k] !== b[k]) return k; return ""; };
  const clone = o => { if (typeof o !== "object" || o === null) return o; const r = {}; for (const k in o) r[k] = clone(o[k]); return r; };
  const told = { get a() { log.push("a"); return log.length & 3; }, b: 1 };
  const all = [
    i => { let t = ""; for (const k in pair[i & 1]) t += k; return t; },
    i => JSON.stringify(extend(extend({}, pair[i & 1]), { d: i, a: 0 })),
    i => same(pair[0], pair[i & 1]) + same(new P(i), new P(i & ~1)),
    i => JSON.stringify(clone({ l: { v: i, r: pair[i & 1] }, n: i > 250 ? { other: 1 } : null })),
    i => { let t = ""; for (const k in hidden) t += k + hidden[k]; return t; },
    i => { let t = 0; for (const k in told) t += told[k]; return t + log.length; },
    i => { const o = { a: 1, b: 2, c: 3 }; let t = ""; for (const k in o) { if (i > 200 && k === "a") delete o.b; t += k; } return t; },
    i => { const o = { a: 1, b: 2 }; let t = ""; for (const k in o) { o["n" + k] = i; t += k; } return t + Object.keys(o); },
    i => { const o = { a: 1, b: 2, c: 3 }; let t = ""; for (const k in o) { if (i > 220) Object.defineProperty(o, "c", { enumerable: false }); t += k; } return t; },
    i => { const fs = []; for (const k in pair[0]) fs.push(() => k + i); return fs.map(f => f()).join(); },
    i => { let t = ""; for (const k in pair[0]) { for (const n in pair[1]) { if (n === k) continue; if (i & 1 && n === "c") break; t += k + n; } } return t; },
    i => { let t = ""; for (var k in i > 230 ? [7, 8] : i > 210 ? "xy" : i > 190 ? null : pair[1]) t += k; return t + k; },
    i => { let t = 0; for (const k in {}) t++; for (const k in { a: i }) t += 2; return t; },
    i => { const o = { a: i, b: i + 0.5, c: i > 260 ? "s" : 1 }; let t = 0; for (const k in o) t += o[k]; return t; },
    i => { let t = ""; try { for (const k in pair[0]) { if (k === "b" && i > 100) throw k; t += k; } } catch (e) { t += "!" + e; } return t; },
    i => { const o = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9, j: i }; let t = 0; for (const k in o) t += o[k]; return t; },
    i => { function* names(o) { for (const k in o) yield k + o[k]; } let t = ""; for (const it of names(pair[i & 1])) t += it; return t; },
    i => { let o = pair[0], t = ""; for (const k in o) { t += o[k]; o = pair[i & 1]; } return t; },
    i => { const o = { a: 1, b: 2 }, t = {}; for (t.k in o) t[t.k] = i; return JSON.stringify(t); },
    i => { const o = { 2: i, a: 1, 1: 0 }; let t = ""; for (const k in o) t += k; return t; },
    i => { const o = { a: 1, b: 2 }; let t = ""; for (const k in o) { t += k; if (i === 270) Object.setPrototypeOf(o, { q: 1 }); } for (const k in o) t += k; return t; },
    i => { if (i === 280) P.prototype.late = 1; let t = ""; for (const k in new P(i)) t += k; return t; },
    i => { if (i === 290) Object.prototype.last = 1; let t = ""; for (const k in pair[0]) t += k; for (const k in { u: i }) t += k; return t; },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  delete Object.prototype.last;
  console.log("names of few", h);
}
