import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isWindows, tempDir, testsAtOnce } from "harness";
import { readdir, rm } from "node:fs/promises";
import { availableParallelism } from "os";
import { join } from "path";
import { isHardened, locksEnvironment } from "../aot/hardened";
import { unsupported } from "../aot/harness/compiler";
import { canTrim } from "./compile-trim-features";

const TIMEOUT = 120_000;

// A build keeps every processor busy, so twenty at once starve the files beside this one. It also writes a copy of Bun,
// which is removed before it reaches the disk unless there are more than Linux keeps in memory. Then whatever writes a
// file waits. A CI machine with 4 processors keeps three, for three files side by side.
const processors = availableParallelism();
testsAtOnce(isLinux && !isASAN ? Math.ceil(processors / 4) : Math.max(2, processors >> 1));

const program = {
  "main.ts": `
    import { fork } from "node:child_process";

    if (process.env.IS_CHILD) {
      console.log("the program again:", process.argv.slice(2).join(" "));
      process.exit(3);
    }
    function start(path: string) {
      return new Promise<void>(resolve => {
        const child = fork(path, ["one", "two"], { env: { ...process.env, IS_CHILD: "1" } });
        child.on("message", message => console.log(path, "says", JSON.stringify(message)));
        child.on("close", code => {
          console.log(path, "ends with", code);
          resolve();
        });
      });
    }
    for (const path of process.argv.slice(2)) {
      await start(path === "own" ? process.argv[1] : path === "source" ? __filename : path);
    }
  `,
  "held.ts": `
    process.send!({ held: process.argv.slice(2) }, () => process.disconnect());
  `,
};

// `fork()` of a file started the program itself again.
describe.concurrent.each(unsupported ? [[]] : [[], ["--aot"]])("fork() in an executable %p", (...flags: string[]) => {
  async function run(files: Record<string, string>, args: string[]) {
    using source = tempDir("compile-fork", program);
    using elsewhere = tempDir("compile-fork-elsewhere", files);
    const executable = join(String(elsewhere), isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...flags, "./main.ts", "./held.ts", "--outfile", executable],
      cwd: String(source),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    await using proc = Bun.spawn({
      cmd: [executable, ...args],
      cwd: String(elsewhere),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { lines: stdout.trim().split(/\r?\n/), stderr, exitCode };
  }

  test(
    "starts a module that the executable holds, a file on disk, or nothing",
    async () => {
      const files = {
        "disk.js": `process.send({ disk: process.argv.slice(2) }, () => process.disconnect());`,
        "above.js": `
          const { fork } = require("node:child_process");
          fork("./disk.js", ["three"]).on("message", message => process.send(message, () => process.disconnect()));
        `,
      };
      // An executable that is compiled with --aot runs no source text, so no file on disk.
      const onDisk = flags.includes("--aot") ? [] : ["./disk.js", "above", "./missing.js"];
      const { lines, stderr, exitCode } = await run(files, ["./held.ts", ...onDisk, "own"]);
      expect(lines).toEqual([
        `./held.ts says {"held":["one","two"]}`,
        `./held.ts ends with 0`,
        ...(onDisk.length
          ? [
              `./disk.js says {"disk":["one","two"]}`,
              `./disk.js ends with 0`,
              `above says {"disk":["three"]}`,
              `above ends with 0`,
              `./missing.js ends with 1`,
            ]
          : []),
        `the program again: one two`,
        expect.stringMatching(/ ends with 3$/),
      ]);
      if (onDisk.length) expect(stderr).toContain("missing.js");
      expect(exitCode).toBe(0);
    },
    TIMEOUT,
  );

  // The file of the source still lies where the build found it.
  test(
    "starts the program again for the __filename of the build",
    async () => {
      const { lines, stderr, exitCode } = await run({}, ["source"]);
      expect(lines).toEqual([
        // Without --aot the program gets the path as its first argument.
        expect.stringMatching(flags.length > 0 ? /again: one two$/ : /again: .*main\.ts one two$/),
        expect.stringMatching(/ ends with 3$/),
      ]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
    },
    TIMEOUT,
  );

  test.skipIf(flags.length > 0)(
    "a script that the executable runs as bun starts another script with an environment of its own",
    async () => {
      const files = {
        "disk.js": `process.send({ disk: process.argv.slice(2) }, () => process.disconnect());`,
        "above.js": `
          const { fork } = require("node:child_process");
          const { BUN_BE_BUN, ...env } = process.env;
          fork("./disk.js", ["three"], { env }).on("message", message =>
            process.send(message, () => process.disconnect()),
          );
        `,
      };
      const { lines, stderr, exitCode } = await run(files, ["./above.js"]);
      expect(lines).toEqual([`./above.js says {"disk":["three"]}`, `./above.js ends with 0`]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
    },
    TIMEOUT,
  );
});

// The executable has no command line of Bun that could run the file.
test.skipIf(!!unsupported).concurrent.each<string[]>([
  ["a path", "main.mjs", `fork("./kid.js")`],
  ["a path from its own folder", "main.mjs", `fork(path.join(import.meta.dirname, "kid.js"))`],
  [
    "a path from the working directory of a module that stays on disk",
    "main.mjs",
    `fork("./kid.js")`,
    "--compile-in-place",
  ],
  [
    "a path of a module that stays on disk",
    "main.mjs",
    `fork(path.join(import.meta.dirname, "kid.js"))`,
    "--compile-in-place",
  ],
  ["a URL", "main.mjs", `fork(fileURLToPath(new URL("./kid.js", import.meta.url)))`],
  ["a URL that import.meta.resolve() makes", "main.mjs", `fork(fileURLToPath(import.meta.resolve("./kid.js")))`],
  ["a variable", "main.mjs", `const file = path.resolve(import.meta.dirname, "./kid.js");\nfork(file)`],
  ["a parameter", "main.mjs", `const start = file => fork(file);\nstart(path.join(import.meta.dirname, "kid.js"))`],
  ["a path that require() resolves", "main.cjs", `fork(require.resolve("./kid.js"))`],
  ["__dirname", "main.cjs", `fork(path.join(__dirname, "kid.js"))`],
  ["cluster", "main.mjs", `cluster.setupPrimary({ exec: "./kid.js" });\ncluster.fork()`],
])(
  "fork() in an executable that is compiled with --aot starts a file that the program names: %s",
  async (_, main, text, ...flags) => {
    const imports = main.endsWith(".cjs")
      ? `const { fork } = require("node:child_process");\nconst path = require("node:path");\n`
      : `import { fork } from "node:child_process";\nimport cluster from "node:cluster";\nimport path from "node:path";\nimport { fileURLToPath } from "node:url";\n`;
    using source = tempDir("compile-fork-named", {
      [main]: `${imports}${text}.on("exit", code => console.log("exit", code));\n`,
      "kid.js": `console.log("kid");\nprocess.disconnect();\n`,
    });
    using elsewhere = tempDir("compile-fork-elsewhere", {});
    const executable = join(String(elsewhere), isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "--aot", ...flags, `./${main}`, "--outfile", executable],
      cwd: String(source),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    await using proc = Bun.spawn({
      cmd: [executable],
      cwd: String(flags.length ? source : elsewhere),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "kid\nexit 0\n", stderr: "", exitCode: 0 });
  },
  TIMEOUT,
);

describe.concurrent.each(unsupported ? [[]] : [[], ["--aot"]])(
  "fork() in an executable finds a relative path from the working directory of the child %p",
  (...flags: string[]) => {
    test.each([
      ["a relative cwd", `fork("./kid.js", { cwd: "sub" })`, "kid of sub"],
      ["a bare name", `fork("kid.js", { cwd: "./sub" })`, "kid of sub"],
      ["an absolute cwd", `fork("./kid.js", { cwd: path.resolve("sub") })`, "kid of sub"],
      ["a URL", `fork("./kid.js", { cwd: pathToFileURL(path.resolve("sub")) })`, "kid of sub"],
      ["a path that leaves it", `fork("../kid.js", { cwd: "sub" })`, "kid"],
      ["a Buffer", `fork("./kid.js", { cwd: Buffer.from("sub") })`, "kid of sub"],
      ["arguments before the options", `fork("./kid.js", [], { cwd: "sub" })`, "kid of sub"],
      [
        "a path and a cwd that variables hold",
        `const file = "./kid.js", cwd = "sub";\nfork(file, { cwd })`,
        "kid of sub",
      ],
      ["the cwd of the parent", `fork("./kid.js", { cwd: process.cwd() })`, "kid"],
      ["cluster", `cluster.setupPrimary({ exec: "kid.js", cwd: "sub" });\ncluster.fork()`, "kid of sub"],
    ])(
      "%s",
      async (_, text, said) => {
        const kid = (name: string) => `console.log(${JSON.stringify(name)});\nprocess.disconnect();\n`;
        using source = tempDir("compile-fork-cwd", {
          "main.mjs": `import { fork } from "node:child_process";
import cluster from "node:cluster";
import path from "node:path";
import { pathToFileURL } from "node:url";
${text}.on("exit", code => console.log("exit", code));
`,
          "kid.js": kid("kid"),
          "sub/kid.js": kid("kid of sub"),
        });
        using elsewhere = tempDir("compile-fork-elsewhere", { "sub/.keep": "" });
        // With --aot the build compiles the file that a constant cwd leads to.
        const isFound = flags.includes("--aot") && !/resolve|Buffer/.test(text);
        const executable = join(String(elsewhere), isWindows ? "app.exe" : "app");
        await using build = Bun.spawn({
          cmd: [
            bunExe(),
            "build",
            "--compile",
            ...flags,
            "./main.mjs",
            ...(isFound ? [] : ["./kid.js", "./sub/kid.js"]),
            "--outfile",
            executable,
          ],
          cwd: String(source),
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
        if (code !== 0) throw new Error(built + warned);
        await using proc = Bun.spawn({
          cmd: [executable],
          cwd: String(elsewhere),
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${said}\nexit 0\n`, stderr: "", exitCode: 0 });
      },
      TIMEOUT,
    );
  },
);

// `__dirname` is the folder of the sources at the build.
test.concurrent.each(unsupported ? [[]] : [[], ["--aot"]])(
  "fork() in an executable with { cwd: __dirname } and a file that the executable holds %p",
  async (...flags: string[]) => {
    using source = tempDir("compile-fork-dirname", {
      "main.cjs": `const child = require("node:child_process").fork("./kid.cjs", [], { cwd: __dirname });
child.on("exit", code => console.log("exit", code));
`,
      "kid.cjs": `console.log("kid");\nprocess.disconnect();\n`,
    });
    using elsewhere = tempDir("compile-fork-elsewhere", {});
    const executable = join(String(elsewhere), isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...flags, "./main.cjs", "./kid.cjs", "--outfile", executable],
      cwd: String(source),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    const run = async () => {
      await using proc = Bun.spawn({
        cmd: [executable],
        cwd: String(elsewhere),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    };
    expect(await run()).toEqual({ stdout: "kid\nexit 0\n", stderr: "", exitCode: 0 });
    await rm(join(String(source), "kid.cjs"));
    expect(await run()).toEqual({ stdout: "kid\nexit 0\n", stderr: "", exitCode: 0 });
  },
  TIMEOUT,
);

test.concurrent.each(unsupported ? [[]] : [[], ["--aot"]])(
  "fork() in an executable with a folder below __dirname as cwd starts the file of that folder %p",
  async (...flags: string[]) => {
    const kid = (name: string) => `console.log(${JSON.stringify(name)});\nprocess.disconnect();\n`;
    using source = tempDir("compile-fork-below-dirname", {
      "src/main.cjs": `const cwd = require("node:path").join(__dirname, "workers");
const child = require("node:child_process").fork("./kid.cjs", [], { cwd });
child.on("exit", code => console.log("exit", code));
`,
      "src/kid.cjs": kid("kid"),
      "src/workers/kid.cjs": kid("kid of workers"),
    });
    using elsewhere = tempDir("compile-fork-elsewhere", {});
    const executable = join(String(elsewhere), isWindows ? "app.exe" : "app");
    const entries = ["./src/main.cjs", "./src/kid.cjs", "./src/workers/kid.cjs"];
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...flags, ...entries, "--outfile", executable],
      cwd: String(source),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    await Promise.all(entries.map(entry => rm(join(String(source), entry))));
    await using proc = Bun.spawn({
      cmd: [executable],
      cwd: String(elsewhere),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "kid of workers\nexit 0\n", stderr: "", exitCode: 0 });
  },
  TIMEOUT,
);

test.concurrent.each([
  [],
  ...(unsupported ? [] : [["--aot"]]),
  // A hardened Bun refuses --no-compile-runtime and --aot-program-file.
  ...(unsupported || isHardened ? [] : [["--no-compile-runtime", "--aot"]]),
  ...(canTrim ? [["--trim"]] : []),
])(
  "fork() in an executable prefers a script that it can run to an embedded file whose path ends the same %p",
  async (...flags: string[]) => {
    const kid = (name: string) => `console.log(${JSON.stringify(name)});\nprocess.disconnect();\n`;
    using dir = tempDir("compile-fork-same-ending", {
      "src/main.js": `import { fork } from "node:child_process";
import { once } from "node:events";
for (const [script, cwd] of [
  ["scripts/build", "js"],
  ["scripts/build.js", "js"],
  ["scripts/build/", "js"],
  ["./build", "js/scripts"],
  ["build", "js/scripts"],
  ["scripts/build", "ts"],
  ["scripts/build.js", "ts"],
  ["scripts/build", "other"],
]) console.log("exit", (await once(fork(script, [], { cwd }), "exit"))[0]);
`,
      "src/scripts/build.js": kid("embedded"),
      "js/scripts/build.js": kid("js"),
      "ts/scripts/build.ts": kid("ts"),
      "other/scripts/build.json": "{}",
      "other/scripts/build.js/README": "",
    });
    const isProgramFile = flags.includes("--no-compile-runtime");
    const executable = join(String(dir), isProgramFile ? "app.aot" : isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...flags, "./main.js", "./scripts/build.js", "--outfile", executable],
      cwd: join(String(dir), "src"),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    const cmd = isProgramFile ? [bunExe(), "--aot-program-file", executable] : [executable];
    await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const canRunScript = isProgramFile || (flags.length === 0 && !locksEnvironment);
    const started = canRunScript ? ["js", "js", "js", "js", "js", "ts", "ts", "embedded"] : Array(8).fill("embedded");
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: started.map(name => `${name}\nexit 0\n`).join(""),
      stderr: "",
      exitCode: 0,
    });
  },
  TIMEOUT,
);

// Each of these started the program itself again, which forks again. IS_CHILD ends that after one round.
describe.concurrent.each([[], ["--splitting"], ["--bytecode", "--minify"]])(
  "fork() of an absolute path in an executable %p",
  (...flags: string[]) => {
    const kid = (name: string) =>
      `console.log(${JSON.stringify(name)}, ...process.argv.slice(2));\nprocess.disconnect();\n`;
    const files = {
      "src/main.cjs": `
      const cluster = require("node:cluster");
      const { fork } = require("node:child_process");
      const { once } = require("node:events");
      const path = require("node:path");
      const library = require("./library.cjs");
      if (process.env.IS_CHILD) {
        console.log("the program again");
        process.exit(3);
      }
      const paths = {
        joined: path.join(__dirname, "kid.js"),
        typescript: path.join(__dirname, "lib", "typed.js"),
        "no extension": path.join(__dirname, "kid"),
        "not normalized": __dirname + "/lib/../kid.js",
        "left out": path.join(__dirname, "other.js"),
        // It throws once the file is gone.
        get resolved() {
          return require.resolve("./other.js");
        },
        own: __filename,
        "own, joined": path.join(__dirname, "main.cjs"),
        library: library.filename,
        "library of the kid": path.join(__dirname, "helper.cjs"),
        executable: process.execPath,
        embedded: path.join(path.dirname(process.argv[1]), "other.js"),
      };
      (async () => {
        for (const name of process.argv.slice(2)) {
          const env = { ...process.env, IS_CHILD: "1" };
          let child;
          if (name === "cluster") {
            cluster.setupPrimary({ exec: paths.joined, args: ["one"] });
            child = cluster.fork(env);
          } else if (name === "cwd") {
            child = fork("library.cjs", ["one"], { env, cwd: __dirname });
          } else {
            child = fork(paths[name], ["one"], { env });
          }
          console.log(name, "exit", (await once(child, "exit"))[0]);
        }
      })();
    `,
      "src/library.cjs": `exports.filename = __filename;\n`,
      "src/helper.cjs": `exports.filename = __filename;\n`,
      "src/kid.js": `require("./helper.cjs").filename;\n` + kid("kid"),
      "src/lib/typed.ts": kid("typed") + "const unused: number = 1;\n",
      "src/other.js": kid("other"),
    };
    async function build(dir: string) {
      const executable = join(dir, isWindows ? "app.exe" : "app");
      await using build = Bun.spawn({
        cmd: [
          bunExe(),
          "build",
          "--compile",
          ...flags,
          "./src/main.cjs",
          "./src/kid.js",
          "./src/lib/typed.ts",
          "--outfile",
          executable,
        ],
        cwd: dir,
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
      if (code !== 0) throw new Error(built + warned);
      const run = async (...names: string[]) => {
        await using proc = Bun.spawn({
          cmd: [executable, ...names],
          cwd: dir,
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        return { lines: stdout.trim().split(/\r?\n/), stderr, exitCode };
      };
      return run;
    }

    test(
      "starts the entry point that was built from it",
      async () => {
        using dir = tempDir("compile-fork-absolute", files);
        const run = await build(String(dir));
        const names = ["joined", "typescript", "no extension", "not normalized", "cluster"];
        const expected = {
          lines: names.flatMap(name => [`${name === "typescript" ? "typed" : "kid"} one`, `${name} exit 0`]),
          stderr: "",
          exitCode: 0,
        };
        expect(await run(...names)).toEqual(expected);
        await rm(join(String(dir), "src"), { recursive: true });
        expect(await run(...names)).toEqual(expected);
      },
      TIMEOUT,
    );

    test(
      "runs a file on disk that the executable doesn't hold, or fails",
      async () => {
        using dir = tempDir("compile-fork-absolute", files);
        const run = await build(String(dir));
        const names = ["left out", "resolved"];
        if (!locksEnvironment) {
          expect(await run(...names)).toEqual({
            lines: names.flatMap(name => ["other one", `${name} exit 0`]),
            stderr: "",
            exitCode: 0,
          });
          // For `{ cwd: __dirname }` a name is a file's, also that of a file that the program holds.
          expect(await run("cwd")).toEqual({ lines: ["cwd exit 0"], stderr: "", exitCode: 0 });
        }
        await rm(join(String(dir), "src"), { recursive: true });
        const { lines, stderr, exitCode } = await run("left out", "embedded");
        expect(lines).toEqual(["left out exit 1", "embedded exit 1"]);
        expect(stderr.match(/Module not found ".*other\.js"/g)).toHaveLength(2);
        expect(exitCode).toBe(0);
      },
      TIMEOUT,
    );

    test(
      "starts the program again for a path of its own",
      async () => {
        using dir = tempDir("compile-fork-absolute", files);
        const run = await build(String(dir));
        const names = ["own", "own, joined", "library", "library of the kid", "executable"];
        const expected = {
          lines: names.flatMap(name => ["the program again", `${name} exit 3`]),
          stderr: "",
          exitCode: 0,
        };
        expect(await run(...names)).toEqual(expected);
        await rm(join(String(dir), "src"), { recursive: true });
        expect(await run(...names)).toEqual(expected);
      },
      TIMEOUT,
    );
  },
);

// CommonJS has the paths of the build as text in place of `import.meta`, and a chunk is a module that fork() can start.
test.concurrent.each([
  [["--bytecode"], ["dirname", "url", "path"]],
  [["--splitting"], ["imported"]],
])(
  "fork() in an executable %p starts a file by a path of the build: %p",
  async (flags, names) => {
    using dir = tempDir("compile-fork-import-meta", {
      "main.js": `
        import { fork } from "node:child_process";
        import { once } from "node:events";
        import path from "node:path";
        if (process.env.IS_CHILD) {
          console.log("the program again");
          process.exit(3);
        }
        if (process.env.IS_LAZY) import("./lazy.js");
        const paths = ${
          flags.includes("--splitting")
            ? `{ imported: path.join(__dirname, "lazy.js") }`
            : `{
                dirname: path.join(import.meta.dirname, "kid.js"),
                url: new URL("./kid.js", import.meta.url),
                path: path.join(import.meta.path, "..", "kid.js"),
              }`
        };
        (async () => {
          for (const name of process.argv.slice(2)) {
            const child = fork(paths[name], ["one"], { env: { ...process.env, IS_CHILD: "1" } });
            console.log(name, "exit", (await once(child, "exit"))[0]);
          }
        })();
      `,
      "kid.js": `console.log("kid", ...process.argv.slice(2)); process.disconnect();`,
      "lazy.js": `console.log("lazy", ...process.argv.slice(2)); process.disconnect();`,
    });
    const executable = join(String(dir), isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...flags, "./main.js", "./kid.js", "--outfile", executable],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    for (const name of ["main.js", "kid.js", "lazy.js"]) await rm(join(String(dir), name));
    await using proc = Bun.spawn({
      cmd: [executable, ...names],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const kid = flags.includes("--splitting") ? "lazy" : "kid";
    expect({ lines: stdout.trim().split(/\r?\n/), stderr, exitCode }).toEqual({
      lines: names.flatMap(name => [`${kid} one`, `${name} exit 0`]),
      stderr: "",
      exitCode: 0,
    });
  },
  TIMEOUT,
);

// `bun worker` is a script of package.json, and `bun init` a command.
test.concurrent.skipIf(locksEnvironment)(
  "fork() in an executable takes no name for a command of bun or a script of package.json",
  async () => {
    using dir = tempDir("compile-fork-command", {
      "main.js": `
        import { fork } from "node:child_process";
        import { once } from "node:events";
        for (const name of ["worker", "init"]) {
          console.log(name, "exit", (await once(fork(name, ["-y"]), "exit"))[0]);
        }
      `,
      "run/package.json": JSON.stringify({ scripts: { worker: "echo the script of package.json" } }),
    });
    const executable = join(String(dir), isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "./main.js", "--outfile", executable],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [built, warned, code] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    if (code !== 0) throw new Error(built + warned);
    const cwd = join(String(dir), "run");
    await using proc = Bun.spawn({ cmd: [executable], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.split(/\r?\n/)).toEqual(["worker exit 1", "init exit 1", ""]);
    expect(stderr).toContain('Module not found "./worker"');
    expect(stderr).toContain('Module not found "./init"');
    expect(await readdir(cwd)).toEqual(["package.json"]);
    expect(exitCode).toBe(0);
  },
  TIMEOUT,
);
