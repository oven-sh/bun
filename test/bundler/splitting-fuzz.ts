// Differential check of what code splitting for `--target=bun` does when it folds chunks together
// (`merge_small_chunks`). A random module graph is run unbundled, bundled with folding off (`foldChunksForTesting:
// false`, an option only Bun's tests use) and bundled with folding on. Every module logs when its top level starts and
// ends, and every value it reads at its top level ("!" when the binding is not initialized yet), so the three runs
// always finish and can be compared line by line.
//
// Code splitting alone already moves shared modules ahead of the chunk that imports them, so a bundle's log can
// differ from the unbundled one. Folding puts those modules back among their importers, so it may differ from the
// unfolded bundle too. What it must never do is make things worse: a fold is wrong when the unfolded bundle agrees with
// the unbundled program on some fact and the folded one does not. The facts compared are (1) each value read, and
// (2) the relative order of the top-level effects.
//
// The same graphs also check the bare imports that an entry point's chunk goes without (`checkRedundantImports`).
//
// scripts/splitting-fuzz.ts runs many seeds against a given binary.
import { spawn } from "bun";
import { bunEnv, nodeExe, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Graph = { files: Record<string, string>; entries: string[] };

/**
 * `more`: also the shapes that only `checkRedundantImports` looks at. `checkGraph` compares a bundle with the unbundled
 * program, which they would make differ for reasons that have nothing to do with folding.
 */
function generateGraph(seed: number, more = false): Graph {
  const rnd = rng(seed);
  const int = (n: number) => Math.floor(rnd() * n);
  const chance = (p: number) => rnd() < p;
  const n = 5 + int(10);
  const twoEntries = chance(0.25);

  const staticImports: number[][] = [];
  for (let i = 0; i < n; i++) {
    const imports = new Set<number>();
    const count = i === 0 ? 1 + int(3) : int(3);
    for (let k = 0; k < count; k++) {
      // mostly forward edges; a back edge now and then closes a cycle
      const j = chance(0.15) ? int(n) : Math.min(n - 1, i + 1 + int(n - i));
      if (j !== i && j !== 0) imports.add(j);
    }
    staticImports.push([...imports]);
  }
  // Modules that await at their top level, and everything that statically reaches one, cannot be require()d.
  const awaits = new Set<number>();
  for (let i = 1; i < n; i++) if (chance(0.08)) awaits.add(i);
  const reachesAwait = new Set<number>(awaits);
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < n; i++) {
      if (!reachesAwait.has(i) && staticImports[i].some(j => reachesAwait.has(j))) {
        reachesAwait.add(i);
        changed = true;
      }
    }
  }
  const requirable = [...Array(n).keys()].filter(i => i !== 0 && !reachesAwait.has(i));
  const pure = new Set<number>();
  for (let i = 1; i < n; i++) if (!awaits.has(i) && chance(0.25)) pure.add(i);

  // `load<i>_<j>()` in module i does require(module j)
  const loaders: { file: number; target: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (requirable.length && chance(0.45)) {
      const target = requirable[int(requirable.length)];
      if (target !== i) loaders.push({ file: i, target });
    }
  }

  // several call sites for one target
  for (const { target } of [...loaders]) {
    if (chance(0.3)) {
      const file = int(n);
      if (file !== target && !loaders.some(l => l.file === file && l.target === target)) loaders.push({ file, target });
    }
  }

  // Draws for shapes added after seeds were pinned come from a stream of their own, so old seeds keep their graphs.
  const later = rng(seed ^ 0x5bd1e995);

  const extra = rng(seed ^ 0x9e3779b9);
  // An import of a file for its side effects alone: the chunk of the importer prints nothing for it, and only the
  // chunk of an entry point loads its chunk.
  const bareImports: number[][] = [];
  for (let i = 0; i < n; i++) {
    const k = 1 + Math.floor(extra() * (n - 1));
    const wanted = more && extra() < 0.25 && k !== i && !staticImports[i].includes(k);
    // A module that reaches an `await` cannot be require()d.
    bareImports.push(wanted && (!reachesAwait.has(k) || reachesAwait.has(i)) ? [k] : []);
  }
  // The require() calls that a module makes while it is evaluated.
  const requires: { file: number; target: number }[] = [];

  const files: Record<string, string> = {};
  for (let i = 0; i < n; i++) {
    let src = `import { note, read, attempt, later${more ? ", pending, settled" : ""} } from "./log.ts";\n`;
    const importsItself = later() < 0.1 && !pure.has(i);
    if (importsItself) src += `import * as self${i} from "./f${i}.ts";\n`;
    for (const k of bareImports[i]) src += `import "./f${k}.ts";\n`;
    const uses: string[] = [];
    let base: number | undefined;
    for (const j of staticImports[i]) {
      const names = [`get${j}`, `C${j}`];
      for (const l of loaders) if (l.file === j) names.push(`load${l.file}_${l.target}`);
      src += `import { ${names.join(", ")} } from "./f${j}.ts";\n`;
      if (base === undefined && chance(0.4)) base = j;
    }
    if (staticImports[i].length && chance(0.2)) {
      const j = staticImports[i][int(staticImports[i].length)];
      src += chance(0.5)
        ? `export { get${j} as via${i}_get${j} } from "./f${j}.ts";\n`
        : `export * as ns${i}_${j} from "./f${j}.ts";\n`;
    }
    const isPure = pure.has(i);
    if (!isPure) src += `note("f${i}");\n`;
    if (awaits.has(i)) src += `await null;\n`;
    src += `export const val${i} = "v${i}";\n`;
    src += `export function get${i}() { return val${i}; }\n`;
    src +=
      base === undefined || isPure
        ? `export class C${i} { tag() { return "c${i}"; } }\n`
        : `export const C${i} = attempt("f${i}:class", () => class extends C${base} { tag() { return "c${i}<" + super.tag(); } });\n`;
    for (const l of loaders) {
      if (l.file === i)
        src += `export function load${i}_${l.target}() { return require("./f${l.target}.ts").get${l.target}(); }\n`;
    }
    if (!isPure) {
      // An import nothing uses is dropped from a .ts file.
      if (importsItself) uses.push(`read("f${i}<self", () => typeof self${i}.get${i})`);
      for (const j of staticImports[i]) {
        if (chance(0.5)) uses.push(`read("f${i}<f${j}", () => get${j}())`);
        if (chance(0.2)) uses.push(`read("f${i}<C${j}", () => new C${j}().tag())`);
        for (const l of loaders) {
          if (l.file === j && chance(0.5)) {
            uses.push(`read("f${i}<load${l.file}_${l.target}", () => load${l.file}_${l.target}())`);
            requires.push({ file: i, target: l.target });
          }
        }
      }
      for (const l of loaders) {
        if (l.file === i && chance(0.35)) {
          uses.push(`read("f${i}<load${i}_${l.target}", () => load${i}_${l.target}())`);
          requires.push({ file: i, target: l.target });
        }
      }
      if (requirable.length && chance(0.25)) {
        const t = requirable[int(requirable.length)];
        if (t !== i) {
          uses.push(`read("f${i}<require${t}", () => require("./f${t}.ts").get${t}())`);
          requires.push({ file: i, target: t });
        }
      }
      for (const use of uses) src += use + ";\n";
      if (chance(0.2)) {
        const t = 1 + int(n - 1);
        if (t !== i) {
          src += more
            ? `later(() => import("./f${t}.ts").then(async m => (await settled(), read("f${i}~import${t}", () => m.get${t}()))));\n`
            : `later(() => import("./f${t}.ts").then(m => read("f${i}~import${t}", () => m.get${t}())));\n`;
        }
      }
      src += `note("f${i}:done");\n`;
    }
    files[`f${i}.ts`] = src;
  }
  // One import() that nothing awaits, made while a module is evaluated. Bun evaluates the target at once where a
  // require() is loading that module, and then finds the modules that led to the require() half way through their
  // imports. Two such import()s would be pending together, and so would one and a module that awaits: what runs
  // first then is up to the loader.
  if (more && awaits.size === 0 && requires.length && extra() < 0.8) {
    const call = requires[Math.floor(extra() * requires.length)];
    const leadsToCall = new Set([call.file]);
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 1; i < n; i++) {
        if (!leadsToCall.has(i) && [...staticImports[i], ...bareImports[i]].some(j => leadsToCall.has(j))) {
          leadsToCall.add(i);
          changed = true;
        }
      }
    }
    leadsToCall.delete(call.target);
    leadsToCall.delete(0);
    const among = extra() < 0.7 && leadsToCall.size ? [...leadsToCall] : [...Array(n).keys()].slice(1);
    const target = among[Math.floor(extra() * among.length)];
    const done = `note("f${call.target}:done");\n`;
    if (target !== call.target && files[`f${call.target}.ts`].includes(done)) {
      files[`f${call.target}.ts`] = files[`f${call.target}.ts`].replace(
        done,
        `pending(import("./f${target}.ts"));\n` + done,
      );
    }
  }
  files["log.ts"] = `
const lines: string[] = [];
const thunks: (() => Promise<unknown>)[] = [];
export function note(what: string) { lines.push(what); }
export function read(what: string, get: () => unknown) {
  let value: unknown;
  try { value = get(); } catch { value = undefined; }
  lines.push(what + "=" + (value === undefined ? "!" : String(value)));
  return value;
}
export function attempt<T>(what: string, make: () => T): T | undefined {
  try { return make(); } catch { lines.push(what + "=!"); return undefined; }
}
export function later(thunk: () => Promise<unknown>) { thunks.push(thunk); }
const waiting: Promise<unknown>[] = [];
export function pending(load: Promise<unknown>) { waiting.push(load.catch(() => {})); }
export async function settled() { while (waiting.length) await waiting.pop(); }
export async function finish() {
  if (waiting.length) await settled();
  for (let i = 0; i < thunks.length; i++) { note("later" + i); await thunks[i](); }
  console.log(lines.join("\\n"));
}
`;
  const entries = ["entry.ts"];
  files["entry.ts"] = `import { finish } from "./log.ts";\nawait import("./f0.ts");\nawait finish();\n`;
  if (twoEntries) {
    const other = 1 + int(n - 1);
    files["entry2.ts"] = `import { finish } from "./log.ts";\nawait import("./f${other}.ts");\nawait finish();\n`;
    entries.push("entry2.ts");
  }
  return { files, entries };
}

type Env = Record<string, string | undefined>;

// Evaluation order is what is compared; the async transpiler makes it vary from run to run.
export const env: Env = { ...bunEnv, BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "1" };

export async function run(cmd: string[], cwd: string, env: Env) {
  await using proc = spawn({ cmd, cwd, stdout: "pipe", stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** The values a log says were read, and its top-level effects in order. */
function facts(log: string) {
  const reads = new Map<string, string>();
  const effects: string[] = [];
  for (const line of log.split("\n")) {
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq === -1) effects.push(line);
    else reads.set(line.slice(0, eq), line.slice(eq + 1));
  }
  return { reads, effects };
}

function worse(reference: string, unfolded: string, folded: string): string[] {
  const [ref, off, on] = [facts(reference), facts(unfolded), facts(folded)];
  const problems: string[] = [];
  // A line like "f3:class=!" is only written when something failed, so a key one log lacks counts as "fine" there.
  for (const what of new Set([...ref.reads.keys(), ...off.reads.keys(), ...on.reads.keys()])) {
    const [value, offValue, onValue] = [ref, off, on].map(log => log.reads.get(what) ?? "fine");
    if (offValue === value && onValue !== value) {
      problems.push(`${what}: ${value} unbundled and unfolded, ${on.reads.get(what) ?? "missing"} folded`);
    }
  }
  const position = (effects: string[]) => new Map(effects.map((effect, index) => [effect, index]));
  const [offAt, onAt] = [position(off.effects), position(on.effects)];
  for (let a = 0; a < ref.effects.length; a++) {
    for (let b = a + 1; b < ref.effects.length; b++) {
      const [x, y] = [ref.effects[a], ref.effects[b]];
      const agrees = (at: Map<string, number>) => at.has(x) && at.has(y) && at.get(x)! < at.get(y)!;
      if (agrees(offAt) && !agrees(onAt)) problems.push(`order of ${x} and ${y} kept unfolded, lost folded`);
    }
  }
  return problems;
}

/**
 * "skipped": the graph could not be judged (`problems` says why). "worse": folding lost something.
 * `folded`: folding changed the bundle at all. When it did not there is nothing to compare, and the bundles are not run.
 */
export type GraphResult = { seed: number; status: "ok" | "skipped" | "worse"; folded: boolean; problems: string[] };

function sameFiles(a: string, b: string) {
  const [inA, inB] = [readdirSync(a).sort(), readdirSync(b).sort()];
  return (
    inA.length === inB.length &&
    inA.every((name, i) => name === inB[i] && readFileSync(join(a, name)).equals(readFileSync(join(b, name))))
  );
}

export async function checkGraph(bun: string, seed: number): Promise<GraphResult> {
  const graph = generateGraph(seed);
  using dir = tempDir("splitting-fuzz", {
    ...graph.files,
    "build.ts": `
      for (const [outdir, fold] of [["off", false], ["on", true]]) {
        const result = await Bun.build({
          entrypoints: ${JSON.stringify(graph.entries)}.map(entry => import.meta.dir + "/" + entry),
          outdir: import.meta.dir + "/" + outdir,
          splitting: true,
          target: "bun",
          format: "esm",
          foldChunksForTesting: fold,
        });
        if (!result.success) throw new Error(outdir + ": " + result.logs.join("\\n"));
      }
    `,
  });
  const cwd = String(dir);
  const build = await run([bun, "build.ts"], cwd, env);
  if (build.exitCode !== 0) {
    return { seed, status: "skipped", folded: false, problems: ["the build failed: " + build.stderr.slice(0, 400)] };
  }
  if (sameFiles(join(cwd, "off"), join(cwd, "on"))) return { seed, status: "ok", folded: false, problems: [] };

  const skipped: string[] = [];
  const problems: string[] = [];
  await Promise.all(
    graph.entries.map(async entry => {
      const js = entry.replace(/\.ts$/, ".js");
      const [reference, unfolded, folded] = await Promise.all([
        run([bun, entry], cwd, env),
        run([bun, join("off", js)], cwd, env),
        run([bun, join("on", js)], cwd, env),
      ]);
      if (reference.exitCode !== 0)
        skipped.push(`${entry}: the unbundled run failed: ` + reference.stderr.slice(0, 400));
      else if (unfolded.exitCode !== 0)
        skipped.push(`${entry}: the unfolded bundle failed: ` + unfolded.stderr.slice(0, 400));
      else if (folded.exitCode !== 0)
        problems.push(`${entry}: only the folded bundle failed: ` + folded.stderr.slice(0, 400));
      else problems.push(...worse(reference.stdout, unfolded.stdout, folded.stdout).map(p => `${entry}: ${p}`));
    }),
  );
  const status = problems.length ? "worse" : skipped.length ? "skipped" : "ok";
  return { seed, status, folded: true, problems: problems.length ? problems : skipped };
}

/**
 * "differs": the bundle without the redundant bare imports does not print what the bundle with all of them prints, or
 * only it fails to build or to run. "skipped": the graph could not be judged, because the bundle with every import
 * fails by itself (`problems` says how).
 * `dropped`: the bare imports left out, in the unfolded and the folded bundle together. With none there is nothing to
 * compare, and the bundles are not run.
 */
export type ImportsResult = { seed: number; status: "ok" | "skipped" | "differs"; dropped: number; problems: string[] };

function bareImports(dir: string) {
  const count = (name: string) => readFileSync(join(dir, name), "utf8").match(/^import\s*"\.\/[^"]+";$/gm)?.length ?? 0;
  return readdirSync(dir).reduce((sum, name) => sum + count(name), 0);
}

/**
 * Bundles the graph with every bare import (`dropRedundantImportsForTesting: false`, an option only Bun's tests use)
 * and without the redundant ones, each with folding off and on. An entry point's chunk imports every chunk it needs,
 * so that each has run before it; the shorter list must run the same chunks in the same order. A bundle for Node.js
 * is run by Node.js where there is one.
 *
 * The graphs have split require()s, an import() made inside one, top-level awaits, imports for side effects alone
 * and import cycles. They have no external modules and no second user entry point that shares code with the first,
 * and never two import()s pending together: which of those is evaluated first is not something the shorter list keeps.
 */
export async function checkRedundantImports(
  bun: string,
  seed: number,
  target: "bun" | "node" = "bun",
): Promise<ImportsResult> {
  const graph = generateGraph(seed, true);
  using dir = tempDir("splitting-fuzz-imports", {
    ...graph.files,
    "package.json": `{ "type": "module" }`,
    "build.ts": `
      const drop = process.argv[2] === "short";
      for (const fold of [false, true]) {
        const outdir = (fold ? "folded" : "unfolded") + (drop ? "-short" : "-full");
        const result = await Bun.build({
          entrypoints: ${JSON.stringify(graph.entries)}.map(entry => import.meta.dir + "/" + entry),
          outdir: import.meta.dir + "/" + outdir,
          splitting: true,
          target: "${target}",
          format: "esm",
          foldChunksForTesting: fold,
          // Also folds the chunks that run nothing into a chunk that more entry points load.
          minChunkSize: fold ? 100_000 : 0,
          dropRedundantImportsForTesting: drop,
        });
        if (!result.success) throw new Error(outdir + ": " + result.logs.join("\\n"));
      }
    `,
  });
  const cwd = String(dir);
  // Each in a process of its own: one that stops says which of the two builds stopped it.
  const [fullBuild, shortBuild] = await Promise.all([
    run([bun, "build.ts", "full"], cwd, env),
    run([bun, "build.ts", "short"], cwd, env),
  ]);
  if (fullBuild.exitCode !== 0) {
    const problem = "the build with every import failed: " + fullBuild.stderr.slice(0, 400);
    return { seed, status: "skipped", dropped: 0, problems: [problem] };
  }
  if (shortBuild.exitCode !== 0) {
    const problem = "only the build without the redundant imports failed: " + shortBuild.stderr.slice(0, 400);
    return { seed, status: "differs", dropped: 0, problems: [problem] };
  }

  const runtime = (target === "node" && nodeExe()) || bun;
  const problems: string[] = [];
  const skipped: string[] = [];
  let dropped = 0;
  await Promise.all(
    ["unfolded", "folded"].map(async folding => {
      const [full, short] = [`${folding}-full`, `${folding}-short`];
      const left = bareImports(join(cwd, full)) - bareImports(join(cwd, short));
      dropped += left;
      if (left === 0) return;
      for (const entry of graph.entries) {
        const js = entry.replace(/\.ts$/, ".js");
        const [all, fewer] = await Promise.all([
          run([runtime, join(full, js)], cwd, env),
          run([runtime, join(short, js)], cwd, env),
        ]);
        if (all.exitCode !== 0) {
          skipped.push(`${folding} ${entry}: the bundle with every import failed: ` + all.stderr.slice(0, 400));
        } else if (fewer.exitCode !== 0) {
          problems.push(`${folding} ${entry}: only the bundle without them failed: ` + fewer.stderr.slice(0, 400));
        } else if (all.stdout !== fewer.stdout) {
          const [was, is] = [all.stdout.split("\n"), fewer.stdout.split("\n")];
          const line = was.findIndex((text, index) => text !== is[index]);
          problems.push(`${folding} ${entry}, line ${line + 1}: ${was[line]} with every import, ${is[line]} without`);
        }
      }
    }),
  );
  const status = problems.length ? "differs" : skipped.length ? "skipped" : "ok";
  return { seed, status, dropped, problems: problems.length ? problems : skipped };
}
