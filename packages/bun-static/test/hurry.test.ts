import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

// Each key allocates so many kilobytes, and says whether the heap has shrunk during that, or only before.
const MAIN = `let size = 0, ring = [];
const hasShrunk = () => size > (size = process.memoryUsage().heapUsed);
function answer(kilobytes) {
  let when = hasShrunk() ? "b" : "-";
  for (let n = 0; n < kilobytes; n++) if (((ring[n % 8] = new Array(120).fill(n)), n % 50 === 49 && hasShrunk())) when = "d";
  process.stdout.write(when);
}
process.stdin.setRawMode(true);
process.stdin.on("data", key => (key[0] === 113 ? process.exit() : setImmediate(answer, key[0] === 115 ? 700 : 2e5)));
process.stdout.write(">");`;

test.skipIf(!hasTier || isASAN)(
  "a collection waits until a key is answered, but not for long",
  async () => {
    using dir = tempDir("bun-static-hurry", { "main.mjs": MAIN });
    const options = { cwd: `${dir}`, env: bunEnv };
    const cli = join(import.meta.dir, "../cli.ts");
    expect(await Bun.spawn([bunExe(), cli, "main.mjs", "-o", "main", "--sealed"], options).exited).toBe(0);
    const keys = "s".repeat(40) + "lq";
    let seen = "";
    await using proc = Bun.spawn(["./main"], {
      ...options,
      terminal: { data: (terminal, bytes) => void terminal.write(keys[(seen += Buffer.from(bytes)).length - 1]) },
    });
    expect(await proc.exited).toBe(0);
    expect(seen).toMatch(/^>[-b]{40}d$/);
    expect(seen).toContain("b");
  },
  120_000,
);
