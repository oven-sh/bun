// Nests the places where an expression can stand, and uses what each of them provides from the inside.

import { randomFrom, type Case } from "./programs";

/**
 * E is an expression, and its suffix tells what it may use besides: the variable X, a new `this` (t), `super.m` (s), `arguments` (a),
 * `yield` (y) and the private names (p). After a dash, it is in an arrow function or a parameter.
 */
const PLACES = `
  [E, E] ¦ [E, E] ¦ (() => E-)() ¦ later(() => E-) ¦ (X => [E-x, X])(E) ¦ ((X = E-, Y = () => E-x) => Y())() ¦ (({ [E-]: X = E- }) => E-x)({}) ¦ ((...X) => E-x)(E) ¦ [1, 2].map(X => E-x) ¦ [1].flatMap(X => [E-x, X])
  (function (X) { return Etax; }).call({ a: 1 }, E, 2) ¦ (function (X = Eta) { return X; }).call([]) ¦ new (function () { this.a = Eta; })(3) ¦ (function Y(X) { return X ? [Y.call(this, 0), Etax] : 0; }).call([], 1)
  [...(function* (X) { yield Etayx; try { return Etayx; } finally { log(Etayx); } }).call([], 4)] ¦ (function* (X = Eta) { yield X; }).call([]).next() ¦ void (async X => log(E-x))(5).catch(caught)
  ({ __proto__: new Base(1), f(X) { return Etsax; } }).f(6) ¦ ({ __proto__: new Base(1), get f() { return Etsa; } }).f ¦ ({ [E]: E, ...E }) ¦ (({ set f(X) { log(Etax); } }).f = E)
  new (class extends Base { f = Ets; })(1) ¦ new (class extends Base { f = Ets; constructor(X) { (() => super(X))(); this.h = Etsax; } })(2) ¦ new (class extends Base { f = Ets; constructor(X = super(1)) {} })()
  new (class extends Base { f = Ets; constructor(X) { if (X) super(1); else [2].forEach(Y => super(Y)); } })(v0 & 1) ¦ new (class extends Base { f = Ets; constructor(X) { X ? super(Eax) : super(2); } })(v0 & 1)
  new (class extends Base { PRIVATE f = Etsp; constructor() { try { return; } finally { super(1); } } })() ¦ new (class { PRIVATE f = Etp; })() ¦ new (class { PRIVATE f(X) { return Etapx; } })().f(7) ¦ new (class { [E] = Et; })()
  new (class extends Base { PRIVATE [E] = Etsp; constructor() { (() => (() => super(1))())(); } })() ¦ new (class Y { f = [Y, () => Y, Et]; constructor(X = Eta) { this.h = X; } })() ¦ new (class extends (log(E), Base) {})(1)
  (class Y { static f = [Y, Et]; }).f ¦ (class { static { var X = 8; this.f = Etx; } }).f ¦ (class { static #P = 1; static #Q() { return 2; } static get #R() { return 3; } static f = Etp; }).f ¦ Object.keys(class { static [E] = 1; })
  (() => { for (let X = 0, Y = 0; log(E-x), Y < 2; Y++, log(E-x)) log(E-x); })() ¦ (() => { for (let [X = E-] of [[], [E-]]) log(E-x); })() ¦ (() => { for (var X in { a: 1, b: 2 }) log(E-x); })()
  (() => { try { throw []; } catch ([X = E-]) { return E-x; } finally { log(E-); } })() ¦ (() => { switch (1) { case E-: default: let X = 9; return E-x; } })() ¦ (() => { using Y = { [Symbol.dispose]: () => log(E-) }; return E-; })()
  (() => { var X = 1; return Y.call([]); function Y() { return Etax; } })() ¦ (() => { let X = 1, MANY; return [E-x, later(() => [X, MANY])]; })() ¦ v1?.m?.(E) ¦ E ?? E ¦ v0 & 1 ? E : E ¦ ([{}.a = E] = []) ¦ Array.of(...[E], E)`
  .trim()
  .split(/\s*[¦\n]\s*/);
const USES: Record<string, string[]> = {
  t: ["this", "typeof new.target", "this.a"],
  s: ["super.m(1)", "super.g", "(super.e = 2)"],
  a: ["arguments.length", "arguments[0]", "[...arguments]"],
  y: ["(yield 1)", "(yield* [2])"],
};
interface Place {
  flags: string;
  variables: string[];
  privates: string[];
}

export function nesting(seed: number): Case {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  let names = 2;
  function expression(at: Place, depth: number): string {
    if (depth <= 0) {
      const [v, p] = [pick(at.variables), pick(at.privates)];
      const kinds = [
        [v, v, `(${v} = ${names})`, `later(() => ${v})`],
        ...Array.from(at.flags, flag => USES[flag] ?? [v]),
      ];
      if (p) kinds.push([`this.#P${p}++`, `this.#Q${p}()`, `this.#R${p}`, `(#Q${p} in this)`]);
      return pick(pick(kinds));
    }
    const n = (names += 2);
    const many = Array.from({ length: 26 }, (_, k) => `w${k}`).join();
    const form = pick(PLACES)
      .replace("PRIVATE", "#P = 1; #Q() { return this.#R; } get #R() { return this.#P; }")
      .replace(/#[PQR]/g, name => name + n)
      .replace(/\b[XY]\b/g, name => "v" + (n + +(name === "Y")))
      .replaceAll("MANY", many);
    const holes = /\bE([-tsaxyp]*)/g;
    let deep = Math.floor(random() * form.match(holes)!.length);
    const fill = (_: string, more: string) => {
      const flags = /[ta]/.test(more) ? more : more.includes("-") ? at.flags.replace("y", "") : at.flags;
      const variables = more.includes("x") ? [...at.variables, "v" + n] : at.variables;
      return expression(
        { flags, variables, privates: more.includes("p") ? ["" + n] : /[ta]/.test(more) ? [] : at.privates },
        deep-- ? depth - 3 : depth - 1,
      );
    };
    return "(" + form.replace(holes, fill) + ")";
  }
  const body = expression({ flags: "a", variables: ["v0", "v2"], privates: [] }, pick([2, 2, 3, 4]));
  const text =
    "function run_$(v0, v1) { let v2 = 1; const kept = [], later = f => kept.push(f); " +
    `log(${body}); for (const f of kept) log(f()); return [v0, v2]; }`;
  return { seed, text, rounds: pick([3, 40, 300, 1100]), kinds: ["int", "obj"], isAsync: false };
}
