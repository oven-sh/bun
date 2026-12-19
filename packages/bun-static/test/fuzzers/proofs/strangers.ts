// Gives each modeled built-in owned values beside a proxy or an object of the engine, which keeps all that it gets to see.
// The reference is a build without proofs: bun test/fuzzers/proofs/strangers.ts <first seed> <programs>

import { writeFileSync } from "node:fs";
import { allModels, REST, THIS, Use, type Model } from "../../../src/parts/models";
import { firstDifference, run, scratch } from "../parts/batch";
import { randomFrom } from "../parts/programs";
import { programOf } from "./run";

const STRANGERS = [
  "spy({ v: 1 })",
  "spy([1, 2])",
  "spy(keep)",
  "keep",
  "[[1, 2], [3, 4]]",
  "new Map([[1, 2]])",
  "new Set([1])",
  "/a/g",
  "new Date(0)",
  "new Uint8Array(2)",
  "new String('a')",
  "new (class { v = 1 })",
  "new (class extends Array { constructor() { return spy(super(1, 2)); } })",
  "({ set v(x) { keep(x); }, get length() { return 2; }, toString: keep, toJSON: keep })",
  "({ size: 9, has: keep, keys: () => [1].values(), *[Symbol.iterator]() { yield [1, 2]; } })",
  "Object.fromEntries(['match', 'matchAll', 'replace', 'search', 'split', 'hasInstance'].map(name => [Symbol[name], keep]))",
];
const MAKERS = `kept => {
  "use strict";
  const keeper = () => function (...args) { return kept.push(this, ...args), 1; };
  const traps = Object.fromEntries(Object.getOwnPropertyNames(Reflect).map(name => [name, (o, ...args) => (kept.push(...args), Reflect[name](o, ...args))]));
  const spy = o => new Proxy(o, traps);
  return [${STRANGERS.map(code => "(keep = keeper()) => " + code)}];
}`;
const HEAD = `import PATH from "node:path";
import vm from "node:vm";
const kept = [], text = ${JSON.stringify(MAKERS)} + process.argv.slice(9);
const makers = [${MAKERS}, vm.runInThisContext(text), vm.runInNewContext(text)].flatMap(f => [...f(kept)]);
const show = (x, depth = 2) => Object(x) !== x ? String(x).slice(0, 40) : typeof x + (depth ? show(x.v ?? x[0] ?? x.value ?? x.size ?? x.length, depth - 1) : "");
function later(n) { noise(n); if (n === 999) Bun.gc(true); for (const x of kept.splice(0)) out += show(x); kept.length = 0; }
`;
const TEXT = "`a text of its own, ${n}`";
const OWNED: Record<string, string[]> = {
  string: [TEXT, TEXT, "`a text of its own, ${n}`.repeat(5000).slice(n)"],
  number: ["(n & 1)"],
  undefined: ["undefined"],
  null: ["null"],
  boolean: ["(n > 0)"],
  object: ["({ v: n })", "({ v: [n] })", `({ v: ${TEXT} })`, "({ 0: [n], v: STRANGER, length: 1 })"],
  array: ["[{ v: n }, [n]]", `[[${TEXT}, { v: n }]]`, "[[n], STRANGER]", "[STRANGER, { v: n }]"],
  function: ["(x => n)", "(x => ({ v: n }))", "(x => (n, STRANGER))"],
  map: ["new Map([[{ v: n }, [n]]])"],
  set: ["new Set([{ v: n }])"],
  weakMap: ["new WeakMap()"],
  weakSet: ["new WeakSet()"],
  regexp: ["/(a)/g", "/(?i:(a))/g", "/(?<x>a)|(?<x>b)/", "new RegExp('(?i:a)|' + n, 'g')"],
  date: ["new Date(n)"],
  iterator: ["[{ v: n }].values()"],
};
const MODELS = [...allModels().values()]
  .flat()
  .flatMap(model => Array<Model>(model.uses.some(([, use]) => use & Use.send) ? 6 : 1).fill(model))
  .filter(({ name, varies }) => !varies && !name.includes(":") && !/^Math\.[^m]/.test(name))
  .filter(({ name }) => /^(%it|PATH)/.test(name) || name.replace("new ", "").split(".")[0] in globalThis);

function casesOf(seed: number) {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  return Array.from({ length: 2 * MODELS.length }, (_, index) => {
    const { name, needs, params } = MODELS[index % MODELS.length];
    function operand(root: number) {
      const kinds = needs[root]?.filter(kind => kind in OWNED) ?? [];
      if (random() < (kinds.length ? 0.15 : 0.5)) return "STRANGER";
      return pick(OWNED[pick(kinds.length ? kinds : ["string", "object", "array", "function"])]);
    }
    const roots = [...Array.from({ length: params }, (_, n) => n + 1), REST, REST];
    const isBorrowed = name.includes(".prototype.") && random() < (needs[THIS] ? 0.15 : 0.7);
    const callee = isBorrowed ? name + ".call" : name.replace(/^(\w+\.prototype|%iterator)/, () => operand(THIS));
    const args = [...(isBorrowed ? [THIS] : []), ...roots.slice(0, pick([1, params, params, 9]))].map(operand);
    const call = `${callee}(${args})`.replaceAll(
      "STRANGER",
      () => `makers[(${Math.floor(random() * 99)} + 13 * n) % makers.length]()`,
    );
    const after = pick([
      "",
      "if (Array.isArray(r)) r.push({ v: n });",
      "if (Object(r) === r) r.v = [n];",
      "kept.push(r);",
    ]);
    return `function f${index}(n) { const r = ${call}; out += typeof r + r?.length + typeof r?.[0] + typeof r?.v; ${after} }
function run${index}(n) { try { f${index}(n); } finally { later(n); } }`;
  });
}

const [first, count] = process.argv.slice(2).map(Number);
let [total, findings] = [0, 0];
for (let seed = first; seed < first + count; seed++) {
  using directory = scratch();
  const [source, cases] = [directory.file("main.mjs"), casesOf(seed)];
  writeFileSync(
    source,
    programOf(cases.with(0, HEAD + cases[0]), 0, () => 0),
  );
  if (process.env.KEEP) await Bun.write(process.env.KEEP, Bun.file(source));
  async function linesOf(name: string, flags: string[], env = {}) {
    const cli = [process.execPath, `${import.meta.dir}/../../../cli.ts`, source, "-o", directory.file(name)];
    const built = await run([...cli, "--sealed", ...(seed & 8 ? [] : ["--no-bundle"]), ...flags], env, 600);
    if (built.code) throw new Error(built.errors);
    const lines: string[] = [];
    while (lines.length < cases.length) {
      const { out, errors, code } = await run([directory.file(name), `${lines.length}`, "998"]);
      if (lines.push(...out.split("\n").slice(0, -1)) < cases.length)
        lines.push(`exit ${code}: ${errors.slice(0, 80)}`);
    }
    return lines;
  }
  const [expected, found] = await Promise.all([
    linesOf("plain", ["--without", "ownership,solver" + (seed & 8 ? ",inference,system" : "")]),
    linesOf(
      "proven",
      [...(seed & 2 ? [] : ["--check"]), ...(seed & 8 ? ["--without", "inference,system"] : [])],
      seed & 1 ? { BUN_STATIC_DOUBT: "1" } : {},
    ),
  ]);
  for (const [n, text] of cases.entries())
    if ((total++, expected[n] !== found[n] || found[n].startsWith("exit ")))
      (findings++, console.log(`## seed ${seed}: ${firstDifference(expected[n], found[n])}\n${text.split("\n")[0]}\n`));
}
console.log(`${findings} findings in ${total} cases`);
process.exitCode = +!!findings;
