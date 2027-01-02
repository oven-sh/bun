// Cases for types/program.ts in which the solver misses a store, as its real mistakes do. All that follows from that is wrong too.
// So "v" is not what the solver believes, or has changed behind its back. It then meets a new object "o", which may have an owner.

import { choose, formsOf, type Random } from "../types/program";

/** For BUN_STATIC_PLANT_BLINDNESS. */
export const KEY = "unseen";
/** They keep all that they get, and "review" looks at that once the function has returned. */
export const SPIES = `const spies = (() => { try {
  const kept = [], keep = function (...all) { kept.push(this, ...all); return 1; };
  const NAMES = [..."includes indexOf push map forEach some has get set add delete test exec startsWith join slice call next m toString valueOf toJSON".split(" "), Symbol.replace, Symbol.split, Symbol.match, Symbol.hasInstance];
  const arm = x => { for (const key of NAMES) Reflect.defineProperty(x, key, { value: keep }); return x; };
  const trap = x => { for (const key of ["a", 0]) Reflect.defineProperty(x, key, { get: keep, set: keep }); return x; };
  const spy = x => new Proxy(x, { get: (_, key) => (keep(key), key === "then" || key === Symbol.iterator ? undefined : keep), set: (_, key, x) => keep(key, x), has: (_, key) => keep(key), apply: (_, self, all) => keep(self, ...all) });
  const values = [() => keep, () => keep.bind(), () => x => x, () => arm({}), () => arm([1]), () => arm(new Map()), () => arm(new Set()), () => arm(/s/), () => arm(() => 1), () => trap({}), () => spy({}), () => spy([]), () => spy(keep),
    () => kept, () => kept[kept.push({}) - 1], () => kept[kept.push(new Map()) - 1], () => "a", () => "__proto__", () => "toString", () => 0.5, () => -1, () => 1e300, () => null, () => undefined, () => true, () => 1n, () => Symbol.iterator];
  const changes = [arm, x => { for (let n = 1; n < 70; n++) x[-n] = n; arm(x); }, x => { x.constructor = { [Symbol.species]: function () { return kept[kept.push([]) - 1]; } }; }, trap, x => Object.setPrototypeOf(x, arm({})), x => Object.setPrototypeOf(x, spy({})), x => { delete x.a; x[0] = x.b = keep; }, Object.freeze];
  const show = (x, depth) => typeof x === "string" ? x : Object(x) !== x ? String(x) : !depth ? typeof x : x instanceof Map ? show([...Map.prototype.entries.call(x)].flat(), depth) : Object.keys(x).map(key => show(Object.getOwnPropertyDescriptor(x, key).value, depth - 1)) + typeof x;
  function churn(n) { const a = [n, n, n], o = { a, n }, s = "churn" + n + none; return a.map(x => x + o.n).length + s.charCodeAt(0); }
  throw { value: n => values[n % values.length](), change(x, n) { if (Object(x) === x) changes[n % changes.length](x); }, review(result) { churn(7), out += show([result, ...kept.splice(0)], 3); } };
} catch (all) { return all; } })();`;

/** What the solver believes, and what a program does with that. */
const USES = Object.entries({
  "«x => 1|x => typeof x|function () { return 1; }»": `v(o) ¦ v(1, o) ¦ v(1, 2, 3, 4, o) ¦ v.call(o) ¦ v.call(0, o) ¦ v?.(o) ¦ v(...[o]) ¦ [o].«map|filter|some|forEach|find»(v)?.length
    [o, o].«sort|reduce»(v).length ¦ ({ m: v, o }).m() ¦ o instanceof v ¦ Array.from([o], v).length ¦ text.replace(/s/, v).length ¦ JSON.stringify(o, v) ¦ (() => v(o))() ¦ (f => f(o))(v)`,
  "«[1, 2]|['s']|[]»": `v.«includes|indexOf»(o) ¦ v.«map|some|forEach|filter»(x => x === o)?.length ¦ v.«map|some»(@x => x === o) ¦ v.map(«|@»x => o).length ¦ v.includes(@o) ¦ v?.includes(o) ¦ v.join(text) ¦ v.push(o)
    v[0] ¦ v.length ¦ (v[0] = n) ¦ [...v, o].length ¦ (([x]) => x)(v) ¦ new Set(v).has(o) ¦ v.slice().push(o) ¦ v.map(x => x).includes(o) ¦ [v, o].flat().length ¦ JSON.stringify(o, v) ¦ [].includes.call(v, o) ¦ [].map.call(v, x => x === o).length`,
  "«new Map|new Set»":
    "v.«has|delete»(«o|text|@o») ¦ v.get?.(o) ¦ v.size ¦ [...v, o].length ¦ v.forEach(x => o) ¦ new Map(v).has(o) ¦ Array.from(v, x => x === o).length",
  "«/s/|/(s)/g»":
    "!v.«test|exec»(«text|@text|o») ¦ text.«replace|split|match»(v«|, 'x'|, x => typeof o»)?.length ¦ v.lastIndex",
  "«'s'|'s' + n»": `v.«startsWith|includes|indexOf»(«o|text») ¦ v.length ¦ v.charCodeAt(0) ¦ text.«replace|split|includes»(v«|, v|, x => typeof o»).length ¦ v.replace(/s/, x => typeof o) ¦ (v + text).length
    (v.a = o, 1) ¦ (o.«toString|join|toJSON|__proto__» = v, [o + '', JSON.stringify(o)]) ¦ [o].join(v) ¦ v «===|<|==» text ¦ (o[text] = v, o + '') ¦ v ? 1 : 2`,
  "«1|n|n / 2»":
    "o[v] ¦ ({ a: o })[v] ¦ [o][v] ¦ (o[v] = spies.value(«0|3|9»), o.a, o + '') ¦ v «+|*|<|&|%» n ¦ [1, 2][v] ¦ text.charCodeAt(v) ¦ ++v ¦ (v.a = o, 1) ¦ (x => x + 1)(v)",
  "«undefined|null|n > 1|false»":
    "v?.(o) ¦ v?.m?.(o) ¦ v && spies.value(0)(o) ¦ JSON.stringify(o, v) ¦ [o, o].sort(v ? v : undefined).length ¦ Array.from([o], v).length ¦ !v ¦ v ?? 1 ¦ v === true",
  "«{ a: 1, b: 's', m(x) { return 1; } }|new Some§»":
    "v.«a|b|c» ¦ v.b.length ¦ v.m(«o|@o») ¦ v[text] ¦ text in v ¦ (v.a = n) ¦ Object.«keys|values»(v).length ¦ ({ ...v, o }) + '' ¦ Object.hasOwn(v, text)",
  "Some§": "new v(o).a ¦ o instanceof v ¦ new v().m(o) ¦ (x => (x.a = o, x.b))(new v())",
  "(function* () { yield 1; })()": "v.next(o).done ¦ [...v, o].length",
}).flatMap(([believed, uses]) => formsOf(uses).map(use => [believed, use]));
const OWNED = formsOf("{ a: n, b: text } ¦ [n, text] ¦ text + n ¦ () => n ¦ [{ a: n }] ¦ new Set([n])");
/** How the value gets to its use. */
const ROUTES = formsOf(`function use§(v, n) { BODY } const go§ = n => use§(get§(n), n);
  function go§(n) { let v = get§(n); BODY }
  function go§(n) { let v = get§(n); return far.hide(() => { BODY })(); }
  function go§(n) { for (let v of [get§(n)]) { BODY } }
  function use§({ v }, n) { BODY } const go§ = n => use§({ v: get§(n) }, n);
  let last§; function use§(n) { let v = last§; BODY } const go§ = n => (last§ = get§(n), use§(n));
  function use§(v, o, n, text) { CHANGE return USE; } function go§(n) { MAKE return use§(get§(n), o, n, text); }
  async function go§(n) { let [v] = await [get§(n)]; BODY }
  function* use§(v, n) { yield; BODY } function go§(n) { const it = use§(get§(n), n); return it.next(), it.next().value; }`);

export function swap(random: Random) {
  const { pick, below, chance } = random;
  const [[believed, use], route] = [pick(USES).map(form => choose(random, form)), pick(ROUTES)];
  // The method of a sealed built-in may be read before or after its arguments, so that has no one result.
  const isInArgument = use.includes("@");
  const isChanged = isInArgument || (/^[[/{]|new/.test(believed) && chance(0.4));
  const code = route
    .replace("BODY", "MAKE CHANGE return USE;")
    .replace("MAKE", `const text = "s" + n + none, o = ${pick(OWNED)};`)
    .replace("CHANGE", isChanged && !isInArgument ? "change§(v);" : "")
    .replace("USE", use.replace(/@([^)]*)/, "(change§(v), $1)"));
  return `class Some§ { a = 1; b = "s"; m(x) { return 1; } }
function get§(n) { const box = { ${KEY}: ${believed} }; if (late) ${isChanged ? "" : `box.${KEY} = spies.value(${below(chance(0.5) ? 16 : 999)})`}; return box.${KEY}; }
function change§(v) { const box = { ${KEY}: far.hide({}) }; if (late) box.${KEY} = v, spies.change(box.${KEY}, ${below(999)}); }
${code}
async function run§(n) { let result; try { result = ${route.startsWith("async") ? "await " : ""}go§(n); } catch { result = "throws"; } spies.review(result); ${isInArgument ? 'out = "";' : ""} }`;
}
