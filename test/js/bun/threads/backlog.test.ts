// Later events must not starve a queue of Threads. jit.test.ts tests when it gets more VMs.
import { describe, expect, test } from "bun:test";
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
  /** Runs the source once the first of 30 busy Threads has warmed up for so many milliseconds. With these time slices, 500 are long. */
  const afterWarmUp = (time: number, source: string) =>
    countOf(
      `${helpers}
      const url = serve(), cold = Array.from({ length: ${time} + 50 }, (_, i) => new Function("return -" + i));
      const spin = time => { for (const end = performance.now() + time; performance.now() < end; ); };
      cold.forEach(f => f());
      await fetch(url);
      const batch = all(30, () => {
        if (Atomics.add(state, "started", 1)) return spin(10);
        for (const f of cold) f(), spin(1), Atomics.add(state, "running", 1);
      });
      while (Atomics.load(state, "running") < ${time}) await Bun.sleep(1);
      ${source}`,
      { ...noFreeCore, BUN_JSC_jsThreadTimeSlice: "10000" },
    );

  test.each([
    ["a request", "fetch(url)"],
    ["a timer", "Bun.sleep(1)"],
  ])("for long lets the Threads of %s pass", async (_, event) => {
    const source = `await ${event};
      const first = all(15, started);
      await ${event};
      exitWith(Math.max(...(await all(15, started)), ...(await first)));`;
    expect(await afterWarmUp(700, source), dependsOnLoad).toBeLessThan(20);
  });

  test("briefly keeps its order", async () => {
    const source = `await Bun.sleep(1); exitWith(await new Thread(started).asyncJoin());`;
    expect(await afterWarmUp(20, source), dependsOnLoad).toBeGreaterThan(20);
  });

  test("for long gets on while later Threads keep coming", async () => {
    const source = `await Bun.sleep(1);
      const first = new Thread(started).asyncJoin();
      batch.then(() => first).then(exitWith);
      for (let i = 0; i < 20; i++) (async () => { for (;;) await new Thread(spin, 1).asyncJoin(); })();`;
    expect(await afterWarmUp(700, source), dependsOnLoad).toBeLessThan(20);
  });

  test.each([
    ["block", `Atomics.wait({ isOpen: 0 }, "isOpen", 0);`],
    ["spin", "while (started() < 30);"],
  ])("for long gets on if those that pass it %s", async (_, body) => {
    const source = `await Bun.sleep(1);
      const first = new Thread(started).asyncJoin();
      all(8, () => { ${body} });
      await batch;
      exitWith(await first);`;
    expect(await afterWarmUp(700, source), dependsOnLoad).toBeLessThan(20);
  });
});
