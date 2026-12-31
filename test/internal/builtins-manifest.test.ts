import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunExe, isDebug, tempDir } from "harness";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync } from "node:fs";
import { join, relative } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import {
  type EngineFunctions,
  findModuleHeldInPart,
  functionFiles,
  functionIds,
  helperModules,
  locate,
  moduleList,
  sourceFiles,
  specifierOf,
} from "../../src/codegen/builtins-manifest-model";
import { declarationsWithoutComments, withoutCommentText } from "../../src/codegen/without-comment-text";
import { run } from "../aot/harness/run";

const root = join(import.meta.dir, "..", "..");
const textsForTheCompiler = readdirSync(join(root, "src", "js", "ahead-of-time"), {
  recursive: true,
  withFileTypes: true,
})
  .filter(entry => entry.isFile())
  .map(entry =>
    relative(join(root, "src", "js", "ahead-of-time"), join(entry.parentPath, entry.name)).replaceAll("\\", "/"),
  );
const script = join(root, "src", "codegen", "builtins-manifest.ts");
const transpiler = new Bun.Transpiler({ loader: "ts" });
/** Whether `text` is the program in `file`, with nothing at another line or column. */
function isCodeOf(text: string, file: string) {
  const source = readFileSync(file, "utf8");
  const [lines, sourceLines] = [text.split("\n"), source.split("\n")];
  const isBlanked = (line: string, i: number) =>
    sourceLines[i].startsWith(line) ||
    [...line.matchAll(/\S+/g)].every(it => sourceLines[i].startsWith(it[0], it.index));
  return (
    lines.length === sourceLines.length &&
    lines.every(isBlanked) &&
    transpiler.transformSync(text) === transpiler.transformSync(source) &&
    (isDebug || text === withoutCommentText(file, source))
  );
}
// A debug build takes seconds to load the script and to compress the archive.
const generatorTimeout = 120_000;
// A debug build takes minutes to run TypeScript's parser over the sources.
const runtime = (isDebug && Bun.which("bun")) || bunExe();

async function bun(...args: string[]) {
  const { stdout, stderr, exitCode } = await run([runtime, ...args], root);
  return { stdout, stderr, exitCode };
}

function expectSuccess({ stderr, exitCode }: { stderr: string; exitCode: number }) {
  expect({ exitCode, stderr: exitCode === 0 ? "" : stderr }).toEqual({ exitCode: 0, stderr: "" });
}

const engineFunctions: EngineFunctions = {
  files: [
    { name: "A.js", text: "function first() {}\n" },
    { name: "notes.txt", text: "" },
  ],
  functions: [{ id: 7, file: "A.js", name: "first", exportName: "first" }],
};

// What `bun run` evaluates for node/os.ts. The other modules have an empty text.
const evaluatedText = readFileSync(join(root, "src", "js", "node", "os.ts"), "latin1").replaceAll("const ", "let ");

function createEvaluatedModules() {
  const [header, record] = [48, 24];
  const section = Buffer.alloc(header + sourceFiles.length * record + evaluatedText.length);
  [sourceFiles.length, header, 0, 0, header + sourceFiles.length * record, evaluatedText.length].forEach(
    (value, index) => section.writeUInt32LE(value, 16 + index * 4),
  );
  section.writeUInt32LE(evaluatedText.length, header + sourceFiles.indexOf("node/os.ts") * record + 20);
  section.write(evaluatedText, header + sourceFiles.length * record, "latin1");
  return section;
}

function createFixture(engine: EngineFunctions = engineFunctions) {
  const dir = tempDir("builtins-manifest", {
    "evaluated_modules.bin": createEvaluatedModules(),
    "aot_engine_functions.json": JSON.stringify(engine),
    "runtime.out.js": "var a=()=>1;export{a as __name};",
  });
  const file = (name: string) => join(String(dir), name);
  return {
    file,
    manifest: file("builtins.manifest"),
    archive: file("builtin_sources.bin"),
    engineFlag: `--engine-functions=${file("aot_engine_functions.json")}`,
    otherFlags: [
      `--manifest=${file("builtins.manifest")}`,
      `--archive=${file("builtin_sources.bin")}`,
      "--platform=linux",
      "--arch=x64",
      `--bundled-helpers=${file("runtime.out.js")}`,
      `--evaluated-modules=${file("evaluated_modules.bin")}`,
    ],
    [Symbol.dispose]: () => dir[Symbol.dispose](),
  };
}

function readArchive(file: string) {
  const bytes = readFileSync(file);
  const files = bytes.subarray(4 + bytes.readUInt32LE(0));
  const records = zstdDecompressSync(bytes.subarray(4, 4 + bytes.readUInt32LE(0)));
  const frames = new Map<string, { frame: Buffer; module: number; text: () => Buffer }>();
  for (let record = 0; record < records.length; record += 76) {
    const name = records.toString("latin1", record + 1, record + 1 + records[record]);
    const offset = records.readUInt32LE(record + 64);
    const frame = files.subarray(offset, offset + records.readUInt32LE(record + 68));
    const module = records.readUInt32LE(record + 72) - 1;
    const dictionary = () =>
      name.startsWith("first-texts/")
        ? frames.get(name.slice("first-texts/".length))!.text()
        : sourceFiles[module] === "node/os.ts"
          ? Buffer.from(evaluatedText, "latin1")
          : undefined;
    frames.set(name, { frame, module, text: () => zstdDecompressSync(frame, { dictionary: dictionary() }) });
  }
  return { names: [...frames.keys()], read: (name: string) => frames.get(name)!.text().toString(), frames };
}

describe("builtins-manifest.ts", () => {
  let fixture: ReturnType<typeof createFixture>;
  let records: string[][];

  beforeAll(async () => {
    fixture = createFixture();
    const { manifest, engineFlag, otherFlags } = fixture;
    expectSuccess(await bun("run", script, engineFlag, ...otherFlags));
    const lines = readFileSync(manifest, "utf8").trimEnd().split("\n");
    records = lines.map(line => line.split("\t"));
  }, generatorTimeout);

  afterAll(() => fixture[Symbol.dispose]());

  test("the manifest has format 6 and its eight record kinds", () => {
    expect(records[0]).toEqual(["bun-builtins-manifest", "6"]);
    expect([...new Set(records.slice(1).map(([kind]) => kind))]).toEqual([
      "define",
      "native",
      "module",
      "functions",
      "function",
      "declarations",
      "declares-for-every-file",
      "part",
    ]);
    expect(records).toContainEqual(["part", "internal/validate_function.ts", "internal/validators.ts"]);
  });

  test("a module is compressed as what follows on the text that is evaluated for it", () => {
    const { read, frames } = readArchive(fixture.archive);
    for (const [id, file] of sourceFiles.entries()) expect([file, frames.get(file)!.module]).toEqual([file, id]);
    expect(frames.get("manifest")!.module).toBe(-1);
    const file = join(root, "src", "js", "node", "os.ts");
    const text = withoutCommentText(file, readFileSync(file, "utf8"));
    expect(read("node/os.ts")).toBe(text);
    expect(frames.get("node/os.ts")!.frame.length).toBeLessThan(text.length / 20);
    expect(() => zstdDecompressSync(frames.get("node/os.ts")!.frame)).toThrow();
  });

  test("the defines are those of a release build for the target", () => {
    expect(records).toContainEqual(["define", "IS_BUN_DEVELOPMENT", "false"]);
    expect(records).toContainEqual(["define", "process.env.NODE_ENV", '"production"']);
    const defines = records.filter(([kind]) => kind === "define");
    for (const [, , json] of defines) expect(() => JSON.parse(json)).not.toThrow();
    expect(records).toContainEqual(["define", "process.platform", '"linux"']);
    expect(records).toContainEqual(["define", "process.arch", '"x64"']);
  });

  test("the names that mean what Bun began with are listed, the classes also as members of globalThis", () => {
    expect(records).toContainEqual(["native", "setTimeout", "name"]);
    expect(records).toContainEqual(["native", "queueMicrotask", "name"]);
    expect(records).toContainEqual(["native", "Blob", "name-or-member"]);
    expect(records).toContainEqual(["native", "URL", "name-or-member"]);
    expect(records.filter(([kind, name]) => kind === "native" && ["Array", "Bun", "process"].includes(name))).toEqual(
      [],
    );
  });

  test("module ids ascend from 0 without a gap", () => {
    const modules = records.filter(([kind]) => kind === "module");
    expect(modules.map(([, id]) => Number(id))).toEqual(Array.from(modules, (_, id) => id));
    expect(modules.length).toBe(moduleList.length + helperModules.length);
    expect(Object.fromEntries(modules.map(([, , path, specifier]) => [specifier, path]))).toMatchObject({
      "node:fs": "node/fs.ts",
      ws: "thirdparty/ws.ts",
      "@vercel/fetch": "thirdparty/vercel_fetch.js",
      "bun:wrap": "runtime.out.js",
      "bun:main": "runtime.main.js",
      "node:buffer": "-",
    });
  });

  test("the engine's function files come from the list of its files", () => {
    const files = records.filter(([kind]) => kind === "functions").map(([, file]) => file);
    expect(files.filter(file => file.startsWith("engine/"))).toEqual(["engine/A.js"]);
    expect(files).toContain("builtins/Fifo.ts");
    expect(records).toContainEqual(["function", "7", "engine/A.js", "first"]);
    const createFIFO = String(functionIds.get("Fifo.ts\tcreateFIFO"));
    expect(records).toContainEqual(["function", createFIFO, "builtins/Fifo.ts", "createFIFO"]);
  });

  test("the archive has every source and the merged tsconfig.json", () => {
    const { names, read } = readArchive(fixture.archive);
    expect(names).toEqual(names.toSorted());
    expect(names).not.toContain("engine/notes.txt");
    expect(read("engine/A.js")).toBe("function first() {}\n");
    expect(read("manifest")).toBe(readFileSync(fixture.manifest, "utf8"));
    expect(read("engine/A.js")).toBe("function first() {}\n");
    for (const name of ["node/fs.ts", "builtins/Fifo.ts"]) {
      expect([name, isCodeOf(read(name), locate(name))]).toEqual([name, true]);
    }
    // The helpers of the bundler are compiled from the text that `bun run` evaluates.
    expect(read("runtime.out.js")).toBe(readFileSync(fixture.file("runtime.out.js"), "utf8"));
    expect(read("runtime.main.js")).toBe(readFileSync(join(root, "src", "runtime.main.js"), "utf8"));
    // What private.d.ts says a module answers lies beside the module, so whoever reads the one need not read all the others.
    const listings = records.filter(([kind]) => kind === "declarations").map(([, name]) => name);
    expect(names).toEqual(expect.arrayContaining(listings));
    expect(read("node/fs.listed.d.ts")).toContain('  "node:fs": $ModuleValue<typeof import("./fs")>;\n');
    const modulesListedIn = (text: string) =>
      [...text.matchAll(/^  "([^"]+)": \$ModuleValue<typeof import\(/gm)].map(([, name]) => name);
    const written = readFileSync(locate("private.d.ts"), "utf8");
    const besideModules = listings.flatMap(name => modulesListedIn(read(name)));
    expect(besideModules).toContain("node:fs");
    expect(modulesListedIn(read("private.d.ts"))).not.toContain("node:fs");
    expect([...modulesListedIn(read("private.d.ts")), ...besideModules].toSorted()).toEqual(
      modulesListedIn(written).toSorted(),
    );
    expect(read("private.d.ts").split("\n").length + besideModules.length).toBe(written.split("\n").length);
    // A module's second text, for the compiler alone, goes under the module's own name.
    expect(names.filter(name => name.startsWith("ahead-of-time/"))).toEqual([]);
    for (const name of textsForTheCompiler) {
      expect([name, isCodeOf(read(name), join(root, "src", "js", "ahead-of-time", name))]).toEqual([name, true]);
      // A module of compiled programs alone has no first text.
      const first = join(root, "src", "js", name);
      if (!existsSync(first)) continue;
      expect([name, isCodeOf(read(`first-texts/${name}`), first)]).toEqual([name, true]);
      expect(read(name)).not.toBe(read(`first-texts/${name}`));
    }
    expect(isCodeOf(read("node/os.ts"), join(root, "src", "js", "node", "os.ts"))).toBe(true);
    const tsconfig = JSON.parse(read("tsconfig.json"));
    expect(Object.keys(tsconfig)).toEqual(["compilerOptions"]);
    expect(tsconfig.compilerOptions).toMatchObject({ experimentalDecorators: true, baseUrl: ".", composite: false });
  });

  test(
    "a second run writes neither file again",
    async () => {
      const { manifest, archive, engineFlag, otherFlags } = fixture;
      for (const file of [manifest, archive]) utimesSync(file, 1, 1);
      expectSuccess(await bun("run", script, engineFlag, ...otherFlags));
      expect([manifest, archive].map(file => statSync(file).mtimeMs)).toEqual([1000, 1000]);
    },
    generatorTimeout,
  );

  const failures: {
    name: string;
    engine?: EngineFunctions;
    flags: "engineFlag"[];
    message: string;
  }[] = [
    { name: "no --engine-functions", flags: [], message: "--engine-functions=<path> is missing" },
    {
      name: "a function of a file that holds no functions",
      engine: { ...engineFunctions, functions: [{ id: 7, file: "notes.txt", name: "first", exportName: "first" }] },
      flags: ["engineFlag"],
      message: "the function first of notes.txt",
    },
    {
      name: "a function of a file that is not listed",
      engine: { ...engineFunctions, functions: [{ id: 7, file: "Stray.js", name: "first", exportName: "first" }] },
      flags: ["engineFlag"],
      message: "the function first of Stray.js",
    },
  ];
  for (const { name, engine, flags, message } of failures) {
    test.concurrent(
      `fails with ${name}`,
      async () => {
        using broken = createFixture(engine);
        const result = await bun("run", script, ...flags.map(flag => broken[flag]), ...broken.otherFlags);
        expect(result.stderr).toContain(message);
        expect(result.exitCode).toBe(1);
      },
      generatorTimeout,
    );
  }
});

test.each([
  ["a line comment", "// About it.\na(); // And that.\nb();\n", "\na();\nb();\n"],
  ["a block comment", "/*\n * About it.\n */\na(/* x */ 1);\n", "\n\n\na(        1);\n"],
  ["the end of the file", "a();\n// The end.", "a();\n           "],
  ["a string", `a("// x", '/* x */');\n`],
  ["a template", "a(`// x\n${/[/*]/} /* x */  \n`);\n"],
  ["a regular expression", "a(/\\/\\//, /[/*]x[*/]/);\n"],
  ["directives", "/// <reference path='a' />\n// @ts-ignore\na(/* @__PURE__ */ b(), /* #__PURE__ */ c());\n"],
  ["an ignore comment", "// bun-ignore TS100064\na();\n"],
  ["marked comments", "//! x\n/*! x */\na();\n//# sourceURL=a\n/*# sourceURL=b */\n"],
  ["other line breaks", "a // x\rb /*\u2028*/ c // y\u2029d\n", "a     \rb   \u2028   c // y\u2029d\n"],
  ["a syntax error", "a(; // x\n"],
  ["a copyright notice", "// Copyright A.\n//\n// Permission.\na();\n"],
  ["a licence notice", "// Derived from A,\n// ISC license.\na();\n// Ported from B (MIT).\nb();\n"],
])("withoutCommentText() on %s", (_, text, expected = text) => {
  expect(withoutCommentText("a.ts", text)).toBe(expected);
});

test("withoutCommentText() reads no type arguments in JavaScript", () => {
  expect(withoutCommentText("a.js", "a < b > /x\\/*/.source; /**/\n")).toBe("a < b > /x\\/*/.source;\n");
});

test.each([
  [
    "JSDoc",
    "/**\n * @since v1\n */\ndeclare const a: /* x */ 1; // y\n\n\ntype B = 2;\n",
    "\ndeclare const a:   1;\ntype B = 2;\n",
  ],
  ["a template type", 'type A = `//${"/* x */"}`;\n'],
  ["a reference", "/// <reference path='a' />\ntype A = 1;\n"],
  ["a copyright notice", "/* Copyright A. */\ntype A = 1;\n"],
])("declarationsWithoutComments() on %s", (_, text, expected = text) => {
  expect(declarationsWithoutComments("a.d.ts", text)).toBe(expected);
});

describe("builtins-manifest-model.ts", () => {
  test("a module says on a line of its own which module it holds a part of", () => {
    expect(findModuleHeldInPart("/* part of: internal/a.ts */\nexport default {};\n")).toBe("internal/a.ts");
    expect(findModuleHeldInPart("// About it.\n/* part of: internal/a.ts */\n")).toBe("internal/a.ts");
    expect(findModuleHeldInPart("call(); /* part of: internal/a.ts */\n")).toBeUndefined();
    expect(findModuleHeldInPart("export default {};\n")).toBeUndefined();
  });

  test(
    "a types-only schema gets no native call id",
    async () => {
      const model = JSON.stringify(join(root, "src", "codegen", "builtins-manifest-model.ts"));
      const nativeCallIds = async (...typesOnly: string[]): Promise<(number | null)[]> => {
        const result = await bun(
          "-e",
          `import { nativeCalls } from ${model};
           console.log(JSON.stringify(nativeCalls(new Set(${JSON.stringify(typesOnly)})).map(call => call.id)));`,
        );
        expectSuccess(result);
        return JSON.parse(result.stdout);
      };
      const [all, compiled] = await Promise.all([nativeCallIds(), nativeCallIds("bindgen_test.bind.ts")]);
      const numbered = compiled.filter(id => id !== null);
      expect(all).toEqual(Array.from(all, (_, id) => id));
      expect(compiled.length).toBe(all.length);
      expect(numbered).toEqual(Array.from(numbered, (_, id) => id));
      expect(numbered.length).toBeGreaterThan(0);
      expect(numbered.length).toBeLessThan(all.length);
    },
    generatorTimeout,
  );

  test("specifierOf", () => {
    expect(specifierOf("node/fs.promises.ts")).toBe("node:fs/promises");
    expect(specifierOf("bun/sqlite.ts")).toBe("bun:sqlite");
    expect(specifierOf("internal/validators.ts")).toBe("internal/validators");
    expect(specifierOf("thirdparty/ws.ts")).toBe("ws");
    expect(specifierOf("thirdparty/vercel_fetch.js")).toBe("@vercel/fetch");
    expect(specifierOf("runtime.js")).toBeUndefined();
  });

  test("helper module ids follow the registry's", () => {
    expect(helperModules.map(helper => helper.id)).toEqual(helperModules.map((_, index) => moduleList.length + index));
  });

  test("the registry has no text that is for --aot only", () => {
    expect(moduleList.filter(file => file.startsWith("ahead-of-time/"))).toEqual([]);
    expect(
      functionIds
        .keys()
        .filter(key => key.includes("ahead-of-time"))
        .toArray(),
    ).toEqual([]);
    expect(textsForTheCompiler).toContain("internal/primordials.js");
    // The model starts from its own folder, which is the real one where `src` is a link.
    const sources = realpathSync(join(root, "src", "js"));
    for (const file of textsForTheCompiler) {
      expect(file.startsWith("builtins/") ? functionFiles : moduleList).toContain(file);
      expect(locate(file)).toBe(join(sources, "ahead-of-time", file));
    }
    expect(locate("node/os.ts")).toBe(join(sources, "node", "os.ts"));
  });
});
