import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

test.skipIf(!hasTier)("booleans, missing elements, arrays of several kinds and objects that grow", async () => {
  using directory = scratch();
  const [exe, recording] = ["exe", "recording"].map(directory.file);
  const source = join(import.meta.dir, "parts/mixed.js");
  const { out } = await run([process.execPath, source, "all"]);
  async function build(...flags: string[]) {
    const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags];
    const built = await run(command, { BUN_STATIC_AUDIT: "1" }, 600);
    expect(built.code, built.errors).toBe(0);
    return built.out;
  }
  await build("--sealed", "--record", recording);
  await run([exe]);
  const profiled = ["--sealed", "--profile", recording];
  expect((await build(...profiled, "--explain")).match(/(?<=^packed in .*: ).*/gm)).toEqual([
    "{ count, isOn, name, any, next }",
  ]);
  for (const flags of [["--without", "inference"], ["--sealed"], profiled, [...profiled, "--check"]]) {
    await build(...flags);
    expect(await run([exe, "all"], {}, 600), `${flags}`).toMatchObject({ out, errors: "", code: 0 });
  }
});
