// Cases for packing and structs: objects whose fields keep their types in the training, and which are disturbed afterwards.

import { choose, formsOf, type Random } from "./program";

/** What a field has in the training. */
const USUAL = formsOf(
  `n ¦ n ¦ -n - 1 ¦ n + 0.5 ¦ n > 1 ¦ n > 1 ¦ n & 1 ? true : undefined ¦ "s" ¦ "s" + n ¦ n & 1 ? "s" : null ¦ undefined ¦ [n] ¦ { x: n } ¦ () => n`,
);
const ODD = formsOf(
  `0 ¦ -0 ¦ 3 ¦ -1 ¦ 0.5 ¦ NaN ¦ 255 ¦ 2147483647 ¦ 2147483648 ¦ -2147483648 ¦ -2147483649 ¦ 4294967295 ¦ 4294967296 ¦ 5e-324 ¦ null ¦ undefined ¦ true ¦ false ¦ "" ¦ "t" + n ¦ 1n ¦ Symbol.iterator ¦ [n, n]`,
);
/** FIELDS, STORES and DECLARED give each key the parameter of its name. */
const MAKERS =
  formsOf(`return { FIELDS }; ¦ return { FIELDS }; ¦ return { FIELDS }; ¦ return { ...{ FIELDS }, @: V }; ¦ const o = { FIELDS }; o.@ = V; return o; ¦ const o = { FIELDS }; if (n & 2) o.z = n; return o;
  return Object.freeze({ FIELDS }); ¦ return { FIELDS, m() { return this.@; } }; ¦ return late && n & 1 ? { z: 1, FIELDS } : { FIELDS }; ¦ return late && n & 1 ? { __proto__: Base§.prototype, FIELDS } : { FIELDS };`);
const CLASSES =
  formsOf(`class Made§ { constructor(PARAMS) { STORES } METHODS } ¦ class Made§ { constructor(PARAMS) { STORES } METHODS } ¦ class Made§ { DECLARED constructor(PARAMS) { STORES } METHODS }
  class Made§ extends Base§ { «|DECLARED» constructor(PARAMS) { super(); STORES } METHODS } ¦ class Made§ { #h = 1; constructor(PARAMS) { STORES this.#h += n; } h() { return this.#h; } METHODS }
  function Made§(PARAMS) { STORES } Made§.prototype.m = function () { return this.@; };`);
const BETWEEN = formsOf(
  `if (late) return; ¦ if (late && n & 1) throw 0; ¦ if (late) { const o = this; CHANGE; } ¦ if (late) this.z = 1; ¦ say§(this.@); ¦ kept§[0] = this; ¦ if (late) { const o = kept§[0] ?? {}; CHANGE; }`,
);
const INSTANCES = formsOf(
  `new Made§(PARAMS) ¦ new Made§(PARAMS) ¦ new Made§(PARAMS) ¦ new (late && n & 1 ? Heir§ : Made§)(PARAMS) ¦ new Heir§(PARAMS) ¦ late ? Reflect.construct(Made§, [PARAMS], Base§) : new Made§(PARAMS)`,
);
/** "@" is a key of the object, and V a value for it. "%" may be another key. */
const USES =
  formsOf(`say§(o.@) ¦ say§(o.@) ¦ say§(o.%) ¦ o.@ = V ¦ o.@ = V ¦ say§(o.@ = V), say§(o.@) ¦ o.@ «+|-|*|??|&&»= V ¦ o.@«++|--» ¦ o.@ = other.% ¦ say§(o.m?.()) ¦ say§(o.g) ¦ o.s = V ¦ say§(o.base?.()) ¦ say§(o.h?.()) ¦ say§(o instanceof Base§)
  say§(o["@" + none]) ¦ o["@" + none] = V ¦ say§("%" in o) ¦ say§(Object.hasOwn(o, "%")) ¦ show§({ ...o«|, @: V|, z: 1» }) ¦ show§({ %: 1, ...o }) ¦ o = { ...o, @: V } ¦ { const { @: x = 7, ...rest } = o; say§(x), show§(rest); }
  show§(Object.«keys|values»(o)) ¦ for (const [k, x] of Object.entries(o)) say§(x) ¦ for (const k in o) say§(o[k]) ¦ for (const k of Object.keys(o)) other[k] = o[k] ¦ say§(JSON.stringify(o)) ¦ show§(Object.assign(«{}|other», o))
  say§(typeof o.@ === "«number|string|boolean|object»") ¦ say§(o.@ === «undefined|null|true|0|other.@») ¦ say§(o.@ ? 1 : 2) ¦ say§(o.@ «+|>>>|<» 1) ¦ for (const x of kept§) say§(x?.@) ¦ for (let k = 0; k < 3; k++) { say§(o.@); LATE; }
  o.@ = (() => { LATE; return V; })() ¦ say§(o.@ + { valueOf() { LATE; return 1; } } + o.@) ¦ { const x = o.@; same.@ = V; say§(o.@), say§(x); } ¦ [o, other] = [other, o] ¦ say§(JSON.stringify(o, (k, x) => { LATE; return x; }))`);
const CHANGES =
  formsOf(`o.@ = ODD ¦ o.@ = ODD ¦ o["@" + none] = ODD ¦ o.% = ODD ¦ o[«0|Symbol.iterator»] = 1 ¦ o.t = o.u = o.v = o.w = 2 ¦ delete o.@ ¦ delete o.@, o.@ = ODD ¦ Object.«freeze|seal|preventExtensions»(o) ¦ Object.assign(o, { @: ODD })
  Object.defineProperty(o, "%", { «value: ODD|get: () => 9|set: say§|writable: false|enumerable: false» }) ¦ Object.setPrototypeOf(o, «null|Base§.prototype|{ %: 8 }») ¦ Reflect.set({}, "@", ODD, o) ¦ new Proxy(o, {}).@ = ODD
  { const heir = Object.create(o); say§(heir.@), heir.@ = ODD, show§(heir); } ¦ new (class extends (function () { return o; }) { «@|#h|z» = ODD; })() ¦ say§(new «Map|WeakMap»([[o, 1]]).get(o)) ¦ show§(Object.getOwnPropertyDescriptor(o, "@"))
  HOLDER.«m|base|%» = () => 5 ¦ delete HOLDER.«m|g|base» ¦ Object.defineProperty(HOLDER, "%", { «set: say§|get: () => 6|value: 4», configurable: true }) ¦ Object.setPrototypeOf(HOLDER, «null|{ set %(x) { say§(x); } }|{ %: 3 }»)
  Bun.gc(true) ¦ show§(structuredClone(o)) ¦ fuel-- > 0 && Made§.call(o, 1, ODD, ODD) ¦ Made§.prototype = { %: 2 }`);

export function struct(random: Random): string {
  const { pick, chance, below } = random;
  const suffix = pick(["§", "§", `_${below(20)}`]);
  const keys = Array.from({ length: pick([1, 2, 2, 3, 3, 4, 5, 9, 18]) }, (_, n) => "abcdefijlpqrABCDEF"[n] + suffix);
  const usual = new Map(keys.map(key => [key, pick(USUAL)]));
  const valueOf = (key: string, odds: number) =>
    chance(odds) ? `(late ? ${pick(ODD)} : ${usual.get(key)})` : `(${usual.get(key)})`;
  const isClass = chance(0.55);
  function fill(form: string): string {
    const [key, other] = [pick(keys), chance(0.5) ? pick(keys) : pick(["m", "g", "s", "base", "z"])];
    const holes: Record<string, () => string> = {
      "@": () => key,
      "%": () => other,
      V: () => valueOf(key, 0.5),
      ODD: () => pick(ODD),
      CHANGE: () => fill(pick(CHANGES.filter(form => isClass || !/HOLDER|Made/.test(form)))),
      LATE: () => fill("if (late) { CHANGE; }"),
      HOLDER: () => pick(["Made§", "Made§", "Base§", "Heir§"]) + ".prototype",
      FIELDS: () => keys.join(", "),
      PARAMS: () => `n, ${keys.join(", ")}`,
      ARGS: () => `n, ${keys.map(key => valueOf(key, 0.3 / keys.length)).join(", ")}`,
      DECLARED: () => keys.map(key => key + pick([";", ";", " = 0;", " = null;"])).join(" "),
      STORES: () =>
        keys.map(key => `${chance(0.4 / keys.length) ? fill(pick(BETWEEN)) : ""} this.${key} = ${key};`).join(""),
      METHODS: () => fill("m() { return this.@; } get g() { return this.m(); } set s(x) { this.@ = x; }"),
    };
    return choose(random, form).replace(/[@%]|\b[A-Z]+\b(?!§)/g, hole => holes[hole]?.() ?? hole);
  }
  const uses = Array.from({ length: 2 + below(3) }, () => fill(pick(USES)));
  // Old objects that the stack does not point at get young values.
  if (chance(0.15))
    uses.push(
      fill(`{ const all = Array.from({ length: late ? 70 : 2 }, (_, n) => make§(ARGS)); if (late) Bun.gc(true); «|LATE;»
  all.forEach((o, n) => { «o.@ = V|o.@ = V|o.@ = V|o["@" + none] = V|Object.assign(o, { @: V })|if (late && n % 9 === 0) { CHANGE; }»; }); «|LATE;»
  if (late) far.hide(Array.from({ length: 500 }, (_, n) => [[-1], { x: -1 }, "junk" + n, () => -n]));
  for (const o of all) say§(o.@?.[0] ?? o.@?.x ?? o.@), say§(o.m?.()); }`),
    );
  const steps = [...uses, fill("LATE"), ...uses.filter(() => chance(0.6)), fill(pick(USES))];
  return (
    fill(`const kept§ = []; class Base§ { «|y = 1;» base() { return this.@; } }
function say§(x) { if (late) out += (typeof x === "number" ? x || 1 / x : typeof x === "string" ? x.replace(/\\(\\).*/s, "") : Object(x) === x ? typeof x : String(x)) + " "; }
function show§(o) { if (late) for (const k in o) say§(k), say§(o[k]); }
${isClass ? pick(CLASSES) + " class Heir§ extends Made§ { «|z = 2;|m() { return 0; }|set @(x) {}» }" : ""}
function make§(PARAMS) { ${isClass ? `return ${pick(INSTANCES)};` : pick(MAKERS)} }
function run§(n) { let o = make§(ARGS), other = make§(ARGS); const same = late ? o : other; «|kept§[n & 3] = o;|kept§[n & 3] = o;|far.hide(o);»\n`) +
    `${steps.map(step => (chance(0.5) ? `try { ${step}; } catch (e) { say§(e.name); }` : step + ";")).join("\n")}\n${fill("«show§(o), show§(other)|say§(o.@), say§(other.%)»")}; }`
  );
}
