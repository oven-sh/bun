import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A test file spies on a method of a built-in module, resets the modules and imports a module that uses it.
// A later test file mocks the built-in module: the mock is read in place of the spy.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

for (const [name, user] of [
  ["a name", `import { existsSync } from "node:fs";\nexport const read = () => existsSync("./nothing");\n`],
  ["the default export", `import fs from "node:fs";\nexport const read = () => fs.existsSync("./nothing");\n`],
]) {
  for (const mock of ["vi.mock", "mock.module"]) {
    test(`${mock}() of a built-in module of which ${name} is imported`, async () => {
      using dir = tempDir("aot-spy-then-mock", {
        "package.json": "{}\n",
        "user.ts": user,
        "a.test.ts": `import { test, vi } from "bun:test";
import fs from "node:fs";
test("a", async () => {
  vi.spyOn(fs, "existsSync").mockReturnValue("spy");
  vi.resetModules();
  (await import("./user.ts")).read();
  vi.restoreAllMocks();
});
`,
        "b.test.ts": `import { mock, test, vi } from "bun:test";
import { read } from "./user.ts";
${mock}("node:fs", () => ({ existsSync: () => "mock", default: { existsSync: () => "mock" } }));
test("b", () => console.log("HEARD", read()));
`,
      });
      const args = ["test", "./a.test.ts", "./b.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), ...args], String(dir), bunEnv),
        run([bunExe(), ...args, "--aot"], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD mock"]);
      expect(heardIn(compiled.stdout)).toEqual(["HEARD mock"]);
      expect(compiled.exitCode).toBe(0);
    });
  }
}
