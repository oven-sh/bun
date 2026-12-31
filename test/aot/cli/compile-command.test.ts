import { expect } from "bun:test";
import { existsSync, readFileSync, rmSync } from "fs";
import { bunEnv, bunExe, isGlibc, isMusl, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { join } from "path";
import { canTrim } from "../../bundler/compile-trim-features";
import { isHardened } from "../hardened";
import { built, slot, spawned } from "../harness/commands";
import "../harness/real-executables";
import { describe, test } from "../supported";

const env = { ...bunEnv, NO_COLOR: "1" };
const interpreterForbidden = { ...env, BUN_JSC_crashIfInterpreterIsUsed: "1" };
const bun = (cwd: string, ...args: string[]) => spawned([bunExe(), ...args], cwd, env);
const executable = (folder: string, name: string) => join(folder, isWindows ? name + ".exe" : name);
const hasCompiledProgram = (path: string) => {
  const file = readFileSync(path);
  const trailer = file.lastIndexOf("\n---- Bun! ----\n", undefined as any, "latin1");
  return (file.readUInt32LE(trailer - 4) & (1 << 14)) !== 0;
};

async function buildAndHash(folder: string, ...command: string[]) {
  const app = executable(folder, "app");
  rmSync(app, { force: true });
  const build = await bun(folder, ...command, "--outfile", "app");
  built(build);
  return {
    sha256: new Bun.CryptoHasher("sha256").update(readFileSync(app)).digest("hex"),
    // The times are padded to one width.
    output: (build.stdout + build.stderr).replace(/ *\[[\d.]+ ?m?s\]/g, "[time]"),
  };
}

const buildLimit = 300_000;
const program = {
  "app.ts": `import { twice } from "./lib";\nconst list: number[] = [1, 2, 3];\nconsole.log(list.map(twice).join(), process.argv.slice(2).join(" "));\n`,
  "lib.ts": `export function twice(n: number): number {\n  return n * 2;\n}\n`,
};
const unbuildable = {
  "wrong.ts": `import "./missing-module";\nconst n: number = "one";\nconsole.log(n);\n`,
  "app.order": "",
};

const mainSource = (worker: string, lib: string) => `import { twice } from "${lib}";
const worker = new Worker("${worker}");
const answer = await new Promise<number>(resolve => {
  worker.onmessage = event => resolve(event.data);
  worker.postMessage(10);
});
worker.terminate();
console.log(twice(answer));
`;
const workerSource = (lib: string) => `import { twice } from "${lib}";
declare var self: Worker;
self.onmessage = event => postMessage(twice(event.data) + 1);
`;

// In an executable, a Worker's relative path starts at the directory that contains every entry point.
const entryPatterns: [patterns: string[], matches: string[], files: Record<string, string>][] = [
  [
    ["apps/*/main.ts"],
    ["apps/web/main.ts"],
    {
      "apps/web/main.ts": `import { twice } from "./lib";\nconsole.log(twice(21));\n`,
      "apps/web/lib.ts": program["lib.ts"],
      "apps/docs/notes.ts": `console.log("not an entry point");\n`,
    },
  ],
  [
    ["src/**/*.ts"],
    ["src/app.ts", "src/lib.ts", "src/workers/answer.ts"],
    {
      "src/app.ts": mainSource("./workers/answer.ts", "./lib"),
      "src/lib.ts": program["lib.ts"],
      "src/workers/answer.ts": workerSource("../lib"),
    },
  ],
  [
    ["apps/*/main.ts", "packages/*/worker.ts"],
    ["apps/web/main.ts", "packages/answer/worker.ts"],
    {
      "apps/web/main.ts": mainSource("./packages/answer/worker.ts", "../../lib"),
      "packages/answer/worker.ts": workerSource("../../lib"),
      "lib.ts": program["lib.ts"],
    },
  ],
];
const entryPatternsRow = (pattern: string) => entryPatterns.find(([patterns]) => patterns.join() === pattern)!;

const otherVersion = (process.platform === "linux" ? "bun-darwin-x64" : "bun-linux-x64") + "-v1.0.0";
const otherPaths = isWindows ? "bun-linux-x64" : "bun-windows-x64";
const invalidExplain = (value: string) =>
  `Invalid value for --explain: "${value}". Must be one of text, json, guards, guards-json, trim, allocations, forms, statistics`;
const forOtherVersion =
  "can't build for another version of Bun. Remove the version from the target, or build with that version";
const needsRuntime = (option: string, noRuntime = "--no-compile-runtime") =>
  `Cannot use ${option} with ${noRuntime}, which writes no executable`;
const needsOtherPlatform = (options: string, target: string) =>
  `${options} requires ${target} to name another platform. For this platform, the file is made for the Bun that compiles it`;
const thisPlatform = `bun-${isWindows ? "windows" : process.platform}-${process.arch}${isMusl ? "-musl" : ""}`;
const namesOfThisBun = [
  "",
  ...(process.arch === "x64" ? ["-baseline", "-modern"] : []),
  ...(isGlibc ? ["-glibc"] : []),
].map(it => thisPlatform + it);

const rejected: [string[], string][] = [
  [["build", "--aot"], "--aot requires --compile"],
  [["build", "--trim"], "--trim requires --compile"],
  [["build", "--compile", "--explain"], "--explain requires --aot"],
  [["build", "--compile", "--aot-huge-heap"], "--aot-huge-heap requires --aot"],
  [["build", "--compile", "--compile-in-place"], "--compile-in-place requires --aot"],
  [["build", "--compile", "--no-compile-function-source"], "--no-compile-function-source requires --aot"],
  [["compile", "--no-aot", "--no-compile-function-source"], "--no-compile-function-source requires --aot"],
  [["build", "--compile", "--no-compile-runtime"], "--no-compile-runtime requires --aot"],
  [["compile", "--no-aot", "--explain=guards"], "--explain requires --aot"],
  [["compile", "--no-aot", "--no-compile-runtime"], "--no-compile-runtime requires --aot"],
  [["compile", "--no-compile-runtime", "--trim"], needsRuntime("--trim")],
  [["compile", "--no-compile-runtime", "--trim-locales=en"], needsRuntime("--trim-locales")],
  ...[[], ...namesOfThisBun.map(name => [`--target=${name}`])].map((target): [string[], string] => [
    ["compile", "--no-compile-runtime", "--compile-executable-path=bun", ...target],
    needsOtherPlatform("--compile-executable-path with --no-compile-runtime", "--target"),
  ]),
  [
    ["build", "--compile", "--aot", "--no-compile-runtime", "--compile-executable-path=bun"],
    needsOtherPlatform("--compile-executable-path with --no-compile-runtime", "--target"),
  ],
  [["compile", "--no-compile-runtime", "--aot-symbols"], needsRuntime("--aot-symbols")],
  [["compile", "--aot", "--no-aot"], "Cannot use both --aot and --no-aot"],
  [["compile", "--development", "--production"], "--development cannot be used with --production"],
  [["build", "--development", "--app"], "--development cannot be used with --app"],
  [["build", "--compile", "--aot", `--target=${otherVersion}`], `--aot ${forOtherVersion}`],
  [
    ["compile", `--target=${otherVersion}`],
    `bun compile ${forOtherVersion}\nnote: pass --no-aot to bundle your code with the Bun runtime instead, like bun build --compile`,
  ],
  [
    ["compile", "--compile-in-place", `--target=${otherPaths}`],
    isHardened
      ? "bun compile can't cross-compile in this build of Bun. It only builds for the platform it runs on\nnote: run this on the target platform, or pass --no-aot to bundle your code with the Bun runtime instead, like bun build --compile"
      : "--compile-in-place keeps the paths of this machine, so it can't build for Windows on another operating system, or the other way around",
  ],
  [
    ["compile", "--aot-type-errors=warn"],
    "unknown flag --aot-type-errors. The --aot flags for this command are --aot, --aot-allow-code-from-disk, --aot-harden, --aot-huge-heap, --aot-order, --aot-record-order",
  ],
  [
    ["compile", "--target=bun-linux-x64-glibc-nonsense"],
    `Unsupported target "nonsense" in "bun-linux-x64-glibc-nonsense"\nTo see the supported targets:\n  https://bun.com/docs/compiler/executables`,
  ],
  [["compile", "--explain=nonsense"], invalidExplain("nonsense")],
  [["compile", "--explain=json", "--explain=allocation"], invalidExplain("allocation")],
  [["build", "--aot", "--explain=nonsense"], "--aot requires --compile"],
  [["build", "--compile", "--aot", `--target=${otherVersion}`, "--format=cjs"], `--aot ${forOtherVersion}`],
];

const publicFlags: Record<string, string[]> = {
  "": ["--aot", "--aot-allow-code-from-disk", "--aot-program-file"],
  run: ["--aot", "--aot-allow-code-from-disk"],
  test: ["--aot"],
  build: [
    "--aot",
    "--aot-allow-code-from-disk",
    "--aot-harden",
    "--aot-huge-heap",
    "--aot-order",
    "--aot-program-file",
    "--aot-record-order",
  ],
  compile: [
    "--aot",
    "--no-aot",
    "--aot-allow-code-from-disk",
    "--aot-harden",
    "--aot-huge-heap",
    "--aot-order",
    "--aot-program-file",
    "--aot-record-order",
  ],
};

const experimentalFlags: Record<string, string[]> = {
  "": ["--aot-program-file", "--aot"],
  run: ["--aot"],
  test: [],
  build: ["--aot", "--trim", "--app"],
  compile: ["--aot", "--trim", "--app"],
};

describe.concurrent("bun compile", () => {
  test.each([
    [[]],
    [
      [
        "--no-compile-function-source",
        "--aot-huge-heap",
        "--explain=json",
        "--define",
        'process.env.MODE="x"',
        "--compile-exec-argv=--smol",
      ],
    ],
  ])(
    "writes what bun build --compile --aot writes: %j",
    (flags: string[]) =>
      slot(async () => {
        using dir = tempDir("compile-same-bytes", program);
        const folder = String(dir);
        expect(await buildAndHash(folder, "compile", ...flags, "app.ts")).toEqual(
          await buildAndHash(folder, "build", "--compile", "--aot", ...flags, "app.ts"),
        );
        const app = executable(folder, "app");
        expect(await spawned([app, "a", "b"], folder, env)).toMatchObject({
          stdout: "2,4,6 a b\n",
          exitCode: 0,
          signal: null,
        });
        expect(hasCompiledProgram(app)).toBe(true);
      }),
    buildLimit,
  );

  test.each(entryPatterns)(
    "entry point patterns write what their matches write: %j",
    (patterns: string[], matches: string[], files: Record<string, string>) =>
      slot(async () => {
        using dir = tempDir("compile-entry-patterns", files);
        const folder = String(dir);
        const fromMatches = await buildAndHash(folder, "compile", ...matches);
        expect(await buildAndHash(folder, "compile", ...patterns)).toEqual(fromMatches);
        expect(await spawned([executable(folder, "app")], "/", interpreterForbidden)).toMatchObject({
          stdout: "42\n",
          exitCode: 0,
          signal: null,
        });
      }),
    buildLimit,
  );

  test(
    "without --outfile, the first match of an entry point pattern names the executable",
    () =>
      slot(async () => {
        const [patterns, , files] = entryPatternsRow("apps/*/main.ts");
        using dir = tempDir("compile-pattern-default-name", files);
        const folder = String(dir);
        built(await bun(folder, "compile", ...patterns));
        expect(existsSync(executable(folder, "*"))).toBe(false);
        const app = executable(folder, "main");
        expect(hasCompiledProgram(app)).toBe(true);
        expect(await spawned([app], "/", interpreterForbidden)).toMatchObject({
          stdout: "42\n",
          exitCode: 0,
          signal: null,
        });
      }),
    buildLimit,
  );

  test(
    "the name of an installed executable writes what the path of its file writes",
    () =>
      slot(async () => {
        using dir = tempDir("compile-installed-executable", {
          "node_modules/tool/package.json": JSON.stringify({ name: "tool", main: "index.js", bin: "cli.js" }),
          "node_modules/tool/index.js": `exports.answer = 42;\n`,
          "node_modules/tool/cli.js": `#!/usr/bin/env node\nconsole.log(require("./index.js").answer);\n`,
        });
        const folder = String(dir);
        const byName = await buildAndHash(folder, "compile", "tool");
        const note = /^ +note  tool is node_modules.tool.cli\.js, from the package tool\n/m;
        expect(byName.output).toMatch(note);
        expect({ ...byName, output: byName.output.replace(note, "") }).toEqual(
          await buildAndHash(folder, "compile", "node_modules/tool/cli.js"),
        );
        expect(await spawned([executable(folder, "app")], "/", interpreterForbidden)).toMatchObject({
          stdout: "42\n",
          exitCode: 0,
          signal: null,
        });
      }),
    buildLimit,
  );

  test("an entry point pattern without a match is an error", async () => {
    using dir = tempDir("compile-pattern-without-match", program);
    const folder = String(dir);
    const ran = await bun(folder, "compile", "apps/*/main.ts", "--outfile", "out");
    expect(ran.stderr).toContain(`no file matches the entry point "apps/*/main.ts"`);
    expect(ran.exitCode).toBe(1);
    expect(existsSync(executable(folder, "out"))).toBe(false);
  });

  test(
    "reads [bundle] entryPoints of bunfig.toml as bun build --compile --aot does",
    () =>
      slot(async () => {
        using dir = tempDir("compile-bunfig-entry-points", {
          ...program,
          "bunfig.toml": `[bundle]\nentryPoints = ["./app.ts"]\n`,
        });
        const folder = String(dir);
        expect(await buildAndHash(folder, "compile")).toEqual(
          await buildAndHash(folder, "build", "--compile", "--aot"),
        );
        const app = executable(folder, "app");
        expect(hasCompiledProgram(app)).toBe(true);
        expect(await spawned([app], folder, env)).toMatchObject({ stdout: "2,4,6 \n", exitCode: 0, signal: null });
      }),
    buildLimit,
  );

  test.skipIf(isWindows).each(["compile", "build --compile --aot"])(
    "bun %s: a backslash escapes in a pattern of [bundle] entryPoints",
    command =>
      slot(async () => {
        using dir = tempDir("compile-bunfig-entry-pattern", {
          "pages/[id]/app.js": `console.log("[id]");`,
          "pages/i/app.js": `console.log("i");`,
          "bunfig.toml": `[bundle]\nentryPoints = ['pages/\\[id\\]/*.js']\n`,
        });
        const folder = String(dir);
        expect(await bun(folder, ...command.split(" "), "--outfile", "out")).toMatchObject({ exitCode: 0 });
        expect(await spawned([executable(folder, "out")], folder, env)).toMatchObject({
          stdout: "[id]\n",
          exitCode: 0,
        });
      }),
    buildLimit,
  );

  test.skipIf(isWindows).each(["data/", "<dir>/"])(
    "finds the files of --asset %s beside the program",
    asset =>
      slot(async () => {
        using dir = tempDir("compile-asset-trailing-slash", {
          "app/cli.js": `console.log(require("fs").readFileSync(import.meta.dir + "/data/x.txt", "utf8"));`,
          "app/data/x.txt": "x",
        });
        const folder = join(String(dir), "app");
        const build = await bun(
          folder,
          "compile",
          "cli.js",
          "--asset",
          asset.replace("<dir>", folder),
          "--outfile",
          "../out",
        );
        expect(build.stderr).not.toContain("warn");
        rmSync(folder, { recursive: true });
        expect(await spawned([executable(String(dir), "out")], String(dir), env)).toMatchObject({
          stdout: "x\n",
          exitCode: 0,
        });
      }),
    buildLimit,
  );

  test(
    "Bun.build compiles, and --no-aot and plain --compile do not",
    () =>
      slot(async () => {
        using dir = tempDir("compile-other-commands", {
          ...program,
          "build.ts": `const result = await Bun.build({ entrypoints: ["./app.ts"], compile: { aot: true, outfile: "./from-api" } });\nconsole.log(result.success);\n`,
        });
        const folder = String(dir);
        const printsProgramOutput = { stdout: "2,4,6 \n", exitCode: 0, signal: null };

        const api = await bun(folder, "build.ts");
        expect({ stdout: api.stdout, exitCode: api.exitCode }).toEqual({ stdout: "true\n", exitCode: 0 });
        const fromApi = executable(folder, "from-api");
        expect(hasCompiledProgram(fromApi)).toBe(true);
        expect(await spawned([fromApi], folder, env)).toMatchObject(printsProgramOutput);

        built(await bun(folder, "compile", "--no-aot", "app.ts", "--outfile", "plain"));
        const plain = executable(folder, "plain");
        expect(hasCompiledProgram(plain)).toBe(false);
        expect(await spawned([plain], folder, env)).toMatchObject(printsProgramOutput);

        built(await bun(folder, "build", "--compile", "app.ts", "--outfile", "bundled"));
        expect(hasCompiledProgram(executable(folder, "bundled"))).toBe(false);
      }),
    buildLimit,
  );

  test(
    "Bun.build expands an entry point pattern, and its first match names the executable",
    () =>
      slot(async () => {
        const [patterns, , files] = entryPatternsRow("apps/*/main.ts");
        using dir = tempDir("compile-api-entry-pattern", {
          ...files,
          "build.ts": `const result = await Bun.build({ entrypoints: ${JSON.stringify(patterns)}, compile: { aot: true } });\nconsole.log(result.success);\n`,
        });
        const folder = String(dir);

        const api = await bun(folder, "build.ts");
        expect({ stdout: api.stdout, stderr: api.exitCode ? api.stderr : "", exitCode: api.exitCode }).toEqual({
          stdout: "true\n",
          stderr: "",
          exitCode: 0,
        });
        const main = executable(folder, "main");
        expect(hasCompiledProgram(main)).toBe(true);
        expect(await spawned([main], "/", interpreterForbidden)).toMatchObject({
          stdout: "42\n",
          exitCode: 0,
          signal: null,
        });
      }),
    buildLimit,
  );

  test("a compile script runs before flags are parsed, and --no-script runs the command", async () => {
    using dir = tempDir("compile-script", {
      ...program,
      "package.json": JSON.stringify({ name: "has-a-script", scripts: { compile: "echo the script" } }),
    });
    const folder = String(dir);

    const script = await bun(folder, "compile", "--aot-nonsense", "--explain=nonsense");
    expect({ stdout: script.stdout, exitCode: script.exitCode }).toEqual({
      stdout: "the script --aot-nonsense --explain=nonsense\n",
      exitCode: 0,
    });

    const command = await bun(folder, "compile", "--no-script", "--explain=nonsense", "app.ts");
    expect({ stdout: command.stdout, stderr: command.stderr, exitCode: command.exitCode }).toEqual({
      stdout: "",
      stderr: `error: ${invalidExplain("nonsense")}\n`,
      exitCode: 1,
    });
  });

  test.each(rejected)("bun %j", async (args: string[], message: string) => {
    using dir = tempDir("compile-rejected", unbuildable);
    const folder = String(dir);
    const ran = await bun(folder, ...args, "wrong.ts", "--outfile", "out");
    expect({ stdout: ran.stdout, stderr: ran.stderr, exitCode: ran.exitCode }).toEqual({
      stdout: "",
      stderr: `error: ${message}\n`,
      exitCode: 1,
    });
    expect(existsSync(executable(folder, "out"))).toBe(false);
  });

  test("a rejection through Bun.build uses the names of the API", async () => {
    using dir = tempDir("compile-rejected-api", {
      ...unbuildable,
      "reject.ts": `const requests = [
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", explain: "guards" } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", aotExplain: "guards" } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", aot: true, explain: "new", aotExplain: "earlier" } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", aotAllowCodeFromDisk: true } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", allowCodeFromDisk: true } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", functionSource: false } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", runtime: false } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", aot: true, runtime: false, trim: true } },
  { entrypoints: ["./wrong.ts"], compile: { outfile: "./out", aot: true, runtime: false, windows: { title: "x" } } },
  ...[{}, ...${JSON.stringify(namesOfThisBun.map(target => ({ target })))}].map(target => ({
    entrypoints: ["./wrong.ts"],
    compile: { outfile: "./out", aot: true, runtime: false, executablePath: process.execPath, ...target },
  })),
  { entrypoints: ["./wrong.ts"], target: "${thisPlatform}", compile: { outfile: "./out", aot: true, runtime: false, executablePath: process.execPath } },
  { entrypoints: ["./wrong.ts"], compile: { aot: true, target: ${JSON.stringify(otherVersion)}, outfile: "./out" } },
];
for (const request of requests) {
  try {
    await Bun.build(request as any);
    console.log("built");
  } catch (error) {
    console.log(error.message);
  }
}
`,
    });
    const folder = String(dir);
    const ran = await bun(folder, "reject.ts");
    expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({
      stdout:
        "compile.explain requires compile.aot: true\n" +
        "compile.explain requires compile.aot: true\n" +
        invalidExplain("new").replace("--explain", "compile.explain") +
        "\n" +
        "compile.aotAllowCodeFromDisk requires compile.aot: true\n" +
        "compile.aotAllowCodeFromDisk requires compile.aot: true\n" +
        "compile.functionSource: false requires compile.aot: true\n" +
        "compile.runtime: false requires compile.aot: true\n" +
        ["compile.trim", "compile.windows"]
          .map(option => needsRuntime(option, "compile.runtime: false") + "\n")
          .join("") +
        ["no target", ...namesOfThisBun, "the target of the build"]
          .map(() => needsOtherPlatform("compile.executablePath with compile.runtime: false", "compile.target") + "\n")
          .join("") +
        `compile.aot ${forOtherVersion}\n`,
      exitCode: 0,
    });
    expect(existsSync(executable(folder, "out"))).toBe(false);
  });

  // Bun's own tests build thousands of programs: with this variable a build writes the program without a copy of Bun around it.
  test.skipIf(isWindows)(
    "a program that is written alone runs as its executable does",
    async () => {
      using dir = tempDir("compile-program-alone", {
        "worker.ts": `postMessage("worker at " + import.meta.path);\n`,
        "main.ts": `const own = (text: string) => text.replace(/(whole|alone)$/, "program");
console.log(process.argv.join(" "), "|", process.execArgv.join(" "), "|", own(process.argv0), "|", own(process.execPath));
console.log(import.meta.path, import.meta.main, Bun.main, __filename);
console.log(Object.keys(process.env).filter(name => name.startsWith("BUN_AOT_")).join() || "no variable of the launcher");
console.log(new Error("here").stack!.split("\\n")[1].trim());
if (process.argv[2] === "first") {
  const run = (cmd: string[], more = {}) => Bun.spawnSync(cmd, { env: { ...process.env, ...more } }).stdout.toString().trim();
  console.log("itself again:", run([process.execPath, "second"]).split("\\n")[0]);
  console.log("as Bun:", run([process.execPath, "-p", "1 + 1"], { BUN_BE_BUN: "1" }));
  console.log("another Bun:", run([process.env.ANOTHER_BUN!, "-p", "2 + 2"]));
  const worker = new Worker("./worker.ts");
  worker.onmessage = event => (console.log(event.data), worker.terminate());
  try {
    await import("./" + process.argv[3] + ".ts");
  } catch (error) {
    console.log("from disk:", (error as Error).message);
  }
}
`,
        "absent.ts": `console.log("code from disk ran");\n`,
      });
      const folder = String(dir);
      const seen: Record<string, unknown> = {};
      const asBun: Record<string, string[]> = {};
      for (const [name, more] of [
        ["whole", {}],
        ["alone", { BUN_AOT_WRITES_PROGRAM_ALONE: "1" }],
      ] as const) {
        const build = await spawned(
          [bunExe(), "build", "--compile", "--aot", "./main.ts", "./worker.ts", "--outfile", name],
          folder,
          { ...env, ...more },
        );
        built(build);
        expect(build.stdout + build.stderr).toMatch(/^ +build id  [0-9a-f]{32}$/m);
        const ran = await spawned([join(folder, name), "first", "absent"], folder, { ...env, ANOTHER_BUN: bunExe() });
        const isAsBun = (line: string) => line.startsWith("as Bun:");
        asBun[name] = ran.stdout.split("\n").filter(isAsBun);
        const lines = ran.stdout.split("\n").filter(line => !isAsBun(line));
        seen[name] = { stdout: lines.sort(), stderr: ran.stderr, exitCode: ran.exitCode };
      }
      expect(seen.alone).toEqual(seen.whole);
      // A whole Bun starts the program that is written alone, and BUN_BE_BUN=1 makes a Bun of it. A Bun that trims leaves the command line out of an executable.
      expect(asBun).toEqual({ whole: [canTrim ? "as Bun: " : "as Bun: 2"], alone: ["as Bun: 2"] });
      expect(seen.whole).toMatchObject({ stderr: "", exitCode: 0 });
      const size = (name: string) => readFileSync(join(folder, name)).length;
      expect(size("alone") * 10).toBeLessThan(size("whole"));
    },
    buildLimit,
  );

  test.each(Object.keys(publicFlags))("bun %s --help", async (command: string) => {
    using dir = tempDir("compile-help", program);
    const ran = await bun(String(dir), ...(command ? [command] : []), "--help");
    const help = ran.stdout + ran.stderr;
    expect(ran.exitCode).toBe(0);

    const named = [...new Set(help.match(/--[a-z-]*\baot\b[a-z-]*/g) ?? [])].sort();
    expect(named).toEqual([...publicFlags[command]].sort());
    expect(help).not.toContain("--trim-without");

    if (command === "build" || command === "compile") {
      for (const flag of [
        "--trim",
        "--explain",
        "--compile-in-place",
        "--no-compile-function-source",
        "--no-compile-runtime",
      ]) {
        expect(help).toContain(flag);
      }
      // An eval() that the build didn't find throws with and without this flag.
      expect(/--no-compile-function-source +(.*)/.exec(help)?.[1]).toBe(
        "With --aot: don't embed function source code. fn.toString() returns [native code]",
      );
    }
    if (command === "build") {
      expect(help).not.toContain("--no-script");
    }
    const experimental = [...help.matchAll(/^ +(--[a-z-]+)\S* +\(EXPERIMENTAL\) /gm)].map(match => match[1]);
    expect(experimental).toEqual(experimentalFlags[command]);
  });

  test.each([
    ["compile", ["compile"]],
    ["build", ["build", "compile"]],
    ["run", ["run"]],
    ["test", ["test", "run"]],
  ])("--help has every flag that docs/snippets/cli/%s.mdx lists", async (page, commands) => {
    using dir = tempDir("compile-help-and-docs", {});
    const takesValue = new Map<string, boolean>();
    for (const command of commands) {
      const { stdout, stderr } = await bun(String(dir), command, "--help");
      for (const [, flag, value] of (stdout + stderr).matchAll(/^ +(?:-\w, )?(--[\w.-]+)(=<val>)? {2,}/gm))
        takesValue.set(flag, value !== undefined);
    }
    const text = readFileSync(join(import.meta.dir, "../../../docs/snippets/cli", page + ".mdx"), "utf8");
    const listed = [...text.matchAll(/<ParamField path="([^"]+)" type="(\w+)"/g)].flatMap(([, path, type]) =>
      path
        .split(/[,/ ]+/)
        .filter(flag => flag.startsWith("--"))
        .map(flag => ({ flag, takesValue: type !== "boolean" })),
    );
    expect(listed.length).toBeGreaterThan(10);
    expect(listed.filter(({ flag, takesValue: expected }) => takesValue.get(flag) !== expected)).toEqual([]);
  });
});
