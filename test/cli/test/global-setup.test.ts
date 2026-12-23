import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isPosix, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { InspectorSession, connect } from "../inspect/junit-reporter";
import { SocketFramer } from "../inspect/socket-framer";

// Each fixture appends a line to "log" in the working directory, which every process of the run shares.
const defineLog = `const log = line => require("node:fs").appendFileSync("log", line + "\\n");`;

const setup = `
  ${defineLog}
  log("module");
  export default async function setup(project) {
    log("setup");
    await Bun.sleep(1);
    project.provide("sample", "provided");
    return async () => {
      await Bun.sleep(1);
      log("teardown");
    };
  }
`;

// The files of the issue.
const readsSample = `
  import { expect, inject, test } from "vitest";
  test("read the value provided by global setup", () => {
    expect(inject("sample")).toBe("provided");
  });
`;

const passes = `import { test } from "bun:test"; test("passes", () => {});`;
const fails = `import { test, expect } from "bun:test"; test("fails", () => expect(1).toBe(2));`;

type Run = { stdout: string; stderr: string; out: string; log: string[]; exitCode: number | null };

async function runIn(
  dir: string,
  args: string[],
  env: Record<string, string | undefined> = {},
  stdin?: string,
): Promise<Run> {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", ...args],
    env: { ...bunEnv, ...env },
    cwd: dir,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const logPath = join(dir, "log");
  const log = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n") : [];
  return { stdout, stderr, out: stdout + stderr, log, exitCode };
}

async function run(files: Record<string, string>, args: string[], env: Record<string, string | undefined> = {}) {
  using dir = tempDir("global-setup", files);
  return await runIn(String(dir), args, env);
}

/** `event`, or an error with what the process printed if it exits first. A process on a terminal has no stderr to read. */
async function before<T>(proc: Bun.Subprocess<any, any, any>, event: Promise<T>) {
  const exited = proc.exited.then(async code => {
    const stderr = proc.stderr instanceof ReadableStream ? await proc.stderr.text() : "";
    throw new Error(`bun test exited with ${code} before the event:\n${stderr}`);
  });
  return await Promise.race([event, exited]);
}

/** A server for a fixture that calls `fetch(process.env.ASK_URL)`. `asked` resolves with the first request. */
function askServer() {
  const { promise: asked, resolve: onAsked } = Promise.withResolvers<void>();
  const server = Bun.serve({
    port: 0,
    fetch() {
      onAsked();
      return new Response("ok");
    },
  });
  return { asked, url: server.url.href, [Symbol.asyncDispose]: () => server.stop(true) };
}

/** Resolves once no process has the pid: with true, or with false if that takes longer than `withinMs`. */
async function untilGone(pid: number, withinMs = Infinity) {
  const isAlive = () => {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    if (!isLinux) return true;
    // Its parent is gone. Where process 1 does not wait for what it adopts, it stays as a zombie, and has ended.
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      return stat[stat.lastIndexOf(")") + 2] !== "Z";
    } catch {
      return false;
    }
  };
  const deadline = performance.now() + withinMs;
  while (isAlive()) {
    if (performance.now() > deadline) return false;
    await Bun.sleep(5);
  }
  return true;
}

/** What the process printed and how it ended. Both pipes are read: a full one would block the process. */
async function endOf(proc: Bun.Subprocess<"ignore", "pipe", "pipe">) {
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, out: stdout + stderr, exitCode, signalCode: proc.signalCode };
}

/** The lines that test files print with `console.log("OUT=" + JSON.stringify(value))`. */
const printed = (out: string) => Array.from(out.matchAll(/^OUT=(.*)$/gm), match => JSON.parse(match[1]));

// Without `--parallel` one process runs every file. With it, workers do.
const eachWay = [[[]], [["--parallel=2"]]] as string[][][];
// Every worker starts, so more than one asks for the values.
const allWorkersStart = { BUN_TEST_PARALLEL_SCALE_MS: "0" };
// One worker runs the files in order: the other never starts.
const oneWorker = ["--parallel=2", "--parallel-delay=600000"];

describe.concurrent("--global-setup", () => {
  test.each([
    [[]],
    [["--isolate"]],
    [["--isolate=modules"]],
    [["--parallel=3"]],
    [["--parallel=3", "--no-isolate"]],
    [["--parallel=1"]],
  ])("runs setup and teardown once and every file reads the value: %j", async flags => {
    const { out, log, exitCode } = await run(
      { "setup.ts": setup, "a.test.ts": readsSample, "b.test.ts": readsSample, "c.test.ts": readsSample },
      ["--global-setup", "./setup.ts", ...flags],
      allWorkersStart,
    );
    expect(out).toContain(" 3 pass\n 0 fail");
    expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 0 });
  });

  test("[test] globalSetup in bunfig.toml takes one module or several, and they run before those of the flag", async () => {
    const module = (name: string) => `
      ${defineLog}
      export function setup({ provide }) { log("setup ${name}"); provide("last", "${name}"); }
      export function teardown() { log("teardown ${name}"); }
    `;
    const files = {
      "one.ts": module("one"),
      "two.ts": module("two"),
      "three.ts": module("three"),
      "a.test.ts": `
        import { inject, test } from "vitest";
        test("a", () => console.log("OUT=" + JSON.stringify(inject("last"))));
      `,
      "b.test.ts": passes,
    };
    const [string, array, parallel] = await Promise.all([
      run({ ...files, "bunfig.toml": `[test]\nglobalSetup = "./one.ts"\n` }, []),
      run({ ...files, "bunfig.toml": `[test]\nglobalSetup = ["./one.ts", "./two.ts"]\n` }, [
        "--global-setup=./three.ts",
      ]),
      // A worker reads bunfig.toml too, and runs no setup module.
      run({ ...files, "bunfig.toml": `[test]\nglobalSetup = "./one.ts"\n` }, ["--parallel=2"], allWorkersStart),
    ]);
    for (const { out, log, exitCode } of [string, parallel]) {
      expect({ printed: printed(out), log, exitCode }).toEqual({
        printed: ["one"],
        log: ["setup one", "teardown one"],
        exitCode: 0,
      });
    }
    // The teardowns run in reverse.
    expect({ printed: printed(array.out), log: array.log, exitCode: array.exitCode }).toEqual({
      printed: ["three"],
      log: ["setup one", "setup two", "setup three", "teardown three", "teardown two", "teardown one"],
      exitCode: 0,
    });
  });

  test.each([
    ["globalSetup = 5", "globalSetup must be a string or array of strings"],
    ["preload = 5", "Expected preload to be an array"],
  ])("bunfig.toml: [test] %s is an error", async (line, message) => {
    const { out, exitCode } = await run({ "bunfig.toml": `[test]\n${line}\n`, "a.test.ts": passes }, []);
    expect(out).toContain(message);
    expect(out).not.toContain("a.test.ts:");
    expect(exitCode).toBe(1);
  });

  test("inject() gives a structured clone, the same one each time, through every way to import it", async () => {
    const { out, exitCode } = await run(
      {
        "setup.ts": `
          export default function ({ provide }) {
            provide("date", new Date(0));
            provide("nested", { list: [1, { map: new Map([["big", 2n]]) }], nothing: undefined });
            provide("twice", "first");
            provide("twice", "second");
            provide(7, "a key that is not a string");
            provide("__proto__", "not the prototype");
            // What another process can't get arrives as process.send() with advanced serialization delivers it.
            provide("blob", new Blob(["text"]));
            provide("buffer", Buffer.from("text"));
          }
        `,
        "a.test.ts": `
          import defaultExport, { expect, inject, test } from "vitest";
          import * as namespace from "vitest";
          test("values", async () => {
            expect(inject("date")).toEqual(new Date(0));
            expect(inject("date")).toBeInstanceOf(Date);
            expect(inject("nested")).toEqual({ list: [1, { map: new Map([["big", 2n]]) }], nothing: undefined });
            expect(inject("nested")).toBe(inject("nested"));
            expect(inject("twice")).toBe("second");
            expect(inject("7")).toBe("a key that is not a string");
            expect(inject(7)).toBe("a key that is not a string");
            expect(inject("__proto__")).toBe("not the prototype");
            expect(inject("toString")).toBeUndefined();
            expect(inject("nobody provides this")).toBeUndefined();
            expect(inject()).toBeUndefined();
            expect(inject("blob")).toEqual({});
            expect(Buffer.isBuffer(inject("buffer"))).toBe(false);
            expect(inject("buffer")).toEqual(new Uint8Array(Buffer.from("text")));
            const forms = [namespace.inject, defaultExport.inject, require("vitest").inject, (await import("vitest")).inject];
            console.log("OUT=" + JSON.stringify(forms.map(form => form("twice"))));
          });
        `,
        "b.test.ts": `
          import { inject } from "vitest";
          // Not in a test: the value is there when the file loads.
          console.log("OUT=" + JSON.stringify(inject("twice")));
        `,
      },
      ["--global-setup", "./setup.ts", "--isolate"],
    );
    expect(out).toContain(" 1 pass\n 0 fail");
    expect({ printed: printed(out), exitCode }).toEqual({
      printed: [["second", "second", "second", "second"], "second"],
      exitCode: 0,
    });
  });

  test.each([
    // The files share one global, and so the clone.
    [[], [["a"], ["a", "b"]]],
    [["--isolate"], [["a"], ["b"]]],
    [oneWorker, [["a"], ["b"]]],
  ] as [string[], string[][]][])("each global gets a clone of its own: %j", async (flags, expected) => {
    const pushes = (name: string) => `
      import { inject } from "vitest";
      inject("list").push("${name}");
      console.log("OUT=" + JSON.stringify(inject("list")));
    `;
    const { out, exitCode } = await run(
      {
        "setup.ts": `export default ({ provide }) => provide("list", []);`,
        "a.test.ts": pushes("a"),
        "b.test.ts": pushes("b"),
      },
      ["--global-setup", "./setup.ts", ...flags],
    );
    expect({ printed: printed(out), exitCode }).toEqual({ printed: expected, exitCode: 0 });
  });

  test.each(eachWay)("a value larger than the buffer of a pipe arrives: %j", async flags => {
    const reads = `
      import { inject } from "vitest";
      const big = inject("big");
      console.log("OUT=" + JSON.stringify([big.length, big.slice(0, 3), big.slice(-3)]));
    `;
    const { out, exitCode } = await run(
      {
        "setup.ts": `export default ({ provide }) => provide("big", "abc" + Buffer.alloc(4 * 1024 * 1024, "x").toString() + "xyz");`,
        "a.test.ts": reads,
        "b.test.ts": reads,
      },
      ["--global-setup", "./setup.ts", ...flags],
      allWorkersStart,
    );
    const each = [4 * 1024 * 1024 + 6, "abc", "xyz"];
    expect({ printed: printed(out), exitCode }).toEqual({ printed: [each, each], exitCode: 0 });
  });

  test.each(eachWay)("what setup does to process.env is done to the environment of the test files: %j", async flags => {
    const reads = `console.log("OUT=" + JSON.stringify([process.env.SET_BY_SETUP, process.env.CHANGED_BY_SETUP, process.env.DELETED_BY_SETUP, process.env.INHERITED, process.env.NODE_ENV, process.env.FROM_DOTENV]));`;
    const files = (setupBody: string) => ({
      ".env.test": "FROM_DOTENV=from .env.test\n",
      "setup.ts": `export default async function ({ provide }) { ${setupBody} }`,
      "a.test.ts": reads,
      "b.test.ts": `
        import { inject } from "vitest";
        ${reads}
        console.log("OUT=" + JSON.stringify(inject("sees") ?? null));
      `,
    });
    const args = ["--global-setup", "./setup.ts", ...flags, ...(flags.length ? ["--parallel-delay=600000"] : [])];
    const env = {
      INHERITED: "inherited",
      CHANGED_BY_SETUP: "inherited",
      DELETED_BY_SETUP: "inherited",
      SET_BY_SETUP: undefined,
      NODE_ENV: undefined,
    };
    const [changed, replaced, untouched] = await Promise.all([
      run(
        files(`
          process.env.SET_BY_SETUP = "set";
          process.env.CHANGED_BY_SETUP = "changed";
          delete process.env.DELETED_BY_SETUP;
          provide("sees", [process.env.NODE_ENV, process.env.FROM_DOTENV, process.env.INHERITED]);
        `),
        args,
        env,
      ),
      run(
        files(`
          const { DELETED_BY_SETUP, ...rest } = process.env;
          process.env = { ...rest, SET_BY_SETUP: "set", CHANGED_BY_SETUP: "changed" };
        `),
        args,
        env,
      ),
      run(files(`void process.env.INHERITED;`), args, env),
    ]);
    const each = ["set", "changed", null, "inherited", "test", "from .env.test"];
    // The setup module has the environment of a test file.
    expect({ printed: printed(changed.out), exitCode: changed.exitCode }).toEqual({
      printed: [each, each, ["test", "from .env.test", "inherited"]],
      exitCode: 0,
    });
    expect({ printed: printed(replaced.out), exitCode: replaced.exitCode }).toEqual({
      printed: [each, each, null],
      exitCode: 0,
    });
    const asItWas = [null, "inherited", "inherited", "inherited", "test", "from .env.test"];
    expect({ printed: printed(untouched.out), exitCode: untouched.exitCode }).toEqual({
      printed: [asItWas, asItWas, null],
      exitCode: 0,
    });
  });

  test.each(eachWay)("a variable of an env file that setup deletes is missing in the test files: %j", async flags => {
    const reads = `console.log("OUT=" + JSON.stringify([process.env.DELETED_BY_SETUP ?? null, process.env.KEPT]));`;
    const { out, exitCode } = await run(
      {
        ".env.test": "DELETED_BY_SETUP=from .env.test\nKEPT=kept\n",
        "setup.ts": `
          export default function () {
            if (process.env.DELETED_BY_SETUP !== "from .env.test") throw new Error("setup does not see the env file");
            delete process.env.DELETED_BY_SETUP;
          }
        `,
        "a.test.ts": reads,
        "b.test.ts": reads,
      },
      ["--global-setup", "./setup.ts", ...flags],
      allWorkersStart,
    );
    expect({ printed: printed(out), exitCode }).toEqual({
      printed: [
        [null, "kept"],
        [null, "kept"],
      ],
      exitCode: 0,
    });
  });

  // /dev/stdin is a descriptor, so the first process hands on what it has read from the env files.
  test.each([
    [[], "delete process.env.BUN_OPTIONS;", null],
    [[], `process.env.BUN_OPTIONS = "--test-name-pattern=other";`, "--test-name-pattern=other"],
    ...(isPosix ? [[["--env-file=/dev/stdin"], "delete process.env.BUN_OPTIONS;", null]] : []),
    [["--parallel=2"], "delete process.env.BUN_OPTIONS;", null],
  ] as [string[], string, string | null][])(
    "the flags of BUN_OPTIONS stay, whatever setup does to the variable: %j %s",
    async (flags, setupBody, seenByTestFiles) => {
      const file = `
        import { test } from "bun:test";
        test("named in BUN_OPTIONS", () => console.log("OUT=" + JSON.stringify(process.env.BUN_OPTIONS ?? null)));
        test("other", () => console.log("OUT=" + JSON.stringify("the flag of BUN_OPTIONS is lost")));
      `;
      const { out, exitCode } = await run(
        { "setup.ts": `export default function () { ${setupBody} }`, "a.test.ts": file, "b.test.ts": file },
        ["--global-setup", "./setup.ts", ...flags],
        { ...allWorkersStart, BUN_OPTIONS: "--test-name-pattern=BUN_OPTIONS" },
      );
      expect({ printed: printed(out), exitCode }).toEqual({
        printed: [seenByTestFiles, seenByTestFiles],
        exitCode: 0,
      });
    },
  );

  // With --parallel a worker starts after setup, and reads the variable as setup left it.
  test("without --parallel, a setup module that sets BUN_OPTIONS gives the run no flag", async () => {
    const { out, exitCode } = await run(
      {
        "setup.ts": `export default function () { process.env.BUN_OPTIONS = "--test-name-pattern=other"; }`,
        "a.test.ts": `
          import { test } from "bun:test";
          test("a", () => console.log("OUT=" + JSON.stringify(process.env.BUN_OPTIONS)));
          test("other", () => {});
        `,
      },
      ["--global-setup", "./setup.ts"],
      { BUN_OPTIONS: undefined },
    );
    expect(out).toContain(" 2 pass\n 0 fail");
    expect({ printed: printed(out), exitCode }).toEqual({ printed: ["--test-name-pattern=other"], exitCode: 0 });
  });

  // A wrapper may write secrets to a file and remove it while setup runs.
  test.each(eachWay)("an env file that is removed while setup runs: %j", async flags => {
    const reads = `console.log("OUT=" + JSON.stringify(process.env.FROM_REMOVED_FILE ?? null));`;
    const { out, exitCode } = await run(
      {
        "secrets.env": "FROM_REMOVED_FILE=from the file\n",
        "setup.ts": `export default () => require("node:fs").rmSync("secrets.env");`,
        "a.test.ts": reads,
        "b.test.ts": reads,
      },
      ["--env-file=secrets.env", "--global-setup", "./setup.ts", ...flags],
      allWorkersStart,
    );
    expect({ printed: printed(out), exitCode }).toEqual({
      printed: ["from the file", "from the file"],
      exitCode: 0,
    });
  });

  test.each(eachWay)("--files-from names the files: %j", async flags => {
    const { out, log, exitCode } = await run(
      {
        "setup.ts": setup,
        "list.txt": "a.test.ts\nb.test.ts\n",
        "a.test.ts": readsSample,
        "b.test.ts": readsSample,
        "not-listed.test.ts": fails,
      },
      ["--files-from=list.txt", "--global-setup", "./setup.ts", ...flags],
      allWorkersStart,
    );
    expect(out).toContain(" 2 pass\n 0 fail");
    expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 0 });
  });

  test.skipIf(!isPosix)("an env file that is a descriptor of the first process alone", async () => {
    using dir = tempDir("global-setup-env-descriptor", {
      "variables": "FROM_DESCRIPTOR=from the descriptor\n",
      "setup.ts": `export default ({ provide }) => provide("seen by setup", process.env.FROM_DESCRIPTOR);`,
      "a.test.ts": `
        import { inject } from "vitest";
        console.log("OUT=" + JSON.stringify([process.env.FROM_DESCRIPTOR, inject("seen by setup")]));
      `,
    });
    const descriptor = openSync(join(String(dir), "variables"), "r");
    try {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--env-file=/dev/fd/3", "--global-setup", "./setup.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdio: ["ignore", "pipe", "pipe", descriptor],
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ printed: printed(stdout + stderr), exitCode }).toEqual({
        printed: [["from the descriptor", "from the descriptor"]],
        exitCode: 0,
      });
    } finally {
      closeSync(descriptor);
    }
  });

  // A pipe can be read once, and the first process has read it.
  describe.skipIf(!isPosix)("an env file that is a pipe", () => {
    async function runWithPipe(files: Record<string, string>, list: string, args: string[], then = "") {
      using dir = tempDir("global-setup-pipe", files);
      mkfifo(join(String(dir), "fifo"));
      await using writer = Bun.spawn({
        cmd: ["sh", "-c", `printf '${list}' > fifo; ${then}`],
        cwd: String(dir),
        env: bunEnv,
        stdio: ["ignore", "ignore", "ignore"],
      });
      const result = await runIn(String(dir), args, allWorkersStart);
      await writer.exited;
      return result;
    }

    // Some writers remove the pipe once it is read.
    test.each([
      [[], ""],
      [["--parallel=2"], ""],
      [[], "rm fifo"],
    ] as [string[], string][])("is read once, and the test files have its variables: %j %s", async (flags, then) => {
      const { out, exitCode } = await runWithPipe(
        {
          "setup.ts": `export default ({ provide }) => provide("seen by setup", process.env.FROM_PIPE);`,
          "a.test.ts": `
            import { inject } from "vitest";
            console.log("OUT=" + JSON.stringify([process.env.FROM_PIPE, inject("seen by setup")]));
          `,
          "b.test.ts": passes,
        },
        "FROM_PIPE=from the pipe\\n",
        ["--env-file=fifo", "--global-setup", "./setup.ts", ...flags],
        then,
      );
      expect({ printed: printed(out), exitCode }).toEqual({
        printed: [["from the pipe", "from the pipe"]],
        exitCode: 0,
      });
    });
  });

  test.each(eachWay)(
    "the test files run and the reports are written where bun test was started, and teardown runs where setup left the process: %j",
    async flags => {
      using dir = tempDir("global-setup-chdir", {
        // The log is a relative path. process.cwd() keeps what it returned until the directory changes.
        "setup.ts": `
          ${defineLog}
          const here = () => require("node:path").basename(process.cwd());
          export default ({ provide }) => {
            process.chdir("elsewhere");
            const server = Bun.serve({ port: 0, fetch: () => new Response(here()) });
            provide("url", server.url.href);
            provide("where setup left", here());
            process.on("exit", () => log("exit listener in " + here()));
            return async () => {
              await server.stop(true);
              log("teardown in " + here() + ", and keep is " + (require("node:fs").existsSync("keep") ? "found" : "missing"));
            };
          };
        `,
        "elsewhere/keep": "",
        "preload.ts": `globalThis.preloaded = true;`,
        "a.test.ts": `
          import { inject } from "vitest";
          const whereTheHandlerIs = await (await fetch(inject("url"))).text();
          console.log("OUT=" + JSON.stringify([
            require("node:path").basename(process.cwd()) === "elsewhere", globalThis.preloaded,
            inject("where setup left"), whereTheHandlerIs === "elsewhere",
          ]));
        `,
        "b.test.ts": passes,
      });
      const report = ["--reporter=junit", "--reporter-outfile=junit.xml"];
      const { out, log, exitCode } = await runIn(
        String(dir),
        [
          "--global-setup",
          "./setup.ts",
          "--preload",
          "./preload.ts",
          ...report,
          ...flags,
          "./a.test.ts",
          "./b.test.ts",
        ],
        allWorkersStart,
      );
      const logOfTeardown = join(String(dir), "elsewhere", "log");
      expect({
        printed: printed(out),
        log,
        logWhereSetupLeft: existsSync(logOfTeardown) ? readFileSync(logOfTeardown, "utf8").trim().split("\n") : [],
        exitCode,
        hasReport: existsSync(join(String(dir), "junit.xml")),
      }).toEqual({
        printed: [[false, true, "elsewhere", false]],
        log: [],
        logWhereSetupLeft: ["teardown in elsewhere, and keep is found", "exit listener in elsewhere"],
        exitCode: 0,
        hasReport: true,
      });
    },
  );

  // A relative path of a teardown function would lead to other files.
  test.each(eachWay)("teardown does not run if the directory where setup left the process is gone: %j", async flags => {
    const { out, log, exitCode } = await run(
      {
        "setup.ts": `
          const log = line => require("node:fs").appendFileSync(require("node:path").join(import.meta.dir, "log"), line + "\\n");
          export default () => {
            require("node:fs").mkdirSync("gone");
            process.chdir("gone");
            log("setup");
            return () => log("teardown");
          };
        `,
        "a.test.ts": `
          import { test } from "bun:test";
          test("removes the directory", () => require("node:fs").rmSync("gone", { recursive: true }));
        `,
        "b.test.ts": passes,
      },
      ["--global-setup", "./setup.ts", ...flags],
    );
    expect(out).toContain(" 2 pass\n 0 fail");
    expect(out).toContain("in which globalSetup left the process, so the teardown functions did not run");
    expect({ log, exitCode }).toEqual({ log: ["setup"], exitCode: 1 });
  });

  // That process has no main module. A script that checks whether it is the entry point finds a test file, as in a preload.
  test.each(eachWay)("process.argv[1] in a setup module is the first test file: %j", async flags => {
    const { out, exitCode } = await run(
      {
        "setup.ts": `
          import { isEntryPoint } from "./migrate";
          const names = argv => argv.slice(1).map(it => require("node:path").basename(it));
          export default ({ provide }) => provide("seen by setup", [isEntryPoint, import.meta.main, names(process.argv), names(Bun.argv)]);
        `,
        "migrate.ts": `
          import { pathToFileURL } from "node:url";
          export const isEntryPoint = import.meta.url === pathToFileURL(process.argv[1]).href;
        `,
        "a.test.ts": `
          import { inject } from "vitest";
          console.log("OUT=" + JSON.stringify(inject("seen by setup")));
        `,
        "b.test.ts": passes,
      },
      ["--global-setup", "./setup.ts", ...flags, "./a.test.ts", "./b.test.ts"],
    );
    const argv = ["a.test.ts"];
    expect({ printed: printed(out), exitCode }).toEqual({ printed: [[false, false, argv, argv]], exitCode: 0 });
  });

  // Only the listeners of setup follow Vitest. Its checks follow the module that expect() is from, as in a preload.
  test("expect() from bun:test in a setup module has the rules of bun:test", async () => {
    const { out, exitCode } = await run(
      {
        "setup.ts": `
          import { expect } from "bun:test";
          export default function () {
            expect([1, undefined]).toEqual([1]);
          }
        `,
        "a.test.ts": passes,
      },
      ["--global-setup", "./setup.ts"],
    );
    expect(out).toContain(" 1 pass\n 0 fail");
    expect(exitCode).toBe(0);
  });

  // The process that ran the setup modules chose the files, and with them how many processes run them.
  test.each([[[]], [["--parallel=2"]]] as string[][][])(
    "a test file that setup writes does not run, and the files that were found read the values: %j",
    async flags => {
      const { out, exitCode } = await run(
        {
          "setup.ts": `
            export default function ({ provide }) {
              require("node:fs").writeFileSync("new.test.ts", 'console.log("OUT=" + JSON.stringify("new file"));');
              provide("sample", "provided");
            }
          `,
          "a.test.ts": `
            import { inject } from "vitest";
            console.log("OUT=" + JSON.stringify(inject("sample") ?? null));
          `,
        },
        ["--global-setup", "./setup.ts", ...flags],
      );
      expect(out).toContain(" across 1 file.");
      expect({ printed: printed(out), exitCode }).toEqual({ printed: ["provided"], exitCode: 0 });
    },
  );

  test.each(eachWay)("--seed runs the files in the same order: %j", async flags => {
    const names = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const files = Object.fromEntries(
      names.map(name => [`${name}.test.ts`, `console.log("OUT=" + JSON.stringify("${name}"));`]),
    );
    using dir = tempDir("global-setup-seed", { "noop.ts": `export default function () {}`, ...files });
    // One worker takes the files in the order of the run.
    const args = ["--seed=7", ...flags, ...(flags.length ? ["--parallel-delay=600000"] : [])];
    const without = await runIn(String(dir), args);
    const withSetup = await runIn(String(dir), ["--global-setup", "./noop.ts", ...args]);
    expect(printed(without.out)).not.toEqual(names);
    expect({ printed: printed(withSetup.out), exitCode: withSetup.exitCode }).toEqual({
      printed: printed(without.out),
      exitCode: 0,
    });
  });

  // Some thenables start their work in then(): a Bun Shell command does.
  test.each(eachWay)("setup and teardown are awaited as await does it: %j", async flags => {
    const { out, log, exitCode } = await run(
      {
        "shell.ts": `
          import { $ } from "bun";
          export const setup = () => $\`echo "shell setup" >> log\`;
          export const teardown = () => $\`echo "shell teardown" >> log\`;
        `,
        "thenable.ts": `
          ${defineLog}
          const later = (line, value) => ({
            then(resolve) {
              setTimeout(() => { log(line); resolve(value); }, 1);
            },
          });
          export default ({ provide }) => {
            provide("sample", "provided");
            return later("thenable setup", () => later("thenable teardown"));
          };
        `,
        "a.test.ts": readsSample,
        "b.test.ts": readsSample,
      },
      ["--global-setup", "./shell.ts", "--global-setup", "./thenable.ts", ...flags],
    );
    expect(out).toContain(" 2 pass\n 0 fail");
    expect({ log, exitCode }).toEqual({
      log: ["shell setup", "thenable setup", "thenable teardown", "shell teardown"],
      exitCode: 0,
    });
  });

  test("a setup module imports what a file may import", async () => {
    const { out, exitCode } = await run(
      {
        "setup.ts": `
          import path from "./schema.sql";
          import { helper } from "./helper";
          export default async function ({ provide }) {
            const { default: later } = await import("./later.sql");
            provide("paths", [path, later, helper].map(it => require("node:path").basename(it)));
          }
        `,
        "helper.ts": `export const helper = "helper";`,
        "schema.sql": "CREATE TABLE a (b int);",
        "later.sql": "CREATE TABLE c (d int);",
        "a.test.ts": `
          import { inject } from "vitest";
          console.log("OUT=" + JSON.stringify(inject("paths")));
        `,
      },
      ["--global-setup", "./setup.ts"],
    );
    expect({ printed: printed(out), exitCode }).toEqual({
      printed: [["schema.sql", "later.sql", "helper"]],
      exitCode: 0,
    });
  });

  test("a server and a process that setup starts outlive every isolated test file", async () => {
    const reaches = `
      import { expect, inject, test } from "vitest";
      test("reaches what setup started", async () => {
        const response = await fetch(inject("url"));
        console.log("OUT=" + JSON.stringify(await response.text()));
        // Throws if the process is gone.
        process.kill(inject("pid"), 0);
      });
    `;
    const { out, log, exitCode } = await run(
      {
        "setup.ts": `
          ${defineLog}
          export default async function ({ provide }) {
            let hits = 0;
            const server = Bun.serve({ port: 0, fetch: () => new Response("hit " + ++hits) });
            const child = Bun.spawn({
              cmd: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
              stdio: ["ignore", "ignore", "ignore"],
            });
            provide("url", server.url.href);
            provide("pid", child.pid);
            return async () => {
              child.kill();
              await child.exited;
              await server.stop(true);
              log("teardown after " + hits + " hits");
            };
          }
        `,
        "a.test.ts": reaches,
        "b.test.ts": reaches,
        "c.test.ts": reaches,
      },
      ["--global-setup", "./setup.ts", "--isolate"],
    );
    expect(out).toContain(" 3 pass\n 0 fail");
    expect({ printed: printed(out), log, exitCode }).toEqual({
      printed: ["hit 1", "hit 2", "hit 3"],
      log: ["teardown after 3 hits"],
      exitCode: 0,
    });
  });

  test.each([[[]], [oneWorker]] as string[][][])(
    "a value provided while the files run reaches the files that start after it: %j",
    async flags => {
      const { out, exitCode } = await run(
        {
          "setup.ts": `
            export default function ({ provide }) {
              let count = 0;
              provide("count", count);
              const server = Bun.serve({
                port: 0,
                fetch() {
                  provide("count", ++count);
                  return new Response("ok");
                },
              });
              provide("url", server.url.href);
              return () => server.stop(true);
            }
          `,
          "a.test.ts": `
            import { inject, test } from "vitest";
            test("a", async () => {
              const before = inject("count");
              await fetch(inject("url"));
              // The file keeps the values that it started with.
              console.log("OUT=" + JSON.stringify([before, inject("count")]));
            });
          `,
          "b.test.ts": `
            import { inject, test } from "vitest";
            test("b", () => console.log("OUT=" + JSON.stringify([inject("count")])));
          `,
        },
        ["--global-setup", "./setup.ts", ...flags],
      );
      expect({ printed: printed(out), exitCode }).toEqual({ printed: [[0, 0], [1]], exitCode: 0 });
    },
  );

  test("inject() in a setup module gives the value that was provided last", async () => {
    const { out, exitCode } = await run(
      {
        "setup.ts": `
          import { inject } from "vitest";
          export default function ({ provide }) {
            provide("count", 0);
            const first = inject("count");
            provide("count", first + 1);
            provide("seen by setup", [first, inject("count")]);
          }
        `,
        "a.test.ts": `
          import { inject } from "vitest";
          console.log("OUT=" + JSON.stringify([inject("seen by setup"), inject("count")]));
        `,
      },
      ["--global-setup", "./setup.ts"],
    );
    expect({ printed: printed(out), exitCode }).toEqual({ printed: [[[0, 1], 1]], exitCode: 0 });
  });

  // One process runs the files as it does without --global-setup: it has the terminal, the flags and the report.
  describe("without --parallel, a setup module that does nothing changes nothing", () => {
    const noop = { "noop.ts": `export default function () {}` };
    // Both runs are in one directory, so the paths in what they print are the same.
    async function both(files: Record<string, string>, args: string[], stdin?: string) {
      using dir = tempDir("global-setup-same", { ...noop, ...files });
      // A new snapshot is an error in CI.
      const env = { JEST_WORKER_ID: undefined, BUN_TEST_WORKER_ID: undefined, CI: "false", GITHUB_ACTIONS: undefined };
      const results: (Omit<Run, "out"> & { hasReport: boolean })[] = [];
      for (const extra of [[], ["--global-setup", "./noop.ts"]]) {
        const { stdout, stderr, log, exitCode } = await runIn(String(dir), [...extra, ...args], env, stdin);
        const withoutTimes = (text: string) => text.replace(/\[\d+(\.\d+)?\s*m?s\]/g, "[time]");
        const report = join(String(dir), "junit.xml");
        results.push({
          stdout: withoutTimes(stdout),
          stderr: withoutTimes(stderr),
          log,
          exitCode,
          hasReport: existsSync(report),
        });
        for (const left of ["log", "junit.xml", "__snapshots__"]) {
          rmSync(join(String(dir), left), { force: true, recursive: true });
        }
      }
      return results;
    }

    test.each([[[]], [["--isolate"]], [["--parallel=1"]]] as string[][][])(
      "output, stdin, arguments, worker ids, the order of the files and the hooks of a preload: %j",
      async flags => {
        const file = (name: string) => `
          import { test } from "bun:test";
          test("${name}", async () => {
            console.log("to stdout from ${name}", await Bun.stdin.text());
            console.error("to stderr from ${name}", JSON.stringify([
              Bun.argv.slice(2), process.argv.slice(2), process.execArgv, !!process.stdout.isTTY,
              process.env.JEST_WORKER_ID, process.env.BUN_TEST_WORKER_ID, process.env.VITEST_POOL_ID, process.env.VITEST_WORKER_ID,
              process.env.FROM_ENV_FILE,
            ]));
          });
        `;
        const files = {
          // Bun reads this one when it starts, and an env file comes too late for that.
          ".env": "FORCE_COLOR=1\nFROM_ENV_FILE=yes\n",
          "preload.ts": `
            import { afterAll, beforeAll } from "bun:test";
            ${defineLog}
            log("preload module");
            beforeAll(() => log("preload beforeAll"));
            afterAll(() => log("preload afterAll"));
          `,
          // In the order in which they are named, which is not that of their names.
          "b.test.ts": file("b"),
          "a.test.ts": file("a"),
        };
        const args = ["--preload", "./preload.ts", ...flags, "./b.test.ts", "./a.test.ts", "--", "for", "the tests"];
        const [without, withSetup] = await both(files, args, "typed");
        expect(without.stdout).toContain("to stdout from b typed");
        // --parallel implies --isolate.
        expect(without.log.length).toBe(flags.length ? 6 : 3);
        expect(withSetup).toEqual(without);
        expect(without.exitCode).toBe(0);
      },
    );

    test.each([
      [["--cwd=sub"], undefined],
      [["--cwd", "sub"], undefined],
      [[], "--cwd=sub"],
    ] as [string[], string | undefined][])(
      "a relative --cwd is read once: %j, BUN_OPTIONS=%j",
      async (flags, options) => {
        using dir = tempDir("global-setup-cwd", {
          "sub/noop.ts": `export default function () {}`,
          "sub/a.test.ts": `console.log("OUT=" + JSON.stringify(require("node:path").basename(process.cwd())));`,
          // Found if --cwd is not applied, and if it is applied twice.
          "a.test.ts": `console.log("OUT=" + JSON.stringify("not in sub"));`,
          "sub/sub/a.test.ts": `console.log("OUT=" + JSON.stringify("in sub twice"));`,
        });
        const env = { BUN_OPTIONS: options };
        const without = await runIn(String(dir), [...flags, "./a.test.ts"], env);
        const withSetup = await runIn(String(dir), ["--global-setup", "./noop.ts", ...flags, "./a.test.ts"], env);
        expect({ printed: printed(without.out), exitCode: without.exitCode }).toEqual({
          printed: ["sub"],
          exitCode: 0,
        });
        expect({ printed: printed(withSetup.out), exitCode: withSetup.exitCode }).toEqual({
          printed: ["sub"],
          exitCode: 0,
        });
      },
    );

    // Bun reads FORCE_COLOR when it starts, and an env file comes too late for that.
    test("env files in a list, and one that does not exist", async () => {
      const [without, withSetup] = await both(
        {
          ".env.a": "FORCE_COLOR=1\nFROM_A=a\n",
          ".env.b": "FROM_B=b\n",
          "a.test.ts": `
            import { test } from "bun:test";
            test("a", () => console.log(process.env.FROM_A, process.env.FROM_B));
          `,
        },
        ["--env-file=.env.a,.env.b", "--env-file=.env.missing"],
      );
      expect(without.stdout).toContain("a b\n");
      expect(withSetup).toEqual(without);
      expect(without.exitCode).toBe(0);
    });

    test("a timer that a test file leaves behind runs where it does without setup modules", async () => {
      const leaves = `
        import { test } from "bun:test";
        test("leaves a timer", () => void setTimeout(() => { throw new Error("left behind"); }, 0));
      `;
      const waits = `import { test } from "bun:test"; test("waits", () => Bun.sleep(5));`;
      const [without, withSetup] = await both({ "a.test.ts": leaves, "b.test.ts": waits }, []);
      expect(without.stderr).toContain("error: left behind");
      expect(withSetup).toEqual(without);
      expect(without.exitCode).toBe(1);
    });

    test("--bail counts tests", async () => {
      const failsTwice = `
        import { test, expect } from "bun:test";
        test("first", () => expect(1).toBe(2));
        test("second", () => expect(1).toBe(3));
      `;
      const [without, withSetup] = await both({ "a.test.ts": failsTwice, "b.test.ts": passes }, ["--bail=1"]);
      expect(without.stderr).toContain("Bailed out after 1 failure");
      expect(without.stderr).not.toContain("second");
      expect(withSetup).toEqual(without);
      expect(without.exitCode).toBe(1);
    });

    test("process.exit() in a test ends the run with its code", async () => {
      const exits = `import { test } from "bun:test"; test("exits", () => process.exit(7));`;
      const [without, withSetup] = await both({ "a.test.ts": exits, "b.test.ts": passes }, []);
      expect(withSetup).toEqual(without);
      expect(without.exitCode).toBe(7);
    });

    test("the reporter writes its file, and a new snapshot is counted", async () => {
      const snapshots = `import { test, expect } from "bun:test"; test("snapshot", () => expect(1).toMatchSnapshot());`;
      const args = ["--reporter=junit", "--reporter-outfile=junit.xml"];
      const [without, withSetup] = await both({ "a.test.ts": snapshots, "b.test.ts": fails }, args);
      expect(without.stderr).toContain("snapshots: +1 added");
      expect(without.hasReport).toBe(true);
      expect(withSetup).toEqual(without);
      expect(without.exitCode).toBe(1);
    });
  });

  describe("teardown runs once, after the report, however the run ends", () => {
    const files = { "setup.ts": setup, "a.test.ts": fails, "b.test.ts": readsSample };

    test.each(eachWay)("a test fails: %j", async flags => {
      const { out, log, exitCode } = await run(
        {
          ...files,
          "setup.ts": `
            ${defineLog}
            export default () => () => log("teardown, and the report is " + (require("node:fs").existsSync("junit.xml") ? "written" : "missing"));
          `,
          "b.test.ts": passes,
        },
        ["--global-setup", "./setup.ts", "--reporter=junit", "--reporter-outfile=junit.xml", ...flags],
        allWorkersStart,
      );
      expect(out).toContain(" 1 pass\n 1 fail");
      expect({ log, exitCode }).toEqual({ log: ["teardown, and the report is written"], exitCode: 1 });
    });

    test.each(eachWay)("--bail: %j", async flags => {
      const { out, log, exitCode } = await run(files, ["--global-setup", "./setup.ts", "--bail=1", ...flags]);
      expect(out).toContain("Bailed out after 1 failure");
      expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 1 });
    });

    test.each([
      [[], 3],
      // The next process of the worker gets the values too.
      [oneWorker, 1],
    ] as [string[], number][])("a test file ends its process: %j", async (flags, code) => {
      const { out, log, exitCode } = await run(
        {
          ...files,
          "a.test.ts": `import { test } from "bun:test"; test("exits", () => process.exit(3));`,
          "c.test.ts": readsSample,
        },
        ["--global-setup", "./setup.ts", ...flags],
      );
      if (flags.length) {
        expect(out).toContain("a.test.ts (worker crashed: exit code 3)");
        expect(out).toContain(" 2 pass\n 1 fail");
      }
      expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: code });
    });

    // That process cannot say so itself.
    test.skipIf(!isPosix)("the process that runs every test file is killed", async () => {
      const { out, log, exitCode } = await run(
        {
          ...files,
          "a.test.ts": `import { test } from "bun:test"; test("is killed", () => process.kill(process.pid, "SIGKILL"));`,
        },
        ["--global-setup", "./setup.ts"],
      );
      expect(out).toContain("error: the process that runs the test files crashed: SIGKILL");
      expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 137 });
    });

    // Linux refuses to start a process with a variable of 128 KB. Without --global-setup the run ends as it did.
    test.skipIf(!isLinux).each([
      [["--global-setup", "./too-large.ts"], "failed to start the process that runs the test files"],
      [["--global-setup", "./too-large.ts", "--parallel=2"], "failed to spawn test worker"],
      [["--parallel=2", "--reporter=junit", "--reporter-outfile=junit.xml"], "failed to spawn test worker"],
    ] as [string[], string][])("no process can start: %j", async (args, message) => {
      const hasSetup = args.includes("--global-setup");
      using dir = tempDir("global-setup-no-process", {
        ...files,
        "too-large.ts": `
          ${defineLog}
          export default function () {
            process.env.TOO_LARGE = Buffer.alloc(200_000, "x").toString();
            return () => log("teardown");
          }
        `,
        ...(hasSetup ? {} : { ".env": `TOO_LARGE=${Buffer.alloc(200_000, "x").toString()}\n` }),
      });
      const { out, log, exitCode } = await runIn(String(dir), args);
      expect(out).toContain(message);
      expect(out).not.toContain("a.test.ts:");
      expect({ log, exitCode, hasReport: existsSync(join(String(dir), "junit.xml")) }).toEqual({
        log: hasSetup ? ["teardown"] : [],
        exitCode: 1,
        hasReport: false,
      });
    });

    // A file is in the way of the directory for the coverage report.
    test("the coverage report of --parallel cannot be written", async () => {
      const coverage = ["--coverage", "--coverage-reporter=lcov", "--coverage-dir=in-the-way/coverage"];
      const { out, log, exitCode } = await run(
        {
          ...files,
          "covered.ts": `export const covered = () => 1;`,
          "a.test.ts": `import { covered } from "./covered"; import { test } from "bun:test"; test("a", () => void covered());`,
          "in-the-way": "",
        },
        ["--global-setup", "./setup.ts", "--parallel=2", ...coverage],
        allWorkersStart,
      );
      expect(out).toContain("Failed to write lcov.info");
      expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 1 });
    });

    test.each(eachWay)("a teardown throws: the run fails, and the others still run: %j", async flags => {
      const { out, log, exitCode } = await run(
        {
          ...files,
          "a.test.ts": passes,
          "throws.ts": `export function teardown() { throw new Error("teardown failed on purpose"); }`,
        },
        ["--global-setup", "./setup.ts", "--global-setup", "./throws.ts", ...flags],
      );
      expect(out).toContain("error: teardown failed on purpose");
      expect(out).toContain(" 2 pass\n 0 fail");
      // As in Jest, Node.js and Vitest 5.
      expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 1 });
    });

    test.each(eachWay)(
      "a later setup throws: no test file runs, and the modules that did set up are torn down: %j",
      async flags => {
        const { out, log, exitCode } = await run(
          {
            ...files,
            "throws.ts": `export default async function () { throw new Error("setup failed on purpose"); }`,
          },
          ["--global-setup", "./setup.ts", "--global-setup", "./throws.ts", ...flags],
        );
        expect(out).toContain("error: setup failed on purpose");
        expect(out).toContain(`error: globalSetup "./throws.ts" failed, so no test file was run`);
        expect(out).not.toContain("a.test.ts:");
        expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 1 });
      },
    );

    test.each(eachWay)("a run that failed stays failed, whatever teardown and exit listeners do: %j", async flags => {
      const endsWith = (ending: string) =>
        run(
          {
            "setup.ts": `${defineLog}\nexport default function () { ${ending} }`,
            "a.test.ts": fails,
            "b.test.ts": passes,
          },
          ["--global-setup", "./setup.ts", ...flags],
        );
      const [exits, listener, exitsInListener] = await Promise.all([
        endsWith(`return () => { log("teardown"); process.exit(0); };`),
        endsWith(`process.on("exit", () => { process.exitCode = 0; log("exit listener"); });`),
        endsWith(`process.on("exit", () => { log("exit listener"); process.exit(0); });`),
      ]);
      expect({ log: exits.log, exitCode: exits.exitCode }).toEqual({ log: ["teardown"], exitCode: 1 });
      expect({ log: listener.log, exitCode: listener.exitCode }).toEqual({ log: ["exit listener"], exitCode: 1 });
      expect({ log: exitsInListener.log, exitCode: exitsInListener.exitCode }).toEqual({
        log: ["exit listener"],
        exitCode: 1,
      });
    });

    // The cleanup is not awaited, and fails before its first real wait.
    test.each(eachWay)("a teardown whose cleanup rejects without being awaited fails the run: %j", async flags => {
      const cleanup = `const cleanup = async () => { throw new Error("cleanup failed on purpose"); };`;
      const endsWith = (files: Record<string, string>, modules: string[]) =>
        run({ ...files, "a.test.ts": passes, "b.test.ts": passes }, [
          ...modules.flatMap(module => ["--global-setup", module]),
          ...flags,
        ]);
      const [sync, async_, beforeExit, handled] = await Promise.all([
        endsWith({ "setup.ts": `${cleanup}\nexport default () => () => { cleanup(); };` }, ["./setup.ts"]),
        endsWith({ "setup.ts": `${cleanup}\nexport default () => async () => { cleanup(); };` }, ["./setup.ts"]),
        // The teardown functions run in reverse, so the one that ends the process is the last.
        endsWith(
          {
            "exits.ts": `export default () => () => process.exit(0);`,
            "setup.ts": `${cleanup}\nexport default () => () => { cleanup(); };`,
          },
          ["./exits.ts", "./setup.ts"],
        ),
        endsWith(
          {
            "setup.ts": `
              ${defineLog}
              ${cleanup}
              export default () => {
                process.on("unhandledRejection", reason => log("unhandledRejection: " + reason.message));
                return () => { cleanup(); };
              };
            `,
          },
          ["./setup.ts"],
        ),
      ]);
      for (const { out, exitCode } of [sync, async_, beforeExit]) {
        expect(out).toContain("error: cleanup failed on purpose");
        expect(out).toContain(" 2 pass\n 0 fail");
        expect(exitCode).toBe(1);
      }
      expect(handled.out).not.toContain("cleanup failed on purpose");
      expect({ log: handled.log, exitCode: handled.exitCode }).toEqual({
        log: ["unhandledRejection: cleanup failed on purpose"],
        exitCode: 0,
      });
    });

    test.each(eachWay)(
      "a teardown that failed fails the run, also if the next one ends the process: %j",
      async flags => {
        const { out, log, exitCode } = await run(
          {
            "exits.ts": `${defineLog}\nexport default () => () => { log("teardown that exits"); process.exit(0); };`,
            "throws.ts": `export default () => () => { throw new Error("teardown failed on purpose"); };`,
            "a.test.ts": passes,
            "b.test.ts": passes,
          },
          ["--global-setup", "./exits.ts", "--global-setup", "./throws.ts", ...flags],
        );
        expect(out).toContain("error: teardown failed on purpose");
        expect({ log, exitCode }).toEqual({ log: ["teardown that exits"], exitCode: 1 });
      },
    );

    // A migration script that a setup module imports may end with process.exit(0).
    test.each(eachWay)(
      "a setup module that ends the process with 0 before the run has ended fails the run: %j",
      async flags => {
        const message = "error: a globalSetup module ended the process with code 0 before the test run ended";
        const endsIn = (setup: string) =>
          run({ "setup.ts": setup, "a.test.ts": passes, "b.test.ts": passes }, [
            "--global-setup",
            "./setup.ts",
            ...flags,
          ]);
        const [whileLoading, inSetup, withCode] = await Promise.all([
          endsIn(`process.exit(0);`),
          endsIn(`export default async function () { await Bun.sleep(1); process.exit(0); }`),
          endsIn(`export default function () { process.exit(3); }`),
        ]);
        for (const { out, exitCode } of [whileLoading, inSetup]) {
          expect(out).toContain(message);
          expect(out).not.toContain("a.test.ts:");
          expect(exitCode).toBe(1);
        }
        expect(withCode.out).not.toContain(message);
        expect(withCode.exitCode).toBe(3);

        // What setup left running ends the process while the test files run.
        const { out, exitCode } = await run(
          {
            "setup.ts": `
            export default function ({ provide }) {
              const server = Bun.serve({ port: 0, fetch: () => process.exit(0) });
              provide("url", server.url.href);
            }
          `,
            "a.test.ts": `
            import { inject, test } from "vitest";
            test("asks", async () => void (await fetch(inject("url")).catch(() => {})));
          `,
            "b.test.ts": passes,
          },
          ["--global-setup", "./setup.ts", ...flags],
        );
        expect(out).toContain(message);
        expect(exitCode).toBe(1);
      },
    );

    // The kernel ends at most the workers with that process, and a worker that is killed ends nothing.
    test.skipIf(!isPosix)(
      "what a test file started ends if what setup left running ends the process of --parallel",
      async () => {
        using dir = tempDir("global-setup-exit-with-workers", {
          "setup.ts": `
            export default function ({ provide }) {
              const server = Bun.serve({ port: 0, fetch: () => process.exit(1) });
              provide("url", server.url.href);
            }
          `,
          "started.ts": `
            import { writeFileSync } from "node:fs";
            process.on("SIGTERM", () => {
              writeFileSync("got-sigterm", "");
              process.exit(0);
            });
            setInterval(() => {}, 1000);
            writeFileSync("pid", String(process.pid));
          `,
          "a.test.ts": `
            import { inject, test } from "vitest";
            import { existsSync } from "node:fs";
            test("starts a process", async () => {
              Bun.spawn({ cmd: [process.execPath, "started.ts"], env: process.env, stdio: ["ignore", "ignore", "ignore"] });
              while (!existsSync("pid")) await Bun.sleep(5);
              await fetch(inject("url")).catch(() => {});
              await new Promise(() => {});
            }, 60_000);
          `,
          "b.test.ts": passes,
        });
        // With this flag, which the ASAN lanes set, the kernel kills that process with its worker, and it gets no SIGTERM.
        const { exitCode } = await runIn(String(dir), ["--global-setup", "./setup.ts", ...oneWorker], {
          BUN_FEATURE_FLAG_NO_ORPHANS: undefined,
        });
        const pid = Number(readFileSync(join(String(dir), "pid"), "utf8"));
        const isGone = await untilGone(pid, 3000);
        // Not left behind by a run of this test that fails.
        if (!isGone) process.kill(pid, "SIGKILL");
        expect({ isGone, gotSigterm: existsSync(join(String(dir), "got-sigterm")), exitCode }).toEqual({
          isGone: true,
          gotSigterm: true,
          exitCode: 1,
        });
      },
    );

    test.each(eachWay)('process.exitCode and process.on("exit") are those of the run: %j', async flags => {
      const withCode = (code: number, testFile: string) =>
        run(
          {
            "setup.ts": `
              ${defineLog}
              export default function () {
                process.on("exit", code => log("exit listener with " + code));
                return () => { process.exitCode = ${code}; };
              }
            `,
            "a.test.ts": testFile,
            "b.test.ts": passes,
          },
          ["--global-setup", "./setup.ts", ...flags],
        );
      const [passing, failing, madeToPass] = await Promise.all([
        withCode(7, passes),
        withCode(7, fails),
        withCode(0, fails),
      ]);
      expect({ log: passing.log, exitCode: passing.exitCode }).toEqual({ log: ["exit listener with 7"], exitCode: 7 });
      expect({ log: failing.log, exitCode: failing.exitCode }).toEqual({ log: ["exit listener with 7"], exitCode: 7 });
      // A run that failed stays failed.
      expect({ log: madeToPass.log, exitCode: madeToPass.exitCode }).toEqual({
        log: ["exit listener with 1"],
        exitCode: 1,
      });

      // Setup sets it too, and a run that fails overrides it.
      const inSetup = (testFile: string, inTeardown = "") =>
        run(
          {
            "setup.ts": `export default () => { process.exitCode = 5; return () => { ${inTeardown} }; };`,
            "a.test.ts": testFile,
            "b.test.ts": passes,
          },
          ["--global-setup", "./setup.ts", ...flags],
        );
      // What setup set is not a failure of the run, so teardown can take it back. A failure of the run stays.
      const [passingAfter, failingAfter, takenBack, notTakenBack] = await Promise.all([
        inSetup(passes),
        inSetup(fails),
        inSetup(passes, `process.exitCode = 0;`),
        inSetup(fails, `process.exitCode = 0;`),
      ]);
      expect([passingAfter.exitCode, failingAfter.exitCode, takenBack.exitCode, notTakenBack.exitCode]).toEqual([
        5, 1, 0, 1,
      ]);
    });
  });

  describe.skipIf(!isPosix)("signals", () => {
    type Signal = "SIGTERM" | "SIGINT" | "SIGHUP" | "SIGQUIT";
    const numberOf = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGTERM: 15 };
    async function runUntilAsked(files: Record<string, string>, flags: string[], signal: Signal) {
      await using ask = askServer();
      using dir = tempDir("global-setup-signal", files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--global-setup", "./setup.ts", ...flags],
        env: { ...bunEnv, ...allWorkersStart, ASK_URL: ask.url },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      await before(proc, ask.asked);
      proc.kill(signal);
      const { out, exitCode, signalCode } = await endOf(proc);
      const log = readFileSync(join(String(dir), "log"), "utf8")
        .trim()
        .split("\n");
      return { out, log, exitCode, signalCode };
    }

    // As with nohup. A process that Bun starts ignores no signal by itself. A listener of a setup module replaces the
    // action that bun test was started with, and its removal does not put it back.
    test.each([
      ["no listener in setup", ""],
      ["a listener in setup", `process.on("SIGHUP", () => {});`],
      [
        "a listener that setup removes",
        `const listener = () => {}; process.on("SIGHUP", listener); process.off("SIGHUP", listener);`,
      ],
    ])(
      "a signal that bun test was started to ignore is ignored by the process that runs the files: %s",
      async (_, inSetup) => {
        using dir = tempDir("global-setup-ignored-signal", {
          "setup.ts": setup.replace(`log("setup");`, `log("setup"); ${inSetup}`),
          "a.test.ts": `
            import { test } from "bun:test";
            test("gets SIGHUP", async () => {
              // The first process was started to ignore it and passes it on all the same. This process ignores it,
              // from wherever it comes, because no test file listens for it.
              process.kill(process.ppid, "SIGHUP");
              process.kill(process.pid, "SIGHUP");
              await Bun.sleep(1);
            });
          `,
        });
        await using proc = Bun.spawn({
          cmd: ["sh", "-c", `trap "" HUP; exec "$0" "$@"`, bunExe(), "test", "--global-setup", "./setup.ts"],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const { out, exitCode, signalCode } = await endOf(proc);
        expect(out).toContain(" 1 pass\n 0 fail");
        expect({
          log: readFileSync(join(String(dir), "log"), "utf8")
            .trim()
            .split("\n"),
          exitCode,
          signalCode,
        }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 0, signalCode: null });
      },
    );

    // A script without job control starts a background job with SIGINT ignored, and nohup ignores SIGHUP. The first
    // process passes such a signal on, and it never ends that process or skips teardown.
    test.each([
      ["a test file that listens for it gets it", `process.once("SIGHUP", resolve);`, " 1 pass\n 0 fail", 0],
      // Bun puts back the default action when the last listener goes, so the signal ends the test process.
      [
        "it ends a test process that stopped listening, and teardown runs",
        `process.once("SIGHUP", resolve); process.off("SIGHUP", resolve);`,
        "error: the process that runs the test files crashed: SIGHUP",
        129,
      ],
    ] as [string, string, string, number][])(
      "a signal that bun test was started to ignore is passed on: %s",
      async (_, listens, message, code) => {
        using dir = tempDir("global-setup-ignored-signal-passed-on", {
          "setup.ts": setup,
          "a.test.ts": `
            import { test } from "bun:test";
            test("gets SIGHUP", async () => {
              const { promise, resolve } = Promise.withResolvers();
              ${listens}
              process.kill(process.ppid, "SIGHUP");
              await promise;
            });
          `,
        });
        await using proc = Bun.spawn({
          cmd: ["sh", "-c", `trap "" HUP; exec "$0" "$@"`, bunExe(), "test", "--global-setup", "./setup.ts"],
          env: bunEnv,
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const { out, exitCode, signalCode } = await endOf(proc);
        expect(out).toContain(message);
        expect({
          log: readFileSync(join(String(dir), "log"), "utf8")
            .trim()
            .split("\n"),
          exitCode,
          signalCode,
        }).toEqual({ log: ["module", "setup", "teardown"], exitCode: code, signalCode: null });
      },
    );

    // The process that runs the files starts with the default action for every signal, and ignores this one only once
    // it has read its arguments. The timer of setup fires as soon as the first process waits for that one.
    test("a signal that bun test was started to ignore does not end a test process that is starting", async () => {
      using dir = tempDir("global-setup-ignored-signal-at-start", {
        "setup.ts": setup
          .replace("async function setup", "function setup")
          .replace("await Bun.sleep(1);", "")
          .replace(
            `project.provide("sample", "provided");`,
            `setTimeout(() => process.kill(process.pid, "SIGHUP"), 0);`,
          ),
        "a.test.ts": passes,
      });
      await using proc = Bun.spawn({
        cmd: ["sh", "-c", `trap "" HUP; exec "$0" "$@"`, bunExe(), "test", "--global-setup", "./setup.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const { out, exitCode, signalCode } = await endOf(proc);
      expect(out).toContain(" 1 pass\n 0 fail");
      expect({
        log: readFileSync(join(String(dir), "log"), "utf8")
          .trim()
          .split("\n"),
        exitCode,
        signalCode,
      }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 0, signalCode: null });
    });

    // The signal names the first process alone, and each one that is passed on has a row here. What SIGQUIT does to a
    // process that does not handle it is a core file.
    test.each(["SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT"] as Signal[])(
      "a test file that handles %s ends the run itself, and teardown runs",
      async signal => {
        const { out, log, exitCode } = await runUntilAsked(
          {
            "setup.ts": setup,
            "a.test.ts": `
              import { test } from "bun:test";
              test("handles ${signal}", async () => {
                const { promise, resolve } = Promise.withResolvers();
                process.once("${signal}", resolve);
                await fetch(process.env.ASK_URL);
                await promise;
              }, 60_000);
            `,
          },
          [],
          signal,
        );
        expect(out).toContain(" 1 pass\n 0 fail");
        expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 0 });
      },
    );

    // The kernel sends the hangup to the leader of the session alone, which is the first process.
    test.skipIf(!isLinux)("a terminal that closes ends a run that it started", async () => {
      await using ask = askServer();
      using dir = tempDir("global-setup-hangup", {
        "setup.ts": `
          ${defineLog}
          export default function () {
            log("setup");
            process.on("exit", code => log("exit listener with " + code));
            return () => log("teardown");
          }
        `,
        "a.test.ts": `
          import { test } from "bun:test";
          test("waits", async () => {
            require("node:fs").writeFileSync("pid", String(process.pid));
            await fetch(process.env.ASK_URL);
            await new Promise(() => {});
          }, 60_000);
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--global-setup", "./setup.ts"],
        env: { ...bunEnv, ASK_URL: ask.url },
        cwd: String(dir),
        terminal: { cols: 80, rows: 24, data() {} },
      });
      await before(proc, ask.asked);
      const pid = Number(readFileSync(join(String(dir), "pid"), "utf8"));
      proc.terminal!.close();
      await proc.exited;
      await untilGone(pid);
      expect({
        log: readFileSync(join(String(dir), "log"), "utf8")
          .trim()
          .split("\n"),
        signalCode: proc.signalCode,
      }).toEqual({ log: ["setup", "exit listener with 129"], signalCode: "SIGHUP" });
    });

    // Linux ends it with the other process. Elsewhere it ends when it next asks that process.
    test("the process that runs the files does not outlive the one that ran the setup modules", async () => {
      await using ask = askServer();
      using dir = tempDir("global-setup-killed", {
        "setup.ts": setup,
        "a.test.ts": `
          import { test } from "bun:test";
          import { existsSync, writeFileSync } from "node:fs";
          test("a", async () => {
            writeFileSync("pid", String(process.pid));
            await fetch(process.env.ASK_URL);
            while (!existsSync("go-on")) await Bun.sleep(5);
          }, 60_000);
        `,
        "b.test.ts": `${defineLog} log("b ran");`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--global-setup", "./setup.ts"],
        env: { ...bunEnv, ASK_URL: ask.url },
        cwd: String(dir),
        stdout: "ignore",
        stderr: "ignore",
      });
      await before(proc, ask.asked);
      const pid = Number(readFileSync(join(String(dir), "pid"), "utf8"));
      expect(pid).not.toBe(proc.pid);
      proc.kill("SIGKILL");
      await proc.exited;
      await Bun.write(join(String(dir), "go-on"), "");
      await untilGone(pid);
      expect(
        readFileSync(join(String(dir), "log"), "utf8")
          .trim()
          .split("\n"),
      ).toEqual(["module", "setup"]);
    });

    // As in Vitest and Jest. The signal names the first process alone, as a wrapper script or a CI runner sends it.
    test.each([
      [[], "SIGTERM"],
      [[], "SIGINT"],
      [[], "SIGHUP"],
      [["--parallel=2"], "SIGTERM"],
      [["--parallel=2"], "SIGINT"],
    ] as [string[], Signal][])("a signal ends the run without teardown: %j %s", async (flags, signal) => {
      const waits = `
        import { test } from "bun:test";
        test("waits", async () => {
          await fetch(process.env.ASK_URL);
          await new Promise(() => {});
        }, 60_000);
      `;
      const { log, exitCode, signalCode } = await runUntilAsked(
        {
          "setup.ts": `
            ${defineLog}
            export default function () {
              log("setup");
              process.on("exit", code => log("exit listener with " + code));
              return () => log("teardown");
            }
          `,
          "a.test.ts": waits,
          "b.test.ts": waits,
        },
        flags,
        signal,
      );
      const code = 128 + numberOf[signal];
      // Without --parallel the signal is passed on to the process that runs every file, and this one ends as that one did.
      expect({ log, exitCode, signalCode }).toEqual({
        log: ["setup", "exit listener with " + code],
        exitCode: code,
        signalCode: flags.length ? null : signal,
      });
    });

    test.each(eachWay)("a signal ends a teardown that does not return: %j", async flags => {
      const { out, log, signalCode } = await runUntilAsked(
        {
          "setup.ts": `
            ${defineLog}
            export default () => async () => {
              log("teardown began");
              setInterval(() => {}, 1000);
              await fetch(process.env.ASK_URL);
              await new Promise(() => {});
            };
          `,
          "a.test.ts": passes,
          "b.test.ts": passes,
        },
        flags,
        "SIGINT",
      );
      expect(out).toContain(" 2 pass\n 0 fail");
      expect({ log, signalCode }).toEqual({ log: ["teardown began"], signalCode: "SIGINT" });
    });
  });

  // Descriptor 3 of a process that runs test files is its channel to the process that ran the setup modules.
  test.skipIf(!isPosix).each([
    [[], "error: something wrote to file descriptor 3 of the process that runs the test files"],
    [oneWorker, "worker killed: corrupt IPC frame, something wrote to fd 3"],
  ] as [string[], string][])(
    "a test that writes to descriptor 3 fails the run, and teardown runs: %j",
    async (flags, message) => {
      const { out, log, exitCode } = await run(
        {
          "setup.ts": setup,
          "a.test.ts": `
            import { test } from "bun:test";
            test("writes", () => void require("node:fs").writeSync(3, Buffer.alloc(64, 0xff)));
          `,
          "b.test.ts": passes,
        },
        ["--global-setup", "./setup.ts", ...flags],
      );
      expect(out).toContain(message);
      expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 1 });
    },
  );

  test.skipIf(!isPosix)("a test file that closes descriptor 3 fails the run, and teardown runs", async () => {
    const { out, log, exitCode } = await run(
      {
        "setup.ts": setup,
        "a.test.ts": `import { test } from "bun:test"; test("closes", () => require("node:fs").closeSync(3));`,
        "b.test.ts": passes,
      },
      ["--global-setup", "./setup.ts"],
    );
    expect(out).toContain("error: lost the channel to the process that ran the globalSetup modules");
    expect(out).not.toContain("b.test.ts:");
    expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 1 });
  });

  test.each(eachWay)("an error in what setup left running fails the run: %j", async flags => {
    const { out, exitCode } = await run(
      {
        "setup.ts": `
          export default function ({ provide }) {
            const server = Bun.serve({
              port: 0,
              fetch() {
                queueMicrotask(() => { throw new Error("thrown while the files ran"); });
                return new Response("ok");
              },
            });
            provide("url", server.url.href);
            return () => server.stop(true);
          }
        `,
        "a.test.ts": `
          import { inject, test } from "vitest";
          test("a", async () => void (await fetch(inject("url"))));
        `,
        "b.test.ts": passes,
      },
      ["--global-setup", "./setup.ts", ...flags],
    );
    expect(out).toContain("error: thrown while the files ran");
    // The report has it, also where another process writes the report.
    expect(out).toContain(" 2 pass\n 0 fail\n 1 error\n");
    expect(exitCode).toBe(1);
  });

  // As while a test from "vitest" runs: a listener takes the error, and it does not fail the run.
  test.each(eachWay)("an error in what setup left running goes to the listeners of setup first: %j", async flags => {
    const { out, log, exitCode } = await run(
      {
        "setup.ts": `
          ${defineLog}
          export default function ({ provide }) {
            process.on("uncaughtException", error => log("uncaughtException: " + error.message));
            process.on("unhandledRejection", reason => log("unhandledRejection: " + reason.message));
            const server = Bun.serve({
              port: 0,
              fetch(request) {
                if (request.url.endsWith("/throws")) queueMicrotask(() => { throw new Error("thrown on purpose"); });
                else Promise.reject(new Error("rejected on purpose"));
                return new Response("ok");
              },
            });
            provide("url", server.url.href);
            return () => server.stop(true);
          }
        `,
        "a.test.ts": `
          import { inject, test } from "vitest";
          test("a", async () => {
            await fetch(inject("url") + "throws");
            await fetch(inject("url") + "rejects");
          });
        `,
        "b.test.ts": passes,
      },
      ["--global-setup", "./setup.ts", ...flags],
    );
    expect(out).toContain(" 2 pass\n 0 fail\n");
    expect(out).not.toContain("on purpose");
    expect({ log, exitCode }).toEqual({
      log: ["uncaughtException: thrown on purpose", "unhandledRejection: rejected on purpose"],
      exitCode: 0,
    });
  });

  test.each([
    [
      "a value that can't be cloned",
      `export default ({ provide }) => {
        try {
          provide("fn", () => {});
        } catch (error) {
          console.log("OUT=" + JSON.stringify([error.message, error.cause.name]));
          throw error;
        }
      };`,
      `error: Cannot provide "fn" because it's not serializable.`,
    ],
    [
      "values that are too large together",
      `export default ({ provide }) => {
        provide("half", Buffer.alloc(40 * 1024 * 1024));
        provide("other half", Buffer.alloc(40 * 1024 * 1024));
      };`,
      `error: Cannot provide "other half" because the provided values would be larger than 64 MB`,
    ],
    [
      "an export that is not a function",
      `export const setup = 1;`,
      "error: invalid export in globalSetup file ./setup.ts: setup must be a function",
    ],
    [
      "a default export that is not a function, beside setup",
      `export default 1; export function setup() {}`,
      "error: invalid export in globalSetup file ./setup.ts: default must be a function",
    ],
    [
      "none of the exports",
      `export const other = () => {};`,
      "error: invalid globalSetup file ./setup.ts. Must export setup, teardown or have a default export",
    ],
    [
      "a return value that is not a function",
      `export default () => 5;`,
      "TypeError: invalid return value in globalSetup file ./setup.ts. Must return a function",
    ],
    [
      "a hook",
      `import { beforeAll } from "bun:test"; export default () => beforeAll(() => {});`,
      "error: Cannot call beforeAll() in globalSetup. The process that runs it runs no test file.",
    ],
    [
      "a promise that nothing can settle",
      `export default () => new Promise(() => {});`,
      "error: The setup function of globalSetup never finished",
    ],
    ["a module that throws", `throw new Error("thrown while loading");`, "error: thrown while loading"],
  ])("setup fails with %s", async (_, source, message) => {
    const { out, exitCode } = await run({ "setup.ts": source, "a.test.ts": passes }, ["--global-setup", "./setup.ts"]);
    expect(out).toContain(message);
    expect(out).toContain(`error: globalSetup "./setup.ts" failed, so no test file was run`);
    expect(out).not.toContain("a.test.ts:");
    if (source.includes("OUT=")) {
      expect(printed(out)).toEqual([[`Cannot provide "fn" because it's not serializable.`, "DataCloneError"]]);
    }
    expect(exitCode).toBe(1);
  });

  test.each([
    [
      "names on exports",
      `exports.setup = ({ provide }) => { log("setup"); provide("sample", "provided"); };\nexports.teardown = () => log("teardown");`,
    ],
    [
      "an object as module.exports",
      `module.exports = { setup({ provide }) { log("setup"); provide("sample", "provided"); }, teardown() { log("teardown"); } };`,
    ],
    [
      "a function as module.exports",
      `module.exports = ({ provide }) => { log("setup"); provide("sample", "provided"); return () => log("teardown"); };`,
    ],
  ])("a CommonJS setup module with %s", async (_, source) => {
    const { out, log, exitCode } = await run({ "setup.cjs": `${defineLog}\n${source}`, "a.test.ts": readsSample }, [
      "--global-setup",
      "./setup.cjs",
    ]);
    expect(out).toContain(" 1 pass\n 0 fail");
    expect({ log, exitCode }).toEqual({ log: ["setup", "teardown"], exitCode: 0 });
  });

  test("a module that does not exist", async () => {
    const { out, exitCode } = await run({ "a.test.ts": passes }, ["--global-setup", "./missing.ts"]);
    expect(out).toContain(`error: globalSetup not found: "./missing.ts"`);
    expect(out).not.toContain("a.test.ts:");
    expect(exitCode).toBe(1);
  });

  test.each(eachWay)("no setup runs when no test file matches: %j", async flags => {
    const { log, exitCode } = await run({ "setup.ts": setup, "a.test.ts": passes }, [
      "--global-setup",
      "./setup.ts",
      ...flags,
      "matches-no-file",
    ]);
    expect({ log, exitCode }).toEqual({ log: [], exitCode: 1 });
  });

  test.each(["--watch", "--hot"])("%s is refused", async flag => {
    const { out, log, exitCode } = await run({ "setup.ts": setup, "a.test.ts": passes }, [
      "--global-setup",
      "./setup.ts",
      flag,
    ]);
    expect(out).toContain(
      "error: --watch and --hot don't work with globalSetup, because the process that runs it runs no test file",
    );
    expect({ log, exitCode }).toEqual({ log: [], exitCode: 1 });
  });

  test("without --global-setup, inject() gives undefined", async () => {
    const { out, exitCode } = await run(
      { "a.test.ts": `import { inject } from "vitest"; console.log("OUT=" + JSON.stringify([inject("sample")]));` },
      [],
    );
    expect({ printed: printed(out), exitCode }).toEqual({ printed: [[null]], exitCode: 0 });
  });

  test.each(eachWay)("--coverage reports the files that the tests load: %j", async flags => {
    const { out, log, exitCode } = await run(
      {
        "setup.ts": setup,
        "covered.ts": `export const covered = () => 1;`,
        "a.test.ts": `import { covered } from "./covered"; import { test } from "bun:test"; test("a", () => void covered());`,
        "b.test.ts": readsSample,
      },
      ["--global-setup", "./setup.ts", "--coverage", ...flags],
      allWorkersStart,
    );
    expect(out).toMatch(/covered\.ts\s*\|\s*100\.00/);
    // Nothing counts what only the setup module runs.
    expect(out).not.toContain("setup.ts");
    expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 0 });
  });

  // A debug build takes several seconds to compile.
  test.each(eachWay)(
    "--aot compiles the setup modules with the test files: %j",
    async flags => {
      const { out, log, exitCode } = await run(
        { "setup.ts": setup, "a.test.ts": readsSample, "b.test.ts": readsSample },
        ["--aot", "--global-setup", "./setup.ts", ...flags, "./a.test.ts", "./b.test.ts"],
        allWorkersStart,
      );
      expect(out).toContain(" 2 pass\n 0 fail");
      expect({ log, exitCode }).toEqual({ log: ["module", "setup", "teardown"], exitCode: 0 });
    },
    60_000,
  );

  // The process that runs the tests is the one that reports them, as without --global-setup.
  test.skipIf(!isPosix)(
    "without --parallel, --inspect-wait attaches the debugger to the process that runs the tests",
    async () => {
      using dir = tempDir("global-setup-inspect", {
        "setup.ts": setup,
        "a.test.ts": `
        import { afterAll, test } from "bun:test";
        import { existsSync } from "node:fs";
        test("reported", () => {});
        // The debugger's thread writes the events, and the run would end ahead of it.
        afterAll(async () => {
          while (!existsSync("events-read")) await Bun.sleep(5);
        });
      `,
      });
      const socketPath = join(String(dir), "inspector.sock");
      const session = new InspectorSession();
      const framer = new SocketFramer(message => session.onMessage(message));
      const connected = connect(`unix://${socketPath}`).then(socket => {
        session.socket = socket;
        session.framer = framer;
        socket.data = { onData: framer.onData.bind(framer) };
        return socket;
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), `--inspect-wait=unix:${socketPath}`, "test", "--global-setup", "./setup.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const socket = await connected;
      try {
        const { promise: ended, resolve: onEnd } = Promise.withResolvers<void>();
        const found: string[] = [];
        session.addEventListener("TestReporter.found", params => found.push(params.name));
        session.addEventListener("TestReporter.end", () => onEnd());
        session.send("Inspector.enable");
        session.send("TestReporter.enable");
        session.send("Inspector.initialized");
        await before(proc, ended);
        expect(found).toEqual(["reported"]);
        await Bun.write(join(String(dir), "events-read"), "");
        const { out, exitCode } = await endOf(proc);
        expect(out).toContain(" 1 pass\n 0 fail");
        expect(
          readFileSync(join(String(dir), "log"), "utf8")
            .trim()
            .split("\n"),
        ).toEqual(["module", "setup", "teardown"]);
        expect(exitCode).toBe(0);
      } finally {
        socket.end();
      }
    },
  );
});
