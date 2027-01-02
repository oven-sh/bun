import { fullGC, heapStats } from "bun:jsc";
import { expect, test } from "bun:test";
import vm from "node:vm";

test("a context can be collected before the job that has made it ends", () => {
  // Bun.gc() would also let go of what WeakRefs keep for the job.
  const count = () => (fullGC(), heapStats().objectTypeCounts.DataView ?? 0);
  const before = count();
  for (let n = 0; n < 50; n++) expect(vm.runInNewContext("n", { n, held: new DataView(new ArrayBuffer(1)) })).toBe(n);
  expect(count() - before).toBeLessThan(10);
});

// Its promise would never settle.
test.each([
  "WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))",
  "Atomics.waitAsync(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1).value",
])("a context is not collected in the job in which it has started %s", code => {
  const count = () => (fullGC(), heapStats().objectTypeCounts.Int16Array ?? 0);
  const before = count();
  for (let n = 0; n < 50; n++) vm.runInContext(code, vm.createContext({ held: new Int16Array(1) }));
  expect(count() - before).toBeGreaterThan(40);
  Bun.gc(true);
  expect(count() - before).toBeLessThan(10);
});

test("measureMemory() has an entry for each context", async () => {
  const count = async () => (Bun.gc(true), ((await vm.measureMemory({ mode: "detailed" })) as any).other.length);
  const kept = Array.from({ length: 40 }, (_, n) => vm.createContext(n % 2 ? {} : vm.constants.DONT_CONTEXTIFY));
  for (const context of kept) expect(vm.createContext(context)).toBe(context);
  for (let n = 0; n < 20; n++) vm.createContext(vm.constants.DONT_CONTEXTIFY);
  expect(await count()).toBeWithin(40, 50);
  expect(kept.every(vm.isContext)).toBe(true);
});
