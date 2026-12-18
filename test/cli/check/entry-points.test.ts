// What `--check` checks doesn't depend on the kind of project the entry point is in, on how Bun gets to the entry
// point, or on the command. This runs every kind of project with every kind of entry point, with and without a type
// error.
import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

// Disable AI agent and CI detection regardless of the environment the tests run in.
const env = {
  ...bunEnv,
  AGENT: "0",
  CLAUDECODE: undefined,
  REPL_ID: undefined,
  GITHUB_ACTIONS: undefined,
  GITHUB_WORKSPACE: undefined,
  NO_COLOR: "1",
};

const options = { strict: true, types: [], lib: ["esnext"], module: "preserve", moduleResolution: "bundler" };
// `paths` isn't in the default options, so it shows whose options a file is checked with.
const config = (more: object = {}, others: object = {}) =>
  JSON.stringify({ compilerOptions: { ...options, paths: { "@/*": ["./*"] }, ...more }, ...others });

// `app`: the directory with the entry point, where `bun` is started. `tsconfig`: `--tsconfig-override`. `isSolution`:
// the nearest tsconfig.json has no files or options of its own, so a file that no referenced project's `include`
// matches is checked with the default options.
type Kind = { name: string; app: string; tsconfig?: string; isSolution?: boolean; files: Record<string, string> };
const kinds: Kind[] = [
  { name: "a tsconfig.json", app: ".", files: { "tsconfig.json": config({ noEmit: true }) } },
  {
    name: "references",
    app: "app",
    files: {
      "shared/tsconfig.json": config({ composite: true, outDir: "dist" }, { include: ["*.ts"] }),
      "shared/shared.ts": `export const shared: number = 1;\n`,
      "app/tsconfig.json": config({ noEmit: true }, { references: [{ path: "../shared" }] }),
      "app/own.ts": `export const own: number = 1;\n`,
    },
  },
  {
    name: "under a solution",
    app: "app",
    files: {
      "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./app" }] }),
      "app/tsconfig.json": config({ composite: true, outDir: "dist" }),
    },
  },
  {
    // The layout `bun create vite` generates.
    name: "beside a solution",
    app: ".",
    isSolution: true,
    files: {
      "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./tsconfig.app.json" }] }),
      "tsconfig.app.json": config({ noEmit: true }),
    },
  },
  { name: "no tsconfig.json", app: ".", files: {} },
  {
    name: "--tsconfig-override",
    app: ".",
    tsconfig: "other.json",
    files: { "other.json": config({ noEmit: true }), "tsconfig.json": `{ "compilerOptions": { "strict": "no" } }` },
  },
];

// Declared in a module, so it doesn't clash with a lib file's `console`. The printed text doesn't appear verbatim in
// the source.
const run = `declare var console: { log(...args: unknown[]): void };\nconsole.log("it " + "ran");\n`;
const value = (isCorrect: boolean) => (isCorrect ? "1" : `"1"`);
const html = `declare module "*.html" {\n  const page: unknown;\n  export default page;\n}\n`;
const page = (src: string) => `<!doctype html><script type="module" src="${src}"></script>\n`;
const server = (pathsImport: string) =>
  `/// <reference path="./html.d.ts" />\n${pathsImport}import page from "./index.html";\n${run}export { page };\n`;

type Command = "bun --check" | "bun check" | "bun build --check" | "bun build --no-bundle --check" | "Bun.build";
const everyCommand: Command[] = [
  "bun --check",
  "bun check",
  "bun build --check",
  "bun build --no-bundle --check",
  "Bun.build",
];
// `bun check` has no `--loader`.
const withLoader = everyCommand.filter(command => command !== "bun check");

// `wrong`: the file with the type error. `pathsImport`: an import that only resolves with `paths`, and that's erased
// before the program runs. `isIncluded`: `include` matches the entry point, by its name or through `--loader`.
type Entry = {
  name: string;
  wrong: string;
  isIncluded: boolean;
  loader?: [extension: string, loader: string];
  target?: "bun";
  commands: Command[];
  main: (isCorrect: boolean, pathsImport: string) => string[];
  stdin?: (isCorrect: boolean, pathsImport: string) => string;
  files: (isCorrect: boolean, pathsImport: string) => Record<string, string>;
};
const entries: Entry[] = [
  {
    name: "a TypeScript file",
    wrong: "imported.ts",
    isIncluded: true,
    commands: everyCommand,
    main: () => ["main.ts"],
    files: (isCorrect, pathsImport) => ({
      "main.ts": `${pathsImport}import { n } from "./imported";\nexport const m: number = n;\n${run}`,
      "imported.ts": `export const n: number = ${value(isCorrect)};\n`,
    }),
  },
  {
    name: "a file without an extension",
    wrong: "cli",
    isIncluded: false,
    commands: ["bun --check"],
    main: () => ["cli"],
    files: (isCorrect, pathsImport) => ({
      "cli": `#!/usr/bin/env bun\n${pathsImport}export const n: number = ${value(isCorrect)};\n${run}`,
    }),
  },
  {
    name: "-e",
    wrong: "[eval]",
    isIncluded: false,
    commands: ["bun --check"],
    main: (isCorrect, pathsImport) => ["-e", `${pathsImport}export const n: number = ${value(isCorrect)};\n${run}`],
    files: () => ({}),
  },
  {
    name: "stdin",
    wrong: "[stdin]",
    isIncluded: false,
    commands: ["bun --check"],
    main: () => ["-"],
    stdin: (isCorrect, pathsImport) => `${pathsImport}export const n: number = ${value(isCorrect)};\n${run}`,
    files: () => ({}),
  },
  {
    name: "--loader for an unknown extension",
    wrong: "imported.script",
    isIncluded: true,
    loader: [".script", "ts"],
    commands: withLoader,
    main: () => ["main.script"],
    files: (isCorrect, pathsImport) => ({
      "main.script": `${pathsImport}import { n } from "./imported.script";\nexport const m: number = n;\n${run}`,
      "imported.script": `export const n: number = ${value(isCorrect)};\n`,
    }),
  },
  {
    name: "--loader that overrides a known extension",
    wrong: "imported.js",
    isIncluded: true,
    loader: [".js", "ts"],
    commands: withLoader,
    main: () => ["main.js"],
    files: (isCorrect, pathsImport) => ({
      "main.js": `${pathsImport}import { n } from "./imported.js";\nexport const m: number = n;\n${run}`,
      "imported.js": `export const n: number = ${value(isCorrect)};\n`,
    }),
  },
  // A file imported only for its types isn't in the bundle.
  ...[".script", ".js"].map((extension): Entry => ({
    name: `--loader ${extension}:ts, a file imported only for its types`,
    wrong: `types${extension}`,
    isIncluded: true,
    loader: [extension, "ts"],
    commands: withLoader,
    main: () => [`main${extension}`],
    files: (isCorrect, pathsImport) => ({
      [`main${extension}`]: `${pathsImport}import type { N } from "./types${extension}";\nexport const m: N = 1;\n${run}`,
      [`types${extension}`]: `export type N = number;\nexport const n: N = ${value(isCorrect)};\n`,
    }),
  })),
  {
    // `""` isn't a suffix for `include` to match: every name ends with it, and `notes.txt` would be in the program.
    // A file with no extension is TypeScript when it's the entry point or imported.
    name: "--loader for files without an extension",
    wrong: "imported",
    isIncluded: false,
    loader: ["", "ts"],
    // `Bun.build` drops the `""` key.
    commands: withLoader.filter(command => command !== "Bun.build"),
    main: () => ["cli"],
    files: (isCorrect, pathsImport) => ({
      "cli": `${pathsImport}import { n } from "./imported";\nexport const m: number = n;\n${run}`,
      "imported": `export const n: number = ${value(isCorrect)};\n`,
      "notes.txt": `not a script\n`,
    }),
  },
  {
    // Without `allowJs`.
    name: "a JavaScript file with its declaration file",
    wrong: "main.ts",
    isIncluded: true,
    commands: everyCommand,
    main: () => ["main.ts"],
    files: (isCorrect, pathsImport) => ({
      "main.ts": `${pathsImport}import { f } from "./legacy.js";\nexport const n: number = f();\n${run}`,
      "legacy.js": `export function f() {\n  return 1;\n}\n`,
      "legacy.d.ts": `export declare function f(): ${isCorrect ? "number" : "string"};\n`,
    }),
  },
  {
    name: "an HTML page with a TypeScript file",
    wrong: "client.ts",
    isIncluded: true,
    target: "bun",
    commands: everyCommand,
    main: () => ["server.ts"],
    files: (isCorrect, pathsImport) => ({
      "html.d.ts": html,
      "index.html": page("./client.ts"),
      "client.ts": `${pathsImport}export const n: number = ${value(isCorrect)};\n`,
      "server.ts": server(pathsImport),
    }),
  },
  {
    // Without `allowJs`.
    name: "an HTML page with a JavaScript file",
    wrong: "typed.ts",
    isIncluded: true,
    target: "bun",
    commands: everyCommand,
    main: () => ["server.ts"],
    files: (isCorrect, pathsImport) => ({
      "html.d.ts": html,
      "index.html": page("./client.js"),
      "client.js": `import "./typed";\n`,
      "typed.ts": `${pathsImport}export const n: number = ${value(isCorrect)};\n`,
      "server.ts": server(pathsImport),
    }),
  },
];

function argumentsOf(command: Command, kind: Kind, entry: Entry, main: string[]) {
  const tsconfig = kind.tsconfig ? ["--tsconfig-override", kind.tsconfig] : [];
  const loader = entry.loader ? ["--loader", entry.loader.join(":")] : [];
  const target = entry.target ? [`--target=${entry.target}`] : [];
  switch (command) {
    case "bun --check":
      return [...tsconfig, "--check", ...loader, ...main];
    case "bun check":
      return ["check", ...(kind.tsconfig ? ["--project", kind.tsconfig] : []), ...main];
    case "bun build --check":
      return ["build", ...tsconfig, "--check", ...loader, ...target, ...main, "--outdir", "out"];
    case "bun build --no-bundle --check":
      return ["build", ...tsconfig, "--no-bundle", "--check", ...loader, ...target, ...main];
    case "Bun.build": {
      const build = {
        entrypoints: main,
        outdir: "out",
        check: true,
        throw: false,
        target: entry.target,
        loader: entry.loader && Object.fromEntries([entry.loader]),
        tsconfig: kind.tsconfig,
      };
      return [
        "-e",
        `const { success, logs } = await Bun.build(${JSON.stringify(build)});
        for (const log of logs) console.error(log.position?.file, log.message);
        process.exit(success ? 0 : 1);`,
      ];
    }
  }
}

// Each takes a process. A debug build runs a sample of them.
const every = isDebug || isASAN ? 3 : 1;
const cases = kinds
  .flatMap(kind =>
    entries.flatMap(entry =>
      entry.commands.flatMap(command =>
        [true, false].map(isCorrect => {
          const name = `${kind.name}: ${entry.name}: ${command}, ${isCorrect ? "no error" : "an error"}`;
          return [name, kind, entry, command, isCorrect] as const;
        }),
      ),
    ),
  )
  .filter((_, index) => index % every === 0);

test.concurrent.each(cases)("%s", async (_, kind, entry, command, isCorrect) => {
  const hasPaths = Object.keys(kind.files).length > 0 && (entry.isIncluded || !kind.isSolution);
  const pathsImport = hasPaths ? `import type { Seen } from "@/seen";\nexport type Used = Seen;\n` : "";
  const inApp = Object.entries(entry.files(isCorrect, pathsImport)).map(([name, text]) => [join(kind.app, name), text]);
  using dir = tempDir("bun-check", {
    ...kind.files,
    ...Object.fromEntries(inApp),
    [join(kind.app, "seen.ts")]: `export type Seen = number;\n`,
  });
  await using proc = spawn({
    timeout: longLimit,
    cmd: [bunExe(), ...argumentsOf(command, kind, entry, entry.main(isCorrect, pathsImport))],
    cwd: join(String(dir), kind.app),
    env,
    stdin: entry.stdin ? new Blob([entry.stdin(isCorrect, pathsImport)]) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // `--no-bundle` prints the program to stdout.
  const printed = command === "bun build --no-bundle --check" ? stderr : stdout + stderr;
  expect({
    codes: [...new Set(printed.match(/\bTS\d+(?=:)/g))],
    mentionsFile: printed.includes(entry.wrong),
    ran: command === "bun --check" && stdout.includes("it ran"),
    exitCode,
    // Shows why if the exit code isn't the expected one.
    output: exitCode === (isCorrect ? 0 : 1) ? "" : `${proc.signalCode}\n${(stdout + stderr).slice(-4000)}`,
  }).toEqual({
    output: "",
    codes: isCorrect ? [] : ["TS2322"],
    mentionsFile: !isCorrect,
    ran: isCorrect && command === "bun --check",
    exitCode: isCorrect ? 0 : 1,
  });
});

// Only the beginning of a line longer than 1,000 bytes is stored with an error, because a one-line bundle can have
// thousands of errors.
test("Bun.build reports the position of an error far into a long line, without the line's text", async () => {
  const before = `export const s = "${Buffer.alloc(1100, "\u6f22").toString()}"; `;
  using dir = tempDir("bun-check", {
    "tsconfig.json": config({ noEmit: true }),
    "index.ts": `${before}export const n: number = "1";\n`,
    "build.ts": `
      const { logs } = await Bun.build({ check: true, throw: false, entrypoints: ["index.ts"] });
      console.log(JSON.stringify(logs.map(({ position }) => [position.line, position.column, position.lineText ?? ""])));
    `,
  });
  await using proc = spawn({ timeout: longLimit, cmd: [bunExe(), "build.ts"], cwd: String(dir), env, stdout: "pipe" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual([[1, before.length + "export const ".length + 1, ""]]);
  expect(exitCode).toBe(0);
});

test("one process can run several checks, sequentially and concurrently", async () => {
  using dir = tempDir("bun-check", {
    "tsconfig.json": config({ noEmit: true }),
    "right.ts": `export const n: number = 1;\n`,
    "wrong.ts": `export const n: number = "1";\n`,
    "build.ts": `
      const check = entry => Bun.build({ check: true, throw: false, entrypoints: [entry] }).then(it => it.logs.length);
      const found = [await check("wrong.ts"), await check("right.ts"), await check("wrong.ts")];
      found.push(...(await Promise.all(["wrong.ts", "right.ts", "wrong.ts"].map(check))));
      console.log(JSON.stringify(found));
    `,
  });
  await using proc = spawn({ timeout: longLimit, cmd: [bunExe(), "build.ts"], cwd: String(dir), env, stdout: "pipe" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual([1, 0, 1, 1, 0, 1]);
  expect(exitCode).toBe(0);
});

test("doesn't count a byte order mark as a column, wherever the text comes from", async () => {
  const text = `export const n: number = "1";\n`;
  using dir = tempDir("bun-check", {
    "tsconfig.json": config({ noEmit: true }),
    "index.ts": "\uFEFF" + text,
    "build.ts": `
      const text = ${JSON.stringify(text)};
      const path = require("node:path").join(import.meta.dir, "memory.ts");
      const inMemory = value => ({ entrypoints: [path], files: { [path]: value } });
      for (const options of [
        { entrypoints: ["index.ts"] },
        inMemory("\\uFEFF" + text),
        inMemory(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)])),
      ]) {
        const { logs } = await Bun.build({ check: true, throw: false, ...options });
        const places = logs.map(({ position, message }) =>
          position ? [position.line, position.column, position.lineText] : message,
        );
        console.log(JSON.stringify(places));
      }
    `,
  });
  const run = async (cmd: string[], stdin?: string) => {
    await using proc = spawn({
      timeout: longLimit,
      cmd: [bunExe(), ...cmd],
      cwd: String(dir),
      env,
      stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return stdout + stderr;
  };
  const column = (printed: string) => /[(:]1[,:](\d+)/.exec(printed)?.[1];
  const printed = await Promise.all([
    run(["check"]),
    run(["--check", "index.ts"]),
    run(["--check", "-"], "\uFEFF" + text),
    run(["build", "--check", "index.ts", "--outdir", "out"]),
  ]);
  expect(printed.map(column)).toEqual(["14", "14", "14", "14"]);
  expect(printed.filter(it => it.includes("\uFEFF"))).toEqual([]);
  const line = JSON.stringify([[1, 14, text.trimEnd()]]);
  expect((await run(["build.ts"])).trim().split("\n")).toEqual([line, line, line]);
});

test("Bun.build checks with the build's conditions and loaders, not the process's", async () => {
  const exports = (conditions: object) =>
    JSON.stringify({ name: "it", version: "1.0.0", exports: { ".": conditions } });
  using dir = tempDir("bun-check", {
    "tsconfig.json": config({ noEmit: true }, { include: ["none.ts"] }),
    "none.ts": "",
    "node_modules/both/package.json": exports({ mine: "./mine.ts", default: "./default.ts" }),
    "node_modules/both/mine.ts": `export const n: number = "1";\n`,
    "node_modules/both/default.ts": `export const n: number = 1;\n`,
    "node_modules/one/package.json": exports({ mine: "./mine.ts" }),
    "node_modules/one/mine.ts": `export const n: number = 1;\n`,
    "both.ts": `export { n } from "both";\n`,
    "one.ts": `export { n } from "one";\n`,
    "main.script": `export { n } from "./imported.script";\n`,
    "imported.script": `export const n: number = "1";\n`,
    "build.ts": `
      const results = [];
      for (const options of [
        { entrypoints: ["both.ts"] },
        { entrypoints: ["both.ts"], conditions: ["mine"] },
        { entrypoints: ["one.ts"], conditions: ["mine"] },
        { entrypoints: ["main.script"], loader: { ".script": "ts" } },
      ]) {
        const { success, logs } = await Bun.build({ outdir: "out", throw: false, check: true, ...options });
        results.push([success, logs.map(log => log.position.file.replaceAll("\\\\", "/").split("/").pop() + " " + log.message.slice(0, 6))]);
      }
      console.log(JSON.stringify(results));
    `,
  });
  const expected = [
    [true, []],
    [false, ["mine.ts TS2322"]],
    [true, []],
    [false, ["imported.script TS2322"]],
  ];
  for (const flags of [[], ["--conditions=mine"]]) {
    await using proc = spawn({
      timeout: longLimit,
      cmd: [bunExe(), ...flags, "build.ts"],
      cwd: String(dir),
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect([flags, stderr, JSON.parse(stdout), exitCode]).toEqual([flags, "", expected, 0]);
  }
});

// The check runs on the thread pool the bundler parses on, and reads files on the pool the bundler reads on. With one
// more file or build than there are threads, a task that blocked a thread while waiting for work only that pool can do
// would deadlock.
test("doesn't deadlock with more files in a bundle, or more concurrent builds, than there are threads", async () => {
  const count = availableParallelism() + 1;
  const buildCount = isDebug || isASAN ? 4 : count;
  const names = Array.from({ length: count }, (_, i) => `f${i}`);
  using dir = tempDir("bun-check", {
    "tsconfig.json": config({ noEmit: true }),
    ...Object.fromEntries(names.map((name, i) => [`${name}.ts`, `export const ${name}: number = ${i};\n`])),
    "index.ts": names.map(name => `import { ${name} } from "./${name}";\n`).join("") + `export default [${names}];\n`,
    "wrong.ts": `import all from "./index";\nexport const wrong: string = all[0];\n`,
    "build.ts": `
      const builds = Array.from({ length: ${buildCount} }, (_, i) =>
        Bun.build({ entrypoints: [i === 0 ? "wrong.ts" : "index.ts"], outdir: "out" + i, throw: false, check: true }));
      console.log(JSON.stringify((await Promise.all(builds)).map(it => it.success)));
    `,
  });
  const run = async (cmd: string[]) => {
    await using proc = spawn({
      cmd: [bunExe(), ...cmd],
      cwd: String(dir),
      env,
      stdout: "pipe",
      stderr: "pipe",
      // Shorter than the test's timeout, so a hung process doesn't outlive it.
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // Doesn't match a "TS6" in the directory's random name.
    return { codes: (stdout + stderr).match(/\bTS\d{4,5}(?=:)/g) ?? [], stdout, exitCode };
  };
  const [right, wrong, builds] = await Promise.all([
    run(["build", "--check", "index.ts", "--outdir", "out"]),
    run(["build", "--check", "wrong.ts", "--outdir", "out-wrong"]),
    run(["build.ts"]),
  ]);
  expect([right.codes, right.exitCode]).toEqual([[], 0]);
  expect([wrong.codes, wrong.exitCode]).toEqual([["TS2322"], 1]);
  const succeeded: boolean[] = JSON.parse(builds.stdout);
  expect([succeeded.length, succeeded.indexOf(false), succeeded.lastIndexOf(false), builds.exitCode]).toEqual([
    buildCount,
    0,
    0,
    0,
  ]);
}, 60_000);

// On a host with 8 or fewer processors a thread per processor is within the bound too.
test.skipIf(process.platform !== "linux" || availableParallelism() <= 8)(
  "a check of a few small files doesn't start a thread per processor",
  async () => {
    const names = Array.from({ length: 7 }, (_, i) => `f${i}`);
    using dir = tempDir("bun-check", {
      "tsconfig.json": config({ noEmit: true, skipLibCheck: true }),
      ...Object.fromEntries(names.map((name, i) => [`${name}.ts`, `export const ${name}: number = ${i};\n`])),
      "index.ts": names.map(name => `import { ${name} } from "./${name}";\n`).join("") + `export default [${names}];\n`,
      "build.mjs": `
      import { readdirSync, readFileSync } from "node:fs";
      const { success } = await Bun.build({ entrypoints: ["index.ts"], check: true });
      const nameOf = id => { try { return readFileSync("/proc/self/task/" + id + "/comm", "utf8"); } catch { return "ended"; } };
      const threads = readdirSync("/proc/self/task").map(nameOf);
      console.log(JSON.stringify({ success, threads: threads.filter(name => name.startsWith("Bun Check")).length }));
    `,
    });
    await using proc = spawn({ cmd: [bunExe(), "build.mjs"], cwd: String(dir), env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect([stderr, exitCode]).toEqual(["", 0]);
    const { success, threads } = JSON.parse(stdout);
    expect(success).toBe(true);
    expect(threads).toBeGreaterThan(0);
    expect(threads).toBeLessThanOrEqual(8);
  },
);

// A build with AOT compilation makes a pool with bigger stacks, which checks then run on too. Such a build of a small program
// lets it have 4 threads.
test.skipIf(process.platform !== "linux" || availableParallelism() <= 8)(
  "a check gets its threads when the process has compiled before",
  async () => {
    const names = Array.from({ length: 8 }, (_, i) => `f${i}`);
    using dir = tempDir("bun-check", {
      "tsconfig.json": config({ noEmit: true, skipLibCheck: true }),
      "program.ts": `export const numbers: number[] = [1, 2, 3].map(it => it * 2);\n`,
      ...Object.fromEntries(
        names.map((name, i) => [
          `${name}.ts`,
          `type Letters = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j";\ntype Words = \`\${Letters}\${Letters}\${Letters}\${Letters}\`;\n` +
            `type Lengths = { [Word in Words]: Word extends \`\${infer First}a\${infer Rest}\` ? [First, Rest, ${i}] : Word };\n` +
            `declare const lengths: Lengths;\nexport const ${name}: "bbbb" = lengths.bbbb;\n`,
        ]),
      ),
      "index.ts": names.map(name => `import { ${name} } from "./${name}";\n`).join("") + `export default [${names}];\n`,
      "build.mjs": `
      import { readdirSync, readFileSync } from "node:fs";
      const nameOf = id => { try { return readFileSync("/proc/self/task/" + id + "/comm", "utf8"); } catch { return "ended"; } };
      const compile = () => Bun.build({ entrypoints: ["program.ts"], compile: { outfile: "./program", aot: true } });
      const check = () => Bun.build({ entrypoints: ["index.ts"], check: true });
      const steps = process.argv[2] === "check first" ? [check, compile, check] : [compile, check];
      for (const step of steps) if (!(await step()).success) throw new Error("not built");
      console.log(readdirSync("/proc/self/task").map(nameOf).filter(name => name.startsWith("Bun Compile")).length);
    `,
    });
    for (const order of ["compile first", "check first"]) {
      await using proc = spawn({
        timeout: longLimit,
        cmd: [bunExe(), "build.mjs", order],
        cwd: String(dir),
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect([order, stderr, exitCode]).toEqual([order, "", 0]);
      expect(Number(stdout)).toBeGreaterThan(4);
    }
  },
);

test("builds that check the same projects at the same time report the same errors as alone", async () => {
  const projects = Array.from({ length: 4 }, (_, i) => `p${i}`);
  const names = Array.from({ length: 12 }, (_, i) => `f${i}`);
  const files: Record<string, string> = {
    "tsconfig.json": config(
      { noEmit: true },
      { files: ["index.ts"], references: projects.map(path => ({ path: `./${path}` })) },
    ),
    "index.ts": projects.map(project => `export * as ${project} from "./${project}/f0";\n`).join(""),
    "build.mjs": `
      const entries = ${JSON.stringify(projects.flatMap(project => names.map(name => `./${project}/${name}.ts`)))};
      const build = entrypoints => Bun.build({ entrypoints, throw: false, check: true });
      const show = ({ success, logs }) =>
        [success, logs.map(({ position, message }) => [position.file.replaceAll("\\\\", "/").split("/").slice(-2).join("/"), position.line, position.column, message].join(" ")).sort()];
      const alone = show(await build(entries));
      const together = await Promise.all([build(entries), build(entries), build(["./index.ts"]), build(entries.slice(0, 1))]);
      console.log(JSON.stringify({ alone, together: together.map(show) }));
    `,
  };
  for (const project of projects) {
    files[`${project}/tsconfig.json`] = config({ composite: true, outDir: "out" }, { include: ["*.ts"] });
    for (const name of names) {
      files[`${project}/${name}.ts`] =
        `type Letters = "a" | "b" | "c" | "d";\ntype Words = \`\${Letters}\${Letters}\${Letters}\`;\n` +
        `export type Lengths = { [Word in Words]: Word extends \`\${infer First}a\${infer Rest}\` ? [First, Rest] : Word };\n` +
        `export const wrong: string = 1;\n`;
    }
  }
  using dir = tempDir("bun-check", files);
  await using proc = spawn({ cmd: [bunExe(), "build.mjs"], cwd: String(dir), env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect([stderr, exitCode]).toEqual(["", 0]);
  const { alone, together } = JSON.parse(stdout);
  const errorIn = (project: string, name: string) =>
    `${project}/${name}.ts 4 14 TS2322: Type 'number' is not assignable to type 'string'.`;
  const all = projects.flatMap(project => names.map(name => errorIn(project, name))).sort();
  expect(alone).toEqual([false, all]);
  expect(together).toEqual([
    [false, all],
    [false, all],
    [true, []],
    [false, [errorIn("p0", "f0")]],
  ]);
});
