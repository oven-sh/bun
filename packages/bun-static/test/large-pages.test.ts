// Some kernels for ARM64 have pages of 64 KB, and huge pages of 512 MB. A preloaded library stands in for one.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const MODES = {
  closed: ["--without=parts"],
  open: ["--without=closed,parts"],
  "in parts": ["--without=inference"],
  sealed: ["--without=inference", "--sealed"],
};
const canPreload = hasTier && !isASAN && !process.env.BUN_STATIC_TARGET && Bun.which("cc");

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}
async function prepare(source: string) {
  const { RUNTIME } = await import("../src/runtime");
  const cwd = tempDir("bun-static-large-pages", { "main.js": source });
  const flags = ["-shared", "-fPIC", "-DSIZE=65536ul", `-DFIRST=${RUNTIME.LARGE_TABLES}`];
  await run(cwd, ["cc", ...flags, join(import.meta.dir, "deployed/large-pages.c"), "-o", "large.so"]);
  return cwd;
}
const withLargePages = (cwd: string) => ({ LD_PRELOAD: `${cwd}/large.so` });

describe.concurrent.skipIf(!canPreload).each(Object.entries(MODES))(
  "with large pages, a program that is %s",
  (_, flags) => {
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "main", ...flags];

    test("keeps what is next to the pages that it gives back", async () => {
      using cwd = await prepare(readFileSync(join(import.meta.dir, "deployed/churn.js"), "utf8"));
      await run(cwd, build);
      expect(await run(cwd, ["./main"], withLargePages(cwd))).toBe(await run(cwd, [bunExe(), "main.js"]));
    });

    test("uses what a few survivors leave of their spans", async () => {
      using cwd = await prepare(`import ${JSON.stringify(join(import.meta.dir, "scarcity/spans.mjs"))};`);
      await run(cwd, build);
      expect(parseInt(await run(cwd, ["./main", "waves"], withLargePages(cwd)))).toBeLessThan(330);
    });

    test.if(existsSync("/sys/kernel/mm/transparent_hugepage"))(
      "gets no huge ones, and neither does its build",
      async () => {
        const { HEAP, HEAP_END } = (await import("../src/runtime")).RUNTIME;
        using cwd = await prepare(
          `import { readFileSync } from "node:fs"; console.log(readFileSync("/proc/self/smaps", "utf8"));`,
        );
        await run(cwd, build, { ...withLargePages(cwd), REPORTS_HUGE_PAGES: "1" });
        const maps = await run(cwd, ["./main"], withLargePages(cwd));
        const advice = [...maps.matchAll(/^(\w+)-(\w+) [^]*?^VmFlags:(.*)/gm)]
          .map(([, from, to, flags]) => ({ from: parseInt(from, 16), to: parseInt(to, 16), flags }))
          .filter(({ from, to }) => to > HEAP && from < HEAP_END && to - from >= 2 ** 29)
          .map(({ flags }) => /\b(nh|hg)\b/.exec(flags)?.[0]);
        expect([...new Set(advice)]).toEqual(["nh"]);
      },
    );
  },
);
