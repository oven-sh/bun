import { test, vi } from "bun:test";
const runEventLoop = async count => {
  for (let i = 0; i < count; i++) await new Promise(done => setImmediate(done));
};
const describeError = error => "threw " + (/^snapped/.test(error.message) ? error.message : error.constructor.name);
const tryRequire = name => {
  try {
    return String(require(name).label);
  } catch (error) {
    return describeError(error);
  }
};
test("failed factory is not recalled", async () => {
  let openSpoolGate,
    openBobbinGate,
    spoolCalls = 0,
    bobbinCalls = 0;
  const spoolGate = new Promise(done => (openSpoolGate = done));
  const bobbinGate = new Promise(done => (openBobbinGate = done));
  vi.doMock("./spool.mjs", async () => {
    spoolCalls++;
    await spoolGate;
    throw new Error("snapped at first");
  });
  vi.doMock("./bobbin.mjs", async () => {
    bobbinCalls++;
    await bobbinGate;
    return { thread: "wound" };
  });
  console.log("the first:", tryRequire("./loom.mjs"));
  openSpoolGate();
  await runEventLoop(5);
  console.log("the factories were called", spoolCalls, "and", bobbinCalls, "times once the first has failed");
  console.log("the fresh one:", tryRequire("./shuttle.mjs"));
  console.log("the factories were called", spoolCalls, "and", bobbinCalls, "times behind the fresh one");
  openBobbinGate();
  await runEventLoop(5);
  console.log("the factories were called", spoolCalls, "and", bobbinCalls, "times once the other has settled");
});
