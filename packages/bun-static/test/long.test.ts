// See "Long strings" in DESIGN.md. LONG_STRINGS=all runs every check instead of a few, which takes about an hour.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const CLI = join(import.meta.dir, "../cli.ts");
const IS_SANITIZED = isASAN || !!process.env.BUN_STATIC_TARGET?.includes("bun-asan");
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
async function compareOne(cwd: string, name: string, args: (string | number)[], isExact: boolean) {
  const expected = (answers[name + args] ??= await run(cwd, bunExe(), sourceOf(name), ...args));
  const actual = await run(cwd, "./main", ...args);
  // Bun gives up earlier on some.
  if (isExact || !expected.endsWith("RangeError")) expect(actual).toBe(expected);
}
async function compare(cwd: string, name: string, kind: string, length: number, few: string) {
  for (const check of checksOf(name, few))
    await compareOne(cwd, name, [kind, length, check], few.split(" ").includes(check));
}

describe.skipIf(!hasTier).each(["parts", "closed,parts", "inference"])("without %s", without => {
  test.concurrent(
    "texts are escaped in portions",
    async () => {
      using cwd = await build("escapes", without);
      expect(await run(cwd, "./main")).toBe(await run(cwd, bunExe(), sourceOf("escapes")));
    },
    TIMEOUT,
  );

  test.skipIf(IS_SANITIZED)(
    "accents do not slow down a long text",
    async () => {
      using cwd = await build("accents", without);
      expect((await run(cwd, "./main")).match(/true|false/g)).toEqual(["true", "true", "true", "true"]);
    },
    TIMEOUT,
  );

  test.skipIf(IS_SANITIZED || without === "parts")(
    "shapes fit a limit on addresses",
    async () => {
      using cwd = await build("shapes", without);
      expect(await run(cwd, "sh", "-c", "ulimit -v 1000000; ./main")).toBe(
        await run(cwd, bunExe(), sourceOf("shapes")),
      );
    },
    TIMEOUT,
  );

  test.skipIf(IS_SANITIZED)(
    "a long result is not in memory many times",
    async () => {
      using cwd = await build("peaks", without);
      expect(Number(await run(cwd, "./main", "query"))).toBeLessThan(1.5);
      expect(Number(await run(cwd, "./main", "filter"))).toBeLessThan(3.5);
    },
    TIMEOUT,
  );
});

// A container may have less than the machine.
const MEMORY = Math.min(totalmem(), process.constrainedMemory() || Infinity);
// The heap is too small under AddressSanitizer.
describe.skipIf(!hasTier || IS_SANITIZED || MEMORY < 30 * 2 ** 30)("long strings", () => {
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
      "what is too long",
      async () => {
        using cwd = await build("refusals", without);
        await compareOne(cwd, "refusals", [], true);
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
      "lower limits",
      async () => {
        using cwd = await build("edges", without);
        const checks =
          "descriptor filter sort widen apply blob encode encodeInto gzip cipher wrapper case case-longer compare words list";
        for (const check of (without === "inference" ? checks + " query" : checks).split(" "))
          await compareOne(cwd, "edges", ["narrow", 11e8, check], true);
      },
      TIMEOUT,
    );

    test(
      "a program that only writes",
      async () => {
        using cwd = await build("writes", without);
        expect(await run(cwd, "./main", 15e7)).toBe("600000001");
      },
      TIMEOUT,
    );

    test(
      "one of the engine's has a twin",
      async () => {
        using cwd = await build("twins", without);
        expect(Number.parseInt(await run(cwd, "env", "BUN_STATIC_MEMORY_MB=1000", "./main"))).toBeLessThan(900);
      },
      TIMEOUT,
    );

    test(
      "a borrowed forEach makes no array",
      async () => {
        using cwd = await build("visits", without);
        expect(await run(cwd, "./main", 54e7)).toBe("540000000");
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

  test.skipIf(IS_SANITIZED)(
    "a closure on the stack does not keep one",
    async () => {
      using cwd = await build("dropped", "inference");
      expect(await run(cwd, "./main")).toBe("-1 true\n-1 true\n-1 true");
    },
    TIMEOUT,
  );

  test(
    "a stream whose texts are too many bytes",
    async () => {
      using cwd = await build("expansion", "inference");
      expect(await run(cwd, "./main")).toBe("RangeError: Out of memory");
    },
    TIMEOUT,
  );

  test(
    "a decoder at the limit",
    async () => {
      using cwd = await build("decoder", "inference");
      await compareOne(cwd, "decoder", [], true);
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
