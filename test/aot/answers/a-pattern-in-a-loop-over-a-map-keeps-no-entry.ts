// answers: with-library
// # Loops that take the entries of a Map apart, nested in one another, left early, beside code that steps another Map between a step and its pattern, in generators and behind an await.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 37 of 37 of 37
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): void;
const all: any = globalThis;
function nested(a: any, b: any) { let s = ""; for (const [k, v] of a) { for (const [l, w] of b) s += k + l + v + w + " "; s += k + v + ";"; } return s; }
function late(a: any, b: any) { let s = ""; for (const p of a) { for (const [l, w] of b) s += l + w; const [k, v] = p; s += k + v + ";"; } return s; }
function between(a: any, f: any) { let s = ""; for (const p of a) { f(); const [k, v] = p; s += k + v + ";"; } return s; }
function setter(a: any, o: any) { let s = ""; for ([o.x, o.y] of a) s += o.said; return s; }
function dflt(a: any, f: any) { let s = ""; for (const [k = f(), v = f()] of a) s += k + v; return s; }
function inner(a: any) { let s = ""; for (const [[x, y], [z, w]] of a) s += x + y + z + w; return s; }
function caught(a: any) { const l: any[] = []; for (const [k, v] of a) l.push(() => k + v); return l.map(f => f()).join(); }
function kept(a: any) { const l: any[] = []; for (const p of a) { l.push(p); } return l.map(p => p.join()).join("|"); }
function both(a: any) { let s = ""; for (const p of a) { const [k, v] = p; s += k + v + p.length; } return s; }
function* gen(a: any): any { for (const [k, v] of a) { yield k; yield v; } }
async function later(a: any) { let s = ""; for (const [k, v] of a) { await 0; s += k + v; } return s; }
function thrown(a: any) { let s = ""; try { for (const [k, v] of a) { if (v === 3) throw k; s += k + v; } } catch (e) { s += "!" + e; } return s; }
function swap(a: any) { let x = "", y = ""; for ([x, y] of a); return x + y; }
function collected(a: any) { let s = 0; for (const [k, v] of a) { const o = []; for (let i = 0; i < 300; i++) o.push({ k, i }); s += v + o.length; } return s; }
all.h = { nested, late, between, setter, dflt, inner, caught, kept, both, gen, later, thrown, swap, collected };
const h = all.h, A = () => new Map<any, any>([["a", 1], ["b", 2], ["c", 3], ["d", undefined], [undefined, 4]]), B = () => new Map<any, any>([[10, "x"], [20, "y"]]);
for (const [a, b] of [[A(), B()], [B(), A()], [A(), A()], [A().entries(), [["l", 1]]], [[["l", 1], ["m", 2]], A()]] as any[]) { report(h.nested(a, b)); if (Array.isArray(a) || a instanceof Map) { report(h.late(a, b)); report(h.between(a, () => h.swap(b))); report(h.between(a, () => [...b].length)); } }
const same = A(); report(h.nested(same, same));
report(h.setter(A(), { set x(v: any) { h.swap(B()); this.said = v; }, set y(v: any) { this.said += "/" + v; }, said: "" }));
report(h.dflt(A(), () => h.swap(B()))); report(h.inner(new Map<any, any>([[[1, 2], [3, 4]], ["ab", "cd"]]))); report(h.inner([[new Map([[1, 2], [3, 4]]), "xy"]].slice(1)));
report(h.caught(A())); report(h.kept(A())); report(h.both(A())); report([...h.gen(A())].join()); report([...h.gen(A().entries())].join());
const g = h.gen(A()), g2 = h.gen(B()); report([g.next().value, g2.next().value, g.next().value, g2.next().value, h.swap(B()), g.next().value, g2.next().value].join());
report(h.thrown(A())); report(h.swap(A())); report(h.collected(new Map(Array.from({ length: 3000 }, (_, i) => [i, i]))));
report(h.dflt(new Map<any, any>([[undefined, undefined]]), () => "f"));
h.later(A()).then((s: string) => { report(s); return Promise.all([h.later(A()), h.later(B())]); }).then((l: any) => { report(l.join("|")); report("end"); });
let dead = 0; { const m = new Map<any, any>(); for (let i = 0; i < 50; i++) m.set({ i }, [i]); let n = 0; for (const [k, v] of m) n += k.i + v[0]; report(n); }
for (let t = 0; t < 200; t++) { const m = new Map<any, any>(); for (let i = 0; i < 50; i++) m.set("k" + i, { i: i + t }); let n = 0; for (const [k, v] of all.h && m) n += v.i + k.length; dead += n; } report(dead);
