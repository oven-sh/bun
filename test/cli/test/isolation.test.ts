import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { bunEnv, bunExe, Heap, isASAN, isDebug, isMacOS, isWindows, normalizeBunSnapshot, tempDir, tls } from "harness";
import fs from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { parseStringPromise } from "xml2js";
import { mysqlHandshakeV10, mysqlOkPacket, pgAuthenticationOk, pgReadyForQuery } from "../../js/sql/wire-frames";

// Every case spawns at least one full `bun test --isolate` child; the heavy
// ones (8-file leak fixtures, 500-2000-export module_info modules) exceed the
// 5s default on debug/ASAN runners.
const isolationTimeout = isASAN ? 120_000 : 30_000;
setDefaultTimeout(isolationTimeout);

// Two test files where the first leaks state and the second observes it.
// Under --isolate the second file must see a clean world.
const fixtures = {
  "a-leaker.test.ts": `
    import { test, expect } from "bun:test";

    test("leak global + server + interval", async () => {
      (globalThis as any).leakedFromA = "boom";

      const server = Bun.serve({ port: 0, fetch: () => new Response("hi") });
      (globalThis as any).leakedPort = server.port;

      setInterval(() => {
        (globalThis as any).intervalRan = ((globalThis as any).intervalRan ?? 0) + 1;
      }, 5).unref();

      expect(server.port).toBeGreaterThan(0);
    });
  `,
  "b-observer.test.ts": `
    import { test, expect } from "bun:test";

    test("globalThis is clean", () => {
      expect((globalThis as any).leakedFromA).toBeUndefined();
      expect((globalThis as any).leakedPort).toBeUndefined();
      expect((globalThis as any).intervalRan).toBeUndefined();
    });
  `,
};

const isolateFlags = ["--isolate", "--isolate=modules"];
const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

async function runTests(
  dir: string,
  extraArgs: string[],
  files = ["./a-leaker.test.ts", "./b-observer.test.ts"],
  env: Record<string, string | undefined> = bunEnv,
) {
  await using proc = Bun.spawn({
    // Some wait for a server in this process, which the other tests keep busy.
    cmd: [bunExe(), "test", "--timeout=30000", ...extraArgs, ...files],
    env,
    cwd: dir,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("bun test --isolate", () => {
  test("without --isolate, leaked global is visible to next file", async () => {
    using dir = tempDir("isolate-off", fixtures);
    const { stderr, exitCode } = await runTests(String(dir), []);
    expect(stderr).toContain("(fail) globalThis is clean");
    expect(exitCode).not.toBe(0);
  });

  test("with --isolate, each file gets a fresh global", async () => {
    using dir = tempDir("isolate-on", fixtures);
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate"]);
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  describe.each([
    {
      label: "serial non-last file",
      mode: "--isolate",
      owner: "a-owner.test.ts",
      observer: "b-observer.test.ts",
      scale: "0",
    },
    {
      label: "serial module isolation",
      mode: "--isolate=modules",
      owner: "a-owner.test.ts",
      observer: "b-observer.test.ts",
      scale: "0",
    },
    {
      label: "parallel module isolation",
      mode: "--parallel=2 --isolate=modules",
      owner: "a-owner.test.ts",
      observer: "b-observer.test.ts",
      scale: "0",
    },
    {
      label: "parallel file",
      mode: "--parallel=2",
      owner: "a-owner.test.ts",
      observer: "b-observer.test.ts",
      scale: "0",
    },
    {
      label: "last file on a worker",
      mode: "--parallel=2",
      owner: "z-owner.test.ts",
      observer: "a-observer.test.ts",
      scale: "60000",
    },
  ])("file teardown errors: $label", ({ label, mode, owner, observer, scale }) => {
    test.each(["throw", "handled"] as const)("%s during cleanup follows the file's isolation mode", async outcome => {
      // Disposed module graphs close resources without calling their script again.
      const callbacksRun = !mode.includes("--isolate=modules");
      using dir = tempDir("isolate-teardown-error", {
        [owner]: `
          import { test } from "bun:test";
          import { appendFileSync } from "node:fs";
          import { Socket } from "node:net";
          const record = message => appendFileSync("events.txt", message + "\\n");
          const worker = process.env.BUN_TEST_WORKER_ID ?? "serial";
          test("owner passes", async () => {
            record("start owner " + worker);
            const { promise: accepted, resolve } = Promise.withResolvers();
            const listener = Bun.listen({
              hostname: "127.0.0.1", port: 0,
              socket: {
                open() { resolve(); },
                data() {},
                close() {
                  record("close owner " + worker);
                  const reason = new Error("file teardown sentinel");
                  ${
                    outcome === "throw"
                      ? "throw reason;"
                      : `
                        const socket = new Socket();
                        socket.on("error", error => record("handled socket " + (error === reason)));
                        socket.destroy(reason);
                        Promise.reject(reason).catch(error => record("caught rejection " + (error === reason)));
                      `
                  }
                },
              },
            });
            await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {} } });
            await accepted;
          });
        `,
        [observer]: `
          import { test } from "bun:test";
          import { appendFileSync } from "node:fs";
          test("observer passes", () => {
            appendFileSync("events.txt", "start observer " + (process.env.BUN_TEST_WORKER_ID ?? "serial") + "\\n");
          });
        `,
      });
      const { stdout, stderr, exitCode } = await runTests(
        String(dir),
        [...mode.split(" "), "--reporter=junit", "--reporter-outfile=out.xml"],
        [`./${owner}`, `./${observer}`],
        { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: scale },
      );
      const events = fs
        .readFileSync(join(String(dir), "events.txt"), "utf8")
        .trim()
        .split("\n");
      expect(events.filter(event => event.startsWith("close owner "))).toHaveLength(callbacksRun ? 1 : 0);
      expect(stderr).toContain("2 pass");
      expect(stderr).toContain("0 fail");
      if (mode.startsWith("--parallel")) {
        expect(stdout).toContain("PARALLEL");
        expect(events.find(event => event.startsWith("start owner "))).toMatch(/^start owner \d+$/);
      }
      if (label === "last file on a worker") {
        const starts = events.filter(event => event.startsWith("start ")).map(event => event.split(" "));
        expect(starts.map(([, name]) => name)).toEqual(["observer", "owner"]);
        expect(starts[0][2]).toBe(starts[1][2]);
      }
      const report = await parseStringPromise(fs.readFileSync(join(String(dir), "out.xml"), "utf8"), {
        strict: true,
      });
      const ownerSuite = report.testsuites.testsuite.find(suite => suite.$.file === owner);
      const observerSuite = report.testsuites.testsuite.find(suite => suite.$.file === observer);
      const failures = ownerSuite.testcase.filter(testcase => testcase.failure);
      expect(observerSuite.$.failures).toBe("0");
      expect(ownerSuite.testcase.find(testcase => testcase.$.name === "owner passes").failure).toBeUndefined();
      if (outcome === "throw" && callbacksRun) {
        expect(exitCode).toBe(1);
        expect(stderr).toContain("1 error");
        expect(ownerSuite.$.failures).toBe("1");
        expect(failures).toHaveLength(1);
        expect(failures[0].$).toMatchObject({ name: "(unhandled error)", file: owner, assertions: "0" });
        expect(failures[0].failure[0].$).toEqual({ type: "Error", message: "file teardown sentinel" });
        expect(failures[0].failure[0]._).toContain(owner);
      } else {
        expect(exitCode).toBe(0);
        expect(stderr).not.toContain("Unhandled error");
        expect(ownerSuite.$.failures).toBe("0");
        expect(failures).toEqual([]);
        expect(events.filter(event => event === "handled socket true")).toHaveLength(callbacksRun ? 1 : 0);
        expect(events.filter(event => event === "caught rejection true")).toHaveLength(callbacksRun ? 1 : 0);
      }
    });
  });

  test.each(["--isolate", "--isolate=modules", "--parallel=2", "--parallel=2 --isolate=modules"])(
    "%s retains ownership after a failed file load",
    async mode => {
      const callbacksRun = !mode.includes("--isolate=modules");
      using dir = tempDir("isolate-failed-load-teardown", {
        "preload.ts": `
        import { beforeAll, afterAll } from "bun:test";
        import { appendFileSync } from "node:fs";
        beforeAll(() => {
          if (globalThis.isOwner) {
            appendFileSync("events.txt", "beforeAll owner\\n");
          }
        });
        afterAll(() => appendFileSync("events.txt", "afterAll " + (globalThis.isOwner ? "owner" : "observer") + "\\n"));
      `,
        "a-owner.test.ts": `
        import { test } from "bun:test";
        import { appendFileSync } from "node:fs";
        const record = message => appendFileSync("events.txt", message + "\\n");
        globalThis.isOwner = true;
        test("must not run", () => record("unexpected test"));
        const { promise: accepted, resolve } = Promise.withResolvers();
        const listener = Bun.listen({
          hostname: "127.0.0.1", port: 0,
          socket: {
            open() { resolve(); },
            data() {},
            close() {
              record("close owner");
              throw new Error("failed-load teardown sentinel");
            },
          },
        });
        await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {} } });
        await accepted;
        throw new Error("module load sentinel");
      `,
        "b-observer.test.ts": `
        import { test } from "bun:test";
        import { appendFileSync } from "node:fs";
        globalThis.isOwner = false;
        test("observer passes", () => appendFileSync("events.txt", "observer\\n"));
      `,
      });
      const { stdout, stderr, exitCode } = await runTests(
        String(dir),
        [...mode.split(" "), "--preload=./preload.ts", "--reporter=junit", "--reporter-outfile=out.xml"],
        ["./a-owner.test.ts", "./b-observer.test.ts"],
        { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
      );
      expect(exitCode).toBe(1);
      if (mode.startsWith("--parallel")) expect(stdout).toContain("PARALLEL");
      expect(stderr).toContain("module load sentinel");
      if (callbacksRun) expect(stderr).toContain("failed-load teardown sentinel");
      else expect(stderr).not.toContain("failed-load teardown sentinel");
      const events = fs
        .readFileSync(join(String(dir), "events.txt"), "utf8")
        .trim()
        .split("\n");
      expect(events.filter(event => event === "beforeAll owner")).toHaveLength(1);
      expect(events.filter(event => event === "close owner")).toHaveLength(callbacksRun ? 1 : 0);
      if (callbacksRun) expect(events.indexOf("beforeAll owner")).toBeLessThan(events.indexOf("close owner"));
      expect(events.filter(event => event === "observer")).toHaveLength(1);
      expect(events.filter(event => event === "afterAll observer")).toHaveLength(1);
      expect(events.filter(event => event === "afterAll owner")).toHaveLength(1);
      expect(events).not.toContain("unexpected test");
      const report = await parseStringPromise(fs.readFileSync(join(String(dir), "out.xml"), "utf8"), {
        strict: true,
      });
      const ownerSuite = report.testsuites.testsuite.find(suite => suite.$.file === "a-owner.test.ts");
      const observerSuite = report.testsuites.testsuite.find(suite => suite.$.file === "b-observer.test.ts");
      expect(observerSuite.$.failures).toBe("0");
      const failures = ownerSuite.testcase.filter(testcase => testcase.failure);
      expect(ownerSuite.$.failures).toBe(callbacksRun ? "2" : "1");
      expect(failures).toHaveLength(callbacksRun ? 2 : 1);
      expect(failures.map(testcase => testcase.failure[0].$.message).sort()).toEqual(
        callbacksRun ? ["failed-load teardown sentinel", "module load sentinel"] : ["module load sentinel"],
      );
      for (const failure of failures) {
        expect(failure.$).toMatchObject({ name: "(unhandled error)", file: "a-owner.test.ts" });
      }
    },
  );

  // Windows counts a parallel worker's IPC pipe as work, so only serial runs
  // can abandon this timeout-free hook when the event loop becomes empty.
  const abandonedHookCases: [string, boolean][] = [
    ["--isolate", false],
    ["--isolate=modules", false],
    ["--parallel=2", false],
    ["--parallel=2 --isolate=modules", false],
    ["--isolate", true],
  ];
  test.each(abandonedHookCases.filter(([mode]) => !isWindows || !mode.startsWith("--parallel")))(
    "%s does not resume an abandoned hook during teardown (settle during environment: %p)",
    async (mode, settleDuringEnvironment) => {
      using dir = tempDir("isolate-abandoned-hook", {
        "node_modules/happy-dom/package.json": JSON.stringify({ name: "happy-dom", main: "index.js" }),
        "node_modules/happy-dom/index.js": `
          exports.Window = class Window {
            document = {};
            happyDOM = { async abort() {} };
            close() {}
          };
        `,
        "a-owner.test.ts": `
          import { afterAll, afterEach, test } from "bun:test";
          import { appendFileSync } from "node:fs";
          const record = message => appendFileSync("events.txt", message + "\\n");
          const pendingHook = Promise.withResolvers();
          const hookSettled = pendingHook.promise.then(() => record("hook settled"));
          // Resources appear only after the empty event loop has abandoned the hook.
          happyDOM.abort = async () => {
            record("environment teardown");
            const accepted = Promise.withResolvers();
            const listener = Bun.listen({
              hostname: "127.0.0.1", port: 0,
              socket: {
                open() { accepted.resolve(); },
                data() {},
                close() {
                  record("close owner");
                  if (!${settleDuringEnvironment}) pendingHook.resolve();
                },
              },
            });
            await Bun.connect({
              hostname: "127.0.0.1", port: listener.port, socket: { data() {} },
            });
            await accepted.promise;
            if (${settleDuringEnvironment}) {
              pendingHook.resolve();
              await hookSettled;
              await new Promise(resolve => setImmediate(resolve));
            }
          };
          afterEach(() => pendingHook.promise, 0);
          afterAll(() => record("unexpected afterAll"));
          test("first", () => record("first owner"));
          test("must not resume", () => record("unexpected test"));
        `,
        "b-observer.test.ts": `
          import { test } from "bun:test";
          import { appendFileSync } from "node:fs";
          test("observer passes", () => appendFileSync("events.txt", "observer\\n"));
        `,
      });
      const { stderr, exitCode } = await runTests(
        String(dir),
        [...mode.split(" "), "--environment=happy-dom"],
        ["./a-owner.test.ts", "./b-observer.test.ts"],
        { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
      );
      expect(exitCode).toBe(1);
      expect(stderr).toContain("A test or hook with no timeout never settled");
      const events = fs
        .readFileSync(join(String(dir), "events.txt"), "utf8")
        .trim()
        .split("\n");
      expect(events.filter(event => event === "first owner")).toHaveLength(1);
      expect(events.filter(event => event === "environment teardown")).toHaveLength(1);
      expect(events.filter(event => event === "close owner")).toHaveLength(1);
      expect(events.indexOf("environment teardown")).toBeLessThan(events.indexOf("close owner"));
      if (settleDuringEnvironment) {
        expect(events.filter(event => event === "hook settled")).toHaveLength(1);
        expect(events.indexOf("hook settled")).toBeLessThan(events.indexOf("close owner"));
      }
      expect(events.filter(event => event === "observer")).toHaveLength(1);
      expect(events).not.toContain("unexpected test");
      expect(events).not.toContain("unexpected afterAll");
    },
  );

  test.each(isolateFlags)("with %s, a file's process.chdir() is undone before the next file", async isolate => {
    const cwdFixtures = {
      "a-chdir.test.ts": `
        import { test, expect } from "bun:test";
        import { tmpdir } from "node:os";
        test("chdir away", () => {
          process.chdir(tmpdir());
          expect(process.cwd()).not.toBe(import.meta.dir);
        });
      `,
      "b-cwd.test.ts": `
        import { test, expect } from "bun:test";
        import { realpathSync } from "node:fs";
        test("cwd is the fixture dir", () => {
          expect(realpathSync(process.cwd())).toBe(realpathSync(import.meta.dir));
        });
      `,
    };
    const files = ["./a-chdir.test.ts", "./b-cwd.test.ts"];

    using isolated = tempDir("isolate-cwd", cwdFixtures);
    const serial = await runTests(String(isolated), [isolate], files);
    expect(normalizeBunSnapshot(serial.stderr, isolated)).toContain("2 pass");
    expect(serial.exitCode).toBe(0);

    // One worker takes both files (scale-up gated), so the same restore runs
    // between files inside a --parallel worker.
    using parallel = tempDir("isolate-cwd-parallel", cwdFixtures);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", ...files],
      env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "60000" },
      cwd: String(parallel),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stderr, parallel)).toContain("2 pass");
    expect(exitCode).toBe(0);
  });

  test("with --isolate, require.extensions is new for every file", async () => {
    const file = `
      import { test, expect } from "bun:test";
      test("finds the defaults", () => {
        expect([require("./data.json"), require("./data.custom")]).toEqual([{ from: "file" }, { from: "file" }]);
        expect(() => require("./data2")).toThrow("Cannot find module");
        require.extensions[".json"] = require.extensions[".custom"] = module => (module.exports = { from: "handler" });
        expect(require("./data2")).toEqual({ from: "handler" });
      });
    `;
    using dir = tempDir("isolate-require-extensions", {
      "a.test.ts": file,
      "b.test.ts": file,
      "data.json": `{ "from": "file" }`,
      "data.custom": `module.exports = { from: "file" };`,
      "data2.custom": ``,
    });
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate"], ["./a.test.ts", "./b.test.ts"]);
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  test("with --isolate, a file's tls.DEFAULT_CIPHERS and default CA list are undone before the next file", async () => {
    using dir = tempDir("isolate-tls-defaults", {
      "ca.pem": tls.cert,
      "a-defaults.test.ts": `
        import { test } from "bun:test";
        import tls from "node:tls";
        test("replace the TLS defaults", () => {
          tls.DEFAULT_CIPHERS = "ECDHE-RSA-AES256-GCM-SHA384";
          tls.setDefaultCACertificates([]);
        });
      `,
      "b-fetch.test.ts": `
        import { test, expect } from "bun:test";
        import { once } from "node:events";
        import tls from "node:tls";
        test("fetch uses the stock defaults", async () => {
          // The server prefers a cipher the previous file's list leaves out, and only NODE_EXTRA_CA_CERTS trusts it.
          const ciphers = "ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384";
          const server = tls.createServer({ ...JSON.parse(process.env.SERVER_CERT), maxVersion: "TLSv1.2", ciphers }, socket => {
            const { name } = socket.getCipher();
            socket.end("HTTP/1.1 200 OK\\r\\nContent-Length: " + name.length + "\\r\\nConnection: close\\r\\n\\r\\n" + name);
          });
          await once(server.listen(0, "127.0.0.1"), "listening");
          try {
            const response = await fetch("https://127.0.0.1:" + server.address().port);
            expect(await response.text()).toBe("ECDHE-RSA-AES128-GCM-SHA256");
            expect(tls.DEFAULT_CIPHERS).toContain("ECDHE-RSA-AES128-GCM-SHA256");
          } finally {
            server.close();
          }
        });
      `,
    });
    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--isolate"],
      ["./a-defaults.test.ts", "./b-fetch.test.ts"],
      { ...bunEnv, SERVER_CERT: JSON.stringify(tls), NODE_EXTRA_CA_CERTS: join(String(dir), "ca.pem") },
    );
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(exitCode).toBe(0);
  });

  test.each([
    [["--isolate"], "ipv4first", "verbatim", [6, 4]],
    [["--isolate", "--dns-result-order=ipv4first"], "ipv6first", "ipv4first", [4, 6]],
    [["--parallel=2", "--dns-result-order=ipv4first"], "ipv6first", "ipv4first", [4, 6]],
  ])(
    "with %j, a file's dns.setDefaultResultOrder() is undone before the next file",
    async (flags, set, order, dialed) => {
      using dir = tempDir("isolate-dns-order", {
        "a-order.test.ts": `
        import { test } from "bun:test";
        import dns from "node:dns";
        test("replace the order", () => dns.setDefaultResultOrder("${set}"));
      `,
        "b-order.test.ts": `
        import { test, expect } from "bun:test";
        import { dnsCacheSeed } from "bun:internal-for-testing";
        import dns from "node:dns";
        test("node:dns and fetch() have the order of the command line", () => {
          expect([dns.getDefaultResultOrder(), dnsCacheSeed("order.test", ["::1", "127.0.0.1"])]).toEqual(${JSON.stringify([order, dialed])});
        });
      `,
      });
      const { stderr, exitCode } = await runTests(String(dir), flags, ["./a-order.test.ts", "./b-order.test.ts"], {
        ...bunEnv,
        BUN_TEST_PARALLEL_SCALE_MS: "60000",
      });
      expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
      expect(exitCode).toBe(0);
    },
  );

  // TZ, NODE_TLS_REJECT_UNAUTHORIZED, BUN_CONFIG_VERBOSE_FETCH and the proxy
  // keys have process.env setters with a native side effect outside the global
  // (the WTF time zone override, per-VM caches, the env map the next
  // process.env is seeded from). The next file reads the original values, so
  // the side effects must be rolled back with the global.
  test.each(isolateFlags)(
    "with %s, a file's process.env writes with native side effects are undone before the next file",
    async isolate => {
      const envFixtures = {
        "a-env.test.ts": `
        import { test, expect } from "bun:test";
        process.env.TZ = "America/New_York";
        process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
        process.env.BUN_CONFIG_VERBOSE_FETCH = "curl";
        process.env.HTTP_PROXY = "http://127.0.0.1:9/";
        test("the writes apply to this file", () => {
          expect(new Date(0).getTimezoneOffset()).toBe(300);
          expect(process.env.HTTP_PROXY).toBe("http://127.0.0.1:9/");
        });
      `,
        "b-env.test.ts": `
        import { test, expect } from "bun:test";
        const tls = ${JSON.stringify(tls)};
        test("Date is back on the runner's TZ", () => {
          expect(process.env.TZ).toBe("Etc/UTC");
          expect(new Date(0).getTimezoneOffset()).toBe(0);
        });
        test("fetch() verifies certificates again", async () => {
          expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).toBeUndefined();
          using server = Bun.serve({ port: 0, tls, fetch: () => new Response("ok") });
          // Self-signed and not in any CA store: only a lax fetch() can connect.
          await expect(fetch(\`https://localhost:\${server.port}/\`, { keepalive: false })).rejects.toMatchObject({
            code: "DEPTH_ZERO_SELF_SIGNED_CERT",
          });
        });
        test("fetch() no longer goes through the previous file's proxy", async () => {
          expect(process.env.HTTP_PROXY).toBeUndefined();
          using server = Bun.serve({ port: 0, fetch: () => new Response("direct") });
          expect(await fetch(\`http://127.0.0.1:\${server.port}/\`, { keepalive: false }).then(r => r.text())).toBe("direct");
        });
      `,
      };
      const files = ["./a-env.test.ts", "./b-env.test.ts"];
      // The second file expects the proxy key to be unset, so the runner must
      // start without one even on a machine that routes through a proxy.
      const env = {
        ...bunEnv,
        HTTP_PROXY: undefined,
        http_proxy: undefined,
        HTTPS_PROXY: undefined,
        https_proxy: undefined,
        NO_PROXY: undefined,
        no_proxy: undefined,
      };

      using isolated = tempDir("isolate-env", envFixtures);
      const serial = await runTests(String(isolated), [isolate], files, env);
      expect(normalizeBunSnapshot(serial.stderr, isolated)).toContain("4 pass");
      // Verbose fetch logging was left on by the first file: the second file's
      // fetch() must not print its curl transcript.
      expect(serial.stderr).not.toContain("curl --http1.1");
      expect(serial.exitCode).toBe(0);

      using parallel = tempDir("isolate-env-parallel", envFixtures);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--parallel=2", ...files],
        env: { ...env, BUN_TEST_PARALLEL_SCALE_MS: "60000" },
        cwd: String(parallel),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(normalizeBunSnapshot(stderr, parallel)).toContain("4 pass");
      expect(stderr).not.toContain("curl --http1.1");
      expect(exitCode).toBe(0);
    },
  );

  // The synthetic allocation limit is process-wide. A file that lowers it and
  // does not put it back (or dies before its restore runs) must not make every
  // later file in the same process fail to build strings.
  test("with --isolate, a file's lowered synthetic allocation limit is undone before the next file", async () => {
    const MiB = 1024 * 1024;
    const limitFixtures = {
      "a-limit.test.ts": `
        import { test, expect } from "bun:test";
        import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
        test("lower the limit and leave it lowered", async () => {
          setSyntheticAllocationLimitForTesting(${MiB});
          await expect(new Response(Buffer.alloc(${2 * MiB}, 97)).text()).rejects.toMatchObject({
            code: "ERR_STRING_TOO_LONG",
          });
        });
      `,
      "b-limit.test.ts": `
        import { test, expect } from "bun:test";
        test("strings over the previous file's limit can be built again", async () => {
          const text = await new Response(Buffer.alloc(${8 * MiB}, 97)).text();
          expect(text.length).toBe(${8 * MiB});
          expect(Buffer.alloc(${8 * MiB}, 97).toString().length).toBe(${8 * MiB});
        });
      `,
    };
    const files = ["./a-limit.test.ts", "./b-limit.test.ts"];
    // The second file builds 8 MiB strings, so the runner must start at the
    // default limit even on a machine that lowers it through the environment.
    const env = { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: undefined };

    using isolated = tempDir("isolate-alloc-limit", limitFixtures);
    const serial = await runTests(String(isolated), ["--isolate"], files, env);
    expect(normalizeBunSnapshot(serial.stderr, isolated)).toContain("2 pass");
    expect(serial.exitCode).toBe(0);

    using parallel = tempDir("isolate-alloc-limit-parallel", limitFixtures);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", ...files],
      env: { ...env, BUN_TEST_PARALLEL_SCALE_MS: "60000" },
      cwd: String(parallel),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stderr, parallel)).toContain("2 pass");
    expect(exitCode).toBe(0);
  });

  test("with --isolate, --preload re-runs in each file's fresh global", async () => {
    using dir = tempDir("isolate-preload", {
      "preload.ts": `
        import { expect, beforeEach, beforeAll, afterAll } from "bun:test";
        expect.extend({
          toBeCustom() { return { pass: true, message: () => "" }; },
        });
        beforeEach(() => { (globalThis as any).__preloadRan = true; });
        beforeAll(() => { (globalThis as any).__beforeAllRan = ((globalThis as any).__beforeAllRan ?? 0) + 1; });
        afterAll(() => { (globalThis as any).__afterAllRan = true; });
      `,
      "a.test.ts": `
        import { test, expect } from "bun:test";
        test("preload state present in a", () => {
          expect((globalThis as any).__preloadRan).toBe(true);
          expect((globalThis as any).__beforeAllRan).toBe(1);
          (expect(1) as any).toBeCustom();
        });
      `,
      "b.test.ts": `
        import { test, expect } from "bun:test";
        test("preload state present in b", () => {
          expect((globalThis as any).__preloadRan).toBe(true);
          expect((globalThis as any).__beforeAllRan).toBe(1);
          (expect(1) as any).toBeCustom();
        });
      `,
    });
    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--isolate", "--preload", "./preload.ts"],
      ["./a.test.ts", "./b.test.ts"],
    );
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  test("without --isolate, --preload still runs once (regression)", async () => {
    using dir = tempDir("isolate-preload-off", {
      "preload.ts": `
        import { beforeAll } from "bun:test";
        (globalThis as any).__preloadEvals = ((globalThis as any).__preloadEvals ?? 0) + 1;
        beforeAll(() => { (globalThis as any).__beforeAllRan = ((globalThis as any).__beforeAllRan ?? 0) + 1; });
      `,
      "a.test.ts": `
        import { test, expect } from "bun:test";
        test("a", () => {
          expect((globalThis as any).__preloadEvals).toBe(1);
          expect((globalThis as any).__beforeAllRan).toBe(1);
        });
      `,
      "b.test.ts": `
        import { test, expect } from "bun:test";
        test("b", () => {
          expect((globalThis as any).__preloadEvals).toBe(1);
          expect((globalThis as any).__beforeAllRan).toBe(1);
        });
      `,
    });
    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--preload", "./preload.ts"],
      ["./a.test.ts", "./b.test.ts"],
    );
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(exitCode).toBe(0);
  });

  test("with --isolate, module state is not shared between files", async () => {
    using dir = tempDir("isolate-modules", {
      "shared.ts": `export let counter = { n: 0 };`,
      "a.test.ts": `
        import { test, expect } from "bun:test";
        import { counter } from "./shared";
        test("bump", () => { counter.n++; expect(counter.n).toBe(1); });
      `,
      "b.test.ts": `
        import { test, expect } from "bun:test";
        import { counter } from "./shared";
        test("fresh", () => { expect(counter.n).toBe(0); });
      `,
    });
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate"], ["./a.test.ts", "./b.test.ts"]);
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(exitCode).toBe(0);
  });

  // The cached module record carries each name as Latin-1 or UTF-16; the second file links from that record.
  test("with --isolate, cached module records keep short, Latin-1 and UTF-16 names", async () => {
    using dir = tempDir("isolate-module-names", {
      "names.ts": `export const a = 1, ab = 2, abc = 3, abcd = 4, café = 5, слово = 6; export { a as é, ab as ф };`,
      "a.test.ts": `
        import { test, expect } from "bun:test";
        import { a, ab, abc, abcd, café, слово, é, ф } from "./names";
        test("first", () => {
          (globalThis as any).__a_ran = true;
          expect([a, ab, abc, abcd, café, слово, é, ф].join()).toBe("1,2,3,4,5,6,1,2");
        });
      `,
      "b.test.ts": `
        import { test, expect } from "bun:test";
        import { isolatedModuleCacheSourceType } from "bun:internal-for-testing";
        import { a, ab, abc, abcd, café, слово, é, ф } from "./names";
        test("from cache", () => {
          expect((globalThis as any).__a_ran).toBeUndefined();
          expect(isolatedModuleCacheSourceType(require.resolve("./names"))).toBe("BunTranspiledModule");
          expect([a, ab, abc, abcd, café, слово, é, ф].join()).toBe("1,2,3,4,5,6,1,2");
        });
      `,
    });
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate"], ["./a.test.ts", "./b.test.ts"]);
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  // https://github.com/oven-sh/bun/issues/33904
  // The linker rewrites an import that a plugin onResolve answers. When the answer has a
  // namespace, the printer emits "namespace:path", and the cached module record has to
  // request that same specifier. "./data.bar?custom" is moved into a namespace by the
  // plugin. "virt:thing" is already in one in the source.
  const pluginNamespaceTestFile = `
    import { test, expect } from "bun:test";
    import direct from "./data.bar?custom";
    import * as star from "./data.bar?custom";
    import { named as viaClause } from "./reexport-clause.ts";
    import { named as viaStar } from "./reexport-star.ts";
    import { ns as viaNamespace } from "./reexport-namespace.ts";
    import redirected from "./data.bar?redirect";
    import virtual from "virt:other";
    import { virtual as viaVirtualReexport } from "./reexport-virtual.ts";

    test("plugin-resolved imports load", () => {
      expect({
        direct,
        star: star.named,
        viaClause,
        viaStar,
        viaNamespace: viaNamespace.named,
        redirected,
        virtual,
        viaVirtualReexport,
      }).toEqual({
        direct: "FROM_PLUGIN",
        star: "FROM_PLUGIN",
        viaClause: "FROM_PLUGIN",
        viaStar: "FROM_PLUGIN",
        viaNamespace: "FROM_PLUGIN",
        redirected: "REDIRECTED",
        virtual: "resolved-other",
        viaVirtualReexport: "resolved-thing",
      });
    });
  `;

  const pluginNamespaceFixture = {
    "bunfig.toml": `[test]\npreload = ["./plugin.ts"]\n`,
    "plugin.ts": `
      import { dirname, resolve } from "node:path";
      Bun.plugin({
        name: "query-loader",
        setup(build) {
          build.onResolve({ filter: /\\.bar\\?custom$/ }, args => ({
            path: resolve(dirname(args.importer), args.path.slice(0, -"?custom".length)),
            namespace: "custom",
          }));
          build.onLoad({ filter: /.*/, namespace: "custom" }, () => ({
            contents: 'export const named = "FROM_PLUGIN"; export default "FROM_PLUGIN";',
            loader: "js",
          }));
          // No namespace: the record stays a plain file path.
          build.onResolve({ filter: /\\.bar\\?redirect$/ }, args => ({
            path: resolve(dirname(args.importer), "redirected.ts"),
          }));
          build.onResolve({ filter: /.*/, namespace: "virt" }, args => ({
            path: "resolved-" + args.path,
            namespace: "virt",
          }));
          build.onLoad({ filter: /.*/, namespace: "virt" }, args => ({
            contents: "export default " + JSON.stringify(args.path) + ";",
            loader: "js",
          }));
        },
      });
    `,
    "data.bar": "unused",
    "redirected.ts": `export default "REDIRECTED";`,
    "reexport-clause.ts": `export { named } from "./data.bar?custom";`,
    "reexport-star.ts": `export * from "./data.bar?custom";`,
    "reexport-namespace.ts": `export * as ns from "./data.bar?custom";`,
    "reexport-virtual.ts": `export { default as virtual } from "virt:thing";`,
    "a.test.ts": pluginNamespaceTestFile,
    "b.test.ts": pluginNamespaceTestFile,
  };

  test.each([
    ["--isolate", ["--isolate"], {}],
    // One worker takes both files (scale-up gated), so the second file links from the records the first one cached.
    ["--parallel worker", ["--parallel=2"], { BUN_TEST_PARALLEL_SCALE_MS: "60000" }],
  ])("cached module records keep the namespace a plugin onResolve gives an import (%s)", async (_, args, env) => {
    using dir = tempDir("isolate-plugin-namespace", pluginNamespaceFixture);
    const { stderr, exitCode } = await runTests(String(dir), args, ["./a.test.ts", "./b.test.ts"], {
      ...bunEnv,
      ...env,
    });
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  // The on-disk transpiler cache stores the module record next to the output. reexport-clause.ts
  // is padded past the 4 KiB floor of that cache, so the second run rebuilds its record from the entry.
  test("with --isolate, the on-disk transpiler cache keeps that namespace in the stored module record", async () => {
    using dir = tempDir("isolate-plugin-namespace-disk-cache", {
      ...pluginNamespaceFixture,
      "reexport-clause.ts": `export { named } from "./data.bar?custom";\n//${Buffer.alloc(5 * 1024, "f").toString()}\n`,
    });
    const cacheDir = join(String(dir), ".cache");
    const env = {
      ...bunEnv,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: cacheDir,
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    for (const run of ["cold", "warm"]) {
      const { stderr, exitCode } = await runTests(String(dir), ["--isolate"], ["./a.test.ts", "./b.test.ts"], env);
      expect(normalizeBunSnapshot(stderr, dir), run).toContain("2 pass");
      expect(normalizeBunSnapshot(stderr, dir), run).toContain("0 fail");
      expect(fs.readdirSync(cacheDir), run).toHaveLength(1);
      expect(exitCode, run).toBe(0);
    }
  });

  // The cached module record has to keep the phase of each import. add.wasm is asked at both phases.
  const sourcePhaseTestFile = `
    import { test, expect } from "bun:test";
    import { isolatedModuleCacheSourceType } from "bun:internal-for-testing";
    import path from "node:path";
    import source mod from "./add.wasm";
    import file from "./add.wasm";
    import { mod as viaClause } from "./reexport.ts";
    import { mod as viaStar } from "./reexport-star.ts";
    import * as ns from "./reexport.ts";
    import defer * as deferred from "./reexport.ts";

    test("source phase imports load", async () => {
      expect(isolatedModuleCacheSourceType(require.resolve("./reexport.ts"))).toBe("BunTranspiledModule");
      expect(mod).toBeInstanceOf(WebAssembly.Module);
      expect(new WebAssembly.Instance(mod).exports.add(2, 3)).toBe(5);
      expect(file).toBe(path.join(import.meta.dir, "add.wasm"));
      expect({
        dynamic: (await import.source("./add.wasm")) === mod,
        evaluation: (await import("./add.wasm")).default === file,
        viaClause: viaClause === mod,
        viaStar: viaStar === mod,
        viaNamespace: ns.mod === mod,
        viaDeferred: deferred.mod === mod,
      }).toEqual({
        dynamic: true,
        evaluation: true,
        viaClause: true,
        viaStar: true,
        viaNamespace: true,
        viaDeferred: true,
      });
    });
  `;

  const sourcePhaseFixture = {
    // (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
    "add.wasm": Buffer.from([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x03, 0x02,
      0x01, 0x00, 0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20,
      0x01, 0x6a, 0x0b,
    ]),
    "reexport.ts": `import source mod from "./add.wasm";\nexport { mod };\n`,
    "reexport-star.ts": `export * from "./reexport.ts";\n`,
    "a.test.ts": sourcePhaseTestFile,
    "b.test.ts": sourcePhaseTestFile,
  };

  test.each([
    ["--isolate", ["--isolate"], {}],
    // One worker takes both files (scale-up gated), so the second file links from the records the first one cached.
    ["--parallel worker", ["--parallel=2"], { BUN_TEST_PARALLEL_SCALE_MS: "60000" }],
  ])("cached module records keep the phase of a source import (%s)", async (_, args, env) => {
    using dir = tempDir("isolate-source-phase", sourcePhaseFixture);
    const { stderr, exitCode } = await runTests(String(dir), args, ["./a.test.ts", "./b.test.ts"], {
      ...bunEnv,
      ...env,
    });
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  // The padding puts reexport.ts and the test files in the on-disk transpiler cache. The test files share an entry.
  test("with --isolate, the on-disk transpiler cache keeps the phase of a source import in the stored module record", async () => {
    const padding = `//${Buffer.alloc(5 * 1024, "f").toString()}\n`;
    using dir = tempDir("isolate-source-phase-disk-cache", {
      ...sourcePhaseFixture,
      "reexport.ts": sourcePhaseFixture["reexport.ts"] + padding,
      "a.test.ts": sourcePhaseTestFile + padding,
      "b.test.ts": sourcePhaseTestFile + padding,
    });
    const cacheDir = join(String(dir), ".cache");
    const env = {
      ...bunEnv,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: cacheDir,
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    for (const run of ["cold", "warm"]) {
      const { stderr, exitCode } = await runTests(String(dir), ["--isolate"], ["./a.test.ts", "./b.test.ts"], env);
      expect(normalizeBunSnapshot(stderr, dir), run).toContain("2 pass");
      expect(normalizeBunSnapshot(stderr, dir), run).toContain("0 fail");
      expect(fs.readdirSync(cacheDir), run).toHaveLength(2);
      expect(exitCode, run).toBe(0);
    }
  });

  test("with --isolate, leaked outbound socket is closed before next file", async () => {
    using dir = tempDir("isolate-socket", {
      "a-connect.test.ts": `
        import { test, expect } from "bun:test";
        import net from "node:net";

        test("leak a net.Socket", async () => {
          const port = Number(process.env.PORT!);
          const sock = net.connect(port, "127.0.0.1");
          await new Promise<void>((resolve, reject) => {
            sock.once("connect", () => resolve());
            sock.once("error", reject);
          });
          expect(sock.readyState).toBe("open");
          // intentionally not closing sock
        });
      `,
      "b-check.test.ts": `
        import { test } from "bun:test";
        import fs from "node:fs";

        test("server saw the disconnect", async () => {
          const closeFile = process.env.CLOSE_FILE!;
          while (!fs.existsSync(closeFile)) await Bun.sleep(10);
        }, 20_000);
      `,
    });

    const closeFile = String(dir) + "/closed.txt";

    const server = net.createServer(sock => {
      sock.on("close", () => fs.writeFileSync(closeFile, "1"));
    });
    await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as any).port;

    try {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--isolate", "./a-connect.test.ts", "./b-check.test.ts"],
        env: { ...bunEnv, PORT: String(port), CLOSE_FILE: closeFile },
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
      expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
      expect(exitCode).toBe(0);
    } finally {
      server.close();
    }
  });

  test("with --isolate, what a leaked listener's close handler opens is closed before next file", async () => {
    using dir = tempDir("isolate-close-handler", {
      "a-listen.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";

        test("leak a listener whose close handler binds a UDP socket", async () => {
          const { promise: accepted, resolve } = Promise.withResolvers<void>();
          const listener = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              open() { resolve(); },
              data() {},
              async close() {
                // Not in any socket group: only its owner's context closes it.
                const late = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
                fs.writeFileSync(process.env.PORT_FILE!, String(late.port));
              },
            },
          });
          await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {} } });
          await accepted;
          // intentionally leaving both open
        });
      `,
      "b-check.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";

        test("the late socket's port is free again", async () => {
          const port = Number(fs.readFileSync(process.env.PORT_FILE!, "utf8"));
          expect(port).toBeGreaterThan(0);
          const socket = await Bun.udpSocket({ hostname: "127.0.0.1", port });
          try {
            expect(socket.port).toBe(port);
          } finally {
            socket.close();
          }
        });
      `,
    });

    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--isolate"],
      ["./a-listen.test.ts", "./b-check.test.ts"],
      { ...bunEnv, PORT_FILE: join(String(dir), "port.txt") },
    );
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  // The dial is still connecting when the swap closes it. Its owner keeps a pointer to the native
  // socket, and a connection timeout armed, until it hears that the dial failed.
  const redialWithBunConnect = (hostname: string) => `
    const dial = (socket: any) => Bun.connect({ hostname: "${hostname}", port, socket: { data() {}, ...socket } });
    // Every failed dial dials again, and the swap still ends.
    const redial = () =>
      dial({ open() { entered("open"); }, connectError() { entered("connectError"); redial(); } }).catch(() => {});
    await dial({ close: redial });
  `;
  const redialWithSQL = (scheme: string) => `
    const pool = (options = {}) => new Bun.SQL({ url: "${scheme}://u@127.0.0.1:" + port + "/db", max: 1, ...options });
    const first = pool();
    await first.connect();
    // Never answered: rejected when the swap closes its connection.
    first\`select 1\`.catch(() => pool({ connectionTimeout: timeout / 1000 })\`select 1\`.catch(() => {}));
  `;
  // `serve` gets a client as far as connected, and answers nothing after that.
  test.each([
    { client: "Bun.connect to an address", serve: undefined, leak: redialWithBunConnect("127.0.0.1") },
    { client: "Bun.connect to a name", serve: undefined, leak: redialWithBunConnect("localhost") },
    {
      client: "RedisClient",
      serve: (sock: net.Socket) => void sock.once("data", () => sock.write("+OK\r\n")),
      leak: `
        const dial = (options = {}) =>
          new Bun.RedisClient("redis://127.0.0.1:" + port, { autoReconnect: false, ...options });
        const first = dial();
        first.onclose = () => {
          dial({ connectionTimeout: timeout }).connect().catch(() => {});
        };
        await first.connect();
      `,
    },
    {
      client: "Postgres SQL",
      serve: (sock: net.Socket) =>
        void sock.once("data", () => sock.write(Buffer.concat([pgAuthenticationOk(), pgReadyForQuery()]))),
      leak: redialWithSQL("postgres"),
    },
    {
      client: "MySQL SQL",
      serve: (sock: net.Socket) => {
        sock.write(mysqlHandshakeV10());
        // Byte 3 of a packet is its sequence number.
        sock.on("data", (packet: Buffer) => !packet.includes("select 1") && sock.write(mysqlOkPacket(packet[3] + 1)));
      },
      leak: redialWithSQL("mysql"),
    },
  ])(
    "with --isolate, what a leaked $client's close handler dials is gone before next file",
    async ({ serve, leak }) => {
      const shared = `
      const port = Number(process.env.PORT!);
      // Of the dial the close handler makes only: nothing that has to succeed is timed.
      const timeout = 200;
    `;
      using dir = tempDir("isolate-redial", {
        "a-redial.test.ts": `
        import { test } from "bun:test";
        import fs from "node:fs";
        ${shared}
        test("leak a client that dials again when it is closed", async () => {
          const entered = (handler: string) => fs.appendFileSync(process.env.ENTERED_FILE!, handler + "\\n");
          ${leak}
        });
      `,
        "b-check.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";
        ${shared}
        test("nothing of the previous file acts on this one", async () => {
          // One of these takes the memory of a native socket the swap freed, so closing that
          // socket again does not go unnoticed.
          const junk = Array.from({ length: 1 << 14 }, (_, i) => Buffer.alloc(80, String(i)).toString());
          // Armed after the leaked client's connection timeout with the same delay, so it fires later.
          await new Promise(resolve => setTimeout(resolve, timeout));
          expect(junk).toHaveLength(1 << 14);
          expect(fs.existsSync(process.env.ENTERED_FILE!)).toBe(false);
        });
      `,
      });

      const server = net.createServer(sock => {
        sock.on("error", () => {});
        serve?.(sock);
      });
      await new Promise<void>(r => server.listen(0, "127.0.0.1", () => r()));

      try {
        const { stderr, exitCode } = await runTests(
          String(dir),
          ["--isolate"],
          ["./a-redial.test.ts", "./b-check.test.ts"],
          {
            ...bunEnv,
            PORT: String((server.address() as net.AddressInfo).port),
            ENTERED_FILE: join(String(dir), "entered.txt"),
            // A Bun.connect socket has no timer: its finalizer is what closes the native socket again.
            ...(isASAN && { BUN_DESTRUCT_VM_ON_EXIT: "1" }),
          },
        );
        expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
        expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
        expect(exitCode).toBe(0);
      } finally {
        server.close();
      }
    },
  );

  test("with --isolate, the default DNS resolver answers in every file, not only the first", async () => {
    // The resolver is the VM's, and each file's queries open its channel anew.
    using dir = tempDir("isolate-dns", {
      "a-resolve.test.ts": `
        import { test, expect } from "bun:test";
        import dns from "node:dns";

        test("a query through the default resolver is answered", async () => {
          // A DNS server that answers every query with NXDOMAIN.
          const server = await Bun.udpSocket({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              data(socket, query, port, address) {
                const reply = Buffer.from(query);
                reply[2] |= 0x80;
                reply[3] = (reply[3] & 0xf0) | 3;
                socket.send(reply, port, address);
              },
            },
          });
          try {
            dns.setServers(["127.0.0.1:" + server.port]);
            const outcome = await dns.promises.resolve4("isolate-dns.test").then(() => "resolved", error => error.code);
            expect(outcome).toBe("ENOTFOUND");
          } finally {
            server.close();
          }
        });
      `,
      "b-resolve.test.ts": `
        import { test, expect } from "bun:test";
        import dns from "node:dns";

        test("a query through the default resolver is answered", async () => {
          // A DNS server that answers every query with NXDOMAIN.
          const server = await Bun.udpSocket({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              data(socket, query, port, address) {
                const reply = Buffer.from(query);
                reply[2] |= 0x80;
                reply[3] = (reply[3] & 0xf0) | 3;
                socket.send(reply, port, address);
              },
            },
          });
          try {
            dns.setServers(["127.0.0.1:" + server.port]);
            const outcome = await dns.promises.resolve4("isolate-dns.test").then(() => "resolved", error => error.code);
            expect(outcome).toBe("ENOTFOUND");
          } finally {
            server.close();
          }
        });
      `,
      "c-resolve.test.ts": `
        import { test, expect } from "bun:test";
        import dns from "node:dns";

        test("a query through the default resolver is answered", async () => {
          // A DNS server that answers every query with NXDOMAIN.
          const server = await Bun.udpSocket({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              data(socket, query, port, address) {
                const reply = Buffer.from(query);
                reply[2] |= 0x80;
                reply[3] = (reply[3] & 0xf0) | 3;
                socket.send(reply, port, address);
              },
            },
          });
          try {
            dns.setServers(["127.0.0.1:" + server.port]);
            const outcome = await dns.promises.resolve4("isolate-dns.test").then(() => "resolved", error => error.code);
            expect(outcome).toBe("ENOTFOUND");
          } finally {
            server.close();
          }
        });
      `,
    });

    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--isolate"],
      ["./a-resolve.test.ts", "./b-resolve.test.ts", "./c-resolve.test.ts"],
      bunEnv,
    );
    expect(normalizeBunSnapshot(stderr, dir)).toContain("3 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  // Windows has no way to preload a library.
  test.skipIf(isWindows || !cc).each(isolateFlags)(
    "with %s, a DNS lookup that joins the previous file's in-flight lookup resolves",
    async isolate => {
      using dir = tempDir("isolate-dns-lookup", {
        "hold.c": `
          #define _GNU_SOURCE
          #include <dlfcn.h>
          #include <fcntl.h>
          #include <netdb.h>
          #include <unistd.h>
          static void wait_for_release(void) {
            int fd = open("calls", O_WRONLY | O_CREAT | O_APPEND, 0600);
            if (write(fd, "x", 1) != 1) _exit(1);
            close(fd);
            while (access("release", F_OK)) usleep(1000);
          }
          #ifdef __APPLE__
          static int held(const char *a, const char *b, const struct addrinfo *c, struct addrinfo **d) {
            wait_for_release();
            return getaddrinfo(a, b, c, d);
          }
          __attribute__((used, section("__DATA,__interpose"))) static const struct {
            const void *replacement, *original;
          } interpose[] = {{(const void *)held, (const void *)getaddrinfo}};
          #else
          int getaddrinfo(const char *a, const char *b, const struct addrinfo *c, struct addrinfo **d) {
            wait_for_release();
            return ((__typeof__(&getaddrinfo))dlsym(RTLD_NEXT, "getaddrinfo"))(a, b, c, d);
          }
          #endif
        `,
        "a.test.ts": `
          import { test } from "bun:test";
          import fs from "node:fs";
          test("leak a DNS lookup", () => {
            Bun.dns.lookup("127.0.0.1", { backend: "libc" }).then(() => console.log("a: resolved"));
            try {
              Object.defineProperty(Array.prototype, "then", {
                configurable: true,
                get() {
                  if (this[0]?.address) fs.writeSync(1, "a: then\\n");
                },
              });
            } catch (error) {
              if (!error.message.includes("read-only in compiled code")) throw error;
            }
          });
        `,
        "b.test.ts": `
          import { test } from "bun:test";
          import fs from "node:fs";
          test("a lookup of the same name resolves", async () => {
            const lookup = Bun.dns.lookup("127.0.0.1", { backend: "libc" });
            fs.writeFileSync("release", "");
            console.log(JSON.stringify(await lookup));
          });
        `,
      });
      const [hold, source] = [join(String(dir), "hold.so"), join(String(dir), "hold.c")];
      // Not `compileFixture()`, which blocks the servers of the other tests.
      await Bun.$`${cc} -shared -fPIC -o ${hold} ${source} ${isMacOS ? [] : "-ldl"}`.env(bunEnv).quiet();
      const preload = isMacOS ? "DYLD_INSERT_LIBRARIES" : "LD_PRELOAD";
      const { stdout, stderr, exitCode } = await runTests(String(dir), [isolate], ["./a.test.ts", "./b.test.ts"], {
        ...bunEnv,
        BUN_FEATURE_FLAG_NO_ORPHANS: "1",
        [preload]: [hold, bunEnv[preload]].filter(Boolean).join(":"),
      });
      expect({
        stdout: stdout.replace(/^bun test .*\n/, ""),
        counts: stderr.match(/^ \d+ (pass|fail)$/gm),
        calls: fs.readFileSync(join(String(dir), "calls"), "utf8"),
        exitCode,
      }).toEqual({
        stdout: `[{"address":"127.0.0.1","family":4,"ttl":0}]\n`,
        counts: [" 2 pass", " 0 fail"],
        calls: "x",
        exitCode: 0,
      });
    },
  );

  test("with --isolate, leaked fs.watch is closed before next file", async () => {
    using dir = tempDir("isolate-fswatch", {
      "watched/.keep": "",
      "a-watch.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";

        test("leak an fs.watch", () => {
          const w = fs.watch(process.env.WATCH_DIR!, () => {
            fs.writeFileSync(process.env.FIRE_FILE!, "fired");
          });
          w.unref();
          expect(w).toBeTruthy();
          // intentionally not calling w.close()
        });
      `,
      "b-mutate.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";

        test("watcher from prior file does not fire", async () => {
          fs.writeFileSync(process.env.WATCH_DIR! + "/poke.txt", String(Date.now()));
          // Poll for up to 500ms; if the leaked watcher fires at any point in
          // this window the regression is caught (avoids a false pass when a
          // slow runner delivers the event after a fixed sleep).
          for (let i = 0; i < 25; i++) {
            if (fs.existsSync(process.env.FIRE_FILE!)) break;
            await Bun.sleep(20);
          }
          expect(fs.existsSync(process.env.FIRE_FILE!)).toBe(false);
        });
      `,
    });

    const watchDir = String(dir) + "/watched";
    const fireFile = String(dir) + "/fired.txt";

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./a-watch.test.ts", "./b-mutate.test.ts"],
      env: { ...bunEnv, WATCH_DIR: watchDir, FIRE_FILE: fireFile },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  test("with --isolate, leaked vi.useFakeTimers() is deactivated before next file", async () => {
    // Fake-timer state lives in the per-thread timer heap, not the JS global,
    // so a file that activates vi.useFakeTimers() and never restores real
    // timers (e.g. an it.failing that throws before useRealTimers()) used to
    // route the next file's setTimeout into the never-driven fake heap.
    // net.Server.listen() fires 'listening' via setTimeout, so such a file
    // would hang until its per-test timeout.
    const fakeTimerFixtures = {
      "a-fake.test.ts": `
        import { test, vi } from "bun:test";
        test("leak fake timers", () => {
          vi.useFakeTimers();
          setTimeout(() => {}, 1000);
          AbortSignal.timeout(1000);
          // intentionally never calling vi.useRealTimers()
        });
      `,
      "b-real.test.ts": `
        import { test, expect } from "bun:test";
        import { createServer } from "node:net";
        test("setTimeout fires and net.Server 'listening' emits", async () => {
          const fired = await new Promise<boolean>(resolve => {
            setTimeout(() => resolve(true), 1);
          });
          expect(fired).toBe(true);

          const server = createServer();
          const listened = await new Promise<boolean>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => resolve(true));
          });
          server.close();
          expect(listened).toBe(true);
        });
      `,
    };
    const files = ["./a-fake.test.ts", "./b-real.test.ts"];

    using isolated = tempDir("isolate-fake-timers", fakeTimerFixtures);
    const serial = await runTests(String(isolated), ["--isolate", "--timeout=5000"], files);
    expect(normalizeBunSnapshot(serial.stderr, isolated)).toContain("2 pass");
    expect(normalizeBunSnapshot(serial.stderr, isolated)).toContain("0 fail");
    expect(serial.exitCode).toBe(0);

    // One worker takes both files (scale-up gated) so the same reset runs
    // between files inside a --parallel worker.
    using parallel = tempDir("isolate-fake-timers-parallel", fakeTimerFixtures);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--timeout=5000", ...files],
      env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "60000" },
      cwd: String(parallel),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stderr, parallel)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, parallel)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  // Close handlers for sockets a file leaves open are the last of that file's JS to run.
  test.each(["--isolate", "--parallel=1"])(
    "timers faked by a finished file's close handler are real in the next file: bun test %s",
    async flag => {
      using dir = tempDir("isolate-fake-timers-close-handler", {
        "a.test.ts": `
          import { test, vi } from "bun:test";
          test("leaves sockets open", async () => {
            let isFaked = false;
            const close = () => {
              // Again, it would settle the call that is in flight.
              if (isFaked) return;
              isFaked = true;
              vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "setImmediate", "nextTick", "queueMicrotask", "Date"] });
              process.nextTick(() => console.log("a: tick"));
              queueMicrotask(() => console.log("a: microtask"));
              setImmediate(() => console.log("a: immediate"));
              setTimeout(() => console.log("a: timeout"), 5);
              vi.advanceTimersByTimeAsync(100).then(() => console.log("a: settled"));
              vi.setTimerTickMode("nextTimerAsync");
            };
            const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, close } });
            await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {}, close } });
          });
        `,
        "b.test.ts": `
          import { afterEach, expect, test, vi } from "bun:test";
          const atTheTop = { setTimeout, isFake: vi.isFakeTimers(), date: Date.now() };
          afterEach(() => void vi.useRealTimers());
          test("nothing is faked", () => {
            expect({ ...atTheTop, date: atTheTop.date > 1e12 }).toEqual({ setTimeout, isFake: false, date: true });
          });
          test("useRealTimers() has left the functions of this file's realm", async () => {
            expect(setTimeout).toBe(atTheTop.setTimeout);
            expect(Object.getPrototypeOf(setTimeout)).toBe(Function.prototype);
            for (let i = 0; i < 3; i++) await new Promise(resolve => setTimeout(resolve, 1));
          });
        `,
      });
      const { stdout, stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.ts", "./b.test.ts"]);
      expect({
        stdout: stdout.replace(/^bun test .*\n/, ""),
        counts: stderr.match(/^ \d+ (pass|fail)$/gm),
        exitCode,
      }).toEqual({ stdout: "", counts: [" 3 pass", " 0 fail"], exitCode: 0 });
    },
  );

  // Work started from a finished file's close handler is still in flight when the file's realm is retired.
  test.each([
    ["a ShadowRealm", "new ShadowRealm().evaluate(code)"],
    ["a node:vm context", "vm.runInContext(code, vm.createContext({ console }))"],
    [
      "a node:vm context without a sandbox",
      "vm.runInContext(code, Object.assign(vm.createContext(vm.constants.DONT_CONTEXTIFY), { console }))",
    ],
  ])("with --isolate, work a file leaves in flight in %s doesn't continue in the next file", async (_, evaluate) => {
    using dir = tempDir("isolate-derived-realm", {
      "a.test.ts": `
        import { test } from "bun:test";
        import vm from "node:vm";
        const code = \`
          Atomics.waitAsync(new Int32Array(new SharedArrayBuffer(8)), 0, 0, 1).value.then(() => {
            console.log("a: goes on");
            throw new Error("from a");
          });
          0;
        \`;
        test("leaves sockets open", async () => {
          let isClosed = false;
          const close = () => {
            if (isClosed) return;
            isClosed = true;
            ${evaluate};
          };
          const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, close } });
          await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {}, close } });
        });
      `,
      "b.test.ts": `
        import { test } from "bun:test";
        test("waits longer than what a left", async () => {
          await Atomics.waitAsync(new Int32Array(new SharedArrayBuffer(8)), 0, 0, 1).value;
          await new Promise(resolve => setImmediate(resolve));
        });
      `,
    });
    const { stdout, stderr, exitCode } = await runTests(String(dir), ["--isolate"], ["./a.test.ts", "./b.test.ts"]);
    expect({
      stdout: stdout.replace(/^bun test .*\n/, ""),
      counts: stderr.match(/^ \d+ (pass|fail|error)$/gm),
      exitCode,
    }).toEqual({ stdout: "", counts: [" 2 pass", " 0 fail"], exitCode: 0 });
  });

  test.each(isolateFlags)(
    "with %s, a BroadcastChannel left open in a ShadowRealm stops receiving messages",
    async isolate => {
      using dir = tempDir("isolate-derived-realm-channel", {
        "a.test.ts": `
        import { test } from "bun:test";
        test("leaves a channel open", () => {
          new ShadowRealm().evaluate(\`
            globalThis.channel = new BroadcastChannel("isolate-derived-realm");
            channel.onmessage = () => {
              console.log("a: goes on");
              Promise.reject(new Error("from a"));
            };
            0;
          \`);
        });
      `,
        "b.test.ts": `
        import { test } from "bun:test";
        test("posts to the channel", async () => {
          const receiver = new BroadcastChannel("isolate-derived-realm");
          const sender = new BroadcastChannel("isolate-derived-realm");
          const received = new Promise(resolve => (receiver.onmessage = resolve));
          sender.postMessage(1);
          await received;
          receiver.close();
          sender.close();
          await new Promise(resolve => setImmediate(resolve));
        });
      `,
      });
      const { stdout, stderr, exitCode } = await runTests(String(dir), [isolate], ["./a.test.ts", "./b.test.ts"]);
      expect({
        stdout: stdout.replace(/^bun test .*\n/, ""),
        counts: stderr.match(/^ \d+ (pass|fail|error)$/gm),
        exitCode,
      }).toEqual({ stdout: "", counts: [" 2 pass", " 0 fail"], exitCode: 0 });
    },
  );

  describe("no root reaches the global object of a finished file", () => {
    const shadowRealm = `globalThis.realm = new ShadowRealm(); realm.evaluate("1");`;
    const context = `globalThis.context = vm.createContext({ kept }); vm.runInContext("1", context);`;
    const bareContext = `globalThis.bareContext = vm.createContext(vm.constants.DONT_CONTEXTIFY); bareContext.kept = kept;`;
    const channel = `new ShadowRealm().evaluate('globalThis.channel = new BroadcastChannel("kept"); channel.onmessage = () => {}; 0');`;
    const read = `
      const path = import.meta.path + ".never-written";
      Bun.spawnSync(["mkfifo", path]);
      const pipe = fs.openSync(path, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
      Bun.file(pipe).stream().getReader().read();
      await Bun.sleep(5);
    `;

    describe.each([
      ["nothing", ""],
      ["a ShadowRealm", shadowRealm],
      ["a node:vm context", context],
      ["a node:vm context without a sandbox", bareContext],
      ["a BroadcastChannel in a ShadowRealm", channel],
      ["all of them", shadowRealm + context + bareContext + channel],
      ...(isWindows ? [] : [["a read of a pipe that nobody writes", read]]),
    ])("that makes %s", (_, make) => {
      test.each([3, 12, 48])("%d files", async count => {
        const files: Record<string, string> = {};
        for (let file = 0; file < count; file++) {
          files[`${String(file).padStart(2, "0")}.test.ts`] = `
            import { test } from "bun:test";
            import fs from "node:fs";
            import vm from "node:vm";
            globalThis.kept = Array.from({ length: 100 }, () => new URLSearchParams());
            test("makes it", async () => {
              ${make}
            });
          `;
        }
        files["counts.test.ts"] = `
          import { generateHeapSnapshotForDebugging } from "bun:jsc";
          import { test } from "bun:test";
          ${Heap}
          globalThis.kept = Array.from({ length: 7 }, () => new URLSearchParams());
          let heap;
          test("counts", async () => {
            heap = new Promise(resolve => setTimeout(() => resolve(new Heap({ followers: false })), 0));
            heap = await heap;
            console.log(
              JSON.stringify({
                globals: heap.pathsTo("GlobalObject"),
                contexts: heap.pathsTo("NodeVMGlobalObject"),
                kept: heap.pathsTo("URLSearchParams").length,
              }),
            );
          });
        `;
        using dir = tempDir("isolate-collects-globals", files);
        const { stdout, stderr, exitCode } = await runTests(
          String(dir),
          ["--isolate"],
          Object.keys(files).map(file => "./" + file),
          // An in-flight JIT compilation roots the code it compiles, which would show up in the snapshot.
          { ...bunEnv, BUN_JSC_useConcurrentJIT: "0" },
        );
        const printed = stdout.replace(/^bun test .*\n/, "");
        expect(printed, stderr).toStartWith("{");
        // Only counts.test.ts is left. kept is 9 for its 7 URLSearchParams plus their prototype and constructor.
        expect({ ...JSON.parse(printed), exitCode }).toEqual({
          globals: ["root(ProtectedValues) GlobalObject"],
          contexts: [],
          kept: 9,
          exitCode: 0,
        });
      });
    });
  });

  // On debug builds `vm.global().set_time_zone()` temporaries in `TestCommand::exec`'s frame keep the first file alive.
  test.skipIf(isDebug)(
    "with --isolate, only the last two finished files can still be waiting for garbage collection",
    async () => {
      // File i keeps 16 * 2 ** i URLSearchParams on its global, so the live count is a bitmask of the live files.
      const keep = (file: number) =>
        `globalThis.kept = Array.from({ length: ${16 * 2 ** file} }, () => new URLSearchParams());`;
      const files: Record<string, string> = {};
      for (let file = 0; file < 12; file++) {
        files[`${String(file).padStart(2, "0")}.test.ts`] = `
          import { test } from "bun:test";
          ${keep(file)}
          test("passes", () => {});
        `;
      }
      files["counts.test.ts"] = `
        import { generateHeapSnapshotForDebugging, heapStats } from "bun:jsc";
        import { test } from "bun:test";
        ${Heap}
        ${keep(12)}
        test("counts", async () => {
          const filesOf = count => Array.from({ length: 13 }, (_, file) => file).filter(file => (count >> 4) & (1 << file));
          let alive, rounds = 0;
          // Only what stays alive counts.
          do {
            Bun.gc(true);
            await new Promise(resolve => setTimeout(resolve, 1));
            alive = filesOf(heapStats().objectTypeCounts.URLSearchParams);
          } while (++rounds < 20 && alive.some(file => file < 10));
          // A word that an earlier call left in a slot of a live native frame can keep a file alive. Bun holds what a root reaches.
          const isOld = file => file < 10;
          const held = alive.some(isOld) ? filesOf(new Heap().counts(["URLSearchParams"]).URLSearchParams) : alive;
          console.log(JSON.stringify({ alive, held }));
        }, 60_000);
      `;
      using dir = tempDir("isolate-collects-globals", files);
      const { stdout, stderr, exitCode } = await runTests(
        String(dir),
        ["--isolate"],
        Object.keys(files).map(file => "./" + file),
      );
      const printed = stdout.replace(/^bun test .*\n/, "");
      expect(printed, stderr).toStartWith("{");
      const { alive, held }: Record<"alive" | "held", number[]> = JSON.parse(printed);
      expect({
        theFileThatCounts: held.includes(12),
        heldLongAfterItsEnd: held.filter(file => file < 10),
        exitCode,
      }).toEqual({ theFileThatCounts: true, heldLongAfterItsEnd: [], exitCode: 0 });
      // A leak that the snapshot can't see keeps all ten. A stray word keeps one file, and which words are left depends on the build.
      expect(alive.filter(file => file < 10).length).toBeLessThan(5);
    },
  );

  // --rerun-each runs of a file share one global, even with --isolate.
  test.each(["--rerun-each=3", "--isolate --rerun-each=3", "--parallel=1 --rerun-each=3"])(
    "every run of a file starts with nothing mocked: bun test %s",
    async flags => {
      using dir = tempDir("rerun-each-starts-clean", {
        "dep.ts": `export const f = () => "real";`,
        "a.test.ts": `
          import { mock, test, vi } from "bun:test";
          import { f } from "./dep.ts";
          console.log(
            JSON.stringify({
              isFake: vi.isFakeTimers(),
              isNow: Date.now() > 1e12,
              env: process.env.STUBBED ?? null,
              global: typeof stubbed,
              f: f(),
            }),
          );
          await new Promise(resolve => setTimeout(resolve, 1));
          test("mocks", () => {
            vi.useFakeTimers({ now: 1000 });
            vi.stubEnv("STUBBED", "1");
            vi.stubGlobal("stubbed", 1);
            mock.module("./dep.ts", () => ({ f: () => "mocked" }));
          });
        `,
      });
      const { stdout, stderr, exitCode } = await runTests(String(dir), flags.split(" "), ["./a.test.ts"]);
      expect({
        loads: stdout
          .split("\n")
          .filter(line => line.startsWith("{"))
          .map(line => JSON.parse(line)),
        counts: stderr.match(/^ \d+ (pass|fail)$/gm),
        exitCode,
      }).toEqual({
        loads: Array(3).fill({ isFake: false, isNow: true, env: null, global: "undefined", f: "real" }),
        counts: [" 3 pass", " 0 fail"],
        exitCode: 0,
      });
    },
  );

  test.each(isolateFlags)("with %s, a leaked monitorEventLoopDelay() is disabled before next file", async isolate => {
    // The monitor is per thread while its histogram belongs to the file's
    // global. A file that enables it and never disables it used to leave the
    // monitor recording into the collected histogram of the retired global for
    // the rest of the run. Two things are observable from the next file: a
    // fresh histogram that reuses the freed cell receives the stale records,
    // and the next file's own enable() is a no-op because the monitor is still
    // marked enabled, so its histogram never records anything.
    const monitorFixtures = {
      "a-monitor.test.ts": `
        import { test, expect } from "bun:test";
        import { monitorEventLoopDelay } from "node:perf_hooks";
        test("leak an enabled monitor", () => {
          expect(monitorEventLoopDelay({ resolution: 1 }).enable()).toBe(true);
          // intentionally never calling disable()
        });
      `,
      "b-histogram.test.ts": `
        import { test, expect } from "bun:test";
        import { createHistogram, monitorEventLoopDelay } from "node:perf_hooks";
        test("previous file's monitor is gone and this file's own works", async () => {
          // Collect file A's histogram first so a decoy below lands in its cell.
          Bun.gc(true);
          const decoys = Array.from({ length: 8 }, () => createHistogram());

          const own = monitorEventLoopDelay({ resolution: 1 });
          expect(own.enable()).toBe(true);
          const deadline = Date.now() + 5000;
          while (own.count === 0 && Date.now() < deadline) {
            // Stall the loop, then yield so the monitor's timer can measure it.
            const until = Date.now() + 10;
            while (Date.now() < until) {}
            await Bun.sleep(2);
          }
          own.disable();

          expect(decoys.map(h => h.count)).toEqual(decoys.map(() => 0));
          expect(own.count).toBeGreaterThan(0);
        });
      `,
    };
    const files = ["./a-monitor.test.ts", "./b-histogram.test.ts"];

    using isolated = tempDir("isolate-event-loop-delay", monitorFixtures);
    const serial = await runTests(String(isolated), [isolate, "--timeout=10000"], files);
    expect(normalizeBunSnapshot(serial.stderr, isolated)).toContain("2 pass");
    expect(normalizeBunSnapshot(serial.stderr, isolated)).toContain("0 fail");
    expect(serial.exitCode).toBe(0);

    // One worker takes both files (scale-up gated) so the same sweep runs
    // between files inside a --parallel worker.
    using parallel = tempDir("isolate-event-loop-delay-parallel", monitorFixtures);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--parallel=2", "--timeout=10000", ...files],
      env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "60000" },
      cwd: String(parallel),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stderr, parallel)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, parallel)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  test("leaked subprocesses are killed for every isolated file, not just the first", async () => {
    using dir = tempDir("isolate-subprocess", {
      "a-spawn.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";
        test("leak a sleeper from file A", () => {
          const child = Bun.spawn({ cmd: [process.execPath, "-e", "setInterval(()=>{}, 1e6)"], stdout: "ignore", stderr: "ignore" });
          fs.writeFileSync(process.env.PID_FILE_A!, String(child.pid));
          expect(child.pid).toBeGreaterThan(0);
        });
      `,
      "b-spawn.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";
        test("leak a sleeper from file B", () => {
          const child = Bun.spawn({ cmd: [process.execPath, "-e", "setInterval(()=>{}, 1e6)"], stdout: "ignore", stderr: "ignore" });
          fs.writeFileSync(process.env.PID_FILE_B!, String(child.pid));
          expect(child.pid).toBeGreaterThan(0);
        });
      `,
      "c-check.test.ts": `
        import { test, expect } from "bun:test";
        import fs from "node:fs";
        const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
        test("both prior subprocesses were killed by isolation", async () => {
          const pidA = Number(fs.readFileSync(process.env.PID_FILE_A!, "utf8"));
          const pidB = Number(fs.readFileSync(process.env.PID_FILE_B!, "utf8"));
          // auto_killer sends SIGTERM at swap; allow a moment for the OS to reap.
          for (let i = 0; i < 50 && (isAlive(pidA) || isAlive(pidB)); i++) await Bun.sleep(20);
          expect(isAlive(pidA)).toBe(false);
          expect(isAlive(pidB)).toBe(false);
        });
      `,
    });

    const pidA = String(dir) + "/pid-a.txt";
    const pidB = String(dir) + "/pid-b.txt";

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./a-spawn.test.ts", "./b-spawn.test.ts", "./c-check.test.ts"],
      env: { ...bunEnv, PID_FILE_A: pidA, PID_FILE_B: pidB },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(normalizeBunSnapshot(stderr, dir)).toContain("3 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    expect(exitCode).toBe(0);
  });

  // Every file spawns a sleeper at module scope (outside any test or hook),
  // appends its pid to a shared log, and its test asserts that the sleepers
  // logged by the files that ran before it are gone. The first file's sleeper
  // is always killed; the third file is what proves the second file's
  // module-scope sleeper was killed at its isolation swap too. Holds in any
  // file order, so the same fixture covers a --parallel worker running
  // several files.
  const moduleScopeSpawnFile = `
    import { test, expect } from "bun:test";
    import fs from "node:fs";
    const log = process.env.PID_LOG!;
    const earlier = fs.readFileSync(log, "utf8").split("\\n").filter(Boolean).map(Number);
    const child = Bun.spawn({ cmd: [process.execPath, "-e", "setInterval(()=>{}, 1e6)"], stdout: "ignore", stderr: "ignore" });
    fs.appendFileSync(log, child.pid + "\\n");
    const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    test("module-scope sleepers of the files before this one were killed", async () => {
      // The swap sends SIGTERM; the sleeper may still be getting reaped.
      const deadline = Date.now() + 2_000;
      while (earlier.some(isAlive) && Date.now() < deadline) await Bun.sleep(10);
      expect(earlier.filter(isAlive)).toEqual([]);
    });
  `;

  test.each([
    ["--isolate", ["--isolate"], {}],
    // One worker takes all three files (scale-up gated), so the worker's
    // per-file swap is what has to kill the second and third sleepers.
    ["--parallel worker", ["--parallel=2"], { BUN_TEST_PARALLEL_SCALE_MS: "60000" }],
  ])("module-scope subprocesses are killed for every isolated file, not just the first (%s)", async (_, args, env) => {
    using dir = tempDir("isolate-module-scope-subprocess", {
      "a.test.ts": moduleScopeSpawnFile,
      "b.test.ts": moduleScopeSpawnFile,
      "c.test.ts": moduleScopeSpawnFile,
      "pids.txt": "",
    });
    const log = join(String(dir), "pids.txt");
    const loggedPids = () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
    try {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", ...args, "./a.test.ts", "./b.test.ts", "./c.test.ts"],
        env: { ...bunEnv, ...env, PID_LOG: log },
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(normalizeBunSnapshot(stderr, dir)).toContain("3 pass");
      expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
      expect(loggedPids()).toHaveLength(3);
      expect(exitCode).toBe(0);
    } finally {
      // Nothing swaps after the last file of a serial run, so its sleeper is
      // ours to kill, as is anything an unfixed runner leaked. On Windows they
      // are killed with the runner and their pids may already be reused.
      for (const pid of isWindows ? [] : loggedPids()) {
        try {
          process.kill(Number(pid));
        } catch {}
      }
    }
  });
});

// --isolate raises JSC's FTL warm-up threshold. JSC options are set once per
// process, by whoever initializes JSC first. The [install] hoist patterns are
// regexes, and compiling them while bunfig.toml loaded used to initialize JSC
// with the default options before `bun test` could pass its own.
describe.concurrent("bun test --isolate=modules", () => {
  const passes = async (files: Record<string, string>, pass: number, args: string[] = []) => {
    using dir = tempDir("isolate-modules", files);
    const names = Object.keys(files)
      .filter(name => name.includes(".test."))
      .map(name => "./" + name);
    const { stdout, stderr, exitCode } = await runTests(String(dir), ["--isolate=modules", ...args], names);
    expect(stderr).toContain(` ${pass} pass\n 0 fail\n`);
    expect(exitCode).toBe(0);
    return stdout;
  };

  test("what a file leaves open is closed, and what it put on globalThis is gone", async () => {
    await passes(fixtures, 2);
  });

  // onmessage, onerror and Error.prepareStackTrace are data properties to a script, with native code behind them. The
  // next file gets them back by a definition of the value they had, and that definition has to reach the native side.
  test("what a file stored in onmessage, onerror and Error.prepareStackTrace is gone for the next file", async () => {
    const stdout = await passes(
      {
        "a.test.js": `
          test("a", () => {
            Error.prepareStackTrace = () => "formatted by a";
            globalThis.onmessage = event => console.log("a's onmessage got " + event.data);
            globalThis.onerror = event => console.log("a's onerror got " + event.error);
          });
        `,
        "b.test.js": `
          test("b", () => {
            const lines = [new Error("of b").stack.split("\\n")[0], String(onmessage), String(onerror)];
            dispatchEvent(new MessageEvent("message", { data: "for nobody" }));
            dispatchEvent(new ErrorEvent("error", { error: "for nobody" }));
            globalThis.onmessage = event => lines.push("b's onmessage got " + event.data);
            dispatchEvent(new MessageEvent("message", { data: "for b" }));
            globalThis.onmessage = null;
            Error.prepareStackTrace = () => "formatted by b";
            lines.push(new Error("of b").stack);
            console.log(JSON.stringify(lines));
          });
        `,
      },
      2,
    );
    expect(stdout.split("\n").filter(line => line.startsWith("[") || line.includes(" got "))).toEqual([
      `["Error: of b","null","null","b's onmessage got for b","formatted by b"]`,
    ]);
  });

  test("a zlib stream that a file left in the middle of a write becomes idle", async () => {
    await passes(
      {
        "a.test.js": `
          test("a", () => {
            const zlib = require("node:zlib");
            zlib.left = zlib.createDeflate({ chunkSize: 4 << 20 });
            zlib.left.write(require("node:crypto").randomBytes(2 << 20));
          });
        `,
        "b.test.js": `
          test("b", async () => {
            const { left } = require("node:zlib");
            for (const deadline = performance.now() + 15_000; ; await new Promise(setImmediate)) {
              try { return left.reset(); }
              catch (error) { if (!left || performance.now() > deadline) throw error; }
            }
          }, 20_000);
        `,
      },
      2,
    );
  });

  test("Bun.main, import.meta.main, process.argv and Bun.argv name the running file", async () => {
    const file = `
      import { basename } from "node:path";
      test("names", () => {
        const args = process.argv.slice(1).map(arg => basename(arg)).join();
        console.log(basename(Bun.main), import.meta.main, args, Bun.argv === process.argv);
        process.argv.push("--left");
      });
    `;
    const files = { "a.test.js": file, "b.test.js": file };
    const stdout = await passes(files, 2);
    expect(stdout).toContain("a.test.js true a.test.js true\nb.test.js true b.test.js true\n");
  });

  test("a file that throws while it loads is reported once", async () => {
    using dir = tempDir("isolate-modules-throws", {
      "a.test.js": `throw new Error("a throws while it loads");`,
      "b.test.js": `test("b", () => {});`,
    });
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate=modules"], ["./a.test.js", "./b.test.js"]);
    expect(stderr.match(/^error: a throws while it loads$/gm)).toHaveLength(1);
    expect(stderr).toContain(" 1 pass\n 1 fail\n 1 error\n");
    expect(exitCode).toBe(1);
  });

  test("a file that never finishes loading is reported with the modules it is stuck on", async () => {
    using dir = tempDir("isolate-modules-stuck", {
      "a.test.js": `import "./stuck.js"; test("unreachable", () => {});`,
      "stuck.js": `await new Promise(() => {});`,
      "b.test.js": `test("b", () => {});`,
    });
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate=modules"], ["./a.test.js", "./b.test.js"]);
    expect(stderr).toMatch(/error: ".*a\.test\.js" never finished loading/);
    expect(stderr).toMatch(/note: unsettled top-level await in ".*stuck\.js"/);
    expect(stderr).toContain(" 1 pass\n 1 fail\n");
    expect(exitCode).toBe(1);
  });

  test("each file has its own modules, mocks and preloads", async () => {
    const file = (name: string, mock: string, dep: string) => `
      import { expect, test, vi } from "vitest";
      import { createRequire } from "node:module";
      ${mock}
      import { inc } from "./state.js";
      import { uses } from "./uses.js";
      test("${name}", async () => {
        expect([inc(), inc(), createRequire(import.meta.url)("./state.cjs").inc(), uses()]).toEqual([1, 2, 1, "${dep}"]);
        expect((await import("./state.js")).inc).toBe(inc);
        expect([globalThis.hookRuns, import.meta.main]).toEqual([1, true]);
      });
    `;
    await passes(
      {
        "state.js": `let n = 0; export const inc = () => ++n;`,
        "state.cjs": `let n = 0; exports.inc = () => ++n;`,
        "dep.js": `export const dep = () => "real";`,
        "uses.js": `import { dep } from "./dep.js"; export const uses = () => dep();`,
        "preload.js": `
          import { beforeAll } from "bun:test";
          let runs = 0;
          beforeAll(() => void (globalThis.hookRuns = ++runs));
        `,
        "a.test.js": file("a", `vi.mock("./dep.js", () => ({ dep: () => "mock" }));`, "mock"),
        "b.test.js": file("b", "", "real"),
      },
      2,
      ["--preload", "./preload.js"],
    );
  });

  test("what a file did to the builtins, process.env and the listeners of process is undone", async () => {
    await passes(
      {
        "a.test.js": `
          test("a", () => {
            globalThis.fetch = () => {}; globalThis.structuredClone = undefined; Array.prototype.last = function () {}; console.error = () => {};
            Date.now = () => 0; delete Math.random; Promise.prototype.then = function () {}; Response.prototype.json = () => {}; Bun.sleep = () => {};
            process.exit = () => {}; process.env.ADDED = "1"; process.env.PATH = "x"; process.on("exit", () => {}); Error.stackTraceLimit = 1;
            // What the undoing itself might use.
            Object.prototype.get = () => {}; Reflect.ownKeys = () => []; Object.defineProperty = () => {}; Map.prototype.get = () => {}; Array.prototype.push = () => {};
          });
        `,
        "b.test.js": `
          const isNative = fn => String(fn).includes("[native code]");
          test("b", () => {
            expect([fetch, structuredClone, console.error, Date.now, Math.random, Promise.prototype.then, Response.prototype.json, Bun.sleep,
              Reflect.ownKeys, Object.defineProperty, Map.prototype.get, Array.prototype.push].map(isNative)).not.toContain(false);
            expect(["last" in Array.prototype, "get" in {}, process.exit.name, process.env.ADDED, process.env.PATH === "x", process.listenerCount("exit"), Error.stackTraceLimit > 1])
              .toEqual([false, false, "exit", undefined, false, 0, true]);
          });
        `,
      },
      2,
    );
  });

  test("every file finds the builtins as the first one did, whatever the files before it did to them", async () => {
    const state = `JSON.stringify([
      typeof Math.max, Math.PI, "extra" in Array.prototype.map, Array.prototype.map.name, Array.prototype[0], Object.keys(Math), process.title === title,
      typeof Object.getOwnPropertyDescriptor(Map.prototype, "size").get, typeof Object.getOwnPropertyDescriptor(Set.prototype, "size").set, Symbol.iterator in Number.prototype, JSON[Symbol.toStringTag], Object.keys(Array.prototype),
      Object.getOwnPropertyDescriptor(URL.prototype, "href").get.name, Reflect.ownKeys(Date).length, Reflect.ownKeys(Date.now).join(), typeof Bun.inspect,
    ])`;
    const change = [
      `delete Math.max; Array.prototype.map.extra = 1; Array.prototype[0] = "zero"; process.title = "changed";`,
      `Math.max = 1; Math.added = 1; Object.defineProperty(Set.prototype, "size", { set() {} }); delete Array.prototype.map.name; Number.prototype[Symbol.iterator] = function* () {};`,
      `Object.defineProperty(Map.prototype, "size", { value: 1 }); Object.defineProperty(URL.prototype, "href", { get() {} }); Date.now.extra = Date.extra = 1;`,
      `delete JSON[Symbol.toStringTag]; delete Math.max; Math.max = () => 0; Array.prototype.extra = 1; Bun.inspect = 1;`,
      ``,
    ];
    const files = Object.fromEntries(
      change.map((code, i) => [
        `${i}.test.js`,
        `const { title } = process; test("${i}", () => { console.log(${state}); ${code} });`,
      ]),
    );
    const lines = (await passes(files, change.length)).split("\n").filter(line => line.startsWith("["));
    expect(lines).toEqual(Array(change.length).fill(lines[0]));
    expect(JSON.parse(lines[0]).slice(0, 5)).toEqual(["function", Math.PI, false, "map", null]);
  });

  test("what a file defines without \`configurable\` is undone too", async () => {
    const state = `JSON.stringify(["fixed" in Array.prototype, "fixedGlobal" in globalThis, typeof Math.min, Object.getOwnPropertyDescriptor(Math, "min").configurable, "after" in Array.prototype])`;
    const files = {
      "a.test.js": `test("a", () => {
        console.log(${state});
        Object.defineProperty(Array.prototype, "fixed", { value: 1 });
        Array.prototype.after = 1;
        Object.defineProperty(globalThis, "fixedGlobal", { value: 1 });
        Object.defineProperty(Math, "min", { value: 1, writable: false, configurable: false });
      });`,
      "b.test.js": `test("b", () => { console.log(${state}); });`,
    };
    const lines = (await passes(files, 2)).split("\n").filter(line => line.startsWith("["));
    expect(lines).toEqual(Array(2).fill(JSON.stringify([false, false, "function", true, false])));
  });

  test("restores a global that a file redefined as writable but not configurable, and the properties after it", async () => {
    const state = `JSON.stringify([fetch.name, Object.getOwnPropertyDescriptor(globalThis, "fetch").configurable, "addedLater" in globalThis])`;
    const files = {
      "a.test.js": `test("a", () => {
        console.log(${state});
        Object.defineProperty(globalThis, "fetch", { value: function stub() {}, writable: true, configurable: false });
        globalThis.addedLater = 1;
      });`,
      "b.test.js": `test("b", () => { console.log(${state}); });`,
    };
    const lines = (await passes(files, 2)).split("\n").filter(line => line.startsWith("["));
    expect(lines).toEqual(Array(2).fill(JSON.stringify(["fetch", true, false])));
  });

  test("keeps what node:perf_hooks and node:worker_threads add to the builtins when they load", async () => {
    const file = `
      import "node:perf_hooks";
      import "node:worker_threads";
      test("reads the additions", () => {
        const { timerify, eventLoopUtilization, nodeTiming } = performance;
        // The native close() has no parameters.
        console.log(JSON.stringify([typeof timerify, typeof eventLoopUtilization, typeof nodeTiming, MessagePort.prototype.close.length]));
      });
    `;
    const lines = (await passes({ "a.test.js": file, "b.test.js": file }, 2))
      .split("\n")
      .filter(line => line.startsWith("["));
    expect(lines).toEqual(Array(2).fill(JSON.stringify(["function", "function", "object", 1])));
  });

  // If this fails, load the module before the snapshot in src/js/internal/test/globals.ts.
  test("no other builtin module patches a global class when it loads", async () => {
    const files = {
      "a.test.js": `test("loads every builtin module", () => {
        const objects = Object.getOwnPropertyNames(globalThis)
          .map(name => Object.getOwnPropertyDescriptor(globalThis, name).value)
          .filter(value => typeof value === "function")
          .flatMap(value => [value, value.prototype])
          .filter(object => object != null);
        const functionsOf = object =>
          new Map(
            Reflect.ownKeys(object).map(key => {
              const { value, get, set } = Object.getOwnPropertyDescriptor(object, key);
              return [key, [typeof value === "function" ? value : undefined, get, set]];
            }),
          );
        const before = objects.map(functionsOf);
        const patched = [];
        for (const id of require("node:module").builtinModules) {
          if (/^bun|^_|^(wasi|repl|inspector|trace_events)/.test(id)) continue;
          require(id);
          objects.forEach((object, i) => {
            for (const [key, functions] of functionsOf(object)) {
              if (functions.some((fn, j) => fn !== before[i].get(key)?.[j]) || !before[i].has(key)) patched.push(id + ": " + String(key));
              before[i].set(key, functions);
            }
          });
        }
        console.log(JSON.stringify(patched));
      });`,
    };
    expect(
      (await passes(files, 1, isASAN ? [`--timeout=${isolationTimeout}`] : []))
        .split("\n")
        .filter(line => line.startsWith("[")),
    ).toEqual(["[]"]);
  });

  test("Module._cache is the running file's require.cache", async () => {
    const file = `
      const Module = require("node:module");
      test("evicts a module", () => {
        const path = require.resolve("./counter.cjs");
        const first = require(path);
        const isCached = path in Module._cache;
        delete Module._cache[path];
        console.log(JSON.stringify([Module._cache === require.cache, isCached, require(path) === first]));
      });
    `;
    const files = { "counter.cjs": `module.exports = {};`, "a.test.js": file, "b.test.js": file };
    const lines = (await passes(files, 2)).split("\n").filter(line => line.startsWith("["));
    expect(lines).toEqual(Array(2).fill(JSON.stringify([true, true, false])));
  });

  test("process.mainModule is the running file's module", async () => {
    const file = `test("reads it", () => { console.log(JSON.stringify([process.mainModule === module, require.main === module])); });`;
    const files = {
      "a.test.mjs": `test("reads it", () => { console.log(JSON.stringify([process.mainModule])); });`,
      "b.test.cjs": file,
      "c.test.cjs": file,
    };
    const lines = (await passes(files, 3)).split("\n").filter(line => line.startsWith("["));
    expect(lines).toEqual(["[null]", "[true,true]", "[true,true]"]);
  });

  test("the global object and the builtin modules are the same for every file", async () => {
    const files = {
      "a.test.js": `import fs from "node:fs"; test("a", () => { fs.arrayOfA = Array; });`,
      "b.test.js": `import fs from "node:fs"; test("b", () => { console.log(fs.arrayOfA === Array); });`,
    };
    expect(await passes(files, 2)).toContain("true\n");
    using dir = tempDir("isolate-global", files);
    expect((await runTests(String(dir), ["--isolate"], ["./a.test.js", "./b.test.js"])).stdout).toContain("false\n");
  });

  test("a file runs the code that was compiled for the files before it", async () => {
    const hot = (name: string) => `
      import { noInline, numberOfDFGCompiles } from "bun:jsc";
      import { esm } from "./hot.js";
      import cjs from "./hot.cjs";
      test("${name}", () => {
        console.log("${name}", numberOfDFGCompiles(esm) > 0, numberOfDFGCompiles(cjs) > 0);
        for (const fn of [esm, cjs]) {
          // Inlined into this function, it would never be compiled on its own.
          noInline(fn);
          const deadline = Date.now() + 20_000;
          while (!numberOfDFGCompiles(fn) && Date.now() < deadline) for (let i = 0; i < 500; i++) fn(i);
        }
      }, 30_000);
    `;
    const files = {
      "hot.js": `export function esm(x) { return x * 2 + 1; }`,
      "hot.cjs": `module.exports = function cjs(x) { return x * 2 + 1; };`,
      "a.test.js": hot("a"),
      // The code is kept although no module of this file uses it.
      "b.test.js": `test("b", () => { Bun.gc(true); Bun.gc(true); });`,
      "c.test.js": hot("c"),
    };
    expect(await passes(files, 3)).toContain("a false false\nc true true\n");
    // But not forever, or every test file's own code would pile up: the last 8 files' graphs and the running one's.
    const { "c.test.js": _, ...many }: Record<string, string> = files;
    for (let i = 0; i < 10; i++) many[`b${i}.test.js`] = files["b.test.js"];
    many["count.test.ts"] = `
      import { generateHeapSnapshotForDebugging } from "bun:jsc";
      ${Heap}
      test("count", () => {
        const held = new Heap().pathsTo("ModuleGraph").filter(path => path === "root(StrongHandles) ModuleGraph");
        console.log("graphs", held.length);
      }, 120_000); // A heap snapshot takes 20 s on a busy debug build.
    `;
    expect(await passes(many, 13)).toContain("graphs 9\n");
    using dir = tempDir("isolate-global-code", files);
    const { stdout } = await runTests(String(dir), ["--isolate"], ["./a.test.js", "./b.test.js", "./c.test.js"]);
    expect(stdout).toContain("a false false\nc false false\n");
  });

  test("with --parallel", async () => {
    const file = (name: string) => `
      import { inc } from "./state.js";
      test("${name}", () => { expect([inc(), globalThis.leaked]).toEqual([1, undefined]); globalThis.leaked = "${name}"; });
    `;
    const files: Record<string, string> = { "state.js": `let n = 0; export const inc = () => ++n;` };
    for (let i = 0; i < 6; i++) files[`${i}.test.js`] = file(String(i));
    await passes(files, 6, ["--parallel=2"]);
  });

  test("another value is an error", async () => {
    using dir = tempDir("isolate-value", fixtures);
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate=nothing"]);
    expect(stderr).toContain(`--isolate expects "global" or "modules", received "nothing"`);
    expect(exitCode).toBe(1);
  });
});

test.concurrent("--isolate: JSC options survive a bunfig.toml with an install hoist pattern", async () => {
  using dir = tempDir("isolate-bunfig-hoist-pattern", {
    "bunfig.toml": `[install]\nhoistPattern = ["*eslint*"]\n`,
    "a.test.ts": `
      import { test, expect } from "bun:test";
      test("passes", () => {
        expect(1).toBe(1);
      });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "./a.test.ts"],
    env: { ...bunEnv, BUN_JSC_dumpOptions: "2" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const threshold = stderr.split("\n").find(line => line.includes("thresholdForFTLOptimizeAfterWarmUp="));
  expect(threshold?.trim()).toBe("thresholdForFTLOptimizeAfterWarmUp=1000000");
  expect(normalizeBunSnapshot(stderr, dir)).toContain("1 pass");
  expect(exitCode).toBe(0);
});

// The eviction test below proves the SourceProvider cache is active (control:
// b sees stale v1 → cache hit) and that delete require.cache evicts it
// (treatment: b sees fresh v2). A/B timing was removed as flaky; this is the
// deterministic behavioral proof.
test.concurrent("--isolate: delete require.cache evicts the SourceProvider cache", async () => {
  const sharedV1 = `export const v = "v1";\n`;
  const sharedV2 = `export const v = "v2";\n`;
  const aBody = (doDelete: boolean) => `
    import { test, expect } from "bun:test";
    import { writeFileSync } from "node:fs";
    test("a sees v1 then rewrites", async () => {
      const { v } = await import("./shared.ts");
      expect(v).toBe("v1");
      ${doDelete ? `delete require.cache[require.resolve("./shared.ts")];` : ``}
      writeFileSync(new URL("./shared.ts", import.meta.url), ${JSON.stringify(sharedV2)});
    });
  `;
  const bBody = (expected: "v1" | "v2") => `
    import { test, expect } from "bun:test";
    test("b sees ${expected}", async () => {
      const { v } = await import("./shared.ts");
      expect(v).toBe("${expected}");
    });
  `;

  // Control (without delete) and treatment (with delete) are independent — run
  // both subprocesses in parallel.
  await Promise.all([
    // Control: without delete, the SourceProvider cache returns the v1 provider
    // even though the file on disk is now v2.
    (async () => {
      using dir = tempDir("isolate-spcache-evict-ctrl", {
        "shared.ts": sharedV1,
        "a.test.ts": aBody(false),
        "b.test.ts": bBody("v1"),
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--isolate", "./a.test.ts", "./b.test.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("2 pass");
      expect(stderr).toContain("0 fail");
      expect(exitCode).toBe(0);
    })(),
    // With delete: the cache entry is evicted, so b's import re-transpiles and
    // sees v2 from disk.
    (async () => {
      using dir = tempDir("isolate-spcache-evict", {
        "shared.ts": sharedV1,
        "a.test.ts": aBody(true),
        "b.test.ts": bBody("v2"),
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--isolate", "./a.test.ts", "./b.test.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("2 pass");
      expect(stderr).toContain("0 fail");
      expect(exitCode).toBe(0);
    })(),
  ]);
});

test.concurrent("--isolate: SourceProvider cache covers CommonJS modules", async () => {
  const sharedV1 = `module.exports = { v: "v1" };\n`;
  const sharedV2 = `module.exports = { v: "v2" };\n`;
  const aBody = (doDelete: boolean) => `
    const { test, expect } = require("bun:test");
    const { writeFileSync } = require("node:fs");
    const path = require("node:path");
    test("a sees v1 then rewrites", () => {
      const { v } = require("./shared.cjs");
      expect(v).toBe("v1");
      globalThis.__a_ran = true;
      ${doDelete ? `delete require.cache[require.resolve("./shared.cjs")];` : ``}
      writeFileSync(path.join(__dirname, "shared.cjs"), ${JSON.stringify(sharedV2)});
    });
  `;
  const bBody = (expected: "v1" | "v2") => `
    const { test, expect } = require("bun:test");
    test("b sees ${expected}", () => {
      // Under --isolate, a's global is gone; if b sees ${expected === "v1" ? "stale " : ""}v
      // it must be from the VM-level SourceProvider cache, not require.cache.
      expect(globalThis.__a_ran).toBeUndefined();
      const { v } = require("./shared.cjs");
      expect(v).toBe("${expected}");
    });
  `;
  // Same shared.cjs imported as ESM (import-CJS-from-ESM path).
  const cBody = (expected: "v1" | "v2") => `
    import { test, expect } from "bun:test";
    test("c (esm import of cjs) sees ${expected}", async () => {
      const mod = await import("./shared.cjs");
      expect(mod.default.v).toBe("${expected}");
    });
  `;

  // Control and treatment are independent — run both subprocesses in parallel.
  await Promise.all([
    // Control: without delete, the cached Program-type SourceProvider is reused
    // across files for both require() and import-of-CJS, so b and c see stale v1.
    (async () => {
      using dir = tempDir("isolate-spcache-cjs-ctrl", {
        "shared.cjs": sharedV1,
        "a.test.cjs": aBody(false),
        "b.test.cjs": bBody("v1"),
        "c.test.ts": cBody("v1"),
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--isolate", "./a.test.cjs", "./b.test.cjs", "./c.test.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("3 pass");
      expect(stderr).toContain("0 fail");
      expect(exitCode).toBe(0);
    })(),
    // With delete: b and c re-transpile and see v2.
    (async () => {
      using dir = tempDir("isolate-spcache-cjs", {
        "shared.cjs": sharedV1,
        "a.test.cjs": aBody(true),
        "b.test.cjs": bBody("v2"),
        "c.test.ts": cBody("v2"),
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--isolate", "./a.test.cjs", "./b.test.cjs", "./c.test.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toContain("3 pass");
      expect(stderr).toContain("0 fail");
      expect(exitCode).toBe(0);
    })(),
  ]);
});

test.concurrent("--isolate: SourceProvider cache covers node_modules .mjs and type:commonjs packages", async () => {
  // Regression: insert was gated on tag == JavaScript || PackageJSONTypeModule,
  // so .mjs files from `"type":"module"` packages and .ts from `"type":"commonjs"`
  // packages (PackageJSONTypeCommonJS / ESM tags) bypassed the cache and were
  // re-transpiled on every isolated file. This test proves both now cache by
  // showing files 2-3 see stale v1 after file 1 rewrites disk to v2.
  const mkEsmPkg = (v: string) => `export const v = "${v}";\n`;
  const mkCjsPkg = (v: string) => `export const v: string = "${v}";\n`;
  const aBody = `
    import { test, expect } from "bun:test";
    import { writeFileSync } from "node:fs";
    import * as path from "node:path";
    import { v as esm } from "fake-esm-pkg";
    import { v as cjs } from "fake-cjs-pkg";
    test("a", () => {
      expect(esm).toBe("v1");
      expect(cjs).toBe("v1");
      globalThis.__a_ran = true;
      writeFileSync(path.join(process.cwd(), "node_modules/fake-esm-pkg/index.mjs"), ${JSON.stringify(mkEsmPkg("v2"))});
      writeFileSync(path.join(process.cwd(), "node_modules/fake-cjs-pkg/index.ts"), ${JSON.stringify(mkCjsPkg("v2"))});
    });
  `;
  const bcBody = (name: string) => `
    import { test, expect } from "bun:test";
    import { v as esm } from "fake-esm-pkg";
    import { v as cjs } from "fake-cjs-pkg";
    test("${name}", () => {
      expect(globalThis.__a_ran).toBeUndefined();
      expect(esm).toBe("v1");
      expect(cjs).toBe("v1");
    });
  `;

  using dir = tempDir("isolate-spcache-nodemod", {
    "node_modules/fake-esm-pkg/package.json": JSON.stringify({
      name: "fake-esm-pkg",
      type: "module",
      main: "./index.mjs",
    }),
    "node_modules/fake-esm-pkg/index.mjs": mkEsmPkg("v1"),
    "node_modules/fake-cjs-pkg/package.json": JSON.stringify({
      name: "fake-cjs-pkg",
      type: "commonjs",
      main: "./index.ts",
    }),
    "node_modules/fake-cjs-pkg/index.ts": mkCjsPkg("v1"),
    "a.test.ts": aBody,
    "b.test.ts": bcBody("b"),
    "c.test.ts": bcBody("c"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "./a.test.ts", "./b.test.ts", "./c.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("3 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

test.concurrent("--isolate: cached SourceProvider's module_info rebuilds correct exports", async () => {
  // A wide module so the printer-generated module_info has thousands of
  // export entries. Under --isolate, file b hits the SourceProvider cache and
  // rebuilds JSModuleRecord from the cached module_info (Bun__analyzeTranspiledModule)
  // instead of re-parsing. If the record is wrong, named imports would be
  // undefined or the count would mismatch. The names are long enough that the
  // record's string table passes 64 KB and stores its offsets as u32.
  const N = 2000;
  const P = Buffer.alloc(40, "p").toString();
  let big = "";
  for (let i = 0; i < N; i++) big += `export function f${i}${P}(x){return x+${i};}\n`;
  big += `export const COUNT = ${N};\n`;

  const tBody = (name: string) => `
    import { test, expect } from "bun:test";
    import { f0${P}, f1${P}, f${N - 1}${P}, COUNT } from "./big";
    import * as all from "./big";
    test("${name}", () => {
      expect(f0${P}(1)).toBe(1);
      expect(f1${P}(1)).toBe(2);
      expect(f${N - 1}${P}(1)).toBe(${N});
      expect(COUNT).toBe(${N});
      expect(Object.keys(all).length).toBe(${N + 1});
    });
  `;

  using dir = tempDir("isolate-module-info", {
    "big.ts": big,
    "a.test.ts": tBody("a"),
    "b.test.ts": tBody("b"),
    "c.test.ts": tBody("c"),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "./a.test.ts", "./b.test.ts", "./c.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("3 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

// JSC caches the unlinked code of 2,000 sources unless it's given room for more, hence 2,200 modules.
// Pruning also only keeps the last 10 s of additions, and on debug or ASAN builds one file can take longer to load.
test
  .skipIf(isDebug || isASAN)
  .concurrent(
    "--isolate: code is generated once for the modules every file loads, however many there are",
    async () => {
      const count = 2200;
      const files: Record<string, string> = { "all.js": "" };
      for (let i = 0; i < count; i++) {
        files[`modules/${i}.js`] = `export const v${i} = ${i};\n`;
        files["all.js"] += `import "./modules/${i}.js";\n`;
      }
      for (const name of ["a", "b", "c"]) {
        files[`${name}.test.js`] = `
      import "./all.js";
      import { writeSync } from "node:fs";
      writeSync(2, "<loaded>\\n");
      test("${name}", () => {});
    `;
      }
      using dir = tempDir("isolate-code-cache", files);
      const { stderr, exitCode } = await runTests(
        String(dir),
        ["--isolate"],
        ["./a.test.js", "./b.test.js", "./c.test.js"],
        {
          ...bunEnv,
          BUN_JSC_reportBytecodeCompileTimes: "1",
        },
      );
      const [a, , c] = stderr.split("<loaded>\n").map(part => part.match(/^Compiled #/gm)?.length ?? 0);
      expect(a).toBeGreaterThanOrEqual(count);
      expect(c).toBeLessThan(count / 10);
      expect(stderr).toContain("3 pass");
      expect(exitCode).toBe(0);
    },
  );

test.concurrent(
  "--isolate: cached module_info handles `import * as ns; export { ns }` as a Namespace export",
  async () => {
    // The zod pattern: re-exporting a namespace import binding. Bun's module_info
    // must record this as a [Namespace] export entry (not [Local]) so the cached
    // analyze result matches JSC's ModuleAnalyzer. The debug build's
    // fallbackParse diff would print "BEGIN analyzeTranspiledModule" + a DIFF
    // and assert if they disagree.
    using dir = tempDir("isolate-ns-reexport", {
      "external.ts": `export const a = 1;\nexport const b = 2;\n`,
      "re.ts": `import * as ns from "./external";\nexport { ns };\nexport default ns;\nexport * from "./external";\n`,
      "t1.test.ts": `import {test,expect} from "bun:test";
import { ns } from "./re";
import def, * as all from "./re";
test("t1", () => {
  (globalThis as any).__t1_ran = true;
  expect(ns.a).toBe(1);
  expect(def.b).toBe(2);
  expect(all.ns.a).toBe(1);
  expect(all.a).toBe(1);
  expect(Object.keys(ns).sort()).toEqual(["a","b"]);
});
`,
      "t2.test.ts": `import {test,expect} from "bun:test";
import { ns } from "./re";
test("t2", () => {
  // Isolation sentinel: system bun ignores --isolate, so t2 would see t1's
  // global mutation and fail here. Ensures this test depends on --isolate.
  expect((globalThis as any).__t1_ran).toBeUndefined();
  expect(ns.a).toBe(1);
  expect(ns.b).toBe(2);
});
`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./t1.test.ts", "./t2.test.ts"],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("BEGIN analyzeTranspiledModule");
    expect(stderr).not.toContain("DIFF:");
    expect(stderr).toContain("2 pass");
    expect(stderr).toContain("0 fail");
    expect(exitCode).toBe(0);
  },
);

test.concurrent("--isolate: leaked AbortSignal.timeout does not fire in next file", async () => {
  using dir = tempDir("isolate-abort-timeout", {
    "a-leak.test.ts": `
      import { test, expect } from "bun:test";
      import { writeFileSync } from "fs";
      test("leak AbortSignal.timeout", () => {
        const s = AbortSignal.timeout(100);
        s.addEventListener("abort", () => writeFileSync(process.env.FIRE_FILE!, "fired"));
        // Keep the signal reachable so it isn't GC'd before the timer would
        // have fired.
        (globalThis as any).__abort_signal = s;
        (globalThis as any).__a_ran = true;
        expect(s.aborted).toBe(false);
      });
    `,
    "b-check.test.ts": `
      import { test, expect } from "bun:test";
      import { existsSync } from "fs";
      test("AbortSignal from prior file did not fire here", async () => {
        // Prove this file is isolated from a (fails under USE_SYSTEM_BUN=1).
        expect((globalThis as any).__a_ran).toBeUndefined();
        for (let i = 0; i < 30; i++) {
          if (existsSync(process.env.FIRE_FILE!)) break;
          await Bun.sleep(20);
        }
        expect(existsSync(process.env.FIRE_FILE!)).toBe(false);
      });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "./a-leak.test.ts", "./b-check.test.ts"],
    env: { ...bunEnv, FIRE_FILE: String(dir) + "/fired.txt" },
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("2 pass");
  expect(stderr).toContain("0 fail");
  expect(exitCode).toBe(0);
});

// The swap sweeps what exists AT the file boundary. Work a finished file left
// in flight lands later, while the next file runs: a thread-pool job settles a
// promise of the retired realm, a child the swap killed reports its exit. The
// finished file's continuation must not run then. Before the fence it did, and
// whatever it created (a setInterval, a Bun.serve, a child process, a chdir)
// was adopted by the running file.
describe.concurrent("--isolate: a finished file's late completions do not run in the next file", () => {
  const lateFixtures = {
    "a-late.test.ts": `
      import { test, expect } from "bun:test";
      import { existsSync, writeFileSync } from "node:fs";
      import { tmpdir } from "node:os";
      import { join } from "node:path";

      const dir = import.meta.dir;

      test("leaks a thread-pool chain and a child with onExit", () => {
        // Each turn hops through the thread pool, so the chain is always mid-flight
        // at the swap. It only acts once b-late.test.ts says it is running.
        (async () => {
          while (!existsSync(join(dir, "b-running"))) {
            await Bun.password.hash("pw", { algorithm: "bcrypt", cost: 4 });
          }
          process.chdir(tmpdir());
          const server = Bun.serve({ port: 0, fetch: () => new Response("served by dead A") });
          writeFileSync(join(dir, "a-acted"), String(server.port));
        })();

        // Killed by the swap; its exit lands while B runs.
        Bun.spawn({
          cmd: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
          stdio: ["ignore", "ignore", "ignore"],
          onExit() {
            writeFileSync(join(dir, "a-onexit"), "");
          },
        });

        expect(existsSync(join(dir, "b-running"))).toBe(false);
      });
    `,
    "b-late.test.ts": `
      import { test, expect } from "bun:test";
      import { existsSync, realpathSync, writeFileSync } from "node:fs";
      import { join } from "node:path";

      const dir = import.meta.dir;

      test("sees nothing from A", async () => {
        writeFileSync(join(dir, "b-running"), "");
        // Turn the event loop through the thread pool so A's pending job (and
        // its killed child's exit) get every chance to land here.
        for (let i = 0; i < 40 && !existsSync(join(dir, "a-acted")); i++) {
          await Bun.password.hash("pw", { algorithm: "bcrypt", cost: 4 });
        }
        expect({
          acted: existsSync(join(dir, "a-acted")),
          onExit: existsSync(join(dir, "a-onexit")),
          cwd: realpathSync("."),
        }).toEqual({
          acted: false,
          onExit: false,
          cwd: realpathSync(dir),
        });
      });
    `,
  };
  const files = ["./a-late.test.ts", "./b-late.test.ts"];

  test("--isolate", async () => {
    using dir = tempDir("isolate-late", lateFixtures);
    const { stderr, exitCode } = await runTests(String(dir), ["--isolate"], files);
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    if (exitCode !== 0) expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  // One worker takes both files (scale-up gated), so the same fence applies
  // between files inside a --parallel worker.
  test("--parallel", async () => {
    using dir = tempDir("isolate-late-parallel", lateFixtures);
    const { stderr, exitCode } = await runTests(String(dir), ["--parallel=2"], files, {
      ...bunEnv,
      BUN_TEST_PARALLEL_SCALE_MS: "60000",
    });
    expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
    expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
    if (exitCode !== 0) expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  // A FinalizationRegistry cleanup that a finished file created reaches none of
  // the checks above: JSC calls it directly from a DeferredWorkTimer job, not
  // through a microtask, a Job or run_callback. The cleanup ran in the retired
  // realm while a later file executed, and an error it threw was charged to
  // that later file (which then lost its remaining tests to "Cannot call test()
  // after the test run has completed"). The retired realm now reports its
  // script execution as stopped, so Bun drops the job, as JSC's own
  // DeferredWorkTimer::doWork does for a stopped realm.
  test.each(isolateFlags)(
    "%s: a finished file's FinalizationRegistry cleanup does not run in the next file",
    async isolate => {
      using dir = tempDir("isolate-finalization-registry", {
        "a-registry.test.ts": `
        import { test, expect } from "bun:test";
        import { existsSync, writeFileSync } from "node:fs";
        import { join } from "node:path";

        const dir = import.meta.dir;
        // The cleanup only acts once b-registry.test.ts says it is running, and it
        // registers fresh garbage each time, so this registry has dead entries at
        // every collection for as long as its realm is alive.
        const registry = new FinalizationRegistry(() => {
          if (existsSync(join(dir, "b-running"))) writeFileSync(join(dir, "a-acted"), "");
          registry.register({}, 0);
        });

        test("registers objects that die at once", () => {
          for (let i = 0; i < 200; i++) registry.register({ i }, i);
          expect(existsSync(join(dir, "b-running"))).toBe(false);
        });
      `,
        "b-registry.test.ts": `
        import { test, expect } from "bun:test";
        import { existsSync, writeFileSync } from "node:fs";
        import { join } from "node:path";

        const dir = import.meta.dir;
        writeFileSync(join(dir, "b-running"), "");

        test("A's FinalizationRegistry cleanup does not run here", async () => {
          // Collect, then round-trip the thread pool, so a cleanup A left queued gets
          // every chance to land here.
          for (let i = 0; i < 20 && !existsSync(join(dir, "a-acted")); i++) {
            Bun.gc(true);
            await Bun.password.hash("pw", { algorithm: "bcrypt", cost: 4 });
          }
          expect(existsSync(join(dir, "a-acted"))).toBe(false);
        });
      `,
      });
      const { stderr, exitCode } = await runTests(
        String(dir),
        [isolate, "--timeout=30000"],
        ["./a-registry.test.ts", "./b-registry.test.ts"],
        // A collects between its last drain and the swap, which is when the cleanup it
        // leaves behind is queued. Natural GC timing does that only sometimes.
        { ...bunEnv, BUN_JSC_collectContinuously: "1" },
      );
      expect(normalizeBunSnapshot(stderr, dir)).toContain("2 pass");
      expect(normalizeBunSnapshot(stderr, dir)).toContain("0 fail");
      if (exitCode !== 0) expect(stderr).toBe("");
      expect(exitCode).toBe(0);
    },
  );
});

// Each of these leaked handles used to pin its test file's ENTIRE global
// object (and therefore the file's module graph) for the rest of a
// `bun test --isolate` run, growing memory by one full global per file:
//
// - fs.watch: isolation teardown called FSWatcher.detach(), which never drops
//   the initial pending_activity_count ref, so hasPendingActivity() stayed
//   true forever and the GC could never collect the wrapper or its cached
//   listener closure.
// - Bun.serve: the swap blind-closed the listen socket at the uws layer; the
//   Server object never learned, kept hasListener() true, and its strong
//   js_value (fetch handler closure) pinned the global.
// - setTimeout/setInterval: generation-stale timers only self-cancelled when
//   they FIRED, so a module-scope long timer held a Strong on its wrapper
//   until the deadline (effectively forever for hour-scale timers).
// - AbortSignal.timeout with an abort listener: the swap unlinked the native
//   timer but left the signal believing it still had one, and the GC keeps a
//   pending timeout signal's wrapper (hence its listener, hence the global)
//   alive for as long as the signal says so. Same story when the timer sat in
//   the fake-timer heap of a file that never called useRealTimers().
// - mock()/spyOn()/mock.module()/Bun.plugin: the global's own mock-tracking
//   sets and plugin callback lists were held through Strong handles, so any
//   file that created a mock or registered a plugin formed an uncollectable
//   root -> realm object -> global cycle (#31771's linear growth in practice).
// - monitorEventLoopDelay().enable(): the per-thread monitor holds the file's
//   histogram. It is disabled at the swap and only ever holds the histogram
//   weakly, so an enabled monitor must not keep the file's global alive.
//
// Each fixture runs 8 isolated files that leak one handle apiece, forces a
// full GC, and counts live GlobalObject cells. Pinned globals accumulate
// (the last file sees 8); collectable ones plateau (current + a lagging one
// or two).
describe.concurrent("--isolate: collects globals pinned by leaked handles", () => {
  const LEAK_FILE_COUNT = 8;

  function makeLeakFixture(dirt: string): Record<string, string> {
    const files: Record<string, string> = {};
    for (let i = 1; i <= LEAK_FILE_COUNT; i++) {
      files[`file_${i}.test.js`] = `
        import { test, expect } from "bun:test";
        import { heapStats } from "bun:jsc";
        ${dirt}
        test("leak-${i}", () => {
          Bun.gc(true);
          Bun.gc(true);
          const globals = heapStats().objectTypeCounts.GlobalObject ?? 0;
          console.log("GLOBALS=" + globals);
          expect(globals).toBeGreaterThan(0);
        });
      `;
    }
    return files;
  }

  async function maxLiveGlobals(dir: string): Promise<number> {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate"],
      env: bunEnv,
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(`${LEAK_FILE_COUNT} pass`);
    expect(exitCode).toBe(0);
    const counts = [...stdout.matchAll(/GLOBALS=(\d+)/g)].map(m => Number(m[1]));
    expect(counts).toHaveLength(LEAK_FILE_COUNT);
    return Math.max(...counts);
  }

  test("fs.watch left open", async () => {
    using dir = tempDir(
      "isolate-leak-watch",
      makeLeakFixture(`
        import fs from "node:fs";
        const watcher = fs.watch(import.meta.dir, () => {});
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("Bun.serve left running", async () => {
    using dir = tempDir(
      "isolate-leak-serve",
      makeLeakFixture(`
        const server = Bun.serve({ port: 0, fetch: () => new Response("x") });
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("long setTimeout/setInterval left pending", async () => {
    using dir = tempDir(
      "isolate-leak-timers",
      makeLeakFixture(`
        setTimeout(() => {}, 3_600_000);
        setInterval(() => {}, 3_600_000);
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("AbortSignal.timeout with an abort listener left pending", async () => {
    using dir = tempDir(
      "isolate-leak-abort-timeout",
      makeLeakFixture(`
        AbortSignal.timeout(3_600_000).addEventListener("abort", () => {});
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("AbortSignal.timeout with an abort listener left pending in a fake-timer heap", async () => {
    using dir = tempDir(
      "isolate-leak-abort-timeout-fake",
      makeLeakFixture(`
        import { vi } from "bun:test";
        vi.useFakeTimers();
        AbortSignal.timeout(3_600_000).addEventListener("abort", () => {});
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("mock(), spyOn() and mock.module() left registered", async () => {
    using dir = tempDir(
      "isolate-leak-mocks",
      makeLeakFixture(`
        import { mock, spyOn } from "bun:test";
        const fn = mock(() => 1);
        fn();
        spyOn(console, "warn");
        mock.module("./mocked-dep", () => ({ default: 1 }));
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("a module mock that was removed while its module was being loaded", async () => {
    using dir = tempDir("isolate-leak-evicted-mock", {
      ...makeLeakFixture(`
        import { vi } from "bun:test";
        const called = Promise.withResolvers();
        vi.doMock("./mocked-dep.js", async () => (vi.doUnmock("./mocked-dep.js"), called.resolve(), await new Promise(() => {})));
        void import("./imports-mocked-dep.js");
        await called.promise;
      `),
      "mocked-dep.js": `export default 0;`,
      "imports-mocked-dep.js": `import "./mocked-dep.js";`,
    });
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("Bun.plugin left registered", async () => {
    using dir = tempDir(
      "isolate-leak-plugin",
      makeLeakFixture(`
        Bun.plugin({
          name: "leak",
          setup(build) {
            build.onLoad({ filter: /never-matches/ }, () => ({ contents: "", loader: "js" }));
            build.onResolve({ filter: /never-matches/ }, () => null);
            build.module("leaked-virtual-module", () => ({ exports: {}, loader: "object" }));
          },
        });
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  test("monitorEventLoopDelay() left enabled", async () => {
    using dir = tempDir(
      "isolate-leak-event-loop-delay",
      makeLeakFixture(`
        import { monitorEventLoopDelay } from "node:perf_hooks";
        monitorEventLoopDelay({ resolution: 1 }).enable();
      `),
    );
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });

  // The loader builds a module from only one of the two sources. The other source's value references its global.
  test("two concurrent import() calls for the same data file", async () => {
    using dir = tempDir("isolate-leak-data-import", {
      ...makeLeakFixture(`
        await Promise.all([import("./data.json"), import("./data.json")]);
      `),
      "data.json": `{ "value": 1 }`,
    });
    expect(await maxLiveGlobals(String(dir))).toBeLessThanOrEqual(4);
  });
});

// fs.watchFile's StatWatcher is thread-safe-refcounted: the scheduler queue
// holds a ref that is dropped on the work-pool thread. After unwatchFile +
// GC of the JS wrapper, that queue ref is the LAST ref, so the watcher is
// freed off the JS thread — where its context's handle list must not be
// touched. The watcher must therefore leave its context in close() (JS
// thread), not in the refcount destructor; otherwise the file-boundary sweep
// reaches a dangling pointer and calls close() on freed memory (UAF, caught by
// ASAN).
test.concurrent(
  "--isolate: unwatchFile'd watcher freed on the work pool leaves no dangling registry entry",
  async () => {
    // The dance, per file:
    //   1. watchFile, then touch the file until the listener fires — proof the
    //      initial stat completed and the watcher sits in the scheduler queue
    //      (queue ref taken).
    //   2. unwatchFile (close: Strong self-ref downgraded) + Bun.gc (wrapper
    //      finalized: wrapper ref dropped).
    //   3. sleep past a few 10ms scheduler ticks so the work-pool callback pops
    //      the closed watcher and drops the queue ref — the last one — freeing
    //      the watcher on the work-pool thread. No JS-observable signal exists
    //      for that free, hence the bounded sleep.
    // The file boundary after each file then sweeps the file's context, which
    // must no longer reference the freed watcher.
    const raceFixture = `
    import { test } from "bun:test";
    import fs from "node:fs";
    import path from "node:path";

    test("unwatchFile then free on work pool", async () => {
      const target = path.join(import.meta.dir, "watched-" + path.basename(import.meta.path) + ".txt");
      for (let round = 0; round < 3; round++) {
        fs.writeFileSync(target, "0");
        await (async function arm() {
          const fired = Promise.withResolvers();
          fs.watchFile(target, { interval: 10 }, () => fired.resolve());
          const poker = setInterval(() => fs.writeFileSync(target, String(Math.random())), 10);
          await fired.promise;
          clearInterval(poker);
          fs.unwatchFile(target);
        })();
        Bun.gc(true);
        Bun.gc(true);
        await Bun.sleep(250);
      }
    });
  `;
    // Two identical files: the drain runs at the boundary BETWEEN files, so the
    // first file's registry is drained while the second exists to force it.
    using dir = tempDir("isolate-statwatcher-race", {
      "a.test.js": raceFixture,
      "b.test.js": raceFixture,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("2 pass");
    expect(exitCode).toBe(0);
  },
);

test.concurrent("--isolate: a queued watchFile timer update does not re-arm the last file's scheduler", async () => {
  // The first sleep makes the scheduler's timer due along with `due`. The second lets the stat pass
  // it started queue its timer update, which the file then ends without running.
  const fixture = `
    import { test } from "bun:test";
    import fs from "node:fs";

    test("leaves a watcher behind", async () => {
      Bun.gc(true);
      const polled = Promise.withResolvers();
      fs.watchFile(import.meta.dir + "/missing", { interval: 5 }, polled.resolve);
      await polled.promise;
      const due = Promise.withResolvers();
      setTimeout(due.resolve, 6);
      Bun.sleepSync(10);
      await due.promise;
      Bun.sleepSync(10);
    });
  `;
  const files = ["./a.test.js", "./b.test.js", "./c.test.js", "./d.test.js"];
  using dir = tempDir("isolate-statwatcher-update", Object.fromEntries(files.map(file => [file, fixture])));
  const { stderr, exitCode } = await runTests(String(dir), ["--isolate"], files);
  expect(stderr).toContain("4 pass");
  expect(exitCode).toBe(0);
});

// The synchronous module-load path (require(esm), importSync) must attach the
// transpiler's ESM-record analysis (module_info) to the ResolvedSource under
// --isolate, exactly like the async path does. module_info is what turns the
// cached SourceProvider into a BunTranspiledModule, letting every later file
// rebuild the module record from the cache instead of re-running JSC's parser
// over the transpiled source in its fresh global (CPU + transient allocations
// per file; ~1.2s/file for a 3000-export module in a debug build). Run 1
// exercises the fresh-transpile branch; run 2 hits the on-disk
// RuntimeTranspilerCache entry (esm_record branch).
test.concurrent("--isolate: require(esm) caches a BunTranspiledModule SourceProvider", async () => {
  // Wide enough to clear the RuntimeTranspilerCache minimum size (4KB).
  let big = "";
  for (let i = 0; i < 500; i++) big += `export function f${i}(x){return x+${i};}\n`;
  big += `export const COUNT = 500;\n`;

  using dir = tempDir("isolate-sync-provider", {
    "big.mjs": big,
    "a.test.ts": `
      import { test, expect } from "bun:test";
      import { isolatedModuleCacheSourceType } from "bun:internal-for-testing";

      test("require(esm) provider carries module_info", () => {
        const path = require.resolve("./big.mjs");
        const m = require("./big.mjs");
        expect(m.COUNT).toBe(500);
        expect(m.f42(1)).toBe(43);
        expect(isolatedModuleCacheSourceType(path)).toBe("BunTranspiledModule");
      });
    `,
  });

  const cacheDir = `${String(dir)}/transpiler-cache`;
  for (const run of [1, 2]) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./a.test.ts"],
      env: {
        ...bunEnv,
        BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1",
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: cacheDir,
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr, `run ${run}`).toContain("1 pass");
    expect(stderr, `run ${run}`).toContain("0 fail");
    expect(exitCode, `run ${run}`).toBe(0);
  }
});

test.concurrent(
  "--isolate parses the source of an internal module for the first file that loads it, and for no other",
  async () => {
    const file = `
    import { test, expect } from "bun:test";
    import { internalModulesCompiledFromSource } from "bun:internal-for-testing";

    test("loads node:zlib", () => {
      const before = internalModulesCompiledFromSource();
      const zlib = require("node:zlib");
      expect(zlib.gunzipSync(zlib.gzipSync("text")).toString()).toBe("text");
      zlib.changedByAFile = (zlib.changedByAFile ?? 0) + 1;
      console.log(JSON.stringify({ parsedAny: internalModulesCompiledFromSource() > before, changes: zlib.changedByAFile }));
    });
  `;
    using dir = tempDir("isolate-internal-modules", { "a.test.ts": file, "b.test.ts": file, "c.test.ts": file });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", "./a.test.ts", "./b.test.ts", "./c.test.ts"],
      env: { ...bunEnv, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1" },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const lines = stdout.split("\n").filter(line => line.startsWith("{"));
    // Every file still gets a module object of its own.
    expect({ stderr, files: lines.map(line => JSON.parse(line)) }).toEqual({
      stderr: expect.stringContaining("3 pass"),
      files: [
        { parsedAny: true, changes: 1 },
        { parsedAny: false, changes: 1 },
        { parsedAny: false, changes: 1 },
      ],
    });
    expect(exitCode).toBe(0);
  },
);

describe.concurrent("the SourceProvider cache skips files that use import.meta.glob() or macros", () => {
  // One size below and one above the RuntimeTranspilerCache's minimum file size.
  const padding = { small: "", large: Buffer.alloc("// padding\n".length * 6000, "// padding\n").toString() };
  const files = (size: keyof typeof padding) => ({
    "globbed/a.ts": ``,
    "value.txt": `first`,
    "macro.ts": `
      import { readFileSync } from "node:fs";
      export const read = () => readFileSync(import.meta.dir + "/value.txt", "utf8");
    `,
    "globs.ts": `${padding[size]}export const matched = Object.keys(import.meta.glob("./globbed/*.ts"));`,
    "calls-macro.ts": `${padding[size]}import { read } from "./macro.ts" with { type: "macro" }; export const value = read();`,
    "plain.ts": `${padding[size]}export const plain = 1;`,
    "1.test.ts": `
      import { expect, test } from "bun:test";
      import { writeFileSync } from "node:fs";
      import { matched } from "./globs.ts";
      import { value } from "./calls-macro.ts";
      import "./plain.ts";
      test("the first file", () => {
        expect({ matched, value }).toEqual({ matched: ["./globbed/a.ts"], value: "first" });
        writeFileSync(import.meta.dir + "/globbed/b.ts", "");
        writeFileSync(import.meta.dir + "/value.txt", "second");
      });
    `,
    "2.test.ts": `
      import { isolatedModuleCacheSourceType } from "bun:internal-for-testing";
      import { expect, test } from "bun:test";
      import { writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { matched } from "./globs.ts";
      import { value } from "./calls-macro.ts";
      test("the second file", () => {
        expect({ matched, value }).toEqual({ matched: ["./globbed/a.ts", "./globbed/b.ts"], value: "second" });
        expect(["globs", "calls-macro", "plain"].map(name => isolatedModuleCacheSourceType(join(import.meta.dir, name + ".ts")))).toEqual(
          [null, null, "BunTranspiledModule"],
        );
        writeFileSync(import.meta.dir + "/globbed/c.ts", "");
        writeFileSync(import.meta.dir + "/value.txt", "third");
      });
    `,
    "3.test.ts": `
      import { expect, test } from "bun:test";
      import { writeFileSync } from "node:fs";
      test("the third file, which uses require()", () => {
        expect({ matched: require("./globs.ts").matched, value: require("./calls-macro.ts").value }).toEqual({
          matched: ["./globbed/a.ts", "./globbed/b.ts", "./globbed/c.ts"],
          value: "third",
        });
        writeFileSync(import.meta.dir + "/globbed/d.ts", "");
        writeFileSync(import.meta.dir + "/value.txt", "fourth");
      });
    `,
    "4.test.ts": `
      import { expect, test } from "bun:test";
      test("the fourth file, which does too", () => {
        expect({ matched: require("./globs.ts").matched, value: require("./calls-macro.ts").value }).toEqual({
          matched: ["./globbed/a.ts", "./globbed/b.ts", "./globbed/c.ts", "./globbed/d.ts"],
          value: "fourth",
        });
      });
    `,
  });

  test.each([
    ["--isolate", "small", undefined],
    ["--isolate", "large", undefined],
    ["--isolate", "large", "0"],
    ["--parallel=1", "small", undefined],
  ] as const)("%s, %s files, BUN_RUNTIME_TRANSPILER_CACHE_PATH=%s", async (flag, size, cachePath) => {
    using dir = tempDir("isolate-more-than-source", files(size));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", flag],
      env: {
        ...bunEnv,
        BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1",
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: cachePath ?? `${String(dir)}/transpiler-cache`,
      },
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 4 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  // On Windows `bun test --watch` is a parent process that restarts the runner.
  test.skipIf(isWindows).each(["--watch", "--hot"])("--isolate %s", async flag => {
    using dir = tempDir("isolate-more-than-source-watch", files("small"));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--isolate", flag, "--no-clear-screen"],
      env: { ...bunEnv, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1" },
      cwd: String(dir),
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    });
    let stderr = "";
    for await (const chunk of proc.stderr.pipeThrough(new TextDecoderStream())) {
      stderr += chunk;
      if (stderr.includes("Ran 4 tests across 4 files.")) break;
    }
    expect(stderr).toContain(" 4 pass\n 0 fail\n");
  });
});

test.concurrent("--isolate: a macro runs in every file when a plugin is registered", async () => {
  const files: Record<string, string> = {
    "preload.ts": `Bun.plugin({ name: "never matches", setup(build) { build.onLoad({ filter: /never-matches$/ }, () => undefined); } });`,
    "macro.ts": `export const macro = () => "from the macro";`,
  };
  for (const name of ["a", "b", "c"]) {
    files[`calls-${name}.ts`] =
      `import { macro } from "./macro.ts" with { type: "macro" }; export const value = macro();`;
    files[`${name}.test.ts`] = `
      import { expect, test } from "bun:test";
      import { value } from "./calls-${name}.ts";
      test("${name}", () => {
        expect(value).toBe("from the macro");
      });
    `;
  }
  using dir = tempDir("isolate-macro-plugin", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "--preload", "./preload.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 3 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});

test.concurrent("--isolate: two concurrent import()s of a file both add it to the SourceProvider cache", async () => {
  using dir = tempDir("isolate-import-twice", {
    "imported.ts": `export const x = 1;`,
    "required.cjs": `exports.x = 1;`,
    "a.test.ts": `
      import { expect, test } from "bun:test";
      test("imports", async () => {
        const all = await Promise.all([import("./imported.ts"), import("./imported.ts"), import("./required.cjs"), import("./required.cjs")]);
        expect(all.map(({ x }) => x)).toEqual([1, 1, 1, 1]);
      });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "./a.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 1 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
});

describe.concurrent("a file that was written again after its module was unloaded is read again", () => {
  const imports = `(await import(path)).value`;
  const write = (value: string, file = "path") => `fs.writeFileSync(${file}, 'export const value = "${value}";');`;
  const writeUser = `fs.writeFileSync(user, 'export { value } from "./generated.ts"; export { other } from "./other.ts";'); fs.writeFileSync(other, "export const other = 1;");`;
  const cases: [name: string, first: string, second: string, expected?: string[]][] = [
    [
      "vi.resetModules() in an earlier file",
      `${write("one")} values.push(${imports}); vi.resetModules();`,
      `${write("two")} values.push(${imports});`,
    ],
    [
      "vi.resetModules() in the same file",
      `${write("one")} values.push(${imports}); vi.resetModules(); ${write("two")} values.push(${imports});`,
      ``,
    ],
    [
      "vi.resetModules() in the later file",
      `${write("one")} values.push(${imports});`,
      `${write("two")} vi.resetModules(); values.push(${imports});`,
    ],
    [
      "vi.resetModules() in the later file and require()",
      `fs.writeFileSync(cjs, 'exports.value = "one";'); values.push(require(cjs).value);`,
      `fs.writeFileSync(cjs, 'exports.value = "two";'); vi.resetModules(); values.push(require(cjs).value);`,
    ],
    [
      "vi.resetModules() and require()",
      `fs.writeFileSync(cjs, 'exports.value = "one";'); values.push(require(cjs).value); vi.resetModules();`,
      `fs.writeFileSync(cjs, 'exports.value = "two";'); values.push(require(cjs).value);`,
    ],
    [
      "vi.resetModules() and a query string",
      `${write("one")} values.push((await import(path + "?1")).value); vi.resetModules();`,
      `${write("two")} values.push((await import(path + "?1")).value);`,
    ],
    [
      "an importer of it was unloaded too",
      `${writeUser} ${write("one")} values.push((await import(user)).value); vi.resetModules();`,
      `${write("two")} values.push((await import(user)).value);`,
    ],
    [
      "vi.doMock() of another module",
      `${writeUser} ${write("one")} values.push((await import(user)).value); vi.resetModules();
       ${write("two")} vi.doMock(other, () => ({ other: 2 })); values.push((await import(user)).value);`,
      ``,
    ],
    [
      "only a Bun.ModuleGraph had loaded it",
      `${write("one")} values.push((await new Bun.ModuleGraph().import(path)).value);`,
      `${write("two")} values.push(${imports});`,
    ],
    [
      "two Bun.ModuleGraphs",
      `${write("one")} values.push((await new Bun.ModuleGraph().import(path)).value);
       ${write("two")} values.push((await new Bun.ModuleGraph().import(path)).value);`,
      ``,
    ],
    [
      "its size and modification time are the same",
      `${write("one")} values.push(${imports}); const { atime, mtime } = fs.statSync(path); vi.resetModules();
       ${write("two")} fs.utimesSync(path, atime, mtime); values.push(${imports});`,
      ``,
    ],
    [
      // The times and the size of a file are only compared if it wasn't written just before.
      "it was written some time before it was first imported",
      `${write("one")} await Bun.sleep(100); values.push(${imports}); vi.resetModules(); values.push(${imports}); vi.resetModules();`,
      `${write("two")} values.push(${imports});`,
      ["one", "one", "two"],
    ],
    [
      // With the pauses the first text has been read before the second write, and the file's times count as settled when its load ends.
      "it was written while it was being loaded",
      `${write("one")} Bun.sleepSync(100); const loading = import(path); Bun.sleepSync(100);
       ${write("two")} Bun.sleepSync(100); await loading; vi.resetModules(); values.push(${imports});`,
      ``,
      ["two"],
    ],
    [
      // The first one to end sees the change while the other one, with the first text, is still to come.
      "it was written between the ends of two loads of it",
      `${write("one")} Bun.sleepSync(100);
       const first = import(path).then(async () => {
         ${write("two")} Bun.sleepSync(100); vi.resetModules(); await import(path);
       });
       await Promise.all([first, import(path)]); vi.resetModules(); values.push(${imports});`,
      `values.push(${imports});`,
      ["two", "two"],
    ],
  ];
  const testFile = (body: string) => `
    import { test, vi } from "bun:test";
    import fs from "node:fs";
    import { join } from "node:path";
    const [path, cjs, user, other] = ["generated.ts", "generated.cjs", "user.ts", "other.ts"].map(name => join(import.meta.dir, name));
    test("writes and imports", async () => {
      const values: string[] = [];
      ${body}
      if (values.length) console.log("values: " + values.join());
    });
  `;
  for (const flag of [...isolateFlags, "--parallel=1"]) {
    test.each(cases)(`${flag}: %s`, async (_name, first, second, expected = ["one", "two"]) => {
      using dir = tempDir("isolate-written-again", { "a.test.ts": testFile(first), "b.test.ts": testFile(second) });
      const { stdout, stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.ts", "./b.test.ts"]);
      const values = [...(stdout + stderr).matchAll(/values: (\S+)/g)].flatMap(([, values]) => values.split(","));
      expect(values).toEqual(expected);
      expect(stderr).toContain(" 2 pass\n 0 fail\n");
      expect(exitCode).toBe(0);
    });
  }
});

describe.concurrent(
  "a file that was written again is read again once, and not after every later vi.resetModules()",
  () => {
    const cases: [name: string, body: string, isReadAgain: boolean][] = [
      ["it has not changed", `write("one"); pause(); await load();`, false],
      ["it has changed once", `write("one"); pause(); await load(); write("two"); pause();`, true],
      [
        "it has changed twice",
        `write("one"); pause(); await load(); write("two"); pause(); reset(); await load(); write("three"); pause();`,
        true,
      ],
    ];
    const testFile = (body: string) => `
    import { test, vi } from "bun:test";
    import { isolatedModuleCacheSourceType } from "bun:internal-for-testing";
    import fs from "node:fs";
    import { join } from "node:path";
    const paths = ["1.ts", "2.ts", "3.ts"].map(name => join(import.meta.dir, name));
    const write = (value: string) => paths.forEach(path => fs.writeFileSync(path, "export const value = " + JSON.stringify(value) + ";"));
    const pause = () => Bun.sleepSync(100);
    const load = () => Promise.all(paths.map(path => import(path)));
    const reset = () => (vi.resetModules(), paths.filter(path => isolatedModuleCacheSourceType(path) === null).length);
    test("writes and imports", async () => {
      ${body}
      const readAgain: number[] = [];
      for (let i = 0; i < 4; i++) {
        readAgain.push(reset());
        await load();
      }
      console.log("read again: " + readAgain.join());
    });
  `;
    for (const flag of [...isolateFlags, "--parallel=1"]) {
      test.each(cases)(`${flag}: %s`, async (_name, body, isReadAgain) => {
        using dir = tempDir("isolate-read-again", { "a.test.ts": testFile(body), "b.test.ts": testFile("") });
        const { stdout, stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.ts", "./b.test.ts"]);
        const counts = [...(stdout + stderr).matchAll(/read again: (\S+)/g)].map(([, counts]) => counts);
        expect(counts).toEqual([isReadAgain ? "3,0,0,0" : "0,0,0,0", "0,0,0,0"]);
        expect(stderr).toContain(" 2 pass\n 0 fail\n");
        expect(exitCode).toBe(0);
      });
    }

    // Its state isn't settled when it's read for the first time.
    test.each([...isolateFlags, "--parallel=1"])("%s: it was written just before it was first imported", async flag => {
      const body = `write("one"); await load(); pause(); reset(); await load();`;
      using dir = tempDir("isolate-read-again", { "a.test.ts": testFile(body) });
      const { stdout, stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.ts"]);
      expect(stdout + stderr).toContain("read again: 0,0,0,0");
      expect(stderr).toContain(" 1 pass\n 0 fail\n");
      expect(exitCode).toBe(0);
    });
  },
);

describe.concurrent("the SourceProvider cache tells a test file that is the entry point from an import of it", () => {
  const flags = [...isolateFlags, "--parallel=1"];

  test.each(flags)("%s: it imports a file of an unknown type as a file", async flag => {
    using dir = tempDir("isolate-entry-was-imported", {
      "a.test.ts": `import "./b.test";`,
      "b.test.ts": `
        import { expect, test } from "bun:test";
        import image from "./image.png";
        test("image", () => expect(image).toEndWith("image.png"));
      `,
      "image.png": ")",
    });
    const { stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.ts", "./b.test.ts"]);
    expect(stderr).toContain(" 2 pass");
    expect(stderr).toContain(" 0 fail");
    expect(exitCode).toBe(0);
  });

  test.each(flags)("%s: a CommonJS test file too", async flag => {
    using dir = tempDir("isolate-entry-was-imported", {
      "a.test.cjs": `require("./b.test.cjs");`,
      "b.test.cjs": `
        const { expect, test } = require("bun:test");
        test("image", async () => expect((await import("./image.png")).default).toEndWith("image.png"));
      `,
      "image.png": ")",
    });
    const { stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.cjs", "./b.test.cjs"]);
    expect(stderr).toContain(" 2 pass");
    expect(stderr).toContain(" 0 fail");
    expect(exitCode).toBe(0);
  });

  test.each(flags)("%s: a later test file can require() it", async flag => {
    using dir = tempDir("isolate-entry-is-imported-later", {
      "a.test.js": `
        import { expect, test } from "vitest";
        import { one } from "./one.js";
        import { two } from "./two.js";
        export const sum = one + two;
        test("a", () => expect(sum).toBe(3));
      `,
      "b.test.js": `
        import { expect, test } from "vitest";
        const { sum } = require("./a.test.js");
        test("b", () => expect(sum).toBe(3));
      `,
      "one.js": `export const one = 1;`,
      "two.js": `export const two = 2;`,
    });
    const { stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.js", "./b.test.js"]);
    expect(stderr).toContain(" 3 pass");
    expect(stderr).toContain(" 0 fail");
    expect(exitCode).toBe(0);
  });

  test.each(flags)("%s: a test can require() a preload that vi.resetModules() unloaded", async flag => {
    const file = `
      import { expect, test, vi } from "vitest";
      test("requires the preload", () => {
        vi.resetModules();
        expect(require("./preload.js").sum).toBe(3);
      });
    `;
    using dir = tempDir("isolate-preload-is-required-later", {
      "preload.js": `
        import { vi } from "vitest";
        import { one } from "./one.js";
        import { two } from "./two.js";
        export const sum = one + two;
      `,
      "a.test.js": file,
      "b.test.js": file,
      "one.js": `export const one = 1;`,
      "two.js": `export const two = 2;`,
    });
    const args = [flag, "--preload", "./preload.js"];
    const { stderr, exitCode } = await runTests(String(dir), args, ["./a.test.js", "./b.test.js"]);
    expect(stderr).toContain(" 2 pass");
    expect(stderr).toContain(" 0 fail");
    expect(exitCode).toBe(0);
  });

  test.each(flags)("%s: it runs its imports in turn", async flag => {
    using dir = tempDir("isolate-entry-was-imported", {
      "a.test.js": `
        import { test } from "bun:test";
        test("imports b", () => import("./b.test.js").catch(() => {}));
      `,
      "b.test.js": `
        import { expect, test } from "vitest";
        import "./mocks-dep.js";
        import { onlyInTheMock } from "./uses-dep.js";
        test("mock", () => expect(onlyInTheMock).toBe(1));
      `,
      "mocks-dep.js": `
        import { vi } from "vitest";
        vi.doMock("./dep.js", () => ({ onlyInTheMock: 1 }));
      `,
      "uses-dep.js": `export { onlyInTheMock } from "./dep.js";`,
      "dep.js": `export {};`,
    });
    const { stderr, exitCode } = await runTests(String(dir), [flag], ["./a.test.js", "./b.test.js"]);
    expect(stderr).toContain(" 2 pass");
    expect(stderr).toContain(" 0 fail");
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("mocks and spies do not outlive their test file", () => {
  const modes = ["--no-isolate", "--isolate", "--rerun-each=2", "--parallel=1 --no-isolate"];
  const results = (stderr: string) => [
    ...new Set(
      stderr
        .split("\n")
        .filter(line => /^\((pass|fail)\)/.test(line))
        .map(line => line.replace(/ \[[\d.]+ms\]$/, "")),
    ),
  ];
  const spied = `[
    [globalThis, "fetch"], [console, "info"], [process, "cwd"], [Response.prototype, "status", "get"], [path, "join"], [fs, "readFileSync"],
    [Object, "keys"], [Date, "now"], [Math, "random"], [Bun, "sleep"], [shared, "method"], [Shared.prototype, "inherited"],
    // On Windows it is a Proxy, which like Node's refuses an accessor.
    ...(process.platform === "win32" ? [] : [[process.env, "ISOLATION_SPIED", "get"]]),
  ]`;
  const prelude = `
    import { expect, jest, spyOn, test, vi } from "bun:test";
    import fs from "node:fs";
    import path from "node:path";
    import { shared, Shared } from "./shared.ts";
    const isSpied = ([object, key, access]) => {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      return jest.isMockFunction(access ? descriptor?.[access] : descriptor?.value);
    };
  `;
  const files = {
    "shared.ts": `
      export class Shared { inherited() { return "original"; } shadowed() { return "original"; } }
      export const shared = Object.assign(new Shared(), { method: () => "original" });
    `,
    "a.test.ts": `
      ${prelude}
      test("a", () => {
        const makers = [spyOn, jest.spyOn, vi.spyOn];
        ${spied}.forEach((target, i) => makers[i % 3](...target).mockReturnValue("spied"));
        vi.spyOn(shared, "shadowed").mockReturnValue("spied");
        expect(${spied}.map(isSpied)).not.toContain(false);
        expect([shared.method(), shared.inherited(), shared.shadowed(), Object.hasOwn(shared, "shadowed")]).toEqual(["spied", "spied", "spied", true]);
      });
    `,
    "b.test.ts": `
      ${prelude}
      test("b", () => {
        expect(${spied}.map(isSpied)).not.toContain(true);
        expect([shared.method(), shared.inherited(), shared.shadowed(), Object.hasOwn(shared, "shadowed")]).toEqual(["original", "original", "original", false]);
        expect(path.join("a", "b")).toBe(path.sep === "/" ? "a/b" : "a\\\\b");
        expect(new Response(null, { status: 201 }).status).toBe(201);
      });
    `,
  };

  test.each(modes)("spies are restored: bun test %s", async flags => {
    using dir = tempDir("spies-of-a-file", files);
    const { stderr, exitCode } = await runTests(String(dir), flags.split(" "), ["./a.test.ts", "./b.test.ts"], {
      ...bunEnv,
      ISOLATION_SPIED: "original",
    });
    expect({ results: results(stderr), exitCode }, stderr).toEqual({ results: ["(pass) a", "(pass) b"], exitCode: 0 });
  });

  test("spies of a file that fails to load are restored", async () => {
    using dir = tempDir("spies-of-a-file", {
      ...files,
      "a.test.ts": `
        ${prelude}
        for (const target of ${spied}) vi.spyOn(...target);
        vi.spyOn(shared, "shadowed");
        throw new Error("thrown while loading");
      `,
    });
    const { stderr, exitCode } = await runTests(String(dir), [], ["./a.test.ts", "./b.test.ts"], {
      ...bunEnv,
      ISOLATION_SPIED: "original",
    });
    expect(stderr).toContain("error: thrown while loading");
    expect({ results: results(stderr), exitCode }, stderr).toEqual({ results: ["(pass) b"], exitCode: 1 });
  });

  // Restoring the spy after the test hits the Proxy's defineProperty trap, which runs `onRestore`.
  const restoredThroughTrap = (onRestore: string) => `
    import { jest, spyOn, test } from "bun:test";
    test("a", () => {
      let isOver = false;
      globalThis.target = new Proxy({ method() {} }, {
        defineProperty(...args) {
          if (isOver) { ${onRestore} }
          return Reflect.defineProperty(...args);
        },
      });
      globalThis.other = { method: () => "original" };
      globalThis.called = jest.fn();
      spyOn(target, "method");
      isOver = true;
    });
  `;

  test("a spy that can't be restored is reported once, under the file that made it", async () => {
    using dir = tempDir("spies-of-a-file", {
      "a.test.ts": restoredThroughTrap(`throw new Error("the trap refuses");`),
      "b.test.ts": `import { test } from "bun:test"; test("b", () => {});`,
      "c.test.ts": `import { test } from "bun:test"; test("c", () => {});`,
    });
    const { stderr, exitCode } = await runTests(String(dir), [], ["./a.test.ts", "./b.test.ts", "./c.test.ts"]);
    const lines = stderr.split("\n").filter(line => /^(error: |[abc]\.test\.ts:$|\((pass|fail)\) )/.test(line));
    expect(
      lines.map(line => line.replace(/ \[[\d.]+ms\]$/, "")),
      stderr,
    ).toEqual([
      "a.test.ts:",
      "(pass) a",
      "error: the trap refuses",
      "b.test.ts:",
      "(pass) b",
      "c.test.ts:",
      "(pass) c",
    ]);
    expect(exitCode).toBe(1);
  });

  test.each([
    [
      "a spy that is made",
      `isOver = false; spyOn(other, "method").mockReturnValue("spied");`,
      `expect(other.method()).toBe("original")`,
    ],
    ["a call that is made", `called("by the trap");`, `expect(called.mock.calls).toEqual([])`],
  ])("%s while a file's spies are being restored doesn't outlive the file either", async (_, onRestore, check) => {
    using dir = tempDir("spies-of-a-file", {
      "a.test.ts": restoredThroughTrap(onRestore),
      "b.test.ts": `import { expect, test } from "bun:test"; test("b", () => ${check});`,
    });
    const { stderr, exitCode } = await runTests(String(dir), [], ["./a.test.ts", "./b.test.ts"]);
    expect({ results: results(stderr), exitCode }, stderr).toEqual({ results: ["(pass) a", "(pass) b"], exitCode: 0 });
  });

  test("spies made by a preload or its beforeAll() are kept across files", async () => {
    using dir = tempDir("spies-of-a-preload", {
      "preload.ts": `
        import { beforeAll, jest, vi } from "bun:test";
        globalThis.target = { loading: () => "original", hook: () => "original", file: () => "original" };
        vi.spyOn(target, "loading").mockReturnValue("spied");
        beforeAll(() => {
          jest.spyOn(target, "hook").mockReturnValue("spied");
        });
      `,
      "a.test.ts": `
        import { expect, test, vi } from "bun:test";
        test("a", () => {
          vi.spyOn(target, "file").mockReturnValue("spied");
          expect([target.loading(), target.hook(), target.file()]).toEqual(["spied", "spied", "spied"]);
        });
      `,
      "b.test.ts": `
        import { expect, test, vi } from "bun:test";
        test("b", () => {
          expect([target.loading(), target.hook(), target.file()]).toEqual(["spied", "spied", "original"]);
          vi.restoreAllMocks();
          expect([target.loading(), target.hook(), target.file()]).toEqual(["original", "original", "original"]);
        });
      `,
    });
    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--preload", "./preload.ts"],
      ["./a.test.ts", "./b.test.ts"],
    );
    expect({ results: results(stderr), exitCode }).toEqual({ results: ["(pass) a", "(pass) b"], exitCode: 0 });
  });

  test("a preload's afterAll() sees the calls made in every file", async () => {
    using dir = tempDir("mocks-of-a-preload", {
      "preload.ts": `
        import { afterAll, expect, jest } from "bun:test";
        globalThis.reportProblem = jest.fn();
        afterAll(() => {
          expect(reportProblem).not.toHaveBeenCalled();
        });
      `,
      "a.test.ts": `
        import { test } from "bun:test";
        test("a", () => reportProblem("something is wrong"));
      `,
      "b.test.ts": `
        import { test } from "bun:test";
        test("b", () => {});
      `,
    });
    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--preload", "./preload.ts"],
      ["./a.test.ts", "./b.test.ts"],
    );
    expect(stderr).toContain("Expected number of calls: 0\nReceived number of calls: 1\n");
    expect({ results: results(stderr), exitCode }).toEqual({
      results: ["(pass) a", "(pass) b", "(fail) (unnamed)"],
      exitCode: 1,
    });
  });

  describe.each([
    ["while it loads", (make: string) => make],
    ["in its beforeAll()", (make: string) => `beforeAll(() => { ${make} });`],
    ["in its beforeAll(), after an await", (make: string) => `beforeAll(async () => { await Bun.sleep(0); ${make} });`],
  ])("a mock that a preload makes %s", (_, where) => {
    const preload = `
      import { beforeAll, jest, mock, spyOn, vi } from "bun:test";
      ${where(`
        const target = { jest: () => "original", vi: () => "original", bun: () => "original" };
        globalThis.ofPreload = {
          "jest.fn()": jest.fn(),
          "jest.fn(implementation)": jest.fn(() => "initial"),
          "jest.fn().mockReturnValue()": jest.fn().mockReturnValue("configured"),
          "vi.fn()": vi.fn(),
          "vi.fn(implementation)": vi.fn(() => "initial"),
          "vi.fn().mockReturnValue()": vi.fn().mockReturnValue("configured"),
          "mock()": mock(),
          "mock(implementation)": mock(() => "initial"),
          "jest.spyOn()": jest.spyOn(target, "jest"),
          "vi.spyOn()": vi.spyOn(target, "vi"),
          "spyOn()": spyOn(target, "bun"),
          ...AUTOMOCKS,
        };
      `)}
    `;
    const automocks = `{
      "vi.mockObject()": vi.mockObject({ method() {} }).method,
      "a method of an instance of vi.mockObject(class)": new (vi.mockObject({ Class: class { method() {} } }).Class)().method,
    }`;
    const kinds = [
      "jest.fn()",
      "jest.fn(implementation)",
      "jest.fn().mockReturnValue()",
      "vi.fn()",
      "vi.fn(implementation)",
      "vi.fn().mockReturnValue()",
      "mock()",
      "mock(implementation)",
      "jest.spyOn()",
      "vi.spyOn()",
      "spyOn()",
    ];
    const calls = `Object.fromEntries(Object.entries(ofPreload).map(([kind, mocked]) => [kind, mocked.mock.calls.join()]))`;

    test.each([
      ["mocks and spies", "{}", kinds],
      ["automocks", automocks, [...kinds, "vi.mockObject()", "a method of an instance of vi.mockObject(class)"]],
    ])("keeps its calls from file to file: %s", async (_, automocks, kinds) => {
      const all = (value: string) => JSON.stringify(Object.fromEntries(kinds.map(kind => [kind, value])));
      using dir = tempDir("mocks-of-a-preload", {
        "preload.ts": preload.replace("AUTOMOCKS", automocks),
        "a.test.ts": `
          import { expect, test } from "bun:test";
          test("a", () => {
            for (const mocked of Object.values(ofPreload)) mocked("a");
            expect(${calls}).toEqual(${all("a")});
          });
        `,
        "b.test.ts": `
          import { expect, test } from "bun:test";
          test("b", () => {
            expect(${calls}).toEqual(${all("a")});
            for (const mocked of Object.values(ofPreload)) mocked("b");
          });
        `,
        "c.test.ts": `
          import { expect, jest, test } from "bun:test";
          test("c", () => {
            expect(${calls}).toEqual(${all("a,b")});
            jest.clearAllMocks();
            expect(${calls}).toEqual(${all("")});
          });
        `,
      });
      const { stderr, exitCode } = await runTests(
        String(dir),
        ["--preload", "./preload.ts"],
        ["./a.test.ts", "./b.test.ts", "./c.test.ts"],
      );
      expect({ results: results(stderr), exitCode }).toEqual({
        results: ["(pass) a", "(pass) b", "(pass) c"],
        exitCode: 0,
      });
    });
  });

  test("mocks made in a preload's beforeEach() are cleaned up with the file", async () => {
    using dir = tempDir("mocks-of-a-file", {
      "preload.ts": `
        import { beforeAll, beforeEach, jest } from "bun:test";
        globalThis.made = {};
        beforeAll(() => {});
        beforeEach(() => {
          made.beforeEachOfPreload ??= jest.fn();
        });
      `,
      "a.test.ts": `
        import { beforeAll, describe, expect, jest, test } from "bun:test";
        made.whileFileLoads = jest.fn();
        describe("describe", () => {
          made.inDescribe = jest.fn();
          beforeAll(() => {
            made.beforeAllOfFile = jest.fn();
          });
          test("a", () => {
            made.inTest = jest.fn();
            for (const mocked of Object.values(made)) mocked("a");
            expect(Object.keys(made)).toEqual(["whileFileLoads", "inDescribe", "beforeAllOfFile", "beforeEachOfPreload", "inTest"]);
          });
        });
      `,
      "b.test.ts": `
        import { expect, test } from "bun:test";
        test("b", () => expect(Object.values(made).map(mocked => mocked.mock.calls)).toEqual([[], [], [], [], []]));
      `,
    });
    const { stderr, exitCode } = await runTests(
      String(dir),
      ["--preload", "./preload.ts"],
      ["./a.test.ts", "./b.test.ts"],
    );
    expect({ results: results(stderr), exitCode }).toEqual({
      results: ["(pass) describe > a", "(pass) b"],
      exitCode: 0,
    });
  });

  test("the next file does not see the calls, and its clearAllMocks() does not visit the mocks", async () => {
    using dir = tempDir("mocks-of-a-file", {
      "a.test.ts": `
        import { expect, jest, test, vi } from "bun:test";
        test("a", () => {
          globalThis.ofFile = { jest: jest.fn(), vi: vi.fn() };
          globalThis.stateOfFile = ofFile.vi.mock;
          for (const mocked of Object.values(ofFile)) mocked("a");
          expect(ofFile.jest).toHaveBeenCalledTimes(1);
        });
      `,
      "b.test.ts": `
        import { expect, jest, test, vi } from "bun:test";
        test("b", () => {
          const { calls } = stateOfFile;
          expect(calls).toEqual([]);
          vi.clearAllMocks();
          expect(stateOfFile.calls).toBe(calls);
          expect([ofFile.jest.mock.calls, ofFile.vi.mock.calls]).toEqual([[], []]);

          for (const mocked of Object.values(ofFile)) mocked("b");
          vi.clearAllMocks();
          expect([ofFile.jest.mock.calls, ofFile.vi.mock.calls]).toEqual([[], []]);
        });
      `,
    });
    const { stderr, exitCode } = await runTests(String(dir), [], ["./a.test.ts", "./b.test.ts"]);
    expect({ results: results(stderr), exitCode }).toEqual({ results: ["(pass) a", "(pass) b"], exitCode: 0 });
  });

  describe("resetAllMocks() resets mocks that an earlier file configured", () => {
    const configure = `
      for (const mocked of Object.values(mocks)) mocked.mockReturnValue("configured").mockReturnValueOnce("once");
    `;
    const seen = `Object.values(mocks).map(mocked => [mocked(), mocked()])`;
    const configured = `[["once", "configured"], ["once", "configured"]]`;
    const a = (mocks: string) => `
      import { expect, jest, test, vi } from "bun:test";
      ${mocks}
      test("a", () => {
        ${configure}
      });
    `;
    const resetsInATest = (mocks: string, reset: string) => `
      import { expect, jest, test, vi } from "bun:test";
      ${mocks}
      test("it is still configured", () => expect(${seen}).toEqual(${configured}));
      test("b", () => {
        jest.resetAllMocks();
        expect(${seen}).toEqual(${reset});
      });
    `;
    const resetsBeforeEach = (mocks: string, reset: string) => `
      import { beforeEach, expect, jest, test, vi } from "bun:test";
      ${mocks}
      beforeEach(() => {
        jest.resetAllMocks();
      });
      test("b", () => expect(${seen}).toEqual(${reset}));
    `;

    describe.each([
      [
        "jest.fn()",
        `{ plain: jest.fn(), initial: jest.fn(() => "initial") }`,
        `[[undefined, undefined], [undefined, undefined]]`,
      ],
      [
        "vi.fn()",
        `{ plain: vi.fn(), initial: vi.fn(() => "initial") }`,
        `[[undefined, undefined], ["initial", "initial"]]`,
      ],
    ])("%s", (_, make, reset) => {
      test.each([
        ["in a module that both import", `import { mocks } from "./shared.ts";`, []],
        ["on an object that both reach", `const mocks = (globalThis.mocks ??= ${make});`, []],
        ["that a preload has made", `const { mocks } = globalThis;`, ["--preload", "./preload.ts"]],
      ])("%s", async (_, mocks, args) => {
        for (const b of [resetsInATest, resetsBeforeEach]) {
          using dir = tempDir("mocks-of-a-file", {
            "shared.ts": `import { jest, vi } from "bun:test"; export const mocks = ${make};`,
            "preload.ts": `import { jest, vi } from "bun:test"; globalThis.mocks = ${make};`,
            "a.test.ts": a(mocks),
            "b.test.ts": b(mocks, reset),
          });
          const { stderr, exitCode } = await runTests(String(dir), args, ["./a.test.ts", "./b.test.ts"]);
          expect({ results: results(stderr).filter(result => !result.includes("still")), exitCode }).toEqual({
            results: ["(pass) a", "(pass) b"],
            exitCode: 0,
          });
        }
      });

      test("between --rerun-each repeats", async () => {
        using dir = tempDir("mocks-of-a-file", {
          "a.test.ts": `
            import { expect, jest, test, vi } from "bun:test";
            const mocks = (globalThis.mocks ??= ${make});
            test("a", () => {
              jest.resetAllMocks();
              expect(${seen}).toEqual(${reset});
              ${configure}
            });
          `,
        });
        const { stderr, exitCode } = await runTests(String(dir), ["--rerun-each=3"], ["./a.test.ts"]);
        expect({ results: results(stderr), exitCode }).toEqual({ results: ["(pass) a"], exitCode: 0 });
      });
    });

    test("a mock name", async () => {
      using dir = tempDir("mocks-of-a-file", {
        "shared.ts": `import { jest, vi } from "bun:test"; export const mocks = [jest.fn(), vi.fn()];`,
        "a.test.ts": `
          import { test } from "bun:test";
          import { mocks } from "./shared.ts";
          test("a", () => mocks.forEach(mocked => mocked.mockName("named")));
        `,
        "b.test.ts": `
          import { expect, jest, test } from "bun:test";
          import { mocks } from "./shared.ts";
          test("b", () => {
            expect(mocks.map(mocked => mocked.getMockName())).toEqual(["named", "named"]);
            jest.resetAllMocks();
            expect(mocks.map(mocked => mocked.getMockName())).toEqual(["jest.fn()", "vi.fn()"]);
          });
        `,
      });
      const { stderr, exitCode } = await runTests(String(dir), [], ["./a.test.ts", "./b.test.ts"]);
      expect({ results: results(stderr), exitCode }).toEqual({ results: ["(pass) a", "(pass) b"], exitCode: 0 });
    });

    test("once", async () => {
      using dir = tempDir("mocks-of-a-file", {
        "a.test.ts": `
          import { test, vi } from "bun:test";
          test("a", () => {
            globalThis.prototypeReads = 0;
            const implementation = new Proxy(function () {}, {
              get(target, key, receiver) {
                if (key === "prototype") prototypeReads++;
                return Reflect.get(target, key, receiver);
              },
            });
            globalThis.mocked = vi.fn(implementation).mockReturnValue("configured");
            mocked.prototype;
          });
        `,
        "b.test.ts": `
          import { expect, test, vi } from "bun:test";
          test("b", () => {
            prototypeReads = 0;
            vi.resetAllMocks();
            expect([prototypeReads, mocked()]).toEqual([1, undefined]);
            vi.resetAllMocks();
            vi.resetAllMocks();
            expect(prototypeReads).toBe(1);
          });
        `,
      });
      const { stderr, exitCode } = await runTests(String(dir), [], ["./a.test.ts", "./b.test.ts"]);
      expect({ results: results(stderr), exitCode }).toEqual({ results: ["(pass) a", "(pass) b"], exitCode: 0 });
    });
  });
});

describe.concurrent.each([[[]], ...isolateFlags.map(flag => [[flag]])])("bun test %j", flags => {
  test.each([
    { WAY: "task", DISPOSES: "1" },
    { WAY: "task", DISPOSES: "" },
    { WAY: "exit", DISPOSES: "1" },
    { WAY: "exit", DISPOSES: "" },
  ])("what follows a test that ends in a callback of a Bun.ModuleGraph is the file's, and is next: %j", async env => {
    using dir = tempDir("ends-in-a-graph", {
      "calls-later.mjs": `
        export const ways = {
          task: callback => void Bun.password.hash("a", { algorithm: "bcrypt", cost: 4 }).then(callback),
          exit: callback => void Bun.spawn({ cmd: [process.execPath, "--version"], stdout: "ignore", onExit: callback }),
        };
      `,
      "a.test.js": `
        import { expect, test } from "bun:test";
        const file = Bun.ModuleGraph.current;
        const say = what => console.log(what, Bun.ModuleGraph.current === file ? "in the file's context" : "in the graph's");
        const graph = new Bun.ModuleGraph();
        test("ends", async () => {
          const { ways } = await graph.import(import.meta.dir + "/calls-later.mjs");
          await new Promise(resolve => graph.run(ways[process.env.WAY], resolve));
          if (process.env.DISPOSES) graph.dispose();
          setTimeout(say, 1, "timer that is due");
          Bun.sleepSync(2);
        });
        test("follows", () => {
          say("test");
          return {
            then(resolve) {
              expect(() => say("then")).not.toThrow();
              setTimeout(resolve, 1);
              graph.dispose();
            },
          };
        });
      `,
    });
    const { stdout, exitCode } = await runTests(String(dir), flags, ["./a.test.js"], { ...bunEnv, ...env });
    expect({ said: stdout.trim().split("\n").slice(1), exitCode }).toEqual({
      said: ["test", "then", "timer that is due"].map(what => what + " in the file's context"),
      exitCode: 0,
    });
  });
});

test.concurrent.each([
  ["that had an inspector frontend", ""],
  // The engine's record of calls for the debugger ends with a tail call to a native function.
  ["whose last call under a debugger was a tail call", "(value => structuredClone(value))(1);"],
])("--isolate collects a global %s", async (_, lastCall) => {
  const passes = `import { test } from "bun:test"; test("passes", () => {});`;
  const files = {
    // A debug build keeps the first file alive.
    "a.test.ts": passes,
    "b.test.ts": `
      import { test } from "bun:test";
      import inspector from "node:inspector";
      globalThis.kept = Array.from({ length: 16 }, () => new URLSearchParams());
      test("connects", async () => {
        inspector.open(0);
        const { promise, resolve, reject } = Promise.withResolvers();
        const socket = new WebSocket(inspector.url());
        socket.onerror = socket.onclose = reject;
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Debugger.enable" }));
        socket.onmessage = ({ data }) => {
          const { id, error } = JSON.parse(data);
          if (id === 1) error ? reject(error) : resolve();
        };
        await promise;
        inspector.close();
        ${lastCall}
      });
    `,
    "c.test.ts": passes,
    "d.test.ts": passes,
    "e.test.ts": `
      import { heapStats } from "bun:jsc";
      import { test } from "bun:test";
      test("collects", async () => {
        do {
          Bun.gc(true);
          await new Promise(setImmediate);
        } while (heapStats().objectTypeCounts.URLSearchParams >= 16);
      });
    `,
  };
  using dir = tempDir("isolate-inspector", files);
  const { stderr, exitCode } = await runTests(
    String(dir),
    ["--isolate"],
    Object.keys(files).map(file => "./" + file),
  );
  expect(stderr).toContain(" 5 pass");
  expect(exitCode).toBe(0);
});
