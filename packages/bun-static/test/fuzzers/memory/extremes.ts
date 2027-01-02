// Programs whose cases make much garbage, long chains, very many references, deep calls or huge values. Each case is a process.

import { join } from "node:path";
import { build, canStress, count, crashOf, directory, kindOf, modes, randomOf, run, sectionsOf } from "./harness";

const VARIABLES = {
  AsyncLocalStorage: `import { AsyncLocalStorage } from "node:async_hooks";`,
  EventEmitter: `import { EventEmitter } from "node:events";`,
  isDeepStrictEqual: `import { isDeepStrictEqual } from "node:util";`,
  Box: "class Box { #x; constructor(x) { this.#x = x; } get() { return this.#x; } }",
  big: `const big = "abcde".repeat(1e4);`,
  // A repetition takes no room until it is read.
  written: `const written = text => (text.includes("#") ? "" : text);`,
  shared: "const shared = [[1, [2]], { a: [{}] }];",
  LAZY: "const LAZY = { list: [[], new Map([[1, 2]])], pattern: /a+/, Kind: class extends Map { n = 1; static m = new Set([1]); } };",
  latest: "let latest;",
  recent: "const recent = [];",
  queue: "const queue = [];",
  kept: "const kept = [];",
  table: "const table = new Map();",
  record: "const record = {};",
  lasting: "const lasting = {};",
  weak: "const weak = new WeakMap();",
  seen: "const seen = new WeakSet();",
  makeError: `function makeError() { return new Error("e"); }`,
  turn: "const turn = () => new Promise(f => setImmediate(f));",
  sink: "const sink = (function* () { for (;;) yield; })();",
  asyncSink: "const asyncSink = (async function* () { for (;;) yield; })();",
  tail: "let tail = Promise.resolve();",
  registry: "const registry = new FinalizationRegistry(() => {});",
  store: "const store = new AsyncLocalStorage();",
  emitter: "const emitter = new EventEmitter();",
  signal: "const signal = new AbortController().signal;",
};
const FRAME = `let count = 0;
function collect() { for (let n = 0; n < 3e5; n++) { const a = { a: null, bytes: n % 99 ? null : new Uint8Array(3e5) }; a.a = a; } }
const peak = () => +/VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
cases[process.argv[2] | 0](+process.argv[3]).then(x => console.log(x + " " + peak()), e => console.log((e?.name ?? e) + " " + peak()));`;

/** "parts" are the lines of holders.txt that it has. */
type Case = { kind: string; n: number; parts: string[]; body: string };

export function generate(seed: number, isDynamic: boolean, total: number) {
  const below = randomOf(seed);
  const pick = <T>(list: T[]) => list[below(list.length)];
  const { holders, payloads, uses, layers, sizes, firsts } = sectionsOf("holders.txt", { "!": isDynamic });
  let names = 0;
  function nest(most: number) {
    const parts = Array.from({ length: 1 + below(most) }, () => pick(holders));
    const pairs = parts.map(part => part.replaceAll("@", `${names++}`).split(" >> "));
    const wrap = (x: string) => pairs.reduce((inner, [form]) => `(x => ${form})(${inner})`, x);
    const open = (h: string) => pairs.reduceRight((outer, [, form]) => `(h => ${form})(${outer})`, h);
    return { parts, wrap, open: pairs.every(pair => pair[1]) && open };
  }
  const makers: Record<string, () => Omit<Case, "kind">> = {
    garbage() {
      const [{ parts, wrap }, payload, use, isCycle] = [nest(2), pick(payloads), pick(uses), below(2)];
      const make = `() => { const inner = { payload: ${payload}, outer: null }, outer = ${wrap("inner")}; ${isCycle ? "inner.outer = outer;" : ""} return outer; }`;
      const waits = /WeakRef|Abort/.test(make) || !below(3) ? "if (count % 16 === 0) await turn();" : "";
      const isAsync = use.includes("await");
      const body = `const use = ${isAsync ? "async " : ""}x => { ${use}; }, make = ${make}; for (; count < n; count++) { ${isAsync ? "await " : ""}use(make()); ${waits} } return count;`;
      return { n: 4000, parts: [...parts, payload, use, isCycle ? "a cycle" : "no cycle"], body };
    },
    trickle() {
      const [{ parts, wrap }, survivor] = [nest(1), pick(["inner", "inner.text", "inner.list"])];
      const make = `const inner = { text: "".padEnd(count % 400) + count, list: [count], outer: null }; inner.outer = ${wrap("inner")};`;
      const body = `for (; count < n; count++) { ${make} if (count % 401 === 0) kept.push(${survivor}), await turn(); } return kept.length;`;
      return { n: 2e6, parts: [...parts, survivor], body };
    },
    chain() {
      const { parts, wrap, open } = nest(2);
      const walk = open && below(2) ? `for (let at = head; steps < n; steps++) at = ${open("at")};` : "";
      const make = `const first = { last: null }; let head = first; for (; count < n; count++) head = ${wrap("head")}; ${below(2) ? "first.last = head;" : ""}`;
      return {
        n: pick([300, 5e4, 2e5, 1e6]),
        parts,
        body: `let steps = 0; (() => { ${make} collect(); ${walk} })(); collect(); return steps;`,
      };
    },
    crowd() {
      const [{ parts, wrap, open }, payload] = [nest(2), pick(payloads)];
      const many = pick([
        "new Array(n).fill(x)",
        "Array.from({ length: n }, () => x)",
        "new Array(n >> 1).fill(x).flatMap(y => [y, y])",
        "(a => a.concat(a))(new Array(n >> 1).fill(x))",
      ]);
      const body = `const inner = { name: "n" + n, all: null, payload: ${payload} }, x = ${wrap("inner")}; inner.all = ${many}; collect(); inner.all.length = ${below(3)}; collect(); return ${open ? open("x") : "inner"}.name;`;
      return { n: 2 ** (17 + below(9)) + below(5) - 3, parts, body };
    },
    depth() {
      const [start, layer, ...ways] = pick(layers).split(" >> ");
      const way = pick(ways);
      const body = `let h = ${start}; for (; count < n; count++) h = (h => ${layer})(h); const result = ${way}; latest = result; return typeof result;`;
      return { n: pick([3e3, 1e5, 2e6, 2e6]), parts: [layer, way], body };
    },
    brink() {
      const form = pick(firsts);
      // A promise may be rejected with no room to handle that.
      const quiet = /Promise|then|text\(|toArray/.test(form) ? `process.on("unhandledRejection", () => {});` : "";
      const body = `${quiet} let tries = 0; const f = () => ${form}; function dive() { try { dive(); } catch (e) { if (++tries % n && tries > 1) throw e; if (tries < 3e4) latest = f(); } } if (n) dive(); await turn(); return String(await f()).replace(/\\s/g, "");`;
      return { n: pick([1, 1, 7]), parts: [form], body };
    },
    size() {
      const form = pick(sizes);
      const body = below(2) ? `return ${form};` : `try { return ${form}; } catch (e) { return e.name; }`;
      return { n: 2 ** pick([28, 29, 29, 30, 31, 32, 32, 33, 53]) + pick([-64, -1, 0, 1, 64]), parts: [form], body };
    },
  };
  const kinds = process.env.KINDS?.split(",") ?? [
    "garbage",
    "garbage",
    "garbage",
    "trickle",
    "chain",
    "crowd",
    "depth",
    "depth",
    "brink",
    "brink",
    "size",
  ];
  const cases: Case[] = Array.from({ length: total }, () => pick(kinds)).map(kind => ({ kind, ...makers[kind]() }));
  let source = `const cases = [\n${cases.map(c => `async n => { ${c.body} }`).join(",\n")}\n];\n${FRAME}`;
  for (const [name, declaration] of Object.entries(VARIABLES).reverse())
    if (RegExp(`\\b${name}\\b`).test(source)) source = `${declaration}\n${source}`;
  return { cases, source: `import { readFileSync } from "node:fs";\n${source}` };
}

export async function extremes(seed: number, cwd: string) {
  const below = randomOf(-seed);
  const mode = below(2) && modes.includes("default") ? "default" : modes[below(modes.length)];
  const { cases, source } = generate(seed, mode !== "default", mode === "default" ? 6 : 40);
  const [file, exe, name] = [join(cwd, "program.mjs"), join(cwd, "program"), join(directory, `${seed}.mjs`)];
  await Bun.write(file, source);
  const report = (...columns: string[]) => (
    console.log(columns.join("\t")),
    count("findings"),
    Bun.write(name, source)
  );
  const built = await build(file, exe, mode, false, ["0", "300"]);
  if (built.code) return report("no build: " + built.stderr.split("\n")[0].slice(0, 80), mode, name);
  count(kindOf(built));
  for (const [index, { kind, n, parts }] of cases.entries()) {
    const args = [`${index}`, `${n}`];
    const actual = await run([exe, ...args], cwd, { BUN_STATIC_STATS: "1" }, 30e3);
    // ../bridge measures what goes through the engine.
    const isMeasured = !canStress && !actual.stderr.includes("starting the engine");
    const [result, megabytes] = actual.stdout.split(" ");
    count(kind);
    let finding = crashOf(actual);
    // The heap and strings have limits.
    if (finding?.includes("out of memory") && (kind === "size" || canStress)) continue;
    if (!finding || finding.includes("out of memory")) {
      const expected = await run([process.execPath, file, args[0], kind === "brink" ? "0" : args[1]], cwd, {}, 6e3);
      const [wanted, usual] = expected.stdout.split(" ");
      if (expected.code || (finding && +usual > 500)) continue;
      const isLimit =
        (kind === "size" || kind === "depth") &&
        [result, wanted].some(
          x => /^(Range|Syntax|)Error$/.test(x) || (kind === "size" && x === "TypeError" && n >= 2 ** 29),
        );
      if (actual.timedOut) finding = !isMeasured || isLimit || kind === "size" ? undefined : "too slow";
      else if (result !== wanted && !isLimit) finding ??= `${result} and not ${wanted}`;
      else if (/garbage|trickle/.test(kind) && isMeasured && +megabytes > Math.max(200, 1.5 * +usual))
        finding = "garbage stays";
    }
    if (finding) await report(`${kind}: ${finding}`, `${kindOf(built)} ${mode}`, `${name} ${args.join(" ")}`, ...parts);
  }
}
