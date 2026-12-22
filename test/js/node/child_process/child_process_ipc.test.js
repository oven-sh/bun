import { $ } from "bun";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";

test("child_process ipc", async () => {
  const output = await $`${bunExe()} ${import.meta.dir}/fixtures/ipc_fixture.js`.text();
  // node (v23.4.0) has identical output
  expect(output).toMatchInlineSnapshot(`
    "Parent received: {"status":"Child process started"}
    Child process exited with code 0
    send returned false
    uncaughtException ERR_IPC_CHANNEL_CLOSED
    cb ERR_IPC_CHANNEL_CLOSED
    "
  `);
});

test("a timer runs while a child keeps the channel full", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "fixtures", "ipc-full-channel.js")],
    env: bunEnv,
    stderr: "inherit",
  });
  const [received, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(Number(received)).toBeWithin(1, 50);
  expect(exitCode).toBe(0);
});
