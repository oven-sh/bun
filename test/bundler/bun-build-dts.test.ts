import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { dirname, join, relative } from "path";
import { readDeclarationMap } from "./declaration-map";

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

  test("--no-bundle: an entry point that is data gets no declaration file", async () => {
    using dir = tempDir("build-dts-no-bundle-data", { "a.json": `{ "a": 1 }`, "b.yaml": `a: 1` });
    const built = await bun(String(dir), "build", "a.json", "b.yaml", "--outdir", "out", "--dts", "--no-bundle");
    expect(readdirSync(join(String(dir), "out")).sort()).toEqual(["a.js", "b.js"]);
    expect(built.exitCode).toBe(0);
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

  test.each<[string, string, object, string, ...string[]]>([
    ["src/a.js", "out/a.d.ts", { module: "src/a.js" }, ": number"],
    ["src/a.js", "out/a.d.ts", { module: "src/a.js" }, " = 1", "--no-bundle"],
    ["lib/index.js", "dist/index.d.ts", { main: "dist/shapes.js" }, ": number"],
    ["lib/index.js", "dist/index.d.ts", { main: "dist" }, ": number"],
    ["src/a.js", "dist/a.d.ts", { main: "dist/index.js" }, " = 1"],
    ["src/a/index.js", "dist/a/index.d.ts", { main: "dist/index.js" }, " = 1"],
  ])("%s gets %s, and with %j the type is%s", async (entryPoint, written, fields, type, ...flags) => {
    using dir = tempDir("build-dts-named-types", {
      "package.json": JSON.stringify({ name: "shapes", types: "index.d.ts", ...fields }),
      [entryPoint]: `export const a = 1;\n`,
      "index.d.ts": `export declare const a: number;\n`,
    });
    const built = await bun(String(dir), "build", `./${entryPoint}`, "--outdir", dirname(written), "--dts", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), written), "utf8")).toBe(`export declare const a${type};\n`);
  });

  test.each([
    ["--packages=external", "./own.js"],
    ["--external=dependency", "./own.js"],
    ["--external=depend*", "./own.js"],
    ["--external=dependency --no-bundle", "./own.js"],
    ["--packages=external --no-bundle", "@/own"],
  ])("%s: the types import what the JavaScript imports", async (flags, own) => {
    using dir = tempDir("build-dts-external", {
      ...project,
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          ...JSON.parse(project["tsconfig.json"]).compilerOptions,
          paths: { "dependency": ["./src/dependency.d.ts"], "peer": ["./src/own.d.ts"], "@/*": ["./src/*"] },
        },
      }),
      "package.json": JSON.stringify({ name: "greeter", version: "1.0.0", peerDependencies: { peer: "*" } }),
      "src/index.ts": `export { a } from "dependency";
export type { Own as Peer } from "peer";
export type { Own } from "@/own";
export { greet } from "./greet";
`,
      "src/greet.ts": project["src/index.ts"],
      "src/dependency.d.ts": `export declare const a: number;\n`,
      "src/own.d.ts": `export type Own = number;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", ...flags.split(" "));
    expect(built.stderr).not.toContain("error");
    expect(built.exitCode).toBe(0);
    expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(`export { a } from "dependency";
export type { Own as Peer } from "peer";
export type { Own } from "${own}";
export { greet } from "./greet.js";
`);
  });

  test.each([
    "build ./shapes/src/plugin.ts --outdir shapes/out --dts",
    "build ./shapes/src/plugin.ts --outdir shapes/out --dts --no-bundle",
    "build.js",
  ])("bun %s keeps the names that the package exports", async args => {
    const imports = (...copied: string[]) =>
      ["shapes", "shapes/core", "shapes/lib/area", ...copied].map(it => `export type * from "${it}";\n`).join("");
    using dir = tempDir("build-dts-own-names", {
      "package.json": JSON.stringify({ name: "workspace" }),
      "build.js": `await Bun.build({ entrypoints: ["./shapes/src/plugin.ts"], outdir: "shapes/out", dts: true });`,
      "shapes/tsconfig.json": JSON.stringify({
        compilerOptions: {
          ...JSON.parse(project["tsconfig.json"]).compilerOptions,
          paths: { "shapes/hidden": ["./src/hidden.d.ts"] },
        },
      }),
      "shapes/package.json": JSON.stringify({
        name: "shapes",
        exports: {
          ".": "./lib/index.js",
          "./core": "./lib/core.js",
          "./lib/*": "./lib/*.js",
          "./plugin": "./src/plugin.ts",
          "./hidden": null,
          "./*": "./src/*.js",
        },
      }),
      "shapes/src/plugin.ts": imports("shapes/hidden", "shapes/unit"),
      "shapes/src/hidden.d.ts": `export type Hidden = 1;\n`,
      "shapes/src/unit.d.ts": `export type Unit = 1;\n`,
      "shapes/lib/index.d.ts": `export type Index = 1;\n`,
      "shapes/lib/core.d.ts": `export type Core = 1;\n`,
      "shapes/lib/area.d.ts": `export type Area = 1;\n`,
    });
    const built = await bun(String(dir), ...args.split(" "));
    expect(built.stderr).not.toContain("error");
    const out = join(String(dir), "shapes/out");
    expect(readFileSync(join(out, "plugin.d.ts"), "utf8")).toBe(imports("./hidden.js", "./unit.js"));
    expect(
      readdirSync(out)
        .filter(it => !/\.(js|aot\.ts)$/.test(it))
        .sort(),
    ).toEqual(["hidden.d.ts", "plugin.d.ts", "unit.d.ts"]);
    expect(built.exitCode).toBe(0);
  });

  test.each(["src", "link"])("--outdir %s: the declaration files that are there", async outdir => {
    const handWritten = `import "./a.css";\nexport type { Options } from "./index";\n`;
    using dir = tempDir("build-dts-into-sources", {
      ...project,
      "src/other.ts": `export type { Options } from "./options";\n`,
      "src/options.d.ts": handWritten,
      "src/css.d.ts": `declare module "*.css";\n`,
      "src/script.mjs": `export const now = 1;\n`,
      "src/script.d.mts": `export declare const earlier = 1;\n`,
    });
    symlinkSync(join(String(dir), "src"), join(String(dir), "link"), "junction");
    const built = await bun(String(dir), "build", "./src/other.ts", "./src/script.mjs", "--outdir", outdir, "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const read = (name: string) => readFileSync(join(String(dir), "src", name), "utf8");
    expect(["options.d.ts", "other.d.ts", "script.d.ts"].map(read)).toEqual([
      handWritten,
      `export type { Options } from "./options.js";\n`,
      `export declare const now = 1;\n`,
    ]);
  });

  test("a copy does not replace a declaration file in outdir that the types import", async () => {
    using dir = tempDir("build-dts-taken-path", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": `export type { Inner } from "./types";\nexport type { Outer } from "../out/outer";\n`,
      "src/types.d.ts": `export type Inner = 1;\n`,
      "out/outer.d.ts": `export type { Outer } from "./types";\n`,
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
      "src/index.ts": `/// <reference path="./globals.d.ts" preserve="true" />\nexport type { a } from "./a.svg";\nexport const read = () => size;\n`,
      "src/globals.d.ts": `declare const size: number;\ninterface Size { a: 1 }\ndeclare module "*.svg" {\n  function a(): Size;\n}\n`,
      [`${earlier}/globals.d.ts`]: `declare const size: string;\ninterface Size { b: 2 }\ndeclare module "*.svg" {\n  function a(): 1;\n}\n// Written by bun build from ../../src/globals.d.ts\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out/esm", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out/esm/index.d.ts"), "utf8")).toEndWith(`read: () => number;\n`);
    expect(readFileSync(join(String(dir), "out/esm/globals.globals.d.ts"), "utf8")).toBe(
      `export declare const size: number;\nexport interface Size { a: 1 }\n`,
    );
  });

  test("the helper that decodes bytes has no type errors", async () => {
    using dir = tempDir("build-dts-bytes", {
      "tsconfig.json": project["tsconfig.json"],
      "src/a.bin": "a",
      "src/env.d.ts": `declare module "*.bin" { const bytes: Uint8Array; export default bytes }`,
      "src/index.ts": `import a from "./a.bin" with { type: "bytes" };\nexport const size: number = a.length;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out/index.aot.ts"), "utf8")).toContain("__toBinary");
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

  test.each([
    ["exports", "**/*"],
    ["main", "src"],
  ])("builds again when %s leads to the globals it published", async (field, include) => {
    const { exports, ...rest } = JSON.parse(rebuilt["package.json"]);
    using dir = tempDir("build-dts-again-by-name", {
      ...rebuilt,
      "tsconfig.json": JSON.stringify({ ...JSON.parse(rebuilt["tsconfig.json"]), include: [include] }),
      "package.json": JSON.stringify({ ...rest, [field]: exports }),
      "src/plugin.ts": `export type { Shape } from "shapes";\n`,
    });
    symlinkSync(String(dir), join(String(dir), "node_modules/shapes"), "junction");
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

  // Only Linux sizes the stack of the main thread from `ulimit -s`.
  test.skipIf(!isLinux)("does not type check on the main thread, which may have little stack", async () => {
    using dir = tempDir("build-dts-stack", { "index.ts": `class Raw {}\nexport type X = Raw;\n` });
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `ulimit -s 2048 && exec "$0" build ./index.ts --outdir out --dts`, bunExe()],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: expect.stringContaining("index.aot.ts"),
      stderr: "",
      exitCode: 0,
    });
    expect(readFileSync(join(String(dir), "out/index.aot.ts"), "utf8")).toBe(
      `type X = Raw;\ndeclare class Raw {\n}\nexport type { X };\nexport {};\n`,
    );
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

describe.concurrent("bun build --dts with declarationMap", () => {
  const compilerOptions = { ...JSON.parse(project["tsconfig.json"]).compilerOptions, declarationMap: true };
  const tsconfig = JSON.stringify({ compilerOptions });
  const greeter = {
    "tsconfig.json": tsconfig,
    "src/index.ts": "export function greet(name: string): string {\n  return `hello ${name}`;\n}\n",
  };
  const greeterTypes = "export declare function greet(name: string): string;\n";
  const filesIn = (folder: string) => readdirSync(folder, { recursive: true }).map(String).sort();
  /** The declaration file `name` in `out`: its text, and what its map says. */
  const mapped = (dir: string, name: string) => {
    const path = join(dir, "out", name);
    const { map, named, wrong } = readDeclarationMap(path);
    return { text: readFileSync(path, "utf8"), file: map.file, sources: map.sources, named, wrong };
  };

  test.each([
    [[], ["index.aot.ts", "index.d.ts", "index.d.ts.map", "index.js"]],
    [["--no-bundle"], ["index.d.ts", "index.d.ts.map", "index.js"]],
    [["--sourcemap=linked"], ["index.aot.ts", "index.d.ts", "index.d.ts.map", "index.js", "index.js.map"]],
  ])("%j: writes a map beside the declaration file, which names it", async (flags, written) => {
    using dir = tempDir("build-dts-map", greeter);
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", ...flags);
    expect(built.stderr).not.toContain("error");
    expect(filesIn(join(String(dir), "out"))).toEqual(written);
    const declarations = join(String(dir), "out/index.d.ts");
    // As `tsc` writes it: the comment is the last line, and no line break follows.
    expect(readFileSync(declarations, "utf8")).toBe(`${greeterTypes}//# sourceMappingURL=index.d.ts.map`);
    const { map, segments, wrong } = readDeclarationMap(declarations);
    expect(map).toEqual({
      version: 3,
      file: "index.d.ts",
      sourceRoot: "",
      sources: ["../src/index.ts"],
      names: [],
      mappings: expect.any(String),
    });
    // Each name has a segment where it starts and one where it ends. What isn't the source's has one without a
    // source before it, so that it leads nowhere.
    expect(segments).toEqual([
      "0:0 -> 0:0",
      "0:23",
      "0:24 -> 0:16",
      "0:29",
      "0:30 -> 0:22",
      "0:34",
      "0:35",
      "0:36 -> 0:28",
      "0:42",
      "0:44",
      "0:45 -> 0:37",
      "0:51",
    ]);
    expect(wrong).toEqual([]);
    expect(built.exitCode).toBe(0);
  });

  test("without declarationMap, or with it turned off, there is no map", async () => {
    const off = JSON.stringify({ compilerOptions: { ...compilerOptions, declarationMap: false } });
    for (const options of [project["tsconfig.json"], off]) {
      using dir = tempDir("build-dts-no-map", { ...greeter, "tsconfig.json": options });
      const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(filesIn(join(String(dir), "out"))).toEqual(["index.aot.ts", "index.d.ts", "index.js"]);
      expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(greeterTypes);
    }
  });

  test("mapRoot and sourceRoot do not fail the build, and the map does not depend on them", async () => {
    const roots = { ...compilerOptions, sourceMap: true, mapRoot: "maps", sourceRoot: "sources" };
    using dir = tempDir("build-dts-map-root", {
      ...greeter,
      "tsconfig.json": JSON.stringify({ compilerOptions: roots }),
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "out"))).toEqual(["index.aot.ts", "index.d.ts", "index.d.ts.map", "index.js"]);
    expect(mapped(String(dir), "index.d.ts")).toEqual({
      text: `${greeterTypes}//# sourceMappingURL=index.d.ts.map`,
      file: "index.d.ts",
      sources: ["../src/index.ts"],
      named: ["greet 0:24 -> 0:16", "name 0:30 -> 0:22", "string 0:36 -> 0:28", "string 0:45 -> 0:37"],
      wrong: [],
    });
    expect(JSON.parse(readFileSync(join(String(dir), "out/index.d.ts.map"), "utf8")).sourceRoot).toBe("");
  });

  test("each name leads to where the source has it, after all that the build changes in the file", async () => {
    using dir = tempDir("build-dts-map-names", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      // The build adds a line for the global, drops the import of a value, and writes the specifiers again.
      "src/index.ts": `import { join } from "./join";
import type { Shape as Sided } from "./shapes/shape";
import * as shapes from "./shapes/shape";
export type { Sided };
/** Two of them. */
export function over(first: string): string;
export function over(first: number): number;
export function over(first: any): any {
  return join(first, first);
}
export { over as again };
export interface Merged extends Sided { first: number }
export namespace Merged {
  export const first = 1;
}
export class First { constructor(readonly width: number) {} size(): Size { return this; } }
export class Second<in out T> extends First implements Sided { sides = 2; size(): Size { return { width: 2 }; } }
export type Options = {
  retries: number, // how often
  shape?: import("./shapes/shape").Shape
  url: "http://" | \`\${string}//\${Lowercase<string>}\` // no comment starts in it
};
export type Either =
  | First
  | (Second<string> & Merged);
export enum Color { Red, Green = "green" }
export function make(): shapes.Shape { return { sides: 3 }; }
make.version = "1";
export const ünï = "é😀", after: Options = { retries: 1, url: "http://" }, inferred = { retries: 2 };
export default make;
`,
      "src/join.ts": `export function join(first: any, second: any): any {\n  return [first, second];\n}\n`,
      "src/shapes/shape.ts": `export interface Shape { sides: number }\n`,
      "src/theme.ts": `declare global {\n  interface Size { width: number }\n}\nexport const theme = 1;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const index = mapped(String(dir), "index.d.ts");
    expect(index.text).toBe(`/// <reference path="./theme.d.ts" />
import type { Shape as Sided } from "./shapes/shape.js";
import * as shapes from "./shapes/shape.js";
export type { Sided };
/** Two of them. */
export declare function over(first: string): string;
export declare function over(first: number): number;
export { over as again };
export interface Merged extends Sided {
    first: number;
}
export declare namespace Merged {
    const first = 1;
}
export declare class First {
    readonly width: number;
    constructor(width: number);
    size(): Size;
}
export declare class Second<in out T> extends First implements Sided {
    sides: number;
    size(): Size;
}
export type Options = {
    retries: number;
    shape?: import("./shapes/shape.js").Shape;
    url: "http://" | \`\${string}//\${Lowercase<string>}\`;
};
export type Either = First | (Second<string> & Merged);
export declare enum Color {
    Red = 0,
    Green = "green"
}
export declare function make(): shapes.Shape;
export declare namespace make {
    var version: string;
}
export declare const ünï = "\\u00E9\\uD83D\\uDE00", after: Options, inferred: {
    retries: number;
};
export default make;
//# sourceMappingURL=index.d.ts.map`);
    expect(index.wrong).toEqual([]);
    // \`tsc\` 6.0.2 has each of these but \`version\`, and no other name.
    expect(index.named).toEqual([
      // The names that an import and an export declare.
      "Shape 1:14 -> 1:14",
      "as 1:20 -> 1:20",
      "Sided 1:23 -> 1:23",
      "shapes 2:12 -> 2:12",
      "Sided 3:14 -> 3:14",
      // Each overload, and not the first one twice.
      "over 5:24 -> 5:16",
      "first 5:29 -> 5:21",
      "string 5:36 -> 5:28",
      "string 5:45 -> 5:37",
      "over 6:24 -> 6:16",
      "first 6:29 -> 6:21",
      "number 6:36 -> 6:28",
      "number 6:45 -> 6:37",
      "over 7:9 -> 10:9",
      "as 7:14 -> 10:14",
      "again 7:17 -> 10:17",
      // The interface and the namespace of one name, and what the interface extends.
      "Merged 8:17 -> 11:17",
      "Sided 8:32 -> 11:32",
      "first 9:4 -> 11:40",
      "number 9:11 -> 11:47",
      "Merged 11:25 -> 12:17",
      "first 12:10 -> 13:15",
      // The property that a parameter declares, the constructor, and a member that another class has too.
      "First 14:21 -> 15:13",
      "width 15:13 -> 15:42",
      "number 15:20 -> 15:49",
      "constructor 16:4 -> 15:21",
      "width 16:16 -> 15:42",
      "number 16:23 -> 15:49",
      "size 17:4 -> 15:60",
      "Size 17:12 -> 15:68",
      "Second 19:21 -> 16:13",
      "in 19:28 -> 16:20",
      "out 19:31 -> 16:23",
      "T 19:35 -> 16:27",
      "First 19:46 -> 16:38",
      "Sided 19:63 -> 16:55",
      "sides 20:4 -> 16:63",
      "size 21:4 -> 16:74",
      "Size 21:12 -> 16:82",
      // A type that is printed on other lines, with other separators and another specifier. It has strings with a
      // \`//\` in them, and a template.
      "Options 23:12 -> 17:12",
      "retries 24:4 -> 18:2",
      "number 24:13 -> 18:11",
      "shape 25:4 -> 19:2",
      "import 25:12 -> 19:10",
      "Shape 25:40 -> 19:35",
      "url 26:4 -> 20:2",
      "string 26:24 -> 20:22",
      "Lowercase 26:35 -> 20:33",
      "string 26:45 -> 20:43",
      // A union that has a \`|\` before its first member.
      "Either 28:12 -> 22:12",
      "First 28:21 -> 23:4",
      "Second 28:30 -> 24:5",
      "string 28:37 -> 24:12",
      "Merged 28:47 -> 24:22",
      "Color 29:20 -> 25:12",
      "Red 30:4 -> 25:20",
      "Green 31:4 -> 25:25",
      // A function with a property: the namespace has the function's name, and the property is where it's assigned.
      "make 33:24 -> 26:16",
      "shapes 33:32 -> 26:24",
      "Shape 33:39 -> 26:31",
      "make 34:25 -> 26:16",
      "version 35:8 -> 27:5",
      // Columns count UTF-16 code units. The type that is inferred has no names of the source.
      "ünï 37:21 -> 28:13",
      "after 37:49 -> 28:26",
      "Options 37:56 -> 28:33",
      "inferred 37:65 -> 28:75",
      "make 40:15 -> 29:15",
    ]);
    // The line that names the source of a global comes before the comment.
    const theme = mapped(String(dir), "theme.d.ts");
    expect(theme.text).toEndWith(
      "\n// Written by bun build for shapes from ../src/theme.ts\n//# sourceMappingURL=theme.d.ts.map",
    );
    expect({ sources: theme.sources, named: theme.named, wrong: theme.wrong }).toEqual({
      sources: ["../src/theme.ts"],
      named: [
        "global 0:8 -> 0:8",
        "Size 1:14 -> 1:12",
        "width 2:8 -> 1:19",
        "number 2:15 -> 1:26",
        "theme 5:21 -> 3:13",
      ],
      wrong: [],
    });
    const shape = mapped(String(dir), "shapes/shape.d.ts");
    expect({ file: shape.file, sources: shape.sources, named: shape.named, wrong: shape.wrong }).toEqual({
      file: "shape.d.ts",
      sources: ["../../src/shapes/shape.ts"],
      named: ["Shape 0:17 -> 0:17", "sides 1:4 -> 0:25", "number 1:11 -> 0:32"],
      wrong: [],
    });
  });

  test("JavaScript: what an assignment declares leads to the name that is assigned", async () => {
    using dir = tempDir("build-dts-map-javascript", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, allowJs: true, checkJs: true } }),
      "src/lib.js": `/** @typedef {{ retries: number }} Options */
class Widget {
  /** @param {number} width */
  constructor(width) {
    this.width = width;
    /** @type {string} */
    this.label = "w";
  }
}
/** @param {string} name */
function greet(name) {
  return name;
}
greet.loud = true;
exports.greet = greet;
exports.Widget = Widget;
exports.limit = 3;
/** @type {Options} */
exports.options = { retries: 1 };
exports.Gadget = class Named {};
`,
    });
    const built = await bun(String(dir), "build", "./src/lib.js", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(mapped(String(dir), "lib.d.ts")).toEqual({
      text: `export { greet };
export { Widget };
export declare var limit: 3;
export declare var options: Options;
declare namespace _ns {
    export class Named {
    }
}
import _Gadget = _ns.Named;
export { _Gadget as Gadget };
export type Options = {
    retries: number;
};
/** @typedef {{ retries: number }} Options */
declare class Widget {
    width: number;
    /** @type {string} */
    label: string;
    /** @param {number} width */
    constructor(width: number);
}
/** @param {string} name */
declare function greet(name: string): string;
declare namespace greet {
    var loud: boolean;
}
//# sourceMappingURL=lib.d.ts.map`,
      file: "lib.d.ts",
      sources: ["../src/lib.js"],
      // A type that a JSDoc comment has leads nowhere, but for the one of a \`@typedef\`.
      named: [
        "greet 0:9 -> 14:8",
        "Widget 1:9 -> 15:8",
        "limit 2:19 -> 16:8",
        "options 3:19 -> 18:8",
        "Named 5:17 -> 19:23",
        "Gadget 9:20 -> 19:8",
        "Options 10:12 -> 0:35",
        "retries 11:4 -> 0:16",
        "number 11:13 -> 0:25",
        "Widget 14:14 -> 1:6",
        "width 15:4 -> 4:9",
        "label 17:4 -> 6:9",
        "constructor 19:4 -> 3:2",
        "width 19:16 -> 3:14",
        "greet 22:17 -> 10:9",
        "name 22:23 -> 10:15",
        "greet 23:18 -> 10:9",
        "loud 24:8 -> 13:6",
      ],
      wrong: [],
    });
  });

  test("a file that gets another name or another place has a map of that name, which names the source from there", async () => {
    using dir = tempDir("build-dts-map-renamed", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, allowJs: true } }),
      "src/index.ts": `export { inner } from "./types.js";\nexport type { Outer } from "../out/outer";\nexport type { Other } from "../other/module.mjs";\n`,
      "src/types.js": `export const inner = 1;\n`,
      "other/module.mts": `export interface Other { size: 1 }\n`,
      // What an earlier build left there keeps its name, and gets no map.
      "out/outer.d.ts": `export type { Outer } from "./types";\n`,
      "out/types.d.ts": `export type Outer = 2;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(mapped(String(dir), "types-2.d.ts")).toEqual({
      text: "export declare const inner = 1;\n//# sourceMappingURL=types-2.d.ts.map",
      file: "types-2.d.ts",
      sources: ["../src/types.js"],
      named: ["inner 0:21 -> 0:13"],
      wrong: [],
    });
    expect(mapped(String(dir), "_.._/other/module.d.ts")).toEqual({
      text: "export interface Other {\n    size: 1;\n}\n//# sourceMappingURL=module.d.ts.map",
      file: "module.d.ts",
      sources: ["../../../other/module.mts"],
      named: ["Other 0:17 -> 0:17", "size 1:4 -> 0:25", "1 1:10 -> 0:31"],
      wrong: [],
    });
    expect(mapped(String(dir), "index.d.ts")).toMatchObject({
      text: `export { inner } from "./types-2.js";\nexport type { Outer } from "./outer.js";\nexport type { Other } from "./_.._/other/module.js";\n//# sourceMappingURL=index.d.ts.map`,
      named: ["inner 0:9 -> 0:9", "Outer 1:14 -> 1:14", "Other 2:14 -> 2:14"],
      wrong: [],
    });
    expect(filesIn(join(String(dir), "out")).filter(it => it.endsWith(".map"))).toEqual([
      join("_.._", "other", "module.d.ts.map"),
      "index.d.ts.map",
      "types-2.d.ts.map",
    ]);
  });

  test("a declaration file that is not emitted for a source has no map", async () => {
    using dir = tempDir("build-dts-map-none", {
      "tsconfig.json": tsconfig,
      "src/index.ts": `import data from "./data.json";\nexport type { Options } from "./options";\nexport const read = (): typeof data & Size => ({ ...data, width: 1 });\n`,
      "src/options.d.ts": `export interface Options { name: string }\n`,
      "src/globals.d.ts": `interface Size { width: number }\n`,
      "src/data.json": `{ "a": 1 }`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    // The types of the data and of the globals are written for this build, and the other file is a copy.
    const declarations = filesIn(join(String(dir), "out")).filter(it => it.includes(".d."));
    expect(declarations).toEqual([
      "data.json.d.cts",
      "globals.globals.d.ts",
      "index.d.ts",
      "index.d.ts.map",
      "options.d.ts",
    ]);
    const read = (name: string) => readFileSync(join(String(dir), "out", name), "utf8");
    const named = ["data.json.d.cts", "globals.globals.d.ts", "options.d.ts"];
    expect(named.filter(it => read(it).includes("sourceMappingURL"))).toEqual([]);
    // The type of `read` is inferred, so it has no names of the source.
    expect(mapped(String(dir), "index.d.ts")).toMatchObject({
      named: ["data 0:7 -> 0:7", "Options 1:14 -> 1:14", "read 2:21 -> 2:13"],
      wrong: [],
    });
  });

  test("--library: the package has no map, because it has no sources", async () => {
    const manifest = JSON.stringify({ name: "greeter", version: "1.0.0", type: "module" });
    using dir = tempDir("build-dts-map-library", { ...greeter, "package.json": manifest });
    const built = await bun(String(dir), "build", "--library");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist"))).toEqual(["index.aot.ts", "index.d.ts", "index.js", "package.json"]);
    expect(readFileSync(join(String(dir), "dist/index.d.ts"), "utf8")).toBe(greeterTypes);
    const written = JSON.parse(readFileSync(join(String(dir), "dist/package.json"), "utf8"));
    expect(written.files).toEqual(["index.aot.ts", "index.d.ts", "index.js"]);
  });

  test("the next build does not take the file that it wrote for a source", async () => {
    using dir = tempDir("build-dts-map-again", {
      "tsconfig.json": tsconfig,
      "src/index.ts": `declare global {\n  const VERSION: string;\n}\nexport const read = (): string => VERSION;\n`,
    });
    const build = () => bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    const first = await build();
    expect({ stderr: first.stderr, exitCode: first.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const written = () =>
      ["index.d.ts", "index.d.ts.map"].map(it => readFileSync(join(String(dir), "out", it), "utf8"));
    const before = written();
    expect(before[0]).toEndWith("// Written by bun build from ../src/index.ts\n//# sourceMappingURL=index.d.ts.map");
    // The configuration file includes `out`, where `VERSION` is declared again.
    const second = await build();
    expect({ stderr: second.stderr, exitCode: second.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(written()).toEqual(before);
  });
});
