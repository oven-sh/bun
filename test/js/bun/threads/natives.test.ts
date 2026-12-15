import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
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
