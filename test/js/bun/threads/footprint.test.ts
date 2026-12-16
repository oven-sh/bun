import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isASAN,
  isDebug,
  isLinux,
  libcPathForDlopen,
  tempDir,
  tls,
  withoutAsanQuarantine,
} from "harness";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";
import { hasHardenedMalloc } from "../../../aot/hardened-malloc";

const fixture = join(import.meta.dir, "footprint-fixture.ts");

// A copy of it for each thread would be over every limit.
const large = Buffer.alloc(30_000, "x").toString();
const env = { ...bunEnv, ...Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`LARGE_${i}`, large])) };

const run = (...cmd: string[]) => runWith(env, cmd);

async function runWith(env: NodeJS.Dict<string>, cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const ok = { stdout: "ok\n", stderr: "", exitCode: 0 };

// Kills at mincore() and process_madvise(), as SystemCallFilter=@system-service of an older systemd does.
function runUnderFilter(...cmd: string[]) {
  const script = `
    import { dlopen, ptr } from "bun:ffi";
    const signature = { args: ["i32", "usize", "usize", "usize", "usize"], returns: "i32" };
    const { prctl } = dlopen(${JSON.stringify(libcPathForDlopen())}, { prctl: signature }).symbols;
    const [LOAD, SKIP_UNLESS, RETURN, KILL, ALLOW] = [0x20, 0x01000015, 6, 0x80000000, 0x7fff0000];
    const rules = [process.arch === "x64" ? 27 : 232, 440].flatMap(call => [SKIP_UNLESS, call, RETURN, KILL]);
    globalThis.filter = Uint32Array.of(LOAD, 0, ...rules, RETURN, ALLOW);
    globalThis.program = BigUint64Array.from([filter.length / 2, ptr(filter)], BigInt);
    const [PR_SET_NO_NEW_PRIVS, PR_SET_SECCOMP] = [38, 22];
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || prctl(PR_SET_SECCOMP, 2, ptr(program), 0, 0)) throw new Error("no filter");
    process.exitCode = await Bun.spawn(${JSON.stringify(cmd)}, { stdout: "inherit" }).exited;
  `;
  return run(bunExe(), "-e", script);
}

// The threads of a hardened build share no slabs, and with hardened malloc each has some in dozens of heaps.
const ownSlabsInKB = hasHardenedMalloc ? 700 : isHardened ? 100 : 0;

function testLimits(command: () => string[], limits: Record<string, number>) {
  for (const [history, usualLimit] of Object.entries(limits)) {
    const limit = usualLimit + ownSlabsInKB;
    test.concurrent.each(["blocked", "in its event loop", "ended"])(
      `a thread that ${history} and is %s takes less than ${limit} KB`,
      async where => expect(await run(...command(), where, history, String(limit))).toEqual(ok),
      60_000,
    );
    test.concurrent(
      `a thread that ${history} takes less than ${limit} KB under a seccomp filter`,
      async () => expect(await runUnderFilter(...command(), "blocked", history, String(limit))).toEqual(ok),
      60_000,
    );
  }
}

// The limits are for pages of 4 KB, blocks of 16 KB, and an allocator that does not write to what it hands out.
describe.skipIf(!isLinux || process.arch !== "x64" || isASAN || isDebug)("resident memory", () => {
  describe("bun --useJSThreads", () => {
    testLimits(() => [bunExe(), "--useJSThreads", fixture], { "has done nothing": 330, "has worked": 450 });
  });

  test.concurrent.each([
    ["joins", "new Thread(nothing).join()"],
    ["continues on", "settledByNewThread()"],
  ])(
    "a module that %s a new thread at each top-level await does not grow",
    async (_, awaited) => {
      // A claim that is kept for each await would add 300 bytes.
      const script = `
        const nothing = () => {}, count = 5000, sizes = [];
        function settledByNewThread() {
          const box = { resolve: null };
          new Thread(() => (Atomics.wait(box, "resolve", null), box.resolve()));
          return { then: resolve => (Atomics.store(box, "resolve", resolve), Atomics.notify(box, "resolve")) };
        }
        for (let round = 0; round < 30; round++) {
          for (let i = 0; i < count; i++) await ${awaited};
          Bun.gc(true);
          sizes.push(process.memoryUsage.rss());
        }
        const median = sizes.slice(1).map((size, i) => (size - sizes[i]) / count).sort((a, b) => a - b)[14];
        console.log(median < 150 ? "ok" : median + " bytes each");
      `;
      expect(await run(bunExe(), "--useJSThreads", "-e", script)).toEqual(ok);
    },
    60_000,
  );

  test.concurrent.each([
    ["zstd", "zlib.zstdCompressSync(text)"],
    ["Brotli", "zlib.brotliCompressSync(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 2 } })"],
    ["YAML", "{ for (let i = 0; i < 1000; i++) Bun.YAML.parse(list); return Bun.YAML.parse(list); }"],
  ])(
    "an idle thread gives back what %s keeps for the next call",
    async (_, use) => {
      // Each keeps about 900 KB.
      const script = `
        const assert = require("node:assert"), fs = require("node:fs"), zlib = require("node:zlib");
        const residentKB = () => parseInt(fs.readFileSync("/proc/self/smaps_rollup", "utf8").split("Anonymous:")[1]);
        const text = Buffer.from(Array.from({ length: 20000 }, (_, i) => i * 7919).join());
        const list = "[" + [..."abcdefghijklmnopqrst"] + "]", use = () => ${use};
        const expected = use(), count = 8, state = { done: 0, step: 0 };
        const threads = Array.from({ length: count }, () => new Thread(() => {
          for (const step of [0, 1]) {
            Atomics.add(state, "done", 1);
            Atomics.notify(state, "done");
            while (Atomics.load(state, "step") === step) Atomics.wait(state, "step", step);
            assert(Bun.deepEquals(use(), expected));
          }
        }));
        const goOn = () => (Atomics.add(state, "step", 1), Atomics.notify(state, "step"));
        const waitFor = all => { for (let done; (done = Atomics.load(state, "done")) < all; ) Atomics.wait(state, "done", done); };
        waitFor(count);
        Bun.gc(true);
        const before = residentKB(), deadline = performance.now() + 20_000;
        goOn();
        waitFor(2 * count);
        for (let each, round = 0; (each = (residentKB() - before) / count) > 350; round++) {
          assert(performance.now() < deadline, each + " KB for each thread");
          if (round % 10 === 0) Bun.gc(true);
          await Bun.sleep(20);
        }
        goOn();
        for (const thread of threads) thread.join();
        console.log("ok");
      `;
      expect(await run(bunExe(), "--useJSThreads", "-e", script)).toEqual(ok);
    },
    60_000,
  );

  describe("bun compile", () => {
    let dir: ReturnType<typeof tempDir>;
    const executable = () => join(String(dir), "footprint");

    beforeAll(async () => {
      dir = tempDir("threads-footprint", {});
      expect(await run(bunExe(), "compile", fixture, "--outfile", executable())).toMatchObject({ exitCode: 0 });
    }, 120_000);

    afterAll(() => dir[Symbol.dispose]());

    testLimits(() => [executable()], { "has done nothing": 520, "has worked": 750 });
  });

  test("a compiled program keeps no list of the constructors of dead node:vm contexts", async () => {
    // Such a list would be one block of 1.2 MB.
    using dir = tempDir("threads-footprint-contexts", {
      "main.js": `
        import { heapStats } from "bun:jsc";
        import assert from "node:assert";
        import vm from "node:vm";
        function largeBlocks() {
          Bun.gc(true);
          const { pages } = heapStats({ dump: true }).mimallocDump.heaps.find(heap => heap.seq === 0);
          return pages.map(page => page.block_size).filter(size => size > 600_000);
        }
        const readGlobals = new vm.Script("for (const name of Object.getOwnPropertyNames(globalThis)) globalThis[name];");
        function useContexts(length) {
          for (const context of Array.from({ length }, () => vm.createContext({}))) readGlobals.runInContext(context);
        }
        new Thread(() => {}).join();
        useContexts(1);
        const before = largeBlocks();
        useContexts(1000);
        for (let now, deadline = performance.now() + 10_000; (now = largeBlocks()).length > before.length; ) {
          assert(performance.now() < deadline, \`[\${before}] became [\${now}]\`);
          await Bun.sleep(20);
        }
        console.log("ok");`,
    });
    const [source, executable] = ["main.js", "main"].map(name => join(String(dir), name));
    expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
    expect(await run(executable)).toEqual(ok);
  }, 120_000);

  describe("the table of lookups of a compiled thread", () => {
    let dir: ReturnType<typeof tempDir>;
    const executable = () => join(String(dir), "lookups");

    beforeAll(async () => {
      dir = tempDir("threads-footprint-lookups", {});
      const source = join(import.meta.dir, "footprint-lookups-fixture.js");
      expect(await run(bunExe(), "compile", source, "--outfile", executable())).toMatchObject({ exitCode: 0 });
    }, 120_000);

    afterAll(() => dir[Symbol.dispose]());

    test.concurrent.each([
      ["does not grow for rare conflicts", "busy", 2800],
      ["is given back when the thread is idle", "idle", 1800],
    ])("%s", async (_, mode, limit) => expect(await run(executable(), mode, String(limit))).toEqual(ok), 60_000);
  });
});

test.concurrent.skipIf(!isLinux)("the stacks of many threads are released under a seccomp filter", async () => {
  const script = `
    const state = { waiting: 0, mayEnd: 0 };
    const wait = () => (Atomics.add(state, "waiting", 1), Atomics.wait(state, "mayEnd", 0));
    const threads = Array.from({ length: 1000 }, () => new Thread(wait));
    while (Atomics.load(state, "waiting") < threads.length) await Bun.sleep(1);
    Atomics.store(state, "mayEnd", 1);
    Atomics.notify(state, "mayEnd");
    for (const thread of threads) thread.join();
    console.log("ok");
  `;
  const oneCarrier = ["env", "BUN_JSC_jsThreadCarriers=1", "BUN_JSC_jsThreadSpareCarriers=0"];
  expect(await runUnderFilter(...oneCarrier, bunExe(), "--useJSThreads", "-e", script)).toEqual(ok);
});

test.concurrent("a thread that waits for long in a request handler keeps the request", async () => {
  const script = `
    const header = Buffer.alloc(12_000, "h").toString();
    const thread = new Thread(async () => {
      using server = Bun.serve({
        port: 0,
        async fetch(request) {
          // Until the thread has released its memory.
          Atomics.wait({ value: 0 }, "value", 0, 800);
          return new Response(request.headers.get("large") + (await request.text()));
        },
      });
      return await (await fetch(server.url, { method: "POST", headers: { large: header }, body: "body" })).text();
    });
    console.log((await thread.asyncJoin()) === header + "body" ? "ok" : "lost");
  `;
  expect(await run(bunExe(), "--useJSThreads", "-e", script)).toEqual(ok);
});

test.concurrent("threads have the whole environment after one of them has changed its own copy", async () => {
  const script = `
    const seenByChild = () =>
      Bun.spawnSync([process.execPath, "-p", "process.env.LARGE_3.length + ' ' + process.env.NO_PROXY"]).stdout.toString();
    process.env.NO_PROXY = "first";
    new Thread(() => {
      console.write(seenByChild());
      process.env.NO_PROXY = "second";
      console.write(seenByChild() + new Thread(seenByChild).join());
    }).join();
  `;
  expect(await run(bunExe(), "--useJSThreads", "-e", script)).toEqual({
    ...ok,
    stdout: "30000 first\n30000 second\n30000 second\n",
  });
});

// Each has a body of 1 MB. The second worker is past an `await`, which counts as a turn of its event loop.
test.concurrent.each(["function", "async function"])(
  "stopped servers are freed though a Thread that only blocks, in its %s, has collected them",
  async kind => {
    const onOneNativeThread = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const env = withoutAsanQuarantine({ ...bunEnv, ...onOneNativeThread });
    const command = [bunExe(), "--useJSThreads", join(import.meta.dir, "footprint-servers-fixture.js"), kind];
    // 80 of them stayed.
    expect(await runWith(env, [...command, isASAN || isDebug ? "50" : "30"])).toEqual(ok);
  },
);

describe.concurrent.each(["TCP", "TLS"])("spare event loops that have received by %s", protocol => {
  const onOneNativeThread = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
  const command = [bunExe(), "--useJSThreads", join(import.meta.dir, "footprint-loops-fixture.js"), protocol];
  const runLoops = (...args: string[]) =>
    runWith({ ...bunEnv, ...onOneNativeThread, TEST_TLS: JSON.stringify(tls) }, [...command, ...args]);

  test("can be used again", async () => expect(await runLoops("busy")).toEqual(ok), 60_000);

  // With their buffers they keep over 100 KB each, or 160 with TLS. Otherwise up to 30, or 50.
  test.skipIf(!isLinux || process.arch !== "x64" || isASAN || isDebug).each(["idle", "busy"])(
    "give back their buffers if their native thread stays %s",
    async afterwards => expect(await runLoops(afterwards, protocol === "TLS" ? "100" : "60")).toEqual(ok),
    60_000,
  );
});
