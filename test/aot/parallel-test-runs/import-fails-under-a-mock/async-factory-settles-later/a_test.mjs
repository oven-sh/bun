import { test, vi } from "bun:test";
const nextMacrotask = () => new Promise(resolve => setImmediate(resolve));
const describe = promise =>
  promise.then(
    it => it.value + ", " + it.call(),
    error => "rejected with " + error.name,
  );
test("the module fails while a mock is registered over it", async () => {
  let open;
  globalThis.gate = new Promise(resolve => {
    open = resolve;
  });
  const started = new Promise(resolve => {
    globalThis.reportStart = resolve;
  });
  const first = describe(import("./part.mjs"));
  await started;
  await nextMacrotask();
  let releaseFactory;
  const released = new Promise(resolve => {
    releaseFactory = resolve;
  });
  vi.doMock("./part.mjs", async () => {
    await released;
    return { value: "mock", call: () => "mock call" };
  });
  const second = describe(import("./part.mjs"));
  open();
  console.log("first:", await first);
  releaseFactory();
  console.log("second:", await second);
  await nextMacrotask();
  console.log("later:", await describe(import("./part.mjs")));
  console.log("later again:", await describe(import("./part.mjs")));
  console.log("evaluations:", globalThis.evaluations);
});
