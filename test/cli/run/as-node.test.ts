import { describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { join } from "path";
import { bunEnv, bunExe, fakeNodeRun, isMacOS, isWindows, tempDir } from "../../harness";

describe("fake node cli", () => {
  test("the node cli actually works", () => {
    using temp = tempDir("fake-node", {
      "index.ts": "console.log(Bun.version)",
    });
    expect(fakeNodeRun(temp, join(temp, "index.ts")).stdout).toBe(Bun.version);
  });
  test("doesnt resolve bins", () => {
    using temp = tempDir("fake-node", {
      "vite.js": "console.log('pass')",
      "node_modules/.bin/vite": "#!/usr/bin/sh\necho fail && exit 1",
    });
    expect(fakeNodeRun(temp, "vite").stdout).toBe("pass");
  });
  test("doesnt resolve scripts", () => {
    using temp = tempDir("fake-node", {
      "vite.js": "console.log('pass')",
      "package.json": '{"scripts":{"vite":"echo fail && exit 1"}}',
    });
    expect(fakeNodeRun(temp, "vite").stdout).toBe("pass");
  });
  test("can run a script named run.js", () => {
    using temp = tempDir("fake-node", {
      "run.js": "console.log('pass')",
      "run/index.js": "console.log('fail')",
      "node_modules/run/index.js": "console.log('fail')",
    });
    expect(fakeNodeRun(temp, "run").stdout).toBe("pass");
  });
  // A Windows command line is too short for a path longer than the path buffer.
  test.skipIf(isWindows)("reports module not found for a relative script path longer than PATH_MAX", () => {
    const long = Array(21).fill(Buffer.alloc(200, "a").toString()).join("/") + ".js";
    using temp = tempDir("fake-node-long", {});
    const { exitCode, stdout, stderr } = Bun.spawnSync({
      cmd: [bunExe(), "--bun", "node", long],
      cwd: String(temp),
      env: { ...bunEnv, NODE_ENV: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(stdout.toString()).toBe("");
    const path = join(String(temp), long);
    // On macOS the lookup fails in a syscall, so the error is ENAMETOOLONG.
    const expected = isMacOS
      ? `error: ENAMETOOLONG while resolving '${path}' from 'bun:main'`
      : `error: Module not found '${path}'`;
    expect(stderr.toString().split("\n")[0]).toBe(expected);
    expect(exitCode).toBe(1);
  });
  describe("entrypoint file extension picking", () => {
    // Bun supports JSX and TS, and node doesnt, so our behavior here differs a bit
    // Hopefully these priorization rules will not break any node apps.
    test("picks tsx over any other ext", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.jsx": "console.log('fail (build.jsx)')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('fail (build.ts)')",
        "build.cts": "console.log('fail (build.cts)')",
        "build.mts": "console.log('fail (build.mts)')",
        "build.tsx": "console.log('pass')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
    test("picks jsx over ts", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.jsx": "console.log('pass')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('fail (build.ts)')",
        "build.cts": "console.log('fail (build.cts)')",
        "build.mts": "console.log('fail (build.mts)')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
    test("picks mts over ts", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('fail (build.ts)')",
        "build.cts": "console.log('fail (build.cts)')",
        "build.mts": "console.log('pass')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
    test("picks ts over js/cjs/etc", () => {
      using temp = tempDir("fake-node", {
        "build.js": "console.log('fail (build.js)')",
        "build.cjs": "console.log('fail (build.cjs)')",
        "build.mjs": "console.log('fail (build.mjs)')",
        "build.ts": "console.log('pass')",
        "build.cts": "console.log('fail (build.cts)')",
      });
      expect(fakeNodeRun(temp, "build").stdout).toBe("pass");
    });
  });

  test("node -e ", () => {
    using temp = tempDir("fake-node", {});
    expect(fakeNodeRun(temp, ["-e", "console.log('pass')"]).stdout).toBe("pass");
  });

  test("process args work", () => {
    using temp = tempDir("fake-node", {
      "index.js": "console.log(JSON.stringify(process.argv.slice(1)))",
    });
    expect(fakeNodeRun(temp, ["index", "a", "b", "c"]).stdout).toBe(
      // note: no extension here is INTENTIONAL
      JSON.stringify([join(temp, "index"), "a", "b", "c"]),
    );
  });

  // Bare `node` now matches Node.js: a TTY stdin enters the REPL, a
  // non-TTY stdin (pipe) prints "Missing script". fakeNodeRun's default
  // stdin is platform-dependent (Windows may inherit a console), so pin
  // a piped stdin here.
  test("no args with piped stdin errors with 'Missing script'", () => {
    using temp = tempDir("fake-node", {});
    const result = Bun.spawnSync([bunExe(), "--bun", "node"], {
      cwd: temp,
      env: { ...bunEnv, NODE_ENV: undefined },
      stdin: Buffer.alloc(0),
    });
    expect(result.stderr.toString()).toContain("Missing script");
    expect(result.success).toBe(false);
  });
});

test.concurrent.each([
  [["--network-family-autoselection-attempt-timeout=25.9"], "25"],
  [["--network-family-autoselection-attempt-timeout", "25.9"], "25"],
  [["--network-family-autoselection-attempt-timeout=3000000000"], "500"],
])("node:net loads with %j", async (flags, timeout) => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...flags, "-e", `console.log(require("net").getDefaultAutoSelectFamilyAttemptTimeout() + "")`],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: timeout + "\n", stderr: "", exitCode: 0 });
});

test.concurrent.each(["--tls-keylog", "--network-family-autoselection-attempt-timeout"])(
  "%s takes the next argument as its value",
  async flag => {
    using dir = tempDir("node-net-flags", {
      "value.mjs": `throw new Error("ran the flag's value as the script");`,
      "app.mjs": `console.log(JSON.stringify({ argv: process.argv.slice(2), execArgv: process.execArgv }));`,
    });
    for (const launcher of [[], ["run"], ["--bun", "node"]]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...launcher, flag, "./value.mjs", "app.mjs", "scriptarg"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
        stdout: JSON.stringify({ argv: ["scriptarg"], execArgv: [flag, "./value.mjs"] }),
        stderr: "",
        exitCode: 0,
      });
    }
  },
);

// https://github.com/oven-sh/bun/issues/51490
describe("node --check", () => {
  // A file that ran has written `ran.txt` in the working directory.
  const ranCjs = `require("fs").writeFileSync("ran.txt", "ran");`;
  const ranEsm = `import { writeFileSync } from "node:fs";\nwriteFileSync("ran.txt", "ran");`;
  const files = {
    "ran.js": `${ranCjs}\nconsole.log("the file ran");\n`,
    "build.js": `${ranCjs}\n`,
    "browser.js": `${ranCjs}\ndocument.title = "x";\n`,
    "missing-import.mjs": `${ranEsm}\nimport "./nope.mjs";\nawait 1;\n`,
    "return.cjs": `#!/usr/bin/env node\n${ranCjs}\nreturn new.target;\n`,
    "detected.js": `${ranEsm}\nawait 1;\n`,
    "module/package.json": `{ "type": "module" }`,
    "module/await.js": `${ranEsm}\nawait 1;\n`,
    "attribute.mjs": `${ranEsm}\nimport data from "./module/package.json" with { type: "" };\n`,
    "view.jsx": `${ranEsm}\nexport default <div />;\n`,
    "typed.ts": `import { write } from "./macro.ts" with { type: "macro" };\nenum E { A }\nconst written: string = write();\n`,
    "macro.ts": `${ranEsm}\nexport function write() { writeFileSync("ran.txt", "ran"); return "written"; }\n`,
    "page.html": `<script>${ranCjs}</script>\n`,
    "preload.js": `console.log("the preload ran");\n`,
    "limit.js": `console.log(Error.stackTraceLimit);\n`,
    "rejects.mjs": `await Promise.reject(new Error("the preload failed"));\n`,
    "settles-late.mjs": `await new Promise(resolve => process.once("beforeExit", resolve));\n`,
    "prepare-throws.mjs": `Error.prepareStackTrace = () => {\n  throw new Error("prepareStackTrace threw");\n};\nawait 1;\n`,
    // Bun reads a byte order mark away when it runs a file.
    "bom-hashbang.js": `\uFEFF#!/usr/bin/env node\n${ranCjs}\n`,
    "utf16.js": Buffer.from(`\uFEFF${ranCjs}\n`, "utf16le"),
    "utf16-wrong.mjs": Buffer.from(`\uFEFFvar a;\nvar b = ;\n`, "utf16le"),
    "unclosed.js": `console.log("unclosed"\n`,
    "brace.js": `var a = 1;\n}\n\n\n\n\nvar b = 2;\n`,
    "brace-last.js": `var a = 1;\n}\n`,
    "brace-after-return.js": `if (a) return;\n}\nvar b;\n`,
    "comment.cjs": `var a = 1;\n/* abc\n`,
    "hashbang.js": `#!/usr/bin/env node\nvar a = 1;\nvar b = ;\n`,
    "late.mjs": `var a = 1;\nvar b = 2;\nvar c = ;\n`,
    "closes-the-wrapper.js": `});(function(){\n`,
    "regex.js": `var a = 1;\nvar r = /(/;\n`,
    "with.js": `"use strict";\nvar a;\nwith (a) {}\n`,
    "label.js": `var b;\na: a: ;\n`,
    "return.mjs": `var a;\nreturn 1;\n`,
    "module/return.js": `var a;\nreturn 1;\n`,
    "await.cjs": `var a;\nawait 1;\n`,
    "jsx.js": `var a;\nvar b = <div />;\n`,
    "typed-wrong.ts": `const x: number = 1;\nconst y: = 2;\n`,
    "export-of-nothing.mjs": `var a;\nexport { b };\n`,
    "import-and-return.js": `import "./ran.js";\nvar a;\nreturn a;\n`,
    "package.json": `{ "scripts": { "syntax": "node --check ran.js" } }`,
  };

  async function node(args: string[], options: { stdin?: string; env?: Record<string, string> } = {}) {
    using dir = tempDir("node-check", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      argv0: "node",
      cwd: String(dir),
      env: { ...bunEnv, ...options.env },
      stdin: options.stdin === undefined ? "ignore" : Buffer.from(options.stdin),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The position of an error is `<file>:<line>`, with any directory before it.
    const errorAt = stderr.match(/([^\s/\\:]+:\d+)(?::\d+)?\s*$/m)?.[1];
    return { stdout, stderr, exitCode, errorAt, ran: existsSync(join(String(dir), "ran.txt")) };
  }
  const parsed = { stdout: "", stderr: "", exitCode: 0, errorAt: undefined, ran: false };

  test.concurrent.each([
    [["--check", "ran.js"]],
    [["-c", "ran.js"]],
    [["--check", "browser.js"]],
    [["--check", "missing-import.mjs"]],
    [["--check", "return.cjs"]],
    [["--check", "detected.js"]],
    [["--check", "module/await.js"]],
    [["--check", "attribute.mjs"]],
    [["--check", "view.jsx"]],
    // Bun runs TypeScript as `node`. A macro is not run.
    [["--check", "typed.ts"]],
    // The file that `node build` runs.
    [["--check", "build"]],
    [["--check", "ran.js", "unclosed.js"]],
    [["--check", "--", "ran.js"]],
    [["-i", "--check", "ran.js"]],
    [["--smol", "-c", "ran.js"]],
    [["--hot", "--check", "ran.js"]],
    [["--import", "./settles-late.mjs", "--check", "ran.js"]],
    [["--check", "bom-hashbang.js"]],
    [["--check", "utf16.js"]],
  ])("parses and does not run: node %j", async args => {
    expect(await node(args)).toEqual(parsed);
  });

  // The lines are those of Node.js. The messages are not.
  test.concurrent.each([
    [["--check", "unclosed.js"], "unclosed.js:1"],
    [["--check", "brace.js"], "brace.js:2"],
    [["--check", "brace-last.js"], "brace-last.js:2"],
    [["--check", "brace-after-return.js"], "brace-after-return.js:2"],
    [["--check", "comment.cjs"], "comment.cjs:2"],
    [["--check", "hashbang.js"], "hashbang.js:3"],
    [["--check", "late.mjs"], "late.mjs:3"],
    [["--check", "closes-the-wrapper.js"], "closes-the-wrapper.js:1"],
    // Only the engine rejects these three.
    [["-c", "regex.js"], "regex.js:2"],
    [["--check", "with.js"], "with.js:3"],
    [["--check", "label.js"], "label.js:2"],
    [["--check", "return.mjs"], "return.mjs:2"],
    [["--check", "module/return.js"], "return.js:2"],
    [["--check", "await.cjs"], "await.cjs:2"],
    // To `node`, a `.js` file has no JSX, and a page is not served.
    [["--check", "jsx.js"], "jsx.js:2"],
    [["--check", "page.html"], "page.html:1"],
    [["--check", "typed-wrong.ts"], "typed-wrong.ts:2"],
    [["--check", "export-of-nothing.mjs"], "export-of-nothing.mjs:2"],
    // Neither CommonJS nor a module. Node.js v26.3.0 passes it in a check, and rejects it in a run.
    [["--check", "import-and-return.js"], "import-and-return.js:1"],
    [["--import", "./settles-late.mjs", "--check", "unclosed.js"], "unclosed.js:1"],
    [["--import", "./prepare-throws.mjs", "--check", "regex.js"], "regex.js:2"],
    [["--check", "utf16-wrong.mjs"], "utf16-wrong.mjs:2"],
    // The file is what is checked, and not a text that another option has.
    [["--check", "--port", "3000", "late.mjs"], "late.mjs:3"],
    [["--check", "--cron-title", "job", "--cron-period", "* * * * *", "late.mjs"], "late.mjs:3"],
  ])("reports the syntax error of: node %j", async (args, errorAt) => {
    const { stderr, ...rest } = await node(args);
    expect(rest).toEqual({ stdout: "", exitCode: 1, errorAt, ran: false });
  });

  test.concurrent("a file that does not exist is an error", async () => {
    const { stderr, errorAt, ...rest } = await node(["--check", "missing.js"]);
    expect(stderr).toContain("missing.js");
    expect(rest).toEqual({ stdout: "", exitCode: 1, ran: false });
  });

  test.concurrent("runs the preloads, and not the file", async () => {
    expect(await node(["-r", "./preload.js", "--check", "ran.js"])).toEqual({ ...parsed, stdout: "the preload ran\n" });
    const limit = ["--stack-trace-limit=3", "-r", "./limit.js", "--check", "ran.js"];
    expect(await node(limit)).toEqual({ ...parsed, stdout: "3\n" });
    const { stderr, errorAt, ...rest } = await node(["--import", "./rejects.mjs", "--check", "ran.js"]);
    expect(stderr).toContain("the preload failed");
    expect(rest).toEqual({ stdout: "", exitCode: 1, ran: false });
  });

  test.concurrent.each([[[]], [["-"]], [[""]]])("parses the standard input: node --check %j", async file => {
    expect(await node(["--check", ...file], { stdin: `${ranCjs}\nreturn;\n` })).toEqual(parsed);
    expect(await node(["--check", ...file], { stdin: `${ranEsm}\nawait 1;\n` })).toEqual(parsed);
    expect(await node(["--check", ...file], { stdin: "" })).toEqual(parsed);
    const { stderr, ...rest } = await node(["--check", ...file], { stdin: `var a;\nvar b = ;\n` });
    expect(rest).toEqual({ stdout: "", exitCode: 1, errorAt: "[stdin]:2", ran: false });
  });

  test.concurrent.each([
    [["--check", "-e", "1"], "either --check or --eval can be used, not both"],
    [["--check", "-p", "1"], "either --check or --eval can be used, not both"],
    [["--check", "--watch", "ran.js"], "either --watch or --check can be used, not both"],
    [["--check", "--test", "ran.js"], "either --test or --check can be used, not both"],
  ])("node %j is an error", async (args, message) => {
    const { errorAt, ...rest } = await node(args);
    expect(rest).toEqual({ stdout: "", stderr: `node: ${message}\n`, exitCode: 9, ran: false });
  });

  test.concurrent("an argument of the script is not an option of node", async () => {
    expect(await node(["ran.js", "--check"])).toEqual({ ...parsed, stdout: "the file ran\n", ran: true });
  });

  // There it is the `--check` of `bun`, which `node` does not have.
  test.concurrent("--check in BUN_OPTIONS does not stop node from running the file", async () => {
    const runs = { ...parsed, stdout: "the file ran\n", ran: true };
    expect(await node(["ran.js"], { env: { BUN_OPTIONS: "--check" } })).toEqual(runs);
    expect(await node(["ran.js"], { env: { BUN_OPTIONS: "-c" } })).toEqual(runs);
    expect(await node(["-r", "./preload.js", "--check", "ran.js"], { env: { BUN_OPTIONS: "--smol" } })).toEqual({
      ...parsed,
      stdout: "the preload ran\n",
    });
  });

  // `node` does not read BUN_OPTIONS, so an option there is no conflict with `--check`, and does not run anything.
  test.concurrent.each(["--watch", "--hot", "--test", "-e process.exit(7)", "-p 1"])(
    "BUN_OPTIONS=%j does not change node --check",
    async options => {
      expect(await node(["--check", "ran.js"], { env: { BUN_OPTIONS: options } })).toEqual(parsed);
      const { stderr, ...rest } = await node(["--check", "late.mjs"], { env: { BUN_OPTIONS: options } });
      expect(rest).toEqual({ stdout: "", exitCode: 1, errorAt: "late.mjs:3", ran: false });
    },
  );

  test.concurrent("bun --bun run of a script that calls node --check", async () => {
    using dir = tempDir("node-check-script", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--bun", "run", "--silent", "syntax"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const ran = existsSync(join(String(dir), "ran.txt"));
    expect({ stdout, stderr, exitCode, ran }).toEqual({ stdout: "", stderr: "", exitCode: 0, ran: false });
  });
});
