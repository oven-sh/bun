import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

test("the next test file gets the run of the preload back", async () => {
  using dir = tempDir("aot-reset-after-an-unmock", {
    "package.json": `{ "name": "reset-after-an-unmock" }`,
    "store.cjs": `
      globalThis.storeRuns = (globalThis.storeRuns ?? 0) + 1;
      console.log("ran store", storeRuns);
      exports.run = storeRuns;
    `,
    "setup.ts": `
      import { vi } from "bun:test";
      const store = require("./store.cjs");
      const actual = await vi.importActual("./store.cjs");
      console.log("setup", store.run, actual.run);
    `,
    "a.test.ts": `
      import { test, vi } from "bun:test";
      test("mocked", async () => {
        vi.doMock("./store.cjs", () => ({ run: "mocked" }));
        console.log("first mocked", (await import("./store.cjs")).run);
      });
      test("ended", () => {
        vi.doUnmock("./store.cjs");
        vi.resetModules();
      });
      test("loaded again", async () => {
        console.log("first required", require("./store.cjs").run);
        console.log("first imported", (await import("./store.cjs")).run);
      });
    `,
    "b.test.ts": `
      import { test } from "bun:test";
      test("next", async () => {
        console.log("second required", require("./store.cjs").run);
        console.log("second imported", (await import("./store.cjs")).run);
      });
    `,
  });
  const seenWith = async (...flags: string[]) => {
    const { stdout, exitCode } = await run(
      [bunExe(), "test", ...flags, "--preload", "./setup.ts", "./a.test.ts", "./b.test.ts"],
      String(dir),
      bunEnv,
    );
    return { lines: stdout.split("\n").filter(line => /^(setup|first|second|ran) /.test(line)), exitCode };
  };
  const [plain, compiled] = await Promise.all([seenWith(), seenWith("--aot")]);
  expect(plain.lines).toContain("second required 1");
  expect(compiled).toEqual(plain);
}, 120_000);
