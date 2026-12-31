import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { once } from "node:events";
import { GCProfiler, getHeapStatistics, isStringOneByteRepresentation } from "node:v8";
import { Worker } from "node:worker_threads";

describe("v8.isStringOneByteRepresentation", () => {
  test("rejects non-string arguments", () => {
    for (const value of [undefined, null, false, 5n, 5, Symbol(), () => {}, {}]) {
      expect(() => isStringOneByteRepresentation(value as any)).toThrow(
        /The "content" argument must be of type string/,
      );
    }
  });

  test("reports storage width", () => {
    expect(isStringOneByteRepresentation("hello world!")).toBe(true);
    expect(isStringOneByteRepresentation("")).toBe(true);
    expect(isStringOneByteRepresentation("你好😀😃")).toBe(false);
  });
});

test("loading node:v8 does not call a replaced Function.prototype.bind", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const original = Function.prototype.bind;
       let calls = 0;
       Function.prototype.bind = function (...args) {
         calls++;
         return original.apply(this, args);
       };
       require("node:v8");
       Function.prototype.bind = original;
       console.log(calls);`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});

describe("heap_size_limit is the memory available to the process", () => {
  const limit = process.constrainedMemory();

  test("v8.getHeapStatistics(), before and after the heap grows", () => {
    const before = getHeapStatistics();
    const kept = Buffer.alloc(32 * 1024 * 1024, 1);
    const after = getHeapStatistics();
    expect(kept.at(-1)).toBe(1);
    for (const stats of [before, after]) {
      expect(stats).toMatchObject({ heap_size_limit: limit, total_available_size: limit - stats.used_heap_size });
    }
  });

  test("worker.getHeapStatistics()", async () => {
    await using worker = new Worker("setInterval(() => {}, 1e6)", { eval: true });
    await once(worker, "online");
    const stats = await worker.getHeapStatistics();
    expect(stats).toMatchObject({ heap_size_limit: limit, total_available_size: limit - stats.used_heap_size });
  });

  test("v8.GCProfiler", () => {
    const profiler = new GCProfiler();
    profiler.start();
    Bun.gc(true);
    const stats = profiler.stop().statistics[0].afterGC.heapStatistics;
    expect(stats).toMatchObject({ heapSizeLimit: limit, totalAvailableSize: limit - stats.usedHeapSize });
  });

  test("process.report", () => {
    expect((process.report.getReport() as any).javascriptHeap.memoryLimit).toBe(limit);
  });
});

describe("v8.GCProfiler", () => {
  test("class name", () => {
    expect(GCProfiler.name).toBe("GCProfiler");
  });

  test("start/stop records a forced collection", () => {
    const profiler = new GCProfiler();
    profiler.start();
    // Second start() on an active session is a no-op, not an error.
    profiler.start();
    Bun.gc(true);
    const report = profiler.stop();

    expect(report).not.toBeUndefined();
    expect(report!.version).toBeGreaterThan(0);
    expect(report!.startTime).toBeGreaterThanOrEqual(0);
    expect(report!.endTime).toBeGreaterThanOrEqual(report!.startTime);
    expect(Array.isArray(report!.statistics)).toBe(true);
    expect(report!.statistics.length).toBeGreaterThan(0);

    const entry = report!.statistics[0];
    expect(["Scavenge", "MarkSweepCompact"]).toContain(entry.gcType);
    expect(entry.cost).toBeGreaterThanOrEqual(0);

    const heapStatisticsKeys = [
      "externalMemory",
      "heapSizeLimit",
      "mallocedMemory",
      "peakMallocedMemory",
      "totalAvailableSize",
      "totalGlobalHandlesSize",
      "totalHeapSize",
      "totalHeapSizeExecutable",
      "totalPhysicalSize",
      "usedGlobalHandlesSize",
      "usedHeapSize",
    ];
    for (const key of heapStatisticsKeys) {
      expect(entry.beforeGC.heapStatistics[key]).toBeGreaterThanOrEqual(0);
      expect(entry.afterGC.heapStatistics[key]).toBeGreaterThanOrEqual(0);
    }

    const space = entry.afterGC.heapSpaceStatistics[0];
    expect(typeof space.spaceName).toBe("string");
    for (const key of ["spaceSize", "spaceUsedSize", "spaceAvailableSize", "physicalSpaceSize"]) {
      expect(space[key]).toBeGreaterThanOrEqual(0);
    }

    // stop() on an inactive profiler returns undefined rather than throwing.
    expect(profiler.stop()).toBeUndefined();
  });

  test("Symbol.dispose stops without returning a report", () => {
    const profiler = new GCProfiler();
    profiler.start();
    expect(profiler[Symbol.dispose]()).toBeUndefined();
    // Idempotent: a second dispose and a stop() after dispose both no-op.
    expect(profiler[Symbol.dispose]()).toBeUndefined();
    expect(profiler.stop()).toBeUndefined();
  });

  test("restart after stop", () => {
    const profiler = new GCProfiler();
    profiler.start();
    profiler.stop();
    profiler.start();
    Bun.gc(true);
    const report = profiler.stop();
    expect(report).not.toBeUndefined();
    expect(Array.isArray(report!.statistics)).toBe(true);
  });

  test("full collection does not report external memory growing", () => {
    const profiler = new GCProfiler();
    profiler.start();
    Bun.gc(true);
    const report = profiler.stop()!;
    const full = report.statistics.find(e => e.gcType === "MarkSweepCompact");
    expect(full).not.toBeUndefined();
    // JSC zeroes m_extraMemorySize before notifying observers of a full
    // collection, so a prologue sample would under-report and make external
    // memory appear to grow. The implementation reuses the epilogue value.
    expect(full!.beforeGC.heapStatistics.externalMemory).toBe(full!.afterGC.heapStatistics.externalMemory);
    expect(full!.beforeGC.heapStatistics.totalHeapSize).toBe(full!.afterGC.heapStatistics.totalHeapSize);
  });

  test("worker exiting with an open session does not crash", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { Worker } = require("node:worker_threads");
          const w = new Worker(
            'const { GCProfiler } = require("v8"); new GCProfiler().start();',
            { eval: true },
          );
          w.on("error", e => { console.error(e); process.exit(1); });
          w.on("exit", code => { console.log("worker exit " + code); });
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "worker exit 0\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("--expose-gc", () => {
  async function run(...args: string[]) {
    await using process = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      process.stdout.text(),
      process.stderr.text(),
      process.exited,
    ]);
    return { stdout: stdout.trim(), stderr, exitCode };
  }

  test.concurrent("v8.setFlagsFromString() gives gc() to the contexts that node:vm makes afterwards", async () => {
    const script = `
      const v8 = require("node:v8"), vm = require("node:vm");
      const has = () => vm.runInNewContext("typeof gc");
      const before = vm.createContext({});
      const log = [has()];
      v8.setFlagsFromString("--expose-gc");
      log.push(has(), typeof globalThis.gc, vm.runInContext("typeof gc", before), vm.runInNewContext("gc")());
      v8.setFlagsFromString("--no-expose-gc");
      log.push(has());
      v8.setFlagsFromString("--expose_gc");
      log.push(has());
      v8.setFlagsFromString("--noexpose_gc");
      log.push(has());
      v8.setFlagsFromString("--stack-size=900 --expose-gc");
      log.push(has());
      console.log(JSON.stringify(log));
    `;
    const { stdout, stderr, exitCode } = await run("-e", script);
    expect(stderr).toBe("");
    // What Node prints.
    expect(JSON.parse(stdout)).toEqual([
      "undefined",
      "function",
      "undefined",
      "undefined",
      null,
      "undefined",
      "function",
      "undefined",
      "function",
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("on the command line gives gc() to the contexts of node:vm too", async () => {
    const { stdout, stderr, exitCode } = await run(
      "--expose-gc",
      "-p",
      `require("node:vm").runInNewContext("typeof gc")`,
    );
    expect(stderr).toBe("");
    expect(stdout).toBe("function");
    expect(exitCode).toBe(0);
  });
});
