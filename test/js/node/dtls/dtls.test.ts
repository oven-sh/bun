import { socketFaultInjection } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isIPv6, isWindows } from "harness";
import { join } from "node:path";
import { cases } from "./dtls-fixture.mjs";

async function run(args: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

describe.concurrent("node:dtls", () => {
  const names = Object.keys(cases)
    .filter(name => isIPv6() || !name.includes("::"))
    .filter(name => (socketFaultInjection.available() && !isWindows) || !name.startsWith("with faults"));

  test.each(names)("%s", async name => {
    const fixture = join(import.meta.dir, "dtls-fixture.mjs");
    const flags = name.match(/^\[(.+)\]/)?.slice(1) ?? [];
    expect(await run(["--experimental-dtls", "--no-warnings", ...flags, fixture, name])).toEqual({
      stdout: "done",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent("--experimental-dtls", () => {
  const report = `
    const { builtinModules, isBuiltin } = require("node:module");
    let loads;
    try { loads = typeof require("node:dtls").listen; } catch { loads = "no"; }
    console.log(loads, process.features.dtls, isBuiltin("node:dtls"), isBuiltin("dtls"), builtinModules.includes("node:dtls"));
  `;
  const inWorker = (options: string) =>
    `new (require("node:worker_threads").Worker)(${JSON.stringify(report)}, { eval: true, ${options} })`;
  const on = "function true true false true";
  const off = "no false false false false";

  test.each([
    ["is off by default", [], {}, report, off],
    ["on the command line", ["--experimental-dtls"], {}, report, on],
    ["in BUN_OPTIONS", [], { BUN_OPTIONS: "--experimental-dtls" }, report, on],
    ["is inherited by a worker", ["--experimental-dtls"], {}, inWorker(""), on],
    ["in the execArgv of a worker", [], {}, inWorker(`execArgv: ["--experimental-dtls"]`), on],
    ["is left out of the execArgv of a worker", ["--experimental-dtls"], {}, inWorker("execArgv: []"), off],
  ])("%s", async (_, flags, env, script, expected) => {
    const { stdout, exitCode } = await run([...flags, "--no-warnings", "-e", script], env);
    expect({ stdout, exitCode }).toEqual({ stdout: expected, exitCode: 0 });
  });

  test("importing the module warns", async () => {
    const { stderr, exitCode } = await run(["--experimental-dtls", "-e", `require("node:dtls")`]);
    expect(stderr).toContain("ExperimentalWarning: dtls is an experimental feature");
    expect(exitCode).toBe(0);
  });
});
