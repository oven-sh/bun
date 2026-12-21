// A test file imports a source file with a type: `import(path, { with: { type: "text" } })`. A later test file imports the same file without a type.
// To the loader these are two modules under one path, and the second import is of the JavaScript module. In a compiled test run a file that a preload
// loaded has no module of its own in the loader, so the lookup by path alone found the text. https://github.com/oven-sh/bun/issues/51513
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const said = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

async function both(files: Record<string, string>, args: string[] = []) {
  using dir = tempDir("aot-untyped-import-after-typed", { "package.json": "{}\n", ...files });
  const env = { ...bunEnv, NO_COLOR: "1" };
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), env),
    run([bunExe(), "test", "--aot", ...args], String(dir), env),
  ]);
  return {
    plain: { said: said(plain.stdout), exitCode: plain.exitCode },
    compiled: { said: said(compiled.stdout), exitCode: compiled.exitCode },
  };
}

// `mock.module("bun:test")` hands the namespace of bun:test to a factory, and the other preload loads the files as JavaScript before any test file.
const preloads = {
  "mock.ts": `import { mock } from "bun:test";
import * as t from "bun:test";
mock.module("bun:test", () => ({ ...t }));
`,
  args: (...more: string[]) => ["--preload", "./mock.ts", ...more.flatMap(file => ["--preload", file])],
};

test.concurrent("the files of the report", async () => {
  const uses = `import { test } from "bun:test";
import { alpha } from "./shared";
test("uses the module", () => console.log("SAID", alpha()));
`;
  const { plain, compiled } = await both(
    {
      "mock.ts": preloads["mock.ts"],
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
    preloads.args("./uses.ts"),
  );
  expect(plain).toEqual({ said: ["SAID 1", "SAID true", "SAID 1"], exitCode: 0 });
  expect(compiled).toEqual(plain);
});

test.concurrent("each type, and each way to import the file afterwards", async () => {
  const source = (n: number, more = "") => `export const alpha = () => ${n};\n${more}`;
  const { plain, compiled } = await both(
    {
      "mock.ts": preloads["mock.ts"],
      "s1.ts": source(1),
      "s2.ts": source(2),
      "s3.ts": source(3, `export default "the default of s3";\n`),
      "s4.ts": source(4),
      "s5.ts": source(5),
      "s6.cjs": `exports.alpha = () => 6;\n`,
      "s7.ts": source(7),
      "uses.ts": [1, 2, 3, 4, 7].map(n => `import "./s${n}";\n`).join("") + `import "./s6.cjs";\n`,
      "text-in-a-preload.ts": `import text from "./s5.ts" with { type: "text" };\nglobalThis.textOfS5 = text;\n`,
      "01.test.ts": `import { test } from "bun:test";
const at = (file: string) => process.cwd() + "/" + file;
test("imports with a type", async () => {
  const text = (await import(at("s1.ts"), { with: { type: "text" } })).default;
  const file = (await import(at("s3.ts"), { with: { type: "file" } })).default;
  const bytes = (await import(at("s4.ts"), { with: { type: "bytes" } })).default;
  const commonjs = (await import(at("s6.cjs"), { with: { type: "text" } })).default;
  const reexported = (await import(at("s7.ts"), { with: { type: "text" } })).default;
  console.log("SAID 01", typeof text, typeof file, bytes?.constructor?.name, typeof commonjs, typeof reexported);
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
    },
    preloads.args("./uses.ts", "./text-in-a-preload.ts"),
  );
  expect(plain).toEqual({
    said: [
      "SAID 01 string string Uint8Array string string",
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
    ],
    exitCode: 0,
  });
  expect(compiled).toEqual(plain);
});

// The binding of the import statement is not printed: plain bun leaves it while the loader holds the file under two types.
test.concurrent("mock.module() of the file in a later test file reaches import() and require()", async () => {
  const { plain, compiled } = await both(
    {
      "mock.ts": preloads["mock.ts"],
      "shared.ts": `export const alpha = () => "real";\n`,
      "uses.ts": `import "./shared";\n`,
      "1.test.ts": `import { test } from "bun:test";
test("reads text", async () => {
  const { default: text } = await import(process.cwd() + "/shared.ts", { with: { type: "text" } });
  console.log("SAID 1", text.includes("alpha"));
});
`,
      "2.test.ts": `import { mock, test } from "bun:test";
import { alpha } from "./shared";
mock.module("./shared", () => ({ alpha: () => "mocked" }));
test("mocks the module", async () => {
  console.log("SAID 2", typeof alpha, (await import("./shared")).alpha(), require("./shared").alpha());
});
`,
      "3.test.ts": `import { test } from "bun:test";
import * as all from "./shared";
test("after the mock", () => console.log("SAID 3", Object.keys(all).join(), all.alpha()));
`,
    },
    preloads.args("./uses.ts"),
  );
  expect(plain).toEqual({ said: ["SAID 1 true", "SAID 2 function mocked mocked", "SAID 3 alpha real"], exitCode: 0 });
  expect(compiled).toEqual(plain);
});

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
