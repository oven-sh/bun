// WebKit's CI runs JSTests/threads on Linux alone. ./jstests has unchanged copies of those in which a thread reads without a lock what
// another changes or publishes, or waits for another. Change them there, and copy them. ../jsc-stress/LICENSE has their license.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { badSchedules, hasLongTimeSlices, interpreted, run, withJIT, type Schedule } from "./schedules";

const folder = join(import.meta.dir, "jstests");
const files = readdirSync(folder).filter(file => file.endsWith(".js"));

const passesUnder = (schedule: Schedule, way: typeof withJIT) => async (file: string) => {
  const [required] = /^\/\/@ requireOptions\(.*/m.exec(readFileSync(join(folder, file), "utf8"))!;
  const options = required.matchAll(/"--(\w+)=(.*?)"/g).map(([, name, value]) => ["BUN_JSC_" + name, value]);
  const result = await run([...way("jstests-fixture.cjs")(), file], schedule, Object.fromEntries(options));
  expect(result).toEqual({ stdout: "passed\n", stderr: "", exitCode: 0 });
};

// One at a time: a processor only reorders what threads do at the same moment.
describe("in parallel", () => {
  test.each(files)("%s", passesUnder({}, interpreted), 120_000);
  test.each(files)("%s with the JIT", passesUnder({}, withJIT), 120_000);
});

const takesTurnsBySpinning =
  /^(?:buffers-detach|elements-bad-time|elements-frozen|objects-dictionaries|reflect-structure-caches)\./;

describe.concurrent.each(Object.entries(badSchedules))("%s", (_, schedule) => {
  const isTooSlow = (file: string) => schedule.isOnOneCore && hasLongTimeSlices && takesTurnsBySpinning.test(file);
  const fastEnough = files.filter(file => !isTooSlow(file));
  test.each(fastEnough)("%s", passesUnder(schedule, interpreted), 120_000);
  test.each(fastEnough)("%s with the JIT", passesUnder(schedule, withJIT), 120_000);
});
