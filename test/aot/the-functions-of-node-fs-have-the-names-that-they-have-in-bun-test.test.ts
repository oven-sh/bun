import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

test("the functions of node:fs have the names that they have in `bun test`", async () => {
  using dir = tempDir("aot-names-of-node-fs", {
    "package.json": `{ "type": "module" }`,
    "a.test.ts": `import { test } from "bun:test";
import fs from "node:fs";
test("names", () => {
  const functions = Object.entries(fs).filter(([, value]) => typeof value === "function");
  const names = functions.map(([key, value]) => [key, Object.getOwnPropertyDescriptor(value, "name")]);
  console.log("names: " + JSON.stringify(names));
});
`,
  });
  const namesWith = async (...flags: string[]) => {
    const { stdout, stderr, exitCode } = await run([bunExe(), "test", ...flags], String(dir), bunEnv);
    expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout.match(/^names: (.*)$/m)![1]);
  };
  const names = await namesWith();
  expect(names.length).toBeGreaterThan(90);
  expect(await namesWith("--aot")).toEqual(names);
}, 120_000);
