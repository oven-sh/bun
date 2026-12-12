import { expect } from "bun:test";
import { existsSync, readFileSync, realpathSync, rmSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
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

const other = process.platform === "linux" ? "bun-darwin-x64" : "bun-linux-x64";
const invalidExplain = (value: string) =>
  `Invalid value for --explain: "${value}". Must be one of text, json, guards, guards-json, trim, allocations, forms, statistics`;
const aotCrossCompile = "--aot can't cross-compile. It only builds for the platform it runs on";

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
  [["compile", "--no-compile-runtime", "--trim"], "Cannot use --trim with --no-compile-runtime"],
  [["compile", "--no-compile-runtime", "--trim-locales=en"], "Cannot use --trim-locales with --no-compile-runtime"],
  [
    ["compile", "--no-compile-runtime", "--compile-executable-path=/bin/true"],
    "Cannot use --compile-executable-path with --no-compile-runtime",
  ],
  [
    ["compile", "--no-compile-runtime", "--aot-symbols"],
    "--aot-symbols: cannot be used with --no-compile-runtime, which writes no runtime executable",
  ],
  [["compile", "--aot", "--no-aot"], "Cannot use both --aot and --no-aot"],
  [["build", "--compile", "--aot", `--target=${other}`], aotCrossCompile],
  [
    ["compile", `--target=${other}`],
    "bun compile can't cross-compile. It only builds for the platform it runs on\nnote: run this on the target platform, or pass --no-aot to bundle your code with the Bun runtime instead, like bun build --compile",
  ],
  [
    ["compile", "--aot-type-errors=warn"],
    "unknown flag --aot-type-errors. The --aot flags for this command are --aot, --aot-allow-code-from-disk, --aot-harden, --aot-huge-heap, --aot-order, --aot-record-order",
  ],
  [["compile", "--explain=nonsense"], invalidExplain("nonsense")],
  [["compile", "--explain=json", "--explain=allocation"], invalidExplain("allocation")],
  [["build", "--aot", "--explain=nonsense"], "--aot requires --compile"],
  [["build", "--compile", "--aot", `--target=${other}`, "--format=cjs"], aotCrossCompile],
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
  "": ["--aot"],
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
  { entrypoints: ["./wrong.ts"], compile: { aot: true, target: ${JSON.stringify(other)}, outfile: "./out" } },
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
        "compile.aot can't cross-compile. It only builds for the platform it runs on\n",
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

  test(
    "--no-compile-runtime writes a program file that runs with --aot-program-file",
    () =>
      slot(async () => {
        using dir = tempDir("compile-no-runtime", {
          "worker.ts": `declare var self: Worker;\nself.onmessage = event => postMessage("worker:" + event.data);\n`,
          "forked.ts": `process.send!("forked:" + process.argv.slice(2).join(","));\n`,
          "main.ts": `import { fork } from "node:child_process";
const worker = new Worker("./worker.ts");
const reply = await new Promise<string>(resolve => {
  worker.onmessage = event => resolve(event.data);
  worker.postMessage("ok");
});
worker.terminate();
const forked = await new Promise<string>((resolve, reject) => {
  const child = fork("./forked.ts", ["child-arg"]);
  child.on("message", message => resolve(String(message)));
  child.on("error", reject);
});
const debugIds = Object.values((globalThis as any)._debugIds ?? {});
console.log(JSON.stringify({
  args: process.argv.slice(2),
  execArgv: process.execArgv,
  execPathIsBun: process.execPath === process.env.EXPECTED_BUN,
  reply,
  forked,
  debugIds,
}));
`,
          "not-a-program.txt": "hello world\n",
        });
        const folder = String(dir);
        const publicEnv = { ...env };
        delete (publicEnv as Record<string, string | undefined>).BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING;
        delete (publicEnv as Record<string, string | undefined>).BUN_AOT_WRITES_PROGRAM_ALONE;

        const buildCompile = await spawned(
          [
            bunExe(),
            "compile",
            "--no-compile-runtime",
            "--sourcemap=external",
            "--compile-exec-argv=--smol",
            "./main.ts",
            "./worker.ts",
            "./forked.ts",
            "--outfile",
            "app.aot",
          ],
          folder,
          publicEnv,
        );
        built(buildCompile);
        const buildIdMatch = /^ +build id  ([0-9a-f]{32})$/m.exec(buildCompile.stdout + buildCompile.stderr);
        expect(buildIdMatch).not.toBeNull();
        const buildId = buildIdMatch![1];

        const appPath = join(folder, "app.aot");
        const mapJson = JSON.parse(readFileSync(appPath + ".map", "utf8"));
        expect(mapJson.debugId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
        const bytesFromCompile = readFileSync(appPath);
        rmSync(appPath, { force: true });

        // BUN_AOT_WRITES_PROGRAM_ALONE must not prepend a shell launcher to --no-compile-runtime output.
        const buildFlag = await spawned(
          [
            bunExe(),
            "build",
            "--compile",
            "--aot",
            "--no-compile-runtime",
            "--sourcemap=external",
            "--compile-exec-argv=--smol",
            "./main.ts",
            "./worker.ts",
            "./forked.ts",
            "--outfile",
            "app.aot",
          ],
          folder,
          { ...env, BUN_AOT_WRITES_PROGRAM_ALONE: "1" },
        );
        built(buildFlag);

        const bytes = readFileSync(appPath);
        expect(bytes.equals(bytesFromCompile)).toBe(true);
        expect(bytes.subarray(0, 2).toString("latin1")).not.toBe("#!");
        expect(hasCompiledProgram(appPath)).toBe(true);
        expect(bytes.length * 10).toBeLessThan(readFileSync(bunExe()).length);

        if (isHardened) {
          const refused = await spawned([bunExe(), "--aot-program-file", appPath], "/", publicEnv);
          expect(refused.exitCode).toBe(1);
          expect(refused.stderr).toContain("this build of Bun only runs compiled code that is part of the executable itself");
          return;
        }

        const runEnv = {
          ...publicEnv,
          BUN_JSC_crashIfInterpreterIsUsed: "1",
          EXPECTED_BUN: realpathSync(bunExe()),
        };
        const expected = {
          args: ["one", "--help"],
          execArgv: ["--smol"],
          execPathIsBun: true,
          reply: "worker:ok",
          forked: "forked:child-arg",
          debugIds: [mapJson.debugId],
        };
        for (const args of [
          [`--aot-program-file=${appPath}`, "one", "--help"],
          ["--aot-program-file", appPath, "one", "--help"],
        ]) {
          const ran = await spawned([bunExe(), ...args], "/", runEnv);
          expect({ stderr: ran.stderr, exitCode: ran.exitCode, signal: ran.signal }).toEqual({
            stderr: "",
            exitCode: 0,
            signal: null,
          });
          expect(JSON.parse(ran.stdout)).toEqual(expected);
        }

        const buildIdOut = await spawned([bunExe(), "--aot-program-file", appPath], "/", {
          ...publicEnv,
          BUN_OPTIONS: "--aot-build-id",
        });
        expect({ stdout: buildIdOut.stdout.trim(), exitCode: buildIdOut.exitCode }).toEqual({
          stdout: buildId,
          exitCode: 0,
        });

        const withBunOptions = await spawned([bunExe(), "--aot-program-file", appPath, "two"], "/", {
          ...runEnv,
          BUN_OPTIONS: "--no-warnings",
        });
        expect(withBunOptions.exitCode).toBe(0);
        expect(JSON.parse(withBunOptions.stdout)).toEqual({
          args: ["two"],
          execArgv: ["--no-warnings", "--smol"],
          execPathIsBun: true,
          reply: "worker:ok",
          forked: "forked:child-arg",
          debugIds: [mapJson.debugId],
        });

        const asBun = await spawned([bunExe(), "--aot-program-file", appPath, "-p", "1 + 1"], folder, {
          ...publicEnv,
          BUN_BE_BUN: "1",
        });
        expect({ stdout: asBun.stdout, exitCode: asBun.exitCode }).toEqual({ stdout: "2\n", exitCode: 0 });

        for (const [args, expectedError] of [
          [["--aot-program-file"], "--aot-program-file requires a path"],
          [["--aot-program-file="], "--aot-program-file requires a path"],
          [["--aot-program-file", join(folder, "missing.aot")], "can't be opened"],
          [["--aot-program-file", join(folder, "not-a-program.txt")], "is not a valid compiled program"],
          [["--smol", "--aot-program-file", appPath], "--aot-program-file must be the first argument"],
          [["run", "--aot-program-file=" + appPath], "--aot-program-file is only valid as the first argument to bun."],
          [["test", "--aot-program-file=" + appPath], "--aot-program-file is only valid as the first argument to bun."],
        ] as const) {
          const failed = await spawned([bunExe(), ...args], folder, publicEnv);
          expect(failed.exitCode).toBe(1);
          expect(failed.stderr).toContain(expectedError);
        }
      }),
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
    const experimental = [...help.matchAll(/^ +(--[a-z]+) +\(EXPERIMENTAL\) /gm)].map(match => match[1]);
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
