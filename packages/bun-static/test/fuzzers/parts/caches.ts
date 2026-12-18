// Many accesses, each trained on one kind of object. At run time, random episodes use them between changes of objects and prototypes.

import { writeFileSync } from "node:fs";
import { build, counts, firstDifference, run, scratch } from "./batch";
import { randomFrom } from "./programs";

const KEYS = "a b c m g z a m length name size get has push toString valueOf constructor prototype then".split(" ");
/** K and L are keys. `x` is a value, and `k` the key K, which may be a new string. */
const ACCESSES = `
  o.K ¦ o.K ¦ o.K ¦ o?.K?.L ¦ o[k] ¦ o[0] ¦ o.K(x) ¦ o.K(x) ¦ o.K(id(x)) ¦ o[k](x) ¦ o.K?.() ¦ [o.K, meddle(), o.K] ¦ o.K(meddle()) ¦ (o.K = (meddle(), x)) ¦ (o.K = x) ¦ (o.K = x) ¦ (o.K = 1) ¦ (o[k] = x) ¦ (o[1] = x)
  (o.K = x, o.L = 2, o.K) ¦ (o.K ??= x) ¦ (typeof o.K === "number" && o.K++) ¦ "K" in o ¦ k in o ¦ Object.hasOwn(o, "K") ¦ delete o.K ¦ delete o[k] ¦ o instanceof A ¦ o instanceof F ¦ x instanceof o
  keep({ ...o }) ¦ keep({ K: 1, ...o }) ¦ keep({ ...o, K: x }) ¦ keep({ ...o, K: x, L: 2 }) ¦ keep({ ...o, ...x }) ¦ keep({ ...o, get K() { return 5; } }) ¦ keep({ ...o, ...(x && { K: x }) }) ¦ keep({ K: x, [k]: 1, L: 2 })
  (({ K: v, ...rest }) => [v, keep(rest)])(o) ¦ Object.assign(o, { K: x, L: 3 }) ¦ keep(Object.assign({}, o)) ¦ Object.keys(o).join() ¦ Object.keys(o).length ¦ Object.values(o) ¦ Object.entries(o).flat() ¦ keep(Object.create(o))
  { let s = ""; for (const p in o) s += p; return s; } ¦ { let s = ""; for (const p of Object.keys(o)) s += p + typeof o[p] + meddle(); return s; } ¦ { for (const p in o) return p; }
  { for (let n = 0, s = 0; ; n++) if ((s = o.K), n === 2) return s; else meddle(); } ¦ keep(new A(x)) ¦ keep(new B(x)) ¦ keep(new F(x)) ¦ keep(Reflect.construct(A, [x], F)) ¦ new Stamp(o) ¦ Stamp.read(o) ¦ Reflect.get(o, "K", x) ¦ Reflect.set(o, "K", 4, x)
  JSON.stringify(o) ¦ o.get("a") ¦ o.set("a", x) ¦ o.includes(x) ¦ o.map(v => x) ¦ o.slice(1) ¦ o.test("aa") ¦ Object.hasOwn(o, "lastIndex") && o instanceof RegExp && o.lastIndex++ ¦ [...o]`
  .trim()
  .split(/\s*[¦\n]\s*/);

const PROGRAM = String.raw`
let state, trace, pool, numbers, pending, garbage, A, B, F, P;
const below = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const seedWith = (a, b) => ((state = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b)), (state ^= state >>> 15));
const id = x => x;
const keep = o => (pool[3 + below(3)] = o);
function text(x, isOuter) {
  if (Object(x) !== x) return typeof x === "string" ? x.slice(0, 60) : String(x);
  if (!numbers.has(x)) numbers.set(x, numbers.count++);
  if (!isOuter || typeof x === "function") return "#" + numbers.get(x);
  const describe = (key, d = Object.getOwnPropertyDescriptor(x, key)) =>
    String(key) + +d.enumerable + +d.configurable + +d.writable + ":" + text(d.value);
  return text(x) + "{" + (shared.has(x) ? "" : Reflect.ownKeys(x).slice(0, 12).map(key => describe(key))) + "}";
}
const shared = new Set([Object, Array, Map, Set, Function, RegExp, String, Number, Boolean, Date, Uint8Array].map(C => C.prototype));
function meddle() {
  const change = pending;
  pending = undefined;
  if (change) try { change(); } catch { trace += "refused "; }
}
function first() { return 1; }
function second() { return 2; }
class Same { constructor(o) { return o; } }
class Stamp extends Same { z = 1; c = 2; static read(o) { return o.z; } }
class Fixed { a = 1; #p = 2; b = 2; m() { return this.#p; } get g() { return this.a; } set g(x) { this.a = x; } }
for (const f of [first, second, Fixed]) shared.add(f.prototype);
function newClasses() {
  A = class { constructor(x) { this.a = x; this.b = 2; } m() { return this.a; } get g() { return this.b; } set g(x) { this.b = x; } static m() { return 7; } };
  B = class extends A { c = 3; z; m() { return super.m(); } };
  F = function (x) { this.a = 1; this.c = x; };
  F.prototype.m = first;
  P = Object.create({ m: second, b: "far", get g() { return 8; } });
}
const grown = (o, count) => { for (let n = 0; n < count; n++) o["k" + n] = n; return o; };
const MAKERS = [
  () => ({ a: 1, b: 2 }), () => ({ b: 1, a: 2, m: first }), () => ({}), () => ({ a: 1, b: 2, c: 3, get g() { return this.a; }, m() { return this.b; }, z: 6 }),
  () => new A(1), () => new B(2), () => new F(3), () => new Fixed(), () => Object.create(P), () => Object.assign(Object.create(null), { a: 1, m: first }),
  () => Object.assign(grown({}, 9), { a: 1, m: second }), () => Object.assign(grown({ b: 1 }, 245), { a: 1 }), () => JSON.parse('{"a":1,"b":2}'), () => ({ length: 2, name: "n", size: 1, lastIndex: 0, get: first }),
  () => [1, 2], () => Object.assign([1], { a: 1, m: first }), () => new Map([["a", 1]]), () => new Set([1]), () => () => state && 1, () => B, () => /a/g, () => "ab", () => 5, () => new Uint8Array(2), () => new Proxy({ a: 1 }, {}),
];
const value = () => pick([() => below(4), () => "s" + below(3), () => first, () => second, () => undefined, () => ({ a: 9 }), (n = below(3)) => () => n, () => pick(pool)])();
const getter = x => function () { return (trace += "get " + text(this) + " "), meddle(), x; };
const setter = () => function (x) { (trace += "set " + text(this) + text(x) + " "), meddle(); };
const CHANGES = {
  store: (o, k) => (o[k] = value()),
  remove: (o, k) => delete o[k],
  define: (o, k) => Object.defineProperty(o, k, { value: value(), writable: !below(2), enumerable: !below(2), configurable: true }),
  accessor: (o, k) => Object.defineProperty(o, k, { get: pick([getter(value()), first, undefined]), set: pick([setter(), undefined]), configurable: true }),
  attribute: (o, k) => Object.defineProperty(o, k, { [pick(["writable", "enumerable", "configurable"])]: !below(3) }),
  close: o => pick([Object.freeze, Object.seal, Object.preventExtensions])(o),
  inherit: (o, k) => Object.setPrototypeOf(o, pick([null, P, A.prototype, F.prototype, Object.prototype, Array.prototype, Map.prototype, { [k]: value() }, new Proxy({ [k]: 3 }, {})])),
  insert: (o, k) => Object.setPrototypeOf(o, { __proto__: Object.getPrototypeOf(o), [k]: value() }),
  grow: o => grown(o, pick([1, 5, 60, 250])),
  empty: o => Object.keys(o).forEach(key => delete o[key]),
  element: o => (o[below(3)] = value()),
  replace: (o, k) => (F.prototype = { [k]: value() }),
  classes: newClasses,
  churn() { if (!below(8)) for (let n = 0; n < 1200; n++) garbage = [{ ["u" + (state + n) % 90000]: n }, () => n]; },
};
const attempt = (site, o, x) => site.run(o, x, below(2) ? site.key : (site.key + below(2)).slice(0, -1));
function episode(seed, isSkipped) {
  seedWith(seed, -1);
  newClasses();
  [trace, pending, numbers] = ["", undefined, Object.assign(new WeakMap(), { count: 0 })];
  const lead = pick(SITES);
  const sites = [lead, lead, pick(byKey.get(lead.key)), pick(byKey.get(lead.key)), pick(SITES)];
  pool = [...sites, lead].map(site => MAKERS[site.maker]());
  for (let step = 0; step < 40; step++) {
    if (isSkipped(step)) continue;
    seedWith(seed, step);
    const [n, kind] = [below(5), below(10)];
    const [site, at] = [sites[n], below(2) ? n : below(6)];
    try {
      if (kind < 6) {
        trace += "; " + site.name + " of " + at + " ";
        if (below(2)) attempt(site, pool[at], value());
        const result = attempt(site, pool[at], value());
        trace += "= " + text(result, true);
      } else if (kind < 7) (trace += "; new " + site.maker + " at " + at), (pool[at] = MAKERS[site.maker]());
      else {
        let [o, up] = [pool[at], 0];
        for (let p; below(2) && (p = Object.getPrototypeOf(o)) && !shared.has(p); up++) o = p;
        const [name, key, isLater] = [pick(Object.keys(CHANGES)), below(4) ? site.key : pick(SITES).key, !below(4)];
        trace += "; " + [name, key, "of", at, "up", up, isLater ? "later" : ""].join(" ");
        // An element of the prototype of an array ends the fast paths of all arrays.
        if (name === "element" && up && seed < 25000) continue;
        pending = () => CHANGES[name](o, key);
        if (!isLater) meddle();
      }
    } catch (error) {
      // A cycle is found a round or two later.
      if (site.name.startsWith("JSON") && kind < 6) return "cyclic";
      trace += "threw " + error.name;
    }
  }
  return sites.map(site => site.maker) + trace + "; " + pool.map(o => text(o, true));
}
const byKey = Map.groupBy(SITES, site => site.key);
if (String(Object) !== "source") Function.prototype.toString = () => "source";
for (const f of [first, second]) Object.freeze(f);
const [from, count, ...skipped] = process.argv.slice(2).map(Number);
if (!count)
  for (const site of SITES) {
    (state = 1), (pool = []), newClasses();
    for (let n = 0; n < site.rounds; n++)
      try { attempt(site, MAKERS[(site.maker + (n % site.kinds)) % MAKERS.length](), 1); } catch { if (n > 20) break; }
  }
for (let seed = from; seed < from + count; seed++) console.log(episode(seed, step => skipped.includes(step)));
`;

export async function fuzzCaches(seed: number, flags: string[], profiles: boolean) {
  using directory = scratch();
  const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  // Each program has its favorites, so that their rare cases meet.
  const [favorites, favoriteKeys] = [
    ["o.K", pick(ACCESSES), pick(ACCESSES), pick(ACCESSES)],
    ["g", "a", pick(KEYS)],
  ];
  const sites = Array.from({ length: 2500 }, () => {
    const [key, other] = [pick(pick([favoriteKeys, KEYS.slice(0, 6), KEYS])), pick(KEYS.slice(0, 6))];
    let name = pick(pick([favorites, ACCESSES]))
      .replace(/\bK\b/g, key)
      .replace(/\bL\b/g, other);
    // That may be `Function`.
    if (key === "constructor" && /(constructor|\[k\])(\?\.)?\(/.test(name)) name = "o.constructor";
    const facts = { name, key, maker: Math.floor(random() * pick([10, 25])), kinds: pick([1, 1, 2, 5, 9]) };
    return `{ ${JSON.stringify({ ...facts, rounds: pick([0, 3, 20, 120, 250, 1100]) }).slice(1, -1)}, run: (o, x, k) => ${name} },\n`;
  });
  writeFileSync(source, `// @bun\nconst SITES = [\n${sites.join("")}];\n${PROGRAM}`);
  for (const more of profiles
    ? [
        ["--record", profile],
        ["--profile", profile],
      ]
    : [[]]) {
    const error = (await build(source, exe, ["--no-bundle", ...flags, ...more])) || (await run([exe])).errors;
    if (error) throw new Error(error);
  }
  const linesOf = async (cmd: string[], ...numbers: number[]) => {
    const { out, errors, code } = await run([...cmd, ...numbers.map(String)], { BUN_JSC_useJIT: "0" }, 120);
    return (out + (code ? `!${code} ${errors.slice(0, 400).replaceAll("\n", " ")}` : "")).split("\n");
  };
  const engines = [[process.execPath, source], [exe], [Bun.which("node") ?? process.execPath, source]];
  async function differences(...numbers: number[]) {
    const [expected, actual] = [await linesOf(engines[0], ...numbers), await linesOf(engines[1], ...numbers)];
    const wrong = actual.flatMap((line, n) => (n < expected.length - 1 && line !== expected[n] ? n : []));
    const second = wrong.length ? await linesOf(engines[2], ...numbers) : [];
    return wrong
      .filter(n => second[n] === expected[n] || actual[n][0] === "!" || void counts.disputed++)
      .map(n => ({ n, text: `${expected[n].replace(/;[^;]*$/, "")}\n${firstDifference(expected[n], actual[n])}\n` }));
  }
  const episodes = Math.ceil((flags.includes("--check") ? 6000 : 30000) / Number(process.env.SLOWER ?? 1));
  const found = (await differences(0, episodes)).slice(-6);
  counts.episodes += episodes;
  for (const finding of found)
    for (let [step, skipped] = [39, [] as number[]]; step >= 0; step--) {
      const [still] = await differences(finding.n, 1, ...skipped, step);
      if (still) (skipped.push(step), (finding.text = still.text));
    }
  return found.map(({ n, text }) => ({ seed: `${seed}-${n}`, text: `${flags.join(" ")} ${text}` }));
}
