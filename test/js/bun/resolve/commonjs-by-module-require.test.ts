import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { cases } from "./commonjs-by-module-require-cases";

async function run(cwd: string, ...args: string[]) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

for (const [name, [body, output]] of Object.entries(cases)) {
  const files = { "b.js": `exports.x = 7;\n`, "a.js": `${body}\n` };
  const right = { stdout: output + "\n", stderr: "", exitCode: 0 };

  test.concurrent(`a file whose only CommonJS syntax is ${name} is a CommonJS module`, async () => {
    using dir = tempDir("module-require", {
      ...files,
      "main.cjs": `require("./a.js");\n`,
      "main.mjs": `import "./a.js";\n`,
    });
    const cwd = String(dir);
    const ran = await Promise.all([run(cwd, "a.js"), run(cwd, "main.cjs"), run(cwd, "main.mjs")]);
    expect(ran).toEqual([right, right, right]);
  });
}

test.concurrent("module.require() loads a module in an ES module as require() does", async () => {
  const body = `console.log(module.require("./b.js").x, require("./b.js").x);\n`;
  using dir = tempDir("module-require", {
    "b.js": `exports.x = 7;\n`,
    "a.mjs": body,
    "with-an-import.js": `import "./b.js";\n${body}`,
  });
  const cwd = String(dir);
  const right = { stdout: "7 7\n", stderr: "", exitCode: 0 };
  expect(await Promise.all([run(cwd, "a.mjs"), run(cwd, "with-an-import.js")])).toEqual([right, right]);
});
