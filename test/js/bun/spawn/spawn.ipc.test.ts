import { spawn } from "bun";
import { dlopen } from "bun:ffi";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, gcTick, isDebug, isLinux, isMacOS, isWindows, libcPathForDlopen, tempDir } from "harness";
import { spawn as nodeSpawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import path from "path";

// The receiver rejects a JSON line that's longer than the UTF-8 encoding of a max-length string can be.
// BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT lowers the max string length.
const maxStringLength = 64 * 1024;
const lowLimitEnv = { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(maxStringLength) };

// Sender code that writes 1 MiB of "a" without a newline, which is over the lowered limit.
// It exits with 1 if the receiver accepted all of it.
const flood = `
  const chunk = Buffer.alloc(65536, "a");
  for (let i = 0; i < 16; i++) write(chunk);
  process.exit(1);
`;

/**
 * Runs `senderSource` as the child of a process that receives IPC messages under the lowered
 * limit. The sender can call `write(bytes)` to put raw bytes on the channel and `send(message)`
 * to send one JSON message. It exits with 42 once the receiver closes the channel.
 */
async function runReceiver(serialization: "json" | "advanced", senderSource: string, disconnectAfter = 0) {
  using dir = tempDir("ipc-receive-limit", {
    "receiver.js": `
      let received = 0;
      const sender = Bun.spawn({
        cmd: [process.execPath, "sender.js"],
        env: { ...process.env, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: undefined },
        stdio: ["ignore", "inherit", "inherit"],
        serialization: ${JSON.stringify(serialization)},
        ipc(message, subprocess) {
          console.log("MESSAGE", typeof message === "string" ? "string of " + message.length : JSON.stringify(message));
          // The sender waits for the channel to close, so disconnect once every expected
          // message has arrived.
          if (++received === ${disconnectAfter}) subprocess.disconnect();
        },
      });
      console.log("SENDER_EXIT", await sender.exited);
    `,
    "sender.js": `
      const { writeSync } = require("fs");
      const retry = new Int32Array(new SharedArrayBuffer(4));
      // When the receiver closes the channel, an in-flight write fails with EPIPE, ECONNRESET
      // or ENOTCONN (macOS checks the connection first).
      const closed = new Set(["EPIPE", "ECONNRESET", "ENOTCONN"]);
      function write(bytes) {
        for (let offset = 0; offset < bytes.length; ) {
          try {
            offset += writeSync(3, bytes, offset);
          } catch (e) {
            if (closed.has(e.code)) process.exit(42);
            if (e.code !== "EAGAIN") throw e;
            Atomics.wait(retry, 0, 0, 1);
          }
        }
      }
      function send(message) {
        process.send(message);
      }
      process.on("disconnect", () => process.exit(42));
      ${senderSource}
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "receiver.js"],
    env: lowLimitEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.split("\n").filter(Boolean), stderr, exitCode };
}

describe.each(["advanced", "json"])("ipc mode %s", mode => {
  it("the subprocess should be defined and the child should send", done => {
    gcTick();
    const returned_subprocess = spawn([bunExe(), path.join(__dirname, "bun-ipc-child.js")], {
      ipc: (message, subProcess) => {
        expect(subProcess).toBe(returned_subprocess);
        expect(message).toBe("hello");
        subProcess.kill();
        done();
        gcTick();
      },
      stdio: ["inherit", "inherit", "inherit"],
      serialization: mode,
    });
  });

  it("the subprocess should receive the parent message and respond back", done => {
    gcTick();

    const parentMessage = "I am your father";
    const childProc = spawn([bunExe(), path.join(__dirname, "bun-ipc-child-respond.js")], {
      ipc: (message, subProcess) => {
        expect(message).toBe(`pong:${parentMessage}`);
        subProcess.kill();
        done();
        gcTick();
      },
      stdio: ["inherit", "inherit", "inherit"],
      serialization: mode,
    });

    childProc.send(parentMessage);
    gcTick();
  });

  it("ipc works when preceded by a non-pipe extra stdio slot", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    await using child = spawn([bunExe(), path.join(__dirname, "bun-ipc-child.js")], {
      env: bunEnv,
      stdio: ["inherit", "inherit", "inherit", "ignore"],
      serialization: mode,
      ipc: message => resolve(message),
      onDisconnect: () => reject(new Error("disconnected before message")),
    });
    expect(await promise).toBe("hello");
  });

  it("delivers the outer message when a getter run during send enqueues more sends", async () => {
    const childSource = [
      `const fill = Buffer.alloc(8192, "x").toString();`,
      `const obj = {`,
      `  get inner() {`,
      `    for (let i = 0; i < 32; i++) process.send({ nested: i, fill });`,
      `    return "outer";`,
      `  },`,
      `};`,
      `process.send(obj);`,
      `process.on("message", () => {});`,
    ].join("\n");
    const { promise, resolve, reject } = Promise.withResolvers<any[]>();
    const messages: any[] = [];
    await using child = spawn([bunExe(), "-e", childSource], {
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit"],
      serialization: mode,
      ipc(message) {
        messages.push(message);
        if (messages.length === 33) resolve(messages);
      },
      onExit(_subprocess, exitCode, signalCode) {
        reject(new Error(`child exited (${exitCode}, ${signalCode}) after ${messages.length} messages`));
      },
    });
    const received = await promise;
    expect(received.filter(message => "inner" in message)).toEqual([{ inner: "outer" }]);
    expect(
      received
        .filter(message => "nested" in message)
        .map(message => message.nested)
        .sort((a, b) => a - b),
    ).toEqual(Array.from({ length: 32 }, (_, i) => i));
  });

  it("a message the serializer rejects throws from send() and leaves the channel usable", async () => {
    // JSON.stringify rejects cycles; structured clone rejects functions. Both
    // surface from the native serializer as a pending exception that send()
    // must rethrow without having written anything to the channel.
    const rejected =
      mode === "json" ? `const rejected = {}; rejected.self = rejected;` : `const rejected = { callback() {} };`;
    const childSource = [
      rejected,
      `let thrown = null;`,
      `try {`,
      `  process.send(rejected);`,
      `} catch (error) {`,
      `  thrown = { name: error.name, message: error.message };`,
      `}`,
      `process.send({ thrown });`,
      `process.on("message", () => {});`,
    ].join("\n");
    const { promise, resolve, reject } = Promise.withResolvers<any>();
    await using child = spawn([bunExe(), "-e", childSource], {
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit"],
      serialization: mode,
      ipc: message => resolve(message),
      onExit(_subprocess, exitCode, signalCode) {
        reject(new Error(`child exited (${exitCode}, ${signalCode}) before a message arrived`));
      },
    });
    expect(await promise).toEqual({
      thrown:
        mode === "json"
          ? { name: "TypeError", message: "JSON.stringify cannot serialize cyclic structures." }
          : { name: "DataCloneError", message: "The object can not be cloned." },
    });
  });
});

describe("ipc mode json", () => {
  it.skipIf(isWindows)("closes the channel on a line that holds only the internal tag byte", async () => {
    // An internal JSON message is "\\x02" + json + "\\n". A line of just the tag
    // byte strips to an empty payload. The receiver must treat it like an empty
    // line (invalid, close the channel) instead of building an external string
    // over a zero-length slice.
    //
    // The receiver runs in its own subprocess so a crash shows up as a failing
    // assertion here rather than taking out the test runner.
    const parent = `
      const child = Bun.spawn({
        cmd: [
          process.execPath, "-e",
          'process.on("disconnect", () => process.exit(42)); require("fs").writeSync(3, "\\\\x02\\\\n");',
        ],
        stdio: ["ignore", "inherit", "inherit"],
        serialization: "json",
        ipc(msg) { console.error("UNEXPECTED_IPC_MESSAGE", msg); },
      });
      console.log("CHILD_EXIT", await child.exited);
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", parent],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout.trim()).toBe("CHILD_EXIT 42");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it.concurrent.skipIf(isWindows)("closes the channel when an unterminated line exceeds the length limit", async () => {
    // The complete lines are delivered. The bytes after them are never terminated by a newline.
    expect(await runReceiver("json", `write(Buffer.from('{"n":1}\\n{"n":2}\\n'));` + flood)).toEqual({
      stdout: ['MESSAGE {"n":1}', 'MESSAGE {"n":2}', "SENDER_EXIT 42"],
      stderr: "IPC message is too long.\n",
      exitCode: 0,
    });
  });

  it.concurrent("delivers a message as long as the max string length", async () => {
    const sender = `send("\u4e2d".repeat(${maxStringLength - 2})); send({ after: true });`;
    expect(await runReceiver("json", sender, 2)).toEqual({
      stdout: [`MESSAGE string of ${maxStringLength - 2}`, 'MESSAGE {"after":true}', "SENDER_EXIT 42"],
      stderr: "",
      exitCode: 0,
    });
  });
});

describe("ipc mode advanced", () => {
  it("unwraps the Buffer envelope before cmd dispatch", async () => {
    // A cmd-bearing message whose payload holds a Buffer travels as the
    // [message, buffers] envelope. The receiver's cmd fast-path reads
    // message.cmd straight off the decoded value, so the envelope must be
    // restored first — otherwise the fast-get sees an array (no cmd), the
    // NODE_HANDLE interception is skipped, and user listeners receive the
    // raw envelope instead of the message.
    const childSource = [
      // A non-NODE cmd goes through the same fast-get, then to the user.
      `process.send({ cmd: "USER_CMD", payload: Buffer.from("through-dispatch") });`,
      // A NODE_HANDLE cmd (no fd attached) must be intercepted, NACKed and
      // withheld from user listeners — proving cmd was readable post-restore.
      `process.send({ cmd: "NODE_HANDLE", type: "net.Socket", msg: { buf: Buffer.from("hidden") } });`,
      `process.send({ done: true });`,
      `process.on("message", () => {});`,
    ].join("\n");
    const { promise, resolve, reject } = Promise.withResolvers<any[]>();
    const messages: any[] = [];
    await using child = spawn([bunExe(), "-e", childSource], {
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit"],
      serialization: "advanced",
      ipc(message) {
        messages.push(message);
        if (message?.done) resolve(messages);
      },
      onExit(_subprocess, exitCode, signalCode) {
        reject(new Error(`child exited (${exitCode}, ${signalCode}) after ${messages.length} messages`));
      },
    });
    const received = await promise;
    const userCmd = received.filter(message => message?.cmd === "USER_CMD");
    expect(userCmd).toHaveLength(1);
    expect(Buffer.isBuffer(userCmd[0].payload)).toBe(true);
    expect(userCmd[0].payload.toString()).toBe("through-dispatch");
    // The NODE_HANDLE message is protocol traffic, not a user message.
    expect(received.filter(message => message?.cmd === "NODE_HANDLE")).toHaveLength(0);
    // And no raw [message, buffers] envelope may leak through.
    expect(received.filter(message => Array.isArray(message))).toHaveLength(0);
  });

  it("a message_len that overflows header_length + message_len does not crash the receiver", async () => {
    // The advanced IPC framing is [u8 type][u32-le length][payload]. Decoding previously
    // checked `data.len < header_length + message_len`, which is u32 arithmetic: a child
    // sending length 0xFFFFFFFB makes the sum wrap to 0, the guard passes, and the receiver
    // slices `data[5..0]` (length ~SIZE_MAX) straight into the deserializer.
    //
    // Run the receiver in its own subprocess so a crash is observed as a failing
    // assertion here rather than taking out the test runner.
    // prettier-ignore
    const parent = `
      const child = Bun.spawn({
        cmd: [
          process.execPath, "-e",
          // type = SerializedMessage (0x02), length = 0xFFFFFFFB (little-endian).
          // header_length (5) + 0xFFFFFFFB wraps to 0 in u32.
          'require("fs").writeSync(3, Buffer.from([0x02, 0xfb, 0xff, 0xff, 0xff]))',
        ],
        stdio: ["ignore", "inherit", "inherit"],
        serialization: "advanced",
        ipc(msg) { console.error("UNEXPECTED_IPC_MESSAGE", msg); },
      });
      await child.exited;
      console.log("PARENT_OK");
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", parent],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout.trim()).toBe("PARENT_OK");
    expect(stderr).not.toContain("UNEXPECTED_IPC_MESSAGE");
    expect(exitCode).toBe(0);
  });

  // As Bun 1.4.4 writes them: type, length, and what serialize() gives.
  const frames = [
    "02 0f000000 0e00000002010000806107ffffffff",
    "04 41000000 0e0000000102000000000000001602000000000000000002000000000000001502000000000000000102010000000101000000000000001302ffffffffffffffff",
    "02 0a000000 0e0000001001000080e9",
  ]
    .join("")
    .replaceAll(" ", "");

  it.concurrent.skipIf(isWindows)("writes the frames that other versions read", async () => {
    const script = `[{ a: 1 }, Buffer.from([1, 2]), "é"].forEach(it => process.send(it)); process.disconnect();`;
    const child = nodeSpawn(bunExe(), ["-e", script], {
      stdio: ["ignore", "inherit", "inherit", "pipe"],
      env: { ...bunEnv, NODE_CHANNEL_FD: "3", NODE_CHANNEL_SERIALIZATION_MODE: "advanced" },
    });
    const [written] = await Promise.all([buffer(child.stdio[3] as Readable), once(child, "exit")]);
    expect(written.toString("hex")).toBe("0102000000" + frames);
  });

  it.concurrent.skipIf(isWindows)("reads the frames that other versions write", async () => {
    const { stdout } = await runReceiver("advanced", `write(Buffer.from("${frames}", "hex"));`, 3);
    expect(stdout.filter(line => line.startsWith("MESSAGE"))).toEqual([
      'MESSAGE {"a":1}',
      'MESSAGE {"type":"Buffer","data":[1,2]}',
      "MESSAGE string of 1",
    ]);
  });

  it.concurrent.skipIf(isWindows)("rejects what send() does not write", async () => {
    const { stdout, stderr } = await runReceiver(
      "advanced",
      `
      const body = require("bun:jsc").serialize(new Blob(["a"]), { binaryType: "nodebuffer" });
      const head = Buffer.alloc(5, 2);
      head.writeUInt32LE(body.length, 1);
      write(Buffer.concat([head, body]));
      `,
      1,
    );
    expect(stdout.filter(line => line.startsWith("MESSAGE"))).toEqual([]);
    expect(stderr).toContain("Unable to deserialize data.");
  });

  it.skipIf(isWindows)("rejects a Buffer envelope whose buffer list holds a non-Uint8Array view", async () => {
    // Frame type 4 carries a [message, buffers] envelope and the receiver puts
    // Buffer.prototype on every entry of `buffers`. Only Uint8Arrays may be
    // there: a Float64Array with that prototype reads as a Buffer whose
    // methods index the wrong element size. The peer controls the envelope,
    // so the receiver must check each entry and reject the frame.
    const parent = `
      const { types } = require("node:util");
      const child = Bun.spawn({
        cmd: [
          process.execPath, "-e",
          \`
          const { serialize } = require("bun:jsc");
          const f = new Float64Array([1.5]);
          const body = serialize([{ b: f }, [f]], { binaryType: "nodebuffer" });
          const head = Buffer.alloc(5);
          head[0] = 4;
          head.writeUInt32LE(body.length, 1);
          process.on("disconnect", () => process.exit(42));
          require("fs").writeSync(3, Buffer.concat([head, body]));
          \`,
        ],
        stdio: ["ignore", "inherit", "inherit"],
        serialization: "advanced",
        ipc(msg, subprocess) {
          // Delivered means the frame was accepted. Report and stop the child,
          // which otherwise waits for a disconnect that never comes.
          console.log("MESSAGE", Buffer.isBuffer(msg.b), types.isUint8Array(msg.b));
          subprocess.kill();
        },
      });
      process.on("uncaughtException", err => console.log("UNCAUGHT", err.message));
      console.log("CHILD_EXIT", await child.exited);
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", parent],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout.split("\n").filter(Boolean)).toEqual([
      "UNCAUGHT failed to parse serialized buffer envelope",
      "CHILD_EXIT 42",
    ]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  it.skipIf(isWindows)(
    "closes the channel when a frame declares a length that cannot be framed with its header",
    async () => {
      const parent = `
      const child = Bun.spawn({
        cmd: [
          process.execPath, "-e",
          'process.on("disconnect", () => process.exit(42)); require("fs").writeSync(3, Buffer.from([0x02, 0xff, 0xff, 0xff, 0xff]));',
        ],
        stdio: ["ignore", "inherit", "inherit"],
        serialization: "advanced",
        ipc(msg) { console.error("UNEXPECTED_IPC_MESSAGE", msg); },
      });
      console.log("CHILD_EXIT", await child.exited);
    `;

      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", parent],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stdout.trim()).toBe("CHILD_EXIT 42");
      expect(stderr).not.toContain("UNEXPECTED_IPC_MESSAGE");
      expect(exitCode).toBe(0);
    },
  );

  it.concurrent(
    "closes the channel as soon as a frame header declares a length that's too long to deserialize",
    async () => {
      const header = `write(Buffer.from([0x02, 0x01, 0x00, 0x01, 0x00]));`;
      expect(await runReceiver("advanced", header + flood)).toEqual({
        stdout: ["SENDER_EXIT 42"],
        stderr: "",
        exitCode: 0,
      });
    },
  );
});

const until = `
  function until(condition) {
    const deadline = Date.now() + 30_000;
    while (!condition()) {
      if (Date.now() > deadline) {
        console.error("30 seconds have passed without " + condition);
        process.exit(1);
      }
      Bun.sleepSync(1);
    }
  }
`;

// The thread looks at its processes in the order they came, and this call waits for it to get to the last one.
const untilWaiterThreadHasLooked = `Bun.spawnSync({ cmd: ["true"], timeout: 30_000 });`;

// The waiter thread can notice the exit before the loop has polled the channel.
describe.skipIf(isWindows).each(["advanced", "json"] as const)("a child's last messages (%s)", serialization => {
  async function run(parent: string, env: Record<string, string> = {}) {
    using dir = tempDir("ipc-last-messages", {
      "parent.js": `
        const { existsSync, readFileSync } = require("fs");
        const { getPriority } = require("os");
        ${until}
        const messages = [];
        const { promise: disconnected, resolve: onDisconnect } = Promise.withResolvers();
        const child = {
          cmd: [process.execPath, "child.js"],
          env: { ...process.env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: undefined, BUN_GARBAGE_COLLECTOR_LEVEL: undefined },
          stdin: "ignore",
          stdout: "ignore",
          stderr: "inherit",
          serialization: ${JSON.stringify(serialization)},
          ipc(message, subprocess) {
            messages.push([message, subprocess === proc]);
          },
          onDisconnect,
        };
        ${parent}
        await disconnected;
        console.log(JSON.stringify({ messages, exitCode: await proc.exited, connected: proc.connected }));
      `,
      "child.js": `
        process.send("first");
        process.send({ second: 2 });
        process.send("last");
        require("fs").writeFileSync("sent", String(process.pid));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: { ...bunEnv, ...env },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr.split("\n").filter(line => line && !line.startsWith("WARNING: ASAN interferes"))).toEqual([]);
    expect(JSON.parse(stdout)).toEqual({
      messages: [
        ["first", true],
        [{ second: 2 }, true],
        ["last", true],
      ],
      exitCode: 0,
      connected: false,
    });
    expect(exitCode).toBe(0);
  }

  it.skipIf(!isLinux)("arrive if the waiter thread notices the exit before the loop turns", async () => {
    await run(
      `
        const proc = Bun.spawn(child);
        // With one thread left.
        until(() => /^\\d+ \\(.*\\) Z (?:-?\\d+ ){16}1 /s.test(readFileSync(\`/proc/\${proc.pid}/stat\`, "latin1")));
        ${untilWaiterThreadHasLooked}
      `,
      { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1", BUN_GARBAGE_COLLECTOR_LEVEL: "1" },
    );
  });

  it("arrive if it exits before it is watched", async () => {
    // pull() runs inside of Bun.spawn(), after the process has started. macOS finds no zombie for getpriority() either.
    await run(`
      const isZombie = pid => {
        if (existsSync("/proc/self/stat")) return readFileSync(\`/proc/\${pid}/stat\`, "latin1").includes(") Z ");
        try {
          getPriority(pid);
          return false;
        } catch {
          return true;
        }
      };
      child.stdin = new ReadableStream({
        type: "direct",
        pull(controller) {
          let pid;
          until(() => existsSync("sent") && (pid = Number(readFileSync("sent", "latin1"))));
          until(() => isZombie(pid));
          controller.close();
        },
      });
      const proc = Bun.spawn(child);
    `);
  });
});

// EVFILT_PROC refuses a process that is gone, and the waiter thread is no poll. A pidfd shows what to expect.
const watchers = isLinux ? ["loop", "waiter thread"] : ["loop"];
const describeWatchers = describe.skipIf(!isMacOS && !isLinux).concurrent.each(watchers);
describeWatchers("a child that exits before the %s watches it", watcher => {
  const isOnWaiterThread = watcher === "waiter thread";
  async function run(parent: string, flags: string[] = [], env: Record<string, string> = {}) {
    using dir = tempDir("gone-before-watched", {
      "parent.js": `
        const { existsSync, readFileSync, writeFileSync, writeSync } = require("fs");
        ${until}
        const log = line => writeSync(1, line + "\\n");
        const pidOfChild = () => readFileSync("pid", "latin1").trim();
        const untilReleased = "until [ -e release ] || ! kill -0 $PPID; do sleep 0.01; done";
        function stateOf(pid) {
          if (process.platform !== "linux") return Bun.spawnSync(["ps", "-o", "stat=", "-p", pid]).stdout.toString()[0] ?? "reaped";
          try {
            return /\\) (\\w) /.exec(readFileSync("/proc/" + pid + "/stat", "latin1"))[1];
          } catch {
            return "reaped";
          }
        }
        function spawnZombie(script, options) {
          const proc = Bun.spawn({
            cmd: ["sh", "-c", script + "\\necho $$ > pid.tmp; mv pid.tmp pid; exit 3"],
            // pull() runs inside of Bun.spawn(), after the process has started.
            stdin: new ReadableStream({
              type: "direct",
              pull(controller) {
                until(() => existsSync("pid"));
                until(() => stateOf(pidOfChild()) === "Z");
                controller.close();
              },
            }),
            stdout: "ignore",
            stderr: "inherit",
            serialization: "json",
            // That thread reaps a child that has only stdin, stdout and stderr.
            ${isOnWaiterThread ? "ipc() {}," : ""}
            ...options,
          });
          ${isOnWaiterThread ? untilWaiterThreadHasLooked : ""}
          log("returned " + proc.exitCode);
          return proc;
        }
        ${parent}
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "parent.js"],
      env: { ...bunEnv, ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: isOnWaiterThread ? "1" : undefined },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split("\n"), stderr, exitCode };
  }
  const printed = (...stdout: string[]) => ({ stdout: ["returned null", ...stdout], stderr: "", exitCode: 0 });

  // Not where onDisconnect comes: a busy macOS can report the end of the socket milliseconds after wait4() has returned.
  it("has every ipc call, then exited and onExit", async () => {
    const result = await run(`
      const proc = spawnZombie("echo 1 >&3; echo 2 >&3", {
        ipc(message) {
          log("ipc " + message + " " + proc.exitCode);
          proc.send("an answer that nobody reads");
        },
        onExit: (_, code) => log("onExit " + code),
      });
      proc.exited.then(code => log("exited " + code));
    `);
    expect(result).toEqual(printed("ipc 1 null", "ipc 2 null", "exited 3", "onExit 3"));
  });

  it("is connected and running for what awaits its last message", async () => {
    const result = await run(`
      const message = Promise.withResolvers();
      const proc = spawnZombie("echo 1 >&3", { ipc: message.resolve, onExit: (_, code) => log("onExit " + code) });
      message.promise.then(message => log(message + " " + proc.connected + " " + proc.exitCode));
    `);
    expect(result).toEqual(printed("1 true null", "onExit 3"));
  });

  it("holds on to its pid for the handler of its last message", async () => {
    const result = await run(`
      spawnZombie("echo 1 >&3", {
        ipc: () => log("ipc " + stateOf(pidOfChild())),
        onExit: proc => log("onExit " + stateOf(pidOfChild()) + " " + (proc.resourceUsage().maxRSS > 0)),
      });
    `);
    expect(result).toEqual(printed("ipc Z", "onExit reaped true"));
  });

  it("is reported ahead of one without a channel that exits after it", async () => {
    const result = await run(`
      spawnZombie("", { ipc() {}, onExit: () => log("first") });
      require("fs").unlinkSync("pid");
      spawnZombie("", { ipc: undefined, onExit: () => log("second") });
    `);
    expect(result).toEqual(printed("returned null", "first", "second"));
  });

  it("keeps the process alive until it is reported", async () => {
    expect(await run(`spawnZombie("", { onExit: (_, code) => log("onExit " + code) });`)).toEqual(printed("onExit 3"));
  });

  it("does not keep the process alive after unref()", async () => {
    expect(await run(`spawnZombie("", { onExit: () => log("onExit") }).unref();`)).toEqual(printed());
  });

  it("is reported after unref() by the last turn of the loop", async () => {
    const result = await run(`
      spawnZombie("", { onExit: () => log("onExit") }).unref();
      setImmediate(() => log("immediate"));
    `);
    expect(result).toEqual(printed("immediate", "onExit"));
  });

  it.each(["ref", "unref"])("is reported ahead of a timer that is due after %s()", async method => {
    const result = await run(`
      const proc = spawnZombie("", { onExit: () => log("onExit") });
      proc.${method}();
      setTimeout(() => log("timer " + proc.exitCode), 1);
      Bun.sleepSync(5);
    `);
    expect(result).toEqual(printed("onExit", "timer 3"));
  });

  it("is reported ahead of a timer that is due after the immediate that spawned it", async () => {
    const result = await run(`
      setImmediate(() => {
        const proc = spawnZombie("", { onExit: () => log("onExit") });
        setTimeout(() => log("timer " + proc.exitCode), 1);
        Bun.sleepSync(5);
      });
    `);
    expect(result).toEqual(printed("onExit", "timer 3"));
  });

  it("has the status it ended with after a kill()", async () => {
    const result = await run(`
      const proc = spawnZombie("echo out", { stdout: "pipe" });
      proc.kill("SIGKILL");
      proc.exited.then(async code => log(code + " " + proc.signalCode + " " + (await proc.stdout.text())));
    `);
    expect(result).toEqual(printed("3 null out"));
  });

  it("is let go of if its last message ends the process", async () => {
    const result = await run(
      `spawnZombie("echo 1 >&3", { ipc: () => (log("ipc"), process.exit(0)), onExit: () => log("onExit") });`,
      [],
      { BUN_DESTRUCT_VM_ON_EXIT: "1" },
    );
    expect(result).toEqual(printed("ipc"));
  });

  it("is reported under --hot after an uncaught error", async () => {
    const result = await run(
      `
        setTimeout(() => {
          spawnZombie("").exited.then(code => {
            log("exited " + code);
            process.exit(0);
          });
          throw new Error("uncaught");
        });
      `,
      ["--hot"],
    );
    expect(result).toEqual({ ...printed("exited 3"), stderr: expect.stringContaining("error: uncaught") });
  });

  // With a pidfd this child is watched, and stays a zombie like any other that outlives its Worker.
  it.skipIf(!isMacOS && !isOnWaiterThread)("is reaped by a Worker that ends before its loop turns", async () => {
    const result = await run(`
      if (Bun.isMainThread) {
        new Worker(__filename).addEventListener("close", () => log(stateOf(pidOfChild())));
      } else {
        spawnZombie("");
        process.exit(0);
      }
    `);
    expect(result).toEqual(printed("reaped"));
  });

  it("does not have a rejection reported that a due timer catches", async () => {
    const result = await run(`
      setImmediate(() => {
        spawnZombie("", { onExit: () => log("onExit") });
        const rejected = Promise.reject(new Error("rejected"));
        setTimeout(() => rejected.catch(() => log("caught")), 1);
        Bun.sleepSync(5);
      });
    `);
    expect(result).toEqual(printed("onExit", "caught"));
  });

  // After an event of the poll that leaves nothing to wait for, the listener is only called after 'beforeExit'.
  it.skipIf(!isOnWaiterThread)("has the rejection of its onExit reported before the loop ends", async () => {
    const result = await run(`
      process.on("unhandledRejection", async error => {
        await null;
        log(error.message);
      });
      process.on("beforeExit", () => log("beforeExit"));
      const proc = spawnZombie("", { onExit: () => Promise.reject(new Error("rejected")) });
      // The end of the channel would be more for the loop to do.
      proc.disconnect();
    `);
    expect(result).toEqual(printed("rejected", "beforeExit"));
  });

  // With a pidfd it stays a zombie.
  it.skipIf(!isOnWaiterThread)("is reaped like one that outlives its Worker", async () => {
    const result = await run(`
      if (Bun.isMainThread) {
        const worker = new Worker(__filename);
        worker.addEventListener("message", ({ data: pid }) => {
          worker.addEventListener("close", () => {
            log("before " + (stateOf(pid) === "reaped"));
            writeFileSync("release", "");
            until(() => stateOf(pid) === "reaped");
            log("reaped");
          });
          worker.terminate();
        });
      } else {
        postMessage(Bun.spawn({ cmd: ["sh", "-c", untilReleased], stdio: ["ignore", "ignore", "ignore"], ipc() {} }).pid);
      }
    `);
    expect(result).toEqual({ stdout: ["before false", "reaped"], stderr: "", exitCode: 0 });
  });

  describe("unlike one that exits while the handler of its message runs, which", () => {
    const exitsMeanwhile = (then: string) => `
      Bun.spawn({
        cmd: ["sh", "-c", "echo 1 >&3; " + untilReleased + "; echo 2 >&3"],
        serialization: "json",
        ipc(message, proc) {
          log("ipc " + message);
          writeFileSync("release", "");
          until(() => /Z|reaped/.test(stateOf(String(proc.pid))));
          ${isOnWaiterThread ? untilWaiterThreadHasLooked : ""}
          ${then}
        },
        onExit: () => log("onExit"),
      });
    `;

    it("is not reported ahead of what the handler has scheduled", async () => {
      const result = await run(exitsMeanwhile(`if (message === 1) setImmediate(log, "immediate");`));
      expect(result).toEqual({ stdout: ["ipc 1", "immediate", "ipc 2", "onExit"], stderr: "", exitCode: 0 });
    });

    it("is not reported after the handler has thrown", async () => {
      const result = await run(exitsMeanwhile(`throw new Error("uncaught");`));
      expect(result).toEqual({ stdout: ["ipc 1"], stderr: expect.stringContaining("error: uncaught"), exitCode: 1 });
    });
  });

  it.skipIf(!isOnWaiterThread)("is still reaped by that thread if it has nothing more to read from", async () => {
    const result = await run(`
      const proc = Bun.spawn({ cmd: ["true"], stdio: ["ignore", "pipe", "pipe", "ignore", 2] });
      until(() => stateOf(proc.pid) === "reaped");
      proc.exited.then(log);
    `);
    expect(result).toEqual({ stdout: ["0"], stderr: "", exitCode: 0 });
  });

  it.each([
    [1, ["ignore", "pipe", "inherit"]],
    [3, ["ignore", "ignore", "inherit", "pipe"]],
  ])("has the data of stdio[%d], then 'exit', like one that exits later", async (fd, stdio) => {
    const result = await run(`
      const script = untilReleased + "; echo data >&${fd}";
      const child = require("child_process").spawn("sh", ["-c", script], { stdio: ${JSON.stringify(stdio)} });
      child.stdio[${fd}].on("data", () => log("data"));
      child.on("exit", () => log("exit"));
      setTimeout(() => {
        writeFileSync("release", "");
        until(() => /Z|reaped/.test(stateOf(String(child.pid))));
        ${isOnWaiterThread ? untilWaiterThreadHasLooked : ""}
      });
    `);
    expect(result).toEqual({ stdout: ["data", "exit"], stderr: "", exitCode: 0 });
  });

  // EVFILT_PROC refuses it from the start of its exit, and wait4() has it at the end. The library holds it in between.
  const cc = Bun.which("cc") || Bun.which("clang");
  describe.skipIf(!isMacOS || !cc)("and is not done exiting", () => {
    let library: ReturnType<typeof tempDir>;
    beforeAll(async () => {
      library = tempDir("hold-exit", {
        "hold.c": `
          #include <fcntl.h>
          #include <signal.h>
          #include <stdio.h>
          #include <stdlib.h>
          #include <sys/wait.h>
          #include <unistd.h>
          static int is_held(pid_t pid) {
            int held = 0;
            FILE *file = fopen("pid", "r");
            if (file) { fscanf(file, "%d", &held); fclose(file); }
            return pid == held && access("release", F_OK);
          }
          static void touch(const char *name) { close(open(name, O_WRONLY | O_CREAT, 0600)); }
          static pid_t held_wait4(pid_t pid, int *status, int options, struct rusage *usage) {
            if (is_held(pid)) {
              if (options & WNOHANG) return 0;
              touch("waiting");
              while (is_held(pid)) usleep(1000);
            }
            return wait4(pid, status, options, usage);
          }
          static int noted_kill(pid_t pid, int signal) {
            if (is_held(pid)) touch("signalled");
            return kill(pid, signal);
          }
          __attribute__((constructor)) static void not_in_children(void) { unsetenv("DYLD_INSERT_LIBRARIES"); }
          __attribute__((used, section("__DATA,__interpose"))) static const struct {
            const void *replacement, *original;
          } interpose[] = {
            {(const void *)held_wait4, (const void *)wait4},
            {(const void *)noted_kill, (const void *)kill},
          };
        `,
      });
      await Bun.$`${cc} -dynamiclib -o hold.dylib hold.c`.cwd(String(library)).env(bunEnv).quiet();
    });
    afterAll(() => library?.[Symbol.dispose]());

    const runHeld = (parent: string) =>
      run(
        `
          function onceWaitedFor(then) {
            const poll = setInterval(() => existsSync("waiting") && (clearInterval(poll), then()), 1);
          }
          ${parent}
        `,
        [],
        { DYLD_INSERT_LIBRARIES: path.join(String(library), "hold.dylib") },
      );

    it("is reported once it is", async () => {
      const result = await runHeld(`
        const proc = spawnZombie("echo 1 >&3", {
          ipc(message) {
            log("ipc " + message);
            onceWaitedFor(() => (log("held " + proc.exitCode), writeFileSync("release", "")));
          },
          onExit: (_, code) => log("onExit " + code),
        });
      `);
      expect(result).toEqual(printed("ipc 1", "held null", "onExit 3"));
    });

    it("gets no signal before the loop has looked at it", async () => {
      const result = await runHeld(`
        const proc = spawnZombie("", { onExit: (_, code) => log("onExit " + code) });
        proc.kill();
        log("signalled " + existsSync("signalled"));
        writeFileSync("release", "");
      `);
      expect(result).toEqual(printed("signalled false", "onExit 3"));
    });

    it("does not keep the process alive after unref()", async () => {
      const result = await runHeld(`
        spawnZombie("").unref();
        onceWaitedFor(() => {
          log("held");
          setTimeout(() => (log("kept alive"), process.exit(1)), 2000).unref();
        });
      `);
      expect(result).toEqual(printed("held"));
    });

    it("is reaped after its Worker has ended", async () => {
      const result = await runHeld(`
        if (Bun.isMainThread) {
          new Worker(__filename).addEventListener("close", () => {
            log("before " + stateOf(pidOfChild()));
            writeFileSync("release", "");
            until(() => stateOf(pidOfChild()) === "reaped");
            log("reaped");
          });
        } else {
          spawnZombie("");
          process.exit(0);
        }
      `);
      expect(result).toEqual(printed("before Z", "reaped"));
    });
  });
});

// The error path of get_ipc_instance.
it("child with unusable NODE_CHANNEL_FD tears down IPC without crashing", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        process.on('error', e => console.log('err', e.code));
        process.send('x');
        setImmediate(() => setImmediate(() => console.log('ok')));
      `,
    ],
    env: {
      ...bunEnv,
      NODE_CHANNEL_FD: "921",
      NODE_CHANNEL_SERIALIZATION_MODE: "json",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("Unable to start IPC");
  expect(stdout).toBe("err ERR_IPC_CHANNEL_CLOSED\nok\n");
  expect(exitCode).toBe(0);
});

describe("every ipc call, then onDisconnect, then exited and onExit", () => {
  async function callsOf(env: { LEAVE: string; MESSAGES: number; BUSY: boolean; CHILDREN: number }, flags = {}) {
    using dir = tempDir("spawn-callback-order", {
      "parent.js": `
        const { readFileSync } = require("node:fs");
        const { LEAVE, MESSAGES, BUSY, CHILDREN } = JSON.parse(process.env.ORDER);
        for (let i = 0; i < CHILDREN; i++) {
          const calls = [];
          let left = 3;
          const done = () => --left || console.log(calls.join(", "));
          const child = Bun.spawn({
            cmd: [process.execPath, "child.js"],
            stdio: ["ignore", "inherit", "inherit"],
            ipc(message) {
              if (message !== "ready") return calls.push("ipc");
              child.send({ leave: LEAVE, messages: MESSAGES });
              // A zombie with one thread left: the channel has ended and the exit has been reported.
              while (BUSY && !/^\\d+ \\(.*\\) Z (?:-?\\d+ ){16}1 /s.test(readFileSync("/proc/" + child.pid + "/stat", "utf8")));
            },
            onDisconnect: () => (calls.push("onDisconnect"), done()),
            onExit: (_, code, signal) => (calls.push("onExit " + (signal ?? code)), done()),
          });
          child.exited.then(() => (calls.push("exited"), done()));
        }`,
      "child.js": `
        process.once("message", ({ leave, messages }) => {
          const go = () => {
            if (leave === "process.disconnect()") process.disconnect();
            else if (leave === "process.exit()") process.exit(0);
            else process.kill(process.pid, "SIGKILL");
          };
          if (!messages) return go();
          for (let i = 1; i <= messages; i++) process.send(i, i === messages ? go : undefined);
        });
        process.send("ready");`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      cwd: String(dir),
      env: { ...bunEnv, ...flags, ORDER: JSON.stringify(env) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split("\n"), stderr, exitCode };
  }

  const leaves = ["process.disconnect()", "process.exit()", "SIGKILL"];
  it.skipIf(!isLinux).concurrent.each(leaves.flatMap(leave => [[leave, 2] as const, [leave, 0] as const]))(
    "when a busy parent finds them all waiting: %s after %d unread messages",
    async (LEAVE, MESSAGES) => {
      expect(await callsOf({ LEAVE, MESSAGES, BUSY: true, CHILDREN: 1 })).toEqual({
        stdout: [
          `${Buffer.alloc(5 * MESSAGES, "ipc, ")}onDisconnect, exited, onExit ${LEAVE === "SIGKILL" ? LEAVE : 0}`,
        ],
        stderr: "",
        exitCode: 0,
      });
    },
  );

  it.skipIf(!isLinux).concurrent.each(leaves)("when the waiter thread waits for the child: %s", async LEAVE => {
    const flags = { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" };
    expect(await callsOf({ LEAVE, MESSAGES: 2, BUSY: true, CHILDREN: 1 }, flags)).toEqual({
      stdout: [`ipc, ipc, onDisconnect, exited, onExit ${LEAVE === "SIGKILL" ? LEAVE : 0}`],
      stderr: "",
      exitCode: 0,
    });
  });

  it.concurrent("when children of an idle parent exit right after their last message", async () => {
    const result = await callsOf({ LEAVE: "process.exit()", MESSAGES: 1, BUSY: false, CHILDREN: 8 });
    // An exit that another thread waited for is a task, which runs microtasks at its end.
    result.stdout = result.stdout.map(line => line.replace("onExit 0, exited", "exited, onExit 0"));
    expect(result).toEqual({
      stdout: Array(8).fill("ipc, onDisconnect, exited, onExit 0"),
      stderr: "",
      exitCode: 0,
    });
  });
});

it.skipIf(isWindows)("advanced serialization advertises wire format version 2", async () => {
  // The version packet is the first frame on the channel:
  // [type=Version(1), u32 LE version]. Read it raw off fd 3 before the
  // child's own channel machinery starts consuming the socket.
  await using child = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const fs = require("fs");
      const buf = Buffer.alloc(5);
      let n = 0;
      while (n < 5) {
        try {
          n += fs.readSync(3, buf, n, 5 - n);
        } catch (e) {
          if (e.code !== "EAGAIN") throw e;
        }
      }
      console.log(JSON.stringify([...buf]));`,
    ],
    env: bunEnv,
    stdio: ["ignore", "pipe", "inherit"],
    serialization: "advanced",
    ipc() {},
  });
  const [stdout, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
  expect(JSON.parse(stdout.trim())).toEqual([1, 2, 0, 0, 0]);
  expect(exitCode).toBe(0);
});

// The peer hand-rolls the sendmsg(2) so it can attach three descriptors to one
// NODE_HANDLE message, which neither Bun nor libuv ever do. The receiver (this
// test process) has to use the first one and close the others. The peer keeps
// the far ends of the two extras, so EOF on those proves we closed our copies.
const scmRightsPeerSource = `
const { dlopen, FFIType, ptr } = require("bun:ffi");
const isDarwin = process.platform === "darwin";
const libc = dlopen(process.env.LIBC_PATH, {
  socket: { args: [FFIType.int, FFIType.int, FFIType.int], returns: FFIType.int },
  socketpair: { args: [FFIType.int, FFIType.int, FFIType.int, FFIType.ptr], returns: FFIType.int },
  sendmsg: { args: [FFIType.int, FFIType.ptr, FFIType.int], returns: FFIType.i64_fast },
  recv: { args: [FFIType.int, FFIType.ptr, FFIType.u64, FFIType.int], returns: FFIType.i64_fast },
  close: { args: [FFIType.int], returns: FFIType.int },
});
const AF_UNIX = 1, AF_INET = 2, SOCK_STREAM = 1, SOCK_DGRAM = 2;
const SOL_SOCKET = isDarwin ? 0xffff : 1;
const SCM_RIGHTS = 1;
const MSG_DONTWAIT = isDarwin ? 0x80 : 0x40;

function socketpair() {
  const fds = new Int32Array(2);
  if (libc.symbols.socketpair(AF_UNIX, SOCK_STREAM, 0, fds) !== 0) throw new Error("socketpair() failed");
  return fds;
}

// fds[0] is the handle the message describes; the receiver must close the rest.
const udp = libc.symbols.socket(AF_INET, SOCK_DGRAM, 0);
if (udp < 0) throw new Error("socket() failed");
const [extraA, keptA] = socketpair();
const [extraB, keptB] = socketpair();
const fds = [udp, extraA, extraB];

const payload = Buffer.from(JSON.stringify({ cmd: "NODE_HANDLE", type: "dgram.Native", msg: { hello: "handle" } }) + "\\n");

// struct cmsghdr: Linux { size_t len; int level; int type; } (data 8-aligned),
// Darwin { socklen_t len; int level; int type; } (data 4-aligned). Both are
// little-endian, so 32-bit writes into a zeroed buffer fill the wider fields too.
const cmsgHeader = isDarwin ? 12 : 16;
const cmsgAlign = isDarwin ? 4 : 8;
const cmsgLen = cmsgHeader + 4 * fds.length;
const cmsgSpace = cmsgHeader + Math.ceil((4 * fds.length) / cmsgAlign) * cmsgAlign;
const control = new Uint8Array(cmsgSpace);
const controlView = new DataView(control.buffer);
controlView.setUint32(0, cmsgLen, true);
controlView.setInt32(isDarwin ? 4 : 8, SOL_SOCKET, true);
controlView.setInt32(isDarwin ? 8 : 12, SCM_RIGHTS, true);
fds.forEach((fd, i) => controlView.setInt32(cmsgHeader + 4 * i, fd, true));

// struct iovec { void *base; size_t len; } is the same on both.
const iov = new Uint8Array(16);
const iovView = new DataView(iov.buffer);
iovView.setBigUint64(0, BigInt(ptr(payload)), true);
iovView.setUint32(8, payload.byteLength, true);

// struct msghdr: name @0, namelen @8, iov @16, iovlen @24 (size_t on Linux, int
// on Darwin), control @32, controllen @40 (size_t on Linux, socklen_t on Darwin
// followed by flags @44), flags @48 on Linux. Zeroed buffer, so the narrower
// Darwin fields and the padding come out right from the same 32-bit writes.
const msg = new Uint8Array(56);
const msgView = new DataView(msg.buffer);
msgView.setBigUint64(16, BigInt(ptr(iov)), true);
msgView.setUint32(24, 1, true);
msgView.setBigUint64(32, BigInt(ptr(control)), true);
msgView.setUint32(40, control.byteLength, true);

// Bun put the IPC channel on fd 3 (no other extra stdio).
const sent = libc.symbols.sendmsg(3, msg, 0);
if (sent !== payload.byteLength) throw new Error("sendmsg() returned " + sent);
// Drop our copies: from here on only the receiver keeps extraA/extraB open, so
// EOF on keptA/keptB means the receiver closed them.
for (const fd of fds) libc.symbols.close(fd);

// Nothing is ever written on these pairs, so recv() is 0 (EOF) once every copy
// of the far end is closed and -1 (EAGAIN) while the receiver still holds one.
process.on("message", () => {
  const probe = new Uint8Array(1);
  const state = fd => (libc.symbols.recv(fd, probe, 1, MSG_DONTWAIT) === 0 ? "closed" : "open");
  process.send({ extras: [state(keptA), state(keptB)] });
});
`;

it.skipIf(isWindows)(
  "a NODE_HANDLE message carrying several descriptors delivers the first and closes the rest",
  async () => {
    using dir = tempDir("ipc-scm-rights", { "peer.js": scmRightsPeerSource });
    const { promise, resolve, reject } = Promise.withResolvers<{ message: unknown; handle: any; peer: unknown }>();
    let first: { message: unknown; handle: any } | undefined;
    await using child = spawn({
      cmd: [bunExe(), "peer.js"],
      cwd: String(dir),
      env: { ...bunEnv, LIBC_PATH: libcPathForDlopen() },
      stdio: ["ignore", "inherit", "inherit"],
      serialization: "json",
      ipc(message, subprocess, handle) {
        if (!first) {
          first = { message, handle };
          // By the time the handle reaches us the receive path has already dealt
          // with the other descriptors, so the peer can check its ends now.
          subprocess.send("probe");
        } else {
          resolve({ ...first, peer: message });
        }
      },
      onExit(_subprocess, exitCode, signalCode) {
        reject(new Error(`peer exited (${exitCode}, ${signalCode}) before reporting`));
      },
    });
    const { message, handle, peer } = await promise;

    // `handle` is the dgram wrap Bun built around the first descriptor, so
    // handle.fd is that descriptor as received into this process.
    const F_GETFD = 1;
    const FD_CLOEXEC = 1;
    const libc = dlopen(libcPathForDlopen(), { fcntl: { args: ["int", "int"], returns: "int" } });
    const fdFlags = libc.symbols.fcntl(handle.fd, F_GETFD);
    libc.close();
    handle.close();

    // A failed fcntl() returns -1, and -1 & FD_CLOEXEC would read as the flag being set.
    expect(fdFlags).toBeGreaterThanOrEqual(0);
    expect({ message, peer, cloexec: fdFlags & FD_CLOEXEC }).toEqual({
      message: { hello: "handle" },
      peer: { extras: ["closed", "closed"] },
      cloexec: FD_CLOEXEC,
    });
  },
);

// On Windows the channel is framed as in Node.js: four u32 fields (flags, reserved1, data length, reserved2), then
// the data. reserved2 must be zero.
describe.concurrent.skipIf(!isWindows)("Windows IPC framing", () => {
  /** `senderSource` can call `write(bytes)`, and `await waitForReceiver()` to let the receiver's event loop run. */
  async function receiveFrames(senderSource: string) {
    using dir = tempDir("ipc-frames", {
      "sender.js": `
        const fs = require("fs");
        const encodeHeader = (flags, length, reserved2 = 0) => Buffer.from(new Uint32Array([flags, 0, length, reserved2]).buffer);
        const encodeFrame = text => Buffer.concat([encodeHeader(1, Buffer.byteLength(text)), Buffer.from(text)]);
        const write = bytes => fs.writeSync(3, bytes);
        const stdinLines = require("readline").createInterface({ input: process.stdin })[Symbol.asyncIterator]();
        const waitForReceiver = () => {
          console.log("waiting");
          return stdinLines.next();
        };
        (async () => { ${senderSource}; console.log("done"); await stdinLines.next(); process.exit(0); })();
      `,
      "receiver.js": `
        const events = [];
        const sender = Bun.spawn([process.execPath, "sender.js"], {
          stdio: ["pipe", "pipe", "inherit"],
          serialization: "json",
          ipc: message => events.push(message),
          onDisconnect: () => events.push("disconnect"),
        });
        for await (const chunk of sender.stdout) {
          for (let i = 0; i < 5; i++) await Bun.sleep(1);
          if (String(Buffer.from(chunk)).includes("done")) events.push("done");
          sender.stdin.write("go\\n");
          sender.stdin.flush();
        }
        await sender.exited;
        console.log(JSON.stringify(events.slice(0, events.indexOf("done"))));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "receiver.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  it.each([
    ["one message", `write(encodeFrame('1\\n'))`, [1]],
    ["several frames in one write", `write(Buffer.concat(['1\\n', '2\\n', '3\\n'].map(encodeFrame)))`, [1, 2, 3]],
    ["several messages in one frame", `write(encodeFrame('1\\n2\\n3\\n'))`, [1, 2, 3]],
    [
      "a message split across frames",
      `for (const chunk of ['"a', 'b', 'c"', '\\n']) { write(encodeFrame(chunk)); await waitForReceiver(); }`,
      ["abc"],
    ],
    [
      "a UTF-8 character split across frames",
      `for (const hex of ['22c3', 'a9220a']) { write(Buffer.concat([encodeHeader(1, hex.length / 2), Buffer.from(hex, "hex")])); await waitForReceiver(); }`,
      ["\u00e9"],
    ],
    [
      "empty frames",
      `write(encodeHeader(0, 0)); await waitForReceiver(); write(encodeHeader(1, 0)); await waitForReceiver(); write(encodeFrame('1\\n'))`,
      [1],
    ],
    [
      "a frame larger than the pipe buffer",
      `write(encodeFrame(JSON.stringify(Buffer.alloc(300000, "x").toString().length) + '\\n' + JSON.stringify([Buffer.alloc(300000, " ").toString().trim()]).padEnd(300000) + '\\n'))`,
      [300000, [""]],
    ],
  ])("decodes %s", async (_, senderSource, expected) => {
    expect(await receiveFrames(senderSource)).toEqual(expected);
  });

  it.each([
    ["unknown flags", "encodeHeader(9, 0)"],
    ["a length without the data flag", "encodeHeader(0, 2)"],
    ["the connection flag without a socket", "encodeHeader(5, 0)"],
    ["a non-zero reserved2 field", "encodeHeader(1, 0, 1)"],
  ])("delivers earlier messages, then disconnects on an invalid header: %s", async (_, invalidHeader) => {
    expect(
      await receiveFrames(
        `write(encodeFrame('1\\n')); await waitForReceiver(); write(${invalidHeader}); await waitForReceiver()`,
      ),
    ).toEqual([1, "disconnect"]);
  });

  it("delivers a message written together with an invalid header, then disconnects", async () => {
    expect(
      await receiveFrames(`write(Buffer.concat([encodeFrame('1\\n'), encodeHeader(9, 0)])); await waitForReceiver()`),
    ).toEqual([1, "disconnect"]);
  });

  it.each(["json", "advanced"] as const)("process.send() writes well-formed frames (%s)", async serialization => {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const child = nodeSpawn(bunExe(), ["-e", `process.send("a"); process.send("bc", () => process.exit(0))`], {
      env: { ...bunEnv, NODE_CHANNEL_FD: "3", NODE_CHANNEL_SERIALIZATION_MODE: serialization },
      stdio: ["ignore", "inherit", "inherit", "pipe"],
    });
    Array.fromAsync<Buffer>(child.stdio[3] as any).then(chunks => resolve(Buffer.concat(chunks)), reject);
    const bytes = await promise;
    const headers: number[][] = [];
    const payloads: Buffer[] = [];
    for (let offset = 0; offset < bytes.length; offset += 16 + payloads.at(-1)!.length) {
      headers.push([bytes.readUInt32LE(offset), bytes.readUInt32LE(offset + 12)]);
      payloads.push(bytes.subarray(offset + 16, offset + 16 + bytes.readUInt32LE(offset + 8)));
    }
    expect(headers.length).toBeGreaterThan(0);
    expect(headers).toEqual(headers.map(() => [1, 0]));
    if (serialization === "json") expect(Buffer.concat(payloads).toString()).toBe('"a"\n"bc"\n');
    else expect(Buffer.concat(payloads).toString("latin1")).toMatch(/a[^]*bc/);
  });
});

it.skipIf(!isWindows)("a large IPC write is received in full when the sender is killed mid-write", async () => {
  const { OpenProcess, WaitForSingleObject, CloseHandle } = dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "u64" },
    WaitForSingleObject: { args: ["u64", "u32"], returns: "u32" },
    CloseHandle: { args: ["u64"], returns: "i32" },
  }).symbols;
  const SYNCHRONIZE = 0x100000;
  const lengths: number[] = [];
  let waitResult;
  const { promise, resolve } = Promise.withResolvers<void>();
  await using child = spawn({
    cmd: [
      bunExe(),
      "-e",
      `const payload = Buffer.from('"a"\\n"' + Buffer.alloc(2_000_000, "x") + '"\\n');
       fs.writeSync(3, Buffer.concat([Buffer.from(new Uint32Array([1, 0, payload.length, 0]).buffer), payload]));
       Bun.sleepSync(30_000);`,
    ],
    env: bunEnv,
    stdio: ["ignore", "inherit", "inherit"],
    serialization: "json",
    ipc(message, child) {
      if (lengths.push(message.length) > 1) return;
      const processHandle = OpenProcess(SYNCHRONIZE, 0, child.pid);
      child.kill("SIGKILL");
      waitResult = WaitForSingleObject(processHandle, 4000);
      CloseHandle(processHandle);
    },
    onDisconnect: () => resolve(),
  });
  await Promise.all([promise, child.exited]);
  expect({ waitResult, lengths }).toEqual({ waitResult: 0, lengths: [1, 2_000_000] });
});

// A write on an unbound pipe is cancelled earlier in the exit, which loses large messages that the parent is reading.
it.skipIf(!isWindows)("the child binds its end of the channel to a completion port", async () => {
  const { promise, resolve } = Promise.withResolvers();
  await using child = spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { dlopen } = require("bun:ffi");
       const { uv_get_osfhandle } = dlopen(process.execPath, { uv_get_osfhandle: { args: ["i32"], returns: "u64" } }).symbols;
       const { CreateIoCompletionPort } = dlopen("kernel32.dll", {
         CreateIoCompletionPort: { args: ["u64", "u64", "u64", "u32"], returns: "u64" },
       }).symbols;
       process.send("first", () => process.send({ canBind: CreateIoCompletionPort(uv_get_osfhandle(3), 0n, 0n, 0) !== 0n }));`,
    ],
    env: bunEnv,
    stdio: ["ignore", "inherit", "inherit"],
    ipc: message => message !== "first" && resolve(message),
    onDisconnect: () => resolve("disconnected"),
  });
  expect(await promise).toEqual({ canBind: false });
  expect(await child.exited).toBe(0);
});

describe.concurrent.each(["json", "advanced"] as const)("IPC message delivery in %s mode", serialization => {
  // On Windows the total exceeds the pipe buffer.
  const sizeStep = isWindows ? 100 : 0;
  function spawnChild(script: string, ipc: (message: any, child: Bun.Subprocess) => void) {
    return spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit"],
      serialization,
      ipc,
    });
  }

  it("does not deadlock when both sides send megabytes before reading", async () => {
    const messageCount = 64;
    const received: number[] = [];
    const complete = Promise.withResolvers<void>();
    await using child = spawnChild(
      `const payload = Buffer.alloc(24 * 1024, "c").toString();
       let nextIndex = 0;
       process.on("message", ([i, data]) => {
         if (i !== nextIndex++ || data.length !== 24 * 1024) process.exit(2);
         if (nextIndex === ${messageCount}) process.send("complete");
       });
       for (let i = 0; i < ${messageCount}; i++) process.send([i, payload]);`,
      message =>
        message === "complete" ? complete.resolve() : received.push(message[1].length === 24 * 1024 ? message[0] : -1),
    );
    child.exited.then(code => complete.reject(new Error(`exited with ${code}`)));
    const payload = Buffer.alloc(24 * 1024, "p").toString();
    for (let i = 0; i < messageCount; i++) child.send([i, payload]);
    await complete.promise;
    expect(received).toEqual(Array.from({ length: messageCount }, (_, i) => i));
  });

  it.each([
    ["exits normally", "process.send(lastMessage)"],
    ["disconnects", "process.send(lastMessage); process.disconnect()"],
    ["exits in the last send callback", "process.send(lastMessage, () => process.exit(0))"],
  ])("delivers every message sent before the child %s", async (_, tail) => {
    const received: number[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    await using child = spawn({
      cmd: [
        bunExe(),
        "-e",
        `const lastMessage = [99, ""];
         for (let i = 0; i < 99; i++) process.send([i, Buffer.alloc(i * ${sizeStep}, "x").toString()]);
         ${tail}`,
      ],
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit"],
      serialization,
      ipc: message => void received.push(message[0]),
      onDisconnect: () => resolve(),
    });
    await Promise.all([promise, child.exited]);
    expect(received).toEqual(Array.from({ length: 100 }, (_, i) => i));
    expect(child.exitCode).toBe(0);
  });

  it.each([
    ["exits", "process.exit(0)"],
    ["throws", "throw new Error()"],
    ["kills itself", "process.kill(process.pid, 'SIGKILL')"],
  ])("delivers small messages sent right before the child %s", async (_, exitStatement) => {
    const received: number[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    await using child = spawn({
      cmd: [bunExe(), "-e", `for (let i = 0; i < 100; i++) process.send(i); ${exitStatement}`],
      env: bunEnv,
      stdio: ["ignore", "ignore", "ignore"],
      serialization,
      ipc: message => void received.push(message),
      onDisconnect: () => resolve(),
    });
    await Promise.all([promise, child.exited]);
    expect(received).toEqual(Array.from({ length: 100 }, (_, i) => i));
  });

  it("delivers a burst sent from an unhandledRejection listener", async () => {
    const received: number[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    await using child = spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.on("unhandledRejection", index => process.send(index));
         process.on("message", () => { for (let i = 0; i < 6; i++) Promise.reject(i); });
         // After the engine's startup timer, which would wake the event loop.
         setTimeout(() => process.send("ready"), 200);`,
      ],
      env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1" },
      stdio: ["ignore", "inherit", "inherit"],
      serialization,
      ipc(message, child) {
        if (message === "ready") child.send("go");
        else if (received.push(message) === 6) resolve();
      },
    });
    await promise;
    child.kill();
    expect(received).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it.serial.skipIf(!isWindows)("delivers no message after disconnect()", async () => {
    using dir = tempDir("ipc-after-disconnect", {});
    const marker = path.join(String(dir), "sent");
    const received: number[] = [];
    await using child = spawnChild(
      `process.on("message", () => {});
       process.send(1);
       process.send(2);
       process.send(3, () => require("fs").writeFileSync(${JSON.stringify(marker)}, ""));`,
      (message, child) => {
        received.push(message);
        child.disconnect();
      },
    );
    for (const deadline = Date.now() + 4000; !existsSync(marker) && Date.now() < deadline;) Bun.sleepSync(1);
    expect(existsSync(marker)).toBe(true);
    expect(await child.exited).toBe(0);
    expect(received).toEqual([1]);
  });

  it("delivers every message sent before the parent disconnects", async () => {
    await using child = spawn({
      cmd: [
        bunExe(),
        "-e",
        `let count = 0; process.on("message", () => count++).on("disconnect", () => console.log(count)); process.send("ready")`,
      ],
      env: bunEnv,
      stdio: ["ignore", "pipe", "inherit"],
      serialization,
      ipc(_, child) {
        for (let i = 0; i < 100; i++) child.send(Buffer.alloc(i * sizeStep, "x").toString());
        child.disconnect();
      },
    });
    expect(await child.stdout.text()).toBe("100\n");
    expect(await child.exited).toBe(0);
  });

  it("is connected in onExit while a grandchild holds the channel", async () => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    await using child = spawn({
      cmd: [
        bunExe(),
        "-e",
        `const stdio = ["inherit", "ignore", "ignore", 3];
         require("child_process").spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio, detached: true });
         process.exit(0);`,
      ],
      env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: undefined },
      stdio: ["pipe", "inherit", "inherit"],
      serialization,
      ipc() {},
      onExit: child => resolve(child.connected),
    });
    expect(await promise).toBe(true);
  });

  it("disconnects when the child is killed with messages still queued", async () => {
    const ready = Promise.withResolvers<void>();
    const disconnected = Promise.withResolvers<void>();
    await using child = spawn({
      cmd: [bunExe(), "-e", `process.send("ready", () => Bun.sleepSync(30_000))`],
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit"],
      serialization,
      ipc: () => ready.resolve(),
      onDisconnect: () => disconnected.resolve(),
    });
    await ready.promise;
    for (let i = 0; i < 20; i++) child.send(Buffer.alloc(100_000, "x").toString());
    child.kill("SIGKILL");
    await Promise.all([child.exited, disconnected.promise]);
    expect(child.signalCode).toBe("SIGKILL");
  });

  it("emits 'disconnect' in the child when the parent is killed", async () => {
    await using parent = spawn({
      cmd: [
        bunExe(),
        "-e",
        `Bun.spawn([process.execPath, "-e", "process.on('disconnect', () => console.log('disconnected')); process.send(0)"], {
           detached: true,
           stdio: ["ignore", "inherit", "inherit"],
           serialization: ${JSON.stringify(serialization)},
           ipc: () => process.kill(process.pid, "SIGKILL"),
         })`,
      ],
      env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: undefined },
      stdio: ["ignore", "pipe", "inherit"],
    });
    expect(await parent.stdout.text()).toBe("disconnected\n");
  });
});

it.each(["json", "advanced"] as const)("delivers messages while the sender is blocked (%s)", async serialization => {
  using dir = tempDir("ipc-busy-sender", {});
  let count = 0;
  await using child = spawn({
    cmd: [
      bunExe(),
      "-e",
      `for (let i = 0; i < 10; i++) process.send(i);
       while (!require("fs").existsSync("received")) Bun.sleepSync(1);`,
    ],
    cwd: String(dir),
    env: bunEnv,
    serialization,
    ipc() {
      if (++count === 10) Bun.write(`${dir}/received`, "");
    },
  });
  expect(await child.exited).toBe(0);
});

/** Runs parent.js next to child.js. Both have the helpers below. */
async function runPair(parent: string, child: string, env: Record<string, string> = {}, prelude = "") {
  const helpers = `
    const fs = require("node:fs");
    // So that a child does not outlive a test that timed out.
    const deadline = Date.now() + 120_000;
    function until(file) {
      while (!fs.existsSync(file)) {
        if (Date.now() > deadline) throw new Error("gave up waiting for " + file);
        Bun.sleepSync(1);
      }
    }
    function retry(syscall) {
      for (;;) {
        try {
          return syscall();
        } catch (e) {
          if (e.code !== "EAGAIN" || Date.now() > deadline) throw e;
          Bun.sleepSync(1);
        }
      }
    }
    function write(bytes) {
      bytes = Buffer.from(bytes);
      for (let offset = 0; offset < bytes.length; ) offset += retry(() => fs.writeSync(3, bytes, offset));
    }
    const spawnChild = options =>
      Bun.spawn({
        cmd: [process.execPath, "child.js"],
        env: { ...process.env, BUN_JSC_gcMaxHeapSize: undefined },
        stdio: ["ignore", "inherit", "inherit"],
        serialization: "json",
        ipc() {},
        onExit: (_, code, signal) => void (code === 0 || console.log("child failed", code, signal)),
        ...options,
      });
    const listen = () =>
      new Promise((resolve, reject) => {
        const server = require("node:net").createServer().once("error", reject);
        server.listen(0, "127.0.0.1", () => resolve(server));
      });
    const turn = () => new Promise(resolve => setImmediate(resolve));
    const openFds = () => fs.readdirSync("/proc/self/fd").length;
  `;
  using dir = tempDir("ipc-pair", {
    "parent.js": prelude + helpers + parent,
    "child.js": helpers + child,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--no-orphans", "parent.js"],
    env: { ...bunEnv, ...env },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.split("\n").filter(Boolean), stderr, exitCode };
}

describe.concurrent("the send queue", () => {
  it("does not run a setter on Array.prototype to store a callback", async () => {
    const result = await runPair(
      `
        const server = await listen();
        const child = spawnChild();
        // Nothing follows a handle until it is acked, so the next three are joined.
        child.send("handle", server);
        child.send("a", () => console.log("a"));
        child.send("b", () => console.log("b"));
        Object.defineProperty(Array.prototype, 2, {
          configurable: true,
          set() {
            delete Array.prototype[2];
            console.log("setter");
            for (let i = 0; i < 16; i++) child.send("handle", server);
          },
        });
        child.send("c", () => console.log("c"));
        delete Array.prototype[2];
        child.send("last");
        await child.exited;
        server.close();
      `,
      `
        process.on("message", (message, handle) => {
          handle?.close();
          if (message === "last") process.disconnect();
        });
      `,
    );
    expect(result).toEqual({ stdout: ["a", "b", "c"], stderr: "", exitCode: 0 });
  });

  // `sleep` inherits the channel, so the exit is seen before the channel ends.
  it.skipIf(isWindows)(
    "calls onDisconnect if the subprocess is dropped while unsent messages are answered",
    async () => {
      const result = await runPair(
        `
        child = spawnChild({
          cmd: ["sh", "-c", "sleep 60 & echo $! > holder; until [ -e sent ]; do sleep 0.01; done"],
          stdio: ["ignore", "ignore", "ignore"],
          onExit: () => void (exited = true),
          onDisconnect: () => console.log("disconnect"),
        });
        const big = Buffer.alloc(1 << 20, "a").toString();
        for (let i = 0; i < 6; i++) child.send(big, () => {});
        fs.writeFileSync("sent", "");
        process.on("exit", () => process.kill(Number(fs.readFileSync("holder", "utf8"))));
      `,
        "",
        {},
        // Before anything has used it.
        `
        let child, exited = false;
        process.nextTick = (callback, ...args) => {
          if (exited) {
            child?.unref();
            child = null;
            Bun.gc(true);
          }
          queueMicrotask(() => callback(...args));
        };
      `,
      );
      expect(result).toEqual({ stdout: ["disconnect"], stderr: "", exitCode: 0 });
    },
  );

  // The child uses descriptor 3 directly. Windows frames what goes through its pipe.
  it.skipIf(isWindows)("writes a long backlog of replies without overflowing the stack", async () => {
    const count = isDebug ? 4_000 : 100_000;
    const result = await runPair(
      `await spawnChild({ ipc: () => fs.writeFileSync("queued", "") }).exited;`,
      `
        // Each announces a handle that does not come, and is answered with a NACK.
        write(Buffer.alloc(${count} * 22, '{"cmd":"NODE_HANDLE"}\\n'));
        write('"last"\\n');
        until("queued");
        const buffer = Buffer.alloc(1 << 20);
        let total = 0;
        for (let n = 1; n && total < ${count} * 27; total += n) n = retry(() => fs.readSync(3, buffer));
        console.log("replies", total / 27);
      `,
    );
    expect(result).toEqual({ stdout: [`replies ${count}`], stderr: "", exitCode: 0 });
  });

  // Windows has given the child its duplicate by then, so the peer sees no end while the child lives.
  it.skipIf(isWindows).each(["json", "advanced"])(
    "closes a socket whose message the serializer rejects: %s",
    async serialization => {
      const result = await runPair(
        `
        const { once } = require("node:events");
        const server = await listen();
        const socket = require("node:net").connect(server.address().port, "127.0.0.1");
        const [[peer]] = await Promise.all([once(server, "connection"), once(socket, "connect")]);
        try {
          spawnChild({ serialization: "${serialization}" }).send({ get a() { throw new Error("rejected"); } }, socket);
        } catch (error) {
          console.log(error.message);
        }
        await once(peer.resume(), "end");
        console.log("closed");
        process.exit(0);
      `,
        `process.on("message", () => {});`,
      );
      expect(result).toEqual({ stdout: ["rejected", "closed"], stderr: "", exitCode: 0 });
    },
  );

  it("has the same number of GC roots for any number of callbacks", async () => {
    const result = await runPair(
      `
        const roots = () => require("bun:jsc").heapStats().protectedObjectCount;
        const server = await listen();
        const child = spawnChild();
        const called = [];
        child.send("handle", server);
        for (let i = 0; i < 10; i++) child.send(i, () => called.push(i));
        const before = roots();
        for (let i = 10; i < 1000; i++) child.send(i, () => called.push(i));
        console.log("new roots", roots() - before);
        Bun.gc(true);
        child.send("last");
        await child.exited;
        console.log("called", called.length, "in order", called.every((it, i) => it === i));
        server.close();
      `,
      `
        process.on("message", (message, handle) => {
          handle?.close();
          if (message === "last") process.disconnect();
        });
      `,
    );
    expect(result).toEqual({ stdout: ["new roots 0", "called 1000 in order true"], stderr: "", exitCode: 0 });
  });

  // Windows wakes the reader of a pipe before it reports the write. On POSIX the write returns its result.
  it.skipIf(!isWindows)("keeps the ack of a child that runs before the write is reported", async () => {
    const result = await runPair(
      `
        const { SetProcessAffinityMask } = require("bun:ffi").dlopen("kernel32.dll", {
          SetProcessAffinityMask: { args: ["i64", "u64"], returns: "i32" },
        }).symbols;
        // One processor, which the child inherits.
        let mask = 1n;
        while (!SetProcessAffinityMask(-1n, mask)) if ((mask <<= 1n) >> 64n) throw new Error("no processor");
        const server = await listen();
        let reply = Promise.withResolvers();
        const child = spawnChild({ ipc: message => reply.resolve(message), onDisconnect: () => process.exit(1) });
        await reply.promise;
        let [sent, acked] = [0, 0];
        while (sent === acked && sent < 20) {
          await turn();
          reply = Promise.withResolvers();
          sent++;
          child.send("handle", server, () => acked++);
          // It follows the ack.
          await reply.promise;
          await turn();
        }
        console.log("sent", sent, "acked", acked);
        process.exit(0);
      `,
      `
        const os = require("node:os");
        os.setPriority(os.constants.priority.PRIORITY_HIGH);
        process.on("message", (message, handle) => handle.close(() => process.send("closed")));
        process.send("ready");
      `,
    );
    expect(result).toEqual({ stdout: ["sent 20 acked 20"], stderr: "", exitCode: 0 });
  });
});

// Linux only: elsewhere the sender does not see that the peer shut down its reading side.
it.skipIf(!isLinux)("the channel closes if the peer refuses a handle and stays", async () => {
  const result = await runPair(
    `
      const server = await listen();
      const child = spawnChild({
        onDisconnect: () => (console.log("disconnect"), server.close(), fs.writeFileSync("done", "")),
      });
      until("shut down");
      child.send("handle", server, error => console.log("callback", error));
    `,
    `
      const libc = require("bun:ffi").dlopen(process.env.LIBC_PATH, { shutdown: { args: ["int", "int"], returns: "int" } });
      if (libc.symbols.shutdown(3, 0) !== 0) throw new Error("shutdown() failed");
      fs.writeFileSync("shut down", "");
      until("done");
    `,
    { LIBC_PATH: libcPathForDlopen() },
  );
  expect(result.stdout.sort()).toEqual(["callback null", "disconnect"]);
  expect(result).toMatchObject({ stderr: "", exitCode: 0 });
});

// Linux only: reads /proc, so that the end of the channel and the exit are found by one poll.
describe.concurrent.skipIf(!isLinux)("a child that is killed with messages it never took", () => {
  const untilZombie = `
    const untilZombie = pid => {
      // With one thread left: the channel has ended and the exit has been reported.
      while (!/^\\d+ \\(.*\\) Z (?:-?\\d+ ){16}1 /s.test(fs.readFileSync("/proc/" + pid + "/stat", "utf8"))) Bun.sleepSync(1);
    };
  `;
  const neverReads = `until("never");`;

  describe.each([
    ["a backlog", `Buffer.alloc(8 << 20, "x").toString(), undefined`],
    ["a handle", `"handle", server`],
  ])("%s", (_, args) => {
    it.each([
      { spawner: "graph", sender: "graph", stdout: ["reaped"] },
      { spawner: "host", sender: "graph", stdout: ["reaped"] },
      { spawner: "graph", sender: "host", stdout: ["called", "reaped"] },
    ])("after dispose() of a Bun.ModuleGraph: $spawner spawned, $sender sent", async ({ spawner, sender, stdout }) => {
      const result = await runPair(
        `
          const server = await listen();
          const graph = new Bun.ModuleGraph();
          const host = { run: fn => fn() };
          const child = ${spawner}.run(() => spawnChild({ onExit() {} }));
          ${sender}.run(() => child.send(${args}, {}, () => console.log("called")));
          process.kill(child.pid, "SIGKILL");
          graph.dispose();
          while (fs.existsSync("/proc/" + child.pid)) await turn();
          await turn();
          server.close();
          console.log("reaped");
        `,
        neverReads,
      );
      expect(result).toEqual({ stdout, stderr: "", exitCode: 0 });
    });

    it("calls the callback in the context of the send()", async () => {
      const result = await runPair(
        `
          const server = await listen();
          const storage = new (require("node:async_hooks").AsyncLocalStorage)();
          const graph = new Bun.ModuleGraph();
          const child = spawnChild({ onExit() {} });
          const sent = () => {
            console.log(storage.getStore());
            // The process ends only if this is the graph's.
            setInterval(() => {}, 1000);
            graph.dispose();
            server.close();
          };
          graph.run(() => storage.run("store", () => child.send(${args}, {}, sent)));
          child.kill("SIGKILL");
        `,
        neverReads,
      );
      expect(result).toEqual({ stdout: ["store"], stderr: "", exitCode: 0 });
    });
  });

  it("closes the socket that a disposed Bun.ModuleGraph sent", async () => {
    const result = await runPair(
      `${untilZombie}
        const { once } = require("node:events");
        const server = await listen();
        const peer = require("node:net").connect(server.address().port, "127.0.0.1");
        const [socket] = await once(server, "connection");
        const graph = new Bun.ModuleGraph();
        const child = graph.run(() => spawnChild({ onDisconnect() {} }));
        graph.run(() => child.send("socket", socket));
        graph.dispose();
        untilZombie(child.pid);
        await once(peer.resume(), "close");
        console.log("closed");
        server.close();
      `,
      neverReads,
    );
    expect(result).toEqual({ stdout: ["closed"], stderr: "", exitCode: 0 });
  });

  it("reports the disconnect and the exit if process.nextTick throws", async () => {
    const result = await runPair(
      `${untilZombie}
        process.on("uncaughtException", error => console.log(error.message));
        const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
        const handle = Object.assign(Object.create(require("node:net").Server.prototype), { _handle: server });
        const child = spawnChild({
          onDisconnect: () => console.log("disconnect"),
          onExit: () => (console.log("exit"), server.stop()),
        });
        child.send("handle", handle, function sent() {});
        child.kill("SIGKILL");
        untilZombie(child.pid);
      `,
      neverReads,
      {},
      `process.nextTick = (callback, ...args) => {
        if (callback.name === "sent") throw new Error("from nextTick");
        queueMicrotask(() => callback(...args));
      };`,
    );
    expect(result).toEqual({ stdout: ["from nextTick", "disconnect", "exit"], stderr: "", exitCode: 0 });
  });
});

// Linux only: reads /proc/self/fd.
describe.concurrent.skipIf(!isLinux)("a received descriptor", () => {
  // The tag byte makes the receiver ignore the message that carries the descriptor, and `line` then claims it.
  const sendDescriptorWith = (line: string) => `
    const server = await listen();
    write("\\x02");
    process.send("ignored", server, () => {
      server.close();
      process.send("last");
    });
    write(${JSON.stringify(line + "\n")});
  `;

  it("is closed once if dgram.Native cannot adopt it", async () => {
    const result = await runPair(
      `
        const { closeSync } = fs;
        let next;
        // What is opened after a close gets the number that was freed.
        fs.closeSync = fd => {
          closeSync(fd);
          next = fs.openSync("/dev/null");
        };
        process.on("uncaughtException", error => console.log(error.message));
        const before = openFds();
        await spawnChild().exited;
        await turn();
        if (next !== undefined) closeSync(next);
        console.log("leaked", openFds() - before);
      `,
      sendDescriptorWith(JSON.stringify({ cmd: "NODE_HANDLE", type: "dgram.Native" })),
    );
    expect(result).toEqual({
      stdout: ["failed to open received dgram handle: -22", "leaked 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  it("is closed by a parent, which has no use for one in a cluster message", async () => {
    const result = await runPair(
      `
        const before = openFds();
        await spawnChild().exited;
        await turn();
        console.log("leaked", openFds() - before);
      `,
      sendDescriptorWith('\x02{"$hasHandle":true}'),
    );
    expect(result).toEqual({ stdout: ["leaked 0"], stderr: "", exitCode: 0 });
  });

  it("is closed by a child that queues a cluster message, because node:cluster is not loaded", async () => {
    const result = await runPair(
      `
        // Both ends of the channel are children.
        const spawnEnd = (role, channel) =>
          spawnChild({
            cmd: [process.execPath, "child.js", role],
            env: { ...process.env, NODE_CHANNEL_FD: "3", NODE_CHANNEL_SERIALIZATION_MODE: "json" },
            stdio: ["ignore", "inherit", "inherit", channel],
            ipc: undefined,
          });
        const receiver = spawnEnd("receive", "pipe");
        await Promise.all([receiver.exited, spawnEnd("send", receiver.stdio[3]).exited]);
      `,
      `
        if (process.argv[2] === "send") {
          ${sendDescriptorWith('\x02{"$hasHandle":true}')}
        } else {
          process.on("message", () => {
            console.log("leaked", openFds() - before);
            process.disconnect();
          });
          const before = openFds();
        }
      `,
    );
    expect(result).toEqual({ stdout: ["leaked 0"], stderr: "", exitCode: 0 });
  });

  it("is closed once if the Worker that receives it exits in the listener", async () => {
    const result = await runPair(
      `
        const { Worker, isMainThread, workerData } = require("node:worker_threads");
        const [FD, TAKEN] = [0, 1];
        if (isMainThread) {
          const shared = new Int32Array(new SharedArrayBuffer(8));
          const worker = new Worker(__filename, { workerData: shared });
          worker.on("message", () => {
            while (fs.openSync("/dev/null") !== shared[FD]);
            Atomics.store(shared, TAKEN, 1);
            Atomics.notify(shared, TAKEN);
          });
          worker.on("exit", () => console.log(fs.fstatSync(shared[FD]).isCharacterDevice()));
        } else {
          spawnChild({
            ipc(message, child, socket) {
              // The number is free now, and the main thread takes it.
              workerData[FD] = socket._handle.fd;
              socket._handle.terminate();
              require("node:worker_threads").parentPort.postMessage("closed");
              Atomics.wait(workerData, TAKEN, 0);
              process.exit(0);
            },
          });
        }
      `,
      `
        const server = await listen();
        const socket = require("node:net").connect(server.address().port, "127.0.0.1", () => process.send("socket", socket));
        process.on("disconnect", () => process.exit(0));
      `,
    );
    expect(result).toEqual({ stdout: ["true"], stderr: "", exitCode: 0 });
  });
});
