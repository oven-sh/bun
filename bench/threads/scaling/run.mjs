// bun run.mjs [--mode=compiled|jit|interpreted] [--threads=1,2,4,8,16] [--workers=16] [--runs=5] [--no-none] [workload...]
//
// Prints the median wall-clock milliseconds of a fixed amount of work, their range, and the peak RSS of the median run.
// "none" is that work in a program without threads. The libraries can also run in Workers.
// The interpreted mode has the JIT off in every column. Compiled programs get ten times the work.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    mode: { type: "string", multiple: true, default: ["compiled", "jit", "interpreted"] },
    threads: { type: "string", default: "1,2,4,8,16" },
    workers: { type: "string" },
    none: { type: "boolean", default: true },
    runs: { type: "string", default: "5" },
  },
});
const allocation = ["trees", "temporaries", "survivors", "closures", "exchange"];
const all = ["compute", ...allocation, "strings", "map", "cache", "locked-cache", "handoff", "prettier", "react"];
const libraries = ["prettier", "prettier-files", "react", "tsc"];
if (!positionals.length || positionals.some(name => libraries.includes(name))) await import("./make-instances.mjs");
const directory = mkdtempSync(join(tmpdir(), "bench-threads-"));

function prepare(name, mode, hasThreads, hasWorkers = false) {
  const source = [
    `--define=THREADS=${hasThreads}`,
    '--define=process.env.NODE_ENV="production"',
    `--define=WORKER=${JSON.stringify(hasWorkers && `./${name}.mjs`)}`,
    `--define=ROOT=${JSON.stringify(join(import.meta.dirname, "../../.."))}`,
    join(import.meta.dirname, `${name}.mjs`),
  ];
  if (mode !== "compiled") {
    const flags = hasThreads ? ["--useJSThreads"] : [];
    const noJIT = { BUN_JSC_useJSThreadsJIT: "0", BUN_JSC_useBaselineJIT: "0", BUN_JSC_useDFGJIT: "0" };
    const env = mode === "jit" ? process.env : { ...process.env, ...noJIT };
    return count => execFileSync(process.execPath, [...flags, ...source, count, "1"], { env });
  }
  const executable = join(directory, `${name}-${hasThreads}-${hasWorkers}.exe`);
  execFileSync(process.execPath, ["compile", ...source, `--outfile=${executable}`], { stdio: "pipe" });
  return count => execFileSync(executable, [count, "10"]);
}

try {
  for (const mode of values.mode) {
    const table = {};
    for (const name of positionals.length ? positionals : all) {
      let expected;
      const median = (run, count) => {
        const times = Array.from({ length: Number(values.runs) }, () => {
          const { ms, checksum, rss } = JSON.parse(run(count));
          if (checksum !== (expected ??= checksum)) throw new Error(`${name}: ${checksum} is not ${expected}`);
          return { ms, rss };
        });
        const { ms, rss } = times.sort((a, b) => a.ms - b.ms)[times.length >> 1];
        return `${Math.round(ms)} (${Math.round(times[0].ms)}-${Math.round(times.at(-1).ms)}, ${Math.round(rss)} MB)`;
      };
      table[name] = values.none ? { none: median(prepare(name, mode, false), "1") } : {};
      const run = prepare(name, mode, true);
      for (const count of values.threads.split(",")) table[name][`x${count}`] = median(run, count);
      if (values.workers && libraries.includes(name))
        table[name][`${values.workers} Workers`] = median(prepare(name, mode, false, true), values.workers);
    }
    console.log(mode);
    console.table(table);
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
