import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { inspect } from "node:util";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.skipIf(!hasTier)("safety", () => {
  test.each([
    ["contexts", "--without closed --check"],
    ["contexts", "--without inference --check"],
    ["instructions", "--without closed --check"],
    ["instructions", "--without inference --check"],
    ["helpers", "--without closed"],
    ["helpers", "--without inference"],
    ["lists", "--without closed --check"],
    ["lists", "--sealed --check"],
    ["depths", "--without closed"],
    ["depths", "--without inference"],
    ["sizes", "--without inference --check"],
    // It holds on to freed memory.
    ...(isASAN ? [] : [["growth", "--without closed"]]),
  ])("%s %s", async (name, flags) => {
    using directory = tempDir("bun-static-safety", {});
    const [entry, exe] = [join(import.meta.dir, `safety/${name}.js`), `${directory}/main`];
    const expected = await run(bunExe(), entry);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags.split(" "));
    expect(build).toMatchObject({ exitCode: 0 });
    expect(await run("env", "MEGABYTES=150", exe)).toEqual(expected);
  });

  test.each(["closed", "inference"])("no built-in holds more than Bun's, without %s", async mode => {
    expect(await run(bunExe(), join(import.meta.dir, "surface.ts"), "--without", mode)).toMatchObject({ exitCode: 0 });
  });

  test.each(["--sealed", "--without=inference"])("each fast path takes each value, with %s", async flag => {
    const matrix = join(import.meta.dir, "matrix.ts");
    expect(await run("env", "BUN_STATIC_AUDIT=1", bunExe(), matrix, flag)).toMatchObject({ exitCode: 0 });
  });
});

test("util.inspect runs no code of an ordinary proxy", () => {
  const handler = Object.create({ [Symbol.for("bun.likeness")]: () => ({ b: 2 }) });
  expect(inspect(new Proxy({ a: 1 }, handler))).toContain("a: 1");
});
