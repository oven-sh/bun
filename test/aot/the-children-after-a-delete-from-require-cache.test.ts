import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const projects = {
  "the test file that required it": {
    "a.test.cjs":
      'const { test } = require("bun:test");\nconst { basename } = require("node:path");\ntest("a", () => {\n  require("./quick.mjs");\n  delete require.cache[require.resolve("./quick.mjs")];\n  console.log("SAID a", module.children.map(child => basename(child.id)).join(","));\n});\n',
    "b.test.cjs":
      'const { test } = require("bun:test");\nconst { basename } = require("node:path");\ntest("b", () => {\n  console.log("SAID b", module.children.map(child => basename(child.id)).join(","));\n});\n',
    "before.cjs": 'require("./quick.mjs");\n',
    "bunfig.toml": '[test]\npreload = ["./before.cjs"]\n',
    "package.json": '{ "name": "main-module", "private": true }\n',
    "quick.mjs": 'export const pace = "quick";\n',
  },
};
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

for (const [project, files] of Object.entries(projects)) {
  test(`a deleted entry stays a child of ${project}`, async () => {
    using dir = tempDir("aot-the-children-after-a-delete-", files);
    const tests = Object.keys(files)
      .filter(file => file.includes(".test."))
      .map(file => `./${file}`);
    const [plain, compiled] = await Promise.all([
      run([bunExe(), "test", ...tests], String(dir), bunEnv),
      run([bunExe(), "test", "--aot", ...tests], String(dir), bunEnv),
    ]);
    expect(saidIn(plain.stdout)).toHaveLength(2);
    expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
    expect(compiled.exitCode).toBe(plain.exitCode);
  });
}
