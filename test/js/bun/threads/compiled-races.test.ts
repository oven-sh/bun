import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { generateRaces, kindNames } from "./race-generator.mjs";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function compileAndRun(text: string, args: string[] = [], flags: string[] = []) {
  using dir = tempDir("threads-compiled-races", { "races.js": text });
  const executable = join(String(dir), isWindows ? "races.exe" : "races");
  const source = join(String(dir), "races.js");
  expect(await run(bunExe(), "compile", ...flags, source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  return await run(executable, ...args);
}

test("random operations race", async () => {
  const seeds = Array.from({ length: 24 }, (_, index) => index + 1);
  const { stderr, exitCode } = await compileAndRun(generateRaces(kindNames, seeds), ["500"]);
  const lastRound = stderr.slice(stderr.lastIndexOf("seed "));
  expect(lastRound).toMatch(/^seed 24,.*(\n {4}.*)+\n$/);
  expect(exitCode).toBe(0);
}, 120_000);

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
