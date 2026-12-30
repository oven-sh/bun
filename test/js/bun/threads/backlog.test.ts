// Later events must not starve a queue of Threads. jit.test.ts tests when it gets more VMs.
import { describe, expect, test } from "bun:test";
import { isLinux } from "harness";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { afterStarts, countOf, noFreeCore } from "./backlog";

const helpers = `
  const started = () => Atomics.load(state, "started");
  const all = (length, f) => Promise.all(Array.from({ length }, () => new Thread(f).asyncJoin()));`;

// Most run one at a time: a Thread that gets no core for too long is taken for stuck.
describe("a queue of busy Threads", () => {
  test.each([
    ["take longer", "for (const end = performance.now() + 10; performance.now() < end; );"],
    ["block until it is done", `Atomics.wait({ isOpen: 0 }, "isOpen", 0);`],
    ["spin until it is done", "while (started() < 100);"],
  ])("gets on when a timer starts more that %s", async (_, body) => {
    const source = `const first = start(100, 1); ${afterStarts(3)}
      await Bun.sleep(1);
      all(48, () => { ${body} });
      exitWith((await first).length);`;
    expect(await countOf(helpers + source, noFreeCore)).toBe(100);
  });

  test("runs what a carrier has stolen while a timer keeps starting more", async () => {
    const source = `start(20, 1);
      new Thread(() => exitWith(started()));
      start(180, 1); ${afterStarts(3)}
      while (started() < 1000) await Bun.sleep(1), start(4, 1);
      exitWith(started());`;
    expect(await countOf(helpers + source, noFreeCore), dependsOnLoad).toBeLessThan(500);
  });
});

describe("a queue that has waited for a VM to warm up", () => {
  // A warm-up then lasts through a gap of 50 ms.
  const env = { ...noFreeCore, BUN_JSC_jsThreadTimeSlice: "10000" };
  const warmUpHelpers = (time: number) => `${helpers}
    const url = serve(), cold = Array.from({ length: ${time} + 50 }, (_, i) => new Function("return -" + i));
    const spin = time => { for (const end = performance.now() + time; performance.now() < end; ); };
    const warmUpSlowly = () => { for (const f of cold) f(), spin(1), Atomics.add(state, "running", 1); };
    const nearlyWarm = async () => { while (Atomics.load(state, "running") < ${time}) await Bun.sleep(1); };
    cold.forEach(f => f());
    await fetch(url);`;
  /** Runs the source once the first of 30 busy Threads has warmed up for so many milliseconds. */
  const afterWarmUp = (time: number, source: string, options = {}) =>
    countOf(
      `${warmUpHelpers(time)}
      const batch = all(30, () => (Atomics.add(state, "started", 1) ? spin(10) : warmUpSlowly()));
      await nearlyWarm();
      ${source}`,
      env,
      options,
    );

  test.each([
    ["a request", "fetch(url)"],
    ["a timer", "Bun.sleep(1)"],
  ])("lets the Threads of %s pass", async (_, event) => {
    const source = `await ${event};
      const first = all(15, started);
      await ${event};
      exitWith(Math.max(...(await all(15, started)), ...(await first)));`;
    expect(await afterWarmUp(700, source), dependsOnLoad).toBeLessThan(20);
  });

  test("lets a Thread pass early in the warm-up", async () => {
    const source = `await Bun.sleep(1); exitWith(await new Thread(started).asyncJoin());`;
    expect(await afterWarmUp(20, source), dependsOnLoad).toBeLessThan(20);
  });

  test("gets on while later Threads keep coming", async () => {
    const source = `await Bun.sleep(1);
      const first = new Thread(started).asyncJoin();
      batch.then(() => first).then(exitWith);
      for (let i = 0; i < 20; i++) (async () => { for (;;) await new Thread(spin, 1).asyncJoin(); })();`;
    expect(await afterWarmUp(700, source), dependsOnLoad).toBeLessThan(20);
  });

  test.each([
    ["block", `Atomics.wait({ isOpen: 0 }, "isOpen", 0);`],
    ["spin", "while (started() < 30);"],
  ])("gets on if those that pass it %s", async (_, body) => {
    const source = `await Bun.sleep(1);
      const first = new Thread(started).asyncJoin();
      all(8, () => { ${body} });
      await batch;
      exitWith(await first);`;
    expect(await afterWarmUp(700, source), dependsOnLoad).toBeLessThan(20);
  });

  test("lets later Threads pass while the Thread that owns it joins older ones", async () => {
    const source = `const later = { mayStart: 0, ran: 0 };
      new Thread(() => {
        const batch = Array.from({ length: 50 }, () => new Thread(() => (Atomics.add(state, "started", 1), spin(10))));
        warmUpSlowly();
        while (!Atomics.load(later, "mayStart"));
        for (let round = 1; round <= 3; round++) {
          // This runs here and shortens the queue, so the next Threads get places that older ones had.
          batch.pop().join();
          for (let i = 0; i < 5; i++) new Thread(() => Atomics.add(later, "ran", 1));
          while (Atomics.load(later, "ran") < 5 * round);
        }
        const count = started();
        for (const thread of batch) thread.join();
        return count;
      }).asyncJoin().then(exitWith);
      await nearlyWarm();
      await fetch(url);
      Atomics.store(later, "mayStart", 1);`;
    expect(await countOf(warmUpHelpers(700) + source, env), dependsOnLoad).toBeLessThan(40);
  });

  test("is terminated with those that were to pass it", async () => {
    // A carrier takes at most 128 at once.
    const source = `await Bun.sleep(1);
      await all(5, started);
      all(300, () => { for (;;); });
      exitWith(started());`;
    expect(await afterWarmUp(700, source, { inWorker: true }), dependsOnLoad).toBeLessThan(20);
  });

  // Only with epoll is one descriptor enough for a server and too few for a carrier.
  test.skipIf(!isLinux)("fails no later Thread for the carrier that it could not get", async () => {
    const source = `import fs from "node:fs";
      const files = [];
      const unlessShort = f => { try { return f(); } catch (error) { if (error.code !== "EMFILE") throw error; } };
      await Bun.sleep(1);
      while (unlessShort(() => files.push(fs.openSync("/dev/null"))));
      all(5, started).catch(() => {});
      // This takes the only carrier out of the pool.
      new Thread(() => {
        fs.closeSync(files.pop());
        try {
          // A carrier that fails to start may have that descriptor for a moment.
          while (!unlessShort(serve));
        } finally {
          Atomics.store(state, "running", -1000);
        }
        return new Promise(() => {});
      });
      while (Atomics.load(state, "running") > 0);
      // The pool tries to grow meanwhile. Threads are only failed for that once this turn is over.
      spin(225);
      for (const file of files) fs.closeSync(file);
      const [, { message }] = await Promise.all([all(5, started), batch.catch(error => error)]);
      exitWith(message === "Thread could not be started" ? started() : 30);`;
    expect(await afterWarmUp(700, source, { descriptors: 256 }), dependsOnLoad).toBeLessThan(20);
  });
});
