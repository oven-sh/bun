// Operations that are trained on some values of a family of NEIGHBORS in harness.js, and then get the others, which differ in one detail.
// And functions that use their arguments in several ways at once.

import { randomFrom, type Case } from "./programs";

/** A word in capitals is one of these, or else a value of that family. */
const FORMS: Record<string, string> = {
  CASE: "ONE ¦ ONE ONE ¦ for (let n = 0; n < 3; n++) { ONE } ¦ for (const y of (function* () { ONE for (const z of [1, {}]) { yield z; ONE } })()) log(y);",
  ONE: "log(SCALAR); ¦ log(READ); ¦ { const o = RECORD; log([OF_O, OF_O]); log(o); } ¦ { const l = LIST; OF_L } ¦ { VARIADIC log(f(GIVEN)); }",
  SCALAR: `ATOM === ATOM ¦ ATOM !== ATOM ¦ ATOM == ATOM ¦ ATOM === "ab" ¦ ATOM === "\\u3042" ¦ TEXT === TEXT ¦ TEXT === ATOM ¦ !ATOM ¦ Array.isArray(ATOM) ¦ Array.isArray(ATOM) ¦ Object.is(ATOM, ATOM) ¦ TEXT.length
    TEXT.codePointAt(INDEX) ¦ TEXT.codePointAt(0) ¦ TEXT.charCodeAt(INDEX) ¦ TEXT[INDEX] ¦ Math.max(INDEX, INDEX) ¦ INDEX | INDEX ¦ INDEX < INDEX ¦ new Array(INDEX & 63).fill(log(ATOM))`,
  READ: "RECORD.KEY ¦ RECORD.KEY ¦ SCATTERED.a ¦ SCATTERED.b ¦ SCATTERED.e ¦ GETTER.g ¦ GETTER.g ¦ (o => o.g)(GETTER) ¦ GETTER.m(1) ¦ ({ ...SCATTERED, KEY: 1 })",
  KEY: "a ¦ b ¦ e ¦ f ¦ z",
  OF_O: `o.KEY ¦ (o.KEY = ATOM) ¦ (o.a = 1) ¦ (o.b = INDEX) ¦ o.a++ ¦ "KEY" in o ¦ Object.keys(o) ¦ ({ ...o }) ¦ (({ [TEXT]: x, ...rest }) => [x, rest])(o)`,
  OF_L: `log(l[INDEX]); ¦ l[INDEX] = ATOM; log(l); ¦ l[37] = mark; log(l[37]); ¦ log(l.length); ¦ log(Array.isArray(l));
    let k = 0; for (const x of l) if ((log(x), ++k > 5)) break; ¦ let k = 0; for (const x of l) if ((log(x), ++k > 5)) break; else if (k === INDEX && Array.isArray(l)) CHANGE;
    const o = {}; [TARGET, TARGET, TARGET, o.z] = l; log(o); ¦ const o = {}; if (l.length < 99) [TARGET, TARGET, ...o.z] = l; log(o);`,
  TARGET: "o.KEY ¦ o.KEY = l.push(5, 6) ¦ /* none */ ¦ l[3] ¦ o[(l.pop(), 0)] ¦ o.KEY = ATOM ¦ o[l.push({})]",
  CHANGE: "l.pop() ¦ (l[3e9] = 1) ¦ (l.length = 3e9) ¦ delete l[k] ¦ accessor(l, k, 8) ¦ Object.freeze(l)",
  VARIADIC: `const f = function (PARAMS) { USE USE }; ¦ const f = function (PARAMS) { USE }; ¦ const f = function (PARAMS) { USE USE USE };
    const g = function* (PARAMS) { USE yield 1; USE }, f = (...all) => [...g(...all)];`,
  PARAMS: "/* none */ ¦ p ¦ p, q, r, s, t ¦ p = 1 ¦ ...p ¦ p, ...q",
  GIVEN: `/* none */ ¦ "1" ¦ 0, {} ¦ 1, "0", ATOM, [] ¦ 1, 2, 3, 4, {}, "length" ¦ ...numbers()`,
  USE: `log(PEEK); ¦ log(PEEK); ¦ log(PEEK); ¦ log((() => PEEK)()); ¦ for (const x of arguments) { log(x); USE } ¦ for (const x of arguments) { USE break; }
    [].forEach.call(arguments, x => { USE }); ¦ log(Array.from(arguments, x => PEEK)); ¦ { const all = arguments; for (const x of all) log([all[0], PEEK]); }
    for (let i = 0; i <= arguments.length; i++) log(arguments[i]); ¦ try { for (const x of arguments) throw [PEEK]; } catch (e) { log(caught(e)); }`,
  PEEK: `arguments[INDEX] ¦ arguments[INDEX] ¦ arguments[0] ¦ arguments.length ¦ [...arguments] ¦ CALLEE.apply(mark, arguments) ¦ CALLEE(1, ...arguments)
    [].slice.call(arguments, 1) ¦ Reflect.apply(CALLEE, mark, arguments) ¦ [].indexOf.call(arguments, 1)`,
};

export function guessing(seed: number): Case {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const expand = (text: string): string =>
    text.replace(/\b[A-Z][A-Z_]+\b/g, word => {
      if (FORMS[word]) return expand(pick(FORMS[word].split(/\s*[¦\n]\s*/)));
      const count = pick(word === "SCATTERED" ? [2, 6, 6] : [1, 1, 1, 2, 3]);
      return `neighbor("${word.toLowerCase()}", ${Math.floor(random() * pick([1, 4, 99]))}, ${count})`;
    });
  const text = `function run_$(v0) { ${expand("CASE")} }`;
  return { seed, text, rounds: pick([3, 20, 120, 250, 1100, 1100]), kinds: ["int"], isAsync: false };
}
