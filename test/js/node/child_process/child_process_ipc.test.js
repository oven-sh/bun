import { $ } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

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

describe.concurrent.each([
  ["fork()", `const isChild = !!process.send, fork = () => require("child_process").fork(__filename);`],
  ["cluster", `const isChild = require("cluster").isWorker, fork = () => require("cluster").fork().process;`],
])("%s: a message that does not parse", (kind, setup) => {
  // The second message is a blank line.
  const send = to => `${to}.send(1); ${to}.send({ toJSON() {} }); ${to}.send(2);`;
  const reason = "a message is not valid JSON (length: 0)";

  async function run(inChild, inParent) {
    using dir = tempDir("ipc-does-not-parse", {
      "main.js": `
        ${setup}
        if (isChild) {
          process.on("message", message => console.log("child got", message));
          ${inChild}
        } else {
          const child = fork();
          child.on("message", message => console.log("parent got", message));
          child.on("exit", code => console.log("child exit", code));
          ${inParent}
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.split("\n").filter(Boolean), stderr, exitCode };
  }

  test("is a warning in the child that receives it", async () => {
    const inChild = `process.on("uncaughtException", () => console.log("uncaughtException"));`;
    expect(await run(inChild, send("child"))).toEqual({
      stdout: ["child got 1", "child exit 0"],
      stderr: `warn: Closed the IPC channel: ${reason}\n`,
      exitCode: 0,
    });
  });

  // A worker exits on 'disconnect'.
  test.skipIf(kind === "cluster")("leaves the child running", async () => {
    const inChild = `process.on("disconnect", () => setTimeout(() => process.exit(5)));`;
    expect(await run(inChild, send("child"))).toEqual({
      stdout: ["child got 1", "child exit 5"],
      stderr: `warn: Closed the IPC channel: ${reason}\n`,
      exitCode: 0,
    });
  });

  test("is nothing to a child that has called disconnect()", async () => {
    const { stdout, stderr, exitCode } = await run(
      `process.once("message", () => process.disconnect());`,
      send("child"),
    );
    expect(stdout).toEqual(["child got 1", "child exit 0"]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("is a warning in the parent that receives it", async () => {
    const { stdout, stderr, exitCode } = await run(send("process"), "");
    expect(stdout).toEqual(["parent got 1", "child exit 0"]);
    expect(stderr.replace(/\d+/, "1")).toBe(`warn: Closed the IPC channel of process 1: ${reason}\n`);
    expect(exitCode).toBe(0);
  });
});
