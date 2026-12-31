import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { isHardened, locksEnvironment } from "../../../aot/hardened";
import { endOfCompiledTestRun } from "./compiled-test-run";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "frames keep their values",
  "numbers stay in their registers",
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

const signsReturnAddresses = isArm64 && isHardened;
const threadsCanMove = !signsReturnAddresses;
const smallHeap = { BUN_JSC_gcMaxHeapSize: "500000", BUN_JSC_scribbleFreeCells: "1" };
const everyWait = { BUN_JSC_jsThreadsMoveAtEveryWait: "1" };

describe.skipIf(locksEnvironment)("compiled Threads move between VMs", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "migration.exe" : "migration");

  beforeAll(async () => {
    dir = tempDir("threads-migration", {});
    const fixture = join(import.meta.dir, "migration-fixture.js");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  const passesWith =
    (env: object, fewestMoves: number, mostMoves = Infinity, program = executable) =>
    async (name: string) => {
      const options = {
        BUN_JSC_useJSThreadMigration: "1",
        BUN_JSC_jsThreadCarriers: "4",
        BUN_JSC_logJSThreadScheduler: "1",
        ...env,
      };
      const { stdout, stderr: log, exitCode } = await run([program(), name], options);
      const stderr = log.replace(/^\[Threads: .*\r?\n/gm, "");
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
      const moves = Array.from(log.matchAll(/(\d+) moved/g), match => +match[1]);
      expect(Math.max(0, ...moves)).toBeWithin(fewestMoves, mostMoves + 1);
    };

  test.concurrent.each(cases)("%s", passesWith({}, 0));
  test.concurrent.each(cases)("kept apart: %s", passesWith({ BUN_JSC_jsThreadsKeptApart: "16" }, 0));
  test.concurrent
    .skipIf(!threadsCanMove || navigator.hardwareConcurrency < 2)
    .each(["a woken Thread does not wait for the one that runs on its VM"])(
    "%s",
    passesWith({ BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadTimeSlice: "1000000000" }, 1),
  );

  describe.if(isASAN || isDebug)("waiting as where return addresses are signed", () => {
    const native = { BUN_JSC_jsThreadsWaitInNativeFrames: "1" };
    const staying = { ...native, BUN_JSC_useJSThreadMigration: "0", BUN_JSC_jsThreadsKeptApart: "16" };
    test.concurrent.each(cases)("%s", passesWith(staying, 0, 0));
    test.concurrent.each(["frames keep their values"])(
      "none can move: %s",
      passesWith({ ...native, ...everyWait }, 0, 0),
    );
  });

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

  // ARM64 reaches the words beyond the first 4096 through a register that points into the frame.
  describe.if(threadsCanMove)("a large frame", () => {
    const program = () => join(String(dir), isWindows ? "large.exe" : "large");

    beforeAll(async () => {
      const each = (line: (i: number) => string) => Array.from({ length: 4500 }, (_, i) => line(i)).join("\n");
      const source = `
        const gate = { arrived: 0 };
        function meet() {
          const end = (Atomics.add(gate, "arrived", 1) | 31) + 1;
          if (Atomics.load(gate, "arrived") >= end) Atomics.notify(gate, "arrived");
          for (let seen; (seen = Atomics.load(gate, "arrived")) < end; ) Atomics.wait(gate, "arrived", seen);
        }
        function large(seed, meet) {
          let sum = 0;
          for (let round = 0; round < 10; round++) {
            const v0 = seed + round;
            ${each(i => `const v${i + 1} = v${i} + 0.5;`)}
            meet();
            ${each(i => `sum += v${i};`)}
          }
          return sum;
        }
        const threads = Array.from({ length: 32 }, (_, i) => new Thread(() => large(i, meet)));
        console.log(threads.every((thread, i) => thread.join() === large(i, () => {})) ? "ok" : "wrong sum");`;
      await Bun.write(program() + ".js", source);
      expect(await run([bunExe(), "compile", program() + ".js", "--outfile", program()])).toMatchObject({
        exitCode: 0,
      });
    }, 120_000);

    test.each(["keeps its values"])("%s", passesWith(everyWait, 50, Infinity, program));
  });
});

test.skipIf(locksEnvironment || !threadsCanMove)(
  "the heirs of Threads that can move don't pass for each other",
  async () => {
    using dir = tempDir("moved-owner", {
      "a.test.js": `
      import { Database } from "bun:sqlite";
      import { expect, test } from "bun:test";
      import { share } from "node:stream/iter";
      const state = { running: 0, never: 0 };
      function occupyNativeThread() {
        Atomics.add(state, "running", 1);
        while (Atomics.load(state, "running") < 4);
      }
      await Promise.all([0, 1, 2, 3].map(() => new Thread(occupyNativeThread).asyncJoin()));
      function inTaskFor(object, call) {
        const { promise, resolve } = Promise.withResolvers();
        object.cancel = () => resolve(Promise.try(call));
        expect(() => share([]).cancel.call(object)).toThrow(ConcurrentAccessError);
        return promise;
      }
      async function makeAroundMove() {
        const thread = new Thread(() => [new TextDecoder(), (Atomics.wait(state, "never", 0), new TextDecoder())]);
        while (Atomics.notify(state, "never") === 0) await new Promise(setImmediate);
        return thread.asyncJoin();
      }
      async function haveTwoHeirs([a, b]) {
        const [owner, object, timer] = await inTaskFor(a, () => [Thread.current.id, Thread.restrict({ a: "read" }), setInterval(() => {}, 1e6)]);
        const [reader, result] = await inTaskFor(b, async () => [Thread.current.id, await Promise.try(() => object.a).catch(it => it.name)]);
        await inTaskFor(a, () => clearInterval(timer));
        expect(result).toBe(reader === owner ? "read" : "ConcurrentAccessError");
        return reader !== owner;
      }
      test("one Thread on two VMs", async () => {
        let hasMoved = false;
        for (let i = 0; i < 1000 && !hasMoved; i++) hasMoved = await haveTwoHeirs(await makeAroundMove());
        expect({ hasMoved }).toEqual({ hasMoved: true });
      });
      test("one Thread on one VM", async () => {
        const make = () => Array.from({ length: 2 }, () => new TextDecoder());
        expect(await haveTwoHeirs(await new Thread(make).asyncJoin())).toBe(false);
      });
      test("native code waits for a promise", async () => {
        const element = it => new Promise(setImmediate).then(() => void it.remove());
        const rewrite = () => new HTMLRewriter().on("p", { element }).transform(new Response("a<p>b</p>")).text();
        expect(await inTaskFor((await makeAroundMove())[0], rewrite)).toBe("a");
      });
      test("two Threads", async () => {
        const make = () => new Thread(() => new TextDecoder()).asyncJoin();
        for (let i = 0; i < 10; i++) expect(await haveTwoHeirs([await make(), await make()])).toBe(true);
      });
      test("SQLite", async () => {
        const query = new Database().query("with c(x) as (select 1 union all select x + 1 from c where x < 2000) select 'a' || x from c");
        const rows = query.all();
        for (let i = 0; i < 10; i++) {
          const results = (await makeAroundMove()).map(it => inTaskFor(it, () => query.all()));
          expect(await Promise.all(results)).toEqual([rows, rows]);
        }
      });`,
    });
    const cmd = [
      bunExe(),
      "test",
      `--cwd=${dir}`,
      "--aot",
      "--useJSThreads",
      "--experimental-stream-iter",
      "--timeout=30000",
    ];
    const env = { ...everyWait, BUN_JSC_useJSThreadMigration: "1", BUN_JSC_jsThreadCarriers: "4" };
    expect(await run(cmd, env)).toMatchObject(endOfCompiledTestRun(5));
  },
  120_000,
);
