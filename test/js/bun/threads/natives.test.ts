import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir, tls } from "harness";
import { join } from "node:path";
import { dependsOnLoad } from "../../../../scripts/ci-retries";
import { names } from "./natives-fixture.js";

const fixture = join(import.meta.dir, "natives-fixture.js");
const passed = { stdout: "done\n", stderr: "", exitCode: 0 };

async function run(cmd: string[], files: Record<string, string> = {}, env = {}) {
  using dir = tempDir("threads-natives", files);
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, STEPS: isDebug ? "10" : "100", MAX_GROWTH_MB: isDebug || isASAN ? "200" : "100", ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run([bunExe(), "--useJSThreads", fixture, name])).toEqual(passed);
  });

  test.concurrent.each(["response", "Promise.resolve(response)", "new Promise(done => setImmediate(done, response))"])(
    "a server says why it does not send what error() returns: %s of another thread",
    async result => {
      const script = `
        const response = new Thread(() => new Response(new ReadableStream())).join();
        using server = Bun.serve({ port: 0, development: false, fetch() { throw "first"; }, error: () => ${result} });
        console.log((await fetch(server.url)).status);`;
      const { stdout, stderr } = await run([bunExe(), "--useJSThreads", "-e", script]);
      expect(stderr).toMatch(/This Response belongs to another thread[^]*error: first/);
      expect(stdout).toBe("500\n");
    },
  );

  test.concurrent("Threads that follow a signal briefly do not pile up beside those that still follow it", async () => {
    const script = `
      import { heapStats } from "bun:jsc";
      const { signal } = new AbortController();
      const follow = () => void (signal.onabort = () => {});
      function followBriefly(others) {
        follow();
        if (others) new Thread(followBriefly, others - 1).join();
        signal.onabort = null;
      }
      for (let i = 0; i < 100; i++) await new Thread(follow).asyncJoin();
      for (let i = 0; i < 250; i++) await new Thread(followBriefly, 7).asyncJoin();
      Bun.gc(true);
      console.log(heapStats().objectTypeCounts.AbortSignal);`;
    const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    const result = await run([bunExe(), "--useJSThreads", "-e", script], {}, env);
    expect(result).toEqual({ ...passed, stdout: expect.stringMatching(/^\d+\n$/) });
    expect(Number(result.stdout)).toBeLessThan(260);
  });

  // Only LeakSanitizer can tell.
  test.concurrent.skipIf(!isASAN || !isLinux).each([
    ["computes", "for (;;);"],
    ["blocks", "Atomics.wait(state, 1, 1);"],
    ["has returned", ""],
  ])("terminating a Worker frees the node:http response of a Thread whose handler %s", async (_, rest) => {
    const files = {
      "worker.mjs": `
        import { createServer } from "node:http";
        import { workerData as state } from "node:worker_threads";
        new Thread(() => {
          const server = createServer(() => { Atomics.store(state, 1, 1); ${rest} });
          server.listen(0, "127.0.0.1", () => Atomics.store(state, 0, server.address().port));
        });`,
      "main.mjs": `
        import { Worker } from "node:worker_threads";
        const state = new Int32Array(new SharedArrayBuffer(8));
        const worker = new Worker("./worker.mjs", { workerData: state });
        async function until(index) {
          for (; !Atomics.load(state, index); await Bun.sleep(1))
            if (performance.now() > 60_000) throw new Error("state " + index + " was not set");
        }
        await until(0);
        const response = fetch("http://127.0.0.1:" + state[0]);
        await Promise.race([until(1), response]);
        await worker.terminate();
        console.log(await response.catch(() => "done"));`,
    };
    const env = {
      BUN_DESTRUCT_VM_ON_EXIT: "1",
      ASAN_OPTIONS: `${bunEnv.ASAN_OPTIONS}:detect_leaks=1`,
      LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dir, "../../../leaksan.supp")}`,
    };
    expect(await run([bunExe(), "--useJSThreads", "main.mjs"], files, env)).toEqual(passed);
  });

  test.concurrent("a collection in the getter of BlockList's rules does not wait for a thread in check()", async () => {
    const script = `
      const list = new (require("node:net").BlockList)();
      for (let i = 0; i < 1000; i++) list.addAddress("10.0." + (i >> 8) + "." + (i & 255));
      const state = { checks: 0, isDone: false };
      const thread = new Thread(() => {
        while (!Atomics.load(state, "isDone")) list.check("11.0.0.1"), Atomics.add(state, "checks", 1);
      });
      while (!Atomics.load(state, "checks"));
      let count = 0, longest = 0;
      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        count += list.rules.length;
        longest = Math.max(longest, performance.now() - start);
      }
      Atomics.store(state, "isDone", true);
      thread.join();
      console.log(count, longest);`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--useJSThreads", "-e", script],
      env: { ...bunEnv, BUN_JSC_slowPathAllocsBetweenGCs: "50" },
    });
    const [count, longest] = (await proc.stdout.text()).split(" ").map(Number);
    expect(count).toBe(100000);
    // A wait for the collector gives up after three seconds.
    expect(longest, dependsOnLoad).toBeLessThan(2900);
    expect(await proc.exited).toBe(0);
  });

  test.concurrent("the timeout of an ended thread does not fire in the next isolated file", async () => {
    const file = `
      import { test } from "bun:test";
      import { readFileSync, writeFileSync } from "node:fs";
      test("a", async () => {
        writeFileSync("current", import.meta.file);
        // That of the previous file would be ahead of this one.
        await new Thread(() => new Promise(resolve => (AbortSignal.timeout(300).onabort = resolve))).asyncJoin();
        const check = () => readFileSync("current", "utf8") === import.meta.file || console.error("stale timeout");
        new Thread(() => void (AbortSignal.timeout(250).onabort = check)).join();
      }, 20_000);`;
    const files = { "a.test.js": file, "b.test.js": file };
    const { stderr, exitCode } = await run([bunExe(), "test", "--useJSThreads", "--isolate"], files);
    expect(stderr.match(/stale timeout|\d+ (pass|fail)/g)).toEqual(["2 pass", "0 fail"]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("import.meta.env of a test is first read by two threads", async () => {
    const file = `
      import { expect, test } from "bun:test";
      test("a", () => {
        const meta = import.meta, gate = { arrived: 0 };
        function read() {
          for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 2;);
          return meta.env;
        }
        expect(new Set([new Thread(read), new Thread(read)].map(thread => thread.join())).size).toBe(1);
      });`;
    const files = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${i}.test.js`, file]));
    const { stderr, exitCode } = await run([bunExe(), "test", "--useJSThreads", "--isolate"], files);
    expect(stderr.match(/\d+ (pass|fail)/g)).toEqual(["5 pass", "0 fail"]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("a thread replaces Module.runMain in a preload", async () => {
    const result = await run([bunExe(), "--useJSThreads", "--preload", "./preload.cjs", "main.cjs"], {
      "preload.cjs": `new Thread(() => void (require("module").runMain = () => console.log("done"))).join();`,
      "main.cjs": `console.log("not replaced");`,
    });
    expect(result).toEqual(passed);
  });

  describe.each(["main.cjs", "main.mjs"])("a thread calls the original Module.runMain for %s", main => {
    const runOnThread = (script: string) =>
      run([bunExe(), "--useJSThreads", "--preload", "./preload.cjs", main], {
        "preload.cjs": `
          const Module = require("module"), { runMain } = Module;
          Module.runMain = path => new Thread(runMain, path).asyncJoin();`,
        [main]: script,
      });

    test.concurrent("which runs", async () => {
      expect(await runOnThread(`console.log(Thread.current.id ? "done" : "on the main thread");`)).toEqual(passed);
    });

    test.concurrent("which fails", async () => {
      const { stderr, exitCode } = await runOnThread(`
        process.on("unhandledRejection", () => {});
        throw new Error("of the entry point");`);
      expect(stderr.match(/^error: .*/gm)).toEqual(["error: of the entry point"]);
      expect(exitCode).toBe(1);
    });

    test.concurrent("which has a listener for its failure", async () => {
      const script = `process.on("uncaughtException", error => console.log(error.message)); throw new Error("done");`;
      expect(await runOnThread(script)).toEqual(passed);
    });
  });

  test.concurrent("a spy that a thread makes in a preload lasts for all files", async () => {
    const file = `test("a", () => expect(spied.f()).toBe("spy"));`;
    const { stderr, exitCode } = await run([bunExe(), "test", "--useJSThreads", "--preload", "./preload.js"], {
      "preload.js": `
        import { spyOn } from "bun:test";
        globalThis.spied = { f: () => "real" };
        new Thread(() => void spyOn(spied, "f").mockReturnValue("spy")).join();`,
      "a.test.js": file,
      "b.test.js": file,
    });
    expect(stderr.match(/\d+ (pass|fail)/g)).toEqual(["2 pass", "0 fail"]);
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    `Reflect.set(extensions, ".foo", a)`,
    `Reflect.set(new Proxy(extensions, {}), ".foo", a)`,
    `Object.defineProperty(extensions, ".foo", { value: a, writable: true, configurable: true })`,
    `Reflect.deleteProperty(extensions, ".foo")`,
  ])("require() uses the loader that is left in require.extensions after a race with %s", async change => {
    const script = `
      const { extensions } = require, path = __dirname + "/file.foo";
      const [a, b] = [0, 1].map(() => function loader(module) { module.exports = { loader }; });
      const stores = [() => ${change}, () => Object.assign(extensions, { ".foo": b })];
      let wrong = 0;
      for (let round = 0; round < 2 * process.env.STEPS; round++) {
        const gate = { arrived: 0, done: 0 };
        function repeat(store) {
          for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 2;);
          for (let i = 0; i < 5 && !Atomics.load(gate, "done"); i++) store();
          Atomics.store(gate, "done", 1);
        }
        for (const thread of stores.map(store => new Thread(repeat, store))) thread.join();
        if (extensions[".foo"] !== require(path).loader) wrong++;
        delete require.cache[require.resolve(path)];
      }
      console.log(wrong);`;
    const result = await run([bunExe(), "--useJSThreads", "main.cjs"], { "main.cjs": script, "file.foo": "" });
    expect(result).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("process.exitCode is read during its first store", async () => {
    const script = `
      const { get, set } = Object.getOwnPropertyDescriptor(process, "exitCode"), gate = { reads: 0 };
      const reader = new Thread(process => {
        for (let code; ; Atomics.store(gate, "reads", 1)) if ((code = get.call(process)) !== undefined) return code;
      }, process);
      while (!Atomics.load(gate, "reads"));
      set.call(process, 5);
      console.log(reader.join());`;
    for (let i = 0; i < (isDebug || isASAN ? 1 : 10); i++)
      expect(await run([bunExe(), "--useJSThreads", "-e", script])).toEqual({ stdout: "5\n", stderr: "", exitCode: 5 });
  });

  test.concurrent("fetch() goes by NODE_TLS_REJECT_UNAUTHORIZED after a race", async () => {
    // On Windows process.env is a proxy, whose traps do not see what the setter stores on it.
    const assign = isWindows ? "env[name] = value" : "set.call(env, value)";
    const script = `
      const { env } = process, name = "NODE_TLS_REJECT_UNAUTHORIZED", set = env.__lookupSetter__(name);
      using server = Bun.serve({ port: 0, tls: ${JSON.stringify(tls)}, fetch: () => new Response() });
      let wrong = 0;
      for (let round = 0; round < 2 * env.STEPS; round++) {
        const gate = { arrived: 0, done: 0 };
        function store(value) {
          for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 2;);
          for (let i = 0; i < 30 && !Atomics.load(gate, "done"); i++) ${assign};
          Atomics.store(gate, "done", 1);
        }
        for (const thread of [new Thread(store, "0"), new Thread(store, "1")]) thread.join();
        const outcome = await fetch(server.url, { keepalive: false }).then(it => it.status, error => error.code);
        if (outcome !== (env[name] === "0" ? 200 : "DEPTH_ZERO_SELF_SIGNED_CERT")) wrong++;
      }
      console.log(wrong);`;
    const result = await run([bunExe(), "--useJSThreads", "main.js"], { "main.js": script });
    expect(result).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("expect() and done() on a thread", async () => {
    const { stderr, exitCode } = await run([bunExe(), "test", "--useJSThreads"], {
      "a.test.js": `
        import { expect, test } from "bun:test";
        expect.addEqualityTesters([(a, b) => (a?.id && b?.id ? a.id === b.id : undefined)]);
        expect.extend({ toBeEven: it => ({ pass: it % 2 === 0 }) });
        const matcher = expect.objectContaining({ a: expect.any(Number) });
        function check() {
          expect({ id: 1, a: 1 }).toEqual({ id: 1, a: 2 });
          expect({ a: 1, b: 2 }).toEqual(matcher);
          expect(2).toBeEven();
        }
        test("matchers", () => (new Thread(check).join(), check()));
        test("failed matcher", () => new Thread(() => expect(1).toBe(2)).asyncJoin());
        test("done", done => void new Thread(done));
        test("done with an error", done => void new Thread(done, new Error("from a thread")));
      `,
    });
    expect(stderr.match(/^\((pass|fail)\) [a-z ]*[a-z]/gm)).toEqual([
      "(pass) matchers",
      "(fail) failed matcher",
      "(pass) done",
      "(fail) done with an error",
    ]);
    expect(stderr).toContain("error: from a thread");
    expect(exitCode).toBe(1);
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-natives-compiled", {});
    executable = join(String(dir), isWindows ? "natives.exe" : "natives");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run([executable, name])).toEqual(passed);
  });
});

test.concurrent(
  "the children of a compiled module are stored during their first read",
  async () => {
    const children = Array.from({ length: 20 }, (_, i) => `child${i}.cjs`);
    const parents = Array.from({ length: 60 }, (_, i) => `parent${i}.cjs`);
    const requireAll = (files: string[]) => files.map(file => `require("./${file}")`).join();
    using dir = tempDir("threads-natives-first-reads", {
      ...Object.fromEntries(children.map(file => [file, `module.exports = module;`])),
      ...Object.fromEntries(parents.map(file => [file, `${requireAll(children)}; module.exports = module;`])),
      "main.cjs": `
        const parents = [${requireAll(parents)}], values = parents.map(() => []), gate = { arrived: 0 };
        const visit = use => parents.map((parent, i) => {
          Atomics.add(gate, "arrived", 1);
          for (let spins = 0; spins < 100_000 && Atomics.load(gate, "arrived") < 2 * i + 2; spins++);
          return use(parent, i);
        });
        function store(parent, i) {
          for (let delay = i * 4; delay > 0; delay--) Atomics.load(gate, "arrived");
          parent.children = values[i];
        }
        for (const thread of [new Thread(visit, parent => parent.children), new Thread(visit, store)]) thread.join();
        console.log(parents.filter((parent, i) => parent.children === values[i] && !values[i].length).length);`,
    });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    const main = join(String(dir), "main.cjs");
    expect(await run([bunExe(), "compile", main, "--outfile", executable])).toMatchObject({ exitCode: 0 });
    for (let i = 0; i < 10; i++)
      expect(await run([executable])).toEqual({ stdout: `${parents.length}\n`, stderr: "", exitCode: 0 });
  },
  120_000,
);
