// How a queue of Threads shares the cores with later events. jit.test.ts tests when there is such a queue.
import { describe, expect, test } from "bun:test";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { afterStarts, countOf, noFreeCore } from "./backlog";

const helpers = `
  const started = () => Atomics.load(state, "started");
  const all = (length, f) => Promise.all(Array.from({ length }, () => new Thread(f).asyncJoin()));
  const answerAfter = (length, time) => all(length, () => {
    for (const end = performance.now() + time; performance.now() < end; );
    return started();
  }).then(counts => Math.max(...counts));`;

// Most run one at a time: a Thread that gets no core for too long is taken for stuck.
describe("a queue of busy Threads", () => {
  describe("takes turns with the Threads that an event starts after its 16th", () => {
    const answer = `new Thread(() => Atomics.load(state, "started")).asyncJoin()`;
    const answers = (length: number) =>
      `await Bun.sleep(1); const answers = Array.from({ length: ${length} }, () => ${answer});`;

    test.concurrent.each([
      ["one", answers(17)],
      ["more than are ahead", answers(500)],
      [
        "between two busy events",
        `await Bun.sleep(1); start(400, 3); ${answers(20)} await Bun.sleep(1); start(400, 3);`,
      ],
      [
        "if too many are urgent",
        `const answers = [];
        for (let i = 0; i < 12; i++) await Bun.sleep(1), answers.push(...Array.from({ length: 40 }, () => ${answer}));`,
      ],
      [
        "over many turns",
        `await fetch(url); const answers = [];
        for (; answers.length < 20; await (answers.length === 17 ? Bun.sleep(1) : new Promise(setImmediate)))
          answers.push(${answer});`,
      ],
    ])("%s", async (_, event) => {
      const source = `const url = serve(); start(400, 3); ${afterStarts(3)} ${event}
        exitWith(Math.max(...(await Promise.all(answers))));`;
      expect(await countOf(source, noFreeCore), dependsOnLoad).toBeLessThan(300);
    });

    test("and gets half of the time if those take longer", async () => {
      const source = `const first = start(100, 1); ${afterStarts(3)}
        await Bun.sleep(1);
        start(16, 0), start(400, 10);
        await first;
        exitWith(Atomics.load(state, "started") - 116);`;
      expect(await countOf(source, noFreeCore), dependsOnLoad).toBeLessThan(40);
    });

    test("and few of those start if they block until it is done", async () => {
      const source = `const first = start(100, 1), gate = { waiting: 0, isOpen: 0 }; ${afterStarts(3)}
        await Bun.sleep(1);
        start(16, 0);
        for (let i = 0; i < 100; i++)
          new Thread(() => Atomics.load(state, "started") < 100 && (Atomics.add(gate, "waiting", 1), Atomics.wait(gate, "isOpen", 0)));
        await first;
        exitWith(Atomics.load(gate, "waiting"));`;
      expect(await countOf(source, noFreeCore), dependsOnLoad).toBeLessThan(15);
    });

    test("and one of those starts if they spin until it is done", async () => {
      const source = `const first = start(400, 2), gate = { spinning: 0 }; ${afterStarts(3)}
        await Bun.sleep(1);
        start(16, 0);
        all(48, () => { if (started() < 400) for (Atomics.add(gate, "spinning", 1); started() < 416; ); });
        await first;
        exitWith(Atomics.load(gate, "spinning"));`;
      expect(await countOf(helpers + source, noFreeCore), dependsOnLoad).toBe(1);
    });

    test("also if one of those blocks", async () => {
      const source = `start(400, 4); ${afterStarts(3)}
        await Bun.sleep(1);
        start(16, 0);
        new Thread(() => Atomics.wait({ isOpen: 0 }, "isOpen", 0));
        exitWith(await answerAfter(1, 0));`;
      expect(await countOf(helpers + source, noFreeCore), dependsOnLoad).toBeLessThan(300);
    });

    test.each([
      ["if a newer event has more", 400, 400],
      ["which are not stolen along with it", 100, 160],
    ])("%s", async (_, length, limit) => {
      const source = `start(${length}, 2); ${afterStarts(10)}
        await Bun.sleep(1);
        const answers = answerAfter(60, 1);
        await Bun.sleep(1);
        start(400, 2);
        exitWith(await answers);`;
      expect(await countOf(helpers + source, noFreeCore), dependsOnLoad).toBeLessThan(limit);
    });

    test("on a Thread, while the main thread has some too", async () => {
      const source = `const server = new Thread(async () => {
          for (state.isReady = true; started() < 40; ) await Bun.sleep(2);
          return answerAfter(20, 0);
        });
        while (!state.isReady) await new Promise(setImmediate);
        start(400, 1); ${afterStarts(3)}
        await Bun.sleep(1);
        start(400, 1);
        exitWith(await server.asyncJoin());`;
      expect(await countOf(helpers + source, noFreeCore), dependsOnLoad).toBeLessThan(400);
    });
  });

  test("runs what a carrier has stolen while a timer keeps starting more", async () => {
    const source = `start(20, 1);
      new Thread(() => exitWith(started()));
      start(180, 1); ${afterStarts(3)}
      while (started() < 1000) await Bun.sleep(1), start(4, 1);
      exitWith(started());`;
    expect(await countOf(helpers + source, noFreeCore), dependsOnLoad).toBeLessThan(500);
  });

  test("gets more VMs at once if the input has stayed steady since the last one", async () => {
    const source = `const url = serve(), first = start(100, 2);
      while (Bun.peek.status(first) === "pending") await fetch(url);
      // Too rare to become steady soon.
      setInterval(() => fetch(url), 80);
      await start(1, 1100);
      exitWith((await start(12, 120)).sort((a, b) => a - b)[6]);`;
    expect(await countOf(source, noFreeCore), dependsOnLoad).toBeGreaterThan(3);
  });
});
