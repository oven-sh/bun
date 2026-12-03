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
    "reexport.ts": `export { v } from "./types.d.ts";`,
    ...files,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...mode], String(dir), bunEnv);
  const counts = stderr.split("\n").filter(line => /^ *\d+ (pass|fail)$/.test(line));
  const said = stdout.split("\n").filter(line => line.startsWith("SAID"));
  const thrown = stderr.split("\n").find(line => /^(SyntaxError|error): /.test(line));
  const error = thrown?.replace(/'[^']*[\\/](?=[^'\\/]+')/g, "'");
  return { counts: counts.map(line => line.trim()), said: said.sort(), exitCode, error };
}

for (const [form, use] of Object.entries({
  "looks at mock": `function look(runner: any) { return typeof runner.mock; }\nlook(require("bun:test"));`,
  "mocks it": `function look(runner: any) { runner.mock.module("./types.d.ts".slice(0), () => ({ v: 1 })); }\nlook(require("bun:test"));`,
})) {
  test(`a name re-exported from one fails as it does without compiling beside a function that gets bun:test and ${form}`, async () => {
    const files = {
      "a.test.ts": `import { test } from "bun:test";\nimport { v } from "./reexport";\n${use}\ntest("t", () => { console.log("SAID", v); });`,
    };
    const plain = await runTests("declaration-file-re-exported", files);
    const compiled = await runTests("declaration-file-re-exported", files, "--aot");
    expect(plain.error).toMatch(/xport .*'v' not found/);
    expect(plain.said).toEqual(["SAID own"]);
    expect(compiled).toEqual(plain);
  });
}
