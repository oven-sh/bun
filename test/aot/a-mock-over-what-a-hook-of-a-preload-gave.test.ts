import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A hook of a preload mocks a module that the test file has imported, and a test mocks it again with vi.doMock().
// What imported the module before the second call keeps what the hook gave it.
const call = (value: string) => `vi.doMock("./rate.ts", () => ({ tag: "${value}" }));`;
const heard = `console.log("HEARD", read(), (await import("./rate.ts")).tag, (await import("./late.ts")).read(), read());`;
const app = `import { tag } from "./rate.ts";\nexport const read = () => tag;\n`;
const bodies = {
  "once": [`${call("first")} ${heard}`],
  "twice": [`${call("first")} ${heard} ${call("second")} ${heard}`],
  "in each of two tests": [
    `${call("first")} ${heard}`,
    `${call("second")} console.log("HEARD", read(), (await import("./rate.ts")).tag, read());`,
  ],
  "and takes the mock away": [`${call("first")} ${heard} vi.doUnmock("./rate.ts"); console.log("HEARD", read());`],
};
const hooks = {
  "beforeEach() with vi.doMock()": `beforeEach(() => { ${call("hook")} });\n`,
  "beforeAll() with vi.doMock()": `beforeAll(() => { ${call("hook")} });\n`,
  "beforeEach() with mock.module()": `beforeEach(() => { mock.module("./rate.ts", () => ({ tag: "hook" })); });\n`,
};
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

for (const [hook, setup] of Object.entries(hooks)) {
  for (const [times, tests] of Object.entries(bodies)) {
    test(`${hook} in a preload, and a test mocks it ${times}`, async () => {
      using dir = tempDir("aot-mock-over-hook", {
        "package.json": "{}\n",
        "rate.ts": `export const tag = "real";\n`,
        "app.ts": app,
        "late.ts": app,
        "setup.ts": `import { beforeAll, beforeEach, mock, vi } from "bun:test";\n${setup}`,
        "a.test.ts":
          `import { test, vi } from "bun:test";\nimport { read } from "./app.ts";\n` +
          tests.map((body, index) => `test("${index}", async () => { ${body} });\n`).join(""),
        "b.test.ts": `import { test } from "bun:test";\nimport { read } from "./app.ts";\ntest("after", () => console.log("HEARD after", read()));\n`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)[0]).toBe("HEARD hook first first hook");
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(plain.exitCode);
    });
  }
}
