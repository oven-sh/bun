import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const source = (name: string) => join(import.meta.dir, "messages", name);

async function run(cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(name: string, output: string, ...flags: string[]) {
  const cli = join(import.meta.dir, "../cli.ts");
  const files = [source(name), source("echo.js")];
  const built = await run([bunExe(), cli, ...files, "-o", output, "--without", "inference", ...flags]);
  expect(built).toMatchObject({ exitCode: 0 });
}

describe.concurrent.skipIf(!hasTier)("messages between threads", () => {
  test.each([[["--check"]], [[]]])("are the same as in Bun %j", async flags => {
    using directory = tempDir("bun-static-messages", {});
    await build("main.js", `${directory}/main`, ...flags);
    const expected = await run([bunExe(), source("main.js")]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    for (const variables of [{}, { BUN_STATIC_STRESS: "97" }])
      expect(await run([`${directory}/main`], variables)).toEqual(expected);
  });

  test("are not copied for a function that only has the name of a serializer", async () => {
    using directory = tempDir("bun-static-messages", {});
    await build("namesakes.js", `${directory}/main`);
    const expected = await run([bunExe(), source("namesakes.js")]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await run([`${directory}/main`])).toEqual(expected);
  });

  test("may have process.env", async () => {
    using directory = tempDir("bun-static-messages", {});
    await build("environment.js", `${directory}/main`);
    const stdout = "1\nundefined 2 true 2\nDataCloneError\n3\n";
    expect(await run([`${directory}/main`])).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  // With --check, half of them are picked in common_text.h.
  test.each([[["--check"]], [[]]])(
    "do not make the engine collect for the long strings that it only shares %j",
    async flags => {
      using directory = tempDir("bun-static-messages", {});
      await build("texts.js", `${directory}/main`, ...flags);
      const { stderr, exitCode } = await run([`${directory}/main`], { BUN_JSC_logGC: "1" });
      // "ca" is the KB that it has counted since the last collection. One for another reason may fall in here too.
      expect(stderr.split("<posting>")[1]).not.toMatch(/Collection, ca=\d{4}/);
      expect(exitCode).toBe(0);
    },
  );

  test.each(["rows.js", "data.js"])("cross in one piece in %s", async name => {
    using directory = tempDir("bun-static-messages", {});
    await build(name, `${directory}/main`);
    const { stderr, ...rest } = await run([`${directory}/main`], { BUN_STATIC_STATS: "requests" });
    expect(await run([bunExe(), source(name)])).toMatchObject(rest);
    expect(stderr.match(/^request/gm)!.length).toBeLessThan(200);
  });
});
