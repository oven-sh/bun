import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A CommonJS helper mocks a CommonJS file that a module beside it imports. The test mocks the file again:
// mock.module() and jest.mock() reach the module that is linked to it, vi.doMock() reaches later imports alone.
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

for (const [name, user] of Object.entries({
  "a name": `import { rate } from "./api.cjs";\nexport const get = () => rate();\n`,
  "the namespace": `import * as api from "./api.cjs";\nexport const get = () => api.rate();\n`,
})) {
  for (const how of ["mock.module", "jest.mock", "vi.doMock"]) {
    test(`${how}() over the helper's mock, whose importer imports ${name}`, async () => {
      using dir = tempDir("aot-mock-twice", {
        "package.json": "{}\n",
        "api.cjs": `exports.rate = () => "real";\n`,
        "app.ts": user,
        "helper.cjs": `const { mock } = require("bun:test");\nmock.module("./api.cjs", () => ({ rate: () => "first" }));\nexports.ready = true;\n`,
        "a.test.ts": `import { jest, mock, test, vi } from "bun:test";
import { ready } from "./helper.cjs";
import { get } from "./app.ts";
test("a", async () => {
  console.log("HEARD", ready, get());
  ${how}("./api.cjs", () => ({ rate: () => "second" }));
  console.log("HEARD", get());
  console.log("HEARD", (await import("./app.ts")).get(), (await import("./api.cjs")).rate());
});
`,
        "b.test.ts": `import { test } from "bun:test";
import { get } from "./app.ts";
test("b", () => console.log("HEARD", get()));
`,
      });
      const args = ["test", "./a.test.ts", "./b.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), ...args], String(dir), bunEnv),
        run([bunExe(), ...args, "--aot"], String(dir), bunEnv),
      ]);
      const linked = how === "vi.doMock" ? "first" : "second";
      const expected = ["HEARD true first", `HEARD ${linked}`, "HEARD second second", "HEARD real"];
      // Plain `bun test` may request the file before the helper mocks it, and then its importer keeps the real one.
      // After vi.doMock() that shows in the second line alone.
      const heard = heardIn(plain.stdout);
      const first = how !== "vi.doMock" && heard[0] === expected[0] ? 0 : 2;
      expect(heard.slice(first)).toEqual(expected.slice(first));
      expect(heardIn(compiled.stdout)).toEqual(expected);
      expect(compiled.exitCode).toBe(0);
    });
  }
}
