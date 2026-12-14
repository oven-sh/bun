// answers: with-library
// # Loops over Maps, Sets and their iterators that come from callers: numbers, fractions, texts and objects as keys and values, tables that grow, shrink or are emptied inside the loop, iterators stepped by hand or left early.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 561 of 561 of 561
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): void;
function say(...values: unknown[]) { report(values.join(" ")); }
function tell(f: () => unknown) { try { say(f()); } catch (e) { say((e as Error).name); } }
function text(v: unknown): string { return v === null ? "null" : typeof v === "object" ? (Array.isArray(v) ? "[" + v.map(text).join() + "]" : "{}") : typeof v === "function" ? "f" : String(v as any) + (typeof v)[0]; }
function pairs(m: any, act?: (n: number) => void) { let s = "", n = 0; for (const [k, v] of m) { s += text(k) + ":" + text(v) + " "; if (act) act(n); if (++n > 60) break; } return s; }
function entries(m: any, act?: (n: number) => void) { let s = "", n = 0; for (const e of m) { s += text(e) + " "; if (act) act(n); if (++n > 60) break; } return s; }
function sum(m: any) { let s = 0; for (const [k, v] of m) s += k * 3 + v; return s; }
function keys(m: any) { let s = ""; for (const k of m.keys()) s += text(k); return s; }
function values(m: any) { let s = ""; for (const v of m.values()) s += text(v); return s; }
function defaults(m: any) { let s = ""; for (const [k = "none", v = 7, w = 9] of m) s += text(k) + text(v) + w; return s; }
function rest(m: any) { let s = ""; for (const [k, ...v] of m) s += text(k) + text(v); return s; }
function byHand(i: any) { let s = ""; for (let r = i.next(), n = 0; n < 40; r = i.next(), n++) { s += r.done + text(r.value) + " "; if (r.done) break; } return s + i.next().done; }
function two(i: any) { let s = ""; for (const x of i) { s += text(x); break; } for (const x of i) s += "|" + text(x); return s; }
function spread(m: any) { return text([...m]); }
const all: any = globalThis; all.handed = { pairs, entries, sum, keys, values, defaults, rest, byHand, two, spread };
const h = all.handed;
const o = { a: 1 }, f = () => 1, y = Symbol("y");
const made: [string, () => Map<any, any>][] = [
  ["none", () => new Map()], ["one", () => new Map([[1, 2]])], ["whole", () => new Map(Array.from({ length: 40 }, (_, i) => [i, i * i]))],
  ["fractions", () => new Map(Array.from({ length: 20 }, (_, i) => [i + 0.5, i / 3]))], ["texts", () => new Map(Array.from({ length: 20 }, (_, i) => ["k" + i, "v" + i]))],
  ["wide values", () => new Map([["a", 1.5], ["b", -0], ["c", NaN], ["d", 1e300], ["e", 2147483648]])], ["wide keys", () => new Map<any, any>([[0.5, "a"], [NaN, o], [-0, f], [1e300, undefined]])],
  ["any", () => new Map<any, any>([[o, f], [f, y], [y, null], [null, undefined], [undefined, true], [false, 10n], [12345678901234567890n, [1, 2]], ["", ""]])],
];
for (const [name, make] of made) {
  for (const way of Object.keys(h)) {
    if (way === "sum" || way === "byHand" || way === "two") continue;
    tell(() => name + " " + way + " " + h[way](make()));
  }
  for (const i of ["keys", "values", "entries"]) { tell(() => h.byHand((make() as any)[i]())); tell(() => h.two((make() as any)[i]())); tell(() => h.spread((make() as any)[i]())); tell(() => h.entries((make() as any)[i]())); }
  for (const way of [pairs, entries]) for (const at of [0, 1, 3]) {
    tell(() => { const m = make(); return way(m, n => { if (n === at) m.delete([...m.keys()][at]); }) + m.size; });
    tell(() => { const m = make(); return way(m, n => { if (n === at) for (const k of [...m.keys()].slice(0, at + 2)) m.delete(k); }) + m.size; });
    tell(() => { const m = make(); return way(m, n => { if (n === at) m.clear(); }) + m.size; });
    tell(() => { const m = make(); return way(m, n => { if (n === at) { m.clear(); m.set("new", 1); m.set(2.5, "x"); } }) + m.size; });
    tell(() => { const m = make(); return way(m, n => { if (n < at * 9) m.set("more" + n, n / 2); }) + m.size; });
    tell(() => { const m = make(); return way(m, n => { if (n === at) for (let i = 0; i < 100; i++) m.set(i, i); }) + m.size; });
  }
  const s = () => new Set(make().keys());
  for (const way of ["entries", "keys", "values", "spread"]) tell(() => h[way](s()));
  tell(() => h.pairs(s().entries())); tell(() => h.byHand(s().values())); tell(() => h.two(s().entries()));
  for (const at of [0, 1, 3]) { tell(() => { const m = s(); return h.entries(m, (n: number) => { if (n === at) { m.delete([...m][at]); m.add("new"); } }) + m.size; }); tell(() => { const m = s(); return h.entries(m, (n: number) => { if (n === at) m.clear(); }) + m.size; }); }
}
for (let t = 0; t < 50; t++) { const m = new Map<number, number>(); for (let i = 0; i < t; i++) m.set(i, t * i); for (let i = 0; i < t; i += 3) m.delete(i); if (h.sum(m) !== [...m].reduce((s, [k, v]) => s + k * 3 + v, 0)) say("wrong", t); }
tell(() => h.sum([[1, 2], [3, 4]])); tell(() => h.sum(new Map([[1, 2], [3, 4]]))); tell(() => h.pairs([[1], [2, 3, 4], "ab"])); tell(() => h.pairs([1])); tell(() => h.pairs(5)); tell(() => h.pairs(null)); tell(() => h.pairs((function* () { yield [1, 2]; yield new Set([3, 4]); })()));
tell(() => { const i: any = new Map([[1, 2], [3, 4]]).entries(); i.next(); return h.pairs(i); });
tell(() => { const i: any = new Map([[1, 2], [3, 4]]).entries(); let n = 0; i.next = () => ({ done: n++ > 2, value: [n, n] }); return h.pairs(i) + [...i].length; });
tell(() => { const i: any = new Set([1, 2]).values(); return Object.getPrototypeOf(i).next.call(new Map([[1, 2]]).values()); });
tell(() => h.pairs(new Map([[1, 2], [3, 4]])));
tell(() => { class Own extends Map<any, any> { *[Symbol.iterator](): any { yield ["sub", this.size]; } } return h.pairs(new Own([[1, 2]])) + h.keys(new Own([[1, 2]])); });
const fresh = new Map<any, any>(); const early = fresh.entries(); fresh.set("a", 1); tell(() => h.pairs(early)); fresh.set("b", 2); tell(() => h.byHand(early));
const rows: [number, string][] = []; for (let i = 0; i < 9; i++) rows.push([i, "r" + i]);
tell(() => { let s = ""; for (const [k, v] of rows) s += k + v; return s; });
tell(() => { let s = 0; for (let t = 0; t < 3; t++) for (const [k, v] of [[1, 2], [3, t]]) s += k! * v!; return s; });
report("end");
