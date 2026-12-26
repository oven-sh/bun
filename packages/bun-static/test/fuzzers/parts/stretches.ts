// Objects that die young, in code without effects, while their classes and the built-ins change. See src/parts/stretches.

import { Dice, times } from "../../harden/machine/dice";
import type { Case } from "./programs";

const split = (text: string) => text.trim().split(/\s*[¦\n]\s*/);
/** N is a number, C a condition, O an object with the keys "a" and "b", I an instance, A an array, F a function, R a receiver that is mostly of another kind and S a statement. The first of each is a leaf. */
const FORMS: Record<string, string[]> = {
  N: split(`
    X ¦ N + N ¦ N - N ¦ N * N ¦ N / N ¦ N % N ¦ N | N ¦ N >>> N ¦ -N ¦ +C ¦ C ? N : N ¦ O.a ¦ O.b ¦ O.c ?? N ¦ O.g ¦ I.size() ¦ I.total ¦ I.secret ¦ A[0] ¦ A[1] ¦ A[2] ?? N ¦ A[X]
    A.length ¦ F(N) ¦ Math.max(N, N) ¦ Math.floor(N) ¦ Math.imul(N, N) ¦ sum_$(N, N, N) ¦ sum_$(...A) ¦ sum_$(N, ...A) ¦ total_$(A) ¦ counted_$(A) ¦ first_$(A) ¦ scaled_$(N, O) ¦ scaled_$(N)
    maybe_$(N)?.a ¦ twice_$(F, N) ¦ s.charCodeAt(N) ¦ s.length ¦ rounds_$(N).a ¦ bump_$(O).a ¦ O.a++ ¦ x = N ¦ y += N ¦ kept_$.a ¦ log(N) ¦ counter_$(N)() ¦ checked_$(N).a ¦ guarded_$(N) ¦ stepped_$(N)
    C * N ¦ (x * N).c ?? N ¦ picked_$(N, N, N) ¦ picked_$(N) ¦ last_$(N, N, N) ¦ last_$(...A) ¦ R.get(N) ¦ R.get(x)
    ({ pack: (...all) => all }).pack(log(N)).length ¦ ({ wrap: a => ({ a }) }).wrap(C ? log(N) : N).a
    I.length() ¦ new Sized_$(N).length ¦ I.apply(N) ¦ I.call(N) ¦ F.call(O, N) ¦ F.apply(O, A) ¦ passed_$(F)(N) ¦ Number(N) ¦ Number(C) ¦ A.push(N) ¦ A.push(N, N) ¦ A[0]++ ¦ A[X] = N`),
  R: split("x & 7 ? tree_$ : leaf_$(y) ¦ x & 7 ? map_$ : leaf_$(N) ¦ C ? tree_$ : leaf_$(N) ¦ C ? leaf_$(N) : map_$"),
  C: split(`
    x < y ¦ N < N ¦ N >= N ¦ N === N ¦ N == N ¦ O === O ¦ O !== p ¦ O == null ¦ !O ¦ !N ¦ C && C ¦ C || C ¦ typeof O === "object" ¦ typeof F === "function"
    maybe_$(N) === null ¦ O instanceof Pair_$ ¦ I instanceof Heir_$ ¦ O instanceof Old_$ ¦ "c" in O ¦ Array.isArray(A)
    Array.isArray(O) ¦ Array.isArray(N) ¦ N instanceof Pair_$ ¦ O instanceof Object ¦ typeof N === "number"
    "a" in O ¦ "b" in I ¦ "size" in I ¦ "valueOf" in O ¦ "length" in I ¦ typeof O == \`object\` ¦ typeof N != \`number\` ¦ typeof O.c < \`u\``),
  O: split(`
    Y ¦ { a: N, b: N } ¦ { b: N, a: N, c: N } ¦ { a: N } ¦ I ¦ I ¦ record_$(N, N) ¦ C ? O : O ¦ maybe_$(N) || O ¦ bump_$(O) ¦ swapped_$(O) ¦ ({ inner: O }).inner ¦ [O, O][1]
    { ...O } ¦ { ...O, a: N } ¦ { c: N, ...O } ¦ p = O ¦ rounds_$(N) ¦ same_$(O) ¦ grown_$(O, N) ¦ cyclic_$(N) ¦ shared_$(O).b
    { ...O, ...O } ¦ { b: N, ...maybe_$(N) } ¦ field_$(O, "c", N) ¦ field_$(O, "a", N)`),
  I: split(`
    new Pair_$(x, y) ¦ new Pair_$(N, N) ¦ new Heir_$(N) ¦ new Plain_$(N, N) ¦ new Fielded_$(N) ¦ new Old_$(N, N) ¦ new Young_$(N) ¦ new Other_$(N) ¦ I.plus(O) ¦ I.half ¦ I.grow(N) ¦ C ? I : I
    Pair_$.of(N) ¦ new Pair_$(...A) ¦ kept_$ ¦ Old_$(N, N) ¦ new Applied_$(N, N) ¦ new Lowered_$(N, N) ¦ new Wrapped_$(N)`),
  A: split(
    "[x, y] ¦ [N, N] ¦ [N] ¦ [] ¦ [N, N, N] ¦ [N, , N] ¦ both_$(N) ¦ list ¦ C ? A : A ¦ rest_$(N, N) ¦ [...A, N] ¦ [...R.keys()] ¦ [N, ...R.items()] ¦ put_$(A, N) ¦ put_$([], N) ¦ turn_$(A, A) ¦ turn_$(A) ¦ pushed_$(A, N) ¦ A.slice() ¦ A.slice(X) ¦ A.slice(X, -1)",
  ),
  F: split("same_$ ¦ n => n + 1 ¦ adder_$(N) ¦ counter_$(N) ¦ C ? F : F ¦ composed_$(F, F) ¦ n => n + o.a"),
  S: split(`
    x = N; ¦ y = N; ¦ p = O; ¦ q = O; ¦ p.a = N; ¦ q.c = N; ¦ [x, y] = A; ¦ ({ a: x, b: y = 5 } = O); ¦ if (C) { S } else { S } ¦ if (C) { S S } ¦ log(O); ¦ log(A); ¦ log(C);
    { const p = O, q = O; x = p.a + q.b; log(C ? p : 0); } ¦ { let p = O; S S S } ¦ for (let n = 0; n < 3; n++) { S S } ¦ for (const n of A) { x += n; S } ¦ if (C) continue; ¦ if (C) break;
    if (C) return O; ¦ try { S S } catch { log(p); log(x); } ¦ try { S } finally { y = N; } ¦ kept_$ = I; ¦ switch (N) { case 0: S case 1: S break; default: S } ¦ { const f = F; x = f(N); y = f(N); }
    for (const n of R.items()) { x += log(n); S } ¦ for (const n of R.keys()) { x += log(n); S }`),
  X: split("x ¦ x ¦ y ¦ y ¦ round ¦ 0 ¦ 1 ¦ 2 ¦ -0 ¦ 0.5 ¦ 0x7fffffff"),
  Y: split("p ¦ q ¦ o ¦ { a: x, b: y } ¦ new Pair_$(y, 2)"),
};
const HELPERS = `
class Pair_$ {
  constructor(a, b) { this.a = a; this.b = b; }
  static of(a) { return new this(a, a); }
  plus(o) { return new Pair_$(this.a + o.a, this.b + o.b); }
  grow(n) { this.a += n; return this; }
  size() { return this.a * this.b; }
  length() { return this.a - this.b; }
  apply(n) { return this.a * n; }
  call(n) { return this.b * n; }
  get total() { return this.a + this.b; }
  get half() { return new Pair_$(this.a / 2, this.b / 2); }
}
class Heir_$ extends Pair_$ { constructor(c) { super(c, 3); this.c = c; } size() { return super.size() + this.c; } }
class Plain_$ extends Pair_$ {}
class Fielded_$ extends Pair_$ { c = 4; d; #e = 1; constructor(e) { super(1, e); this.#e += e; } get secret() { return this.#e; } }
function Old_$(a, b) { if (!(this instanceof Old_$)) return new Old_$(a, b); this.a = a; this.b = b; }
Old_$.prototype = Object.create(Pair_$.prototype);
function Young_$(a) { Old_$.call(this, a, 1); if (a > 2) this.c = a; }
Young_$.prototype = Object.create(Old_$.prototype);
function Applied_$() { this.begin.apply(this, arguments); }
Applied_$.prototype = { __proto__: Pair_$.prototype, begin(a, b) { this.b = b; this.a = a; } };
class Sized_$ { constructor(a) { this.a = a; } get length() { return this.a + 1; } }
class Lowered_$ extends Pair_$ { constructor(a, c) { super(a, 2); field_$(this, "c", c); field_$(this, "d"); } }
const Wrapped_$ = (parent => function (a) { const self = parent.call(this, a, 3) || this; self.c = 1; return self; })(Old_$);
Wrapped_$.prototype = Object.create(Old_$.prototype);
function field_$(o, key, value) { key = typeof key === "symbol" ? key : key + ""; key in o ? Object.defineProperty(o, key, { value, writable: true }) : (o[key] = value); return o; }
function put_$(out, n) { out[0] = n; out[1] = n + 1; return out; }
function turn_$(out, all = out) { out[0] = all[1]; out[1] = -all[0]; return out; }
function pushed_$(all, n) { all.push(n, all.length); return all; }
function passed_$(f) { return function () { return f.apply(this, arguments); }; }
function Other_$(a) { this.a = a; if (a > 2) return new Pair_$(a, 0); return 1; }
Other_$.prototype = Old_$.prototype;
class Tree_$ { all = [1, 2]; *items() { yield this.all[0]; yield 3; } *keys() { yield 4; } get(n) { return log(n); } }
const tree_$ = new Tree_$(), map_$ = Object.assign(new Map([[1, 2]]), { items: () => [] });
const leaf_$ = a => ({ a, items() { return [this.a]; }, keys() { return tree_$.all; }, get(n) { return this.a + n; } });
let kept_$;
const same_$ = x => x, record_$ = (a, b) => ({ a, b }), both_$ = n => [n >> 1, n & 1], rest_$ = (...all) => all;
const adder_$ = a => b => a + b, composed_$ = (f, g) => n => f(g(n)), twice_$ = (f, n) => f(f(n));
function counter_$(n) { return () => ++n; }
function sum_$(...all) { return total_$(all); }
function total_$(all) { let sum = 0; for (const n of all) sum += n; return sum; }
function counted_$(all) { let sum = 0; for (let n = 0; n < all.length; n++) sum += all[n]; return sum; }
function picked_$(n, ...all) { return all.length > 1 ? all[n & 1] + sum_$(...all) : all[0]; }
function last_$() { return arguments[arguments.length - 1]; }
function first_$([a, b = 7]) { return a - b; }
function scaled_$(n, { a = 2, b = 3 } = {}) { return n * a + b; }
function maybe_$(n) { return n > 2 ? { a: n, b: 1 } : null; }
function checked_$(n) { if (n > 15) throw n; return { a: n }; }
function guarded_$(n) { try { return checked_$(n).a; } catch { return -1; } }
function swapped_$({ a, b }) { return { a: b, b: a }; }
function bump_$(o) { o.a++; return o; }
function grown_$(o, n) { o.c = n; return o; }
function cyclic_$(a) { const o = { a, b: 0 }; o.self = o; return o; }
function shared_$(o) { const all = { a: o, b: o }; all.a.b = 9; return all; }
function rounds_$(n) { let sum = new Pair_$(0, 0); for (let k = 0; k < (n & 3); k++) sum = sum.plus({ a: k, b: n }); return sum; }
function stepped_$(n) { const steps = { n: n & 3, next() { return this.n ? { value: this.n--, done: false } : { done: true }; } }; let sum = 0; for (let step; !(step = steps.next()).done; ) sum += step.value; return sum; }
function with_$(o, key, property) {
  const old = Object.getOwnPropertyDescriptor(o, key);
  Object.defineProperty(o, key, { ...property, configurable: old?.configurable ?? true });
  return () => (old ? Object.defineProperty(o, key, old) : delete o[key]);
}
function below_$(o, parent) {
  const old = Object.getPrototypeOf(o);
  Object.setPrototypeOf(o, parent);
  return () => Object.setPrototypeOf(o, old);
}`;
/** Each has a function that undoes it as its value. */
const CHANGES = split(`
  with_$(Pair_$.prototype, "b", { get: () => note("get", 8), set(x) { note("set"); } }) ¦ with_$(Pair_$.prototype, "c", { value: 6 }) ¦ with_$(Heir_$.prototype, "a", { value: 6 })
  with_$(Pair_$.prototype, "size", { value: () => note("size", 1) }) ¦ with_$(Pair_$.prototype, "total", { value: 5 }) ¦ with_$(Pair_$.prototype, "total", { get: () => note("total", 1) })
  with_$(Pair_$.prototype, "plus", { get: () => note("plus", same_$) }) ¦ with_$(Old_$, "prototype", { value: Heir_$.prototype }) ¦ with_$(Other_$, "prototype", { value: 1 })
  with_$(Old_$, "call", { value: () => note("call") }) ¦ with_$(Pair_$, Symbol.hasInstance, { value: () => note("instanceof", 1) }) ¦ below_$(Heir_$, Fielded_$) ¦ below_$(Plain_$, Other_$)
  below_$(Pair_$.prototype, watched({})) ¦ below_$(Heir_$.prototype, null) ¦ below_$(Old_$.prototype, Object.freeze(new Pair_$(1, 2))) ¦ with_$(Applied_$.prototype.begin, "apply", { value: () => note("apply") })
  with_$(Pair_$.prototype, "length", { get: () => note("length", same_$) }) ¦ with_$(Sized_$.prototype, "length", { value: 2 }) ¦ with_$(Lowered_$.prototype, "d", { writable: true }) ¦ with_$(Pair_$.prototype, "c", { writable: true })`);
const UNSEALED = split(`
  with_$(Object.prototype, "c", { get: () => note("get", 8), set(x) { note("set"); } }) ¦ with_$(Object.prototype, "b", { value: 3 }) ¦ with_$(Math, "max", { value: () => note("max", 2) })
  with_$(Math, "floor", { get: () => note("floor", Math.ceil) }) ¦ with_$(String.prototype, "charCodeAt", { value: () => 4 })
  with_$(Array.prototype, "slice", { value: () => [4, 5] }) ¦ with_$(Object.prototype, "d", { writable: true }) ¦ with_$(Array, Symbol.species, { value: Sized_$ })`);

export function stretching(seed: number, { flags }: { flags: string[] }): Case {
  const { pick, below, favor, oneIn } = new Dice(seed);
  const forms = Object.fromEntries(Object.entries(FORMS).map(([key, all]) => [key, favor(all)]));
  const limit = pick([2, 3, 3, 4]);
  const expand = (text: string, depth: number): string =>
    text.replace(/\b[A-Z]\b/g, key => {
      const isLeaf = !"XY".includes(key) && (depth > limit || (key === "N" && below(limit + 1) < depth - 1));
      const inner = expand(isLeaf ? FORMS[key][0] : pick(forms[key]), depth + 1);
      return key === "S" ? inner : `(${inner})`;
    });
  const changes = times(3, () => `() => ${pick(flags.includes("--sealed") || !oneIn(8) ? CHANGES : UNSEALED)}`);
  const suspends = seed % 4 === 3;
  // Without a profile, a method is only expected if no other has its name.
  const text = `${HELPERS}
function${suspends ? "*" : ""} body_$(x, y, o, list, s) {
  let p = { a: 1, b: 2 }, q = kept_$ = new Pair_$(3, 4);
  for (let round = 0; round < 3; round++) { ${expand((suspends ? "S if (round & 1) yield; " : "S ").repeat(pick([1, 2, 4])), 0)} }
  return [x, y, p, q, kept_$];
}
let runs_$ = 0;
function run_$(x, y, o, list, s) {
  const undo = isTraining ? undefined : [${changes}][(++runs_$ % 51) / 17]?.();
  try { ${suspends ? "for (let steps = body_$(x, y, o, list, s), step; ; ) if ((step = steps.next()).done) return step.value;" : "return body_$(x, y, o, list, s);"} } finally { undo?.(); }
}`.replace(/\b(plus|grow|size|total|half|secret|begin|items)\b/g, name => name + "_$");
  return { seed, text, rounds: pick([40, 400, 1100]), kinds: ["int", "num", "obj", "arr", "str"], isAsync: false };
}
