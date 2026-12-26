import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

test.skipIf(!hasTier)(
  "fused built-ins do what they do apart",
  async () => {
    using directory = scratch();
    const [source, exe, profile] = [
      join(import.meta.dir, "parts/idioms.js"),
      ...["exe", "profile"].map(directory.file),
    ];
    const expected = await run([process.execPath, source, "all"]);
    for (const flags of [[], ["--record", profile], ["--profile", profile], ["--profile", profile, "--check"]]) {
      const cli = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe];
      expect(await run([...cli, "--sealed", ...flags], {}, 600)).toMatchObject({ code: 0 });
      if (flags[0] === "--record") expect(await run([exe])).toMatchObject({ code: 0 });
      else expect(await run([exe, "all"])).toEqual({ ...expected, code: 0 });
    }
  },
  900_000,
);
