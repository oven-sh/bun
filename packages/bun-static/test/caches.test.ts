import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const MODES = {
  open: ["--without", "closed"],
  checked: ["--without", "closed", "--check"],
  coarse: ["--without", "closed,layouts", "--check"],
  parts: ["--without", "inference", "--check"],
};
const NAMES = ["descriptors", "guesses", "indices", "names", "sites"];

describe.concurrent.skipIf(!hasTier)("the caches and guesses of open programs", () => {
  test.skipIf(isASAN)(
    "take no more memory",
    async () => {
      using directory = tempDir("bun-static-caches", {});
      const [entry, exe] = [join(import.meta.dir, "caches/memory.js"), `${directory}/main`];
      expect(await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...MODES.open)).toMatchObject({
        exitCode: 0,
      });
      const { stdout, exitCode } = await run(exe);
      // About 200 MB. With room for every name, the objects alone would take 350.
      expect(+stdout).toBeWithin(1, 280);
      expect(exitCode).toBe(0);
    },
    300_000,
  );
  test.each(["open", "parts"] as const)(
    "an inherited length that becomes read-only, %s",
    async mode => {
      using directory = tempDir("bun-static-caches", {
        "main.mjs": `console.log("start");
          const store = o => { try { return (o.length = 1); } catch (error) { return error.name; } };
          for (const change of [Object.freeze, list => Object.defineProperty(list, "length", { writable: false }), Object.seal]) {
            const list = [1, 2];
            for (let n = 0; n < 100; n++) store(Object.create(list));
            change(list);
            console.log(store(Object.create(list)));
          }`,
      });
      const [cli, exe] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
      expect(await run(bunExe(), cli, exe + ".mjs", "-o", exe, ...MODES[mode])).toMatchObject({ exitCode: 0 });
      expect(await run(exe)).toEqual({ stdout: "start\nTypeError\nTypeError\n1\n", stderr: "", exitCode: 0 });
    },
    300_000,
  );
  for (const [mode, flags] of Object.entries(MODES))
    test.each(NAMES)(
      `%s, ${mode}`,
      async name => {
        using directory = tempDir("bun-static-caches", {});
        const [entry, exe] = [join(import.meta.dir, `caches/${name}.js`), `${directory}/main`];
        const expected = await run(bunExe(), entry);
        expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
        expect(await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags)).toMatchObject({
          exitCode: 0,
        });
        expect(await run(exe)).toEqual(expected);
      },
      300_000,
    );
});
