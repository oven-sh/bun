import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { bunEnv, bunExe, isCI, isRoot, isWindows, normalizeBunSnapshot, tempDir } from "harness";
import { dirname, extname, join, sep } from "path";

async function run(cwd: string, cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: { ...bunEnv, NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const bun = (cwd: string, ...args: string[]) => run(cwd, [bunExe(), ...args]);
const text = (path: string) => readFileSync(path, "utf8");
const json = (path: string) => JSON.parse(text(path));
const filesIn = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry =>
      join(entry.parentPath, entry.name)
        .slice(folder.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort();

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    module: "esnext",
    moduleResolution: "bundler",
    target: "esnext",
    types: [],
    lib: ["esnext"],
    skipLibCheck: false,
    noEmit: true,
  },
});

const sources = {
  "tsconfig.json": tsconfig,
  "src/index.ts": `import { area } from "./area";
export interface Shape {
  kind: "circle" | "square";
  size: number;
}
export class Canvas {
  #shapes: Shape[] = [];
  add(shape: Shape): this {
    this.#shapes.push(shape);
    return this;
  }
  total(): number {
    let sum = 0;
    for (const shape of this.#shapes) sum += area(shape);
    return sum;
  }
}
export { area };
`,
  "src/area.ts": `import type { Shape } from "./index";
export function area(shape: Shape): number {
  return shape.kind === "circle" ? Math.PI * shape.size ** 2 : shape.size ** 2;
}
`,
  "src/extra.ts": `import { area } from "./area";
export function double(size: number): number {
  return 2 * area({ kind: "square", size });
}
`,
};

const packageJson = {
  name: "@acme/shapes",
  version: "1.2.3",
  description: "Shapes",
  keywords: ["shape"],
  license: "MIT",
  author: { name: "Acme" },
  repository: { type: "git", url: "https://example.com/shapes.git" },
  private: true,
  type: "commonjs",
  main: "dist/index.js",
  types: "dist/index.d.ts",
  files: ["dist"],
  scripts: { build: "bun build --library" },
  workspaces: ["packages/*"],
  sideEffects: false,
  engines: { node: ">=18" },
  dependencies: { "left-pad": "^1.3.0" },
  peerDependencies: { react: ">=18" },
  peerDependenciesMeta: { react: { optional: true } },
  devDependencies: { typescript: "^5" },
  publishConfig: { access: "public" },
};

const conditions = (stem: string) => ({
  aot: `./${stem}.aot.ts`,
  types: `./${stem}.d.ts`,
  default: `./${stem}.js`,
});
const untypedConditions = (stem: string) => ({ types: `./${stem}.d.ts`, default: `./${stem}.js` });
const NO_TYPED_FILES_WITHOUT_ESM =
  "warn: the .aot.ts files that --aot compiles a package from are left out: they do not support --format other than esm yet\n";
const NO_TYPED_FILES_WITHOUT_BUNDLING =
  "warn: the .aot.ts files that --aot compiles a package from are left out: they do not support --no-bundle yet\n";
const writtenForTypes = (source: string) =>
  `// Written by bun build, for the types that name it, for shapes from ../src/${source}\n`;

describe.concurrent("bun build --library", () => {
  test("writes JavaScript, declaration files and a package.json into dist", async () => {
    using dir = tempDir("library", {
      ...sources,
      "package.json": JSON.stringify(packageJson),
      "README.md": "# Shapes\n",
      "LICENSE": "MIT\n",
      "NOTES.md": "",
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    const dist = join(String(dir), "dist");
    expect(filesIn(dist)).toEqual([
      "LICENSE",
      "README.md",
      "area.d.ts",
      "index.aot.ts",
      "index.d.ts",
      "index.js",
      "package.json",
    ]);
    const table = built.stdout.split("\n").filter(line => / \(.+\)$/.test(line));
    expect(table.map(line => line.trim().split(" ")[0]).sort()).toEqual(filesIn(dist));
    expect([...new Set(table.map(line => line.search(/\d/)))]).toHaveLength(1);
    expect(table.filter(line => line.endsWith("(declaration)")).map(line => line.trim().split(" ")[0])).toEqual([
      "area.d.ts",
      "index.d.ts",
    ]);
    expect(json(join(dist, "package.json"))).toEqual({
      name: "@acme/shapes",
      version: "1.2.3",
      description: "Shapes",
      keywords: ["shape"],
      license: "MIT",
      author: { name: "Acme" },
      repository: { type: "git", url: "https://example.com/shapes.git" },
      type: "module",
      main: "./index.js",
      module: "./index.js",
      types: "./index.d.ts",
      exports: { ".": conditions("index"), "./package.json": "./package.json" },
      compilerOptions: { strict: true, lib: ["esnext"] },
      files: ["LICENSE", "README.md", "area.d.ts", "index.aot.ts", "index.d.ts", "index.js"],
      sideEffects: false,
      engines: { node: ">=18" },
      dependencies: { "left-pad": "^1.3.0" },
      peerDependencies: { react: ">=18" },
      peerDependenciesMeta: { react: { optional: true } },
      publishConfig: { access: "public" },
    });
    expect(Object.keys(json(join(dist, "package.json")).exports["."])).toEqual(["aot", "types", "default"]);
    expect(json(join(String(dir), "package.json"))).toEqual(packageJson);
    expect(readFileSync(join(dist, "package.json"), "utf8")).toStartWith('{\n  "name": "@acme/shapes",\n');
    expect(readFileSync(join(dist, "package.json"), "utf8")).toEndWith("}\n");
    const packed = await bun(dist, "pm", "pack", "--dry-run");
    expect([...packed.stdout.matchAll(/^packed \S+ (.+)$/gm)].map(match => match[1]).sort()).toEqual(filesIn(dist));
  });

  test("without a package.json, the package is named after the folder", async () => {
    using dir = tempDir("library-unnamed", { "My Shapes!/x": "" });
    const project = join(String(dir), "My Shapes!");
    for (const [path, text] of Object.entries(sources)) await Bun.write(join(project, path), text);
    const built = await bun(project, "build", "--library", "src/index.ts", "--outdir", "out");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    expect(json(join(project, "out/package.json"))).toEqual({
      name: "my-shapes-",
      version: "0.0.0",
      type: "module",
      main: "./index.js",
      module: "./index.js",
      types: "./index.d.ts",
      exports: { ".": conditions("index"), "./package.json": "./package.json" },
      compilerOptions: { strict: true, lib: ["esnext"] },
      files: ["area.d.ts", "index.aot.ts", "index.d.ts", "index.js"],
    });
    expect(existsSync(join(project, "package.json"))).toBe(false);
  });

  test("one entry in exports for each entry point", async () => {
    using dir = tempDir("library-entry-points", {
      ...sources,
      "src/tools/index.ts": `export const tool: string = "hammer";\n`,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "src/extra.ts", "src/tools/index.ts");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    const written = json(join(String(dir), "dist/package.json"));
    expect(written.exports).toEqual({
      ".": conditions("index"),
      "./extra": conditions("extra"),
      "./tools": conditions("tools/index"),
      "./package.json": "./package.json",
    });
    expect({ main: written.main, module: written.module, types: written.types }).toEqual({
      main: "./index.js",
      module: "./index.js",
      types: "./index.d.ts",
    });
  });

  const where = {
    "src/where/browser.ts": `export const where: string = "browser";\n`,
    "src/where/server.ts": `export const where: string = "server";\n`,
  };

  test("without an entry point, the TypeScript files that exports points at are built, under their names and conditions", async () => {
    using dir = tempDir("library-exports-of-sources", {
      ...sources,
      ...where,
      "package.json": JSON.stringify({
        name: "shapes",
        version: "1.0.0",
        exports: {
          ".": {
            bun: "./src/index.ts",
            types: "./dist/index.d.ts",
            import: "./dist/index.js",
            require: "./dist/index.cjs",
          },
          "./more": "./src/extra.ts",
          "./where": {
            browser: "./src/where/browser.ts",
            worker: { import: "./lib/worker.mjs", require: "./lib/worker.cjs" },
            default: "./src/where/server.ts",
          },
          "./package.json": "./package.json",
        },
      }),
      "app/app.mjs": `import { where } from "shapes/where";\nimport { double } from "shapes/more";\nconsole.log(where, double(2));\n`,
    });
    const built = await bun(String(dir), "build", "--library");
    expect(built.stderr.split("\n").filter(line => line !== "")).toEqual([
      `warn: dist/package.json has no "require" condition for ".", because this build doesn't write ./dist/index.cjs`,
      `warn: dist/package.json is missing 2 conditions for "./where" (the first is "worker" > "import"), because this build doesn't write ./lib/worker.mjs`,
    ]);
    expect(built.exitCode).toBe(0);
    const written = json(join(String(dir), "dist/package.json"));
    expect(written.exports).toEqual({
      ".": conditions("index"),
      "./more": conditions("extra"),
      "./where": { browser: conditions("where/browser"), default: conditions("where/server") },
      "./package.json": "./package.json",
    });
    expect({ main: written.main, module: written.module, types: written.types }).toEqual({
      main: "./index.js",
      module: "./index.js",
      types: "./index.d.ts",
    });
    cpSync(join(String(dir), "dist"), join(String(dir), "app/node_modules/shapes"), { recursive: true });
    expect(await bun(join(String(dir), "app"), "app.mjs")).toEqual({ stdout: "server 8\n", stderr: "", exitCode: 0 });
    expect(await bun(join(String(dir), "app"), "--conditions=browser", "app.mjs")).toEqual({
      stdout: "browser 8\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("exports that is one path", async () => {
    using dir = tempDir("library-exports-is-a-path", {
      ...sources,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: "./src/extra.ts" }),
    });
    const built = await bun(String(dir), "build", "--library");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ".": conditions("extra"),
      "./package.json": "./package.json",
    });
  });

  test("--no-bundle: a package that imports itself by name finds the file that its own conditions choose", async () => {
    using dir = tempDir("library-imports-itself", {
      "tsconfig.json": tsconfig,
      ...where,
      "src/index.ts": `import { where } from "shapes/where";\nexport const place: string = "on the " + where;\n`,
      "package.json": JSON.stringify({
        name: "shapes",
        version: "1.0.0",
        exports: {
          ".": "./src/index.ts",
          "./where": { browser: "./src/where/browser.ts", default: "./src/where/server.ts" },
        },
      }),
      "app/app.mjs": `import { place } from "shapes";\nconsole.log(place);\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--no-bundle");
    expect(built.stderr).toBe(NO_TYPED_FILES_WITHOUT_BUNDLING);
    expect(built.exitCode).toBe(0);
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ".": untypedConditions("index"),
      "./where": { browser: untypedConditions("where/browser"), default: untypedConditions("where/server") },
      "./package.json": "./package.json",
    });
    cpSync(join(String(dir), "dist"), join(String(dir), "app/node_modules/shapes"), { recursive: true });
    expect(await bun(join(String(dir), "app"), "app.mjs")).toEqual({
      stdout: "on the server\n",
      stderr: "",
      exitCode: 0,
    });
    expect(await bun(join(String(dir), "app"), "--conditions=browser", "app.mjs")).toEqual({
      stdout: "on the browser\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--no-bundle: every file is an entry point", async () => {
    using dir = tempDir("library-no-bundle", {
      ...sources,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
    });
    const built = await bun(
      String(dir),
      "build",
      "--library",
      "--no-bundle",
      "src/index.ts",
      "src/area.ts",
      "src/extra.ts",
    );
    expect(built.stderr).toBe(NO_TYPED_FILES_WITHOUT_BUNDLING);
    expect(built.exitCode).toBe(0);
    expect(filesIn(join(String(dir), "dist"))).toEqual([
      "area.d.ts",
      "area.js",
      "extra.d.ts",
      "extra.js",
      "index.d.ts",
      "index.js",
      "package.json",
    ]);
    const written = json(join(String(dir), "dist/package.json"));
    expect(written.exports).toEqual({
      ".": untypedConditions("index"),
      "./area": untypedConditions("area"),
      "./extra": untypedConditions("extra"),
      "./package.json": "./package.json",
    });
    expect(written.main).toBe("./index.js");
  });

  test("the declaration files name the files they import, and the package has every one of them", async () => {
    using dir = tempDir("library-declaration-imports", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `/// <reference path="./globals.d.ts" preserve="true" />
import type { Options } from "./options";
import data from "./data.json";
import "./style.css";
export { make } from "./make";
export type { Options };
export type Data = typeof data;
export const name: string = data.name;
export const size: GlobalSize = 1;
`,
      "src/css.d.ts": `declare module "*.css";
`,
      // A declaration file that the project wrote by hand, which imports another one.
      "src/options.d.ts": `import type { Unit } from "./unit";
export interface Options { unit: Unit }
`,
      "src/unit.d.ts": `export type Unit = "cm" | "in";
`,
      "src/globals.d.ts": `declare type GlobalSize = number;
`,
      "src/make.ts": `import type { Options } from "./options";
export function make(options: Options): string {
  return options.unit;
}
`,
      "src/data.json": JSON.stringify({ name: "shapes" }),
      "src/style.css": "a { color: red }\n",
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const dist = join(String(dir), "dist");
    expect(filesIn(dist)).toEqual([
      "data.json.d.ts",
      "globals.d.ts",
      "index.aot.ts",
      "index.css",
      "index.css.d.ts",
      "index.d.ts",
      "index.js",
      "make.d.ts",
      "options.d.ts",
      "package.json",
      "unit.d.ts",
    ]);
    const read = (name: string) => readFileSync(join(dist, name), "utf8");
    // A reference names a declaration file; an import names the JavaScript file beside one.
    expect(read("index.d.ts")).toBe(`/// <reference path="./globals.d.ts" preserve="true" />
import type { Options } from "./options.js";
import data from "./data.json.js";
export { make } from "./make.js";
export type { Options };
export type Data = typeof data;
export declare const name: string;
export declare const size: GlobalSize;
`);
    expect(read("options.d.ts")).toBe(`import type { Unit } from "./unit.js";
export interface Options { unit: Unit }
`);
    expect(read("data.json.d.ts")).toBe(`declare const value: {
    name: string;
};
export default value;
`);
    expect(json(join(dist, "package.json")).files).toContain("data.json.d.ts");
  });

  test("a declaration file that nothing imports is left out", async () => {
    using dir = tempDir("library-declaration-unused", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export const size: number = 1;
`,
      "src/unused.d.ts": `export type Unused = number;
`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist"))).toEqual(["index.aot.ts", "index.d.ts", "index.js", "package.json"]);
  });

  test("--format=cjs: the JavaScript names the exports that only the declaration file knows", async () => {
    using dir = tempDir("library-commonjs-export-names", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, module: "commonjs", moduleResolution: "bundler" },
      }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      // `module.exports = twice` leaves `factor` where nothing in the JavaScript names it.
      "src/index.ts": `function twice(n: number): number {
  return n * 2;
}
namespace twice {
  export const factor = 2;
}
export = twice;
`,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs", "src/index.ts");
    expect(built.stderr).toBe(NO_TYPED_FILES_WITHOUT_ESM);
    expect(built.exitCode).toBe(0);
    const javascript = readFileSync(join(String(dir), "dist/index.js"), "utf8");
    expect(javascript).toEndWith(
      `module.exports = twice;\n// Annotate the CommonJS export names for ESM import in node:\n0 && (exports.factor = null);\n`,
    );
  });

  test("--format=cjs: the JavaScript names the exports of the hand-written .d.ts beside it", async () => {
    using dir = tempDir("library-commonjs-hand-written-names", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/old.js": `function install(exported) {\n  exported.old = 1;\n}\ninstall(module.exports);\n`,
      "src/old.d.ts": `export declare const old: number;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs", "src/old.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "dist/old.js"), "utf8")).toEndWith(`\n0 && (exports.old = null);\n`);
  });

  test("--format=cjs: the JavaScript does not name what export type * exports", async () => {
    using dir = tempDir("library-commonjs-type-star", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export * from "./old.cjs";\nexport type * from "./types";\n`,
      "src/old.cjs": `exports.old = 1;\n`,
      "src/old.d.cts": `export declare const old: number;\n`,
      "src/types.ts": `export class OnlyAType {}\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs", "src/index.ts");
    expect(built.stderr).not.toContain("error");
    expect(readFileSync(join(String(dir), "dist/index.js"), "utf8")).toEndWith(`(module.exports = { old: null });\n`);
  });

  test("--format=cjs: what a class inherits can be imported by name", async () => {
    using dir = tempDir("library-commonjs-inherited", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/old.js": `class Base {\n  static inherited = 1;\n}\nclass Old extends Base {\n  static own = 2;\n  static base = Base;\n}\nmodule.exports = Old;\n`,
      "app.mjs": `import Old, { inherited, own } from "./dist/old.js";\nOld.base.inherited = 3;\nconsole.log(inherited, own, Old.inherited, Object.keys(Old).join());\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs", "src/old.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(await run(String(dir), [Bun.which("node") ?? bunExe(), "app.mjs"])).toEqual({
      stdout: "1 2 3 own,base\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("the package has the declaration files in the output directory that the types import", async () => {
    using dir = tempDir("library-already-in-outdir", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export type { A } from "../dist/a";\n`,
      "dist/a.d.ts": `export type { B as A } from "./b.js";\n`,
      "dist/b.d.ts": `export type B = 1;\n`,
      "dist/unrelated.d.ts": `export type C = 1;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const { files } = json(join(String(dir), "dist/package.json"));
    expect(files).toEqual(["a.d.ts", "b.d.ts", "index.aot.ts", "index.d.ts", "index.js"]);
  });

  test("a source outside the root directory gets a declaration file inside the package", async () => {
    using dir = tempDir("library-outside-the-root", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export { shared } from "../shared/value";\n`,
      "shared/value.ts": `export const shared: number = 1;\n`,
    });
    const inside = await bun(String(dir), "build", "--library", "src/index.ts", "--outdir", "inside");
    expect({ stderr: inside.stderr, exitCode: inside.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(["index.d.ts", "_.._/shared/value.d.ts"].map(name => text(join(String(dir), "inside", name)))).toEqual([
      `export { shared } from "./_.._/shared/value.js";\n`,
      `export declare const shared: number;\n`,
    ]);
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--root", ".");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ".": conditions("src/index"),
      "./package.json": "./package.json",
    });
    expect(existsSync(join(String(dir), "dist/shared/value.d.ts"))).toBe(true);
  });

  test.each<[string, string[], Record<string, string>, Record<string, string>]>([
    [
      "a hand-written .d.ts outside the root directory is written inside the package",
      ["src/index.ts"],
      {
        "src/index.ts": `export type { Options } from "../types/options";\n`,
        "types/options.d.ts": `export type { Unit as Options } from "./unit";\n`,
        "types/unit.d.ts": `export type Unit = "cm";\n`,
      },
      {
        "_.._/types/options.d.ts": `export type { Unit as Options } from "./unit.js";\n`,
        "_.._/types/unit.d.ts": `export type Unit = "cm";\n`,
        "index.d.ts": `export type { Options } from "./_.._/types/options.js";\n`,
      },
    ],
    [
      "a hand-written .d.ts counts for the JavaScript beside it",
      ["src/index.ts", "src/old.js"],
      {
        "src/index.ts": `export { old, type Old } from "./old.js";\n`,
        "src/old.js": `export const old = { a: 1 };\n`,
        "src/old.d.ts": `export interface Old { a: number }\nexport declare const old: Old;\n`,
      },
      {
        "index.d.ts": `export { old, type Old } from "./old.js";\n`,
        "old.d.ts": `export interface Old { a: number }\nexport declare const old: Old;\n`,
      },
    ],
    [
      "a hand-written .d.ts counts for the JavaScript beside it, which nothing imports",
      ["src/old.js"],
      {
        "src/old.js": `export const old = { a: 1 };\n`,
        "src/old.d.ts": `export declare const old: import("./kind").Old;\n`,
        "src/kind.d.ts": `export interface Old { a: number }\n`,
      },
      {
        "kind.d.ts": `export interface Old { a: number }\n`,
        "old.d.ts": `export declare const old: import("./kind.js").Old;\n`,
      },
    ],
    [
      "a hand-written .d.ts with the name of a source gets another name",
      ["src/index.ts"],
      {
        "src/index.ts": `/// <reference path="./area.d.ts" preserve="true" />\nexport { area } from "./area";\nexport const size: Size = 1;\n`,
        "src/area.ts": `export const area: number = 1;\n`,
        "src/area.d.ts": `declare type Size = number;\n`,
      },
      {
        "area-2.d.ts": `declare type Size = number;\n${writtenForTypes("area.d.ts")}`,
        "area.d.ts": `export declare const area: number;\n`,
        "index.d.ts": `/// <reference path="./area-2.d.ts" preserve="true" />\nexport { area } from "./area.js";\nexport declare const size: Size;\n`,
      },
    ],
    [
      "a file that only a global imports is written if the types name it",
      ["src/index.ts"],
      {
        "src/index.ts": `export const read = () => named;\n`,
        "src/globals.d.ts": `declare const named: import("./named").Named;\ndeclare const unnamed: import("./unnamed").Unnamed;\n`,
        "src/named.ts": `import { helper } from "./helper";\nexport interface Named { a: number }\nexport const one: number = helper;\n`,
        "src/helper.ts": `export const helper: number = 1;\n`,
        "src/unnamed.ts": `export interface Unnamed { a: number }\n`,
      },
      {
        "index.d.ts": `export declare const read: () => import("./named.js").Named;\n`,
        "named.d.ts": `export interface Named {\n    a: number;\n}\nexport declare const one: number;\n`,
      },
    ],
    [
      "a module that the project declares gets a file, and one that is not installed keeps its name",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "src/index.ts": `/// <reference path="../types/untyped.d.ts" />\nexport type { Thing } from "untyped";\nexport type { Options } from "./options";\n`,
        "src/options.d.ts": `import "optional-peer/augment";\nimport "./gone";\nexport interface Options { a: number }\n`,
        "types/untyped.d.ts": `declare module "untyped" {\n  export interface Thing { a: number }\n}\n`,
      },
      {
        "index.d.ts": `export type { Thing } from "./untyped.js";\nexport type { Options } from "./options.js";\n`,
        "options.d.ts": `import "optional-peer/augment";\nexport interface Options { a: number }\n`,
        "untyped.d.ts": `export interface Thing { a: number }\nexport {};\n`,
      },
    ],
    [
      "a file stays a module without its import of a file that has no types",
      ["src/index.ts"],
      {
        "src/index.ts": `import "./theme";\nexport type { Options } from "./options";\nexport const one = 1;\n`,
        "src/theme.ts": `import "./a.css";\nimport "./b.css";\ndeclare global {\n  interface Themed {}\n}\n`,
        // `export {}` would keep Options in the file.
        "src/options.d.ts": `import "./a.css";\ninterface Options { a: number }\n`,
        "src/css.d.ts": `declare module "*.css";\n`,
        "src/a.css": `a { color: red }\n`,
        "src/b.css": `b { color: red }\n`,
      },
      {
        "index.css.d.ts": `export {};\n`,
        "index.d.ts": `import "./theme.js";\nexport type { Options } from "./options.js";\nexport declare const one = 1;\n`,
        "options.d.ts": `export {};\nexport interface Options { a: number }\n`,
        "theme.d.ts": `export {};\ndeclare global {\n    interface Themed {\n    }\n}\n// Written by bun build for shapes from ../src/theme.ts\n`,
      },
    ],
    [
      "a pattern that two files declare is written once, with the first of each name",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "src/index.ts": `export { default as url, type Component } from "./icon.svg";\n`,
        "src/icon.svg": `<svg />\n`,
        "src/a.d.ts": `declare module "*.svg" {\n  /** Where it is. */\n  const src: string;\n  export default src;\n}\n`,
        "src/b.d.ts": `declare module "*.svg" {\n  export const Component: () => null;\n  const src: URL;\n  export default src;\n}\n`,
      },
      {
        "_.svg.d.ts": `/** Where it is. */\ndeclare const src: string;\nexport default src;\nexport const Component: () => null;\n`,
        "index.d.ts": `export { default as url, type Component } from "./_.svg.js";\n`,
      },
    ],
    [
      "a pattern is not written again if the package has a file that declares it",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "src/index.ts": `/// <reference path="./a.d.ts" preserve="true" />\nexport { default as url, type Component } from "./icon.svg";\n`,
        "src/icon.svg": `<svg />\n`,
        "src/a.d.ts": `declare module "*.svg" {\n  const src: string;\n  export default src;\n}\n`,
        "src/b.d.ts": `declare module "*.svg" {\n  export const Component: () => null;\n}\n`,
      },
      {
        "_.svg.d.ts": `/// <reference path="./a.d.ts" />\n/// <reference path="./b.d.ts" />\nexport * from "*.svg";\nexport { default } from "*.svg";\n`,
        "a.d.ts": `declare module "*.svg" {\n  const src: string;\n  export default src;\n}\n${writtenForTypes("a.d.ts")}`,
        "b.d.ts": `declare module "*.svg" {\n  export const Component: () => null;\n}\n${writtenForTypes("b.d.ts")}`,
        "index.d.ts": `/// <reference path="./a.d.ts" preserve="true" />\nexport { default as url, type Component } from "./_.svg.js";\n`,
      },
    ],
    [
      "two files that declare a pattern can import the same names, and add to each other",
      ["src/index.ts"],
      {
        "src/index.ts": `export type { Icon } from "./icon.svg";\n`,
        "src/a.d.ts": `declare module "*.svg" {\n  import D, { A } from "names";\n  export interface Icon { a: [A, D] }\n}\n`,
        "src/b.d.ts": `declare module "*.svg" {\n  import D, { A, B as C } from "names";\n  export class Icon { b: [A, C, D] }\n}\n`,
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { names: "*" } }),
        "node_modules/names/package.json": JSON.stringify({ name: "names", version: "1.0.0", type: "module" }),
        "node_modules/names/index.d.ts": `export type A = 1;\nexport type B = 2;\nexport default interface D {}\n`,
      },
      {
        "_.svg.d.ts": `import D, { A } from "names";\nexport interface Icon { a: [A, D] }\nimport { B as C } from "names";\nexport class Icon { b: [A, C, D] }\nexport {};\n`,
        "index.d.ts": `export type { Icon } from "./_.svg.js";\n`,
      },
    ],
    [
      "a name that only a package's pattern matches is left to the application",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, types: ["host/client"] },
        }),
        "src/index.ts": `export type { Routes } from "v:routes";\ndeclare module "v:routes" {\n  interface Routes { a: 1 }\n}\n`,
        "node_modules/host/client.d.ts": `declare module "v:*" {\n  interface Routes {}\n}\n`,
      },
      {
        "index.d.ts": `export type { Routes } from "v:routes";\ndeclare module "v:routes" {\n    interface Routes {\n        a: 1;\n    }\n}\n// Written by bun build for shapes from ../src/index.ts\n`,
      },
    ],
    [
      "--format=cjs: a file with export = has the format of the package",
      ["--format=cjs", "src/index.ts"],
      {
        "src/index.ts": `export type { default as Whole } from "./whole";\n`,
        "src/whole.d.ts": `declare class Whole {}\nexport = Whole;\n`,
      },
      {
        "index.d.ts": `export type { default as Whole } from "./whole.js";\n`,
        // Without it, `import * as a from` is an error before TypeScript 7 (TS2497).
        "whole.d.ts": `declare class Whole {}\nexport = Whole;\ndeclare namespace Whole {}\n`,
      },
    ],
    [
      "a match of a pattern that is augmented gets a file of its own",
      ["src/index.ts"],
      {
        "src/index.ts": `export type { A } from "v:a";\nexport type { A as B } from "v:b";\ndeclare module "v:a" {\n  interface A { b: 2 }\n}\n`,
        "src/v.d.ts": `declare module "v:*" {\n  interface A { a: 1 }\n}\n`,
      },
      {
        "index.d.ts": `export type { A } from "./v__-2.js";\nexport type { A as B } from "./v__.js";\ndeclare module "./v__-2.js" {\n    interface A {\n        b: 2;\n    }\n}\n// Written by bun build for shapes from ../src/index.ts\n`,
        "v__-2.d.ts": `/// <reference path="./index.d.ts" />\nexport interface A { a: 1 }\nexport {};\n`,
        "v__.d.ts": `export interface A { a: 1 }\nexport {};\n`,
      },
    ],
    ...["dist", "lib"].map((earlier): [string, string[], Record<string, string>, Record<string, string>] => [
      `the name of the package, which leads to an earlier build in ${earlier}, leads to this build`,
      ["index.ts", "plugin.ts"],
      {
        "tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), include: ["*.ts"] }),
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: `./${earlier}/index.js` }),
        "index.ts": `export interface Shape {}\n`,
        "plugin.ts": `export type { Shape } from "shapes";\n`,
        [`${earlier}/index.d.ts`]: `export interface Shape { earlier: true }\n`,
      },
      {
        "index.d.ts": `export interface Shape {\n}\n`,
        "plugin.d.ts": `export type { Shape } from "./index.js";\n`,
      },
    ]),
    [
      "an .mts file that takes a module for its default export still gets the module",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            ...JSON.parse(tsconfig).compilerOptions,
            module: "nodenext",
            moduleResolution: "nodenext",
          },
        }),
        "src/index.ts": `export type { default as B } from "./b.js";\nexport type * from "./m.mjs";\n`,
        "src/m.mts": ["a", "b", "c"].map(name => `export type { default as ${name} } from "./${name}.js";\n`).join(""),
        "src/a.ts": `export default class A {}\n`,
        "src/b.d.ts": `export default class B {}\n`,
        "src/c.d.ts": `export default class C {}\n`,
      },
      {
        "a.d.ts": `export default class A {\n}\n`,
        "b.d.ts": `export default class B {}\n`,
        "b.whole.d.ts": `import * as whole from "./b.js";\nexport default whole;\nexport * from "./b.js";\n`,
        "c.d.ts": `export default class C {}\n`,
        "c.whole.d.ts": `import * as whole from "./c.js";\nexport default whole;\nexport * from "./c.js";\n`,
        "index.d.ts": `export type { default as B } from "./b.js";\nexport type * from "./m.js";\n`,
        "m.d.ts": `export type { default as a } from "./a.js";\nexport type { default as b } from "./b.whole.js";\nexport type { default as c } from "./c.whole.js";\n`,
      },
    ],
    [
      "a hand-written .d.ts counts for JavaScript whose types can't be inferred",
      ["src/index.ts", "src/old.js"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, paths: { old: ["./src/old.js"] } },
        }),
        "src/index.ts": `import "old";\nexport const one = 1;\n`,
        "src/old.js": `export const make = () => class {\n  #a = 1;\n};\n`,
        "src/old.d.ts": `export declare const make: () => new () => object;\n`,
      },
      {
        "index.d.ts": `import "./old.js";\nexport declare const one = 1;\n`,
        "old.d.ts": `export declare const make: () => new () => object;\n`,
      },
    ],
    [
      "a hand-written .d.ts counts for a script that declares the same globals",
      ["src/old.js"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, checkJs: true, strict: false },
          include: ["src/*.js"],
        }),
        "src/old.js": `const old = 1;\nclass Old {}\nglobalThis.both = [old, Old];\n`,
        "src/old.d.ts": `declare const old: number;\ndeclare class Old {}\n`,
      },
      {
        "old.d.ts": `declare global {\n    const old: number;\n    class Old {}\n}\nexport {};\n// Written by bun build, like the JavaScript beside it, for shapes from ../src/old.js\n`,
      },
    ],
    [
      "a .d.ts that only has globals does not count for the module beside it",
      ["src/index.js"],
      {
        "src/index.js": `export const old = 1;\n`,
        "src/index.d.ts": `declare module "*.css";\n`,
      },
      { "index.d.ts": `export declare const old = 1;\n` },
    ],
    [
      "a source outside the root directory that is not in the bundle is written inside the package",
      ["src/old.js"],
      {
        "src/old.js": `export const old = 1;\n`,
        "src/old.d.ts": `export declare const old: import("../shared/kind").Old;\n`,
        "shared/kind.ts": `export type Old = number;\n`,
      },
      {
        "_.._/shared/kind.d.ts": `export type Old = number;\n`,
        "old.d.ts": `export declare const old: import("./_.._/shared/kind.js").Old;\n`,
      },
    ],
    [
      "the name of the package can lead to a file that is bundled",
      ["src/index.ts"],
      {
        "package.json": JSON.stringify({
          name: "shapes",
          version: "1.0.0",
          exports: { ".": "./src/index.ts", "./*": "./src/*.js" },
        }),
        "src/index.ts": `export { old } from "shapes/old";\n`,
        "src/old.js": `export const old = 1;\n`,
        "src/old.d.ts": `export declare const old: number;\n`,
      },
      { "index.d.ts": `export { old } from "./old.js";\n`, "old.d.ts": `export declare const old: number;\n` },
    ],
    [
      "the name of the package can lead to a hand-written .d.ts",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, paths: { "shapes/*": ["./src/*"] } },
        }),
        "src/index.ts": `export type { Unit } from "shapes/unit";\n`,
        "src/unit.d.ts": `export type Unit = "cm";\n`,
      },
      { "index.d.ts": `export type { Unit } from "./unit.js";\n`, "unit.d.ts": `export type Unit = "cm";\n` },
    ],
    [
      "a pattern of a package that is no dependency comes with the files that it names",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, types: ["images/client"] },
        }),
        "src/index.ts": `export type { Image } from "./a.png";\n`,
        "node_modules/images/package.json": JSON.stringify({
          name: "images",
          exports: { "./client": "./client.d.ts" },
        }),
        "node_modules/images/client.d.ts": `declare module "*.png" {\n  type Image = import("./image").Image;\n}\n`,
        "node_modules/images/image.d.ts": `export interface Image { src: string }\n`,
      },
      {
        "_.png.d.ts": `export type Image = import("./_node_modules/images/image.js").Image;\nexport {};\n`,
        "_node_modules/images/image.d.ts": `export interface Image { src: string }\n`,
        "index.d.ts": `export type { Image } from "./_.png.js";\n`,
      },
    ],
    [
      "an import of what is bundled and has no types is left out",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, paths: { "@/*": ["./src/*"] } },
        }),
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { external: "*" } }),
        "src/index.ts": `import "@/own.js";\nimport "bundled";\nimport "declared";\nimport "external";\nexport const one = 1;\n`,
        "src/declared.d.ts": `declare module "declared";\n`,
        "src/own.js": `globalThis.own = 1;\n`,
        "node_modules/bundled/index.js": `globalThis.bundled = 1;\n`,
        "node_modules/declared/index.js": `globalThis.declared = 1;\n`,
        "node_modules/external/index.js": `globalThis.external = 1;\n`,
      },
      { "index.d.ts": `import "external";\nexport declare const one = 1;\n` },
    ],
    [
      "patterns that get the same name, or the name of a source, are written to a file each",
      ["src/index.ts"],
      {
        "src/index.ts": `export type { A } from "v:a";\nexport type { B } from "v/b";\nexport { c } from "./v__";\n`,
        "src/v__.ts": `export const c = 1;\n`,
        "src/patterns.d.ts": `declare module "v:*" {\n  type A = 1;\n}\ndeclare module "v/*" {\n  type B = 2;\n}\n`,
      },
      {
        "index.d.ts": `export type { A } from "./v__-3.js";\nexport type { B } from "./v__-2.js";\nexport { c } from "./v__.js";\n`,
        "v__-2.d.ts": `export type B = 2;\nexport {};\n`,
        "v__-3.d.ts": `export type A = 1;\nexport {};\n`,
        "v__.d.ts": `export declare const c = 1;\n`,
      },
    ],
    [
      "a pattern gets the globals that it names",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, allowJs: true },
        }),
        "src/index.ts": `export type { Both } from "./icon.svg";\n`,
        "src/svg.d.ts": `declare module "*.svg" {\n  type Both = [InComment, InScript];\n}\n`,
        "src/comment.js": `/** @typedef {number} InComment */\n`,
        "src/script.ts": `#!/usr/bin/env bun\ntype InScript = number;\n`,
      },
      {
        "_.svg.d.ts": `/// <reference path="./comment.d.ts" />\nexport type Both = [InComment, InScript];\nexport {};\nimport type { InScript } from "./_globals.js";\n`,
        "_globals.d.ts": `declare type InScript = number;\nexport { InScript };\n`,
        "comment.d.ts": `type InComment = number;\n/** @typedef {number} InComment */\n${writtenForTypes("comment.js")}`,
        "index.d.ts": `export type { Both } from "./_.svg.js";\n`,
      },
    ],
    [
      "a file of another project is not checked again with a file that only a global imports",
      ["a/index.ts", "b/index.ts"],
      {
        "a/tsconfig.json": tsconfig,
        "a/index.ts": `export { loose } from "../b/index";\nexport const read = () => named;\n`,
        "a/globals.d.ts": `declare const named: import("./named").Named;\n`,
        "a/named.ts": `export interface Named {}\n`,
        "b/tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, strict: false },
        }),
        "b/index.ts": `export function loose(value) {\n  return value;\n}\n`,
      },
      {
        "a/index.d.ts": `export { loose } from "../b/index.js";\nexport declare const read: () => import("./named.js").Named;\n`,
        "a/named.d.ts": `export interface Named {\n}\n`,
        "b/index.d.ts": `export declare function loose(value: any): any;\n`,
      },
    ],
    [
      "--splitting: a file that import() loads is no entry point",
      ["--splitting", "src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, module: "preserve", allowJs: true },
        }),
        "src/index.ts": `export const load = (): unknown => import("./lazy.js");\nexport type { default as Lazy } from "./lazy.js";\n`,
        "src/lazy.js": `module.exports = 1;\n`,
      },
      {
        "index.d.ts": `export declare const load: () => unknown;\nexport type { default as Lazy } from "./lazy.js";\n`,
        "lazy.d.ts": `declare const _exports = 1;\nexport default _exports;\n`,
      },
    ],
    [
      "an export of a file without types can have a string for a name",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, strict: false },
        }),
        "src/index.ts": `export { a as "a-b" } from "./untyped.js";\n`,
        "src/untyped.js": `export const a = 1;\n`,
      },
      {
        "_any.d.ts": expect.any(String),
        "index.d.ts": `export { default as "a-b" } from "./_any.js";\n`,
      },
    ],
    [
      "what a hand-written .d.ts exports without saying so stays exported when an empty import is left out",
      ["src/index.js"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "src/index.js": `export const a = {};\n`,
        "src/index.d.ts": `import {} from "./a.css";\ninterface A {}\nexport declare const a: A;\n`,
      },
      { "index.d.ts": `export {};\nexport interface A {}\nexport declare const a: A;\n` },
    ],
    [
      "what a hand-written .d.ts exports without saying so stays exported when an augmentation moves",
      ["--format=cjs", "src/index.js"],
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { dependency: "1.0.0" } }),
        "node_modules/dependency/package.json": JSON.stringify({
          name: "dependency",
          type: "module",
          exports: { import: "./index.js" },
        }),
        "node_modules/dependency/index.d.ts": `export interface B {}\n`,
        "src/index.js": `export const a = {};\n`,
        "src/index.d.ts": `interface A {}\nexport declare const a: A;\ndeclare module "dependency" {\n  interface B {\n    b: 1;\n  }\n}\n`,
      },
      {
        "index.augment.d.mts": `declare module "dependency" {\n  interface B {\n    b: 1;\n  }\n}\nexport {};\n${writtenForTypes("index.d.ts")}`,
        "index.d.ts": `/// <reference path="./index.augment.d.mts" />\ninterface A {}\nexport declare const a: A;\n`,
      },
    ],
    [
      ".mts and .cts files get the format of the package",
      ["src/index.ts"],
      {
        "src/index.ts": `export { text as a } from "./a.mjs";\nexport { text as b } from "./b.cjs";\n`,
        "src/a.mts": `export { default as text } from "./note.txt";\n`,
        "src/b.cts": `export { default as text } from "./note.txt";\n`,
        "src/note.txt": `note\n`,
        "src/txt.d.ts": `declare module "*.txt" {\n  const text: string;\n  export default text;\n}\n`,
      },
      {
        "_.txt.d.ts": `declare const text: string;\nexport default text;\n`,
        "a.d.ts": `export { default as text } from "./_.txt.js";\n`,
        "b.d.ts": `export { default as text } from "./_.txt.js";\n`,
        "index.d.ts": `export { text as a } from "./a.js";\nexport { text as b } from "./b.js";\n`,
      },
    ],
    [
      "the files of a referenced project are written once",
      ["src/index.ts", "core/src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), include: ["src"], references: [{ path: "core" }] }),
        "src/index.ts": `import { make } from "../core/src/index";\nexport const made = make();\nexport { make };\n`,
        "core/tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, composite: true, noEmit: false, outDir: "lib" },
          include: ["src"],
        }),
        "core/src/index.ts": `import type { Made } from "./made";\nexport const make = (): Made => ({ a: 1 });\n`,
        "core/src/made.ts": `export type Made = { a: import("./unit").Unit };\n`,
        "core/src/unit.d.ts": `export type Unit = number;\n`,
      },
      {
        "core/src/index.d.ts": `import type { Made } from "./made.js";\nexport declare const make: () => Made;\n`,
        "core/src/made.d.ts": `export type Made = {\n    a: import("./unit.js").Unit;\n};\n`,
        "core/src/unit.d.ts": `export type Unit = number;\n`,
        "src/index.d.ts": `import { make } from "../core/src/index.js";\nexport declare const made: import("../core/src/made.js").Made;\nexport { make };\n`,
      },
    ],
    [
      "a file that only a global imports is checked in the project that has the global",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, strict: false },
          include: ["src"],
        }),
        "src/index.ts": `export const read = () => named;\n`,
        "src/globals.d.ts": `declare const named: typeof import("../packages/other/named").named;\n`,
        "packages/other/package.json": JSON.stringify({ name: "other" }),
        "packages/other/named.ts": `export class Named {}\nexport function named(loose): Named {\n  return loose;\n}\n`,
      },
      {
        "_.._/packages/other/named.d.ts": `export declare class Named {\n}\nexport declare function named(loose: any): Named;\n`,
        "index.d.ts": `export declare const read: () => typeof import("./_.._/packages/other/named.js").named;\n`,
      },
    ],
    [
      "export = is the default export of an ES module, which also exports the members",
      ["src/index.cts"],
      {
        "src/index.cts": `function twice(n: number): number {\n  return n * 2;\n}\nnamespace twice {\n  export const factor = 2;\n  export type Factor = 2;\n}\nexport = twice;\n`,
      },
      {
        "index.d.ts": `declare function twice(n: number): number;\ndeclare namespace twice {\n    const factor = 2;\n    type Factor = 2;\n}\nexport default twice;\nimport _factor = twice.factor;\nexport { _factor as factor };\nimport _Factor = twice.Factor;\nexport { _Factor as Factor };\n`,
      },
    ],
    [
      "a script has the types that it declares as globals, and what its code makes for the files that use it",
      ["src/index.ts"],
      {
        "src/index.ts": `import "./script";\nexport const made: Made = new Made();\n`,
        "src/script.ts": `interface Declared {}\nclass Made {}\n`,
      },
      {
        "_globals.d.ts": `import { Made } from "./script.code.js";\nexport { Made };\n`,
        "index.d.ts": `import "./script.js";\nexport declare const made: Made;\nimport type { Made } from "./_globals.js";\n// Written by bun build, like the JavaScript beside it, for shapes from ../src/index.ts\n`,
        "script.code.d.ts": `export declare class Made {\n}\n`,
        "script.d.ts": `declare global {\n    interface Declared {\n    }\n}\nexport {};\n// Written by bun build for shapes from ../src/script.ts\n`,
      },
    ],
    [
      "a global that nothing imports is imported from a module, so that it doesn't become a global of the application",
      ["src/index.ts"],
      {
        "src/index.ts": `export const size: Size = 1;\n`,
        "src/globals.d.ts": `type Size = Unit;\ntype Unit = number;\ntype Unused = string;\n`,
      },
      {
        "_globals.d.ts": `declare type Size = Unit;\ndeclare type Unit = number;\nexport { Size, Unit };\n`,
        "index.d.ts": `export declare const size: Size;\nimport type { Size } from "./_globals.js";\n`,
      },
    ],
    [
      "a file that adds a member to a global of the environment comes with the types that name the member",
      ["src/index.ts"],
      {
        "src/index.ts": `export type Extra = Date["extra"];\n`,
        "src/date.d.ts": `interface Date {\n  extra: 1;\n}\n`,
        "src/other.d.ts": `interface Date {\n  other: 1;\n}\n`,
      },
      {
        "date.d.ts": `interface Date {\n  extra: 1;\n}\n${writtenForTypes("date.d.ts")}`,
        "index.d.ts": `/// <reference path="./date.d.ts" />\nexport type Extra = Date["extra"];\n`,
      },
    ],
    [
      "a global of a dependency comes with a reference to it",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, types: ["host"] },
        }),
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { "@types/host": "*" } }),
        "src/index.ts": `export type Own = Host;\n`,
        "node_modules/@types/host/package.json": JSON.stringify({ name: "@types/host", version: "1.0.0" }),
        "node_modules/@types/host/index.d.ts": `interface Host {}\n`,
      },
      { "index.d.ts": `/// <reference types="host" />\nexport type Own = Host;\n` },
    ],
    [
      "export as namespace is imported",
      ["src/index.ts"],
      {
        "src/index.ts": `export type Own = Umd.Thing;\n`,
        "src/umd.d.ts": `export interface Thing {}\nexport as namespace Umd;\n`,
      },
      {
        "_globals.d.ts": `import * as Umd from "./umd.js";\nexport { Umd };\n`,
        "index.d.ts": `export type Own = Umd.Thing;\nimport type { Umd } from "./_globals.js";\n`,
        "umd.d.ts": `export interface Thing {}\nexport as namespace Umd;\n${writtenForTypes("umd.d.ts")}`,
      },
    ],
    [
      "entry points that share their types get a file each",
      ["src/node.js", "src/other.js"],
      {
        "package.json": JSON.stringify({
          name: "shapes",
          version: "1.0.0",
          exports: { types: "./src/types.d.ts", node: "./src/node.js", default: "./src/other.js" },
        }),
        "src/node.js": `export const a = 1;\n`,
        "src/other.js": `export const a = 2;\n`,
        "src/types.d.ts": `export declare const a: number;\n`,
      },
      {
        "node.d.ts": `export * from "./types.js";\n`,
        "other.d.ts": `export * from "./types.js";\n`,
        "types.d.ts": `export declare const a: number;\n`,
      },
    ],
    [
      "stripInternal counts for the members of export =",
      ["src/index.cts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, stripInternal: true },
        }),
        "src/index.cts": `class A {\n  static shown = 1;\n  /** @internal */\n  static hidden = 2;\n}\nexport = A;\n`,
      },
      {
        "index.d.ts": `declare class A {\n    static shown: number;\n}\nexport default A;\ndeclare const _shown: (typeof A)["shown"];\nexport { _shown as shown };\n`,
      },
    ],
    ...["node", "browser"].map((target): [string, string[], Record<string, string>, Record<string, string>] => [
      `--target=${target}: the types are those of the file that is bundled`,
      [`--target=${target}`, "src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            ...JSON.parse(tsconfig).compilerOptions,
            module: "nodenext",
            moduleResolution: "nodenext",
          },
        }),
        "package.json": JSON.stringify({
          name: "shapes",
          version: "1.0.0",
          type: "module",
          imports: { "#where": { development: "./src/dev.ts", node: "./src/node.ts", browser: "./src/browser.ts" } },
        }),
        "src/index.ts": `export { where } from "#where";\n`,
        "src/dev.ts": `export const other = "development";\n`,
        "src/node.ts": `export const where = "node";\n`,
        "src/browser.ts": `export const where = "browser";\n`,
      },
      {
        "index.d.ts": `export { where } from "./${target}.js";\n`,
        [`${target}.d.ts`]: `export declare const where = "${target}";\n`,
      },
    ]),
    [
      "an import in the block of an ambient module is handed over by a module",
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, paths: { "@/*": ["./src/*"] } },
        }),
        "src/index.ts": `/// <reference path="./host.d.ts" preserve="true" />\nexport const one = 1;\n`,
        "src/host.d.ts": `declare module "host" {\n  import { Own } from "@/own";\n  export const own: Own;\n}\n`,
        "src/own.d.ts": `export declare class Own {}\n`,
      },
      {
        "host.d.ts": `/// <reference path="./host.imports.d.ts" />\ndeclare module "host" {\n  import Own = _2dcea4af5465969f.Own;\n  export const own: Own;\n}\n${writtenForTypes("host.d.ts")}`,
        "host.imports.d.ts": `import "./own.js";\nimport { Own } from "./own.js";\ndeclare global {\n    namespace _2dcea4af5465969f {\n        export { Own };\n    }\n}\nexport {};\n${writtenForTypes("host.d.ts")}`,
        "index.d.ts": `/// <reference path="./host.d.ts" preserve="true" />\nexport declare const one = 1;\n`,
        "own.d.ts": `export declare class Own {}\n`,
      },
    ],
  ])("%s", async (_, entryPoints, files, expected) => {
    using dir = tempDir("library-declarations", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      ...files,
    });
    const built = await bun(String(dir), "build", "--library", ...entryPoints);
    const stderr = built.stderr.replace(/^warn: .*\n/, "");
    expect({ stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const dist = join(String(dir), "dist");
    const declarations = filesIn(dist).filter(path => /\.d\.[cm]?ts$/.test(path));
    expect(Object.fromEntries(declarations.map(path => [path, readFileSync(join(dist, path), "utf8")]))).toEqual(
      expected,
    );
  });

  test.each([
    [
      "a private name means something else in each",
      [`const a: 1;\n  export default a;`, `const a: 2;\n  export { a as b };`],
      ["typeof b", "2"],
    ],
    [
      "one exports the private name of the other",
      [`const b: 1;\n  export default b;`, `export const b: 2;`],
      ["typeof b", "2"],
    ],
    [
      "a private name hides a global from the other",
      [`type Global = 1;\n  const a: Global;\n  export default a;`, `export const b: Global;`],
      ["typeof b", "2"],
    ],
    [
      "an export hides a global from another global",
      [`export type Global = 1;`, `export const b: Uses;`],
      ["typeof b", "2"],
    ],
    [
      "both overload a function",
      [`export function b(a: string): 1;`, `export function b(a: number): 2;`],
      ["typeof b extends { (a: string): 1; (a: number): 2 } ? 1 : 2", "1"],
    ],
    [
      "one adds a type to the export = of the other",
      [`const a: { a: 1 };\n  export = a;`, `export interface b { c: 2 }`],
      [`b["c"]`, "2"],
    ],
    [
      "a statement declares a second default",
      [`const a: 1;\n  export default a;\n  export const b: 2;`, `export default function c(): void;`],
      ["typeof b", "2"],
    ],
  ])("two blocks of a pattern mean the same in the package if %s", async (_, blocks, [actual, expected]) => {
    const options = { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true };
    using dir = tempDir("library-blocks-of-a-pattern", {
      "tsconfig.json": JSON.stringify({ compilerOptions: options, include: ["src"] }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export type { b } from "./icon.svg";\n`,
      "src/svg.d.ts": blocks.map(block => `declare module "*.svg" {\n  ${block}\n}\n`).join(""),
      "src/globals.d.ts": `type Global = 2;\ntype Uses = Global;\n`,
      "app/tsconfig.json": JSON.stringify({ compilerOptions: options }),
      "app/app.ts": `import type { b } from "../dist/index.js";
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
true satisfies Same<${actual}, ${expected}>;
// @ts-expect-error: what isn't found is the same as everything
true satisfies Same<${actual}, 3>;
`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const { stdout, stderr, exitCode } = await bun(join(String(dir), "app"), "check", "--pretty", "false");
    expect({ errors: (stdout + stderr).match(/^.*error TS.*$/gm), exitCode }).toEqual({ errors: null, exitCode: 0 });
  });

  const addsTo = (module: string, name = "A") => `declare module "${module}" {\n  interface ${name} { added: 1 }\n}\n`;
  const addsToGlobal = (name: string, member = "added") =>
    `declare global {\n  interface ${name} { ${member}: 1 }\n}\n`;
  const code = `export function install(): void {}\n`;
  const augmented = {
    "tsconfig.json": tsconfig,
    "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { dependency: "1.0.0" } }),
    "node_modules/dependency/index.d.ts": `export interface A {}\n`,
    "src/index.ts": `export { A } from "./a";\n`,
    "src/a.ts": `export class A {}\n`,
  };
  const additions: [string, Record<string, string>, { index: boolean; plugin?: boolean }][] = [
    ["a plugin, to a file", { "src/plugin.ts": addsTo("./a") + code }, { index: false, plugin: true }],
    ["a plugin without code", { "src/plugin.ts": `export {};\n` + addsTo("./a") }, { index: false, plugin: true }],
    [
      "a plugin in JavaScript",
      { "src/plugin.js": `export {};\n`, "src/plugin.d.ts": `export {};\n` + addsTo("./a") },
      { index: false, plugin: true },
    ],
    [
      "a plugin, to a dependency",
      { "src/index.ts": `export type { A } from "dependency";\n`, "src/plugin.ts": addsTo("dependency") + code },
      { index: false, plugin: true },
    ],
    [
      "a plugin, to an ambient module",
      {
        "src/index.ts": `export type { A } from "virtual";\n`,
        "src/env.d.ts": `declare module "virtual" {\n  interface A {}\n}\n`,
        "src/plugin.ts": addsTo("virtual") + code,
      },
      { index: false, plugin: true },
    ],
    [
      "a plugin, to a global of the package",
      {
        "src/index.ts": `import "./core";\nexport type { A } from "./types";\n`,
        "src/types.ts": `export type A = Global;\n`,
        "src/core.ts": addsToGlobal("Global", "core") + code,
        "src/plugin.ts": addsToGlobal("Global") + code,
      },
      { index: false, plugin: true },
    ],
    [
      "a plugin, next to a member that is there",
      {
        "src/index.ts": `export type A = Date;\nexport type B = Date["getTime"];\n`,
        "src/plugin.ts": addsToGlobal("Date", "getTime(a: 1): 1; added") + code,
      },
      { index: false, plugin: true },
    ],
    [
      "a plugin, with the name of a literal type",
      { "src/index.ts": `export { A } from "./a";\nexport type B = "added";\n`, "src/plugin.ts": addsTo("./a") + code },
      { index: false, plugin: true },
    ],
    [
      "a plugin, with the name of an export",
      {
        "src/index.ts": `export { A } from "./a";\nexport { added } from "./added";\n`,
        "src/added.ts": `export const added = 1;\n`,
        "src/plugin.ts": addsTo("./a") + code,
      },
      { index: false, plugin: true },
    ],
    [
      "a plugin, with the name of a member of another type",
      {
        "src/index.ts": `export * from "./a";\nexport type B = { added: 2 }["added"];\n`,
        "src/plugin.ts": addsTo("./a") + code,
      },
      { index: false, plugin: true },
    ],
    [
      "a plugin, through an import that has no types",
      {
        "src/plugin.ts": `import { install } from "./install";\ninstall();\nexport * from "./a";\n`,
        "src/install.ts": addsTo("./a") + code,
      },
      { index: false, plugin: true },
    ],
    [
      "a plugin, if a type needs the member",
      {
        "src/index.ts": `import { A } from "./a";\nexport { A };\nexport type B = Pick<A, "added">;\n`,
        "src/plugin.ts": addsTo("./a") + code,
      },
      { index: true, plugin: true },
    ],
    [
      "a plugin, if a type needs the member of a global of the package",
      {
        "src/index.ts": `import "./core";\nexport type A = Global;\nexport type B = Global["added"];\n`,
        "src/core.ts": addsToGlobal("Global", "core") + code,
        "src/plugin.ts": addsToGlobal("Global") + code,
      },
      { index: true, plugin: true },
    ],
    [
      "a plugin, if nothing else declares the export",
      { "src/index.ts": `export type { B as A } from "./a";\n`, "src/plugin.ts": addsTo("./a", "B") + code },
      { index: true, plugin: true },
    ],
    [
      "a module whose import has no types",
      {
        "src/index.ts": `import { install } from "./install";\ninstall();\nexport * from "./a";\n`,
        "src/install.ts": addsTo("./a") + code,
      },
      { index: true },
    ],
    ["types that nothing imports", { "src/types.ts": `export {};\n` + addsTo("./a") }, { index: true }],
    ["code that isn't in the package", { "src/test.ts": addsTo("./a") + code }, { index: false }],
    [
      "JavaScript that isn't in the package",
      { "src/test.js": `export {};\n`, "src/test.d.ts": `export {};\n` + addsTo("./a") },
      { index: false },
    ],
  ];

  describe.each(["--format=esm", "--no-bundle"])("%s: who gets what is added by", flag => {
    test.each(additions)("%s", async (_, files, expected) => {
      const apps = Object.entries(expected).flatMap(([name, isAdded]) => [
        [`apps/${name}/tsconfig.json`, tsconfig],
        [
          `apps/${name}/app.ts`,
          `import type { A } from "../../dist/index.js";
import "../../dist/${name}.js";
${isAdded} satisfies "added" extends keyof A ? true : false;
`,
        ],
      ]);
      using dir = tempDir("library-additions", {
        ...augmented,
        "tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), include: ["src"] }),
        ...files,
        ...Object.fromEntries(apps),
      });
      const entryPoints = ["src/index.ts", ...Object.keys(files).filter(path => /^src\/plugin\.[jt]s$/.test(path))];
      const built = await bun(String(dir), "build", "--library", flag, ...entryPoints);
      const stderr = built.stderr.replace(/^warn: the \.aot\.ts files.*\n/, "");
      expect({ stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      for (const name of Object.keys(expected)) {
        const { stdout, stderr, exitCode } = await bun(join(String(dir), "apps", name), "check", "--pretty", "false");
        expect({ name, errors: (stdout + stderr).match(/^.*error TS.*$/gm), exitCode }).toEqual({
          name,
          errors: null,
          exitCode: 0,
        });
      }
    });
  });

  test.each([
    ["a dependency", [], { "src/index.ts": `export type { A } from "dependency";\n` + addsTo("dependency") }],
    [
      "a dependency that only import finds",
      ["--format=cjs"],
      {
        "node_modules/dependency/package.json": JSON.stringify({ type: "module", exports: { import: "./index.js" } }),
        "src/index.ts": `export type { A } from "dependency";\n` + addsTo("dependency"),
      },
    ],
    ["a file", [], { "src/more.d.ts": `export {};\n` + addsTo("./a") }],
    [
      "an interface whose member a type names",
      [],
      {
        "src/index.ts": `import type { A } from "./a";\nexport type B = A["own"];\n`,
        "src/a.ts": `export interface A {\n  own: 1;\n}\n`,
        "src/more.d.ts": `export {};\n` + addsTo("./a"),
      },
    ],
    [
      "a match of a pattern",
      [],
      {
        "src/index.ts": `export type { A } from "./a.txt";\n` + addsTo("./a.txt"),
        "src/env.d.ts": `declare module "*.txt" {\n  interface A {}\n}\n`,
      },
    ],
  ])("a second build writes the same files if the package adds to %s", async (_, flags, files) => {
    using dir = tempDir("library-additions-twice", { ...augmented, ...files });
    const dist = join(String(dir), "dist");
    const build = async () => {
      const { stderr, exitCode } = await bun(String(dir), "build", "--library", ...flags);
      return { stderr, exitCode, files: filesIn(dist).map(path => [path, text(join(dist, path))]) };
    };
    const first = await build();
    expect(first.exitCode).toBe(0);
    expect(await build()).toEqual(first);
  });

  test.each([0, 1, 2, 3])("the .aot.ts files have the types of two projects with %d other files", async count => {
    using dir = tempDir("library-two-projects", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export { default as a } from "../vendor/a.js";\nexport { default as b } from "../vendor/b.js";\n`,
      "vendor/package.json": "{}",
      "vendor/a.js": `module.exports = function a() {};\n`,
      "vendor/a.d.ts": `export default function a(): void;\n`,
      "vendor/b.js": `module.exports = function b() {};\n`,
      "vendor/b.d.ts": `export default function b(): void;\n`,
      ...Object.fromEntries(Array.from({ length: count }, (_, index) => [`other/${index}.d.ts`, "export {};\n"])),
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "vendor/a.js", "vendor/b.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(text(join(String(dir), "dist/src/index.aot.ts"))).toStartWith(
      "declare function a(): void;\ndeclare function b(): void;\n",
    );
  });

  test.each([
    [
      "a value that only the hand-written .d.ts has",
      ["src/old.js"],
      {
        "src/old.js": `export const a = 1;\n`,
        "src/old.d.ts": `export declare const a: 1;\nexport declare class B {}\n`,
      },
      `warn: <dir>/src/old.d.ts exports the value "B", which the JavaScript doesn't export. It's published as a type\n`,
      `export declare const a: 1;\ndeclare class B {}\nexport type { B };\n`,
    ],
    [
      "an export that is called module.exports",
      ["src/old.js", "--format=cjs"],
      { "src/old.js": `const a = 1;\nexport { a, a as "module.exports" };\n` },
      `warn: <dir>/src/old.js has an export named "module.exports", which only means something in an ES module. It's left out of the types\n`,
      `declare const a = 1;\nexport { a };\n`,
    ],
    [
      "types of a package that stays an import and is no dependency",
      ["src/old.js", "--packages=external"],
      {
        "src/old.js": `export { a } from "other";\n`,
        "node_modules/other/index.js": `exports.a = 1;\n`,
        "node_modules/other/index.d.ts": `export declare const a: 1;\n`,
      },
      `warn: the types import "other", which isn't in "dependencies" or "peerDependencies", so it isn't installed with this package\n`,
      `export { a } from "other";\n`,
    ],
  ])("warns about %s", async (_, args, files, stderr, declarations) => {
    using dir = tempDir("library-warns", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      ...files,
    });
    const built = await bun(String(dir), "build", "--library", ...args);
    expect({
      stderr: built.stderr.replaceAll(String(dir), "<dir>").replaceAll("\\", "/"),
      exitCode: built.exitCode,
    }).toEqual({ stderr, exitCode: 0 });
    expect(text(join(String(dir), "dist/old.d.ts"))).toBe(declarations);
  });

  test.each<[string, unknown, unknown]>([
    [
      "get a default if Node.js finds nothing for require()",
      { import: "./src/a.js", browser: "./src/b.js" },
      { exports: { ".": { import: "a", browser: "b", default: "a" } }, main: "./a.js" },
    ],
    [
      "get a default if Node.js finds nothing at all",
      { browser: "./src/a.js", worker: "./src/b.js" },
      { exports: { ".": { browser: "a", worker: "b", default: "b" } }, main: "./b.js" },
    ],
    [
      "get types if only TypeScript finds nothing",
      { browser: "./src/a.js", node: "./src/b.js" },
      { exports: { ".": { browser: "a", node: "b", types: "./a.d.ts" } }, main: "./b.js" },
    ],
    [
      "say where the search goes on",
      { node: { import: "./src/a.js", development: "./src/b.js" }, default: "./src/c.js" },
      { exports: { ".": { node: { import: "a", development: "b", default: "c" }, default: "c" } }, main: "./a.js" },
    ],
    [
      "lose the types that they name",
      { types: { import: "./t.d.mts" }, "types@>=5": "./t.d.ts", node: "./src/a.js", default: "./src/b.js" },
      { exports: { ".": { node: "a", default: "b" } }, main: "./a.js" },
    ],
    [
      "get typesVersions if a subpath isn't the path of its file",
      { ".": "./src/a.js", "./b": "./src/b.js", "./x/y": "./src/c.js" },
      {
        exports: { ".": "a", "./b": "b", "./x/y": "c" },
        main: "./a.js",
        typesVersions: { "*": { "x/y": ["./c.d.ts"] } },
      },
    ],
  ])("exports %s", async (_, exports, expected) => {
    using dir = tempDir("library-conditions", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports }),
      ...Object.fromEntries(["a", "b", "c"].map(name => [`src/${name}.js`, `export const from = "${name}";\n`])),
    });
    const built = await bun(String(dir), "build", "--library", ...JSON.stringify(exports).match(/src\/\w\.js/g)!);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const written = JSON.parse(text(join(String(dir), "dist/package.json")), (_, value) => {
      const stem = /^\.\/(\w)\.js$/.exec(value?.default)?.[1];
      return stem && Bun.deepEquals(value, untypedConditions(stem)) ? stem : value;
    });
    delete written.exports["./package.json"];
    const { main, typesVersions } = written;
    expect(JSON.stringify({ exports: written.exports, main, typesVersions })).toBe(JSON.stringify(expected));
  });

  test.each<[string, object, Record<string, string>]>([
    [`"." is what module names`, { module: "src/b.js", main: "src/a.js" }, { ".": "b", "./a": "a", "./b": "b" }],
    [`"." is what main names`, { module: "esm/built.js", main: "src/b.js" }, { ".": "b", "./a": "a", "./b": "b" }],
    [`"." is beside what types names`, { main: "built.js", types: "src/b.d.ts" }, { ".": "b", "./a": "a", "./b": "b" }],
    [
      `"." is what main names if exports names another file`,
      { main: "src/b.js", exports: { ".": "./built.js", "./x": "./src/a.js" } },
      { "./x": "a", ".": "b", "./b": "b" },
    ],
    [
      `there is no "." if exports has none`,
      { main: "src/b.js", exports: { "./x": "./src/a.js" } },
      { "./x": "a", "./b": "b" },
    ],
    [
      "a subpath is the entry point beside its types",
      { exports: { ".": "./src/a.js", "./x": { types: "./src/b.d.ts", default: "./built.js" } } },
      { ".": "a", "./x": "b" },
    ],
  ])("%s", async (_, fields, expected) => {
    using dir = tempDir("library-main", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", ...fields }),
      "src/a.js": `export const a = 1;\n`,
      "src/b.js": `export const b = 1;\n`,
      "src/b.d.ts": `export declare const b: number;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/a.js", "src/b.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ...Object.fromEntries(Object.entries(expected).map(([subpath, stem]) => [subpath, untypedConditions(stem)])),
      "./package.json": "./package.json",
    });
  });

  test("the subpath of an entry point has the name of its source, and its file a name that every tool reads", async () => {
    using dir = tempDir("library-subpaths", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      ...Object.fromEntries(["index", "a", "a/index", "é#"].map(name => [`src/${name}.js`, `export const a = 1;\n`])),
    });
    const entryPoints = ["src/index.js", "src/a.js", "src/a/index.js", "src/é#.js"];
    const built = await bun(String(dir), "build", "--library", "--entry-naming=lib/[dir]/[name].[ext]", ...entryPoints);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ".": untypedConditions("lib/index"),
      "./a": untypedConditions("lib/a"),
      "./lib/a/index": untypedConditions("lib/a/index"),
      "./é#": untypedConditions("lib/_e9_23"),
      "./package.json": "./package.json",
    });
  });

  test.each(["esm", "cjs"])("--no-bundle --format=%s: the package has a file for each module", async format => {
    using dir = tempDir("library-no-bundle-modules", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, paths: { "@/*": ["./src/*"] } },
      }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `import { count } from "@/count";\nexport { type Count, add } from "./folder";\nexport const read = (): number => count.value;\n`,
      "src/count.ts": `export const count = { value: 0 };\n`,
      "src/folder/index.ts": `import { count } from "../count";\nexport type Count = number;\nexport const add = (): Count => ++count.value;\n`,
      "app.mjs": `import { add, read } from "./dist/index.js";\nconsole.log(add(), read());\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--no-bundle", `--format=${format}`, "src/index.ts");
    expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
      errors: null,
      exitCode: 0,
    });
    expect(filesIn(join(String(dir), "dist"))).toEqual([
      "count.d.ts",
      "count.js",
      "folder/index.d.ts",
      "folder/index.js",
      "index.d.ts",
      "index.js",
      "package.json",
    ]);
    expect(Object.keys(json(join(String(dir), "dist/package.json")).exports)).toEqual([".", "./package.json"]);
    expect(await run(String(dir), [Bun.which("node") ?? bunExe(), "app.mjs"])).toEqual({
      stdout: "1 1\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--no-bundle: a dependency doesn't have to be installed, and what else is imported has to exist", async () => {
    using dir = tempDir("library-no-bundle-missing", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { dependency: "1.0.0" } }),
      "src/package.js": `import "dependency";\nexport const a = 1;\n`,
      "src/file.js": `import "./missing.js";\nexport const a = 1;\n`,
      "src/other.js": `import "missing";\nexport const a = 1;\n`,
    });
    const errors = ["package", "file", "other"].map(async name => {
      const built = await bun(String(dir), "build", "--library", "--no-bundle", `src/${name}.js`, `--outdir=${name}`);
      return { errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode };
    });
    expect(await Promise.all(errors)).toEqual([
      { errors: null, exitCode: 0 },
      { errors: ['error: Could not resolve: "./missing.js"'], exitCode: 1 },
      { errors: ['error: Could not resolve: "missing". Maybe you need to "bun install"?'], exitCode: 1 },
    ]);
  });

  const withDefaultMember = {
    "src/old.cjs": `Object.defineProperty(exports, "__esModule", { value: true });
for (const name of ["default", "named"]) exports[name] = name;
`,
    "src/old.d.cts": `declare const value: string;\nexport default value;\nexport declare const named: string;\n`,
  };
  const modulesThatRun: [string, string, Record<string, string>][] = [
    [
      "a CommonJS module that two files import runs once",
      "[1,2]",
      {
        "src/index.ts": `import { other } from "./other";\nimport { next } from "./count.cjs";\nexport const run = () => [other(), next()];\n`,
        "src/other.ts": `import { next } from "./count.cjs";\nexport const other = () => next();\n`,
        "src/count.cjs": `let count = 0;\nexports.next = () => ++count;\n`,
      },
    ],
    [
      "a CommonJS module runs where it's imported",
      `["a","b","c"]`,
      {
        "src/index.ts": `import { log } from "./a";\nimport "./b.cjs";\nimport "./c";\nexport const run = () => log;\n`,
        "src/a.ts": `export const log: string[] = ((globalThis as any).log = ["a"]);\n`,
        "src/b.cjs": `globalThis.log.push("b");\nexports.b = 1;\n`,
        "src/c.ts": `(globalThis as any).log.push("c");\nexport {};\n`,
      },
    ],
    [
      "a module that is imported and required runs once",
      "1",
      {
        "src/index.ts": `import { add } from "./old.cjs";\nimport { count } from "./count";\nexport const run = () => (add(), count.value);\n`,
        "src/count.ts": `export const count = { value: 0 };\n`,
        "src/old.cjs": `const { count } = require("./count");\nexports.add = () => void count.value++;\n`,
      },
    ],
    [
      "a cycle can go through require()",
      `"function"`,
      {
        "src/index.ts": `import { old } from "./old.cjs";\nexport const run = (): string => old();\n`,
        "src/old.cjs": `exports.old = () => require("./b").b();\n`,
        "src/b.ts": `import { a } from "./a";\nexport const b = (): string => a();\n`,
        "src/a.ts": `import { old } from "./old.cjs";\nexport const a = (): string => typeof old;\n`,
      },
    ],
    [
      "a JSON file that two files import is one object",
      "true",
      {
        "src/index.ts": `import data from "./data.json";\nimport { other } from "./data";\nexport const run = () => data === other;\n`,
        "src/data.ts": `import data from "./data.json";\nexport const other = data;\n`,
        "src/data.json": `{ "a": 1 }\n`,
      },
    ],
    [
      "a module that is imported isn't the main one",
      "[false,false]",
      {
        "src/index.ts": `import { a } from "./a";\nimport { b } from "./b.cjs";\nexport const run = () => [a, b];\n`,
        "src/a.ts": `export const a: boolean = (import.meta as any).main;\n`,
        "src/b.cjs": `exports.b = require.main === module;\n`,
      },
    ],
    [
      "devDependencies are in the package, and run once and where they are imported",
      "[1,true,true]",
      {
        "src/index.ts": `import "polyfill";
import { filled, main, exports } from "./other";
import * as a from "with-main";
import * as b from "with-exports";
export const run = () => [filled, main === a.main, exports === b.exports];
`,
        "src/other.ts": `export { main } from "with-main";
export { exports } from "with-exports";
export const filled: number = (globalThis as any).filled;
`,
        "node_modules/polyfill/index.js": `globalThis.filled = 1;\n`,
        "node_modules/polyfill/index.d.ts": `export {};\n`,
        "node_modules/with-main/package.json": JSON.stringify({ name: "with-main", main: "main.js" }),
        "node_modules/with-main/main.js": `exports.main = {};\n`,
        "node_modules/with-main/main.d.ts": `export declare const main: object;\n`,
        "node_modules/with-exports/package.json": JSON.stringify({ name: "with-exports", exports: "./exports.mjs" }),
        "node_modules/with-exports/exports.mjs": `export const exports = {};\n`,
        "node_modules/with-exports/exports.d.mts": `export declare const exports: object;\n`,
      },
    ],
    [
      "Node.js doesn't have to load a style sheet",
      "1",
      {
        "src/index.ts": `import "./a.css";\nexport const run = () => 1;\n`,
        "src/a.css": `a { color: red }\n`,
        "src/css.d.ts": `declare module "*.css";\n`,
      },
    ],
    [
      "an import by the name of the package that only a pattern exports finds the file",
      "1",
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: { "./*.js": "./src/*.ts" } }),
        "src/index.ts": `export { run } from "shapes/index2.js";\n`,
        "src/index2.ts": `export const run = () => 1;\n`,
      },
    ],
    [
      "a file that only passes exports on is kept in a package without side effects",
      "[1,2,3]",
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", sideEffects: false }),
        "src/index.ts": `export { run } from "./named";\nexport * from "./star";\n`,
        "src/named.ts": `export { run } from "./run";\n`,
        "src/star.ts": `export * from "./a";\nexport * as all from "./a";\nexport { default as b } from "./a";\n`,
        "src/run.ts": `import { a, all, b } from "./star";\nexport const run = () => [a, all.a + 1, b];\n`,
        "src/a.ts": `export const a = 1;\nexport default 3;\n`,
      },
    ],
    [
      "a module with export and module.exports that is imported has a parent",
      "[1,false]",
      {
        "src/index.ts": `import { a, main } from "./both.js";\nexport const run = () => [a, main];\n`,
        "src/both.js": `export const a = 1;\nexport const main = !module.parent;\nmodule.exports = {};\n`,
      },
    ],
    [
      "import() gets all that a CommonJS module exports",
      `["named","named"]`,
      {
        "src/index.ts": `import { named } from "./old.cjs";\nexport const run = async () => [named, (await import("./old.cjs")).named];\n`,
        ...withDefaultMember,
      },
    ],
  ];
  const whatRuns = async (files: Record<string, string>, ...args: string[]) => {
    using dir = tempDir("library-modules-that-run", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, allowJs: true, resolveJsonModule: true },
      }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "app.mjs": `import { run } from "./dist/index.js";\nconsole.log(JSON.stringify(await run()));\n`,
      ...files,
    });
    const built = await bun(String(dir), "build", "--library", ...args);
    expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
      errors: null,
      exitCode: 0,
    });
    rmSync(join(String(dir), "node_modules"), { recursive: true, force: true });
    return await run(String(dir), [Bun.which("node") ?? bunExe(), "app.mjs"]);
  };

  describe.each(["esm", "cjs"])("--no-bundle --format=%s", format => {
    test.each(modulesThatRun)("%s", async (_, printed, files) => {
      const entryPoints = Object.keys(files).filter(path => path.startsWith("src/index"));
      expect(await whatRuns(files, "--no-bundle", `--format=${format}`, ...entryPoints)).toEqual({
        stdout: printed + "\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("--target=browser: style sheets stay imports, and the modules of Node.js don't", async () => {
      using dir = tempDir("library-no-bundle-browser", {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", browser: { fs: false } }),
        "src/index.js": `import "./a.css";\nimport fs from "fs";\nimport path from "path";\nexport const a = [fs, path];\n`,
        "src/a.css": `a { color: red }\n`,
      });
      const args = ["--no-bundle", "--target=browser", `--format=${format}`, "src/index.js"];
      const built = await bun(String(dir), "build", "--library", ...args);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      const imports = new Bun.Transpiler().scanImports(text(join(String(dir), "dist/index.js")));
      expect(imports.map(it => it.path)).toEqual(["./a.css", "./_node_modules/path/index.js"]);
      expect(filesIn(join(String(dir), "dist"))).toContain("_node_modules/path/index.js");
    });

    test("an import of what the JavaScript doesn't have is an error", async () => {
      using dir = tempDir("library-no-bundle-no-export", {
        "tsconfig.json": tsconfig,
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
        "src/index.ts": `import { A } from "./a";\nexport const a = A.B;\n`,
        "src/a.ts": `export declare const enum A {\n  B = 1,\n}\n`,
      });
      const built = await bun(String(dir), "build", "--library", "--no-bundle", `--format=${format}`);
      expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
        errors: ['error: No matching export in "src/a.ts" for import "A"'],
        exitCode: 1,
      });
    });
  });

  describe.each(["--format=esm", "--format=cjs", "--format=cjs --no-bundle"])("%s", flags => {
    test.each<[string, string, Record<string, string>]>([
      ["a promise", "1", { "src/index.js": `module.exports = Promise.resolve(1);\n` }],
      [
        "a getter that throws",
        `{"a":1}`,
        {
          "src/index.js": `module.exports = Object.defineProperty({ a: 1 }, "b", { get() { throw new Error("b"); } });\n`,
          "src/index.d.ts": `declare const a: { a: 1; readonly b: never };\nexport = a;\n`,
        },
      ],
      [
        "null",
        "null",
        {
          "src/index.js": `module.exports = JSON.parse("null");\n`,
          "src/index.d.ts": `declare const a: null;\nexport default a;\n`,
        },
      ],
    ])("import() loads a CommonJS entry point that exports %s", async (_, printed, files) => {
      const app = `console.log(JSON.stringify(await (await import("./dist/index.js")).default));\n`;
      expect(await whatRuns({ ...files, "app.mjs": app }, ...flags.split(" "), "src/index.js")).toEqual({
        stdout: printed + "\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });

  const sharesState = {
    "src/state.ts": `export const state = { a: 0 };\n`,
    "app.mjs": `import { run } from "./dist/index.js";
import { state } from "./dist/state.js";
console.log(JSON.stringify([await run(), state.a]));
`,
  };
  const setsState = (specifier: string) =>
    `import { state } from "${specifier}";\nexport const run = (): number => ++state.a;\n`;
  describe.each([
    "--format=esm",
    "--format=cjs",
    "--format=esm --splitting",
    "--format=esm --no-bundle",
    "--format=cjs --no-bundle",
  ])("%s: an import of the package from itself", flags => {
    test.each<[string, Record<string, string>]>([
      ["finds an entry point without exports", { "src/index.ts": setsState("shapes/state") }],
      [
        "finds an entry point from a folder that has a package.json",
        {
          "src/index.ts": `export { run } from "./nested/run";\n`,
          "src/nested/run.ts": setsState("shapes/state"),
          "src/nested/package.json": JSON.stringify({ name: "nested" }),
        },
      ],
      [
        "finds a file by its path without exports",
        { "src/index.ts": `export { run } from "shapes/src/run";\n`, "src/run.ts": setsState("shapes/state") },
      ],
      [
        "finds an entry point whose exports name what another tool builds",
        {
          "package.json": JSON.stringify({
            name: "shapes",
            version: "1.0.0",
            exports: { ".": "./dist/index.js", "./state": "./dist/state.js" },
          }),
          "src/index.ts": setsState("shapes/state"),
        },
      ],
      [
        "doesn't find what an earlier build wrote",
        {
          "package.json": JSON.stringify({
            name: "shapes",
            version: "1.0.0",
            exports: { ".": "./dist/index.js", "./state": "./dist/state.js" },
          }),
          "src/index.ts": setsState("shapes/state"),
          "dist/state.js": `export const old = 1;\n`,
          "dist/state.d.ts": `export declare const old: 1;\n`,
        },
      ],
      [
        "can be import()",
        { "src/index.ts": `export const run = async () => ++(await import("shapes/state")).state.a;\n` },
      ],
    ])("%s", async (_, files) => {
      expect(await whatRuns({ ...sharesState, ...files }, ...flags.split(" "), "src/index.ts", "src/state.ts")).toEqual(
        {
          stdout: "[1,1]\n",
          stderr: "",
          exitCode: 0,
        },
      );
    });
  });

  test.each([
    ["--format=esm", `++require("shapes/state").state.a`, "[1,0]"],
    ["--format=esm --splitting", `++require("shapes/state").state.a`, "[1,1]"],
    ["--format=cjs", `++require("shapes/state").state.a`, "[1,1]"],
    ["--format=esm", `require.resolve("shapes/state").slice(-8)`, `["state.js",0]`],
    ["--format=cjs", `require.resolve("shapes/state").slice(-8)`, `["state.js",0]`],
  ])("%s: %s in the package", async (flags, returned, printed) => {
    const files = {
      ...sharesState,
      "src/index.ts": `export { run } from "./run.cjs";\n`,
      "src/run.cjs": `exports.run = () => ${returned};\n`,
    };
    expect(await whatRuns(files, ...flags.split(" "), "src/index.ts", "src/state.ts")).toEqual({
      stdout: printed + "\n",
      stderr: "",
      exitCode: 0,
    });
  });

  describe.each(["--format=cjs", "--format=cjs --minify", "--format=cjs --no-bundle", "--format=cjs --target=bun"])(
    "%s",
    flags => {
      test("import.meta and __filename say where the package is installed", async () => {
        const files = {
          "src/index.js": `const meta = import.meta;
const end = path => path.split(/[\\\\/]/).slice(-2).join("/");
export const run = () => [
  [import.meta.url, import.meta.filename, import.meta.path, meta.url, __filename].map(end),
  [import.meta.dirname, import.meta.dir, __dirname].map(end),
  [import.meta.file, import.meta.main, import.meta.env === globalThis.Bun?.env],
  [end(import.meta.resolve("./missing.js")), end(import.meta.resolve("shapes")), import.meta.resolve("fs")],
  typeof import.meta.require("fs").readFileSync,
];
`,
          "src/other.js": `export const other = 1;\n`,
          "app.mjs": `import { cpSync, readFileSync } from "node:fs";
cpSync("dist", "moved/to", { recursive: true });
console.log(JSON.stringify((await import("./moved/to/index.js")).run()));
console.log(readFileSync("dist/other.js", "utf8").includes("__filename"));
`,
        };
        const { stdout, stderr, exitCode } = await whatRuns(files, ...flags.split(" "), "src/index.js", "src/other.js");
        expect({
          stdout: stdout
            .trim()
            .split("\n")
            .map(line => JSON.parse(line)),
          stderr,
          exitCode,
        }).toEqual({
          stdout: [
            [
              Array(5).fill("to/index.js"),
              Array(3).fill("moved/to"),
              ["index.js", false, true],
              ["to/missing.js", "to/index.js", "node:fs"],
              "function",
            ],
            false,
          ],
          stderr: "",
          exitCode: 0,
        });
      });

      test("import.meta.glob() is still replaced", async () => {
        const files = {
          "src/index.js": `export const run = () => import.meta.glob("./pages/*.js", { eager: true, import: "a" });\n`,
          "src/pages/a.js": `export const a = 1;\n`,
        };
        expect(await whatRuns(files, ...flags.split(" "), "src/index.js")).toEqual({
          stdout: `{"./pages/a.js":1}\n`,
          stderr: "",
          exitCode: 0,
        });
      });

      test("a module with export and module.exports is both", async () => {
        const files = {
          "src/index.js": `export default function one() {\n  return 1;\n}\nexport const a = 2;\nmodule.exports = one;\n`,
          "app.mjs": `import one, { a } from "./dist/index.js";\nconsole.log(one(), one.default(), one.a, a);\n`,
        };
        expect(await whatRuns(files, ...flags.split(" "), "src/index.js")).toEqual({
          stdout: "1 1 2 2\n",
          stderr: "",
          exitCode: 0,
        });
      });
    },
  );

  const installed = (name: string, manifest: object, files: Record<string, string>, under = "") =>
    Object.fromEntries(
      Object.entries({ "package.json": JSON.stringify({ name, version: "1.0.0", ...manifest }), ...files }).map(
        ([path, contents]) => [`${under}node_modules/${name}/${path}`, contents],
      ),
    );
  const dependsOn = (manifest: object, files: Record<string, string>, own: object = {}) => ({
    "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { dependency: "1" }, ...own }),
    ...installed("dependency", manifest, files),
    ...installed("dependency", manifest, files, "dist/"),
  });
  const withMarker = `exports.__esModule = true;\nexports.default = () => 1;\n`;
  const withDefault = `export default function one(): number;\n`;
  const runsLikeItsSources: [string, string, Record<string, string>, string[]?][] = [
    [
      "a function that is imported is called without this",
      "[true,true,true,true]",
      {
        "src/index.ts":
          `import first, { second } from "./a";\n` +
          "export const run = () => [first(), second(), second?.(), (second as any)``];\n",
        "src/a.ts": `export default function first(this: unknown) {
  return this === undefined;
}
export { first as second };
`,
      },
    ],
    [
      "an ES module is strict",
      `[true,"TypeError"]`,
      {
        "src/index.ts": `import { write } from "./write";
function unbound(this: unknown) {
  return this === undefined;
}
export const run = () => [unbound(), write()];
`,
        "src/write.ts": `export function write() {
  try {
    (Object.freeze({ a: 1 }) as { a: number }).a = 2;
  } catch (error) {
    return (error as Error).name;
  }
}
`,
      },
    ],
    [
      "the default of an entry point in CommonJS is imported by the name of the package",
      "[2,2,2]",
      {
        "src/index.ts": `import other from "shapes/other";
import * as all from "shapes/other";
export const run = async () => [other.a + 1, all.a + 1, (await import("shapes/other")).default.a + 1];
`,
        "src/other.js": `exports.a = 1;\n`,
      },
      ["src/other.js"],
    ],
    [
      "exports.default without __esModule is a property like any other",
      `[{"default":1},{"default":1}]`,
      {
        "src/index.ts": `import other from "shapes/other";
import * as all from "shapes/other";
export const run = () => [other, { ...all }.default];
`,
        "src/other.js": `exports.default = 1;\n`,
      },
      ["src/other.js"],
    ],
    [
      "export * of an entry point with export and module.exports has what that exports",
      `[["b","run"],"function"]`,
      {
        "src/index.js": `export * from "./other.js";\nimport a from "./other.js";\nexport const run = () => typeof a;\n`,
        "src/other.js": `export const b = 1;\nexport default function a() {}\nmodule.exports = a;\n`,
        "app.mjs": `import { createRequire } from "node:module";
import * as imported from "./dist/index.js";
const { type } = createRequire(import.meta.url)("./dist/package.json");
console.log(JSON.stringify([Object.keys(type === "module" ? imported : imported.default).sort(), imported.run()]));
`,
      },
      ["src/other.js"],
    ],
    [
      "export and exports.a in one file are both exports",
      "1 2",
      {
        "src/index.js": `export const a = 1;\nexports.b = 2;\n`,
        "app.mjs": `import { a, b } from "./dist/index.js";\nconsole.log(a, b);\n`,
      },
    ],
    [
      "a package in the bundle gets its own version of a dependency",
      `[1,"2"]`,
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { dependency: "2" } }),
        "src/index.ts": `import { nested } from "bundled";
import { version } from "dependency";
export const run = (): [number, string] => [nested, version];
`,
        ...installed(
          "bundled",
          { exports: "./index.mjs" },
          {
            "index.mjs": `export { version as nested } from "dependency";\n`,
            "index.d.mts": `export { version as nested } from "dependency";\n`,
          },
        ),
        ...installed(
          "dependency",
          {},
          { "index.js": `exports.version = 1;\n`, "index.d.ts": `export declare const version: number;\n` },
          "node_modules/bundled/",
        ),
        ...installed(
          "dependency",
          { version: "2.0.0" },
          { "index.js": `exports.version = "2";\n`, "index.d.ts": `export declare const version: string;\n` },
        ),
        ...installed("dependency", { version: "2.0.0" }, { "index.js": `exports.version = "2";\n` }, "dist/"),
      },
    ],
    [
      "it's only the main module if it's run",
      `[[false,false],"[true,true]"]`,
      {
        "src/index.js": `export const run = () => [import.meta.main, require.main === module];
if (process.argv.includes("print")) console.log(JSON.stringify(run()));
`,
        "app.mjs": `import { execFileSync } from "node:child_process";
import { run } from "./dist/index.js";
const printed = execFileSync(process.execPath, ["dist/index.js", "print"], { encoding: "utf8" });
console.log(JSON.stringify([run(), printed.trim()]));
`,
      },
    ],
    [
      "__dirname, __filename and require.resolve() say where the package is installed",
      `[["moved",true],["moved",true],["moved",true],["moved",true]]`,
      {
        "src/index.js": `export const run = () => [
  __dirname + "/package.json",
  __filename,
  require.resolve("./worker.js"),
  require.resolve("./data.txt"),
];
`,
        "src/worker.js": `export const a = 1;\n`,
        "src/data.txt": "data",
        "app.mjs": `import { existsSync, renameSync, rmSync } from "node:fs";
import { basename, dirname } from "node:path";
renameSync("dist", "moved");
rmSync("src", { recursive: true });
const { run } = await import("./moved/index.js");
console.log(JSON.stringify(run().map(path => [basename(dirname(path)), existsSync(path)])));
`,
      },
    ],
    [
      `"type": "module": the default is exports.default if that's how the file is type-checked`,
      "[1,1,1,1]",
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", type: "module" }),
        "src/index.ts": `import bundled from "bundled";
import * as all from "bundled";
import own from "./own.cjs";
export const run = async () => [bundled(), { ...all }.default(), own(), (await import("bundled")).default()];
`,
        "src/own.cjs": withMarker,
        ...installed("bundled", {}, { "index.js": withMarker, "index.d.ts": withDefault }),
      },
    ],
    [
      `"type": "module": the default is module.exports with "module": "nodenext"`,
      "[1,1]",
      {
        "tsconfig.json": JSON.stringify({ compilerOptions: { module: "nodenext", allowJs: true, types: [] } }),
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", type: "module" }),
        "src/index.ts": `import bundled from "bundled";
import own from "./own.cjs";
export const run = () => [bundled.default(), own.default()];
`,
        "src/own.cjs": withMarker,
        ...installed("bundled", {}, { "index.js": withMarker, "index.d.ts": withDefault }),
      },
    ],
    [
      `"type": "module": the default is module.exports in JavaScript that isn't type-checked`,
      `[1,"export declare const run: () => number;\\n"]`,
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", type: "module" }),
        "src/index.js": `import bundled from "bundled";\nexport const run = () => bundled.default();\n`,
        "app.mjs": `import { readFileSync } from "node:fs";
import { run } from "./dist/index.js";
console.log(JSON.stringify([run(), readFileSync("dist/index.d.ts", "utf8")]));
`,
        ...installed("bundled", {}, { "index.js": withMarker, "index.d.ts": withDefault }),
      },
    ],
    ...["commonjs", "module"].map((type): [string, string, Record<string, string>] => [
      `"type": "${type}": the default of a dependency is exports.default if that's how the file is type-checked`,
      "[[1,1,1,1],1,1]",
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", type, dependencies: { marked: "1" } }),
        "src/index.ts": `import first, { default as second } from "marked";
import * as all from "marked";
export { default as passed } from "marked";
export * as namespace from "marked";
export const run = async () => [first(), second(), all.default(), (await import("marked")).default()];
`,
        "app.mjs": `import { namespace, passed, run } from "./dist/index.js";
console.log(JSON.stringify([await run(), passed(), namespace.default()]));
`,
        ...installed("marked", {}, { "index.js": withMarker, "index.d.ts": withDefault }),
        ...installed("marked", {}, { "index.js": withMarker }, "dist/"),
      },
    ]),
    [
      `"type": "module": the default of a dependency that has both formats is its default export`,
      "1",
      {
        "package.json": JSON.stringify({
          name: "shapes",
          version: "1.0.0",
          type: "module",
          dependencies: { both: "1" },
        }),
        "src/index.js": `import one from "both";\nexport const run = () => one();\n`,
        ...Object.assign(
          {},
          ...["", "dist/"].map(under =>
            installed(
              "both",
              { exports: { types: "./index.d.ts", import: "./index.mjs", require: "./index.js" } },
              { "index.mjs": `export default () => 1;\n`, "index.js": withMarker, "index.d.ts": withDefault },
              under,
            ),
          ),
        ),
      },
    ],
    [
      "the default of a dependency can be used before the file that imports it runs",
      "[1,1,1,1]",
      {
        "src/index.ts": `import one, * as all from "dependency";
import { early } from "./early";
export function late() {
  return [one(), { one }.one(), all.default(), { ...all }.default()];
}
export const run = () => early;
`,
        "src/early.ts": `import { late } from "./index";\nexport const early: number[] = late();\n`,
        ...dependsOn({}, { "index.js": withMarker, "index.d.ts": withDefault }),
      },
    ],
    [
      "the default of a dependency can be used before the file that exports it runs",
      "[1,1,1]",
      {
        "src/index.ts": `import first from "dependency";
export { first };
export { default as second } from "dependency";
export * as all from "dependency";
export { run } from "./early";
`,
        "src/early.ts": `import { all, first, second } from "./index";
const early = [first(), second(), all.default()];
export const run = (): number[] => early;
`,
        ...dependsOn({}, { "index.js": withMarker, "index.d.ts": withDefault }),
      },
    ],
    [
      "require() of what require.resolve() names is module.exports",
      `["function",{"a":1},"function"]`,
      {
        "src/index.js": `export const run = () => [
  typeof require(require.resolve("./function.cjs")),
  require(require.resolve("./members.cjs")),
  typeof require(require.resolve("./passes.cjs")),
];
`,
        "src/function.cjs": `module.exports = function () {};\n`,
        "src/members.cjs": `exports.a = 1;\n`,
        "src/passes.cjs": `module.exports = require("./class.cjs");\n`,
        "src/class.cjs": `module.exports = class {};\n`,
      },
    ],
    [
      "what require.resolve() names is the main module if it's run",
      `[1,"a","b"]`,
      {
        "src/index.js": `import { execFileSync } from "node:child_process";
import { a } from "./a.js";
const printed = path => execFileSync(process.execPath, [path], { encoding: "utf8" }).trim();
export const run = () => [a, printed(require.resolve("./a.js")), printed(require.resolve("./b.cjs"))];
`,
        "src/a.js": `export const a = 1;\nif (import.meta.main) console.log("a");\n`,
        "src/b.cjs": `if (require.main === module) console.log(require("./c.cjs"));\n`,
        "src/c.cjs": `module.exports = "b";\n`,
      },
    ],
    [
      "the default of a package that a pattern makes external is what its types say",
      "1",
      {
        "src/index.ts": `import one from "marked";\nexport const run = () => one();\n`,
        ...installed("marked", {}, { "index.js": withMarker, "index.d.ts": withDefault }),
        ...installed("marked", {}, { "index.js": withMarker }, "dist/"),
      },
      ["--external=mark*"],
    ],
    ...["browser", "bun"].flatMap(target =>
      ["ts", "js"].map((extension): [string, string, Record<string, string>, string[]] => [
        `--target=${target}: the default of a dependency with main and module is the same in Node.js, in .${extension}`,
        "[1,1]",
        {
          [`src/index.${extension}`]: `import one from "dependency";
export const run = async () => [one(), (await import("dependency")).default()];
`,
          ...dependsOn(
            { main: "index.js", module: "module.js" },
            { "index.js": withMarker, "module.js": `export default () => 1;\n`, "index.d.ts": withDefault },
            { type: "module" },
          ),
        },
        [`--target=${target}`],
      ]),
    ),
    [
      "Node.js finds the files of a dependency that has no exports",
      `[1,2,3,{"d":4}]`,
      {
        "src/index.js": `import { a } from "dependency/a";
import { b } from "dependency/b";
import { c } from "dependency/c";
import d from "dependency/d";
export const run = () => [a, b, c, d];
`,
        ...dependsOn(
          {},
          {
            "a/package.json": JSON.stringify({ main: "../lib/a.js" }),
            "lib/a.js": `exports.a = 1;\n`,
            "b/package.json": JSON.stringify({ main: "../lib/b.js" }),
            "b/index.js": `exports.b = 0;\n`,
            "lib/b.js": `exports.b = 2;\n`,
            "c.cjs": `exports.c = 3;\n`,
            "d.json": `{ "d": 4 }`,
          },
        ),
      },
    ],
    [
      "export * of a dependency without types, in a file that is exported, has its names",
      "1",
      {
        "src/index.js": `export * from "./inner.js";\n`,
        "src/inner.js": `export * from "dependency";\n`,
        ...dependsOn({}, { "index.js": `exports.run = () => 1;\n` }),
      },
    ],
    [
      "import.meta.resolve() resolves like import",
      `["imported.js","https://example.com/a.js","bun:sqlite","node:fs","node:fs/promises"]`,
      {
        "src/index.js": `export const run = () =>
  ["dependency", "https://example.com/a.js", "bun:sqlite", "fs", "node:fs/promises"].map(it =>
    import.meta.resolve(it).replace(/^file:.*\\//, ""),
  );
`,
        ...dependsOn({ type: "module", exports: { import: "./imported.js" } }, { "imported.js": `export {};\n` }),
      },
    ],
    [
      "JSON of a dependency can be imported in each way",
      "[1,1,1,1,1,1,1]",
      {
        "src/index.ts": `import a from "dependency/data.json" with { type: "json" };
import b from "dependency/data.json";
import { one } from "dependency/data.json";
import * as all from "dependency/data.json";
import { c } from "./passes";
export const run = async () => [
  a.one,
  b.one,
  c.one,
  one,
  all.one,
  (await import("dependency/data.json")).one,
  (await import("dependency/data.json", { with: { type: "json" } })).default.one,
];
`,
        "src/passes.ts": `export { default as c } from "dependency/data.json";\n`,
        ...dependsOn({}, { "data.json": `{ "one": 1 }` }),
      },
    ],
    [
      "a dependency is the same module however it's named",
      `[[true,true,true,true,true],["dependency","dependency/b"]]`,
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            ...JSON.parse(tsconfig).compilerOptions,
            paths: { "@b": ["./node_modules/dependency/lib/b"] },
          },
        }),
        "src/index.ts": `import { A } from "dependency";
import { B } from "dependency/b";
import { A as C } from "#a";
import { B as D } from "#all/b";
import { B as E } from "@b";
import { A as F } from "../node_modules/dependency/index.js";
export { A, B, C, D, E, F };
export const run = async () => [C === A, D === B, E === B, F === A, (await import("#a")).A === A];
`,
        "app.mjs": `import { readFileSync } from "node:fs";
import { run } from "./dist/index.js";
const named = readFileSync("dist/index.d.ts", "utf8").matchAll(/from "(.*)"/g);
console.log(JSON.stringify([await run(), [...new Set([...named].map(it => it[1]))]]));
`,
        ...dependsOn(
          { exports: { ".": "./index.js", "./*": "./lib/*.js" } },
          {
            "index.js": `exports.A = class {};\n`,
            "index.d.ts": `export declare class A {}\n`,
            "lib/b.js": `exports.B = class {};\n`,
            "lib/b.d.ts": `export declare class B {}\n`,
          },
          { imports: { "#a": "dependency", "#all/*": "dependency/*" } },
        ),
      },
    ],
    ...[[], ["--no-deprecated-namespace-object-setters"]].map(
      (flags): [string, string, Record<string, string>, string[]] => [
        `an ES module can assign what it exports to exports ${flags}`,
        "1",
        {
          "src/index.ts": `"use strict";
declare const module: any, exports: any;
export default function run() {
  return 1;
}
export { run };
exports.default = run;
module.exports.run = run;
module.exports = run;
`,
        },
        flags,
      ],
    ),
    [
      "the last of the keys that JSON has twice counts",
      `["b","a: string"]`,
      {
        "src/index.json": `{ "a": 1, "a": "b" }`,
        "app.mjs": `import { readFileSync } from "node:fs";
import { a } from "./dist/index.js";
console.log(JSON.stringify([a, ...readFileSync("dist/index.d.ts", "utf8").match(/\\ba: \\w+/g)]));
`,
      },
    ],
    [
      "what a dependency only declares as a type can be read",
      "[1,1]",
      {
        "src/index.js": `import { Client } from "dependency";
import { other } from "./other.ts";
export const run = () => [new Client().a, other()];
`,
        "src/other.ts": `import { Client } from "dependency";
// @ts-expect-error
export const other = (): number => new Client().a;
export { Client };
`,
        ...dependsOn(
          {},
          {
            "index.js": `exports.Client = class {\n  a = 1;\n};\n`,
            "index.d.ts": `export interface Client {\n  a: number;\n}\n`,
          },
        ),
      },
    ],
    [
      "JavaScript exports what a dependency only declares as a type",
      "1",
      {
        "src/index.js": `export { run } from "dependency";\n`,
        ...dependsOn({}, { "index.js": `exports.run = () => 1;\n`, "index.d.ts": `export interface run {}\n` }),
      },
    ],
    [
      "an imported type doesn't hide the global with its name",
      "[0,1]",
      {
        "src/index.ts": `import { Map, a } from "dependency";
export const run = () => [new Map().size, a];
export type Other = Map;
`,
        ...dependsOn(
          { type: "module", main: "index.js" },
          {
            "index.js": `export const a = 1;\n`,
            "index.d.ts": `export interface Map {}\nexport declare const a: 1;\n`,
          },
        ),
      },
    ],
    [
      "the metadata of a decorator can name an imported type",
      "1",
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            ...JSON.parse(tsconfig).compilerOptions,
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
          },
        }),
        "src/index.ts": `import { Options, a } from "dependency";
function decorate(..._: unknown[]) {}
class Decorated {
  @decorate method(_: Options) {
    return a;
  }
}
export const run = () => new Decorated().method({});
`,
        ...dependsOn(
          { type: "module", main: "index.js" },
          {
            "index.js": `export const a = 1;\n`,
            "index.d.ts": `export interface Options {}\nexport declare const a: 1;\n`,
          },
        ),
      },
    ],
    [
      "a const enum that a dependency only declares isn't imported",
      "1",
      {
        "src/index.ts": `export { Size, run } from "dependency";\n`,
        ...dependsOn(
          { type: "module", main: "index.js" },
          {
            "index.js": `export const run = () => 1;\n`,
            "index.d.ts": `export declare const run: () => 1;\nexport declare const enum Size {\n  Small,\n}\n`,
          },
        ),
      },
    ],
    [
      "what require.resolve() names has all its exports, although the package has no side effects",
      "[1,1,2]",
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", type: "module", sideEffects: false }),
        "src/index.js": `import { pathToFileURL } from "node:url";
import { a } from "./both.js";
export async function run() {
  const both = await import(pathToFileURL(require.resolve("./both.js")).href);
  return [a, both.a, both.b];
}
`,
        "src/both.js": `export { a } from "./a.js";\nexport { b } from "./b.js";\n`,
        "src/a.js": `export const a = 1;\n`,
        "src/b.js": `export const b = 2;\n`,
      },
    ],
    [
      "a parameter doesn't hide the import of a default that is read early",
      "[1,1,2,3,4,5]",
      {
        "src/index.ts": `import one, * as all from "dependency";
export { run } from "./early";
export function make(_one: number, _all: number, dependency: number, import_dependency: number) {
  return [one(), all.default(), _one, _all, dependency, import_dependency];
}
`,
        "src/early.ts": `import { make } from "./index";\nconst made = make(2, 3, 4, 5);\nexport const run = () => made;\n`,
        ...dependsOn({}, { "index.js": withMarker, "index.d.ts": withDefault }),
      },
    ],
    [
      "a file that is right in node_modules goes into a folder that is packed",
      `[1,["_node_modules"]]`,
      {
        "src/index.ts": `export { run } from "single";\n`,
        "app.mjs": `import { readdirSync } from "node:fs";
import { run } from "./dist/index.js";
console.log(JSON.stringify([run(), readdirSync("dist").filter(name => name.startsWith("_"))]));
`,
        "node_modules/single.js": `export const run = () => 1;\n`,
        "node_modules/single.d.ts": `export declare const run: () => 1;\n`,
      },
    ],
    [
      "the style sheet of a dependency is bundled",
      `[1,[true]]`,
      {
        "src/index.js": `import "dependency/style.css";\nexport const run = () => 1;\n`,
        "app.mjs": `import { readFileSync } from "node:fs";
import { run } from "./dist/index.js";
const { exports } = JSON.parse(readFileSync("dist/package.json", "utf8"));
const exported = Object.values(exports).filter(it => it.default?.endsWith(".css"));
console.log(JSON.stringify([run(), exported.map(it => readFileSync("dist/" + it.default, "utf8").includes("red"))]));
`,
        ...dependsOn({}, { "style.css": `a { color: red }\n` }),
      },
    ],
    [
      "export * of data and of a CSS module has their names",
      `[1,2,"string"]`,
      {
        "src/index.js": `export * from "./a.json";\nexport * from "./inner.js";\n`,
        "src/inner.js": `export * from "./b.toml";\nexport * from "./c.module.css";\n`,
        "src/a.json": `{ "a": 1 }`,
        "src/b.toml": `b = 2\n`,
        "src/c.module.css": `.c { color: red }\n`,
        "app.mjs": `import * as all from "./dist/index.js";
const { a, b, c } = { ...all.default, ...all };
console.log(JSON.stringify([a, b, typeof c]));
`,
      },
    ],
    [
      "require() of a CSS module has its classes",
      `["string","string"]`,
      {
        "src/index.js": `import imported from "./a.module.css";
export const run = () => [typeof imported.a, typeof require("./a.module.css").a];
`,
        "src/a.module.css": `.a { color: red }\n`,
      },
    ],
    [
      "a CSS module that is an entry point has its classes",
      `"string"`,
      {
        "src/index.js": `import classes from "./index.module.css";\nexport const run = () => typeof classes.a;\n`,
        "src/index.module.css": `.a { color: red }\n`,
      },
    ],
  ];
  describe.each([
    "--format=esm",
    "--format=cjs",
    "--format=esm --splitting",
    "--format=esm --no-bundle",
    "--format=cjs --no-bundle",
  ])("%s", flags => {
    test("the default of a dependency that has a default is the same in Node.js and Bun", async () => {
      using dir = tempDir("library-default-in-default", {
        "tsconfig.json": tsconfig,
        "src/index.ts": `import outer, * as all from "dependency";
export const run = async () => [outer.a, all.default.a, (await import("dependency")).default.a];
`,
        "app.mjs": `import { run } from "./dist/index.js";\nconsole.log(JSON.stringify(await run()));\n`,
        ...dependsOn(
          {},
          {
            "index.js": `exports.__esModule = true;\nexports.default = { __esModule: true, default: {}, a: 1 };\n`,
            "index.d.ts": `declare const outer: { default: {}; a: number };\nexport default outer;\n`,
          },
        ),
      });
      const built = await bun(String(dir), "build", "--library", ...flags.split(" "), "src/index.ts");
      expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
        errors: null,
        exitCode: 0,
      });
      const printed = { stdout: "[1,1,1]\n", stderr: "", exitCode: 0 };
      expect(
        await Promise.all([run(String(dir), [Bun.which("node") ?? bunExe(), "app.mjs"]), bun(String(dir), "app.mjs")]),
      ).toEqual([printed, printed]);
    });

    test.each(runsLikeItsSources)("%s", async (_, printed, files, others = []) => {
      const entryPoints = Object.keys(files).filter(path => path.startsWith("src/index"));
      expect(await whatRuns(files, ...flags.split(" "), ...entryPoints, ...others)).toEqual({
        stdout: printed + "\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("the project can be in node_modules", async () => {
      using dir = tempDir("library-in-node-modules", {
        ...installed(
          "shapes",
          {},
          {
            "tsconfig.json": tsconfig,
            "src/index.ts": `export * from "shapes/extra";\nexport { helper } from "./helper";\n`,
            "src/extra.ts": `export const extra = 1;\n`,
            "src/helper.ts": `export const helper = 2;\n`,
          },
        ),
      });
      const project = join(String(dir), "node_modules/shapes");
      const built = await bun(project, "build", "--library", ...flags.split(" "), "src/index.ts", "src/extra.ts");
      expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
        errors: null,
        exitCode: 0,
      });
      expect(filesIn(join(project, "dist")).filter(path => path.includes("/"))).toEqual([]);
      expect(text(join(project, "dist/index.d.ts"))).toBe(
        `export * from "./extra.js";\nexport { helper } from "./helper.js";\n`,
      );
    });

    test("doesn't overwrite a module in --outdir that it imports", async () => {
      using dir = tempDir("library-imports-from-outdir", {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
        "src/index.js": `export { a as b } from "../dist/index.js";\n`,
        "dist/index.js": `export const a = 1;\n`,
      });
      const refused = await bun(String(dir), "build", "--library", ...flags.split(" "), "src/index.js");
      expect({ stderr: refused.stderr.replaceAll("\\", "/"), exitCode: refused.exitCode }).toEqual({
        stderr: "error: dist/index.js is imported, and would be overwritten. Choose another --outdir\n",
        exitCode: 1,
      });
      expect(text(join(String(dir), "dist/index.js"))).toBe(`export const a = 1;\n`);
    });

    test.each([
      ["index.d.ts", "src/index.ts", `import type { A } from "../dist/index";\nexport const a: A = 1;\n`],
      ["index.d.ts", "src/index.ts", `export type { A } from "../dist/index";\nexport const a = 1;\n`],
      ["README.md", "src/index.js", `export { default } from "../dist/README.md" with { type: "text" };\n`],
    ])("doesn't overwrite %s in --outdir, which %s imports", async (name, entryPoint, contents) => {
      using dir = tempDir("library-imports-other-from-outdir", {
        "tsconfig.json": tsconfig,
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
        "README.md": "# Shapes\n",
        [entryPoint]: contents,
        [`dist/${name}`]: `export type A = 1;\n`,
      });
      const refused = await bun(String(dir), "build", "--library", ...flags.split(" "), entryPoint);
      expect({ errors: refused.stderr.replaceAll("\\", "/").match(/^error.*$/gm), exitCode: refused.exitCode }).toEqual(
        {
          errors: [`error: dist/${name} is imported, and would be overwritten. Choose another --outdir`],
          exitCode: 1,
        },
      );
      expect(text(join(String(dir), "dist", name))).toBe(`export type A = 1;\n`);
    });

    test("makes way for a declaration file in --outdir that it imports", async () => {
      using dir = tempDir("library-imports-types-from-outdir", {
        "tsconfig.json": tsconfig,
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
        "src/index.ts": `export type { A } from "../dist/types";\nexport { b } from "./types";\n`,
        "src/types.ts": `export const b = 2;\n`,
        "dist/types.d.ts": `export type A = 1;\n`,
      });
      const built = await bun(String(dir), "build", "--library", ...flags.split(" "), "src/index.ts");
      expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
        errors: null,
        exitCode: 0,
      });
      expect(["index.d.ts", "types.d.ts", "types-2.d.ts"].map(name => text(join(String(dir), "dist", name)))).toEqual([
        `export type { A } from "./types.js";\nexport { b } from "./types-2.js";\n`,
        `export type A = 1;\n`,
        `export declare const b = 2;\n`,
      ]);
    });

    test("all files are packed, whatever they are called", async () => {
      using dir = tempDir("library-names-like-globs", {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
        "src/index.js": `export * from "./[a].js";
export * from "./(b)/{c}.js";
export * from "./!d.js";
export { default } from "./[e].png";
`,
        "src/[a].js": `export const a = 1;\n`,
        "src/(b)/{c}.js": `export const c = 1;\n`,
        "src/!d.js": `export const d = 1;\n`,
        "src/[e].png": "e",
      });
      const built = await bun(String(dir), "build", "--library", ...flags.split(" "), "src/index.js");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      const packed = await bun(join(String(dir), "dist"), "pm", "pack", "--dry-run");
      expect([...packed.stdout.matchAll(/^packed \S+ (.*)$/gm)].map(it => it[1]).sort()).toEqual(
        filesIn(join(String(dir), "dist")),
      );
    });
  });

  test.skipIf(isWindows)("--no-bundle: the files have names that Windows can have", async () => {
    using dir = tempDir("library-names-for-windows", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.js": `export * from "./a*b.js";\nexport { default } from "./c:d.png";\n`,
      "src/a*b.js": `export const a = 1;\n`,
      "src/c:d.png": "c",
    });
    const args = ["--no-bundle", "--asset-naming=[name].[ext]", "src/index.js"];
    const built = await bun(String(dir), "build", "--library", ...args);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist")).filter(path => !path.endsWith(".d.ts"))).toEqual([
      "a_2ab.js",
      "c_3ad.png",
      "index.js",
      "package.json",
    ]);
  });

  test.each(["--library", "--dts"])("%s --target=bun --format=cjs: a database can be embedded", async flag => {
    using dir = tempDir("library-embedded-database", {
      "src/index.js": `import a from "./a.db" with { type: "sqlite", embed: "true" };
export const one = a.query("select one from numbers").get().one;
`,
    });
    const database = new Database(join(String(dir), "src/a.db"));
    database.run("create table numbers as select 1 as one");
    database.close();
    const args = ["--target=bun", "--format=cjs", "--outdir=dist", "src/index.js"];
    const built = await bun(String(dir), "build", flag, ...args);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(await bun(String(dir), "-p", `require("./dist/index.js").one`)).toEqual({
      stdout: "1\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(["--library", "--dts"])(
    "%s --target=browser --format=cjs: a file with the hashbang of Bun has import.meta",
    async flag => {
      using dir = tempDir("library-hashbang", {
        "src/index.js": `#!/usr/bin/env bun\nconsole.log(typeof import.meta.dir, typeof import.meta.url);\n`,
      });
      const args = ["--target=browser", "--format=cjs", "--outdir=dist", "src/index.js"];
      const built = await bun(String(dir), "build", flag, ...args);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(await bun(String(dir), "dist/index.js")).toEqual({ stdout: "string string\n", stderr: "", exitCode: 0 });
    },
  );

  test.each([[[]], [["--minify-whitespace"]]])(
    "%j: the .aot.ts file leaves it to Bun to look for __esModule",
    async flags => {
      using dir = tempDir("library-typed-marker", {
        "tsconfig.json": tsconfig,
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { marked: "1" } }),
        "src/index.ts": `import A from "marked";
export { A };
export const a: A = new A();
export const load = async (): Promise<A> => new (await import("marked")).default();
`,
        ...installed(
          "marked",
          {},
          {
            "index.js": `exports.__esModule = true;\nexports.default = class {};\n`,
            "index.d.ts": `export default class A {}\n`,
          },
        ),
      });
      const built = await bun(String(dir), "build", "--library", ...flags, "src/index.ts");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(text(join(String(dir), "dist/index.aot.ts")).replace(/\/\/.*|\s/g, "")).toBe(
        `importtypeA2from"marked";importAfrom"marked";consta:A2=newA;` +
          `constload=async():Promise<A2>=>new(awaitimport("marked")).default;export{A,a,load};`,
      );
    },
  );

  test("__dirname in an ES module doesn't cost the .aot.ts file", async () => {
    using dir = tempDir("library-typed-dirname", {
      "tsconfig.json": tsconfig,
      "src/index.ts": `export const where: string[] = [__dirname, __filename];\n`,
      "src/node.d.ts": `declare const __dirname: string, __filename: string;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist"))).toContain("index.aot.ts");
  });

  test.each<[string, unknown, object, string[]]>([
    [
      "null closes a subpath and a condition",
      { ".": { browser: null, default: "./src/index.ts" }, "./b": null, "./c/*": null, "./package.json": null },
      { ".": { browser: null, default: untypedConditions("index") } },
      [],
    ],
    [
      "null stays where TypeScript doesn't look",
      { ".": { require: null, import: "./src/index.ts" }, "./b": { node: null, default: "./src/b.ts" }, "./c/*": null },
      {
        ".": { require: null, import: untypedConditions("index") },
        "./b": untypedConditions("b"),
        "./package.json": "./package.json",
      },
      [`warn: dist/package.json has no "node": null for "./b", because TypeScript would find no types`],
    ],
    [
      "null alone is no exports",
      null,
      {
        ".": untypedConditions("index"),
        "./b": untypedConditions("b"),
        "./c/d": untypedConditions("c/d"),
        "./package.json": "./package.json",
      },
      [],
    ],
    [
      "a pattern is a subpath for each entry point that it matches",
      { ".": "./src/index.ts", "./*": null, "./e/*.js": { import: "./dist/*.mjs", default: "./dist/*.js" } },
      {
        ".": untypedConditions("index"),
        "./e/index.js": untypedConditions("index"),
        "./e/b.js": untypedConditions("b"),
        "./e/c/d.js": untypedConditions("c/d"),
      },
      [
        `warn: dist/package.json has no "import" condition for "./e/*.js", because this build doesn't write ./dist/index.mjs`,
      ],
    ],
    [
      "the pattern that Node.js would choose counts",
      { "./*": "./src/*.ts", "./c/*": null, "./index": null },
      { ".": untypedConditions("index"), "./b": untypedConditions("b"), "./package.json": "./package.json" },
      [],
    ],
    [
      "an entry point doesn't get a name that is closed",
      { ".": "./src/b.ts", "./index": null, "./c/*": null },
      { ".": untypedConditions("b"), "./package.json": "./package.json" },
      [],
    ],
  ])("exports: %s", async (_, authored, written, warnings) => {
    using dir = tempDir("library-authored-exports", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: authored }),
      "src/index.ts": `export const a = 1;\n`,
      "src/b.ts": `export const b = 1;\n`,
      "src/c/d.ts": `export const d = 1;\n`,
    });
    const args = ["--no-bundle", "src/index.ts", "src/b.ts", "src/c/d.ts"];
    const built = await bun(String(dir), "build", "--library", ...args);
    expect({ stderr: built.stderr.match(/^(error|warn: dist).*$/gm) ?? [], exitCode: built.exitCode }).toEqual({
      stderr: warnings,
      exitCode: 0,
    });
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual(written);
  });

  test("exports: each * of a target stands for the same", async () => {
    using dir = tempDir("library-repeated-star", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: { "./c/*": "./src/*/*.js" } }),
      "src/a/a.js": `export const a = 1;\n`,
      "src/a/b.js": `export const b = 1;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--root=src", "src/a/a.js", "src/a/b.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      "./c/a": untypedConditions("a/a"),
      "./a/a": untypedConditions("a/a"),
      "./a/b": untypedConditions("a/b"),
      "./package.json": "./package.json",
    });
  });

  test("exports and bin can name an output whose name is escaped", async () => {
    using dir = tempDir("library-escaped-output", {
      "package.json": JSON.stringify({
        name: "shapes",
        version: "1.0.0",
        exports: { ".": "./dist/index.js", "./a": "./dist/é.js", "./b/*": "./dist/ü/*.js" },
        bin: { tool: "./dist/é.js" },
      }),
      "src/index.js": `export { a } from "shapes/a";\n`,
      "src/é.js": `export const a = 1;\n`,
      "src/ü/ñ.js": `export const b = 1;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.js", "src/é.js", "src/ü/ñ.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const { exports, bin } = json(join(String(dir), "dist/package.json"));
    expect({ exports, bin }).toEqual({
      exports: {
        ".": untypedConditions("index"),
        "./a": untypedConditions("_e9"),
        "./b/ñ": untypedConditions("_fc/_f1"),
        "./ü/ñ": untypedConditions("_fc/_f1"),
        "./package.json": "./package.json",
      },
      bin: { tool: "./_e9.js" },
    });
  });

  test(`exports: there is no main if "." is null`, async () => {
    using dir = tempDir("library-closed-root", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: { ".": null } }),
      "src/index.js": `export const a = 1;\n`,
      "src/b.js": `export const b = 1;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.js", "src/b.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const { main, module, types, exports } = json(join(String(dir), "dist/package.json"));
    expect({ main, module, types, exports: Object.keys(exports) }).toEqual({ exports: ["./b", "./package.json"] });
  });

  test.each([
    ["--target=node", ["./index.css", "./theme.css"], []],
    ["--target=browser", ["./index.css", "./theme.css"], []],
    ["--entry-naming=[dir]/[name].js", ["./index.css", "./theme.css"], []],
    ["--target=node --no-bundle", ["./b.css", "./index.css", "./theme.css"], []],
    ["--target=browser --no-bundle", ["./a-module.css", "./b.css", "./theme.css"], ["./a-module.css", "./b.css"]],
    [
      "--target=browser --no-bundle --format=cjs",
      ["./a-module.css", "./b.css", "./theme.css"],
      ["./a-module.css", "./b.css"],
    ],
  ])("%s: style sheets are exported", async (flags, exported, imported) => {
    using dir = tempDir("library-style-sheets", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", sideEffects: false }),
      "src/index.js": `import a from "./a.module.css";\nimport "./b.css";\nexport const name = a.a;\n`,
      "src/a.module.css": `.a { color: red }\n`,
      "src/b.css": `b { color: red }\n`,
      "src/theme.css": `c { color: red }\n`,
    });
    const built = await bun(String(dir), "build", "--library", ...flags.split(" "), "src/index.js", "src/theme.css");
    const isBundled = !flags.includes("--no-bundle");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({
      stderr: isBundled ? "" : flags.includes("cjs") ? NO_TYPED_FILES_WITHOUT_ESM : NO_TYPED_FILES_WITHOUT_BUNDLING,
      exitCode: 0,
    });
    const { exports, sideEffects } = json(join(String(dir), "dist/package.json"));
    const imports = new Bun.Transpiler().scanImports(text(join(String(dir), "dist/index.js")));
    expect({
      exports,
      sideEffects,
      imports: imports.map(it => it.path),
      types: exported.map(path => text(join(String(dir), "dist", path + ".d.ts"))),
    }).toEqual({
      exports: {
        ".": (isBundled ? conditions : untypedConditions)("index"),
        ...Object.fromEntries(
          exported.map(path => [path.replace("-module", ".module"), { types: path + ".d.ts", default: path }]),
        ),
        "./package.json": "./package.json",
      },
      sideEffects: ["**/*.css"],
      imports: imported,
      types: exported.map(() => "export {};\n"),
    });
  });

  test.each([
    [
      "esm",
      `import "./a.css";\nimport b from "./b.module.css";\nimport "./c.js";\nimport "./d.css";\nexport { b };\n`,
      ["./a.css", "./b-module.css", "./c.js", "./d.css"],
    ],
    [
      "cjs",
      `import "./a.css";\nimport b from "./b.module.css";\nimport "./c.js";\nimport "./d.css";\nexport { b };\n`,
      ["./a.css", "./b-module.css", "./c.js", "./d.css"],
    ],
    [
      "cjs",
      `require("./a.css");\nexports.b = require("./b.module.css");\nrequire("./c.js");\nrequire("./d.css");\n`,
      ["./a.css", "./b-module.css", "./c.js", "./d.css"],
    ],
    ["esm", `import "./a.css";\nexport const b = require("./b.module.css");\n`, ["./a.css", "./index.css"]],
  ])("--no-bundle --target=browser --format=%s: style sheets stay in order", async (format, index, imported) => {
    using dir = tempDir("library-style-sheets-in-order", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.js": index,
      "src/a.css": `a { color: red }\n`,
      "src/b.module.css": `.b { color: red }\n`,
      "src/c.js": `globalThis.c = 1;\nexport {};\n`,
      "src/d.css": `d { color: red }\n`,
    });
    const flags = ["--no-bundle", "--target=browser", `--format=${format}`];
    const built = await bun(String(dir), "build", "--library", ...flags, "src/index.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const imports = new Bun.Transpiler().scanImports(text(join(String(dir), "dist/index.js")));
    expect(imports.map(it => it.path).filter(path => !path.startsWith("./index-"))).toEqual(imported);
  });

  describe.each(["--format=cjs", "--format=cjs --no-bundle", "--format=cjs --minify"])("%s", flags => {
    test.each([
      `export const a = 1;\nmodule.exports = require("path");\n`,
      `import path from "path";\nexport const a = 1;\nexport default path;\nmodule.exports = path;\n`,
    ])("an object of another module that is assigned to module.exports isn't changed: %j", async index => {
      const files = {
        "src/index.js": index,
        "app.cjs": `const [original, copy] = [require("node:path"), require("./dist/index.js")];
console.log(copy.a, copy.join === original.join, ["a", "default", "__esModule"].some(name => name in original));
`,
        "app.mjs": `import "./app.cjs";\n`,
      };
      expect(await whatRuns(files, ...flags.split(" "), "src/index.js")).toEqual({
        stdout: "1 true false\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("a class of another module that is assigned to module.exports isn't changed", async () => {
      const files = {
        "src/index.js": `export const a = 1;\nmodule.exports = require("events");\n`,
        "app.mjs": `import Original from "node:events";
import Copy from "./dist/index.js";
class Derived extends Copy {}
console.log("a" in Original, Copy.a, new Copy() instanceof Original, new Original() instanceof Copy);
console.log(new Derived() instanceof Derived, new Derived() instanceof Original);
`,
      };
      expect(await whatRuns(files, ...flags.split(" "), "src/index.js")).toEqual({
        stdout: "false 1 true true\ntrue true\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });

  test.each(["--format=cjs", "--format=cjs --no-bundle"])("%s: CommonJS doesn't become strict", async flags => {
    const files = {
      "src/index.ts": `export { run } from "./sloppy.cjs";\n`,
      "src/sloppy.cjs": `module.exports = { run: () => Object.freeze({ a: 1 }).a++ };\n`,
    };
    expect(await whatRuns(files, ...flags.split(" "), "src/index.ts")).toEqual({
      stdout: "1\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--format=cjs --target=browser: import.meta is empty", async () => {
    const files = { "src/index.js": `export const run = () => import.meta;\n` };
    expect(await whatRuns(files, "--format=cjs", "--target=browser", "src/index.js")).toEqual({
      stdout: "{}\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["dependencies", "*", "dependency/file.js", []],
    ["peerDependencies", "^1.0.0", "dependency/file.js", []],
    [
      "peerDependencies",
      "^1 || ^2",
      "dependency/file",
      [`warn: Node.js only finds this in the installed version of "dependency" as "dependency/file.js"`],
    ],
  ])("a file of a package without exports, in %s as %s, is imported as %s", async (field, range, path, warnings) => {
    using dir = tempDir("library-file-of-dependency", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", [field]: { dependency: range } }),
      "src/index.ts": `export { a } from "dependency/file";\n`,
      "node_modules/dependency/package.json": JSON.stringify({ name: "dependency", version: "1.0.0" }),
      "node_modules/dependency/file.js": `exports.a = 1;\n`,
      "node_modules/dependency/file.d.ts": `export declare const a: 1;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ warnings: built.stderr.match(/^(warn|error).*$/gm) ?? [], exitCode: built.exitCode }).toEqual({
      warnings,
      exitCode: 0,
    });
    const imports = new Bun.Transpiler().scanImports(text(join(String(dir), "dist/index.js")));
    expect({ imports: imports.map(it => it.path), types: text(join(String(dir), "dist/index.d.ts")) }).toEqual({
      imports: [path],
      types: `export { a } from "${path}";\n`,
    });
  });

  test("a folder of a dependency that has one file for bundlers and one for Node.js keeps its name", async () => {
    using dir = tempDir("library-folder-of-dependency", {
      "src/index.js": `export { a } from "dependency/a";\n`,
      ...dependsOn(
        {},
        {
          "a/package.json": JSON.stringify({ main: "../node/a.js", module: "./index.js" }),
          "a/index.js": `export const a = 1;\n`,
          "node/a.js": `exports.a = 1;\n`,
        },
      ),
    });
    const built = await bun(String(dir), "build", "--library", "src/index.js");
    expect({ warnings: built.stderr.match(/^(warn|error).*$/gm), exitCode: built.exitCode }).toEqual({
      warnings: [`warn: Node.js only finds this in the installed version of "dependency" as "dependency/node/a.js"`],
      exitCode: 0,
    });
    const imports = new Bun.Transpiler().scanImports(text(join(String(dir), "dist/index.js")));
    expect(imports.map(it => it.path)).toEqual(["dependency/a"]);
  });

  test("a warning in a file that require.resolve() names is printed once", async () => {
    using dir = tempDir("library-warns-once", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.js": `export const path = require.resolve("./worker.js");\n`,
      "src/worker.js": `/** @jsxRuntime preserve */\nexport const a = 1;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.js");
    expect({ warnings: built.stderr.match(/^(warn|error).*$/gm), exitCode: built.exitCode }).toEqual({
      warnings: [`warn: Unsupported JSX runtime: "preserve"`],
      exitCode: 0,
    });
  });

  test.each(["--format=esm", "--splitting", "--minify"])(
    "%s: the default of a dependency is there for all code in the bundle",
    async flag => {
      const files = {
        "src/index.ts": `export { run } from "./early";
import one from "dependency";
export { default as passed } from "dependency";
export function late() {
  return one();
}
`,
        "src/early.ts": `import { late, passed } from "./index";
const early = [late(), passed()];
export const run = (): number[] => early;
`,
        ...dependsOn({}, { "index.js": withMarker, "index.d.ts": withDefault }),
      };
      expect(await whatRuns(files, flag, "src/index.ts")).toEqual({ stdout: "[1,1]\n", stderr: "", exitCode: 0 });
    },
  );

  test("the .aot.ts file has no check in a file that imports itself", async () => {
    using dir = tempDir("library-typed-cycle", {
      "tsconfig.json": tsconfig,
      "src/index.ts": `import one from "dependency";
export { early } from "./early";
export function late(): number {
  return one();
}
`,
      "src/early.ts": `import { late } from "./index";\nexport const early: number = late();\n`,
      ...dependsOn({}, { "index.js": withMarker, "index.d.ts": withDefault }),
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(text(join(String(dir), "dist/index.aot.ts")).replace(/\/\/.*|\s/g, "")).toBe(
      `importonefrom"dependency";constearly:number=late();functionlate():number{returnone();}export{early,late};`,
    );
  });

  test("--no-bundle --format=cjs: an entry point with exports.default can be in a cycle", async () => {
    const files = {
      "src/index.js": `exports.__esModule = true;\nexports.a = 1;\nexports.default = require("./b.js").b;\n`,
      "src/b.js": `exports.b = require("./index.js").a;\n`,
      "app.mjs": `import a from "./dist/index.js";\nconsole.log(a.default);\n`,
    };
    expect(await whatRuns(files, "--no-bundle", "--format=cjs", "src/index.js")).toEqual({
      stdout: "1\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--target=bun: export * of a dependency, in a file that is bundled, can have any name", async () => {
    using dir = tempDir("library-star-of-any-name", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { dependency: "1.0.0" } }),
      "node_modules/dependency/é.js": `export const a = 1;\n`,
      "src/index.js": `export * from "./nested.js";\n`,
      "src/nested.js": `export * from "dependency/é.js";\n`,
      "app.mjs": `import { a } from "./dist/index.js";\nconsole.log(a);\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--target=bun", "src/index.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(await bun(String(dir), "app.mjs")).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  });

  test("--splitting: import() gets all that an entry point in CommonJS exports", async () => {
    const files = {
      "src/index.ts": `export const run = async () => (await import("./old.cjs")).named;\n`,
      "app.mjs": `import { run } from "./dist/index.js";\nimport old from "./dist/old.js";\nconsole.log(await run(), old);\n`,
      ...withDefaultMember,
    };
    expect(await whatRuns(files, "--splitting", "src/index.ts", "src/old.cjs")).toEqual({
      stdout: "named default\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("--target=bun --format=cjs: only a package loses the wrapper that only Bun can load", async () => {
    using dir = tempDir("library-bun-commonjs", { "src/index.js": `export const a = 1;\n` });
    const firstLines = ["--library", "--dts"].map(async flag => {
      const built = await bun(
        String(dir),
        "build",
        flag,
        "src/index.js",
        "--target=bun",
        "--format=cjs",
        `--outdir=a${flag}`,
      );
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return text(join(String(dir), `a${flag}/index.js`)).startsWith("// @bun @bun-cjs\n");
    });
    expect(await Promise.all(firstLines)).toEqual([false, true]);
  });

  test("a pattern of a linked package names what it imports by the name of the package", async () => {
    const real = "node_modules/.bun/images@1.0.0/node_modules/images";
    using dir = tempDir("library-pattern-of-linked-package", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, types: ["images/types/global"] },
      }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", peerDependencies: { images: "*" } }),
      "src/index.ts": `export type { Image } from "./a.png";\n`,
      [`${real}/package.json`]: JSON.stringify({ name: "images", version: "1.0.0" }),
      [`${real}/types/global.d.ts`]: `declare module "*.png" {\n  type Image = import("../image").Image;\n}\n`,
      [`${real}/image.d.ts`]: `export interface Image { src: string }\n`,
    });
    symlinkSync(join(String(dir), real), join(String(dir), "node_modules/images"), "junction");
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "dist/_.png.d.ts"), "utf8")).toBe(
      `export type Image = import("images/image.js").Image;\nexport {};\n`,
    );
  });

  test("a type error in a file that only a global imports fails the build", async () => {
    using dir = tempDir("library-error-behind-global", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export const read = () => named;\n`,
      "src/globals.d.ts": `declare const named: import("./named").Named;\n`,
      "src/named.ts": `export interface Named { a: number }\nexport const wrong: number = "";\n`,
    });
    const refused = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(refused.stderr.match(/^error: TS\d+/gm)).toEqual(["error: TS2322"]);
    expect(refused.exitCode).toBe(1);
  });

  test("dependencies and peerDependencies stay imports, devDependencies are bundled", async () => {
    using dir = tempDir("library-externals", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({
        name: "uses",
        version: "1.0.0",
        dependencies: { dep: "1" },
        peerDependencies: { peer: "1" },
        optionalDependencies: { optional: "1" },
        devDependencies: { dev: "1" },
      }),
      "index.ts": `import { dep } from "dep";\nimport { inner } from "dep/inner";\nimport { peer } from "peer";\nimport { optional } from "optional";\nimport { dev } from "dev";\nexport const all: string[] = [dep, inner, peer, optional, dev];\n`,
      ...Object.fromEntries(
        ["dep", "peer", "optional", "dev"].flatMap(name => [
          [
            `node_modules/${name}/package.json`,
            JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js", types: "index.d.ts" }),
          ],
          [`node_modules/${name}/index.js`, `export const ${name} = "from ${name}";\n`],
          [`node_modules/${name}/index.d.ts`, `export declare const ${name}: string;\n`],
        ]),
      ),
      "node_modules/dep/inner.js": `export const inner = "from dep/inner";\n`,
      "node_modules/dep/inner.d.ts": `export declare const inner: string;\n`,
    });
    const built = await bun(String(dir), "build", "--library");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    const javascript = readFileSync(join(String(dir), "dist/index.js"), "utf8");
    expect([...javascript.matchAll(/from "([^"]+)"/g)].map(match => match[1]).sort()).toEqual([
      "dep",
      "dep/inner.js",
      "optional",
      "peer",
    ]);
    expect(javascript).toContain(`"from dev"`);
  });

  test("process.env.NODE_ENV and JSX are left for whoever uses the package", async () => {
    using dir = tempDir("library-neutral", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, jsx: "react-jsx" },
      }),
      "package.json": JSON.stringify({ name: "neutral", version: "1.0.0", peerDependencies: { react: "*" } }),
      "index.tsx": `declare const process: { env: Record<string, string | undefined> };\nexport const mode = process.env.NODE_ENV;\nexport const element = <div />;\n`,
      "node_modules/react/package.json": JSON.stringify({
        name: "react",
        version: "19.0.0",
        exports: {
          "./jsx-runtime": { types: "./jsx-runtime.d.ts", default: "./jsx-runtime.js" },
          "./jsx-dev-runtime": { types: "./jsx-runtime.d.ts", default: "./jsx-runtime.js" },
        },
      }),
      "node_modules/react/jsx-runtime.js": `export const jsx = () => null, jsxs = jsx, jsxDEV = jsx, Fragment = null;\n`,
      "node_modules/react/jsx-runtime.d.ts": `export declare function jsx(type: unknown, props: unknown): null;\nexport declare const jsxs: typeof jsx, jsxDEV: typeof jsx, Fragment: null;\nexport declare namespace JSX { type Element = null; interface IntrinsicElements { div: {} } }\n`,
    });
    const built = await bun(String(dir), "build", "--library");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    const javascript = readFileSync(join(String(dir), "dist/index.js"), "utf8");
    expect(javascript).toContain("process.env.NODE_ENV");
    expect(javascript).toContain(`from "react/jsx-runtime"`);
    expect(javascript).not.toContain("jsxDEV");
    expect(javascript).not.toStartWith("// @bun");
  });

  test("bin is kept where its file is written", async () => {
    using dir = tempDir("library-bin", {
      ...sources,
      "src/cli.ts": `#!/usr/bin/env node\ndeclare const console: { log(...values: unknown[]): void };\nconsole.log("cli");\n`,
      "package.json": JSON.stringify({
        name: "shapes",
        version: "1.0.0",
        bin: { shapes: "./src/cli.ts", built: "dist/cli.js", other: "./bin/other.js" },
      }),
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "src/cli.ts");
    expect(built.stderr).toBe(
      `warn: dist/package.json has no "other" bin, because ./bin/other.js is not an entry point\n`,
    );
    expect(built.exitCode).toBe(0);
    expect(json(join(String(dir), "dist/package.json")).bin).toEqual({ shapes: "./cli.js", built: "./cli.js" });
  });

  test("warns about each entry of exports and bin that it leaves out", async () => {
    using dir = tempDir("library-left-out", {
      ...sources,
      "style.css": "a {}\n",
      "package.json": JSON.stringify({
        name: "shapes",
        version: "1.0.0",
        bin: "./src/cli.ts",
        exports: {
          ".": "./src/index.ts",
          "./extra": "./src/extra.ts",
          "./style.css": "./style.css",
          "./package.json": "./package.json",
        },
      }),
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built.stderr.split("\n").filter(line => line !== "")).toEqual([
      `warn: dist/package.json has no "./extra" export, because no entry point builds it`,
      `warn: dist/package.json has no "./style.css" export, because no entry point builds it`,
      `warn: dist/package.json has no "shapes" bin, because ./src/cli.ts is not an entry point`,
    ]);
    expect(built.exitCode).toBe(0);
    expect(Object.keys(json(join(String(dir), "dist/package.json")).exports)).toEqual([".", "./package.json"]);
  });

  test("--outdir . without an entry point is refused for what it is", async () => {
    using dir = tempDir("library-outdir-is-the-project", {
      ...sources,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
    });
    expect(await bun(String(dir), "build", "--library", "--outdir", ".")).toEqual({
      stdout: "",
      stderr: `error: --library writes a package.json into --outdir, so --outdir can't be the project folder (${String(dir)}). Use a folder inside it, such as --outdir=dist\n`,
      exitCode: 1,
    });
  });

  test.each([
    [
      "module",
      { module: "lib/start.ts" },
      { "lib/start.ts": "export const from: string = 'module';\n", "index.ts": "export {};\n" },
      "start",
    ],
    [
      "index.ts",
      { main: "dist/index.js" },
      { "index.ts": "export const from: string = 'index';\n", "dist/index.js": "export {};\n" },
      "index",
    ],
    ["src/index.ts", { main: "dist/index.js" }, { "src/index.ts": "export const from: string = 'src';\n" }, "index"],
  ])("without an entry point: %s", async (_, fields, files, stem) => {
    using dir = tempDir("library-finds", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "finds", version: "1.0.0", ...fields }),
      ...files,
    });
    const built = await bun(String(dir), "build", "--library");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    expect(readFileSync(join(String(dir), `dist/${stem}.js`), "utf8")).toContain("const from = ");
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ".": conditions(stem),
      "./package.json": "./package.json",
    });
  });

  const outdirIsProject = (dir: string) =>
    `error: --library writes a package.json into --outdir, so --outdir can't be the project folder (${dir}). Use a folder inside it, such as --outdir=dist\n`;

  const buildsOnePackage = (flag: string) =>
    `error: --library builds one package, so it cannot be used with ${flag}. To run "build" scripts, use bun run\n`;

  test.each([
    [["--outdir", "."], outdirIsProject],
    [["--outdir", "./"], outdirIsProject],
    [["--outdir", isWindows ? "a/b/../.." : "a\\b/.."], outdirIsProject],
    [
      ["--outdir", "src"],
      () =>
        "error: the entry point src/index.ts is inside --outdir, where it would be overwritten. Choose another --outdir\n",
    ],
    [["--outfile", "out.js"], () => "error: --library writes a folder. Use --outdir instead of --outfile\n"],
    [["--compile"], () => "error: --library cannot be used with --compile\n"],
    [["--aot"], () => "error: --library cannot be used with --aot\n"],
    [["--compile", "--aot"], () => "error: --library cannot be used with --compile\n"],
    [["--trim"], () => "error: --library cannot be used with --trim\n"],
    [["--bytecode"], () => "error: --library cannot be used with --bytecode\n"],
    [["--app"], () => "error: --library cannot be used with --app\n"],
    [["--filter=a"], () => buildsOnePackage("--filter")],
    [["--filter", "a"], () => buildsOnePackage("--filter")],
    [["--workspaces"], () => buildsOnePackage("--workspaces")],
    [["--format=iife"], () => "error: --library only supports --format=esm and --format=cjs\n"],
    [
      ["--target=bun-linux-x64"],
      () => "error: --library only supports --target=bun, --target=node and --target=browser\n",
    ],
    [
      ["--entry-naming=[name].cjs"],
      () =>
        "error: Node.js only loads the files that --entry-naming=./[name].cjs names as cjs. Use --format=cjs, or another extension\n",
    ],
    [
      ["--entry-naming=[name].mjs", "--format=cjs"],
      () =>
        "error: Node.js only loads the files that --entry-naming=./[name].mjs names as esm. Use --format=esm, or another extension\n",
    ],
    [
      ["--chunk-naming=[hash].cjs", "--splitting"],
      () =>
        "error: Node.js only loads the files that --chunk-naming=./[hash].cjs names as cjs. Use --format=cjs, or another extension\n",
    ],
    [
      ["--entry-naming=[name].jsx"],
      () =>
        "error: Node.js can't import the files that --entry-naming=./[name].jsx names. Use .js, .mjs, .cjs or .[ext]\n",
    ],
  ])("%j is refused", async (flags, stderr) => {
    using dir = tempDir("library-refused", { ...sources, "package.json": JSON.stringify(packageJson) });
    expect(await bun(String(dir), "build", "--library", "src/index.ts", ...flags)).toEqual({
      stdout: "",
      stderr: stderr(String(dir)),
      exitCode: 1,
    });
    expect(json(join(String(dir), "package.json"))).toEqual(packageJson);
  });

  test.each([
    ["self", ".", () => outdirIsProject("<dir>/self")],
    [
      "out",
      "src",
      () =>
        "error: the entry point src/index.ts is inside --outdir, where it would be overwritten. Choose another --outdir\n",
    ],
  ])("--outdir %s that links to %s is refused", async (outdir, target, stderr) => {
    const files = { ...sources, "package.json": JSON.stringify(packageJson) };
    using dir = tempDir("library-outdir-link", files);
    symlinkSync(join(String(dir), target), join(String(dir), outdir), "junction");
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--outdir", outdir);
    expect(built.stderr.replaceAll(String(dir), "<dir>").replaceAll("\\", "/")).toBe(stderr());
    expect(built.exitCode).toBe(1);
    expect(json(join(String(dir), "package.json"))).toEqual(packageJson);
    expect(readdirSync(join(String(dir), "src")).sort()).toEqual(["area.ts", "extra.ts", "index.ts"]);
  });

  describe("with links in --outdir", () => {
    const files = {
      "package.json": JSON.stringify({ name: "linked", version: "1.0.0", type: "module" }),
      "README.md": "# linked\n",
      "src/index.js": `export const linked = 1; // the source\n`,
      "dist/kept.txt": "",
    };
    const outsideDist = (dir: string) =>
      filesIn(dir)
        .filter(path => !path.startsWith("dist/"))
        .map(path => [path, text(join(dir, path))]);
    const link = (dir: string, links: Record<string, string>) => {
      for (const [path, target] of Object.entries(links)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        symlinkSync(join(dir, target), join(dir, path), extname(target) ? "file" : "junction");
      }
    };

    test.each([
      [["dist/index.js"], { "dist/index.js": "src/index.js" }],
      [["dist/index.js", "--outdir=out"], { "dist/index.js": "src/index.js", out: "dist" }],
      [["out/index.js"], { "dist/index.js": "src/index.js", out: "dist" }],
      [["out/lib/index.js"], { "dist/lib": "src", out: "dist" }],
      [["./dist"], { "dist/index.js": "src/index.js" }],
    ])("%j with the links %j is refused", async (args, links) => {
      using dir = tempDir("library-link-out", files);
      link(String(dir), links);
      expect(await bun(String(dir), "build", "--library", ...args)).toEqual({
        stdout: "",
        stderr: `error: the entry point ${args[0]} is inside --outdir, where it would be overwritten. Choose another --outdir\n`,
        exitCode: 1,
      });
      expect(text(join(String(dir), "src/index.js"))).toBe(files["src/index.js"]);
    });

    test.each([
      ["dist", "out"],
      ["out", "dist"],
    ])("package.json can name %s, which is the same folder as --outdir=%s", async (named, outdir) => {
      using dir = tempDir("library-link-in-package-json", {
        ...files,
        "package.json": JSON.stringify({
          name: "linked",
          version: "1.0.0",
          bin: { tool: `${named}/cli.js` },
          exports: { ".": `./${named}/index.js`, "./tool": `./${named}/cli.js`, "./all/*": `./${named}/*.js` },
        }),
        "src/cli.js": `export const cli = 1;\n`,
      });
      link(String(dir), { out: "dist" });
      const built = await bun(String(dir), "build", "--library", "src/index.js", "src/cli.js", `--outdir=${outdir}`);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      const { bin, exports } = json(join(String(dir), "dist/package.json"));
      expect({ bin, exports: Object.keys(exports) }).toEqual({
        bin: { tool: "./cli.js" },
        exports: [".", "./tool", "./all/index", "./all/cli", "./package.json"],
      });
    });

    const throughLink = (output: string, link: string) =>
      `error: ${output} would be written through the link ${link}. Remove the link, or choose another --outdir\n`;

    test.each([
      [["--root=."], { "dist/src": "src" }, throughLink("src/index.js", "dist/src")],
      [["--root=.", "--no-bundle"], { "dist/src": "src" }, throughLink("src/index.js", "dist/src")],
      [["--entry-naming=a/b/[name].[ext]"], { "dist/a": "src" }, throughLink("a/b/index.js", "dist/a")],
      [["--entry-naming=../[name].[ext]"], {}, "error: ../index.js would be written outside --outdir\n"],
    ])("%j with the links %j is refused for where it would write", async (flags, links, stderr) => {
      using dir = tempDir("library-link-folder", files);
      link(String(dir), links);
      const before = outsideDist(String(dir));
      const built = await bun(String(dir), "build", "--library", "src/index.js", ...flags);
      expect({
        stderr: built.stderr.replaceAll(String(dir) + sep, "").replaceAll("\\", "/"),
        exitCode: built.exitCode,
      }).toEqual({ stderr, exitCode: 1 });
      expect(outsideDist(String(dir))).toEqual(before);
    });

    test.each([
      [[], { "dist/index.js": "src/index.js" }],
      [[], { "dist/index.d.ts": "src/index.js" }],
      [[], { "dist/index.d.ts": "src/missing.d.ts" }],
      [[], { "dist/package.json": "package.json" }],
      [[], { "dist/README.md": "README.md" }],
      [["--no-bundle"], { "dist/index.js": "src/index.js" }],
      [["--sourcemap=linked"], { "dist/index.js.map": "src/index.js" }],
    ])("%j replaces the links %j", async (flags, links) => {
      using dir = tempDir("library-link-replaced", files);
      link(String(dir), links);
      const before = outsideDist(String(dir));
      const built = await bun(String(dir), "build", "--library", "src/index.js", ...flags);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(outsideDist(String(dir))).toEqual(before);
      expect(filesIn(join(String(dir), "dist"))).toContain(Object.keys(links)[0].slice("dist/".length));
    });

    test("hard links to the files that the build reads are replaced, and others are written to", async () => {
      using dir = tempDir("library-link-hard", { ...files, "installed/index.d.ts": "" });
      linkSync(join(String(dir), "package.json"), join(String(dir), "dist/package.json"));
      linkSync(join(String(dir), "src/index.js"), join(String(dir), "dist/index.js"));
      linkSync(join(String(dir), "installed/index.d.ts"), join(String(dir), "dist/index.d.ts"));
      const built = await bun(String(dir), "build", "--library", "src/index.js");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(["package.json", "src/index.js", "installed/index.d.ts"].map(it => text(join(String(dir), it)))).toEqual([
        files["package.json"],
        files["src/index.js"],
        `export declare const linked = 1;\n`,
      ]);
    });

    test.skipIf(isWindows || isRoot)("a link that can't be replaced is refused", async () => {
      using dir = tempDir("library-link-stays", files);
      link(String(dir), { "dist/index.js": "src/index.js" });
      chmodSync(join(String(dir), "dist"), 0o500);
      const built = await bun(String(dir), "build", "--library", "src/index.js");
      chmodSync(join(String(dir), "dist"), 0o700);
      expect({ stderr: built.stderr.replaceAll(String(dir) + sep, ""), exitCode: built.exitCode }).toEqual({
        stderr: "error: could not replace the link dist/index.js: EACCES\n",
        exitCode: 1,
      });
      expect(text(join(String(dir), "src/index.js"))).toBe(files["src/index.js"]);
    });

    test.each([".", "linked"])("the entry point %s, which resolves to a file in --outdir, is refused", async entry => {
      using dir = tempDir("library-link-resolved", {
        ...files,
        "package.json": JSON.stringify({ name: "linked", main: "./dist/index.js", exports: "./dist/index.js" }),
        "dist/index.js": `export const old = 1; // as written\n`,
      });
      const built = await bun(String(dir), "build", "--library", entry, "--root=dist");
      expect({
        stderr: built.stderr.replaceAll(String(dir) + sep, "").replaceAll("\\", "/"),
        exitCode: built.exitCode,
      }).toEqual({
        stderr: `error: the entry point dist/index.js is inside --outdir, where it would be overwritten. Choose another --outdir\n`,
        exitCode: 1,
      });
      expect(text(join(String(dir), "dist/index.js"))).toBe(`export const old = 1; // as written\n`);
    });

    test(".. after a link in --outdir does not lead to the sources", async () => {
      using dir = tempDir("library-link-parent", { ...files, "other/kept.txt": "" });
      link(String(dir), { "dist/link": "other" });
      const built = await bun(String(dir), "build", "--library", "src/index.js", "--outdir=dist/link/../src");
      expect(built.stderr).toBe("");
      expect(built.exitCode).toBe(0);
      expect(filesIn(join(String(dir), "src"))).toEqual(["index.js"]);
      expect(text(join(String(dir), "src/index.js"))).toBe(files["src/index.js"]);
      expect(filesIn(join(String(dir), "dist/src"))).toEqual(["README.md", "index.d.ts", "index.js", "package.json"]);
    });

    test("a file in the folder that --outdir links to is not the default entry point", async () => {
      using dir = tempDir("library-link-default", {
        ...files,
        "package.json": JSON.stringify({ name: "linked", version: "1.0.0", type: "module", main: "dist/index.js" }),
        "dist/index.js": `export const old = 1;\n`,
      });
      link(String(dir), { out: "dist" });
      const built = await bun(String(dir), "build", "--library", "--outdir=out");
      expect(built.stderr).toBe("");
      expect(built.exitCode).toBe(0);
      expect(text(join(String(dir), "dist/index.js"))).toContain("linked");
    });
  });

  test.each([
    [["--banner", "--filter"]],
    [["--footer", "--workspaces"]],
    [["--public-path", "-Fa"]],
    [["--external", "--if-present"]],
  ])("the value in %j is not a flag of bun run", async flags => {
    using dir = tempDir("library-flag-value", { ...sources, "package.json": JSON.stringify(packageJson) });
    const built = await bun(String(dir), "build", "--library", "src/index.ts", ...flags);
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
  });

  describe("in a workspace whose packages have a build script", () => {
    const workspace = {
      "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
      "index.ts": `export const root: number = 1;\n`,
      "packages/one/package.json": JSON.stringify({
        name: "one",
        version: "1.0.0",
        scripts: { build: "echo scripted", compile: "echo scripted" },
      }),
      "packages/one/index.ts": `export const one: number = 1;\n`,
    };

    test.each([
      [["--cwd", "packages/one", "build", "--library"]],
      [["--cwd=packages/one", "build", "--library"]],
      [["--library", "--cwd", "packages/one", "build"]],
      [["build", "--cwd", "packages/one", "--library"]],
      [["--preload", "./index.ts", "--cwd", "packages/one", "build", "--library"]],
      [["--preload=./index.ts", "--cwd=packages/one", "build", "--library"]],
      [["--feature", "--filter", "--cwd", "packages/one", "build", "--library"]],
      [["--conditions", "bun", "--cwd", "packages/one", "build", "--library"]],
    ])("%j builds the package", async args => {
      using dir = tempDir("library-cwd", workspace);
      const built = await bun(String(dir), ...args);
      expect(built.stdout).not.toContain("scripted");
      expect(built.exitCode).toBe(0);
      expect(json(join(String(dir), "packages/one/dist/package.json")).name).toBe("one");
    });

    test.each([
      [["--cwd", "packages/one", "build"], "scripted\n"],
      [["--cwd", "packages/one", "build", "--", "--library"], "scripted --library\n"],
      [["--cwd", "packages/one", "build", "--banner", "--library"], "scripted --banner --library\n"],
      [["--cwd=packages/one", "run", "build", "--library"], "scripted --library\n"],
      [["--filter", "one", "build", "--library"], "scripted --library\n"],
      [["--filter=one", "build", "--library"], "scripted --library\n"],
      [["-F", "one", "build", "--library"], "scripted --library\n"],
      [["-Fone", "build", "--library"], "scripted --library\n"],
      [["--workspaces", "build", "--library"], "scripted --library\n"],
      [["--filter=one", "--if-present", "build", "--library"], "scripted --library\n"],
      [["--filter", "one", "compile", "--library"], "scripted --library\n"],
      [["--filter=one", "compile", "--library"], "scripted --library\n"],
      [["-F", "one", "compile", "--library"], "scripted --library\n"],
      [["--workspaces", "compile", "--library"], "scripted --library\n"],
    ])("%j runs the script", async (args, printed) => {
      using dir = tempDir("library-script", workspace);
      const ran = await bun(String(dir), ...args);
      expect(ran.stdout).toContain(printed);
      expect(ran.exitCode).toBe(0);
      expect(filesIn(String(dir))).toEqual(Object.keys(workspace).sort());
    });

    test.each([
      [["--library", "--filter=one", "build"], "--filter"],
      [["--library", "--filter", "one", "build"], "--filter"],
      [["--if-present", "build", "--library"], "--if-present"],
      [["--cwd", "packages/one", "--if-present", "build", "--library"], "--if-present"],
      [["--parallel", "build", "--library"], "--parallel"],
      [["--sequential", "build", "--library"], "--sequential"],
      [["--parallel", "--filter", "one", "build", "--library"], "--parallel"],
    ])("%j is refused", async (args, flag) => {
      using dir = tempDir("library-filter", workspace);
      expect(await bun(String(dir), ...args)).toEqual({ stdout: "", stderr: buildsOnePackage(flag), exitCode: 1 });
    });

    test.each(["--library", "--other"])("a folder named build is not the command with %s", async flag => {
      const files = { "build/server.ts": `console.log(process.argv.at(-1));\n` };
      using dir = tempDir("library-folder", files);
      expect(await bun(String(dir), "--cwd", "build", "server.ts", flag)).toEqual({
        stdout: `${flag}\n`,
        stderr: "",
        exitCode: 0,
      });
      expect(filesIn(String(dir))).toEqual(Object.keys(files));
    });

    describe.each(["bun", "build"])("where the value of a flag is %s", value => {
      const files = {
        "package.json": JSON.stringify({ name: "root", workspaces: [value], scripts: { build: "echo of the root" } }),
        "entry.ts": `console.log("of the root");\n`,
        [`${value}/package.json`]: JSON.stringify({ name: value, scripts: { build: "echo of the package" } }),
        [`${value}/entry.ts`]: `console.log("of the package");\n`,
      };

      test.each([
        [["--conditions", value, "build", "entry.ts"], "root"],
        [["--conditions", value, "bun", "entry.ts"], "root"],
        [["--feature", value, "build", "entry.ts"], "root"],
        [["--conditions", value, "--target", "node", "build", "entry.ts"], "root"],
        [["--conditions", value, "-d", "a:1", "build", "entry.ts"], "root"],
        [["--conditions", value, "-e", "react", "build", "entry.ts"], "root"],
        [["--cwd", value, "build", "entry.ts"], "package"],
        [["--cwd", value, "bun", "entry.ts"], "package"],
      ])("%j bundles the file", async (args, of) => {
        using dir = tempDir("library-value-bundles", files);
        expect(await bun(String(dir), ...args)).toEqual({
          stdout: `// entry.ts\nconsole.log("of the ${of}");\n`,
          stderr: "",
          exitCode: 0,
        });
      });

      test.each([
        [["--title", value, "run", "build"], "of the root\n"],
        [["--title", value, "build"], "of the root\n"],
        [["--conditions", value, "run", "build"], "of the root\n"],
        [["--conditions", value, "entry.ts"], "of the root\n"],
        [["--conditions", value, "-e", "console.log('of the line')"], "of the line\n"],
        [["--cwd", value, "run", "build"], "of the package\n"],
        [["--filter", value, "run", "build"], `${value} build: of the package\n`],
        [["--filter", value, "build"], `${value} build: of the package\n`],
        [["-F", value, "build"], `${value} build: of the package\n`],
      ])("%j runs it", async (args, printed) => {
        using dir = tempDir("library-value-runs", files);
        const ran = await bun(String(dir), ...args);
        expect(ran.stdout).toStartWith(printed);
        expect(ran.exitCode).toBe(0);
      });

      test.each(["--conditions", "--title"])("bun build bundles the file with %s in BUN_OPTIONS", async flag => {
        using dir = tempDir("library-value-options", files);
        await using proc = Bun.spawn({
          cmd: [bunExe(), "build", "entry.ts"],
          env: { ...bunEnv, BUN_OPTIONS: `${flag} ${value}` },
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({
          stdout: `// entry.ts\nconsole.log("of the root");\n`,
          stderr: "",
          exitCode: 0,
        });
      });
    });

    test.each([
      ["build", buildsOnePackage("--filter")],
      ["compile", "error: bun compile builds an executable. To build a package, run bun build --library\n"],
    ])("--filter one %s --library is refused with --parallel in BUN_OPTIONS", async (command, said) => {
      using dir = tempDir("library-parallel-options", workspace);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--filter", "one", command, "--library"],
        env: { ...bunEnv, NO_COLOR: "1", BUN_OPTIONS: "--parallel" },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: said, exitCode: 1 });
    });

    test.each([
      [["--cwd", "packages/one", "build", "--library=yes"]],
      [["--cwd=packages/one", "build", "--library=yes"]],
      [["--cwd", "packages/one", "--library=yes", "compile"]],
      [["--cwd", "packages/one", "compile", "--library=yes"]],
      [["--cwd", "packages/one", "--no-script=yes", "compile"]],
    ])("%j does not run the script", async args => {
      using dir = tempDir("library-value", workspace);
      const refused = await bun(String(dir), ...args);
      expect(refused.stdout).not.toContain("scripted");
      expect(refused.stderr).toContain("does not take a value");
      expect(refused.exitCode).toBe(1);
    });

    test("flags of bun run in BUN_OPTIONS are ignored", async () => {
      using dir = tempDir("library-bun-options", workspace);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "build", "--library"],
        env: { ...bunEnv, BUN_OPTIONS: "--if-present" },
        cwd: join(String(dir), "packages/one"),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).not.toContain("scripted");
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      expect(json(join(String(dir), "packages/one/dist/package.json")).name).toBe("one");
    });
  });

  test.each([
    [["compile", "--library"], {}],
    [["compile", "--library", "src/index.ts"], {}],
    [["compile", "--library", "src/index.ts", "--no-aot"], {}],
    [["compile", "--library", "src/index.ts"], { compile: "echo the script" }],
    [["--library", "compile", "src/index.ts"], { compile: "echo the script" }],
    [["--library", "--workspaces", "compile"], { compile: "echo the script" }],
    [["--parallel", "--workspaces", "compile", "--library"], { compile: "echo the script" }],
  ])("%j with the scripts %j says to run bun build", async (args, scripts) => {
    const files = { ...sources, "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", scripts }) };
    using dir = tempDir("library-compile", files);
    expect(await bun(String(dir), ...args)).toEqual({
      stdout: "",
      stderr: "error: bun compile builds an executable. To build a package, run bun build --library\n",
      exitCode: 1,
    });
    expect(filesIn(String(dir))).toEqual(Object.keys(files).sort());
  });

  test("the value of a flag that only bun has is not an entry point of bun compile", async () => {
    using dir = tempDir("library-compile-value", { "index.ts": `console.log("compiled");\n` });
    const built = await bun(
      String(dir),
      "--preload",
      "./missing.ts",
      "compile",
      "--no-aot",
      "index.ts",
      "--outfile=app",
    );
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    expect(await run(String(dir), [join(String(dir), isWindows ? "app.exe" : "app")])).toEqual({
      stdout: "compiled\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("a project without an entry point gets the usage of bun build", async () => {
    using dir = tempDir("library-no-entry-point", { "package.json": JSON.stringify({ name: "empty" }) });
    const built = await bun(String(dir), "build", "--library");
    expect(normalizeBunSnapshot(built.stderr, dir)).toMatchInlineSnapshot(`
      "error: No entry point. There is no "exports", "module" or "main" in package.json that is a source file, and no index.ts, index.tsx, index.mts or index.js in <dir> or in its src folder

      Usage:
        $ bun build --library <entrypoint> [...flags]

      To see full documentation:
        $ bun build --help"
    `);
    expect(built.exitCode).toBe(1);
  });

  test("is not in the help of bun compile", async () => {
    using dir = tempDir("library-help-compile", {});
    const { stdout, exitCode } = await bun(String(dir), "compile", "--help");
    expect(stdout).toContain("--no-aot");
    expect(stdout).not.toContain("--library");
    expect(exitCode).toBe(0);
  });

  test("is in the help of bun build", async () => {
    using dir = tempDir("library-help", {});
    const { stdout, exitCode } = await bun(String(dir), "build", "--help");
    const lines = normalizeBunSnapshot(stdout, dir).split("\n");
    expect(lines.filter(line => line.includes("--library"))).toMatchInlineSnapshot(`
      [
        "      --library                                        Build a package to publish: JavaScript, .d.ts files and a package.json, in --outdir (default: "dist")",
        "  bun build --library ./src/index.ts",
      ]
    `);
    expect(exitCode).toBe(0);
  });

  test("a type error fails the build", async () => {
    using dir = tempDir("library-type-error", {
      "tsconfig.json": tsconfig,
      "index.ts": `export const count: number = "one";\n`,
    });
    const built = await bun(String(dir), "build", "--library");
    expect(built.stderr).toContain("TS2322");
    expect(built.exitCode).toBe(1);
    expect(existsSync(join(String(dir), "dist"))).toBe(false);
  });

  test("an export that a declaration file can't describe fails the build", async () => {
    using dir = tempDir("library-declaration-error", {
      "tsconfig.json": tsconfig,
      "index.ts": `export const Shape = class {\n  private size = 1;\n};\n`,
    });
    const built = await bun(String(dir), "build", "--library");
    expect(built.stderr).toContain("TS4094");
    expect(built.exitCode).toBe(1);
    expect(existsSync(join(String(dir), "dist"))).toBe(false);
  });
});

describe.concurrent("the .aot.ts file that bun build --library writes", () => {
  const library = (files: Record<string, string>) => ({
    "tsconfig.json": tsconfig,
    "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
    ...files,
  });
  const typedFile = (dir: unknown) => readFileSync(join(String(dir), "dist/index.aot.ts"), "utf8");

  test("is the bundle with the types of its sources", async () => {
    using dir = tempDir("library-typed-file", library(sources));
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(built.stdout).toMatch(/index\.aot\.ts .*\(aot source\)/);
    const typed = typedFile(dir);
    expect(typed).toContain("function area(shape: Shape): number {");
    expect(typed).toContain("interface Shape {");
    expect(typed).toContain("#shapes: Shape[] = [];");
    const javascript = readFileSync(join(String(dir), "dist/index.js"), "utf8");
    expect(javascript).not.toContain("debugId");
    expect(typed).not.toContain("debugId");
    expect(filesIn(join(String(dir), "dist")).filter(path => path.endsWith(".map"))).toEqual([]);
    const transpiled = new Bun.Transpiler({ loader: "ts", target: "node" }).transformSync(typed);
    const code = (text: string) => text.replace(/\/\/.*$/gm, "").replace(/\s+/g, "");
    expect(code(transpiled)).toBe(code(new Bun.Transpiler({ loader: "js", target: "node" }).transformSync(javascript)));
  });

  test.each([
    ["strict", { strict: true }, { strict: true }],
    ["nothing", {}, { strict: true }],
    ["a flag of strict off", { strict: true, strictNullChecks: false }, { strict: true, strictNullChecks: false }],
    ["strict off", { strict: false }, { strict: false }],
    [
      "strict off, a flag of it on",
      { strict: false, noImplicitAny: true },
      {
        strict: true,
        strictNullChecks: false,
        noImplicitThis: false,
        strictFunctionTypes: false,
        strictBindCallApply: false,
        strictBuiltinIteratorReturn: false,
        strictPropertyInitialization: false,
        useUnknownInCatchVariables: false,
      },
    ],
    [
      "flags beyond strict",
      { noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, noImplicitReturns: true },
      { strict: true, exactOptionalPropertyTypes: true, noUncheckedIndexedAccess: true },
    ],
    ["a lib", { lib: ["ES2022", "DOM"] }, { strict: true, lib: ["es2022", "dom"] }],
    [
      "how classes and JSX are written",
      { jsx: "react-jsx", experimentalDecorators: true, useDefineForClassFields: false },
      { strict: true, jsx: "react-jsx", experimentalDecorators: true, useDefineForClassFields: true },
    ],
    ["what the reader decides", { target: "es2022", module: "esnext", skipLibCheck: false }, { strict: true }],
  ])("compilerOptions in the package.json say how strict the sources are: %s", async (_, stated, written) => {
    using dir = tempDir("library-typed-file-options", {
      ...library(sources),
      "tsconfig.json": JSON.stringify({ compilerOptions: { moduleResolution: "bundler", types: [], ...stated } }),
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "src/extra.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(json(join(String(dir), "dist/package.json")).compilerOptions).toEqual(written);
    expect(filesIn(join(String(dir), "dist")).filter(path => path.includes("tsconfig"))).toEqual([]);
  });

  test("a tsconfig.json above the package is another project's", async () => {
    using dir = tempDir("library-typed-file-config-above", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: false, lib: ["es5"], types: ["not-installed"] } }),
      "packages/links/package.json": JSON.stringify({ name: "links", version: "1.0.0" }),
      "packages/links/src/index.ts": `export function host(link: string, fallback?: string): string {
  const text: string = fallback ?? atob(btoa(link));
  return new URL(text).host;
}
`,
    });
    const built = await bun(join(String(dir), "packages/links"), "build", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(json(join(String(dir), "packages/links/dist/package.json")).compilerOptions).toEqual({ strict: true });
    expect(filesIn(join(String(dir), "packages/links/dist"))).toContain("index.aot.ts");
  });

  test("keeps the source maps that the build asks for", async () => {
    using dir = tempDir("library-typed-file-maps", library(sources));
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--sourcemap=external");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist"))).toContain("index.js.map");
    expect(filesIn(join(String(dir), "dist"))).toContain("index.aot.ts");
  });

  test("exports the names that export * gets from a CommonJS module", async () => {
    using dir = tempDir(
      "library-typed-file-star",
      library({
        "src/index.ts": `export * from "./old.cjs";\n`,
        "src/old.cjs": `for (const name of ["a"]) module.exports[name] = 1;\n`,
        "src/old.d.cts": `export declare const a: number;\n`,
      }),
    );
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir)).toContain("export_a as a");
  });

  test("a constant that is a unique symbol keeps its type", async () => {
    using dir = tempDir(
      "library-typed-file-symbols",
      library({
        "src/index.ts": `export const written: unique symbol = Symbol();
export const inferred = Symbol("inferred");
export interface Keyed {
  [written]: number;
  [inferred]: string;
}
export function read(keyed: Keyed): string {
  return keyed[inferred] + keyed[written];
}
`,
      }),
    );
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir)).toContain("const written: unique symbol = Symbol();");
    expect(typedFile(dir)).toContain('const inferred = Symbol("inferred");');
  });

  test("a constant keeps the literal type that was inferred for it", async () => {
    using dir = tempDir(
      "library-typed-file-literals",
      library({
        "src/index.ts": `export const kind = "circle";
export const sides = 0;
export function same(value: typeof kind): "circle" {
  return value;
}
`,
      }),
    );
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir)).toContain('const kind = "circle";');
    expect(typedFile(dir)).toContain("const sides = 0;");
  });

  test("a variable that starts as a constant keeps the wider type that was inferred for it", async () => {
    using dir = tempDir(
      "library-typed-file-widened",
      library({
        "src/index.ts": `const none = "none";
const few = 3;
export function pick(names: string[], most = few): string {
  let found = none;
  for (const name of names.slice(0, Math.max(most, names.length - 1))) found = name;
  most = names.length;
  return found + most;
}
`,
      }),
    );
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir)).toContain('const none = "none";');
    expect(typedFile(dir)).toContain("let found = none;");
  });

  test("a cast of a call of new that is printed without parentheses", async () => {
    using dir = tempDir(
      "library-typed-file-bare-new",
      library({
        "src/index.ts": `export interface Counts extends Map<string, number[]> {
  total?: number;
}
export function counts(): Counts {
  const made = new Map<string, number[]>() as Counts;
  made.total = 0;
  return made;
}
`,
      }),
    );
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir)).toContain("new Map<string, number[]> as Counts");
  });

  test("an entry point that is a script is not met twice when the .aot.ts files are type checked", async () => {
    using dir = tempDir(
      "library-typed-file-script",
      library({
        ...sources,
        "src/cli.ts": `declare const console: { log(...values: unknown[]): void };\nconsole.log("cli");\n`,
      }),
    );
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "src/cli.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist"))).toContain("cli.aot.ts");
  });

  const development = {
    "src/index.ts": `import { warn } from "./warn";
declare const __DEV__: boolean;
export function greet(name: string, times: number): string {
  if (__DEV__ && name.length === 0) throw new Error("a name is needed");
  if (__DEV__) {
    warn("one");
  } else {
    times += 1;
  }
  if (!__DEV__) times += 2;
  if (!__DEV__) {
    const twice: number = times * 2;
    times = twice;
  }
  __DEV__ && warn("two");
  const word: string = __DEV__ ? "debug" : "hello";
  if (name) {
    if (__DEV__) warn("three");
  }
  if (times > 3) if (__DEV__) warn("four");
  for (const letter of name) {
    if (__DEV__) warn(letter);
    else continue;
  }
  switch (times) {
    case 0:
      return "";
      times += 3;
    case 1:
      break;
      times += 4;
  }
  {
  }
  return later(word + " " + name);
  times += 5;
  function later(text: string): string {
    return text.repeat(times);
  }
  var hoisted = 1;
}
`,
    "src/warn.ts": `declare const __DEV__: boolean;
declare const console: { warn(text: string): void };
export function warn(text: string): void {
  if (__DEV__) console.warn(text);
}
`,
  };

  test("removes dead statements from the bundle and the .aot.ts file", async () => {
    using dir = tempDir("library-typed-file-dead", library(development));
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--define", "__DEV__=false");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "dist/index.js"), "utf8")).toBe(`// src/index.ts
function greet(name, times) {
  times += 1;
  times += 2;
  {
    const twice = times * 2;
    times = twice;
  }
  const word = "hello";
  if (times > 3) {}
  for (const letter of name) {
    continue;
  }
  switch (times) {
    case 0:
      return "";
    case 1:
      break;
  }
  return later(word + " " + name);
  function later(text) {
    return text.repeat(times);
  }
  var hoisted;
}
export {
  greet
};
`);
    expect(typedFile(dir)).toBe(`// src/index.ts
function greet(name: string, times: number): string {
  times += 1;
  times += 2;
  {
    const twice: number = times * 2;
    times = twice;
  }
  const word: string = "hello";
  if (times > 3) {}
  for (const letter of name) {
    continue;
  }
  switch (times) {
    case 0:
      return "";
    case 1:
      break;
  }
  return later(word + " " + name);
  function later(text: string): string {
    return text.repeat(times);
  }
  var hoisted;
}
export {
  greet
};
`);
  });

  test("keeps a declare that code or a type still references", async () => {
    using dir = tempDir(
      "library-typed-file-declared",
      library({
        "src/index.ts": `declare const __DEV__: boolean;
declare const __MODE__: "fast" | "slow";
declare const __LEFT__: number;
export type Mode = typeof __MODE__;
export function mode(): Mode {
  return __DEV__ ? "slow" : __MODE__;
}
export const left: number = __LEFT__;
`,
      }),
    );
    const flags = ["--define", "__DEV__=false", "--define", '__MODE__="fast"'];
    const built = await bun(String(dir), "build", "--library", "src/index.ts", ...flags);
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir).match(/^declare .*$/gm)).toEqual([
      'declare const __MODE__: "fast" | "slow";',
      "declare const __LEFT__: number;",
    ]);
  });

  const rewritten = {
    "src/index.ts": `let notes = 0;
const note = (): void => void notes++;
export class Box {
  private hidden = 1;
  [key: string]: unknown;
}
export const special: ReadonlySet<string> = new Set(["Ada"]);
export function privateMember(box: Box): unknown {
  return box["hidden"];
}
export function declaredType(maker: object): unknown {
  const Made: any = maker.constructor;
  return new Made();
}
export function narrowedBehindACall(text?: string): number {
  note();
  if (!text) return 0;
  return text.length;
}
export class Chain {
  private later: Promise<Chain>[] = [];
  use(next?: Promise<Chain>) {
    if (next) {
      this.later.push(next.then(other => other.use()));
      return this;
    }
    return this;
  }
}
export function emptyBody(count: number): void {
  if (count > 3) {
    // Nothing yet.
  }
}
export function missing(value?: { size: number }): number {
  return typeof value === "undefined" ? 0 : value.size;
}
export function literal(which: "plain" | "loud"): { done: true } {
  const kind = "plain";
  const answer = { done: true as const };
  return which === kind ? answer : literal(kind);
}
`,
  };

  test.each([["--minify-syntax"], ["--minify-whitespace"], ["--minify-syntax", "--minify-whitespace"]])(
    "%s %s keeps the .aot.ts file",
    async (...flags) => {
      using dir = tempDir("library-typed-file-minified", library(rewritten));
      const built = await bun(String(dir), "build", "--library", "src/index.ts", ...flags.filter(Boolean));
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      expect(filesIn(join(String(dir), "dist"))).toContain("index.aot.ts");
      const javascript = readFileSync(join(String(dir), "dist/index.js"), "utf8");
      expect(javascript.match(/\b(let|var) \w+/g)).toEqual(["var notes"]);
      const code = (text: string) => text.replace(/\s+/g, "");
      const erased = new Bun.Transpiler({ loader: "ts", target: "node" }).transformSync(typedFile(dir));
      expect(code(erased)).toBe(code(new Bun.Transpiler({ loader: "js", target: "node" }).transformSync(javascript)));
    },
  );

  test("--minify-whitespace puts each statement of the .aot.ts file on its own line", async () => {
    using dir = tempDir(
      "library-typed-file-lines",
      library({
        "src/index.ts": `export function first(): number {
  // @ts-ignore
  const wrong: number = "one";
  return wrong;
}
export function second(): string {
  return "two";
}
`,
      }),
    );
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--minify-whitespace");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "dist/index.js"), "utf8")).toBe(
      'function first(){const wrong="one";return wrong}function second(){return"two"}export{first,second};\n',
    );
    expect(typedFile(dir)).toBe(`// @ts-ignore
function first(): number{const wrong: number="one";
return wrong}
function second(): string{return"two"}
export{first,second};
`);
  });

  test.each([
    ["--minify", "--minify-identifiers"],
    ["--minify-identifiers", "--minify-identifiers"],
    ["--format=cjs", "--format other than esm"],
    ["--no-bundle", "--no-bundle"],
  ])("%s: a warning, and a package without it", async (flag, named) => {
    using dir = tempDir("library-typed-file-skipped", library(sources));
    const built = await bun(String(dir), "build", "--library", "src/index.ts", flag);
    expect(built.stderr).toBe(
      `warn: the .aot.ts files that --aot compiles a package from are left out: they do not support ${named} yet\n`,
    );
    expect(built.exitCode).toBe(0);
    expect(filesIn(join(String(dir), "dist")).filter(path => /\.aot\.|tsconfig/.test(path))).toEqual([]);
    expect(JSON.stringify(json(join(String(dir), "dist/package.json")))).not.toContain('"aot"');
  });

  test("--splitting: an .aot.ts file imports the .aot.ts file of each chunk that its JavaScript imports", async () => {
    using dir = tempDir("library-typed-file-chunks", library(sources));
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "src/extra.ts", "--splitting");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    const dist = join(String(dir), "dist");
    const typedName = (path: string) => path.replace(/\.js$/, ".aot.ts");
    const imported = (path: string) =>
      [...readFileSync(join(dist, path), "utf8").matchAll(/ from "(\.[^"]+)"/g)].map(match => match[1]);
    const javascript = filesIn(dist).filter(path => path.endsWith(".js"));
    const chunk = javascript.find(path => path !== "index.js" && path !== "extra.js");
    expect(javascript).toHaveLength(3);
    expect(javascript.map(imported)).toEqual(javascript.map(path => (path === chunk ? [] : ["./" + chunk])));
    expect(javascript.map(path => imported(typedName(path)))).toEqual(
      javascript.map(path => imported(path).map(typedName)),
    );
    expect(json(join(dist, "package.json")).files).toContain(typedName(chunk!));
  });

  // index.aot.ts imports make.aot.ts, so the two are type checked together before they are written.
  // TODO: on Windows the build says nothing.
  test.todoIf(isWindows)(
    "--splitting: .aot.ts files that do not fit each other are a warning for whoever builds the package",
    async () => {
      using dir = tempDir(
        "library-typed-files-that-do-not-fit",
        library({
          "src/token.ts": `export class Token {
  private secret: number;
  constructor(secret: number) {
    this.secret = secret;
  }
  reveal(): number {
    return this.secret;
  }
}
`,
          "src/make.ts": `import { Token } from "./token";
export function make(secret: number): Token {
  return new Token(secret);
}
`,
          "src/index.ts": `import { make } from "./make";
import type { Token } from "./token";
export function read(token: Token): number {
  return token.reveal();
}
export function one(): number {
  return read(make(1));
}
`,
        }),
      );
      const built = await bun(String(dir), "build", "--library", "src/index.ts", "src/make.ts", "--splitting");
      expect(built.stderr).toMatch(
        /^warn: the \.aot\.ts files that --aot compiles a package from are left out: they have type errors, the first at index\.aot\.ts:\d+:\d+: TS2345: Argument of type 'Token' is not assignable to parameter of type 'Token'\.\n$/,
      );
      expect(built.exitCode).toBe(0);
      expect(filesIn(join(String(dir), "dist")).filter(path => /\.aot\.|tsconfig/.test(path))).toEqual([]);
      expect(JSON.stringify(json(join(String(dir), "dist/package.json")))).not.toContain('"aot"');
    },
  );
});

describe.concurrent("a package built with bun build --library", () => {
  async function install(dir: string) {
    const built = await bun(
      join(dir, "library"),
      "build",
      "--library",
      "src/index.ts",
      "src/extra.ts",
      "--outdir",
      "../app/node_modules/@acme/shapes",
    );
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    return join(dir, "app");
  }

  const project = {
    ...Object.fromEntries(Object.entries(sources).map(([path, text]) => ["library/" + path, text])),
    "library/package.json": JSON.stringify({ name: "@acme/shapes", version: "1.2.3" }),
    "app/tsconfig.json": tsconfig,
    "app/package.json": JSON.stringify({ name: "app", type: "module", dependencies: { "@acme/shapes": "1.2.3" } }),
    "app/app.ts": `import { Canvas, type Shape } from "@acme/shapes";
import { double } from "@acme/shapes/extra";
declare const console: { log(...values: unknown[]): void };
const square: Shape = { kind: "square", size: 3 };
console.log(new Canvas().add(square).add(square).total(), double(2));
`,
    "app/wrong.ts": `import { double } from "@acme/shapes/extra";\nexport const wrong: string = double(2);\n`,
  };

  test(
    "is accepted by bun check and by tsc, with skipLibCheck off",
    async () => {
      using dir = tempDir("library-checked", project);
      const app = await install(String(dir));
      const tsc = require.resolve("typescript/bin/tsc");
      for (const check of [["check"], [tsc]]) {
        const { stdout, stderr, exitCode } = await bun(app, ...check, "-p", "tsconfig.json");
        expect({ said: (stdout + stderr).match(/TS\d+/g), failed: exitCode !== 0 }).toEqual({
          said: ["TS2322"],
          failed: true,
        });
      }
      writeFileSync(join(app, "wrong.ts"), "export {};\n");
      for (const check of [["check"], [tsc]]) {
        const { stdout, stderr, exitCode } = await bun(app, ...check, "-p", "tsconfig.json");
        expect({ said: (stdout + stderr).match(/TS\d+/g), exitCode }).toEqual({ said: null, exitCode: 0 });
      }
      // tsc runs twice. CI has a limit of its own.
    },
    isCI ? undefined : 60_000,
  );

  test("runs in Bun, and in Node.js where it is installed", async () => {
    using dir = tempDir("library-runs", project);
    const app = await install(String(dir));
    expect(await bun(app, "app.ts")).toEqual({ stdout: "18 8\n", stderr: "", exitCode: 0 });
    const node = Bun.which("node");
    if (!node) return;
    writeFileSync(
      join(app, "app.mjs"),
      `import { Canvas } from "@acme/shapes";\nimport { double } from "@acme/shapes/extra";\nconsole.log(new Canvas().add({ kind: "square", size: 3 }).total(), double(2));\n`,
    );
    expect(await run(app, [node, "app.mjs"])).toEqual({ stdout: "9 8\n", stderr: "", exitCode: 0 });
  });
});
