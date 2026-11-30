import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkdirSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

const tsconfig = JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ["*.ts"] });

async function check(files: Record<string, string>, ...named: string[]) {
  using dir = tempDir("check-named-files", { "tsconfig.json": tsconfig, ...files });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...named],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
  return { errors: (stdout + stderr).match(/error TS\d+/g) ?? [], exitCode: await proc.exited };
}

const usesGlobal = "console.log(declaredElsewhere + 1);\n";

test.each([
  ["a script", { "script.ts": "var declaredElsewhere: number;\n" }],
  [
    "a script with an export in a namespace",
    { "script.ts": "namespace Kept {\n  export const one = 1;\n}\nvar declaredElsewhere: number;\n" },
  ],
  ["declare global", { "rest.ts": "export {};\ndeclare global { var declaredElsewhere: number; }\n" }],
  [
    "a file outside include that an unreached file imports",
    {
      "nobody.ts": `export function load() { return import("./outside/adds"); }\n`,
      "outside/adds.ts": "export {};\ndeclare global { var declaredElsewhere: number; }\n",
    },
  ],
  [
    "a file outside include behind an unreached file of the project",
    {
      "first.ts": `export * from "./second";\n`,
      "second.ts": `import "./outside/adds";\n`,
      "outside/adds.ts": "export {};\ndeclare global { var declaredElsewhere: number; }\n",
    },
  ],
  [
    "a reference",
    {
      "refers.ts": `/// <reference path="./outside/adds.d.ts" />\nexport {};\n`,
      "outside/adds.d.ts": "declare var declaredElsewhere: number;\n",
    },
  ],
])("a named file sees a global declared by %s", async (_, files) => {
  expect(await check({ "main.ts": usesGlobal, ...files }, "main.ts")).toEqual({ errors: [], exitCode: 0 });
});

test("a named file does not see a global of a module nothing reaches, or its errors", async () => {
  const unreached = "export const wrong: string = 1;\n";
  expect(await check({ "main.ts": "export const fine = 1;\n", "unreached.ts": unreached }, "main.ts")).toEqual({
    errors: [],
    exitCode: 0,
  });
});

test("a named file finds the file that it adds to, which nothing imports", async () => {
  const files = {
    "observable.ts": "export declare class Observable<T> {\n  held: T;\n}\n",
    "adds.ts": `declare module "./observable" {\n  interface Observable<T> {\n    map(): T;\n  }\n}\nexport {};\n`,
  };
  expect(await check(files, "adds.ts")).toEqual({ errors: [], exitCode: 0 });
});

test("a file that a named file imports is checked as before", async () => {
  const result = await check(
    { "main.ts": `import { a } from "./used";\nexport const b: string = a;\n`, "used.ts": "export const a = 1;\n" },
    "main.ts",
  );
  expect(result.errors).toEqual(["error TS2322"]);
});

const script = "var declaredElsewhere: number;\n";
const javascript = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, types: [], allowJs: true, checkJs: true },
  include: ["*.ts", "*.js"],
});

test.concurrent.each([
  // What only looks like the `import` or the `export` of a module.
  ["a name that holds import", { "script.ts": `${script}var important = 1;\n` }],
  ["a name that holds export", { "script.ts": `${script}var exported = 1;\n` }],
  ["a string", { "script.ts": `${script}var text = "export";\n` }],
  ["a regular expression", { "script.ts": `${script}var quoted = /['"\`]import/;\nvar other = /export/;\n` }],
  ["a comment", { "script.ts": `${script}// import\n` }],
  ["lines in a comment", { "script.ts": `${script}/*\nimport x from "./main"\nexport {}\n*/\n` }],
  ["lines in a template", { "script.ts": `${script}var t = \`\nimport x from "./main"\nexport const c = 1;\n\`;\n` }],
  ["a dynamic import", { "script.ts": `${script}import("./module");\n`, "module.ts": "export {};\n" }],
  [
    "a dynamic import in a variable",
    { "script.ts": `${script}var m = import("./module");\n`, "module.ts": "export {};\n" },
  ],
  ["a method called import", { "script.ts": `${script}var io = {\n  import() {},\n};\n` }],
  ["a property called export", { "script.ts": `${script}var io = {\n  export: 1,\n};\n` }],
  ["a property called exports", { "script.ts": `${script}var mod = { exports: 1 };\n` }],
  ["methods of a class", { "script.ts": `${script}class S {\n  import() {}\n  export() {}\n}\n` }],
  ["a member of an interface", { "script.ts": `${script}interface O {\n  export?: boolean;\n}\n` }],
  [
    "an alias in a namespace",
    { "script.ts": `${script}namespace L { export const a = 1 }\nnamespace N {\n  import a = L.a;\n}\n` },
  ],
  ["an alias", { "script.ts": `import a = L.a;\nnamespace L { export const a = 1 }\n${script}` }],
  ["an alias with a quote", { "script.ts": `import /* " */ a = L.a;\nnamespace L { export const a = 1 }\n${script}` }],
  ["a directive", { "script.ts": `"use strict";\n${script}var important = 1;\n` }],
  [
    "a name that holds require",
    { "tsconfig.json": javascript, "script.js": "var declaredElsewhere = 1, required = 1;\n" },
  ],
  [
    "a string that holds require(",
    { "tsconfig.json": javascript, "script.js": `var declaredElsewhere = 1;\nvar hint = "call require(name)";\n` },
  ],
  [
    "a comment that holds module.exports",
    { "tsconfig.json": javascript, "script.js": "// module.exports = 1\nvar declaredElsewhere = 1;\n" },
  ],
  // What is written with a comment in between.
  ["declare global", { "rest.ts": "export {};\ndeclare /* a */ global { var declaredElsewhere: number; }\n" }],
  [
    "a file outside include, imported with a comment",
    {
      "nobody.ts": `export const load = () => import(/* webpackChunkName: "a" */ "./outside/adds");\n`,
      "outside/adds.ts": "export {};\ndeclare global { var declaredElsewhere: number; }\n",
    },
  ],
  [
    "a file outside include, imported with a template",
    {
      "nobody.ts": "export const load = () => import(`./outside/adds`);\n",
      "outside/adds.ts": "export {};\ndeclare global { var declaredElsewhere: number; }\n",
    },
  ],
])("a named file sees a global of a file with %s", async (_, files) => {
  const project = { "main.ts": usesGlobal, ...files };
  const clean = { errors: [], exitCode: 0 };
  expect(await Promise.all([check(project), check(project, "main.ts")])).toEqual([clean, clean]);
});

test.concurrent.each([
  ["export {} at the start", "export {};\nvar declaredElsewhere: number;\n"],
  ["export {} at the end", "var declaredElsewhere: number;\nexport {};\n"],
  ["an import", `import "./other";\nvar declaredElsewhere: number;\n`],
  [
    "an import behind comments and a directive",
    `#!/usr/bin/env bun\n/* a */ // b\n"use strict";\nimport "./other";\n${script}`,
  ],
  ["import = require", `import other = require("./other");\n${script}`, { module: "commonjs" }],
  ["import type", `import type { Other } from "./other";\n${script}`],
  ["a require at the start", `const other = require("./other");\n${script}`, { module: "commonjs" }, "js"],
  ["module.exports", `module.exports = 1;\n${script}`, { module: "commonjs" }, "js"],
  ["exports.a", `exports.a = 1;\n${script}`, { module: "commonjs" }, "js"],
  ["a require at the end", `${script}function f() { return require("./other"); }\n`, { module: "commonjs" }, "js"],
])("a named file doesn't see the variable of a module with %s", async (_, text, options = {}, extension = "ts") => {
  const project = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, types: [], allowJs: extension === "js", ...options },
    }),
    "main.ts": usesGlobal,
    [`module.${extension}`]: text.replace(extension === "js" ? ": number" : "", ""),
    "other.ts": "export type Other = 1;\n",
  };
  const result = { errors: ["error TS2304"], exitCode: 1 };
  expect(await Promise.all([check(project), check(project, "main.ts")])).toEqual([result, result]);
});

test.concurrent("a named file sees what a script adds to a type, to a namespace, and to its own variable", async () => {
  const files = {
    "a-script.ts": [
      "interface Array<T> { last(): T }",
      "declare namespace Shapes { interface Box { width: number } }",
      "var twice: number;",
      "var important = 1;\n",
    ].join("\n"),
    "main.ts": `[1].last().toFixed();\nvar box: Shapes.Box = { width: 1 };\nvar twice: string;\n`,
  };
  expect(await check(files, "main.ts")).toEqual({ errors: ["error TS2403"], exitCode: 1 });
});

describe.concurrent("--no-follow-imports", () => {
  const wrong = (name: string) => `export const ${name}: string = 1;\n`;
  const project = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ["src"] }),
    "src/a.ts": `import { b } from "./b";\nexport const a: string = b;\n`,
    "src/b.ts": `import "../lib/used";\nexport const b = 1;\n${wrong("bad")}`,
    "src/c.ts": wrong("c"),
    "src/script.ts": `var important: number;\n${wrong("local").replace("export ", "")}`,
    "lib/used.ts": wrong("used"),
    "lib/unused.ts": wrong("unused"),
  };

  async function run(args: string[], more: Record<string, string> = {}) {
    using dir = tempDir("check-no-follow-imports", { ...project, ...more });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "check", "--no-pretty", "--no-follow-imports", ...args],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const clean = (text: string) =>
      text
        .replaceAll(String(dir).replaceAll("\\", "/"), "<dir>")
        .replace(/ \[[\d.]+m?s\]/g, "")
        .trim();
    return { stdout: clean(stdout), stderr: clean(stderr), exitCode };
  }
  const TS2322 = "error TS2322: Type 'number' is not assignable to type 'string'.";

  test("reports the named files alone", async () => {
    const one = await run(["src/a.ts"]);
    expect(one).toEqual({
      stdout: `src/a.ts(2,14): ${TS2322}`,
      stderr: "Found 1 error in 1 file, checked 1 file",
      exitCode: 1,
    });
    const { stdout } = await run(["src/c.ts", "lib/used.ts"]);
    expect(stdout.split("\n")).toEqual([`lib/used.ts(1,14): ${TS2322}`, `src/c.ts(1,14): ${TS2322}`]);
  });

  test("a named file without an error passes, and sees the globals of the others", async () => {
    const { stdout, exitCode } = await run(["src/fine.ts"], {
      "src/fine.ts": `import { b } from "./b";\nexport const n: number = b + important;\n`,
    });
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
  });

  test("takes its files from an @file", async () => {
    const { stdout, exitCode } = await run(["@files.txt"], { "files.txt": "src/a.ts\nsrc/c.ts\n" });
    expect(stdout.split("\n")).toEqual([`src/a.ts(2,14): ${TS2322}`, `src/c.ts(1,14): ${TS2322}`]);
    expect(exitCode).toBe(1);
  });

  test.each([
    ["no file", []],
    ["an empty @file", ["@files.txt"]],
    ["a project alone", ["-p", "tsconfig.json"]],
  ])("needs files: %s", async (_, args) => {
    const { stdout, stderr, exitCode } = await run(args, { "files.txt": "" });
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: "error: --no-follow-imports needs the files to check\nnote: run 'bun check --help' for more information",
      exitCode: 1,
    });
  });

  test.each([["--build"], ["--aot"]])("doesn't work with %s", async flag => {
    const { stderr, exitCode } = await run([flag, "src/a.ts"]);
    expect(stderr).toContain(`error: --no-follow-imports does not work with ${flag}`);
    expect(exitCode).toBe(1);
  });

  test("a file that the project doesn't have is an error", async () => {
    const { stdout, exitCode } = await run(["lib/unused.ts", "lib/other.ts", "src/c.ts"], { "lib/other.ts": "" });
    expect(stdout.split("\n").map(line => line.replaceAll("/private<dir>", "<dir>"))).toEqual([
      ...["other", "unused"].map(
        name =>
          `error: '<dir>/lib/${name}.ts' is not in the project '<dir>/tsconfig.json'. --no-follow-imports adds no file to it`,
      ),
      `src/c.ts(1,14): ${TS2322}`,
    ]);
    expect(exitCode).toBe(1);
  });

  test("a directory is an error", async () => {
    const { stdout, exitCode } = await run(["src", "src/a.ts"]);
    const [first, ...rest] = stdout.split("\n");
    expect(first).toEndWith("/src' is a directory. --no-follow-imports takes files");
    expect(rest).toEqual([`src/a.ts(2,14): ${TS2322}`]);
    expect(exitCode).toBe(1);
  });

  test("errors about the program are reported wherever they are", async () => {
    const { stdout } = await run(["src/a.ts"], {
      "src/refers.ts": `/// <reference path="./gone.d.ts" />\n${wrong("own")}`,
    });
    expect(stdout.split("\n")).toEqual([
      `src/a.ts(2,14): ${TS2322}`,
      "src/refers.ts(1,22): error TS6053: File './gone.d.ts' not found.",
    ]);
  });

  test("a file that no project of a solution has is an error", async () => {
    const { stdout, exitCode } = await run(["lib/unused.ts", "src/c.ts"], {
      "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./tsconfig.src.json" }] }),
      "tsconfig.src.json": JSON.stringify({
        compilerOptions: { strict: true, composite: true, types: [], noEmit: true },
        include: ["src/c.ts"],
      }),
    });
    const [first, ...rest] = stdout.split("\n");
    expect(first).toMatch(/^error: '.*\/lib\/unused.ts' is not in the project '.*\/tsconfig.json'/);
    expect(rest).toEqual([`src/c.ts(1,14): ${TS2322}`]);
    expect(exitCode).toBe(1);
  });

  test("without a tsconfig.json the named files are the project", async () => {
    using dir = tempDir("check-no-follow-imports-alone", {
      "a.ts": `import "./b";\n${wrong("a")}`,
      "b.ts": wrong("b"),
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "check", "--no-pretty", "--no-follow-imports", "a.ts"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: `a.ts(2,14): ${TS2322}`, exitCode: 1 });
  });
});

// `\` is a separator on Windows.
test.concurrent.skipIf(isWindows)("a named file with a backslash in its name is the file of that name", async () => {
  const files = { "a\\b.ts": "export const x: number = 's';\n", "fine.ts": "export {};\n" };
  const wrong = { errors: ["error TS2322"], exitCode: 1 };
  expect(
    await Promise.all([
      check(files),
      check(files, "a\\b.ts"),
      check(files, "--no-follow-imports", "a\\b.ts"),
      check({ ...files, "a/b.ts": "export {};\n" }, "a\\b.ts"),
      // As for `tsc`, if there is no such file.
      check(files, ".\\fine.ts"),
    ]),
  ).toEqual([wrong, wrong, wrong, wrong, { errors: [], exitCode: 0 }]);
  const excluded = { ...files, "tsconfig.json": JSON.stringify({ files: ["fine.ts"] }) };
  expect(await check(excluded, "--no-follow-imports", "a\\b.ts")).toEqual({ errors: [], exitCode: 1 });
});

describe.concurrent("--no-follow-imports with references", () => {
  const project = (references: string[], options = {}, more = {}) =>
    JSON.stringify({
      compilerOptions: {
        strict: true,
        composite: true,
        skipLibCheck: true,
        types: [],
        lib: ["es2022"],
        module: "preserve",
        outDir: "out",
        rootDir: "src",
        ...options,
      },
      include: ["src"],
      references: references.map(it => ({ path: `../${it}` })),
      ...more,
    });
  const shows = (from: string) => `import { value } from "${from}";\nexport const shown: never = value;\n`;
  const isShown = (type: string) =>
    `app/src/a.ts(2,14): error TS2322: Type '${type}' is not assignable to type 'never'.`;
  const unused = "export const unused: string = 1;\n";

  async function run(files: Record<string, string>, named = ["app/src/a.ts"], links: Record<string, string> = {}) {
    using dir = tempDir("check-no-follow-imports-references", {
      "app/tsconfig.json": project(["lib"]),
      // No declaration file can be emitted for this, so only a build reports the import.
      "lib/src/probe.ts": "export const probe = class { private hidden = 1 };\n",
      "app/src/probe.ts": `export * from "../../lib/src/probe";\n`,
      ...files,
    });
    for (const [link, target] of Object.entries(links)) {
      mkdirSync(dirname(join(String(dir), link)), { recursive: true });
      symlinkSync(join(String(dir), target), join(String(dir), link), "junction");
    }
    const spawn = async (...args: string[]) => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "check", "--no-pretty", ...args],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const lines = (stdout + stderr).replaceAll("\\", "/").split(/\r?\n/);
      return {
        errors: lines.filter(it => it.includes("error TS") && !it.startsWith("app/src/probe.ts")),
        builds: lines.some(it => it.startsWith("app/src/probe.ts(1,15): error TS6305: ")),
        exitCode,
      };
    };
    const [some, whole] = await Promise.all([
      spawn("--no-follow-imports", "app/src/probe.ts", ...named),
      spawn("-p", "app"),
    ]);
    return {
      errors: some.errors,
      builds: some.builds,
      whole: whole.errors,
      exitCodes: [some.exitCode, whole.exitCode],
    };
  }

  const usesGlobal = { "lib/src/used.ts": "export const value = fromGlobal;\n" };
  const installed = (directory: string, text: string) => ({
    [`${directory}/index.d.ts`]: text,
    [`${directory}/package.json`]: JSON.stringify({ types: "index.d.ts" }),
  });
  const linked = (name: string, types: string) => JSON.stringify({ name, types });
  const isNotFound = (code: number) =>
    expect.stringMatching(new RegExp(`^app/src/a\\.ts\\(1,\\d+\\): error TS${code}: `));
  const defaults = {
    "app/src/a.ts": shows("../../lib/src/used"),
    "lib/tsconfig.json": project([]),
    "lib/src/unused.ts": unused,
  };

  test.each<[string, Record<string, string>, unknown[], Record<string, string>?]>([
    ["an imported file", { "lib/src/used.ts": "export const value = 1;\n" }, [isShown("1")]],
    [
      "a project in between",
      {
        "lib/tsconfig.json": project(["base"]),
        "lib/src/used.ts": `import { base } from "../../base/src/one";\nexport const value = base;\n`,
        "base/tsconfig.json": project([]),
        "base/src/one.ts": "export const base = 2;\n",
      },
      [isShown("2")],
    ],
    [
      "a linked package",
      {
        "app/src/a.ts": shows("lib"),
        "lib/package.json": linked("lib", "./out/used.d.ts"),
        "lib/src/used.ts": "export const value = 3;\n",
      },
      [isShown("3")],
      { "app/node_modules/lib": "lib" },
    ],
    [
      "a linked package of a linked package",
      {
        "app/src/a.ts": shows("lib"),
        "lib/tsconfig.json": project(["base"]),
        "lib/package.json": linked("lib", "./out/used.d.ts"),
        "lib/src/used.ts": `import { base } from "base";\nexport const value = base;\n`,
        "base/tsconfig.json": project([]),
        "base/package.json": linked("base", "./out/one.d.ts"),
        "base/src/one.ts": "export const base = 4;\n",
      },
      [isShown("4")],
      { "app/node_modules/lib": "lib", "lib/node_modules/base": "base" },
    ],
    [
      "a linked package without outDir",
      {
        "app/src/a.ts": shows("lib"),
        "lib/tsconfig.json": project([], { outDir: undefined }),
        "lib/package.json": linked("lib", "./src/types.d.ts"),
        "lib/src/types.ts": `export { value } from "dep";\n`,
        "lib/node_modules/dep/package.json": linked("dep", "./index.d.ts"),
        "lib/node_modules/dep/index.d.ts": "export declare const value = 5;\n",
        "lib/node_modules/dep/index.ts": "export const value = 0;\n",
      },
      [isShown("5")],
      { "app/node_modules/lib": "lib" },
    ],
    [
      "an outdated declaration file on disk",
      {
        "app/src/a.ts": shows("../../lib/out/used"),
        "lib/src/used.ts": "export const value = 6;\n",
        "lib/out/used.d.ts": "export declare const value = 0;\n",
      },
      [isShown("6")],
    ],
    [
      "paths of the reference",
      {
        "lib/tsconfig.json": project([], { paths: { "~/*": ["./src/*"] } }),
        "lib/src/used.ts": `export { value } from "~/inner";\n`,
        "lib/src/inner.ts": "export const value = 7;\n",
      },
      [isShown("7")],
    ],
    [
      "the output of a project that the reader does not reference",
      {
        "app/tsconfig.json": project(["base", "lib"]),
        "lib/src/used.ts": `import { base } from "../../base/out/one";\nexport const value = base;\n`,
        "base/tsconfig.json": project([]),
        "base/src/one.ts": "export const base = 8;\n",
      },
      [isShown("8")],
    ],
    [
      "projects that reference each other",
      {
        "lib/tsconfig.json": project([], {}, { references: [{ path: "../base", circular: true }] }),
        "lib/src/used.ts": "export const value = 9;\n",
        "base/tsconfig.json": project(["lib"]),
        "base/src/unused.ts": unused,
      },
      [isShown("9")],
    ],
    [
      "a global of a declaration file",
      { ...usesGlobal, "lib/src/env.d.ts": "declare const fromGlobal: 10;\n" },
      [isShown("10")],
    ],
    [
      "a global of a script, and what that imports",
      {
        ...usesGlobal,
        "lib/src/global.ts": `declare const fromGlobal: import("./far").Far;\n`,
        "lib/src/far.ts": "export interface Far { far: 1 }\n",
      },
      [isShown("Far")],
    ],
    [
      "a global of a module that nothing imports",
      { ...usesGlobal, "lib/src/adds.ts": "export {};\ndeclare global { const fromGlobal: 11 }\n" },
      [isShown("11")],
    ],
    [
      "a global of a package that another file imports",
      {
        ...usesGlobal,
        "lib/src/other.ts": `import "dep";\n`,
        "lib/node_modules/dep/package.json": linked("dep", "./index.d.ts"),
        "lib/node_modules/dep/index.d.ts": "export {};\ndeclare global { const fromGlobal: 12 }\n",
      },
      [isShown("12")],
    ],
    [
      "an ambient module",
      {
        "lib/src/used.ts": `import a from "virtual";\nimport b from "./x.svg";\nexport const value = [a, b] as const;\n`,
        "lib/src/env.d.ts": `
          declare module "virtual" { const a: 13; export default a; }
          declare module "*.svg" { const b: 14; export default b; }
        `,
      },
      [isShown("readonly [13, 14]")],
    ],
    [
      "a global that an imported file adds",
      {
        "app/src/a.ts": `import "../../lib/src/adds";\nexport const shown: never = added;\n`,
        "lib/src/adds.ts": "export {};\ndeclare global { var added: 15 }\n",
      },
      [isShown("15")],
    ],
    [
      "a global that only the reference has",
      { "app/src/a.ts": "export const own = fromGlobal;\n", "lib/src/env.d.ts": "declare const fromGlobal: 1;\n" },
      [isNotFound(2304)],
    ],
    [
      "a global type that only the reference has",
      { "app/src/a.ts": "export type Own = Theirs;\n", "lib/src/env.d.ts": "interface Theirs {}\n" },
      [isNotFound(2304)],
    ],
    [
      "ambient modules that only the reference has",
      {
        "app/src/a.ts": `export * as a from "virtual"; export * as b from "./x.svg";\n`,
        "lib/src/env.d.ts": `declare module "virtual" {}\ndeclare module "*.svg" {}\n`,
      },
      [isNotFound(2307), isNotFound(2307)],
    ],
    [
      "fewer libraries",
      { "lib/tsconfig.json": project([], { lib: ["es2020"] }), "lib/src/used.ts": "export const value = 16;\n" },
      [isShown("16")],
    ],
    [
      "the same types",
      {
        ...usesGlobal,
        ...installed("node_modules/@types/env", "declare const fromGlobal: 17;\n"),
        "app/tsconfig.json": project(["lib"], { types: ["env"] }),
        "lib/tsconfig.json": project([], { types: ["env"] }),
      },
      [isShown("17")],
    ],
    [
      "a global whose name is like one that only the reference has",
      { "app/src/a.ts": "export const own = fromGlobl;\n", "lib/src/env.d.ts": "declare const fromGlobal: 1;\n" },
      [isNotFound(2304)],
    ],
    [
      "an ambient module with the name of a package that a package imports",
      {
        "app/src/a.ts": shows("dep"),
        "lib/src/env.d.ts": `declare module "inner" { export const value: 0; }\n`,
        ...installed("node_modules/dep", `export { value } from "inner";\n`),
        ...installed("node_modules/inner", "export declare const value: 18;\n"),
      },
      [isShown("18")],
    ],
    [
      "a member of a built-in interface",
      {
        "lib/src/used.ts": "export const value = Symbol.added;\n",
        "lib/src/env.d.ts": "interface SymbolConstructor { added: 19 }\n",
      },
      [isShown("19")],
    ],
    [
      "a root file that does not exist",
      {
        "lib/tsconfig.json": project([], {}, { files: ["src/missing.d.ts"] }),
        "lib/src/used.ts": "export const value = 20;\n",
      },
      [isShown("20")],
    ],
    [
      "a package with a missing reference",
      {
        "app/tsconfig.json": project(["lib"], { skipLibCheck: false }),
        "lib/src/used.ts": `import { dep } from "dep";\nexport const value = dep;\n`,
        "lib/src/other.ts": `import "other";\n`,
        ...installed("lib/node_modules/dep", `/// <reference types="none" />\nexport declare const dep: 21;\n`),
        ...installed("lib/node_modules/other", `/// <reference types="none" />\nexport {};\n`),
      },
      [isShown("21")],
    ],
  ])("reads the sources: %s", async (_, files, errors, links = {}) => {
    const result = await run({ ...defaults, ...files }, undefined, links);
    expect(result).toEqual({ errors, whole: result.errors, builds: false, exitCodes: [1, 1] });
  });

  test.each<[string, Record<string, string>, unknown[]]>([
    [
      "other strictness",
      { "lib/tsconfig.json": project([], { strict: false }), "lib/src/used.ts": "export let value = [null, 7];\n" },
      [isShown("number[]")],
    ],
    [
      "noUncheckedIndexedAccess",
      {
        "lib/tsconfig.json": project([], { noUncheckedIndexedAccess: true }),
        "lib/src/used.ts": "export const value = [1][0];\n",
      },
      [isShown("number | undefined")],
    ],
    [
      "more libraries",
      {
        "lib/tsconfig.json": project([], { lib: ["es2023"] }),
        "lib/src/used.ts": "export const value = [1].toSorted();\n",
      },
      [isShown("number[]")],
    ],
    [
      "more types",
      {
        ...usesGlobal,
        ...installed("node_modules/@types/env", "declare const fromGlobal: 1;\n"),
        "lib/tsconfig.json": project([], { types: ["env"] }),
      },
      [isShown("1")],
    ],
    [
      "another copy of the types",
      {
        ...usesGlobal,
        ...installed("app/node_modules/@types/env", "declare const fromGlobal: 1;\n"),
        ...installed("lib/node_modules/@types/env", "declare const fromGlobal: 2;\n"),
        "app/tsconfig.json": project(["lib"], { types: ["env"] }),
        "lib/tsconfig.json": project([], { types: ["env"] }),
      },
      [isShown("2")],
    ],
    [
      "other JSX options",
      {
        "lib/tsconfig.json": project([], { jsx: "preserve" }),
        "lib/src/used.ts": `export { value } from "./view";\n`,
        "lib/src/view.tsx": "export const value = 3;\n",
      },
      [isShown("3")],
    ],
    [
      "JavaScript",
      {
        "app/src/a.ts": shows("../../lib/out/used"),
        "lib/tsconfig.json": project([], { allowJs: true }),
        "lib/src/used.js": "export const value = 4;\n",
      },
      [isShown("4")],
    ],
    [
      "stripInternal",
      {
        "lib/tsconfig.json": project([], { stripInternal: true }),
        "lib/src/used.ts": "/** @internal */\nexport const value = 8;\nexport {};\n",
      },
      [isNotFound(2305), isShown("any")],
    ],
    [
      "noEmitOnError",
      { "lib/tsconfig.json": project([], { noEmitOnError: true }), "lib/src/used.ts": "export const value = 1;\n" },
      [isNotFound(6305), isShown("any")],
    ],
    ...["const fromGlobal: T", "let fromGlobal: T", "var fromGlobal: T"].map(
      (it): [string, Record<string, string>, unknown[]] => [
        `a global that both declare: ${it}`,
        {
          ...usesGlobal,
          "app/src/a.ts": `${shows("../../lib/src/used")}export const own: "app" = fromGlobal;\n`,
          "app/src/env.d.ts": `declare ${it.replace("T", '"app"')};\n`,
          "lib/src/env.d.ts": `declare ${it.replace("T", '"lib"')};\n`,
        },
        [isShown('"lib"')],
      ],
    ),
    [
      "a function and a method that both declare",
      {
        "app/src/a.ts": `${shows("../../lib/src/used")}export const own: "app"[] = [call(), ({} as Both).call()];\n`,
        "app/src/env.d.ts": `declare function call(): "app";\ninterface Both { call(): "app" }\n`,
        "lib/src/used.ts": "export const value = call();\n",
        "lib/src/env.d.ts": `declare function call(): "lib";\ninterface Both { call(): "lib" }\n`,
      },
      [isShown('"lib"')],
    ],
    [
      "an interface that both declare",
      {
        "app/src/a.ts": "const env: Env = { a: 1 };\nexport const shown: never = env;\n",
        "app/src/env.d.ts": "interface Env { a: 1 }\n",
        "lib/src/env.d.ts": "interface Env { b: 2 }\n",
      },
      [isShown("Env")],
    ],
    [
      "an ambient module that both declare",
      {
        "app/src/env.d.ts": `declare module "*.svg" { const a: "app"; export default a; }\n`,
        "lib/src/env.d.ts": `declare module "*.svg" { const a: "lib"; export default a; }\n`,
        "lib/src/used.ts": `import a from "./x.svg";\nexport const value = a;\n`,
      },
      [isShown('"lib"')],
    ],
    [
      "a global that two references declare",
      {
        ...usesGlobal,
        "app/tsconfig.json": project(["base", "lib"]),
        "base/tsconfig.json": project([]),
        "base/src/env.d.ts": "declare const fromGlobal: 1;\n",
        "lib/src/env.d.ts": "declare const fromGlobal: 2;\n",
      },
      [isShown("2")],
    ],
    [
      "a global behind a reference directive that the declaration file drops",
      {
        "app/src/a.ts": `${shows("../../lib/src/used")}declare global { const fromGlobal: 1 }\n`,
        "lib/src/used.ts": `/// <reference path="./env.d.ts" />\nexport const value = fromGlobal;\n`,
        "lib/src/env.d.ts": "declare const fromGlobal: 2;\n",
      },
      [isShown("2")],
    ],
    ...["used", "other"].map((importer): [string, Record<string, string>, unknown[]] => [
      `an overload from a package that ${importer}.ts imports`,
      {
        "app/src/a.ts": `import "../../lib/src/used";\nexport const shown: never = parseInt("1");\n`,
        "lib/src/used.ts": "export {};\n",
        [`lib/src/${importer}.ts`]: `import { dep } from "dep";\nexport function use() { dep; }\n`,
        ...installed(
          "lib/node_modules/dep",
          "export declare const dep: 1;\ndeclare global { function parseInt(text: string): 0 }\n",
        ),
      },
      [isShown("number")],
    ]),
    [
      "an augmentation of a package",
      {
        "app/src/a.ts": `import type { Options } from "dep";\nexport const shown: never = {} satisfies Options;\n`,
        "lib/src/adds.ts": `import "dep";\ndeclare module "dep" { interface Options { required: 1 } }\n`,
        ...installed("node_modules/dep", "export interface Options {}\n"),
      },
      [isShown("{}")],
    ],
    [
      "a library that a directive adds",
      {
        "app/src/a.ts": "export const own = [1].toSorted();\n",
        "lib/src/env.d.ts": `/// <reference lib="es2023" />\n`,
      },
      [isNotFound(2550)],
    ],
    [
      "another moduleDetection",
      {
        "lib/tsconfig.json": project([], { moduleDetection: "legacy" }),
        "lib/src/used.ts": "export const value = 5;\n",
      },
      [isShown("5")],
    ],
  ])("builds the references: %s", async (_, files, errors) => {
    const result = await run({ ...defaults, ...files });
    expect(result).toEqual({
      errors,
      whole: result.errors,
      builds: true,
      exitCodes: [1, 1],
    });
  });

  test("a file of a reference is checked in its own project", async () => {
    const { errors, exitCodes } = await run({ ...defaults, "lib/src/used.ts": "export const value: string = 1;\n" }, [
      "-p",
      "app",
      "lib/src/used.ts",
    ]);
    expect({ errors, exitCode: exitCodes[0] }).toEqual({
      errors: ["lib/src/used.ts(1,14): error TS2322: Type 'number' is not assignable to type 'string'."],
      exitCode: 1,
    });
  });

  test("a file that only a reference includes is not in the project", async () => {
    const { errors, exitCodes } = await run(
      {
        ...defaults,
        "app/tsconfig.json": project(["lib"], { skipLibCheck: false }),
        "lib/src/env.d.ts": `/// <reference path="../../shared.d.ts" />\n`,
        "shared.d.ts": "declare const shared: Missing;\n",
      },
      ["-p", "app", "shared.d.ts"],
    );
    expect({ errors, exitCode: exitCodes[0] }).toEqual({ errors: [], exitCode: 1 });
  });

  test("files of a project and of its reference are named together", async () => {
    const { errors, builds, exitCodes } = await run(
      {
        "app/src/a.ts": shows("../../lib/src/used"),
        "lib/tsconfig.json": project([]),
        "lib/src/used.ts": "export const value = 1;\n",
        "lib/src/named.ts": "export const named: string = 1;\n",
        "lib/src/unused.ts": unused,
      },
      ["app/src/a.ts", "lib/src/named.ts"],
    );
    expect({ errors, builds, exitCodes }).toEqual({
      errors: [isShown("1"), "lib/src/named.ts(1,14): error TS2322: Type 'number' is not assignable to type 'string'."],
      builds: false,
      exitCodes: [1, 1],
    });
  });
});
