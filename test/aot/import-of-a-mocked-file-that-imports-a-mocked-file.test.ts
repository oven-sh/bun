import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// A test import()s a file that it mocks through jest.requireActual(). The file imports one that an async factory mocks through vi.importActual().

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));

for (const outer of ["vi.mock", "mock.module"]) {
  for (const inner of ["vi.mock", "jest.mock"]) {
    test(`${outer}() of a file that imports what ${inner}() mocks`, async () => {
      using dir = tempDir("aot-import-of-mock", {
        "package.json": "{}\n",
        "low.ts": `export const low = () => "low";\n`,
        "top.ts": `import { low } from "./low.ts";\nexport const top = () => "top";\nexport const below = () => low();\n`,
        "a.test.ts": `import { jest, mock, test, vi } from "bun:test";
${outer}("./top.ts", () => ({ ...jest.requireActual("./top.ts"), top: () => "mock of top" }));
${inner}("./low.ts", async () => ({ ...(await vi.importActual("./low.ts")), low: () => "mock of low" }));
test("imports", async () => {
  const { top, below } = await import("./top.ts");
  console.log("HEARD", top(), below());
});
`,
      });
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", "./a.test.ts"], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", "./a.test.ts"], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD mock of top mock of low"]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}
