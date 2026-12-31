import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A spy on a method of a built-in module, then vi.resetModules(). What is imported for the first time then reads the spy.
const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

for (const [how, store] of [
  ["vi.spyOn()", `vi.spyOn(fs, "existsSync").mockReturnValue("spy");`],
  ["a store", `fs.existsSync = () => "spy";`],
]) {
  for (const [name, user] of [
    ["imports", `import { existsSync } from "node:fs";\nexport const read = () => existsSync("./nothing");\n`],
    ["re-exports", `export { read } from "./names.ts";\n`],
  ]) {
    for (const others of [
      "no other test file",
      "a test file that imports it too",
      "a test file that mocks the module",
    ]) {
      test(`${how} and a module that ${name} the name, beside ${others}`, async () => {
        using dir = tempDir("aot-spy-then-reset", {
          "package.json": "{}\n",
          "user.ts": user,
          "names.ts": `import { existsSync } from "node:fs";\nexport const read = () => existsSync("./nothing");\n`,
          "a.test.ts": `import { test, vi } from "bun:test";
import fs from "node:fs";
const real = fs.existsSync;
test("a", async () => {
  ${store}
  vi.resetModules();
  console.log("HEARD", (await import("./user.ts")).read(), real("./nothing"));
  fs.existsSync = real;
  vi.resetModules();
  console.log("HEARD", (await import("./user.ts")).read());
});
`,
          "b.test.ts": `import { test, vi } from "bun:test";
${others === "a test file that mocks the module" ? `vi.mock("node:fs", () => ({ existsSync: () => "mock" }));` : ""}
import { read } from "./user.ts";
test("b", () => console.log("HEARD", read()));
`,
        });
        const alone = others === "no other test file";
        const args = ["test", "./a.test.ts", ...(alone ? [] : ["./b.test.ts"])];
        const [plain, compiled] = await Promise.all([
          run([bunExe(), ...args], String(dir), bunEnv),
          run([bunExe(), ...args, "--aot"], String(dir), bunEnv),
        ]);
        const last = { "no other test file": [], "a test file that imports it too": ["HEARD false"] }[others] ?? [
          "HEARD mock",
        ];
        expect(heardIn(plain.stdout)).toEqual(["HEARD spy false", "HEARD false", ...last]);
        expect(heardIn(compiled.stdout)).toEqual(["HEARD spy false", "HEARD false", ...last]);
        expect(compiled.exitCode).toBe(0);
      });
    }
  }
}
