// TEMPORARY: repeats the cases for dropped handles on Alpine x64. It goes out with the next commit.
import { test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";

test("TEMPORARY", async () => {
  console.log("TEMPORARY revision", Bun.revision);
  const variants = {
    "both off": { BUN_GC_TIMER_DISABLE: "1", BUN_JSC_sweepSynchronously: "1" },
    "both on": {},
  };
  const files = [
    ["worker_threads.test.ts", "nothing can stop", 15],
    ["../inspector/inspector-profiler.test.ts", "thread ends|outlive|any calls|keeps the functions", 8],
    ["../../../aot/cpu-profile-urls.test.ts", "a collection ends", 3],
  ] as const;
  for (const [file, pattern, rounds] of files)
    for (const [name, env] of Object.entries(variants)) {
      const results: Record<string, number> = {};
      const started = performance.now();
      for (let i = 0; i < rounds && performance.now() - started < 25_000; i++) {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "test", join(import.meta.dir, file), "-t", pattern],
          env: { ...bunEnv, ...env },
          stdout: "ignore",
          stderr: "pipe",
        });
        for (const [line] of (await proc.stderr.text()).matchAll(
          /^(\(fail\).*| *\d+ (pass|fail)|.*In vain: \d.*)$/gm,
        )) {
          const key = line.replace(/ \[.*/, "").trim();
          results[key] = (results[key] ?? 0) + 1;
        }
      }
      console.log(`TEMPORARY ${file} ${name} ${Math.round(performance.now() - started)} ms`, JSON.stringify(results));
    }
  throw new Error("TEMPORARY: this head is not to be green");
}, 170_000);
