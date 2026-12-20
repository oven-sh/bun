import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

describe.concurrent.skipIf(!hasTier)("the system library", () => {
  /** By the name of each declaration. */
  async function slotsFor(program?: string) {
    const [{ systemLibrary }, { chunksOf }] = await Promise.all([
      import("../src/system"),
      import("../src/parts/chunks"),
    ]);
    const { source } = systemLibrary(program);
    const declarations = [...source.matchAll(/^(?:function|var) __system_([\w$]*)/gm)];
    const { slots } = chunksOf(
      source,
      declarations.map(({ index }) => index),
    );
    return Object.fromEntries(declarations.map(([, name], n) => [name, slots[n]]));
  }

  test.each([
    ["console.log(1);", false],
    ['import children from "node:child_process";', true],
    ['require("child_process");', true],
    ["const o = { child_process: 1 };", false],
    ["for (const name in { child_process: 1 }) require(name);", true],
  ])("has the modules of %s", async (program, hasModule) => {
    const slots = await slotsFor(program);
    expect("body_node_child_process" in slots).toBe(hasModule);
    // By those its profile finds it.
    expect(await slotsFor()).toMatchObject(slots);
  });

  test.skipIf(isASAN)("has a current profile", async () => {
    const cmd = [bunExe(), join(import.meta.dir, "../src/train.ts"), "--check"];
    await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({ stderr: "", exitCode: 0 });
  });
});
