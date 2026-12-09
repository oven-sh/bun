// loops, spreads, patterns and Array.from over iterators that are written by hand, or handed on
const N = 3000, log = [];
const say = (name, f) => { let r; try { r = f(); } catch (e) { r = e.name + ": " + e.message; } console.log(name, typeof r === "string" ? r : JSON.stringify(r)); };
const hot = (f, ...a) => { let r; for (let i = 0; i < N; i++) r = f(...a); return r; };
const fresh = (args, body) => new Function(...args, body);
const where = e => e.name + ": " + e.message + " | " + e.stack.split("\n").slice(1, 4).map(l => l.trim().replace(/ \(.*/, "")).join(";");
class It { constructor(a) { this.a = a; this.k = 0; } next() { return this.k < this.a.length ? { done: false, value: this.a[this.k++] } : { done: true, value: undefined }; } [Symbol.iterator]() { return this; } }
class Pass { constructor(a) { this.a = a; } [Symbol.iterator]() { return this.a[Symbol.iterator](); } keys() { return this.a.keys(); } values() { return this.a.values(); } entries() { return this.a.entries(); } get all() { return this.a.values(); } }
class Held { constructor(a) { this.a = a; } [Symbol.iterator]() { const it = this.a.values(); this.n = 1; return it; } }
class Kept { constructor(a) { this.a = a; } [Symbol.iterator]() { return (this.it = this.a.values()); } }
const ways = {
  of: "let s = ''; for (const v of src()) s += v + ','; return s;", brk: "let s = ''; for (const v of src()) { if (s.length > 3) break; s += v + ','; } return s;", spread: "return [...src()].join();", more: "return [0, ...src(), 9].join();",
  from: "return Array.from(src()).join();", map: "return Array.from(src(), (v, i) => v + ':' + i).join();", self: "return Array.from(src(), function (v) { return this.p + v; }, { p: 'p' }).join();", pat: "const [a, b, c] = src(); return [a, b, c].join();",
  long: "const [a, b, c, d, e = 'E'] = src(); return [a, b, c, d, e].join();", rest: "const [a, ...r] = src(); return a + '|' + r.join();", skip: "const [, b] = src(); return '' + b;", args: "return ((...r) => r.join())(...src());",
  ret: "for (const v of src()) return '' + v; return 'none';", thr: "try { for (const v of src()) throw v; } catch (e) { return 'c' + e; } return 'none';", nest: "let s = ''; for (const v of src()) for (const w of src()) s += v + '' + w; return s;",
  pair: "let s = ''; for (const [k, v] of src()) s += k + '=' + v + ';'; return s;", one: "let s = ''; for (const [k] of src()) s += k + ';'; return s;", star: "return [...(function* () { yield* src(); })()].join();", cont: "let s = ''; for (const v of src()) { if (s === '') { s = '.'; continue; } s += v; } return s;",
};
const list = ["ab", "cd", "ef", "gh"], pairs = list.map((x, i) => [x, i]), END = Object.freeze({ done: true, value: "end" });
class Sub extends Set { } class Own extends Map { [Symbol.iterator]() { return this.values(); } } class Back extends Array { *[Symbol.iterator]() { for (let k = this.length; k-- > 0;) yield this[k]; } }
const sources = {
  it: () => new It(list), pairs: () => new It(pairs), none: () => new It([]), pass: (l => () => l)(new Pass(list)), passSet: (l => () => l)(new Pass(new Set(list))), passMap: (l => () => l)(new Pass(new Map(pairs))), passText: (l => () => l)(new Pass("a\u{1f600}b")),
  keys: (l => () => l.keys())(new Pass(new Map(pairs))), entries: (l => () => l.entries())(new Pass(list)), all: (l => () => l.all)(new Pass(new Set(list))), held: (l => () => l)(new Held(list)), heldSet: (l => () => l)(new Held(new Set(list))), kept: (l => () => l)(new Kept(list)),
  setEntries: (l => () => l.entries())(new Pass(new Set(list))), mapEntries: (l => () => l.entries())(new Pass(new Map(pairs))), late: (l => () => { const it = l.entries(); return it; })(new Set(list)), lateMap: (l => () => { const it = l[Symbol.iterator](); return it; })(new Map(pairs)),
  typed: (l => () => l)(new Pass(new Uint8Array([1, 2, 3]))), reals: (l => () => l)(new Pass([1.5, 2.5, 3.5])), holes: (l => () => l)(new Pass([1, , 3])), sub: (l => () => l)(new Sub(list)), own: (l => () => l)(new Own(pairs.map(([k, v]) => [v, k]))), back: (l => () => l)(Back.from(list)),
  lit: () => { let k = 0; return { [Symbol.iterator]() { return { next: () => (k < 3 ? { value: list[k++], done: false } : { value: undefined, done: true }) }; } }; },
  made: () => { let k = 0; return { [Symbol.iterator]() { return this; }, next() { return k < 3 ? { value: [k, list[k++]], done: false } : { done: true }; } }; },
  short: () => { let k = 0; return { [Symbol.iterator]() { return this; }, next() { return k < 3 ? { value: list[k++] } : { done: 1 }; } }; },
  end: () => { let k = 0; return { [Symbol.iterator]() { return this; }, next() { return k < 2 ? { done: false, value: list[k++] } : END; } }; },
  same: () => { let k = 0; const r = { done: false, value: "" }; return { [Symbol.iterator]() { return this; }, next() { if (k < 3) r.value = list[k++]; else r.done = true; return r; } }; },
  getters: () => { let k = 0; return { [Symbol.iterator]() { return this; }, next() { return { get done() { return k >= 3; }, get value() { return list[k++]; } }; } }; },
  wrap: () => { const s = list[Symbol.iterator](); return { [Symbol.iterator]() { return this; }, next() { const r = s.next(); return r.done ? r : { done: false, value: r.value + "!" }; } }; },
  gen: (g => () => g(list))(function* (a) { for (let k = 0; k < a.length; k++) yield a[k]; }), genPairs: (g => () => g(list))(function* (a) { for (let k = 0; k < a.length; k++) yield [k, a[k]]; }),
  closes: () => { let k = 0; return { [Symbol.iterator]() { return this; }, next() { return { done: k >= 3, value: list[k++] }; }, return() { log.push(k); return {}; } }; },
  odd: () => new It([["a", 1], "xy", new Set(["p", "q"]), ["z"], [, 2]]),
};
for (const [s, src] of Object.entries(sources)) { const out = []; log.length = 0; for (const [w, body] of Object.entries(ways)) { let r; try { r = hot(fresh(["src"], body), new Function("f", "return () => f()")(src)); } catch (e) { r = e.name + ": " + e.message; } out.push(w + " " + r); } console.log(s, out.join(" / "), log.length, log.reduce((a, b) => a + b, 0)); }

// what goes wrong late
const late = { noObj: { [Symbol.iterator]() { return 1; } }, noNext: { [Symbol.iterator]() { return {}; } }, numNext: { [Symbol.iterator]() { return { next: 3 }; } }, noRes: { [Symbol.iterator]() { return { next() { return 1; } }; } }, nothing: { [Symbol.iterator]() { return { next() {} }; } },
  trace: { [Symbol.iterator]() { return { next() { throw new Error("t"); } }; } }, trace0: { [Symbol.iterator]() { throw new Error("u"); } }, like: { length: 2, 0: "l0", 1: "l1" }, unset: { [Symbol.iterator]: undefined, length: 1, 0: "u0" }, nil: null, text: "tx" };
for (const w of ["of", "spread", "from", "map", "pat", "pair"]) for (const [b, o] of Object.entries(late)) { if (w === "pair" && b.endsWith("Next")) continue; let now; const f = fresh(["src"], ways[w]), src = () => now ?? new It(pairs); hot(f, src); now = o === null ? 0 : o; let r; try { r = f(src); } catch (e) { r = where(e); } console.log("late", w, b, r); }
// the same function, one of its ways late
for (const w of ["of", "brk", "spread", "from", "map", "pat", "pair", "long"]) for (const how of ["throws", "number", "getter", "proxy", "real", "changes", "badPair", "ends"]) {
  let on = false; const seen = [];
  class L { constructor() { this.k = 0; } [Symbol.iterator]() { return this; } next() { const k = this.k++; if (on && k === 1) { if (how === "throws") throw new Error("late"); if (how === "number") return 5; if (how === "getter") return { get done() { seen.push("d"); return false; }, get value() { seen.push("v"); return ["g", "h"]; } };
    if (how === "proxy") return new Proxy({ done: false, value: ["p", "q"] }, { get(t, n) { seen.push(n); return t[n]; } }); if (how === "real") return { done: 0, value: [1.5, 2.5] }; if (how === "changes") { L.prototype.return = function () { seen.push("r" + this.k); return {}; }; L.prototype.next = () => ({ done: true }); }
    if (how === "badPair") { this.return = () => (seen.push("closed"), {}); return { done: false, value: 7 }; } if (how === "ends") return { done: true, value: ["no"] }; } return k < 3 ? { done: false, value: [k, k] } : { done: true, value: undefined }; } }
  const f = fresh(["src"], ways[w]), src = () => new L(); hot(f, src); on = true; let r; try { r = f(src); } catch (e) { r = e.name + ": " + e.message; } console.log("one", w, how, r, seen.join());
}
// who else has the iterator
say("twice", () => hot(fresh(["a"], "const it = a.values(); let s = ''; for (const v of it) { s += v; break; } for (const v of it) s += v; return s;"), list));
say("after", () => hot(fresh(["a"], "const it = a.values(); for (const v of it) break; return it.next().value;"), new Set(list)));
say("before", () => hot(fresh(["a"], "const it = a.values(); it.next(); let s = ''; for (const v of it) s += v; return s;"), list));
say("inObject", () => hot(fresh(["a"], "const it = a.values(), o = { it }; for (const v of it) break; return o.it.next().value;"), list));
say("inOlder", () => hot(fresh(["a"], "const o = { it: null }, it = a.values(); o.it = it; for (const v of it) break; return o.it.next().value;"), new Set(list)));
say("inList", () => hot(fresh(["a"], "const it = a.values(), o = [it]; const [x] = it; return x + o[0].next().value;"), new Set(list)));
say("inScope", () => hot(fresh(["a"], "const it = a.values(), f = () => it.next().value; for (const v of it) break; return f();"), list));
say("inLoop", () => hot(fresh(["a"], "const it = a.values(); let s = ''; for (let k = 0; k < 3; k++) for (const v of it) { s += v; break; } return s;"), list));
say("given", () => hot(fresh(["a"], "const one = it => { for (const v of it) return v; }, it = a.values(); return one(it) + one(it);"), new Set(list)));
say("arguments", () => hot(fresh(["a"], "function one(it) { for (const v of it) break; return arguments[0].next().value; } return one(a.values());"), list));
say("caught", () => hot(fresh(["a"], "const it = a.values(); try { for (const v of it) throw 1; } catch { return it.next().value; }"), list));
say("keptIt", () => hot(fresh(["l"], "for (const v of l) break; return l.it.next().value;"), new Kept(list)));
say("changed between", () => hot(fresh([], "const m = new Set([1, 2]), it = m.values(); m.delete(1); m.add(3); let s = ''; for (const v of it) s += v; return s;")));
say("cleared between", () => hot(fresh([], "const m = new Map([[1, 2]]), it = m.keys(); m.clear(); m.set(5, 6); return [...it].join();")));
say("grows", () => hot(fresh(["P"], "const l = new P([1, 2]); let s = ''; for (const v of l) { s += v; if (v < 3) l.a.push(v + 2); } return s;"), Pass));
say("shrinks", () => hot(fresh(["P"], "const l = new P(new Set([1, 2, 3])); let s = ''; for (const v of l) { s += v; l.a.delete(v + 1); } return s;"), Pass));
say("pattern changes", () => hot(fresh(["P"], "const l = new P([undefined, 2, 3]); const [a = (l.a.length = 2, 7), b, c] = l; return [a, b, c].join();"), Pass));
say("yields", () => hot(fresh(["It", "a"], "function* g() { for (const v of new It(a)) yield v; } const it = g(); it.next(); return it.next().value + it.return(4).value;"), It, list));
say("closure sees", () => hot(fresh(["It", "a"], "const it = new It(a); let s = ''; for (const v of it) s += it.k; return s + it.k;"), It, list));
say("from sub", () => { class A extends Array { } return hot(fresh(["A", "It", "a"], "const r = A.from(new It(a)); return (r instanceof A) + r.join();"), A, It, list); });
say("from closes", () => { let n = 0; const src = () => ({ [Symbol.iterator]() { return this; }, next() { return { done: false, value: 1 }; }, return() { n++; return 3; } }); return hot(fresh(["src"], "try { Array.from(src(), () => { throw 2; }); } catch (e) { return 'c' + e; }"), src) + n; });
say("from no function", () => { let f = x => x; const g = fresh(["It", "a", "f"], "return Array.from(new It(a), f).join();"); hot(g, It, list, f); return g(It, list, undefined) + g(It, list, String) + g(It, list, 3); });
say("entries", () => hot(fresh(["It"], "return JSON.stringify(Object.fromEntries(new It([[2, 'b'], [0, 'a'], ['k', 1], [-1, 'm'], [1.5, 'r'], [2, 'c'], ['3', 'd'], [4294967295, 'x']])));"), It));
say("entries of odd", () => JSON.stringify([Object.fromEntries([{ 0: "a", 1: 2 }, new String("xy"), [Symbol.iterator.description]]), Object.fromEntries(new Map([[1, 1], [0, 0], [{ toString: () => "o" }, 2]])), Object.fromEntries([7, 8].entries())]));
say("entries at once", () => hot(fresh(["m", "s"], "const [a] = m.entries(), [b] = m[Symbol.iterator](), [c] = s.entries(), [d] = s.keys(); return JSON.stringify([a, b, c, d, [...s.entries()], [0, ...m.entries()], [...m.values()]]);"), new Map(pairs), new Set(list)));
say("nothing has it", () => { const f = fresh(["l", "k"], "let s = ''; for (const c of 'a,b'.split(',')) s += c; for (const o of l) s += o[k]; return s;"); hot(f, [{}, { a: 1 }, { b: 1 }, { c: 1 }, { d: 1 }, { e: 1 }], Symbol.iterator); return f([{}, null], Symbol.iterator); });
// what built-in iterators come with is changed
const AI = Object.getPrototypeOf([][Symbol.iterator]()), SI = Object.getPrototypeOf(new Set().values()), IP = Object.getPrototypeOf(AI);
for (const w of ["of", "brk", "spread", "from", "pat"]) for (const [n, proto, l] of [["list", AI, new Pass(list)], ["set", SI, new Pass(new Set(list))], ["held", AI, new Held(list)], ["sub", SI, new Sub(list)]]) { const f = fresh(["src"], ways[w]), src = () => l; hot(f, src); const was = proto.next; let c = 0;
  proto.next = function () { const r = was.call(this); return r.done ? r : { done: false, value: r.value + "'" }; }; proto.return = () => (c++, {}); const r = f(src); proto.next = was; delete proto.return; console.log("patched", w, n, r, c, f(src)); }
say("sub gets its own", () => { class S extends Set { } const l = new S(list), f = fresh(["l"], "let s = ''; for (const v of l) s += v; const [a] = l; return s + a + [...l].length;"); const r = hot(f, l); S.prototype[Symbol.iterator] = function* () { yield "own"; }; return r + f(l); });
say("object gets return", () => { const f = fresh(["It", "a"], "for (const v of new It(a)) break; const [x] = new It(a); return x;"); hot(f, It, list); let c = 0; Object.prototype.return = () => (c++, {}); const r = f(It, list); delete Object.prototype.return; return r + c; });
say("object gets done", () => { const f = fresh(["src"], ways.of); hot(f, sources.short); Object.prototype.done = true; const r = f(sources.short); delete Object.prototype.done; return "[" + r + "]"; });
say("generator loses it", () => { const f = fresh(["src"], ways.from); hot(f, sources.gen); const was = IP[Symbol.iterator]; delete IP[Symbol.iterator]; let r; try { r = f(sources.gen); } finally { IP[Symbol.iterator] = was; } return "[" + r + "]"; });
say("elements above", () => { const f = fresh(["src"], ways.pair), src = () => new It([[, 1], [2, ,]]); const r = hot(f, src); Array.prototype[0] = "A"; Array.prototype[1] = "B"; const t = f(src); Array.prototype.length = 0; return r + t; });
