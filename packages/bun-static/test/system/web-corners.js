import { checkpoint, log } from "./common.js";

try {
  new URL();
} catch (error) {
  log(error.name, error.code, error.message);
}
{
  const record = { a: { toString: () => delete record.c }, b: undefined, c: 3 };
  log(`${new URLSearchParams(record)}`);
}
performance.measure("measure", { start: 1, end: 2 });
performance.mark("mark", { startTime: 1 });
log(performance.getEntries().map(({ name }) => name));
for (const Observer of [PerformanceObserver, require("node:perf_hooks").PerformanceObserver]) {
  const observer = new Observer((list, given) => log(given === observer, ...list.getEntries().map(({ name }) => name)));
  observer.observe({ type: "measure", buffered: true });
  performance.measure("waiting", { start: 0, end: 2 });
  for (const type of ["gc", "mark"]) (observer.observe({ type, buffered: true }), log(type));
  await new Promise(setImmediate);
  observer.disconnect();
  process.once("uncaughtException", error => log(error));
  const failing = new Observer(() => {
    throw "thrown";
  });
  log(failing.observe({ type: "mark", buffered: true }), failing.disconnect());
}
checkpoint();

if (process.env.ENGINE_AT) {
  log(performance.toJSON().timeOrigin === performance.timeOrigin, Object.keys(performance.toJSON()));
  try {
    require("node:url").domainToASCII();
  } catch (error) {
    log(error.code);
  }
}
const [{ blob }, { Readable }] = [require("node:stream/consumers"), require("node:stream")];
globalThis.Blob = class {};
log(await (await blob(Readable.from(["a"]))).text());
