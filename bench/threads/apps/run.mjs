// Loops programs that check their own results, from source and compiled. Exits with 1 if one fails, prints anything
// other than its samples, hangs, or keeps growing. Needs Linux with glibc, `openssl`, `gzip`, `cc` and `ulimit -Hn`
// of 8192.
//
//   bun bench/threads/apps/run.mjs [regex] [--bun=path] [--seconds=60] [--hours=0] [--jobs=1]
//                                  [--mode=source|compiled] [--compile-flag=flag]...
//
// Each run lasts --seconds, and a longer one finds a slower leak. Under 60, warming up can look like a leak.
// There is one pass, and more until --hours are over.
// A program that does not loop over rounds() is about its start, so it is started again and again instead.
// The output of a run that fails stays in the directory that is printed. After a hang it ends with the native stacks,
// which need `gdb`, the right to attach, and a --bun with symbols.
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "bun": { type: "string", default: process.execPath },
    "seconds": { type: "string", default: "60" },
    "hours": { type: "string", default: "0" },
    "jobs": { type: "string", default: "1" },
    "mode": { type: "string", multiple: true, default: ["source", "compiled"] },
    "compile-flag": { type: "string", multiple: true, default: [] },
  },
});
const bun = path.resolve(options.bun);
const secondsUntilHang = 180;
const maxMegabytes = 8192;
const withoutRounds = ["lazy-imports.ts", "settings.mjs", "test-suite.ts"];
const tolerance = 0.03;
const settings = {
  // Its memory takes minutes to level off.
  "errors.ts": { timesAsLong: 10 },
  // It takes minutes to warm up. It has about 180 Threads at most, and a pool that has filled up no longer grows.
  "together.ts": { timesAsLong: 10, maxNativeThreads: 256 + 4 * os.availableParallelism() },
};
const otherEntryPoints = { "messaging.ts": ["lib/worker.ts"] };
const libraries = { "ffi-callbacks.mjs": "lib/library.so", "native-addon.mjs": "lib/addon.node" };

// What may be added in a quarter of a run, on top of the tolerance. A native thread stays until the exit, with what it has.
const allowances = {
  megabytes: { base: 4, perNativeThread: 2 },
  // Compiled, each native thread slowly fills a cache of 1024 strings for numbers.
  objects: { base: 5000, perNativeThread: 100 },
  descriptors: { base: 6, perNativeThread: 2 },
  nativeThreads: { base: 64, perNativeThread: 0 },
};

/** The first quarter is for warming up. Only a leak raises the lowest sample of both the third and the fourth. */
function judge(samples, maxNativeThreads) {
  if (samples.length < 12) return { problem: `only ${samples.length} samples: raise --seconds` };
  const { nativeThreads } = samples.at(-1);
  if (nativeThreads > maxNativeThreads) return { problem: `${nativeThreads} native threads` };
  const quarters = [1, 2, 3].map(i => samples.slice((samples.length * i) / 4, (samples.length * (i + 1)) / 4));
  const floorsOf = key => quarters.map(quarter => Math.min(...quarter.map(sample => sample[key])));
  const threads = floorsOf("nativeThreads");
  const keys = Object.keys(allowances);
  const growing = keys.filter(key => {
    const floors = floorsOf(key);
    const { base, perNativeThread } = allowances[key];
    return [1, 2].every(
      i =>
        floors[i] > floors[i - 1] * (1 + tolerance) + base + perNativeThread * Math.max(0, threads[i] - threads[i - 1]),
    );
  });
  return {
    problem: growing.length ? `growth of ${growing.join(" and ")}` : undefined,
    summary: `${samples.at(-1).round + 1} rounds, ` + keys.map(key => `${key} ${floorsOf(key).join(" ")}`).join(", "),
  };
}

const groups = new Set();
function killGroup(pid) {
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}
process.on("exit", () => groups.forEach(killGroup));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));

async function stacksOfGroup(group) {
  let text = "";
  for (const pid of fs.readdirSync("/proc").filter(Number)) {
    const stat = await fs.promises.readFile(`/proc/${pid}/stat`, "latin1").catch(() => "");
    if (stat.slice(stat.lastIndexOf(")")).split(" ")[3] !== String(group)) continue;
    text += await new Promise(resolve =>
      execFile(
        "gdb",
        ["-nx", "-batch", "-p", pid, "-ex", "thread apply all -c backtrace 40"],
        { timeout: 120_000, killSignal: "SIGKILL", maxBuffer: 1e8 },
        (error, stdout, stderr) => resolve(`\nStacks of ${stat}${stdout}${error?.message ?? stderr}`),
      ),
    );
  }
  return text;
}

async function execute([command, ...args], scratch, expectedSeconds = 0) {
  const env = { ...process.env, TMPDIR: scratch, NO_COLOR: "1", BUN_DEBUG_QUIET_LOGS: "1" };
  for (const key in env) if (/_proxy$|^BUN_OPTIONS$|^FORCE_COLOR$/i.test(key)) delete env[key];
  const child = spawn(command, args, { cwd: home, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  await once(child, "spawn");
  groups.add(child.pid);
  let output = "",
    problem,
    stacks;
  for (const stream of [child.stdout, child.stderr]) stream.on("data", data => (output = (output + data).slice(-1e6)));
  const deadline = performance.now() + (expectedSeconds + secondsUntilHang) * 1000;
  const watchdog = setInterval(async () => {
    const status = await fs.promises.readFile(`/proc/${child.pid}/status`, "latin1").catch(() => "");
    if (parseInt(status.split("VmRSS:")[1]) >> 10 > maxMegabytes) problem = `over ${maxMegabytes} MB`;
    if (performance.now() > deadline) problem ??= "hang";
    if (problem === "hang") stacks ??= stacksOfGroup(child.pid).finally(() => killGroup(child.pid));
    else if (problem) killGroup(child.pid);
  }, 1000);
  child.on("exit", () => killGroup(child.pid));
  const [code, signal] = await once(child, "close");
  clearInterval(watchdog);
  if (stacks) output += await stacks;
  groups.delete(child.pid);
  return { output, problem: problem ?? (code === 0 ? undefined : `exit with ${signal ?? code}`) };
}

async function run(name, mode, scratch) {
  const { timesAsLong = 1, maxNativeThreads = Infinity } = settings[name] ?? {};
  const seconds = options.seconds * timesAsLong;
  const isTest = name === "test-suite.ts";
  let command = [bun, "--useJSThreads", name, String(seconds)];
  if (isTest) {
    command = [bun, "test", mode === "source" ? "--useJSThreads" : "--aot", "--timeout=60000", "./" + name];
  } else if (mode === "compiled") {
    command = [path.join(scratch, "program"), String(seconds)];
    const entryPoints = [name, ...(otherEntryPoints[name] ?? [])];
    const build = await execute(
      [bun, "compile", ...entryPoints, ...options["compile-flag"], "--outfile", command[0]],
      scratch,
    );
    if (build.problem) return { ...build, problem: "bun compile: " + build.problem };
  }

  const end = performance.now() + seconds * 1000;
  for (let starts = 1; ; starts++) {
    const { output, problem } = await execute(command, scratch, seconds);
    if (problem) return { output, problem };
    const lines = output.split("\n").filter(Boolean);
    if (!isTest && lines.some(line => !line.startsWith("sample "))) return { output, problem: "unexpected output" };
    const isOver = performance.now() >= end;
    if (withoutRounds.includes(name)) {
      if (isOver) return { summary: `${starts} starts` };
      continue;
    }
    if (!isOver) return { output, problem: "ended early" };
    const samples = lines.map(line => JSON.parse(line.slice("sample ".length)));
    return { output, ...judge(samples, maxNativeThreads) };
  }
}

const programs = path.join(import.meta.dirname, "programs");
const names = fs
  .readdirSync(programs)
  .filter(name => name !== "lib" && new RegExp(positionals[0] ?? "").test(name))
  .sort();
const pass = names.flatMap(name => options.mode.map(mode => [name, mode]));
if (!pass.length) throw new Error("No program matches");
if (!options.mode.every(mode => mode === "source" || mode === "compiled")) throw new Error("Unknown --mode");
if (!(options.seconds > 0 && options.jobs >= 1 && options.hours >= 0))
  throw new Error("Bad --seconds, --jobs or --hours");

// A copy, so that the repository's tsconfig.json and bunfig.toml do not apply.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "threads-apps-"));
fs.cpSync(programs, home, { recursive: true });
fs.writeFileSync(path.join(home, "small.json"), `{ "name": "apps" }\n`);
fs.writeFileSync(path.join(home, "large.txt"), Array.from({ length: 50_000 }, (_, i) => `line ${i}\n`).join(""));
const certificate = await execute(
  [
    "openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout key.pem -out cert.pem -days 365",
    "-subj /CN=localhost -addext subjectAltName=IP:127.0.0.1,DNS:localhost",
  ].flatMap(words => words.split(" ")),
  home,
);
if (certificate.problem) throw new Error(certificate.output);
for (const library of names.flatMap(name => libraries[name] ?? [])) {
  // It binds to the libc that Bun runs with, which may be older than the compiler's.
  const flags = ["-shared", "-fPIC", "-nostdlib", "-I" + path.join(import.meta.dirname, "../../../src/runtime/napi")];
  const build = await execute(["cc", ...flags, library.replace(/\w+$/, "c"), "-lgcc", "-o", library], home);
  if (build.problem) throw new Error(build.output);
}

let runs = 0,
  failures = 0;
async function work() {
  while (runs < pass.length || performance.now() < options.hours * 3600_000) {
    const id = runs++;
    const [name, mode] = pass[id % pass.length];
    const scratch = fs.mkdtempSync(path.join(home, "run-"));
    const { output, problem, summary } = await run(name, mode, scratch);
    fs.rmSync(scratch, { recursive: true, force: true });
    const log = problem && path.join(home, `${id}-${name}-${mode}.log`);
    if (problem) {
      failures++;
      fs.writeFileSync(log, output);
    }
    console.log(
      problem ? "FAIL" : "ok  ",
      name.padEnd(22),
      mode.padEnd(8),
      [problem, summary, log].filter(Boolean).join("; "),
    );
  }
}
await Promise.all(Array.from({ length: options.jobs }, work));
console.log(`${failures} of ${runs} runs failed`);
if (failures) process.exitCode = 1;
else fs.rmSync(home, { recursive: true });
