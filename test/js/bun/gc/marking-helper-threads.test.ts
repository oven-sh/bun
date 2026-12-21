import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux } from "harness";

// JavaScriptCore marks with the thread that conducts a collection and with helper threads, which take cells from shared
// mark stacks. Every helper used to join every collection at its start, and every event of marking woke all of them: cells
// on a shared stack, a task of the constraint solver, a helper with nothing left to mark. For a collection with little
// to mark that was most of the work. A program with one thread that churns a Map over a linked list made 235 voluntary
// context switches per collection with 8 markers and less than 1 with one (oven-sh/bun#51215, oven-sh/bun#44893).
// Now a collection asks for a helper when a marker has cells to share, and an event wakes as many helpers as it has
// work for. The END line of a collection in the GC log has hd=, the helpers that the collection asked for, and mw=, the
// helpers that its marking woke. BUN_JSC_gcHelpersJoinWhenWorkIsShared=0 puts every helper into every collection again.
describe.concurrent("marking helper threads", () => {
  async function run(script: string, extraEnv: Record<string, string> = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      // `bun -e` marks with one thread. A fixed number of markers makes the counts the same on every machine.
      env: { ...bunEnv, BUN_JSC_logGC: "1", BUN_JSC_numberOfGCMarkers: "4", BUN_GC_TIMER_DISABLE: "1", ...extraEnv },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const log = stdout + stderr;
    expect(stdout, log).toContain("done");
    expect(exitCode, log).toBe(0);
    // One collection runs from its START line to its END].
    const collections = [...log.matchAll(/START [A-Z] \d+kb => (\w+)Collection[\s\S]*?END\]/g)].map(
      ([block, scope]) => {
        const end = block.match(/ hd=(\d+) mw=(\d+) p=[\d.]+ms \(max [\d.]+\), cycle [\d.]+ms END\]$/);
        return { scope, helpersAskedFor: Number(end?.[1]), helperWakeups: Number(end?.[2]) };
      },
    );
    return { collections, voluntaryContextSwitches: Number(proc.resourceUsage()!.contextSwitches.voluntary) };
  }

  // Eden collections with one new object to mark.
  const smallCollections = `
    const { edenGC, fullGC } = require("bun:jsc");
    fullGC();
    for (let i = 0; i < 20; i++) {
      globalThis.young = { i, a: [i] };
      edenGC();
    }
    console.log("done");
  `;
  const edensOf = (collections: { scope: string }[]) => collections.filter(c => c.scope === "Eden");

  // One of the 20 now and then has more to mark than the new object, and asks for a helper. Without concurrent GC: a
  // collection that is not over at the end of its first pause gives its cells to a helper, which on a slow machine
  // is also true of a small one. A debug build and an ASAN build are that slow in every collection.
  test.skipIf(isDebug || isASAN)("a collection with little to mark asks for no helper and wakes none", async () => {
    const { collections } = await run(smallCollections, { BUN_JSC_useConcurrentGC: "0" });
    const edens = edensOf(collections);
    expect(edens.length, JSON.stringify(collections)).toBeGreaterThanOrEqual(20);
    const withoutHelpers = edens.filter(c => c.helpersAskedFor === 0 && c.helperWakeups === 0);
    expect(withoutHelpers.length, JSON.stringify(collections)).toBeGreaterThanOrEqual(edens.length - 4);
  });

  // The tests for races between marking threads depend on this.
  test("BUN_JSC_gcHelpersJoinWhenWorkIsShared=0 puts the helpers into every collection", async () => {
    const { collections } = await run(smallCollections, { BUN_JSC_gcHelpersJoinWhenWorkIsShared: "0" });
    const edens = edensOf(collections);
    expect(edens.length, JSON.stringify(collections)).toBeGreaterThanOrEqual(20);
    for (const eden of edens) expect(eden.helpersAskedFor, JSON.stringify(collections)).toBeGreaterThanOrEqual(1);
  });

  // The array gives its 200000 elements to one mark stack, and a marker shares a stack of 512 cells and more.
  test("a collection with much to mark asks for helpers", async () => {
    const { collections } = await run(`
      globalThis.keep = Array.from({ length: 200000 }, (_, i) => ({ i, s: "s" + i }));
      Bun.gc(true);
      console.log("done", keep.length);
    `);
    const fulls = collections.filter(c => c.scope === "Full");
    expect(fulls.length, JSON.stringify(collections)).toBeGreaterThanOrEqual(1);
    for (const full of fulls) expect(full.helpersAskedFor, JSON.stringify(collections)).toBeGreaterThanOrEqual(1);
  });

  // The program of oven-sh/bun#51215: an LRU cache as a Map over a doubly linked list, a new cache each round. Its
  // graph has next to nothing for a second thread, and a collection of it is over in a millisecond. With 8 markers a
  // collection asked for all 7 helpers, woke them about 220 times, and the process made 235 voluntary context switches
  // per collection. It now asks for 1 or 2 and makes about 15. A debug build and an ASAN build take many times longer
  // for the same program, and their collections are others.
  test.skipIf(isDebug || isASAN)("a Map over a linked list gets one or two helpers, not all of them", async () => {
    const { collections, voluntaryContextSwitches } = await run(
      `
        const CAPACITY = 4096, KEYS = 30000, OPS = 65536;
        let seed = 12345;
        const rand = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
        const stream = new Uint32Array(OPS);
        for (let i = 0; i < OPS; i++) stream[i] = Math.floor(KEYS * rand() ** 3);
        function round() {
          const map = new Map();
          const head = { prev: null, next: null }, tail = { prev: head, next: null };
          head.next = tail;
          let hits = 0;
          for (let i = 0; i < OPS; i++) {
            const key = stream[i];
            let node = map.get(key);
            if (node) {
              hits++;
              node.prev.next = node.next; node.next.prev = node.prev;
            } else {
              if (map.size === CAPACITY) {
                const old = tail.prev;
                old.prev.next = tail; tail.prev = old.prev;
                map.delete(old.key);
              }
              node = { key, value: key, prev: null, next: null };
              map.set(key, node);
            }
            node.next = head.next; node.prev = head;
            head.next.prev = node; head.next = node;
          }
          return hits;
        }
        let hits = 0;
        for (let r = 0; r < 100; r++) hits = round();
        console.log("done", hits);
      `,
      { BUN_JSC_numberOfGCMarkers: "8" },
    );
    const summary = JSON.stringify({ voluntaryContextSwitches, collections });
    expect(collections.length, summary).toBeGreaterThanOrEqual(50);
    const perCollection = (count: (c: (typeof collections)[number]) => number) =>
      collections.reduce((sum, c) => sum + count(c), 0) / collections.length;
    expect(
      perCollection(c => c.helpersAskedFor),
      summary,
    ).toBeLessThan(3.5);
    expect(
      perCollection(c => c.helperWakeups),
      summary,
    ).toBeLessThan(25);
    // What the scheduler makes of the waits of a process differs between systems. This bound is from Linux.
    if (isLinux) expect(voluntaryContextSwitches / collections.length, summary).toBeLessThan(80);
  });
});
