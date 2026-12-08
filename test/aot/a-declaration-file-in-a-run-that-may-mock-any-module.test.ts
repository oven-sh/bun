import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

const texts = [
  "export interface A { a: number }",
  "",
  "declare global { var declared: number }\nexport {};",
  "export declare const v: number;",
  "declare var alone: number;",
];
const hands = `export const helper = { runner: require("bun:test") };`;
const testFile = (above: string, body = "expect(1 + 1).toBe(2);") =>
  `import { expect, test } from "bun:test";\n${above}\ntest("t", async () => { ${body} });`;

async function same(name: string, files: Record<string, string>, ...flags: string[]) {
  using dir = tempDir(name, { "package.json": `{ "name": "p", "type": "module" }`, "tsconfig.json": `{}`, ...files });
  const read = async (...mode: string[]) => {
    const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...mode, ...flags], String(dir), bunEnv);
    const counts = stderr.split("\n").filter(line => /^ *\d+ (pass|fail)$/.test(line));
    const said = stdout.split("\n").filter(line => line.startsWith("SAID"));
    return { counts: counts.map(line => line.trim()), said: said.sort(), exitCode, error: exitCode ? stderr : "" };
  };
  const [plain, compiled] = [await read(), await read("--aot")];
  expect(plain.exitCode).toBe(0);
  expect(compiled).toEqual(plain);
}

test("a test file imports one for its effect and hands the test runner on", async () => {
  await same("declaration-file-beside-the-test-runner", {
    "types.d.ts": texts[0],
    "a.test.ts": testFile(`import "./types.d.ts";\n${hands}`),
  });
});

test("twenty of them, of every extension, in one file", async () => {
  const names = Array.from({ length: 20 }, (_, at) => `d${at}.d.${["ts", "mts", "cts"][at % 3]}`);
  await same("twenty-declaration-files", {
    ...Object.fromEntries(names.map((name, at) => [name, texts[at % texts.length]])),
    "a.test.ts": testFile(`${names.map(name => `import "./${name}";`).join("\n")}\n${hands}`),
    "b.test.ts": testFile(`import "./${names[0]}";`),
  });
});

test("a preload imports one and another test file hands the test runner on", async () => {
  await same(
    "declaration-file-in-a-preload",
    {
      "types.d.ts": texts[2],
      "preload.ts": `import "./types.d.ts";`,
      "helper.ts": `import "./types.d.ts";\n${hands}`,
      "a.test.ts": testFile(
        `import { helper } from "./helper";`,
        `expect(typeof helper.runner.test).toBe("function");`,
      ),
      "b.test.ts": testFile(`import "./types.d.ts";`),
    },
    "--preload",
    "./preload.ts",
  );
});

test("a file beside one is mocked by the test runner that was handed on", async () => {
  await same("declaration-file-beside-a-mock", {
    "types.d.ts": texts[0],
    "own.ts": `export const own = () => "real";`,
    "a.test.ts": testFile(
      `import "./types.d.ts";\nimport { own } from "./own";\nfunction lay(runner: any) { runner.mock.module("./own.ts", () => ({ own: () => "mocked" })); }`,
      `lay(require("bun:test")); console.log("SAID", own(), (await import("./own")).own());`,
    ),
  });
});
