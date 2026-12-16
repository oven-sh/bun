import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isWindows, tempDir, testsAtOnce } from "harness";
import { rm } from "node:fs/promises";
import { availableParallelism } from "os";
import { basename, join } from "path";
import { unsupported } from "../aot/harness/compiler";

const TIMEOUT = 120_000;

// A build keeps every processor busy, so twenty at once starve the files beside this one. It also writes a copy of Bun,
// which is removed before it reaches the disk unless there are more than Linux keeps in memory. Then whatever writes a
// file waits. A CI machine with 4 processors keeps three, for three files side by side.
// So the tests of a block share one executable, which `builtOnce()` builds before them, and this bounds how many of
// them start it at once.
const processors = availableParallelism();
testsAtOnce(isLinux && !isASAN ? Math.ceil(processors / 4) : Math.max(2, processors >> 1));

const kinds = unsupported ? [[]] : [[], ["--aot"]];

/**
 * `bun build --compile <args>` in a folder of `files`, once for the describe block that calls this. Its tests start
 * the executable, which lies in a folder of `elsewhere`. macOS and Windows examine a new executable when it first
 * starts. The blocks follow one another, so one build is under way and one executable exists at a time.
 */
function builtOnce(args: string[], files: Record<string, string>, elsewhere: Record<string, string> = {}) {
  const built = { source: "", elsewhere: "", executable: "" };
  const folders = new DisposableStack();
  beforeAll(async () => {
    built.source = String(folders.use(tempDir("compile-fork", files)));
    built.elsewhere = String(folders.use(tempDir("compile-fork-elsewhere", elsewhere)));
    built.executable = join(built.elsewhere, isWindows ? "app.exe" : "app");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", ...args, "--outfile", built.executable],
      cwd: built.source,
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([build.stdout.text(), build.stderr.text(), build.exited]);
    expect({ output: exitCode ? stdout + stderr : "", exitCode }).toEqual({ output: "", exitCode: 0 });
  }, TIMEOUT);
  // The harness tries for 5 seconds to remove a folder that Windows still holds.
  afterAll(() => folders.dispose(), TIMEOUT);
  return built;
}

async function started(executable: string, args: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd: [executable, ...args], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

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
describe.concurrent.each(kinds)("fork() in an executable %p", (...flags: string[]) => {
  const app = builtOnce([...flags, "./main.ts", "./held.ts"], program);

  async function run(files: Record<string, string>, args: string[]) {
    using elsewhere = tempDir("compile-fork-elsewhere", files);
    const { stdout, stderr, exitCode } = await started(app.executable, args, String(elsewhere));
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
      expect(await run(files, ["./held.ts", ...onDisk, "own"])).toEqual({
        lines: [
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
        ],
        // Only the child that finds no file says something. The separator is that of ./missing.js or of the platform.
        stderr: onDisk.length ? expect.stringMatching(/^error: Module not found "\.[\\/]+missing\.js"\r?\n$/) : "",
        exitCode: 0,
      });
    },
    TIMEOUT,
  );

  // The file of the source still lies where the build found it.
  test(
    "starts the program again for the __filename of the build",
    async () => {
      // The folder has a name that no other has, whatever a platform writes in front of it or between the parts.
      const source = String.raw`[\\/]${basename(app.source)}[\\/]main\.ts`;
      expect(await run({}, ["source"])).toEqual({
        lines: [
          // Without --aot the program gets the path as its first argument.
          flags.length > 0
            ? `the program again: one two`
            : expect.stringMatching(new RegExp(`^the program again: .*${source} one two$`)),
          expect.stringMatching(new RegExp(`${source} ends with 3$`)),
        ],
        stderr: "",
        exitCode: 0,
      });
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
      expect(await run(files, ["./above.js"])).toEqual({
        lines: [`./above.js says {"disk":["three"]}`, `./above.js ends with 0`],
        stderr: "",
        exitCode: 0,
      });
    },
    TIMEOUT,
  );
});

// One executable holds the programs of many cases. Each names a file of its own, so what the build finds through one
// case is of no use to another: `kid3.js` is in the executable because of case 3 alone.
const own = (text: string, index: number) => text.replaceAll("kid.js", `kid${index}.js`);

/**
 * The files of such an executable. `main` is its entry point and the program of the first case. Each other case is a
 * module of its own, which the entry point imports if its first argument counts that case. It takes that argument
 * away, as `cluster` hands the arguments of a program on to its workers. An entry point that forked whatever its
 * arguments are would fork without end if `fork()` started the program again.
 */
function programs(main: string, imports: string, texts: string[]) {
  const program = (index: number) => `${own(texts[index], index)}.on("exit", code => console.log("exit", code));\n`;
  const files: Record<string, string> = {};
  const others: string[] = [];
  for (let index = 1; index < texts.length; index++) {
    const module = main.replace(".", `${index}.`);
    files[module] = imports + program(index);
    others.push(`  ${index}: () => import("./${module}"),\n`);
  }
  files[main] = `${imports}const [chosen] = process.argv.splice(2, 1);
const others = {
${others.join("")}};
if (chosen === "0") {
${program(0)}} else others[chosen]();
`;
  return files;
}

// The executable has no command line of Bun that could run the file.
const named: string[][] = [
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
];
// One executable for each entry point and list of flags: its cases had the same imports when each was a program of
// its own. The blocks have no name, so the tests are reported under their titles alone.
const builds = [...Map.groupBy(named, ([, main, , ...flags]) => [main, ...flags].join(" "))];
describe.skipIf(!!unsupported).concurrent.each(builds)("", (build: string, cases: string[][]) => {
  const [main, ...flags] = build.split(" ");
  const imports = main.endsWith(".cjs")
    ? `const { fork } = require("node:child_process");\nconst path = require("node:path");\n`
    : `import { fork } from "node:child_process";\nimport cluster from "node:cluster";\nimport path from "node:path";\nimport { fileURLToPath } from "node:url";\n`;
  const texts = cases.map(([, , text]) => text);
  const files = programs(main, imports, texts);
  cases.forEach((_, index) => {
    files[own("kid.js", index)] = `console.log("kid ${index}");\nprocess.disconnect();\n`;
  });
  const app = builtOnce(["--aot", ...flags, `./${main}`], files);

  test.each(cases.map(([name], index) => [name, index] as const))(
    "fork() in an executable that is compiled with --aot starts a file that the program names: %s",
    async (_, index) => {
      // With --compile-in-place the modules stay in the folder of the build.
      const ran = await started(app.executable, [String(index)], flags.length ? app.source : app.elsewhere);
      expect(ran).toEqual({ stdout: `kid ${index}\nexit 0\n`, stderr: "", exitCode: 0 });
    },
    TIMEOUT,
  );
});

describe.concurrent.each(kinds)(
  "fork() in an executable finds a relative path from the working directory of the child %p",
  (...flags: string[]) => {
    const cases = [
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
    ];
    const kid = (name: string) => `console.log(${JSON.stringify(name)});\nprocess.disconnect();\n`;
    const imports = `import { fork } from "node:child_process";
import cluster from "node:cluster";
import path from "node:path";
import { pathToFileURL } from "node:url";
`;
    const texts = cases.map(([, text]) => text);
    const files = programs("main.mjs", imports, texts);
    const entries = ["./main.mjs"];
    cases.forEach(([, text], index) => {
      files[own("kid.js", index)] = kid(`kid ${index}`);
      files[own("sub/kid.js", index)] = kid(`kid of sub ${index}`);
      // With --aot the build compiles the file that a constant cwd leads to.
      const isFound = flags.includes("--aot") && !/resolve|Buffer/.test(text);
      if (!isFound) entries.push(own("./kid.js", index), own("./sub/kid.js", index));
    });
    const app = builtOnce([...flags, ...entries], files, { "sub/.keep": "" });

    test.each(cases.map(([name, , said], index) => [name, said, index] as const))(
      "%s",
      async (_, said, index) => {
        const ran = await started(app.executable, [String(index)], app.elsewhere);
        expect(ran).toEqual({ stdout: `${said} ${index}\nexit 0\n`, stderr: "", exitCode: 0 });
      },
      TIMEOUT,
    );
  },
);

// `__dirname` is the folder of the sources at the build. Without --aot the executable doesn't know that folder.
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
    const { stdout, stderr, exitCode } = await run();
    if (flags.includes("--aot")) {
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "kid\nexit 0\n", stderr: "", exitCode: 0 });
    } else {
      // The file is missing from a folder that may have nothing to do with the build.
      expect(stdout).not.toContain("kid\n");
      expect(stdout).toContain("exit 1\n");
    }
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
