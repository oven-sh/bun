// Cases for the solver's rules and models, which are grown by experiment.
//
// One starts as a few operations: any built-in that world.ts describes, or some syntax. This runs it, sees which keys are looked up in its
// objects, and gives them hooks there, and so on for what those return. So it gets deep into protocols that nobody has listed.
// At last the case reads whatever has really turned up somewhere. It stays small, since one escape would hide a missing rule.

import { unseal } from "../../../src/parts/sealed";
import { describeWorld } from "../../../src/parts/world";
import TEXT from "./probes.txt";
import { bundlerHelpers, FAR, sectionsOf, type Random } from "./program";

const FORMS = sectionsOf(TEXT);
const words = (text: string) => text.split(" ");
const PRIMITIVES = words("primitive string number boolean symbol bigint");
const EXOTICS = words(
  "map set weakMap weakSet regexp date typed iterator generator asyncGenerator promise other class",
);
const KINDS: Record<string, string[]> = {
  O: ["object"],
  L: ["array"],
  F: ["function"],
  C: ["class"],
  D: ["descriptor"],
  G: ["regexp"],
  T: ["string"],
  P: words("promise promise object"),
  I: words("array array array object object object object set map string iterator generator asyncGenerator typed"),
};
/** How many of the first forms are ordinary. */
const PLAIN_FORMS: Record<string, number> = {
  object: 5,
  array: 6,
  function: 8,
  class: 4,
  map: 3,
  set: 2,
  regexp: 3,
  typed: 3,
  promise: 4,
};
/** What most things of a kind have. */
const OWN_KEYS: Record<string, string[]> = {
  object: words('"p" "p" "p" "q" "q" "r" 0'),
  crowd: words('"p" "k0"'),
  other: words('"p" "default"'),
  array: words('0 0 1 1 2 "length"'),
  function: words('"name" "length" "prototype" "p"'),
  class: words('"name" "prototype" "q"'),
  regexp: words('"lastIndex" "exec"'),
  typed: words('0 2 "length" -1 (10n**30n) 1n'),
};
const HOSTS =
  words(`Bun.deepEquals Bun.deepMatch Bun.inspect Bun.peek structuredClone Error.captureStackTrace Buffer URLSearchParams
  process.getBuiltinModule("util").isDeepStrictEqual process.getBuiltinModule("util").format process.getBuiltinModule("bun:ffi").CString.bind(0,0)`);
const CONSTRUCTORS = words("Object Array Map Set WeakMap Promise RegExp Date Uint8Array Error Number String");

// The calls, by what the solver knows of them.
const { lines } = (unseal([]), describeWorld());
const modeled = new Set(lines.flatMap(line => /^(?:call|new)\t(\S+)/.exec(line)?.[1] ?? []));
const HOLDERS: Record<string, string> = { "%steps": "iterator", "%asyncSteps": "asyncGenerator" };
interface Callee {
  /** A kind, or the code of a namespace. */
  holder: string;
  key: string;
  isGetter?: boolean;
}
const callees = lines.flatMap((line): Callee[] => {
  const [how, owner, name, code] = line.split("\t");
  const isCall = /^(value|get)$/.test(how) && lines.some(other => other.startsWith(`builtin\t${code}\tfunction`));
  if (!isCall || /constructor|random|\.now|ocale|\.prototype|\.caller|\.arguments/.test(name)) return [];
  const kind = HOLDERS[owner] ?? owner.replace(/^%|\.prototype$/, "").replace(/^./, c => c.toLowerCase());
  const holder = /^%|\./.test(owner) ? kind : owner;
  if (holder === kind && owner !== "globalThis" && !FORMS[kind]) return [];
  const isDull = /^(Math|Date|Number|String|RegExp$)/.test(owner) && !/match|replace|split|raw/.test(name);
  const isSpecial = /^(Promise|Function|Object$|%.*enerator)/.test(owner);
  const key = name[0] === "@" ? "Symbol." + name.slice(1) : JSON.stringify(name.slice(1));
  const weight = modeled.has(code) || isSpecial ? (isDull ? 3 : 20) : 1;
  return Array(weight).fill({ holder, key, isGetter: how === "get" });
});
for (const code of modeled)
  if (/^PATH\.(?!re)|^Buffer/.test(code)) callees.push({ holder: code.split(".")[0], key: `"${code.split(".")[1]}"` });

/** No case gets these as operands, so none changes them. */
const INTRINSICS = new Set<any>([
  [].keys(),
  new Map().keys(),
  new Set().keys(),
  [].keys().map(x => x),
  "".matchAll(/s/g),
]);
for (const more of [""[Symbol.iterator](), async function* () {}, function* () {}, async () => {}, AggregateError])
  INTRINSICS.add(more);
for (const line of lines) INTRINSICS.add((globalThis as any)[/^value\tglobalThis\t\.(\w+)/.exec(line)?.[1]!]);
for (const o of INTRINSICS)
  if (o !== globalThis && Object(o) === o) {
    INTRINSICS.add(Object.getPrototypeOf(o));
    for (const key of Reflect.ownKeys(o))
      for (const v of Object.values(Object.getOwnPropertyDescriptor(o, key)!)) INTRINSICS.add(v);
  }
const isOwn = (v: unknown): v is any => Object(v) === v && !INTRINSICS.has(v);
const { isProxy, isPromise, isMap, isSet } = require("node:util").types;

// A built-in that never says "done" has no hook that could end the loop.
let spins = 0;
const limited = (f: Function) => new Proxy(f, { apply: (...all) => (++spins > 40 ? null! : Reflect).apply(...all) });
const ASYNC_GENERATOR = Object.getPrototypeOf(async function* () {}).prototype;
INTRINSICS.add((ASYNC_GENERATOR.next = limited(ASYNC_GENERATOR.next)));
process.on("unhandledRejection", () => {});
const evaluate: (code: string) => Function = new Function(
  "PATH",
  "limited",
  `${await bundlerHelpers()}; let fuel, late = true, zero = 0, none = ""; function tick() { if (--fuel < 0) throw 0; } ${FAR}
  return code => ((fuel = 30), eval(code));`,
)(require("node:path"), limited);

interface Member {
  key: string;
  /** As in a literal. */
  text: string;
  value?: string;
  how: string;
  isLate: boolean;
}
/** In texts, "o1" is the first of these. */
interface Thing {
  kind: string;
  text: string;
  members: Member[];
  isInline: boolean;
}
interface Plan {
  things: Thing[];
  steps: string[];
  hooks: number;
}
interface Outcome {
  score: number;
  asked: [thing: number, key: string][];
  /** The steps that have thrown. */
  failed: Set<number>;
  values: Record<string, any>;
  before: Map<object, Map<string, unknown>>;
}

const spelled = (key: PropertyKey) =>
  typeof key !== "symbol"
    ? JSON.stringify(key).replace(/^"(\d)"$/, "$1")
    : Symbol.keyFor(key)
      ? `Symbol.for(${JSON.stringify(key.description)})`
      : key.description?.match(/^Symbol\.\w+$/)?.[0];
/** For some edges, also their positions. */
const ATTRIBUTES = new WeakMap<object, Map<string, string>>();
/** What can be read without running code, by the text that does so with "%" for the object. */
function edgesOf(o: any) {
  const edges = new Map<string, unknown>();
  const attributes = ATTRIBUTES.getOrInsert(edges, new Map());
  if (isProxy(o)) return edges;
  for (let p = o; isOwn(p) && !isProxy(p); p = Object.getPrototypeOf(p))
    for (const key of Reflect.ownKeys(p)) {
      const { value, get, set, enumerable, writable } = Object.getOwnPropertyDescriptor(p, key)!;
      if (spelled(key) && !/^(stack|line|column|sourceURL|original.*|message|k\d+|caller|arguments)$/.test(String(key)))
        (edges.getOrInsert(`%[${spelled(key)}]`, get || set ? "accessor" : value),
          attributes.getOrInsert(`%[${spelled(key)}]`, `${[enumerable, writable, edges.size, p === o]}`));
    }
  if (Array.isArray(o)) for (let n = 0; n <= Math.min(o.length, 3); n++) edges.getOrInsert(`%[${n}]`, undefined);
  if (isMap(o))
    for (const [n, pair] of [...Map.prototype.entries.call(o)].entries())
      edges.set(`[...%.keys()][${n}]`, pair[0]).set(`[...%.values()][${n}]`, pair[1]);
  if (isSet(o)) [...Set.prototype.values.call(o)].forEach((v, n) => edges.set(`[...%][${n}]`, v));
  return edges.set("Object.getPrototypeOf(%)", Object.getPrototypeOf(o));
}
/** All paths from the variables, and whether the steps have changed their last edges. */
function pathsOf({ values, before }: Outcome) {
  const paths = Object.entries(values).map(([text, v]) => ({ text, v, isNew: text[0] !== "o", depth: 0 }));
  const seen = new Set();
  for (const { text, v, depth } of paths) {
    if (!isOwn(v) || depth > 3 || paths.length > 200 || seen.size === seen.add(v).size) continue;
    const [now, then] = [edgesOf(v), before.get(v)];
    for (const edge of new Set([...now.keys(), ...(then?.keys() ?? [])])) {
      const isNew = then
        ? !Object.is(then.get(edge), now.get(edge)) ||
          ATTRIBUTES.get(then)!.get(edge) !== ATTRIBUTES.get(now)!.get(edge)
        : edge[0] !== "O" || isOwn(now.get(edge));
      paths.push({ text: edge.replace("%", () => text), v: now.get(edge), isNew, depth: depth + 1 });
    }
  }
  return paths;
}

/** The declarations, and the statements. */
function render({ things, steps, hooks }: Plan, isProbed: boolean) {
  const [declarations, declared, open] = [[] as string[], new Set<string>(), new Set<string>()];
  const resolve = (text: string): string => text.replace(/\bo(\d+)\b/g, (name, n) => thing(name, +n));
  function thing(name: string, n: number) {
    if (declared.has(name) || open.has(name)) return name;
    open.add(name);
    const { text, members, isInline, kind } = things[n];
    const inside = members.filter(({ how }) => how === "inside" && /\b[MN]\b/.test(text));
    const inClass = (m: Member) =>
      (kind === "class" ? "static " : "") + (m.value ? `[${m.key}] = ${m.value};` : m.text);
    const filled = (all: Member[]) =>
      text
        .replace(/\bM\b/, () => all.map(m => m.text + ", ").join(""))
        .replace(/\bN\b/, () => all.map(inClass).join(" "));
    const early = inside.filter(m => !m.isLate);
    const made = resolve(early.length < inside.length ? `late ? ${filled(inside)} : ${filled(early)}` : filled(inside));
    if (isInline && inside.length === members.length)
      return (open.delete(name), `${isProbed ? `probe(${n}, ` : "("}${made})`);
    declared.add(name);
    declarations.push(`const ${name} = ${made};`);
    for (const { key, text, value, how, isLate } of members.filter(m => !inside.includes(m))) {
      const [o, k] = [how === "far" ? `far.hide(${name})` : name, how === "computed" ? `far.hide(${key})` : key];
      const descriptor = value ? "value: " + value : text.replace(/ \[.*?\](?=\()/, "");
      const statement =
        how === "above"
          ? `Object.setPrototypeOf(${o}, { __proto__: Object.getPrototypeOf(${o}), ${text} })`
          : how === "copied" && value
            ? `Object.assign(${o}, { ${text} })`
            : value && how !== "defined"
              ? `${o}[${k}] = ${value}`
              : `Object.defineProperty(${o}, ${k}, { ${descriptor}, enumerable: true, configurable: true })`;
      declarations.push(`${isLate ? "if (late) " : ""}${resolve(statement)};`);
    }
    if (isProbed) declarations.push(`probe(${n}, ${name});`);
    return name;
  }
  const statements = steps.map(resolve);
  const notes = Array.from({ length: hooks }, (_, n) => "h" + n).filter(h =>
    `${declarations}${statements}`.includes(h + " "),
  );
  if (notes.length) declarations.unshift(`let ${notes.join(", ")};`);
  return { declarations, statements, names: [...declared, ...notes], results: steps.map((_, n) => "r" + n) };
}

async function attempt(plan: Plan, isSloppy: boolean, isProbed = true): Promise<Outcome | undefined> {
  const [asked, failed, before] = [new Map<string, [number, string]>(), new Set<number>(), new Map()];
  function probe(n: number, o: any) {
    const trap =
      (name: "get" | "set" | "has") =>
      (...all: [any, PropertyKey]) => {
        const key = spelled(all[1]);
        if (key && !plan.things[n].members.some(m => m.key === key)) asked.set(n + key, [n, key]);
        return (Reflect[name] as Function)(...all);
      };
    const traps = {
      get: trap("get"),
      set: trap("set"),
      has: trap("has"),
      getPrototypeOf: limited(Reflect.getPrototypeOf) as never,
    };
    if (isOwn(o) && !isProxy(o)) Reflect.setPrototypeOf(o, new Proxy(Object.create(Object.getPrototypeOf(o)), traps));
    return o;
  }
  function note(...all: unknown[]) {
    for (const o of isProbed ? [] : all)
      if (isOwn(o) && !before.has(o)) all.push(...before.getOrInsert(o, edgesOf(o)).values());
  }
  const { declarations, statements, names, results } = render(plan, isProbed);
  const code = `(async (probe, note, failed, done) => { ${isSloppy ? "" : '"use strict";'} ${declarations.join("\n")} note(${names}); let ${results};
    ${statements.map((text, n) => `try { ${text} } catch { failed.add(${n}); }`).join("\n")} done(() => ({ ${[...names, ...results]} })); })`;
  let read: Function | undefined;
  spins = 0;
  try {
    evaluate(code)(probe, note, failed, (f: Function) => (read = f)).catch(() => {});
  } catch {}
  await new Promise(setImmediate);
  if (!read || spins > 40) return;
  const values = read();
  const score = Math.min(asked.size, 5) + 2 * names.filter(h => h[0] === "h" && values[h]).length - 5 * failed.size;
  return { score, asked: [...asked.values()], failed, values, before };
}

export async function probe(random: Random, isSloppy: boolean): Promise<string> {
  const { pick, chance } = random;
  let plan: Plan = { things: [], steps: [], hooks: 0 };
  let outcome: Outcome | undefined;
  const [detours, drift, favorite] = [pick([0, 0, 0, 0.1, 0.3]), pick([0, 0, 1]), pick(FORMS.keys)];
  /** Whether to leave out some complication. With two of them, most cases let everything escape. */
  const plainness = pick([0.97, 0.97, 0.97, 0.97, 0.95, 0.9, 0.9, 0.8, 0.8, 0.6, 0.2]);
  /** Then most values are objects with more objects, and hooks go into what hooks return. */
  const isDeep = plainness > 0.95;
  const isPlain = () => chance(plainness);
  /** The results of earlier steps, and the keys that things have. */
  let [results, keys] = [[] as string[], [] as string[]];

  function thing(kind: string, depth: number): string {
    if (PRIMITIVES.includes(kind)) return `(${pick(FORMS[kind])})`.replace(/^\(([a-z]+|\(.*\)|"\w*")\)$/, "$1");
    const old = plan.things.flatMap((t, n) => (t.kind === kind && !t.isInline ? "o" + n : []));
    if (old.length && chance(depth ? (isDeep ? 0 : 0.15) : 0.6)) return pick(old);
    const forms = FORMS[kind].slice(
      0,
      depth > 2 ? 1 : isPlain() && (depth || chance(0.6)) ? PLAIN_FORMS[kind] : undefined,
    );
    const text = fill(pick((isDeep && depth < 3 && chance(0.85) && FORMS["deep " + kind]) || forms), depth + 1);
    return "o" + (plan.things.push({ kind, text, members: [], isInline: chance(0.2) }) - 1);
  }
  function value(depth: number, primitives = [0.3, 0.45, 0.6, 1][Math.min(depth, 3)]) {
    if (isDeep && depth < 4 && chance(depth || !plan.steps.length ? 0.7 : 0.3))
      return thing(pick(words("object object object object object array function")), depth + random.below(2));
    if (chance(primitives)) return thing("primitive", depth);
    if (depth && isPlain()) return thing(pick(words("primitive primitive object object function")), 3);
    const old = [
      ...(depth ? [] : [...results, ...results]),
      ...plan.things.flatMap((t, n) => (t.isInline ? [] : "o" + n)),
    ];
    if (old.length && chance(depth ? 0.1 : 0.55)) return pick(old);
    if (chance(depth ? 0.004 : 0.015)) return thing("crowd", depth);
    return thing(
      chance(depth ? 0.12 : 0.2) ? pick(EXOTICS) : pick(words("object object object array function")),
      depth + +(depth && chance(0.5)) * 2,
    );
  }
  const routed = (text: string, depth: number) =>
    depth < 3 && chance(detours) ? fill(pick(FORMS.ways), 3, text) : text;
  const anyKey = () => (keys.length && chance(0.4) ? pick(keys) : chance(0.5) ? favorite : pick(FORMS.keys));
  function fill(form: string, depth: number, subject?: string): string {
    if (/\bA\b/.test(form)) subject ??= value(depth, 0.08);
    const own = chance(0.6) && OWN_KEYS[plan.things[+subject?.replace(/^o/, "")!]?.kind];
    const key = own
      ? pick(["%", "%", "%", "(% + none)", '(zero ? "z" : %)']).replace("%", pick(own))
      : repeated(anyKey());
    return repeated(form).replace(/\b([AVOLFCDGTIPKH]|BUILTIN|CONSTRUCTOR|EXPORTS|HOST)\b/g, hole => {
      if (hole === "K") return key;
      if (hole === "A") return routed(subject!, depth);
      if (hole === "HOST") return `(${pick(HOSTS)})`;
      if (hole === "CONSTRUCTOR") return pick(CONSTRUCTORS);
      if (hole === "EXPORTS") return fill("(o => (__export(o, { p: () => V, default: () => V }), o))({})", depth);
      if (hole === "BUILTIN")
        return `limited(${calleeOf(pick(callees.filter(c => !c.isGetter && !/Date/.test(c.key))), 3)})`;
      if (hole !== "H") return routed(hole === "V" ? value(depth) : thing(pick(KINDS[hole]), depth), depth);
      const got = [...(/^(async )?\([^)]*\) =>/.test(form) ? [] : ["this"]), ...new Set(form.match(/\b[xyz]\b/g))];
      const effect =
        depth < 3 &&
        plan.things.length &&
        !isPlain() &&
        chance(0.3) &&
        fill(pick(FORMS.changes), 3, "o" + random.below(plan.things.length));
      return `tick(); h${plan.hooks++} = [${got.join(", ")}];${effect ? ` ${chance(drift) ? "if (late) " : ""}${effect};` : ""}`;
    });
  }
  const repeated = (form: string) =>
    form.replace(/«(\d+):(.*?)»/g, (_, n, text) =>
      Array.from({ length: +n + pick([-1, 0, 1]) }, (_, k) => text.replaceAll("@", k)).join(""),
    );
  function calleeOf({ holder, key }: Callee, depth: number) {
    if (holder === "globalThis") return JSON.parse(key);
    return `${FORMS[holder] ? routed(thing(holder, depth), depth) : holder}[${key}]`;
  }
  function call(callee: Callee) {
    if (callee.isGetter) return calleeOf(callee, 0);
    const isNew = callee.holder === "globalThis" && (chance(0.6) || callee.key === '"Date"');
    const count = pick([0, 1, 1, 1, 2, 2, 2, 3, 4]) || +isNew;
    const args = Array.from({ length: count }, () =>
      fill(pick([...(/string|regexp/.test(callee.holder) ? "GGGTTTFOVA" : "AAVVVVFFOLIK")]), 0),
    ).join(", ");
    if (isNew) return `new ${calleeOf(callee, 0)}(${args})`;
    if (chance(0.85)) return `${calleeOf(callee, 0)}(${chance(0.93) ? args : `...[${args}]`})`;
    const self = FORMS[callee.holder] && chance(0.3) ? thing(callee.holder, 0) : fill(pick(["A", "C"]), 0);
    return (
      calleeOf(callee, 3) + pick([`.call(${self}, ${args})`, `.apply(${self}, [${args}])`, `.bind(${self})(${args})`])
    );
  }
  function addStep(text: string) {
    const r = "r" + plan.steps.length;
    // A function of its own has contexts, and is inlined.
    const params = [...new Set(text.match(/\b[or]\d+\b/g))];
    if (text[0] !== "{" && !text.includes("await") && chance(0.15))
      text = `((${params.map(p => p + "p")}) => (${text.replace(/\b[or]\d+\b/g, "$&p")}))(${params})`;
    plan.steps.push(text[0] === "{" ? text.replace(/\bR\b/g, r) : `${r} = ${text};`);
  }
  /** Goes on with the best of some changes. */
  async function grow(tries: number, change: () => void, isProbed = true) {
    let [start, best, most] = [plan, plan, -Infinity];
    while (tries--) {
      plan = { ...start, steps: [...start.steps], things: start.things.map(t => ({ ...t, members: [...t.members] })) };
      change();
      const tried = await attempt(plan, isSloppy, isProbed);
      const score = tried ? tried.score + random.below(5) - plan.things.length * (0.3 + plainness) : -Infinity;
      if (score > most) [best, most, outcome] = [plan, score, tried];
    }
    plan = best;
  }

  for (let left = pick(isPlain() ? [1, 1, 1, 2] : [1, 2, 2, 3]); left--;) {
    const form = chance(left ? 0.75 : 0.15)
      ? pick(FORMS.changes)
      : chance(0.66) && pick(chance(0.6) ? FORMS.syntax : FORMS.calls);
    const callee = pick(callees);
    await grow(form ? 2 : 4, () => addStep(form ? fill(form, 0) : call(callee)));
    const live = Object.entries(outcome?.values ?? {}).filter(
      ([name, v]) => name[0] !== "h" && isOwn(v) && !isProxy(v),
    );
    results = live.flatMap(([name]) => (name[0] === "r" ? name : []));
    keys = live.flatMap(([, v]) =>
      Reflect.ownKeys(v)
        .slice(-3)
        .flatMap(key => spelled(key) ?? []),
    );
  }
  if (!outcome) return probe(random, isSloppy);
  for (
    let left =
      plan.things.length &&
      pick(isDeep ? [0, 1, 1, 2, 3] : isPlain() ? [0, 0, 1, 1, 1, 2] : [1, 2, 3, 5]) + 3 * +!!outcome.failed.size;
    left--;
  ) {
    const { asked } = outcome;
    if (!asked.length && isPlain()) break;
    const [n, key] =
      asked.length && (isPlain() || chance(0.7))
        ? pick([pick(asked), asked.at(-1)!])
        : [random.below(plan.things.length), repeated(anyKey())];
    await grow(isDeep ? 2 : 3, () => {
      const how = isPlain() ? "inside" : pick(words("assigned defined above computed copied far"));
      const method = `(function (x, y, z) { H return ${pick([..."OOOOVP"])}; })`;
      // Only a plain function can end an iteration by throwing.
      const what =
        key === '"next"' || (isDeep && chance(0.6))
          ? method
          : pick(["F", "F", method, "V", "V", "O", "C", "undefined", "1"]);
      const accessor = chance(0.18) && (chance(0.8) ? "get [@]() { H return %; }" : "set [@](x) { H }");
      const value = accessor ? undefined : fill(what, 1);
      const text = accessor
        ? fill(accessor, 1)
            .replace("@", () => key)
            .replace("return %", () => "return " + fill(what, 1))
        : `[${key}]: ${value}`;
      plan.things[n].members.push({ key, text, value, how, isLate: chance(drift) });
    });
  }

  // Whatever else is looked up or listed runs some code, which the solver has to foresee.
  if (chance(isDeep ? 0.8 : 0.3)) {
    const [asked, share] = [outcome.asked, pick([0.3, 1])];
    const listed = chance(0.4) ? plan.things.map((_, n) => [n, '"t"'] as const) : [];
    await grow(1, () => {
      for (const [n, key] of [...listed.slice(-5), ...asked.slice(-8)]) {
        if (!/object|function|descriptor/.test(plan.things[n].kind) || !chance(share)) continue;
        const text = fill(`get [@]() { H ${/"toString"/.test(key) ? "return () => 1; " : ""}}`, 3);
        plan.things[n].members.push({ key, text: text.replace("@", () => key), how: "inside", isLate: false });
      }
    });
  }

  // What only shows its contents when it runs.
  if (!(outcome = await attempt(plan, isSloppy, false))) return probe(random, isSloppy);
  for (let left = 3; left--;) {
    let ways = pathsOf(outcome).flatMap(({ text, v, isNew }) => {
      if (!isOwn(v) || isProxy(v) || !(isNew || chance(0.05))) return [];
      if (isPromise(v)) return text[0] === "r" || !isPlain() ? "await " + text : [];
      if (typeof v === "function")
        return (outcome!.before.has(v) || text.includes("constructor")) && (isPlain() || chance(0.7))
          ? []
          : pick(["", "", "new "]) + `(${text})(V)`;
      return require("node:util").types.isGeneratorObject(v) ||
        Iterator.prototype === Object.getPrototypeOf(Object.getPrototypeOf(v) ?? v)
        ? text + ".next(V)"
        : [];
    });
    ways = ways.filter(way => !way.startsWith("await") || !plan.steps.some(step => step.endsWith(way + ";")));
    if (ways.length) await grow(1, () => addStep(fill(pick([pick(ways), ways.at(-1)!]), 2)), false);
  }
  const paths = pathsOf(outcome);
  const some = (all: typeof paths, n: number) => all.filter(() => chance(n / all.length)).map(({ text }) => text);
  const old = some(
    paths.filter(
      p => !p.isNew && p.depth && p.text[0] === "o" && !(/"(constructor|prototype)"/.test(p.text) && isPlain()),
    ),
    2,
  );
  const fresh = some(
    paths.filter(p => p.isNew && p.depth && !/^h\d+\[[^[]*$/.test(p.text)),
    7,
  );
  const readers = chance(fresh.some(text => text[0] === "o") ? 0.7 : 0.2) && [
    pick(FORMS.readers),
    pick([...FORMS.readers, ...FORMS["readers of lists"]]),
  ];
  const again = [...fresh.slice(0, 3), ...old.slice(0, 1)].flatMap(text => {
    const [, holder, key] = /^(.*)\[([^[]*)\]$/.exec(text) ?? [];
    const isElement = /^\d/.test(key) && Array.isArray(paths.find(p => p.text === holder)?.v);
    return readers && holder ? readers[+isElement].replace(/\b[AK]\b/g, hole => (hole === "A" ? holder : key)) : [];
  });
  const reads = [...fresh, ...old, ...again];
  const { declarations, statements, results: all, names } = render(plan, false);
  const guarded = (text: string) => `try { ${text} } catch (e) { see§(e instanceof Error || e); }`;
  const body = [
    `let ${all.join(", ")};`,
    ...(chance(0.3) ? old.filter(text => /^o\d+\[[^[]*$/.test(text)).map(text => `see§(${text});`) : []),
    ...statements.map((text, n) => (outcome!.failed.has(n) ? guarded(text) : text)),
    [...all, ...reads, ...names.filter(name => name[0] === "h").map(h => h + "?.[1]")]
      .map(text => `see§(${text});`)
      .join(" "),
  ];
  // The build evaluates what is at the top level.
  const isOutside =
    chance(0.15) &&
    !declarations.some(
      text => /late|extends|far\.|BigInt|Promise|async|\.\.\./.test(text) || !/^(const|let)/.test(text),
    );
  const head = `${statements.some(text => text.includes("await")) ? "async " : ""}function run§() {`;
  return [...(isOutside ? [...declarations, head] : [head, ...declarations]), ...body, "}"]
    .join("\n")
    .replaceAll("limited(", "(")
    .replace(/\b[oh]\d+\b/g, isOutside ? "$&_§" : "$&")
    .replace(/(?<=[\w§)\]])\["([a-zA-Z_]\w*)"\]/g, ".$1")
    .replace(/(?<=[{,;] |[gs]et |static )\["(?!__proto__|constructor|prototype)([a-zA-Z_]\w*)"\](?=:|\(| =)/g, "$1");
}
