import { SyncSubprocess } from "bun";
import { describe, expect, test } from "bun:test";
import { closeSync, openSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir, tmpdirSync } from "harness";
import { tmpdir } from "os";
import { join, sep } from "path";

// Prints whether the code around it runs in strict mode. A plain function call
// sees `this === undefined` only in strict mode, and assigning to an undeclared
// name throws only in strict mode.
const strictModeProbe = `
var thisIsUndefined = (function () { return this === undefined; })();
var undeclaredThrows = false;
try {
  someUndeclaredNameForTheStrictModeProbe = 1;
} catch (e) {
  undeclaredThrows = e instanceof ReferenceError;
}
console.log(JSON.stringify({ thisIsUndefined, undeclaredThrows }));
`;
const strictResult = JSON.stringify({ thisIsUndefined: true, undeclaredThrows: true }) + "\n";
const sloppyResult = JSON.stringify({ thisIsUndefined: false, undeclaredThrows: false }) + "\n";

for (const flag of ["-e", "--print"]) {
  describe(`bun ${flag}`, () => {
    test("it works", async () => {
      const input = flag === "--print" ? '"hello world"' : 'console.log("hello world")';
      let { stdout } = Bun.spawnSync({
        cmd: [bunExe(), flag, input],
        env: bunEnv,
      });
      expect(stdout.toString("utf8")).toEqual("hello world\n");
    });

    test("import, tsx, require in esm, import.meta", async () => {
      const ref = await import("react");
      const input =
        flag === "--print"
          ? 'import {version} from "react"; console.log(JSON.stringify({version,file:import.meta.path,require:require("react").version})); <hello>world</hello>'
          : 'import {version} from "react"; console.log(JSON.stringify({version,file:import.meta.path,require:require("react").version})); console.log(<hello>world</hello>);';

      let { stdout } = Bun.spawnSync({
        cmd: [bunExe(), flag, input],
        env: bunEnv,
      });
      const json = {
        version: ref.version,
        file: join(process.cwd(), "[eval]"),
        require: ref.version,
      };
      expect(stdout.toString("utf8")).toEqual(JSON.stringify(json) + "\n<hello>world</hello>\n");
    });

    test("error has source map info 1", async () => {
      let { stderr } = Bun.spawnSync({
        cmd: [bunExe(), flag, '(throw new Error("hi" as 2))'],
        env: bunEnv,
      });
      expect(stderr.toString("utf8")).toInclude('"hi" as 2');
      expect(stderr.toString("utf8")).toInclude("Unexpected throw");
    });

    test("process.argv", async () => {
      function testProcessArgv(args: string[], expected: string[]) {
        const input = flag === "--print" ? "process.argv" : "console.log(process.argv)";
        let { stdout, stderr, exitCode } = Bun.spawnSync({
          cmd: [bunExe(), flag, input, ...args],
          env: bunEnv,
        });

        expect(stderr.toString("utf8")).toBe("");
        expect(JSON.parse(stdout.toString("utf8"))).toEqual(expected);
        expect(exitCode).toBe(0);
      }

      // replace the trailin
      const exe = isWindows ? bunExe().replaceAll("/", "\\") : bunExe();
      testProcessArgv([], [exe]);
      testProcessArgv(["abc", "def"], [exe, "abc", "def"]);
      testProcessArgv(["--", "abc", "def"], [exe, "abc", "def"]);
      // testProcessArgv(["--", "abc", "--", "def"], [exe, "abc", "--", "def"]);
    });

    test("process._eval", async () => {
      const code = flag === "--print" ? "process._eval" : "console.log(process._eval)";
      const { stdout } = Bun.spawnSync({
        cmd: [bunExe(), flag, code],
        env: bunEnv,
      });
      expect(stdout.toString("utf8")).toEqual(code + "\n");
    });

    // The eval source is UTF-8; reading it back as Latin-1 turns every
    // multi-byte character into mojibake. The expected text is compared here
    // in the parent -- comparing inside the child would pass either way, since
    // a Latin-1-decoded source corrupts the literal and process._eval alike.
    test("process._eval round-trips multi-byte UTF-8", async () => {
      const marker = "/* 한글-🎉-café */";
      const code = (flag === "--print" ? "process._eval" : "console.log(process._eval)") + ` ${marker}`;
      const { stdout } = Bun.spawnSync({
        cmd: [bunExe(), flag, code],
        env: bunEnv,
      });
      expect(stdout.toString("utf8")).toEqual(code + "\n");
    });

    test("does not crash in non-latin1 directory", async () => {
      const dir = join(tmpdirSync(), "eval-test-开始学习");
      await Bun.write(join(dir, "index.js"), "console.log('hello world')");

      const { stdout, stderr, exitCode } = Bun.spawnSync({
        cmd: [bunExe(), flag, "import './index.js'"],
        env: bunEnv,
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
        stdin: "ignore",
      });

      expect(stderr.toString("utf8")).toBe("");
      expect(stdout.toString("utf8")).toEqual("hello world\n" + (flag === "--print" ? "undefined\n" : ""));
      expect(exitCode).toBe(0);
    });
  });
}

describe("--print for cjs/esm", () => {
  test("eval result between esm imports", async () => {
    let cwd = tmpdirSync();
    writeFileSync(join(cwd, "foo.js"), "'foo'");
    writeFileSync(join(cwd, "bar.js"), "'bar'");
    let { stdout, stderr, exitCode } = Bun.spawnSync({
      cmd: [bunExe(), "--print", 'import "./foo.js"; 123; import "./bar.js"'],
      cwd: cwd,
      env: bunEnv,
    });
    expect(stderr.toString("utf8")).toBe("");
    expect(stdout.toString("utf8")).toEqual("123\n");
    expect(exitCode).toBe(0);
    rmSync(cwd, { recursive: true, force: true });
  });
  // https://github.com/oven-sh/bun/issues/30207
  describe.each([
    { expr: "(await 1) + 1", expected: "2" },
    { expr: 'await Promise.resolve("hello") + " world"', expected: "hello world" },
    { expr: "(await 1) + (await 2)", expected: "3" },
    // no top-level await — still returns the expression value.
    { expr: "1 + 1", expected: "2" },
  ])("bun -p $expr", ({ expr, expected }) => {
    test(`→ ${expected}`, async () => {
      const { stdout, stderr, exitCode } = Bun.spawnSync({
        cmd: [bunExe(), "-p", expr],
        env: bunEnv,
      });
      expect(stderr.toString("utf8")).toBe("");
      expect(stdout.toString("utf8")).toBe(`${expected}\n`);
      expect(exitCode).toBe(0);
    });
  });
  test("forced cjs", async () => {
    let { stdout, stderr, exitCode } = Bun.spawnSync({
      cmd: [bunExe(), "--print", "module.exports; 123"],
      env: bunEnv,
    });
    expect(stderr.toString("utf8")).toBe("");
    expect(stdout.toString("utf8")).toEqual("123\n");
    expect(exitCode).toBe(0);
  });
  test("module, exports, require, __filename, __dirname", async () => {
    let { stdout, stderr, exitCode } = Bun.spawnSync({
      cmd: [
        bunExe(),
        "--print",
        `
        console.log(typeof module, typeof exports, typeof require, typeof __filename, typeof __dirname); 123
      `,
      ],
      env: bunEnv,
    });
    expect(stderr.toString("utf8")).toBe("");
    expect(stdout.toString("utf8")).toEqual("object object function string string\n123\n");
    expect(exitCode).toBe(0);
  });
  test("module._compile is require('module').prototype._compile", async () => {
    const { stdout, exitCode } = Bun.spawnSync({
      cmd: [bunExe(), "-p", "module._compile === require('module').prototype._compile"],
      env: bunEnv,
    });
    expect(stdout.toString()).toBe("true\n");
    expect(exitCode).toBe(0);
  });

  // The hoist patterns in [install] are regexes. Compiling them while
  // bunfig.toml loaded initialized JSC before `bun -p` could turn on eval
  // mode, so the script's completion value was dropped and every --print
  // printed undefined.
  describe.each(["hoistPattern", "publicHoistPattern"])("with install.%s in bunfig.toml", key => {
    test.concurrent.each([
      { expr: "Math.max(1, 9)", expected: "9" },
      { expr: "[1, 2].map(x => x * 2)", expected: "[ 2, 4 ]" },
      { expr: "1 + 1", expected: "2" },
      { expr: "(await 1) + 1", expected: "2" },
    ])("bun -p $expr", async ({ expr, expected }) => {
      using dir = tempDir("eval-install-pattern", {
        "bunfig.toml": `[install]\n${key} = ["*eslint*", "!eslint-plugin-*"]\n`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-p", expr],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe(`${expected}\n`);
      expect(exitCode).toBe(0);
    });
  });
});

function group(run: (code: string) => SyncSubprocess<"pipe", "inherit">) {
  test("it works", async () => {
    const { stdout } = run('console.log("hello world")');
    expect(stdout.toString("utf8")).toEqual("hello world\n");
  });

  test("it gets a correct specifer", async () => {
    const { stdout } = run("console.log(import.meta.path)");
    expect(stdout.toString("utf8")).toEndWith(sep + "[stdin]\n");
  });

  test("it can require", async () => {
    const { stdout } = run(`
        const process = require("node:process");
        console.log(process.platform);
      `);
    expect(stdout.toString("utf8")).toEqual(process.platform + "\n");
  });

  test("it can import", async () => {
    const { stdout } = run(`
        import * as process from "node:process";
        console.log(process.platform);
      `);
    expect(stdout.toString("utf8")).toEqual(process.platform + "\n");
  });

  test("process.argv", async () => {
    const { stdout } = run("console.log(process.argv)");
    const exe = isWindows ? bunExe().replaceAll("/", "\\") : bunExe();
    expect(JSON.parse(stdout.toString("utf8"))).toEqual([exe, "-"]);
  });

  test("process._eval", async () => {
    const code = "console.log(process._eval)";
    const { stdout } = run(code);

    // the file piping one on windows can include extra carriage returns
    if (isWindows) {
      expect(stdout.toString("utf8")).toInclude(code);
    } else {
      expect(stdout.toString("utf8")).toEqual(code + "\n");
    }
  });

  test('a leading "use strict" makes the script strict', async () => {
    const { stdout } = run(`"use strict";` + strictModeProbe);
    expect(stdout.toString("utf8")).toEqual(strictResult);
  });
}

describe("bun run - < file-path.js", () => {
  function run(code: string) {
    // bash only supports / as path separator
    const file = join(tmpdir(), "bun-run-eval-test.js").replaceAll("\\", "/");
    require("fs").writeFileSync(file, code);
    try {
      let result;
      if (process.platform === "win32") {
        result = Bun.spawnSync(["powershell", "-c", `Get-Content ${file} | ${bunExe()} run -`], {
          env: bunEnv,
          stderr: "inherit",
        });
      } else {
        result = Bun.spawnSync(["bash", "-c", `${bunExe()} run - < ${file}`], {
          env: bunEnv,
          stderr: "inherit",
        });
      }

      if (!result.success) {
        queueMicrotask(() => {
          throw new Error("bun run - < file-path.js failed");
        });
      }

      return result;
    } finally {
      try {
        require("fs").unlinkSync(file);
      } catch (e) {}
    }
  }

  group(run);
});

describe("echo | bun run -", () => {
  function run(code: string) {
    const result = Bun.spawnSync([bunExe(), "run", "-"], {
      env: bunEnv,
      stdin: Buffer.from(code),
      stderr: "inherit",
    });
    if (!result.success) {
      queueMicrotask(() => {
        throw new Error("bun run - failed");
      });
    }

    return result;
  }

  group(run);
});

test.each([
  {
    inputType: "module",
    source: 'console.log(JSON.stringify({ value: await Promise.resolve("module"), argv: process.argv.slice(1) }));',
    expected: { value: "module", argv: [] },
  },
  {
    inputType: "commonjs",
    source:
      'console.log(JSON.stringify({ value: require("node:path").basename("/tmp/commonjs"), argv: process.argv.slice(1) }));',
    expected: { value: "commonjs", argv: [] },
  },
])("bare --input-type $inputType executes stdin", async ({ inputType, source, expected }) => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--input-type", inputType],
    env: bunEnv,
    stdin: Buffer.from(source),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  expect(JSON.parse(stdout)).toEqual(expected);
});

const inputTypeCases = [
  { name: "strict mode", inputType: "module", source: strictModeProbe, stdout: strictResult, succeeds: true },
  { name: "sloppy mode", inputType: "commonjs", source: strictModeProbe, stdout: sloppyResult, succeeds: true },
  {
    name: "top-level await",
    inputType: "module",
    source: "console.log(await Promise.resolve(42))",
    stdout: "42\n",
    succeeds: true,
  },
  {
    name: "top-level await",
    inputType: "commonjs",
    source: "console.log(await Promise.resolve(42))",
    stdout: "",
    succeeds: false,
  },
  {
    name: "export",
    inputType: "module",
    source: "export const value = 42; console.log(value)",
    stdout: "42\n",
    succeeds: true,
  },
  {
    name: "export",
    inputType: "commonjs",
    source: "export const value = 42; console.log(value)",
    stdout: "",
    succeeds: false,
  },
  {
    name: "import",
    inputType: "module",
    source: 'import { sep } from "node:path"; console.log(typeof sep)',
    stdout: "string\n",
    succeeds: true,
  },
  {
    name: "import",
    inputType: "commonjs",
    source: 'import { sep } from "node:path"; console.log(typeof sep)',
    stdout: "",
    succeeds: false,
  },
  {
    name: "import.meta",
    inputType: "module",
    source: 'console.log(import.meta.url.startsWith("file:"))',
    stdout: "true\n",
    succeeds: true,
  },
  {
    name: "import.meta",
    inputType: "commonjs",
    source: 'console.log(import.meta.url.startsWith("file:"))',
    stdout: "",
    succeeds: false,
  },
];

for (const from of ["stdin", "eval"]) {
  test.concurrent.each(inputTypeCases)(
    `--input-type $inputType parses ${from}: $name`,
    async ({ name, inputType, source, stdout: expectedStdout, succeeds }) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), `--input-type=${inputType}`, ...(from === "eval" ? ["-e", source] : [])],
        env: bunEnv,
        stdin: Buffer.from(from === "stdin" ? source : "throw new Error('must not read stdin')"),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe(expectedStdout);
      if (succeeds) {
        expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      } else {
        if (name === "top-level await") {
          expect(stderr).toContain("error:");
          expect(stderr).toContain(source);
        } else {
          expect(stderr).toContain("Module syntax is not allowed with --input-type=commonjs");
        }
        expect(exitCode).toBe(1);
      }
    },
  );
}

test.concurrent.each(["module", "commonjs"])("--input-type %s accepts empty stdin", async inputType => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), `--input-type=${inputType}`],
    env: bunEnv,
    stdin: Buffer.alloc(0),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
});

test("the Node alias rejects --input-type before loading the REPL bootstrap", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--bun", "node", "--interactive", "--input-type=module"],
    env: bunEnv,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toContain("Cannot specify --input-type for REPL");
  expect(exitCode).toBe(9);
});

test("bare --check with --input-type checks the project before selecting stdin", async () => {
  using dir = tempDir("check-input-type", { "probe.ts": 'const value: number = "wrong";' });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--check", "--input-type=module"],
    cwd: String(dir),
    env: bunEnv,
    stdin: Buffer.from("console.log(42)"),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout + stderr).toContain("TS2322");
  expect(exitCode).toBe(1);
});

test.each([
  { args: ["-p", "", "arg"], source: "JSON.stringify(process.argv.slice(1))", stdout: '["","arg"]\n' },
  {
    args: ["--input-type=commonjs-typescript"],
    source:
      'import type { Stats } from "node:fs"; export type T = Stats; const value: T | null = null; console.log(value)',
    stdout: "null\n",
  },
  {
    args: ["--input-type=commonjs-typescript"],
    source: 'import "node:fs"; import type { Stats } from "node:fs";',
    stdout: "",
  },
])("stdin respects the source and arguments for $args ($source)", async ({ args, source, stdout }) => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    env: bunEnv,
    stdin: Buffer.from(source),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [actual, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(actual).toBe(stdout);
  if (stdout === "") {
    expect(stderr).toContain("Module syntax is not allowed");
    expect(exitCode).toBe(1);
  } else {
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  }
});

test.each([
  { args: ["-p", ""], source: "6 * 7", stdout: "42\n" },
  { args: ["-p", "", "-"], source: "6 * 7", stdout: "42\n" },
  { args: ["-p", "", "-", "x"], source: "JSON.stringify(process.argv.slice(1))", stdout: '["","-","x"]\n' },
  {
    args: ["--input-type=module", "-", "x"],
    source: "console.log(JSON.stringify(process.argv.slice(1)))",
    stdout: '["-","x"]\n',
  },
  { args: ["-e", ""], source: "console.log(42)", stdout: "" },
  { args: ["--input-type=module"], source: "console.log(await Promise.resolve(42))", stdout: "42\n" },
])("node alias chooses the input source for $args", async ({ args, source, stdout }) => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--bun", "node", ...args],
    env: bunEnv,
    stdin: Buffer.from(source),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [actual, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: actual, stderr, exitCode }).toEqual({ stdout, stderr: "", exitCode: 0 });
});

for (const inputType of [undefined, "module", "commonjs"]) {
  test.concurrent(`empty -e ignores stdin (input-type=${inputType})`, async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...(inputType ? [`--input-type=${inputType}`] : []), "-e", ""],
      env: bunEnv,
      stdin: "pipe",
      // Bound a regression that waits for EOF; leave the pipe open until the process exits.
      timeout: 2000,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(proc.signalCode).toBeNull();
  });

  test.concurrent.each([
    { name: "expression", source: 'console.log("stdin ran"); 6 * 7', stdout: "stdin ran\n42\n", throws: false },
    { name: "throw", source: 'throw new Error("stdin executed")', stdout: "", throws: true },
    { name: "empty", source: "", stdout: "undefined\n", throws: false },
  ])(`empty -p reads and prints stdin: $name (input-type=${inputType})`, async ({ source, stdout, throws }) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...(inputType ? [`--input-type=${inputType}`] : []), "-p", ""],
      env: bunEnv,
      stdin: Buffer.from(source),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [actualStdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(actualStdout).toBe(stdout);
    if (throws) {
      expect(stderr).toContain("stdin executed");
      expect(stderr).toContain("[stdin]");
      expect(exitCode).toBe(1);
    } else {
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }
  });
}

test.concurrent.each(["invalid", ""])("rejects unsupported input type %j", async inputType => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), `--input-type=${inputType}`, "-e", ""],
    env: bunEnv,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(stderr).toContain('--input-type must be "module", "commonjs", "module-typescript", or "commonjs-typescript"');
  expect(exitCode).toBe(1);
});

// Reading a directory descriptor fails on POSIX; Windows cannot open it as stdin.
test.skipIf(isWindows)("bare --input-type preserves a stdin read failure", async () => {
  using dir = tempDir("input-type-read-error", {});
  const fd = openSync(String(dir), "r");
  try {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--input-type=module"],
      env: bunEnv,
      stdin: fd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 1 });
  } finally {
    closeSync(fd);
  }
});

test("process._eval (undefined for normal run)", async () => {
  const cwd = tmpdirSync();
  const file = join(cwd, "test.js");
  writeFileSync(file, "console.log(typeof process._eval)");

  const { stdout } = Bun.spawnSync({
    cmd: [bunExe(), "run", file],
    cwd: cwd,
    env: bunEnv,
  });
  expect(stdout.toString("utf8")).toEqual("undefined\n");

  rmSync(cwd, { recursive: true, force: true });
});

test("uncaught error from a CommonJS-sniffed eval entry reports and exits 1", async () => {
  // The presence of require() makes the eval source evaluate as CommonJS,
  // which used to swallow a top-level throw entirely: no stderr output and
  // exit code 0.
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `require("assert"); throw new Error("eval-cjs-uncaught");`],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("eval-cjs-uncaught");
  expect(stdout).toBe("");
  expect(exitCode).toBe(1);
});

test("uncaught error from a CommonJS-sniffed stdin entry reports and exits 1", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-"],
    env: bunEnv,
    stdin: Buffer.from(`require("assert"); throw new Error("stdin-cjs-uncaught");`),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("stdin-cjs-uncaught");
  expect(stdout).toBe("");
  expect(exitCode).toBe(1);
});

// The eval entry point (-e, -p, stdin) is transpiled as CommonJS without the
// module wrapper and then evaluated as a classic script. The directive prologue
// of the script is the first thing in the printed text, as it is in node.
describe.concurrent('"use strict" in the eval entry point', () => {
  async function runBun(args: string[], cwd?: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: bunEnv,
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test("bun -e honors a leading directive", async () => {
    const { stdout, stderr, exitCode } = await runBun(["-e", `"use strict"; module.exports;` + strictModeProbe]);
    expect(stderr).toBe("");
    expect(stdout).toBe(strictResult);
    expect(exitCode).toBe(0);
  });

  test("bun -e stays sloppy without the directive", async () => {
    // `module.exports` forces CommonJS. Without it the eval source is an ES
    // module, which is always strict.
    const { stdout, stderr, exitCode } = await runBun(["-e", `module.exports;` + strictModeProbe]);
    expect(stderr).toBe("");
    expect(stdout).toBe(sloppyResult);
    expect(exitCode).toBe(0);
  });

  test("bun -e is strict when the directive follows a comment", async () => {
    const { stdout, stderr, exitCode } = await runBun([
      "-e",
      `// leading comment\n'use strict'; module.exports;` + strictModeProbe,
    ]);
    expect(stderr).toBe("");
    expect(stdout).toBe(strictResult);
    expect(exitCode).toBe(0);
  });

  test("bun -e is strict when another directive comes first", async () => {
    const { stdout, stderr, exitCode } = await runBun([
      "-e",
      `"use client"; "use strict"; module.exports;` + strictModeProbe,
    ]);
    expect(stderr).toBe("");
    expect(stdout).toBe(strictResult);
    expect(exitCode).toBe(0);
  });

  test("bun -e as an ES module is strict", async () => {
    // An import statement makes the eval source an ES module, which is strict
    // with or without the directive.
    const code = `"use strict"; import { ok } from "node:assert"; ok(true);` + strictModeProbe;
    const { stdout, stderr, exitCode } = await runBun(["-e", code]);
    expect(stderr).toBe("");
    expect(stdout).toBe(strictResult);
    expect(exitCode).toBe(0);
  });

  test("bun -p honors a leading directive", async () => {
    const { stdout, stderr, exitCode } = await runBun([
      "-p",
      `"use strict"; module.exports; (function () { return this === undefined; })()`,
    ]);
    expect(stderr).toBe("");
    expect(stdout).toBe("true\n");
    expect(exitCode).toBe(0);
  });

  test("bun -p is strict when another directive comes first", async () => {
    // Both directives are printed in source order, ahead of every statement.
    const { stdout, stderr, exitCode } = await runBun([
      "-p",
      `"use client"; "use strict"; module.exports; (function () { return this === undefined; })()`,
    ]);
    expect(stderr).toBe("");
    expect(stdout).toBe("true\n");
    expect(exitCode).toBe(0);
  });

  test("bun -p prints a lone directive like node does", async () => {
    const { stdout, stderr, exitCode } = await runBun(["-p", `"use strict"`]);
    expect(stderr).toBe("");
    expect(stdout).toBe("use strict\n");
    expect(exitCode).toBe(0);
  });

  test("bun -p prints the last directive, a repeated one too", async () => {
    // A directive is an expression statement. No directive is removed, so the
    // result of the script is the value of the last one.
    const { stdout, stderr, exitCode } = await runBun(["-p", `"a"; "b"; "a"`]);
    expect(stderr).toBe("");
    expect(stdout).toBe("a\n");
    expect(exitCode).toBe(0);
  });

  test("a required CommonJS file is strict when another directive comes first", async () => {
    // The same prologue, inside the CommonJS module wrapper of a required file.
    using dir = tempDir("eval-use-strict", {
      "strict-after-directive.cjs": `"use client";\n"use strict";\nmodule.exports = (function () { return this === undefined; })();\n`,
    });
    const { stdout, stderr, exitCode } = await runBun(["-p", `require("./strict-after-directive.cjs")`], String(dir));
    expect(stderr).toBe("");
    expect(stdout).toBe("true\n");
    expect(exitCode).toBe(0);
  });
});
