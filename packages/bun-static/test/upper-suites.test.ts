// Other files of the suite, with their cells in the upper heap. DEVELOPING.md lists those that pass there.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

test.skipIf(!hasTier || isASAN || targetsASAN).each([
  ["arrays", "always"],
  ["integer-keys", "always"],
  ["appends", "always"],
  ["keys", "soon"],
])(
  "%s, %s",
  async (name, BUN_STATIC_UPPER_HEAP) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--timeout=400000", join(import.meta.dir, name + ".test.ts")],
      env: { ...bunEnv, BUN_STATIC_UPPER_HEAP, BUN_STATIC_UPPER_SEED: BUN_STATIC_UPPER_HEAP === "soon" ? "6" : "1" },
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toMatch(/ [1-9]\d* pass\n[^]* 0 fail\n/);
    expect(exitCode).toBe(0);
  },
  900_000,
);
