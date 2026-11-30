import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const projects = {
  "two CommonJS test files": {
    "a.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID a\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"a\", () => {});\n",
    "b.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID b\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"b\", () => {});\n",
    "package.json": "{ \"name\": \"main-module\", \"private\": true }\n",
    "quick.mjs": "export const pace = \"quick\";\n",
  },
  "a preload that is an ES module": {
    "a.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID a\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"a\", () => {});\n",
    "b.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID b\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"b\", () => {});\n",
    "before.mjs": "import \"./quick.mjs\";\n",
    "bunfig.toml": "[test]\npreload = [\"./before.mjs\"]\n",
    "package.json": "{ \"name\": \"main-module\", \"private\": true }\n",
    "quick.mjs": "export const pace = \"quick\";\n",
  },
  "a first file that deletes its own entry": {
    "a.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID a\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"a\", () => {\n  delete require.cache[__filename];\n});\n",
    "b.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID b\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"b\", () => {});\n",
    "package.json": "{ \"name\": \"main-module\", \"private\": true }\n",
    "quick.mjs": "export const pace = \"quick\";\n",
  },
  "a first file that deletes the entry of another": {
    "a.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID a\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"a\", () => {\n  require(\"./quick.mjs\");\n  delete require.cache[require.resolve(\"./quick.mjs\")];\n});\n",
    "b.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID b\", module.id === \".\" ? \"the main module\" : \"another module\");\ntest(\"b\", () => {});\n",
    "package.json": "{ \"name\": \"main-module\", \"private\": true }\n",
    "quick.mjs": "export const pace = \"quick\";\n",
  },
};
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID"));

for (const [project, files] of Object.entries(projects)) {
  test(`the main module of a run with ${project}`, async () => {
    using dir = tempDir("aot-the-main-module-of-a-run-of-", files);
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
