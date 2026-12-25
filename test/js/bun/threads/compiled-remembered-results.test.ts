import { expect, test } from "bun:test";
import { bunExe, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./schedules";

// `a[at]` may be `a[j]`, so a burst loads it in each turn. What is dear to compute from it is kept while it stays the same.
const prelude = `
  const word = new Int32Array(new SharedArrayBuffer(64)), zero = word[9] & 1, at = 7 + zero;
  function listOf(length) { const list = []; for (let i = 0; i < length; i++) list.push(1.5 + zero); return list; }
  const share = (...lists) => new Thread(() => { if (word[9]) for (const list of lists) list[0] = 0.5; });`;

async function compileAndRun(text: string, env: Record<string, string> = {}) {
  using dir = tempDir("threads-compiled-remembered-results", { "main.mjs": prelude + text });
  const [main, executable] = ["main.mjs", isWindows ? "main.exe" : "main"].map(name => join(String(dir), name));
  const compiled = await run([bunExe(), "compile", main, "--explain=statistics", "--outfile", executable]);
  expect(compiled).toMatchObject({ exitCode: 0 });
  const loopsInVectors = Number((compiled.stdout + compiled.stderr).match(/^LoopsInVectors (\d+)/m)![1]);
  return { loopsInVectors, ...(await run([executable], { env })) };
}

const passed = { stdout: "ok\n", stderr: "", exitCode: 0 };

// On ARM64 these do not compile if a vector is made ahead of one of the calls.
test.concurrent.each(["Math.exp(a[at])", "Math.atan2(a[at], 2)", "Math.exp(a[at]) * Math.cos(a[at] * 2)"])(
  "%s is computed ahead of the vectors",
  async factor => {
    const result = await compileAndRun(`
      const a = listOf(999), c = listOf(999);
      share(a, c);
      function scale(a, c, n, at) { for (let j = 0; j < n; j++) c[j] = ${factor} * a[j]; }
      scale(a, c, 999 + zero, at);
      console.log(c.every(product => product === ${factor} * 1.5) ? "ok" : c);`);
    expect(result).toEqual({ loopsInVectors: 1, ...passed });
  },
  120_000,
);

test.concurrent.each(["Math.cbrt(a[at])", "a[at] / a[3]", "a[3] / a[at]", "Math.atan2(a[3], a[at])"])(
  "%s is computed again when the loop has changed the element under another name",
  async factor => {
    const loop = `for (let j = 0; j < n; j++) c[j] = ${factor} * a[j] + 1;`;
    const result = await compileAndRun(`
      const a = listOf(24), other = listOf(24), expected = Float64Array.from(a);
      share(a, other);
      function overLists(a, c, n, at) { ${loop} }
      function overViews(a, c, n, at) { ${loop} }
      for (let round = 0; round < 100; round++) {
        overLists(a.fill(1.5), zero ? other : a, 24 + zero, at);
        overViews(expected.fill(1.5), expected, 24 + zero, at);
        if (a.join() !== expected.join()) throw new Error(a.join());
      }
      console.log("ok");`);
    expect(result).toMatchObject(passed);
  },
  120_000,
);

test.concurrent(
  "vectors whose coefficient keeps changing still pause",
  async () => {
    const result = await compileAndRun(`
      const n = 1e6 + zero, a = listOf(n), c = listOf(n);
      const unit = { sign: 1.5 };
      function scale(a, c, n, at) { for (let j = 64; j < n; j++) c[j] = a[at] * a[j] * unit.sign; }
      let late = 0;
      for (let round = 1; round <= 20; round++) {
        unit.sign = 1.5;
        c.fill(0.5);
        const writer = new Thread(() => {
          Atomics.store(word, 0, round);
          let turn = 0;
          for (let i = 0; Atomics.load(word, 1) < round; i++) {
            a[at] = 1.5 + (i & 255);
            for (let k = 0; k < 400; k++) Atomics.load(word, 2);
            if (turn || c[9000] === 0.5) continue;
            unit.sign = -1.5;
            Atomics.add(word, 2, 1);
            for (turn = 9000; turn < n && c[turn] !== 0.5; ) turn += 9000;
          }
          return turn || n;
        });
        while (Atomics.load(word, 0) < round);
        scale(a, c, 1e6 + (word[9] & 1), 7 + (word[9] & 1));
        Atomics.store(word, 1, round);
        late = Math.max(late, c.findLastIndex(product => product > 0) - writer.join());
      }
      console.log(late < 100000 ? "ok" : late);`);
    expect(result).toEqual({ loopsInVectors: 1, ...passed });
  },
  120_000,
);

test.concurrent(
  "a suspended call does not keep them",
  async () => {
    const loopWith = (factor: (k: number) => string) =>
      `for (let j = 0; j < n; j++) sum += (${[1, 2, 3, 4, 5, 6, 7, 8].map(factor).join(" + ")}) * a[j]; await gate; return sum;`;
    const result = await compileAndRun(`
      import { fullGC } from "bun:jsc";
      const a = listOf(24), { promise: gate, resolve } = Promise.withResolvers(), pending = [];
      share(a);
      async function cheap(a, n, at) { let sum = 0; ${loopWith(k => `a[at] * ${k}.5`)} }
      async function dear(a, n, at) { let sum = 0; ${loopWith(k => `a[at] / ${k}.5`)} }
      function bytesOf(call) {
        const before = fullGC();
        pending.push(Array.from({ length: 10000 }, call));
        return (fullGC() - before) / 10000;
      }
      const more = -bytesOf(() => cheap(a, 24 + zero, at)) + bytesOf(() => dear(a, 24 + zero, at));
      resolve();
      await Promise.all(pending.flat());
      console.log(more < 48 ? "ok" : more);`);
    expect(result).toMatchObject(passed);
  },
  120_000,
);

test.concurrent(
  "they do not tie the frames of a waiting Thread to their addresses",
  async () => {
    const memoryWith = async (factor: string) => {
      const { stdout, ...rest } = await compileAndRun(
        `
      const a = listOf(24), count = 10000, gate = { arrived: 0, round: 0 };
      share(a);
      function work(a, n, at) {
        let sum = 0;
        for (let round = 0; round < 5; round++) {
          for (let j = 0; j < n; j++) sum += ${factor} * a[j];
          Atomics.add(gate, "arrived", 1);
          while (Atomics.load(gate, "round") === round) Atomics.wait(gate, "round", round);
        }
        return sum;
      }
      for (let i = 0; i < count; i++) new Thread(() => work(a, 24 + zero, at));
      for (let round = 1; round <= 5; round++) {
        // Polling without a pause makes tens of megabytes of garbage while a Thread waits for a core.
        while (Atomics.load(gate, "arrived") < round * count) await Bun.sleep(1);
        if (round === 5) console.log(process.memoryUsage.rss(), ${isLinux} && await Bun.file("/proc/self/status").text());
        Atomics.store(gate, "round", round);
        Atomics.notify(gate, "round");
      }`,
        { BUN_JSC_useJSThreadMigration: "1", BUN_JSC_jsThreadCarriers: "4" },
      );
      expect(rest).toMatchObject({ stderr: "", exitCode: 0 });
      const resident = parseInt(stdout);
      // Most of that is pages of the executable, and how many of those are mapped depends on the page cache.
      return { resident, own: isLinux ? Number(stdout.match(/^RssAnon:\s+(\d+) kB/m)![1]) * 1024 : resident };
    };
    const [cheap, dear] = await Promise.all(["a[at]", "Math.exp(a[at])"].map(memoryWith));
    // With a stack for each Thread it takes 70% more.
    expect((dear.own - cheap.own) / cheap.resident, JSON.stringify({ cheap, dear })).toBeLessThan(0.35);
  },
  120_000,
);
