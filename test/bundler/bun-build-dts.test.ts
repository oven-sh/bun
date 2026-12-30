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

  // Only types are imported from these packages, so the imports stay as they are in the declaration files.
  const typesOnly = {
    ...project,
    "package.json": JSON.stringify({ name: "greeter", version: "1.0.0", devDependencies: { "some-sdk": "1.0.0" } }),
    "node_modules/some-sdk/package.json": JSON.stringify({ name: "some-sdk", version: "1.0.0", types: "index.d.ts" }),
    "node_modules/some-sdk/index.d.ts": `export interface User {\n  id: number;\n}\nexport interface Api {\n  user: User;\n}\nexport declare function make(): User;\n`,
    "node_modules/some-sdk/sub.d.ts": `export type Sub = number;\n`,
    "node_modules/ts-source/package.json": JSON.stringify({ name: "ts-source", version: "1.0.0", types: "index.ts" }),
    "node_modules/ts-source/index.ts": `export type Source = number;\n`,
    "node_modules/@types/typed/package.json": JSON.stringify({ name: "@types/typed", version: "1.0.0" }),
    "node_modules/@types/typed/index.d.ts": `export type Typed = number;\n`,
    "node_modules/@types/node/package.json": JSON.stringify({ name: "@types/node", version: "1.0.0" }),
    "node_modules/@types/node/index.d.ts": `declare module "node:stream" {\n  export interface Readable {\n    a: number;\n  }\n}\n`,
    "node_modules/@types/react/package.json": JSON.stringify({ name: "@types/react", version: "1.0.0" }),
    "node_modules/@types/react/jsx-runtime.d.ts": `export namespace JSX {\n  interface Element {\n    a: number;\n  }\n  interface IntrinsicElements {\n    div: {};\n  }\n}\n`,
    "node_modules/listed/package.json": JSON.stringify({ name: "listed", version: "1.0.0", types: "index.d.ts" }),
    "node_modules/listed/index.d.ts": `import type { Deep } from "transitive";\nexport declare function deep(): Deep;\n`,
    "node_modules/listed/index.js": `exports.deep = () => ({ a: 1 });\n`,
    "node_modules/transitive/package.json": JSON.stringify({
      name: "transitive",
      version: "1.0.0",
      types: "index.d.ts",
    }),
    "node_modules/transitive/index.d.ts": `export interface Deep {\n  a: number;\n}\n`,
    "node_modules/greeter/package.json": JSON.stringify({ name: "greeter", version: "0.9.0", types: "index.d.ts" }),
    "node_modules/greeter/index.d.ts": `export type Earlier = number;\n`,
    "src/index.ts": `import type { User } from "some-sdk";\nexport function getUser(): User {\n  return { id: 1 };\n}\n`,
  };
  const packageJson = (fields: object) => JSON.stringify({ ...JSON.parse(typesOnly["package.json"]), ...fields });
  const withOptions = (compilerOptions: object) =>
    JSON.stringify({
      compilerOptions: { ...JSON.parse(project["tsconfig.json"]).compilerOptions, ...compilerOptions },
    });
  const unlisted = (name: string, lost = `get "any" for`) =>
    `warn: "${name}" is not in "dependencies", so your users ${lost} it`;
  const add = (listed = "it") => `note: Add ${listed} to "dependencies" or "peerDependencies"`;
  const howToList = (specifier: string, listed = "it") =>
    `${add(listed)}. To publish a copy of its types instead, ` +
    `add "imports": { "#${specifier}": "${specifier}" } to package.json and import "#${specifier}"`;
  const inferred = (listed = "it") =>
    add(listed).replace("note: ", "note: A type that is inferred in this file names it. ");
  const shape = `import type { User } from "some-sdk";\nexport interface Shape {\n  user: User;\n}\n`;
  const helper = (specifier: string) =>
    `import type { Api } from "${specifier}";\nexport function getApi(): Api {\n  return { user: { id: 1 } };\n}\n`;

  test("a package that only types are imported from gets a warning if it is not a dependency", async () => {
    using dir = tempDir("build-dts-unlisted", typesOnly);
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect(built.stderr.replace(/ at .*[\\/]src[\\/]/g, " at src/")).toBe(`1 | import type { User } from "some-sdk";
                              ^
${unlisted("some-sdk")}
   at src/index.ts:1:27

note: Without "skipLibCheck", they also get an error in "index.d.ts"
${howToList("some-sdk")}
`);
    expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(
      `import type { User } from "some-sdk";\nexport declare function getUser(): User;\n`,
    );
    expect(built.exitCode).toBe(0);
  });

  test.each<[string, Record<string, string>, string[], string, string]>([
    ["--no-bundle", {}, ["--no-bundle"], unlisted("some-sdk"), howToList("some-sdk")],
    [
      "--no-bundle, where the JavaScript imports it too",
      { "src/index.ts": `export { make } from "some-sdk";\n` },
      ["--no-bundle"],
      unlisted("some-sdk"),
      add(),
    ],
    [
      "--no-bundle, and the JSX of a file",
      {
        "tsconfig.json": withOptions({ jsx: "react-jsx" }),
        "package.json": packageJson({ devDependencies: { "react": "1.0.0", "@types/react": "1.0.0" } }),
        "src/index.ts": `export { App } from "./app";\n`,
        "src/app.tsx": `export const App = () => <div />;\n`,
      },
      ["--no-bundle"],
      unlisted("react"),
      inferred(`"@types/react"`),
    ],
    [
      "export type { .. } from",
      { "src/index.ts": `export type { User } from "some-sdk";\n` },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk"),
    ],
    [
      "export type * from",
      { "src/index.ts": `export type * from "some-sdk";\n` },
      [],
      unlisted("some-sdk", `can't import what "export *" takes from`),
      howToList("some-sdk"),
    ],
    [
      "an interface that extends",
      { "src/index.ts": `import type { User } from "some-sdk";\nexport interface Admin extends User {}\n` },
      [],
      unlisted("some-sdk", `can't use what "Admin" inherits from`),
      howToList("some-sdk"),
    ],
    [
      "import()",
      { "src/index.ts": `export type Mine = import("some-sdk").User;\n` },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk"),
    ],
    [
      "two files of the package",
      { "src/index.ts": `export type { Sub } from "some-sdk/sub";\nexport type { User } from "some-sdk";\n` },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk/sub"),
    ],
    [
      "an import, and a type that is inferred from it",
      { "src/index.ts": `import type { Api } from "some-sdk";\nexport const user = (api: Api) => api.user;\n` },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk"),
    ],
    [
      "a type that is inferred from what another file imports",
      {
        "src/index.ts": `import { getApi } from "./helper";\nexport const user = getApi().user;\n`,
        "src/helper.ts": helper("some-sdk"),
      },
      [],
      unlisted("some-sdk"),
      inferred(),
    ],
    [
      `a type that is inferred from what another file imports by a name in "imports"`,
      {
        "package.json": packageJson({ imports: { "#sdk": "some-sdk" } }),
        "src/index.ts": `import { getApi } from "./helper";\nexport const user = getApi().user;\n`,
        "src/helper.ts": helper("#sdk"),
      },
      [],
      unlisted("some-sdk"),
      inferred(),
    ],
    [
      "/** @ts-ignore */ above another import of it",
      {
        "src/index.ts": `/** @ts-ignore */\nexport type { User } from "some-sdk";\nexport type { Api } from "some-sdk";\n`,
      },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk"),
    ],
    [
      "// @ts-ignore, which the declaration file does not have",
      { "src/index.ts": `// @ts-ignore\nexport type { User } from "some-sdk";\n` },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk"),
    ],
    [
      "// @ts-ignore above an import that the declaration file does not have, and a type that is inferred",
      {
        "src/index.ts": `// @ts-ignore\nimport type { Api } from "some-sdk";\nimport { getApi } from "./helper";\nconst inner: Api = getApi();\nexport const user = inner.user;\n`,
        "src/helper.ts": helper("some-sdk"),
      },
      [],
      unlisted("some-sdk"),
      inferred(),
    ],
    [
      "/* @ts-ignore */ above an import that the declaration file does not have, and a type that is inferred",
      {
        "src/index.ts": `/* @ts-ignore */\nimport type { Api } from "some-sdk";\nimport { getApi } from "./helper";\nconst inner: Api = getApi();\nexport const user = inner.user;\n`,
        "src/helper.ts": helper("some-sdk"),
      },
      [],
      unlisted("some-sdk"),
      inferred(),
    ],
    [
      "a hand-written declaration file",
      { "src/index.ts": `export type { Shape } from "./shape";\n`, "src/shape.d.ts": shape },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk"),
    ],
    [
      "paths",
      {
        "tsconfig.json": withOptions({ paths: { sdk: ["./node_modules/some-sdk/index.d.ts"] } }),
        "src/index.ts": `export type { User } from "sdk";\n`,
      },
      [],
      unlisted("some-sdk"),
      howToList("some-sdk"),
    ],
    [
      "types in @types",
      { "src/index.ts": `export type { Typed } from "typed";\n` },
      [],
      unlisted("typed"),
      howToList("typed", `"@types/typed"`),
    ],
    [
      "types in TypeScript",
      { "src/index.ts": `export type { Source } from "ts-source";\n` },
      [],
      unlisted("ts-source"),
      howToList("ts-source"),
    ],
  ])("the warning about a package that is not a dependency: %s", async (_, files, flags, warning, fix) => {
    using dir = tempDir("build-dts-unlisted-each", { ...typesOnly, ...files });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", ...flags);
    expect({
      warnings: built.stderr.match(/^warn: ".*$/gm),
      fixes: built.stderr.match(/^note: A.*$/gm),
      exitCode: built.exitCode,
    }).toEqual({ warnings: [warning], fixes: [fix], exitCode: 0 });
  });

  test.each<[string, Record<string, string>, string[], string | null]>([
    ["--packages=external", {}, ["--packages=external"], null],
    ["--external", {}, ["--external=some-sdk"], null],
    ["dependencies", { "package.json": packageJson({ dependencies: { "some-sdk": "1.0.0" } }) }, [], null],
    ["peerDependencies", { "package.json": packageJson({ peerDependencies: { "some-sdk": "1.0.0" } }) }, [], null],
    [
      "optionalDependencies",
      { "package.json": packageJson({ optionalDependencies: { "some-sdk": "1.0.0" } }) },
      [],
      null,
    ],
    [
      "@types in dependencies",
      {
        "package.json": packageJson({ dependencies: { "@types/typed": "1.0.0" } }),
        "src/index.ts": `export type { Typed } from "typed";\n`,
      },
      [],
      null,
    ],
    [
      "paths that lead to a dependency",
      {
        "tsconfig.json": withOptions({ paths: { sdk: ["./node_modules/some-sdk/index.d.ts"] } }),
        "package.json": packageJson({ dependencies: { "some-sdk": "1.0.0" } }),
        "src/index.ts": `export type { User } from "sdk";\n`,
      },
      [],
      `export type { User } from "some-sdk";\n`,
    ],
    [
      "an installed copy of the package itself",
      { "src/index.ts": `export type { Earlier } from "greeter";\n` },
      [],
      `export type { Earlier } from "greeter";\n`,
    ],
    ["/** @ts-ignore */", { "src/index.ts": `/** @ts-ignore */\nexport type { User } from "some-sdk";\n` }, [], null],
    [
      "/** @ts-ignore */, and a type that is inferred from it",
      {
        "src/index.ts": `/** @ts-ignore */\nimport type { Api } from "some-sdk";\nexport const user = (api: Api) => api.user;\n`,
      },
      [],
      `/** @ts-ignore */\nimport type { Api } from "some-sdk";\nexport declare const user: (api: Api) => import("some-sdk").User;\n`,
    ],
    [
      "/** @ts-ignore */ above an import that the declaration file does not have, and a type that is inferred",
      {
        "src/index.ts": `/** @ts-ignore */\nimport type { Api } from "some-sdk";\nimport { getApi } from "./helper";\nconst inner: Api = getApi();\nexport const user = inner.user;\n`,
        "src/helper.ts": helper("some-sdk"),
      },
      [],
      `export declare const user: import("some-sdk").User;\n`,
    ],
    [
      "a comment of many lines with /* in it and @ts-ignore at its end, and a type that is inferred",
      {
        "src/index.ts": `/**\n * Like src/*.ts\n * @ts-ignore */\nimport type { Api } from "some-sdk";\nimport { getApi } from "./helper";\nconst inner: Api = getApi();\nexport const user = inner.user;\n`,
        "src/helper.ts": helper("some-sdk"),
      },
      [],
      `export declare const user: import("some-sdk").User;\n`,
    ],
    [
      "/** @ts-ignore */ above an import of another file of the package, and a type that is inferred",
      {
        "src/index.ts": `/** @ts-ignore */\nimport type { Sub } from "some-sdk/sub";\nimport { getApi } from "./helper";\nexport const user = getApi().user;\nexport const sub: Sub = 1;\n`,
        "src/helper.ts": helper("some-sdk"),
      },
      [],
      `/** @ts-ignore */\nimport type { Sub } from "some-sdk/sub";\nexport declare const user: import("some-sdk").User;\nexport declare const sub: Sub;\n`,
    ],
    [
      "/** @ts-ignore */ above an import of many lines, and a type that is inferred",
      {
        "src/index.ts": `/** @ts-ignore */\nimport type {\n  Api,\n} from "some-sdk";\nimport { getApi } from "./helper";\nconst inner: Api = getApi();\nexport const user = inner.user;\n`,
        "src/helper.ts": helper("some-sdk"),
      },
      [],
      `export declare const user: import("some-sdk").User;\n`,
    ],
    [
      "/** @ts-ignore */ above an import of many lines",
      {
        "src/index.ts": `/** @ts-ignore */\nimport type {\n  User,\n  Api,\n} from "some-sdk";\nexport type Both = User | Api;\n`,
      },
      [],
      null,
    ],
    [
      "// @ts-ignore in a hand-written declaration file",
      { "src/index.ts": `export type { Shape } from "./shape";\n`, "src/shape.d.ts": `// @ts-ignore\n${shape}` },
      [],
      null,
    ],
    [
      "// @ts-nocheck in a hand-written declaration file",
      { "src/index.ts": `export type { Shape } from "./shape";\n`, "src/shape.d.ts": `// @ts-nocheck\n${shape}` },
      [],
      null,
    ],
    [
      "an import that the declaration file does not have",
      {
        "src/index.ts": `import type { User } from "some-sdk";\nconst inner: User = { id: 1 };\nexport const id: number = inner.id;\n`,
      },
      [],
      `export declare const id: number;\n`,
    ],
    [
      "a module that a package declares",
      {
        "tsconfig.json": withOptions({ types: ["node"] }),
        "package.json": packageJson({ devDependencies: { "@types/node": "1.0.0" } }),
        "src/index.ts": `export type { Readable } from "node:stream";\n`,
      },
      [],
      null,
    ],
    [
      "a package that only the types of a dependency import",
      {
        "package.json": packageJson({ dependencies: { listed: "1.0.0" } }),
        "src/index.ts": `import { deep } from "listed";\nexport const made = deep();\n`,
      },
      [],
      `export declare const made: import("transitive").Deep;\n`,
    ],
    [
      "a declare module that adds to a package",
      {
        "package.json": packageJson({ dependencies: { listed: "1.0.0" } }),
        "src/index.ts": `import { deep } from "listed";\ndeclare module "transitive" {\n  interface Deep {\n    b: number;\n  }\n}\nexport const made: boolean = typeof deep === "function";\n`,
      },
      [],
      `declare module "transitive" {\n    interface Deep {\n        b: number;\n    }\n}\nexport declare const made: boolean;\n// Written by bun build for greeter from ../src/index.ts\n`,
    ],
    [
      "in a declare module block",
      {
        "src/index.ts": `/// <reference path="./env.d.ts" preserve="true" />\nexport const a = 1;\n`,
        "src/env.d.ts": `declare module "virtual:user" {\n  import type { User } from "some-sdk";\n  export const user: User;\n}\n`,
      },
      [],
      null,
    ],
    [
      "a file that the types of no entry point import",
      {
        "src/index.ts": `import { one } from "./other";\nexport const two: number = one + 1;\n`,
        "src/other.ts": `export const one = 1;\nexport type { User } from "some-sdk";\n`,
      },
      [],
      null,
    ],
  ])("no warning about a package that is not a dependency: %s", async (_, files, flags, declaration) => {
    using dir = tempDir("build-dts-unlisted-quiet", { ...typesOnly, ...files });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts", ...flags);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    if (declaration !== null) expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(declaration);
  });

  test('the types of a package that "imports" names are copied, with no warning', async () => {
    using dir = tempDir("build-dts-imports-alias", {
      ...typesOnly,
      "package.json": packageJson({ imports: { "#sdk": "some-sdk" } }),
      "src/index.ts": `import type { Api } from "#sdk";\nexport const user = (api: Api) => api.user;\n`,
    });
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const read = (name: string) => readFileSync(join(String(dir), "out", name), "utf8");
    expect(read("index.d.ts")).toBe(
      `import type { Api } from "./_node_modules/some-sdk/index.js";\n` +
        `export declare const user: (api: Api) => import("./_node_modules/some-sdk/index.js").User;\n`,
    );
    expect(read("_node_modules/some-sdk/index.d.ts")).toBe(typesOnly["node_modules/some-sdk/index.d.ts"]);
  });

  test("the warning names a package that is linked into node_modules, and the @types package of one", async () => {
    const store = "node_modules/.bun";
    using dir = tempDir("build-dts-unlisted-linked", {
      ...project,
      [`${store}/some-sdk@1.0.0/node_modules/some-sdk/package.json`]: typesOnly["node_modules/some-sdk/package.json"],
      [`${store}/some-sdk@1.0.0/node_modules/some-sdk/index.d.ts`]: typesOnly["node_modules/some-sdk/index.d.ts"],
      [`${store}/@types+typed@1.0.0/node_modules/@types/typed/package.json`]:
        typesOnly["node_modules/@types/typed/package.json"],
      [`${store}/@types+typed@1.0.0/node_modules/@types/typed/index.d.ts`]:
        typesOnly["node_modules/@types/typed/index.d.ts"],
      "node_modules/@types/.keep": "",
      "src/index.ts": `export type { User } from "some-sdk";\nexport type { Typed } from "typed";\n`,
    });
    const linked = (name: string, stored: string) =>
      symlinkSync(
        join(String(dir), store, stored, "node_modules", name),
        join(String(dir), "node_modules", name),
        "junction",
      );
    linked("some-sdk", "some-sdk@1.0.0");
    linked("@types/typed", "@types+typed@1.0.0");
    const built = await bun(String(dir), "build", "./src/index.ts", "--outdir", "out", "--dts");
    expect({
      warnings: built.stderr.match(/^warn: ".*$/gm),
      fixes: built.stderr.match(/^note: A.*$/gm),
      exitCode: built.exitCode,
    }).toEqual({
      warnings: [unlisted("some-sdk"), unlisted("typed")],
      fixes: [howToList("some-sdk"), howToList("typed", `"@types/typed"`)],
      exitCode: 0,
    });
    expect(readFileSync(join(String(dir), "out/index.d.ts"), "utf8")).toBe(
      `export type { User } from "some-sdk";\nexport type { Typed } from "typed";\n`,
    );
  });

  test.each([
    [`a package that it lists`, { dependencies: { "some-sdk": "1.0.0" } }, null],
    [`a package that it does not list`, {}, [unlisted("some-sdk")]],
  ])(
    "a package has the code of another one of its workspace, which imports the types of %s",
    async (_, fields, warnings) => {
      const manifest = (name: string, rest: object) => JSON.stringify({ name, version: "1.0.0", ...rest });
      using dir = tempDir("build-dts-unlisted-workspace", {
        "package.json": JSON.stringify({ name: "workspace", private: true, workspaces: ["packages/*"] }),
        "node_modules/some-sdk/package.json": typesOnly["node_modules/some-sdk/package.json"],
        "node_modules/some-sdk/index.d.ts": typesOnly["node_modules/some-sdk/index.d.ts"],
        "node_modules/@acme/.keep": "",
        "packages/published/package.json": manifest("@acme/published", fields),
        "packages/published/tsconfig.json": project["tsconfig.json"],
        "packages/published/src/index.ts": `export { getUser } from "@acme/inner";\n`,
        "packages/inner/package.json": manifest("@acme/inner", {
          private: true,
          exports: "./src/index.ts",
          devDependencies: { "some-sdk": "1.0.0" },
        }),
        "packages/inner/src/index.ts": typesOnly["src/index.ts"],
      });
      symlinkSync(join(String(dir), "packages/inner"), join(String(dir), "node_modules/@acme/inner"), "junction");
      const published = join(String(dir), "packages/published");
      const built = await bun(published, "build", "./src/index.ts", "--outdir", "out", "--dts");
      expect({ warnings: built.stderr.match(/^warn: ".*$/gm), exitCode: built.exitCode }).toEqual({
        warnings,
        exitCode: 0,
      });
    },
  );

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
