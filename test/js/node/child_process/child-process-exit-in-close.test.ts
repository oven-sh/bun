import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";

// The pipes outlive the child, so the end of the last one is what emits 'close'.
test.skipIf(isWindows)("process.exit() from 'close' destroys the VM at a pipe's end of file", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { spawn } = require("node:child_process");
        const child = spawn("sh", ["-c", "sleep 0.2 & exit 0"]);
        child.stdout.on("data", () => {});
        child.stderr.on("data", () => {});
        child.on("close", () => {
          console.log("closed");
          process.exit(0);
        });
      `,
    ],
    env: { ...bunEnv, BUN_DESTRUCT_VM_ON_EXIT: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).not.toContain("panic");
  expect({ stdout, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: "closed\n",
    exitCode: 0,
    signalCode: null,
  });
});
