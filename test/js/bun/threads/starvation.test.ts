import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, compileFixture, isASAN, isDebug, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";

const fixture = join(import.meta.dir, "starvation-fixture.js");
const hasCompiler = ["cc", "clang", "gcc"].some(name => Bun.which(name));
const library = hasCompiler ? compileFixture(join(import.meta.dir, "native-waits-fixture.c")) : undefined;
const dir = tempDir("threads-starvation", {});
const executable = join(String(dir), isWindows ? "program.exe" : "program");

async function run(cmd: string[], env = {}) {
  // See getStuck() in the fixture.
  env = { ...env, BUN_JSC_useWasmFastMemory: "0" };
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, LIBRARY: library, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const done = { stdout: "done\n", stderr: "", exitCode: 0 };

beforeAll(async () => {
  expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
}, 300_000);

afterAll(() => dir[Symbol.dispose]());

describe.skipIf(!hasCompiler || locksEnvironment).each([
  ["bun --useJSThreads", [bunExe(), "--useJSThreads", fixture], {}],
  ["bun compile", [executable], { BUN_JSC_useJSThreadMigration: "0" }],
  ["bun compile, Threads move", [executable], { BUN_JSC_useJSThreadMigration: "1" }],
])("a native call holds up no other Thread: %s", (_, cmd, env) => {
  const ways = [
    "wait",
    "timedWait",
    "condition",
    "compute",
    "promise",
    "timer",
    "join",
    "newThreads",
    "afterCrowd",
    "afterBurst",
    "twoRealms",
  ];
  test.concurrent.each(ways)("%s", async way => {
    const twoCarriers = { BUN_JSC_jsThreadCarriers: "2", BUN_JSC_jsThreadsKeptApart: "64" };
    expect(await run([...cmd, way, "10", "5"], { ...env, ...twoCarriers })).toEqual(done);
  });

  test.concurrent("with the default options", async () => {
    expect(await run([...cmd, "mixed", "35", "8"], env)).toEqual(done);
  });
});

test.concurrent.skipIf(isWindows)("waiting Threads leave the program its file descriptors", async () => {
  const source = `
    const state = { waiting: 0, isOpen: 0 };
    for (let i = 1; i <= 200; i++) {
      new Thread(() => (Atomics.add(state, "waiting", 1), Atomics.wait(state, "isOpen", 0, 1e6)));
      while (Atomics.load(state, "waiting") < i) Bun.sleepSync(0.1);
    }
    for (let i = 0; i < 64; i++) require("fs").openSync("/dev/null");
    Atomics.store(state, "isOpen", 1);
    Atomics.notify(state, "isOpen");
    console.log("done");`;
  const limit = 200 + 4 * navigator.hardwareConcurrency;
  expect(
    await run(["sh", "-c", `ulimit -n ${limit} && exec "$@"`, "sh", bunExe(), "--useJSThreads", "-e", source]),
  ).toEqual(done);
});

const countIn = (log: string, what: string) =>
  Number(
    log
      .match(new RegExp(`(\\d+) ${what}`, "g"))
      ?.at(-1)
      ?.split(" ")[0],
  );

test.concurrent("nobody spins for work while long-running Threads use every core", async () => {
  const source = `
    const state = { isOver: 0, isOld: 0 };
    new Thread(() => {
      for (const start = performance.now(); !Atomics.load(state, "isOver"); )
        if (performance.now() - start > 150 && !Atomics.exchange(state, "isOld", 1)) Atomics.notify(state, "isOld");
    });
    Atomics.wait(state, "isOld", 0);
    for (let i = 0; i < 100; i++) Atomics.wait(state, "isOver", 0, 1);
    Atomics.store(state, "isOver", 1);`;
  const env = { WTF_numberOfProcessorCores: "1", BUN_JSC_jsThreadsKeptApart: "16", BUN_JSC_logJSThreadScheduler: "1" };
  const { stderr, exitCode } = await run([bunExe(), "--useJSThreads", "-e", source], env);
  expect(countIn(stderr, "spins")).toBeLessThan(50);
  expect(exitCode).toBe(0);
});

test.concurrent("a Thread that joins its children in order is left the next of them", async () => {
  const source = `
    const state = { step: 0, first: 0 };
    new Thread(() => {
      const oldest = new Thread(() => {
        Atomics.store(state, "step", 1);
        Atomics.notify(state, "step");
        while (Atomics.load(state, "step") < 2);
        for (const end = performance.now() + 10; performance.now() < end; );
        Atomics.wait(state, "first", 0);
      });
      for (const i of [1, 2, 3]) new Thread(() => (Atomics.compareExchange(state, "first", 0, i), Atomics.notify(state, "first")));
      Atomics.wait(state, "step", 0);
      Atomics.store(state, "step", 2);
      oldest.join();
    }).join();
    console.log(state.first);`;
  const env = {
    BUN_JSC_jsThreadCarriers: "1",
    BUN_JSC_jsThreadsKeptApart: "16",
    BUN_JSC_jsThreadTimeSlice: "60000000",
  };
  // Nothing tells the oldest that its parent has got into join(), so an attempt can come too early. Stealing in order always gives 1.
  let result;
  for (let attempts = 10; attempts-- && (!result || result.stdout === "1\n");)
    result = await run([bunExe(), "--useJSThreads", "-e", source], env);
  expect(result).toEqual({ stdout: "2\n", stderr: "", exitCode: 0 });
});

test.concurrent("waiters of one VM go on in their order, with a timeout or without", async () => {
  const source = `
    const [state, order] = [{ waiting: 0, gate: 0 }, []];
    const wait = () => {
      const place = Atomics.add(state, "waiting", 1);
      if (place === 5) return void Atomics.notify(state, "gate");
      Atomics.wait(state, "gate", 0, place === 2 ? 1e9 : Infinity);
      order.push(place);
    };
    await Promise.all(Array.from({ length: 6 }, () => new Thread(wait).asyncJoin()));
    console.log(order.join());`;
  const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_maxJSThreads: "1", BUN_JSC_jsThreadTimeSlice: "60000000" };
  expect(await run([bunExe(), "--useJSThreads", "-e", source], env)).toEqual({
    stdout: "0,1,2,3,4\n",
    stderr: "",
    exitCode: 0,
  });
});

test("Threads that wait for a collection to end do not get ever more VMs", async () => {
  const source = `
    for (let i = 0; i < ${isASAN || isDebug ? 30_000 : 500_000}; i++) globalThis.list = { next: globalThis.list };
    const work = () => { for (const end = performance.now() + 1; performance.now() < end; ); };
    for (let round = 0; round < 40; round++) {
      const threads = Array.from({ length: 8 }, () => new Thread(work));
      Bun.gc(true);
      await Promise.all(threads.map(thread => thread.asyncJoin()));
    }`;
  const env = {
    WTF_numberOfProcessorCores: "2",
    BUN_JSC_jsThreadsKeptApart: "512",
    BUN_JSC_jsThreadTimeSlice: "10",
    BUN_JSC_logJSThreadScheduler: "1",
  };
  const { stderr, exitCode } = await run([bunExe(), "--useJSThreads", "-e", source], env);
  // Beside 7 empty ones, 8 Threads can still get one each. As many again can be ending the batch before.
  expect(countIn(stderr, "carriers")).toBeLessThan(24);
  expect(exitCode).toBe(0);
}, 60_000);

test.concurrent("Threads that queue up for a Lock do not each get a VM", async () => {
  const source = `
    const lock = new Lock();
    const hold = () => lock.hold(() => { for (const end = performance.now() + 1; performance.now() < end; ); });
    await Promise.all(Array.from({ length: 200 }, () => new Thread(hold).asyncJoin()));`;
  const env = {
    WTF_numberOfProcessorCores: "4",
    BUN_JSC_jsThreadsKeptApart: "512",
    BUN_JSC_jsThreadTimeSlice: "60000000",
    BUN_JSC_logJSThreadScheduler: "1",
  };
  const { stderr, exitCode } = await run([bunExe(), "--useJSThreads", "-e", source], env);
  expect(countIn(stderr, "carriers")).toBeLessThan(50);
  expect(exitCode).toBe(0);
});

test.concurrent("a Thread starts behind many that want a Lock whose holder waits for it", async () => {
  const source = `
    const [lock, state] = [new Lock(), { hasRun: 0 }];
    const threads = Array.from({ length: 20 }, () => new Thread(() => lock.hold(() => Atomics.wait(state, "hasRun", 0))));
    new Thread(() => (Atomics.store(state, "hasRun", 1), Atomics.notify(state, "hasRun")));
    await Promise.all(threads.map(thread => thread.asyncJoin()));
    console.log("done");`;
  const env = {
    WTF_numberOfProcessorCores: "4",
    BUN_JSC_jsThreadsKeptApart: "512",
    BUN_JSC_jsThreadTimeSlice: "60000000",
  };
  expect(await run([bunExe(), "--useJSThreads", "-e", source], env)).toEqual(done);
});

test.concurrent("Threads that want no Lock come to run side by side while others queue up for one", async () => {
  const source = `
    const [lock, state] = [new Lock(), { started: 0, running: 0, isOver: 0 }];
    const spin = ms => { for (const end = performance.now() + ms; performance.now() < end; ); };
    const contend = () => { for (Atomics.add(state, "started", 1); !Atomics.load(state, "isOver"); ) lock.hold(() => spin(1)); };
    for (let i = 0; i < 10; i++) new Thread(contend);
    while (Atomics.load(state, "started") < 10) await Bun.sleep(1);
    const work = () => {
      if (Atomics.add(state, "running", 1) === 5) Atomics.store(state, "isOver", 1);
      Atomics.wait(state, "isOver", 0, 2);
      Atomics.sub(state, "running", 1);
    };
    while (!Atomics.load(state, "isOver")) await Promise.all(Array.from({ length: 8 }, () => new Thread(work).asyncJoin()));
    console.log("done");`;
  const env = { WTF_numberOfProcessorCores: "8", BUN_JSC_jsThreadsKeptApart: "512", BUN_JSC_jsThreadTimeSlice: "5000" };
  expect(await run([bunExe(), "--useJSThreads", "-e", source], env)).toEqual(done);
});

const slice = isDebug || isASAN ? 25 : 10;

describe.each([1, 2, 8])("with %d cores and every VM behind a Lock", cores => {
  async function medianTimeOfTurns(timeSlice: number, ...args: string[]) {
    const env = {
      WTF_numberOfProcessorCores: `${cores}`,
      BUN_JSC_jsThreadsKeptApart: "512",
      BUN_JSC_jsThreadTimeSlice: `${timeSlice * 1000}`,
      // Or join() would run the new Thread itself.
      BUN_JSC_useJSThreadInlineJoin: args.includes("joins") ? "0" : "1",
    };
    const result = await run(
      [bunExe(), "--useJSThreads", join(import.meta.dir, "starvation-lock-fixture.js"), ...args],
      env,
    );
    expect(result).toEqual({ stdout: expect.stringContaining(`"turns":7,`), stderr: "", exitCode: 0 });
    return JSON.parse(result.stdout).medianTime;
  }

  const sleepers = [
    ["a Thread", "joins"],
    ["a Thread", "waits for"],
    ["main", "joins"],
    ["main", "waits for"],
  ];

  // With such a slice nothing is ever overdue.
  test.concurrent.each(sleepers)("%s holds it and %s a new Thread, which starts at once", async (holder, need) => {
    await medianTimeOfTurns(60_000, holder, need);
  });

  // The rest one at a time, since they keep cores busy.
  test.each([...sleepers, ["a Thread", "spins for"]])(
    "%s holds it and %s a new Thread, while another computes",
    async (holder, need) => {
      await medianTimeOfTurns(2, holder, need, "computes");
    },
  );

  // A turn that is held up takes at least 50 slices.
  test("the holder is not held up in each turn", async () => {
    expect(await medianTimeOfTurns(slice, "a Thread", "waits for", "computes", "forks")).toBeLessThan(45 * slice);
  });
});

// One at a time, since they keep cores busy.
describe.each([1, 2])("with %d cores that never run out of short Threads", cores => {
  const env = {
    WTF_numberOfProcessorCores: `${cores}`,
    BUN_JSC_jsThreadsKeptApart: "512",
    BUN_JSC_jsThreadTimeSlice: `${slice * 1000}`,
  };

  test.each([
    ["fork and join", "a Thread"],
    ["fork and join", "main"],
    ["start a successor", "a Thread"],
    ["start a successor", "main"],
  ])("which %s, a child that %s waits for starts before it is overdue", async (load, parent) => {
    const result = await run(
      [bunExe(), "--useJSThreads", join(import.meta.dir, "starvation-child-fixture.js"), load, parent],
      env,
    );
    expect(result).toEqual({ stdout: expect.stringContaining(`"join":`), stderr: "", exitCode: 0 });
    expect(Object.entries<number>(JSON.parse(result.stdout)).filter(([, time]) => time >= 45 * slice)).toEqual([]);
  });

  async function numberFrom(body: string) {
    const source = `
      const state = { started: 0, isOver: 0 };
      // Shorter ones make for many collections, and a VM that waits long for one is replaced.
      function spin() {
        for (const end = performance.now() + 1; performance.now() < end; );
      }
      function job() {
        Atomics.add(state, "started", 1);
        while (!Atomics.load(state, "isOver")) new Thread(spin).join();
      }
      function startJobs(count, untilStarted) {
        while (count--) new Thread(job);
        while (Atomics.load(state, "started") < untilStarted) Bun.sleepSync(1);
      }
      ${body}
      Atomics.store(state, "isOver", 1);`;
    const result = await run([bunExe(), "--useJSThreads", "-e", source], env);
    expect(result).toEqual({ stdout: expect.stringMatching(/^[\d.]+\n$/), stderr: "", exitCode: 0 });
    return Number(result.stdout);
  }

  test("children that a busy parent passes over do not each wait until they are overdue", async () => {
    const time = await numberFrom(`
      startJobs(${cores - 1}, ${cores - 1});
      const start = performance.now();
      new Thread(() => {
        for (let i = 0; i < 40; i++) new Thread(() => Atomics.add(state, "started", 1));
        job();
      });
      startJobs(0, ${cores + 40});
      console.log(performance.now() - start);`);
    expect(time).toBeLessThan(400 * slice);
  });

  // Three take 15 slices if nothing holds them back, and 55 if they come in pairs.
  test("more Threads that fork and join are held back", async () => {
    const time = await numberFrom(`
      const start = performance.now();
      startJobs(40, ${cores + 3});
      console.log(performance.now() - start);`);
    expect(time).toBeGreaterThan(90 * slice);
  });
});

const crowded = (cores: number) => ({
  WTF_numberOfProcessorCores: `${cores}`,
  BUN_JSC_jsThreadsKeptApart: "16",
  BUN_JSC_jsThreadTimeSlice: "2000",
});

// One at a time, since they keep cores busy.
describe.each([
  ["bun --useJSThreads", 1],
  ["bun compile, Threads move", 2],
])("starved queues: %s, %d cores", (way, cores) => {
  const fixture = join(import.meta.dir, "starvation-crowd-fixture.js");
  const isCompiled = way.startsWith("bun compile");
  const cmd = isCompiled
    ? [join(String(dir), isWindows ? "crowd.exe" : "crowd")]
    : [bunExe(), "--useJSThreads", fixture];
  const env = { ...crowded(cores), ...(isCompiled && { BUN_JSC_useJSThreadMigration: "1" }) };

  beforeAll(async () => {
    if (isCompiled)
      expect(await run([bunExe(), "compile", fixture, "--outfile", cmd[0]])).toMatchObject({ exitCode: 0 });
  }, 300_000);

  test.skipIf(isCompiled && locksEnvironment).each([
    ["end", "start a successor", "a busy Thread"],
    ["wait", "start a successor", "main"],
    ["await a child", "fork and join", "main"],
    ["follow endless ones", "fork and join", "main"],
  ])("Threads that %s start beside Threads that %s, from the queue of %s", async (...args) => {
    expect(await run([...cmd, ...args], env)).toEqual(done);
  });
});

describe("starved queues", () => {
  async function logOf(cores: number, body: string, env = {}) {
    const source = `
      const state = { count: 0, isOver: 0 };
      function spin() {
        for (const end = performance.now() + 1; performance.now() < end; );
      }
      function step() {
        spin();
        if (!Atomics.load(state, "isOver")) new Thread(step);
      }
      function start(count, fn) {
        const total = state.count + count;
        while (count--) new Thread(() => (Atomics.add(state, "count", 1), fn()));
        return total;
      }
      function until(count) {
        while (Atomics.load(state, "count") < count) Bun.sleepSync(1);
      }
      ${body}
      Atomics.store(state, "isOver", 1);
      Atomics.notify(state, "isOver");`;
    env = { ...crowded(cores), BUN_JSC_logJSThreadScheduler: "1", ...env };
    const result = await run([bunExe(), "--useJSThreads", "-e", source], env);
    expect(result).toMatchObject({ stderr: expect.stringContaining(" carriers"), exitCode: 0 });
    return result.stdout + result.stderr;
  }

  test("endless jobs get further VMs ever more rarely", async () => {
    const log = await logOf(1, `start(60, () => Atomics.load(state, "isOver") || step()); until(20);`);
    expect(countIn(log, "carriers")).toBeWithin(4, 11);
  });

  test.skipIf(!isLinux).each([
    ["main", "crowd()"],
    ["a starved Thread", "start(20, () => {}); new Thread(crowd); start(100, () => {})"],
  ])("waiting Threads of %s are spread over several VMs", async (_, startCrowd) => {
    const body = `
      const { readlinkSync } = require("fs");
      const places = Array(100).fill("");
      const wait = i => ((places[i] = readlinkSync("/proc/thread-self")), Atomics.wait(state, "isOver", 0));
      const crowd = () => places.forEach((_, i) => new Thread(wait, i));
      until(start(4, step));
      ${startCrowd};
      while (places.includes("")) Bun.sleepSync(1);
      console.log(Math.max(...Map.groupBy(places, String).values().map(all => all.length)) + " on one");`;
    expect(countIn(await logOf(4, body), "on one")).toBeLessThan(60);
  });

  test("jobs that wait before they compute are not all begun", async () => {
    const body = `
      const jobs = { done: 0 };
      until(start(1, step));
      start(300, () => {
        Atomics.wait(state, "isOver", 0, 60);
        for (let i = 0; i < 50 && !Atomics.load(state, "isOver"); i++) spin();
        Atomics.add(jobs, "done", 1);
      });
      while (Atomics.load(jobs, "done") < 5) Bun.sleepSync(1);
      console.log(state.count + " begun");`;
    expect(countIn(await logOf(1, body, { BUN_JSC_jsThreadTimeSlice: "4000" }), "begun")).toBeLessThan(60);
  });

  test("a batch that is being worked off is left alone", async () => {
    const body = `start(600, () => { for (let i = 0; i < 12 && !Atomics.load(state, "isOver"); i++) spin(); }); until(120);`;
    expect(countIn(await logOf(1, body, { BUN_JSC_jsThreadTimeSlice: "8000" }), "starved")).toBe(0);
  });
});

test.skipIf(isWindows)("an overdue Thread starts although there is no file descriptor for a spare VM", async () => {
  const source = `
    const state = { step: 0 };
    const spinner = new Thread(() => { for (Atomics.store(state, "step", 1); Atomics.load(state, "step") < 2; ); });
    while (!Atomics.load(state, "step")) Bun.sleepSync(1);
    try { for (;;) require("fs").openSync("/dev/null"); } catch {}
    new Thread(() => Atomics.store(state, "step", 2));
    spinner.join();
    console.log("done");`;
  const cmd = ["sh", "-c", `ulimit -n 200 && exec "$@"`, "sh", bunExe(), "--useJSThreads", "-e", source];
  expect(await run(cmd, crowded(1))).toEqual(done);
});
