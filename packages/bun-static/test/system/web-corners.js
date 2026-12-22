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
