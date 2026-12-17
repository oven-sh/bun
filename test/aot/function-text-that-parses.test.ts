import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, slot, spawned } from "./harness/commands";
import { test } from "./supported";

// What toString() gives of a function is code: its types are gone, and what a minified build writes in place of a value may stand there.

const functions = {
  "typeof under a power": `(f: any) => typeof f() as any ** 2`,
  "a minus under a power": `(n: any) => -n as any ** 2`,
  "await under a power": `async (n: any) => await n as any ** 2`,
  "an increment under a power": `(n: any) => ++n as any ** 2`,
  "delete of undefined": `() => delete void 0`,
  "delete of NaN": `() => delete (0 / 0)`,
};

for (const [what, text] of Object.entries(functions)) {
  for (const flags of [[], ["--minify"]]) {
    test(
      [what, ...flags].join(", "),
      () =>
        slot(async () => {
          using dir = tempDir("aot-function-text", {
            "package.json": "{}",
            "main.ts": `// @ts-nocheck\nexport {};\nconsole.log(String(${text}));\n`,
          });
          const outfile = join(String(dir), isWindows ? "main.exe" : "main");
          built(
            await spawned(
              [bunExe(), "build", "--compile", "--aot", ...flags, "main.ts", "--outfile", outfile],
              String(dir),
              bunEnv,
            ),
          );
          const { stdout, stderr, exitCode } = await spawned([outfile], String(dir), bunEnv);
          expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
          expect(() => new Function(`"use strict"; return (${stdout});`)).not.toThrow();
        }),
      300_000,
    );
  }
}

test(
  "a call that is dropped does not continue the statement before it",
  () =>
    slot(async () => {
      using dir = tempDir("aot-function-text", {
        "package.json": "{}",
        "main.mjs": `console.log(String(function (undefined) {\nString()\nimport.meta?.hot?.accept()\nreturn undefined\n}));\n`,
      });
      const outfile = join(String(dir), isWindows ? "main.exe" : "main");
      const command = [bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", outfile];
      built(await spawned(command, String(dir), bunEnv));
      const { stdout, stderr, exitCode } = await spawned([outfile], String(dir), bunEnv);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(new Function(`return (${stdout})(5);`)()).toBe(5);
    }),
  300_000,
);
