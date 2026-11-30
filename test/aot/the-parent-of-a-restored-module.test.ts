import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const projects = {
  "require() has asked for": {
    "a.test.cjs": "const { jest, test } = require(\"bun:test\");\nconst { basename } = require(\"node:path\");\nconst parentOf = path => {\n  const entry = require.cache[require.resolve(path)];\n  return entry && (entry.parent ? basename(entry.parent.id) : String(entry.parent));\n};\ntest(\"a\", () => {\n  console.log(\"SAID a\", require(\"./quick.mjs\").pace, parentOf(\"./quick.mjs\"));\n  jest.resetModules();\n});\n",
    "b.test.cjs": "const { jest, test } = require(\"bun:test\");\nconst { basename } = require(\"node:path\");\nconst parentOf = path => {\n  const entry = require.cache[require.resolve(path)];\n  return entry && (entry.parent ? basename(entry.parent.id) : String(entry.parent));\n};\ntest(\"b\", () => {\n  console.log(\"SAID b\", parentOf(\"./quick.mjs\"));\n});\n",
    "before.mjs": "import \"./quick.mjs\";\n",
    "bunfig.toml": "[test]\npreload = [\"./before.mjs\"]\n",
    "package.json": "{ \"name\": \"restored\", \"private\": true }\n",
    "quick.mjs": "export const pace = \"quick\";\n",
  },
};
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

for (const [project, files] of Object.entries(projects)) {
  test(`the parent of a module of a preload that ${project}`, async () => {
    using dir = tempDir("aot-require-cache-entry", files);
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
