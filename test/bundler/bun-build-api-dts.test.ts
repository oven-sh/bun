import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { basename, join } from "path";

const project = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", target: "esnext", types: [] },
  }),
  "src/index.ts": `import { join } from "./join";
export interface Options {
  name: string;
  times: number;
}
export function greet(options: Options): string {
  return join("hello", options.name).repeat(options.times);
}
export { join };
`,
  "src/join.ts": `export function join(first: string, second: string): string {
  return first + " " + second;
}
`,
};

const WRITTEN = ["index.aot.ts", "index.d.ts", "index.js", "join.d.ts"];
const filesIn = (folder: string) => readdirSync(folder, { recursive: true }).map(String).sort();
const described = (root: string, outputs: Bun.BuildArtifact[]) =>
  outputs
    .map(({ path, kind, loader }) => [path.replace(root, "").replaceAll("\\", "/").replace(/^\.\//, ""), kind, loader])
    .sort();

describe("Bun.build({ dts: true })", () => {
  test("writes the bundle, its declaration files and the bundle with its types kept to outdir", async () => {
    using dir = tempDir("build-api-dts", project);
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "out"),
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
    });
    expect(built.logs).toEqual([]);
    expect(filesIn(join(root, "out"))).toEqual(WRITTEN);
    expect(described(root, built.outputs)).toEqual([
      ["/out/index.aot.ts", "aot-source", "ts"],
      ["/out/index.d.ts", "declaration", "ts"],
      ["/out/index.js", "entry-point", "ts"],
      ["/out/join.d.ts", "declaration", "ts"],
    ]);
    for (const output of built.outputs) expect(await output.text()).toBe(readFileSync(output.path, "utf8"));
    const read = (name: string) => readFileSync(join(root, "out", name), "utf8");
    expect(read("index.d.ts")).toBe(`import { join } from "./join.js";
export interface Options {
    name: string;
    times: number;
}
export declare function greet(options: Options): string;
export { join };
`);
    expect(read("index.aot.ts")).toContain("function greet(options: Options): string {");
    expect(read("index.aot.ts")).toContain("function join(first: string, second: string): string {");
    expect(read("index.js")).toContain("function greet(options) {");
    expect(read("index.js")).not.toContain("debugId");
    const plain = await Bun.build({ entrypoints: [join(root, "src/index.ts")], tsconfig: join(root, "tsconfig.json") });
    expect(read("index.js")).toBe(await plain.outputs[0].text());
  });

  test("without outdir, the files are in outputs and nothing is written", async () => {
    using dir = tempDir("build-api-dts-memory", project);
    const root = String(dir);
    const before = filesIn(root);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
    });
    expect(built.logs).toEqual([]);
    expect(described(root, built.outputs)).toEqual([
      ["index.aot.ts", "aot-source", "ts"],
      ["index.d.ts", "declaration", "ts"],
      ["index.js", "entry-point", "ts"],
      ["join.d.ts", "declaration", "ts"],
    ]);
    const typed = built.outputs.find(output => output.path.endsWith("index.aot.ts"))!;
    expect(await typed.text()).toContain("function greet(options: Options): string {");
    expect(filesIn(root)).toEqual(before);
  });

  test.each(["out", undefined])("outdir %p: a variable that only the types have is not exported", async outdir => {
    using dir = tempDir("build-api-dts-temporary", {
      ...project,
      "src/index.ts": `export function one() {}\nconst a = 1, b = 2;\none.a = a;\none.b = b + 1;\n`,
    });
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: outdir && join(root, outdir),
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
    });
    const declarations = built.outputs.find(output => output.path.endsWith("index.d.ts"))!;
    expect(await declarations.text()).toContain(`    export { a };\n    var _a: number;\n    export { _a as b };\n`);
  });

  test("a source map that was asked for is kept", async () => {
    using dir = tempDir("build-api-dts-sourcemap", project);
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "out"),
      tsconfig: join(root, "tsconfig.json"),
      sourcemap: "external",
      dts: true,
    });
    expect(built.logs).toEqual([]);
    expect(filesIn(join(root, "out"))).toEqual([...WRITTEN, "index.js.map"].sort());
  });

  // Two modules declare `helper`, so the bundle renames one of them. Only a source map for other tools has `names`,
  // and only that one follows the `sourceMappingURL` comment of dep.js.
  const withSourceMaps = {
    "tsconfig.json": project["tsconfig.json"],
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

  test("a stylesheet gets the source map that it gets without dts", async () => {
    using dir = tempDir("build-api-dts-css-sourcemap", withSourceMaps);
    const root = String(dir);
    const build = (outdir: string, options: Partial<Bun.BuildConfig>) =>
      Bun.build({
        entrypoints: ["src/index.ts", "src/pa#ge.css", "src/mapped.css"].map(path => join(root, path)),
        outdir: join(root, outdir),
        tsconfig: join(root, "tsconfig.json"),
        ...options,
      });
    const sourceMaps = { sourcemap: "linked", inputSourcemaps: true } as const;
    const plain = await build("plain", sourceMaps);
    const built = await build("out", { ...sourceMaps, dts: true });
    const withoutSourceMaps = await build("typed", { dts: true });
    expect({ plain: plain.logs, built: built.logs, withoutSourceMaps: withoutSourceMaps.logs }).toEqual({
      plain: [],
      built: [],
      withoutSourceMaps: [],
    });
    const typed = ["a.d.ts", "b.d.ts", "index.aot.ts", "index.d.ts", "index.js", "mapped.css", "pa#ge.css"];
    expect(filesIn(join(root, "typed"))).toEqual(typed);
    expect(withoutSourceMaps.outputs.map(output => output.kind)).not.toContain("sourcemap");
    expect(filesIn(join(root, "out"))).toEqual([...typed, "index.js.map", "mapped.css.map", "pa#ge.css.map"].sort());
    const read = (name: string) => readFileSync(join(root, name), "utf8");
    for (const name of ["pa#ge.css", "pa#ge.css.map", "mapped.css", "mapped.css.map"]) {
      expect({ name, text: read(`out/${name}`) }).toEqual({ name, text: read(`plain/${name}`) });
    }
    expect(JSON.parse(read("out/pa#ge.css.map")).sources).toEqual(["../src/pa%23ge.css"]);
    expect(JSON.parse(read("out/mapped.css.map")).sources).toEqual(["../src/mapped.scss"]);
    expect(read("out/pa#ge.css")).toContain("/*# sourceMappingURL=pa%23ge.css.map */");
    // The .aot.ts file is made from the source map of the JavaScript, whether it was asked for or not.
    const withoutComments = (text: string) => text.replace(/^\/\/# (debugId|sourceMappingURL)=.*\n/gm, "").trimEnd();
    expect(withoutComments(read("out/index.aot.ts"))).toBe(withoutComments(read("typed/index.aot.ts")));
  });

  test.each<[string, string, Partial<Bun.BuildConfig>, string[]]>([
    ["format: cjs", "src/index.ts", { format: "cjs", sourcemap: "external" }, ["a format other than esm"]],
    ["format: iife", "src/index.ts", { format: "iife", sourcemap: "external" }, ["a format other than esm"]],
    ["sourcemap: inline", "src/index.ts", { sourcemap: "inline" }, ["an inline source map"]],
    ["sourcemap: external", "src/index.js", { sourcemap: "external" }, []],
  ])(
    "%s, %s: the source map of a bundle without an .aot.ts file is for other tools",
    async (_, entry, options, skippedFor) => {
      using dir = tempDir("build-api-dts-skipped-sourcemap", withSourceMaps);
      const root = String(dir);
      const built = await Bun.build({
        entrypoints: [join(root, entry)],
        outdir: join(root, "out"),
        tsconfig: join(root, "tsconfig.json"),
        inputSourcemaps: true,
        dts: true,
        ...options,
      });
      expect(built.logs.map(log => log.message)).toEqual(
        skippedFor.map(
          option =>
            `the .aot.ts files that --aot compiles a package from are left out: they do not support ${option} yet`,
        ),
      );
      const inline = readFileSync(join(root, "out/index.js"), "utf8").match(
        /^\/\/# sourceMappingURL=data:application\/json;base64,(.+)$/m,
      );
      const map = JSON.parse(
        options.sourcemap === "inline"
          ? Buffer.from(inline![1], "base64").toString()
          : readFileSync(join(root, "out/index.js.map"), "utf8"),
      );
      expect({ names: map.names, followsInputSourceMap: map.sources.includes("../src/dep.source.js") }).toEqual({
        names: ["helper"],
        followsInputSourceMap: true,
      });
      expect(filesIn(join(root, "out"))).not.toContain("index.aot.ts");
    },
  );

  test("a type error fails the build", async () => {
    using dir = tempDir("build-api-dts-error", {
      ...project,
      "src/join.ts": project["src/join.ts"].replace("): string", "): number"),
    });
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "out"),
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
      throw: false,
    });
    expect(built.success).toBe(false);
    expect(built.logs.map(log => log.message).join("\n")).toContain("TS2322");
    expect(filesIn(root)).not.toContain("out");
  });

  test("minify: the declaration files, and a warning about the rest", async () => {
    using dir = tempDir("build-api-dts-minify", project);
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "out"),
      tsconfig: join(root, "tsconfig.json"),
      minify: true,
      dts: true,
    });
    expect(built.logs.map(log => [log.level, log.message])).toEqual([
      [
        "warn",
        "the .aot.ts files that --aot compiles a package from are left out: they do not support minify.identifiers yet",
      ],
    ]);
    expect(filesIn(join(root, "out"))).toEqual(["index.d.ts", "index.js", "join.d.ts"]);
  });

  test("a warning about an import that has no types", async () => {
    using dir = tempDir("build-api-dts-untyped", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": `// @ts-expect-error\nexport { a } from "./legacy.js";\n`,
      "src/legacy.js": `export const a = 1;\n`,
    });
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "out"),
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
    });
    expect(built.logs.map(log => [log.level, log.message])).toEqual([
      ["warn", `"./legacy.js" has no types, so your users get "any" for it`],
    ]);
    expect(readFileSync(join(root, "out/index.d.ts"), "utf8")).toBe(`export { a } from "./legacy.js";\n`);
  });

  test("minify.syntax and minify.whitespace: every file", async () => {
    using dir = tempDir("build-api-dts-minify-syntax", project);
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "out"),
      tsconfig: join(root, "tsconfig.json"),
      minify: { syntax: true, whitespace: true },
      dts: true,
    });
    expect(built.logs).toEqual([]);
    expect(filesIn(join(root, "out"))).toContain("index.aot.ts");
  });

  test.each([
    [{ format: "cjs" }, "a format other than esm"],
    [{ sourcemap: "inline" }, "an inline source map"],
  ] as const)("%j: the declaration files, and a warning about the rest", async (options, named) => {
    using dir = tempDir("build-api-dts-left-out", project);
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      outdir: join(root, "out"),
      tsconfig: join(root, "tsconfig.json"),
      ...options,
      dts: true,
    });
    expect(built.logs.map(log => [log.level, log.message])).toEqual([
      ["warn", `the .aot.ts files that --aot compiles a package from are left out: they do not support ${named} yet`],
    ]);
    expect(filesIn(join(root, "out"))).toEqual(["index.d.ts", "index.js", "join.d.ts"]);
  });

  describe("dts: { aot: false }", () => {
    const build = (root: string, options: Partial<Bun.BuildConfig>) =>
      Bun.build({
        entrypoints: [join(root, "src/index.ts")],
        tsconfig: join(root, "tsconfig.json"),
        ...options,
      });
    const texts = (root: string, outputs: Bun.BuildArtifact[]) =>
      Promise.all(outputs.map(async output => [output.path.replace(root, ""), await output.text()]));

    test("writes the bundle and its declaration files to outdir", async () => {
      using dir = tempDir("build-api-dts-only", project);
      const root = String(dir);
      const built = await build(root, { outdir: join(root, "out"), dts: { aot: false } });
      expect(built.logs).toEqual([]);
      expect(filesIn(join(root, "out"))).toEqual(["index.d.ts", "index.js", "join.d.ts"]);
      expect(described(root, built.outputs)).toEqual([
        ["/out/index.d.ts", "declaration", "ts"],
        ["/out/index.js", "entry-point", "ts"],
        ["/out/join.d.ts", "declaration", "ts"],
      ]);

      // Every file is the one that `dts: true` writes.
      const all = await build(root, { outdir: join(root, "all"), dts: true });
      const withoutTyped = all.outputs.filter(output => output.kind !== "aot-source");
      expect(await texts(join(root, "out"), built.outputs)).toEqual(await texts(join(root, "all"), withoutTyped));
    });

    test("without outdir, the files are in outputs and nothing is written", async () => {
      using dir = tempDir("build-api-dts-only-memory", project);
      const root = String(dir);
      const before = filesIn(root);
      const built = await build(root, { dts: { aot: false } });
      expect(built.logs).toEqual([]);
      expect(described(root, built.outputs)).toEqual([
        ["index.d.ts", "declaration", "ts"],
        ["index.js", "entry-point", "ts"],
        ["join.d.ts", "declaration", "ts"],
      ]);
      expect(filesIn(root)).toEqual(before);
    });

    test.each([
      [{ minify: true }, ["index.d.ts", "index.js", "join.d.ts"]],
      [{ format: "cjs" }, ["index.d.ts", "index.js", "join.d.ts"]],
      [{ sourcemap: "inline" }, ["index.d.ts", "index.js", "join.d.ts"]],
      [{ sourcemap: "external" }, ["index.d.ts", "index.js", "index.js.map", "join.d.ts"]],
    ] as const)("%j: no warning, and a source map that was asked for is kept", async (options, written) => {
      using dir = tempDir("build-api-dts-only-options", project);
      const root = String(dir);
      const built = await build(root, { outdir: join(root, "out"), ...options, dts: { aot: false } });
      expect(built.logs).toEqual([]);
      expect(filesIn(join(root, "out"))).toEqual([...written]);
    });

    test.each([{ aot: true }, { aot: undefined }, {}])("dts: %j writes every file", async dts => {
      using dir = tempDir("build-api-dts-object", project);
      const root = String(dir);
      const built = await build(root, { outdir: join(root, "out"), dts });
      expect(built.logs).toEqual([]);
      expect(filesIn(join(root, "out"))).toEqual(WRITTEN);
    });

    test("a build with the .aot.ts files after one without them writes the same files as alone", async () => {
      using dir = tempDir("build-api-dts-only-then-all", project);
      const root = String(dir);
      const alone = await build(root, { outdir: join(root, "alone"), dts: true });
      await build(root, { outdir: join(root, "only"), dts: { aot: false } });
      const after = await build(root, { outdir: join(root, "after"), dts: true });
      expect(after.logs).toEqual([]);
      expect(filesIn(join(root, "after"))).toEqual(WRITTEN);
      expect(await texts(join(root, "after"), after.outputs)).toEqual(await texts(join(root, "alone"), alone.outputs));
    });

    test("aot must be a boolean", () => {
      // @ts-expect-error
      expect(() => Bun.build({ entrypoints: ["./index.ts"], dts: { aot: 1 } })).toThrow(
        'The "aot" property must be of type boolean, got number',
      );
    });
  });

  test("two builds at once keep their files apart", async () => {
    using dir = tempDir("build-api-dts-twice", {
      ...Object.fromEntries(Object.entries(project).map(([path, text]) => ["a/" + path, text])),
      "b/tsconfig.json": project["tsconfig.json"],
      "b/src/index.ts": `export const other: number = 1;\n`,
    });
    const root = String(dir);
    const build = (name: string) =>
      Bun.build({
        entrypoints: [join(root, name, "src/index.ts")],
        outdir: join(root, name, "out"),
        tsconfig: join(root, name, "tsconfig.json"),
        dts: true,
      });
    const [a, b] = await Promise.all([build("a"), build("b")]);
    expect([a.logs, b.logs]).toEqual([[], []]);
    expect(filesIn(join(root, "a/out"))).toEqual(WRITTEN);
    expect(filesIn(join(root, "b/out"))).toEqual(WRITTEN.filter(path => path !== "join.d.ts"));
    expect(readFileSync(join(root, "b/out/index.d.ts"), "utf8")).toBe("export declare const other: number;\n");
  });

  async function runIn(cwd: string, script: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  // For these types the build reads the declaration files that it has just emitted.
  describe.concurrent("a type that comes from a value", () => {
    const cases: Record<string, { sources: Record<string, string>; written: Record<string, string> }> = {
      "typeof an array in another module": {
        sources: {
          "other.ts": `export const X = [1];\nexport type T = typeof X;\n`,
          "index.ts": `import type { T } from "./other";\nexport type D = T;\n`,
        },
        written: {
          "index.aot.ts": `type D = T;\ntype T = typeof X;\ndeclare const X: number[];\nexport type { D };\nexport {};\n`,
          "index.d.ts": `import type { T } from "./other.js";\nexport type D = T;\n`,
          "other.d.ts": `export declare const X: number[];\nexport type T = typeof X;\n`,
        },
      },
      "keyof typeof an imported object": {
        sources: {
          "other.ts": `export const X = { a: 1 } as const;\n`,
          "index.ts": `import { type X } from "./other";\nexport type D = keyof typeof X;\n`,
        },
        written: {
          "index.aot.ts": `type D = keyof typeof X;\ndeclare const X: {\n    readonly a: 1;\n};\nexport type { D };\nexport {};\n`,
          "index.d.ts": `import { type X } from "./other.js";\nexport type D = keyof typeof X;\n`,
          "other.d.ts": `export declare const X: {\n    readonly a: 1;\n};\n`,
        },
      },
      "a class in another module": {
        sources: {
          "other.ts": `export class Raw {}\n`,
          "index.ts": `import type { Raw } from "./other";\nexport type X = Raw;\n`,
        },
        written: {
          "index.aot.ts": `type X = Raw;\ndeclare class Raw {\n}\nexport type { X };\nexport {};\n`,
          "index.d.ts": `import type { Raw } from "./other.js";\nexport type X = Raw;\n`,
          "other.d.ts": `export declare class Raw {\n}\n`,
        },
      },
      "a class that is not exported": {
        sources: { "index.ts": `class Raw {}\nexport type X = Raw;\n` },
        written: {
          "index.aot.ts": `type X = Raw;\ndeclare class Raw {\n}\nexport type { X };\nexport {};\n`,
          "index.d.ts": `declare class Raw {\n}\nexport type X = Raw;\nexport {};\n`,
        },
      },
      "what an imported function returns": {
        sources: {
          "other.ts": `export async function open() {\n  return { id: 1 };\n}\n`,
          "index.ts": `import type { open } from "./other";\nexport type Page = Awaited<ReturnType<typeof open>>;\n`,
        },
        written: {
          "index.aot.ts": `type Page = Awaited<ReturnType<typeof open>>;\ndeclare function open(): Promise<{\n    id: number;\n}>;\nexport type { Page };\nexport {};\n`,
          "index.d.ts": `import type { open } from "./other.js";\nexport type Page = Awaited<ReturnType<typeof open>>;\n`,
          "other.d.ts": `export declare function open(): Promise<{\n    id: number;\n}>;\n`,
        },
      },
    };

    const { compilerOptions } = JSON.parse(project["tsconfig.json"]);
    describe.each([
      ["without a tsconfig.json", {}],
      [
        "with skipLibCheck",
        { "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, skipLibCheck: true } }) },
      ],
      [
        "beside a declaration file that nothing imports",
        { "tsconfig.json": project["tsconfig.json"], "globals.d.ts": `declare const unrelated: number;\n` },
      ],
    ])("%s", (_, config) => {
      test.each(Object.entries(cases))("%s", async (_, { sources, written }) => {
        using dir = tempDir("build-api-dts-value", { ...sources, ...config });
        const build = `await Bun.build({ entrypoints: ["./index.ts"], outdir: "out", dts: true })`;
        expect(await runIn(String(dir), build)).toEqual({ stdout: "", stderr: "", exitCode: 0 });
        const out = join(String(dir), "out");
        const typed = filesIn(out).filter(name => name.endsWith(".ts"));
        expect(Object.fromEntries(typed.map(name => [name, readFileSync(join(out, name), "utf8")]))).toEqual(written);
      });
    });
  });

  test.concurrent("a type that is nested as deep as the check takes is in the bundle with its types kept", async () => {
    const compilerOptions = { strict: true, lib: ["es5"] };
    using dir = tempDir("build-api-dts-nested", {
      "package.json": JSON.stringify({ compilerOptions }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, types: [], skipLibCheck: true } }),
    });
    // The limit depends on the size of the frames in this build.
    const { stdout, stderr, exitCode } = await runIn(
      String(dir),
      `const nested = depth => Buffer.alloc(depth, "(") + "1" + Buffer.alloc(depth, ")");
      async function build(depth, option) {
        await Bun.write("index.ts", "export type T = " + nested(depth) + ";");
        return Bun.build({ entrypoints: ["./index.ts"], throw: false, [option]: true });
      }
      let limit = 0;
      for (let step = 1 << 17; step >= 1; step /= 2) if ((await build(limit + step, "check")).success) limit += step;
      for (const depth of [limit, limit + 1]) {
        const { outputs, logs } = await build(depth, "dts");
        const typed = await outputs.find(output => output.kind === "aot-source")?.text();
        console.log(typed?.includes(nested(depth)), "[" + logs + "]");
      }`,
    );
    expect({ stdout: normalizeBunSnapshot(stdout, dir), stderr, exitCode }).toEqual({
      stdout: `true []\nundefined [BuildMessage: the code in <dir>/index.ts is nested too deeply: errors in this file may be missing.]`,
      stderr: "",
      exitCode: 0,
    });
  });

  test("a module that a plugin makes is described under a name that every system takes", async () => {
    using dir = tempDir("build-api-dts-plugin", {
      "tsconfig.json": project["tsconfig.json"],
      "src/index.ts": `export { made } from "virtual:made";\n`,
      "src/virtual.d.ts": `declare module "virtual:*" {\n  export const made: number;\n}\n`,
    });
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
      plugins: [
        {
          name: "virtual",
          setup(build) {
            build.onResolve({ filter: /^virtual:/ }, ({ path }) => ({ path, namespace: "virtual" }));
            build.onLoad({ filter: /./, namespace: "virtual" }, () => ({ contents: "export const made = 1;" }));
          },
        },
      ],
    });
    const declarations = built.outputs.filter(output => output.path.endsWith(".d.ts"));
    const texts = declarations.map(async output => [basename(output.path), await output.text()]);
    expect(Object.fromEntries(await Promise.all(texts))).toEqual({
      "index.d.ts": `export { made } from "./virtual__.js";\n`,
      "virtual__.d.ts": `export const made: number;\nexport {};\n`,
    });
  });

  test("what a plugin leaves out of the bundle keeps its name", async () => {
    const { compilerOptions } = JSON.parse(project["tsconfig.json"]);
    using dir = tempDir("build-api-dts-plugin-external", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          ...compilerOptions,
          paths: { dependency: ["./src/dependency.d.ts"], own: ["./src/own.ts"] },
        },
      }),
      "src/index.ts": `export { a } from "dependency";\nexport { b } from "own";\n`,
      "src/dependency.d.ts": `export declare const a: number;\n`,
      "src/own.ts": `export const b = 1;\n`,
    });
    const root = String(dir);
    const built = await Bun.build({
      entrypoints: [join(root, "src/index.ts")],
      tsconfig: join(root, "tsconfig.json"),
      dts: true,
      plugins: [
        {
          name: "external",
          setup(build) {
            build.onResolve({ filter: /^dependency$/ }, ({ path }) => ({ path, external: true }));
          },
        },
      ],
    });
    const declarations = built.outputs.find(output => basename(output.path) === "index.d.ts")!;
    expect(await declarations.text()).toBe(`export { a } from "dependency";\nexport { b } from "./own.js";\n`);
  });

  test("an entry point in files can have a relative path", async () => {
    using dir = tempDir("build-api-dts-files", {
      "build.ts": `import { basename } from "path";
      const built = await Bun.build({
        entrypoints: ["./virtual/index.js"],
        files: { "./virtual/index.js": "function a() {}\\na.b = 1;\\nmodule.exports = a;\\n" },
        format: "cjs",
        target: "node",
        dts: true,
      });
      const [javascript, ...rest] = built.outputs;
      console.log((await javascript.text()).trimEnd().split("\\n").at(-1), ...rest.map(it => basename(it.path)));`,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "build.ts"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "0 && (exports.b = null); index.d.ts\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["a.conf", `declare const value: {\n    a: number;\n};\nexport = value;\n`],
    ["a.ts", `export declare const a = "written";\n`],
  ])("a plugin makes data of %s", async (entryPoint, types) => {
    using dir = tempDir("build-api-dts-data", {
      "tsconfig.json": project["tsconfig.json"],
      [entryPoint]: `export const a = "written";\n`,
    });
    const built = await Bun.build({
      entrypoints: [join(String(dir), entryPoint)],
      format: "cjs",
      dts: true,
      plugins: [
        {
          name: "data",
          setup: build => void build.onLoad({ filter: /./ }, () => ({ contents: "a: 1", loader: "yaml" })),
        },
      ],
    });
    expect(await built.outputs.find(it => it.path.endsWith("a.d.ts"))?.text()).toBe(types);
  });

  test("cannot be used with compile", () => {
    expect(() => Bun.build({ entrypoints: ["./index.ts"], compile: true, dts: true })).toThrow(
      "dts cannot be used with compile",
    );
  });
});
