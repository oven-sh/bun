// bun run.mjs [--mode=compiled|interpreted] [--threads=1,2,4,8,16] [--runs=5] [workload...]
//
// Prints the median wall-clock milliseconds of a fixed amount of work, and the peak RSS of that run.
// "none" is that work in a program without threads.
// Threads turn off the JIT, so the interpreted "none" has it off too. Compiled programs get ten times the work.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    mode: { type: "string", multiple: true, default: ["compiled", "interpreted"] },
    threads: { type: "string", default: "1,2,4,8,16" },
    runs: { type: "string", default: "5" },
  },
});
const allocation = ["trees", "temporaries", "survivors", "closures", "exchange"];
const all = ["compute", ...allocation, "strings", "map", "cache", "locked-cache", "handoff", "prettier", "react"];
const directory = mkdtempSync(join(tmpdir(), "bench-threads-"));

function prepare(name, mode, hasThreads) {
  const source = [
    `--define=THREADS=${hasThreads}`,
    '--define=process.env.NODE_ENV="production"',
    join(import.meta.dirname, `${name}.mjs`),
  ];
  if (mode === "interpreted") {
    const flags = hasThreads ? ["--useJSThreads"] : [];
    const env = hasThreads ? process.env : { ...process.env, BUN_JSC_useBaselineJIT: "0", BUN_JSC_useDFGJIT: "0" };
    return count => execFileSync(process.execPath, [...flags, ...source, count, "1"], { env });
  }
  const executable = join(directory, `${name}-${hasThreads}.exe`);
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
        return `${Math.round(ms)} (${Math.round(rss)} MB)`;
      };
      table[name] = { none: median(prepare(name, mode, false), "1") };
      const run = prepare(name, mode, true);
      for (const count of values.threads.split(",")) table[name][`x${count}`] = median(run, count);
    }
    console.log(mode);
    console.table(table);
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
