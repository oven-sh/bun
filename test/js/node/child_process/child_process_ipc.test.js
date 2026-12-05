import { $ } from "bun";
import { bunEnv, bunExe, isWindows, nodeExe, tempDir } from "harness";
import { fork } from "node:child_process";
import { createSecretKey } from "node:crypto";
import { once } from "node:events";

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

// A throwing "message" listener on a ChildProcess is a fatal uncaught
// exception, as in node (the channel's onread runs via MakeCallback).
// Previously it was reported but the child and channel refs kept the event
// loop alive, so the parent hung.
test("a throwing 'message' listener is a fatal uncaught exception", async () => {
  using dir = tempDir("cp-message-throw", {
    "parent.js": `
      const { fork } = require("node:child_process");
      const cp = fork(require("node:path").join(__dirname, "child.js"), {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      cp.on("message", () => { throw new Error("cp-message-boom"); });
    `,
    "child.js": `
      process.send("hi");
      // Holds refs so a keep-alive (non-fatal) report would hang the parent;
      // exits when the parent's death closes the channel.
      process.on("disconnect", () => process.exit(0));
      setInterval(() => {}, 100);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "parent.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "",
    stderr: expect.stringContaining("cp-message-boom"),
    exitCode: 1,
  });
});

test.each([bunExe(), nodeExe()].filter(Boolean))('serialization: "advanced" with %s as the child', async execPath => {
  using dir = tempDir("ipc-advanced", {
    "child.js": `process.once("message", message => process.send(message, () => process.disconnect()));`,
  });
  const child = fork(`${dir}/child.js`, { serialization: "advanced", execPath, execArgv: [], env: bunEnv });
  const message = { buffer: Buffer.from("x"), map: new Map([[1, 2n]]), text: "€", floats: new Float64Array([1.5]) };
  child.send(message);
  const [[echo], [exitCode]] = await Promise.all([once(child, "message"), once(child, "exit")]);
  expect(echo).toStrictEqual(message);
  expect(Buffer.isBuffer(echo.buffer)).toBe(true);
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)('serialization: "advanced" delivers null for an empty frame', async () => {
  using dir = tempDir("ipc-advanced-empty", {
    "child.js": `require("fs").writeSync(3, Buffer.alloc(4)); process.send("end", () => process.disconnect());`,
  });
  const child = fork(`${dir}/child.js`, { serialization: "advanced", execArgv: [], env: bunEnv });
  const messages = [];
  child.on("message", message => messages.push(message));
  const [exitCode] = await once(child, "close");
  expect(messages).toEqual([null, "end"]);
  expect(exitCode).toBe(0);
});

test('serialization: "advanced" refuses what structuredClone() refuses', async () => {
  using dir = tempDir("ipc-advanced-refuses", { "child.js": `process.once("message", () => process.disconnect());` });
  const child = fork(`${dir}/child.js`, { serialization: "advanced", execArgv: [], env: bunEnv });
  const { port1 } = new MessageChannel();
  expect(() => child.send({ port1 })).toThrow("Unserializable host object: MessagePort");
  expect(() => child.send({ url: new URL("http://localhost/") })).toThrow("could not be cloned.");
  port1.close();
  child.send("end");
  expect(await once(child, "close")).toEqual([0, null]);
});

test('serialization: "advanced" delivers keys, DOMException and shared memory to another bun', async () => {
  using dir = tempDir("ipc-advanced-classes", {
    "child.js": `process.once("message", message => process.send(message, () => process.disconnect()));`,
  });
  const child = fork(`${dir}/child.js`, { serialization: "advanced", execArgv: [], env: bunEnv });
  const key = createSecretKey(Buffer.from("ab"));
  const shared = new SharedArrayBuffer(2);
  new Uint8Array(shared)[1] = 7;
  const hidden = await crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, false, ["encrypt"]);
  expect(() => child.send({ hidden })).toThrow(expect.objectContaining({ name: "DataCloneError" }));
  child.send({ key, again: key, error: new DOMException("a", "AbortError"), shared });
  const [[message], [exitCode]] = await Promise.all([once(child, "message"), once(child, "close")]);
  expect(message.key.equals(key)).toBe(true);
  expect(message.again).toBe(message.key);
  expect(message.error).toBeInstanceOf(DOMException);
  expect([message.error.name, message.error.message]).toEqual(["AbortError", "a"]);
  expect([...new Uint8Array(message.shared)]).toEqual([0, 7]);
  expect(exitCode).toBe(0);
});

test.skipIf(!nodeExe())('serialization: "advanced" refuses to send a key to node', async () => {
  using dir = tempDir("ipc-advanced-key", { "child.js": `process.once("message", () => process.disconnect());` });
  const child = fork(`${dir}/child.js`, { serialization: "advanced", execPath: nodeExe(), execArgv: [], env: bunEnv });
  expect(() => child.send({ key: createSecretKey(Buffer.from("ab")) })).toThrow("could not be cloned.");
  child.send("end");
  expect(await once(child, "close")).toEqual([0, null]);
});
