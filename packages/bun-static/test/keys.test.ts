// Keys that are only known at run time. See "Keys on the heap" in DESIGN.md.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const entryOf = (name: string) => join(import.meta.dir, `keys/${name}.js`);
async function build(name: string, exe: string, flags: string[], env = {}) {
  const result = await run([bunExe(), join(import.meta.dir, "../cli.ts"), entryOf(name), "-o", exe, ...flags], env);
  expect(result).toMatchObject({ exitCode: 0 });
}
const MODES = {
  parts: ["--without", "inference"],
  checked: ["--without", "inference", "--check"],
};

describe.concurrent.skipIf(!hasTier)("keys", () => {
  for (const [mode, flags] of Object.entries(MODES))
    test.each(["objects", "loops", "tables", "names", "memos", "evaluated", "deletes", "instances", "shared"])(
      `%s, ${mode}`,
      async name => {
        using directory = tempDir("bun-static-keys", {});
        const exe = `${directory}/main`;
        await build(name, exe, flags);
        // The source only has its pieces.
        if (name === "names")
          expect(Buffer.from(await Bun.file(exe).arrayBuffer()).includes("~library/args")).toBe(true);
        for (const seed of ["1", "2", "3"]) {
          const expected = await run([bunExe(), entryOf(name), seed]);
          expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
          expect(await run([exe, seed])).toEqual(expected);
        }
      },
      300_000,
    );

  test("shapes count as owners of symbols on the heap", async () => {
    using directory = tempDir("bun-static-keys", {});
    const exe = `${directory}/main`;
    await build("far-symbols", exe, MODES.parts, { BUN_STATIC_INSPECT: "1" });
    const result = await run([exe], { BUN_STATIC_INSPECT: "746291663x3" });
    expect(result).toEqual({ stdout: "50\n", stderr: "", exitCode: 0 });
  }, 300_000);

  test.skipIf(isASAN)(
    "instanceof gets its memos back",
    async () => {
      using directory = tempDir("bun-static-keys", {});
      const exe = `${directory}/main`;
      await build("recovery", exe, MODES.parts);
      const { stdout, ...rest } = await run([exe]);
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
      // About 1. Through the prelude, it would be 6.
      expect(parseFloat(stdout)).toBeLessThan(3);
    },
    300_000,
  );

  test.skipIf(isASAN)(
    "hiding and showing one takes no step for each of the others",
    async () => {
      using directory = tempDir("bun-static-keys", {});
      const exe = `${directory}/main`;
      await build("toggles", exe, MODES.parts);
      const { stdout, ...rest } = await run([exe]);
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
      // About 1. With those steps, it would be 7.
      expect(parseFloat(stdout)).toBeLessThan(3);
    },
    300_000,
  );

  test.skipIf(isASAN)(
    "take little memory",
    async () => {
      using directory = tempDir("bun-static-keys", {});
      const exe = `${directory}/main`;
      await build("memory", exe, MODES.parts);
      const megabytes = async (name: string) => parseInt((await run([exe, name])).stdout);
      // About 65. With a shape and six strings each, they would take 240.
      expect(await megabytes("records")).toBeLessThan(100);
      // About 130. With an index of twice the size, they would take 180.
      expect(await megabytes("wide")).toBeLessThan(155);
      expect(await megabytes("flood")).toBeLessThan(6);
      // Four times as many, which still get a shape after the flood.
      expect(await megabytes("late")).toBeLessThan(400);
      expect(await megabytes("prototypes")).toBeLessThan(10);
      // About 45. With room for 40 keys each, they would take 400.
      expect(await megabytes("empty")).toBeLessThan(80);
      // About 55. With a shape each, they would take 150.
      expect(await megabytes("gaps")).toBeLessThan(75);
      // About 63. If steps could cancel each other's votes, they would take up to 100.
      // In the upper heap, each of the million cells has 8 bytes of padding. See upper-suites.test.ts.
      const padding = process.env.BUN_STATIC_UPPER_HEAP ? 8 : 0;
      expect((await megabytes("turns")) - padding).toBeLessThan(75);
      // About 65. With a shape for each order, and then none left for the records, they would take 240.
      expect(await megabytes("orders")).toBeLessThan(120);
      // About 45. With a shape each, they would take 95.
      expect(await megabytes("hidden")).toBeLessThan(70);
      // Both about 45. With a shape each, they would take 215 and 100.
      expect(await megabytes("grown")).toBeLessThan(70);
      expect(await megabytes("optional")).toBeLessThan(70);
      // A new list for each loop would take 290 collections.
      const { stderr } = await run([exe, "loops"], { BUN_STATIC_STATS: "1" });
      expect(stderr).toMatch(/^collections: \d$/m);
    },
    300_000,
  );
});

// Two that are closer have the same first memo for every fourth layout, like Symbol.iterator and Symbol.toStringTag in util.inspect.
test.skipIf(!hasTier)(
  "the symbols of the image are a whole memo apart",
  async () => {
    using directory = tempDir("bun-static-keys", {});
    await build("memos", `${directory}/main`, MODES.parts);
    const file = Buffer.from(await Bun.file(`${directory}/main`).arrayBuffer());
    // The header of an immortal symbol. The address of its description follows.
    const header = Buffer.from([0x21, 0, 0, 0x80]);
    const places: number[] = [];
    for (let at = -1; (at = file.indexOf(header, at + 1)) >= 0;)
      if (file[at + 7] === (isASAN ? 0x50 : 0x30)) places.push(at);
    const distances = places.slice(1).map((at, n) => at - places[n]);
    expect(distances.filter(bytes => bytes < 16)).toEqual([]);
    expect(distances.filter(bytes => bytes === 16).length).toBeGreaterThan(5);
  },
  300_000,
);
