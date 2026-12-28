import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const SOURCE = join(import.meta.dir, "parts/packing.js");
async function build(exe: string, env: object, ...flags: string[]) {
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), SOURCE, "-o", exe, "--sealed", ...flags];
  const { out, errors, code } = await run(command, { BUN_STATIC_AUDIT: "1", ...env }, 600);
  expect(code, errors).toBe(0);
  return out;
}

test.skipIf(!hasTier)("packed objects take what their profile has not seen", async () => {
  using directory = scratch();
  const [exe, recording, saved] = ["exe", "recording", "saved"].map(directory.file);
  const { out } = await run([process.execPath, SOURCE, "all"]);
  await build(exe, {}, "--record", recording);
  expect(await run([exe])).toMatchObject({ code: 0 });
  await build(exe, {}, "--profile", recording, "--save-profile", saved);
  const explanation = await build(exe, {}, "--profile", saved, "--explain");
  expect(explanation.match(/(?<=^packed in ).*/gm)!.sort()).toEqual([
    "20 bytes instead of 28: { only }",
    "20 bytes instead of 44: { first, second, third }",
    "28 bytes instead of 36: { b, a }",
    "32 bytes instead of 60: { count, name, isOn, part, next }",
    "44 bytes instead of 60: { count, name, isOn, part, next }",
    "44 bytes instead of 60: { next, count, name, isOn, part }",
  ]);
  await Promise.all(
    [
      {},
      {},
      { BUN_STATIC_PACK_ALL: "2" },
      { BUN_STATIC_CHAOS: "2" },
      { BUN_STATIC_CHAOS: "8" },
      { BUN_STATIC_CHAOS: "2", BUN_STATIC_INSPECT: "818150733" },
      { BUN_STATIC_FICKLE: "1", BUN_STATIC_AUDIT: "" },
    ].map(async (env, n) => {
      await build(exe + n, env, "--profile", recording, ...(n === 1 ? ["--check"] : []));
      expect(await run([exe + n, "all"], {}, 600)).toMatchObject({ out, errors: "", code: 0 });
    }),
  );
});
