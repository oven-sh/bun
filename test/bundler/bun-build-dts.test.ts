import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";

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
    expect(["options.d.ts", "other.d.ts", "script.d.mts"].map(read)).toEqual([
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
      [`${earlier}/globals.d.ts`]: `declare const size: string;\ninterface Size { b: 2 }\ndeclare module "*.svg" {\n  function a(): 1;\n}\n// Generated from ../../src/globals.d.ts\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out/esm", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out/esm/index.d.ts"), "utf8")).toEndWith(`read: () => number;\n`);
    expect(readFileSync(join(String(dir), "out/esm/_.svg.d.ts"), "utf8")).toBe(
      `export function a(): Size;\ndeclare interface Size { a: 1 }\nexport {};\n`,
    );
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
      "\n// Generated from ../src/index.ts\n",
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
// Generated from ${source}
`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", "--minify");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: noTypedFiles, exitCode: 0 });
  });

  test.each([
    ["by hand", ""],
    ["for another project", "// Generated from ../other/env.d.ts\n"],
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
