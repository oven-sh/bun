// Holds the solver's models against the built-ins: bun test/fuzzers/proofs/models.ts <first seed> <seeds> [jobs]
//
// Each case calls one of them with operands that notice being looked at, and then reads and changes all that it can reach.
// BUN_STATIC_DOUBT finds the function that should not have run, and the value that should not have been there.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run, scratch } from "../parts/batch";

const words = (text: string) => text.trim().split(/\s*¦\s*/);
// V is a value, F a function, K a key and M a member. W is a getter for each key, and S gives an object some of those.
const RECEIVERS: Record<string, string[]> = {
  "Array.prototype": words("[V, V] ¦ [o, , V] ¦ [[o], 1.5, 's'] ¦ Object.freeze([V])"),
  "Map.prototype": words("new Map([[V, V]]) ¦ new (class extends Map { M })().set(o, V)"),
  "Set.prototype": words("new Set([V, 1]) ¦ new (class extends Set { M })().add(o).add(1)"),
  "WeakMap.prototype": words("new WeakMap().set(o, V)"),
  "WeakSet.prototype": words("new WeakSet().add(o)"),
  "String.prototype": words("'sas'"),
  "RegExp.prototype": words("/(?<q>s)(t)?/d ¦ /s/g"),
  "Date.prototype": words("new Date(1)"),
  "Promise.prototype": words("Promise.resolve(V) ¦ Promise.all([V]) ¦ Promise.allSettled([V]) ¦ Promise.reject(V)"),
  "Function.prototype": words("F ¦ F.bind(V) ¦ (class extends class { static M } {})"),
  "Object.prototype": words(
    "({ M, }) ¦ ({ M, M, M, }) ¦ new (class { M M })() ¦ ({ __proto__: V, K: V }) ¦ ({ length: 1, 0: V }) ¦ (function () { return arguments; })(V)",
  ),
  "Uint8Array.prototype.__proto__": words("new Uint8Array(2)"),
  "Iterator.prototype": words("[V].values() ¦ new Map([[o, V]]).entries() ¦ 'sas'.matchAll(/s/g)"),
  "(function* () {}).prototype.__proto__": words(
    "(function* () { (yield V)?.q; return V; })() ¦ (function* () { (yield* V)?.q; })()",
  ),
  "(async function* () {}).prototype.__proto__": words(
    "(async function* () { (yield V)?.q; return V; })() ¦ (async function* () { yield* V; })()",
  ),
};
const OWNERS = "Object Object Reflect Array Map JSON Promise Symbol String Number".split(" ");
const OTHERS =
  words(`new Map(a) ¦ new Set(a) ¦ new RegExp(a, b) ¦ new Date(a) ¦ new Uint8Array(a) ¦ new Array(a, b) ¦ new Promise(a) ¦ Object(a) ¦ String(a)
  ¦ Number(a) ¦ BigInt(a) ¦ Symbol(a) ¦ a instanceof b ¦ a in b ¦ [...a] ¦ ({ ...a }) ¦ (([x, ...y]) => y)(a) ¦ (({ 0: x, ...y }) => y)(a) ¦ a(...b) ¦ new a(b)
  ¦ a[b] ¦ (a[b] = c) ¦ delete a[b] ¦ a + b ¦ await a ¦ new (class extends a {})(b) ¦ F.apply(a, b) ¦ Reflect.apply(F, a, b)
  ¦ (async () => { for await (const x of a) return x; })() ¦ (() => { for (const k in a) return a[k]; })() ¦ (() => { using x = a; })()`);
const KEYS = [
  ...`0 0 length length length name then next return done value size has keys constructor prototype toString valueOf toJSON join raw get set enumerable
    lastIndex exec flags message q`
    .split(/\s+/)
    .map(name => `"${name}"`),
  ..."iterator iterator asyncIterator toPrimitive toStringTag hasInstance isConcatSpreadable species match replace dispose"
    .split(" ")
    .map(name => "Symbol." + name),
];
const PLAIN = words("o ¦ o ¦ o ¦ 0 ¦ 1 ¦ 1 ¦ 2 ¦ -0 ¦ 1.5 ¦ 's' ¦ undefined ¦ null ¦ true ¦ 1n");
const WATCHED = words(
  "new (class { W })() ¦ new (class { W })() ¦ [new (class { W })()] ¦ new (class extends Set { W })().add(1) ¦ (class { W }).prototype",
);
const OBJECTS = [
  ...WATCHED,
  ...WATCHED,
  ...WATCHED,
  ...Object.values(RECEIVERS).flat(),
  ...RECEIVERS["Object.prototype"],
  "F",
  "F",
  "F",
  "F",
  "({ [Symbol.iterator]: () => ({ next: () => (tick(), { value: V, done: fuel < 15, q: o }), M, }) })",
];
const methodsOf = (code: string) =>
  Object.entries(Object.getOwnPropertyDescriptors((0, eval)(code))).flatMap(([name, { value }]) =>
    typeof value === "function" && name !== "constructor" ? name : [],
  );

function caseOf(pick: <T>(from: T[]) => T) {
  function filled(text: string, depth: number): string {
    return text.replace(/\b[VFKMWS]\b/g, what => {
      const watched = [...new Set(KEYS)].filter(() => pick([1, 1, 1, 0]));
      if (what === "W") return watched.map(key => `get [${key}]() { return super[${key}]; }`).join(" ");
      if (what === "S")
        return filled(
          "(x => { for (const f of [" +
            "() => Object.defineProperty(x, K, { get() { tick(); }, set(y) { y?.q; } }), ".repeat(5) +
            "]) try { f(); } catch {} })",
          depth,
        );
      if (what === "K") return `[${pick(KEYS)}]`;
      const body = "{ tick(), this?.q, x?.q, x?.[0], y?.q, z?.q; return V; }";
      if (what === "F") return filled(`(function (x, y, z) ${body})`, depth + 1);
      if (what === "M")
        return filled(pick(["get K() { tick(), this?.q; return V; }", `K(x, y, z) ${body}`]), depth + 1);
      return depth > 2 || pick([0, 1, 2]) <= Math.min(depth, 1)
        ? pick(pick([PLAIN, PLAIN, PLAIN, KEYS]))
        : filled(pick(OBJECTS), depth + 1);
    });
  }
  const args = pick(["", "a", "a", "a, b", "a, b", "a, b, c"]);
  const [owner, holder] = [pick(OWNERS), pick([...Object.keys(RECEIVERS), "Array.prototype", "Array.prototype"])];
  const [usual, method] = [pick(RECEIVERS[holder]), pick(methodsOf(holder))];
  const [self, call] = pick([
    [usual, `t.${method}(${args})`],
    [usual, `t.${method}(${args})`],
    // The steps of an async generator never seem to end.
    [holder === "Iterator.prototype" ? usual : "V", `(${usual}).${method}.call(t, ${args})`],
    ["0", `${owner}.${pick(methodsOf(owner))}(${args})`],
    ["0", pick(OTHERS)],
  ]);
  const before = pick([
    "",
    "",
    "",
    "S(t)",
    "S(t)",
    "S(a)",
    "t K = V",
    "a K = V",
    "t K = F",
    "b.length = 1, b[0] = o",
    "Object.defineProperty(a, 'length', { value: 1, enumerable: true })",
  ]);
  const reads = (x: string) => `${x}?.q, ${x}?.[0]?.q, ${x}?.[1]?.q, ${x}?.value?.q, ${x}?.length, ${x}?.name, ${x}?.K`;
  const steps = [
    before,
    `r = ${call}`,
    reads("r"),
    pick(["r = await r", "r = await r", "r = [...r]", "r = r()", "(await r).then = f => f(1n), r = await r.then()"]),
    reads("r"),
  ];
  steps.push(pick(["r", "r[0]", "r.value"]) + ".q = 2n", "o.q, " + reads("t"), reads("a"));
  return filled(
    `let o = { q: 1 }, t = ${self}, a = V, b = V, c = V; let r; ${steps.map(s => `try { ${s}; } catch {}`).join(" ")}`,
    0,
  );
}

const [first, count, jobs = 4] = process.argv.slice(2).map(Number);
const SIZE = 300;
let [next, findings] = [first, 0];
async function test(seed: number) {
  using directory = scratch();
  const [source, exe, log] = ["main.mjs", "exe", "log"].map(directory.file);
  let state = 0;
  const cases = Array.from({ length: SIZE }, () =>
    caseOf(from => from[Bun.hash.xxHash32(`${seed} ${state++}`) % from.length]),
  );
  writeFileSync(log, "");
  writeFileSync(
    source,
    `import { appendFileSync } from "node:fs";
let fuel; function tick() { if (--fuel < 0) throw 0; }
process.on("unhandledRejection", () => {});
async function start(n, f) { fuel = 20; appendFileSync(process.env.BUN_STATIC_REFUTED, "#" + n + "\\n"); f(); await new Promise(setImmediate); }
${cases.map((code, n) => `async function case${n}() { ${code} }`).join("\n")}
for (const [n, f] of [${cases.map((_, n) => "case" + n)}].entries()) await start(n, f);\n`,
  );
  const built = await run(
    [
      process.execPath,
      join(import.meta.dir, "../../../cli.ts"),
      source,
      "-o",
      exe,
      "--sealed",
      "--without",
      "inference",
    ],
    { BUN_STATIC_DOUBT: "1" },
    600,
  );
  const { code, errors } = built.code ? built : await run([exe], { BUN_STATIC_REFUTED: log });
  const text = readFileSync(log, "utf8") + (code === 0 ? "" : `exit ${code} ${JSON.stringify(errors.slice(-1500))}\n`);
  if (built.code) (findings++, console.log(`## seed ${seed}: ${text}`));
  for (const [, n, what] of text.matchAll(/^#(\d+)\n([^#].*)/gm))
    (findings++, console.log(`## seed ${seed}: ${what}\n${cases[+n]}`));
}
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (next < first + count) await test(next++);
  }),
);
console.log(`${findings} findings in ${count * SIZE} cases`);
process.exitCode = +!!findings;
