// Memory that is taken or kept beyond what the program needs.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return Number(stdout);
}
const here = (path: string) => join(import.meta.dir, path);
const build = (cwd: string, name: string, without: string) =>
  run(cwd, [bunExe(), here("../cli.ts"), here(`scarcity/${name}.mjs`), "-o", "main", "--without", without]);

describe.concurrent.skipIf(!hasTier || isASAN)("headroom", () => {
  test("a move stays within the limit", async () => {
    using cwd = tempDir("bun-static-headroom", {});
    await build(cwd, "slices", "inference");
    for (const name of ["slices", "references"])
      expect(await run(cwd, ["./main", name], { BUN_STATIC_MEMORY_MB: "195" }), name).toBeLessThan(195);
  }, 600_000);

  test("a move is not cut short while its list fits", async () => {
    using cwd = tempDir("bun-static-headroom", {});
    await build(cwd, "thinned", "inference");
    expect(await run(cwd, ["./main"], { BUN_STATIC_MEMORY_MB: "145" })).toBeLessThan(45);
  }, 600_000);

  test("a field does not keep its line of JSON", async () => {
    using cwd = tempDir("bun-static-headroom", {});
    await build(cwd, "fields", "parts");
    expect(await run(cwd, ["./main"], { BUN_STATIC_MEMORY_MB: "150" })).toBeLessThan(100);
  }, 600_000);

  test("what announces too long an output is only decoded once", async () => {
    using cwd = tempDir("bun-static-headroom", { "long.gz": Buffer.from(Bun.gzipSync(Buffer.alloc(1e8))) });
    await build(cwd, "announced", "inference");
    // It depends on when the threads get to it.
    for (let n = 0; n < 10; n++)
      expect(await run(cwd, ["./main", "long.gz"], { BUN_STATIC_MEMORY_MB: "140" })).toBeLessThan(140);
  }, 600_000);

  test("bytes behind a gzip stream do not start the engine", async () => {
    using cwd = tempDir("bun-static-headroom", {});
    await build(cwd, "signed", "inference");
    const env = { ...bunEnv, BUN_STATIC_STATS: "1" };
    await using proc = Bun.spawn(["./main"], { cwd: String(cwd), stderr: "pipe", env });
    expect(await proc.stderr.text()).not.toContain("starting the engine");
    expect([await proc.stdout.text(), await proc.exited]).toEqual(["2000000\n", 0]);
  }, 600_000);
});
