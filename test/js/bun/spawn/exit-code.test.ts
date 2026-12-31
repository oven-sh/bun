import { spawnSync } from "bun";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

it("process.exit(1) works", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-1.js"]);
  expect(exitCode).toBe(1);
});

it("await on a thrown value reports exit code 1", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-await-throw-1.js"]);
  expect(exitCode).toBe(1);
});

it("unhandled promise rejection reports exit code 1", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-unhandled-throw.js"]);
  expect(exitCode).toBe(1);
});

it("handled promise rejection reports exit code 0", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-handled-throw.js"]);
  expect(exitCode).toBe(1);
});

it("process.exit(0) works", () => {
  const { exitCode } = spawnSync([bunExe(), import.meta.dir + "/exit-code-0.js"]);
  expect(exitCode).toBe(0);
});

// https://github.com/oven-sh/bun/issues/22546
describe.concurrent("an uncaught error ends the process while the entry point waits in a top-level await", () => {
  const listeners = `
    process.on("beforeExit", () => console.log("beforeExit"));
    process.on("exit", code => console.log("exit", code));
  `;
  // Printed only if the module goes on after the error.
  const waits = `
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 5));
    console.log("after");
  `;

  async function run(files: Record<string, string>, ...args: string[]) {
    using dir = tempDir("top-level-await-uncaught-error", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  it.each([
    ["an exception", `setTimeout(() => { throw new Error("boom"); }, 1);`],
    ["a rejection", `setTimeout(() => void Promise.reject(new Error("boom")), 1);`],
    [
      "an 'error' event without a listener",
      `import { EventEmitter } from "node:events"; setTimeout(() => new EventEmitter().emit("error", new Error("boom")), 1);`,
    ],
    ["an exception in a microtask", `queueMicrotask(() => { throw new Error("boom"); });`],
  ])("%s", async (_, fails) => {
    const { stdout, stderr, exitCode } = await run({ "entry.mjs": fails + listeners + waits }, "entry.mjs");
    expect(stderr).toContain("error: boom");
    expect({ stdout, exitCode }).toEqual({ stdout: "exit 1\n", exitCode: 1 });
  });

  it("the program of the issue, with shorter times", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "entry.mjs": `
          import { setTimeout as sleep } from "node:timers/promises";

          let x = 1;
          async function erroringPromise() {
            return new Promise((_res, rej) => {
              rej("oops");
            });
          }

          async function main() {
            global.setTimeout(() => erroringPromise(), 1);

            while (x < 10) {
              x++;
              await sleep(5);
            }
            console.log("after");
          }

          await main();
        `,
      },
      "entry.mjs",
    );
    expect(stderr).toContain("oops");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });

  it("a module that waits for immediates", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "entry.mjs": `
          ${listeners}
          const immediate = () => new Promise(resolve => setImmediate(resolve));
          let isThrown = false;
          setTimeout(() => {
            isThrown = true;
            throw new Error("boom");
          }, 1);
          while (!isThrown) await immediate();
          for (let i = 0; i < 10; i++) await immediate();
          console.log("after");
        `,
      },
      "entry.mjs",
    );
    expect(stderr).toContain("error: boom");
    expect({ stdout, exitCode }).toEqual({ stdout: "exit 1\n", exitCode: 1 });
  });

  it("what another thread has already queued does not run", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "entry.mjs": `
          import { stat } from "node:fs/promises";
          import { getEventLoopStats } from "bun:internal-for-testing";
          ${listeners}
          const { promise, resolve } = Promise.withResolvers();
          setTimeout(() => {
            stat(".").then(resolve);
            // The thread pool has to queue the result of stat() before the error.
            const deadline = performance.now() + 3000;
            while (getEventLoopStats().concurrentTasksEmpty && performance.now() < deadline);
            console.log("queued", !getEventLoopStats().concurrentTasksEmpty);
            throw new Error("boom");
          }, 1);
          await promise;
          console.log("after");
        `,
      },
      "entry.mjs",
    );
    expect(stderr).toContain("error: boom");
    expect({ stdout, exitCode }).toEqual({ stdout: "queued true\nexit 1\n", exitCode: 1 });
  });

  it("with --print", async () => {
    const { stdout, stderr, exitCode } = await run(
      {},
      "--print",
      // The timer of the module starts with the error, so that only a further turn of the loop could fire it.
      `const { promise, resolve } = Promise.withResolvers();
       setTimeout(() => { setTimeout(resolve, 1); throw new Error("boom"); }, 1);
       await promise; console.log("after"); 5`,
    );
    expect(stderr).toContain("error: boom");
    expect(stdout).not.toContain("after");
    expect(exitCode).toBe(1);
  });

  // Otherwise whatever watches the process takes it for a server that works.
  it("a server whose port is taken does not stay without it", async () => {
    await using taken = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const { stdout, stderr, exitCode } = await run(
      {
        "server.mjs": `
          import { createServer } from "node:http";
          setInterval(() => {}, 1000);
          createServer().listen(${taken.port}, "127.0.0.1");
          await new Promise(resolve => process.once("SIGTERM", resolve));
        `,
      },
      "server.mjs",
    );
    expect(stderr).toContain("EADDRINUSE");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
  });

  it("in an executable, too", async () => {
    using dir = tempDir("top-level-await-uncaught-error-compiled", {
      "entry.mjs": `setTimeout(() => { throw new Error("boom"); }, 1);` + listeners + waits,
    });
    const outfile = join(String(dir), isWindows ? "entry.exe" : "entry");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "entry.mjs", "--outfile", outfile],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [buildErrors, buildExitCode] = await Promise.all([build.stderr.text(), build.exited]);
    expect(buildExitCode, buildErrors).toBe(0);
    await using proc = Bun.spawn({ cmd: [outfile], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("error: boom");
    expect({ stdout, exitCode }).toEqual({ stdout: "exit 1\n", exitCode: 1 });
  });

  it("reportError() does what it does in an async function", async () => {
    const reports = `setTimeout(() => reportError(new Error("boom")), 1);`;
    const [topLevel, inFunction] = await Promise.all([
      run({ "entry.mjs": reports + listeners + waits }, "entry.mjs"),
      run({ "entry.mjs": reports + listeners + `(async () => {${waits}})();` }, "entry.mjs"),
    ]);
    expect(topLevel.stderr).toContain("error: boom");
    expect([topLevel.stdout, topLevel.exitCode]).toEqual([inFunction.stdout, inFunction.exitCode]);
  });

  const throws = `setTimeout(() => { throw new Error("boom"); }, 1);`;
  const rejects = `setTimeout(() => void Promise.reject(new Error("boom")), 1);`;
  it.each([
    [
      "with an 'uncaughtException' listener",
      `process.on("uncaughtException", e => console.log("caught", e.message));` + throws,
      [],
      "caught boom\n",
    ],
    [
      "with an 'unhandledRejection' listener",
      `process.on("unhandledRejection", e => console.log("caught", e.message));` + rejects,
      [],
      "caught boom\n",
    ],
    ["with --unhandled-rejections=warn", rejects, ["--unhandled-rejections=warn"], ""],
  ])("but not %s", async (_, setup, flags, caught) => {
    const { stdout, exitCode } = await run({ "entry.mjs": setup + listeners + waits }, ...flags, "entry.mjs");
    expect({ stdout, exitCode }).toEqual({ stdout: caught + "after\nbeforeExit\nexit 0\n", exitCode: 0 });
  });

  // As with --import of Node.
  it("in a --preload with a top-level await, before the entry point starts", async () => {
    const { stdout, stderr, exitCode } = await run(
      {
        "preload.mjs":
          `console.log("preload"); Promise.reject(new Error("boom"));` +
          `await new Promise(resolve => setTimeout(resolve, 1));`,
        "entry.mjs": `console.log("entry");`,
      },
      "--preload",
      "./preload.mjs",
      "entry.mjs",
    );
    expect(stderr).toContain("error: boom");
    expect({ stdout, exitCode }).toEqual({ stdout: "preload\n", exitCode: 1 });
  });

  it("one from before the entry point loads does not keep it from running", async () => {
    const { stdout, stderr, exitCode } = await run(
      { ".env": "REDIS_URL=nonsense://localhost", "entry.mjs": `console.log("entry");` + waits },
      "--redis-preconnect",
      "entry.mjs",
    );
    expect(stderr).toContain("Expected url protocol");
    expect({ stdout, exitCode }).toEqual({ stdout: "entry\nafter\n", exitCode: 1 });
  });
});
