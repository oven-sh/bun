import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isCI, isWindows, normalizeBunSnapshot, tempDir } from "harness";
import { basename, dirname, extname, join } from "path";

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

  const more = (count: number, line: (name: string) => string) =>
    Array.from({ length: count }, (_, i) => line(`more${i}`));
  const inSrc = (name: string) => `src/${name}.ts`;
  const projectWith = (files: string[], fields: object = {}, others: Record<string, string> = {}) =>
    tempDir("library-names", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", ...fields }),
      ...Object.fromEntries(files.map(file => [file, `export const from: string = "${file}";\n`])),
      ...others,
    });
  const nine = ["src/index.ts", ...more(8, inSrc)];
  const namesIn = (folder: string) => Object.fromEntries(more(8, it => folder + it).map(it => [`./${it}`, it]));
  const ofNine = { ".": "index", ...namesIn("") };
  const { "./more7": _last, ...ofEight } = ofNine as Record<string, string>;
  const { "./more3": _main, ...besideMain } = namesIn("");
  // "helpers/" is as long as "index.ts".
  const nested = [...more(8, name => `helpers/${name}.ts`), "index.ts"];
  const ofNested = { ".": "index", ...namesIn("helpers/") };

  // [name, files, arguments, the file of each export, folder to run in, fields of package.json]
  test.each<[string, string[], string[], Record<string, string>, string?, object?]>([
    ["eight in one folder", nine.slice(0, 8), nine.slice(0, 8), ofEight],
    ["nine in one folder", nine, nine, ofNine],
    ["a pattern that finds nine", nine, ["src/*.ts"], ofNine],
    ["nine absolute paths", nine, nine.map(file => `<dir>/${file}`), ofNine],
    ["nine without an extension", nine, nine.map(file => file.slice(0, -3)), ofNine],
    ["nine from another folder", nine, nine.map(file => `../${file}`), ofNine, "scripts"],
    ["nine from a folder below them", nine, ["../*.ts"], ofNine, "src/empty"],
    ["nine, of which one is a dot", nine.map(file => basename(file)), [".", "./more*.ts"], ofNine],
    [
      "nine, of which main names a bundle",
      more(9, inSrc),
      ["src/*.ts"],
      { ".": "more3", ...besideMain, "./more8": "more8" },
      "",
      { main: "dist/more3.js" },
    ],
    [
      "nine that exports names",
      nine,
      [],
      ofNine,
      "",
      { exports: Object.fromEntries(Object.entries(ofNine).map(([name, to]) => [name, `./${inSrc(to)}`])) },
    ],
    ["nine in two levels", nested, nested, ofNested],
    ["nine in two levels of src", nested.map(file => `src/${file}`), ["src/**/*.ts"], ofNested],
    // Not the common ancestor, but what fewer get too.
    ...[1, 9].map((count): [string, string[], string[], Record<string, string>] => [
      `${count} and a folder whose name begins alike`,
      [...nine.slice(0, count), "src-cli/main.ts"],
      ["./src/*.ts", "./src-cli/main.ts"],
      { ...Object.fromEntries(Object.entries(ofNine).slice(0, count)), "./_.._/src-cli/main": "_.._/src-cli/main" },
    ]),
    ["nine and --root", nine, [...nine, "--root=."], { "./src": "src/index", ...namesIn("src/") }],
  ])("the names in exports: %s", async (_, files, typed, expected, from = "", fields = {}) => {
    using dir = projectWith(files, fields, { "scripts/.keep": "", "src/empty/.keep": "" });
    const dist = join(String(dir), "dist");
    const args = typed.map(it => it.replace("<dir>", String(dir)));
    const built = await bun(join(String(dir), from), "build", "--library", ...args, "--outdir", dist);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const exports = Object.fromEntries(Object.entries(expected).map(([name, to]) => [name, conditions(to)]));
    expect(json(join(dist, "package.json")).exports).toEqual({ ...exports, "./package.json": "./package.json" });
    const written = Object.values(exports).flatMap(it => Object.values(it).map(file => file.slice(2)));
    expect(filesIn(dist)).toEqual([...written, "package.json"].sort());
  });

  test.each([8, 9, 17].flatMap(count => [[count, "a", "a/index"] as const, [count, "a/index", "a"] as const]))(
    "of %d entry points, %s comes before %s and has their name",
    async (count, first, second) => {
      const files = [...more(count - 2, inSrc), inSrc(first), inSrc(second)];
      using dir = projectWith(files);
      const built = await bun(String(dir), "build", "--library", "--root=src", ...files);
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      const { main, types, exports } = json(join(String(dir), "dist/package.json"));
      expect([main, types, exports["./a"]]).toEqual([`./${first}.js`, `./${first}.d.ts`, conditions(first)]);
    },
  );

  test("a page that is the ninth bundle leaves an entry point its name", async () => {
    using dir = projectWith(
      [...nine, "src/page.ts"],
      {},
      {
        "src/index.ts": `// @ts-expect-error\nimport page from "./more0.html";\nexport const from: unknown = page;\n`,
        "src/more0.html": `<script type="module" src="./page.ts"></script>`,
      },
    );
    const built = await bun(String(dir), "build", "--library", ...nine.slice(0, 8));
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist")).filter(file => /^more0-\w+\.js$/.test(file))).toHaveLength(1);
    expect(json(join(String(dir), "dist/package.json")).exports["./more0"]).toEqual(conditions("more0"));
  });

  test("--dts alone still names nine entry points from the working directory", async () => {
    using dir = projectWith(nine, { compilerOptions: { strict: true, lib: ["esnext"] } });
    const built = await bun(String(dir), "build", "--dts", ...nine, "--outdir", "dist");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const written = nine.flatMap(file => Object.values(conditions(file.slice(0, -3))).map(it => it.slice(2)));
    expect(filesIn(join(String(dir), "dist"))).toEqual(written.sort());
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
      "data.json.d.cts",
      "globals.d.ts",
      "index.aot.ts",
      "index.css",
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
import data from "./data.json.cjs";
export { make } from "./make.js";
export type { Options };
export type Data = typeof data;
export declare const name: string;
export declare const size: GlobalSize;
`);
    expect(read("options.d.ts")).toBe(`import type { Unit } from "./unit.js";
export interface Options { unit: Unit }
`);
    expect(read("data.json.d.cts")).toBe(`declare const value: {
    name: string;
};
export = value;
`);
    expect(json(join(dist, "package.json")).files).toContain("data.json.d.cts");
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

  test("--format=cjs: the JavaScript does not name what a class with a namespace inherits", async () => {
    using dir = tempDir("library-commonjs-inherited", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/old.js": `class Base {\n  static inherited() {}\n}\nclass Old extends Base {\n  static own() {}\n}\nmodule.exports = Old;\n`,
      "src/old.d.ts": `declare class Base {\n  static inherited(): void;\n}\ndeclare class Old extends Base {}\ndeclare namespace Old {\n  function own(): void;\n}\nexport = Old;\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs", "src/old.js");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "dist/old.js"), "utf8")).toEndWith(`\n0 && (exports.own = null);\n`);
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

  test("a source outside the root directory has its declaration file inside the package", async () => {
    using dir = tempDir("library-outside-the-root", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export { shared } from "../shared/value";\n`,
      "shared/value.ts": `export const shared: number = 1;\n`,
    });
    const inside = await bun(String(dir), "build", "--library", "src/index.ts", "--outdir", "inside");
    expect({ stderr: inside.stderr, exitCode: inside.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(existsSync(join(String(dir), "inside/_.._/shared/value.d.ts"))).toBe(true);
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--root", ".");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ".": conditions("src/index"),
      "./package.json": "./package.json",
    });
    expect(existsSync(join(String(dir), "dist/shared/value.d.ts"))).toBe(true);
  });

  const withoutTypes = `import whole, { a, b as renamed, type A } from "old";
import type * as types from "old";
import required = require("old");
import source wasm from "./a.wasm";
export { a, type A };
export { b as c, default, type B } from "old";
export * as all from "old";
export * from "./gone";
export type Imported = [import("./gone").A.B, typeof import("old"), Array<import("old").C<1>>];
export type Used = [whole, renamed<string>, types.A, required, typeof wasm];
declare module "./gone" {
  interface A {}
}
`;
  type Files = Record<string, string>;
  const exportsValue = (name: string, as = "_exports") => `declare const ${as}: typeof ${name};\nexport = ${as};\n`;
  type Case = [string, string[], Files, Files, omittedExport?: string, noTypes?: string[]];
  test.each<Case>([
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
        "area-2.d.ts": `declare type Size = number;\n// Written by bun build for shapes from ../src/area.d.ts\n`,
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
      "a module that the project declares is written to a file, and one that is not installed keeps its name",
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
        "index.d.ts": `import "./theme.js";\nexport type { Options } from "./options.js";\nexport declare const one = 1;\n`,
        "options.d.ts": `import "./options.js";\ninterface Options { a: number }\n`,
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
        "src/index.ts": `/// <reference path="./a.d.ts" preserve="true" />\nexport { default as url, type Component } from "./icon.svg";\n`,
        "src/icon.svg": `<svg />\n`,
        "src/a.d.ts": `declare module "*.svg" {\n  /** Where it is. */\n  const src: string;\n  export default src;\n}\n`,
        "src/b.d.ts": `declare module "*.svg" {\n  export const Component: () => null;\n  const src: URL;\n  export default src;\n}\n`,
      },
      {
        "_.svg.d.ts": `/** Where it is. */\ndeclare const src: string;\nexport default src;\nexport const Component: () => null;\n`,
        "a.d.ts": `declare module "*.svg" {\n  /** Where it is. */\n  const src: string;\n  export default src;\n}\n// Written by bun build for shapes from ../src/a.d.ts\n`,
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
        "node_modules/names/package.json": JSON.stringify({ name: "names", version: "1.0.0" }),
        "node_modules/names/index.d.ts": `export type A = 1;\nexport type B = 2;\nexport default interface D {}\n`,
      },
      {
        "_.svg.d.ts": `import D, { A } from "names";\nexport interface Icon { a: [A, D] }\nimport { B as C } from "names";\nexport class Icon { b: [A, C, D] }\nexport {};\n`,
        "index.d.ts": `export type { Icon } from "./_.svg.js";\n`,
      },
    ],
    ...Object.entries({
      "a private name means something else in each": [
        `const a: 1;\n  export default a;`,
        `const a: 2;\n  export { a as b };`,
      ],
      "one exports the private name of the other": [`const b: 1;\n  export default b;`, `export const b: 2;`],
      "a private name hides a global from the other": [
        `type Global = 1;\n  const a: Global;\n  export default a;`,
        `export const b: Global;`,
      ],
      "both overload a function": [`export function b(a: string): 1;`, `export function b(a: number): 2;`],
      "one adds a type to the export = of the other": [`const a: { a: 1 };\n  export = a;`, `export interface b {}`],
      "a statement declares a second default": [
        `const a: 1;\n  export default a;\n  export const b: 2;`,
        `export default function c(): void;`,
      ],
    }).map(([how, blocks]): Case => [
      `two blocks of a pattern are not written to one file if ${how}`,
      ["src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "src/index.ts": `export type { b } from "./icon.svg";\n`,
        "src/svg.d.ts": blocks.map(block => `declare module "*.svg" {\n  ${block}\n}\n`).join(""),
        "src/globals.d.ts": `type Global = 2;\ntype Uses = Global;\n`,
      },
      { "index.d.ts": `export type { b } from "./icon.svg";\n` },
    ]),
    [
      "--format=cjs: a file that forwards does not name what stripInternal leaves out",
      ["--format=cjs", "src/index.ts"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, stripInternal: true },
        }),
        "src/index.ts": `export type * from "./shape";\n/** @internal */\nexport const hidden = 1;\nexport const shown = 1;\n`,
        "src/shape.ts": `export class Shape {}\n`,
      },
      {
        "index-2.d.ts": `export type * from "./shape.js";\nexport declare const shown = 1;\n`,
        "index.d.ts": `export { shown } from "./index-2.js";\nexport type { Shape } from "./index-2.js";\n`,
        "shape.d.ts": `export declare class Shape {\n}\n`,
      },
    ],
    [
      "an export of a pattern does not hide a global from another global",
      ["src/index.ts"],
      {
        "src/index.ts": `export type { b } from "./icon.svg";\n`,
        "src/svg.d.ts": `declare module "*.svg" {\n  export type Global = 1;\n  export const b: Uses;\n}\n`,
        "src/globals.d.ts": `type Global = 2;\ntype Uses = Global;\n`,
      },
      {
        "_.svg.d.ts": `export type Global = 1;\nexport const b: Uses;\nexport {};\nimport { Uses } from "./globals.globals.js";\n`,
        "globals.globals.d.ts": `export type Global = 2;\nexport type Uses = Global;\n`,
        "index.d.ts": `export type { b } from "./_.svg.js";\n`,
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
        "whole.d.ts": `declare class Whole {}\nexport = Whole;\n`,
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
        "v__-2.d.ts": `export interface A { a: 1 }\nexport {};\n`,
        "v__.d.ts": `export interface A { a: 1 }\nexport {};\n`,
      },
    ],
    ...["dist", "lib"].map((earlier): Case => [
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
        "plugin.d.ts": `export type { Shape } from "${earlier === "dist" ? "./index.js" : "shapes"}";\n`,
      },
    ]),
    ...[
      ["index.ts", "out/", "shapes"],
      ["a/index.ts", "", "./lib/index.js"],
    ].map(([main, folder, specifier]): Case => [
      `the name of the package follows the source, ${main}, and not --entry-naming`,
      [`--entry-naming=${folder}[name].js`, main, "plugin.ts"],
      {
        "tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), include: ["*.ts", "a"] }),
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: "./lib/index.js" }),
        [main]: `export interface Shape {}\n`,
        "plugin.ts": `export type { Shape } from "shapes";\n`,
        "lib/index.d.ts": `export interface Shape { earlier: true }\n`,
      },
      {
        [`${folder}index.d.ts`]: `export interface Shape {\n}\n`,
        ...(specifier !== "shapes" && { "lib/index.d.ts": `export interface Shape { earlier: true }\n` }),
        [`${folder}plugin.d.ts`]: `export type { Shape } from "${specifier}";\n`,
      },
      specifier === "shapes" ? "" : ".",
    ]),
    ...(
      [
        ["shapes", "/plugin", { "./plugin": "./lib/plugin.js" }, true, ""],
        ["@acme/shapes", "/plugin", { "./plugin": "./lib/plugin.js" }, true, ""],
        ["shapes", "/plugin", { "./*": "./lib/*.js" }, true, "./*"],
        ["shapes", "/extra", { "./extra": { types: "./lib/plugin.d.ts", default: "./src/plugin.ts" } }, true, ""],
        ["shapes", "/extra", { "./extra": "./lib/plugin.js" }, false, "./extra"],
        ["shapes", "", { ".": "./lib/plugin.js", "./all": "./src/index.ts" }, false, "."],
      ] as const
    ).map(([name, subpath, exports, stays, omitted]): Case => [
      `"${name}${subpath}" ${stays ? "stays" : "does not stay"} with the exports ${JSON.stringify(exports)}`,
      ["src/index.ts", "src/plugin.ts"],
      {
        "tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), include: ["src"] }),
        "package.json": JSON.stringify({ name, version: "1.0.0", exports }),
        "src/index.ts": `export type { Shape } from "${name}${subpath}";\n`,
        "src/plugin.ts": `export interface Shape {}\n`,
        "lib/plugin.d.ts": `export interface Shape { earlier: true }\n`,
      },
      {
        ...(!stays && { "_.._/lib/plugin.d.ts": `export interface Shape { earlier: true }\n` }),
        "index.d.ts": `export type { Shape } from "${stays ? name + subpath : "./_.._/lib/plugin.js"}";\n`,
        "plugin.d.ts": `export interface Shape {\n}\n`,
      },
      omitted,
    ]),
    [
      "the name of a package among the sources does not stay",
      ["src/index.ts"],
      {
        "src/index.ts": `export type { Shape } from "./inner/shape";\n`,
        "src/inner/package.json": JSON.stringify({ name: "inner", exports: "./main.js" }),
        "src/inner/shape.ts": `export type { Shape } from "inner";\n`,
        "src/inner/main.d.ts": `export interface Shape {}\n`,
      },
      {
        "index.d.ts": `export type { Shape } from "./inner/shape.js";\n`,
        "inner/main.d.ts": `export interface Shape {}\n`,
        "inner/shape.d.ts": `export type { Shape } from "./main.js";\n`,
      },
    ],
    [
      "a file with a default export keeps its format, although an .mts file takes the module for the default",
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
        "c.d.cts": `export default class C {}\n`,
        "index.d.ts": `export type { default as B } from "./b.js";\nexport type * from "./m.js";\n`,
        "m.d.ts": `export type { default as a } from "./a.js";\nexport type { default as b } from "./b.js";\nexport type { default as c } from "./c.cjs";\n`,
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
        "old-2.d.ts": `declare const old: number;\ndeclare class Old {}\n// Written by bun build for shapes from ../src/old.d.ts\n`,
        "old.d.ts": `import "./old-2.js";\nexport {};\n// Written by bun build, like the JavaScript beside it, for shapes from ../src/old.js\n`,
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
      "a .d.ts that only has globals counts for a module that exports nothing",
      ["index.js"],
      {
        "index.js": `import "./other.js";\nglobalThis.old = 1;\n`,
        "other.js": `export {};\n`,
        "index.d.ts": `declare var old: number;\n`,
      },
      {
        "index-2.d.ts": `declare var old: number;\n// Written by bun build for shapes from ../index.d.ts\n`,
        "index.d.ts": `import "./index-2.js";\nexport {};\n// Written by bun build, like the JavaScript beside it, for shapes from ../index.js\n`,
      },
    ],
    ...["src", "lib"].map((root): Case => [
      `a declare module with the name of an entry point in ${root} has its types`,
      [`${root}/index.js`, `${root}/extra.js`],
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", types: "shapes.d.ts" }),
        [`${root}/index.js`]: `export const area = size => size;\n`,
        [`${root}/extra.js`]: `module.exports = size => size;\n`,
        "shapes.d.ts": `type Size = number;\ndeclare module "shapes" {\n  export function area(size: Size): number;\n}\ndeclare module "shapes/extra" {\n  import { area } from "shapes";\n  const twice: typeof area;\n  export default twice;\n}\n`,
      },
      {
        "_.._/shapes.globals.d.cts": `export type Size = number;\n`,
        "extra.d.ts": `import value = require("./shapes_extra.cjs");\nexport default value.default;\n`,
        "index.d.ts": `export * from "./shapes.cjs";\n`,
        "shapes.d.cts": `export function area(size: Size): number;\nexport {};\nimport { Size } from "./_.._/shapes.globals.cjs";\n`,
        "shapes_extra.d.cts": `import { area } from "./shapes.cjs";\ndeclare const twice: typeof area;\nexport default twice;\n`,
      },
    ]),
    ...[
      ["shapes/lib/b", undefined],
      ["shapes/c", { ".": "./lib/index.js", "./c": "./lib/b.js" }],
    ].map(([name, exports]): Case => [
      `declare module "${name}" has the types of the file that the name leads to`,
      ["lib/index.js", "lib/b.js"],
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", types: "shapes.d.ts", exports }),
        "lib/index.js": `export const a = 1;\n`,
        "lib/b.js": `export const b = 1;\n`,
        "shapes.d.ts": `declare module "${name}" {\n  export const b: number;\n}\n`,
      },
      {
        "b.d.ts": `export const b: number;\nexport {};\n`,
        "index.d.ts": `export declare const a = 1;\n`,
      },
    ]),
    ...[`declare module "shapes";\n`, `declare module "*" {\n  const a: 2;\n}\n`].map((declared): Case => [
      `${declared.split(/[;{]/)[0].trim()} does not have the types of an entry point`,
      ["index.js"],
      { "index.js": `export const a = 1;\n`, "index.d.ts": declared },
      { "index.d.ts": `export declare const a = 1;\n` },
    ]),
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
      "./*",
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
    ...["import Shape", "export *"].map((statement): Case => [
      `the name of the package can lead to a source that no file imports: ${statement}`,
      ["src/index.ts", "src/plugin.js"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", types: "./src/index.ts" }),
        "src/index.ts": `export default class Shape {}\n`,
        "src/plugin.js": `export const plugin = 1;\n`,
        "src/plugin.d.ts": `${statement} from "shapes";\nexport declare const plugin: number;\n`,
      },
      {
        "index.d.ts": `export default class Shape {\n}\n`,
        "plugin.d.ts": `${statement} from "./index.js";\nexport declare const plugin: number;\n`,
      },
    ]),
    [
      "a pattern can name a file which its package does not export",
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
      "a pattern gets the globals that a declaration file can have",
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
        "_.svg.d.ts": `export type Both = [InComment, InScript];\nexport {};\nimport { InScript } from "./script.globals.js";\n`,
        "index.d.ts": `export type { Both } from "./_.svg.js";\n`,
        "script.globals.d.ts": `export type InScript = number;\n`,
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
        "index.d.ts": `export declare const load: () => unknown;\nexport type { default as Lazy } from "./lazy.cjs";\n`,
        "lazy.d.cts": `declare const _exports = 1;\nexport = _exports;\n`,
      },
    ],
    [
      "the files have the format of the bundle, whatever the extension of their source",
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
    ...[
      ["esm", ` with { type: "json" }`, "cts", "cjs"],
      ["cjs", "", "ts", "js"],
    ].map(([format, ofJson, types, code]): Case => [
      `--format=${format}: import attributes choose the types, and stay where they still say how to load a file`,
      [`--format=${format}`, "--target=bun", "src/index.ts"],
      {
        "package.json": JSON.stringify({
          name: "shapes",
          version: "1.0.0",
          dependencies: { names: "1.0.0" },
          imports: { "#a": "names/a.json" },
        }),
        "src/index.ts": `import json from "./a.json" with { type: "json" };
import text from "./a.json" with { type: "text" };
import database from "./a.json" with { type: "sqlite" };
import installed from "names/a.json" with { type: "json" };
import aliased from "#a" with { type: "json" };
import type installedText from "names/a.json" with { type: "text" };
import type { Name } from "names" with { "resolution-mode": "require" };
import "names/b.glsl" with { type: "text" };
import { path } from "./path";
export { json, text, database, installed, aliased, type installedText, type Name };
export type Json = typeof import("./a.json", { with: { type: "json" } });
export const inferred = path();
`,
        "src/path.ts": `import file from "./a.json" with { type: "file" };\nexport const path = () => file;\n`,
        "src/a.json": `{ "a": 1 }`,
        "src/env.d.ts": `declare module "*.json";
declare module "*" with { type: "text" } {\n  const text: string;\n  export default text;\n}
declare module "*" with { type: "sqlite" } {\n  const database: object;\n  export default database;\n}
declare module "*" with { type: "file" } {\n  export interface Path extends String {}\n  const path: Path;\n  export default path;\n}\n`,
        "node_modules/names/package.json": JSON.stringify({ name: "names", version: "1.0.0" }),
        "node_modules/names/index.d.ts": `export type Name = string;\n`,
        "node_modules/names/a.json": `{ "a": 1 }`,
      },
      {
        "_.d.ts": `export interface Path extends String {}\ndeclare const path: Path;\nexport default path;\n`,
        "_-2.d.ts": `declare const database: object;\nexport default database;\n`,
        "_-3.d.ts": `declare const text: string;\nexport default text;\n`,
        [`a.json.d.${types}`]: `declare const value: {\n    a: number;\n};\nexport = value;\n`,
        "index.d.ts": `import json from "./a.json.${code}";
import text from "./_-3.js";
import database from "./_-2.js";
import installed from "names/a.json"${ofJson};
import aliased from "names/a.json"${ofJson};
import type installedText from "names/a.json" with { type: "text" };
import type { Name } from "names" with { "resolution-mode": "require" };
export { json, text, database, installed, aliased, type installedText, type Name };
export type Json = typeof import("./a.json.${code}");
export declare const inferred: import("./_.js").Path;
`,
        "path.d.ts": `export declare const path: () => import("./_.js").Path;\n`,
      },
    ]),
    [
      "--format=cjs: an import has no types if the pattern that its attributes choose can't be written to one file",
      ["--format=cjs", "src/index.ts"],
      {
        "src/index.ts": `import a from "./a.json" with { type: "text" };\nexport { a };\n`,
        "src/a.json": `1`,
        "src/env.d.ts": [`const a: string;\n  export default a;`, `const a: 2;\n  export { a as b };`]
          .map(block => `declare module "*" with { type: "text" } {\n  ${block}\n}\n`)
          .join(""),
      },
      { "index.d.ts": `import a from "./a.json";\nexport { a };\n` },
      "",
      ["./a.json"],
    ],
    [
      "an import without types stays as it is written",
      ["src/index.js"],
      {
        "node_modules/old/package.json": JSON.stringify({ name: "old", version: "1.0.0" }),
        "node_modules/old/index.js": `exports.a = 1;\n`,
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "src/index.js": `import { a } from "old";\nexport { a, a as c, a as default, a as all };\n`,
        "src/index.d.ts": withoutTypes,
      },
      { "index.d.ts": withoutTypes },
      "",
      ["old", "./gone", "./gone"],
    ],
    [
      "there is no warning about an import that is published with @ts-ignore",
      ["src/index.ts"],
      {
        "src/index.ts": `/** @ts-ignore */
export type Optional = import("../../node_modules/a").A;
// @ts-ignore
export type Missing = import("../../node_modules/c").A;
/** @ts-ignore */ /* prettier-ignore */
export type Moved = import("../../node_modules/b").A;
`,
      },
      {
        "index.d.ts": `/** @ts-ignore */
export type Optional = import("../../node_modules/a").A;
export type Missing = import("../../node_modules/c").A;
/** @ts-ignore */ export type Moved = import("../../node_modules/b").A;
`,
      },
      "",
      ["../../node_modules/c"],
    ],
    [
      "there is no warning about a module that nothing is taken from, or in a file with @ts-nocheck",
      ["src/index.js"],
      {
        "src/index.js": `export {};\n`,
        "src/index.d.ts": `export {} from "./a";\ndeclare module "./b" {}\nexport type * from "./c";\n`,
        "src/c.d.ts": `// @ts-nocheck\nexport type D = import("./d").D;\n`,
      },
      {
        "index.d.ts": `export {} from "./a";\ndeclare module "./b" {}\nexport type * from "./c.js";\n`,
        "c.d.ts": `// @ts-nocheck\nexport type D = import("./d").D;\n`,
      },
    ],
    [
      "there is no warning about a file that the types of the entry point do not lead to",
      ["src/index.ts"],
      {
        "src/index.ts": `import { a } from "./inner";\nexport const b: number = a;\n`,
        "src/inner.ts": `// @ts-ignore\nexport { a } from "./legacy";\n`,
        "src/legacy.js": `export const a = 1;\n`,
      },
      { "index.d.ts": `export declare const b: number;\n`, "inner.d.ts": `export { a } from "./legacy";\n` },
    ],
    [
      "an export = of an import without types only exports the value",
      ["--format=cjs", ...["whole", "alias", "ambient", "taken"].map(it => `src/${it}.cts`)],
      {
        "node_modules/old/package.json": JSON.stringify({ name: "old", version: "1.0.0" }),
        "node_modules/old/index.js": `exports.a = 1;\n`,
        "node_modules/v/index.js": `exports.a = 1;\n`,
        "src/whole.cts": `/** @ts-ignore */\nimport old = require("old");\nexport = old;\n`,
        "src/alias.cts": `// @ts-ignore\nimport * as old from "old";\nimport a = old.a;\nexport = a;\n`,
        "src/ambient.cts": `// @ts-ignore\nimport v = require("v");\nexport = v;\n`,
        "src/env.d.ts": `declare module "older";\ndeclare module "v" {\n  import a from "older";\n  export = a;\n}\n`,
        "src/taken.cts": `// @ts-ignore\nimport _exports = require("old");\nexport = _exports;\n`,
      },
      {
        "whole.d.ts": `/** @ts-ignore */\nimport old = require("old");\n${exportsValue("old")}`,
        "alias.d.ts": `import * as old from "old";\nimport a = old.a;\n${exportsValue("a")}`,
        "ambient.d.ts": `import v = require("./v.js");\nexport = v;\n`,
        "v.d.ts": `import a from "older";\n${exportsValue("a")}`,
        "taken.d.ts": `import _exports = require("old");\n${exportsValue("_exports", "_exports_")}`,
      },
      "",
      ["old", "older"],
    ],
    [
      "an export = stays if it ends at a dependency, or at a value of its own",
      ["--format=cjs", "src/index.cts", "src/own.cts"],
      {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { old: "1" } }),
        "src/index.cts": `import { a } from "./inner.cjs";\nexport = a;\n`,
        "src/inner.cts": `// @ts-ignore\nexport { a } from "old";\n`,
        "src/own.cts": `/** @ts-ignore */\nimport type { A } from "./gone";\nconst A: number = 1;\nexport = A;\n`,
      },
      {
        "index.d.ts": `import { a } from "./inner.js";\nexport = a;\n`,
        "inner.d.ts": `export { a } from "old";\n`,
        "own.d.ts": `/** @ts-ignore */\nimport type { A } from "./gone";\ndeclare const A: number;\nexport = A;\n`,
      },
    ],
    [
      "an export = stays if an import attribute on the way does not change the types",
      ["--format=cjs", "src/index.cts"],
      {
        "src/index.cts": `import { A } from "./inner.mjs";\nexport = A;\n`,
        "src/inner.mts": `export { A } from "./a" with { type: "ts" };\n`,
        "src/a.ts": `export class A {}\n`,
      },
      {
        "index.d.ts": `import { A } from "./inner.js";\nexport = A;\n`,
        "inner.d.ts": `export { A } from "./a.js";\n`,
        "a.d.ts": `export declare class A {\n}\n`,
      },
    ],
    [
      "an export = stays if it stands for a whole module whose default has no types",
      ["--format", "cjs", "src/index.js", "src/other.js"],
      {
        "src/index.js": `exports.__esModule = true;\nexports.default = 1;\n`,
        "src/index.d.ts": `// @ts-ignore\nexport { default } from "./gone";\nexport interface A {}\n`,
        "src/other.js": `exports.a = {};\n`,
        "src/other.d.ts": `export declare const a: import("./index").A;\n`,
      },
      {
        "index.d.ts": `import value = require("./index-2.js");\nexport = value;\n`,
        "index-2.d.ts": `// @ts-ignore\nexport { default } from "./gone";\nexport interface A {}\n`,
        "other.d.ts": `export declare const a: import("./index-2.js").A;\n`,
      },
    ],
    [
      "an import in the attributes of an export * is not that export *",
      ["src/index.js"],
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
        }),
        "src/index.js": `export {};\n`,
        "src/index.d.ts": `export * from "./whole" with { type: import("./whole") };\n`,
        "src/whole.d.ts": `declare const whole: 1;\nexport = whole;\n`,
      },
      {
        "index.d.ts": `export {} from "./whole.cjs" with { type: import("./whole.cjs") };\n`,
        "whole.d.cts": `declare const whole: 1;\nexport = whole;\n`,
      },
    ],
    [
      "files with the same name are numbered in the same order on every system",
      ["src/index.ts"],
      {
        "src/index.ts": ["v:a", "v:ab"]
          .map(it => `import type {} from "${it}";\ndeclare module "${it}" {\n  type B = 1;\n}\n`)
          .join(""),
        "src/env.d.ts": `declare module "v:*" {\n  export {};\n}\n`,
      },
      {
        "index.d.ts": `${["./v__.js", "./v__-2.js"]
          .map(it => `declare module "${it}" {\n    type B = 1;\n}\n`)
          .join("")}export {};\n// Written by bun build for shapes from ../src/index.ts\n`,
        "v__-2.d.ts": `export {};\n`,
        "v__.d.ts": `export {};\n`,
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
  ])("%s", async (_, entryPoints, files, expected, omitted = "", noTypes = []) => {
    using dir = tempDir("library-declarations", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      ...files,
    });
    const built = await bun(String(dir), "build", "--library", ...entryPoints);
    const stderr = [
      entryPoints.includes("--format=cjs") && NO_TYPED_FILES_WITHOUT_ESM,
      omitted && `warn: dist/package.json has no "${omitted}" export, because no entry point builds it\n`,
    ]
      .filter(Boolean)
      .join("\n");
    const aboutTypes = /^\d+ \| .*\n.*\nwarn: "(.*)" has no types.*\n.*\n\n(?:note: .*\n)+\n?/gm;
    expect({
      noTypes: Array.from(built.stderr.matchAll(aboutTypes), it => it[1]),
      stderr: built.stderr.replace(aboutTypes, ""),
      exitCode: built.exitCode,
    }).toEqual({ noTypes, stderr, exitCode: 0 });
    const dist = join(String(dir), "dist");
    const declarations = filesIn(dist).filter(path => /\.d\.[cm]?ts$/.test(path));
    expect(Object.fromEntries(declarations.map(path => [path, readFileSync(join(dist, path), "utf8")]))).toEqual(
      expected,
    );
  });

  const error = (file: string) => `Without "skipLibCheck", they also get an error in "${file}"`;
  const declare = (name: string) => `declare module "${name}" { ... }`;
  const install = (types: string, name: string) =>
    `Run "bun add -d @types/${types}" if that exists, or write the types in a .d.ts file: ${declare(name)}`;
  const allowJs = (file: string) => `Write the types in "${file}", or turn on "allowJs" in tsconfig.json`;
  const fillIn = (name: string) => `"src/env.d.ts" declares it without types. Write them there: ${declare(name)}`;
  const constant = `Import it, and export a constant that has a type`;
  const portable = (stderr: string) => stderr.replace(/ at .*[\\/]src[\\/]/g, " at src/");
  test.each([
    ["old", install("old", "old")],
    ["@acme/old/a.js", install("acme__old", "@acme/old/a.js")],
    ["old/a.css", `Write the types in a .d.ts file: ${declare("old/a.css")}`],
    ["declared", fillIn("declared")],
    ["utils/a", allowJs("src/a.d.ts")],
    ["shapes/a", allowJs("src/a.d.ts")],
    ["./a", allowJs("src/a.d.ts")],
    ["./a.b", allowJs("src/a.b.d.ts")],
    ["./b.mjs", allowJs("src/b.d.mts")],
    ["./folder/", allowJs("src/folder/index.d.ts")],
    ["../node_modules/old/index.js"],
    ["./c.glsl", `Write the types in a .d.ts file: ${declare("*.glsl")}`],
    ["./c.frag", fillIn("*.frag")],
    ["./c.vert", constant],
  ])("the warning about %s says where it is and how to add types", async (specifier, ...fix) => {
    const line = `export { default } from '${specifier}';`;
    using dir = tempDir("library-no-types", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { module: "preserve", types: ["shaders"], paths: { "utils/*": ["./src/*"] } },
      }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", exports: { "./a": "./src/a.js" } }),
      "node_modules/old/package.json": JSON.stringify({ name: "old", version: "1.0.0" }),
      "node_modules/old/index.js": `module.exports = 1;`,
      "node_modules/old/a.css": "",
      "node_modules/@acme/old/package.json": JSON.stringify({ name: "@acme/old", version: "1.0.0" }),
      "node_modules/@acme/old/a.js": `module.exports = 1;`,
      "node_modules/@types/declared/index.d.ts": `export default class {}`,
      "node_modules/@types/shaders/index.d.ts": `declare module "*.vert";`,
      "node_modules/declared/index.js": `module.exports = 1;`,
      "src/env.d.ts": `declare module "declared";\ndeclare module "*.frag";\n`,
      "src/a.js": `export default 1;`,
      "src/a.b.js": `export default 1;`,
      "src/b.mjs": `export default 1;`,
      "src/folder/index.js": `export default 1;`,
      "src/c.glsl": "",
      "src/c.frag": "",
      "src/c.vert": "",
      "src/index.ts": `// '${specifier}'\n// @ts-ignore\n${line}\n`,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", "src/index.ts");
    expect(portable(built.stderr)).toBe(`3 | ${line}
                            ^
warn: "${specifier}" has no types, so your users get "any" for it
   at src/index.ts:3:25

${[error("index.d.ts"), ...fix].map(it => `note: ${it}\n`).join("")}`);
    expect(text(join(String(dir), "dist/index.d.ts"))).toBe(line + "\n");
    expect(built.exitCode).toBe(0);
  });

  test("there is one warning about a package, and it points into a declare module", async () => {
    using dir = tempDir("library-no-types-once", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/env.d.ts": `declare module "old";\ndeclare module "a" {\n  export { A } from "old";\n}
declare module "b" {\n  export { B } from "old";\n}\n`,
      "src/index.ts": `export type { A } from "a";\nexport type { B } from "b";\n`,
    });
    const built = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(portable(built.stderr)).toBe(`3 |   export { A } from "old";
                        ^
warn: "old" has no types, so your users get "any" for it
   at src/env.d.ts:3:21

note: ${error("a.d.ts")}
note: ${fillIn("old")}
`);
    expect(built.exitCode).toBe(0);
  });

  test.each([
    [
      `import { A } from "old";`,
      `export class B extends A {}\nexport class C extends A {}`,
      `use what "B" inherits from`,
    ],
    [`import * as a from "old";`, `export default class extends a.A {}`, `use what "default" inherits from`],
    [`import a = require("old");`, `export interface B extends a.A {}`, `use what "B" inherits from`],
    [`export * from "old";`, ``, `import what "export *" takes from`],
  ])("the warning says what is lost: %s", async (line, rest, lost) => {
    using dir = tempDir("library-no-types-lost", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { module: "preserve", types: [] } }),
      "node_modules/old/index.js": `exports.A = class {};`,
      "src/env.d.ts": `declare module "old";\n`,
      "src/index.ts": `export { A as D } from "old";\n${line}\n// @ts-ignore\n${rest}\n`,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", "src/index.ts");
    expect(built.stderr.match(/^warn: ".*/gm)).toEqual([
      `warn: "old" has no types, so your users get "any" for it`,
      `warn: "old" has no types, so your users can't ${lost} it`,
    ]);
    expect(built.exitCode).toBe(0);
  });

  test("the warning points at the statement that it is about", async () => {
    const lines = [
      `export * from "#a";`,
      `export { a } from "#a";`,
      `import type { A } from "#b";`,
      `import { B } from "#b";`,
      `export * from "#b";`,
    ];
    const rest = `export * from "c";\nexport declare class C extends B {\n  a: A;\n}\n`;
    using dir = tempDir("library-no-types-statement", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { module: "preserve", types: [], skipLibCheck: true } }),
      "src/env.d.ts": `declare module "c" {\n  export { c } from "#c";\n  export * from "#c";\n}\n`,
      "src/index.d.ts": `${lines.join("\n")}\n${rest}`,
      "src/index.js": `export {};`,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", "src/index.js");
    expect(built.stderr.match(/^\d+ \| .*/gm)?.sort()).toEqual(
      [
        ...lines.map((it, i) => `${i + 1} | ${it}`),
        `2 |   export { c } from "#c";`,
        `3 |   export * from "#c";`,
      ].sort(),
    );
    expect(built.exitCode).toBe(0);
  });

  test("a class that extends a value with the name of an import loses nothing", async () => {
    using dir = tempDir("library-no-types-same-name", {
      "tsconfig.json": tsconfig,
      "src/index.ts": `// @ts-ignore\nimport type { A } from "./gone";\nconst A: new () => { a: A } = null!;
export class B extends A {}\n`,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", "src/index.ts");
    expect(built.stderr.match(/^warn: ".*/gm)).toEqual([`warn: "./gone" has no types, so your users get "any" for it`]);
    expect(built.exitCode).toBe(0);
  });

  test.each([
    [`import { b as a } from "./gone";`, `export = a.c?.d;\n`, exportsValue("a.c.d")],
    [`import a = require("./gone");\ninterface a {}`, `export = a;\n`, `export = a;\n`],
    [`import a = require("./gone");`, `export = (a);\n`, `export = (a);\n`],
    [`import a = b.a;\nimport b = a.b;`, `export = a;\n`, `export = a;\n`],
    [`import { a } from "./other.js";`, `export = a;\n`, `export = a;\n`],
  ])("the export = of a declaration file: %j %j", async (before, statement, expected) => {
    using dir = tempDir("library-export-assignment", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { module: "preserve", types: [], skipLibCheck: true } }),
      "src/index.js": `module.exports = 1;`,
      "src/index.d.ts": `${before}\n${statement}`,
      "src/other.d.ts": `export { a } from "./gone";\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs", "src/index.js");
    expect(text(join(String(dir), "dist/index.d.ts"))).toBe(`${before}\n${expected}`);
    expect(built.exitCode).toBe(0);
  });

  test("the warning says so if the import now leads to the types of another file", async () => {
    using dir = tempDir("library-no-types-other-file", {
      "tsconfig.json": tsconfig,
      "src/a/index.ts": `// @ts-ignore\nexport { a } from "./b.js";\n`,
      "src/a/b.js": `export const a = 1;`,
      "src/b.ts": `export const a = "";`,
    });
    const args = ["--dts", "--outdir=dist", "--entry-naming=[name].[ext]", "src/a/index.ts", "src/b.ts"];
    const built = await bun(String(dir), "build", ...args);
    expect(built.stderr.match(/^(warn: "|note: ).*/gm)).toEqual([
      `warn: "./b.js" has no types, so your users get "any" or the wrong types for it`,
      `note: ${allowJs("src/a/b.d.ts")}`,
    ]);
    expect(built.exitCode).toBe(0);
  });

  const usesA = (from: string) => `import type { A } from "${from}";\nexport const b = (it: A) => it.b;\n`;
  const returns = (type: string) => `export declare const b: (it: A) => ${type};\n`;
  const withOptions = (options: object, include = ["src"]) =>
    JSON.stringify({ compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, ...options }, include });
  const shapes = (fields: object) => JSON.stringify({ name: "shapes", version: "1.0.0", type: "module", ...fields });

  describe.each(["an empty", "a used"])("with %s --outdir, the name of the package leads to the source", state => {
    test.each<[string, object, string[], string?]>([
      ["shapes", { exports: { types: "./dist/index.d.ts" } }, ["--library"]],
      ["shapes", { exports: "./dist/index.js" }, ["--dts"]],
      ["shapes", { exports: "./dist/index.js" }, ["--dts", "--no-bundle"]],
      ["shapes", { exports: "./dist/index.js" }, ["--dts", "--entry-naming=[name]"]],
      ["shapes", { exports: "./dist/index.js" }, ["--dts", "--outdir=../node_modules/shapes/dist"]],
      ["shapes", { exports: "./dist/src/index.js" }, ["--dts", "--root=."], "src/index.d.ts"],
      ["shapes", { exports: "./dist/index.mjs" }, ["--dts", "--entry-naming=[name].mjs"], "index.d.mts"],
      [
        "shapes",
        { exports: "./dist/index.cjs" },
        ["--dts", "--format=cjs", "--entry-naming=[name].cjs"],
        "index.d.cts",
      ],
      ["shapes", { exports: "./dist/bun/index.js" }, ["--dts", "--entry-naming=[target]/[name].js"], "bun/index.d.ts"],
      ["#a", { imports: { "#a": "./dist/index.js" } }, ["--library"]],
    ])("%j %j %j", async (specifier, fields, args, earlier = "index.d.ts") => {
      using dir = tempDir("library-reads-source", {
        "node_modules": {},
        "shapes/tsconfig.json": withOptions({}),
        "shapes/package.json": shapes(fields),
        "shapes/src/index.ts": `#!/usr/bin/env bun\n// @ts-ignore\nexport { a } from "./a.js";\nexport interface A { b: string }\n`,
        "shapes/src/other.ts": usesA(specifier),
        "shapes/src/a.js": `export const a = 1;`,
        ...(state === "a used" && {
          [`shapes/dist/${earlier}`]: `export { a } from "./a.js";\nexport interface A { b: number }\n`,
        }),
      });
      const cwd = join(String(dir), "shapes");
      symlinkSync(cwd, join(String(dir), "node_modules/shapes"), "junction");
      const built = await bun(cwd, "build", "--outdir=dist", ...args, "src/index.ts", "src/other.ts");
      expect(built.stderr.match(/^(warn: "|error: ).*/gm)).toEqual([
        `warn: "./a.js" has no types, so your users get "any" for it`,
      ]);
      const other = filesIn(join(cwd, "dist")).find(it => /other\.d\.[cm]?ts$/.test(it))!;
      expect(text(join(cwd, "dist", other))).toEndWith(returns("string"));
      expect(built.exitCode).toBe(0);
    });
  });

  const declaresA = `export interface A { b: string }\n`;
  const typedef = `/** @typedef {{ b: string }} A */\n`;
  const globals = `declare var a: string;\n`;
  const node16 = withOptions({ module: "node16", moduleResolution: "node16" });
  test.each<[string[], Record<string, string>]>([
    [["src/index.jsx"], { "tsconfig.json": withOptions({ jsx: "preserve" }), "src/index.jsx": `${typedef}export {};` }],
    [["src/index.js"], { "src/index.js": `export {};`, "src/index.d.ts": declaresA }],
    [["src/index.js"], { "src/index.js": `${typedef}export {};`, "src/index.d.ts": globals }],
    [["src/index.js"], { "src/index.js": `export * from "./a";`, "src/a.ts": declaresA, "src/index.d.ts": globals }],
    [["src/index.js", "--format=cjs"], { "src/index.js": `${typedef}exports.a = 1;`, "src/index.d.ts": globals }],
    [["src/index.d.ts", "--no-bundle"], { "src/index.d.ts": declaresA }],
    [["src/index.mts"], { "tsconfig.json": node16, "src/index.mts": declaresA }],
    [
      ["src/index.cts", "--format=cjs"],
      {
        "tsconfig.json": node16,
        "package.json": shapes({ type: undefined, exports: "./dist/index.js" }),
        "src/index.cts": declaresA,
      },
    ],
  ])("the name of the package gets the types of %j, case %#", async (args, files) => {
    using dir = tempDir("library-reads-types-of", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/other.ts": usesA("shapes"),
      ...files,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", ...args, "src/other.ts");
    expect(text(join(String(dir), "dist/other.d.ts"))).toEndWith(returns("string"));
    expect(built.exitCode).toBe(0);
  });

  test.each<[string, object]>([
    ["../dist/index.js", { exports: "./dist/index.js" }],
    ["alias", { exports: "./dist/index.js" }],
    ["peer", { exports: "./dist/index.js" }],
    ["shapes", { main: "./dist/index.js" }],
  ])("%j leads to --outdir, as it does to the outDir of tsc: %j", async (specifier, fields) => {
    using dir = tempDir("library-reads-outdir", {
      "node_modules/peer/index.d.ts": `export type { A } from "shapes";\n`,
      "shapes/tsconfig.json": withOptions({ paths: { alias: ["./dist/index.d.ts"] } }),
      "shapes/package.json": shapes({ ...fields, dependencies: { peer: "1" } }),
      "shapes/src/index.ts": declaresA,
      "shapes/src/other.ts": usesA(specifier),
      "shapes/dist/index.d.ts": `export interface A { b: number }\n`,
    });
    const cwd = join(String(dir), "shapes");
    symlinkSync(cwd, join(String(dir), "node_modules/shapes"), "junction");
    const built = await bun(cwd, "build", "--dts", "--outdir=dist", "src/index.ts", "src/other.ts");
    expect(text(join(cwd, "dist/other.d.ts"))).toEndWith(returns("number"));
    expect(built.exitCode).toBe(0);
  });

  test("the name of the package leads to the globals of JavaScript that exports nothing", async () => {
    using dir = tempDir("library-reads-globals", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/index.js": `globalThis.a = "";`,
      "src/index.d.ts": globals,
      "src/other.ts": `import "shapes";\nexport const b = 1;\n`,
    });
    const args = ["--dts", "--outdir=dist", "--external=shapes", "src/index.js", "src/other.ts"];
    const built = await bun(String(dir), "build", ...args);
    expect(text(join(String(dir), "dist/other.d.ts"))).toStartWith(`import "./index-2.js";\n`);
    expect(text(join(String(dir), "dist/index-2.d.ts"))).toStartWith(globals);
    expect(built.exitCode).toBe(0);
  });

  test.each<[string, string[], string, Record<string, string>]>([
    ["is no entry point", ["src/b.ts"], "b.d.ts", {}],
    ["gets another name", ["--entry-naming=[name].mjs", "src/a.ts", "src/b.ts"], "b.d.mts", {}],
    [
      "gets a hash in its name",
      ["--entry-naming=[name][hash].js", "src/a.ts", "src/c.ts"],
      "b.d.ts",
      { "src/c.ts": `export * from "./b";` },
    ],
    [
      "is the script of a page",
      ["--entry-naming=[name].[ext]", "src/pages/a.html", "src/b.ts"],
      "b.d.ts",
      { "src/pages/a.html": `<script src="./a.ts"></script>`, "src/pages/a.ts": `export interface A { b: string }` },
    ],
    [
      "has a tsconfig.json of its own",
      ["--entry-naming=[name].[ext]", "lib/a.ts", "src/b.ts"],
      "b.d.ts",
      {
        "tsconfig.json": withOptions({}, ["src", "lib"]),
        "lib/tsconfig.json": withOptions({ paths: { "@/*": ["./*"] } }, ["."]),
        "lib/a.ts": `export type { A } from "@/c";`,
        "lib/c.ts": `export interface A { b: string }`,
      },
    ],
    [
      "has a tsconfig.json of its own that leaves it out",
      ["--entry-naming=[name].[ext]", "lib/a.ts", "src/b.ts"],
      "b.d.ts",
      {
        "lib/tsconfig.json": withOptions({ paths: { "@/*": ["./*"] } }, ["c.ts"]),
        "lib/a.ts": `export type { A } from "@/c";`,
        "lib/c.ts": declaresA,
      },
    ],
    [
      "cannot be imported without the jsx option",
      ["--entry-naming=[name].[ext]", "lib/a.tsx", "src/b.ts"],
      "b.d.ts",
      { "lib/a.tsx": declaresA },
    ],
    [
      "is CommonJS in an ES module",
      ["src/a.cts", "src/b.ts"],
      "b.d.ts",
      { "src/a.cts": `declare namespace a {\n  interface A { b: string }\n}\nfunction a() {}\nexport = a;\n` },
    ],
    [
      "has another format under node16",
      ["src/a.mts", "src/b.ts"],
      "b.d.ts",
      {
        "tsconfig.json": node16,
        "package.json": shapes({ type: "commonjs", exports: "./dist/a.js" }),
        "src/a.mts": declaresA,
      },
    ],
    [
      "has its old JavaScript in the bundle",
      ["--allow-overwrite", "src/a.ts", "src/b.ts"],
      "b.d.ts",
      { "src/b.ts": `import "shapes";\n${usesA("shapes")}`, "dist/a.js": `` },
    ],
  ])("a.d.ts in --outdir is read as it is if its namesake %s", async (_, args, written, files) => {
    using dir = tempDir("library-reads-as-it-is", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/a.js" }),
      "src/a.ts": `export interface A { b: string }\n`,
      "src/b.ts": usesA("shapes"),
      "dist/a.d.ts": `export interface A { b: number }\n`,
      ...files,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", ...args);
    expect(text(join(String(dir), "dist", written))).toEndWith(returns("number"));
    expect(built.exitCode).toBe(0);
  });

  const shared = `export type { A } from "../../shared/a";\n`;
  test.each<[object, string, Record<string, string>]>([
    [{ composite: true }, "lib/a.ts", { "lib/a.ts": shared }],
    [{ rootDir: "." }, "lib/a.ts", { "lib/a.ts": shared }],
    [{ outDir: "out" }, "lib/a.ts", { "lib/a.ts": shared }],
    [{ declarationDir: "out", declaration: true }, "lib/a.ts", { "lib/a.ts": shared }],
    [{ sourceRoot: "/", sourceMap: true }, "lib/a.ts", { "lib/a.ts": shared }],
    [{ outDir: "out" }, "js/a.js", { "js/a.js": `export * from "../../shared/a";` }],
    [{ outDir: "out", allowJs: true }, "js/a.js", { "js/a.js": `export {};`, "js/a.d.ts": shared }],
  ])("a.d.ts in --outdir is read as it is if %j would refuse the types of %s", async (options, entryPoint, files) => {
    using dir = tempDir("library-not-included", {
      "shared/a.ts": declaresA,
      "shapes": {
        "tsconfig.json": withOptions(options, ["src", "js/*.js"]),
        "package.json": shapes({ exports: "./dist/a.js" }),
        "src/b.ts": usesA("shapes"),
        "dist/a.d.ts": `export interface A { b: number }\n`,
        ...files,
      },
    });
    const cwd = join(String(dir), "shapes");
    const args = ["--dts", "--outdir=dist", "--entry-naming=[name].[ext]", entryPoint, "src/b.ts"];
    const built = await bun(cwd, "build", ...args);
    expect(text(join(cwd, "dist/b.d.ts"))).toEndWith(returns("number"));
    expect(built.exitCode).toBe(0);
  });

  test("an installed copy does not stand in for the source", async () => {
    const manifest = shapes({ exports: { types: "./dist/index.d.ts" } });
    using dir = tempDir("library-installed-copy", {
      "node_modules/plugin/package.json": JSON.stringify({ name: "plugin", types: "index.d.ts" }),
      "node_modules/plugin/index.d.ts": `export type { A } from "shapes";\n`,
      "node_modules/plugin/node_modules/shapes/package.json": manifest,
      "node_modules/plugin/node_modules/shapes/dist/index.d.ts": `export interface A {}\n`,
      "shapes/tsconfig.json": withOptions({}),
      "shapes/package.json": manifest,
      "shapes/src/cli.ts": `export type * from "plugin";\nexport type * as a from "shapes";\n`,
      "shapes/src/index.ts": `export const wrong: number = "";\n`,
    });
    const cwd = join(String(dir), "shapes");
    symlinkSync(cwd, join(String(dir), "node_modules/shapes"), "junction");
    const refused = await bun(cwd, "build", "--library", "src/index.ts", "src/cli.ts");
    expect(refused.stderr.match(/^error: TS\d+/gm)).toEqual(["error: TS2322"]);
    expect(refused.exitCode).toBe(1);
  });

  async function buildTwice(cwd: string, outdir: string, name: string, ...args: string[]) {
    const types = [];
    for (const _ of [1, 2]) {
      const built = await bun(cwd, "build", "--dts", `--outdir=${outdir}`, "src/index.ts", "src/other.ts", ...args);
      expect(built.stderr.match(/^(warn: "|error: ).*/gm)).toBeNull();
      expect(built.exitCode).toBe(0);
      types.push(text(join(cwd, outdir, name)));
    }
    expect(types[1]).toBe(types[0]);
    return types[0];
  }

  const types = "./dist/index.d.ts";
  const fallback = { types, default: "./src/index.ts" };
  describe.each<[object | string, string?]>([[{ types }], [fallback], ["./src/index.js", "src"]])(
    "with exports %j, a copy with the same file does not stand in for the source",
    (exports, outdir = "dist") => {
      test.each([
        ["comes first", "examples/app/node_modules/shapes"],
        ["comes last", "test/app/node_modules/shapes"],
        ["is not installed", "examples/app"],
      ])("if it %s", async (_, copy) => {
        using dir = tempDir("library-copy-of-source", {
          "tsconfig.json": tsconfig,
          "package.json": shapes({ exports }),
          "src/index.ts": `${declaresA}export const a = (): A => ({ b: "" });\n`,
          "src/mid.ts": `import type {} from "shapes";\nexport { a } from "./index";\n`,
          "src/other.ts": `import { a } from "./mid";\nexport const b = () => a();\n`,
          [`${copy.split("/")[0]}/app/package.json`]: `{}`,
          [`${copy.split("/")[0]}/app/main.ts`]: `import "shapes";\n`,
          [`${copy}/package.json`]: shapes({ exports: fallback.default }),
          [`${copy}/src/index.ts`]: `export {};\n`,
        });
        expect(await buildTwice(String(dir), outdir, "other.d.ts")).toEndWith(` () => import("./index.js").A;\n`);
      });
    },
  );

  test("a copy is one with the source that exports fall back to", async () => {
    const index = `export class A {\n  private a = 1;\n  b = "";\n}\n`;
    using dir = tempDir("library-copy-is-source", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: fallback }),
      "node_modules/shapes/package.json": shapes({ exports: fallback }),
      "node_modules/shapes/src/index.ts": index,
      "node_modules/plugin/package.json": `{}`,
      "node_modules/plugin/index.d.ts": `import type { A } from "shapes";\nexport type B = (it: A) => string;\n`,
      "src/index.ts": index,
      "src/other.ts": `import type { A } from "shapes";\nimport type { B } from "plugin";
export const b = (it: A) => (null! as B)(it);\n`,
    });
    expect(await buildTwice(String(dir), "dist", "other.d.ts")).toEndWith(returns("string"));
  });

  const declaresNumber = `export interface A { b: number }\n`;
  test.each<[string, string, string, object, Record<string, string>?]>([
    [
      "another source",
      "number",
      "shapes",
      { exports: { types, default: "./src/a.ts" } },
      { "src/a.ts": declaresNumber },
    ],
    [
      "another source by an alias",
      "number",
      "#a",
      { imports: { "#a": { types, import: "#b", default: "#c" }, "#b": types, "#c": "./src/a.ts" } },
      { "src/a.ts": declaresNumber },
    ],
    ["no declaration file", "string", "shapes", { exports: [types, "./a.d.ts"] }, { "a.d.ts": declaresNumber }],
    [
      "no wrapper",
      "string",
      "shapes",
      { exports: { types, default: "./a.js" } },
      { "tsconfig.json": withOptions({ allowJs: true }), "a.js": `export * from "./dist/index.js";` },
    ],
    [
      "no .aot.ts file",
      "string",
      "shapes",
      { exports: [types, "./dist/a.aot.ts"] },
      { "dist/a.aot.ts": declaresNumber },
    ],
    [
      "no installed copy",
      "string",
      "shapes",
      { exports: types },
      {
        "node_modules/shapes/package.json": shapes({ version: "0.1.0" }),
        "node_modules/shapes/index.ts": declaresNumber,
      },
    ],
    [
      "nothing that paths lead to",
      "string",
      "#a",
      { imports: { "#a": { types, default: "a" } } },
      { "tsconfig.json": withOptions({ paths: { a: [types] } }), "dist/index.d.ts": declaresNumber },
    ],
    ["no null", "string", "shapes", { exports: { types, default: null } }],
    [
      "no other entry point",
      "string",
      "shapes",
      { exports: { aot: "./a.ts", types, default: "./dist/other.js" } },
      { "tsconfig.json": withOptions({ customConditions: ["aot"] }) },
    ],
    [
      "no old .aot.ts file",
      "string",
      "shapes",
      { exports: { aot: "./dist/index.aot.ts", types } },
      { "tsconfig.json": withOptions({ customConditions: ["aot"] }), "dist/index.aot.ts": declaresNumber },
    ],
    [
      "nothing that was dropped",
      "string",
      "shapes",
      { exports: { aot: "./a.ts", types, default: "./a.css" } },
      { "tsconfig.json": withOptions({ customConditions: ["aot"] }), "a.d.css.ts": declaresNumber },
    ],
    [
      "an alias that was dropped",
      "number",
      "#a",
      { imports: { "#a": [types, "#b"], "#b": { aot: "./a.ts", default: "#c" }, "#c": "./src/a.ts" } },
      { "tsconfig.json": withOptions({ customConditions: ["aot"] }), "src/a.ts": declaresNumber },
    ],
    [
      "no alias that leads nowhere",
      "string",
      "#a",
      { imports: { "#a": [types, "#b"], "#b": { aot: "./a.ts", default: "./b.ts" } } },
      { "tsconfig.json": withOptions({ customConditions: ["aot"] }) },
    ],
    [
      "an alias with another subpath",
      "number",
      "#a/b/a",
      { imports: { "#a/*": [types, "#b/*"], "#b/b/*": "#c/*", "#c/*": "#b/*", "#b/*": "./src/*.ts" } },
      { "src/a.ts": declaresNumber },
    ],
    ["no alias that grows", "string", "#a/a", { imports: { "#a/*": [types, "#a/*/*"] } }],
    [
      "no alias twice under the aot condition",
      "string",
      "#a",
      {
        imports: {
          "#a": [types, "#0"],
          ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`#${i}`, { aot: `#${i + 1}` }])),
        },
      },
      { "tsconfig.json": withOptions({ customConditions: ["aot"] }) },
    ],
    [
      "no alias twice before it under the aot condition",
      "string",
      "#0",
      {
        imports: {
          ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`#${i}`, { aot: `#${i + 1}` }])),
          "#40": types,
        },
      },
      { "tsconfig.json": withOptions({ customConditions: ["aot"] }) },
    ],
    [
      "no alias twice",
      "string",
      "#0",
      {
        imports: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`#${i}`, [types, `#${i + 1}`, `#${i + 1}`]])),
      },
    ],
  ])("after a target that the build writes, %s answers", async (_, type, name, fields, files = {}) => {
    using dir = tempDir("library-after-output", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes(fields),
      "src/index.ts": declaresA,
      "src/other.ts": usesA(name),
      ...files,
    });
    expect(await buildTwice(String(dir), "dist", "other.d.ts")).toEndWith(returns(type));
  });

  test("after a target that the build writes, another source answers in node_modules too", async () => {
    using dir = tempDir("library-after-output-installed", {
      "node_modules/shapes": {
        "tsconfig.json": withOptions({}),
        "package.json": shapes({ exports: { types, default: "./src/a.ts" } }),
        "src/index.ts": declaresA,
        "src/other.ts": usesA("shapes"),
        "src/a.ts": declaresNumber,
      },
    });
    const cwd = join(String(dir), "node_modules/shapes");
    expect(await buildTwice(cwd, "dist", "other.d.ts")).toEndWith(returns("number"));
  });

  const same = `import type { A } from "shapes";\nexport const same = (it: A) => it;\n`;
  const callsSame = (from: string) =>
    `import type { same } from "${from}";\nexport const b = (it: typeof same) => it({ b: "" });\n`;
  test.each<[string, Record<string, string>]>([
    ["src/index.ts", { "tsconfig.json": withOptions({}), "src/index.ts": declaresA }],
    ["src/index.ts", { "tsconfig.json": withOptions({}, ["other"]), "src/index.ts": declaresA }],
    [
      "src/index.js",
      { "tsconfig.json": withOptions({ rootDir: "src" }), "src/index.js": `export {};`, "src/index.d.ts": declaresA },
    ],
    [
      "src/index.ts",
      {
        "tsconfig.json": withOptions({}),
        "src/index.ts": declaresA,
        "src/other.ts": callsSame("../dist/same"),
        "dist/same.ts": same,
        "dist/index.d.ts": declaresNumber,
      },
    ],
    [
      "src/index.ts",
      {
        "tsconfig.json": withOptions({ customConditions: ["aot"] }, ["other"]),
        "package.json": shapes({ exports: { aot: "./a.ts", types, default: "./index.js" } }),
        "index.d.ts": declaresA,
        "node_modules/shapes/package.json": shapes({ exports: "./index.js" }),
        "node_modules/shapes/index.d.ts": declaresNumber,
        "node_modules/plugin/package.json": `{}`,
        "node_modules/plugin/index.d.ts": `export type { A as B } from "shapes";\n`,
        "src/index.ts": declaresA,
        "src/same.ts": `import type { B } from "plugin";\n${same.replace("it: A", "it: Exclude<A, B>")}`,
      },
    ],
  ])("the .aot.ts file has the types that the name of the package leads to: %s, case %#", async (entryPoint, files) => {
    using dir = tempDir("library-reads-source-aot", {
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/same.ts": same,
      "src/other.ts": callsSame("./same"),
      ...files,
    });
    const built = await bun(String(dir), "build", "--library", entryPoint, "src/other.ts");
    expect(text(join(String(dir), "dist/other.aot.ts"))).toContain("interface A {");
    expect(built.exitCode).toBe(0);
  });

  test.each<[string, string[], string]>([
    ["dist", [], "string"],
    ["src", ["--preserve-symlinks"], "string"],
    ["dist", ["--preserve-symlinks", "--allow-overwrite"], "number"],
  ])("the name of the package is followed if %s is a link: %j", async (link, args, type) => {
    const real = (name: string) => (name === link ? "real" : name);
    using dir = tempDir("library-reads-source-link", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/index.js" }),
      [`${real("src")}/index.ts`]: declaresA,
      [`${real("src")}/other.ts`]: `${type === "number" ? `import "shapes";\n` : ""}${usesA("shapes")}`,
      [`${real("dist")}/index.js`]: ``,
      [`${real("dist")}/index.d.ts`]: `export interface A { b: number }\n`,
    });
    symlinkSync(join(String(dir), "real"), join(String(dir), link), "junction");
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", ...args, "src/index.ts", "src/other.ts");
    expect(text(join(String(dir), "dist/other.d.ts"))).toEndWith(returns(type));
    expect(built.exitCode).toBe(0);
  });

  test.each([["--library"], ["--dts", "--outdir=."]])("a second build has the new types: %s", async (...args) => {
    const outdir = args.length > 1 ? "." : "dist";
    using dir = tempDir("library-builds-twice", {
      "tsconfig.json": tsconfig,
      "package.json": shapes({ exports: `./${outdir}/index.js`.replace("/./", "/") }),
      "src/index.ts": `export interface A {}\n`,
      "src/other.ts": `import * as shapes from "shapes";\nexport const b = (it: shapes.A) => it.b;\n`,
    });
    for (const type of ["number", "string"]) {
      const adds = `declare module "./index" {\n  type B = ${type};\n  interface A { b: B }\n}\n`;
      writeFileSync(join(String(dir), "src/plugin.ts"), `export {};\n${adds}`);
      const built = await bun(String(dir), "build", ...args, "src/index.ts", "src/other.ts", "src/plugin.ts");
      expect(built.stderr.match(/^(error: |warn: the).*/gm)).toBeNull();
      expect(text(join(String(dir), outdir, "other.d.ts"))).toEndWith(`(it: shapes.A) => ${type};\n`);
      expect(built.exitCode).toBe(0);
    }
  });

  const overload = (type: string) => `export {};\ndeclare global {\n  interface A { b(): ${type} }\n}\n`;
  test.each<[string, Record<string, string>]>([
    [
      "what it adds",
      {
        "src/index.ts": `${declaresA}export const a: A = { b: "" };\n`,
        "dist/old.d.ts": `export {};\ndeclare module "shapes" {\n  interface A { c: number }\n}\n`,
      },
    ],
    [
      "what it adds to an alias of that name",
      {
        "package.json": shapes({ exports: "./dist/index.js", imports: { "#self": "shapes" } }),
        "src/index.ts": `${declaresA}export const a: A = { b: "" };\n`,
        "dist/old.d.ts": `export {};\ndeclare module "#self" {\n  interface A { c: number }\n}\n`,
      },
    ],
    [
      "the order of its imports",
      {
        "src/a.ts": overload("number"),
        "src/index.ts": overload("string"),
        "src/other.ts": `export const b = (it: A) => it.b();\n`,
        "dist/old.d.ts": `import "shapes";\n`,
      },
    ],
    [
      "what it adds once a file joins the build",
      {
        "package.json": shapes({ exports: { ".": "./dist/index.js", "./p": "./dist/p.js" } }),
        "src/index.ts": `${declaresA}export type { P } from "shapes/p";\nexport const c = () => joins;\n`,
        "src/env.d.ts": `declare const joins: import("./joins").J;\n`,
        "src/joins.ts": `import type { A } from "./index";\nexport interface J {}\nexport const a: A = { b: "" };\n`,
        "dist/p.d.ts": `export interface P {}\n`,
        "dist/old.d.ts": `export {};\ndeclare module "shapes" {\n  interface A { c: number }\n}\n`,
      },
    ],
  ])("a file in --outdir does not change the sources by the name of the package: %s", async (_, files) => {
    using dir = tempDir("library-includes-outdir", {
      "tsconfig.json": tsconfig,
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/index.ts": declaresA,
      "src/other.ts": usesA("shapes"),
      ...files,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", "src/index.ts", "src/other.ts");
    expect(text(join(String(dir), "dist/other.d.ts"))).toEndWith(returns("string"));
    expect(built.exitCode).toBe(0);
  });

  const addsC = (name: string) => `export {};\ndeclare module "${name}" {\n  interface A { c: number }\n}\n`;
  describe.each<[string, boolean, object, string?]>([
    ["shapes", false, { exports: "./dist/index.js" }],
    ["#a", false, { exports: "./dist/index.js", imports: { "#a": "shapes" } }],
    ["shapes", true, { exports: fallback }],
    ["shapes", true, { exports: "./src/index.js" }, "src"],
    ["linked", true, { name: "linked", exports: "./dist/index.js" }],
    ["#a", true, { exports: "./src/index.ts", imports: { "#a": { types, default: "shapes" } } }],
  ])("%j leads to the source without --outdir: %j, %j", (name, changes, fields, outdir = "dist") => {
    const spreads = `import type { A } from "./index";\nexport const b = (it: A) => ({ ...it });\n`;
    const hasName = `import type {} from "${name}";\n`;
    const members = `{\n${changes ? "    c: number;\n" : ""}    b: string;\n}`;
    const type = changes ? "number" : "string";
    const ordered = {
      "src/a.ts": overload("number"),
      "src/index.ts": overload("string"),
      "src/other.ts": `${hasName}export const b = (it: A) => it.b();\n`,
    };
    const dep = JSON.stringify({ name: "dep", version: "1.0.0" });
    const copies = {
      "node_modules/dep/package.json": dep,
      "node_modules/dep/index.d.ts": `export declare const c: string;\n`,
      "node_modules/plugin/index.d.ts": `export type { c } from "dep";\n`,
      "node_modules/plugin/node_modules/dep/package.json": dep,
      "node_modules/plugin/node_modules/dep/index.d.ts": `export declare const c: number;\n`,
      "src/a.ts": `export type { c } from "dep";\n`,
      "src/index.ts": `export type { c } from "plugin";\n`,
      "src/other.ts": `${hasName}import type { c } from "./a";\nexport const b = (it: typeof c) => it.valueOf();\n`,
    };
    test.each<[string, string, Record<string, string>]>([
      ["an example adds to it", members, { "examples/a.ts": addsC(name), "src/other.ts": hasName + spreads }],
      [
        "an example with globals adds to it",
        members,
        { "examples/a.ts": `${addsC(name)}declare global {\n  var c: 1;\n}\n`, "src/other.ts": hasName + spreads },
      ],
      ["a declaration file adds to it", members, { "examples/a.d.ts": addsC(name), "src/other.ts": spreads }],
      [
        "a declaration file adds to it, and a global has it",
        members,
        { "examples/a.d.ts": addsC(name), "examples/b.d.ts": `type C = import("${name}").A;`, "src/other.ts": spreads },
      ],
      [
        "a declaration file adds to it, and unchecked JavaScript has it",
        members,
        {
          "examples/a.d.ts": addsC(name),
          "src/a.js": `/** @type {import("${name}").A} */\nlet a;\nexport {};`,
          "src/other.ts": `import "./a.js";\n${spreads}`,
        },
      ],
      ["an example imports it first", type, { ...ordered, "examples/a.ts": hasName }],
      ["a global imports it first", type, { ...ordered, "examples/a.d.ts": `type C = typeof import("${name}");` }],
      [
        "an example imports it first, and by its path last",
        type,
        { ...ordered, "examples/a.ts": `${hasName}import "../src/a";\nimport "../src/index";\n` },
      ],
      [
        "an example refers to it first",
        "number",
        { ...ordered, "examples/a.ts": `/// <reference path="../src/index.ts" />\n${hasName}` },
      ],
      [
        "a file of the build imports it first",
        "number",
        {
          ...ordered,
          "src/a.ts": hasName + ordered["src/a.ts"],
          "src/other.ts": `import "./a";\n${ordered["src/other.ts"]}`,
        },
      ],
      ["an example leads to a copy of a dependency first", type, { ...copies, "examples/a.ts": hasName }],
      [
        "a file of the build leads to a copy of a dependency first",
        "number",
        { ...copies, "src/a.ts": hasName + copies["src/a.ts"] },
      ],
    ])("%s", async (_, expected, files) => {
      using dir = tempDir("library-left-out-changes", {
        "node_modules": {},
        "tsconfig.json": withOptions({ allowJs: true }, ["examples", "src/*.ts"]),
        "package.json": shapes(fields),
        "src/index.ts": declaresA,
        ...files,
      });
      symlinkSync(join(String(dir), "src"), join(String(dir), "node_modules/linked"), "junction");
      expect(await buildTwice(String(dir), outdir, "other.d.ts")).toEndWith(` ${expected};\n`);
    });
  });

  const requires = (path: string) =>
    `import type { A } from "shapes";\ndeclare const require: (it: string) => void;\nrequire("${path}");\n`;
  const usesC = `export const b = (it: A) => it.c;\n`;
  test.each<[string, Record<string, string>, string[]?, string?]>([
    ["a declaration file", { "src/adds.d.ts": addsC("shapes") }],
    [
      "a declaration file, if --outdir has the sources",
      { "package.json": shapes({ exports: "./index.js" }), "src/adds.d.ts": addsC("shapes") },
      [],
      ".",
    ],
    [
      "a declaration file, for JavaScript that is checked",
      {
        "tsconfig.json": withOptions({ allowJs: true, checkJs: true }),
        "src/adds.d.ts": addsC("shapes"),
        "src/a.js": `/** @param {import("shapes").A} it */\nexport const c = it => it.c;\n`,
        "src/other.ts": `import type { A } from "./index";\nimport "./a.js";\n${usesC}`,
      },
    ],
    [
      "code, if exports fall back to JavaScript",
      {
        "package.json": shapes({ exports: { types: "./dist/a.d.ts", default: "./src/a.js" } }),
        "src/a.js": `export {};\n`,
        "src/a.d.ts": declaresA,
        "src/adds.ts": addsC("shapes"),
      },
      ["src/a.js"],
    ],
    [
      "code that is not checked",
      {
        "src/a.ts": `// @ts-nocheck\nexport type { A } from "shapes";\n${addsC("shapes")}`,
        "src/other.ts": `import type { A } from "./a";\n${usesC}`,
      },
    ],
    [
      "code that only require() leads to",
      { "src/adds.ts": addsC("shapes"), "src/other.ts": requires("./adds") + usesC },
    ],
    [
      "code that such code leads to",
      {
        "src/adds.ts": addsC("shapes"),
        "src/a.ts": `import type {} from "./adds";\n`,
        "src/other.ts": requires("./a") + usesC,
      },
    ],
  ])("what a file adds to the name of the package counts: %s", async (_, files, args = [], outdir = "dist") => {
    using dir = tempDir("library-left-out-adds", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/index.ts": declaresA,
      "src/other.ts": `import type { A } from "shapes";\n${usesC}`,
      ...files,
    });
    expect(await buildTwice(String(dir), outdir, "other.d.ts", ...args)).toEndWith(returns("number"));
  });

  test.each([
    ["shapes", "shapes/a", `{\n    c: number;\n    b: string;\n}`],
    ["./index", "shapes/a", `{\n    b: string;\n}`],
    ["shapes", "./index", `{\n    b: string;\n}`],
  ])("what an entry point of an earlier build adds, with imports of %j and %j", async (from, other, members) => {
    using dir = tempDir("library-earlier-entry-point-adds", {
      "tsconfig.json": tsconfig,
      "package.json": shapes({ exports: { ".": "./dist/index.js", "./a": "./dist/a.js" } }),
      "src/index.ts": declaresA,
      "src/a.ts": `import type {} from "shapes";\n${addsC("shapes")}`,
      "src/other.ts": `import type { A } from "${from}";\nimport type {} from "${other}";
export const b = (it: A) => ({ ...it });\n`,
    });
    for (const entryPoint of ["src/index.ts", "src/a.ts"]) {
      const built = await bun(String(dir), "build", "--dts", "--outdir=dist", entryPoint);
      expect(built.stderr.match(/^error: .*/gm)).toBeNull();
    }
    expect(await buildTwice(String(dir), "dist", "other.d.ts")).toEndWith(` ${members};\n`);
  });

  test("the types of an entry point import the package by its name first", async () => {
    using dir = tempDir("library-Types-Import-First", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/a.js": `export {};\n`,
      "src/a.d.ts": `import type {} from "shapes";\n`,
      "src/b.ts": overload("number"),
      "src/index.ts": overload("string"),
      "src/other.ts": `export const b = (it: A) => it.b();\n`,
    });
    expect(await buildTwice(String(dir), "dist", "other.d.ts", "src/a.js")).toEndWith(returns("number"));
  });

  test("a file above rootDir is left out with the test that imports it", async () => {
    using dir = tempDir("library-left-out-reasons", {
      "tsconfig.json": withOptions({ rootDir: "src" }, ["lib", "src"]),
      "package.json": shapes({ exports: "./dist/index.js" }),
      "lib/a.ts": `export {};\n`,
      "src/index.ts": declaresA,
      "src/other.ts": usesA("shapes"),
      "src/a.test.ts": `import "shapes";\nimport "../lib/a";\n`,
    });
    expect(await buildTwice(String(dir), "dist", "other.d.ts")).toEndWith(returns("string"));
  });

  const passesOnAsB = `export type { A as B } from "shapes";\n`;
  test.each<[string, string, Record<string, string>]>([
    ["if nothing is there yet", "string", {}],
    ["in place of the old types", "string", { "dist/index.d.ts": declaresNumber }],
    [
      "and adds to it",
      "number",
      { "dist/a.d.ts": `${passesOnAsB}declare module "shapes" {\n  interface A { b(): number }\n}\n` },
    ],
  ])("a file in --outdir gets the source by the name of the package %s", async (_, type, files) => {
    using dir = tempDir("library-file-in-outdir", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/index.ts": `export interface A { b(): string }\n`,
      "src/other.ts": `import type { B } from "../dist/a";\nexport const b = (it: B) => it.b();\n`,
      "dist/a.d.ts": passesOnAsB,
      ...files,
    });
    expect(await buildTwice(String(dir), "dist", "other.d.ts")).toEndWith(` => ${type};\n`);
  });

  test.each<[string, Record<string, string>]>([
    ["dist/a.json", { "dist/a.json": `{}` }],
    ["dist/a/a.ts", { "dist/a/a.ts": `export {};\n`, "dist/a/tsconfig.json": withOptions({}, ["."]) }],
  ])("a file in --outdir does not change the sources if %s is an entry point", async (entryPoint, files) => {
    using dir = tempDir("library-entry-point-in-outdir", {
      "tsconfig.json": withOptions({}, ["src", "dist/*.d.ts"]),
      "package.json": shapes({ exports: "./dist/src/index.js" }),
      "src/index.ts": `${declaresA}export const a: A = { b: "" };\n`,
      "src/other.ts": usesA("shapes"),
      "dist/old.d.ts": addsC("shapes"),
      ...files,
    });
    expect(await buildTwice(String(dir), "dist", "src/other.d.ts", entryPoint)).toEndWith(returns("string"));
  });

  const later = `export * from "shapes/later";\n`;
  const passesOn = `export * from "shapes/core";\n`;
  const assignsA = `import type { A } from "shapes/core";\nexport = A;\n`;
  const imports = { "#a": "./src/core/deep/a.ts", "#*": "./dist/*/index.js" };
  const core = {
    "tsconfig.json": withOptions({}),
    "package.json": shapes({ exports: { "./*": "./dist/*/index.js" }, imports }),
    "src/core/index.ts": `import type {} from "#core";\nexport * from "./deep/a.js";\nexport * from "../utils/b.js";\n`,
    "src/core/deep/a.ts": `${declaresA}export const a = (): A => ({ b: "" });\n`,
    "src/utils/b.ts": `import { a } from "./c.js";\nexport const b = () => a();\n`,
    "src/utils/c.ts": `export { a } from "../core/deep/a.js";\n`,
  };
  async function typesOfTwoBuilds(cwd: string, args: string[]) {
    const types = [];
    for (const _ of [1, 2]) {
      const built = await bun(cwd, "build", "--outdir=dist", "--root=src", ...args, "src/core/index.ts");
      expect(built.stderr.match(/^(warn: "|error: ).*/gm)).toBeNull();
      expect(built.exitCode).toBe(0);
      const names = filesIn(join(cwd, "dist")).filter(it => /\.d\.[cm]?ts$/.test(it));
      types.push(Object.fromEntries(names.map(it => [it, text(join(cwd, "dist", it))])));
    }
    expect(types[1]).toEqual(types[0]);
    return types[0];
  }

  const root = { "src/index.ts": passesOn + later };
  const leadsToRoot = `declare const c: import("./index.js").A;\n`;
  const fallsBack = { "./*": { types: "./dist/*/index.d.ts", default: "./src/*/index.ts" } };
  const passesOnA = `export * from "./core/deep/a.js";\n`;
  const passesOnB = `export type { b } from "shapes/core";\n`;
  const hasA = `export type { A } from "#a";\n`;
  const importsAndExportsA = (name: string) => `import type { A } from "${name}";\nexport type { A };\n`;
  const ambient = (body: string) => `declare module "a" {\n  ${body}}\n`;
  const aliasesA = (around: string) =>
    `import * as core from "shapes/core";\n${around} {\n  export import A = core.A;\n}\n`;
  const flattens = {
    "src/core/deep/a.ts": `${core["src/core/deep/a.ts"]}export namespace N {\n  export type A = 1;\n}\n`,
    "src/index.d.ts": `import { N } from "./a/b/c.js";\nexport import A = N.A;\n`,
  };
  test.each<[string, Record<string, string>, string[]?]>([
    ["export *", root],
    ["--library", root, ["--library"]],
    ["--no-bundle", root, ["--dts", "--no-bundle", "src/utils/b.ts"]],
    ["node16", { ...root, "tsconfig.json": node16 }],
    ["export { as }", { "src/index.ts": `export type { A as B } from "shapes/core";\n${later}` }],
    ["export import", { "src/index.ts": `import * as a from "shapes/core";\nexport import A = a.A;\n${later}` }],
    ["export =", { "src/index.d.cts": assignsA }],
    ["imports", { "src/index.ts": `export * from "#core";\n${later}` }],
    ["another file", { "src/index.ts": `export * from "./a/b.js";\n${later}`, "src/a/b.ts": passesOn }],
    ["a declaration file", { "src/index.d.ts": passesOn + later }],
    [
      "declare module",
      {
        "src/index.ts": `import type { A } from "shapes/core";\nimport "./utils/c.js";\nexport type { A };
${later}${addsC("shapes/core")}`,
      },
    ],
    ["declare global", { "src/index.ts": `${passesOn}${later}declare global {\n  var c: 1;\n}\n` }],
    ...[
      passesOn,
      `export type { A } from "shapes/core";\n`,
      `${passesOn}import "./utils/c.js";\nexport {};\n`,
      `${passesOn}import "./utils/c.js";\nexport default 1;\n`,
      `${passesOn}import "./utils/c.js";\nexport { b as c } from "shapes/core";\n`,
      `${passesOn}import "./utils/c.js";\nexport * as c from "shapes/core";\n`,
      `${passesOn}import * as c from "./utils/c.js";\nimport a = c.a;\n`,
    ].map((it): [string, Record<string, string>] => [
      `a global that leads to ${JSON.stringify(it)}`,
      { "src/index.ts": it + later, "src/env.d.ts": leadsToRoot },
    ]),
    [
      "a global that leads to export =",
      { "src/index.d.cts": assignsA, "src/env.d.ts": `declare const c: import("./index.cjs");\n` },
    ],
    [
      "a global that leads to CommonJS",
      {
        "tsconfig.json": withOptions({ allowJs: true }),
        "src/core/deep/a.ts": `export class A {}\nexport const a = () => new A();\n`,
        "src/index.cjs": `const { A } = require("shapes/core");\nexports.A = A;\n`,
        "src/env.d.ts": `declare const c: import("./index.cjs").A;\n`,
      },
    ],
    [
      "a global that leads to it, and one in the entry point",
      {
        "src/index.ts": importsAndExportsA("shapes/core") + later,
        "src/env.d.ts": leadsToRoot,
        "src/core/index.ts": `import type { A } from "#a";\n${core["src/core/index.ts"]}declare global {\n  var d: A;\n}\n`,
      },
    ],
    [
      "a global that leads to it, and a type that the build adds",
      {
        ...root,
        "src/env.d.ts": leadsToRoot,
        "src/core/deep/a.ts": `export {};\n`,
        "src/utils/c.ts": `${addsC("../core/index.js")}export const a = (): import("../core/index.js").A => ({ c: 1 });\n`,
      },
    ],
    [
      "a global that leads to it, and an addition to another file",
      {
        ...root,
        "src/env.d.ts": leadsToRoot,
        "src/z/y/x.ts": hasA,
        "src/a.test.ts": `export {};\ndeclare module "./z/y/x.js" {\n  interface A { c?: 1 }\n}\n`,
      },
    ],
    [
      "a global that leads to another file",
      {
        "src/index.ts": `export * from "./a/b.js";\n${later}`,
        "src/a/b.ts": passesOn,
        "src/env.d.ts": `declare const c: import("./a/b.js").A;\n`,
      },
    ],
    [
      "a global that leads to it, and another file",
      { "src/index.ts": `export * from "./a/b.js";\n${later}`, "src/a/b.ts": passesOn, "src/env.d.ts": leadsToRoot },
    ],
    ["an ambient module", { "src/index.ts": `export * from "a";\n${later}`, "src/env.d.ts": ambient(passesOn) }],
    ["an import of one", { "src/index.ts": importsAndExportsA("a") + later, "src/env.d.ts": ambient(passesOn) }],
    [
      "an ambient module that the build imports",
      { "src/utils/b.ts": `import type {} from "a";\n${core["src/utils/b.ts"]}`, "src/env.d.ts": ambient(passesOn) },
    ],
    [
      "export as namespace",
      { "src/index.ts": `export import A = N.A;\n${later}`, "src/env.d.ts": `${passesOn}export as namespace N;\n` },
    ],
    [
      "a global alias",
      {
        "src/index.ts": `export import A = N.A;\n${later}`,
        "src/a.ts": `${aliasesA("declare global { namespace N")}}\n`,
      },
    ],
    ["an alias that is added to it", { "src/index.ts": later, "src/a.ts": aliasesA(`declare module "./index.js"`) }],
    ["an addition to it", { ...root, "src/a.test.ts": addsC("./index.js") }],
    [
      "a global that leads to it, and another one that has the type",
      { ...root, "src/env.d.ts": leadsToRoot, "src/z/y/x.d.ts": `export * from "#a";\nexport as namespace N;\n` },
    ],
    [
      "a pattern that matches",
      { "src/index.ts": passesOn, "src/env.d.ts": `declare module "shapes/c*" {\n  export type { A } from "#a";\n}\n` },
    ],
    [
      "another type of that name",
      {
        "src/index.d.ts": `export * from "shapes/core/other";\n${passesOnA}`,
        "src/core/other/index.ts": `export type A = 1;\n`,
      },
      ["--dts", "src/core/other/index.ts"],
    ],
    ["another type of that name in a namespace", { ...flattens, "src/a/b/c.ts": passesOn + hasA }],
    [
      "a namespace that hides a global",
      { ...flattens, "src/a/b/c.ts": passesOn, "src/z/y/x.d.ts": `${hasA}export as namespace N;\n` },
    ],
  ])(
    "a file that is left out of the build stays out if it has an entry point by name: %s",
    async (_, files, args = ["--dts"]) => {
      using dir = tempDir("library-left-out", { ...core, ...files });
      const types = await typesOfTwoBuilds(String(dir), args);
      expect(types["utils/b.d.ts"]).toBe(`export declare const b: () => import("../core/index.js").A;\n`);
      expect(Object.keys(types).filter(it => !/^(core|utils)\//.test(it))).toEqual([]);
    },
  );

  test("a file that is left out of Bun.build() stays out if it has an entry point by name", async () => {
    using dir = tempDir("library-left-out-api", { ...core, ...root });
    const options = { entrypoints: ["src/core/index.ts"], outdir: "dist", root: "src", dts: true };
    const built = await bun(String(dir), "-e", `await Bun.build(${JSON.stringify(options)})`);
    expect(built.stderr).toBe("");
    expect(text(join(String(dir), "dist/utils/b.d.ts"))).toEndWith(` () => import("../core/index.js").A;\n`);
    expect(built.exitCode).toBe(0);
  });

  test("a file that is left out of the build does not lead to the link of a workspace", async () => {
    using dir = tempDir("library-left-out-link", {
      "node_modules": {},
      "shapes": { ...core, ...root, "src/utils/b.ts": `export * from "../../../shared/b.js";\n` },
      "shared/b.ts": `import { a } from "../shapes/src/utils/c.js";\nexport const b = () => a();\n`,
    });
    const cwd = join(String(dir), "shapes");
    symlinkSync(cwd, join(String(dir), "node_modules/shapes"), "junction");
    const types = await typesOfTwoBuilds(cwd, ["--dts"]);
    expect(types["_.._/_.._/shared/b.d.ts"]).toEndWith(` () => import("../../../core/index.js").A;\n`);
  });

  test.each<[string, string, string, Record<string, string>]>([
    [
      "has the type by a path",
      "utils/b.d.ts",
      `import("../index.js").A`,
      { "src/index.ts": `${passesOnA}import type {} from "shapes/core";\n` },
    ],
    [
      "is imported",
      "utils/b.d.ts",
      `import("../index.js").A`,
      { "src/index.ts": passesOn, "src/utils/b.ts": `import type {} from "../index.js";\n${core["src/utils/b.ts"]}` },
    ],
    [
      "has the type by a path, and a global leads to it",
      "utils/b.d.ts",
      `import("../index.js").A`,
      { "src/index.ts": passesOnA + passesOnB, "src/env.d.ts": leadsToRoot },
    ],
    ...[importsAndExportsA("#a"), `import * as a from "#a";\nexport import A = a.A;\n`].map(
      (it): [string, string, string, Record<string, string>] => [
        `has the type by ${JSON.stringify(it)}, and a global leads to it`,
        "utils/b.d.ts",
        `import("../index.js").A`,
        { "src/index.ts": it + passesOnB, "src/env.d.ts": leadsToRoot },
      ],
    ),
    [
      "has the type as its default export, and a global leads to it",
      "utils/b.d.ts",
      `import("../index.js").default`,
      {
        "src/index.ts": `import type { A } from "#a";\nexport default A;\n${passesOnB}`,
        "src/env.d.ts": `declare const c: import("./index.js").default;\n`,
      },
    ],
    [
      "has the type from an ambient module of that name, and a global leads to it",
      "utils/b.d.ts",
      `import("../index.js").A`,
      {
        "src/index.ts": passesOn,
        "src/env.d.ts": `declare module "shapes/core" {\n  export type { A } from "#a";\n}\n${leadsToRoot}`,
      },
    ],
    [
      "has the type from an ambient module of that name",
      "utils/b.d.ts",
      `import("../index.js").A`,
      {
        "src/index.ts": passesOn,
        "src/env.d.ts": `declare module "shapes/core" {\n  export type { A } from "#a";\n}\n`,
      },
    ],
    [
      "has the type from another ambient module",
      "utils/b.d.ts",
      `import("../index.js").A`,
      {
        "src/index.ts": `export type { A } from "a";\n${passesOnB}`,
        "src/env.d.ts": `${ambient(hasA)}declare const c: import("./z/y/x.js").A;\n`,
        "src/z/y/x.ts": passesOn,
      },
    ],
    [
      "has the type by a condition that wins over the output",
      "utils/b.d.ts",
      `import("../index.js").A`,
      {
        "tsconfig.json": withOptions({ customConditions: ["aot"], outDir: "out", rootDir: "src" }),
        "package.json": shapes({
          exports: { "./core": { types: "./out/core/deep/a.d.ts", aot: "./a.ts", default: "./dist/core/index.js" } },
          imports,
        }),
        "src/index.d.ts": passesOn,
      },
    ],
    [
      "has the type by exports that fall back to the source",
      "utils/b.d.ts",
      `import("../index.js").A`,
      { "src/index.ts": passesOn, "package.json": shapes({ exports: fallsBack, imports }) },
    ],
    [
      "has the type of a global",
      "utils/b.d.ts",
      "string",
      {
        "src/env.ts": `declare const c: import("./d.js").A;\n`,
        "src/d.ts": `export * from "./e.js";\n`,
        "src/e.ts": passesOn,
        "src/utils/b.ts": `export const b = () => c.b;\n`,
      },
    ],
    [
      "is augmented",
      "utils/b.d.ts",
      "1 | undefined",
      {
        "src/plugin.d.ts": `export {};\ndeclare module "./d.js" {\n  interface A { c?: 1 }\n}\n`,
        "src/d.ts": passesOn,
        "src/utils/b.ts": `import { a } from "./c.js";\nexport const b = () => a().c;\n`,
      },
    ],
    [
      "is augmented by code, with a name of its own",
      "utils/b.d.ts",
      "1",
      {
        "src/plugin.ts": `export {};\ndeclare module "./d.js" {\n  interface A { c: 1 }\n  interface C { c: 1 }\n}\n`,
        "src/d.ts": passesOn,
        "src/env.d.ts": `declare const c: import("./d.js").C;\n`,
        "src/utils/b.ts": `export const b = () => c.c;\n`,
      },
    ],
    [
      "is augmented by code, with a name from elsewhere",
      "utils/b.d.ts",
      "1",
      {
        "src/plugin.ts": `export {};\ndeclare module "./d.js" {\n  interface C { c: 1 }\n}\n`,
        "src/d.ts": `${passesOn}export * from "a";\n`,
        "src/env.d.ts": ambient(`interface C {}\n`),
        "src/utils/b.ts": `import type { C } from "a";\nexport const b = () => (null! as C).c;\n`,
      },
    ],
    [
      "adds to an ambient module of that name",
      "utils/b.d.ts",
      "string",
      {
        "src/env.d.ts": `declare module "shapes/core" {\n  interface C {}\n}\ndeclare const c: import("shapes/core").C;\n`,
        "src/plugin.ts": `import type { A } from "#core";\ndeclare module "shapes/core" {\n  interface C { a: A }\n}\n`,
        "src/utils/b.ts": `export const b = () => c.a.b;\n`,
      },
    ],
    [
      "is the script of a page",
      "client.d.ts",
      "string",
      {
        "src/env.d.ts": `declare module "*.html" {}\n`,
        "src/utils/b.ts": `export type * from "../server.js";\n`,
        "src/server.ts": `import "./page.html";\n`,
        "src/page.html": `<script type="module" src="./client.ts"></script>`,
        "src/client.ts": `import { a } from "shapes/core";\nexport const b = () => a().b;\n`,
      },
    ],
  ])("a file that is not bundled takes part if it %s", async (_, name, type, files) => {
    using dir = tempDir("library-not-bundled", { ...core, ...files });
    const types = await typesOfTwoBuilds(String(dir), ["--dts"]);
    expect(types[name]).toEndWith(`export declare const b: () => ${type};\n`);
  });

  const asRequire = `{ with: { "resolution-mode": "require" } }`;
  test.each([
    [`import("shapes/core").A`, `import("./a.js").A`],
    [`import("shapes/core").B`, `import("./core/index.js").B`],
    [`import("shapes/core").G`, `import("./core/index.js").G`],
    [`import("shapes/core").v`, `import("./core/index.js").v`],
    [`typeof import("shapes/core").v`, `typeof import("./a.js").v`],
    [`typeof import("shapes/core").w`, `typeof import("./core/index.js").w`],
    [`typeof import("shapes/core").I`, `typeof import("./core/index.js").I`],
    [`typeof import("shapes/core").all`, `typeof import("./core/index.js").all`],
    [`import("shapes/core").all.A`, `import("./core/index.js").all.A`],
    [`import("shapes/core").K.T`, `import("./core/index.js").K.T`],
    [`typeof import("shapes/core").K.T`, `typeof import("./a.js").K.T`],
    [`import("./c/d").C`, `import("./c/d.js").C`],
    [`import("./c/e.cjs")`, `import("./c/e.cjs")`],
    [`import("dep/x", ${asRequire}).B`, `import("dep/x", ${asRequire}).B`],
    // As in tsc, which is no reason to fail.
    [`import("../node_modules/dep/hidden.cjs").B`, `import("dep").B`],
  ])("%s in another file is published as %s", async (written, published) => {
    using dir = tempDir("library-renamed-export", {
      "node_modules/dep/package.json": JSON.stringify({ name: "dep", exports: { ".": "./a.cjs", "./x": "./x.cjs" } }),
      "node_modules/dep/a.d.cts": declaresA,
      "node_modules/dep/x.d.cts": `export type { A as B } from "./a.cjs";\n`,
      "node_modules/dep/hidden.d.cts": `export type { A as B } from "./a.cjs";\n`,
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: { "./*": "./dist/*/index.js" }, dependencies: { dep: "1" } }),
      "src/core/index.ts": `import type {} from "shapes/core";
export type { A, A as B, A as G, I } from "../a";\nexport { K, v, v as w } from "../a";\nexport type v = 1 | 2;
export namespace I {\n  export const c = 1;\n}\nexport namespace K {\n  export type T = 1;\n}
export * as all from "../a";\nexport * from "../b";\n`,
      "src/a.ts": `${declaresA}export interface G {}\nexport interface I {}\nexport const v = { a: 1 };
export class K {\n  static T = 1;\n}\n`,
      "src/b.ts": `export const b = c.d;\n`,
      "src/c/d.ts": `export type { A as C } from "shapes/core";\n`,
      "src/c/e.d.cts": assignsA,
      "src/env.d.ts": `declare const c: { d(): ${written} };\n`,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", "--root=src", "src/core/index.ts");
    expect(built.stderr.match(/^(warn: "|error: ).*/gm)).toBeNull();
    const name = filesIn(join(String(dir), "dist")).find(it => it.startsWith("b.d."))!;
    expect(text(join(String(dir), "dist", name))).toBe(`export declare const b: () => ${published};\n`);
    expect(built.exitCode).toBe(0);
  });

  test.each<[string, Record<string, string>]>([
    ["src/index.ts", { "page/tsconfig.json": withOptions({ rootDir: "." }, ["."]), "src/index.ts": declaresA }],
    ["src/index.js", { "src/index.js": `${typedef}export {};`, "src/index.d.ts": globals }],
  ])("the script of a page reads --outdir if its options are not those of %s", async (entryPoint, files) => {
    using dir = tempDir("library-page-reads-outdir", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({ exports: "./dist/index.js" }),
      "src/env.d.ts": `declare module "*.html" {}\n`,
      "src/other.ts": `import "../page/index.html";\n`,
      "page/index.html": `<script type="module" src="./script.ts"></script>`,
      "page/script.ts": `import type { A } from "shapes";\nexport const b = (it: A): number => it.b;\n`,
      "dist/index.d.ts": `export interface A { b: number }\n`,
      ...files,
    });
    const args = ["--dts", "--outdir=dist", "--external=*.html", entryPoint, "src/other.ts"];
    const built = await bun(String(dir), "build", ...args);
    expect(built.stderr.match(/^error: .*/gm)).toBeNull();
    expect(built.exitCode).toBe(0);
  });

  test("the type of a global in another project reads --outdir as it is", async () => {
    using dir = tempDir("library-reads-as-it-is-later", {
      "package.json": shapes({ exports: "./dist/a.js" }),
      "lib/tsconfig.json": withOptions({ paths: { "@/*": ["./*"] } }, ["."]),
      "lib/a.ts": `export type { A } from "@/c";`,
      "lib/c.ts": `export interface A { b: string }`,
      "src/tsconfig.json": withOptions({}, [".", "../lib"]),
      "src/index.ts": `export const read = () => named;\n`,
      "src/globals.d.ts": `declare const named: typeof import("./b").b;\n`,
      "src/b.ts": usesA("shapes"),
      "dist/a.d.ts": `export interface A { b: number }\n`,
    });
    const args = ["--dts", "--outdir=dist", "--entry-naming=[name].[ext]", "lib/a.ts", "src/index.ts"];
    const built = await bun(String(dir), "build", ...args);
    expect(text(join(String(dir), "dist/src/b.d.ts"))).toEndWith(returns("number"));
    expect(built.exitCode).toBe(0);
  });

  test.each([
    [`export * from "shapes";`, ["src/index.ts"]],
    [`export * from "shapes";`, []],
    [`export * from "./middle";`, ["src/index.ts"]],
    [`export * from "shapes";\nexport * from "shapes/other";`, ["src/index.ts"]],
    [`export * from "shapes";\nexport type * from "shapes/ghost";`, ["src/index.ts"]],
  ])("the values of the external name of the package are not missing: %j %j", async (stars, entryPoints) => {
    using dir = tempDir("library-export-star-own-name", {
      "tsconfig.json": withOptions({}),
      "package.json": shapes({
        exports: { ".": "./dist/index.js", "./other": "./dist/other.js", "./ghost": "./src/ghost.ts" },
      }),
      "src/index.ts": `export const a = 1;\n`,
      "src/other.ts": `${stars}\nexport * from "./ghost";\n`,
      "src/middle.ts": `export * from "shapes";\n`,
      "src/ghost.ts": `export declare const ghost: number;\n`,
      "dist/index.d.ts": `export declare const a = 1;\n`,
    });
    const args = ["--dts", "--outdir=dist", "--external=shapes", "src/other.ts", ...entryPoints];
    const built = await bun(String(dir), "build", ...args);
    expect(built.stderr.match(/^warn: ".*/gm)).toEqual([
      `warn: "other.js" does not export "ghost", which its types declare`,
    ]);
    expect(text(join(String(dir), "dist/other.d.ts"))).toBe(
      `export * from "./other-2.js";\nexport type { ghost } from "./other-2.js";\n`,
    );
    expect(built.exitCode).toBe(0);
  });

  test.each(["./typo.js", "typo"])("an import of %j in a hand-written file in --outdir fails the build", async typo => {
    using dir = tempDir("library-typo-in-outdir", {
      "tsconfig.json": withOptions({}),
      "src/index.ts": `export type { A } from "../dist/extra.js";\n`,
      "dist/extra.d.ts": `export type { A } from "${typo}";\n`,
    });
    const refused = await bun(String(dir), "build", "--dts", "--outdir=dist", "src/index.ts");
    expect(refused.stderr.match(/^error: TS\d+/gm)).toEqual(["error: TS2307"]);
    expect(refused.exitCode).toBe(1);
  });

  test("the warning about types obeys logLevel", async () => {
    using dir = tempDir("library-no-types-log-level", {
      "tsconfig.json": tsconfig,
      "bunfig.toml": `logLevel = "error"\n`,
      "src/index.ts": `// @ts-ignore\nexport { a } from "./a.js";\n`,
      "src/a.js": `export const a = 1;`,
    });
    const built = await bun(String(dir), "build", "--dts", "--outdir=dist", "src/index.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  });

  test.each(["json", "jsonc", "json5", "yaml"])(
    "a named re-export has the type of its loader, but not of %s",
    async type => {
      using dir = tempDir("library-re-export-attributes", {
        "tsconfig.json": JSON.stringify({ compilerOptions: { allowJs: true, module: "preserve", types: [] } }),
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
        "env.d.ts": `declare module "*" with { type: "text" } {\n  var text: string;\n  export = text;\n}
declare module "*" with { type: "${type}" } {\n  var contents: any;\n  export = contents;\n}\n`,
        "a.json": `{ "a": 1 }`,
        "b.json": `{ "b": 1 }`,
        "c.glsl": "",
        "index.js": `export { a } from "./a.json" with { type: "${type}" };
export { default as b } from "./b.json" with { type: "text" };
export * as c from "./c.glsl" with { type: "text" };
`,
      });
      const built = await bun(String(dir), "build", "--library");
      expect(text(join(String(dir), "dist/index.d.ts"))).toBe(`export { a } from "./a.json.cjs";
export { default as b } from "./_.cjs";
export * as c from "./c.glsl" with { type: "text" };
`);
      expect(text(join(String(dir), "dist/_.d.cts"))).toBe(`declare var text: string;\nexport = text;\n`);
      expect(built.exitCode).toBe(0);
    },
  );

  test("a re-export stays as it is, with a warning, if its loader makes something else of the file", async () => {
    const rows = [
      ["{ default as a }", "./a.json", "text"],
      ["* as b", "./b.js", "text"],
      ["*", "./b", "file"],
      ["{ c }", "./c.txt", "toml"],
      ["{ default as d }", "./c.txt", "bytes"],
      ["{ default as e }", "dep/a.json", "text"],
      ["{ default as f }", "./c.txt", "file", "./_.txt.js"],
      ["{ g }", "./b", "js", "./b.js"],
      ["{ h }", "./a.json", "jsonc", "./a.json.cjs"],
    ];
    using dir = tempDir("library-re-export-without-pattern", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { allowJs: true, module: "preserve", types: [] } }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", dependencies: { dep: "1" } }),
      "env.d.ts": `declare module "*.txt" {\n  const text: string;\n  export default text;\n}\n`,
      "node_modules/dep/a.json": `{}`,
      "a.json": `{ "h": 1 }`,
      "b.js": `export const g = 1;`,
      "c.txt": `c = 1`,
      "index.js": rows
        .map(([what, from, type]) => `/** @ts-ignore */\nexport ${what} from "${from}" with { type: "${type}" };\n`)
        .join(""),
    });
    const built = await bun(String(dir), "build", "--library");
    expect(text(join(String(dir), "dist/index.d.ts")).match(/^export .*/gm)).toEqual(
      rows.map(
        ([what, from, type, to]) => `export ${what} from "${to ?? from}"${to ? "" : ` with { type: "${type}" }`};`,
      ),
    );
    expect(built.stderr.match(/^(warn|note): .*/gm)).toEqual(
      ["./a.json", "./b.js", "./b", "./c.txt", "dep/a.json"].flatMap(it => [
        `warn: "${it}" has no types for this import attribute, so your users get "any" or the wrong types for it`,
        `note: ${constant}`,
      ]),
    );
    expect(built.exitCode).toBe(0);
  });

  test("no type is inferred from the contents of a file that is re-exported as text", async () => {
    using dir = tempDir("library-inferred-through-re-export", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { module: "preserve", types: [] } }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "a.json": `{ "a": 1 }`,
      "middle.ts": `export { default as text } from "./a.json" with { type: "text" };
export * as all from "./a.json" with { type: "text" };
export { default as json } from "./a.json" with { type: "json" };`,
      "index.ts": `import { text, all, json } from "./middle";\nexport const a = text, b = all.default, c = json.a;`,
    });
    const built = await bun(String(dir), "build", "--library");
    expect(text(join(String(dir), "dist/index.d.ts"))).toBe(`export declare const a: any, b: any, c: number;\n`);
    expect(built.exitCode).toBe(0);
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

  test("the link of a workspace leads to the files of the package itself", async () => {
    const imports = (...names: string[]) => names.map(it => `export type * from "${it}";\n`).join("");
    using dir = tempDir("library-linked-to-itself", {
      "node_modules": {},
      "shapes/tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), include: ["src/index.ts"] }),
      "shapes/package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "shapes/src/index.ts": imports("shapes/plugin", "shapes/dist/plugin", "shapes/src/area", "shapes/unit"),
      "shapes/src/plugin.ts": `export type Plugin = 1;\n`,
      "shapes/src/area.ts": `export type Area = 1;\n`,
      "shapes/plugin.d.ts": `export type Stub = 1;\n`,
      "shapes/dist/plugin.d.ts": `export type Earlier = 1;\n`,
      "shapes/unit.d.ts": `export type Unit = 1;\n`,
    });
    const shapes = join(String(dir), "shapes");
    symlinkSync(shapes, join(String(dir), "node_modules/shapes"), "junction");
    const built = await bun(shapes, "build", "--library", "src/index.ts", "src/plugin.ts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(text(join(shapes, "dist/index.d.ts"))).toBe(
      imports("shapes/plugin", "./plugin.js", "./area.js", "./_.._/unit.js"),
    );
    expect(filesIn(join(shapes, "dist")).filter(it => it.endsWith(".d.ts"))).toEqual([
      "_.._/unit.d.ts",
      "area.d.ts",
      "index.d.ts",
      "plugin.d.ts",
    ]);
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
      "dep/inner",
      "optional",
      "peer",
    ]);
    expect(javascript).toContain(`"from dev"`);
  });

  test.each([[[]], [["--env=disable"]]])("%j leaves NODE_ENV and JSX for whoever uses the package", async flags => {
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
    const built = await bun(String(dir), "build", "--library", ...flags);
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
    const written = JSON.parse(readFileSync(join(String(dir), "dist/package.json"), "utf8"), (_, value) => {
      const stem = /^\.\/(\w)\.js$/.exec(value?.default)?.[1];
      return stem && Bun.deepEquals(value, untypedConditions(stem)) ? stem : value;
    });
    delete written.exports["./package.json"];
    const { main, typesVersions } = written;
    expect(JSON.stringify({ exports: written.exports, main, typesVersions })).toBe(JSON.stringify(expected));
  });

  test.each<[string, object, Record<string, string>]>([
    [`"." is what module names`, { module: "src/b.js", main: "src/a.js" }, { ".": "b", "./a": "a" }],
    [`"." is what main names`, { module: "esm/built.js", main: "src/b.js" }, { ".": "b", "./a": "a" }],
    [`"." is what main names without an extension`, { main: "src/b" }, { ".": "b", "./a": "a" }],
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

  test.each<[string, object, string, "copied" | "ignored", otherFile?: string]>([
    ["index.js", { types: "types/index.d.ts" }, "types/index.d.ts", "copied"],
    ["a.js", { main: "a.js" }, "index.d.ts", "copied"],
    ["lib/a.js", { main: "lib/a", types: "a.d.ts" }, "a.d.ts", "copied"],
    ["lib/index.js", { main: "./lib/", types: "a.d.ts" }, "a.d.ts", "copied"],
    ["a.js", { main: "a.js", types: "types" }, "types/index.d.ts", "copied"],
    ["a.js", { main: "a.js", types: "types/a" }, "types/a.d.ts", "copied"],
    ["a.js", { main: "a.js", types: "types/a.js" }, "types/a.d.ts", "copied"],
    ["source/a.js", { main: "dist/a.js", types: "index.d.ts" }, "index.d.ts", "copied"],
    ["source/a.js", { exports: { "./b": { types: "./b.d.ts", default: "./dist/a.mjs" } } }, "b.d.ts", "copied"],
    ["src/index.js", { types: "index.d.ts" }, "index.d.ts", "copied"],
    ["src/index.js", { main: "lib/built.js", types: "index.d.ts" }, "index.d.ts", "copied"],
    ["lib/index.js", { main: "build/shapes.js", types: "index.d.ts" }, "index.d.ts", "copied"],
    ["lib/index.js", { main: "index.js", types: "index.d.ts" }, "index.d.ts", "copied", "index.js"],
    ["src/shapes.js", { main: "shapes.js", types: "index.d.ts" }, "index.d.ts", "copied"],
    ["src/a.js", { exports: { "./a.js": { types: "./b.d.ts", default: "./es/b.js" } } }, "b.d.ts", "copied"],
    [
      "src/a.js",
      { exports: { "./a": { import: { types: "./a.d.mts", default: "./es/b.mjs" } } } },
      "a.d.mts",
      "copied",
    ],
    ["src/index.js", { main: "lib/cjs/index.js", types: "./lib/types/index.d.ts" }, "lib/types/index.d.ts", "ignored"],
    ["src/index.js", { main: "lib", types: "lib/index.d.ts" }, "lib/index.d.ts", "ignored"],
    ["src/index.js", { main: "src/other.js", types: "index.d.ts" }, "index.d.ts", "ignored"],
    ["src/index.js", { main: "other.js", types: "index.d.ts" }, "index.d.ts", "ignored"],
    ["src/cli.js", { main: "dist/index.js", types: "index.d.ts", bin: "dist/cli.js" }, "index.d.ts", "ignored"],
    ["cli/index.js", { main: "lib/a.js", types: "index.d.ts", bin: { a: "cli/index.js" } }, "index.d.ts", "ignored"],
    ["a.js", { main: "lib/b.js", types: "b.d.ts" }, "b.d.ts", "ignored", "index.js"],
    ["src/a.js", { main: "lib/b.js", types: "b.d.ts" }, "b.d.ts", "ignored", "src/index.js"],
    ["src/a/index.js", { main: "lib/b.js", types: "b.d.ts" }, "b.d.ts", "ignored", "src/index.js"],
    ["src/a.js", { types: "b.d.ts", exports: { ".": "./es/b.js", "./a": "./es/a.js" } }, "b.d.ts", "ignored"],
    ["src/a.js", { types: "b.d.ts", exports: { ".": "./es/b.js", "./c": "./src/a.js" } }, "b.d.ts", "ignored"],
    ["src/a.js", { types: "b.d.ts", exports: { ".": "./es/b.js", "./c": "./dist/a.js" } }, "b.d.ts", "ignored"],
    ["src/index.js", { main: "dist/index.js" }, "index.d.ts", "ignored"],
    ["a.js", { exports: "./a.js" }, "index.d.ts", "ignored"],
  ])("for %s with %j, %s is %s", async (entryPoint, fields, types, result, otherFile = "other.js") => {
    using dir = tempDir("library-named-types", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", ...fields }),
      "other.js": `export {};\n`,
      [otherFile]: `export {};\n`,
      [entryPoint]: `import "./${"../".repeat(entryPoint.split("/").length - 1)}other.js";\nexport const a = 1;\n`,
      [types]: `export declare const a: number;\n`,
    });
    const built = await bun(String(dir), "build", "--library", entryPoint);
    expect(built.stderr.split("\n").filter(line => !line.endsWith("no entry point builds it"))).toEqual([""]);
    expect(text(join(String(dir), "dist", `${basename(entryPoint, ".js")}.d.ts`))).toEndWith(
      `export declare const a${result === "copied" ? ": number" : " = 1"};\n`,
    );
    expect(built.exitCode).toBe(0);
  });

  test.each([
    [
      "esm",
      `module.exports = { a: 1, b: 2 };\n`,
      `warn: "index.js" does not export "a" and 1 more, which its types declare`,
      `note: The entry point is CommonJS, so the bundle only has a default export. Use the "cjs" output format to keep the names`,
    ],
    [
      "cjs",
      `const a = 1;\nexport { a as "module.exports" };\n`,
      `warn: "index.js" does not export "module.exports", which its types declare`,
    ],
    [
      "cjs",
      `export const here = import.meta.resolve;\n`,
      `warn: The "cjs" output format replaces "import.meta.resolve" with undefined`,
      `note: Use the "esm" output format to keep "import.meta"`,
    ],
    [
      "cjs",
      `export const here = import.meta.url;\n`,
      `warn: The "cjs" output format replaces "import.meta.url" with its value on this machine`,
      `note: Use the "esm" output format to keep "import.meta"`,
    ],
    [
      "cjs",
      `export const count = (import.meta.count ||= 5);\n`,
      `warn: The "cjs" output format replaces "import.meta.count" with undefined`,
      `note: Use the "esm" output format to keep "import.meta"`,
    ],
    [
      "cjs",
      `export const here = (null ?? import.meta).url;\n`,
      `warn: The "cjs" output format replaces "import.meta.url" with its value on this machine`,
      `note: Use the "esm" output format to keep "import.meta"`,
    ],
    ...[`{ url } = import.meta`, `url = import.meta?.url`, `get = name => import.meta[name]`].map(it => [
      "cjs",
      `export const ${it};\n`,
      `warn: The "cjs" output format replaces "import.meta" with an empty object`,
      `note: Use the "esm" output format to keep "import.meta"`,
    ]),
    ["cjs", `export const none = Object.keys(import.meta.glob("./*.json")).length;\n`],
  ])("--format=%s: a warning for what the format doesn't have", async (format, source, ...warning) => {
    using dir = tempDir("library-format-warning", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "index.js": source,
    });
    const built = await bun(String(dir), "build", "--library", `--format=${format}`);
    expect(built.stderr.split("\n").filter(line => /^(warn|note):/.test(line))).toEqual(warning);
    expect(readFileSync(join(String(dir), "dist/index.js"), "utf8")).not.toContain("import.meta");
    expect(built.exitCode).toBe(0);
  });

  const [ofObject, ofCount] = [`"import.meta" with an empty object`, `"import.meta.count" with undefined`];
  test.each([
    [`export const a = (import.meta.url = 1);`, [], [ofObject]],
    [`export const a = (import.meta.hot = 1);`, [], [ofObject]],
    [`META.count = 1; export const a = META.count;`, ["--define=META=import.meta"], [ofCount, ofCount]],
    [
      `export const a = Object.assign(META, { a: 1 }) && { ...META }.a;`,
      ["--define=META=import.meta"],
      [ofObject, ofObject],
    ],
    [`export const { a } = import.meta;`, [`--define=import.meta={"a":1}`, "--target=bun"], []],
  ])("--format=cjs: import.meta that is assigned to or defined: %s", async (source, flags, warnings) => {
    using dir = tempDir("library-import-meta-declared", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "index.js": source,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs", ...flags);
    expect(built.stderr.split("\n").filter(line => line.startsWith("warn:"))).toEqual(
      warnings.map(it => `warn: The "cjs" output format replaces ${it}`),
    );
    expect(built.exitCode).toBe(0);
    const ran = await bun(String(dir), "-e", `console.log(require("./dist/index.js").a)`);
    expect({ stdout: ran.stdout.trim(), stderr: ran.stderr }).toEqual({ stdout: "1", stderr: "" });
    expect(ran.exitCode).toBe(0);
  });

  test("--format=cjs: code with import.meta is left out if nothing uses it", async () => {
    using dir = tempDir("library-unused-code", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "index.js": `export { a } from "./other.js";\n`,
      "other.js": `const keep = it => it;\nexport const a = 1;\nexport const b = /* @__PURE__ */ keep(import.meta);\n`,
    });
    const built = await bun(String(dir), "build", "--library", "--format=cjs");
    expect(text(join(String(dir), "dist/index.js"))).not.toMatch(/keep|import_meta/);
    expect(built.exitCode).toBe(0);
  });

  test("an entry point that is data has the type of its value", async () => {
    using dir = tempDir("library-data", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "dates.toml": `first-day = 1979-05-27\nlimit = inf\n`,
      "rows.yaml": `- a: 1\n- a: 2\n- b: ~\n`,
      "settings.conf": `{ "a": [null, "b"] }`,
      "modules/package.json": `{ "type": "module" }`,
      "modules/empty.yaml": "",
    });
    const entryPoints = ["dates.toml", "rows.yaml", "settings.conf", "modules/empty.yaml"];
    const built = await bun(String(dir), "build", "--library", "--loader=.conf:json", ...entryPoints);
    expect(built.stderr).toBe("");
    const dist = join(String(dir), "dist");
    const types = filesIn(dist).filter(path => /\.d\.c?ts$/.test(path));
    expect(types.map(path => `// ${path}\n${text(join(dist, path))}`).join("")).toMatchInlineSnapshot(`
      "// dates.d.ts
      import value = require("./dates.toml.cjs");
      export default value;
      export { limit } from "./dates.toml.cjs";
      // dates.toml.d.cts
      declare const value: {
          "first-day": {};
          limit: number;
      };
      export = value;
      // modules/empty.d.ts
      declare const value: any;
      export { value as default };
      // rows.d.ts
      import value = require("./rows.yaml.cjs");
      export default value;
      // rows.yaml.d.cts
      declare const value: ({
          a: number;
          b?: undefined;
      } | {
          a?: undefined;
          b: null;
      })[];
      export = value;
      // settings.conf.d.cts
      declare const value: {
          a: (string | null)[];
      };
      export = value;
      // settings.d.ts
      import value = require("./settings.conf.cjs");
      export default value;
      export { a } from "./settings.conf.cjs";
      "
    `);
    expect(built.exitCode).toBe(0);
  });

  test.each([{ resolveJsonModule: false }, { noResolve: true }])(
    "an entry point that is data leaves %j as it is",
    async options => {
      using dir = tempDir("library-data-options", {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
        "tsconfig.json": JSON.stringify({ compilerOptions: { module: "preserve", types: [], ...options } }),
        "env.d.ts": `declare module "*.json" {\n  const text: string;\n  export default text;\n}\n`,
        "index.ts": `import data from "./data.json";\nexport const text: string = data;\n`,
        "data.json": `{ "a": 1 }`,
      });
      const built = await bun(String(dir), "build", "--library", "--format=cjs", "index.ts", "data.json");
      expect(built.stderr).not.toContain("error");
      expect(text(join(String(dir), "dist/data.d.ts"))).toBe(
        `declare const value: {\n    a: number;\n};\nexport = value;\n`,
      );
      expect(built.exitCode).toBe(0);
    },
  );

  test.each(["data.json", "data.yaml"])("main keeps its types if %s is an entry point too", async data => {
    using dir = tempDir("library-data-and-main", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", main: "lib/main.js", types: "main.d.ts" }),
      "main.d.ts": `export declare const a: number;\n`,
      "src/entry.js": `export const a = 1;\n`,
      [`src/${data}`]: `{ "a": 1 }`,
    });
    const built = await bun(String(dir), "build", "--library", "src/entry.js", `src/${data}`);
    expect(text(join(String(dir), "dist/entry.d.ts"))).toBe(`export declare const a: number;\n`);
    expect(built.exitCode).toBe(0);
  });

  const outdirIsProject = (dir: string) =>
    `error: --library writes a package.json into --outdir, so --outdir can't be the project folder (${dir}). Use a folder inside it, such as --outdir=dist\n`;

  test.each([
    ["a#b.ts", "a#b.ts"],
    ["c%d/index.ts", "c%d/index.ts"],
    ["e%f/g.ts", "./e%f/g", "--entry-naming=[name].js"],
  ])("the entry point src/%s is refused", async (source, output, ...flags) => {
    using dir = tempDir("library-url-syntax", { ...sources, [`src/${source}`]: `export const a = 1;\n` });
    const args = ["build", "--library", ...flags, "src/index.ts", `src/${source}`];
    const { stderr, exitCode } = await bun(String(dir), ...args);
    if (!flags.length) expect(existsSync(join(String(dir), "dist"))).toBe(false);
    expect({ stderr, exitCode }).toEqual({
      stderr: `error: could not add "${output}" to "exports" in package.json: #, ?, % and * have a special meaning there\nnote: Rename the entry point or its folder\n`,
      exitCode: 1,
    });
  });

  test("an entry point that a glob matches is refused before anything is written", async () => {
    using dir = tempDir("library-glob", { ...sources, "src/a#b.ts": `export const a = 1;\n` });
    const { stderr, exitCode } = await bun(String(dir), "build", "--library", "./src/*.ts");
    expect(stderr).toStartWith(`error: could not add "a#b.ts" to "exports" in package.json`);
    expect(existsSync(join(String(dir), "dist"))).toBe(false);
    expect(exitCode).toBe(1);
  });

  test("JSX that is preserved can be written to a .jsx file", async () => {
    using dir = tempDir("library-jsx", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "index.jsx": `export const Shape = () => <svg />;\n`,
    });
    const flags = ["--jsx-runtime=preserve", "--entry-naming=[name].jsx"];
    const built = await bun(String(dir), "build", "--library", "index.jsx", ...flags);
    expect(built.stderr).toBe("");
    const dist = join(String(dir), "dist");
    expect(filesIn(dist)).toEqual(["index.d.ts", "index.jsx", "package.json"]);
    expect(json(join(dist, "package.json")).exports["."]).toEqual({ types: "./index.d.ts", default: "./index.jsx" });
    expect(built.exitCode).toBe(0);
  });

  test("the types keep an --external package that is named like a module of Node.js", async () => {
    using dir = tempDir("library-external-builtin-name", {
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, paths: { events: ["./vendor/events.ts"] } },
      }),
      "vendor/events.ts": `export class Emitter {}\n`,
      "index.ts": `import type { Emitter } from "events";\nexport function on(emitter: Emitter): void {}\n`,
    });
    const built = await bun(String(dir), "build", "--library", "index.ts", "--external=events");
    expect(text(join(String(dir), "dist/index.d.ts"))).toContain(`from "events"`);
    expect(built.exitCode).toBe(0);
  });

  const cannotBeImported = (flag: string, naming: string, module = "an ES", extension = ".mjs") =>
    `error: Invalid ${flag}: "${naming}". Node.js can't import ${module} module with this extension\nnote: End it with .[ext], .js or ${extension}\n`;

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
    [["--no-bundle"], () => "error: --library cannot be used with --no-bundle\n"],
    [["--development"], () => "error: --library cannot be used with --development\n"],
    [["--react-fast-refresh"], () => "error: --library cannot be used with --react-fast-refresh\n"],
    [["--env=PUBLIC_*"], () => "error: --library cannot be used with --env\n"],
    [["--entry-naming=[name].cjs"], () => cannotBeImported("--entry-naming", "[name].cjs")],
    [
      ["--entry-naming=[name].mjs", "--format=cjs"],
      () => cannotBeImported("--entry-naming", "[name].mjs", "a CommonJS", ".cjs"),
    ],
    [["--entry-naming=[name].jsx"], () => cannotBeImported("--entry-naming", "[name].jsx")],
    [["--splitting", "--chunk-naming=[hash].cjs"], () => cannotBeImported("--chunk-naming", "[hash].cjs")],
    [["--filter=a"], () => buildsOnePackage("--filter")],
    [["--filter", "a"], () => buildsOnePackage("--filter")],
    [["--workspaces"], () => buildsOnePackage("--workspaces")],
    [["--format=iife"], () => "error: --library only supports --format=esm and --format=cjs\n"],
    [
      ["--target=bun-linux-x64"],
      () => "error: --library only supports --target=bun, --target=node and --target=browser\n",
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
      "src/index.js": `export const linked = 1; // the source\n`,
      "dist/kept.txt": "",
    };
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

    test(".. after a link in --outdir does not lead to the sources", async () => {
      using dir = tempDir("library-link-parent", { ...files, "other/kept.txt": "" });
      link(String(dir), { "dist/link": "other" });
      const built = await bun(String(dir), "build", "--library", "src/index.js", "--outdir=dist/link/../src");
      expect(built.stderr).toBe("");
      expect(built.exitCode).toBe(0);
      expect(filesIn(join(String(dir), "src"))).toEqual(["index.js"]);
      expect(text(join(String(dir), "src/index.js"))).toBe(files["src/index.js"]);
      expect(filesIn(join(String(dir), "dist/src"))).toEqual(["index.d.ts", "index.js", "package.json"]);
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

    describe.each(["bun", "build"])("where the value of a flag is %s", value => {
      const files = {
        "package.json": JSON.stringify({ name: "root", workspaces: [value], scripts: { build: "echo of the root" } }),
        "entry.ts": `console.log("of the root");\n`,
        [`${value}/package.json`]: JSON.stringify({ name: value, scripts: { build: "echo of the package" } }),
        [`${value}/entry.ts`]: `console.log("of the package", process.argv.at(-1));\n`,
      };

      test.each([
        [["--conditions", value, "build", "entry.ts"]],
        [["--conditions", value, "bun", "entry.ts"]],
        [["--conditions", value, "--target", "node", "build", "entry.ts"]],
        [["--conditions", value, "-e", "react", "build", "entry.ts"]],
      ])("%j bundles the file", async args => {
        using dir = tempDir("library-value-bundles", files);
        expect(await bun(String(dir), ...args)).toEqual({
          stdout: `// entry.ts\nconsole.log("of the root");\n`,
          stderr: "",
          exitCode: 0,
        });
      });

      test.each([
        [["--cwd", value, "entry.ts", "--library"], "of the package --library\n"],
        [["--cwd", value, "run", "build", "--library"], "of the package --library\n"],
        [["--title", value, "run", "build", "--library"], "of the root --library\n"],
        [["--filter", value, "build", "--library"], `${value} build: of the package --library\n`],
      ])("%j passes the flag on", async (args, printed) => {
        using dir = tempDir("library-value-runs", files);
        const ran = await bun(String(dir), ...args);
        expect(ran.stdout).toStartWith(printed);
        expect(ran.exitCode).toBe(0);
        expect(filesIn(String(dir))).toEqual(Object.keys(files).sort());
      });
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
    expect(typedFile(dir)).toContain("const written: unique symbol = /* @__PURE__ */ Symbol();");
    expect(typedFile(dir)).toContain('const inferred = /* @__PURE__ */ Symbol("inferred");');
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

  test("--minify-restructure keeps the .aot.ts file of a function with a cast", async () => {
    const source = `export const isText = ((x: unknown): boolean => typeof x === "string") as (x: unknown) => x is string;
export function size(x: unknown): number { return isText(x) ? x.length : 0; }`;
    using dir = tempDir("library-typed-file-minified", library({ "src/index.ts": source }));
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--minify-restructure");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(filesIn(join(String(dir), "dist"))).toContain("index.aot.ts");
  });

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
