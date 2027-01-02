// What has lost its first holder stays the same for as long as another has it.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(env: object, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ env, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const sourceOf = (name: string) => join(import.meta.dir, "holders", name + ".mjs");
const build = (env: object, name: string, exe: string, ...flags: string[]) =>
  run(env, bunExe(), join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", exe, ...flags);

describe.concurrent.skipIf(!hasTier).each([
  ["--check", "BUN_STATIC_STRESS", {}, ["--check"]],
  ["the inspector", "BUN_STATIC_INSPECT", { BUN_STATIC_INSPECT: "1" }, []],
])("with %s", (_, variable, env, flags) => {
  test.each(["parts", "closed,parts", "closed,layouts,parts"])(
    "each kind of holder keeps an object of the image, --without %s",
    async without => {
      using directory = tempDir("bun-static-holders", {});
      const exe = `${directory}/main`;
      await build(env, "counters", exe, "--without", without, ...flags);
      const expected = await run({}, bunExe(), sourceOf("counters"));
      for (const seed of ["1", "2", "3"]) expect(await run({ [variable]: seed }, exe)).toBe(expected);
    },
    300_000,
  );

  test.each(["parts", "inference"])(
    "long texts come back from the engine unchanged, --without %s",
    async without => {
      using directory = tempDir("bun-static-holders", {});
      const exe = `${directory}/main`;
      await build(env, "texts", exe, "--without", without, ...flags);
      for (let seed = 1; seed <= 6; seed++) {
        const pressure = seed % 3 ? undefined : "1";
        expect(await run({ [variable]: `${seed}`, BUN_STATIC_PRESSURE: pressure }, exe, `${seed}`)).toBe("20\n");
      }
    },
    300_000,
  );
});

test.concurrent.skipIf(!hasTier).each([
  ["the search for dead objects of the image misses no reference", "parts", "layouts"],
  ["the search for dead objects of the image misses no reference", "closed,parts", "layouts"],
  ["a collection in malloc frees no text of the engine", "parts", "dropped"],
])(
  "the inspector finds that %s, --without %s",
  async (_, without, name) => {
    using directory = tempDir("bun-static-holders", {});
    const exe = `${directory}/main`;
    await build({ BUN_STATIC_INSPECT: "1" }, name, exe, "--without", without);
    const expected = await run({}, bunExe(), sourceOf(name));
    for (const seed of ["1", "2", "3"]) expect(await run({ BUN_STATIC_INSPECT: seed }, exe)).toBe(expected);
  },
  300_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each(["parts", "inference"])(
  "a long text that only the engine has kept is not copied for each read, --without %s",
  async without => {
    using directory = tempDir("bun-static-holders", {});
    const exe = `${directory}/main`;
    await build({}, "reads", exe, "--without", without);
    const [last, seconds] = (await run({}, exe)).split(" ");
    expect(last).toBe("w119999");
    // The copies would add up to 120 GB.
    expect(+seconds).toBeLessThan(1);
  },
  300_000,
);
