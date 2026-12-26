import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

async function build(name: string, exe: string, ...flags: string[]) {
  const [cli, source] = ["../cli.ts", "long-sources/" + name].map(path => join(import.meta.dir, path));
  const built = await run([process.execPath, cli, source, "-o", exe, "--without=inference", ...flags], {}, 600);
  expect(built.code, built.errors).toBe(0);
  return source;
}

describe.concurrent.skipIf(!hasTier)("a long source of a pattern that is made at run time", () => {
  test.each(["--check", "--sealed"])(
    "is there whenever Yarr needs it again, with %s",
    async flag => {
      using directory = scratch();
      const exe = directory.file("exe");
      const expected = await run([process.execPath, await build("again.mjs", exe, flag)], {}, 600);
      expect(expected.out).toStartWith("1200 1200 1200\n");
      expect(await run([exe], {}, 600)).toMatchObject({ out: expected.out, code: 0 });
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "is neither copied nor compiled again for flags that take turns",
    async () => {
      using directory = scratch();
      const exe = directory.file("exe");
      await build("memory.mjs", exe);
      for (const mode of ["kept", "flags"]) {
        const { right, megabytes } = JSON.parse((await run([exe, mode], {}, 600)).out);
        expect(right).toBe(400);
        expect(megabytes, mode).toBeLessThan(mode === "kept" ? 30 : 10);
      }
    },
    600_000,
  );

  test.skipIf(isASAN)(
    "does not keep more patterns compiled by coming with many flags",
    async () => {
      using directory = scratch();
      const exe = directory.file("exe");
      await build("many.mjs", exe);
      expect(JSON.parse((await run([exe], {}, 600)).out)).toBeLessThan(1.4);
    },
    600_000,
  );
});
