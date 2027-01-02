import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, stderr };
}
const canSplit =
  hasTier && existsSync("/proc/self/pagemap") && Bun.spawnSync(["getconf", "PAGESIZE"]).stdout.toString() === "4096\n";

// What the kernel holds on to is only counted for a whole cgroup or machine, and it may have no huge pages to give. So this goes by the calls.
const SPY = `#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <unistd.h>
int madvise(void* at, size_t size, int advice) {
  enum { COLD = 20 };
  if (advice == COLD) {
    unsigned long huge = (unsigned long)at >> 21;
    unsigned char are_present[512] = {0}, is_whole = 1;
    mincore((void*)(huge << 21), 1 << 21, are_present);
    for (int n = 0; n < 512; n++) is_whole &= are_present[n];
    dprintf(2, "%lu %zu %s\\n", huge, size, is_whole ? "whole" : mincore(at, 1, are_present) || !(*are_present & 1) ? "absent" : "present");
  }
  // As before Linux 5.4.
  if (advice == COLD && getenv("REFUSES")) return errno = EINVAL, -1;
  return syscall(SYS_madvise, at, size, advice);
}`;
// A quarter of each huge page stays in use, and half of that has only zeros.
const HOLES = `const all = Array.from({ length: 512 }, (_, n) => new Uint8Array(104_000).fill(1).fill(n % 8 && n));
const before = process.memoryUsage.rss();
for (let n = 0; n < all.length; n++) if (n % 4) all[n] = null;
function work(milliseconds) {
  const time = () => (process.cpuUsage().user + process.cpuUsage().system) / 1000;
  for (const end = time() + milliseconds; time() < end; ) for (let n = 0; n < 1e4; n++) globalThis.last = [n, {}];
}
const isPurged = () => process.memoryUsage.rss() < before - 15e6;
if (process.argv[2] === "rest") {
  for (let n = 0; n < 20 && (!n || !isPurged()); n++) work(300), await new Promise(resolve => setTimeout(resolve, 3500));
  work(1000), await new Promise(resolve => setTimeout(resolve, 3500));
} else if (process.argv[2]) {
  for (let n = 0; n < 600 && !isPurged(); n++) Bun.gc(true), work(50);
  if (process.argv[2] === "refill") globalThis.more = Array.from({ length: 512 }, () => new Uint8Array(104_000).fill(1));
  work(5000);
}
if (process.env.REWRITES) {
  const idle = process.memoryUsage.rss();
  for (let n = 0; n < all.length; n += 8) all[n].fill(1).fill(0);
  if (process.memoryUsage.rss() > idle + 3e6) throw new Error("the buffers with zeros had lost their memory");
}
console.log(all.reduce((sum, bytes) => (bytes ? Bun.hash.crc32(bytes, sum) : sum), 0));`;

describe.concurrent.skipIf(!canSplit || isASAN || targetsASAN || !Bun.which("cc"))("huge pages with holes", () => {
  test.each([
    ["are split by a rest", "inference", "rest", {}, 5, 200],
    ["are split a few at a time by a program that never waits", "inference", "work", {}, 2, 200],
    ["are not tried again and again if the kernel refuses", "inference", "work", { REFUSES: "1" }, 2, 200],
    ["are left to the kernel near a limit", "inference", "rest", { BUN_STATIC_MEMORY_MB: "75" }, 0, 0],
    ["keep the pages with zeros that are in use", "inference", "rest", { REWRITES: "1" }, 5, 200],
    ["are left alone once they are filled again", "inference", "refill", {}, 0, 200],
    ["stay with --without splinters", "inference,splinters", "rest", {}, 0, 0],
  ])(
    "%s",
    async (_, without, mode, env, least, most) => {
      using cwd = tempDir("bun-static-splinters", { "main.mjs": HOLES, "spy.c": SPY });
      await run(cwd, ["cc", "-shared", "-fPIC", "spy.c", "-o", "spy.so"]);
      await run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without]);
      const { stdout, stderr } = await run(cwd, ["./main", mode], { ...env, LD_PRELOAD: "./spy.so" });
      expect(stdout).toBe((await run(cwd, [bunExe(), "main.mjs"])).stdout);
      const calls = stderr.split("\n").slice(0, -1);
      // The kernel finds the huge page by one that is still mapped. Any more would be the first to be swapped out.
      expect(calls.filter(call => !/^\d+ 4096 present$/.test(call))).toEqual([]);
      expect(new Set(calls).size).toBeGreaterThanOrEqual(least);
      expect(calls.length).toBeLessThanOrEqual(most);
    },
    300_000,
  );
});
