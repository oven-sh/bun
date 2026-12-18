// TEMPORARY: says what keeps a dropped handle of startCpuProfile() alive on Alpine x64. It goes out with the next commit.
import { test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("TEMPORARY", async () => {
  using dir = tempDir("temporary-diagnosis", {
    ...{
      "common.mjs":
        'import { heapStats } from "bun:jsc";\nimport { diagnose } from "./diagnose.mjs";\nexport async function until(what, isDone) {\n  for (const end = performance.now() + Number(process.env.PATIENCE ?? 400); !isDone(); await Bun.sleep(1))\n    if (performance.now() > end) console.log("In vain: " + what), diagnose(), process.exit(1);\n}\nexport async function drop(worker, count) {\n  for (let i = 0; i < count; i++) await worker.startCpuProfile();\n}\nexport const collectAllBut = count =>\n  until(count + " are left", () => (Bun.gc(true), (heapStats().objectTypeCounts.WorkerCpuProfile ?? 0) === count));\n',
      "worker.mjs":
        'import { profile } from "bun:jsc";\nimport { Worker, parentPort, workerData as state } from "node:worker_threads";\nimport { collectAllBut } from "./common.mjs";\nparentPort.on("message", () => {});\n',
      "parent.mjs":
        'import { once } from "node:events";\nimport { readdirSync, readFileSync } from "node:fs";\nimport { Worker } from "node:worker_threads";\nimport { collectAllBut, drop, until } from "./common.mjs";\nconst state = new Int32Array(new SharedArrayBuffer(8));\nconst worker = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: state });\nconst samplers = () =>\n  readdirSync("/proc/self/task").filter(thread => {\n    try {\n      return readFileSync("/proc/self/task/" + thread + "/comm", "utf8").trim() === "thread";\n    } catch {}\n  }).length;\nglobalThis.handle = await worker.startCpuProfile();\nawait until("it has started", samplers);\nglobalThis.handle = undefined;\nawait collectAllBut(0);\nawait until("it has ended", () => !samplers());\nawait worker.terminate();\n',
    },
    "diagnose.mjs": readFileSync(join(import.meta.dir, "temporary-diagnosis-fixture.mjs"), "utf8"),
  });
  console.log("TEMPORARY revision", Bun.revision, bunExe());
  const variants = {
    "both off": { BUN_GC_TIMER_DISABLE: "1", BUN_JSC_sweepSynchronously: "1" },
    "timer off": { BUN_GC_TIMER_DISABLE: "1" },
    "sweeper off": { BUN_JSC_sweepSynchronously: "1" },
    "both on": {},
  };
  for (const [name, env] of Object.entries(variants)) {
    const stuck: string[] = [];
    for (let i = 0; i < 10; i++) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.mjs"],
        env: { ...bunEnv, ...env, PATIENCE: "300" },
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      if (stdout || stderr) stuck.push(stdout + stderr);
    }
    console.log(`TEMPORARY ${name}: ${stuck.length} of 10 stuck`);
    stuck.forEach((report, i) =>
      console.log(
        (i < 2
          ? report
          : report
              .split("\n")
              .filter(line => !line.startsWith("  0x"))
              .join("\n")
        ).replace(/^/gm, "TEMPORARY | "),
      ),
    );
  }
  throw new Error("TEMPORARY: this head is not to be green");
}, 170_000);
