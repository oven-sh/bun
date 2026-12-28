import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const MAIN = join(import.meta.dir, "webassembly/main.js");

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, stderr, hasEngine: stderr.includes("starting the engine") };
}

describe.concurrent.skipIf(!hasTier)("WebAssembly in parts", () => {
  const directory = tempDir("bun-static-webassembly", {});
  const program = join(`${directory}`, "main");
  const cli = join(import.meta.dir, "../cli.ts");
  beforeAll(() => run([bunExe(), cli, MAIN, "-o", program, "--without", "inference"]), 600_000);
  afterAll(() => directory[Symbol.dispose]());

  async function compare(args: string[], hasEngine: boolean, env = {}) {
    const [{ stdout }, ours] = await Promise.all([
      run([bunExe(), MAIN, ...args]),
      run([program, ...args], { BUN_STATIC_STATS: "1", ...env }),
    ]);
    expect(ours.stdout).toBe(stdout);
    expect(ours.hasEngine).toBe(hasEngine);
  }
  const shared = ["values", "traps", "memory", "tables", "collections", "running"];
  test.each([...shared, "promises", "members", "literals", "pending", "refusals"])("%s, without the engine", name =>
    compare([name], false),
  );
  test.each(shared)("%s, once the engine has the objects", name => compare([name, "mixed"], true));
  test.each(["mistakes", "unseen", "others", "crowd", "changes", "scripts", "targets", "records"])(
    "%s, with the engine",
    name => compare([name], true),
    60_000,
  );
  test("shares a memory with an engine whose own ones move when they grow", () =>
    compare(["unseen"], true, { BUN_JSC_useWasmFastMemory: "0" }));
  test("leaves the modules to the engine with --without wasm", async () => {
    await run([bunExe(), cli, MAIN, "-o", program + "-without", "--without", "inference,wasm"]);
    const { stdout } = await run([bunExe(), MAIN, "literals"]);
    expect(await run([program + "-without", "literals"], { BUN_STATIC_STATS: "1" })).toMatchObject({
      stdout,
      hasEngine: true,
    });
  }, 600_000);

  test("passes the heap inspector", async () => {
    const inspected = program + "-inspected";
    await run([bunExe(), cli, MAIN, "-o", inspected, "--without", "inference"], { BUN_STATIC_INSPECT: "1" });
    for (const name of ["memory", "tables"]) {
      const { stdout } = await run([bunExe(), MAIN, name]);
      expect(await run([inspected, name], { BUN_STATIC_INSPECT: "7x3" })).toMatchObject({ stdout });
    }
  }, 600_000);

  test("has the members that only a computed name finds", async () => {
    const entry = join(import.meta.dir, "webassembly/unspelled.js");
    await run([bunExe(), cli, entry, "-o", program + "-unspelled", "--without", "inference"]);
    expect(await run([program + "-unspelled"])).toEqual(await run([bunExe(), entry]));
  }, 600_000);

  test("leaves the memory of a module that takes the engine to the engine", async () => {
    const entry = join(import.meta.dir, "webassembly/unsupported.js");
    await run([bunExe(), cli, entry, "-o", program + "-unsupported", "--without", "inference"]);
    // It reads 256 MB, which allocates nothing there.
    expect(+(await run([program + "-unsupported"])).stdout).toBeLessThan(100 * 2 ** 20);
  }, 600_000);

  test.each(["inference", "parts"])(
    "runs node:wasi without %s",
    async without => {
      using files = tempDir("bun-static-wasi", {});
      const [entry, executable] = [join(import.meta.dir, "webassembly/wasi.js"), `${program}-wasi-${without}`];
      await run([bunExe(), cli, entry, "-o", executable, "--without", without]);
      const { stdout } = await run([bunExe(), entry, `${files}`]);
      expect(await run([executable, `${files}`])).toMatchObject({ stdout });
      expect(await run([executable, `${files}`, "unseen"])).toMatchObject({ stdout });
    },
    600_000,
  );

  async function expectFreed(name: string) {
    const { stdout, hasEngine } = await run([program, name], { BUN_STATIC_STATS: "1" });
    expect(hasEngine).toBe(false);
    // All of them have 1.5 GB.
    expect(+stdout).toBeLessThan((isASAN || process.env.BUN_STATIC_TARGET ? 700 : 100) * 2 ** 20);
  }
  test("frees instances and their memories", () => expectFreed("garbage"), 60_000);
  test("frees instances that leave a table during a call", () => expectFreed("replaced"), 60_000);

  test("frees memories that the engine has had", async () => {
    // All of them have 1.6 GB.
    expect(+(await run([program, "sharedGarbage"])).stdout).toBeLessThan(400 * 2 ** 20);
  }, 60_000);

  test("does not collect for each memory that is hardly touched", async () => {
    const env = { BUN_STATIC_STATS: "1", BUN_STATIC_STRESS: undefined };
    const { stderr, hasEngine } = await run([program, "untouched"], env);
    expect(hasEngine).toBe(false);
    expect(+/^collections: (\d+)/m.exec(stderr)![1]).toBeLessThan(500);
  }, 60_000);
});
