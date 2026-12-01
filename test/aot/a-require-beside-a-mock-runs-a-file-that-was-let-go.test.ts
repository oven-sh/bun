import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

test("require() beside a waiting mock runs a file whose run the mock let go", async () => {
  using dir = tempDir("aot-file-that-was-let-go", {
    "package.json": `
      { "name": "file-that-was-let-go" }
    `,
    "store.ts": `
      globalThis.storeRuns = (globalThis.storeRuns ?? 0) + 1;
      console.log("ran store", storeRuns);
      export const id = "store" + storeRuns;
    `,
    "setup.ts": `
      import { mock } from "bun:test";
      import * as store from "./store.ts";
      console.log("setup", store.id);
      mock.module("./store.ts", () => ({ id: "patched" }));
    `,
    "a.test.ts": `
      import { test, vi } from "bun:test";
      import * as store from "./store.ts";
      test("required", async () => {
        vi.doMock("./store.ts", async () => {
          await 1;
          return { id: "late" };
        });
        console.log("static", store.id);
        console.log("required", require("./store.ts").id);
      });
    `,
  });
  const seenWith = async (...flags: string[]) => {
    const { stdout, exitCode } = await run(
      [bunExe(), "test", ...flags, "--preload", "./setup.ts", "./a.test.ts"],
      String(dir),
      bunEnv,
    );
    return { lines: stdout.split("\n").filter(line => /^(setup|ran|static|required) /.test(line)), exitCode };
  };
  const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
  expect(plain.lines).toContain("required store2");
  expect(compiled).toEqual(plain);
}, 120_000);
