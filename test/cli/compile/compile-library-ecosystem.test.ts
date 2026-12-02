import type { Problem } from "@arethetypeswrong/core";
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import * as esbuild from "esbuild";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { bunEnv, bunExe, tempDir } from "harness";
import { dirname, join, posix } from "path";
import { slot, unsupported } from "../../aot/harness/commands";
import { withoutDebugInformation } from "../../aot/harness/without-debug-information";

setDefaultTimeout(120_000);

async function run(cwd: string, cmd: string[], env: Record<string, string | undefined> = {}) {
  await using proc = Bun.spawn({
    cmd,
    cwd,
    env: { ...bunEnv, NO_COLOR: "1", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const bun = (cwd: string, ...args: string[]) => run(cwd, [bunExe(), ...args]);
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const slashes = (path: string) => path.replaceAll("\\", "/");
const filesIn = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => slashes(join(entry.parentPath, entry.name).slice(folder.length + 1)))
    .sort();

const node = Bun.which("node");
const nodeSays = (expression: string) =>
  node
    ? Bun.spawnSync({ cmd: [node, "-p", expression], env: bunEnv })
        .stdout.toString()
        .trim()
    : "";
const nodeRequiresModules = nodeSays("process.features.require_module") === "true";

const compilerOptions = {
  strict: true,
  module: "esnext",
  moduleResolution: "bundler",
  target: "esnext",
  types: [],
  // tsc checks every declaration file that it reads, and those of "dom" take it three times as long as everything else.
  lib: ["esnext"],
  skipLibCheck: false,
  noEmit: true,
};

const library = {
  "library/tsconfig.json": JSON.stringify({ compilerOptions }),
  "library/package.json": JSON.stringify({
    name: "@acme/shapes",
    version: "1.2.3",
    license: "MIT",
    scripts: { build: "bun build --library" },
  }),
  "library/README.md": "# Shapes\n",
  "library/src/index.ts": `import { area } from "./area";
import { origin } from "./point";
export interface Shape {
  kind: "circle" | "square";
  size: number;
}
export function total(shapes: Shape[]): number {
  let sum = 0;
  for (const shape of shapes) sum += area(shape);
  return sum;
}
export const start = origin;
export { area };
export * from "./tools";
`,
  "library/src/area.ts": `import type { Shape } from "./index";
export function area(shape: Shape): number {
  return shape.kind === "circle" ? 3 * shape.size ** 2 : shape.size ** 2;
}
`,
  "library/src/point.ts": `export interface Point {
  x: number;
  y: number;
}
export const origin: Point = { x: 0, y: 0 };
`,
  "library/src/tools/index.ts": `export type Size = import("../index").Shape["size"];
export const tool: string = "ruler";
`,
  "library/src/version.ts": `export const version: string = "1.2.3";\n`,
};

const program = (
  types: boolean,
) => `import { area, start, tool, total${types ? ", type Shape, type Size" : ""} } from "@acme/shapes";
import { version } from "@acme/shapes/version";
const size${types ? ": Size" : ""} = 2;
const shapes${types ? ": Shape[]" : ""} = [{ kind: "square", size }, { kind: "circle", size: 1 }];
console.log(total(shapes), area(shapes[0]${types ? "!" : ""}), tool, start.x, version);
`;
const printed = "7 4 ruler 0 1.2.3\n";

const consumer = {
  "app/package.json": JSON.stringify({ name: "app", private: true, type: "module" }),
  "app/console.d.ts": `declare const console: { log(...values: unknown[]): void };\n`,
  "app/app.ts": program(true),
  "app/app.mjs": program(false),
  "app/app.cjs": `const { area, start, tool, total } = require("@acme/shapes");
const { version } = require("@acme/shapes/version");
const shapes = [{ kind: "square", size: 2 }, { kind: "circle", size: 1 }];
console.log(total(shapes), area(shapes[0]), tool, start.x, version);
`,
  // An export whose type got lost is `any`, and `any` is assignable to `boolean`.
  "app/wrong.ts": `import { area, start, tool, total, type Size } from "@acme/shapes";
import { version } from "@acme/shapes/version";
declare const size: Size;
export const wrong: boolean[] = [
  total([]),
  area({ kind: "square", size: 1 }),
  tool,
  start,
  size,
  version,
];
`,
};

const project = { ...library, ...consumer };

async function pack(dir: string, folder: string) {
  const packed = await bun(folder, "pm", "pack", "--quiet", "--destination", dir);
  expect(packed.stderr).toBe("");
  expect(packed.exitCode).toBe(0);
  return packed.stdout.trim();
}

async function add(dir: string, tarball: string) {
  const added = await run(join(dir, "app"), [bunExe(), "add", "--backend=copyfile", tarball], {
    BUN_INSTALL_CACHE_DIR: join(dir, "cache"),
  });
  expect(added.stderr).not.toContain("error");
  expect(added.exitCode).toBe(0);
}

const conditions = (stem: string) => ({
  types: `./${stem}.d.ts`,
  aot: `./${stem}.aot.ts`,
  default: `./${stem}.js`,
});

const makers = {
  "bun build --library": {
    folder: "",
    async make(library: string) {
      const built = await bun(library, "build", "--library", "src/index.ts", "src/version.ts");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return join(library, "dist");
    },
  },
  "bun build --dts, with a package.json written by hand": {
    folder: "dist/",
    async make(library: string) {
      writeFileSync(
        join(library, "package.json"),
        JSON.stringify({
          name: "@acme/shapes",
          version: "1.2.3",
          license: "MIT",
          type: "module",
          main: "./dist/index.js",
          types: "./dist/index.d.ts",
          exports: {
            ".": conditions("dist/index"),
            "./version": conditions("dist/version"),
            "./package.json": "./package.json",
          },
          compilerOptions: { strict: true, lib: ["esnext"] },
          files: ["dist"],
        }),
      );
      const built = await bun(library, "build", "src/index.ts", "src/version.ts", "--outdir", "dist", "--dts");
      expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
      return library;
    },
  },
};
type Maker = (typeof makers)[keyof typeof makers];

/** The project, laid out and installed once for all tests that ask. They write nothing that another of them reads. */
function once<T>(name: string, install: (dir: string) => Promise<T>): () => Promise<T> {
  const dir = tempDir(name, project);
  afterAll(() => dir[Symbol.dispose]());
  let installed: Promise<T> | undefined;
  return () => (installed ??= install(String(dir)));
}

async function install(dir: string, maker: Maker) {
  const made = await maker.make(join(dir, "library"));
  const tarball = await pack(dir, made);
  await add(dir, tarball);
  return { dir, made, tarball, app: join(dir, "app"), installed: join(dir, "app/node_modules/@acme/shapes") };
}

const JAVASCRIPT_CONDITIONS = ["import", "require", "node", "browser", "module", "default"];
const RELATIVE_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bmodule\s+)(["'])(\.{1,2}(?:\/[^"']*)?)\1/g;
const DECLARATIONS_OF: Record<string, string> = { ".js": ".d.ts", ".mjs": ".d.mts", ".cjs": ".d.cts" };
const isTypeScriptSource = (target: unknown) =>
  typeof target === "string" && ((target.endsWith(".ts") && !target.endsWith(".d.ts")) || target.endsWith(".tsx"));

function problemsOf(folder: string) {
  const problems: string[] = [];
  const manifest = json(join(folder, "package.json"));
  const named: string[] = [];
  for (const field of ["main", "module", "types"]) if (manifest[field]) named.push(manifest[field]);
  for (const path of Object.values<string>(typeof manifest.bin === "string" ? [manifest.bin] : (manifest.bin ?? {})))
    named.push(path);
  const visit = (value: unknown, where: string) => {
    if (typeof value === "string") {
      if (!value.startsWith("./")) problems.push(`${where}: ${value} does not start with ./`);
      return void named.push(value);
    }
    const keys = Object.keys(value as object);
    // publint accepts a condition before "types" if it names a TypeScript source file.
    const beforeTypes = keys.slice(0, Math.max(keys.indexOf("types"), 0));
    if (beforeTypes.some(key => !isTypeScriptSource((value as Record<string, unknown>)[key])))
      problems.push(`${where}: "types" is not the first condition`);
    if (keys.includes("default") && keys.at(-1) !== "default")
      problems.push(`${where}: "default" is not the last condition`);
    const typed = keys.indexOf("aot");
    for (const key of typed < 0 ? [] : keys.slice(0, typed))
      if (JAVASCRIPT_CONDITIONS.includes(key)) problems.push(`${where}: "aot" comes after "${key}"`);
    for (const key of keys) visit((value as Record<string, unknown>)[key], `${where} > ${key}`);
  };
  for (const [subpath, value] of Object.entries(manifest.exports ?? {})) visit(value, subpath);
  const listed: string[] = manifest.files ?? [];
  const isListed = (path: string) => listed.some(entry => path === entry || path.startsWith(entry + "/"));
  for (const path of new Set(named)) {
    if (!existsSync(join(folder, path))) problems.push(`${path} does not exist`);
    else if (manifest.files && path !== "./package.json" && !isListed(posix.normalize(path)))
      problems.push(`${path} is not in "files"`);
  }
  for (const path of listed)
    if (!existsSync(join(folder, path))) problems.push(`"files" lists ${path}, which does not exist`);
  for (const path of filesIn(folder)) {
    const text = readFileSync(join(folder, path), "utf8");
    if (path.endsWith(".js")) {
      const isModule = /^(import|export)\b/m.test(text);
      if (isModule !== (manifest.type === "module")) problems.push(`${path} is not what "type" says`);
    }
    if (!/\.d\.[cm]?ts$/.test(path)) continue;
    for (const [, , specifier] of text.matchAll(RELATIVE_SPECIFIER)) {
      const declarations = DECLARATIONS_OF[posix.extname(specifier)];
      if (!declarations) problems.push(`${path} imports ${specifier}, which has no file extension`);
      else if (
        !existsSync(join(folder, dirname(path), specifier.slice(0, -posix.extname(specifier).length) + declarations))
      )
        problems.push(`${path} imports ${specifier}, which has no declaration file`);
    }
  }
  return problems;
}

/** What makes `attw` exit with 1. A package of ES modules is read like `attw --profile esm-only` reads it. */
async function typeProblems(tarball: string) {
  // It runs the TypeScript compiler, which takes a debug build 20 times as long.
  const runtime = parseInt(nodeSays("process.versions.node")) >= 20 ? node! : bunExe();
  const checked = await run(import.meta.dir, [runtime, "are-the-types-wrong-fixture.mjs", tarball]);
  expect({ stderr: checked.stderr, exitCode: checked.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const { name, type, types, problems } = JSON.parse(checked.stdout);
  if (!types) return ["the package has no types"];
  const ignored = type === "module" ? ["node10", "node16-cjs"] : [];
  const file = (path: string) => path.slice(`/node_modules/${name}/`.length);
  return (problems as Problem[])
    .filter(problem => !("resolutionKind" in problem) || !ignored.includes(problem.resolutionKind))
    .map(problem => {
      if ("entrypoint" in problem) return `${problem.kind}: ${problem.entrypoint} under ${problem.resolutionKind}`;
      if (problem.kind === "InternalResolutionError")
        return `${problem.kind}: ${file(problem.fileName)} imports ${problem.moduleSpecifier} under ${problem.resolutionOption}`;
      if (problem.kind === "NamedExports")
        return `${problem.kind}: ${file(problem.implementationFileName)} does not name ${problem.missing.join(", ")}`;
      if ("fileName" in problem) return `${problem.kind}: ${file(problem.fileName)}`;
      return `${problem.kind}: ${file(problem.typesFileName)} and ${file(problem.implementationFileName)}`;
    })
    .sort();
}

const webpackScript = (webpack: string) => `require(${JSON.stringify(webpack)})(
  { mode: "development", devtool: false, context: __dirname, entry: "./app.mjs", output: { path: __dirname + "/out-webpack", filename: "app.cjs" } },
  (error, stats) => {
    if (error) throw error;
    const { errors, warnings, modules } = stats.toJson({ all: false, errors: true, warnings: true, modules: true });
    console.log(JSON.stringify({ errors, warnings, modules: modules.map(module => module.name).filter(Boolean) }));
  },
);
`;

const javascriptOfPackage = (inputs: Iterable<string>) =>
  [...inputs]
    .map(slashes)
    .filter(path => path.includes("node_modules/"))
    .map(path => path.slice(path.lastIndexOf("node_modules/")))
    .sort();

const executable = (folder: string, name: string) => join(folder, process.platform === "win32" ? name + ".exe" : name);

async function compileAheadOfTime(app: string, entry: string) {
  const [compiled, meta] = [`compiled-${entry}`, `meta-${entry}.json`];
  const flags = [
    "--compile",
    "--aot",
    "--explain",
    "--explain=json",
    ...withoutDebugInformation,
    entry,
    "--outfile",
    compiled,
    `--metafile=${meta}`,
  ];
  const built = await slot(() => bun(app, "build", ...flags));
  expect({ said: built.stderr.match(/^(?:warn|error): .*$/gm), exitCode: built.exitCode }).toEqual({
    said: null,
    exitCode: 0,
  });
  const { free, tested, byName } = JSON.parse(built.stdout.match(/^\{.*$/m)![0]).dependencyAccesses;
  return {
    read: javascriptOfPackage(Object.keys(json(join(app, meta)).inputs)),
    accessesOfPackages: `${free} of ${free + tested + byName}`,
    ran: await run(app, [executable(app, compiled)]),
  };
}

test("the rules find what is wrong with a package", () => {
  using dir = tempDir("library-rules-fire", {
    "package.json": JSON.stringify({
      name: "wrong",
      version: "1.0.0",
      type: "commonjs",
      main: "./gone.js",
      exports: {
        ".": { default: "./index.js", aot: "./index.aot.ts", types: "./index.d.ts" },
        "./other": "other.js",
      },
      files: ["index.js", "index.d.ts", "other.js", "old.js"],
    }),
    "index.js": "export {};\n",
    "index.aot.ts": "export {};\n",
    "index.d.ts": `export * from "./other";\nexport type Gone = import("./gone.js").Gone;\n`,
    "other.js": "",
  });
  expect(problemsOf(String(dir))).toEqual([
    `.: "types" is not the first condition`,
    `.: "default" is not the last condition`,
    `.: "aot" comes after "default"`,
    `./other: other.js does not start with ./`,
    `./gone.js does not exist`,
    `./index.aot.ts is not in "files"`,
    `"files" lists old.js, which does not exist`,
    `index.d.ts imports ./other, which has no file extension`,
    `index.d.ts imports ./gone.js, which has no declaration file`,
    `index.js is not what "type" says`,
  ]);
});

test("Are the Types Wrong finds what is wrong with a package", async () => {
  using dir = tempDir("library-attw-fires", {
    "package.json": JSON.stringify({
      name: "wrong",
      version: "1.0.0",
      type: "commonjs",
      main: "./index.js",
      types: "./index.d.ts",
      exports: { ".": { types: "./index.d.ts", default: "./index.js" }, "./package.json": "./package.json" },
    }),
    "index.js": `function install(exported) {\n  exported.greet = () => "hello";\n}\ninstall(module.exports);\n`,
    "index.d.ts": `import type { Options } from "./options";\nexport declare function greet(options: Options): string;\n`,
  });
  expect(await typeProblems(await pack(String(dir), String(dir)))).toEqual([
    `InternalResolutionError: index.d.ts imports ./options under bundler`,
    `InternalResolutionError: index.d.ts imports ./options under node10`,
    `InternalResolutionError: index.d.ts imports ./options under node16`,
    `NamedExports: index.js does not name greet`,
  ]);
});

// One export for each way in which a declaration file can get to another file, and the type that it has to arrive with.
const reachedThrough = [
  [`export { paths } from "@/through/paths";`, "typeof ways.paths", "number"],
  [`export type { Builtin } from "events/builtin";`, "ways.Builtin", "number"],
  [`export { hash } from "#through/hash";`, "typeof ways.hash", "number"],
  [`export { self } from "@acme/ways/self";`, "typeof ways.self", "number"],
  [`export { extension } from "./through/extension.ts";`, "typeof ways.extension", "number"],
  [`export { folder } from "./through/folder";`, "typeof ways.folder", "number"],
  [`export { dotted } from "./.generated/dotted";`, "typeof ways.dotted", "number"],
  [`export { quote } from '@/through/it\\'s/quote';`, "typeof ways.quote", "number"],
  [`export type { Suffix } from "./through/suffix";`, `ways.Suffix["a"]`, "number"],
  [`export type { RootDirs } from "./root-dirs";`, `ways.RootDirs["a"]`, "number"],
  [`export type { HandWritten } from "./through/hand-written";`, `ways.HandWritten["a"]`, "number"],
  [`export type { Outside } from "../types/outside";`, `ways.Outside["a"]`, "number"],
  [`export { beside } from "./through/beside.js";`, "typeof ways.beside", "number"],
  [`export { default as assigned } from "./through/assigned.js";`, "typeof ways.assigned", "() => number"],
  [`export { default as whole } from "./through/whole.js";`, "typeof ways.whole.a", "number"],
  [`export type Reference = Referenced;`, `ways.Reference["a"]`, "number"],
  [`export type Types = ReferencedAsTypes;`, `ways.Types["a"]`, "number"],
  [`export { default as data } from "./through/data.json";`, "typeof ways.data.a", "number"],
  [`export { version } from "../package.json";`, "typeof ways.version", "string"],
  [`export { default as arbitrary } from "./through/arbitrary.module.css";`, "typeof ways.arbitrary.a", "string"],
  [`export { default as assigns } from "./through/assigns.module.css";`, "typeof ways.assigns.a", "string"],
  [`export { default as text } from "./through/note.txt";`, "typeof ways.text", "`note${string}`"],
  [`export { default as another } from "./through/note.text";`, "typeof ways.another", "`note${string}`"],
  [`export { default as classes } from "./through/style.module.css";`, "typeof ways.classes.a", "string"],
  [`export { default as url } from "./through/icon.svg";`, "typeof ways.url", "string"],
  [`export type { Props } from "./through/icon.svg";`, "ways.Props", "{ a: number; b: string }"],
  [`export type { Icon } from "./through/icon.svg";`, "ways.Icon", "typeof ways.icon"],
  [`export const icon = made.icon;`, "typeof ways.icon.a", "number"],
  [`export type { render } from "./through/page.toml";`, "ReturnType<typeof ways.render>", "number"],
  [`export type { default as page } from "./through/page.toml";`, "ReturnType<typeof ways.page.render>", "number"],
  [`export type { Row } from "./through/rows.yaml";`, `ways.Row["a"]`, "number"],
  [`export type { default as Both } from "./through/globals.xml";`, "typeof ways.Both.a", "number"],
  [`export type { Globals } from "./through/globals.xml";`, "ways.Globals", "[number, string, 1, 2, number]"],
  [`export type { Routes } from "virtual:routes";`, `ways.Routes[0]["a"]`, "number"],
  [`export const augmented = made.augmented;`, "typeof ways.augmented.b", "string"],
  [`export const global = () => settings;`, `ReturnType<typeof ways.global>["a"]`, "number"],
  [`export const nested = () => nestedProject;`, `ReturnType<typeof ways.nested>["a"]`, "number"],
  [`export { dependency } from "#dependency";`, "typeof ways.dependency", "number"],
  [`export type { Matched } from "dependency/matched";`, "ways.Matched", `import("dependency/another").Matched`],
  [`export type { Mapped } from "mapped";`, "ways.Mapped", `import("mapped").Mapped`],
  [`export type { Listed } from "listed";`, "ways.Listed", `import("listed").Listed`],
];
const ways = {
  "library/tsconfig.json": JSON.stringify({
    compilerOptions: {
      ...compilerOptions,
      outDir: "out",
      paths: { "@/*": ["./src/*"], "events/*": ["./src/through/*"], mapped: ["./types/mapped.d.ts"] },
      rootDirs: ["src", "src/generated"],
      moduleSuffixes: [".native", ""],
      allowImportingTsExtensions: true,
      allowArbitraryExtensions: true,
      resolveJsonModule: true,
    },
    include: ["src"],
    files: ["node_modules/listed/index.d.ts"],
  }),
  "library/package.json": JSON.stringify({
    name: "@acme/ways",
    version: "1.2.3",
    exports: { ".": "./src/index.ts", "./self": "./src/self.ts" },
    imports: { "#through/*": "./src/through/*.ts", "#dependency": "dependency" },
    dependencies: { dependency: "1.0.0", mapped: "1.0.0" },
    devDependencies: { listed: "1.0.0" },
  }),
  "library/src/index.ts": [
    `/// <reference path="./through/referenced.d.ts" preserve="true" />`,
    `/// <reference types="./through/types.d.ts" preserve="true" />`,
    `import "./through/plain.css";`,
    `import "./through/augments";`,
    `import * as made from "./through/made";`,
    ...reachedThrough.map(([line]) => line),
  ].join("\n"),
  "library/src/self.ts": `export const self: number = 1;`,
  "library/src/through/paths.ts": `export const paths: number = 1;`,
  "library/src/through/builtin.ts": `export type Builtin = number;`,
  "library/src/through/hash.ts": `export const hash: number = 1;`,
  "library/src/through/extension.ts": `export const extension: number = 1;`,
  "library/src/through/folder/package.json": JSON.stringify({ main: "./main.ts" }),
  "library/src/through/folder/main.ts": `export const folder: number = 1;`,
  "library/src/.generated/dotted.ts": `export const dotted: number = 1;`,
  "library/src/through/it's/quote.ts": `export const quote: number = 1;`,
  "library/src/through/suffix.native.ts": `export interface Suffix { a: number }`,
  "library/src/generated/root-dirs.ts": `export interface RootDirs { a: number }`,
  "library/src/through/hand-written.d.ts": `export type { HandWritten } from "./hand-written-too";`,
  "library/src/through/hand-written-too.d.ts": `export interface HandWritten { a: number }`,
  "library/types/outside.d.ts": `export interface Outside { a: number }`,
  "library/src/through/beside.js": `export const beside = 1;`,
  "library/src/through/beside.d.ts": `export declare const beside: number;`,
  "library/src/through/assigned.js": `module.exports = () => 1;`,
  "library/src/through/assigned.d.ts": `declare const assigned: () => number;\nexport = assigned;`,
  "library/src/through/whole.js": `exports.a = 1;`,
  "library/src/through/whole.d.ts": `export declare const a: number;`,
  "library/src/through/referenced.d.ts": `interface Referenced { a: number }
declare module "virtual:routes" {
  import type { Suffix } from "@acme/ways";
  export type Routes = Suffix[];
}
`,
  "library/src/through/types.d.ts": `interface ReferencedAsTypes { a: number }`,
  "library/src/through/data.json": `{ "a": 1 }`,
  "library/src/through/arbitrary.module.css": `.a { color: red }`,
  "library/src/through/arbitrary.module.d.css.ts": `declare const classes: { a: string };\nexport default classes;`,
  "library/src/through/assigns.module.css": `.a { color: red }`,
  "library/src/through/assigns.module.d.css.ts": `declare const classes: { a: string };\nexport = classes;`,
  "library/src/through/note.txt": `note`,
  "library/src/through/note.text": `note`,
  "library/src/through/plain.css": `a { color: red }`,
  "library/src/through/style.module.css": `.a { color: red }`,
  "library/src/through/icon.svg": `<svg />`,
  "library/src/through/made.ts": `import type { Icon } from "./other.svg";
import type { Augmented } from "./augmented";
export const icon: Icon = null!;
export const augmented: Augmented = { a: 1, b: "" };
`,
  "library/src/through/augmented.ts": `export interface Augmented { a: number }`,
  "library/src/through/augments.ts": `import "./plain.css";
declare module "@/through/augmented" {
  interface Augmented { b: string }
}
`,
  // No import leads to these two files, or to the ones that they import.
  "library/src/globals.d.ts": `type Classes = { readonly [name: string]: string };
declare module "*.module.css" {
  const classes: Classes;
  export default classes;
}
declare module "*.css";
declare module "*.txt" {
  const text: import("./through/brand").Text;
  export default text;
}
declare module "*.text" {
  export { default } from "*.txt";
}
declare module "*.svg" {
  export interface Props { a: number }
  export class Icon { private b: number; a: number }
  const url: string;
  export default url;
}
declare module "*.toml" {
  interface Page { a: number }
  function render(page: Page): number;
}
declare module "*.yaml" {
  function rows(): rows.Row[];
  namespace rows { interface Row { a: number } }
  export = rows;
}
interface Both { a: number }
declare class Class { a: number }
declare namespace Space { type A = 1 }
declare const two: 2;
declare module "*.xml" {
  class Extends extends Class {}
  export type Globals = [Class["a"], Elsewhere["a"], Space.A, typeof two, Extends["a"]];
  const Both: Both;
  export default Both;
}
declare const settings: import("./through/settings").Settings;
declare const nestedProject: import("./nested/nested").Nested;
`,
  "library/src/through/more-globals.d.ts": `interface Elsewhere { a: import("./brand").Plain }
declare module "*.svg" {
  export interface Props { b: import("./brand").Plain }
}
`,
  "library/src/through/brand.d.ts": "export type Text = `note${string}`;\nexport type Plain = string;",
  "library/src/through/settings.ts": `export type { Settings } from "./settings-too";`,
  "library/src/through/settings-too.ts": `export interface Settings { a: number }`,
  "library/src/nested/tsconfig.json": JSON.stringify({ compilerOptions }),
  "library/src/nested/nested.ts": `export type { Settings as Nested } from "@/through/settings";`,
  "library/types/mapped.d.ts": `export declare class Mapped { private a: number }`,
  "library/node_modules/dependency/package.json": JSON.stringify({ name: "dependency", version: "1.0.0" }),
  "library/node_modules/dependency/index.js": `exports.dependency = 1;`,
  "library/node_modules/dependency/index.d.ts": `/// <reference path="./pattern.d.ts" />\nexport declare const dependency: number;`,
  "library/node_modules/dependency/pattern.d.ts": `declare module "dependency/*" {\n  export class Matched { private a: number }\n}`,
  "library/node_modules/mapped/package.json": JSON.stringify({ name: "mapped", version: "1.0.0" }),
  "library/node_modules/mapped/index.d.ts": `export declare class Mapped { private a: number }`,
  "library/node_modules/listed/package.json": JSON.stringify({ name: "listed", version: "1.0.0" }),
  "library/node_modules/listed/index.d.ts": `export declare class Listed { private a: number }`,
  "app/package.json": consumer["app/package.json"],
  "app/app.ts": [
    `import type * as ways from "@acme/ways";`,
    `type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;`,
    `// @ts-expect-error: a type that got lost is \`any\``,
    `true satisfies Same<any, number>;`,
    ...reachedThrough.map(([, actual, expected]) => `true satisfies Same<${actual}, ${expected}>;`),
  ].join("\n"),
};

test.concurrent.each(["esm", "cjs"])(
  "--format=%s: every file that the types lead to is in the package",
  async format => {
    using dir = tempDir("library-ways", ways);
    const [library, app] = [join(String(dir), "library"), join(String(dir), "app")];
    const built = await bun(library, "build", "--library", `--format=${format}`, "src/index.ts", "src/self.ts");
    expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
      errors: null,
      exitCode: 0,
    });
    expect(await typeProblems(await pack(String(dir), join(library, "dist")))).toEqual([]);

    cpSync(join(library, "dist"), join(app, "node_modules/@acme/ways"), { recursive: true });
    cpSync(join(library, "node_modules"), join(app, "node_modules"), { recursive: true });
    for (const [module, moduleResolution] of [
      ["nodenext", "nodenext"],
      ["esnext", "bundler"],
    ]) {
      const tsconfig = { compilerOptions: { ...compilerOptions, module, moduleResolution }, files: ["app.ts"] };
      writeFileSync(join(app, "tsconfig.json"), JSON.stringify(tsconfig));
      const { stdout, stderr, exitCode } = await bun(app, "check", "--pretty", "false");
      expect({ module, errors: (stdout + stderr).match(/^.*error TS.*$/gm), exitCode }).toEqual({
        module,
        errors: null,
        exitCode: 0,
      });
    }
  },
);

// One entry point for each way to export something, and what has to be 1 for whoever imports it as `ns`. WHOLE is
// `module.exports`, and DEFAULT is what `export default` exports.
const exportedWith: Record<string, [source: string, ...ones: string[]]> = {
  "default-function.ts": [`export default function one(): number {\n  return 1;\n}`, "DEFAULT()"],
  "default-and-named.ts": [`export default (): number => 1;\nexport const a = 1;`, "DEFAULT()", "ns.a"],
  "default-class.ts": [`export default class A {\n  a = 1;\n}`, "new DEFAULT().a"],
  "default-object.ts": [`export default { a: 1 };`, "DEFAULT.a"],
  "default-type.ts": [`export default interface A {\n  a: 1;\n}\nexport const a = 1;`, "ns.a"],
  "types.ts": [`export interface A {\n  a: 1;\n}`, `1 as ns.A["a"]`],
  "script.ts": [`const inScript: number = 1;\nvoid inScript;`],
  "enums.ts": [
    `export enum A {\n  a = 1,\n}\nexport const enum B {\n  a,\n}\nexport declare const enum C {\n  a,\n}`,
    "ns.A.a",
  ],
  "strings.ts": [`const a = 1;\nexport { a as "a-b", a as class };`, `ns["a-b"]`, "ns.class"],
  "module.mts": [`export const a = 1;`, "ns.a"],
  "commonjs.cts": [`export const a = 1;`, "ns.a"],
  "é#.ts": [`export const a = 1;`, "ns.a"],
  "assigned-function.cts": [
    `function one(): number {\n  return 1;\n}\nnamespace one {\n  export const a = 1;\n  export type A = 1;\n}\nexport = one;`,
    "WHOLE()",
    "ns.a",
    "1 as ns.A",
  ],
  "assigned-class.ts": [`class A {\n  static a = 1;\n  b = 1;\n}\nexport = A;`, "WHOLE.a", "ns.a", "new WHOLE().b"],
  "assigned-object.ts": [`export = { a: 1 };`, "WHOLE.a", "ns.a"],
  "assigned-type.ts": [`interface A {\n  a: 1;\n}\nexport = A;`],
  "exports.js": [`exports.a = 1;\nexports["a-b"] = 1;`, "ns.a", `ns["a-b"]`],
  "module-function.js": [`module.exports = function () {\n  return 1;\n};\nmodule.exports.a = 1;`, "WHOLE()", "ns.a"],
  "module-object.cjs": [`const a = 1;\nmodule.exports = { a };`, "WHOLE.a", "ns.a"],
  "module-instance.js": [`class A {\n  a = 1;\n}\nmodule.exports = new A();`, "WHOLE.a"],
  "module-number.js": [`module.exports = 1;`, "WHOLE"],
  "module-require.js": [`module.exports = require("./exports.js");`, "WHOLE.a", "ns.a"],
  "inherits.js": [`class A {\n  static a = 1;\n}\nmodule.exports = class extends A {};`, "WHOLE.a", "ns.a"],
  "transpiled.js": [`exports.__esModule = true;\nexports.default = () => 1;\nexports.a = 1;`, "DEFAULT()", "ns.a"],
  "default-property.js": [`exports.default = { a: 1 };\nexports.b = 1;`, "DEFAULT.a", "ns.b"],
  "default-itself.js": [`const a = { a: 1 };\nmodule.exports = a;\nmodule.exports.default = a;`, "WHOLE.a", "ns.a"],
  "module-require-that-adds.js": [`module.exports = require("./inner/adds.js");`, "WHOLE()", "ns.a"],
  "member-named-like-local.js": [
    `const a = () => 1;\nconst one = () => 1;\none.a = () => a();\nmodule.exports = one;`,
    "WHOLE()",
    "ns.a()",
  ],
  "defined-property.js": [
    `class A {}\nObject.defineProperty(A, "a", { enumerable: true, value: 1 });\nmodule.exports = A;`,
    "+(WHOLE as any).a",
  ],
  "both-function.ts": [
    `export default function one(): number {\n  return 1;\n}\nexport const a = 1;\nmodule.exports = one;`,
    "WHOLE()",
    "DEFAULT()",
    "ns.a",
  ],
  "both-class.ts": [
    `export class A {
  static B = 0;
  b = 1;
}
export const B = 1;
export default A;
module.exports = exports = A;
module.exports.A = A;
Object.defineProperty(exports, "__esModule", { value: true });`,
    "new WHOLE().b",
    "new DEFAULT().b",
    "new ns.A().b",
    "ns.B",
  ],
  "both-if-commonjs.ts": [
    `const one = (): number => 1;\nexport default one;\nif (typeof module !== "undefined") module.exports = one;`,
    "WHOLE()",
    "DEFAULT()",
  ],
  "both-never.ts": [
    `const one = (): number => 1;\nexport default one;\nif (Math.random() > 1) module.exports = one;`,
    "DEFAULT()",
  ],
  "both-frozen.ts": [
    `const one = Object.freeze({ a: 1 });\nexport default one;\nexport const b = 1;\nmodule.exports = one;`,
    "WHOLE.a",
    "DEFAULT.a",
    "ns.b",
  ],
  "both-number.ts": [`export default 1;\nexport const a = 1;\nmodule.exports = 2;`, "DEFAULT", "ns.a"],
  "both-members.js": [`export const a = 1;\nexports.b = 1;`, "ns.a", "+(ns as any).b"],
  "imports-both.ts": [
    `import one, * as all from "./both-function";\nexport * from "./both-function";\nexport { one, all };`,
    "ns.one()",
    "ns.a",
    "ns.all.a",
  ],
  "types-and-module-exports.ts": [
    `export interface A {\n  a: 1;\n}\nmodule.exports = (): number => 1;`,
    "WHOLE()",
    `1 as ns.A["a"]`,
  ],
  "script-and-module-exports.ts": [`const assigned = { a: 1 };\nmodule.exports = assigned;`, "WHOLE.a"],
  "declared-symbol.ts": [
    `import type * as keys from "./inner/keys";
export * as keys from "./inner/keys";
export interface A {
  [keys.a]: 1;
}`,
    "1 as ns.A[typeof ns.keys.a]",
  ],
  "import-meta.js": [
    `export const a = Number(/** @type {any} */ (import.meta).url.includes("/node_modules/@acme/forms/"));`,
    "ns.a",
  ],
  "own-name.ts": [
    `import { state } from "@acme/forms/state";\nexport * from "@acme/forms/state";\nstate.a = 1;`,
    "ns.state.a",
    `(await import("@acme/forms/state")).state.a`,
  ],
  "state.ts": [`export const state = { a: 0 };`],
  "plugin.js": [
    `module.exports = host => void (host.added = () => 1);`,
    `(WHOLE((await import("@acme/forms/host")).default), (await import("@acme/forms/host")).default.added())`,
    `1 as ns.Added["a"]`,
  ],
  "host.js": [`module.exports = () => 1;`, "WHOLE()"],
  "declared-object.js": [`exports.a = 1;`, "WHOLE.a"],
  "declared-object-and-star.js": [`exports.a = 1;`, "DEFAULT.a", "ns.a"],
  "declared-interface.js": [`exports.__esModule = true;\nexports.default = 1;\nexports.a = 1;`, "ns.a"],
  "declared-generic-default.js": [
    `class A {\n  a = 1;\n}\nmodule.exports = A;\nA.default = A;`,
    "new WHOLE<1>().a",
    "new DEFAULT<1>().a",
  ],
  "declared-member-twice.js": [
    `function A() {\n  this.a = 1;\n}\nA.A = A;\nmodule.exports = A;`,
    "new WHOLE().a",
    "new ns.A().a",
  ],
  "declared-over-errors.js": [`exports.a = require("./inner/private.js").a;`, "ns.a"],
  "declared-names.js": [`(exported => (exported.a = 1))(module.exports);`, "ns.a"],
  "declared-assignment.js": [`module.exports = Object.assign(() => 1, { a: 1 });`, "WHOLE()", "ns.a"],
  "declared-default.js": [`module.exports = () => 1;`, "WHOLE()"],
  "declared-elsewhere.js": [`export const a = JSON.parse("1");`, "ns.a"],
  "data.json": [`{ "a": 1, "a-b": [1] }`, "WHOLE.a", "ns.a", `WHOLE["a-b"][0]!`],
  "config.toml": [`a = 1`, "WHOLE.a", "ns.a"],
  "note.txt": [`a`, "WHOLE.length"],
  "star-of-commonjs.ts": [`export * from "./exports.js";`, "ns.a"],
  "star-of-dependency.ts": [`export * from "commonjs";`, "ns.a"],
  "star-of-star.ts": [`export * from "./inner/star";`, "ns.a"],
  "star-of-entry-point.ts": [`export * from "./star-of-dependency";`, "ns.a"],
  "file-of-dependency.ts": [
    `export { b } from "commonjs/file";\nexport { c } from "commonjs/folder";\nexport const load = () => import("commonjs/file");`,
    "ns.b",
    "ns.c",
    "(await ns.load()).b",
  ],
  "types-like-values.ts": [
    `import C, { B } from "commonjs";
export { a, B as D } from "commonjs";
export { E } from "only-types";
export { C };
export default B;`,
    "ns.a",
    `1 as ns.C["a"]`,
    "1 as ns.D",
    "1 as ns.E",
  ],
  "namespace-of-commonjs.ts": [`export * as all from "./exports.js";`, "ns.all.a"],
  "namespace-of-function.js": [`export * as all from "./module-function.js";`, "ns.all.default()", "ns.all.a"],
  "namespace-of-property.ts": [`export * as all from "./default-property.js";`, "ns.all.default.b", "ns.all.b"],
  "namespace-of-number.ts": [`import * as all from "./module-number.js";\nexport { all };`, "ns.all.default"],
  "namespace-of-dependency.js": [`export * as all from "assigned";`, "ns.all.default()"],
  "default-as-checked.mts": [
    `import one from "./transpiled.js";
export { default as two } from "./transpiled.js";
export * as all from "./transpiled.js";
export const a = one();`,
    "ns.a",
    "ns.two()",
    "ns.all.default()",
  ],
  "default-as-in-node.mjs": [
    `import one from "./transpiled.js";
export { default as two } from "./transpiled.js";
export * as all from "./transpiled.js";
export const a = one.default();`,
    "ns.a",
    "ns.two.default()",
    "ns.all.default.default()",
  ],
  "default-named-in-comment.mjs": [
    `import A from "./inner/marked.cjs";
/** @param {A} a */
export const read = a => a.a;
export const made = new A.default();`,
    "ns.read(ns.made)",
  ],
  "default-of-transpiled-dependency.ts": [
    `import one from "transpiled";
export { default as two } from "transpiled";
export * as all from "transpiled";
export const a = one(), three = one;`,
    "ns.a",
    "ns.two()",
    "ns.three()",
    "ns.all.default()",
  ],
  "styled.js": [`import "./inner/styled.css";\nexport const a = 1;`, "ns.a"],
  "default-of-commonjs.ts": [`export { default as one } from "./module-function.js";`, "ns.one()"],
  "default-of-dependency.ts": [
    `import type A from "commonjs";\nexport const a: A["a"] = 1;\nexport type { A };`,
    `1 as ns.A["a"]`,
  ],
  "types-of-module.ts": [
    `import type { A } from "module";\nexport const a: A = 1;\nexport type * from "module";`,
    "ns.a",
    "1 as ns.A",
  ],
  "augments-module.ts": [
    `import type { B } from "module";\ndeclare module "module" {\n  interface B {\n    b: 1;\n  }\n}\nexport type { B };`,
    `1 as ns.B["b"]`,
  ],
  "bundled.ts": [`export { a, type A } from "bundled";`, "ns.a", "1 as ns.A"],
  "untyped.ts": [`// @ts-expect-error\nexport { a as untyped } from "untyped";\nexport const a = 1;`, "ns.a"],
  "globals.ts": [
    `export const a: Size = 1;\nexport const b: Sizes.Inner = 1;\nexport type C = InScript;`,
    "ns.a",
    "ns.b",
    `1 as ns.C["a"]`,
  ],
  "stems.ts": [`export { a } from "./inner/stem";\nexport { b } from "./inner/stem.mjs";`, "ns.a", "ns.b"],
  "lazy.ts": [`export const load = () => import("./inner/stem");`, "(await ns.load()).a"],
  "imports-data.ts": [
    `import data from "./data.json";\nexport { data };\nexport { a } from "./data.json";`,
    "ns.data.a",
    "ns.a",
  ],
  "star-of-data.js": [`export * from "./data.json";`, "ns.a"],
};
const installed = (name: string, manifest: object, javascript: string, types?: string) => ({
  [`library/node_modules/${name}/package.json`]: JSON.stringify({ name, version: "1.0.0", ...manifest }),
  [`library/node_modules/${name}/index.js`]: javascript,
  ...(types && { [`library/node_modules/${name}/index.d.ts`]: types }),
});
const subpathOf = (entryPoint: string) => entryPoint.slice(0, entryPoint.lastIndexOf("."));
const forms = {
  "library/tsconfig.json": JSON.stringify({
    compilerOptions: { ...compilerOptions, module: "preserve", allowJs: true, resolveJsonModule: true },
  }),
  "library/package.json": JSON.stringify({
    name: "@acme/forms",
    version: "1.2.3",
    exports: {
      "./declared-elsewhere": { types: "./types/elsewhere.d.ts", default: "./src/declared-elsewhere.js" },
      "./module": { browser: null, node: null, default: "./src/module.mts" },
      "./pattern/*.js": "./src/star-of-*.ts",
      "./closed": null,
    },
    dependencies: {
      assigned: "1.0.0",
      commonjs: "1.0.0",
      module: "1.0.0",
      "only-types": "1.0.0",
      transpiled: "1.0.0",
    },
    devDependencies: { bundled: "1.0.0", untyped: "1.0.0" },
  }),
  ...Object.fromEntries(Object.entries(exportedWith).map(([name, [source]]) => [`library/src/${name}`, source])),
  "library/src/declared-names.d.ts": `export declare const a: number;`,
  "library/src/declared-assignment.d.ts": `declare function one(): number;\ndeclare namespace one {\n  const a: number;\n}\nexport = one;`,
  "library/src/declared-default.d.ts": `export default function one(): number;`,
  "library/src/declared-object.d.ts": `declare const all: { a: number };\nexport default all;`,
  "library/src/declared-object-and-star.d.ts": `import all from "./inner/all";\nexport default all;\nexport * from "./inner/all";`,
  "library/src/declared-interface.d.ts": `export default interface A {}\nexport declare const a: number;`,
  "library/src/declared-generic-default.d.ts": `declare namespace A {\n  export { A_ as default };\n}
declare class A_<T> {\n  a: T;\n}
declare class A<T> extends A_<T> {}
export = A;`,
  "library/src/declared-member-twice.d.ts": `declare class A {\n  a: number;\n}
declare namespace A {\n  export const A: new () => A;\n}
export { A };
export default A;`,
  "library/src/declared-over-errors.d.ts": `export declare const a: number;`,
  "library/src/host.d.ts": `declare function host(): number;\ndeclare namespace host {\n  type Plugin = (it: typeof host) => void;\n}\nexport = host;`,
  "library/src/plugin.d.ts": `import { Plugin, Fresh } from "@acme/forms/host";
declare const plugin: Plugin;
declare namespace plugin {\n  type Added = Fresh;\n}
export = plugin;
declare module "@acme/forms/host" {
  interface Fresh {\n    a: 1;\n  }
  export function added(): number;
}`,
  "library/types/elsewhere.d.ts": `export declare const a: number;`,
  "library/types/globals.d.ts": `type Size = number;\ndeclare namespace Sizes {\n  type Inner = Size;\n}`,
  "library/types/commonjs.d.ts": `declare var module: { exports: any };\ndeclare var exports: any;`,
  "library/src/inner/adds.js": `exports = module.exports = function () {\n  return 1;\n};\nexports.a = 1;`,
  "library/src/inner/all.d.ts": `declare const a: number;\nexport { a };\ndeclare namespace all {\n  const a: number;\n}\nexport default all;`,
  "library/src/inner/keys.ts": `export declare const a: unique symbol;`,
  "library/src/inner/marked.cjs": `exports.__esModule = true;\nexports.default = class A {\n  a = 1;\n};`,
  "library/src/inner/private.js": `class A {
  #a = 1;
  /** @param {Date} it */
  static read(it) {
    return it.#a;
  }
}
exports.a = A.read(new A());
exports.b = new (class {\n  #b = 1;\n})();`,
  "library/src/inner/script.ts": `class InScript {\n  a = 1 as const;\n}`,
  "library/src/inner/star.ts": `export * from "commonjs";`,
  "library/src/inner/stem.ts": `export const a = 1;`,
  "library/src/inner/stem.mts": `export const b = 1;`,
  "library/src/inner/styled.css": `a { color: red }`,
  ...installed("assigned", {}, `module.exports = () => 1;`, `declare function one(): number;\nexport = one;`),
  ...installed(
    "commonjs",
    {},
    `exports.a = 1;`,
    `export declare const a: number;\nexport type B = 1;\nexport default interface A { a: 1 }`,
  ),
  "library/node_modules/commonjs/file.js": `exports.b = 1;`,
  "library/node_modules/commonjs/file.d.ts": `export declare const b: number;`,
  "library/node_modules/commonjs/folder/index.js": `exports.c = 1;`,
  "library/node_modules/commonjs/folder/index.d.ts": `export declare const c: number;`,
  "library/node_modules/only-types/package.json": JSON.stringify({ name: "only-types", version: "1.0.0" }),
  "library/node_modules/only-types/index.d.ts": `export type E = 1;`,
  ...installed(
    "module",
    { type: "module", exports: { import: "./index.js" } },
    `export {};`,
    `export type A = 1;\nexport interface B {}`,
  ),
  ...installed("bundled", { type: "module" }, `export const a = 1;`, `export type A = 1;\nexport declare const a: A;`),
  ...installed("untyped", {}, `exports.a = 1;`),
  ...installed(
    "transpiled",
    {},
    `exports.__esModule = true;\nexports.default = () => 1;`,
    `export default function one(): number;`,
  ),
};

function importsEveryForm(importOf: (ns: string, specifier: string) => string, whole: string, member: string) {
  const entries = Object.entries(exportedWith).map(([name, [, ...ones]], index) => ({ name, ones, ns: `ns${index}` }));
  const ones = entries.flatMap(({ name, ones, ns }) =>
    ones.map(one => {
      const value = one.replace("WHOLE", "ns" + whole).replace("DEFAULT", "ns" + member);
      return `  if (one(${value.replaceAll(/\bns\b/g, ns)}) !== 1) console.log(${JSON.stringify(`${name}: ${one}`)});`;
    }),
  );
  return [
    ...entries.map(({ name, ns }) => importOf(ns, JSON.stringify(`@acme/forms/${subpathOf(name)}`))),
    `declare const console: { log(text: string): void };`,
    `const one = <T extends number>(value: T, ..._: 0 extends 1 & T ? [isAny: never] : []) => value;`,
    `(async () => {`,
    ...ones,
    `})().then(() => console.log("done"));`,
  ].join("\n");
}

test.concurrent.each([
  "--format=esm",
  "--format=cjs",
  "--format=esm --splitting",
  "--format=esm --minify --entry-naming=[dir]/[name].mjs",
  "--format=cjs --minify --entry-naming=lib/[name]-[hash].cjs",
  "--format=cjs --target=bun",
  "--format=esm --no-bundle",
  "--format=cjs --no-bundle",
])("%s: the types say what the JavaScript exports", async flags => {
  using dir = tempDir("library-forms", forms);
  const [library, app] = [join(String(dir), "library"), join(String(dir), "app")];
  const entryPoints = Object.keys(exportedWith).map(name => `src/${name}`);
  const built = await bun(library, "build", "--library", "--root=src", ...flags.split(" "), ...entryPoints);
  expect({ errors: built.stderr.match(/^error.*$/gm), exitCode: built.exitCode }).toEqual({
    errors: null,
    exitCode: 0,
  });
  expect(await typeProblems(await pack(String(dir), join(library, "dist")))).toEqual([]);

  cpSync(join(library, "dist"), join(app, "node_modules/@acme/forms"), { recursive: true });
  cpSync(join(library, "node_modules"), join(app, "node_modules"), { recursive: true });
  const isCommonJS = flags.includes("--format=cjs");
  const programs = {
    "imports.mts": importsEveryForm(
      (ns, specifier) => `import * as ${ns} from ${specifier};`,
      ".default",
      isCommonJS ? ".default.default" : ".default",
    ),
    ...(isCommonJS && {
      "requires.cts": importsEveryForm((ns, specifier) => `import ${ns} = require(${specifier});`, "", ".default"),
    }),
  };
  const options = { ...compilerOptions, module: "nodenext", moduleResolution: "nodenext" };
  writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions: options }));
  for (const [name, program] of Object.entries(programs)) writeFileSync(join(app, name), program);
  const { stdout, stderr, exitCode } = await bun(app, "check", "--pretty", "false");
  expect({ errors: (stdout + stderr).match(/^.*error TS.*$/gm), exitCode }).toEqual({ errors: null, exitCode: 0 });

  // Bun has its own rule for the default export of a CommonJS module.
  for (const [name, program] of node ? Object.entries(programs) : []) {
    const javascript = name.replace(/ts$/, "js");
    writeFileSync(join(app, javascript), new Bun.Transpiler({ loader: "ts" }).transformSync(program));
    expect(await run(app, [node!, javascript])).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  }
});

const webpack = (() => {
  try {
    return require.resolve("webpack");
  } catch {}
})();

describe.each(Object.entries(makers))("a package from %s", (_, maker) => {
  const inPackage = (...paths: string[]) => paths.map(path => `node_modules/@acme/shapes/${maker.folder}${path}`);
  const readByBundlers = inPackage("index.js", "version.js");
  const written = [
    "area.d.ts",
    "index.d.ts",
    "index.aot.ts",
    "index.js",
    "point.d.ts",
    "tools/index.d.ts",
    "version.d.ts",
    "version.aot.ts",
    "version.js",
  ];
  const published = ["README.md", "package.json", ...written.map(path => maker.folder + path)].sort();
  const installed = once("library", dir => install(dir, maker));

  describe.concurrent("", () => {
    test("the tarball holds every file that package.json names, and nothing else", async () => {
      const { made, installed: folder } = await installed();
      expect(filesIn(folder).filter(path => path !== ".bun-tag")).toEqual(published);
      for (const path of published.filter(path => path !== "package.json"))
        expect(readFileSync(join(folder, path))).toEqual(readFileSync(join(made, path)));
      expect(json(join(folder, "package.json"))).toEqual(json(join(made, "package.json")));
    });

    test.skipIf(!Bun.which("npm"))("npm packs the same files", async () => {
      const { dir, made } = await installed();
      const packed = await run(made, [Bun.which("npm")!, "pack", "--dry-run", "--json"], {
        npm_config_cache: join(dir, "npm-cache"),
        npm_config_update_notifier: "false",
      });
      // An npm that cannot pack any package says nothing about this one.
      if (packed.exitCode !== 0 && !packed.stdout.includes('"files"')) return;
      const [{ files }] = Object.values<{ files: { path: string }[] }>(JSON.parse(packed.stdout));
      expect(files.map(file => file.path).sort()).toEqual(published);
    });

    test("package.json and the declaration files pass the rules of publint and Are the Types Wrong", async () => {
      const { installed: folder, tarball } = await installed();
      expect(problemsOf(folder)).toEqual([]);
      expect(await typeProblems(tarball)).toEqual([]);
      expect(json(join(folder, "package.json")).exports).toEqual({
        ".": conditions(maker.folder + "index"),
        "./version": conditions(maker.folder + "version"),
        "./package.json": "./package.json",
      });
    });

    test.skipIf(!node)("Node.js imports it, and requires it where Node.js can require an ES module", async () => {
      const { app } = await installed();
      expect(await run(app, [node!, "app.mjs"])).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
      if (nodeRequiresModules)
        expect(await run(app, [node!, "app.cjs"])).toMatchObject({ stdout: printed, exitCode: 0 });
      writeFileSync(
        join(app, "where.mjs"),
        `for (const name of ["@acme/shapes", "@acme/shapes/version"]) console.log(import.meta.resolve(name).split("/app/").pop());\n`,
      );
      expect(await run(app, [node!, "where.mjs"])).toEqual({
        stdout: readByBundlers.join("\n") + "\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test("Bun runs it from TypeScript, an ES module and a CommonJS module", async () => {
      const { app } = await installed();
      for (const entry of ["app.ts", "app.mjs", "app.cjs"])
        expect(await bun(app, entry)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    });

    test.each(["nodenext", "bundler"])(
      "tsc and bun check see the type of every export under moduleResolution %s",
      async moduleResolution => {
        const { app } = await installed();
        const module = moduleResolution === "bundler" ? "esnext" : moduleResolution;
        const tsconfig = `tsconfig.${moduleResolution}.json`;
        writeFileSync(
          join(app, tsconfig),
          JSON.stringify({
            compilerOptions: { ...compilerOptions, module, moduleResolution },
            files: ["console.d.ts", "app.ts", "wrong.ts"],
          }),
        );
        const errors = [5, 6, 7, 8, 9, 10].map(line => `wrong.ts(${line},3): error TS2322`);
        const tsc = require.resolve("typescript/bin/tsc");
        const [checked, listed] = await Promise.all([
          bun(app, "check", "-p", tsconfig, "--pretty", "false"),
          bun(app, tsc, "-p", tsconfig, "--pretty", "false", "--listFiles"),
        ]);
        for (const { stdout, stderr } of [checked, listed])
          expect((stdout + stderr).match(/^\S+\(\d+,\d+\): error TS\d+/gm)).toEqual(errors);
        expect(javascriptOfPackage(listed.stdout.split(/\r?\n/).filter(path => path.includes("shapes")))).toEqual(
          inPackage("area.d.ts", "index.d.ts", "point.d.ts", "tools/index.d.ts", "version.d.ts"),
        );
      },
    );

    test.each(["browser", "node", "bun"])("bun build --target %s bundles the JavaScript", async target => {
      const { app } = await installed();
      const [out, meta] = [`out-${target}`, `meta-${target}.json`];
      const built = await bun(app, "build", "app.ts", "--target", target, "--outdir", out, `--metafile=${meta}`);
      expect(built.stderr).toBe("");
      expect(built.exitCode).toBe(0);
      expect(javascriptOfPackage(Object.keys(json(join(app, meta)).inputs))).toEqual(readByBundlers);
      expect(await bun(app, `${out}/app.js`)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    });

    test.skipIf(!!unsupported).each(["app.ts", "app.mjs", "app.cjs"])(
      "bun build --compile --aot %s compiles the .aot.ts files",
      async entry => {
        const { app } = await installed();
        expect(await compileAheadOfTime(app, entry)).toEqual({
          read: inPackage("index.aot.ts", "version.aot.ts"),
          // The free ones count each copy that the build makes of a function, so that number moves with the compiler. The number by name is what the test is for.
          accessesOfPackages: entry === "app.cjs" ? expect.stringMatching(/^(\d+) of \1$/) : "4 of 4",
          ran: { stdout: printed, stderr: "", exitCode: 0 },
        });
      },
    );

    test.skipIf(!!unsupported)("bun run --aot runs it", async () => {
      const { app } = await installed();
      for (const entry of ["app.ts", "app.mjs", "app.cjs"])
        expect(await bun(app, "run", "--aot", entry)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    });

    test.each(["browser", "node", "neutral"] as const)(
      "esbuild --platform=%s bundles the JavaScript",
      async platform => {
        const { app } = await installed();
        const built = await esbuild.build({
          absWorkingDir: app,
          entryPoints: ["app.ts"],
          bundle: true,
          platform,
          format: "esm",
          outfile: `out-esbuild-${platform}/app.js`,
          metafile: true,
          logLevel: "silent",
        });
        expect({ errors: built.errors, warnings: built.warnings }).toEqual({ errors: [], warnings: [] });
        expect(javascriptOfPackage(Object.keys(built.metafile.inputs))).toEqual(readByBundlers);
        expect(await bun(app, `out-esbuild-${platform}/app.js`)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
      },
    );

    test.skipIf(!node || !webpack)("webpack bundles the JavaScript", async () => {
      const { app } = await installed();
      writeFileSync(join(app, "bundle.cjs"), webpackScript(webpack!));
      const built = await run(app, [node!, "bundle.cjs"]);
      expect(built.exitCode).toBe(0);
      const { errors, warnings, modules } = JSON.parse(built.stdout);
      expect({ errors, warnings }).toEqual({ errors: [], warnings: [] });
      expect(javascriptOfPackage(modules)).toEqual(readByBundlers);
      expect(await run(app, [node!, "out-webpack/app.cjs"])).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    });
  });
});

describe.concurrent("a package with ES modules and CommonJS, from two runs of bun build --dts", () => {
  async function installDual(dir: string) {
    const library = join(dir, "library");
    writeFileSync(
      join(library, "package.json"),
      JSON.stringify({
        name: "@acme/shapes",
        version: "1.2.3",
        type: "module",
        main: "./dist/cjs/index.js",
        module: "./dist/esm/index.js",
        types: "./dist/cjs/index.d.ts",
        exports: {
          ".": {
            import: conditions("dist/esm/index"),
            require: { types: "./dist/cjs/index.d.ts", default: "./dist/cjs/index.js" },
          },
          "./version": {
            import: conditions("dist/esm/version"),
            require: { types: "./dist/cjs/version.d.ts", default: "./dist/cjs/version.js" },
          },
        },
        compilerOptions: { strict: true, lib: ["esnext"] },
        files: ["dist"],
      }),
    );
    const entryPoints = ["src/index.ts", "src/version.ts"];
    expect(await bun(library, "build", ...entryPoints, "--outdir", "dist/esm", "--dts")).toMatchObject({
      stderr: "",
      exitCode: 0,
    });
    expect(await bun(library, "build", ...entryPoints, "--outdir", "dist/cjs", "--dts", "--format=cjs")).toMatchObject({
      stderr:
        "warn: the .aot.ts files that --aot compiles a package from are left out: they do not support --format other than esm yet\n",
      exitCode: 0,
    });
    writeFileSync(join(library, "dist/cjs/package.json"), JSON.stringify({ type: "commonjs" }));
    await add(dir, await pack(dir, library));
    return { app: join(dir, "app"), installed: join(dir, "app/node_modules/@acme/shapes") };
  }
  const installed = once("library-dual", installDual);
  const where = `console.log(require.resolve("@acme/shapes").replaceAll("\\\\", "/").split("/shapes/").pop());\n`;

  test("passes the rules", async () => {
    const { installed: folder } = await installed();
    expect(problemsOf(folder).filter(problem => !problem.startsWith("dist/cjs/"))).toEqual([]);
  });

  test.skipIf(!node)("Node.js imports the ES modules and requires the CommonJS", async () => {
    const { app } = await installed();
    writeFileSync(join(app, "where.cjs"), where);
    expect(await run(app, [node!, "app.mjs"])).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    expect(await run(app, [node!, "app.cjs"])).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    expect(await run(app, [node!, "where.cjs"])).toEqual({ stdout: "dist/cjs/index.js\n", stderr: "", exitCode: 0 });
  });

  test("Bun imports the ES modules and requires the CommonJS", async () => {
    const { app } = await installed();
    writeFileSync(join(app, "where.cjs"), where);
    for (const entry of ["app.ts", "app.mjs", "app.cjs"])
      expect(await bun(app, entry)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    expect(await bun(app, "where.cjs")).toEqual({ stdout: "dist/cjs/index.js\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported).each([
    ["app.ts", "the .aot.ts files under import", ["dist/esm/index.aot.ts", "dist/esm/version.aot.ts"]],
    ["app.mjs", "the .aot.ts files under import", ["dist/esm/index.aot.ts", "dist/esm/version.aot.ts"]],
    ["app.cjs", "the CommonJS under require, which has no aot condition", ["dist/cjs/index.js", "dist/cjs/version.js"]],
  ])("bun build --compile --aot %s compiles %s", async (entry, _, read) => {
    const { app } = await installed();
    expect(await compileAheadOfTime(app, entry)).toMatchObject({
      read: read.map(path => "node_modules/@acme/shapes/" + path),
      ran: { stdout: printed, stderr: "", exitCode: 0 },
    });
  });

  test.each(["nodenext", "bundler"])(
    "tsc reads the declaration files of the format that the importing file has under moduleResolution %s",
    async moduleResolution => {
      const { app } = await installed();
      const module = moduleResolution === "bundler" ? "esnext" : moduleResolution;
      writeFileSync(join(app, "other.cts"), consumer["app/app.ts"]);
      const tsc = require.resolve("typescript/bin/tsc");
      for (const [file, format] of [
        ["app.ts", "esm"],
        ["other.cts", "cjs"],
      ]) {
        const tsconfig = `tsconfig.${moduleResolution}.${format}.json`;
        writeFileSync(
          join(app, tsconfig),
          JSON.stringify({
            compilerOptions: { ...compilerOptions, module, moduleResolution },
            files: ["console.d.ts", file],
          }),
        );
        const checked = await bun(app, tsc, "-p", tsconfig, "--pretty", "false", "--listFiles");
        expect(checked.stdout.match(/error TS\d+.*/g)).toBeNull();
        const read = javascriptOfPackage(checked.stdout.split(/\r?\n/).filter(path => path.includes("shapes")));
        expect(read).toContain(`node_modules/@acme/shapes/dist/${format}/index.d.ts`);
        expect(read.filter(path => !path.includes(`/dist/${format}/`))).toEqual([]);
      }
    },
  );
});

describe.concurrent("a package from bun build --library --format=cjs", () => {
  async function installCommonJS(dir: string) {
    const library = join(dir, "library");
    const built = await bun(library, "build", "--library", "--format=cjs", "src/index.ts", "src/version.ts");
    expect(built.exitCode).toBe(0);
    const tarball = await pack(dir, join(library, "dist"));
    await add(dir, tarball);
    return { app: join(dir, "app"), tarball, installed: join(dir, "app/node_modules/@acme/shapes") };
  }
  const installed = once("library-cjs", installCommonJS);

  test("passes the rules", async () => {
    const { installed: folder, tarball } = await installed();
    expect(problemsOf(folder)).toEqual([]);
    expect(await typeProblems(tarball)).toEqual([]);
    expect(json(join(folder, "package.json")).type).toBe("commonjs");
  });

  test("Bun runs it from TypeScript, an ES module and a CommonJS module", async () => {
    const { app } = await installed();
    for (const entry of ["app.ts", "app.mjs", "app.cjs"])
      expect(await bun(app, entry)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported)(
    "bun build --compile --aot compiles the JavaScript, because there is no aot condition",
    async () => {
      const { app } = await installed();
      expect(await compileAheadOfTime(app, "app.ts")).toMatchObject({
        read: ["node_modules/@acme/shapes/index.js", "node_modules/@acme/shapes/version.js"],
        ran: { stdout: printed, stderr: "", exitCode: 0 },
      });
    },
  );

  test.skipIf(!node)("Node.js requires it, and imports it as a default export", async () => {
    const { app } = await installed();
    expect(await run(app, [node!, "app.cjs"])).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
    writeFileSync(
      join(app, "default.mjs"),
      `import shapes from "@acme/shapes";\nconsole.log(shapes.total([]), shapes.tool);\n`,
    );
    expect(await run(app, [node!, "default.mjs"])).toEqual({ stdout: "0 ruler\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(!node)("Node.js imports its exports by name", async () => {
    const { app } = await installed();
    expect(await run(app, [node!, "app.mjs"])).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  });
});

describe.concurrent("a package from bun build --library --splitting", () => {
  async function installSplit(dir: string) {
    const library = join(dir, "library");
    const entryPoints = ["src/index.ts", "src/version.ts", "src/area.ts"];
    const built = await bun(library, "build", "--library", "--splitting", ...entryPoints);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const tarball = await pack(dir, join(library, "dist"));
    await add(dir, tarball);
    const installed = join(dir, "app/node_modules/@acme/shapes");
    const [chunk] = filesIn(installed).filter(path => /^index-\w+\.js$/.test(path));
    return { app: join(dir, "app"), tarball, installed, chunk: chunk.slice(0, -".js".length) };
  }
  const installed = once("library-split", installSplit);

  test("passes the rules", async () => {
    const { installed: folder, tarball, chunk } = await installed();
    expect(problemsOf(folder)).toEqual([]);
    expect(await typeProblems(tarball)).toEqual([]);
    expect(readFileSync(join(folder, "index.js"), "utf8")).toContain(`from "./${chunk}.js"`);
    expect(readFileSync(join(folder, "index.aot.ts"), "utf8")).toContain(`from "./${chunk}.aot.ts"`);
  });

  test("Bun runs it from TypeScript, an ES module and a CommonJS module", async () => {
    const { app } = await installed();
    for (const entry of ["app.ts", "app.mjs", "app.cjs"])
      expect(await bun(app, entry)).toEqual({ stdout: printed, stderr: "", exitCode: 0 });
  });

  test.skipIf(!!unsupported)(
    "bun build --compile --aot compiles the .aot.ts file of the chunk that index.aot.ts imports",
    async () => {
      const { app, chunk } = await installed();
      expect(await compileAheadOfTime(app, "app.ts")).toEqual({
        read: [chunk, "index", "version"].map(stem => `node_modules/@acme/shapes/${stem}.aot.ts`),
        accessesOfPackages: "4 of 4",
        ran: { stdout: printed, stderr: "", exitCode: 0 },
      });
    },
  );
});
