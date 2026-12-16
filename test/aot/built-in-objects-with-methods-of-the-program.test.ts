import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, slot, spawned } from "./harness/commands";
import { test } from "./supported";

// A method that a program lays on a built-in object and calls behind a type assertion.

const programs: Record<string, { text: string; printed: string }> = {
  "a method laid on process, called behind !": {
    text: `process.own = function () { return this }; console.log(typeof process.own!().stdin.pause());`,
    printed: "object",
  },
  "a method laid on process under a key, called behind !": {
    text: `const key = "own"; process[key] = function () { return this }; console.log(typeof process[key]!().stdin.pause());`,
    printed: "object",
  },
  "a method laid on process, called behind as": {
    text: `process.own = function () { return this }; console.log(typeof (process.own as any)().stdin.pause());`,
    printed: "object",
  },
};

for (const [what, { text, printed }] of Object.entries(programs)) {
  test(
    what,
    () =>
      slot(async () => {
        using dir = tempDir("aot-built-in-written", { "package.json": "{}", "main.ts": `// @ts-nocheck\n${text}\n` });
        const outfile = join(String(dir), isWindows ? "main.exe" : "main");
        const command = [bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", outfile];
        built(await spawned(command, String(dir), bunEnv));
        const { stdout, stderr, exitCode } = await spawned([outfile], String(dir), bunEnv);
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: printed + "\n", stderr: "", exitCode: 0 });
      }),
    300_000,
  );
}
