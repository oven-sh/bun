// See "Long strings" in DESIGN.md. LONG_STRINGS=all runs every check instead of a few, which takes about an hour.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const CLI = join(import.meta.dir, "../cli.ts");
const TIMEOUT = 3_600_000;
const sourceOf = (name: string) => join(import.meta.dir, `long/${name}.mjs`);

async function run(cwd: string, ...cmd: (string | number)[]) {
  await using proc = Bun.spawn({ cmd: cmd.map(String), cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ cmd, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.trim();
}
async function build(name: string, without: string) {
  const cwd = tempDir("bun-static-long", {});
  await run(cwd, bunExe(), CLI, sourceOf(name), "-o", "main", `--without=${without}`);
  return cwd;
}
const checksOf = (name: string, few: string) =>
  process.env.LONG_STRINGS === "all"
    ? [...readFileSync(sourceOf(name), "utf8").matchAll(/^check\(\s*"(.*?)"/gm)].map(match => match[1])
    : few.split(" ");
const answers: Record<string, string> = {};
async function compare(cwd: string, name: string, kind: string, length: number, few: string) {
  for (const check of checksOf(name, few)) {
    const args = [kind, length, check];
    const expected = (answers[name + args] ??= await run(cwd, bunExe(), sourceOf(name), ...args));
    const actual = await run(cwd, "./main", ...args);
    // Bun gives up earlier on some.
    if (few.split(" ").includes(check) || !expected.endsWith("RangeError")) expect(actual).toBe(expected);
  }
}

// The heap is too small under AddressSanitizer.
describe.skipIf(!hasTier || isASAN || totalmem() < 30 * 2 ** 30)("long strings", () => {
  describe.each(["parts", "closed,parts", "inference"])("without %s", without => {
    const longest = 2 ** 31 - 1 - (without === "inference" ? 0 : 2 ** 16);

    test(
      "the language",
      async () => {
        using cwd = await build("language", without);
        await compare(cwd, "language", "narrow", longest, "index indexOf-from add-three concat matchAll fields");
        await compare(cwd, "language", "wide", 2 ** 30 + 99, "slice rope append wellFormed");
      },
      TIMEOUT,
    );

    test(
      "the library",
      async () => {
        using cwd = await build("library", without);
        await compare(cwd, "library", "wide", 1e9, "from-utf16 file");
      },
      TIMEOUT,
    );

    test(
      "their bytes",
      async () => {
        using cwd = await build("bytes", without);
        await compare(cwd, "bytes", "narrow", 2e9, "index numbers text");
      },
      TIMEOUT,
    );

    test(
      "too many pieces",
      async () => {
        using cwd = await build("lists", without);
        for (const check of checksOf("lists", "split split-empty spread-bytes spread-text"))
          expect(await run(cwd, "./main", "narrow", 2 ** 29 + 8, check)).toBe(`${check} RangeError`);
      },
      TIMEOUT,
    );
  });

  test.each(["closed,parts", "inference"])(
    "every length is that of a string, without %s",
    async without => {
      using cwd = await build("lengths", without);
      expect(await run(cwd, "./main", 0x30000000, 0x30800000, 4)).toBe("0");
      expect(await run(cwd, "./main", 0x5d800000, 0x7ff00000, 16)).toBe("0");
    },
    TIMEOUT,
  );

  test(
    "a server adds up a body and sends it back",
    async () => {
      using cwd = await build("bodies", "inference");
      expect(await run(cwd, "./main", "narrow", 2e9)).toBe("2000000000 9990 true\n20000");
      expect(await run(cwd, "./main", "wide", 12e8)).toBe("1199976000 9990 true\n12000");
    },
    TIMEOUT,
  );
});
