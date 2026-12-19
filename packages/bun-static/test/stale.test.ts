import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { readUnlinked } from "../src/stale";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

/** For each call, the number of words of the frame that are needed, without the saved registers. */
function liveWords(...lines: string[]) {
  const stdin = Buffer.from(`Block 0\n${lines.join("\n")}\n\n`);
  const { stdout } = Bun.spawnSync([bunExe(), "--static-tier", "--assemble", "--unlinked", "--live-words"], {
    env: bunEnv,
    stdin,
  });
  const [{ live, saves }] = readUnlinked(stdout);
  const isSave = (word: number) => saves.some((distance, n) => n & 1 && distance === 8 * ((word >> 1) + 1));
  const words = [...Array(live[0] >> 2).keys()].filter(word => !isSave(word));
  return [...live].filter((_, n) => n && n % 2 === 0).map(bits => words.filter(word => (bits >> word) & 1).length);
}
const hasTables = hasTier && liveWords("Parameters", "Slot 8", "Call v 1 2", "Oops").length > 0;

describe.concurrent.skipIf(!hasTables)("stale words", () => {
  test("a list is needed from its first store to its last call, and any other slot always", () => {
    const around = (slot: string, ...more: string[]) =>
      liveWords(
        ...["Parameters", slot, "Const i 4096", ...more, "Call v 1"],
        ...["Store 3 2 0 0", "Call v 1", "Store 3 2 8 0", "Call v 1 2", "Call v 1 2", "Call v 1", "Oops"],
      );
    expect(around("Slot 16 1")).toEqual([0, 4, 4, 4, 0]);
    expect(around("Slot 16")).toEqual([4, 4, 4, 4, 4]);
    expect(around("Slot 16 1", "Store 2 3 0 0")).toEqual([4, 4, 4, 4, 4]);
    expect(around("Slot 16 1", "Store 3 2 8 0")).toEqual([4, 4, 4, 4, 4]);
  });

  test
    .skipIf(isASAN)
    .each([["list.mjs --without=inference"], ["versions.mjs --without=inference"], ["versions.mjs --without=closed"]])(
    "do not keep what has left a queue: %s",
    async command => {
      using cwd = tempDir("bun-static-stale", {});
      async function run(...cmd: string[]) {
        await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
        return stdout.split("\n");
      }
      const [name, ...flags] = command.split(" ");
      const source = join(import.meta.dir, "stale", name);
      await run(bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", ...flags);
      // About one run in a hundred keeps a node all the same.
      const runs = await Promise.all([1, 2, 3].map(() => run("./main", "2000000")));
      const [result, peak] = runs.sort((a, b) => +a[1] - +b[1])[0];
      expect(result).toBe((await run(bunExe(), source, "2000000"))[0]);
      expect(+peak).toBeLessThan(80);
    },
    600_000,
  );
});

test.skipIf(!hasTier)("a compiler that cannot read the live words is refused", () => {
  const { stderr, exitCode } = Bun.spawnSync([bunExe(), "--static-tier", "--assemble", "--unlinked"], { env: bunEnv });
  expect(`${stderr}`).toContain("older than this Bun");
  expect(exitCode).toBe(1);
});
