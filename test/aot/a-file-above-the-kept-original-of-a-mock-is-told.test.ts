import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// In `bun test` the original of a mocked file runs again when jest.requireActual() takes it after a mock of what it requires. Where a compiled run keeps it, it names the file or one that requires it.
const projects = {
  "that requires it": {
    "a.test.cjs": "const { jest, test } = require(\"bun:test\");\nconsole.log(\"SAID a\", require(\"./axle.cjs\").turns());\njest.mock(\"./axle.cjs\", () => ({ turns: () => \"mock a\" }));\ntest(\"a\", () => {\n  delete require.cache[require.resolve(\"./axle.cjs\")];\n  console.log(\"SAID a\", require(\"./cart.cjs\").turns());\n});\n",
    "axle.cjs": "const wheel = require(\"./wheel.cjs\");\nconsole.log(\"axle runs\");\nexports.turns = () => \"axle \" + wheel.turns();\n",
    "b.test.cjs": "const { jest, test } = require(\"bun:test\");\njest.doMock(\"./axle.cjs\", () => ({ turns: () => \"mock b\" }));\ntest(\"b\", () => {\n  console.log(\"SAID b\", jest.requireActual(\"./cart.cjs\").turns());\n  jest.mock(\"./wheel.cjs\", () => ({ turns: () => \"mocked wheel\" }));\n  console.log(\"SAID b\", jest.requireActual(\"./axle.cjs\").turns());\n});\n",
    "cart.cjs": "const wheel = require(\"./wheel.cjs\");\nconst axle = require(\"./axle.cjs\");\nconsole.log(\"cart runs\");\nexports.turns = () => wheel.turns() + \"/\" + axle.turns();\n",
    "wheel.cjs": "console.log(\"wheel runs\");\nexports.turns = () => \"round\";\n",
  },
  "itself": {
    "a.test.cjs": "const { test } = require(\"bun:test\");\nconsole.log(\"SAID a\", require(\"./axle.cjs\").turns());\ntest(\"a\", () => {});\n",
    "axle.cjs": "const wheel = require(\"./wheel.cjs\");\nconsole.log(\"axle runs\");\nexports.turns = () => \"axle \" + wheel.turns();\n",
    "b.test.cjs": "const { jest, test } = require(\"bun:test\");\njest.doMock(\"./axle.cjs\", () => ({ turns: () => \"mock b\" }));\ntest(\"b\", () => {\n  console.log(\"SAID b\", require(\"./axle.cjs\").turns());\n  jest.mock(\"./wheel.cjs\", () => ({ turns: () => \"mocked wheel\" }));\n  console.log(\"SAID b\", jest.requireActual(\"./axle.cjs\").turns());\n});\n",
    "wheel.cjs": "console.log(\"wheel runs\");\nexports.turns = () => \"round\";\n",
  },
  "itself, behind an ES module": {
    "a.test.mjs": "import { test } from \"bun:test\";\nimport { createRequire } from \"node:module\";\nconst require = createRequire(import.meta.url);\nconsole.log(\"SAID a\", require(\"./axle.cjs\").turns());\ntest(\"a\", () => {});\n",
    "axle.cjs": "const wheel = require(\"./wheel.cjs\");\nconsole.log(\"axle runs\");\nexports.turns = () => \"axle \" + wheel.turns();\n",
    "b.test.cjs": "const { jest, test } = require(\"bun:test\");\njest.doMock(\"./axle.cjs\", () => ({ turns: () => \"mock b\" }));\ntest(\"b\", () => {\n  console.log(\"SAID b\", require(\"./axle.cjs\").turns());\n  jest.mock(\"./wheel.cjs\", () => ({ turns: () => \"mocked wheel\" }));\n  console.log(\"SAID b\", jest.requireActual(\"./axle.cjs\").turns());\n});\n",
    "wheel.cjs": "console.log(\"wheel runs\");\nexports.turns = () => \"round\";\n",
  },
};
const saidIn = (text: string) => text.split("\n").filter(line => line.startsWith("SAID") || line.endsWith(" runs"));
const isNamed = (text: string) => /^ {2}(axle|cart|wheel)\.cjs[:,] /m.test(text);

for (const [project, files] of Object.entries(projects)) {
  test(`the original of a mocked file, after a mock of what it requires, and the file ${project}`, async () => {
    using dir = tempDir("aot-kept-original", files);
    const tests = Object.keys(files).filter(file => file.includes(".test.")).map(file => `./${file}`);
    const [plain, compiled] = await Promise.all([
      run([bunExe(), "test", ...tests], String(dir), bunEnv),
      run([bunExe(), "test", "--aot", ...tests], String(dir), bunEnv),
    ]);
    expect(saidIn(plain.stdout)).toContain("SAID b axle mocked wheel");
    expect(compiled.exitCode).toBe(plain.exitCode);
    if (!isNamed(compiled.stderr)) expect(saidIn(compiled.stdout)).toEqual(saidIn(plain.stdout));
  });
}
