import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// Reading require.cache[path] of an imported ES module makes an entry, so no later CommonJS file is the first one.
const projects = {
  "an entry that reading require.cache has made": {
    "a.test.mjs": "import { test } from \"bun:test\";\nimport { createRequire } from \"node:module\";\nconst require = createRequire(import.meta.url);\ntest(\"a\", async () => {\n  await import(\"./quick.mjs\");\n  console.log(\"SAID a\", typeof require.cache[require.resolve(\"./quick.mjs\")]);\n});\n",
    "b.test.cjs": "const { test } = require(\"bun:test\");\ntest(\"b\", () => {\n  console.log(\"SAID b\", require(\"./helper.cjs\").parent);\n});\n",
    "helper.cjs": "exports.parent = module.parent && module.parent.id === \".\" ? \"the main module\" : \"another module\";\n",
    "package.json": "{ \"name\": \"entry\", \"private\": true }\n",
    "quick.mjs": "export const pace = \"quick\";\n",
  },
};
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

for (const [project, files] of Object.entries(projects)) {
  test(`the first CommonJS test file after ${project}`, async () => {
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
