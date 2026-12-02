import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join, relative } from "path";

async function bun(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    cwd,
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const project = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", target: "esnext", types: [] },
  }),
  "package.json": JSON.stringify({ name: "greeter", version: "1.0.0" }),
  "src/index.ts": `import { join } from "./join";
export interface Options {
  name: string;
  times: number;
}
export function greet(options: Options): string {
  return join("hello", options.name).repeat(options.times);
}
`,
  "src/join.ts": `export function join(first: string, second: string): string {
  return first + " " + second;
}
`,
};

describe.concurrent("bun build --dts", () => {
  test("writes the bundle, its declaration files and the bundle with its types kept", async () => {
    using dir = tempDir("build-dts", project);
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readdirSync(join(String(dir), "out")).sort()).toEqual([
      "index.aot.ts",
      "index.d.ts",
      "index.js",
      "join.d.ts",
    ]);
    const read = (name: string) => readFileSync(join(String(dir), "out", name), "utf8");
    expect(read("index.d.ts")).toContain("export declare function greet(options: Options): string;");
    expect(read("index.aot.ts")).toContain("function greet(options: Options): string {");
    expect(read("index.aot.ts")).toContain("function join(first: string, second: string): string {");
    expect(read("index.js")).toContain("function greet(options) {");
    expect(read("index.js")).not.toContain("debugId");
    expect(readFileSync(join(String(dir), "package.json"), "utf8")).toBe(project["package.json"]);
  });

  test.skipIf(isWindows)("an output name with backslashes does not escape outdir", async () => {
    const outside = { "outside.js": "outside\n//# debugId=1\n", "outside.js.map": "{}" };
    const name = String.raw`x\..\..\..\outside.json`;
    using dir = tempDir("build-dts-backslash", { ...outside, app: project });
    const app = join(String(dir), "app");
    writeFileSync(join(app, "src", name), "{}");
    symlinkSync(name, join(app, "src", "link.json"));

    const built = await bun(app, "build", "./src/index.ts", "./src/link.json", "--outdir", "out", "--dts");

    expect(readdirSync(String(dir)).sort()).toEqual(["app", "outside.js", "outside.js.map"]);
    expect(readFileSync(join(String(dir), "outside.js"), "utf8")).toBe(outside["outside.js"]);
    expect(readdirSync(join(app, "out"))).toContain(name.replace(".json", ".js"));
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  });

  describe.skipIf(isWindows).each([
    ["a\\b/out", ["a\\b", "app"]],
    ["c\\d", ["a\\b", "app", "c\\d"]],
  ])("outdir %s", (outdir, entries) => {
    const api = `
      const { outputs } = await Bun.build({ entrypoints: ["./src/index.ts"], outdir: process.argv[2], dts: true });
      await Promise.all(outputs.map(output => output.text()));
    `;
    test.each(["build ./src/index.ts --dts --outdir", "build.js"])("bun %s writes every file into it", async args => {
      using dir = tempDir("build-dts-outdir", { "a\\b": {}, app: { ...project, "build.js": api } });
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args.split(" "), join(String(dir), outdir)],
        cwd: join(String(dir), "app"),
        env: { ...bunEnv, HOME: join(String(dir), "a\\b") },
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

      expect(stderr).toBe("");
      expect(readdirSync(String(dir)).sort()).toEqual(entries);
      expect(readdirSync(join(String(dir), outdir)).sort()).toEqual([
        "index.aot.ts",
        "index.d.ts",
        "index.js",
        "join.d.ts",
      ]);
      expect(exitCode).toBe(0);
    });
  });

  test.skipIf(isWindows).each([
    ["build ./src/index.ts --outdir out --dts", "src/index.ts"],
    ["build ./src/index.ts --outdir out --check", "src/index.ts"],
    ["compile ./src/index.ts --outfile out", "src/index.ts"],
    ["compile . --outfile out", ""],
    ["run --check ./src/index.ts", "src/index.ts"],
    ["run --check script", ""],
  ])("%s errors when the cwd contains a backslash", async (args, entryPoint) => {
    const files = { ...project, "package.json": JSON.stringify({ scripts: { script: "echo ran" } }) };
    using dir = tempDir("build-dts-cwd", { "a\\b": files, a: { b: files } });
    const built = await bun(join(String(dir), "a\\b"), ...args.split(" "));
    expect(built.stderr.trim()).toBe(
      `error: The type checker cannot read a path that has a backslash in a directory's name: ${join(String(dir), "a\\b", entryPoint)}`,
    );
    expect(built.exitCode).toBe(1);
  });

  test.skipIf(isWindows).each(["src/link.ts", "src/a\\b.ts"])("--check of %s without a tsconfig.json", async entry => {
    using dir = tempDir("build-check-backslash", { "src/a\\b.ts": `export const a: number = "";\n` });
    symlinkSync("a\\b.ts", join(String(dir), "src", "link.ts"));
    const built = await bun(String(dir), "build", entry, "--outdir", "out", "--check");
    expect(built.stderr).toContain("TS2322");
    expect(built.exitCode).toBe(1);
  });

  test.each([
    ["says nothing", undefined, true],
    ["says something else", { strict: true }, true],
    ["says the same", { strict: true, strictNullChecks: false, noUncheckedIndexedAccess: true }, false],
    ["says the same in other words", { strictNullChecks: false, noUncheckedIndexedAccess: true }, false],
  ])("sources that are not strict, and a package.json that %s", async (_, compilerOptions, warns) => {
    using dir = tempDir("build-dts-options", {
      ...project,
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strictNullChecks: false, noUncheckedIndexedAccess: true, types: [] },
      }),
      "package.json": JSON.stringify({ name: "greeter", version: "1.0.0", compilerOptions }),
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect(built.exitCode).toBe(0);
    expect(built.stderr).toBe(
      warns
        ? `warn: package.json needs "compilerOptions": {"strict":true,"strictNullChecks":false,"noUncheckedIndexedAccess":true}: --aot type checks a package's .aot.ts files under them, and as strict without them\n`
        : "",
    );
    expect(readdirSync(join(String(dir), "out"))).toContain("index.aot.ts");
  });

  test("--no-bundle: a source outside the root directory that the types import gets a declaration file", async () => {
    using dir = tempDir("build-dts-no-bundle", {
      ...project,
      "src/index.ts": `export type { Shared } from "../shared/shared";\n`,
      "shared/shared.ts": `export type Shared = number;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", "--no-bundle");
    expect(built.stderr).not.toContain("error");
    expect(built.exitCode).toBe(0);
    const read = (name: string) => readFileSync(join(String(dir), "out", name), "utf8");
    expect(read("index.d.ts")).toBe(`export type { Shared } from "./_.._/shared/shared.js";\n`);
    expect(read("_.._/shared/shared.d.ts")).toBe(`export type Shared = number;\n`);
  });

  test("--no-bundle: each file keeps its syntax, and only the entry points get JavaScript", async () => {
    const handWritten = `var ENV = { url: "a" };\n`;
    using dir = tempDir("build-dts-no-bundle-as-written", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, module: "preserve", allowJs: true, types: [] },
      }),
      "src/index.ts": `import "./env";\nimport assigned = require("./assigned.cjs");\nexport const env: Env = ENV;\nexport { assigned };\n`,
      "src/env.ts": `interface Env {\n  url: string;\n}\n`,
      "src/assigned.cts": `function assigned(): void {}\nexport = assigned;\n`,
      "src/old.js": `exports.old = 1;\n`,
      "out/env.js": handWritten,
    });
    const args = ["src/index.ts", "src/assigned.cts", "src/old.js", "--outdir=out", "--no-bundle", "--format=cjs"];
    const built = await bun(String(dir), "build", ...args, "--dts");
    expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
      errors: null,
      exitCode: 0,
    });
    const out = join(String(dir), "out");
    expect(Object.fromEntries(readdirSync(out).map(name => [name, readFileSync(join(out, name), "utf8")]))).toEqual({
      "assigned.d.cts": `declare function assigned(): void;\nexport = assigned;\n`,
      "assigned.js": `function assigned() {}\nmodule.exports = assigned;\n`,
      "env.d.ts": `interface Env {\n    url: string;\n}\n// Written by bun build, for the types that name it, from ../src/env.ts\n`,
      "env.js": handWritten,
      "index.d.ts": `import "./env.js";\nimport assigned = require("./assigned.cjs");\nexport declare const env: Env;\nexport { assigned };\n`,
      "index.js": `import"./env";\nconst assigned = require("./assigned.cjs");\nexport const env = ENV;\n\nexport { assigned };\n`,
      "old.d.ts": `export declare var old: 1;\n`,
      "old.js": `exports.old = 1;\n`,
    });
  });

  test.each([
    "--packages=external",
    "--external=dependency",
    "--external=depend*",
    "--external=dependency --no-bundle",
    "--packages=external --no-bundle",
  ])("%s: the types import what the JavaScript imports", async flags => {
    using dir = tempDir("build-dts-external", {
      ...project,
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          ...JSON.parse(project["tsconfig.json"]).compilerOptions,
          paths: {
            "dependency": ["./src/dependency.d.ts"],
            "peer": ["./src/own.d.ts"],
            "@/*": ["./src/*"],
            "alias/*": ["./src/*"],
          },
        },
      }),
      "package.json": JSON.stringify({ name: "greeter", version: "1.0.0", peerDependencies: { peer: "*" } }),
      "src/index.ts": `export { a } from "dependency";
export type { Own as Peer } from "peer";
export type { Own } from "@/own";
export type { greet as aliased } from "alias/greet";
export { greet } from "./greet";
`,
      "src/greet.ts": project["src/index.ts"],
      "src/dependency.d.ts": `export declare const a: number;\n`,
      "src/own.d.ts": `export type Own = number;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", ...flags.split(" "));
    expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
      errors: null,
      exitCode: 0,
    });
    expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(`export { a } from "dependency";
export type { Own as Peer } from "peer";
export type { Own } from "./own.js";
export type { greet as aliased } from "./greet.js";
export { greet } from "./greet.js";
`);
  });

  test.each(["src", "link"])("--outdir %s: the declaration files that are there", async outdir => {
    const handWritten = `import "./a.css";\nexport type { Options } from "./index";\n`;
    const stays = `export type { Options as Stays } from "./index.js";\n`;
    using dir = tempDir("build-dts-into-sources", {
      ...project,
      "src/other.ts": `export type { Options } from "./options";\nexport type { Stays } from "./stays";\n`,
      "src/options.d.ts": handWritten,
      "src/stays.d.ts": stays,
      "src/css.d.ts": `declare module "*.css";\n`,
      "src/script.mjs": `export const now = 1;\n`,
      "src/script.d.mts": `export declare const earlier = 1;\n`,
    });
    symlinkSync(join(String(dir), "src"), join(String(dir), "link"), "junction");
    const built = await bun(String(dir), "build", "./src/other.ts", "./src/script.mjs", "--outdir", outdir, "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const read = (name: string) => readFileSync(join(String(dir), "src", name), "utf8");
    expect(["options.d.ts", "options-2.d.ts", "stays.d.ts", "other.d.ts", "script.d.ts"].map(read)).toEqual([
      handWritten,
      `export type { Options } from "./index.js";\n`,
      stays,
      `export type { Options } from "./options-2.js";\nexport type { Stays } from "./stays.js";\n`,
      `export declare const now = 1;\n`,
    ]);
  });

  test("a copy does not replace a declaration file in outdir that the types import", async () => {
    using dir = tempDir("build-dts-taken-path", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": `export type { Inner } from "./types";\nexport type { Outer } from "../out/outer";\n`,
      "src/types.d.ts": `export type Inner = 1;\n`,
      "out/outer.d.ts": `export type { Outer } from "./types.js";\n`,
      "out/types.d.ts": `export type Outer = 2;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const read = (name: string) => readFileSync(join(String(dir), "out", name), "utf8");
    expect(["index.d.ts", "types.d.ts", "types-2.d.ts"].map(read)).toEqual([
      `export type { Inner } from "./types-2.js";\nexport type { Outer } from "./outer.js";\n`,
      `export type Outer = 2;\n`,
      `export type Inner = 1;\n`,
    ]);
  });

  test.each(["out/esm", "out/cjs"])("a global counts, and not its earlier copy in %s", async earlier => {
    using dir = tempDir("build-dts-earlier-copy", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": `export type { a } from "./a.svg";\nexport const read = () => size;\n`,
      "src/globals.d.ts": `declare const size: number;\ninterface Size { a: 1 }\ndeclare module "*.svg" {\n  function a(): Size;\n}\n`,
      [`${earlier}/globals.d.ts`]: `declare const size: string;\ninterface Size { b: 2 }\ndeclare module "*.svg" {\n  function a(): 1;\n}\n// Written by bun build, for the types that name it, from ../../src/globals.d.ts\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out/esm", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const read = (name: string) => readFileSync(join(String(dir), "out/esm", name), "utf8");
    expect(["index.d.ts", "_.svg.d.ts", "_globals.d.ts"].map(read)).toEqual([
      `export type { a } from "./_.svg.js";\nexport declare const read: () => number;\n`,
      `export function a(): Size;\nexport {};\nimport type { Size } from "./_globals.js";\n`,
      `declare interface Size { a: 1 }\nexport { Size };\n`,
    ]);
  });

  const noTypedFiles =
    "warn: the .aot.ts files that --aot compiles a package from are left out: they do not support --minify-identifiers yet\n";

  const rebuilt = {
    "tsconfig.json": project["tsconfig.json"],
    "package.json": JSON.stringify({ name: "shapes", exports: "./out/index.js", dependencies: { dependency: "*" } }),
    "node_modules/dependency/package.json": JSON.stringify({ name: "dependency", version: "1.0.0" }),
    "node_modules/dependency/index.d.ts": `export interface A {\n  [key: number]: 1;\n}\n`,
    "src/index.ts": `import "dependency";
declare module "dependency" {
  interface A {
    [key: string]: 1;
  }
}
declare global {
  interface Sizes {
    [name: string]: number;
  }
  interface Date {
    [name: number]: 1;
  }
  namespace Intl {
    const extra: number;
  }
  const VERSION: string;
  class Widget {}
  type Size = number;
  enum Side {
    Left,
  }
}
export interface Shape {}
`,
  };

  test.each([
    [".", "out", "out", {}],
    [".", "out", "out", { "out/tsconfig.json": "{}" }],
    [".", "out/esm", "out/cjs", {}],
    [".", "esm", "cjs", {}],
    [".", "src", "src", {}],
    ["out", ".", ".", { "out/kept.txt": "" }],
  ])("in %s, builds into %s and then into %s with the globals it published", async (cwd, first, second, files) => {
    using dir = tempDir("build-dts-again", { ...rebuilt, ...files });
    for (const outdir of [first, second]) {
      const args = [join(String(dir), "src/index.ts"), "--outdir", outdir, "--dts", "--packages=external"];
      const built = await bun(join(String(dir), cwd), "build", ...args);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }
  });

  test("builds again when the name of the package leads to the globals it published", async () => {
    using dir = tempDir("build-dts-again-by-name", {
      ...rebuilt,
      "src/plugin.ts": `export type { Shape } from "shapes";\n`,
    });
    const flags = ["--outdir", "out", "--dts", "--packages=external", "--minify"];
    expect((await bun(String(dir), "build", "./src/index.ts", ...flags)).stderr).toBe(noTypedFiles);
    expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toEndWith(
      "\n// Written by bun build for shapes from ../src/index.ts\n",
    );
    const built = await bun(String(dir), "build", "./src/index.ts", "./src/plugin.ts", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: noTypedFiles, exitCode: 0 });
  });

  test.each(["../src/index.ts", "../src/removed.ts"])("what only the copy of %s has does not count", async source => {
    using dir = tempDir("build-dts-stale-copy", {
      "tsconfig.json": project["tsconfig.json"],
      "package.json": JSON.stringify({ name: "shapes", exports: "./out/index.js" }),
      "src/index.ts": `import type {} from "shapes";
declare global {
  interface Size<T> {
    a: T;
  }
}
export const size: Size<1> = { a: 1 };
`,
      "out/index.d.ts": `declare global {
  interface Size {
    b: 2;
  }
  interface Removed {}
}
export declare const removed: Removed;
// Written by bun build for shapes from ${source}
`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", "--minify");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: noTypedFiles, exitCode: 0 });
  });

  test.each([
    ["by hand", ""],
    ["from a file that isn't checked", "// Written by bun build from ../other/env.d.ts\n"],
    ["for another package", "// Written by bun build for other from ../src/removed.ts\n"],
  ])("a global counts that a file in outdir declares which was written %s", async (_, lastLine) => {
    using dir = tempDir("build-dts-global-in-outdir", {
      "tsconfig.json": JSON.stringify({ ...JSON.parse(project["tsconfig.json"]), exclude: ["other"] }),
      "src/index.ts": `declare global {\n  interface Env {\n    a: 1;\n  }\n}\nexport const both = (env: Env): number => env.a + env.b;\n`,
      "other/env.d.ts": `interface Env {\n  b: 2;\n}\n`,
      "out/env.d.ts": `interface Env {\n  b: 2;\n}\n${lastLine}`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", "--minify");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: noTypedFiles, exitCode: 0 });
  });

  const declaresVersion = `declare global {\n  const VERSION: string;\n}\nexport const one: number = 1;\n`;
  const script = `const greeting = "hi";\nfunction main() {}\nmain();\n`;
  const { compilerOptions } = JSON.parse(project["tsconfig.json"]);
  const allowJs = JSON.stringify({ compilerOptions: { ...compilerOptions, allowJs: true, checkJs: true } });
  const lineSeparator = "src/a\u2028b.ts";

  test.each([
    ["a script", { "src/cli.ts": script }, "src/cli.ts", "src/cli.ts", ["out", "out"]],
    ["allowJs", { "tsconfig.json": allowJs, "src/cli.ts": script }, "src/cli.ts", "src/cli.ts", ["a", "b"]],
    [
      "allowJs and a module that exports nothing",
      { "tsconfig.json": allowJs, "src/log.ts": `class Log {}\n`, "src/cli.ts": `import "./log";\nnew Log();\n` },
      "src/cli.ts",
      "src/cli.ts",
      ["out", "out"],
    ],
    ["two spaces", { "src/a.ts": declaresVersion.replace(" ", "  ") }, "src/a.ts", "src/a.ts", ["out", "out"]],
    ["a line separator in a name", { [lineSeparator]: declaresVersion }, lineSeparator, lineSeparator, ["out", "out"]],
    [
      "another entry point",
      {
        "tsconfig.json": JSON.stringify({ compilerOptions, exclude: ["entries"] }),
        "src/version.ts": declaresVersion,
        "entries/a.ts": `export { one as a } from "../src/version";\n`,
        "entries/b.ts": `export { one as b } from "../src/version";\n`,
      },
      "entries/a.ts",
      "entries/b.ts",
      ["out", "out"],
    ],
  ])("builds again with %s", async (_, files, first, second, outdirs) => {
    using dir = tempDir("build-dts-twice", { "tsconfig.json": project["tsconfig.json"], ...files });
    for (const [index, entryPoint] of [first, second].entries()) {
      const flags = ["--root", ".", "--outdir", outdirs[index], "--dts"];
      const built = await bun(String(dir), "build", `./${entryPoint}`, ...flags);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }
  });

  test.each(["--format=esm", "--no-bundle"])("%s builds again with an addition to a match of a pattern", async flag => {
    using dir = tempDir("build-dts-augmented-match", {
      "tsconfig.json": project["tsconfig.json"],
      "src/a.ts": `declare module "./a.txt" {\n  interface A {\n    [key: string]: 1;\n  }\n}\nexport const one = 1;\n`,
      "src/env.d.ts": `declare module "*.txt" {\n  interface A {}\n}\n`,
    });
    for (let count = 0; count < 2; count++) {
      const built = await bun(String(dir), "build", "src/a.ts", "--outdir=out", "--dts", flag);
      expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
        errors: null,
        exitCode: 0,
      });
    }
  });

  const copyOfVersion = `declare global {\n  const VERSION: string;\n}\nexport {};\n// Written by bun build`;

  test.each([
    [
      "the package has another name now",
      { "package.json": `{ "name": "new" }`, "out/index.d.ts": `${copyOfVersion} for old from ../src/index.ts\n` },
    ],
    [
      "its source has no globals now",
      { "src/old.ts": `export {};\n`, "out/old.d.ts": `${copyOfVersion} from ../src/old.ts\n` },
    ],
  ])("a copy does not count if %s", async (_, files) => {
    using dir = tempDir("build-dts-copy", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": declaresVersion,
      ...files,
    });
    for (const flag of ["--check", "--dts"]) {
      const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", flag);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }
  });

  test.each([
    ["src/env.d.ts", "// Generated from ./schema.ts", "out"],
    ["types/lib.d.ts", "// Written by bun build for lib from ../src/index.ts", "out"],
    ["types/lib.d.ts", "// Written by bun build from ../src/index.ts", "out"],
    ["types/lib.d.ts", "// Written by bun build from ../removed/env.ts", "out"],
    ["types/lib.aot.ts", "// Written by bun build for lib from ../removed/env.ts", "out"],
    ["out/vendor/lib.d.ts", "// Written by bun build for lib from ../src/index.ts", "out"],
    ["node_modules/lib/dist/index.d.ts", "// Written by bun build from ../src/index.ts", "."],
  ])("a global counts in %s, which ends with %s", async (path, lastLine, outdir) => {
    using dir = tempDir("build-dts-foreign-global", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": `/// <reference path="../${path}" />\nexport * from "./schema";\nexport const read = () => VERSION;\n`,
      "src/schema.ts": `export const schema: number = 1;\n`,
      [path]: `declare const VERSION: string;\n${lastLine}\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", outdir, "--dts", "--minify");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: noTypedFiles, exitCode: 0 });
  });

  test.each([
    [
      "a function that only an earlier bundle declares",
      "TS2304",
      ["src/cli.ts", "--outdir", "out", "--dts"],
      {
        "src/cli.ts": `helper();\n`,
        "out/cli.js": `function helper() {}\n`,
        "out/cli.aot.ts": `function helper() {}\n// Written by bun build from ../src/cli.ts\n`,
      },
    ],
    [
      "an entry point that a build wrote",
      "TS2322",
      ["out/a.aot.ts", "--outdir", "out", "--check", "--entry-naming=b.js"],
      { "out/a.aot.ts": `const a: number = "no";\n// Written by bun build from ../src/removed.ts\n` },
    ],
    [
      "a script that has its declaration file beside it",
      "TS2322",
      ["src/tool.jsx", "--outdir", "src", "--dts"],
      {
        "src/tool.jsx": `/** @type {number} */\nvar bad = "no";\n`,
        "src/tool.d.ts": `declare var bad: number;\n// Written by bun build from tool.jsx\n`,
      },
    ],
  ])("%s is %s", async (_, code, args, files) => {
    using dir = tempDir("build-dts-still-checked", { "tsconfig.json": allowJs, ...files });
    const built = await bun(String(dir), "build", ...args);
    expect(built.stderr).toContain(code);
    expect(built.exitCode).toBe(1);
  });

  test.each(["public/build", "public", "."])(
    "a script that no build wrote has its globals beside a bundle in %s",
    async outdir => {
      const from = relative(outdir, "src/index.ts").replaceAll("\\", "/");
      using dir = tempDir("build-dts-script-beside-bundle", {
        "tsconfig.json": allowJs,
        "src/index.ts": `/// <reference path="./copied.ts" />\nfunction sum(): number {\n  return worker() + vendored() + copied();\n}\nsum();\n`,
        "src/copied.ts": `interface Copied {}\n`,
        "public/worker.js": `function worker() {\n  return 1;\n}\n`,
        "public/vendor/index.js": `function vendored() {\n  return 2;\n}\n`,
        "public/copied.js": `function copied() {\n  return 3;\n}\n`,
        "public/copied.d.ts": `interface Copied {}\n// Written by bun build from ../src/copied.ts\n`,
        [`${outdir}/index.js`]: `function sum() {}\n`,
        [`${outdir}/index.d.ts`]: `declare function sum(): number;\n// Written by bun build, like the JavaScript beside it, from ${from}\n`,
      });
      const built = await bun(String(dir), "build", "src/index.ts", "--outdir", outdir, "--dts", "--minify");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: noTypedFiles, exitCode: 0 });
    },
  );

  test.each([
    [["src/cli.ts", "--outdir=out/esm"], ["src/cli.ts", "--outdir=out/cjs", "--format=cjs"], "--format other than esm"],
    [["src/cli.ts", "--outdir=out", "--no-bundle"], ["src/cli.ts", "--outdir=out", "--no-bundle"], "--no-bundle"],
    [["src/imports.ts", "--outdir=out", "--format=cjs"], ["src/imports.ts", "--outdir=out"], "--format other than esm"],
    [["src/index.html", "--outdir=out"], ["src/index.html", "--outdir=out"], ""],
    [["src/widget.js", "--outdir=out"], ["src/widget.js", "--outdir=out"], ""],
  ])("the source counts, and not the bundle that %j wrote", async (first, second, unsupported) => {
    using dir = tempDir("build-dts-earlier-bundle", {
      "tsconfig.json": allowJs,
      "src/index.html": `<script type="module" src="./cli.ts"></script>\n`,
      "src/cli.ts": `var cached: string | undefined;\nclass Store<T> {\n  items: T[] = [];\n}\nnew Store().items.push(cached);\n${script}`,
      "src/imports.ts": `import "./cli";\n`,
      "src/widget.js": `class Widget {}\nnew Widget();\n`,
      "src/widget.d.ts": `declare class Widget {}\n`,
    });
    for (const args of [first, second]) {
      const built = await bun(String(dir), "build", ...args, "--dts");
      const stderr = built.stderr.replace(noTypedFiles.replace("--minify-identifiers", unsupported), "");
      expect({ stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }
  });

  test.each([
    ["out", "box.ts"],
    ["www", "box.ts"],
    ["out", "box.js"],
    ["www", "box.js"],
  ])("a build into %s names a class of %s, which has a bundle there", async (outdir, source) => {
    using dir = tempDir("build-dts-global-of-another-build", {
      "tsconfig.json": allowJs,
      "src/page.ts": `export const box: Box<number> = new Box<number>();\n`,
      [`src/${source}`]: source.endsWith(".js")
        ? `/** @template T */\nclass Box {\n  /** @type {T[]} */\n  items = [];\n}\nconsole.log(new Box());\n`
        : `class Box<T> {\n  items: T[] = [];\n}\nconsole.log(new Box());\n`,
    });
    for (const entryPoint of [source, "page.ts", source]) {
      const built = await bun(String(dir), "build", `src/${entryPoint}`, "--outdir", outdir, "--dts", "--format=cjs");
      expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
        errors: null,
        exitCode: 0,
      });
    }
  });

  test("a copy that only the types need does not count, although a script declares the same", async () => {
    using dir = tempDir("build-dts-copy-for-types", {
      "tsconfig.json": allowJs,
      "src/box.ts": `class Box {\n  now = 1;\n}\n`,
      "src/page.ts": `export const now: number = new Box().now;\n`,
      "www/bundle.js": `class Box {}\n`,
      "out/box.d.ts": `declare class Box {\n  earlier: number;\n}\n// Written by bun build, for the types that name it, from ../src/box.ts\n`,
    });
    const built = await bun(String(dir), "build", "src/page.ts", "--outdir", "out", "--dts", "--minify");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: noTypedFiles, exitCode: 0 });
  });

  test("the types that package.json names count for a script that declares the same globals", async () => {
    using dir = tempDir("build-dts-types-of-script", {
      "tsconfig.json": allowJs,
      "package.json": JSON.stringify({ name: "widget", main: "src/widget.js", types: "types/index.d.ts" }),
      "src/widget.js": `class Widget {}\nnew Widget();\n`,
      "types/index.d.ts": `declare class Widget {\n  named: true;\n}\n`,
    });
    for (const _ of [1, 2]) {
      const built = await bun(String(dir), "build", "src/widget.js", "--outdir", "out", "--dts");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    }
    expect(readFileSync(join(String(dir), "out/widget.d.ts"), "utf8")).toStartWith(
      `declare class Widget {\n  named: true;\n}\n`,
    );
  });

  test.each([
    ["--entry-naming=[name].mjs", ["index.aot.mts", "index.d.mts", "index.mjs", "join.d.mts"]],
    ["--entry-naming=[name].cjs --format=cjs", ["index.cjs", "index.d.cts", "join.d.cts"]],
    ["--entry-naming=[name].esm.js", ["index.esm.aot.ts", "index.esm.d.ts", "index.esm.js", "join.d.ts"]],
  ])("%s: the declaration file of an entry point is beside its bundle", async (flags, written) => {
    using dir = tempDir("build-dts-naming", project);
    const built = await bun(String(dir), "build", "src/index.ts", "--outdir", "out", "--dts", ...flags.split(" "));
    expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
      errors: null,
      exitCode: 0,
    });
    expect(readdirSync(join(String(dir), "out")).sort()).toEqual(written);
  });

  test("names no folder that is above the project", async () => {
    using dir = tempDir("build-dts-far-outdir", {
      "home/shapes/tsconfig.json": project["tsconfig.json"],
      "home/shapes/package.json": "{}",
      "home/shapes/src/index.ts": declaresVersion,
    });
    const built = await bun(join(String(dir), "home/shapes"), "build", "src/index.ts", "--outdir=../../out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    for (const name of ["index.d.ts", "index.aot.ts"])
      expect(readFileSync(join(String(dir), "out", name), "utf8")).not.toContain("shapes");
  });

  test.each([
    ["packages/a", "../b/index.ts", "out"],
    [".", "packages/b/index.ts", "packages/a/out"],
  ])("in %s, the folders above outdir are not taken for the output of a build", async (cwd, entryPoint, outdir) => {
    using dir = tempDir("build-dts-outside", {
      "tsconfig.json": project["tsconfig.json"],
      "packages/a/env.d.ts": `declare const size: string;\n`,
      "packages/b/index.ts": `declare global {\n  const size: number;\n}\nexport const one: number = 1;\n`,
    });
    const built = await bun(join(String(dir), cwd), "build", entryPoint, "--outdir", outdir, "--dts");
    expect(built.stderr).toContain("TS2451");
    expect(built.exitCode).toBe(1);
  });

  test("a hand-written .d.ts counts for the script of a page", async () => {
    using dir = tempDir("build-dts-page", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.html": `<script type="module" src="./a.js"></script>\n`,
      "src/a.js": `export const a = 1;\n`,
      "src/a.d.ts": `export declare const a: number;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.html", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out/a.d.ts"), "utf8")).toBe(`export declare const a: number;\n`);
  });

  test("a source does not replace a declaration file in outdir that the types import", async () => {
    using dir = tempDir("build-dts-taken-by-source", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": `export { inner } from "./types";\nexport type { Outer } from "../out/types";\n`,
      "src/types.ts": `export const inner = 1;\n`,
      "out/types.d.ts": `export type Outer = 2;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const read = (name: string) => readFileSync(join(String(dir), "out", name), "utf8");
    expect(["index.d.ts", "types.d.ts", "types-2.d.ts"].map(read)).toEqual([
      `export { inner } from "./types-2.js";\nexport type { Outer } from "./types.js";\n`,
      `export type Outer = 2;\n`,
      `export declare const inner = 1;\n`,
    ]);
  });

  test.each([
    ["development", "", "matched"],
    ["development", "--production", "other"],
    ["browser", "--target=browser", "matched"],
    ["browser", "--target=node", "other"],
  ])("the types follow the bundle for the condition %s %s", async (condition, flag, name) => {
    const typed = (file: string) => ({ types: `./${file}.d.ts`, default: `./${file}.js` });
    using dir = tempDir("build-dts-conditions", {
      "tsconfig.json": project["tsconfig.json"],
      "package.json": JSON.stringify({
        type: "module",
        imports: { "#own": { [condition]: "./src/matched.ts", default: "./src/other.ts" } },
      }),
      "src/index.ts": `export * as own from "#own";\nexport * as bundled from "bundled";\n`,
      "src/matched.ts": `export const matched = 1;\n`,
      "src/other.ts": `export const other = 1;\n`,
      "node_modules/bundled/package.json": JSON.stringify({
        name: "bundled",
        type: "module",
        exports: { [condition]: typed("matched"), default: typed("other") },
      }),
      "node_modules/bundled/matched.js": `export const matched = 1;\n`,
      "node_modules/bundled/matched.d.ts": `export declare const matched: 1;\n`,
      "node_modules/bundled/other.js": `export const other = 1;\n`,
      "node_modules/bundled/other.d.ts": `export declare const other: 1;\n`,
    });
    const flags = ["--outdir", "out", "--dts", flag].filter(Boolean);
    const built = await bun(String(dir), "build", "./src/index.ts", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({
      stderr: flag === "--production" ? noTypedFiles : "",
      exitCode: 0,
    });
    const print = `import * as all from "./out/index.js"; console.log(Object.values(all).flatMap(Object.keys).join())`;
    expect({
      types: readFileSync(join(String(dir), "out/index.d.ts"), "utf8"),
      values: (await bun(String(dir), "-e", print)).stdout,
    }).toEqual({
      types: `export * as own from "./${name}.js";\nexport * as bundled from "./_node_modules/bundled/${name}.js";\n`,
      values: `${name},${name}\n`,
    });
  });

  test("a named import of external JSON gets no attribute, which only has a default", async () => {
    using dir = tempDir("build-dts-external-json", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(project["tsconfig.json"]).compilerOptions, resolveJsonModule: true },
      }),
      "src/index.ts": `export { one } from "dependency/data.json";\n`,
      "node_modules/dependency/package.json": JSON.stringify({ name: "dependency" }),
      "node_modules/dependency/data.json": `{ "one": 1 }`,
    });
    const flags = ["--outdir", "out", "--dts", "--external=dependency"];
    const built = await bun(String(dir), "build", "./src/index.ts", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out/index.js"), "utf8")).toContain(`from "dependency/data.json";`);
  });

  test("a type error fails the build", async () => {
    using dir = tempDir("build-dts-error", {
      ...project,
      "src/join.ts": project["src/join.ts"].replace("): string", "): number"),
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect(built.stderr).toContain("TS2322");
    expect(built.exitCode).toBe(1);
  });

  test("needs --outdir", async () => {
    using dir = tempDir("build-dts-outdir", project);
    const built = await bun(String(dir), "build", "./src/index.ts", "--dts");
    expect(built.stderr).toContain("--dts requires --outdir, and cannot be used with --compile");
    expect(built.exitCode).toBe(1);
  });

  test("--minify: the declaration files, and a warning about the rest", async () => {
    using dir = tempDir("build-dts-minify", project);
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", "--minify");
    expect(built.stderr).toBe(noTypedFiles);
    expect(built.exitCode).toBe(0);
    expect(readdirSync(join(String(dir), "out")).sort()).toEqual(["index.d.ts", "index.js", "join.d.ts"]);
  });

  test("--minify-syntax --minify-whitespace: every file", async () => {
    using dir = tempDir("build-dts-minify-syntax", project);
    const flags = ["--dts", "--minify-syntax", "--minify-whitespace"];
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out/index.aot.ts"), "utf8")).toContain(
      "function greet(options: Options): string{return join(",
    );
  });

  test("a statement that never runs is left out", async () => {
    using dir = tempDir("build-dts-dead", {
      ...project,
      "src/join.ts": `declare const __DEV__: boolean;
export function join(first: string, second: string): string {
  if (__DEV__ && first.length === 0) throw new Error("empty");
  return first + " " + second;
}
`,
    });
    const flags = ["--dts", "--define", "__DEV__=false"];
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out/index.js"), "utf8")).toContain(
      'function join(first, second) {\n  return first + " " + second;\n}',
    );
    expect(readFileSync(join(String(dir), "out/index.aot.ts"), "utf8")).not.toContain("__DEV__");
  });

  test("a build without it writes what it always did", async () => {
    using dir = tempDir("build-without-dts", project);
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readdirSync(join(String(dir), "out"))).toEqual(["index.js"]);
  });
});
