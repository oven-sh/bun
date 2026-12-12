import { socketFaultInjection } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunRun, isIPv6, isWindows } from "harness";
import { join } from "node:path";
import { cases } from "./dtls-fixture.mjs";

describe.concurrent("node:dtls", () => {
  const names = Object.keys(cases)
    .filter(name => isIPv6() || !name.includes("::"))
    .filter(name => (socketFaultInjection.available() && !isWindows) || !name.startsWith("with faults"));

  test.each(names)("%s", async name => {
    const fixture = join(import.meta.dir, "dtls-fixture.mjs");
    const flags = name.match(/^\[(.+)\]/)?.slice(1) ?? [];
    expect(await bunRun(["--experimental-dtls", "--no-warnings", ...flags, fixture, name])).toSpawn("done");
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
    const { stdout, exitCode } = await bunRun([...flags, "--no-warnings", "-e", script], env);
    expect({ stdout, exitCode }).toEqual({ stdout: expected, exitCode: 0 });
  });

  test("importing the module warns", async () => {
    const { stderr, exitCode } = await bunRun(["--experimental-dtls", "-e", `require("node:dtls")`]);
    expect(stderr).toContain("ExperimentalWarning: dtls is an experimental feature");
    expect(exitCode).toBe(0);
  });
});
