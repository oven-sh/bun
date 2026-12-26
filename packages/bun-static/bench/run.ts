// bun bench/run.ts --bun <release bun> --out <directory> [--runs 7] [--variants a,b] [--reuse a,b] [workload or group...]

import { $ } from "bun";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { dropFromPageCache, geometricMean, median } from "./statistics";
import { workloads, type Workload } from "./workloads";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    bun: { type: "string", default: process.execPath },
    out: { type: "string", default: join(import.meta.dir, "../../../build/bun-static") },
    runs: { type: "string", default: "7" },
    variants: { type: "string", default: "jit,aot,static,annotated,signed,rust" },
    // A checkout of mimalloc, for the variant "rust-mimalloc".
    mimalloc: { type: "string", default: "mimalloc" },
    reuse: { type: "string", default: "" },
  },
});
if (!(+values.runs >= 1)) throw new Error(`--runs must be at least 1, not "${values.runs}"`);
const out = resolve(values.out);
const root = join(import.meta.dir, "..");
const variants = values.variants.split(",");
const selected = workloads.filter(
  w => !positionals.length || positionals.includes(w.name) || positionals.includes(w.group),
);
const cc = process.env.CC ?? "clang";
mkdirSync(out, { recursive: true });
await $`${cc} -O2 ${import.meta.dir}/measure.c -o ${out}/measure`;
if (variants.includes("rust-mimalloc") && !existsSync(`${out}/mimalloc.o`)) {
  const mimalloc = resolve(values.mimalloc);
  await $`${cc} -O3 -w -fPIC -DNDEBUG -DMI_MALLOC_OVERRIDE -fno-builtin-malloc -ftls-model=initial-exec -I${mimalloc}/include -c ${mimalloc}/src/static.c -o ${out}/mimalloc.o`;
}

async function buildCommand(w: Workload, variant: string, exe: string): Promise<string[] | undefined> {
  if (variant.startsWith("rust")) {
    const file = join(import.meta.dir, "rust", `${w.name}.rs`);
    const flags =
      "--edition=2024 -Awarnings -Copt-level=3 -Clto -Ccodegen-units=1 -Cpanic=abort -Ctarget-cpu=x86-64-v2".split(" ");
    if (variant === "rust-mimalloc") flags.push(`-Zpre-link-arg=${out}/mimalloc.o`);
    return existsSync(file) ? ["rustc", ...flags, file, "-o", exe] : undefined;
  }
  let source = w.source();
  if (variant === "annotated") {
    if (!w.annotate) return;
    for (const [from, to] of w.annotate) {
      if (!source.includes(from)) throw new Error(`${w.name} has no ${from}`);
      source = source.replace(from, to);
    }
    source = `import { region, i32 } from ${JSON.stringify(join(root, "index.ts"))};\n${source}`;
  }
  const entry = `${exe}.src/main.${w.extension}`;
  await Bun.write(entry, `${source}\nexport {};`);
  const bunFlags = { "jit": ["--no-aot"], "aot": [], "aot-smol": ["--compile-exec-argv=--smol"] }[variant];
  if (bunFlags) return [values.bun, "compile", ...bunFlags, entry, "--outfile", exe];
  const flags = w.assumesEnv ? ["--assume-env"] : [];
  if (variant === "signed") {
    const signatures = join(import.meta.dir, "signatures", `${w.name}.sig`);
    if (!existsSync(signatures)) return;
    flags.push("--signatures", signatures);
  }
  if (variant === "check") flags.push("--check");
  if (variant === "open") flags.push("--without=closed,layouts,parts");
  if (variant === "parts") flags.push("--without=inference");
  if (variant === "profiled") {
    await $`${values.bun} ${root}/cli.ts ${entry} -o ${exe} --record ${exe}.profile`.quiet();
    if (w.input) await Bun.write(`${exe}.input`, w.input());
    await $`${exe} ${w.args} ${w.input ? [`${exe}.input`] : []}`.quiet();
    flags.push("--profile", `${exe}.profile`);
  }
  if (variant === "naive") flags.push("--without=values,stack,borrow");
  return [values.bun, join(root, "cli.ts"), entry, "-o", exe, "--keep", `${exe}.src`, ...flags];
}

const cells = selected.flatMap(w =>
  variants.map(variant => ({ w, variant, exe: `${out}/${w.name}_${variant}`, note: "", samples: [] as number[][] })),
);
const pending = cells.values();
await Promise.all(
  Array.from({ length: 8 }, async () => {
    for (const cell of pending) {
      if (values.reuse.split(",").includes(cell.variant) && existsSync(cell.exe)) continue;
      rmSync(cell.exe, { force: true });
      const command = await buildCommand(cell.w, cell.variant, cell.exe);
      if (!command) continue;
      const { exitCode, stdout, stderr } = await $`${command}`.nothrow().quiet();
      cell.note = stdout.toString().trim();
      if (exitCode) console.error(`${cell.w.name} ${cell.variant} did not build: ${stderr.toString().slice(0, 900)}`);
    }
  }),
);

const results: Record<string, any>[] = [];
console.log(["CPU s / peak MB", ...variants].map(s => s.padEnd(16)).join(""));
for (const w of selected) {
  const row = cells.filter(cell => cell.w === w);
  const runnable = new Set(row.filter(cell => existsSync(cell.exe)));
  const args = w.input ? [...w.args, `${out}/${w.name}.input`] : w.args;
  if (w.input) await Bun.write(args.at(-1)!, w.input());
  for (const { exe } of runnable) (await dropFromPageCache(exe), await $`${exe} ${args}`.env({}).nothrow().quiet());
  const fellBack = new Set<(typeof row)[number]>();
  let expected: string | undefined;
  for (let run = 0; run < +values.runs; run++) {
    for (const cell of run % 2 ? [...runnable].reverse() : runnable) {
      const { exitCode, stdout, stderr } = await $`${out}/measure ${cell.exe} ${args}`
        .env({ BUN_STATIC_STATS: "1" })
        .nothrow()
        .quiet();
      if (exitCode || (expected ??= stdout.toString()) !== stdout.toString()) {
        console.error(
          `${w.name} ${cell.variant} failed or printed something else: ${`${stdout}${stderr}`.slice(-400)}`,
        );
        runnable.delete(cell);
        process.exitCode = 1;
        continue;
      }
      if (
        !/^(jit|aot|rust)/.test(cell.variant) &&
        (stderr.includes("starting the engine") || !stderr.includes("collections"))
      )
        fellBack.add(cell);
      const collections = /collections: (\d+)/.exec(stderr.toString())?.[1] ?? 0;
      cell.samples.push([...stderr.toString().split("\n").at(-1)!.split(" "), collections].map(Number));
    }
  }
  let line = w.name.padEnd(16);
  for (const cell of row) {
    const [cpu, wall, kb, collections] = [0, 1, 2, 3].map(n => median(cell.samples.map(s => s[n])));
    line += (
      runnable.has(cell) ? `${cpu.toFixed(3)} / ${(kb / 1024).toFixed(1)}${fellBack.has(cell) ? "*" : ""}` : "-"
    ).padEnd(16);
    const { variant, note, samples } = cell;
    if (runnable.has(cell))
      results.push({
        name: w.name,
        group: w.group,
        variant,
        cpu,
        wall,
        mb: kb / 1024,
        collections,
        fellBack: fellBack.has(cell),
        bytes: statSync(cell.exe).size,
        note,
        samples,
      });
  }
  console.log(line);
}
console.log("* used the engine");
const pairs = selected.flatMap(w => {
  const find = (variant: string) => results.find(r => r.name === w.name && r.variant === variant);
  const isSigned = variants.includes("signed") && existsSync(join(import.meta.dir, "signatures", `${w.name}.sig`));
  const [aot, tier] = [find("aot"), find(isSigned ? "signed" : "static")];
  return aot && tier ? [[tier.cpu / aot.cpu, aot.mb, tier.mb]] : [];
});
const mean = (n: number) => geometricMean(pairs.map(pair => pair[n])).toFixed(2);
if (pairs.length)
  console.log(
    `${pairs.length} of ${selected.length} against AOT, signed where possible: ${mean(0)}x CPU, ${mean(1)} -> ${mean(2)} MB`,
  );
await Bun.write(`${out}/results.json`, JSON.stringify(results));
