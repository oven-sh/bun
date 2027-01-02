import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const MODES = {
  closed: { flags: [], note: /^\d+ functions;/ },
  open: { flags: ["--without", "closed"], note: /^some objects are dynamic/ },
  parts: { flags: ["--without", "inference"], note: /compiled in parts/ },
};

describe.concurrent.skipIf(!hasTier)("arrays", () => {
  test.each([
    ["bulk", "closed"],
    ["bulk", "open"],
    ["bulk", "parts"],
    ["closed", "closed"],
    ["closed", "open"],
    ["inherited", "open"],
    ["limits", "closed"],
    ["limits", "open"],
    ["limits", "parts"],
    ["long", "closed"],
    ["long", "open"],
    ["methods", "open"],
    ["methods", "parts"],
    ["methods", "profiled"],
    ["random", "closed"],
    ["random", "parts"],
    ["views", "open"],
    ["views", "parts"],
    ["views", "profiled"],
  ] as const)("%s, %s", async (name, mode) => {
    using directory = tempDir("bun-static-arrays", {});
    const [entry, exe] = [join(import.meta.dir, `arrays/${name}.js`), `${directory}/main`];
    const expected = await run(bunExe(), entry);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const { flags, note } = MODES[mode === "profiled" ? "parts" : mode];
    for (const more of mode === "profiled"
      ? ["--record", "--profile"].map(flag => [flag, `${exe}.profile`])
      : // That would not use the memory of a long string again.
        [name === "long" ? [] : ["--check"]]) {
      const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags, ...more);
      expect(build).toMatchObject({ stdout: expect.stringMatching(note), exitCode: 0 });
      expect(await run(exe)).toEqual(expected);
    }
  });
});
