import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe, tempDir } from "../../../test/harness";
import { buildClosed, hasTier, run } from "./comparing";

describe.concurrent.skipIf(!hasTier)("a closed program whose event loop the engine runs", () => {
  test.each([[[]], [["--check"]]])("prints the same as Bun, in the same order %j", async flags => {
    using directory = tempDir("bun-static-printing", {});
    const [cwd, source] = [`${directory}`, join(import.meta.dir, "closed-io/printing.js")];
    await buildClosed(source, cwd, ...flags);
    // In a pipe, the order would depend on whether it has filled up.
    const viaFile = ["sh", "-c", '"$@" > printed && cat printed', "sh"];
    for (const seed of ["1", "2", "3"]) {
      const args = [seed, flags.length ? "50" : "500"];
      const expected = await run([...viaFile, bunExe(), source, ...args], cwd);
      expect(expected.stdout).toContain("between");
      const actual = await run([...viaFile, "./main", ...args], cwd, { BUN_STATIC_STRESS: seed });
      expect(actual).toEqual({ ...expected, exitCode: 0 });
    }
  });

  test("prints plain data by itself, unless the engine would do that differently", async () => {
    using directory = tempDir("bun-static-printing", {});
    const [cwd, source] = [`${directory}`, join(import.meta.dir, "closed-io/printing-settings.js")];
    await buildClosed(source, cwd);
    const { stderr } = await run(["./main"], cwd, { BUN_STATIC_STATS: "requests" });
    expect(stderr).toMatch(/^request: call /m);
    expect(stderr).not.toMatch(/^request: read /m);
    const colors = { FORCE_COLOR: "1", NO_COLOR: undefined };
    for (const [way, variables] of [
      ["", {}],
      ["", colors],
      ["", { BUN_OPTIONS: "--console-depth=1" }],
      ["nested", {}],
      ["unusual", {}],
    ] as const)
      expect([way, await run(["./main", way], cwd, variables)]).toEqual([
        way,
        await run([bunExe(), source, way], cwd, variables),
      ]);
  });
});
