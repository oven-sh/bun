// What threads cost a compiled program: its instructions over those of the same work with a Thread that is only a call.
// Needs Linux, `perf`, and `bun install` at the root of the repository.
//
//   bun bench/threads/overhead/run.mjs [regex] [--bun=path] [--share-everything] [--workload=file]... [--keep]
//
//   a-*   a workload beside `new Thread(() => 1)`
//   a2-*  a workload beside a thread that uses node:fs and node:crypto
//   a3-*  a workload beside a thread that uses timers, process.nextTick and fetch
//   b-*   a workload inside a thread
//   c-*   threads that share their input
//   d-*   pools and servers
//
// A workload is a module whose default export does the work. --share-everything turns the sharing analysis off.
// --keep leaves the sources and what `--explain=sharing` said of each. Quote only the numbers of a release build.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "bun": { type: "string", default: process.execPath },
    "share-everything": { type: "boolean" },
    "workload": { type: "string", multiple: true, default: [] },
    "keep": { type: "boolean" },
  },
});
const here = import.meta.dirname;
const env = {
  PATH: process.env.PATH,
  NODE_ENV: "production",
  // Collections that go by the clock or run beside the program make the count unsteady.
  BUN_GC_TIMER_DISABLE: "1",
  BUN_JSC_percentCPUPerMBForEdenTimer: "0",
  BUN_JSC_percentCPUPerMBForFullTimer: "0",
  BUN_JSC_useConcurrentGC: "0",
  BUN_JSC_numberOfGCMarkers: "1",
};

const sources = new Map();
for (const file of new Bun.Glob("**/*.mjs").scanSync(`${here}/programs`))
  sources.set(file, fs.readFileSync(`${here}/programs/${file}`, "utf8"));
for (const file of [
  ...fs.readdirSync(`${here}/workloads`).map(file => `${here}/workloads/${file}`),
  ...options.workload,
]) {
  const { name } = path.parse(file);
  const head = `import work from ${JSON.stringify(path.resolve(file))};`;
  sources.set(`a-${name}.mjs`, `import "./lib/small.mjs"; ${head} work();`);
  sources.set(`a2-${name}.mjs`, `import "./lib/chores.mjs"; ${head} work();`);
  sources.set(`a3-${name}.mjs`, `import "./lib/events.mjs"; ${head} work();`);
  sources.set(`b-${name}.mjs`, `${head} new Thread(work).join();`);
}

function withoutThreads(file, source) {
  const replacement = `${here}/serial/${path.basename(file)}`;
  if (fs.existsSync(replacement)) return fs.readFileSync(replacement, "utf8");
  if (source.includes("new Thread"))
    source =
      "class Call { constructor(f, ...a) { this.result = f(...a); } join() { return this.result; } async asyncJoin() { return this.result; } }\n" +
      source;
  if (source.includes("new Lock")) source = "class NoLock { hold(f) { return f(); } }\n" + source;
  return source
    .replaceAll("new Thread", "new Call")
    .replaceAll("new Lock", "new NoLock")
    .replace(/Atomics\.add\((\w+), "(\w+)", 1\)/g, "$1.$2++");
}

function run(...cmd) {
  const { success, stdout, stderr } = Bun.spawnSync({ cmd, env, cwd: path.resolve(here, "../../..") });
  if (!success) throw new Error(`${cmd.join(" ")}\n${stderr}`);
  return { stdout: String(stdout), stderr: String(stderr) };
}

function measure(entry, ...flags) {
  const built = run(path.resolve(options.bun), "compile", entry, "--outfile", `${out}/program`, ...flags);
  const said = built.stdout + built.stderr;
  fs.writeFileSync(`${entry}.txt`, said);
  // perf exits with 0 when its child is killed, and a shell does not.
  const { stdout, stderr } = run(
    "perf",
    "stat",
    "-x,",
    "-e",
    "instructions:u",
    "sh",
    "-c",
    '"$0" || exit 1',
    `${out}/program`,
  );
  return {
    said,
    printed: stdout.split("\n").sort().join("\n"),
    count: Number(/^(\d+),,instructions/m.exec(stderr)[1]),
  };
}

const out = fs.mkdtempSync(path.join(os.tmpdir(), "threads-overhead-"));
try {
  for (const [file, source] of sources) {
    await Bun.write(`${out}/threads/${file}`, source);
    await Bun.write(`${out}/serial/${file}`, withoutThreads(file, source));
  }
  const ratios = {};
  for (const file of [...sources.keys()].sort()) {
    if (file.includes("/") || !file.match(positionals[0])) continue;
    const serial = measure(`${out}/serial/${file}`);
    const threads = measure(
      `${out}/threads/${file}`,
      "--explain=sharing",
      ...(options["share-everything"] ? ["--aot-testing=ShareEverything"] : []),
    );
    if (threads.printed !== serial.printed) throw new Error(`${file} prints ${threads.printed}, not ${serial.printed}`);
    const ratio = threads.count / serial.count;
    (ratios[file.split("-")[0]] ??= []).push(ratio);
    const shared = threads.said.includes("not analyzed")
      ? "all"
      : (threads.said.match(/shared access|untracked value/g)?.length ?? 0);
    console.log(
      `${file.padEnd(20)}${(serial.count / 1e6).toFixed(0).padStart(6)}M ${ratio.toFixed(2).padStart(6)}x  shared: ${shared}`,
    );
  }
  for (const [group, all] of Object.entries(ratios)) {
    const geomean = all.reduce((a, b) => a * b) ** (1 / all.length);
    console.log(`${group}: geomean ${geomean.toFixed(2)}x, worst ${Math.max(...all).toFixed(2)}x`);
  }
} finally {
  fs.rmSync(options.keep ? `${out}/program` : out, { recursive: true, force: true });
  if (options.keep) console.log(out);
}
