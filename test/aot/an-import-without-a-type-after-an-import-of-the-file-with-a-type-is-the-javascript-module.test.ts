// A test file imports a source file with a type: `import(path, { with: { type: "text" } })`. A later test file imports the same file without a type.
// To the loader these are two modules under one path, and the second import is of the JavaScript module. A compiled file that has run has no module
// of its own in the loader, so a lookup by path alone found the text. https://github.com/oven-sh/bun/issues/51513
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const said = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

// `mayLoadAgain` is why the build compiled every file as one that may load a second time. Only such a build asks the loader for the file of an import statement.
async function both(files: Record<string, string>, args: string[] = []) {
  using dir = tempDir("aot-untyped-import-after-typed", { "package.json": "{}\n", ...files });
  const env = { ...bunEnv, NO_COLOR: "1" };
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), env),
    run([bunExe(), "test", "--aot", ...args], String(dir), { ...env, BUN_JSC_logAOTPhaseTimes: "1" }),
  ]);
  const mayLoadAgain = /^AOT test run \| every file may load again: (?:.*[\\/])?(.*)$/m.exec(compiled.stderr)?.[1];
  return {
    plain: { said: said(plain.stdout), exitCode: plain.exitCode },
    compiled: { said: said(compiled.stdout), exitCode: compiled.exitCode },
    mayLoadAgain,
  };
}

// Two preloads that make such a build. The second preload of a project, "uses.ts", loads the files as JavaScript before any test file.
const preloads: Record<string, { file: string; text: string; mayLoadAgain: string }> = {
  "a mock of bun:test": {
    file: "mock.ts",
    text: `import { mock } from "bun:test";\nimport * as t from "bun:test";\nmock.module("bun:test", () => ({ ...t }));\n`,
    mayLoadAgain: "mock.ts names resetModules of the test runner",
  },
  "a plugin": {
    file: "plugin.ts",
    text: `Bun.plugin({ name: "made-up", setup(build) { build.onLoad({ filter: /\\.made-up$/ }, () => ({ contents: "export default 1;", loader: "js" })); } });\n`,
    mayLoadAgain: "plugin.ts names Bun.plugin",
  },
};
const mock = preloads["a mock of bun:test"];
const withPreloads = (...files: string[]) => files.flatMap(file => ["--preload", "./" + file]);

for (const [name, preload] of Object.entries(preloads)) {
  test.concurrent(`the files of the report, with ${name} in a preload`, async () => {
    const uses = `import { test } from "bun:test";
import { alpha } from "./shared";
test("uses the module", () => console.log("SAID", alpha()));
`;
    const { plain, compiled, mayLoadAgain } = await both(
      {
        [preload.file]: preload.text,
        "shared.ts": `export const alpha = () => 1;\n`,
        "uses.ts": `import "./shared";\n`,
        "1.test.ts": uses,
        "2.test.ts": `import { test } from "bun:test";
test("reads text", async () => {
  const { default: text } = await import(process.cwd() + "/shared.ts", { with: { type: "text" } });
  console.log("SAID", text.includes("alpha"));
});
`,
        "3.test.ts": uses,
      },
      withPreloads(preload.file, "uses.ts"),
    );
    expect(plain).toEqual({ said: ["SAID 1", "SAID true", "SAID 1"], exitCode: 0 });
    expect(compiled).toEqual(plain);
    expect(mayLoadAgain).toBe(preload.mayLoadAgain);
  });
}

test.concurrent("each type, and each way to import the file afterwards", async () => {
  const source = (n: number, more = "") => `export const alpha = () => ${n};\n${more}`;
  const { plain, compiled, mayLoadAgain } = await both(
    {
      "mock.ts": mock.text,
      "s1.ts": source(1),
      "s2.ts": source(2),
      "s3.ts": source(3, `export default "the default of s3";\n`),
      "s4.ts": source(4),
      "s5.ts": source(5),
      "s6.cjs": `exports.alpha = () => 6;\n`,
      "s7.ts": source(7),
      // With a type that names code there is no error to see: the statement and import() would hold two instances of the file.
      "s8.ts": `globalThis.runsOfS8 = (globalThis.runsOfS8 ?? 0) + 1;
export const id = globalThis.runsOfS8;
let count = 0;
export const count1 = () => ++count;
`,
      "uses.ts": [1, 2, 3, 4, 7, 8].map(n => `import "./s${n}";\n`).join("") + `import "./s6.cjs";\n`,
      "text-in-a-preload.ts": `import text from "./s5.ts" with { type: "text" };\nglobalThis.textOfS5 = text;\n`,
      "01.test.ts": `import { test } from "bun:test";
const at = (file: string) => process.cwd() + "/" + file;
test("imports with a type", async () => {
  const text = (await import(at("s1.ts"), { with: { type: "text" } })).default;
  const file = (await import(at("s3.ts"), { with: { type: "file" } })).default;
  const bytes = (await import(at("s4.ts"), { with: { type: "bytes" } })).default;
  const commonjs = (await import(at("s6.cjs"), { with: { type: "text" } })).default;
  const reexported = (await import(at("s7.ts"), { with: { type: "text" } })).default;
  const code = await import(at("s8.ts"), { with: { type: "ts" } });
  console.log("SAID 01", typeof text, typeof file, bytes?.constructor?.name, typeof commonjs, typeof reexported, code.id);
});
`,
      "02.test.ts": `import { test } from "bun:test";
import text from "./s2.ts" with { type: "text" };
test("a statement with a type", () => console.log("SAID 02", typeof text, text.includes("alpha")));
`,
      "03.test.ts": `import { test } from "bun:test";
import { alpha } from "./s1";
test("a name after import() as text", () => console.log("SAID 03", alpha()));
`,
      "04.test.ts": `import { test } from "bun:test";
import * as all from "./s2";
test("a namespace after a statement as text", () => console.log("SAID 04", Object.keys(all).join()));
`,
      "05.test.ts": `import { test } from "bun:test";
import theDefault, { alpha } from "./s3";
test("a default and a name after import() as a file", () => console.log("SAID 05", theDefault, alpha()));
`,
      "06.test.ts": `import { test } from "bun:test";
import { alpha } from "./s4";
test("a name after import() as bytes", () => console.log("SAID 06", alpha()));
`,
      "07.test.ts": `import { test } from "bun:test";
import { alpha } from "./s5";
test("a name after a preload's import as text", () => console.log("SAID 07", alpha(), typeof globalThis.textOfS5));
`,
      "08.test.ts": `import { test } from "bun:test";
import whole, { alpha } from "./s6.cjs";
test("a CommonJS file after import() as text", () => console.log("SAID 08", alpha(), typeof whole, typeof whole?.alpha));
`,
      "09.test.ts": `import { test } from "bun:test";
export { alpha as renamed } from "./s7";
export * from "./s7";
import * as own from "./09.test.ts";
test("re-exports after import() as text", () => console.log("SAID 09", Object.keys(own).sort().join(), typeof own.renamed));
`,
      "10.test.ts": `import { test } from "bun:test";
import text from "./s1.ts" with { type: "text" };
test("the text again, then import() and require() without a type", async () => {
  console.log("SAID 10", typeof text, Object.keys(await import("./s1")).join(), Object.keys(require("./s1")).join());
});
`,
      "11.test.ts": `import { test } from "bun:test";
import * as all from "./s1";
import { alpha } from "./s1";
test("one more test file", () => console.log("SAID 11", Object.keys(all).join(), alpha()));
`,
      "12.test.ts": `import { test } from "bun:test";
import * as all from "./s8";
import { count1 } from "./s8";
test("one instance after import() as code", async () => {
  const imported = await import("./s8");
  count1();
  console.log("SAID 12", all.id, imported === all, require("./s8") === all, imported.count1());
});
`,
    },
    withPreloads("mock.ts", "uses.ts", "text-in-a-preload.ts"),
  );
  expect(plain).toEqual({
    said: [
      "SAID 01 string string Uint8Array string string 2",
      "SAID 02 string true",
      "SAID 03 1",
      "SAID 04 alpha",
      "SAID 05 the default of s3 3",
      "SAID 06 4",
      "SAID 07 5 string",
      "SAID 08 6 object function",
      "SAID 09 alpha,renamed function",
      "SAID 10 string alpha alpha",
      "SAID 11 alpha 1",
      "SAID 12 1 true true 2",
    ],
    exitCode: 0,
  });
  expect(compiled).toEqual(plain);
  expect(mayLoadAgain).toBe(mock.mayLoadAgain);
});

const shared = `export const alpha = () => "real";\n`;
const readsText = `import { test } from "bun:test";
test("reads text", async () => {
  const { default: text } = await import(process.cwd() + "/shared.ts", { with: { type: "text" } });
  console.log("SAID 1", text.includes("alpha"));
});
`;

// mock.module() asks the loader for the module to patch. For a compiled file that has run, the loader has the text alone: the mock goes over the compiled file.
test.concurrent("mocks of the file in later test files", async () => {
  const text = `(await import(process.cwd() + "/shared.ts", { with: { type: "text" } })).default.includes("alpha")`;
  const three = `alpha(), (await import("./shared")).alpha(), require("./shared").alpha()`;
  const { plain, compiled } = await both(
    {
      "mock.ts": mock.text,
      "shared.ts": shared,
      "uses.ts": `import "./shared";\n`,
      "1.test.ts": readsText,
      "2.test.ts": `import { mock, test } from "bun:test";
import { alpha } from "./shared";
mock.module("./shared", () => ({ alpha: () => "mocked" }));
test("mock.module() beside the import", async () => console.log("SAID 2", ${three}));
`,
      "3.test.ts": `import { test } from "bun:test";
import * as all from "./shared";
test("after the mock, and the text again", async () => console.log("SAID 3", Object.keys(all).join(), all.alpha(), ${text}));
`,
      "4.test.ts": `import { test, vi } from "bun:test";
import { alpha } from "./shared";
vi.mock("./shared", () => ({ alpha: () => "mocked by vi" }));
test("vi.mock()", async () => console.log("SAID 4", ${three}));
`,
      "5.test.ts": `import { mock, test } from "bun:test";
import { alpha } from "./shared";
test("the text, then mock.module() twice inside a test", async () => {
  console.log("SAID 5", ${text});
  mock.module("./shared", () => ({ alpha: () => "first" }));
  console.log("SAID 5 first:", ${three});
  mock.module("./shared", () => ({ alpha: () => "second" }));
  console.log("SAID 5 second:", ${three});
});
`,
      "6.test.ts": `import { test } from "bun:test";
import * as all from "./shared";
test("after the mocks", () => console.log("SAID 6", Object.keys(all).join(), all.alpha()));
`,
    },
    withPreloads("mock.ts", "uses.ts"),
  );
  // The first word after the number is the binding of the import statement. While the loader has the file under two types, plain bun does not patch it,
  // so it stays "real". Without the imports as text plain bun patches it too, and prints what the compiled run prints.
  const lines = (binding: (mocked: string) => string) => [
    "SAID 1 true",
    `SAID 2 ${binding("mocked")} mocked mocked`,
    "SAID 3 alpha real true",
    "SAID 4 mocked by vi mocked by vi mocked by vi",
    "SAID 5 true",
    `SAID 5 first: ${binding("first")} first first`,
    `SAID 5 second: ${binding("second")} second second`,
    "SAID 6 alpha real",
  ];
  expect(plain).toEqual({ said: lines(() => "real"), exitCode: 0 });
  expect(compiled).toEqual({ said: lines(mocked => mocked), exitCode: 0 });
});

test.concurrent(
  "an import as text under a mock of the file gets the mock, and the next test file gets the text",
  async () => {
    const underMock = `import { mock, test } from "bun:test";
mock.module("./shared", () => ({ alpha: () => "mocked", default: "the default of the mock" }));
test("mocks, then reads text", async () => {
  const text = await import(process.cwd() + "/shared.ts", { with: { type: "text" } });
  console.log("SAID 2", text.default, Object.keys(text).join(), (await import("./shared")).alpha());
});
`;
    const afterMock = `import { test } from "bun:test";
import { alpha } from "./shared";
test("after the mock", async () => {
  const text = await import(process.cwd() + "/shared.ts", { with: { type: "text" } });
  console.log("SAID 3", alpha(), text.default.includes("alpha"), Object.keys(text).join());
});
`;
    const expected = ["SAID 2 the default of the mock alpha,default mocked", "SAID 3 real true default"];
    const project = {
      "shared.ts": shared,
      "uses.ts": `import "./shared";\n`,
      "2.test.ts": underMock,
      "3.test.ts": afterMock,
    };
    const [afterText, mockFirst] = await Promise.all([
      both({ "mock.ts": mock.text, "1.test.ts": readsText, ...project }, withPreloads("mock.ts", "uses.ts")),
      both(project, withPreloads("uses.ts")),
    ]);
    expect(afterText.plain).toEqual({ said: ["SAID 1 true", ...expected], exitCode: 0 });
    expect(afterText.compiled).toEqual(afterText.plain);
    expect(mockFirst.plain).toEqual({ said: expected, exitCode: 0 });
    expect(mockFirst.compiled).toEqual(mockFirst.plain);
  },
);

// The text of a file that the loader has not fetched comes in a later turn. An entry of the text under the same path is not that fetch.
test.concurrent("import() of a file that was imported as text settles in the turn of a file that was not", async () => {
  const { plain, compiled } = await both({
    "fresh.ts": `(globalThis.order ??= []).push("fresh");\nexport const value = "fresh";\n`,
    "known-as-text.ts": `(globalThis.order ??= []).push("known-as-text");\nexport const value = "known-as-text";\n`,
    "one.test.ts": `import { test } from "bun:test";
async function turn(name: string, start: () => Promise<unknown>) {
  let hops = 0;
  let settledAt = -1;
  const imported = start().then(() => { settledAt = hops; });
  let chain = Promise.resolve();
  for (let i = 0; i < 100; i++) chain = chain.then(() => { hops++; });
  await chain;
  const ran = (globalThis.order ?? []).join();
  await imported;
  console.log("SAID", name, settledAt >= 100 ? "after the jobs" : "among the jobs", "| has run:", ran);
}
test("the turn in which import() settles", async () => {
  await import(process.cwd() + "/known-as-text.ts", { with: { type: "text" } });
  await turn("fresh", () => import("./fresh"));
  await turn("known-as-text", () => import("./known-as-text"));
});
`,
  });
  expect(plain).toEqual({
    said: ["SAID fresh after the jobs | has run: ", "SAID known-as-text after the jobs | has run: fresh"],
    exitCode: 0,
  });
  expect(compiled).toEqual(plain);
});

test.concurrent(
  "import() of a file that was imported as text calls the factory of a mock below it after the call",
  async () => {
    const { plain, compiled } = await both({
      "fresh.ts": `export { value } from "./below-fresh";\n`,
      "below-fresh.ts": `export const value = "real";\n`,
      "known-as-text.ts": `export { value } from "./below-known-as-text";\n`,
      "below-known-as-text.ts": `export const value = "real";\n`,
      "1.test.ts": `import { test } from "bun:test";
test("reads text", async () => {
  const { default: text } = await import(process.cwd() + "/known-as-text.ts", { with: { type: "text" } });
  console.log("SAID 1", typeof text);
});
`,
      "2.test.ts": `import { mock, test } from "bun:test";
test("a mock of a file below, made before import()", async () => {
  for (const file of ["fresh", "known-as-text"]) {
    let when = "in the call";
    mock.module("./below-" + file, () => ({ value: when }));
    const imported = import("./" + file);
    when = "after the call";
    console.log("SAID", file, "| the factory ran", (await imported).value);
  }
});
`,
    });
    expect(plain).toEqual({
      said: [
        "SAID 1 string",
        "SAID fresh | the factory ran after the call",
        "SAID known-as-text | the factory ran after the call",
      ],
      exitCode: 0,
    });
    expect(compiled).toEqual(plain);
  },
);

// Not a test run: a program compiled in place loads the files of an external package from disk, and asks the loader for them at each import statement.
test.concurrent(
  "a program compiled in place: a statement after import() of an external package's file as text",
  async () => {
    using dir = tempDir("aot-untyped-import-after-typed-in-place", {
      "node_modules/outside/package.json": `{ "name": "outside", "main": "index.mjs", "type": "module" }`,
      "node_modules/outside/index.mjs": `globalThis.runs = (globalThis.runs ?? 0) + 1;\nexport const who = "outside";\n`,
      "by-name.mjs": `import { who } from "outside";\nconsole.log("a name:", who, globalThis.runs);\n`,
      "namespace.mjs": `import * as all from "outside";\nconsole.log("a namespace:", Object.keys(all).join(), globalThis.runs);\n`,
      "main.mjs": `const file = process.cwd() + "/node_modules/outside/index.mjs";
console.log("first:", (await import("./node_modules/outside/index.mjs")).who);
console.log("as text:", typeof (await import(file, { with: { type: "text" } })).default);
for (const next of ["./by-name.mjs", "./namespace.mjs"]) await import(next).catch(error => console.log(error.name, error.message));
`,
    });
    const folder = String(dir);
    const plain = await run([bunExe(), "main.mjs"], folder);
    expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual({
      stdout: "first: outside\nas text: string\na name: outside 1\na namespace: who 1\n",
      exitCode: 0,
    });
    const executable = join(folder, isWindows ? "compiled.exe" : "compiled");
    const built = await run(
      [
        bunExe(),
        "build",
        "--compile",
        "--aot",
        "--compile-in-place",
        "--external",
        "outside",
        "main.mjs",
        "--outfile",
        executable,
      ],
      folder,
    );
    expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    const compiled = await run([executable], folder);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  },
);
