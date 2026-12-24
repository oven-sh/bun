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

  test.each([
    ["Database.prototype.run = f;", true],
    ["new Bun.SQL();", true],
    ["Database.prototype.run = f; new Bun.SQL();", false],
  ])("has bun:sqlite unless Bun.SQL has to see changes to it: %s", async (program, hasModule) => {
    expect("body_bun_sqlite" in (await slotsFor(`import { Database } from "bun:sqlite"; ${program}`))).toBe(hasModule);
  });

  test.each([
    ["", true],
    ['require("node:diagnostics_channel").subscribe("sqlite.db.query", f);', false],
    ["new Bun.ModuleGraph();", false],
  ])("has node:sqlite unless the engine has to see its connections: %s", async (program, hasModule) => {
    const names = Object.keys(await slotsFor(`import { DatabaseSync } from "node:sqlite"; ${program}`));
    expect(names.some(name => /^body_+node_sqlite$/.test(name))).toBe(hasModule);
  });

  test.skipIf(isASAN)("has a current profile", async () => {
    const cmd = [bunExe(), join(import.meta.dir, "../src/train.ts"), "--check"];
    await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({ stderr: "", exitCode: 0 });
  });
});
