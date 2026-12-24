// Strings of the heap as keys, and the short ways into maps and sets.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe, isASAN, tempDir } from "../../../test/harness";
import { buildInParts, hasTier, run } from "./comparing";
import { targetsASAN } from "./tier";

describe.concurrent.skipIf(!hasTier)("lookups", () => {
  for (const mode of ["plain", "checked", "profiled"])
    test.each(["texts", "tables"])(
      `%s, ${mode}`,
      async name => {
        using directory = tempDir("bun-static-lookups", {});
        const [source, cwd] = [join(import.meta.dir, `lookups/${name}.cjs`), `${directory}`];
        const [flags, variables] = [mode === "checked" ? ["--check"] : [], { SEALED: mode === "profiled" ? "1" : "" }];
        if (mode === "profiled") {
          const profile = join(cwd, "profile");
          await run([await buildInParts(source, cwd, "--sealed", "--record", profile), "9"], cwd, variables);
          flags.push("--sealed", "--profile", profile);
        }
        const exe = await buildInParts(source, cwd, ...flags);
        for (const seed of ["1", "2"]) {
          const expected = await run([bunExe(), source, seed], cwd, variables);
          expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
          expect(await run([exe, seed], cwd, variables)).toEqual(expected);
        }
      },
      600_000,
    );

  test.skipIf(isASAN || targetsASAN)(
    "go on in the upper heap",
    async () => {
      using directory = tempDir("bun-static-lookups", {});
      const [cli, source] = ["../cli.ts", "lookups/crossing.cjs"].map(name => join(import.meta.dir, name));
      const build = [bunExe(), cli, source, "-o", "main", "--without", "inference"];
      expect(await run(build, `${directory}`, { BUN_STATIC_LOWER_HEAP: "6" })).toMatchObject({ exitCode: 0 });
      expect(await run(["./main", "20000"], `${directory}`)).toEqual({
        stdout: "24 s19999\n",
        stderr: "",
        exitCode: 0,
      });
    },
    300_000,
  );

  test.skipIf(isASAN)(
    "adding a key does not watch a chain of scopes",
    async () => {
      using directory = tempDir("bun-static-lookups", {});
      const exe = await buildInParts(join(import.meta.dir, "lookups/scopes.cjs"), `${directory}`);
      const { stdout, ...rest } = await run([exe], `${directory}`);
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
      expect(parseFloat(stdout)).toBeLessThan(10);
    },
    300_000,
  );
});
