// How a queue of Threads shares the cores with later events. jit.test.ts tests when there is such a queue.
import { describe, expect, test } from "bun:test";
import { isWindows, tempDir } from "harness";
import { join } from "node:path";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { afterStarts, countOf, noFreeCore } from "./backlog";

const helpers = `
  const started = () => Atomics.load(state, "started");
  const all = (length, f) => Promise.all(Array.from({ length }, () => new Thread(f).asyncJoin()));
  const answerAfter = (length, time) => all(length, () => {
    for (const end = performance.now() + time; performance.now() < end; );
    return started();
  }).then(counts => Math.max(...counts));
  // It lasts for seconds, or until state.onStart is reset.
  function slowQueue() {
    state.onStart = () => { for (const end = performance.now() + 10; performance.now() < end; ); };
    return start(450, 0);
  }
  async function startsBeforeAnswer() {
    const answer = new Thread(started).asyncJoin(), before = started();
    state.onStart = null;
    return Math.max(0, (await answer) - before);
  }`;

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

    test("and gets on if those spin until it is done", async () => {
      const source = `const first = slowQueue(), gate = { spinning: 0 }; ${afterStarts(3)}
        await Bun.sleep(1);
        start(16, 0);
        all(4, () => {
          state.onStart = null;
          if (started() < 400) for (Atomics.add(gate, "spinning", 1); started() < 466; );
        });
        await first;
        exitWith(Atomics.load(gate, "spinning"));`;
      expect(await countOf(helpers + source, noFreeCore), dependsOnLoad).toBeGreaterThan(0);
    });

    test.each([
      ["blocks", `Atomics.wait({ isOpen: 0 }, "isOpen", 0);`],
      ["keeps computing", "for (;;);"],
    ])("also if one of those %s", async (_, body) => {
      const source = `start(400, 4); ${afterStarts(3)}
        await Bun.sleep(1);
        start(16, 0);
        new Thread(() => { ${body} });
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

  // The order shows that it is no backlog. How many VMs it gets depends on the time slices of the system.
  test("keeps its order if the input has stayed steady since the last one", async () => {
    const source = `const url = serve();
      await fetch(url);
      const first = slowQueue();
      for (let i = 0; i < 30; i++) await fetch(url), await Bun.sleep(2);
      // Too rare to become steady soon.
      setInterval(() => fetch(url), 50);
      state.onStart = null;
      await first;
      await start(1, 1100);
      slowQueue(); ${afterStarts(454)}
      await Bun.sleep(1);
      exitWith(await startsBeforeAnswer());`;
    expect(await countOf(helpers + source, noFreeCore, { needsSteadyInput: true }), dependsOnLoad).toBeGreaterThan(100);
  });
});

describe("events that a build can cause itself", () => {
  // Each has `onEvent()` called some time after `cause()`.
  const write = `const cause = () => fs.appendFileSync(file, "a");`;
  const watch = `fs.watch(file, onEvent); ${write}`;
  const sources = [
    ["fs.watch()", watch],
    ["fs.watchFile()", `fs.watchFile(file, { interval: 5 }, onEvent); ${write}`],
  ];
  // On Windows, process.kill() cannot send a signal to a listener.
  if (!isWindows) {
    sources.push([
      "a signal",
      `process.on("SIGUSR2", onEvent); const cause = () => process.kill(process.pid, "SIGUSR2");`,
    ]);
  }

  async function countWith(define: string, source: string) {
    using dir = tempDir("threads-backlog", { file: "" });
    const prelude = `import fs from "node:fs";
      const file = ${JSON.stringify(join(dir, "file"))};
      let got, timeOfEvent;
      const onEvent = () => ((timeOfEvent = performance.now()), got?.());
      ${define}
      async function event() {
        // A watcher may miss what happens while it starts.
        const timer = setInterval(cause, 10);
        await new Promise(resolve => (got = resolve));
        clearInterval(timer);
      }`;
    return await countOf(helpers + prelude + source, noFreeCore);
  }
  const answer = `start(400, 10); ${afterStarts(5)}
    await event();
    await fs.promises.readFile(file);
    exitWith(await new Thread(started).asyncJoin());`;

  test.each(sources)("let a Thread pass a queue: %s", async (_, define) => {
    expect(await countWith(define, answer), dependsOnLoad).toBeLessThan(200);
  });

  test("do so again after a quiet second", async () => {
    const source = `await event(); while (performance.now() - timeOfEvent < 1010) await Bun.sleep(10);`;
    expect(await countWith(watch, source + answer), dependsOnLoad).toBeLessThan(200);
  });

  test("do not while they keep coming", async () => {
    const source = `await event();
      const end = timeOfEvent + 1100;
      // Any faster, they would be steady input if they counted, and that keeps the order too.
      const next = () => Bun.sleep(200).then(event);
      while (timeOfEvent < end - 300) await next();
      slowQueue();
      while (timeOfEvent < end) await next();
      exitWith(await startsBeforeAnswer());`;
    expect(await countWith(watch, source), dependsOnLoad).toBeGreaterThan(100);
  });
});
