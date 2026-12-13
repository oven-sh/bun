import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

test("require() gets the default of a preload mock back behind vi.doUnmock()", async () => {
  using dir = tempDir("aot-restored-preload-mock", {
    "package.json": `
      { "name": "restored-preload-mock" }
    `,
    "store.ts": `
      export const id = "store";
    `,
    "setup.ts": `
      import { mock } from "bun:test";
      mock.module("./store.ts", () => ({ __esModule: true, default: { id: "default" }, id: "named" }));
    `,
    "a.test.ts": `
      import { test, vi } from "bun:test";
      import * as store from "./store.ts";
      test("restored", async () => {
        console.log("first", store.id, require("./store.ts").id);
        vi.doMock("./store.ts", async () => {
          await 1;
          return { id: "late" };
        });
        console.log("beside", require("./store.ts").id);
        console.log("mocked", (await import("./store.ts")).id);
        vi.doUnmock("./store.ts");
        console.log("after", require("./store.ts").id, (await import("./store.ts")).id);
      });
    `,
  });
  const seenWith = async (...flags: string[]) => {
    const { stdout, exitCode } = await run(
      [bunExe(), "test", ...flags, "--preload", "./setup.ts", "./a.test.ts"],
      String(dir),
      bunEnv,
    );
    return { lines: stdout.split("\n").filter(line => /^(first|beside|mocked|after) /.test(line)), exitCode };
  };
  const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
  expect(plain.lines).toContain("after default named");
  expect(compiled).toEqual(plain);
}, 120_000);
