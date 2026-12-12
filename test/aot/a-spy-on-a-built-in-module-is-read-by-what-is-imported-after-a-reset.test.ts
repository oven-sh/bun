import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A spy on a method of a built-in module, then vi.resetModules(). What is imported again reads the spy, what was imported before does not.
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

for (const [name, importOfTest] of [
  ["a default import", `import fs from "node:fs";`],
  ["require()", `const fs = require("node:fs");`],
]) {
  for (const [how, store] of [
    ["vi.spyOn()", `vi.spyOn(fs, "existsSync").mockReturnValue(true);`],
    ["a store", `fs.existsSync = () => true;`],
  ]) {
    test(`${how} on what ${name} gave, then vi.resetModules()`, async () => {
      using dir = tempDir("aot-spy-then-reset", {
        "package.json": "{}\n",
        "user.ts": `import { existsSync } from "node:fs";\nexport const read = () => existsSync("./nothing");\n`,
        "a.test.ts": `import { test, vi } from "bun:test";
${importOfTest}
test("a", async () => {
  const before = await import("./user.ts");
  const real = fs.existsSync;
  ${store}
  vi.resetModules();
  const after = await import("./user.ts");
  console.log("HEARD", before.read(), after.read());
  fs.existsSync = real;
  vi.resetModules();
  console.log("HEARD", before.read(), (await import("./user.ts")).read());
});
`,
      });
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", "./a.test.ts"], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", "./a.test.ts"], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD false true", "HEARD false false"]);
      expect(heardIn(compiled.stdout)).toEqual(["HEARD false true", "HEARD false false"]);
      expect(compiled.exitCode).toBe(0);
    });
  }
}
