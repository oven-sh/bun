import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isCI, isWindows, normalizeBunSnapshot, tempDir } from "harness";
import { dirname, extname, join } from "path";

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
const NO_TYPED_FILES_WITHOUT_BUNDLING =
  "warn: the .aot.ts files that --aot compiles a package from are left out: they do not support --no-bundle yet\n";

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

  test("a source outside the root directory has no place for its declaration file", async () => {
    using dir = tempDir("library-outside-the-root", {
      "tsconfig.json": tsconfig,
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0" }),
      "src/index.ts": `export { shared } from "../shared/value";\n`,
      "shared/value.ts": `export const shared: number = 1;\n`,
    });
    const refused = await bun(String(dir), "build", "--library", "src/index.ts");
    expect(refused.stderr).toBe(
      `error: cannot write a declaration file for ${join(String(dir), "shared/value.ts")} because it is outside the root directory ${join(String(dir), "src")}. Pass --root to change it\n`,
    );
    expect(refused.exitCode).toBe(1);
    const built = await bun(String(dir), "build", "--library", "src/index.ts", "--root", ".");
    expect(built.stderr).toBe("");
    expect(built.exitCode).toBe(0);
    expect(json(join(String(dir), "dist/package.json")).exports).toEqual({
      ".": conditions("src/index"),
      "./package.json": "./package.json",
    });
    expect(existsSync(join(String(dir), "dist/shared/value.d.ts"))).toBe(true);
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

  // A `declare namespace` makes no statement of the bundle. Where it holds a value, the JavaScript of its module reads
  // that value under the name of the source, and the bundler leaves such a read as it is. So the namespace keeps its
  // name where that module alone has the name. Every other namespace gets a number, as before.
  const hosted = `declare namespace Host {
  const version: number;
}
export function version() {
  return Host.version;
}
`;
  const hostedTyped = `// src/index.ts
declare namespace Host {
  const version: number;
}
function version() {
  return Host.version;
}
export {
  version
};
`;

  test("a declared namespace that the code of its module reads keeps its name", async () => {
    using dir = tempDir("library-typed-file-namespace", library({ "src/index.ts": hosted }));
    const built = await bun(String(dir), "compile", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir)).toBe(hostedTyped);
  });

  test("bun build --dts and Bun.build({ dts: true }) write a declared namespace under its name too", async () => {
    const stated = { strict: true, lib: ["esnext"] };
    using dir = tempDir("library-typed-file-namespace-entry-points", {
      ...library({ "src/index.ts": hosted }),
      "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", compilerOptions: stated }),
    });
    const root = String(dir);
    const built = await bun(root, "build", "./src/index.ts", "--outdir", "by-command", "--dts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    // The first line names the source by its path from where the build was started.
    const withoutSource = (text: string) => text.slice(text.indexOf("\n") + 1);
    expect(readFileSync(join(root, "by-command/index.aot.ts"), "utf8")).toBe(hostedTyped);
    const build = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "by-api"),
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
    });
    expect(build.logs).toEqual([]);
    expect(withoutSource(readFileSync(join(root, "by-api/index.aot.ts"), "utf8"))).toBe(withoutSource(hostedTyped));
  });

  test("a declared namespace keeps its name whatever holds its value and wherever it is declared", async () => {
    const declared = `declare namespace Levels {
  const enum Level {
    Low = 1,
    High = 2,
  }
}
declare namespace Outer.Inner {
  const depth: number;
}
declare namespace Members {
  function read(): number;
  class Reader {
    size: number;
  }
  enum Mode {
    On,
    Off,
  }
  let count: number;
  var total: number;
}
`;
    const later = `declare namespace Later {
  const value: number;
}
declare namespace Twice {
  const first: number;
}
declare namespace Twice {
  const second: number;
}
interface Merged {
  size: number;
}
declare namespace Merged {
  const size: number;
}
`;
    const code = [
      `function read(merged: Merged) {`,
      `  const reader = new Members.Reader();`,
      `  const members = [Members.read(), reader.size, Members.Mode.On, Members.count, Members.total];`,
      `  return [Levels.Level.High, Outer.Inner.depth, Later.value, Twice.first + Twice.second, Merged.size + merged.size, ...members];`,
      `}`,
    ].join("\n");
    using dir = tempDir(
      "library-typed-file-namespaces",
      library({ "src/index.ts": `${declared}export ${code}\n${later}` }),
    );
    const built = await bun(String(dir), "compile", "--library", "src/index.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(typedFile(dir)).toBe(
      `// src/index.ts\n${declared}${later}${code.replace("new Members.Reader()", "new Members.Reader")}\nexport {\n  read\n};\n`,
    );
  });

  // The build finds the module that reads a name through the source map of the bundle. Here three modules read what
  // they declare in each way, and each way has a name of its own: a read that the build gave to no module, or to
  // another module, would leave that name with a number.
  const reads: [name: string, read: (name: string) => string][] = [
    ["Started", name => name + ".tag`text`;"],
    ["Member", name => `export const member = ${name}.value;`],
    ["Argument", name => `export const argument = String(${name}.value);`],
    ["Shorthand", name => `export const shorthand = { ${name} };`],
    ["Template", name => "export const template = `${" + name + ".value}`;"],
    ["TypeOf", name => `export const typeOf = typeof ${name};`],
    ["Made", name => `export const made = new ${name}.Box();`],
    ["Chained", name => `export const chained = ${name}?.value;`],
    ["Indexed", name => `export const indexed = ${name}["value"];`],
    ["Spread", name => `export const spread = [...${name}.list];`],
    ["Default", name => `export function byDefault(value = ${name}.value) {\n  return value;\n}`],
    ["Extended", name => `export class Extension extends ${name}.Box {}`],
    ["Tagged", name => "export function tagged() {\n  return " + name + ".tag`text`;\n}"],
    ["Exported", name => `export default ${name}.value;`],
  ];
  const moduleThatReads = (module: string) =>
    reads
      .map(
        ([name]) => `declare namespace ${name + module} {
  const value: number;
  const list: number[];
  class Box {}
  function tag(strings: TemplateStringsArray): string;
}
`,
      )
      .join("") + reads.map(([name, read]) => read(name + module) + "\n").join("");

  test.each([
    ["nothing minified", []],
    ["--minify-syntax --minify-whitespace", ["--minify-syntax", "--minify-whitespace"]],
  ])("a declared namespace keeps its name however the code of its module reads it: %s", async (_, flags) => {
    using dir = tempDir(
      "library-typed-file-declared-reads",
      library({
        "src/first.ts": moduleThatReads("First"),
        "src/second.ts": moduleThatReads("Second"),
        "src/index.ts": `import first, * as First from "./first";
import second, * as Second from "./second";
${moduleThatReads("Entry")}globalThis.String([first, second, First, Second]);
`,
      }),
    );
    const built = await bun(String(dir), "compile", "--library", "src/index.ts", ...flags);
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    expect(
      typedFile(dir)
        .match(/^declare namespace \w+/gm)
        ?.sort(),
    ).toEqual(
      ["First", "Second", "Entry"]
        .flatMap(module => reads.map(([name]) => `declare namespace ${name + module}`))
        .sort(),
    );
  });

  // `lines`: the lines of the .aot.ts file that have `name`, or `name` with the number that sets another declaration
  // of it apart.
  type Named = { title: string; name: string; files: Record<string, string>; lines: string[]; flags?: string[] };
  const other = (code: string) => `import { other } from "./other";\n${code}`;
  const names: Named[] = [
    {
      title: "keeps its name beside a parameter of that name, which the bundle gives a number",
      name: "Host",
      files: {
        "src/index.ts": `${hosted}export function length(Host: string) {\n  return Host.length;\n}\n`,
      },
      lines: [
        "declare namespace Host {",
        "return Host.version;",
        "function length(Host2: string) {",
        "return Host2.length;",
      ],
    },
    {
      title: "keeps its name in a module that the bundle starts when it is imported",
      name: "Host",
      files: {
        "src/index.ts": `export async function version() {\n  const lazy = await import("./lazy");\n  return lazy.version();\n}\n`,
        "src/lazy.ts": `${hosted}export const started = Host.version;\n`,
      },
      lines: ["declare namespace Host {", "return Host.version;", "started = Host.version;"],
    },
    {
      title: "gets a number where it holds only types and another module reads a global of its name",
      name: "Intl",
      files: {
        "src/index.ts": other(`declare namespace Intl {
  interface Extra {
    digits: number;
  }
}
export function digits(extra: Intl.Extra) {
  return other(extra.digits);
}
`),
        "src/other.ts": `export function other(digits: number) {\n  return new Intl.NumberFormat(undefined, { minimumFractionDigits: digits }).format(1).length;\n}\n`,
      },
      lines: [
        "return new Intl.NumberFormat(undefined, { minimumFractionDigits: digits }).format(1).length;",
        "declare namespace Intl2 {",
        "function digits(extra: Intl2.Extra) {",
      ],
    },
    {
      title: "gets a number where it holds no value of its own, only what it exports of another module",
      name: "Host",
      files: {
        "src/index.ts": `import type { Shape } from "./other";
import { other } from "./other";
declare namespace Host {
  export { Shape };
}
export function host() {
  return [Host, other()] as const;
}
`,
        "src/other.ts": `export interface Shape {\n  size: number;\n}\nexport function other(): Shape {\n  return { size: 1 };\n}\n`,
      },
      lines: ["declare namespace Host2 {", "return [Host, other()] as const;"],
    },
    {
      title: "gets a number where two modules declare it and read it",
      name: "Host",
      files: {
        "src/index.ts": other(hosted.replace("Host.version;", "Host.version + other();")),
        "src/other.ts": hosted.replace("version()", "other()"),
      },
      lines: [
        "declare namespace Host2 {",
        "return Host.version;",
        "declare namespace Host3 {",
        "return Host.version + other();",
      ],
    },
    {
      title: "gets a number where a type of another module has its name",
      name: "Host",
      files: {
        "src/index.ts": other(hosted.replace("Host.version;", "Host.version + other(1).length;")),
        "src/other.ts": `type Host = string;\nexport function other(host: unknown) {\n  return host as Host;\n}\n`,
      },
      lines: [
        "type Host2 = string;",
        "return host as Host2;",
        "declare namespace Host3 {",
        "return Host.version + other(1).length;",
      ],
    },
    {
      title: "gets a number where a signature that the file copies from another module has its name",
      name: "Host",
      files: {
        "src/index.ts": `import type { make } from "./made";
${hosted}export const made: typeof make = options => options.size;
`,
        "src/made.ts": `declare global {
  namespace Host {
    const version: number;
    interface Options {
      size: number;
    }
  }
}
export function make(options: Host.Options): number {
  return options.size;
}
`,
      },
      lines: [
        "declare namespace Host2 {",
        "namespace Host {",
        "declare function make(options: Host.Options): number;",
        "return Host.version;",
      ],
    },
    {
      title: "gets a number where a dependency that the bundle takes in as TypeScript declares it too",
      name: "Host",
      files: {
        "package.json": JSON.stringify({ name: "shapes", version: "1.0.0", devDependencies: { dep: "1.0.0" } }),
        "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0", main: "./index.ts" }),
        "node_modules/dep/index.ts": hosted.replace("version()", "fromDependency(): number"),
        "src/index.ts": `import { fromDependency } from "dep";\n${hosted.replace("Host.version;", "Host.version + fromDependency();")}`,
      },
      lines: [
        "declare namespace Host {",
        "return Host.version;",
        "declare namespace Host3 {",
        "return Host.version + fromDependency();",
      ],
    },
    {
      title: "gets a number in a script, which declares a global",
      name: "Host",
      files: {
        "src/index.ts": `import "./globals";\nexport function one() {\n  return 1;\n}\n`,
        "src/globals.ts": `${hosted.slice(0, hosted.indexOf("export"))}globalThis.String(Host.version);\n`,
      },
      lines: ["declare namespace Host2 {", "globalThis.String(Host.version);"],
    },
    {
      title: "gets a number where a function that calls eval keeps a parameter of its name",
      name: "Host",
      files: {
        "src/index.ts": `${hosted}export function run(code: string) {\n  return ((Host: string): unknown => eval(code + Host))("1");\n}\n`,
      },
      lines: [
        "declare namespace Host2 {",
        "return Host.version;",
        'return ((Host: string): unknown => eval(code + Host))("1");',
      ],
    },
    {
      title: "gets a number where only the JSX factory of the project reads it",
      name: "Dom",
      files: {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, jsx: "react", jsxFactory: "Dom.h" },
        }),
        "src/index.tsx": `declare namespace Dom {
  function h(tag: unknown, props: unknown, ...children: unknown[]): JSX.Element;
}
declare global {
  namespace JSX {
    interface IntrinsicElements {
      div: {};
    }
    interface Element {
      tag: unknown;
    }
  }
}
export function view() {
  return <div />;
}
`,
      },
      lines: ["declare namespace Dom2 {", 'return /* @__PURE__ */ Dom.h("div", null);'],
    },
    {
      title: "gets a number where a banner reads its name",
      name: "Host",
      flags: ["--banner", "var seen = typeof Host;"],
      files: { "src/index.ts": hosted },
      lines: ["var seen = typeof Host;", "declare namespace Host2 {", "return Host.version;"],
    },
    {
      title: "keeps its name by the rule for a declared function where one has that name too",
      name: "Host",
      files: {
        "src/index.ts": other(
          `declare function Host(selector: string): number;\n${hosted.replace("Host.version;", "Host.version + other();")}`,
        ),
        "src/other.ts": `declare function Host(selector: string): number;\nexport function other() {\n  return Host("a");\n}\n`,
      },
      lines: [
        "declare function Host(selector: string): number;",
        'return Host("a");',
        "declare function Host(selector: string): number;",
        "declare namespace Host {",
        "return Host.version + other();",
      ],
    },
  ];

  test.each(names.map(named => [named.title, named] as const))("a declared namespace %s", async (_, named) => {
    using dir = tempDir("library-typed-file-declared-names", library(named.files));
    const entry = "src/index.tsx" in named.files ? "src/index.tsx" : "src/index.ts";
    const built = await bun(String(dir), "compile", "--library", entry, ...(named.flags ?? []));
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    const hasName = new RegExp(`(?<![\\w$])${named.name}\\d*(?![\\w$])`);
    const found = typedFile(dir)
      .split(/\r?\n/)
      .filter(line => hasName.test(line));
    expect(found.map(line => line.trim())).toEqual(named.lines);
  });

  test("a declared namespace keeps its name in each of two entry points that declare it", async () => {
    const entry = (name: string) => `declare namespace Host {
  const version: number;
  interface Options {
    size: number;
  }
}
export function ${name}(options: Host.Options) {
  return Host.version + options.size;
}
`;
    using dir = tempDir(
      "library-typed-file-declared-entries",
      library({ "src/index.ts": entry("one"), "src/extra.ts": entry("two") }),
    );
    const built = await bun(String(dir), "compile", "--library", "src/index.ts", "src/extra.ts");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    const named = (file: string) => readFileSync(join(String(dir), "dist", file), "utf8").match(/^.*\bHost\d*\b.*$/gm);
    expect({ index: named("index.aot.ts"), extra: named("extra.aot.ts") }).toEqual({
      index: [
        "declare namespace Host {",
        "function one(options: Host.Options) {",
        "  return Host.version + options.size;",
      ],
      extra: [
        "declare namespace Host {",
        "function two(options: Host.Options) {",
        "  return Host.version + options.size;",
      ],
    });
  });

  test("--splitting: a declared namespace keeps its name in the chunk that reads it", async () => {
    using dir = tempDir(
      "library-typed-file-declared-chunks",
      library({
        "src/index.ts": `import { shared } from "./shared";\nexport function one() {\n  return shared() + 1;\n}\n`,
        "src/extra.ts": `import { shared } from "./shared";\nexport function two() {\n  return shared() + 2;\n}\n`,
        "src/shared.ts": hosted.replace("version()", "shared()"),
      }),
    );
    const built = await bun(String(dir), "compile", "--library", "src/index.ts", "src/extra.ts", "--splitting");
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
    const dist = join(String(dir), "dist");
    const typed = filesIn(dist).filter(path => path.endsWith(".aot.ts"));
    const naming = typed.map(path => readFileSync(join(dist, path), "utf8").match(/^.*\bHost\d*\b.*$/gm));
    expect(typed).toHaveLength(3);
    expect(naming.filter(lines => lines !== null)).toEqual([["declare namespace Host {", "  return Host.version;"]]);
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
