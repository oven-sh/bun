import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

const files = {
  "main.cjs": `const { fork } = require("node:child_process");
const start = path => fork(path, { silent: true }).on("exit", code => console.log("child", code));
if (process.env.FORKS_IT) start(__dirname + "/broken.cjs");
console.log("main");
`,
  "broken.cjs": "(((\n",
};

test("a forked file that does not parse stops no build and fails where it is forked", async () => {
  using dir = tempDir("forked-file-that-does-not-parse", files);
  const folder = String(dir);
  const executable = join(folder, isWindows ? "main.exe" : "main");
  const command = [bunExe(), "build", "--compile", "--aot", "--outfile", executable, "main.cjs"];
  const built = await run(command, folder, bunEnv);
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  for (const [FORKS_IT, stdout] of [
    ["", "main\n"],
    ["1", "main\nchild 1\n"],
  ]) {
    const env = { ...bunEnv, FORKS_IT };
    const plain = await run([bunExe(), "main.cjs"], folder, env);
    expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual({ stdout, exitCode: 0 });
    const compiled = await run([executable], folder, env);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout, exitCode: 0 });
  }
});
