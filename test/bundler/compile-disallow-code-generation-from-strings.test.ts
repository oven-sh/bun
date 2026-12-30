import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isMacOS, isWindows, tempDir, testsAtOnce } from "harness";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { built, unsupported } from "../aot/harness/commands";
import { run as runWithEnv } from "../aot/harness/run";
import { canTrim } from "./compile-trim-features";

const flag = "--disallow-code-generation-from-strings";
const refused = "EvalError: Code generation from strings disallowed for this context";

// `bun build` takes the options of BUN_OPTIONS as its own, and an executable lists them in process.execArgv. What this file starts gets none from the host.
const run = (cmd: string[], cwd: string) => runWithEnv(cmd, cwd, { ...bunEnv, BUN_OPTIONS: undefined });

const program = `
import vm from "node:vm";
const seen: Record<string, string> = {};
function attempt(name: string, make: () => unknown) {
  try {
    seen[name] = String(make());
  } catch (error) {
    seen[name] = String(error);
  }
}
attempt("eval", () => eval("1 + 1"));
attempt("indirect eval", () => (0, eval)("1 + 1"));
attempt("Function", () => Function("return 2")());
attempt("new Function", () => new Function("return 2")());
attempt("the constructor of a function", () => function () {}.constructor("return 2")());
attempt("the constructor of an async function", () => typeof async function () {}.constructor("return 2"));
attempt("the constructor of a generator function", () => typeof function* () {}.constructor("yield 2"));
attempt("the constructor of an async generator function", () => typeof async function* () {}.constructor("yield 2"));
attempt("eval of what is no string", () => eval(2 as never));
attempt("node:vm", () => vm.runInNewContext("1 + 1"));
console.log(JSON.stringify({ seen, execArgv: process.execArgv }));
`;

const everyConstructor = {
  "eval": refused,
  "indirect eval": refused,
  "Function": refused,
  "new Function": refused,
  "the constructor of a function": refused,
  "the constructor of an async function": refused,
  "the constructor of a generator function": refused,
  "the constructor of an async generator function": refused,
  "eval of what is no string": "2",
};
const withTheFlag = { ...everyConstructor, "node:vm": "2" };
const withStrict = { ...everyConstructor, "node:vm": refused };
const withoutTheFlag = {
  "eval": "2",
  "indirect eval": "2",
  "Function": "2",
  "new Function": "2",
  "the constructor of a function": "2",
  "the constructor of an async function": "function",
  "the constructor of a generator function": "function",
  "the constructor of an async generator function": "function",
  "eval of what is no string": "2",
  "node:vm": "2",
};

const kinds: [string, string[]][] = [["--compile", []]];
if (!unsupported && !isWindows) kinds.push(["--compile --aot", ["--aot"]]);
if (!unsupported && !isWindows && canTrim) kinds.push(["--compile --aot --trim", ["--aot", "--trim"]]);

const says = (seen: Record<string, string>, execArgv: string[]) => ({
  said: { seen, execArgv },
  stderr: "",
  exitCode: 0,
});

/** What the executable printed stays text where it is no JSON, so that a failure shows it. */
async function started(folder: string) {
  const { stdout, stderr, exitCode } = await run([join(folder, "app")], folder);
  try {
    return { said: JSON.parse(stdout) as unknown, stderr, exitCode };
  } catch {
    return { said: stdout, stderr, exitCode };
  }
}

async function startedFromCommandLine(...flags: string[]) {
  using dir = tempDir("compile-disallow-code-generation", { "app.ts": program });
  built(await run([bunExe(), "build", "--compile", ...flags, "app.ts", "--outfile", "app"], String(dir)));
  return await started(String(dir));
}

async function startedFromBunBuild(compile: object) {
  using dir = tempDir("compile-disallow-code-generation", {
    "app.ts": program,
    "build.ts": `
      const built = await Bun.build({ entrypoints: ["./app.ts"], compile: ${JSON.stringify({ outfile: "./app", ...compile })} });
      if (!built.success) throw new AggregateError(built.logs);
    `,
  });
  expect(await run([bunExe(), "build.ts"], String(dir))).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  return await started(String(dir));
}

describe.concurrent("bun build --compile --disallow-code-generation-from-strings", () => {
  // macOS scans new executables one at a time, so the files beside this one wait behind all that it has started.
  if (isMacOS) testsAtOnce(1);

  describe.each(kinds)("%s", (_, more) => {
    // What builds an executable is serial: seven copies of Bun at once held up the files beside this one for half a minute.
    test.serial.each<[string, string[], Record<string, string>]>([
      [flag, [flag], withTheFlag],
      [flag + "=strict", [flag + "=strict"], withStrict],
      ["without the flag nothing is refused", [], withoutTheFlag],
    ])("%s", async (_, given, seen) => {
      expect(await startedFromCommandLine(...more, ...given)).toEqual(says(seen, given));
    });
  });

  test.serial("it stands in front of what --compile-exec-argv gives", async () => {
    expect(await startedFromCommandLine(flag, "--compile-exec-argv=--smol")).toEqual(
      says(withTheFlag, [flag, "--smol"]),
    );
  });

  test.serial.each([
    [true, flag, withTheFlag],
    ["strict", flag + "=strict", withStrict],
  ] as const)("Bun.build({ compile: { disallowCodeGenerationFromStrings: %j } })", async (level, given, seen) => {
    expect(await startedFromBunBuild({ disallowCodeGenerationFromStrings: level })).toEqual(says(seen, [given]));
  });

  test.serial("in Bun.build too it stands in front of execArgv", async () => {
    expect(await startedFromBunBuild({ execArgv: ["--smol"], disallowCodeGenerationFromStrings: true })).toEqual(
      says(withTheFlag, [flag, "--smol"]),
    );
  });

  test("Bun.build refuses another value", async () => {
    using dir = tempDir("compile-disallow-code-generation", { "app.ts": program });
    // Where a build settles late the matcher is a promise. The folder is read behind it.
    await expect(
      async () =>
        await Bun.build({
          entrypoints: [join(String(dir), "app.ts")],
          compile: { outfile: join(String(dir), "app"), disallowCodeGenerationFromStrings: "strcit" as never },
        }),
    ).toThrow(
      expect.objectContaining({
        name: "TypeError",
        code: "ERR_INVALID_ARG_TYPE",
        message: 'disallowCodeGenerationFromStrings must be a boolean or "strict"',
      }),
    );
    expect(readdirSync(String(dir))).toEqual(["app.ts"]);
  });

  test("it requires --compile", async () => {
    using dir = tempDir("compile-disallow-code-generation", { "app.ts": program });
    expect(await run([bunExe(), "build", flag, "app.ts", "--outdir", "out"], String(dir))).toEqual({
      stdout: "",
      stderr: `error: ${flag} requires --compile\n`,
      exitCode: 1,
    });
    expect(readdirSync(String(dir))).toEqual(["app.ts"]);
  });

  test("another value is refused", async () => {
    using dir = tempDir("compile-disallow-code-generation", { "app.ts": program });
    expect(
      await run([bunExe(), "build", "--compile", flag + "=strcit", "app.ts", "--outfile", "app"], String(dir)),
    ).toEqual({
      stdout: "",
      stderr: `error: Invalid value for ${flag}: "strcit". Must be "strict", or no value\n`,
      exitCode: 1,
    });
    expect(readdirSync(String(dir))).toEqual(["app.ts"]);
  });
});
