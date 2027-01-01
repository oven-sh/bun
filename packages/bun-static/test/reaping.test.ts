// See static_tier/reaping.h.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const [FULLY, MOVING] = [2, 128];
type Row = Record<"reason" | "b_bulk" | "b_used" | "b_live", number>;

/** Returns the diaries of a program at a terminal, without and with reaping. */
async function diariesOf(step: string) {
  using cwd = tempDir("bun-static-reaping", {
    "main.mjs": `import { writeFileSync } from "node:fs";
      process.stdin.setRawMode(true).on("data", () => {});
      const cell = n => ({ n, items: [n, { n }], text: "cell " + n });
      const kept = Array.from({ length: 150_000 + process.argv.length }, (_, n) => cell(n));
      let screen = new Uint8Array(0);
      for (let turn = 0; turn < 3000; turn++) {
        const frame = (globalThis.frame = Array.from({ length: 1000 }, (_, n) => cell(turn + n)));
        ${step}
        await Bun.sleep(5);
      }
      writeFileSync("out", Bun.hash(screen) + ":" + kept.reduce((sum, x) => Bun.hash.crc32(JSON.stringify(x), sum), 0));
      process.exit();`,
  });
  const read = (name: string) => Bun.file(join(cwd, name)).text();
  async function run(cmd: string[], env = {}) {
    let output = "";
    await using terminal = new Bun.Terminal({ data: (_, bytes) => void (output += Buffer.from(bytes)) });
    await using proc = Bun.spawn({ cmd, cwd: String(cwd), env: { ...bunEnv, ...env }, terminal });
    const exitCode = await proc.exited;
    expect({ output, exitCode }).toMatchObject({ exitCode: 0 });
    return proc.pid;
  }
  await run([bunExe(), "main.mjs"]);
  const [expected, diaries] = [await read("out"), [] as Row[][]];
  for (const flags of [[], ["--with", "reaping"]]) {
    const cli = join(import.meta.dir, "../cli.ts");
    await run([bunExe(), cli, "main.mjs", "-o", "main", "--sealed", "--without", "inference", ...flags]);
    const pid = await run(["./main"], { BUN_STATIC_DIARY: "diary", BUN_STATIC_NO_CARDS: "1" });
    expect(await read("out")).toBe(expected);
    diaries.push(Bun.JSONL.parse(await read("diary." + pid)) as Row[]);
  }
  return diaries;
}

describe.concurrent.skipIf(!hasTier || isASAN)("--with reaping", () => {
  // These collections have a budget of time, which a busy machine may use up.
  const options = { timeout: 300_000, retry: 2 };
  test(
    "a buffer that has been replaced is freed soon",
    async () => {
      const diaries = await diariesOf(`if (turn % 300 === 99) screen = new Uint8Array(4e6 + 99 * turn).fill(turn);`);
      // The median number of collections from a new buffer to the next full one.
      const [usual, reaped] = diaries.map(rows => {
        const waits = rows.flatMap((row, n) =>
          row.b_bulk > 4e6 ? [rows.slice(n + 1).findIndex(next => next.reason & FULLY) + 1 || Infinity] : [],
        );
        return waits.sort((a, b) => a - b)[waits.length >> 1];
      });
      expect(usual).toBeGreaterThan(3);
      expect(reaped).toBeLessThanOrEqual(3);
    },
    options,
  );

  test(
    "the holes between lasting cells are closed",
    async () => {
      const diaries = await diariesOf(`
      if (turn === 1500) for (let n = 48; n < kept.length; n += 2) kept[n] = 0;
      if (turn % 20 === 0) kept[2 * ((turn / 20) % 24)] = frame;`);
      const [usual, reaped] = diaries.map(rows => {
        const full = rows.filter(row => row.reason & FULLY);
        const drop = full.findIndex((row, n) => row.b_live < full[n - 1]?.b_live - 4e6);
        expect(drop).toBeGreaterThan(0);
        return full.slice(drop).some(row => row.reason & MOVING);
      });
      expect({ usual, reaped }).toEqual({ usual: false, reaped: true });
    },
    options,
  );
});
