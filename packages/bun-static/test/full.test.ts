// Other tests fill the heap with BUN_STATIC_BYTES_INSIDE. Here bytes go outside and the heap goes above 4 GB, as they usually do.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

async function run(cwd: string, cmd: string[], variables = {}) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: { ...bunEnv, ...variables }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }, stderr).toMatchObject({ exitCode: 0 });
  return { stdout, stderr };
}
/** With this, the seed says where the heap starts. That is the usual place for 0. */
const build = (cwd: string, source: string, flags: string) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", "main", ...flags.split(" ")], {
    BUN_STATIC_UPPER_HEAP: "always",
  });
const beforeEnd = (megabytes: number) => ({ BUN_STATIC_UPPER_SEED: `${(24 * 1024 - megabytes) * 2 ** 20}` });
const [CLOSED, OPEN, PARTS] = ["--without=parts", "--without=closed,parts", "--without=inference"];

describe.skipIf(!hasTier || isASAN || targetsASAN)("with the default settings", () => {
  test.each([
    ["data", CLOSED],
    ["data", OPEN],
    ["data", PARTS + " --sealed"],
    ["system", OPEN],
    ["system", PARTS],
  ])(
    "%s.mjs is only refused at the end of the heap, and recovers, %s",
    async (name, flags) => {
      using cwd = tempDir("bun-static-full", {});
      const source = join(import.meta.dir, `full/${name}.mjs`);
      await build(cwd, source, flags);
      const { stdout } = await run(cwd, [bunExe(), source]);
      expect(await run(cwd, ["./main"], { BUN_STATIC_UPPER_SEED: "0" })).toEqual({ stdout, stderr: "" });
      expect(await run(cwd, ["./main", "end"], beforeEnd(800))).toEqual({
        stdout,
        stderr: expect.stringMatching(/^(refused\n)+$/),
      });
    },
    600_000,
  );

  test("a CString is refused at the end of the heap", async () => {
    using cwd = tempDir("bun-static-full", {
      "main.mjs": `import { CString, ptr } from "bun:ffi";
        const bytes = Buffer.alloc(1e8 + 1).fill(97, 0, 1e8);
        const ballast = [];
        try {
          for (;;) ballast.push(Array(250_000).fill(1.5));
        } catch {}
        ballast.length -= 4;
        Bun.gc(true);
        for (const _ of "12") {
          try {
            console.log(new CString(ptr(bytes)).length);
          } catch (error) {
            console.log(error.name);
          }
          ballast.length = 0;
        }`,
    });
    await build(cwd, "main.mjs", PARTS);
    expect((await run(cwd, ["./main"], beforeEnd(800))).stdout).toBe("RangeError\n100000000\n");
  }, 600_000);

  test.each([CLOSED, PARTS])(
    "the end of the heap restores the terminal, %s",
    async flags => {
      using cwd = tempDir("bun-static-full", {
        "main.mjs": `process.stdin.setRawMode(true);
          let last = null;
          for (let n = 0; n < 3e7; n++) last = { n, last };
          for (; last; last = last.last) if (last.n === process.argv.length) console.log("it fits");`,
      });
      await build(cwd, "main.mjs", flags);
      await using terminal = new Bun.Terminal({ data() {} });
      const { localFlags } = terminal;
      await using proc = Bun.spawn([`${cwd}/main`], { terminal, env: { ...bunEnv, ...beforeEnd(100) } });
      expect([await proc.exited, terminal.localFlags]).toEqual([70, localFlags]);
    },
    600_000,
  );
});
