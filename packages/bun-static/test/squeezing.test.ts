import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

// The last peak depends on where a huge page ends, so this takes the mean of all peaks on the way.
const SOURCE = `import { readFileSync, writeFileSync } from "node:fs";
if (process.stdin.isTTY) process.stdin.setRawMode(true).on("data", () => {});
const cell = n => ({ n, items: [n, { n }], text: "cell " + n });
const kept = Array.from({ length: 150_000 + process.argv.length }, (_, n) => cell(n));
let peak = 0, sum = 0, hash = 0;
for (let turn = 0; turn < 3000; turn++) {
  const frame = (globalThis.frame = Array.from({ length: 1000 }, (_, n) => cell(turn + n)));
  if (turn % 20 === 0) kept.push(frame);
  // Collections take a small part of the time.
  for (let n = 0; n < 500_000; n++) hash = (Math.imul(hash, 31) + n) ^ (hash >>> 7);
  sum += peak = Math.max(peak, parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]));
  await new Promise(setImmediate);
}
writeFileSync("out.json", JSON.stringify({ result: hash + ":" + Bun.hash(JSON.stringify(kept)), kilobytes: sum / 3000 }));
process.exit();`;

test.skipIf(!hasTier || isASAN)(
  "--with squeezing lowers the peak of a program at a terminal",
  async () => {
    using cwd = tempDir("bun-static-squeezing", { "main.mjs": SOURCE });
    async function run(...cmd: string[]) {
      let output = "";
      await using terminal = new Bun.Terminal({ data: (_, bytes) => void (output += Buffer.from(bytes)) });
      await using proc = Bun.spawn({ cmd, cwd: String(cwd), env: bunEnv, terminal });
      const exitCode = await proc.exited;
      expect({ output, exitCode }).toMatchObject({ exitCode: 0 });
    }
    const measure = async (...cmd: string[]) => (await run(...cmd), Bun.file(join(cwd, "out.json")).json());
    const build = (...flags: string[]) =>
      run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "--sealed", "--without", "inference", ...flags);
    await Promise.all([build("-o", "usual"), build("-o", "squeezed", "--with", "squeezing")]);
    const { result } = await measure(bunExe(), "main.mjs");
    const [usual, squeezed] = [await measure("./usual"), await measure("./squeezed")];
    expect([usual.result, squeezed.result]).toEqual([result, result]);
    expect(usual.kilobytes - squeezed.kilobytes).toBeGreaterThan(1200);
  },
  300_000,
);
