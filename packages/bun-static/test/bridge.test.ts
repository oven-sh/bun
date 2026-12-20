import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, IDENTITY: JSON.stringify(tls) } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const MODES = {
  closed: { flags: [], note: /^\d+ functions;/ },
  open: { flags: ["--without", "closed"], note: /^some objects are dynamic/ },
  parts: { flags: ["--without", "inference"], note: /compiled in parts/ },
};

describe.concurrent.skipIf(!hasTier)("the bridge", () => {
  test.each([
    ["plain", "closed"],
    ["plain", "open"],
    ["plain", "parts"],
    ["originals", "open"],
    ["natives", "open"],
    ["natives", "parts"],
    ["printing", "open"],
    ["printing", "parts"],
    ["values", "open"],
    ["values", "parts"],
    ["realms", "open"],
    ["realms", "parts"],
    ["namespaces", "parts"],
    ["network", "parts"],
    ["spelled", "open"],
    ["patches", "open"],
    ["twins", "open"],
    ["itself", "open"],
    ["delegates", "closed"],
  ] as const)("%s, %s", async (name, mode) => {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, `bridge/${name}.js`), `${directory}/main`];
    const expected = await run(bunExe(), entry);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    const { flags, note } = MODES[mode];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, "--check", ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(note), exitCode: 0 });
    expect(await run(exe)).toEqual(expected);
  });

  test.each(["open", "parts"] as const)("cycles are freed early while the heaps are small, %s", async mode => {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, "bridge/cycles.js"), `${directory}/main`];
    const { flags, note } = MODES[mode];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(note), exitCode: 0 });
    const { stdout, ...rest } = await run(exe);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    const { untraced, small, large } = JSON.parse(stdout);
    expect(untraced).toBe(40);
    expect(small).toBeLessThan(3000);
    expect(large).toBeGreaterThan(3000);
  });

  async function resultOf(file: string, mode: "open" | "parts") {
    using directory = tempDir("bun-static-bridge", {});
    const [entry, exe] = [join(import.meta.dir, "bridge", file), `${directory}/main`];
    const { flags, note } = MODES[mode];
    const build = await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags);
    expect(build).toMatchObject({ stdout: expect.stringMatching(note), exitCode: 0 });
    const { stdout, ...rest } = await run(exe);
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  test.each(["open", "parts"] as const)("tracing finds the paths of random graphs, %s", async mode => {
    const { live, lost, dead, kept } = await resultOf("graphs.js", mode);
    expect(lost).toBe(0);
    expect(Math.min(live, dead)).toBeGreaterThan(1000);
    expect(kept).toBeLessThan(dead / 100);
  });

  test("the lists that tracing makes keep no cycles alive", async () => {
    expect(await resultOf("first.js", "open")).toBeLessThan(100);
  });

  test.each(["open", "parts"] as const)("tracing does not copy what only the engine holds, %s", async mode => {
    const { cycles, megabytes } = await resultOf("held.js", mode);
    expect(cycles).toBeLessThan(10);
    expect(megabytes).toBeLessThan(65);
  });
});
