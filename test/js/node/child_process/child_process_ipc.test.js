import { $ } from "bun";
import { bunExe } from "harness";
import { spawn } from "node:child_process";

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

test("child.channel exposes ref() and unref() like Node", async () => {
  const child = spawn(bunExe(), ["-e", "process.exit(0)"], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const exited = new Promise(resolve => child.on("exit", resolve));
  expect(typeof child.channel).toBe("object");
  expect(typeof child.channel.ref).toBe("function");
  expect(typeof child.channel.unref).toBe("function");
  expect(child.channel.ref()).toBeUndefined();
  expect(child.channel.unref()).toBeUndefined();
  await exited;
});
