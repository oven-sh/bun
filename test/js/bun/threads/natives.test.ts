import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir, tls } from "harness";
import { join } from "node:path";
import { names } from "./natives-fixture.js";

const fixture = join(import.meta.dir, "natives-fixture.js");
const passed = { stdout: "done\n", stderr: "", exitCode: 0 };

async function run(cmd: string[], files: Record<string, string> = {}) {
  using dir = tempDir("threads-natives", files);
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, STEPS: isDebug ? "10" : "100", MAX_GROWTH_MB: isDebug || isASAN ? "200" : "100" },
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

  test.concurrent("fetch() goes by the NODE_TLS_REJECT_UNAUTHORIZED that two threads have left", async () => {
    const script = `
      const { env } = process, name = "NODE_TLS_REJECT_UNAUTHORIZED", set = env.__lookupSetter__(name);
      using server = Bun.serve({ port: 0, tls: ${JSON.stringify(tls)}, fetch: () => new Response() });
      let wrong = 0;
      for (let round = 0; round < 2 * env.STEPS; round++) {
        const gate = { arrived: 0, done: 0 };
        function store(value) {
          for (Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") < 2;);
          for (let i = 0; i < 30 && !Atomics.load(gate, "done"); i++) set.call(env, value);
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
