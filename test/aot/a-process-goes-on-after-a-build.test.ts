// A process that has built a program ahead of time goes on: what the engine stops by a signal of its own still stops.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { spawned, withoutCrashReport } from "./harness/commands";
import { describe, test } from "./supported";

const build = `
  const { success } = await Bun.build({ entrypoints: ["./program.ts"], compile: { outfile: "./program", aot: true } });
  console.log("built", success);
`;

describe("compile/aot/after a build the process goes on with", () => {
  test.concurrent.each([
    [
      "a timeout of node:vm",
      `import vm from "node:vm";
      ${build}
      try { vm.runInNewContext("while (true);", {}, { timeout: 100 }); } catch (e) { console.log(e.code); }`,
      "ERR_SCRIPT_EXECUTION_TIMEOUT",
    ],
    [
      "terminate() of a Worker that does not yield",
      `import { once } from "node:events";
      import { Worker } from "node:worker_threads";
      ${build}
      const worker = new Worker("for (;;);", { eval: true });
      await once(worker, "online");
      await worker.terminate();
      console.log("terminated");`,
      "terminated",
    ],
    [
      "WebAssembly that reads outside of its memory",
      // (module (memory 1) (func (export "f") (param i32) (result i32) local.get 0 i32.load))
      `${build}
      const bytes = Uint8Array.fromBase64("AGFzbQEAAAABBgFgAX8BfwMCAQAFAwEAAQcFAQFmAAAKCQEHACAAKAIACw==");
      const { f } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
      let errors = 0;
      for (let i = 0; i < 20000; i++) {
        try { f(i % 2 ? 0 : 1 << 20); } catch { errors++; }
      }
      console.log(errors);`,
      "10000",
    ],
  ])("%s", async (_, script, last) => {
    using dir = tempDir("aot-after-a-build", { "program.ts": "console.log(1);", "script.mjs": script });
    const { stdout, stderr, exitCode } = await spawned([bunExe(), "script.mjs"], String(dir), {
      ...bunEnv,
      ...withoutCrashReport,
    });
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `built true\n${last}\n`, stderr: "", exitCode: 0 });
  });
});
