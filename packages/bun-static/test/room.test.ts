// When memory is given back, and when it is kept for later.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const CLI = join(import.meta.dir, "../cli.ts");

async function run(cwd: string, cmd: string[], variables = {}) {
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    cwd: `${cwd}`,
    env: { ...bunEnv, ...variables },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.trim().split("\n");
}

describe.skipIf(!hasTier)("room", () => {
  test.concurrent.each(["parts", "inference"])(
    "an array that is filled again needs no more, without %s",
    async without => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/emptied.mjs"), "-o", "main", `--without=${without}`]);
      for (const length of [75, 600, 6e6]) {
        const [line] = await run(cwd, ["./main", `${6e6 / length}`, `${length}`]);
        const [last, growth] = line.split(" ").map(Number);
        expect(last).toBe(length - 1);
        if (!isASAN && !isDebug) expect(growth).toBeLessThan(20);
      }
    },
    300_000,
  );

  test.concurrent.each(["parts", "closed,parts", "inference"])(
    "a shortened array gives it up, without %s",
    async without => {
      using cwd = tempDir("bun-static-room", {});
      const source = join(import.meta.dir, "room/shortened.mjs");
      const build = [bunExe(), CLI, source, "-o", "main", `--without=${without}`];
      const expected = async (...args: string[]) => (await run(cwd, [bunExe(), source, ...args])).slice(0, -1);
      await run(cwd, build);
      for (const length of [500, 50_000]) {
        const args = [`${1e7 / length}`, `${length}`];
        const lines = await run(cwd, ["./main", ...args]);
        expect(lines.slice(0, -1)).toEqual(await expected(...args));
        if (!isASAN && !isDebug) expect(+lines.at(-1)!).toBeLessThan(80);
      }
      await run(cwd, [...build, "--check"]);
      for (const length of ["70", "300", "3000"]) {
        const lines = await run(cwd, ["./main", "21", length], { BUN_STATIC_STRESS: length });
        expect(lines.slice(0, -1)).toEqual(await expected("21", length));
      }
    },
    300_000,
  );

  test.skipIf(isASAN || isDebug)(
    "large buffers get the pages of the last ones",
    async () => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/refilled.mjs"), "-o", "main", "--without=inference"]);
      const [total, faults, left] = (await run(cwd, ["./main", "1000000", "300"]))[0].split(" ").map(Number);
      expect(total).toBe(44850);
      expect(faults).toBeLessThan(60_000);
      expect(left).toBeLessThan(22);
    },
    300_000,
  );

  test.skipIf(isASAN || isDebug).each(["parts", "closed,parts"])(
    "garbage gets the pages of the last garbage after a peak, without %s",
    async without => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/swells.mjs"), "-o", "main", "--without", without]);
      for (const how of ["alone", "engine"]) expect(+(await run(cwd, ["./main", how]))[0]).toBeLessThan(6);
    },
    300_000,
  );

  test.skipIf(isASAN || isDebug)(
    "a closed program gives those pages back once it waits",
    async () => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/refilled.mjs"), "-o", "main", "--without=parts"]);
      const [total, faults, left] = (await run(cwd, ["./main", "10000000", "30"]))[0].split(" ").map(Number);
      expect(total).toBe(435);
      expect(faults).toBeLessThan(150_000);
      expect(left).toBeLessThan(22);
    },
    300_000,
  );

  test.concurrent.skipIf(isASAN || isDebug)(
    "a dead buffer does not show through the frame of the collector",
    async () => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/saved.mjs"), "-o", "main", "--without=parts"]);
      for (const depth of ["0", "1", "2", "3", "4"]) {
        const [total, growth] = (await run(cwd, ["./main", "10000000", depth]))[0].split(" ").map(Number);
        expect(total).toBe(161);
        expect(growth, depth).toBeLessThan(22);
      }
    },
    300_000,
  );

  test.concurrent.skipIf(isASAN || isDebug)(
    "large buffers that are hardly used stay untouched",
    async () => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/blank.mjs"), "-o", "main", "--without=inference"]);
      const [total, growth] = (await run(cwd, ["./main", "32"]))[0].split(" ").map(Number);
      expect(total).toBe(4950);
      expect(growth).toBeLessThan(20);
    },
    300_000,
  );

  test.concurrent.skipIf(isASAN || isDebug).each(["parts", "inference"])(
    "garbage does not take what an array has given up, without %s",
    async without => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/littered.mjs"), "-o", "main", `--without=${without}`]);
      const [first, growth] = (await run(cwd, ["./main", "17e6"]))[0].split(" ").map(Number);
      expect(first).toBe(0.5);
      expect(growth).toBeLessThan(40);
    },
    300_000,
  );

  test.concurrent.skipIf(isASAN || isDebug).each(["parts", "inference"])(
    "one more element does not bring it all back, without %s",
    async without => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/topped.mjs"), "-o", "main", `--without=${without}`]);
      const [last, growth] = (await run(cwd, ["./main", "20000"]))[0].split(" ").map(Number);
      expect(last).toBe(19999);
      expect(growth).toBeLessThan(60);
    },
    300_000,
  );

  test.skipIf(isASAN || isDebug)(
    "arrays that keep taking their room back are as quick next to a large heap",
    async () => {
      using cwd = tempDir("bun-static-room", {});
      await run(cwd, [bunExe(), CLI, join(import.meta.dir, "room/pooled.mjs"), "-o", "main", "--without=parts"]);
      const time = async (live: string) => parseInt((await run(cwd, ["./main", live]))[0]);
      let ratio = Infinity;
      for (let n = 0; n < 3 && ratio >= 1.7; n++) ratio = (await time("1e6")) / (await time("0"));
      expect(ratio).toBeLessThan(1.7);
    },
    300_000,
  );
});
