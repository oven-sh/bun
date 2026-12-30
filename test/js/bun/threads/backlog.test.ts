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
