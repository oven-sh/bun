// When the targets of WeakRefs and of registries go, and when they must not.

import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const SETUP = `import { readFileSync } from "node:fs";
  const bytes = n => new Uint8Array(63000).fill(n), make = n => ({ n, bytes: bytes(n), next: null });
  const turn = () => new Promise(done => setImmediate(done)), tick = () => new Promise(done => process.nextTick(done));
  const inOneJob = step => { for (let n = 0; n < 16000; n++) step(n); };
  const withPauses = async (pause, step) => { for (let n = 0; n < 16000; n++) if ((step(n), n % 4 === 0)) await pause(); };
  const inEngine = () => (0, eval)("/* bun:jsc */ inner => ({ inner })" + process.argv[2].slice(99));
  const map = new Map(), refs = new Set(), registry = new FinalizationRegistry(key => map.delete(key));
  function emit(hear) {
    for (const ref of refs) ref.deref() ? hear(ref.deref()) : refs.delete(ref);
  }
  let last;
  const ballast = () => { for (let n = 0; n < 3000; n++) map.set(n % 500, Array(4000).fill(n)); };`;

/** Each makes about 1 GB of garbage. */
const LEAKS = {
  "targets that have their WeakRefs, in one job": `inOneJob(n => { last = make(n); last.next = new WeakRef(last); });`,
  "a cache of a fixed size, in one job": `inOneJob(n => map.set(n % 100, new WeakRef(make(n))));`,
  "registered targets, in one job": `inOneJob(n => registry.register(make(n), n));`,
  "a cache that a loop of ticks and jobs fills": `await withPauses(tick, n => map.set(n, new WeakRef(make(n))));`,
  "a cache that one batch of immediates fills": `inOneJob(n => setImmediate(() => map.set(n, new WeakRef(make(n)))));
    await turn();`,
  "a dropped listener that keeps what it hears": `await withPauses(turn, n => {
      if (n % 2000 === 0) refs.add(new WeakRef([]));
      emit(heard => n % 4 || heard.push(bytes(n)));
    });`,
  "a dropped target that grows after the last WeakRef is made": `const lists = Array.from({ length: 160 }, () => []);
    for (const list of lists) refs.add(new WeakRef(list));
    await withPauses(turn, n => (lists.at(-1).push(bytes(n)), n % 100 === 99 && lists.pop()));`,
  "what waits for the end of a symbol": `await withPauses(turn, n => (map.set(n, bytes(n)), registry.register(Symbol(), n)));`,
  "what waits for the end of an object of the engine": `const wrap = inEngine();
    await withPauses(turn, n => (map.set(n, bytes(n)), registry.register(wrap(n), n)));`,
  "what waits in a registry with many live targets": `last = Array.from({ length: 30000 }, () => ({}));
    for (const o of last) registry.register(o, -1);
    await withPauses(turn, n => (map.set(n, bytes(n)), registry.register({}, n)));`,
  "targets in cycles through both heaps": `const wrap = inEngine();
    await withPauses(turn, n => { last = make(n); last.next = wrap(last); refs.add(new WeakRef(last)); });`,
  "millions of small registered targets, in one job": `let count = 0;
    last = new FinalizationRegistry(() => count++);
    for (let n = 0; n < 2.5e6; n++) last.register({ n }, n);
    while (count < 2e6) (Bun.gc(true), await turn());`,
};
/** Each counts to 100. */
const PROMISES = {
  ...Object.fromEntries(
    Object.entries({ "deref()": "asked[n].deref()", "a new WeakRef": "new WeakRef(targets[n])" }).flatMap(
      ([who, show]) =>
        ["", "ballast();"].map(between => [
          `what ${who} has shown stays for the turn, ${between ? "long after" : "without"} that WeakRef`,
          `const targets = Array.from({ length: 100 }, (_, n) => (n % 10 ? { n } : Symbol()));
        const [asked, others] = [0, 1].map(() => targets.map(o => new WeakRef(o)));
        (Bun.gc(true), await turn());
        for (let n = 0; n < 100; n++) last = ${show};
        asked.fill(null); ${between} targets.fill(null);
        (await null, ballast());
        return others.filter(ref => ref.deref()).length + targets.length - asked.length;`,
        ]),
    ),
  ),
  "a chain of new WeakRefs stays for the turn, even if the engine starts": `(Bun.gc(true), await turn());
    for (let n = 0; n < 100; n++) last = new WeakRef({ next: last });
    (ballast(), inEngine()(1), last.deref(), ballast(), await null, ballast());
    let count = 0;
    while (last?.deref()) ((last = last.deref().next), count++);
    return count;`,
  "new WeakRefs that only the engine has keep their targets for the turn": `const wrap = inEngine();
    (Bun.gc(true), await turn());
    const wrapped = Array.from({ length: 100 }, (_, n) => wrap([new WeakRef({ n }), make(n)]));
    for (let n = 0; n < 3000; n++) wrap(make(n));
    return wrapped.filter(({ inner }, n) => inner[0].deref()?.n === n).length;`,
  "new WeakRefs that only symbols lead to keep their targets for the turn": `const bySymbol = new WeakMap();
    (Bun.gc(true), await turn());
    const symbols = Array.from({ length: 100 }, () => Symbol());
    symbols.forEach((symbol, n) => bySymbol.set(symbol, new WeakRef({ n })));
    for (let n = 0; n < 3e5; n++) bySymbol.set(Symbol(), [n]);
    return symbols.filter((symbol, n) => bySymbol.get(symbol).deref()?.n === n).length;`,
  "symbols stay while the entries of other symbols have them": `const bySymbol = new WeakMap();
    const symbols = Array.from({ length: 100 }, () => Symbol());
    const made = symbols.map(symbol => new WeakRef(bySymbol.set(symbol, [Symbol()]).get(symbol)[0]));
    (Bun.gc(true), await turn());
    for (let n = 0; n < 3e5; n++) last = new WeakRef(Symbol());
    return symbols.filter((symbol, n) => made[n].deref() === bySymbol.get(symbol)[0]).length;`,
  "targets stay while the engine goes on with the jobs behind a tick": `const wrap = inEngine();
    let count = (Bun.gc(true), 0);
    for (let n = 0; n < 4; n++) {
      (await turn(), await tick());
      const made = Array.from({ length: 25 }, () => new WeakRef({}));
      (wrap(n), await null, ballast());
      count += made.filter(ref => ref.deref()).length;
    }
    return count;`,
  "a symbol that deref() has returned stays while it is held": `const old = [], held = [];
    for (let n = (Bun.gc(true), 0); n < 20000; n++) {
      for (let k = 0; k < 20; k++) old[(20 * n + k) % 400] = new WeakRef(Symbol());
      await turn();
      const ref = old[(20 * n + 200) % 400], symbol = ref?.deref();
      if (symbol) held.push([ref, symbol]);
    }
    (await turn(), Bun.gc(true));
    return 100 - held.filter(([ref, symbol]) => ref.deref() !== symbol).length;`,
  "WeakRefs that are made on a full stack leave the others intact": `const made = [];
    const targets = Array.from({ length: 100 }, (_, n) => ({ n }));
    function down() {
      try { down(); } catch (error) {
        if (!(error instanceof RangeError)) process.exit(1);
        (registry.register({}, -1, {}), made.push(new WeakRef(targets[made.length])));
      }
    }
    for (Bun.gc(true); made.length < 100; down())
      for (let n = 0; n < 50; n++) { last = make(n); last.next = new WeakRef(last); registry.register(last, n); }
    (await turn(), Bun.gc(true), await turn());
    return made.filter((ref, n) => ref.deref() === targets[n]).length;`,
};

describe.concurrent.skipIf(!hasTier).each(["--without=parts", "--without=inference"])("%s", flag => {
  const bodies = Object.values({ ...LEAKS, ...PROMISES });
  let cwd: ReturnType<typeof tempDir> | undefined, built: Promise<unknown>;
  afterAll(() => cwd?.[Symbol.dispose]());
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  async function outcomeOf(body: string) {
    cwd ??= tempDir("bun-static-targets", {
      "main.mjs": `${SETUP}
        [${bodies.map(body => `async () => { ${body} }`)}][+process.argv[2]]().then(count => {
          const megabytes = parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
          console.log(JSON.stringify({ count, megabytes, used: [typeof last, map.size, refs.size] }));
        });`,
    });
    await (built ??= run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", flag));
    return JSON.parse(await run("./main", `${bodies.indexOf(body)}`));
  }

  for (const [name, body] of Object.entries(LEAKS))
    test(`little memory for ${name}`, async () => {
      expect((await outcomeOf(body)).megabytes).toBeLessThan(isASAN ? Infinity : 400);
    }, 600_000);
  for (const [name, body] of Object.entries(PROMISES))
    test(name, async () => expect((await outcomeOf(body)).count).toBe(100), 600_000);

  async function build(source: string) {
    const dir = tempDir("bun-static-targets", { "main.mjs": source });
    const $ = new Bun.$.Shell().cwd(`${dir}`).env(bunEnv);
    await $`${bunExe()} ${join(import.meta.dir, "../cli.ts")} main.mjs -o main ${flag}`.quiet();
    return { $, [Symbol.dispose]: () => dir[Symbol.dispose]() };
  }

  test("a few small targets are no reason for the engine to collect while the heap grows", async () => {
    using program =
      await build(`const collections = (0, eval)("/* bun:jsc */ (ref => () => +!ref.deref())(new WeakRef({}))" + (process.argv[2] ?? ""));
      const [log, refs] = [[], []];
      for (let n = 0; n < 5000; n++) refs.push(new WeakRef(log));
      for (let n = 0; n < 40; n++) {
        if (!refs[1].deref()?.n) refs[1] = new WeakRef({ n });
        for (let k = 0; k < 1e5; k++) globalThis.last = k % 10 ? { k } : log.push({ k, list: [n] });
        await new Promise(done => setImmediate(done));
      }
      console.log(collections(), log.length);`);
    // In a slow run, Bun's timer would collect.
    expect(await program.$`BUN_GC_TIMER_DISABLE=1 ./main`.text()).toBe("0 400000\n");
  }, 600_000);

  test("many WeakRefs may die together with targets that a script has seen", async () => {
    using program = await build(`import vm from "node:vm";
      const wrap = vm.runInNewContext("inner => ({ inner })");
      for (let round = 0; round < 4; round++) {
        const targets = Array.from({ length: 100 }, (_, n) => ({ n, next: null }));
        targets.forEach(o => (o.next = wrap(o)));
        const made = Array.from({ length: 6e5 }, (_, n) => new WeakRef(targets[n % 100]));
        await new Promise(done => setImmediate(done));
        console.log(made.every((ref, n) => ref.deref() === targets[n % 100]));
        (made.fill(null), targets.fill(null), Bun.gc(true));
      }`);
    expect(await program.$`./main`.text()).toBe("true\n".repeat(4));
  }, 600_000);

  test("a callback has the receiver and the context that it has in Bun", async () => {
    using program = await build(`import { AsyncLocalStorage } from "node:async_hooks";
      const storage = new AsyncLocalStorage(), seen = new Set();
      let count = 0;
      const registry = new FinalizationRegistry(function cleanup() {
        (count++, seen.add([this === cleanup, storage.getStore()].join()));
      });
      storage.run("request", async () => {
        for (let n = 0; n < 3e5; n++) registry.register({ n }, n, n % 100 ? undefined : {});
        while (count < 299e3) (Bun.gc(true), await new Promise(done => setImmediate(done)));
        console.log(...seen, storage.getStore(), typeof registry);
      });`);
    expect(await program.$`./main`.text()).toBe(await program.$`${bunExe()} main.mjs`.text());
  }, 600_000);

  test.skipIf(isASAN || flag !== "--without=inference")(
    "a WeakRef or a registration takes little memory",
    async () => {
      using program = await build(`import { readFileSync } from "node:fs";
        const registry = new FinalizationRegistry(() => {}), targets = Array.from({ length: 1e6 }, (_, n) => ({ n }));
        const made = targets.map([o => o, o => new WeakRef(o), o => registry.register(o, o.n)][process.argv[2]]);
        (Bun.gc(true), await new Promise(done => setImmediate(done)), Bun.gc(true));
        const bytes = 1024 * parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]);
        console.log(bytes / Math.min(targets.length, made.length) + registry.unregister(made));`);
      const [none, refs, registered] = await Promise.all([0, 1, 2].map(n => program.$`./main ${n}`.json()));
      expect(refs - none).toBeLessThan(60);
      expect(registered - none).toBeLessThan(45);
    },
    600_000,
  );

  test.skipIf(isASAN || flag !== "--without=inference")(
    "a WeakRef of a symbol takes no more",
    async () => {
      using program = await build(`import { readFileSync } from "node:fs";
        const targets = Array.from({ length: 5e5 }, () => Symbol());
        const made = targets.map([o => o, o => new WeakRef(o)][process.argv[2]]);
        (Bun.gc(true), await new Promise(done => setImmediate(done)), Bun.gc(true));
        const bytes = 1024 * parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]);
        console.log(bytes / Math.min(targets.length, made.length));`);
      const [none, refs] = await Promise.all([0, 1].map(n => program.$`./main ${n}`.json()));
      expect(refs - none).toBeLessThan(90);
    },
    600_000,
  );

  test.skipIf(flag === "--without=parts")(
    "each event has a turn of its own, even if many arrive at once",
    async () => {
      using program = await build(await Bun.file(join(import.meta.dir, "targets/events.mjs")).text());
      for (const words of [[], ["job"], ["engine"], ["engine", "job"]])
        expect(await program.$`./main ${words}`.text()).toBe("tick\njob\n");
    },
    600_000,
  );

  test("the class may have another name", async () => {
    using program = await build(`import { readFileSync } from "node:fs";
      const Ref = typeof WeakRef !== "undefined" ? WeakRef : Object, cache = new Map();
      for (let n = 0; n < 16000; n++) {
        const o = { bytes: new Uint8Array(63000).fill(n), self: null };
        cache.set(n % 100, (o.self = new Ref(o)));
      }
      console.log(cache.get(0).deref().bytes.length && parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);`);
    expect(await program.$`./main`.json()).toBeLessThan(isASAN ? Infinity : 400);
  }, 600_000);

  test("a buffer that comes and goes is no reason to look for dead targets each time", async () => {
    using dir = tempDir("bun-static-tides", {
      "main.mjs": `const refer = o => (process.argv[2] === "weak" ? new WeakRef(o) : { deref: () => o });
        let bytes, refs;
        for (let n = 0; n < 50; n++) {
          [bytes, refs] = [new Uint8Array(3e7 + n), [refer({ n })]];
          // The first review would only take the place of a collection that is due anyway.
          for (let k = 0; k < 4; k++) await new Promise(done => setImmediate(done));
          bytes = void console.log(bytes.length);
          for (let k = 0; k < 100; k++) refs.push(refer({ k }));
          refs[0].deref();
        }`,
    });
    const $ = new Bun.$.Shell().cwd(`${dir}`).env({ ...bunEnv, BUN_STATIC_STATS: "1" });
    await $`${bunExe()} ${join(import.meta.dir, "../cli.ts")} main.mjs -o main ${flag}`.quiet();
    const collections = async (how: string) => +/collections: (\d+)/.exec(await $`./main ${how} 2>&1`.text())![1];
    expect(await collections("weak")).toBeLessThan((await collections("strong")) + 10);
  }, 600_000);

  test.skipIf(isASAN)(
    "the reviews of a cache with hits leave the free pages to the next turn",
    async () => {
      using program = await build(`${SETUP}
        const keys = +process.argv[2];
        function load(n) {
          let row = map.get(n)?.deref();
          if (!row) map.set(n, new WeakRef((row = make(n))));
          return row;
        }
        for (let n = 0; n < 300; n++) {
          last = Array.from({ length: 200 }, (_, k) => load(((n * 467) % keys) + k)).map(row => bytes(row.n)).length;
          await turn();
        }
        console.log(process.resourceUsage().minorPageFault, last);`);
      const faults = async (keys: number) => parseInt(await program.$`./main ${keys}`.text());
      expect(await faults(400)).toBeLessThan(2 * (await faults(1e9)) + 60_000);
    },
    600_000,
  );
});
