import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const HEAPS = [
  {},
  { BUN_STATIC_UPPER_HEAP: "always" },
  { BUN_STATIC_UPPER_HEAP: "soon" },
  { BUN_STATIC_ACT_LARGE: "1" },
];

test.skipIf(!hasTier).each(HEAPS)("booleans, missing elements, mixed arrays and objects that grow: %j", async env => {
  using directory = scratch();
  const [exe, recording] = ["exe", "recording"].map(directory.file);
  const source = join(import.meta.dir, "parts/mixed.js");
  const { out } = await run([process.execPath, source, "all"]);
  async function build(...flags: string[]) {
    const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags];
    const built = await run(command, { BUN_STATIC_AUDIT: "1", ...env }, 600);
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
