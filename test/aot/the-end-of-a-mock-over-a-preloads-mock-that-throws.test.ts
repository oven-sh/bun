import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A hook of a preload mocks a file that a test file has imported, and a test mocks it again. When the test's mock ends,
// the mock of the hook is back, and reading what its factory made may throw by then.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const getters = ["default", "__esModule"];

for (const name of getters) {
  test(`the getter "${name}" of a preload's mock throws at the end of a test file`, async () => {
    using dir = tempDir("aot-end-of-mock", {
      "package.json": "{}\n",
      "rate.ts": `export const tag = "real";\n`,
      "app.ts": `import { tag } from "./rate.ts";\nexport const read = () => tag;\n`,
      "setup.ts": `import { beforeEach, vi } from "bun:test";
let laid = false;
beforeEach(() => {
  if (laid) return;
  laid = true;
  vi.doMock("./rate.ts", () => ({
    tag: "hook",
    get ${name}() {
      if (globalThis.breaks) throw new Error("broken");
      return undefined;
    },
  }));
});
`,
      "a.test.ts": `import { test, vi } from "bun:test";
import { read } from "./app.ts";
test("a", async () => {
  vi.doMock("./rate.ts", () => ({ tag: "test" }));
  console.log("HEARD", read(), (await import("./rate.ts")).tag);
  globalThis.breaks = true;
});
`,
      "b.test.ts": `import { test } from "bun:test";
import { read } from "./app.ts";
globalThis.breaks = false;
test("b", async () => console.log("HEARD", read(), (await import("./rate.ts")).tag));
`,
    });
    const args = ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"];
    const [plain, compiled] = await Promise.all([
      run([bunExe(), "test", ...args], String(dir), bunEnv),
      run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
    ]);
    expect(heardIn(plain.stdout)).toEqual(["HEARD hook test", "HEARD hook hook"]);
    expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
    expect(compiled.exitCode).toBe(plain.exitCode);
  });
}
