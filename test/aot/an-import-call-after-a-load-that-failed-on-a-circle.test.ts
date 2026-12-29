import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { compileCommand } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

test("an import() goes on after a load that failed on a circle", async () => {
  using dir = tempDir("aot-import-after-failed-circle", {
    "main.cjs": `
      globalThis[process.env.NAME_OF_NOTHING]?.();
      Promise.allSettled([import("./circle.mjs"), import("./failing.cjs")]).then(all =>
        console.log(all.map(({ reason }) => reason.message).join()),
      );
      import("./outer.cjs").catch(error => console.log("outer:", error.message));
      try {
        require("./outer.cjs");
      } catch (error) {
        console.log("require:", error.message);
      }
    `,
    "outer.cjs": `require("./inner.cjs");`,
    "inner.cjs": `require("./circle.mjs");`,
    "circle.mjs": `import "./reader.cjs";\nmissing;`,
    "reader.cjs": `require("./both.mjs");`,
    "both.mjs": `import "./circle.mjs";\nimport "./failing.cjs";`,
    "failing.cjs": `exports.load = () => require("./unused.mjs");\nrequire("./circle.mjs");\nthrow new Error("failed");`,
    "unused.mjs": ``,
  });
  const folder = String(dir);
  const executable = join(folder, isWindows ? "program.exe" : "program");
  const built = await run([bunExe(), ...compileCommand, "main.cjs", "--outfile", executable], folder, bunEnv);
  expect(built.exitCode).toBe(0);
  const [plain, compiled] = await Promise.all(
    [[bunExe(), "main.cjs"], [executable]].map(command => run(command, folder, bunEnv)),
  );
  const right = ["missing is not defined,failed", "outer: missing is not defined", "require: missing is not defined"];
  expect([plain, compiled].map(({ stdout, exitCode }) => [stdout.trim().split("\n").sort(), exitCode])).toEqual([
    [right, 0],
    [right, 0],
  ]);
});
