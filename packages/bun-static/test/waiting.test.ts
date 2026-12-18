import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

/** Returns the JSON that the program prints. */
async function outcome(source: string) {
  using cwd = tempDir("bun-static-waiting", { "main.mjs": source });
  let printed = "";
  for (const cmd of [
    [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", "inference"],
    ["./main"],
  ]) {
    await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: bunEnv });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    printed = stdout;
  }
  return JSON.parse(printed);
}

describe.concurrent.skipIf(!hasTier || isASAN)("a program that mostly waits", () => {
  test("does not fault its memory in again for each timer", async () => {
    const quiet = await outcome(`import { readdirSync } from "node:fs";
let quiet = 0;
for (let n = 0; n < 20; n++) {
  await new Promise(resolve => setTimeout(resolve, 250));
  const before = process.resourceUsage().minorPageFault;
  readdirSync(".");
  quiet += process.resourceUsage().minorPageFault === before;
}
console.log(quiet);`);
    expect(quiet).toBeGreaterThan(5);
  });
});
