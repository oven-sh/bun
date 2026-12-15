import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { statSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";
import { withoutCoreDump } from "../../../aot/harness/without-core-dump";
import { generateRaces, kindNames } from "./race-generator.mjs";
import { expectCompiledRaceToPrint } from "./schedules";

const run = (...cmd: string[]) => runWith({}, ...cmd);

async function runWith(env: Record<string, string>, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Each is as large as Bun. A few are deleted before they reach the disk. With more, the kernel makes the compiler wait for it.
let roomForExecutables = Math.max(2, Math.floor(totalmem() / 8 / statSync(bunExe()).size));
const waitingForRoom: (() => void)[] = [];

async function dirForExecutable(name: string, files: Record<string, string>) {
  const dir = tempDir(name, files);
  if (--roomForExecutables < 0) await new Promise<void>(resolve => waitingForRoom.push(resolve));
  return {
    toString: () => String(dir),
    [Symbol.dispose]() {
      roomForExecutables++;
      waitingForRoom.shift()?.();
      dir[Symbol.dispose]();
    },
  };
}

async function compileAndRun(text: string, args: string[] = [], flags: string[] = [], env = {}) {
  using dir = await dirForExecutable("threads-compiled-races", { "races.js": text });
  const executable = join(String(dir), isWindows ? "races.exe" : "races");
  const source = join(String(dir), "races.js");
  expect(await run(bunExe(), "compile", ...flags, source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  return await runWith(env, executable, ...args);
}

test("random operations race", async () => {
  const seeds = Array.from({ length: 24 }, (_, index) => index + 1);
  const { stderr, exitCode } = await compileAndRun(generateRaces(kindNames, seeds), ["500"]);
  const lastRound = stderr.slice(stderr.lastIndexOf("seed "));
  expect(lastRound).toMatch(/^seed 24,.*(\n {4}.*)+\n$/);
  expect(exitCode).toBe(0);
}, 120_000);

// A program of its own for each: any other promise that threads share would make all the stubs for promises lock.
test.concurrent.each([
  ["then()", `promise.then(() => void ran++)`],
  ["await", `(async () => { await promise; ran++; })()`],
])(
  "%s races with a thread that returns the promise",
  async (_, react) => {
    const result = await compileAndRun(`
      const started = new Int32Array(1), deadline = performance.now() + 1000;
      let added = 0, ran = 0;
      for (let round = 1; round <= 20000 && performance.now() < deadline; round++) {
        const { promise, resolve } = Promise.withResolvers();
        const thread = new Thread(() => { Atomics.store(started, 0, round); return promise; });
        while (Atomics.load(started, 0) !== round);
        for (let i = round % 300; i--; ) Atomics.load(started, 0);
        for (let i = 0; i < 20; i++, added++) ${react};
        resolve();
        await thread.join();
      }
      console.log(added - ran, "lost");`);
    expect(result).toEqual({ stdout: "0 lost\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test("the main thread races with the report of a rejection, if a joined thread made the promise", async () => {
  const result = await compileAndRun(`
    const { reject } = new Thread(() => Promise.withResolvers()).join();
    const arrived = new Int32Array(1), count = 100000;
    function main() {
      const list = [];
      const meet = total => { Atomics.add(arrived, 0, 1); while (Atomics.load(arrived, 0) < total); };
      const fill = () => { meet(2); for (let i = 0; i < count; i++) list.push(i); meet(4); };
      reject({ get message() { if (!Atomics.load(arrived, 0)) fill(); return 2 * count - list.length + " lost"; } });
      const poll = () => (Atomics.load(arrived, 0) ? fill() : setImmediate(poll));
      poll();
    }
    main();`);
  expect(result).toMatchObject({ stderr: expect.stringContaining("error: 0 lost"), exitCode: 1 });
}, 120_000);

test.each([
  ["the main thread", "join()"],
  ["another thread", "handOver(join)"],
])(
  "a late handler changes the reason of a joined promise while %s reports it",
  async (_, promise) => {
    const { stderr, exitCode } = await compileAndRun(`
    const isPrinting = new Int32Array(1);
    function handOver(make) {
      const box = { made: null };
      new Thread(() => void Atomics.store(box, "made", make()));
      while (!Atomics.load(box, "made"));
      return box.made;
    }
    const join = () => new Thread(() => {
      const queue = [], rows = {};
      for (let i = 0; i < 40; i++) queue.push("s");
      for (let i = 0; i < 2000; i++) rows[i] = queue;
      return Promise.reject({ get message() { Atomics.store(isPrinting, 0, 1); return "late"; }, queue, rows });
    }).join();
    const promise = ${promise};
    function churn({ queue }) {
      for (const end = performance.now() + 500; performance.now() < end; ) {
        for (let i = 0; i < 38; i++) queue.shift();
        for (let i = 0; i < 38; i++) queue.push("s");
      }
    }
    const poll = () => (Atomics.load(isPrinting, 0) ? promise.catch(churn) : setImmediate(poll));
    poll();`);
    expect({ isReported: stderr.includes("error: late"), exitCode }).toEqual({ isReported: true, exitCode: 1 });
  },
  120_000,
);

describe("rare paths of owners and bursts", () => {
  const printing = (line: string) => ({ stdout: line + "\n", stderr: "", exitCode: 0, signalCode: null });

  async function runWithTimeLimit(text: string, env = {}) {
    using dir = tempDir("threads-compiled-races", { "races.js": text });
    const executable = join(String(dir), isWindows ? "races.exe" : "races");
    const source = join(String(dir), "races.js");
    expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
    await using proc = Bun.spawn({
      cmd: [executable],
      env: { ...bunEnv, ...env },
      stderr: "pipe",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode, signalCode: proc.signalCode };
  }

  test("a list that all threads read is spread in one step", async () => {
    const result = await runWithTimeLimit(`
      const state = new Int32Array(2), source = [];
      for (let i = 0; i < 20; i++) source.push(0);
      let published = [0];
      const readers = [0, 1].map(() => new Thread(() => {
        let torn = 0;
        while (!Atomics.load(state, 0)) {
          // Behind the branch the literal counts as shared too.
          const copy = [...source, Atomics.add(state, 1, 1) < 0 ? 1 : published.indexOf(-1), ...source];
          published = copy;
          if (copy.length !== 41 || copy[0] !== copy[19] || copy[21] !== copy[40]) torn++;
        }
        return torn;
      }));
      for (let round = 0; round < 10; round++) {
        // Reads with no write in between give it the shared tag.
        for (Atomics.store(state, 1, 0); Atomics.load(state, 1) < 2000; );
        for (let i = 0; Atomics.load(state, 1) < 4000 && i < 20000; i++) source.fill(i);
      }
      Atomics.store(state, 0, 1);
      console.log(readers[0].join() + readers[1].join());
    `);
    expect(result).toEqual(printing("0"));
  }, 120_000);

  test("the owner of a list waits for another thread's loop before it changes the storage", async () => {
    const result = await runWithTimeLimit(`
      const options = JSON.parse('{"step":1}'), box = structuredClone({});
      box.lend = (list, options, n) => { for (let i = 0; i < n; i++) list[i & 7] = (list[i & 7] + options.step) | 0; };
      box.hold = (list, n) => { for (let i = 0; i < n; i++) list[i & 7] = (list[i & 7] + 1) | 0; };
      const sums = new Set(), idle = new Int32Array(1);
      // With the owner's test of the lock bits removed, the first 34 rounds still pass.
      for (let round = 0; round < 100; round++) {
        const list = [];
        for (let i = 0; i < 9; i++) list.push(0);
        // Its pause sets the shared bit and leaves the tag, so the other loop takes no tag off.
        box.lend(list, options, 8000);
        const thread = new Thread(() => box.hold(list, 400000));
        while (list[0] === 1000) Atomics.load(idle, 0);
        if (round & 1) list[8] = 0.5;
        else for (let i = 0; i < 50; i++) list.push(0);
        thread.join();
        sums.add(list.slice(0, 9).join() + " of " + list.length);
      }
      console.log([...sums].join("; "));
    `);
    const counters = Array(8).fill(51000);
    expect(result).toEqual(printing(`${counters},0 of 59; ${counters},0.5 of 9`));
  }, 120_000);

  test("a spread that is too long for its stub lets go of the lock", async () => {
    const result = await runWithTimeLimit(`
      const source = Array.from({ length: 100 }, (_, i) => i), target = [];
      function work() {
        for (let i = 0; i < 500; i++) {
          source[0] = i;
          const own = [i, ...source];
          target.push(...own);
        }
      }
      const thread = new Thread(work);
      work();
      thread.join();
      console.log(target.length, target.findIndex((x, i) => (i % 101 < 2 ? !(x < 500) : x !== (i % 101) - 1)));
    `);
    expect(result).toEqual(printing("101000 -1"));
  }, 120_000);

  test("a Worker ends that had more VMs than there are tags", async () => {
    // There are 92 tags, and up to one VM for each core.
    const result = await runWithTimeLimit(
      `
      if (Bun.isMainThread) {
        new Worker(import.meta.url).addEventListener("close", event => console.log("closed", event.code));
      } else {
        const started = new Int32Array(1);
        const threads = Array.from({ length: 100 }, () => new Thread(() => {
          for (Atomics.add(started, 0, 1); Atomics.load(started, 0) < 100; ) Bun.sleepSync(1);
        }));
        for (const thread of threads) thread.join();
      }
    `,
      { WTF_numberOfProcessorCores: "110", BUN_JSC_jsThreadCarriers: undefined },
    );
    expect(result).toEqual(printing("closed 0"));
  }, 120_000);
});

test("threads read the stacks of errors that another has made", async () => {
  const result = await compileAndRun(String.raw`
    const inner = [n => new Error("a" + n), n => [n].map(m => new TypeError("b" + m))[0], n => new AggregateError([n])];
    function first(n) { return (m => new Error("c" + m))(n + 1); }
    function second(n) { return [n].map(m => (k => new RangeError("d" + k))(m))[0]; }
    const makers = [...inner, first, second];
    const framesOf = error => error.stack.split("\n").slice(1).join("\n");
    const make = n => makers[n % 5](n);
    const fill = () => Array.from({ length: 5000 }, (_, n) => make(n));
    const batches = [0, 1, 2, 3, 4].map(fill);
    const expected = batches.pop().slice(0, 5).map(framesOf);
    const countWrong = batch => batch.filter((error, n) => framesOf(error) !== expected[n % 5]).length;
    console.log(batches.map(batch => new Thread(countWrong, batch)).map(thread => thread.join()).join());
  `);
  expect(result).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
}, 120_000);

const onFourThreads = `const onFourThreads = body => [0, 1, 2, 3].map(id => new Thread(body, id)).map(thread => thread.join());`;

// A program of its own: once a thread runs code that the analysis does not follow, the whole library counts as shared.
test.concurrent(
  "the helpers of the compiler step shared iterators",
  async () => {
    const result = await compileAndRun(`${onFourThreads}
    function* count() { for (let i = 0; i < 9; i++) yield i; }
    const holder = [count(), new Set()];
    let wrong = 0;
    onFourThreads(() => {
      for (let i = 0; i < 100_000; i++) {
        try {
          const taken = [...holder[0]];
          for (let j = 1; j < taken.length; j++) if (!(taken[j] > taken[j - 1])) wrong++;
        } catch (error) {
          if (!(error instanceof TypeError)) wrong++;
        }
        holder[0] = count();
        const set = holder[1];
        set.add({ mark: 7 });
        for (const member of set) {
          if (member.mark !== 7) wrong++;
          set.delete(member);
        }
      }
    });
    console.log(wrong);
  `);
    expect(result).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

// Each is a program of its own, so that nothing else makes the list shared.
describe.concurrent("a list under a 64-bit id loses no push", () => {
  const cases: Record<string, [fill: string, read: string]> = {
    "spelled, read by BigInt": [`const byId = { "9007199254740993": [] };`, `byId[id]`],
    "spelled and negative": [`const byId = { "-9007199254740993": [] };`, `byId[-id]`],
    "spelled as a BigInt": [`const byId = { 9007199254740993n: [] };`, `byId[id]`],
    "spelled where a Number has an exponent": [`const byId = { "1000000000000000000000": [] };`, `byId[10n ** 21n]`],
    "a field of a class": [`const byId = new (class { "9007199254740993" = []; })();`, `byId[id]`],
    "stored by BigInt, read as spelled": [`const byId = {}; byId[id] = [];`, `byId["9007199254740993"]`],
    // The program does not spell these, so they depend on any text standing for elements too.
    "stored by BigInt, read by String()": [`const byId = {}; byId[id] = [];`, `byId[String(id)]`],
    "stored by a negative BigInt, read by String()": [`const byId = {}; byId[-id] = [];`, `byId[String(-id)]`],
    "stored by BigInt, read by a parsed key": [
      `const byId = { [id]: [] }, key = JSON.parse('"' + id + '"');`,
      `byId[key]`,
    ],
    "stored by String(), read by BigInt": [`const byId = {}; byId[String(id)] = [];`, `byId[id]`],
    "stored by String(), read by a negative BigInt": [`const byId = {}; byId[String(-id)] = [];`, `byId[-id]`],
    "parsed, read by BigInt": [`const byId = JSON.parse('{"' + id + '":[]}');`, `byId[id]`],
    "parsed, read by a negative BigInt": [`const byId = JSON.parse('{"-' + id + '":[]}');`, `byId[-id]`],
    // Spelled again.
    "parsed from a constant": [`const byId = JSON.parse('{"9007199254740993":[]}');`, `byId[id]`],
    "on an array": [`const byId = []; byId["9007199254740993"] = [];`, `byId[id]`],
  };
  test.each(Object.keys(cases))(
    "%s",
    async name => {
      const [fill, read] = cases[name];
      const result = await compileAndRun(
        `${onFourThreads}
      const id = 2n ** 53n + BigInt(process.argv[2]);
      ${fill}
      onFourThreads(() => { const list = ${read}; for (let i = 0; i < 1000; i++) list.push({ i }); });
      console.log(${read}.length);
    `,
        ["1"],
        ["--aot-testing=CheckSharingAtRunTime"],
      );
      expect(result).toEqual({ stdout: "4000\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});

test.concurrent.each([
  ["with", "new Thread(() => {}).join();", "TypeError TypeError TypeError stored"],
  ["without", "", "stored stored stored stored"],
])(
  "typed arrays and built-in prototypes under a 64-bit id, %s threads",
  async (_, start, expected) => {
    const result = await compileAndRun(`${start}
    const attempt = store => { try { store(); return "stored"; } catch (error) { return error.name; } };
    for (const key of [9007199254740993n, "-9007199254740993", 10n ** 21n, "09007199254740993", "9007199254740993x"]) {
      console.log(
        attempt(() => { new Int32Array(1)[key] = []; }),
        attempt(() => Object.defineProperty(new Int32Array(1), key, { get() {} })),
        attempt(() => Object.defineProperty(Array.prototype, key, { value: [] })),
        attempt(() => { new Int32Array(1)[key] = 1; }),
      );
    }
  `);
    const stdout = `${expected}\n`.repeat(3) + "stored stored stored stored\n".repeat(2);
    expect(result).toEqual({ stdout, stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each([
  `const list = []; list.constructor = undefined;`,
  `const list = Object.setPrototypeOf([], null);`,
  `class List extends Array {} List.prototype.constructor = undefined; const list = new List();`,
  `const list = []; list[JSON.parse('"constructor"') + ""] = 0;`,
  `const list = []; list.__proto__ = null;`,
  `function Bare() {} Bare.prototype = Object.create(null); const list = Reflect.construct(Array, [], Bare);`,
  `class A extends Array {} A.prototype.constructor = 0; class B extends A {} delete B.prototype.constructor; const list = new B();`,
  `const list = Object(1n); list.constructor = undefined;`,
])(
  "a refused argument without a constructor is printed on the thread: %s",
  async make => {
    const result = await compileAndRun(
      `${onFourThreads}
    const calls = [];
    onFourThreads(() => {
      ${make}
      list[0] = { [Symbol.for("nodejs.util.inspect.custom")]() { calls.push({}); return "held"; } };
      try { Buffer.alloc(1).equals(list); } catch {}
    });
    console.log(calls.length);
  `,
      [],
      ["--aot-testing=CheckSharingAtRunTime"],
    );
    expect(result).toEqual({ stdout: "4\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "buffer.write() with an encoding converts an object on the thread",
  async () => {
    const result = await compileAndRun(
      `${onFourThreads}
    const calls = [];
    onFourThreads(() => Buffer.alloc(8).write({ toString() { calls.push({}); return "ab"; } }, "latin1"));
    console.log(calls.length);
  `,
      [],
      ["--aot-testing=CheckSharingAtRunTime"],
    );
    expect(result).toEqual({ stdout: "4\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each([
  [[], ["5", "6", "7"]],
  [["--aot-testing=AssumeNothingAdded"], []],
])(
  "an array that keeps its constructor runs untracked code only by way of its prototype %j",
  async (flags, lines) => {
    using dir = await dirForExecutable("threads-compiled-races", {
      "races.js": `${onFourThreads}
    class Chunks extends Array {}
    onFourThreads(() => {
      for (const chunks of [[], new Chunks()]) {
        chunks.push(new Uint8Array(1));
        chunks.label = "bytes";
        Bun.concatArrayBuffers(chunks);
      }
    });
  `,
    });
    const { stdout, stderr, exitCode } = await run(
      bunExe(),
      "compile",
      ...flags,
      "--explain=sharing",
      join(String(dir), "races.js"),
      "--outfile",
      join(String(dir), "races"),
    );
    expect(stdout + stderr).toContain("aot: sharing: ");
    expect((stdout + stderr).match(/(?<=a thread may run untracked code.*races\.js:)\d+/g) ?? []).toEqual(lines);
    expect((stdout + stderr).includes("a thread may run untracked code")).toBe(lines.length > 0);
    expect(exitCode).toBe(0);
  },
  120_000,
);

test.concurrent(
  "threads store numbers in typed arrays under names that are taken for elements",
  async () => {
    const result = await compileAndRun(
      `${onFourThreads}
    const first = new Int32Array(1), second = new Int32Array(1);
    onFourThreads(() => { first.undefined = 1; second["9007199254740993"] = 2; });
    console.log(first.undefined, second[9007199254740993n]);
  `,
      [],
      ["--aot-testing=CheckSharingAtRunTime"],
    );
    expect(result).toEqual({ stdout: "1 2\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

// Not concurrent: the threads have to be in the first evaluation of a class at the same time.
test("threads evaluate a class while its first evaluation gets its members", async () => {
  const members = [0, 1, 2, 3, 4, 5].map(i => `get m${i}() { return this.#x + id; } set m${i}(x) { this.#x = x; }`);
  const makers = Array.from(
    { length: 150 },
    (_, i) => `function make${i}(id) {
    meet(${i});
    class Base { #x = 1; constructor(v) { this.v = v; } ${members.join(" ")} static has(o) { return #x in o; } }
    return new Base().m0 === 1 + id;
  }`,
  );
  using dir = await dirForExecutable("threads-compiled-races", {
    "races.js": `${onFourThreads}
    const arrived = new Int32Array(${makers.length});
    function meet(i) { Atomics.add(arrived, i, 1); for (let n = 0; n < 1e6 && Atomics.load(arrived, i) < 4; n++); }
    ${makers.join("\n")}
    console.log(onFourThreads(id => [${makers.map((_, i) => `make${i}(id)`)}].indexOf(false)).join());
  `,
  });
  const executable = join(String(dir), isWindows ? "races.exe" : "races");
  expect(await run(bunExe(), "compile", join(String(dir), "races.js"), "--outfile", executable)).toMatchObject({
    exitCode: 0,
  });
  // A class has only one first evaluation in a process.
  for (let i = 0; i < (isASAN || isDebug ? 10 : 50); i++)
    expect(await run(executable)).toEqual({ stdout: "-1,-1,-1,-1\n", stderr: "", exitCode: 0 });
}, 120_000);

test.concurrent(
  "an assignment gives the value that it has stored",
  async () => {
    const result = await compileAndRun(`${onFourThreads}
    let last, cached;
    const make = id => ({ id });
    console.log(onFourThreads(id => {
      let wrong = 0;
      for (let i = 0; i < 1_000_000; i++) {
        if ((last = make(id)).id !== id || (cached ??= make(id)) === undefined) wrong++;
        cached = undefined;
      }
      return wrong;
    }).join());
  `);
    expect(result).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "proof checks allow a shared field to change between two reads",
  async () => {
    const program = `${onFourThreads}
    // Lets an object of the layout escape, so that a read tests the slot first.
    const other = { value: {} };
    Reflect.set(other, "value", {});
    const holder = { value: new Map() };
    console.log(onFourThreads(id => {
      const first = holder.value.size;
      for (let i = 0; i < 300_000; i++) {
        const map = holder.value;
        map.set(1, 1);
        globalThis.unknown?.();
        if (i % 3 === 0) holder.value = new Map();
      }
      return first < 2;
    }).join());
  `;
    const result = await compileAndRun(program, [], ["--aot-harden=proof-checks"]);
    expect(result).toEqual({ stdout: "true,true,true,true\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each(["Map", "Set"])(
  "the size of a striped %s that is only read, while another reader settles it",
  async kind => {
    const text = `
    import { heapStats } from "bun:jsc";
    new Thread(() => {}).join();
    const tables = [], step = new Int32Array(32);
    for (let i = 0; i < 200; i++) {
      const table = new ${kind}();
      // BigInt keys take each write to the runtime, which stripes the table.
      for (let key = 0n; key <= 40n; key++) table.${kind === "Map" ? "set(key, 0)" : "add(key)"};
      table.delete(40n);
      tables.push(table);
    }
    function isWrong(table) { globalThis.unknown?.(); return table.size !== 40; }
    function read() {
      let wrong = 0;
      // Code for a shared table would settle them by asking so often.
      for (const table of tables) for (let n = 0; n < 100; n++) wrong += isWrong(table);
      for (let i = 0; i < tables.length; i++) {
        Atomics.store(step, 0, i + 1);
        while (Atomics.load(step, 16) <= i) wrong += isWrong(tables[i]);
      }
      return wrong;
    }
    const reader = new Thread(() => { try { return read(); } finally { Atomics.store(step, 0, tables.length); } });
    while (!Atomics.load(step, 0));
    Bun.gc(true);
    console.log(heapStats().objectTypeCounts.StripedTable >= tables.length);
    for (let i = 0; i < tables.length; i++) {
      while (Atomics.load(step, 0) <= i);
      for (const key of tables[i].keys()) break;
      Atomics.store(step, 16, i + 1);
    }
    console.log(reader.join());
  `;
    const env = { BUN_JSC_contendedWritesToStripeMap: "1", BUN_JSC_pauseFactorAfterSettlingMap: "0" };
    expect(await compileAndRun(text, [], [], env)).toEqual({ stdout: "true\n0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test("readers look for BigInts in tables that are still striped", async () => {
  const text = `
    import { heapStats } from "bun:jsc";
    const map = new Map(), set = new Set();
    for (let key = 0n; key <= 40n; key++) map.set(key << 70n, 1), set.add(key << 70n);
    map.delete(40n << 70n), set.delete(40n << 70n);
    function read() {
      let found = 0;
      for (let key = 0n; key < 50n; key++) found += (map.get(key << 70n) ?? 0) + map.has(key << 70n) + set.has(key << 70n);
      return found;
    }
    Bun.gc(true);
    const areStriped = heapStats().objectTypeCounts.StripedTable >= 2;
    console.log(areStriped, ...[new Thread(read), new Thread(read)].map(thread => thread.join()));
  `;
  const env = { BUN_JSC_contendedWritesToStripeMap: "1", BUN_JSC_pauseFactorAfterSettlingMap: "0" };
  expect(await compileAndRun(text, [], [], env)).toEqual({ stdout: "true 120 120\n", stderr: "", exitCode: 0 });
}, 120_000);

test("Threads that share a VM wait in the getters of what they spread", async () => {
  const text = `
    const state = { turn: 0 };
    function pass(awaited) {
      Atomics.add(state, "turn", 1);
      Atomics.notify(state, "turn");
      for (let seen; (seen = Atomics.load(state, "turn")) < awaited; ) Atomics.wait(state, "turn", seen);
    }
    function copy(source) {
      const made = { ...source, a: 1, b: 2, c: 3, d: 4, e: 5, done() { return this.a + this.b; } };
      return made.done() + made.c + made.d + made.e;
    }
    function work(awaited) {
      const source = { get waits() { pass(awaited); }, a: "x", done: 1, e: null };
      const sum = copy(source);
      pass(0);
      return sum;
    }
    console.log(...[new Thread(work, 2), new Thread(work, 3)].map(thread => thread.join()));
  `;
  const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
  expect(await compileAndRun(text, [], [], env)).toEqual({ stdout: "15 15\n", stderr: "", exitCode: 0 });
}, 120_000);

test("evaluated text looks for a private name while another thread adds properties", async () => {
  const text = `
    const hide = new WeakRef([value => value]).deref()[process.argv.length ? 0 : "x"];
    const make = hide(() => class { #x = 1; static evaluate(text) { return eval(text); } x() { return this.#x; } });
    const A = make(), B = make(), has = A.evaluate(hide("object => #x in object"));
    // Only then can a private name lie among the other properties.
    globalThis.kept = new (class extends Map { #y = 1; y() { return this.#y; } })();
    const box = { object: new B() }, end = Date.now() + 1000;
    const readers = [0, 1, 2].map(() => new Thread(() => {
      while (Date.now() < end) if (has(box.object)) return true;
      return false;
    }));
    for (let n = 0; Date.now() < end; box.object = new B())
      for (let i = 0; i < 3000; i++) Object.defineProperty(box.object, "k" + n++, { value: i });
    console.log(has(new A()), readers.some(reader => reader.join()));
  `;
  expect(await compileAndRun(text, [], [])).toEqual({ stdout: "true false\n", stderr: "", exitCode: 0 });
}, 120_000);

test("a var in the compiled text of an eval keeps what another thread assigns", async () => {
  const text = `
    const arrivals = new Int32Array(new SharedArrayBuffer(4)), rounds = 500;
    function meet(place) {
      Atomics.add(arrivals, 0, 1);
      Atomics.notify(arrivals, 0);
      for (let seen; (seen = Atomics.load(arrivals, 0)) < 2 * place; ) Atomics.wait(arrivals, 0, seen);
    }
    const thread = new Thread(() => {
      for (let round = 0; round < rounds; round++) {
        meet(2 * round + 1);
        (0, eval)("var declared");
        meet(2 * round + 2);
      }
    });
    let lost = 0;
    for (let round = 0; round < rounds; round++) {
      meet(2 * round + 1);
      globalThis.declared = round;
      meet(2 * round + 2);
      if (globalThis.declared !== round) lost++;
      delete globalThis.declared;
    }
    thread.join();
    console.log(lost);
    module.exports = {}; // In an ES module the text is interpreted.
  `;
  const env = { BUN_JSC_sleepAroundThreadLocks: "16" };
  expect(await compileAndRun(text, [], [], env)).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
}, 120_000);

test("a thread applies a function to a view whose shape has transitions of another thread", async () => {
  const text = `
    function make(key) {
      const view = new Int32Array(2);
      view.toString = 1;
      if (key) view[key] = 1;
      return view;
    }
    globalThis.kept = [make("x"), make("y")];
    const lengths = () => [make(), [1], { length: 0 }].map(list => Array.of.apply(Array, list).length);
    console.log(new Thread(lengths).join().join());
  `;
  expect(await compileAndRun(text)).toEqual({ stdout: "2,1,0\n", stderr: "", exitCode: 0 });
}, 120_000);

// A class is made once, and a thread that comes early waits for it. So the others aim at the end, going by how long the class before took.
test("a built-in that another thread is making refuses changes", async () => {
  const views = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64";
  const classes = [...views.split(" ").map(name => name + "Array"), "WeakSet", "Boolean", "Number"];
  const text = `
    const prototypes = [${classes.map(name => `() => ${name}.prototype`)}], gate = { arrived: 0, took: 0 };
    function accepted(prototype) {
      const { constructor } = prototype;
      let count = 0;
      try { count += Reflect.deleteProperty(constructor, "length"); } catch {}
      try { count += Reflect.deleteProperty(prototype, "constructor"); } catch {}
      return count;
    }
    const threads = [0, 1, 2, 3].map(id => new Thread(() => {
      accepted(function () {}.prototype);
      let count = accepted(Object.getPrototypeOf([]));
      prototypes.forEach((get, round) => {
        for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 4 * (round + 1); );
        const start = Bun.nanoseconds(), delay = id && gate.took * (id + (start % 97) / 97) / 4;
        while (Bun.nanoseconds() < start + delay);
        const prototype = get();
        if (!id) gate.took = Bun.nanoseconds() - start;
        count += accepted(prototype);
      });
      return count;
    }));
    console.log(threads.map(thread => thread.join()).join());
  `;
  using dir = await dirForExecutable("threads-compiled-races", { "races.js": text });
  const executable = join(String(dir), isWindows ? "races.exe" : "races");
  const source = join(String(dir), "races.js");
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  for (let i = 0; i < 12; i++) {
    const result = await runWith({ BUN_JSC_sleepAroundThreadLocks: "16" }, executable);
    expect(result).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
  }
}, 120_000);

// The delays suit a build with assertions, which alone sleeps around locks.
test("a class of streams that another thread is making refuses changes", async () => {
  const text = `
    const hide = value => JSON.parse("0", () => value), gate = { arrived: 0 }, span = +process.argv[2];
    if (process.argv.length > 9) { new ReadableStream().getReader().releaseLock(); new WritableStream().getWriter().releaseLock(); }
    const deletes = hide((object, key) => { try { return Reflect.deleteProperty(object, key); } catch { return false; } });
    const prototypeOfResult = hide((object, key) => Object.getPrototypeOf(object[key]()));
    Bun.nanoseconds();
    const threads = [0, 1, 2, 3, 4].map(id => new Thread(() => {
      deletes({ a: 1 }, "a");
      prototypeOfResult({ f: () => ({}) }, "f");
      let count = +deletes(Object.getPrototypeOf([]), "push");
      [[hide(new ReadableStream()), "getReader"], [hide(new WritableStream()), "getWriter"]].forEach(([stream, key], round) => {
        for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 5 * (round + 1); );
        const start = Bun.nanoseconds(), delay = id && span * (id - 1 + (start % 97) / 97) / 4;
        while (Bun.nanoseconds() < start + delay);
        count += deletes(prototypeOfResult(stream, key), "releaseLock");
      });
      return count;
    }));
    console.log(threads.map(thread => thread.join()).join());
  `;
  using dir = await dirForExecutable("threads-compiled-races", { "races.js": text });
  const executable = join(String(dir), isWindows ? "races.exe" : "races");
  const source = join(String(dir), "races.js");
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  for (let i = 0; i < 39; i++) {
    const result = await runWith({ BUN_JSC_sleepAroundThreadLocks: "16" }, executable, String(320_000 << (i % 3)));
    expect(result).toEqual({ stdout: "0,0,0,0,0\n", stderr: "", exitCode: 0 });
  }
}, 120_000);

test.concurrent(
  "the check of sharing lets pass what a locked built-in refuses",
  async () => {
    const text = `${onFourThreads}
    console.log(onFourThreads(() => {
      let refused = 0;
      try { Object.getPrototypeOf(Uint8Array).of = null; } catch (error) { refused += error instanceof TypeError; }
      try { delete Object.getPrototypeOf([].values()).next; } catch (error) { refused += error instanceof TypeError; }
      try { delete Object.getPrototypeOf(new Map()).size; } catch (error) { refused += error instanceof TypeError; }
      try { Object.getPrototypeOf(Math).extra = 1; } catch (error) { refused += error instanceof TypeError; }
      return refused;
    }).join());
  `;
    const result = await compileAndRun(text, [], ["--aot-testing=CheckSharingAtRunTime"]);
    expect(result).toEqual({ stdout: "4,4,4,4\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "a sum takes the integer that the test of its slot has loaded",
  async () => {
    const result = await compileAndRun(`
    function Base(size) { this.size = size; }
    new Thread(() => { Base.prototype.area = function () { return this.size + 1; }; }).join();
    function Square(size) { Base.call(this, size); }
    new Thread(() => { Square.prototype = new Base(0); }).join();
    function turn(i) {
      globalThis.unknown?.();
      return new Base(i & 7).area() + new Square(i & 3).area();
    }
    let sum = 0;
    new Thread(() => { for (let i = 0; i < 8; i++) sum += turn(i); }).join();
    console.log(sum);
  `);
    expect(result).toEqual({ stdout: "56\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "a thread that has no property caches yet asks instanceof and then changes a prototype",
  async () => {
    const result = await compileAndRun(`
    class Item {}
    const above = {}, values = [new Proxy({}, {}), Object.create(above)];
    console.log(new Thread(() => {
      const isItem = values[process.argv.length >> 9] instanceof Item;
      Object.freeze(above);
      return isItem;
    }).join());
  `);
    expect(result).toEqual({ stdout: "false\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "proof checks test the order of keys inside a shared operation",
  async () => {
    const program = `
    const seen = [];
    const describe = box => "" + box.size;
    function Base(size) { this.size = size; seen.push(describe(this)); }
    function Box(size) { Base.call(this, size); this.lid = 1; }
    function make() { for (const size of [0, 1, 9]) describe(new Box(size)); }
    make();
    new Thread(make).join();
    console.log(seen.join());
  `;
    const result = await compileAndRun(program, [], ["--aot-harden=proof-checks"]);
    expect(result).toEqual({ stdout: "0,1,9,0,1,9\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "threads ask for the texts of functions",
  async () => {
    const result = await compileAndRun(`${onFourThreads}
    const functions = [${Array.from({ length: 1000 }, (_, i) => `function f${i}() { return ${i}; }`)}];
    const gate = { arrivals: 0 };
    console.log(onFourThreads(id => {
      let wrong = 0;
      for (let round = 1; round <= 5; round++) {
        Atomics.add(gate, "arrivals", 1);
        while (Atomics.load(gate, "arrivals") < 4 * round);
        wrong += functions.filter((fn, i) => !String(fn).startsWith("function f" + i + "(")).length;
        if (!id) Bun.gc(true);
      }
      return wrong;
    }).join());
  `);
    expect(result).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each([
  [
    "the prototype of a function",
    (i: number) => `function F${i}() { this.value = 1; }
      let last${i};
      race(
        () => { for (let i = 0; i < 99; i++) last${i} = new F${i}(); return last${i}.value; },
        () => { F${i}.prototype = ${i % 2 ? "null" : "{}"}; },
      );`,
  ],
  [
    "a method of its own instance",
    (i: number) => `class A${i} { value = 1; read() { return this.value; } }
      race(
        () => { const a = new A${i}(); let sum = 0; for (let i = 0; i < 99; i++) sum += a.read(); return sum / 99; },
        () => { const a = new A${i}(); a["re" + (process.argv[2] ?? "ad")] = () => 1; a.read(); },
      );`,
  ],
  [
    "what instanceof calls",
    (i: number) => `function F${i}() { this.value = 1; }
      function lay${i}(each) { Object.defineProperty(each, Symbol.hasInstance, { value: () => true }); }
      race(
        () => { let sum = 0; for (let i = 0; i < 99; i++) sum += new F${i}() instanceof F${i}; return sum / 99; },
        // One of five, so that the compiler does not see which, and relies on a guard.
        () => { for (const each of [F${i}, function () {}, function () {}, function () {}, function () {}]) lay${i}(each); },
      );
      if (!({} instanceof F${i})) wrong++;`,
  ],
  [
    "a method of a superclass",
    (i: number) => `class A${i} { value = 1; read() { return this.value; } }
      class B${i} extends A${i} { read() { return super.read(); } }
      class C${i} extends B${i} { read() { return super.read(); } }
      race(() => new C${i}().read(), () => { delete B${i}.prototype.read; });`,
  ],
])(
  "proof checks allow another thread to change %s",
  async (_, round) => {
    const program = `${onFourThreads}
    let wrong = 0;
    function race(read, change) {
      const state = { readers: 0, done: false };
      onFourThreads(id => {
        if (id) {
          try { read(); } finally { Atomics.add(state, "readers", 1); }
          while (!state.done) if (read() !== 1) wrong++;
          return;
        }
        while (state.readers < 3);
        try { change(); } finally { state.done = true; }
      });
    }
    ${Array.from({ length: 30 }, (_, i) => round(i)).join("\n")}
    console.log(wrong);
  `;
    const result = await compileAndRun(program, [], ["--aot-harden=proof-checks"]);
    expect(result).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each([
  ["bind()", "a => a + i - i", "x.bind(null, j)() === j", `mine["p" + (i & 3)] = i`],
  ["a spread", "[1, 1]", "((a, b) => a === b)(...x)", "mine[Symbol.iterator] = function* () { yield 2; yield 2; }"],
  ["Object.assign()", "new Item()", "Object.assign(x, { a: j, c: j }) === x", "Object.setPrototypeOf(mine, above)"],
  ["a run of stores", "new Item()", "(x.b = j, x.c = j, true)", "Object.setPrototypeOf(mine, above)"],
])(
  "proof checks allow another thread to change an object behind the test for %s",
  async (_, made, use, change) => {
    const program = `${onFourThreads}
    class Item { a = 1; }
    const above = { c: 1 };
    const make = i => ${made};
    const holder = { value: make(0) };
    console.log(onFourThreads(() => {
      let wrong = 0;
      for (let i = 0; i < ${isDebug || isASAN ? 2000 : 40_000}; i++) {
        const mine = holder.value = make(i);
        for (let j = 0; j < 20; j++) {
          const x = holder.value;
          if (!(${use})) wrong++;
        }
        ${change};
      }
      return wrong;
    }).join());
  `;
    const result = await compileAndRun(program, [], ["--aot-harden=proof-checks"]);
    expect(result).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each(["mine[0] + mine.length !== 3", "seen.has(mine) || (i < 3 && !seen.add(mine))"])(
  "proof checks allow another thread to change a list that was just published: %s",
  async isWrong => {
    const program = `${onFourThreads}
    const holder = { value: [1, 1] };
    console.log(onFourThreads(id => {
      const seen = new Set();
      let wrong = 0, delay = 1;
      for (let i = 0; i < ${isDebug || isASAN ? 10_000 : 100_000}; i++) {
        if (id & 1) {
          holder.value[Symbol.iterator] = null;
          continue;
        }
        const mine = holder.value = [1, 1];
        // A loop would make the compiler forget what it knows of the list.
        ${Array(100).fill("delay = Math.sqrt(delay + 1);").join(" ")}
        if (delay > 0 && (${isWrong})) wrong++;
      }
      return wrong;
    }).join());
  `;
    const result = await compileAndRun(program, [], ["--aot-harden=proof-checks"]);
    expect(result).toEqual({ stdout: "0,0,0,0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "threads list the properties of objects while they make them prototypes",
  async () => {
    const program = `${onFourThreads}
    class Point { #hidden = 1; x = 1; y = 0.5; }
    function make(n) {
      const byName = {};
      for (let i = 0; i < 3 + (n % 40); i++) byName["k" + i] = i;
      delete byName.k1;
      return [byName, { list: [n], b: "b" }, JSON.parse('{"p":[1]}'), new Point()];
    }
    function read(objects) {
      let sum = 0;
      for (const object of objects) {
        for (const name in object) sum += name.length + Object.hasOwn(object, name);
        sum += Object.keys({ ...object }).length + JSON.stringify(object).length + ("x" in Object.create(object));
      }
      return sum;
    }
    const items = Array.from({ length: 500 }, (_, n) => make(n));
    const expected = items.map((_, n) => read(make(n))), met = new Int32Array(items.length);
    console.log(onFourThreads(() => items.every((item, n) => {
      Atomics.add(met, n, 1);
      for (let spins = 0; spins < 20000 && Atomics.load(met, n) < 4; spins++);
      return read(item) === expected[n];
    })).join());
  `;
    const result = await compileAndRun(program, [], ["--aot-harden=proof-checks"]);
    expect(result).toEqual({ stdout: "true,true,true,true\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

describe("proof checks of the length of a typed array that another thread changes during a loop", () => {
  const views = ["new Uint8Array(6)", "new Float64Array(6)", "Buffer.alloc(6)"];
  const program = (change: string, afterLoop = "") => `
    let view;
    const rounds = new Int32Array(2);
    ${views
      .map(
        (make, index) => `
        const views${index} = [0, 1, 2].map(() => ${make});
        function count${index}(round) {
          const own = (view = views${index}[round]);
          let turns = 0;
          for (let i = 0; i < own.length; i++) {
            turns += own[i] + 1;
            if (i !== 2) continue;
            Atomics.store(rounds, 0, round);
            while (Atomics.load(rounds, 1) < round);
          }
          return turns ${afterLoop};
        }`,
      )
      .join("")}
    new Thread(() => {
      try {
        for (let round = 1; round <= 2; round++) {
          while (Atomics.load(rounds, 0) !== round);
          ${change};
          Atomics.store(rounds, 1, round);
        }
      } finally {
        Atomics.store(rounds, 1, 2);
      }
    });
    for (let round = 1; round <= 2; round++) {
      ${views.map((_, index) => `if (process.argv[2] === "${index}") console.log(count${index}(round));`).join("\n")}
    }
  `;

  async function runForEachView(text: string, ...flags: string[]) {
    using dir = await dirForExecutable("threads-length-of-view", { "views.js": text });
    const executable = join(String(dir), isWindows ? "views.exe" : "views");
    const args = ["--aot-harden=proof-checks", ...flags, join(String(dir), "views.js"), "--outfile", executable];
    expect(await run(bunExe(), "compile", ...args)).toMatchObject({ exitCode: 0 });
    const env = { BUN_ENABLE_CRASH_REPORTING: "0", ...(!locksEnvironment && { BUN_CRASH_REPORT_URL: "" }) };
    // Without the flag, a debug or ASAN build writes the backtrace of a failed check to stdout.
    const command = (index: number) => [executable, String(index), "--debug-crash-handler-use-trace-string"];
    return await Promise.all(views.map((_, index) => runWith(env, ...withoutCoreDump(command(index)))));
  }

  const printingTwice = (turns: number) =>
    views.map(() => ({ stdout: `${turns}\n`.repeat(2), stderr: "", exitCode: 0 }));

  test.concurrent.each([
    ["no shared memory grows", ""],
    ["shared memory can grow", "new SharedArrayBuffer(0, { maxByteLength: 8 }).grow(1);"],
  ])(
    "allow it to hide a method where %s",
    async (_, start) => {
      expect(await runForEachView(start + program("view.at = () => 100", "+ own.at(0)"))).toEqual(printingTwice(106));
    },
    120_000,
  );

  test.concurrent(
    "allow it to become a prototype",
    async () => {
      expect(await runForEachView(program("Object.create(view)"))).toEqual(printingTwice(6));
    },
    120_000,
  );

  describe.each([`Object.defineProperty(view, "length", { value: 4 })`, "Object.setPrototypeOf(view, { length: 4 })"])(
    "%s",
    change => {
      test.concurrent(
        "ends the loop early",
        async () => {
          expect(await runForEachView(program(change))).toEqual(printingTwice(4));
        },
        120_000,
      );

      test.concurrent(
        "fails the check if the compiler overlooks it",
        async () => {
          const results = await runForEachView(program(change), "--aot-testing=AssumeSharedViewsKeepLength");
          const stderr = expect.stringContaining("redundancy elimination check failed");
          expect(results).toMatchObject(views.map(() => ({ stdout: "", stderr })));
          expect(results.map(result => result.exitCode)).not.toContain(0);
        },
        120_000,
      );
    },
  );
});

test.concurrent(
  "proof checks allow a reader to settle a striped table that a loop is searching",
  async () => {
    const program = `${onFourThreads}
    import { heapStats } from "bun:jsc";
    function make() {
      const map = new Map();
      for (let key = 0; key < 100; key++) map.set(key, 1);
      return map;
    }
    const maps = Array.from({ length: 100 }, () => new Thread(make).join());
    console.log(heapStats().objectTypeCounts.StripedTable > 0);
    console.log(onFourThreads(() => {
      let total = 0;
      for (const map of maps) {
        for (let key = 0; key < ${isDebug || isASAN ? 1000 : 20_000}; key++) if (map.has(key)) total += map.get(key);
        for (const value of map.values()) total += value;
      }
      return total;
    }).join());
  `;
    const env = { BUN_JSC_contendedWritesToStripeMap: "1" };
    const result = await compileAndRun(program, [], ["--aot-harden=proof-checks"], env);
    expect(result).toEqual({ stdout: "true\n20000,20000,20000,20000\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent(
  "proof checks read an object that is returned field by field",
  async () => {
    const program = `
      class Row {
        constructor(size) { this.size = size; this.data = new Float64Array(size); }
      }
      function make(size) {
        const row = new Row(size);
        for (let i = 0; i < size; i++) row.data[i] = i;
        return row;
      }
      function run() {
        let sum = 0;
        for (let size = 1; size < 100; size++) sum += make(size).data[size - 1] + make(size + 1).size;
        return sum;
      }
      const kept = [new Row(1)];
      kept[0].data = new Float64Array(2);
      console.log(new Thread(run).join(), kept[0].data.length);
    `;
    using dir = await dirForExecutable("threads-returned-fields", { "main.js": program });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    const flags = ["--aot-testing=ShareEverything", "--aot-harden=proof-checks", "--explain=statistics"];
    const build = await run(bunExe(), "compile", ...flags, join(String(dir), "main.js"), "--outfile", executable);
    expect(build.stdout + build.stderr).toMatch(/\bScalarizedCalls\W+[1-9]/);
    expect(build.exitCode).toBe(0);
    expect(await run(executable)).toEqual({ stdout: "9900 2\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

// A thread takes the slow paths only at first, so each round has a class and threads of its own.
describe.concurrent("a prototype changes while new threads make objects", () => {
  async function expectNoneWrong(isRight: string, round: string) {
    const result = await compileAndRun(`${onFourThreads}
      const key = String(process.argv[9] ?? "age"), tail = key.slice(1), own = key !== "age";
      let wrong = 0;
      function race(make, change, delay) {
        const state = { ready: 0, turns: 0 };
        make([]);
        const made = onFourThreads(id => {
          const made = [];
          Atomics.add(state, "ready", 1);
          while (Atomics.load(state, "ready") < 4);
          for (let i = 0; i < delay * id * 4; i++) Atomics.add(state, "turns", 1);
          if (id) make(made);
          else change();
          return made;
        }).flat();
        const afterwards = made.length;
        new Thread(make, made).join();
        for (let i = 0; i < made.length; i += 2) {
          const age = made[i], object = made[i + 1];
          if (!(${isRight}) || (i >= afterwards && age !== "new")) wrong++;
        }
      }
      ${Array.from({ length: 100 }, (_, i) => round.replaceAll("#", String(i))).join("\n")}
      console.log(wrong);
    `);
    expect(result).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  }

  test("an object has the prototype whose methods it runs", async () => {
    await expectNoneWrong(
      `Object.getPrototypeOf(object).age() === age`,
      `function F#() { this.value = 1; }
      F#.prototype.age = function () { return "old"; };
      race(
        made => { for (let i = 0; i < 9; i++) { const object = new F#(); made.push(object.age(), object); } },
        () => { F#.prototype = { age() { return "new"; } }; },
        #,
      );`,
    );
  }, 120_000);

  test.each([
    ["by name", "object.age", ""],
    ["by key", "object[key]", ""],
    ["by a joined key", `object["a" + tail]`, ""],
    ["past an empty slot", "object.age", `constructor(own) { super(); if (own) this.age = () => "own"; }`],
  ])(
    "a method that is read %s becomes an accessor",
    async (_, read, members) => {
      await expectNoneWrong(
        `age === "old" || age === "new"`,
        `class A# { value = 1; age() { return "new"; } }
        class B# extends A# { age() { return "old"; } }
        class C# extends B# { ${members} }
        race(
          made => { for (let i = 0; i < 9; i++) { const object = new C#(own); made.push(${read}(...[i]), object); } },
          () => { Object.defineProperty(B#.prototype, "age", { get: () => A#.prototype.age }); },
          #,
        );`,
      );
    },
    120_000,
  );
});

test.concurrent(
  "a function gets its prototype after an heir has made an object",
  async () => {
    const result = await compileAndRun(`
      const heirs = [], bases = [];
      function Heir(y) { this.y = y; }
      heirs.push(new Heir(1));
      (function () {
        function Base(x) { this.x = x; }
        Base.prototype = { k: 7 };
        Object.setPrototypeOf(Heir.prototype, Base.prototype);
        let sum = 0;
        for (let i = 0; i < 100; i++) { const object = new Base(i); bases.push(object); sum += object.k; }
        console.log(sum, heirs[0].y, bases[1].k);
      })();
      new Thread(() => 1).join();
    `);
    expect(result).toEqual({ stdout: "700 1 7\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

// Link assumes that these operations do not race, and runs again if the sharing analysis says that they can.
describe.concurrent("what Link assumes of races", () => {
  async function build(text: string, ...flags: string[]) {
    using dir = await dirForExecutable("threads-link-assumptions", { "main.cjs": text });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "compile", "main.cjs", "--explain=statistics", ...flags, "--outfile", executable],
      cwd: String(dir),
      env: { ...bunEnv, BUN_JSC_logAOTPhaseTimes: "1" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const report = stdout + stderr;
    expect({ report, exitCode }).toMatchObject({ exitCode: 0 });
    expect(await run(executable)).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
    return {
      links: report.match(/facts \| the two readings/g)!.length,
      id: report.match(/build id +(\w+)/)![1],
      count: (statistic: string) => Number(report.match(new RegExp(`^${statistic} (\\d+)`, "m"))![1]),
    };
  }

  const idleThread = `new Thread(() => 1).join();`;
  const race = (there: string, here: string) => `
    const state = new Int32Array(2);
    const thread = new Thread(() => {
      Atomics.store(state, 0, 1);
      while (!Atomics.load(state, 1)) { ${there} }
    });
    while (!Atomics.load(state, 0));
    try { ${here} } finally { Atomics.store(state, 1, 1); }
    thread.join();`;

  // Each has code to declare, a use of it on one thread, a statistic that tells whether Link relied on that, and a use that races.
  const rules = {
    "a name that for-in gave is still there": {
      declare: `
        const source = Object.fromEntries([[" constructor".trim(), 1]]);
        function valueIn(object) { for (const name in object) return object[name]; }`,
      alone: `console.log(valueIn(source) === 1);`,
      statistic: "RegExpsCompiled", // Those of the library, which is compiled in once the built-ins have escaped.
      racing: `
        let found;
        ${race(
          `delete source.constructor; source.constructor = 1;`,
          `for (let i = 0; i < 1e5 && typeof found !== "function"; i++) found = valueIn(source);`,
        )}
        console.log(typeof found !== "function" || found.groupBy([1, 2, 3], n => n % 2)[1].length === 2);`,
    },
    "a surrogate constructor keeps its prototype": {
      declare: `
        function Surrogate() {}
        function inherit(child, parent) { Surrogate.prototype = parent.prototype; child.prototype = new Surrogate(); }
        function A() {}
        A.prototype.f = function () { return 1; };
        function B() {}`,
      alone: `inherit(B, A); console.log(new B().f() === 1);`,
      statistic: "PrototypesLaidByHelpers",
      racing: `
        function C() {}
        C.prototype.f = function () { return "c"; };
        function D() {}
        const thread = new Thread(() => inherit(D, C));
        inherit(B, A);
        thread.join();
        console.log([new B().f(), new D().f()].every(result => result === 1 || result === "c"));`,
    },
    "a static field is defined before it is read": {
      declare: `let seen;`,
      alone: `
        class A { static self = (seen = this); static n = 3; }
        function sum() { let s = 0; for (let i = 0; i < 100; i++) s += A.n; return s; }
        console.log(sum() === 300 && seen === A);`,
      statistic: "SpeculationsEmitted",
      racing: `
        const thread = new Thread(() => { while (!seen); return seen.n; });
        class A { static self = (seen = this); static n = 3; }
        console.log([3, undefined].includes(thread.join()));`,
    },
    "a member gets its prototype before it is constructed": {
      declare: `var space = {};`,
      alone: `
        space.Point = function (x) { this.x = x; };
        space.Point.prototype = { get: function () { return this.x; } };
        function sum() { let s = 0; for (let i = 0; i < 100; i++) s += new space.Point(i).get(); return s; }
        console.log(sum() === 4950);`,
      statistic: "SpeculationsEmitted",
      racing: `
        const thread = new Thread(() => { while (!space.Point); return new space.Point(1).get?.(); });
        space.Point = function (x) { this.x = x; };
        space.Point.prototype = { get: function () { return this.x; } };
        console.log([1, undefined].includes(thread.join()));`,
    },
    "an object in a variable is filled before it is read": {
      declare: `
        let current;
        function make(i) { const object = {}; current = object; object.inner = { i }; }
        function sum() {
          let s = 0;
          for (let i = 0; i < 1000; i++) { const { inner } = current; if (inner !== undefined) s += inner.i; }
          return s;
        }
        make(1);`,
      alone: `make(2); console.log(sum() === 2000);`,
      statistic: "UnrolledLoopsEmitted",
      racing: `
        let most = 0;
        ${race(`make(2);`, `for (let i = 0; i < 100; i++) most = Math.max(most, sum());`)}
        console.log(most <= 2000);`,
    },
    "a wrapper runs its callback once": {
      declare: `
        function wrap() {
          var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
          var load = __commonJS(exports => { let n = 0; exports.next = () => ++n; });
          return load;
        }
        const load = wrap();`,
      alone: `console.log(load().next() + load().next() === 3);`,
      statistic: "EnvironmentsPromotedToVariables",
      racing: `
        const thread = new Thread(load);
        load();
        thread.join();
        console.log(load().next() === 1);`,
    },
    "sort leaves no holes": {
      declare: `
        const list = [];
        function fill() { for (let i = 0; i < 20; i++) list.push({ i }); }
        function isSane() {
          list.sort((a, b) => b.i - a.i);
          for (let i = 0; i < list.length; i++) if (list[i]?.i >= 20) return false;
          return true;
        }`,
      alone: `fill(); console.log(isSane());`,
      statistic: "ReadsOfListsWithoutHoles",
      racing: `
        let sane = true;
        ${race(`for (let i = list.length; i > 0; i--) list.pop(); fill();`, `for (let i = 0; i < 2000; i++) sane &&= isSane();`)}
        console.log(sane);`,
    },
  };

  for (const [name, { declare, alone, statistic, racing }] of Object.entries(rules)) {
    test(`${name}, beside a thread that shares nothing`, async () => {
      const [without, beside, unanalyzed] = await Promise.all([
        build(declare + alone),
        build(idleThread + declare + alone),
        build(idleThread + declare + alone, "--aot-testing=ShareEverything"),
      ]);
      expect(unanalyzed.count(statistic)).not.toBe(without.count(statistic));
      expect([beside.links, beside.count(statistic)]).toEqual([1, without.count(statistic)]);
    }, 120_000);

    test(`${name}, unless another thread interferes`, async () => {
      expect((await build(declare + racing)).links).toBe(2);
    }, 120_000);
  }

  const forIn = rules["a name that for-in gave is still there"];
  const manyFunctions = 100;

  test("a loop over what threads only read stays small", async () => {
    const { links, count } = await build(
      `${forIn.declare} const thread = new Thread(valueIn, source); console.log(valueIn(source) === thread.join());`,
    );
    expect(count("ImageFunctionsEmitted")).toBeLessThan(manyFunctions);
    expect(links).toBe(1);
  }, 120_000);

  test("it does not if that may be an array, to whose prototype untracked code may have added", async () => {
    const program = `${forIn.declare} const parsed = JSON.parse('{"constructor":1}'), thread = new Thread(valueIn, parsed); console.log(valueIn(parsed) === thread.join());`;
    const { links, count } = await build(program);
    expect(count("ImageFunctionsEmitted")).toBeGreaterThan(manyFunctions);
    expect(links).toBe(2);
    const precise = await build(program, "--aot-testing=AssumeNothingAdded");
    expect(precise.count("ImageFunctionsEmitted")).toBeLessThan(manyFunctions);
    expect(precise.links).toBe(1);
  }, 120_000);

  test("a loop that only Link takes to be reached stays small", async () => {
    const { links, count } = await build(`${idleThread + forIn.declare}
      function box(f) { return { f }; }
      const kept = box(valueIn), called = box(() => 1);
      console.log(called.f(source) === 1 && typeof kept.f === "function");`);
    expect(count("ImageFunctionsEmitted")).toBeLessThan(manyFunctions);
    expect(links).toBe(1);
  }, 120_000);

  test("the assumptions are taken back if the analysis gives up", async () => {
    const { links, count } = await build(forIn.declare + forIn.alone, "--aot-testing=Threads");
    expect(count("ImageFunctionsEmitted")).toBeGreaterThan(manyFunctions);
    expect(links).toBe(2);
  }, 120_000);

  test("one race leaves the other assumptions standing", async () => {
    const { declare, racing } = rules["a static field is defined before it is read"];
    const { links, count } = await build(`${declare + racing + forIn.declare} if (valueIn(source) !== 1) throw 0;`);
    expect(count("ImageFunctionsEmitted")).toBeLessThan(manyFunctions);
    expect(links).toBe(2);
  }, 120_000);

  test("nothing is assumed without the analysis", async () => {
    const { links, count } = await build(idleThread + forIn.declare + forIn.alone, "--aot-testing=ShareEverything");
    expect(count("ImageFunctionsEmitted")).toBeGreaterThan(manyFunctions);
    expect(links).toBe(1);
  }, 120_000);

  test("the second Link does not depend on the number of the compiler's threads", async () => {
    const [one, several] = await Promise.all(
      [1, 8].map(threads => build(forIn.declare + forIn.racing, `--aot-threads=${threads}`)),
    );
    expect(one.count("ImageFunctionsEmitted")).toBeGreaterThan(manyFunctions);
    expect(several.id).toBe(one.id);
  }, 120_000);
});

// Not concurrent: the termination has to arrive within microseconds of the end of the module.
test("a Worker with a thread is terminated as its asynchronous module ends", async () => {
  const result = await compileAndRun(`
    if (Bun.isMainThread) {
      await Promise.all([0, 1, 2, 3].map(async () => {
        for (let i = 0; i < ${isASAN || isDebug ? 20 : 150}; i++) {
          const worker = new Worker(import.meta.url);
          await new Promise((resolve, reject) => {
            let didPost = false;
            worker.onerror = reject;
            worker.onmessage = () => { didPost = true; worker.terminate(); };
            worker.addEventListener("close", () => didPost ? resolve() : reject(new Error("closed early")));
          });
        }
      }));
      console.log("done");
    } else {
      new Thread(() => {});
      const delay = Math.random() * 0.25;
      postMessage(1);
      for (const end = performance.now() + delay; performance.now() < end;);
    }
  `);
  expect(result).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
}, 120_000);

describe("the old member of a prototype is not used once the new one has been seen", () => {
  // Each member gives 3 before the change and 7 after it.
  const classes = `
  class B { m() { return 3; } get g() { return 3; } static s() { return 3; } }
  class C extends B { x = 1; viaSuper() { return super.m(); } }
  const o = new C();`;
  const decorated = `
  const adds = k => f => function () { return f.call(this) + k; };
  const addsThree = adds(3);
  class B { @addsThree m() { return 0; } }
  const o = new B();`;
  const functions = (inherit: string) => `
  function A() { this.y = 1; }
  function B() { this.x = 1; }
  ${inherit}
  B.prototype.m = function () { return 3; };
  const o = new B();`;
  const belowInstance = functions("B.prototype = new A();");
  const shadows = `
  const heirs = [() => new B(), () => ({})];
  function shadow() {
    try { heirs[+never]()[never ? "-" : "m"] = 1; return 3; } catch (error) { return error instanceof TypeError ? 7 : error; }
  }`;
  const assign = "B.prototype.m = () => 7";
  const define = (more = "") => `Object.defineProperty(B.prototype, "m", { value: () => 7, ${more} })`;

  const cases: Record<string, [setup: string, change: string, guarded?: string, cached?: string]> = {
    "an assignment": [classes, assign],
    "a definition": [classes, define()],
    "a definition with other attributes": [classes, define("enumerable: true")],
    "Object.assign()": [functions(""), "Object.assign(B.prototype, ...[{ m: () => 7 }].slice(+never))"],
    "Atomics.store()": [classes, `Atomics.store(B.prototype, "m", () => 7)`],
    "a getter": [classes, `Object.defineProperty(B.prototype, "g", { get: () => 7 })`, "o.g", `get(o, "g")`],
    "a getter of a field, with no guard left": [
      `class B { x = 3; get g() { return this.x; } }
      const o = new B(), other = Object.create(B.prototype);
      other.x = 3;
      Object.defineProperty(new B(), "g", { value: 1 });`,
      `Object.defineProperty(B.prototype, "g", { get: () => 7 })`,
      "o.g",
      `get(other, "g")`,
    ],
    "a getter of a field, seen in its descriptor": [
      `class B { x = 3; get g() { return this.x; } }
      const o = new B(), next = () => 7;
      Object.defineProperty(new B(), "g", { value: 1 });`,
      `Object.defineProperty(B.prototype, "g", { get: next })`,
      "o.g",
      `(Object.getOwnPropertyDescriptor(B.prototype, never ? "-" : "g").get === next ? 7 : 3)`,
    ],
    "a method that becomes read-only": [classes + shadows, define("writable: false"), "shadow()"],
    "the same on an instance that is a prototype": [belowInstance + shadows, define("writable: false"), "shadow()"],
    "the same on a sealed prototype": [
      classes + shadows + "Object.seal(B.prototype);",
      define("writable: false"),
      "shadow()",
    ],
    "a call by super": [classes, assign, "o.viaSuper()"],
    "an inherited static method": [classes, "B.s = () => 7", "C.s()", `get(C, "s")()`],
    "a decorated method": [decorated, "B.prototype.m = adds(7)(() => 0)"],
    "a constructor function": [functions(""), assign],
    "an assignment to an instance that is a prototype": [belowInstance, assign],
    "a definition on an instance that is a prototype": [belowInstance, define()],
  };

  test.concurrent.each(Object.keys(cases))(
    "%s",
    async name => {
      const [setup, change, guarded = "o.m()", cached = `get(o, "m")()`] = cases[name];
      using dir = await dirForExecutable("threads-prototypes", {
        "main.ts": `// @ts-nocheck
          ${setup}
          const never = process.argv.length > 9;
          const isTold = process.argv[2] === "third thread";
          const get = (object, name) => object[never ? name + "-" : name];
          const cells = new Int32Array(new SharedArrayBuffer(8));
          if (isTold) new Thread(() => {
            for (let i = 0; ${cached} !== 7; i++) if (i === 200) Atomics.add(cells, 0, 1);
            Atomics.store(cells, 1, 7);
          });
          function use() { return ${guarded}; }
          const uses = [use, () => 0];
          new Thread(() => {
            for (let i = 0; ; i++) {
              if (i === 200) Atomics.add(cells, 0, 1);
              const seen = isTold ? Atomics.load(cells, 1) : ${cached};
              const used = uses[+never]();
              if (seen === 7) return used;
              if (used === 7) return ${cached};
            }
          }).asyncJoin().then(result => { console.log(result); Atomics.store(cells, 0, 2); });
          while (Atomics.load(cells, 0) <= +isTold) await new Promise(setImmediate);
          if (!never) ${change};`,
      });
      const executable = join(String(dir), isWindows ? "main.exe" : "main");
      expect(await run(bunExe(), "compile", join(String(dir), "main.ts"), "--outfile", executable)).toMatchObject({
        exitCode: 0,
      });
      // The guards of a class end only once in a process.
      const results = [];
      const witnesses = Array(5).fill(["reader", "third thread"]).flat();
      for (const witness of witnesses) results.push({ witness, ...(await run(executable, witness)) });
      expect(results).toEqual(witnesses.map(witness => ({ witness, stdout: "7\n", stderr: "", exitCode: 0 })));
    },
    120_000,
  );
});

// Each loop fills its cache once for each structure, so there are many loops.
test("a row that is only read becomes a prototype while a loop caches its places", async () => {
  const loop = (k: number) =>
    `list => { let sum = ${k}; for (let i = 0; i < list.length; i++) sum += list[i].p * list[i].q; return sum - ${k}; }`;
  const text = `
    const loops = [${Array.from({ length: 200 }, (_, k) => loop(k))}], step = new Int32Array(new SharedArrayBuffer(512)), rounds = 4 * loops.length;
    const lists = Array.from({ length: rounds }, (_, i) => [JSON.parse('{"p":2,"q":3,"' + "abcd"[i & 3] + '":0}')]);
    const reader = new Thread(() => {
      let wrong = 0;
      for (let i = 0; i < rounds; i++) {
        Atomics.store(step, 0, i + 1);
        for (let k = (i * 7) & 511; k--; ) Atomics.load(step, 100);
        wrong += loops[i >> 2](lists[i]) !== 6;
        while (Atomics.load(step, 32) <= i);
      }
      return wrong;
    });
    let heir;
    for (let i = 0; i < rounds; i++) {
      while (Atomics.load(step, 0) <= i);
      heir = Object.create(lists[i][0]);
      Atomics.store(step, 32, i + 1);
    }
    console.log(reader.join(), heir.p);
  `;
  expect(await compileAndRun(text)).toEqual({ stdout: "0 2\n", stderr: "", exitCode: 0 });
}, 120_000);

// With a store under a name out of a table, such a key is looked for in Object.prototype, which only a context can change.
test("a function is used as a key while another thread changes Object.prototype", async () => {
  const text = `
    import { runInNewContext } from "node:vm";
    const names = { a: "x", b: "y" };
    class Point { x = 0; y = 0; set(key, value) { this[names[key]] = value; } }
    new Point().set(process.argv[9] ?? "a", 1);
    const [read, change] = runInNewContext(\`
      const key = Object.assign(() => {}, { toString: () => "key" }), holder = { key: 1 };
      [() => holder[key], round => {
        for (let i = 0; i < 300; i++) Object.prototype["p" + round + i] = i;
        for (let i = 0; i < 300; i++) delete Object.prototype["p" + round + i];
      }]\`);
    const end = Date.now() + 500;
    const readers = [1, 2, 3].map(() => new Thread(() => {
      let wrong = 0;
      do wrong += read() !== 1; while (Date.now() < end);
      return wrong;
    }));
    for (let round = 0; Date.now() < end; round++) change(round);
    console.log(readers.map(reader => reader.join()).join());
  `;
  await expectCompiledRaceToPrint({ "main.mjs": text }, "0,0,0\n");
}, 120_000);

test("no next() is lost beside a step of an untracked async generator from before the first thread", async () => {
  const text = `
    const count = ${isDebug || isASAN ? 500 : 10_000};
    const arrived = new Int32Array(count), answers = new Int32Array(2), gates = [], generators = [];
    async function* later(gate) { await gate; yield 1; yield 2; }
    /** @param {AsyncGenerator<number>} generator */
    async function consume(generator) {
      const { value } = await generator.next();
      Atomics.add(answers, 0, +(value === 1));
    }
    for (let i = 0; i < count; i++) {
      generators.push(later(new Promise(resolve => void gates.push(resolve))));
      consume(new CustomEvent("", { detail: generators[i] }).detail);
    }
    async function inStep(act) {
      for (let i = 0; i < count; i++) {
        Atomics.add(arrived, i, 1);
        for (let spins = 0; spins < 20000 && Atomics.load(arrived, i) < 2; spins++);
        act(i);
        for (let jobs = 0; jobs < 4; jobs++) await null;
      }
    }
    const threads = [
      new Thread(inStep, i => gates[i]()),
      new Thread(inStep, i => {
        for (let delay = (i * 7) & 4095; delay--; ) Atomics.load(arrived, i);
        generators[i].next().then(({ value }) => Atomics.add(answers, 1, +(value === 2)));
      }),
    ];
    for (const thread of threads) thread.join();
    console.log(count - answers[0], count - answers[1]);
  `;
  expect(await compileAndRun(text)).toEqual({ stdout: "0 0\n", stderr: "", exitCode: 0 });
}, 120_000);

test("what one thread passes to return() of an async generator is no step of another's loop", async () => {
  const text = `
    async function* count() { for (let i = 0; i < 20; i++) yield i; }
    async function* delegate() { yield* count(); }
    const generators = Array.from({ length: ${isDebug || isASAN ? 200 : 2000} }, delegate);
    const arrived = new Int32Array(generators.length);
    function meet(i) {
      Atomics.add(arrived, i, 1);
      for (let spins = 0; spins < 20000 && Atomics.load(arrived, i) < 2; spins++);
      return generators[i];
    }
    async function loop() {
      let wrong = 0;
      for (let i = 0; i < generators.length; i++) {
        let next = 0;
        for await (const step of meet(i)) wrong += step * 2 !== next++ * 2;
      }
      return wrong;
    }
    async function end() {
      let wrong = 0;
      for (let i = 0; i < generators.length; i++) wrong += (await meet(i).return("text")).value !== "text";
      return wrong;
    }
    Promise.all([loop, end].map(it => new Thread(it).asyncJoin())).then(all => console.log(...all));
  `;
  expect(await compileAndRun(text)).toEqual({ stdout: "0 0\n", stderr: "", exitCode: 0 });
}, 120_000);

test("flat() and concat() of lists that change hold only what those have held", async () => {
  const text = `
    const row = [{ n: 1 }], rows = [row, { n: 1 }, row], state = { isDone: false };
    const changer = new Thread(() => {
      for (let i = 0; !state.isDone; i++) {
        if (row.push({ n: 1 }) > 20) row.length = 0;
        if (rows.push(row) > 5) rows.length = 3;
        rows[1] = i & 2 ? row : { n: 1 };
      }
    });
    function isWrong(list) {
      let sum = 0;
      for (const it of list) sum += it.n;
      return sum !== list.length;
    }
    let wrong = 0;
    for (const end = performance.now() + 300; performance.now() < end; )
      wrong += isWrong(rows.flat()) + isWrong([{ n: 1 }].concat(row, { n: 1 }));
    state.isDone = true;
    changer.join();
    console.log(wrong);
  `;
  expect(await compileAndRun(text)).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
}, 120_000);

test("Threads of a node:vm context that share a VM each have their own RegExp.$1", async () => {
  const text = `
    const OtherThread = require("node:vm").runInNewContext("Thread");
    function work(state, id, text) {
      for (let turn = id; turn < 8; turn += 2) {
        /t([0-9]+)/.test(text);
        for (let seen; (seen = Atomics.load(state, "turn")) !== turn; ) Atomics.wait(state, "turn", seen);
        Atomics.add(state, "turn", 1);
        Atomics.notify(state, "turn");
      }
      return "t" + RegExp.$1 !== text;
    }
    let wrong = 0;
    for (let round = 0; round < 40; round++) {
      const state = { turn: 0 };
      const threads = [0, 1].map(id => new (round >> id & 1 ? Thread : OtherThread)(work, state, id, "t" + round + id));
      for (const thread of threads) wrong += thread.join();
    }
    console.log(wrong);
  `;
  const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
  expect(await compileAndRun(text, [], [], env)).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
}, 120_000);
