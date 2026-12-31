// A source phase import of a WebAssembly file, and import.defer() of a module of Bun's under a name from run time, in a trimmed executable.
import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { canTrim } from "../bundler/compile-trim-features";
import { built, slot, spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { withoutDebugInformation } from "./harness/without-debug-information";

const files = {
  "empty.wasm": Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]),
  "statement.mjs": `
    import source module from "./empty.wasm";
    console.log(module instanceof WebAssembly.Module);
  `,
  "call.mjs": `
    const module = await import.source("./empty.wasm");
    console.log(module instanceof WebAssembly.Module);
  `,
  "deferred.mjs": `
    const loaded = await import.defer(process.env.NO_SUCH_VARIABLE ?? JSON.parse('"node:module"'));
    console.log(Object.keys(loaded).length > 9);
  `,
};

if (!canTrim)
  console.error("SKIPPED: import-phases-in-a-trimmed-executable.test.ts: this Bun was not linked for --trim");

(canTrim && !unsupported ? describe : describe.skip)("in a trimmed executable", () => {
  test.concurrent.each(["statement", "call", "deferred"])("%s", name =>
    slot(async () => {
      using dir = tempDir("import-phases-trimmed", files);
      const folder = String(dir);
      const options = [...withoutDebugInformation, "--aot", "--trim", `${name}.mjs`, "--outfile", "program"];
      built(await spawned([bunExe(), "build", "--compile", ...options], folder, bunEnv));
      const { stdout, stderr, exitCode } = await spawned([join(folder, "program")], folder, bunEnv);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
    }),
  );
});
