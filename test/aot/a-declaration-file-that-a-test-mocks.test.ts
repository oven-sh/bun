import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

async function runTests(name: string, files: Record<string, string>, ...mode: string[]) {
  using dir = tempDir(name, {
    "package.json": `{ "name": "p", "type": "module" }`,
    "tsconfig.json": `{}`,
    "types.d.ts": "export interface A { a: number }",
    "own.test.ts": `import { test } from "bun:test";\ntest("own", () => { console.log("SAID own"); });`,
    ...files,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...mode], String(dir), bunEnv);
  const counts = stderr.split("\n").filter(line => /^ *\d+ (pass|fail)$/.test(line));
  const said = stdout.split("\n").filter(line => line.startsWith("SAID"));
  const thrown = stderr.split("\n").find(line => /^(SyntaxError|TypeError|error): /.test(line));
  const error = thrown?.replace(/(['"])[^'"]*[\\/](?=[^'"\\/]+\1)/g, "$1");
  return { counts: counts.map(line => line.trim()), said: said.sort(), exitCode, error, stderr };
}

for (const [form, files] of Object.entries({
  "imported by name": { "a.test.ts": `import { v } from "./types.d.ts";` },
  "re-exported by name": {
    "reexport.ts": `export { v } from "./types.d.ts";`,
    "a.test.ts": `import { v } from "./reexport";`,
  },
})) {
  test(`one that is mocked and ${form} fails as it does without compiling`, async () => {
    const text = files["a.test.ts"];
    const all = {
      ...files,
      "a.test.ts": `import { mock, test } from "bun:test";\n${text}\nmock.module("./types.d.ts", () => ({ v: 1 }));\ntest("t", () => { console.log("SAID", v); });`,
    };
    const plain = await runTests("declaration-file-mocked", all);
    const compiled = await runTests("declaration-file-mocked", all, "--aot");
    const { stderr: _, ...plainResult } = plain;
    const { stderr: __, ...compiledResult } = compiled;
    expect(plainResult.error).toMatch(/xport .*'v' not found/);
    expect(plainResult.said).toEqual(["SAID own"]);
    expect(compiledResult).toEqual(plainResult);
  });
}

test("a mock of one throws where it is made, and the other test files run", async () => {
  const files = {
    "a.test.ts": `import { mock, test } from "bun:test";\nimport "./types.d.ts";\nmock.module("./types.d.ts", () => ({ v: 1 }));\ntest("t", () => {});`,
  };
  const { stderr: _, ...plain } = await runTests("declaration-file-mocked-for-its-effect", files);
  const { stderr: __, ...compiled } = await runTests("declaration-file-mocked-for-its-effect", files, "--aot");
  expect(plain).toEqual({ counts: ["2 pass", "0 fail"], said: ["SAID own"], exitCode: 0, error: undefined });
  expect(compiled).toEqual({
    counts: ["1 pass", "1 fail"],
    said: ["SAID own"],
    exitCode: 1,
    error: `TypeError: mock(module, fn) cannot replace "types.d.ts" because the build didn't see a test mock it. Spell out the module's path where the mock is made: mock.module("<path>", factory) (https://bun.com/docs/compiler/debugging#run-your-tests-compiled)`,
  });
});
