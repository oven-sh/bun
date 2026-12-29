import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const hasSmallPages = hasTier && /KernelPageSize:\s+4 kB/.test(await Bun.file("/proc/self/smaps").text());
async function run(cwd: string, cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const build = (cwd: string, ...flags: string[]) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--sealed", ...flags]);
/** Defines a function that returns the kilobytes that the process has written to in a range. */
const DIRTY = `import { openSync, readSync } from "node:fs";
function dirty(from, to) {
  const flags = new Uint8Array(8 * Math.floor((to - from) / 4096));
  readSync(openSync("/proc/self/pagemap"), flags, 0, flags.length, 8 * Math.floor(from / 4096));
  let count = 0;
  for (let at = 7; at < flags.length; at += 8) count += (flags[at] & 0xa1) === 0x81;
  return 4 * count;
}`;

describe.skipIf(!hasSmallPages || isASAN || targetsASAN)("tidying", () => {
  test("a rest gives back the buffers for text, which work as before", async () => {
    const { RUNTIME } = await import("../src/runtime");
    using cwd = tempDir("bun-static-litter", {
      "main.mjs": `${DIRTY}
const rows = Array.from({ length: 300 * process.argv.length }, (_, n) => ({ n, name: "row " + n, tags: ["é", n / 8] }));
const long = Array.from({ length: 20 }, (_, n) => JSON.stringify([n, rows]));
const work = () => [JSON.stringify(rows), long[3].replace(/\\d+/g, "<$&$&$&$&>"), long[5].slice(9000, 9100), long[5].indexOf("row 500")].join();
const expected = Bun.hash.crc32(work());
let isSmall = false, isSame = true;
for (let n = 0; n < 3 || (n < +process.argv[2] && !isSmall); n++) {
  for (const end = performance.now() + 700; performance.now() < end; ) globalThis.last = new Array(1e5).fill(n);
  await new Promise(resolve => setTimeout(resolve, 2500));
  isSmall ||= dirty(${RUNTIME.CODE}, ${RUNTIME.CARDS}) < 20;
  isSame &&= Bun.hash.crc32(work()) === expected;
}
console.log(isSmall, isSame);`,
    });
    await build(cwd, "--without", "inference");
    expect(await run(cwd, ["./main", "20"])).toBe("true true\n");
    await build(cwd, "--without", "inference,tidying");
    expect(await run(cwd, ["./main", "0"])).toBe("false true\n");
  }, 300_000);
});

test.skipIf(!hasTier)(
  "a shortage of memory leaves the buffers of a built-in that is a job by itself",
  async () => {
    using cwd = tempDir("bun-static-litter", {
      "main.mjs": `const rows = Array.from({ length: 250 * process.argv.length }, (_, n) => ({ n, name: "row " + n, tags: ["a", n / 8] }));
const json = JSON.stringify(rows), kept = [];
for (const job of [JSON.stringify.bind(JSON, rows), json.replace.bind(json, /\\d+/g, "<$&>")])
  for (let n = 0; n < 300; n++) kept.push(await Promise.resolve().then(job));
console.log(new Set(kept).size);`,
    });
    await build(cwd, "--without", "inference", "--check");
    expect(await run(cwd, ["env", "BUN_STATIC_PRESSURE=1", "./main"])).toBe(await run(cwd, [bunExe(), "main.mjs"]));
  },
  300_000,
);
