import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "frames keep their values",
  "frames of callbacks, iterators and spread calls",
  "a string is built across waits",
  "a Map is changed on another VM",
  "fields of a subclass of Error lie elsewhere on another VM",
  ...(isLinux ? ["a Thread keeps its kernel thread once it has asked for that one's time"] : []),
  "state of a Thread",
  "exceptions end the holds that they leave",
  "the stack overflows after a wait",
  "no write under a Lock is lost",
  "no write to a Thread's own objects is lost",
  "Threads join their siblings",
  "a Thread starts its event loop after a wait",
  "a Thread can go on using what belongs to a VM",
  "a Thread moves with objects that any thread can use",
  "Threads are terminated while they move",
];

const threadsCanMove = isLinux && process.arch === "x64" && !isASAN;
const smallHeap = { BUN_JSC_gcMaxHeapSize: "500000", BUN_JSC_scribbleFreeCells: "1" };
const everyWait = { BUN_JSC_jsThreadsMoveAtEveryWait: "1" };

describe.skipIf(locksEnvironment)("compiled Threads move between VMs", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), "migration");

  beforeAll(async () => {
    dir = tempDir("threads-migration", {});
    const fixture = join(import.meta.dir, "migration-fixture.js");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  const passesWith =
    (env: object, fewestMoves: number, mostMoves = Infinity) =>
    async (name: string) => {
      const options = {
        BUN_JSC_useJSThreadMigration: "1",
        BUN_JSC_jsThreadCarriers: "4",
        BUN_JSC_logJSThreadScheduler: "1",
        ...env,
      };
      const { stdout, stderr: log, exitCode } = await run([executable(), name], options);
      const stderr = log.replace(/^\[Threads: .*\r?\n/gm, "");
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
      const moves = Array.from(log.matchAll(/(\d+) moved/g), match => +match[1]);
      expect(Math.max(0, ...moves)).toBeWithin(fewestMoves, mostMoves + 1);
    };

  test.concurrent.each(cases)("%s", passesWith({}, 0));
  test.concurrent
    .skipIf(!threadsCanMove || navigator.hardwareConcurrency < 2)
    .each(["a woken Thread does not wait for the one that runs on its VM"])(
    "%s",
    passesWith({ BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadTimeSlice: "1000000000" }, 1),
  );

  describe.if(threadsCanMove)("under stress", () => {
    test.concurrent.each(cases)("small heap: %s", passesWith(smallHeap, 0));
    test.concurrent.each(cases)("at every wait: %s", passesWith(everyWait, 50));
    test.concurrent.each(cases)("at every wait, small heap: %s", passesWith({ ...everyWait, ...smallHeap }, 50));
    test.concurrent.each(["frames keep their values", "state of a Thread", "Threads join their siblings"])(
      "with shared stacks: %s",
      passesWith({ ...everyWait, BUN_JSC_jsThreadStacksPerCarrier: "1" }, 0),
    );
    test.concurrent.each(["two Threads take turns on the last stack"])(
      "%s",
      passesWith(
        {
          ...everyWait,
          BUN_JSC_jsThreadCarriers: "1",
          BUN_JSC_jsThreadSpareCarriers: "0",
          BUN_JSC_jsThreadTimeSlice: "1000000000",
          BUN_JSC_jsThreadStacksBeforeFailure: "2",
        },
        0,
      ),
    );
    test.concurrent.each(["frames keep their values"])(
      "turned off: %s",
      passesWith({ ...everyWait, BUN_JSC_useJSThreadMigration: "0" }, 0, 0),
    );
  });
});
