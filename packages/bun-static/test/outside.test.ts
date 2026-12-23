// More bytes than the heap holds, and long typed arrays. See "Bytes outside" in DESIGN.md.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const CLI = join(import.meta.dir, "../cli.ts");
const MODES = {
  closed: ["--without=parts"],
  open: ["--without=closed,parts"],
  dynamic: ["--without=closed,layouts,parts"],
  parts: ["--without=inference"],
  sealed: ["--without=inference", "--sealed"],
};
const sourceOf = (name: string) => join(import.meta.dir, "outside", `${name}.mjs`);

async function run(cwd: string, ...cmd: unknown[]) {
  await using proc = Bun.spawn({ cmd: cmd.map(String), cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.trim();
}
async function build(name: string, flags: string[]) {
  const cwd = tempDir("bun-static-outside", {});
  return (await run(cwd, bunExe(), CLI, sourceOf(name), "-o", "main", ...flags), cwd);
}

describe.skipIf(!hasTier || isASAN || isDebug)("outside", () => {
  for (const [mode, flags] of Object.entries(MODES)) {
    test.concurrent.each([
      ["held", 6000],
      ["long", 16e8],
      ["lengths", 0x30000000],
    ])(
      `%s is as in Bun, ${mode}`,
      async (name, size) => {
        using cwd = await build(name, flags);
        expect(await run(cwd, "./main", size)).toBe(await run(cwd, bunExe(), sourceOf(name), size));
      },
      300_000,
    );

    test.concurrent(
      `garbage is collected, ${mode}`,
      async () => {
        using cwd = await build("dropped", flags);
        expect(await run(cwd, "./main", 3000)).toBe("3003 true");
      },
      300_000,
    );
  }

  test.concurrent.each(["closed", "open", "parts"] as const)(
    "under stress, %s",
    async mode => {
      using cwd = await build("held", [...MODES[mode], "--check"]);
      expect(await run(cwd, "./main", 300)).toBe(await run(cwd, bunExe(), sourceOf("held"), 300));
    },
    300_000,
  );

  test("it goes on when the space has run out", async () => {
    using cwd = await build("exhausted", MODES.parts);
    expect(await run(cwd, "./main")).toBe("RangeError true");
  }, 300_000);

  test("a set that cannot grow throws", async () => {
    using cwd = await build("entries", MODES.parts);
    expect(await run(cwd, "./main", 1e8)).toBe("RangeError true 1");
  }, 300_000);

  test.each(["net", "http", "child", "numbers"])(
    "the system library takes more than 512 MB at once: %s",
    async how => {
      using cwd = await build("sent", MODES.parts);
      expect(await run(cwd, "./main", how, 55e7)).toBe("550000000");
    },
    300_000,
  );

  test.each([
    ["text", 2e8, 1],
    ["answer", 55e7, 2],
  ])(
    "a long %s has no more copies than in Bun",
    async (how, size, copies) => {
      using cwd = await build("copies", MODES.parts);
      await using proc = Bun.spawn({ cmd: ["./main", how, `${size}`], cwd: `${cwd}`, env: bunEnv, stdin: "pipe" });
      const reader = proc.stdout.getReader();
      const read = async () => +Buffer.from((await reader.read()).value!).toString();
      const body = Buffer.alloc(how === "text" ? size : 1, "a");
      const response = await fetch(`http://127.0.0.1:${await read()}`, { method: "POST", body });
      expect(how === "text" ? await response.json() : (await response.blob()).size).toBe(size);
      proc.stdin.end();
      expect(await read()).toBe(copies);
      expect(await proc.exited).toBe(0);
    },
    300_000,
  );
});
