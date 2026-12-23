// With "--file-calls threads", the loop only makes the asynchronous calls on files that the kernel answers from its caches.

import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const outputs = tempDir("bun-static-stalls", {});
afterAll(() => outputs[Symbol.dispose]());
const sourceOf = (name: string) => join(import.meta.dir, "stalls", name);
const hold = join(outputs + "", "hold");
// That takes Linux 5.19.
const canHold =
  hasTier &&
  !!Bun.which("cc") &&
  Bun.spawnSync(["cc", "-pthread", sourceOf("hold.c"), "-o", hold]).success &&
  Bun.spawnSync([hold, "0", "cat", "/dev/null"]).success;

const [EXT4, XFS] = [0xef53, 0x58465342];
const hasCache =
  canHold &&
  [EXT4, XFS].includes(statfsSync(outputs + "").type) &&
  /^Seccomp:\s*0/m.test(readFileSync("/proc/self/status", "utf8"));

async function run(cmd: string[], variables = {}) {
  using cwd = tempDir("bun-static-stalls", {});
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stderr: "pipe",
    env: { ...bunEnv, ...variables },
    cwd: cwd + "",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(name: string, flags: string) {
  const [cli, output] = [join(import.meta.dir, "../cli.ts"), join(outputs + "", name + flags.replace(/\W/g, ""))];
  const built = await run([bunExe(), cli, sourceOf(name), "-o", output, ...flags.split(" ")]);
  expect(built).toMatchObject({ exitCode: 0 });
  return output;
}
// prettier-ignore
const CALLS = ["stat", "missing", "readlink", "realpath", "readdir", "text", "bytes", "blob", "callback", "callback-change", "mkdir", "mkdtemp",
  "access", "overwrite", "create", "append", "rename", "unlink", "refused", "rm", "copy", "long-text", "long-blob"];

const FILTERS = [{}, { BUN_STATIC_TRUST_SECCOMP: "1" }];
const printed = (line: string) => ({ stdout: line + "\n", stderr: "", exitCode: 0 });

describe.concurrent.skipIf(!canHold).each(["parts", "closed,parts", "inference"])("without %s", without => {
  const flags = "--file-calls threads --without " + without;
  let built: Promise<string> | undefined;
  const many = () => (built ??= build("many.mjs", flags));

  test("a program goes on while a call hangs", async () => {
    const output = await build("calls.mjs", flags);
    for (const name of CALLS) {
      const expected = await run([hold, "1", bunExe(), sourceOf("calls.mjs"), name]);
      expect([name, expected.stdout.split("\n")[0], expected.stderr]).toEqual([name, "held", ""]);
      for (const variables of FILTERS)
        expect({ name, ...(await run([hold, "1", output, name], variables)) }).toEqual({ name, ...expected });
      const stdout = "not " + expected.stdout;
      expect({ name, ...(await run([output, name])) }).toEqual({ name, ...expected, stdout });
    }
  });

  test("other calls go on beside several that hang", async () => {
    for (const variables of FILTERS)
      expect(await run([hold, "12", await many(), "beside"], variables)).toEqual(printed("120500"));
  });

  test.skipIf(isASAN || !!process.env.BUN_STATIC_TARGET)("threads do not read far ahead of the program", async () => {
    expect(await run([await many(), "ahead"])).toEqual(printed("100000000 true"));
  });

  test.skipIf(!hasCache)("what the kernel has in memory takes no thread", async () => {
    expect(await run([await many(), "threads"])).toEqual(printed("1000 false true"));
  });

  test.skipIf(!hasCache)("nor does a write with --file-calls inline", async () => {
    const output = await build("many.mjs", `--without ${without} --file-calls inline`);
    expect(await run([output, "threads"])).toEqual(printed("1000 false false"));
  });
});
