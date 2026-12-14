import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A preload mocks a built-in module and loads code that uses it. The next test file gets that mock back,
// also after a test file that reset the modules and mocked the module itself.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
async function both(files: Record<string, string>, args: string[]) {
  using dir = tempDir("aot-mock", { "package.json": "{}\n", ...files });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "test", ...args], String(dir), bunEnv),
    run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
  ]);
  return { plain, compiled };
}

const ends = {
  "vi.unmock()": `vi.unmock("node:path");`,
  "vi.doMock()": `vi.doMock("node:path", () => ({ join: () => "test" }));`,
  "mock.module()": `mock.module("node:path", () => ({ join: () => "test" }));`,
};

for (const [name, statement] of Object.entries(ends)) {
  for (const order of ["after", "before"]) {
    test(`${name} ${order} vi.resetModules() over the preload's mock of a built-in module`, async () => {
      const statements = order === "after" ? ["vi.resetModules();", statement] : [statement, "vi.resetModules();"];
      const { plain, compiled } = await both(
        {
          "setup.ts": `import { mock } from "bun:test";
mock.module("node:path", () => ({ join: () => "preload" }));
await import("./user.ts");
`,
          "user.ts": `import { join } from "node:path";
export const read = () => join("a", "b");
`,
          "a.test.ts": `import { mock, test, vi } from "bun:test";
test("a", () => {
  ${statements.join("\n  ")}
});
`,
          "b.test.ts": `import { test } from "bun:test";
import { read } from "./user.ts";
test("b", async () => console.log("HEARD", read(), (await import("node:path")).join("a", "b")));
`,
        },
        ["--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"],
      );
      expect(heardIn(plain.stdout)).toEqual(["HEARD preload preload"]);
      expect(heardIn(compiled.stdout)).toEqual(["HEARD preload preload"]);
      expect(compiled.exitCode).toBe(0);
    });
  }
}
