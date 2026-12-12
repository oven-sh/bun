import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks an ES module, and a test file require()s it. mock.module() mocks it again with an async factory: until that settles, require() gives the mock of the preload.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const firstFiles = {
  "a test file that loads nothing": ``,
  "a test file that imports it": `await import("./clock.ts");`,
};
const mocks = {
  "mock.module()": `mock.module("./clock.ts", () => ({ hour: "noon" }));`,
  "mock.module() in a hook": `beforeAll(() => {\n  mock.module("./clock.ts", () => ({ hour: "noon" }));\n});`,
};

for (const [first, inFirst] of Object.entries(firstFiles)) {
  for (const [mock, inPreload] of Object.entries(mocks)) {
    test(`${mock}, ${first}`, async () => {
      using dir = tempDir("aot-require-mock", {
        "package.json": "{}\n",
        "clock.ts": `export const hour = "one";\n`,
        "setup.ts": `import { beforeAll, mock } from "bun:test";\n${inPreload}\n`,
        "a.test.cjs": `const { test } = require("bun:test");\ntest("a", async () => {\n  ${inFirst}\n});\n`,
        "b.test.cjs": `const { mock, test } = require("bun:test");
test("b", async () => {
  console.log("HEARD", require("./clock.ts").hour);
  const settled = mock.module("./clock.ts", async () => {
    await import("node:events");
    return { hour: "five" };
  });
  console.log("HEARD", require("./clock.ts").hour);
  await settled;
  console.log("HEARD", require("./clock.ts").hour);
});
`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.cjs", "./b.test.cjs"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD noon", "HEARD noon", "HEARD five"]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(plain.exitCode);
    });
  }
}
