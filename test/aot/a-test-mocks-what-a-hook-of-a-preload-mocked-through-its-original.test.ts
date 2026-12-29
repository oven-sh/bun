import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// beforeEach() in a preload mocks a file with the file's own exports and some others. A test that mocks the file again gets
// its own mock: what imported the file before is loaded again.

const heardIn = (text: string) => text.split("\n").filter(line => line.startsWith("HEARD"));
const hooks = ["vi.doMock", "mock.module", "jest.mock"];
const factories = {
  "vi.importActual()": `async () => ({ ...(await vi.importActual("./tides.ts")), moon: "hook " + night })`,
  "jest.requireActual()": `() => ({ ...jest.requireActual("./tides.ts"), moon: "hook " + night })`,
};

for (const hook of hooks) {
  for (const [original, factory] of Object.entries(factories)) {
    test(`vi.doMock() in a test over ${hook}() with ${original} in a hook of a preload`, async () => {
      using dir = tempDir("aot-mock-over-hook", {
        "package.json": "{}\n",
        "tides.ts": `export const flood = "flood";\nexport const moon = "real";\n`,
        "harbor.ts": `import { flood, moon } from "./tides.ts";
globalThis.harbors = (globalThis.harbors ?? 0) + 1;
const number = globalThis.harbors;
export const report = () => [number, moon, flood].join(", ");
`,
        "setup.ts": `import { beforeEach, jest, mock, vi } from "bun:test";
let nights = 0;
beforeEach(async () => {
  const night = ++nights;
  await ${hook}("./tides.ts", ${factory});
});
`,
        "a.test.ts": `import { test, vi } from "bun:test";
test("under the mock of the hook", async () => {
  console.log("HEARD", (await import("./harbor.ts")).report());
});
test("under a mock of its own", async () => {
  vi.doMock("./tides.ts", () => ({ flood: "no flood", moon: "no moon" }));
  console.log("HEARD", (await import("./harbor.ts")).report());
});
`,
      });
      const args = ["--preload", "./setup.ts", "./a.test.ts"];
      const [plain, compiled] = await Promise.all([
        run([bunExe(), "test", ...args], String(dir), bunEnv),
        run([bunExe(), "test", "--aot", ...args], String(dir), bunEnv),
      ]);
      expect(heardIn(plain.stdout)).toEqual(["HEARD 1, hook 1, flood", "HEARD 2, no moon, no flood"]);
      expect(heardIn(compiled.stdout)).toEqual(heardIn(plain.stdout));
      expect(compiled.exitCode).toBe(0);
    });
  }
}
