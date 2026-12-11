// bun run.ts <cores, e.g. 0,1,2> [regex for jobs] [--seconds n] [--replay | --minimize]; see README.md.
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeSync,
} from "node:fs";
import { parseArgs } from "node:util";
import { fuzzed, out, replayed } from "./modes.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { seconds: { type: "string", default: "600" }, replay: { type: "boolean" }, minimize: { type: "boolean" } },
});
const [cores, filter = ""] = positionals;

const brotli = (log: number, qualities?: string) => ({
  [`brotli${qualities ? `-q${parseInt(qualities)}` : ""}-${log}`]: [
    `FUZZ_MAX_LOG=${log}`,
    ...(qualities ? [`FUZZ_QUALITIES=${qualities}`] : []),
  ],
});
/** Test cases mean something else with these settings, so each has a corpus of its own. */
const flavors = (isSlow: boolean): Record<string, Record<string, string[]>> => ({
  brotli: {
    ...brotli(17),
    ...brotli(17, "2,3,4,5,6,7,8,9"),
    ...brotli(isSlow ? 19 : 22, "0,1"),
    ...brotli(isSlow ? 17 : 19, "10,11"),
    ...(!isSlow && brotli(20, "2,3,4,5,6,7,8,9")),
  },
  unbrotli: Object.fromEntries((isSlow ? [17] : [17, 20, 24]).map(it => [`unbrotli-${it}`, [`FUZZ_MAX_LOG=${it}`]])),
  zstd: { "zstd": [], "zstd-l5": ["FUZZ_MIN_LEVEL=5"] },
});

function cpus(mode: string, target: string) {
  if (mode.includes("m1")) return ["FUZZ_CPU=no-bf16", ""];
  if (mode.includes("arm64")) return ["QEMU_CPU=cortex-a53 FUZZ_CPU=no-aes", "QEMU_CPU=neoverse-n1", ""];
  const forChecksums = target.includes("flate") ? ["westmere", "skylake", "zen3"] : [];
  return ["", ...["haswell", "nehalem", ...forChecksums].map(it => `FUZZ_CPU=${it}`)];
}

const jobs: { name: string; mode: string; target: string; corpus: string; env: string[]; turn: number }[] = [];
for (const [mode, targets] of Object.entries(values.replay ? { ...fuzzed, ...replayed } : fuzzed)) {
  const [isArm64, isSlow] = [mode.includes("arm64"), /arm64|san|race/.test(mode)];
  for (const target of targets.filter(it => it !== "deflate_long")) {
    const settings = cpus(mode, target);
    if (mode.includes("guard")) settings.push(...settings.slice(0, 3).map(it => `FUZZ_GUARD=front ${it}`));
    if (/guard-(release|lto)$/.test(mode)) settings.push(`FUZZ_SIGNALS=${isArm64 ? 10 : 1}`);
    if (/^(guard|guard-release|asan)$/.test(mode) && !/flate_|unzstd_|blocks/.test(target))
      settings.push("FUZZ_RACE=1");
    for (const [flavor, env] of Object.entries(flavors(isSlow)[target] ?? { [target]: [] })) {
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
process.chdir(out);
if (!jobs.length) throw new Error("No job has such a name");
if (existsSync("STOP")) throw new Error("The file STOP is still there");
for (const { name, mode, target, corpus } of jobs) {
  if (!existsSync(`${mode}/${target}`)) throw new Error(`${mode}/${target} is not built`);
  if (values.minimize && /plain|arm64|RACE/.test(name)) throw new Error(`${name} cannot tell what to keep`);
  mkdirSync(`corpus/${corpus}`, { recursive: true });
  if ((values.replay || values.minimize) && !readdirSync(`corpus/${corpus}`).length)
    throw new Error(`${corpus} is empty`);
}

async function run({ name, mode, target, env }: (typeof jobs)[number], core: string, more: string[]) {
  const [log, isArm64] = [`logs/${name}.${core}.log`, mode.includes("arm64")];
  const cmd = [
    ...["env", ...env, `LLVM_PROFILE_FILE=profiles/${name}.profraw`],
    ...["nice", "taskset", "-c", /RACE|tsan/.test(name) ? cores : core],
    ...(isArm64 ? ["qemu-aarch64", "-L", "/usr/aarch64-linux-gnu"] : []),
    ...[`${mode}/${target}`, `-timeout=${isArm64 ? 900 : 300}`, `-artifact_prefix=crashes/${name}-`, ...more],
    ..."-rss_limit_mb=16000 -malloc_limit_mb=5000 -print_final_stats=1 -report_slow_units=900".split(" "),
  ];
  const file = openSync(log, "w");
  writeSync(file, `${cmd.join(" ")}\n`);
  const child = Bun.spawn({ cmd, env: process.env, stdout: "ignore", stderr: file });
  const exitCode = await child.exited;
  closeSync(file);
  const runs = readFileSync(log, "latin1").match(/executed_units: (\d+)/)?.[1] ?? 0;
  const seconds = Math.round(Number(child.resourceUsage()!.cpuTime.total) / 1e6);
  const line = [name, runs, seconds, exitCode ? "FAILED" : "ok"].join("\t");
  console.log(line);
  appendFileSync("stats.tsv", `${line}\n`);
  if (exitCode) renameSync(log, `crashes/${name}-${Date.now()}.log`);
  return exitCode;
}

// It would use up the mappings for guard pages.
process.env.RUST_BACKTRACE = "0";
process.env.ASAN_OPTIONS ??= "allocator_may_return_null=1:quarantine_size_mb=64";
process.env.TSAN_OPTIONS ??= "halt_on_error=1";
process.env.GLIBC_TUNABLES ??= "glibc.malloc.mmap_threshold=33554432:glibc.malloc.trim_threshold=1000000000";
for (const it of ["logs", "crashes", "set-aside"]) mkdirSync(it, { recursive: true });

if (values.minimize) {
  for (const [corpus, all] of Map.groupBy(jobs, it => it.corpus)) {
    const old = readdirSync("corpus").flatMap(it => (it.split(".")[0] === corpus ? `corpus/${it}` : []));
    const kept = mkdtempSync("set-aside/unfinished-");
    for (const job of all) if (await run(job, cores, ["-set_cover_merge=1", kept, ...old])) process.exit(1);
    if (!readdirSync(kept).length) throw new Error(`Nothing would be left of ${corpus}`);
    renameSync(`corpus/${corpus}`, `set-aside/${corpus}-${Date.now()}`);
    renameSync(kept, `corpus/${corpus}`);
  }
} else {
  let next = 0;
  const work = async (core: string) => {
    while (values.replay ? next < jobs.length : !existsSync("STOP")) {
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
