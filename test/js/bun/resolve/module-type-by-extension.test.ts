import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { cases, filesOf } from "./module-type-by-extension-cases";

async function run(cwd: string, file: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), file], env: bunEnv, cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

for (const [type, file, output] of cases) {
  test.concurrent(`${file} below a package.json ${type ? `with "type": "${type}"` : "without a type"}`, async () => {
    using dir = tempDir("module-type-by-extension", filesOf(type, file));
    const right = { stdout: output + "\n", stderr: "", exitCode: 0 };
    expect(await Promise.all([run(String(dir), "main.js"), run(String(dir), "static.mjs")])).toEqual([right, right]);
  });
}

test.concurrent("a .mjs file can use require() and __filename", async () => {
  using dir = tempDir("module-type-by-extension", {
    "package.json": `{ "type": "commonjs" }`,
    "main.mjs": `import "./file.mjs";\n`,
    "file.mjs": `console.log(typeof require("node:path").join, typeof __filename);\n`,
  });
  expect(await run(String(dir), "main.mjs")).toEqual({ stdout: "function string\n", stderr: "", exitCode: 0 });
});
