// Cases for what code expects of prototypes: a chain of any length and make, a member at any level of it or at none, and hot uses
// from further down. After the training, that very member or the chain changes, at any level and by any means.

import { choose, formsOf, type Random } from "./program";

/** NEW inherits from OLD. The first few are the usual ones. */
const LINKS =
  formsOf(`class NEW extends OLD { MEMBER } ¦ class NEW extends OLD { constructor() { super(); this.OWN = 2; } MEMBER } ¦ class NEW extends OLD { OWN = 3; MEMBER }
  const NEW = (Base => class extends Base { MEMBER })(OLD); ¦ class NEW { OWN = 4; MEMBER } Object.setPrototypeOf(NEW.prototype, «OLD.prototype|Object.create(OLD.prototype)|new OLD()»);
  function NEW() { this.OWN = 5; } NEW.prototype = { __proto__: OLD.prototype, MEMBER }; ¦ function NEW() { this.OWN = 6; } Object.setPrototypeOf(NEW.prototype, OLD.prototype);`);
/** What some level has under the key "@", and its use. */
const MEMBERS =
  formsOf(`@() { return ID; } ~ o.@() ¦ @() { return this.a + ID; } ~ o.@«|?.|.call»(o) ¦ @() { return ID + (super.@?.() ?? 0); } ~ o.@() ¦ get @() { return ID; } ~ «o.@|o.@|(({ @: x }) => x)(o)»
  set @(x) { this.a = x + ID; } ~ (o.@ = 1, o.a) ¦ other() {} ~ «o.@|o.@|o.@?.()|"@" in o|o["@" + none]» ¦ other() {} ~ (o = MAKE, o.@ = 1, Object.hasOwn(o, "@") + " " + typeof o.@)
  other() {} ~ o instanceof CLASS ¦ other() {} ~ (() => { let k = 0; for (const _ in o) k++; return k; })() ¦ @() { return ID; } ~ MAKE.@() ¦ @() { return ID; } ~ o.through?.()`);
/** The language itself looks for these keys. */
const HOOKS = formsOf(
  `valueOf ~ o * 1 ¦ toString ~ "".concat(o) ¦ toJSON ~ JSON.stringify(o).length ¦ constructor ~ o.constructor === CLASS ¦ a ~ Object.hasOwn(MAKE, "a")`,
);
const CHANGES =
  formsOf(`HOLDER.@ = VALUE ¦ HOLDER["@" + none] = VALUE ¦ Object.assign(HOLDER, { @: VALUE }) ¦ Reflect.set(«HOLDER, "@", VALUE|{}, "@", VALUE, HOLDER») ¦ new Proxy(HOLDER, {}).@ = VALUE ¦ [HOLDER.@] = [VALUE]
  «Object|Reflect».defineProperty(HOLDER, "@", { «value: VALUE|get: () => VALUE|set: see§|writable: false|enumerable: true», configurable: true }) ¦ HOLDER.__define«G|S»etter__("@", () => VALUE) ¦ delete HOLDER«.@|["@" + none]»
  Object.defineProperties(HOLDER, { @: { value: VALUE, writable: true, enumerable: true } }) ¦ new (class extends (function () { return HOLDER; }) { @ = VALUE; })() ¦ Object.freeze(HOLDER) ¦ put§(HOLDER, VALUE)
  Object.setPrototypeOf(HOLDER, PARENT) ¦ HOLDER.__proto__ = PARENT ¦ { const h = HOLDER; Object.setPrototypeOf(h, { __proto__: Object.getPrototypeOf(h) }); see§(use§(o)); Object.getPrototypeOf(h).@ = VALUE; }
  { const h = HOLDER; for (let k = 0; k < «9|200|5000»; k++) h["z" + k] = k«|, delete h["z" + k]»; h.@ = VALUE; } ¦ { const h = HOLDER; for (let k = 0; k < «9|5000»; k++) h.spare = k, delete h.spare; h.@ = VALUE; }`);
const RUNS = formsOf(
  `LATE see§(use§(o)); ¦ see§(USE); LATE see§(USE); ¦ for (let k = 0; k < 4; k++) { see§(USE); if (k === 1) LATE } ¦ LATE for (const o of [MAKE, old§]) see§(use§(o));`,
);

export function lineage(random: Random): string {
  const { pick, chance, below } = random;
  const depth = pick([1, 2, 3, 3, 4, 4, 5, 6, 9, 14 + below(5)]);
  const [key, hookUse] = chance(0.15) ? pick(HOOKS).split(" ~ ") : [pick(["k§", "k§", "k"])];
  const [member, use] = hookUse
    ? [key !== "constructor" ? "«@|other»() { return ID; }" : "", hookUse]
    : pick(MEMBERS).split(" ~ ");
  const [levels, isUsual, spelling] = [[below(depth), below(3 * depth)], chance(0.7), choose(random, use)];
  let next = 0;
  const holes: Record<string, () => string> = {
    ID: () => `${10 * ++next}`,
    CLASS: () => `L${chance(0.4) ? levels[0] : below(depth)}_§`,
    MAKE: () => `new L${chance(0.85) ? depth - 1 : below(depth)}_§()`,
    HOLDER: () => `«CLASS.prototype|CLASS.prototype|far.hide(CLASS).prototype|above§(o, ${1 + below(depth)})»`,
    VALUE: () => "«() => ID|() => ID|function () { return this.a - ID; }|ID|undefined»",
    PARENT: () => "«null|{ @: VALUE }|{ set @(x) {} }|L0_§.prototype|new Proxy({ @: VALUE }, {})»",
    USE: () => spelling,
    LATE: () => `if (late) { if (n & 1) { ${pick(CHANGES)}; } else { ${pick(CHANGES)}; } }`,
  };
  const fill = (form: string): string =>
    choose(random, form).replace(/@|\b[A-Z]+\b/g, hole =>
      hole === "@" ? key : holes[hole] ? fill(holes[hole]()) : hole,
    );
  const through = use.includes("through") ? "through() { return «this|super».@(); }" : "";
  const classes = Array.from({ length: depth }, (_, n) =>
    (n ? pick(isUsual ? LINKS.slice(0, 3) : LINKS) : "class NEW { constructor() { this.a = 1; } MEMBER }")
      .replace("MEMBER", levels.includes(n) ? member : through)
      .replaceAll("NEW", `L${n}_§`)
      .replaceAll("OLD", `L${n - 1}_§`)
      .replace("OWN", "f" + n),
  );
  return fill(`${classes.join("\n")}
function above§(o, k) { for (let p; k-- && (p = Object.getPrototypeOf(o)) && p !== Object.prototype; ) o = p; return o; }
let old§«|| = MAKE»; function use§(o) { return USE; } function put§(o, x) { o.@ = x; }
function run§(n) { old§ ??= MAKE; put§({ «|@: 1» }, n); let o = «old§|MAKE|far.hide(old§)|far.hide(MAKE)»; ${pick(RUNS)} }`);
}
