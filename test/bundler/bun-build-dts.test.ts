import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { dirname, join, relative } from "path";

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

  // Two modules declare `helper`, so the bundle renames one of them. Only a source map for other tools has `names`,
  // and only that one follows the `sourceMappingURL` comment of dep.js.
  const withSourceMaps = {
    ...project,
    "src/index.ts": `import { a } from "./a";
import { b } from "./b";
import { dep } from "./dep.js";
export const sum: number = a() + b() + dep();
`,
    "src/a.ts": `const helper = (): number => 1;
export const a = (): number => helper();
`,
    "src/b.ts": `const helper = (): number => 2;
export const b = (): number => helper();
`,
    "src/index.js": `import { a } from "./a.js";
import { b } from "./b.js";
import { dep } from "./dep.js";
export const sum = a() + b() + dep();
`,
    "src/a.js": `const helper = () => 1;
export const a = () => helper();
`,
    "src/b.js": `const helper = () => 2;
export const b = () => helper();
`,
    "src/dep.js": `export function dep() {
  return 3;
}
//# sourceMappingURL=dep.js.map
`,
    "src/dep.d.ts": `export declare function dep(): number;\n`,
    "src/dep.js.map": JSON.stringify({
      version: 3,
      sources: ["dep.source.js"],
      sourcesContent: ["export function dep() {\n  return 3;\n}\n"],
      names: [],
      mappings: "AAAA;AACA;AACA",
    }),
    // A source map for other tools has `#` as `%23` in `sources`.
    "src/pa#ge.css": `body { color: red }\n`,
    "src/mapped.css": `a { color: blue }\n/*# sourceMappingURL=mapped.css.map */\n`,
    "src/mapped.css.map": JSON.stringify({
      version: 3,
      sources: ["mapped.scss"],
      sourcesContent: ["a { color: blue }\n"],
      names: [],
      mappings: "AAAA",
    }),
  };
  const filesIn = (dir: string, folder: string) =>
    readdirSync(join(dir, folder), { recursive: true }).map(String).sort();
  const skipped = (option: string) =>
    `warn: the .aot.ts files that --aot compiles a package from are left out: they do not support ${option} yet\n`;

  test.each(["linked", "external", "inline"])(
    "--no-bundle --sourcemap=%s writes the source maps that it writes without --dts",
    async sourcemap => {
      using dir = tempDir("build-dts-no-bundle-sourcemap", withSourceMaps);
      const root = String(dir);
      const entryPoints = ["./src/index.ts", "./src/pa#ge.css", "./src/mapped.css"];
      const args = ["build", ...entryPoints, "--no-bundle", `--sourcemap=${sourcemap}`, "--input-sourcemaps"];
      const [plain, built] = await Promise.all([
        bun(root, ...args, "--outdir", "plain"),
        bun(root, ...args, "--outdir", "out", "--dts"),
      ]);
      expect(built.stderr).toBe(skipped("--no-bundle"));
      const written = filesIn(root, "plain");
      expect(written).toEqual(
        sourcemap === "inline"
          ? ["index.js", "mapped.css", "pa#ge.css"]
          : ["index.js", "index.js.map", "mapped.css", "mapped.css.map", "pa#ge.css", "pa#ge.css.map"],
      );
      expect(filesIn(root, "out")).toEqual(["index.d.ts", ...written]);
      const read = (folder: string, name: string) => readFileSync(join(root, folder, name), "utf8");
      expect(Object.fromEntries(written.map(name => [name, read("out", name)]))).toEqual(
        Object.fromEntries(written.map(name => [name, read("plain", name)])),
      );
      expect(read("out", "index.js").includes("//# sourceMappingURL=")).toBe(sourcemap !== "external");
      expect({ plain: plain.exitCode, built: built.exitCode }).toEqual({ plain: 0, built: 0 });
    },
  );

  test("a stylesheet gets the source map that it gets without --dts", async () => {
    using dir = tempDir("build-dts-css-sourcemap", withSourceMaps);
    const root = String(dir);
    const args = ["build", "./src/index.ts", "./src/pa#ge.css", "./src/mapped.css"];
    const sourceMaps = ["--sourcemap=linked", "--input-sourcemaps"];
    const [plain, built, withoutSourceMaps] = await Promise.all([
      bun(root, ...args, ...sourceMaps, "--outdir", "plain"),
      bun(root, ...args, ...sourceMaps, "--outdir", "out", "--dts"),
      bun(root, ...args, "--outdir", "typed", "--dts"),
    ]);
    expect({ built: built.stderr, withoutSourceMaps: withoutSourceMaps.stderr }).toEqual({
      built: "",
      withoutSourceMaps: "",
    });
    const typed = ["a.d.ts", "b.d.ts", "index.aot.ts", "index.d.ts", "index.js", "mapped.css", "pa#ge.css"];
    expect(filesIn(root, "typed")).toEqual(typed);
    expect(filesIn(root, "out")).toEqual([...typed, "index.js.map", "mapped.css.map", "pa#ge.css.map"].sort());
    const read = (name: string) => readFileSync(join(root, name), "utf8");
    for (const name of ["pa#ge.css", "pa#ge.css.map", "mapped.css", "mapped.css.map"]) {
      expect({ name, text: read(`out/${name}`) }).toEqual({ name, text: read(`plain/${name}`) });
    }
    expect(JSON.parse(read("out/pa#ge.css.map")).sources).toEqual(["../src/pa%23ge.css"]);
    expect(JSON.parse(read("out/mapped.css.map")).sources).toEqual(["../src/mapped.scss"]);
    expect(read("out/pa#ge.css")).toContain("/*# sourceMappingURL=pa%23ge.css.map */");
    expect(read("typed/pa#ge.css")).not.toContain("sourceMappingURL");
    // The .aot.ts file is made from the source map of the JavaScript, whether it was asked for or not.
    const withoutComments = (text: string) => text.replace(/^\/\/# (debugId|sourceMappingURL)=.*\n/gm, "").trimEnd();
    expect(withoutComments(read("out/index.aot.ts"))).toBe(withoutComments(read("typed/index.aot.ts")));
    expect({ plain: plain.exitCode, built: built.exitCode, withoutSourceMaps: withoutSourceMaps.exitCode }).toEqual({
      plain: 0,
      built: 0,
      withoutSourceMaps: 0,
    });
  });

  test.each([
    ["--format=cjs", "./src/index.ts", skipped("--format other than esm"), "--sourcemap=external"],
    ["--format=iife", "./src/index.ts", skipped("--format other than esm"), "--sourcemap=external"],
    ["--sourcemap=inline", "./src/index.ts", skipped("--sourcemap=inline")],
    ["--sourcemap=external", "./src/index.js", ""],
  ])(
    "%s %s: the source map of a bundle without an .aot.ts file is for other tools",
    async (flag, entry, stderr, ...flags) => {
      using dir = tempDir("build-dts-skipped-sourcemap", withSourceMaps);
      const root = String(dir);
      const built = await bun(root, "build", entry, "--outdir", "out", "--dts", "--input-sourcemaps", flag, ...flags);
      expect(built.stderr).toBe(stderr);
      const inline = readFileSync(join(root, "out/index.js"), "utf8").match(
        /^\/\/# sourceMappingURL=data:application\/json;base64,(.+)$/m,
      );
      const map = JSON.parse(
        flag === "--sourcemap=inline"
          ? Buffer.from(inline![1], "base64").toString()
          : readFileSync(join(root, "out/index.js.map"), "utf8"),
      );
      expect({ names: map.names, followsInputSourceMap: map.sources.includes("../src/dep.source.js") }).toEqual({
        names: ["helper"],
        followsInputSourceMap: true,
      });
      expect(filesIn(root, "out")).not.toContain("index.aot.ts");
      expect(built.exitCode).toBe(0);
    },
  );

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

  // tsc does not check these files, so its declaration emit is the first to ask for their types. A type that leads back
  // to itself is then `any`, with no error.
  describe("a file that is not checked", () => {
    const node = `export function node() {\n  return { next: node, self: node() };\n}\n`;
    const tsconfig = (compilerOptions: object = {}) =>
      JSON.stringify({
        compilerOptions: { ...JSON.parse(project["tsconfig.json"]).compilerOptions, ...compilerOptions },
      });

    test.each([
      ["JavaScript with // @ts-nocheck", "index.js", { allowJs: true, checkJs: true }, `// @ts-nocheck\n${node}`],
      ["JavaScript without checkJs", "index.js", { allowJs: true, checkJs: false }, node],
    ])("%s: a function that returns itself returns any", async (_, entry, compilerOptions, source) => {
      using dir = tempDir("build-dts-unchecked", {
        "tsconfig.json": tsconfig(compilerOptions),
        [`src/${entry}`]: source,
      });
      const built = await bun(String(dir), "build", `./src/${entry}`, "--outdir", "out", "--dts");
      expect(built.stderr).toBe("");
      expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe("export declare function node(): any;\n");
      expect(built.exitCode).toBe(0);
    });

    test("two variables that hold each other are any", async () => {
      using dir = tempDir("build-dts-unchecked-variables", {
        "tsconfig.json": tsconfig(),
        "src/index.ts": `// @ts-nocheck\nexport let p = { q: r };\nexport let r = { s: p };\n`,
      });
      const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
      expect(built.stderr).toBe("");
      expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(
        "export declare let p: any;\nexport declare let r: any;\n",
      );
      expect(built.exitCode).toBe(0);
    });

    test("bun check -b reads the types that tsc writes for it", async () => {
      const composite = { composite: true, declaration: true, outDir: "dist", rootDir: ".", lib: ["es5"] };
      using dir = tempDir("check-build-unchecked", {
        "tsconfig.json": `{ "files": [], "references": [{ "path": "./lib" }, { "path": "./app" }] }`,
        "lib/tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig(composite)), include: ["*.ts"] }),
        "lib/index.ts": `// @ts-nocheck\n${node}`,
        "app/tsconfig.json": JSON.stringify({
          ...JSON.parse(tsconfig({ noEmit: true, lib: ["es5"] })),
          include: ["*.ts"],
          references: [{ path: "../lib" }],
        }),
        "app/main.ts": `import { node } from "../lib/index";\nexport const s: string = node();\n`,
      });
      const checked = await bun(String(dir), "check", "-b");
      expect(checked.stdout + checked.stderr).not.toContain("TS2322");
      expect(checked.exitCode).toBe(0);
    });

    // The file that is checked is not the first to ask: its own check still reports the type that leads back to itself.
    test.each([
      ["calls a function of a file that is checked", `return f();`, `return { next: f, self: f() };`],
      ["is in a cycle with a file that is checked", `return { f: f() };`, `return { next: f, g: g() };`],
    ])("a file that %s does not hide the error of that file", async (_, unchecked, checked) => {
      using dir = tempDir("build-dts-unchecked-imports", {
        "tsconfig.json": tsconfig(),
        "src/index.ts": `// @ts-nocheck\nimport { f } from "./b";\nexport function g() {\n  ${unchecked}\n}\n`,
        "src/b.ts": `import { g } from "./index";\nexport function f() {\n  ${checked}\n}\n`,
      });
      const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
      expect(built.stderr).toContain("TS7023: 'f' implicitly has return type 'any'");
      expect(built.stderr).toContain("src/b.ts:2:17");
      expect(built.exitCode).toBe(1);
    });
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

  test.each([
    ["--minify-identifiers", "--minify-identifiers", ["index.d.ts", "index.js", "join.d.ts"]],
    ["--format=cjs", "--format other than esm", ["index.d.ts", "index.js", "join.d.ts"]],
    ["--no-bundle", "--no-bundle", ["index.d.ts", "index.js"]],
    ["--sourcemap=inline", "--sourcemap=inline", ["index.d.ts", "index.js", "join.d.ts"]],
  ])("%s: the declaration files, and a warning about the rest", async (flag, named, written) => {
    using dir = tempDir("build-dts-left-out", project);
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", flag);
    expect(built.stderr).toBe(noTypedFiles.replace("--minify-identifiers", named));
    expect(readdirSync(join(String(dir), "out")).sort()).toEqual(written);
    expect(built.exitCode).toBe(0);
  });

  test.each(["external", "linked"])("--sourcemap=%s: the source map is kept", async kind => {
    using dir = tempDir("build-dts-sourcemap", project);
    const flags = ["--outdir", "out", "--dts", `--sourcemap=${kind}`];
    const built = await bun(String(dir), "build", "./src/index.ts", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readdirSync(join(String(dir), "out")).sort()).toEqual([
      "index.aot.ts",
      "index.d.ts",
      "index.js",
      "index.js.map",
      "join.d.ts",
    ]);
    expect(readFileSync(join(String(dir), "out/index.js"), "utf8")).toContain("//# debugId=");
  });

  describe("--no-dts-aot", () => {
    const filesOf = (out: string) =>
      Object.fromEntries(readdirSync(out).map(name => [name, readFileSync(join(out, name), "utf8")]));

    test.each([
      [[], ["index.d.ts", "index.js", "join.d.ts"]],
      [["--minify"], ["index.d.ts", "index.js", "join.d.ts"]],
      [["--format=cjs"], ["index.d.ts", "index.js", "join.d.ts"]],
      [["--no-bundle"], ["index.d.ts", "index.js"]],
      [["--sourcemap=inline"], ["index.d.ts", "index.js", "join.d.ts"]],
    ])("%j: the bundle and its declaration files, and no warning", async (flags, written) => {
      using dir = tempDir("build-dts-only", project);
      const args = ["build", "./src/index.ts", "--dts", ...flags];
      const built = await bun(String(dir), ...args, "--outdir", "out", "--no-dts-aot");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      const only = filesOf(join(String(dir), "out"));
      expect(Object.keys(only).sort()).toEqual(written);

      // Every file is the one that --dts alone writes.
      expect((await bun(String(dir), ...args, "--outdir", "all")).exitCode).toBe(0);
      const all = filesOf(join(String(dir), "all"));
      expect(only).toEqual(Object.fromEntries(written.map(name => [name, all[name]])));
    });

    test.each(["external", "linked"])("--sourcemap=%s: the source map is for other tools", async sourcemap => {
      using dir = tempDir("build-dts-only-sourcemap", withSourceMaps);
      const root = String(dir);
      const flags = ["--dts", "--no-dts-aot", `--sourcemap=${sourcemap}`, "--input-sourcemaps"];
      const built = await bun(root, "build", "./src/index.ts", "./src/pa#ge.css", "--outdir", "out", ...flags);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(filesIn(root, "out")).toEqual(
        ["a.d.ts", "b.d.ts", "index.d.ts", "index.js", "index.js.map", "pa#ge.css", "pa#ge.css.map"].sort(),
      );
      const map = JSON.parse(readFileSync(join(root, "out/index.js.map"), "utf8"));
      expect({ names: map.names, followsInputSourceMap: map.sources.includes("../src/dep.source.js") }).toEqual({
        names: ["helper"],
        followsInputSourceMap: true,
      });
    });

    test("--no-bundle --sourcemap=external writes the source maps that it writes without --dts", async () => {
      using dir = tempDir("build-dts-only-no-bundle-sourcemap", withSourceMaps);
      const root = String(dir);
      const args = ["build", "./src/index.ts", "./src/pa#ge.css", "--no-bundle", "--sourcemap=external"];
      const [plain, built] = await Promise.all([
        bun(root, ...args, "--outdir", "plain"),
        bun(root, ...args, "--outdir", "out", "--dts", "--no-dts-aot"),
      ]);
      expect(built.stderr).toBe("");
      const written = ["index.js", "index.js.map", "pa#ge.css", "pa#ge.css.map"];
      expect(filesIn(root, "out")).toEqual(["index.d.ts", ...written]);
      const read = (folder: string, name: string) => readFileSync(join(root, folder, name), "utf8");
      expect(Object.fromEntries(written.map(name => [name, read("out", name)]))).toEqual(
        Object.fromEntries(written.map(name => [name, read("plain", name)])),
      );
      expect({ plain: plain.exitCode, built: built.exitCode }).toEqual({ plain: 0, built: 0 });
    });

    test("no warning about the compilerOptions that only the .aot.ts files are checked under", async () => {
      using dir = tempDir("build-dts-only-options", {
        ...project,
        "tsconfig.json": JSON.stringify({
          compilerOptions: { strictNullChecks: false, noUncheckedIndexedAccess: true, types: [] },
        }),
      });
      const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", "--no-dts-aot");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(readdirSync(join(String(dir), "out")).sort()).toEqual(["index.d.ts", "index.js", "join.d.ts"]);
    });

    test("a type error fails the build", async () => {
      using dir = tempDir("build-dts-only-error", {
        ...project,
        "src/join.ts": project["src/join.ts"].replace("): string", "): number"),
      });
      const args = ["build", "./src/index.ts", "--outdir", "out", "--dts"];
      const built = await bun(String(dir), ...args, "--no-dts-aot");
      expect(built.stderr).toContain("TS2322");
      expect(built.stderr).toBe((await bun(String(dir), ...args)).stderr);
      expect(built.exitCode).toBe(1);
    });

    test("needs --dts", async () => {
      using dir = tempDir("build-dts-only-refused", project);
      expect(await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--no-dts-aot")).toEqual({
        stdout: "",
        stderr: "error: --no-dts-aot requires --dts\n",
        exitCode: 1,
      });
      expect(readdirSync(String(dir)).sort()).toEqual(["package.json", "src", "tsconfig.json"]);
    });

    test("--library writes a package without the aot condition", async () => {
      using dir = tempDir("build-dts-only-library", project);
      const built = await bun(String(dir), "build", "--library", "./src/index.ts", "--no-dts-aot");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      const dist = join(String(dir), "dist");
      expect(readdirSync(dist).sort()).toEqual(["index.d.ts", "index.js", "join.d.ts", "package.json"]);
      expect(JSON.parse(readFileSync(join(dist, "package.json"), "utf8")).exports["."]).toEqual({
        types: "./index.d.ts",
        default: "./index.js",
      });
    });
  });

  // The checker does not check these files. What it writes for them must not depend on the .aot.ts files.
  describe.each([
    ["// @ts-nocheck", {}],
    ["tsconfig noCheck", { noCheck: true }],
  ])("a file with %s", (kind, compilerOptions) => {
    const unchecked = {
      "package.json": project["package.json"],
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(project["tsconfig.json"]).compilerOptions, ...compilerOptions },
      }),
      "src/index.ts": `${kind.startsWith("//") ? kind + "\n" : ""}export function node() {
  return { next: node, self: node() };
}
`,
    };
    test.each([[[]], [["--no-dts-aot"]], [["--format=cjs"]], [["--minify-identifiers"]], [["--no-bundle"]]])(
      "--dts %j writes the types that tsc writes",
      async flags => {
        using dir = tempDir("build-dts-unchecked", unchecked);
        const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", ...flags);
        expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(
          "export declare function node(): any;\n",
        );
        expect(built.exitCode).toBe(0);
      },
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
