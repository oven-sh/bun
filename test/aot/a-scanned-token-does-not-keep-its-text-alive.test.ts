// Runs alone: it judges by the memory that a program holds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "main.js": `
    function sumOf(text) {
      let sum = 0;
      for (let i = 0; i < text.length; i++) sum = (sum + text.charCodeAt(i)) | 0;
      return sum;
    }
    const [encoding, length] = process.argv.slice(2);
    const tokens = [];
    let sum = 0;
    for (let i = 0; i < 64; i++) {
      tokens.push(Buffer.alloc(1 << 20, 97).toString(encoding).slice(5, 5 + Number(length)));
      sum += sumOf(tokens.at(-1));
    }
    Bun.gc(true);
    console.log(JSON.stringify({ megabytes: process.memoryUsage().heapUsed >> 20, sum, tokens }));
  `,
};

test("without threads, a short substring that a loop has scanned does not keep its text alive", async () => {
  using dir = tempDir("aot-scanned-token", files);
  const executable = join(String(dir), "main" + (isWindows ? ".exe" : ""));
  const env = { ...bunEnv, BUN_DEBUG_TEST_AOT_THREADS: undefined };
  expect(await run([bunExe(), "compile", "main.js", "--outfile", executable], String(dir), env)).toMatchObject({
    exitCode: 0,
  });
  for (const [encoding, unit, length] of [
    ["latin1", 0x61, 12],
    ["utf16le", 0x6161, 16],
  ] as const) {
    const { stdout, stderr, exitCode } = await run([executable, encoding, String(length)], String(dir), env);
    expect(stderr).toBe("");
    const { megabytes, ...rest } = JSON.parse(stdout);
    expect(rest).toEqual({ sum: 64 * length * unit, tokens: Array(64).fill(String.fromCharCode(unit).repeat(length)) });
    expect(megabytes).toBeLessThan(16);
    expect(exitCode).toBe(0);
  }
});
