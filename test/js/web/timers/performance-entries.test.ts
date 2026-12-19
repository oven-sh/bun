import { estimateShallowMemoryUsageOf } from "bun:jsc";
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { createSecretKey } from "node:crypto";

test("memory usage of Performance", () => {
  const initial = estimateShallowMemoryUsageOf(performance);
  for (let i = 0; i < 1024; i++) {
    performance.mark(`mark-${i}`);
  }
  const final = estimateShallowMemoryUsageOf(performance);

  for (let i = 1; i < 1024; i++) {
    performance.measure(`measure-${i}`, `mark-${i}`, `mark-${i - 1}`);
  }
  const final2 = estimateShallowMemoryUsageOf(performance);
  expect(final2).toBeGreaterThan(final);
  expect(final).toBeGreaterThan(initial);
});

test("a mark reports the CryptoKey and KeyObject in its detail to the GC", async () => {
  const bytes = new Uint8Array(1 << 16).fill(1);
  const detail = [
    await crypto.subtle.importKey("raw-secret", bytes, "PBKDF2", false, ["deriveBits"]),
    createSecretKey(bytes),
  ];
  const before = estimateShallowMemoryUsageOf(performance);
  try {
    performance.mark("keys", { detail });
    expect(estimateShallowMemoryUsageOf(performance) - before).toBeGreaterThanOrEqual(2 * bytes.length);
  } finally {
    performance.clearMarks("keys");
  }
});

test("getEntries() omits entries removed by clearMarks(name) and clearMeasures(name)", () => {
  performance.clearMarks();
  performance.clearMeasures();

  performance.mark("kept-mark");
  performance.mark("dropped-mark");
  performance.mark("dropped-mark");
  performance.clearMarks("dropped-mark");
  performance.clearMarks("missing-mark");

  performance.measure("kept-measure");
  performance.measure("dropped-measure");
  performance.measure("dropped-measure");
  performance.clearMeasures("dropped-measure");
  performance.clearMeasures("missing-measure");

  const names = (entries: PerformanceEntryList) => entries.map(entry => `${entry.entryType}:${entry.name}`).sort();
  expect(names(performance.getEntries())).toEqual(["mark:kept-mark", "measure:kept-measure"]);
  expect(names(performance.getEntriesByType("mark"))).toEqual(["mark:kept-mark"]);
  expect(names(performance.getEntriesByType("measure"))).toEqual(["measure:kept-measure"]);

  performance.mark("kept-mark");
  performance.measure("kept-measure");
  expect(names(performance.getEntries())).toEqual([
    "mark:kept-mark",
    "mark:kept-mark",
    "measure:kept-measure",
    "measure:kept-measure",
  ]);

  performance.clearMarks();
  performance.clearMeasures();
  expect(performance.getEntries()).toEqual([]);
});

test("entries that start at the same time come in the order of their creation, marks first", async () => {
  performance.clearMarks();
  performance.clearMeasures();
  const marks = Array.from({ length: 40 }, (_, i) => `mark-${i}`);
  const measures = marks.map(name => name.replace("mark", "measure"));
  for (const name of measures) performance.measure(name, { start: 5, end: 6 });
  for (const name of marks) performance.mark(name, { startTime: 5 });

  const names = (entries: PerformanceEntry[]) => entries.map(entry => entry.name);
  expect(names(performance.getEntries())).toEqual([...marks, ...measures]);
  expect(names(performance.getEntriesByType("mark"))).toEqual(marks);
  expect(names(performance.getEntriesByType("measure"))).toEqual(measures);

  const { promise, resolve } = Promise.withResolvers<PerformanceObserverEntryList>();
  const observer = new PerformanceObserver(resolve);
  observer.observe({ type: "mark", buffered: true });
  expect(names((await promise).getEntries())).toEqual(marks);
  observer.disconnect();

  performance.clearMarks();
  performance.clearMeasures();
});

test("performance.timing is the same object after a collection", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `(() => void (performance.timing.tag = "kept"))();
       setImmediate(() => {
         Bun.gc(true);
         console.log(performance.timing.tag);
       });`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("kept\n");
  expect(await proc.exited).toBe(0);
});

test("a mark with an empty name keeps it", () => {
  (() => {
    for (let i = 0; i < 20; i++) performance.mark("");
  })();
  Bun.gc(true);
  expect(performance.getEntriesByType("mark").map(it => it.name)).toEqual(Array(20).fill(""));
  performance.clearMarks();
});
