// What is kept takes no more than in plain Bun, whatever it was made from.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { cases } from "./space/cases";
import { hasTier } from "./tier";

async function run(cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(entry: string, exe: string, flags: string[]) {
  expect(await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags])).toMatchObject({
    exitCode: 0,
  });
}
const MODES = { inferred: ["--without", "parts"], parts: ["--without", "inference"] };
const SIZES = {
  "part/slice/key": 100_000,
  "part/split/key-and-field": 100_000,
  "part/lower/list": 100_000,
  "value/map-drained/list": 10_000,
};
const PRINT_PEAK = String.raw`
import { readFileSync as readStatus } from "node:fs";
console.log(/VmHWM:\s*(\d+)/.exec(readStatus("/proc/self/status", "utf8"))[1]);`;
async function peakOf(...cmd: string[]) {
  const { stdout, ...rest } = await run(cmd);
  expect(rest).toEqual({ stderr: "", exitCode: 0 });
  return Number(stdout.trim().split("\n").at(-1));
}

describe.concurrent.skipIf(!hasTier)("space", () => {
  for (const [mode, flags] of Object.entries(MODES)) {
    test.skipIf(isASAN).each(Object.entries(SIZES))(
      `%s, ${mode}`,
      async (name, size) => {
        using directory = tempDir("bun-static-space", {
          "main.mjs": cases.find(each => each.name === "kept/" + name)!.source + PRINT_PEAK,
        });
        const exe = `${directory}/main`;
        await build(exe + ".mjs", exe, flags);
        expect(await peakOf(exe, String(size))).toBeLessThan(
          1.5 * (await peakOf(bunExe(), exe + ".mjs", String(size))),
        );
      },
      300_000,
    );

    test(`long parts that have got their own characters survive young collections, ${mode}`, async () => {
      using directory = tempDir("bun-static-space", {
        "main.mjs": `const [kept, others] = [[], []];
          const text = (n, size) => Buffer.alloc(size, "text-" + n + ";").latin1Slice();
          let wrong = 0;
          for (let n = 0; n < 1500; n++) {
            kept.push(text(n, 400_000).slice(0, 40_000));
            for (let k = 0; k < 5000; k++) others[(n * 5000 + k) % 30_000] = { n, k, name: "x" + k };
            if (n % 100 === 99) kept.forEach((part, k) => (wrong += part !== text(k, 40_000)));
            await new Promise(resolve => setImmediate(resolve));
          }
          console.log(wrong, others.length);`,
      });
      await build(`${directory}/main.mjs`, `${directory}/main`, flags);
      expect(await run([`${directory}/main`])).toEqual({ stdout: "0 30000\n", stderr: "", exitCode: 0 });
    }, 300_000);

    test(`parts and sums under stress, ${mode}`, async () => {
      using directory = tempDir("bun-static-space", {});
      const [entry, exe] = [join(import.meta.dir, "space/texts.js"), `${directory}/main`];
      await build(entry, exe, [...flags, "--check"]);
      for (const seed of ["0", "1", "2", "3", "4", "5"])
        expect(await run([exe, seed], { BUN_STATIC_STRESS: seed })).toEqual(await run([bunExe(), entry, seed]));
    }, 300_000);
  }
});
