import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, tempDir } from "harness";
import { join } from "node:path";
import { names } from "./strings-fixture";

test.concurrent.each(names)("%s", async name => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "strings-fixture.ts"), name],
    env: { ...bunEnv, STEPS: isDebug ? "100" : "1000" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
});

// Inline caches would take such a string for the symbol.
test.concurrent("the names of an anonymous default export are not its private symbol", async () => {
  using dir = tempDir("threads-default-export", {
    "anonymous.mjs": `export default () => [new Error().stack];`,
    "tail-call.mjs": `export default f => f();`,
    "main.mjs": `
      import { describe } from "bun:jsc";
      import { mock } from "bun:test";
      import anonymous from "./anonymous.mjs";
      import tailCall from "./tail-call.mjs";
      Error.prepareStackTrace = (_, frames) => frames[0].getFunctionName();
      const names = [anonymous()[0], mock(anonymous).name];
      try {
        tailCall(1);
      } catch (error) {
        names.push(error.stack);
      }
      for (const name of names) console.log(typeof name, name.length > 0 && name === names[1], describe(name).includes("(symbol)"));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "string true false\n".repeat(3), stderr: "", exitCode: 0 });
});
