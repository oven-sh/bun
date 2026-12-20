import { describe, expect, test } from "bun:test";
import { release } from "node:os";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const hugePages = Bun.file("/sys/kernel/mm/transparent_hugepage/enabled");
const canJoinPages =
  process.arch === "x64" &&
  parseFloat(release()) > 6 &&
  (await hugePages.exists()) &&
  !(await hugePages.text()).includes("[never]");

const env = { ...bunEnv, BUN_STATIC_STATS: "1" };
const collectionsIn = (stats: string) => Number(/collections: (\d+)/.exec(stats)?.[1]);
async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, collections: collectionsIn(stderr) };
}
const build = (cwd: string) =>
  run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "inference");

const SIZE = `import { readFileSync } from "node:fs";
const kilobytes = name => parseInt(readFileSync("/proc/self/smaps_rollup", "utf8").split(name + ":")[1]);`;

describe.concurrent.skipIf(!hasTier || isASAN)("the pages of a small program in parts", () => {
  test("come a few at a time", async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `${SIZE}
const kept = [];
let last = kilobytes("Anonymous"), most = 0;
for (let n = 0; n < 100; n++) {
  for (let k = 0; k < 100; k++) kept.push("x".repeat(1000 + process.argv.length).toUpperCase());
  Bun.gc(true);
  most = Math.max(most, -last + (last = kilobytes("Anonymous")));
}
console.log(most, kept.length);`,
    });
    await build(cwd);
    expect(parseInt((await run(cwd, "./main")).stdout)).toBeLessThan(1500);
  }, 300_000);

  test.skipIf(!canJoinPages)(
    "become huge once they are full",
    async () => {
      using cwd = tempDir("bun-static-pacing", {
        "main.mjs": `${SIZE}
const kept = Array.from({ length: 12000 + process.argv.length }, () => "x".repeat(1000).toUpperCase());
const isJoined = () => kilobytes("AnonHugePages") >= 8192;
for (const end = Date.now() + 6e4; !isJoined() && Date.now() < end; ) Bun.gc(true);
console.log(isJoined(), kept.every(text => text[999] === "X"));`,
      });
      await build(cwd);
      expect((await run(cwd, "./main")).stdout).toBe("true true\n");
    },
    300_000,
  );

  // Or each small one would fault again whenever they have been given back.
  test.skipIf(!canJoinPages)(
    "may be huge as soon as the heap has grown past them",
    async () => {
      using cwd = tempDir("bun-static-pacing", {
        "main.mjs": `import { readFileSync } from "node:fs";
globalThis.kept = process.argv[2] === "buffer" ? new Uint8Array(15e6).fill(1) : Array.from({ length: 14000 }, () => "x".repeat(1000).toUpperCase());
let size = 0;
for (const [, kilobytes, flags] of readFileSync("/proc/self/smaps", "utf8").matchAll(/Anonymous: +([0-9]+)[^]*?VmFlags:(.*)/g))
  if (flags.includes(" hg")) size += +kilobytes;
console.log(size);`,
      });
      await build(cwd);
      for (const kind of ["buffer", "strings"])
        expect(parseInt((await run(cwd, "./main", kind)).stdout)).toBeGreaterThan(8000);
    },
    300_000,
  );

  test("are not joined while they have untouched buffers", async () => {
    using cwd = tempDir("bun-static-pacing", {
      "main.mjs": `${SIZE}
const kept = Array.from({ length: 70 + process.argv.length }, () => [new Uint8Array(2e5), "x".repeat(4000).toUpperCase()]);
Bun.gc(true);
const before = kilobytes("Anonymous");
for (let time; (time = process.cpuUsage()).user + time.system < 1e6; ) Bun.gc(true);
console.log(kilobytes("Anonymous") - before, kept.length);`,
    });
    await build(cwd);
    expect(parseInt((await run(cwd, "./main")).stdout)).toBeLessThan(3000);
  }, 300_000);
});
