// Compares random closed and open programs with plain Bun, and reduces those that differ.
//
// bun test/fuzzers/inferred/run.ts <first seed> <count> [--kinds a,b] [--modes a,b] [--minutes n] [--jobs n] [--batch n] [--out <directory>] [--no-reduce]
// bun test/fuzzers/inferred/run.ts --again [--no-reduce] <finding>...
// bun test/fuzzers/inferred/run.ts --print <seed>
//
// The kinds `mutants` and `sizes` and the modes `parts` and `sealed` only run if they are named.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { corners } from "./corners";
import { Judge, type Mode, type Verdict } from "./judge";
import { kernels } from "./kernels";
import { mixes } from "./mixes";
import { mutant } from "./mutants";
import { program, Random } from "./programs";
import { nodesOf, parsed, reduce } from "./reduce";
import { sized } from "./sizes";
import { storage } from "./storage";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "kinds": { type: "string", default: "mixed,objects,numbers,coroutines,corners,storage,kernels,kernels,mixes" },
    "modes": { type: "string", default: "strict,closed,closed,closed,closed,signed,default,open,dynamic" },
    "minutes": { type: "string", default: "Infinity" },
    "jobs": { type: "string", default: `${availableParallelism()}` },
    "batch": { type: "string", default: "1" },
    "out": { type: "string" },
    "no-reduce": { type: "boolean" },
    "again": { type: "boolean" },
    "print": { type: "boolean" },
  },
});

const GENERATORS: Record<string, (seed: number, isOpen: boolean) => string> = {
  kernels,
  storage,
  mixes,
  mutants: mutant,
  sizes: sized,
  corners: (seed, isOpen) => corners(seed, isOpen ? 8 : 1),
};
const MODES: Record<string, Partial<Mode>> = {
  strict: { image: true },
  closed: { onlyClosed: true },
  default: {},
  signed: { onlyClosed: true, rules: "" },
  open: { without: ["closed"] },
  dynamic: { without: ["closed", "layouts"] },
  parts: { without: ["inference"] },
  sealed: { sealed: true },
};
/** A rule that does not hold may stop the program, but must not make it go wrong. */
function rulesFor(source: string, random: Random) {
  const named = (pattern: RegExp) => random.pick(source.match(pattern) ?? ["none"]);
  const kind = () =>
    random.pick([
      "number",
      "string",
      "object",
      "plain",
      "array",
      "function",
      "null",
      "undefined",
      "boolean",
      named(/\b[CV]\d+/g),
    ]);
  const rule = () =>
    random.pick([
      "sparse",
      "closed",
      `generic ${named(/(?<=(function|class) )(f|C|V|keep|run)\d+/g)}`,
      `${random.pick(["_[_]", "_" + named(/\.[a-dpqxy]\d*\b/g), named(/\b[pxg]\d+/g)])}: !${kind()}`,
      `weak object${named(/\.[a-dpqxy]\d*\b/g)}`,
    ]);
  return random.times(1, 2, rule).join("\n");
}
function generate(seed: number): [string, Mode] {
  const random = new Random(-seed);
  const kind = random.pick(values.kinds.split(","));
  const mode: Mode = {
    extension: ".mjs",
    check: random.chance(0.75),
    stress: random.below(200) - 60,
    ...MODES[random.pick(values.modes.split(","))],
  };
  const source =
    GENERATORS[kind]?.(seed, !!(mode.without || mode.sealed)) ?? program(seed, kind, mode.onlyClosed || mode.image);
  if (mode.rules === "") mode.rules = rulesFor(source, random);
  else if (random.chance(0.15))
    mode.without = [...(mode.without ?? []), random.pick(["values", "stack", "borrow", "integers"])];
  // Sloppy code ignores a refused store.
  if (random.chance(0.25) && !/^import |\bawait\b/m.test(source) && kind !== "mutants") mode.extension = ".cjs";
  return [source, mode];
}
/** A build in parts takes about as long for dozens of programs as for one. */
async function batch(judge: Judge, seed: number): Promise<[string, Mode]> {
  const [[single, mode], size, texts] = [generate(seed), +values.batch, [] as string[]];
  if (size === 1) return [single, mode];
  for (let n = 0; n < size; n++) {
    const [source] = generate(seed * size + n);
    if (/^(import|export) /m.test(source) || (await judge.expected(source, mode)) === undefined) continue;
    texts.push(`// Seed ${seed * size + n}\n${withSuffix(source, "$" + n)};`);
  }
  return [texts.join("\n"), mode];
}
/** Renames whatever is not the host's. */
function withSuffix(source: string, suffix: string) {
  const isVariable = (n: any, p = n.parent) =>
    n.type === "Identifier" &&
    !(n.name in globalThis) &&
    n.name !== "arguments" &&
    p.type !== "MetaProperty" &&
    (p.computed || p.shorthand || (p.property !== n && p.key !== n));
  const edits = new Map<number, string>();
  for (const n of nodesOf(parsed(source)).filter(n => isVariable(n)))
    n.parent.shorthand ? edits.set(n.end, `: ${n.name}${suffix}`) : edits.getOrInsert(n.end, suffix);
  const ends = [...edits.keys()].sort((a, b) => a - b);
  return (
    ends.map((end, n) => source.slice(ends[n - 1] ?? 0, end) + edits.get(end)).join("") + source.slice(ends.at(-1))
  );
}
if (values.print) (console.log(generate(+positionals[0])[0]), process.exit());

const directory = mkdtempSync(join(tmpdir(), "bun-static-inferred-"));
const out = values.out ?? directory + "-findings";
const deadline = Date.now() + 60e3 * +values.minutes;
const counts: Record<string, number> = {};
const seen = new Map<string, number>();

async function examine(judge: Judge, source: string, mode: Mode, file: string) {
  let verdict = await judge.verdict(source, mode);

  counts[verdict.label] = (counts[verdict.label] ?? 0) + 1;
  if (+values.batch > 1 && verdict.label !== "discarded")
    counts.batched = (counts.batched ?? 0) + source.split(/^\/\/ Seed/m).length - 1;
  if (process.env.REASONS && verdict.detail) appendFileSync(process.env.REASONS, verdict.detail.split("\n")[0] + "\n");
  const { finding, label } = verdict;
  if (!finding) return void (values.again && console.log(file, "passes:", label));
  process.exitCode = 1;
  counts.findings = (counts.findings ?? 0) + 1;
  seen.set(finding, (seen.get(finding) ?? 0) + 1);
  const save = (to: string) => Bun.write(to, `// ${JSON.stringify({ mode, ...verdict })}\n${source}`);
  await save(values.again ? file : file + ".full");
  const isCommon = seen.get(finding)! > 4 && !/differs|crashes|free|dead|leak/.test(finding);
  if (!values["no-reduce"] && !isCommon && finding !== "the build hangs") {
    const isSame = (other: Verdict) => other.finding === finding && other.label === label && !!(verdict = other);
    // That builds faster.
    if (label === "closed") mode = { ...mode, onlyClosed: true };
    const hasDeadZone = (await judge.expected(source, mode))?.includes("ReferenceError");
    const accepts = (expected: string) => hasDeadZone || !expected.includes("ReferenceError");
    source = await reduce(source, async text => isSame(await judge.verdict(text, mode, accepts)), Date.now() + 900e3);
    await save(file.replace(/\.full$/, ""));
  }
  console.log(file, label, finding, source.length);
}

const [first, count] = positionals.map(Number);
let next = 0;
await Promise.all(
  Array.from({ length: +values.jobs }, async (_, worker) => {
    const judge = new Judge(join(directory, `${worker}`));
    while (next < (values.again ? positionals.length : count) && Date.now() < deadline) {
      const n = next++;
      if (values.again) {
        const [, head, source] = /^\/\/ ([^\n]*)\n(.*)/s.exec(await Bun.file(positionals[n]).text())!;
        await examine(judge, source, JSON.parse(head).mode, positionals[n]);
      } else await examine(judge, ...(await batch(judge, first + n)), join(out, `${first + n}.js`));
    }
    judge.stop();
  }),
);
rmSync(directory, { recursive: true, force: true });
console.log(`${next} programs:`, JSON.stringify(counts));
