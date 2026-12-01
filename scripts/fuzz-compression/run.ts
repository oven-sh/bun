// bun run.ts <cores, e.g. 0,1,2> [regex for jobs] [--seconds n] [--replay | --minimize]; see README.md.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { parseArgs } from "node:util";
import { fuzzed, out, replayed } from "./modes.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { seconds: { type: "string", default: "600" }, replay: { type: "boolean" }, minimize: { type: "boolean" } },
});
const [cores, filter = ""] = positionals;

/** Test cases mean something else with these settings. */
const flavors = (less: number): Record<string, Record<string, string[]>> => ({
  brotli: {
    "brotli": [`FUZZ_MAX_LOG=${19 - less}`],
    "brotli-q0": [`FUZZ_MAX_LOG=${22 - less}`, "FUZZ_QUALITIES=0,1"],
    "brotli-q2": [`FUZZ_MAX_LOG=${19 - less}`, "FUZZ_QUALITIES=2,3,4,5,6,7,8,9"],
    "brotli-q10": [`FUZZ_MAX_LOG=${20 - less}`, "FUZZ_QUALITIES=10,11"],
  },
  zstd: { "zstd": [], "zstd-l5": ["FUZZ_MIN_LEVEL=5"] },
  unbrotli: { unbrotli: [`FUZZ_MAX_LOG=${20 - less}`] },
});

const jobs: { name: string; mode: string; target: string; corpus: string; env: string[]; turn: number }[] = [];
for (const [mode, targets] of Object.entries(values.replay ? { ...fuzzed, ...replayed } : fuzzed)) {
  const [isArm64, isSlow] = [mode.includes("arm64"), /arm64|san|race/.test(mode)];
  for (const target of targets.filter(it => it !== "deflate_long" && existsSync(`${out}/${mode}/${it}`))) {
    const settings = isArm64 ? [""] : ["", "FUZZ_CPU=haswell", "FUZZ_CPU=nehalem"];
    if (!isArm64 && target.includes("flate"))
      settings.push(...["westmere", "skylake", "zen3"].map(it => `FUZZ_CPU=${it}`));
    if (mode.includes("guard")) settings.push(...settings.slice(0, 3).map(it => `FUZZ_GUARD=front ${it}`));
    if (/guard-(release|lto)$/.test(mode)) settings.push(`FUZZ_SIGNALS=${isArm64 ? 10 : 1}`);
    if (/^(guard|guard-release|asan)$/.test(mode) && !/flate_|unzstd_|blocks/.test(target))
      settings.push("FUZZ_RACE=1");
    if (mode === "guard-release" && target === "unbrotli") settings.push("FUZZ_MAX_LOG=24");
    for (const [flavor, env] of Object.entries(flavors(isSlow ? 3 : 0)[target] ?? { [target]: [] })) {
      const corpus = mode.includes("race") ? `${flavor}-race` : flavor;
      const first = Math.floor(Math.random() * settings.length);
      for (const [index, setting] of settings.map(it => it.match(/\S+/g) ?? []).entries()) {
        const name = [flavor, mode, ...setting].join(".").replaceAll("FUZZ_", "");
        const turn = ((first + index) % settings.length) + Math.random();
        if (new RegExp(filter).test(name)) jobs.push({ name, mode, target, corpus, env: [...env, ...setting], turn });
      }
    }
  }
}
jobs.sort((a, b) => a.turn - b.turn);

async function run({ name, mode, target, env }: (typeof jobs)[number], core: string, more: string[]) {
  const [log, isArm64] = [`logs/${name}.${core}.log`, mode.includes("arm64")];
  const cmd = [
    ...["env", ...env, `LLVM_PROFILE_FILE=profiles/${name}.profraw`],
    ...["nice", "taskset", "-c", /RACE|tsan/.test(name) ? cores : core],
    ...(isArm64 ? ["qemu-aarch64", "-L", "/usr/aarch64-linux-gnu"] : []),
    ...[`${mode}/${target}`, `-timeout=${isArm64 ? 900 : 300}`, `-artifact_prefix=crashes/${name}-`, ...more],
    ..."-rss_limit_mb=6000 -malloc_limit_mb=5000 -print_final_stats=1 -report_slow_units=900".split(" "),
  ];
  rmSync(log, { force: true });
  const child = Bun.spawn({ cmd, env: process.env, stdout: "ignore", stderr: Bun.file(log) });
  const exitCode = await child.exited;
  const runs = readFileSync(log, "latin1").match(/executed_units: (\d+)/)?.[1] ?? 0;
  const seconds = Math.round(Number(child.resourceUsage()!.cpuTime.total) / 1e6);
  const line = [name, runs, seconds, exitCode ? "FAILED" : "ok"].join("\t");
  console.log(line);
  appendFileSync("stats.tsv", `${line}\n`);
  if (exitCode) renameSync(log, `crashes/${name}-${Date.now()}.log`);
  return exitCode;
}

process.chdir(out);
// It would use up the mappings for guard pages.
process.env.RUST_BACKTRACE = "0";
process.env.ASAN_OPTIONS ??= "allocator_may_return_null=1:quarantine_size_mb=64";
process.env.TSAN_OPTIONS ??= "halt_on_error=1";
process.env.GLIBC_TUNABLES ??= "glibc.malloc.mmap_threshold=33554432:glibc.malloc.trim_threshold=1000000000";
for (const it of ["logs", "crashes", ...jobs.map(it => `corpus/${it.corpus}`)]) mkdirSync(it, { recursive: true });

if (values.minimize) {
  for (const [corpus, all] of Map.groupBy(jobs, it => it.corpus)) {
    const old = readdirSync("corpus").flatMap(it => (it.split(".")[0] === corpus ? `corpus/${it}` : []));
    mkdirSync("minimized");
    for (const job of all) if (await run(job, cores, ["-set_cover_merge=1", "minimized", ...old])) process.exit(1);
    rmSync(`corpus/${corpus}`, { recursive: true });
    renameSync("minimized", `corpus/${corpus}`);
  }
} else {
  let next = 0;
  const work = async (core: string) => {
    while (!existsSync("STOP") && next < (values.replay ? jobs.length : Infinity)) {
      const [job, usesValues] = [jobs[next++ % jobs.length], !values.replay && Math.random() < 0.3];
      // What is new to one mode only would keep the slow ones from getting past the start.
      const isShared = /^(checked|guard-race)$/.test(job.mode) && !usesValues;
      const own = `corpus/${job.corpus}.${job.mode}${usesValues || job.name.includes("RACE") ? "-noisy" : ""}`;
      mkdirSync(own, { recursive: true });
      const limit = values.replay ? "-runs=0" : `-max_total_time=${values.seconds}`;
      const more = ["-entropic_scale_per_exec_time=1", `-use_value_profile=${+usesValues}`, limit];
      if (job.mode.includes("plain")) more.push("-keep_seed=1");
      if (await run(job, core, [...more, ...(isShared ? [] : [own]), `corpus/${job.corpus}`])) process.exitCode = 1;
    }
  };
  await Promise.all(cores.split(",").map(work));
}
