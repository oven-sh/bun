// See static_tier/diary.h.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

// The heap is extended after so many collections, while only cards tell of some young cells.
const SOURCE = `const kept = Array.from({ length: 2000 + process.argv.length }, () => ({ item: null }));
for (let n = 0; n < 4; n++) Bun.gc(true);
for (let n = 0; n <= +process.argv[2]; n++) kept.forEach((cell, k) => (cell.item = { text: n + ":" + k })), Bun.gc(false);
const buffers = (globalThis.buffers = Array.from({ length: +process.argv[3] }, () => new Uint8Array(100e6)));
for (let n = 0; n < 300; n++) globalThis.last = kept.map(() => ({ text: "garbage " + n }));
Bun.gc(true);
console.log(buffers.length, Bun.hash.crc32(JSON.stringify(kept)));`;

async function agrees(forBuild: object, variables: object, buffers: number, limit = "true") {
  using cwd = tempDir("bun-static-diary", { "main.mjs": SOURCE });
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(cwd), env: { ...bunEnv, ...env }, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return { stdout, pid: proc.pid };
  }
  const cli = join(import.meta.dir, "../cli.ts");
  await run([bunExe(), cli, "main.mjs", "-o", "main", "--sealed", "--without", "inference"], forBuild);
  for (let count = 0; count < 8; count++) {
    const args = [String(count), String(buffers)];
    const command = ["bash", "-c", `${limit} && exec ./main ${args.join(" ")}`];
    const { stdout, pid } = await run(command, { BUN_STATIC_DIARY: "diary", ...variables });
    expect(stdout).toBe((await run([bunExe(), "main.mjs", ...args])).stdout);
    expect(Bun.JSONL.parse(await Bun.file(join(cwd, "diary." + pid)).text()).length).toBeGreaterThan(4);
  }
}

describe.concurrent.skipIf(!hasTier || isASAN || targetsASAN)("a program keeps a diary", () => {
  const small = { BUN_STATIC_LOWER_HEAP: "10" };
  test("as its heap is extended", () => agrees(small, {}, 10), 300_000);
  test("of lives in the upper heap", () => agrees(small, { BUN_STATIC_LIVES: "2048" }, 10), 300_000);
  test("with a limit on its data", () => agrees({}, {}, 0, "ulimit -d 300000"), 300_000);
});
