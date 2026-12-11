// See README.md.
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeInputs } from "./lib/inputs.mjs";
import { isDisturbed, printReport } from "./lib/report.mjs";

const serialVariants = ["go-serial", "tuned-serial", "serial", "rust-serial"];
const allVariants = [...serialVariants, "go", "tuned", "threads", "workers", "rust"];
const isNative = variant => /^(go|tuned|rust)/.test(variant);

// --quick divides a size by four unless it `isFixed`, and leaves out each row that `isControl`.
// `gogc` is for tuned Go. It is off (-1) where most of what a program allocates stays alive.
const rows = [
  { name: "sort", size: 2_000_000 },
  { name: "tasks-10us", program: "tasks", size: 80_000, option: "25" },
  { name: "tasks-100us", program: "tasks", size: 8000, option: "250" },
  { name: "tasks-1ms", program: "tasks", size: 800, option: "2500" },
  { name: "tasks-10us-pooled", program: "tasks", size: 80_000, option: "25,pooled", isControl: true },
  { name: "pipeline", size: 6000, gogc: 1600 },
  { name: "pipeline-batched", program: "pipeline", size: 6000, option: "batched", isControl: true, gogc: 1600 },
  { name: "parse", size: 4000, gogc: -1 },
  { name: "parse-pooled", program: "parse", size: 4000, option: "pooled", isControl: true, gogc: -1 },
  { name: "wordcount", size: 8000, gogc: -1 },
  { name: "cache", size: 8000, gogc: -1 },
  { name: "graph", size: 8000 },
  { name: "graph-flat", size: 8000, isControl: true },
  { name: "dag", size: 1920, lacks: ["workers"] },
  { name: "http", size: 80_000 },
  { name: "blocked-2k", program: "blocked", size: 2000, isFixed: true, gogc: -1 },
  { name: "blocked-100k", program: "blocked", size: 100_000, isFixed: true, gogc: -1 },
  { name: "prettier", size: 3330, lacks: allVariants.filter(isNative) },
  { name: "trees", size: 18, isFixed: true, gogc: -1 },
  { name: "spawn", size: 64_000, lacks: serialVariants },
  { name: "fanout-flat", program: "fanout", size: 32_768, lacks: ["workers"], mustScale: true },
  { name: "fanout-tree", program: "fanout", size: 65_536, option: "tree", lacks: ["workers"], mustScale: true },
  { name: "ping", size: 64_000, lacks: serialVariants },
  { name: "handoff-16", program: "handoff", size: 16_384, option: "16,12000", lacks: ["workers"], mustScale: true },
  { name: "handoff-256", program: "handoff", size: 131_072, option: "256,1200", lacks: ["workers"], mustScale: true },
].map(row => ({ program: row.name, option: "", lacks: [], gogc: 400, ...row }));

const schedulerPrograms = ["blocked", "spawn", "fanout", "ping", "handoff"];
const groups = Map.groupBy(rows, row =>
  row.isControl ? "controls" : schedulerPrograms.includes(row.program) ? "scheduler" : "applications",
);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "bun": { type: "string", default: process.execPath },
    "corpus": { type: "string" },
    "root": { type: "string", default: join(import.meta.dirname, "../../..") },
    "quick": { type: "boolean" },
    "cores": { type: "string" },
    "variants": { type: "string", default: allVariants.join() },
    "runs": { type: "string" },
    "retries": { type: "string", default: "0" },
    "max-threads": { type: "string", default: "2000" },
    "compile-flag": { type: "string", multiple: true, default: [] },
    "gogc": { type: "string" },
    "timeout": { type: "string", default: "60" },
    "json": { type: "string" },
    "report": { type: "string" },
    "keep": { type: "string" },
  },
});

function fail(message) {
  console.error(message);
  process.exit(1);
}

function positive(name, text = values[name]) {
  return /^[1-9]\d*$/.test(text) ? Number(text) : fail(`--${name} takes positive integers, not "${text}"`);
}

if (values.report) {
  const lines = readFileSync(values.report, "utf8").trim().split("\n");
  const runs = lines.map(line => JSON.parse(line));
  for (const run of runs) run.mustScale ??= rows.find(row => row.name === run.name)?.mustScale;
  printReport(runs, groups);
  process.exit(0);
}

const allowedCpus = /Cpus_allowed_list:\s*(\S+)/
  .exec(readFileSync("/proc/self/status", "utf8"))[1]
  .split(",")
  .map(range => range.split("-").map(Number))
  .flatMap(([first, last = first]) => Array.from({ length: last - first + 1 }, (_, i) => first + i));
const coreCounts = (values.cores ?? (values.quick ? "2,4" : "1,2,4,8")).split(",").map(text => positive("cores", text));
const mostCores = Math.max(...coreCounts);
const variants = values.variants.split(",");
const timeout = positive("timeout") * 1000;
const retries = values.retries === "0" ? 0 : positive("retries");
const rounds = cores => (values.runs ? positive("runs") : !values.quick ? 5 : cores === mostCores ? 3 : 1);
const rowsCalled = name => rows.filter(row => (rows.some(row => row.name === name) ? row.name : row.program) === name);
const chosen = positionals.length
  ? positionals.flatMap(rowsCalled)
  : rows.filter(row => !(values.quick && row.isControl));

if (!values.corpus) fail("--corpus=PATH must name a checkout of VS Code");
if (!existsSync(values.bun)) fail(`${values.bun} does not exist`);
if (mostCores > allowedCpus.length) fail(`--cores asks for ${mostCores}, and there are ${allowedCpus.length}`);
for (const name of variants) if (!allVariants.includes(name)) fail(`"${name}" is not one of ${allVariants.join(", ")}`);
for (const name of positionals)
  if (!rowsCalled(name).length) fail(`"${name}" is not one of ${rows.map(row => row.name).join(", ")}`);

const bun = resolve(values.bun);
const corpus = resolve(values.corpus);
/** Where to keep what is made from `key` and from the files of this directory that match `pattern`. */
function cachePath(name, key, pattern) {
  const paths = [...new Bun.Glob(pattern).scanSync({ cwd: import.meta.dirname, absolute: true })].sort();
  const hash = Bun.hash(key + paths.map(path => readFileSync(path, "utf8")).join());
  return join(import.meta.dirname, ".cache", `${name}-${hash.toString(36)}`);
}

const inputs = cachePath("inputs", corpus, "lib/inputs.mjs");
if (!existsSync(inputs)) writeInputs(corpus, inputs);

const directory = values.keep ? resolve(values.keep) : mkdtempSync(join(tmpdir(), "versus-go-"));
mkdirSync(directory, { recursive: true });
const children = new Set();
process.on("exit", () => {
  for (const child of children) child.kill("SIGKILL");
  if (!values.keep) rmSync(directory, { recursive: true, force: true });
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));

async function execute(cmd, env, timeout) {
  const child = Bun.spawn({
    cmd,
    cwd: import.meta.dirname,
    // Compiled programs read BUN_OPTIONS too.
    env: { ...process.env, BUN_OPTIONS: undefined, ...env },
    stderr: "pipe",
    timeout,
    killSignal: "SIGKILL",
  });
  children.add(child);
  const [stdout, stderr, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  children.delete(child);
  const status = child.signalCode === "SIGKILL" ? "killed or timed out" : (child.signalCode ?? `exit code ${exitCode}`);
  return {
    stdout: stdout.trim(),
    cpu: Number(child.resourceUsage().cpuTime.total) / 1e3,
    error: exitCode === 0 ? undefined : `${status} ${stderr.trim().slice(-600)}`,
  };
}

async function outputOf(cmd, env) {
  const { stdout, error } = await execute(cmd, env);
  return error ? fail(`${cmd.join(" ")}: ${error}`) : stdout;
}

const goVersion = await outputOf(["go", "env", "GOVERSION"]);
const goDirectory = cachePath("go", goVersion, "{*.go,go.mod}");
const rustVersion = variants.some(name => name.startsWith("rust")) && (await outputOf(["rustc", "--version"]));
const rustPath = cachePath("rust", rustVersion, "rust/**/*.{rs,toml,lock}");

function executable(program, variant) {
  if (variant.startsWith("rust")) return rustPath;
  if (!isNative(variant)) return join(directory, `${program}-${variant}`);
  return join(goDirectory, variant.replace("-serial", "") + (program === "http" ? "-http" : ""));
}

async function compile(program, variant) {
  const defines = [`--define=VARIANT="${variant}"`, `--define=WORKER="../${program}.mjs"`];
  // Naming one of these turns threads on, even in a function that nothing calls.
  if (variant !== "threads") defines.push(...["Thread", "Lock", "Condition"].map(name => `--define=${name}=undefined`));
  const cmd = [
    bun,
    "compile",
    ...defines,
    ...(variant === "workers" ? ["--conditions=pool"] : []),
    ...values["compile-flag"],
    `./${program}.mjs`,
    `--outfile=${executable(program, variant)}`,
  ];
  return [variant, (await execute(cmd, { NODE_PATH: resolve(values.root, "node_modules") })).error];
}

/** For how many milliseconds each CPU has been idle. */
function idleTimes() {
  const times = [];
  for (const [, cpu, idle, iowait] of readFileSync("/proc/stat", "utf8").matchAll(/^cpu(\d+)(?: \d+){3} (\d+) (\d+)/gm))
    times[cpu] = 10 * (Number(idle) + Number(iowait));
  return times;
}

async function idlestCpusFirst() {
  const before = idleTimes();
  await Bun.sleep(20);
  const after = idleTimes();
  const idle = cpu => Math.min(20, after[cpu] - before[cpu]);
  return allowedCpus.toSorted((a, b) => idle(b) - idle(a) || b - a);
}

/** Runs on the first `cores` of the `ranked` CPUs. */
async function measure(row, { variant, cores, round, trainee, profile }, ranked) {
  const own = ranked.slice(0, cores);
  const env = {
    CORES: cores,
    SIZE: values.quick && !row.isFixed && !trainee ? row.size >> 2 : row.size,
    OPTION: row.option,
    MAX_THREADS: positive("max-threads"),
    GC_PERCENT: values.gogc ?? row.gogc,
    PROFILE: profile ?? "",
    INPUTS: inputs,
    ROOT: resolve(values.root),
  };
  if (row.program === "http") {
    if (ranked.length === cores) return { unsupported: "no core is left for the client" };
    Object.assign(env, { LOAD: executable("http", "go"), LOAD_CPUS: ranked.slice(cores, 2 * cores + 1).join() });
  }
  const cmd = ["taskset", "-c", own.join(), trainee ?? executable(row.program, variant)];
  if (isNative(variant)) cmd.push(row.program, serialVariants.includes(variant) ? "serial" : "parallel");
  if (values.keep && round === 1) console.error(...Object.entries(env).map(entry => entry.join("=")), ...cmd);

  const idleBefore = idleTimes();
  const start = performance.now();
  const { stdout, cpu, error } = await execute(cmd, env, timeout);
  const processMs = performance.now() - start;
  const idleAfter = idleTimes();
  const line = stdout.split("\n").findLast(line => line.startsWith("{"));
  if (error || !line) return { error: error ?? "printed no result" };
  const result = JSON.parse(line);
  const busy = own.reduce((sum, cpu) => sum + processMs - (idleAfter[cpu] - idleBefore[cpu]), 0);
  // /proc/stat counts in steps of 10 ms, which says little about a short run.
  const others = Math.max(0, busy - cpu + (result.clientCpu ?? 0)) / (cores * Math.max(processMs, 50));
  const used = (result.user + result.system) / result.ms;
  let available = Math.min(cores, Math.max(used, cores * (1 - others)));
  // Other processes may only have had the time that this one left over.
  if (available < 0.85 * cores && cores > 1) {
    const probe = JSON.parse(await outputOf([...cmd.slice(0, 3), executable("probe", "go"), "probe", "parallel"], env));
    available = Math.max(available, (probe.user + probe.system) / probe.ms);
  }
  return { size: env.SIZE, ...result, processMs, others, used, available };
}

/** Tuned Go is built twice, the second time with a profile of the very rows that it will run. */
async function buildGo(variant, isHttp) {
  const path = executable(isHttp ? "http" : "", variant);
  if (existsSync(path)) return;
  console.error(`Building ${path}`);
  const trainee = `${path}.${process.pid}`;
  const cmd = ["go", "build", "-buildvcs=false", `-tags=${variant}${isHttp ? ",http" : ""}`, "-o", trainee];
  const env = { CGO_ENABLED: "0", GOAMD64: variant === "tuned" ? "v3" : "v1" };
  await outputOf(cmd, env);
  if (variant === "tuned") {
    const profiles = [];
    for (const row of rows) {
      if (row.lacks.includes(variant) || (row.program === "http") !== isHttp) continue;
      const profile = join(directory, `${row.name}.pprof`);
      const { error, unsupported } = await measure(
        row,
        { variant, cores: 2, trainee, profile },
        await idlestCpusFirst(),
      );
      if (error ?? unsupported) fail(`${row.name}: ${error ?? unsupported}`);
      profiles.push(profile);
    }
    const merged = join(directory, "merged.pprof");
    await outputOf(["go", "tool", "pprof", "-proto", `-output=${merged}`, ...profiles]);
    await outputOf([...cmd, `-pgo=${merged}`], env);
  }
  renameSync(trainee, path);
}

for (const variant of ["go", "tuned"]) for (const isHttp of [false, true]) await buildGo(variant, isHttp);
if (rustVersion && !existsSync(rustPath)) {
  console.error(`Building ${rustPath}`);
  const target = join(directory, "cargo");
  await outputOf(
    ["cargo", "build", "--release", "--locked", "--manifest-path=rust/Cargo.toml", `--target-dir=${target}`],
    {
      RUSTFLAGS: process.arch === "x64" ? "-Ctarget-cpu=x86-64-v3" : "",
    },
  );
  copyFileSync(join(target, "release/versus"), `${rustPath}.${process.pid}`);
  renameSync(`${rustPath}.${process.pid}`, rustPath);
}
const setup = [
  `${bun} ${await outputOf([bun, "--revision"])}`,
  ...values["compile-flag"],
  goVersion + (values.gogc ? ` with --gogc=${values.gogc}` : ""),
  rustVersion || "no Rust",
  `${allowedCpus.length} x ${cpus()[0].model}`,
  values.quick ? "quick sizes" : "full sizes",
  ...Object.entries(process.env).flatMap(entry =>
    /^(BUN_JSC_|GO(GC|M[AE]|DEBUG))/.test(entry[0]) ? entry.join("=") : [],
  ),
].join(", ");

const runs = [];
for (const [program, group] of Map.groupBy(chosen, row => row.program)) {
  const wanted = allVariants.filter(variant => variants.includes(variant) && !group[0].lacks.includes(variant));
  const compiled = wanted.filter(variant => !isNative(variant));
  const compileErrors = new Map(await Promise.all(compiled.map(variant => compile(program, variant))));
  // A file that was just written is mapped in larger pieces than one read from the disk, which adds about 10 MB to the RSS.
  for (const variant of values.quick ? [] : wanted.filter(variant => !compileErrors.get(variant))) {
    await outputOf(["sync", executable(program, variant)]);
    await outputOf(["dd", `if=${executable(program, variant)}`, "iflag=nocache", "count=0"]);
    await measure(
      group[0],
      { variant, cores: serialVariants.includes(variant) ? 1 : mostCores },
      await idlestCpusFirst(),
    );
  }
  for (const row of group) {
    const start = performance.now();
    const cells = new Set([
      ...wanted.filter(variant => serialVariants.includes(variant)).map(variant => ({ variant, cores: 1 })),
      ...coreCounts.flatMap(cores =>
        wanted.filter(variant => !serialVariants.includes(variant)).map(variant => ({ variant, cores })),
      ),
    ]);
    const disturbed = new Map();
    let first;
    const runCell = async (cell, round, ranked) => {
      const error = compileErrors.get(cell.variant);
      const result = error ? { error } : await measure(row, { ...cell, round }, ranked);
      const run = { name: row.name, mustScale: row.mustScale, ...cell, ...result, load: loadavg()[0], setup };
      if ("checksum" in run && run.checksum !== (first ??= run).checksum)
        run.error = `the checksum is ${run.checksum}, and that of ${first.variant} is ${first.checksum}`;
      runs.push(run);
      if (values.json) appendFileSync(values.json, JSON.stringify(run) + "\n");
      if (isDisturbed(run)) disturbed.set(cell, Math.min(retries, (disturbed.get(cell) ?? 0) + 1));
      if (run.error || run.unsupported || round >= rounds(cell.cores) + (disturbed.get(cell) ?? 0)) cells.delete(cell);
    };
    for (let round = 1; cells.size > 0; round++) {
      // --quick has up to four runs on one core going at once, each among CPUs of its own.
      const lanes = values.quick ? Math.min(4, allowedCpus.length >> 2) : 0;
      const together = [...cells].filter(cell => lanes && cell.cores === 1);
      const alone = [...cells].filter(cell => !together.includes(cell));
      await Promise.all(
        Array.from({ length: lanes }, async (_, lane) => {
          const isOwn = cpu => allowedCpus.indexOf(cpu) % lanes === lane;
          while (together.length) await runCell(together.pop(), round, (await idlestCpusFirst()).filter(isOwn));
        }),
      );
      for (const cell of alone) await runCell(cell, round, await idlestCpusFirst());
    }
    console.error(`${row.name}: ${((performance.now() - start) / 1000).toFixed(1)} s`);
  }
  if (!values.keep) for (const variant of compiled) rmSync(executable(program, variant), { force: true });
}
if (runs.length === 0) fail("None of those rows has one of those variants");
printReport(runs, groups);
process.exitCode = runs.some(run => run.error) ? 1 : 0;
