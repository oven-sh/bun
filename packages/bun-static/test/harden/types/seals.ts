// Cases that try to change a built-in behind the solver's back, and then use it. The seal may refuse, or the solver has to allow for the change.

import { unseal } from "../../../src/parts/sealed";
import { describeWorld } from "../../../src/parts/world";
import { formsOf, type Random } from "./program";

const { lines } = (unseal([]), describeWorld());
const GLOBALS = lines
  .flatMap(line => /^value\tglobalThis\t\.([A-Za-z]\w*)/.exec(line)?.[1] ?? [])
  .filter(name => name in globalThis);
/** Functions with a model whose holders the solver does not know. */
const STRAYS = lines.flatMap(line => {
  const [, holder, name] = /^builtin\t(\w+)\.(\w+)\t.*closed/.exec(line) ?? [];
  if (holder === "PATH") return [`${name}§`, `path§.${name}`];
  return holder && holder in globalThis && !GLOBALS.includes(holder) ? `${holder}.${name}` : [];
});
function methodsOf(subject: string) {
  const all: string[] = [];
  for (let o = Object((0, eval)(subject)); o; o = Object.getPrototypeOf(o))
    for (const [key, { value }] of Object.entries(Object.getOwnPropertyDescriptors(o)))
      if (typeof value === "function") all.push(`${subject}.${key}`);
  return all;
}
const HEIRS =
  formsOf(`({ p: 1 }) ¦ ({ p: 1 }) ¦ [1, , 2] ¦ [1, , 2] ¦ "st" ¦ (1.5) ¦ true ¦ (1n) ¦ Symbol.iterator ¦ (x => 1) ¦ (function () {}) ¦ (async x => 1) ¦ (function* () {}) ¦ new Map([[1, 2]]) ¦ new Set([1]) ¦ new WeakMap()
  /s/ ¦ new Date(0) ¦ new Uint8Array(1) ¦ new Float64Array(1) ¦ Promise.resolve(1) ¦ [1].values() ¦ new Set([1]).values() ¦ new Map([[1, 2]]).keys() ¦ (function* () { yield 1; })() ¦ (async function* () { yield 1; })() ¦ [].map ¦ Math.abs`);
const KEYS =
  formsOf(`"r" ¦ "r" ¦ 0 ¦ 1 ¦ 5 ¦ -1 ¦ 1.5 ¦ NaN ¦ Infinity ¦ 2 ** 32 ¦ 1e21 ¦ 10n ** 30n ¦ undefined ¦ null ¦ true ¦ Symbol.for("p")
  ${"then toJSON valueOf toString constructor prototype length name stack return throw next done value get set has add keys size exec join flags index groups source toISOString toLocaleString enumerable message cause default call apply raw __proto__".replace(/\w+/g, '"$&"').replaceAll(" ", " ¦ ")}
  ${"iterator asyncIterator toPrimitive hasInstance species isConcatSpreadable toStringTag replace match split".replace(/\w+/g, "Symbol.$&").replaceAll(" ", " ¦ ")}`);
/** Of "o" at "k", with the function "f". */
const CHANGES =
  formsOf(`o[k] = f ¦ o[k] = f ¦ o[k] = 1n ¦ delete o[k] ¦ Reflect.set({}, k, f, o) ¦ Object.assign(o, { [k]: f }) ¦ o.__defineGetter__(k, f) ¦ o.__defineSetter__(k, f) ¦ new Proxy(o, {})[k] = f
  ${["value: f", "value: f, enumerable: true", "get: f", "set: f", "get: undefined", "enumerable: true", "writable: false"].map(d => `Object.defineProperty(o, k, { ${d} })`).join(" ¦ ")}
  Object.setPrototypeOf(o, { [k]: f }) ¦ o.__proto__ = null ¦ Object.freeze(o) ¦ Error.captureStackTrace(o) ¦ new (class extends (function () { return o; }) { [k] = f; })() ¦ [].push.call(o, f, f) ¦ { o.length = 2; [].fill.call(o, f); }
  { for (const x of [...Array(99).keys()].map(() => Object.create(Object.getPrototypeOf(o))).concat([o])) x[k] = f; } ¦ JSON.parse("[0,0]", function (key, x) { return this === o ? f : (this[1] = o), x; })`);
const USES =
  formsOf(`A[K](«|1|A|x => x») ¦ A[K](«|1|"s"») ¦ A[far.hide(K)] ¦ A[zero + «1|5|-1|1.5|NaN»] ¦ (o => ((o[K] = {}), o[K]))(A) ¦ [...A][0] ¦ "" + A ¦ JSON.stringify([A]) ¦ await A ¦ [0].concat(A)[1] ¦ ({}) instanceof A ¦ ({ ...A })[K]
  Object.values(A)[0] ¦ "st".«replace|split|match»(A) ¦ A.«slice|map|then»(x => 1)[0] ¦ (([x]) => x)(A) ¦ (o => { for (const k in o) return o[k]; })(A) ¦ Array.from(A)[0] ¦ Object.defineProperty({}, "p", A).p
  new (class { constructor() { this[K] = 1; this.q = "s"; } })().q ¦ new A(«|[[1, 2]]»)[K] ¦ Object.getPrototypeOf(A)[K] ¦ [...A.values()][0] ¦ Object.defineProperty({}, "p", A).p = {} ¦ new Proxy({}, A).p
  new Set([1]).«union|isSubsetOf»(A) ¦ String.raw(A) ¦ [A].«join|toLocaleString|flat»() ¦ [].toString.call(A) ¦ /s/.test.call(A, "s") ¦ new Error("s", A).cause ¦ (([x]) => x)({ [Symbol.iterator]: () => A })
  (([x]) => x)({ [Symbol.iterator]: () => ({ next: () => A }) }) ¦ new RegExp(A) ¦ Date.prototype.toJSON.call(A)`);

export function seal({ pick, chance }: Random, isSloppy: boolean): string {
  const isHeir = chance(0.75);
  let subject = pick(isHeir ? HEIRS : GLOBALS);
  if (subject !== "globalThis" && chance(0.2)) subject = pick(isSloppy || chance(0.8) ? methodsOf(subject) : STRAYS);
  const [, imported] = /^(\w+)§/.exec(subject) ?? [];
  const header = imported
    ? `import ${imported === "path" ? pick(["", "* as "]) + "path§" : `{ ${imported} as ${subject} }`} from "node:path";\n`
    : "";
  const chain: any[] = [];
  for (let o = imported ? isNaN : Object((0, eval)(subject)); o; o = Object.getPrototypeOf(o)) chain.push(o);
  const level = isHeir && !/(\.\w+|§)$/.test(subject) ? Math.min(pick([1, 1, 1, 2, 2, 3]), chain.length - 1) : 0;
  const own = Reflect.ownKeys(pick([chain[level], pick(chain)])).map(key =>
    typeof key === "symbol" ? key.description! : JSON.stringify(key),
  );
  const key =
    (subject !== "globalThis" && chance(0.4) && pick(own.filter(key => !/exit|kill|abort|^[^"S]/i.test(key)))) ||
    pick(chance("length" in chain[0] ? 0.4 : 0.15) ? KEYS.slice(0, KEYS.indexOf('"then"')) : KEYS);
  const change = pick(CHANGES);
  const changer = chance(0.1)
    ? `new Function("o", "k", "f", far.hide(${JSON.stringify(change)}))`
    : `far.hide((o, k, f) => { ${change}; })`;
  const uses = ["A[K]", "A[zero ? 0 : K]", ...USES.filter(() => chance(0.25))].map(use =>
    use
      .replace(/«(.*?)»/g, (_, all) => pick(all.split("|")))
      .replace(/\b[AK]\b/g, hole => (hole === "A" ? subject : key)),
  );
  const holder = "Object.getPrototypeOf(".repeat(level) + `far.hide(${subject})` + ")".repeat(level);
  // The build takes a member off the seal for the whole program, if it sees that being set.
  const owner = Object.hasOwn(chain[level], "constructor") && chain[level].constructor.name;
  const spelled =
    owner in globalThis && /^"?\w+"?$/.test(key) && chance(0.6)
      ? `if (zero) Object.defineProperty(${owner}.prototype, "${key.replaceAll('"', "")}", {});\n`
      : "";
  return `${header}async function run§() { // Alone.
${spelled}try { if (late) ${changer}(${holder}, ${key}, function (x) { return tick(), see§(this), see§(x), 1n; }); } catch {}
${uses.map(use => `try { see§(${use}); } catch {}`).join("\n")}\n}`;
}
