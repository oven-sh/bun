import { describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "../aot/harness/run";

const files = {
  "app.ts": "console.log(JSON.stringify(process.argv.slice(2)));\n",
  "app.test.ts": 'import { test } from "bun:test";\ntest("runs", () => {});\n',
  "package.json": JSON.stringify({ name: "app", type: "module", scripts: { show: `"${bunExe()}" app.ts` } }),
};

async function bun(cwd: string | { cwd: string; BUN_OPTIONS: string }, ...args: string[]) {
  const { cwd: folder, ...env } = typeof cwd === "string" ? { cwd } : cwd;
  const { stdout, stderr, exitCode } = await run([bunExe(), ...args], folder, { ...bunEnv, NO_COLOR: "1", ...env });
  return { stdout, stderr, exitCode };
}

const ofBuild =
  "--aot, --aot-allow-code-from-disk, --aot-allow-executable-memory, --aot-harden, --aot-huge-heap, --aot-order, --aot-record-order";
const ofRun = "--aot, --aot-allow-code-from-disk";
const withoutCommand = ofRun + ", --aot-program-file";

describe.concurrent("an unknown flag that starts with --aot is an error", () => {
  test.each([
    [
      ["build", "--compile", "--aot", "--aot-huge-heaps", "app.ts", "--outfile", "out"],
      "--aot-huge-heaps",
      "--aot-huge-heap",
      ofBuild,
    ],
    [
      ["build", "--compile", "--aot", "--aot-type-errors=log", "app.ts", "--outfile", "out"],
      "--aot-type-errors",
      null,
      ofBuild,
    ],
    [["build", "--compile", "--aott", "app.ts", "--outfile", "out"], "--aott", "--aot", ofBuild],
    [["compile", "--aot-hardn=proof-checks", "app.ts", "--outfile", "out"], "--aot-hardn", "--aot-harden", ofBuild],
    [["build", "--compile", "app.ts", "--outfile", "out", "--aot-"], "--aot-", "--aot", ofBuild],
    [
      ["build", "--compile", "--aot-graph-fd=7", "app.ts", "--outfile", "out"],
      "--aot-graph-fd",
      "bun run and bun test",
      ofBuild,
    ],
    [
      ["--aot-allow-code-from-disc", "app.ts"],
      "--aot-allow-code-from-disc",
      "--aot-allow-code-from-disk",
      withoutCommand,
    ],
    [["--aot-program-fil", "app.aot"], "--aot-program-fil", "--aot-program-file", withoutCommand],
    [["run", "--aot", "--aot-type-errors=log", "app.ts"], "--aot-type-errors", null, ofRun],
    [["run", "--aott", "app.ts"], "--aott", "--aot", ofRun],
    [["test", "--aot-nothing-like-it"], "--aot-nothing-like-it", null, ofRun],
    [["test", "--aott"], "--aott", "--aot", ofRun],
    [["test", "app.test.ts", "--aot-type-errors=log"], "--aot-type-errors", null, ofRun],
    [["--aot-stamp"], "--aot-stamp", null, withoutCommand],
    [
      ["build", "--compile", "--aot", "--aot-erases-types", "app.ts", "--outfile", "out"],
      "--aot-erases-types",
      null,
      ofBuild,
    ],
    [["run", "--aot", "--aot-erase-types", "app.ts"], "--aot-erase-types", "bun build", ofRun],
    [["run", "--aot", "--aot-allow-executable-memory", "app.ts"], "--aot-allow-executable-memory", "bun build", ofRun],
    [
      ["test", "--aot", "--aot-allow-executable-memory", "app.test.ts"],
      "--aot-allow-executable-memory",
      "bun build",
      ofRun,
    ],
    [["--aot-allow-executable-memory", "app.ts"], "--aot-allow-executable-memory", "bun build", withoutCommand],
  ])("bun %j", async (args, written, meant, all) => {
    using dir = tempDir("aot-unknown-flag", files);
    const { stdout, stderr, exitCode } = await bun(String(dir), ...args);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: `error: ${meant?.startsWith("bun ") ? `${written} is only valid with ${meant}.` : `unknown flag ${written}.${meant ? ` Did you mean ${meant}?` : ""}`} The --aot flags for this command are ${all}\n`,
      exitCode: 1,
    });
    expect(existsSync(join(String(dir), isWindows ? "out.exe" : "out"))).toBe(false);
  });

  test.each([
    [["app.ts", "--aot-mine", "--aott=1"]],
    [["run", "app.ts", "--aot-mine", "--aott=1"]],
    [["run", "app.ts", "--", "--aot-mine", "--aott=1"]],
    [["run", "show", "--aot-mine", "--aott=1"]],
  ])("what follows the script is the script's: bun %j", async args => {
    using dir = tempDir("aot-flags-of-the-script", files);
    const { stdout, exitCode } = await bun(String(dir), ...args);
    expect({ passed: JSON.parse(stdout).filter((arg: string) => arg !== "--"), exitCode }).toEqual({
      passed: ["--aot-mine", "--aott=1"],
      exitCode: 0,
    });
  });

  test("a compiled executable's arguments belong to the program", async () => {
    using dir = tempDir("aot-flags-of-the-executable", files);
    expect((await bun(String(dir), "build", "--compile", "app.ts", "--outfile", "out")).exitCode).toBe(0);
    await using proc = Bun.spawn({
      cmd: [join(String(dir), isWindows ? "out.exe" : "out"), "--aot-mine", "--aott=1"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect([await proc.stdout.text(), await proc.exited]).toEqual(['["--aot-mine","--aott=1"]\n', 0]);
  }, 60_000);

  test("BUN_OPTIONS is read by every command: a flag of another command is ignored, a flag of no command is an error", async () => {
    using dir = tempDir("aot-flags-in-bun-options", files);
    const cwd = String(dir);
    expect((await bun({ cwd, BUN_OPTIONS: "--explain=guards" }, "app.ts")).stdout).toBe("[]\n");
    expect(
      (await bun({ cwd, BUN_OPTIONS: "--aot-decode-crash-report=x" }, "build", "app.ts", "--outfile", "out.js"))
        .exitCode,
    ).toBe(0);
    expect(await bun({ cwd, BUN_OPTIONS: "--aott" }, "app.ts")).toEqual({
      stdout: "",
      stderr: `error: unknown flag --aott. Did you mean --aot? The --aot flags for this command are ${withoutCommand}\n`,
      exitCode: 1,
    });
  });

  test("other unknown flags are still ignored", async () => {
    using dir = tempDir("aot-other-unknown-flags", files);
    expect(await bun(String(dir), "--never-a-flag", "app.ts")).toEqual({ stdout: "[]\n", stderr: "", exitCode: 0 });
  });

  test.each([
    ["aotHardens", '"proof-checks"', "aotHarden"],
    ["aott", "true", "aot"],
    ["aot_explain", '"guards"', "explain"],
    ["aotSomethingElse", "1", null],
  ])("Bun.build: compile.%s", async (key, value, meant) => {
    using dir = tempDir("aot-unknown-option", {
      ...files,
      "build.ts": `try {
  await Bun.build({ entrypoints: ["./app.ts"], compile: { outfile: "./out", ${key}: ${value} } as any });
  console.log("built");
} catch (error) {
  console.log((error as Error).message);
}
`,
    });
    expect((await bun(String(dir), "build.ts")).stdout).toBe(
      `compile.${key} is not a valid option.${meant ? ` Did you mean compile.${meant}?` : ""} Options that start with "aot": aot, aotAllowCodeFromDisk, aotAllowExecutableMemory, aotHarden, aotOrder, aotRecordOrder\n`,
    );
  });

  test.each([
    ["aot", "true", '{ outfile: "./out" }'],
    ["aot", "false", "true"],
    ["aotExplain", '"guards"', "undefined"],
    ["explain", '"guards"', '{ outfile: "./out", aot: true }'],
    ["obfuscate", "true", '{ outfile: "./out", aot: true }'],
    ["trim", "true", '{ outfile: "./out", aot: true }'],
    ["aotCheck", '"Validate"', '{ outfile: "./out", aot: true }'],
    ["aotHarden", '["proof-checks"]', '{ outfile: "./out", aot: true }'],
  ])("Bun.build: %s: %s beside compile: %s", async (key, value, compile) => {
    using dir = tempDir("aot-option-beside-compile", {
      ...files,
      "build.ts": `try {
  await Bun.build({ entrypoints: ["./app.ts"], compile: ${compile}, ${key}: ${value} } as any);
  console.log("built");
} catch (error) {
  console.log((error as Error).message);
}
`,
    });
    expect((await bun(String(dir), "build.ts")).stdout).toBe(
      `"${key}" goes inside compile. Write compile: { ${key}: ... }\n`,
    );
  });
});

describe.concurrent("a build that compiles ahead of time takes no flag that it doesn't know", () => {
  const unresolved = { "app.ts": 'import "./missing";\n', "before.ts": "" };
  const note = (command: string) => `\nnote: run 'bun ${command} --help' to list the flags`;
  const forTheExecutable = "\nnote: flags for the executable go in --compile-exec-argv";
  const importIt = "--preload\nnote: import that file from the entry point";

  test.each([
    [["compile", "--obfuscat", "app.ts"], "--obfuscat. Did you mean --obfuscate?"],
    [["compile", "app.ts", "--trimm"], "--trimm. Did you mean --trim?"],
    [["compile", "--trim-locale=en", "app.ts"], "--trim-locale. Did you mean --trim-locales?"],
    [["compile", "--outfil", "out", "app.ts"], "--outfil. Did you mean --outfile?"],
    [["compile", "--no-aot", "--minfy", "app.ts"], "--minfy. Did you mean --minify?"],
    [["--obfuscat", "compile", "app.ts"], "--obfuscat. Did you mean --obfuscate?"],
    [["build", "--compile", "--aot", "--obfuscat", "app.ts"], "--obfuscat. Did you mean --obfuscate?"],
    [["compile", "--env-fil=.env", "app.ts"], "--env-fil. Did you mean --env-file?"],
    [["compile", "--smol", "app.ts"], "--smol" + forTheExecutable],
    [["--smol", "compile", "--smol", "app.ts"], "--smol" + forTheExecutable],
    [["compile", "--hot", "app.ts"], "--hot" + note("compile")],
    [["compile", "--preload", "./before.ts", "app.ts"], importIt],
    [["--preload", "./before.ts", "compile", "--preload", "./before.ts", "app.ts"], importIt],
    [["compile", "--trim-withou=sql", "app.ts"], "--trim-withou" + note("compile")],
    [["build", "--compile", "--aot", "--no-script", "app.ts"], "--no-script" + note("build")],
  ])("bun %j", async (args, message) => {
    using dir = tempDir("compile-unknown-flag", unresolved);
    expect(await bun(String(dir), ...args)).toEqual({
      stdout: "",
      stderr: `error: unknown flag ${message}\n`,
      exitCode: 1,
    });
  });

  test.each([
    ["", ["--smol", "compile", "app.ts"]],
    ["", ["--preload", "./before.ts", "compile", "app.ts"]],
    ["", ["--bun", "build", "--compile", "--aot", "app.ts"]],
    ["--smol --never-a-flag", ["compile", "app.ts"]],
    ["", ["build", "--compile", "--obfuscat", "app.ts"]],
    ["", ["build", "--obfuscat", "app.ts"]],
  ])("the build starts: BUN_OPTIONS=%j bun %j", async (BUN_OPTIONS, args) => {
    using dir = tempDir("compile-flag-of-bun", unresolved);
    const { stderr, exitCode } = await bun({ cwd: String(dir), BUN_OPTIONS }, ...args);
    expect(stderr).toContain('Could not resolve: "./missing"');
    expect(exitCode).toBe(1);
  });

  test("Bun.build", async () => {
    using dir = tempDir("compile-unknown-option", {
      ...unresolved,
      "build.ts": `const requests = [
  { compile: { aot: true, obfuscat: true } },
  { compile: { aot: true, outdir: "./out" } },
  { compile: { aot: true, "é": 1 } },
  { compile: { aot: true }, disallowCodeGenerationFromStrings: true },
  { compile: { aot: true, obfuscat: undefined, explain: false }, target: "bun" },
  { compile: { aot: false, obfuscat: true } },
  { compile: { obfuscat: true }, explain: "guards", trim: true },
  { compile: { functionSource: null } },
];
for (const request of requests) {
  try {
    const { logs } = await Bun.build({ entrypoints: ["./app.ts"], throw: false, ...request } as any);
    console.log(logs[0].message.replace(/^TS\\d+: /, ""));
  } catch (error) {
    console.log((error as Error).message);
  }
}
`,
    });
    expect((await bun(String(dir), "build.ts")).stdout.split("\n")).toEqual([
      "compile.obfuscat is not a valid option. Did you mean compile.obfuscate?",
      "compile.outdir is not a valid option.",
      "compile.é is not a valid option.",
      '"disallowCodeGenerationFromStrings" goes inside compile. Write compile: { disallowCodeGenerationFromStrings: ... }',
      'Could not resolve: "./missing"',
      'Could not resolve: "./missing"',
      'Could not resolve: "./missing"',
      'Could not resolve: "./missing"',
      "",
    ]);
  });
});
