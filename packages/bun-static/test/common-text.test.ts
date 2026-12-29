// Long strings that cross the bridge after each append. See static_tier/common_text.h.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function compare(name: string, flags: string, args: string[] = [], variables = {}) {
  using directory = tempDir("bun-static-common-text", {});
  const [cwd, entry] = [String(directory), join(import.meta.dir, "common-text", name)];
  const expected = await run(cwd, [bunExe(), entry, ...args]);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", ...flags.split(" ")];
  expect(await run(cwd, build)).toMatchObject({ exitCode: 0 });
  // Copies would take many minutes.
  expect(await run(cwd, ["sh", "-c", 'ulimit -t 100; exec ./main "$@"', "sh", ...args], variables)).toEqual(expected);
}

const MODES = ["--without=inference", "--without=inference,system", "--without=parts"];
// The heap is much smaller with ASan.
const length = isASAN ? 2 ** 19 : 2 ** 22;

describe.concurrent.skipIf(!hasTier)("a string that grows", () => {
  test.each(MODES)("is not copied each time, %s", flags => compare("growth.cjs", flags, [String(length)]));
  test("nor in a closed program", () => compare("socket.cjs", "--without=parts"));
  // With --check, cells become common almost at once.
  test.skipIf(isASAN)("is freed", () => compare("freed.cjs", "--without=inference --check"));
  test.each(MODES)("keeps its characters, %s", flags => compare("steps.cjs", `${flags} --check`, ["6000"]));
  test("also under stress", () =>
    compare("steps.cjs", "--without=inference --check", ["1000"], { BUN_STATIC_STRESS: "5" }));
});

describe.concurrent.skipIf(!hasTier)("a long key", () => {
  const sizes = isASAN ? [String(length), "8000"] : [String(2 ** 24), "400000"];
  test.each(["argument", "kept"])("is not read each time that it comes from the engine, %s", kind =>
    compare("keys.cjs", "--without=inference", [kind, ...sizes]),
  );
  test.each(["get", "look"])("nor each time that it goes there, %s", kind =>
    compare("keys.cjs", "--without=inference", [kind, ...sizes]),
  );
  test("shares its characters with its slices", () => compare("keys.cjs", "--without=inference", ["slices", ...sizes]));
  test.each(MODES)("keeps its characters, %s", flags => compare("many-keys.cjs", `${flags} --check`, ["1", "40"]));
  test("also under stress", () =>
    compare("many-keys.cjs", "--without=inference --check", ["1", "10"], { BUN_STATIC_STRESS: "5" }));
});
