// A process inherits the signal mask of the thread that has started it.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const LAUNCHER = `import { dlopen, ptr } from "bun:ffi";
  const { symbols } = dlopen("libc.so.6", {
    pthread_sigmask: { args: ["i32", "ptr", "ptr"] },
    execvp: { args: ["ptr", "ptr"] },
  });
  symbols.pthread_sigmask(0, new Uint8Array(128).fill(255), null);
  const words = process.argv.slice(2).map(word => Buffer.from(word + "\\0"));
  symbols.execvp(words[0], new BigUint64Array([...words.map(word => BigInt(ptr(word))), 0n]));`;

/** The signal follows the first output. */
async function run(source: string, flags: string[], signal?: NodeJS.Signals) {
  using directory = tempDir("bun-static-signals", { "main.js": source, "launcher.js": LAUNCHER });
  const [cwd, cli] = [String(directory), join(import.meta.dir, "../cli.ts")];
  await using build = Bun.spawn([bunExe(), cli, "main.js", "-o", "main", ...flags], { cwd, env: bunEnv });
  expect(await build.exited).toBe(0);
  await using proc = Bun.spawn([bunExe(), "launcher.js", ...(isASAN ? ["setarch", "-R"] : []), "./main"], {
    cwd,
    env: { ...bunEnv, BUN_STATIC_STATS: "1" },
    stderr: "pipe",
  });
  let stdout = "";
  for await (const chunk of proc.stdout) {
    if (signal && !stdout) proc.kill(signal);
    stdout += Buffer.from(chunk);
  }
  expect(await proc.stderr.text()).not.toContain("starting the engine");
  await proc.exited;
  return { stdout, end: proc.signalCode ?? proc.exitCode };
}

describe.concurrent.skipIf(!hasTier)("a program that starts with every signal blocked", () => {
  const WAITS = `const timer = setTimeout(() => console.log("no signal"), 20_000); console.log("ready");`;
  const IN_PARTS = ["--without=inference"];

  test.each([[[]], [IN_PARTS]])("is ended by one while it waits, with %j", async flags => {
    expect(await run(WAITS, flags, "SIGTERM")).toEqual({ stdout: "ready\n", end: "SIGTERM" });
  });

  test("tells its listeners", async () => {
    const source = WAITS + `process.on("SIGTERM", name => (console.log(name), clearTimeout(timer)));`;
    expect(await run(source, IN_PARTS, "SIGTERM")).toEqual({ stdout: "ready\nSIGTERM\n", end: 0 });
  });

  test("catches a trap of WebAssembly", async () => {
    const source = `
      // (memory 1) (func (export "l") (param i32) (result i32) (i32.load (local.get 0)))
      const bytes = new Uint8Array([0,97,115,109,1,0,0,0,1,6,1,96,1,127,1,127,3,2,1,0,5,3,1,0,1,7,5,1,1,108,0,0,10,9,1,7,0,32,0,40,2,0,11]);
      try {
        new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.l(65536);
      } catch (error) {
        console.log(error.name);
      }`;
    expect(await run(source, IN_PARTS)).toEqual({ stdout: "RuntimeError\n", end: 0 });
  });
});
