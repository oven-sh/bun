import { expect } from "bun:test";
import { bunExe, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// A loop learns of that by a fault, which the engine's handler has to get.
test.skipIf(!isLinux)("a program that has built another can terminate a busy worker", async () => {
  using dir = tempDir("aot-build-in-a-program", {
    "other.js": "console.log(1);",
    "worker.js": "function spin() { for (let n = 0; ; n++) if (n === 1e6) postMessage(n); } setTimeout(spin);",
    "main.js": `
      const { success } = await Bun.build({ entrypoints: ["./other.js"], compile: { outfile: "./other", aot: true } });
      const worker = new Worker(new URL("./worker.js", import.meta.url));
      worker.onmessage = () => worker.terminate();
      worker.addEventListener("close", () => console.log(success, "closed"));`,
  });
  const flags = ["--no-script", "--no-compile-runtime", "--outfile=main"];
  expect(await run([bunExe(), "compile", ...flags, "main.js"], String(dir))).toMatchObject({ exitCode: 0 });
  const result = await run([bunExe(), "--aot-program-file", join(String(dir), "main")], String(dir));
  expect(result).toMatchObject({ stdout: "true closed\n", exitCode: 0 });
});
