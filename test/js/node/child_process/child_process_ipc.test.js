import { $ } from "bun";
import { serialize } from "bun:jsc";
import { bunEnv, bunExe, expectToEndAtThrow, isLinux, isWindows, nodeExe, tempDir } from "harness";
import { fork } from "node:child_process";
import { createSecretKey } from "node:crypto";
import { once } from "node:events";
import { symlinkSync } from "node:fs";
import net from "node:net";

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

test("an uncaught throw in a 'message' listener ends the parent", async () => {
  await expectToEndAtThrow(`
    if (process.argv[2] === "child") {
      process.send("hi");
      process.on("disconnect", () => process.exit(0));
      setInterval(() => {}, 100);
    } else {
      require("node:child_process").fork(__filename, ["child"], { stdio: ["ignore", "ignore", "ignore", "ipc"] }).on("message", boom);
    }`);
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

test.skipIf(isWindows)('serialization: "advanced" with a child that only reads the format of Bun', async () => {
  using dir = tempDir("ipc-advanced-older", {
    "child.js": `process.send(new Map([[1, 2n]]), () => process.disconnect());`,
  });
  const olderBun = { execPath: "env", execArgv: ["-u", "BUN_CHANNEL_V8", bunExe()] };
  const child = fork(`${dir}/child.js`, { serialization: "advanced", ...olderBun, env: bunEnv });
  const messages = [];
  child.on("message", message => messages.push(message));
  const [exitCode] = await once(child, "close");
  expect(messages).toEqual([new Map([[1, 2n]])]);
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)('serialization: "advanced" sends a key to a `node` that links to Bun', async () => {
  using dir = tempDir("ipc-advanced-link", {
    "child.js": `process.once("message", key => process.send(key.type, () => process.disconnect()));`,
  });
  symlinkSync(bunExe(), `${dir}/node`);
  const options = { serialization: "advanced", execPath: `${dir}/node`, execArgv: [], env: bunEnv };
  using child = fork(`${dir}/child.js`, options);
  child.send(createSecretKey(Buffer.alloc(16)));
  const [[type], [exitCode]] = await Promise.all([once(child, "message"), once(child, "exit")]);
  expect([type, exitCode]).toEqual(["secret", 0]);
});

test("a DOMException that leaves the process has the tag that an older Bun reads", () => {
  const DOMExceptionTag = 51;
  expect(new Uint8Array(serialize(new DOMException("a", "AbortError")))[4]).toBe(DOMExceptionTag);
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

describe.each(["json", "advanced"])("send() with %s serialization", serialization => {
  test.concurrent.each(["parent", "child"])("returns false in the %s while 128 KiB are unsent", async sender => {
    using dir = tempDir("ipc-backpressure", {
      "index.cjs": `
        const fs = require("fs");
        const peer = process.send ? process : require("child_process").fork(__filename, { serialization: "${serialization}" });
        if ((process.send ? "child" : "parent") === "${sender}") {
          const padding = Buffer.alloc(8192, "x").toString();
          let sent = 0, hasRoom = true;
          while (hasRoom && sent < 1024) hasRoom = peer.send({ index: sent++, padding });
          const whileFull = peer.send("end", () => peer.send({ sent, hasRoom, whileFull, afterDrain: peer.send("more") }));
          fs.writeFileSync("full", "");
          peer.on("message", () => peer.disconnect());
        } else {
          while (!fs.existsSync("full")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
          let received = 0;
          peer.on("message", ({ index, sent, hasRoom, whileFull, afterDrain }) => {
            if (index === received) received++;
            if (!sent) return;
            console.log(JSON.stringify({ hasRoom, whileFull, afterDrain, tooEarly: sent < 16, lost: sent - received }));
            peer.send("done");
          });
        }`,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "index.cjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: '{"hasRoom":false,"whileFull":false,"afterDrain":true,"tooEarly":false,"lost":0}\n',
      stderr: "",
      exitCode: 0,
    });
  });
});

test.concurrent("the error of process.send() goes to errorMonitor listeners first", async () => {
  using dir = tempDir("ipc-monitor", {
    "child.cjs": `
      process.on("error", error => console.log("listener", error.code));
      process.on(require("events").errorMonitor, error => console.log("monitor", error.code));
      process.disconnect();
      process.send("x");`,
  });
  const child = fork(`${dir}/child.cjs`, { env: bunEnv, stdio: ["ignore", "pipe", "inherit", "ipc"] });
  const [stdout, [exitCode]] = await Promise.all([Array.fromAsync(child.stdout), once(child, "close")]);
  expect(stdout.join("")).toBe("monitor ERR_IPC_CHANNEL_CLOSED\nlistener ERR_IPC_CHANNEL_CLOSED\n");
  expect(exitCode).toBe(0);
});

// Ends the processes of a test that hangs. Their own children exit when the channel closes.
const deadline = 60_000;

async function run(args, env) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    env: { ...bunEnv, ...env },
    stderr: "pipe",
    timeout: deadline,
  });
  return await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
}

function unlessClosed(child, promise) {
  return Promise.race([promise, once(child, "close").then(status => Promise.reject(new Error(`closed: ${status}`)))]);
}

// Code that waits without a turn of the event loop.
const blockUntil = condition => `
  for (const end = Date.now() + ${deadline}; !(${condition}); Bun.sleepSync(1)) {
    if (Date.now() > end) throw new Error("timed out");
  }`;

describe.each(["json", "advanced"])("%s messages wait for a 'message' listener", serialization => {
  // An internal message does not wait, so it tells that those before it have arrived.
  const marker = { cmd: "NODE_MARKER" };

  test.concurrent("in the parent", async () => {
    using dir = tempDir("ipc-pending", {
      "child.cjs": `
        for (const message of [1, 2, ${JSON.stringify(marker)}]) process.send(message);
        process.once("message", message => process.send(message));`,
    });
    using child = fork(`${dir}/child.cjs`, { env: bunEnv, timeout: deadline, serialization });
    await unlessClosed(child, once(child, "internalMessage"));
    const messages = [];
    child.on("message", message => messages.push(message)).send(3);
    const [exitCode] = await once(child, "close");
    expect({ messages, exitCode }).toEqual({ messages: [1, 2, 3], exitCode: 0 });
  });

  test.concurrent.each([
    ["child.cjs", "", [1, 2, 3]],
    ["child.mjs", "", [1, 2, 3]],
    ["once.cjs", `process.once("message", () => {});`, [2, 3]],
  ])("in %s", async (file, first, expected) => {
    using dir = tempDir("ipc-pending", {
      [file]: `
        ${first}
        const messages = [];
        process.on("disconnect", () => {});
        process.once("internalMessage", () => {
          process.on("message", message => {
            messages.push(message);
            if (message === 3) process.send(messages, () => process.disconnect());
          });
          process.send("listening");
        });
        process.send("ready");`,
    });
    using child = fork(`${dir}/${file}`, { env: bunEnv, timeout: deadline, serialization });
    let messages;
    child.on("message", message => {
      if (message === "ready") for (const early of [1, 2, marker]) child.send(early);
      else if (message === "listening") child.send(3);
      else messages = message;
    });
    const [exitCode] = await once(child, "close");
    expect({ messages, exitCode }).toEqual({ messages: expected, exitCode: 0 });
  });

  test.concurrent("until the channel closes", async () => {
    using dir = tempDir("ipc-pending", {
      "child.cjs": `
        const take = code => (process.exitCode = code);
        process.once("internalMessage", () => {
          process.once("message", take);
          process.send("listening");
        });
        process.on("disconnect", () => process.on("message", take));
        process.send("ready");`,
    });
    using child = fork(`${dir}/child.cjs`, { env: bunEnv, timeout: deadline, serialization });
    child.on("message", message => {
      if (message === "ready") for (const early of [7, marker]) child.send(early);
      else child.send(8, () => child.disconnect());
    });
    expect(await once(child, "exit")).toEqual([7, null]);
  });

  test.concurrent.each(["child.cjs", "child.mjs"])("while their sockets count for the server (%s)", async file => {
    using dir = tempDir("ipc-pending", {
      [file]: `
        process.on("disconnect", () => {});
        process.on("internalMessage", ({ cmd }) => {
          if (cmd !== "NODE_MARKER") return;
          process.on("message", (message, socket) => process.send([message, socket?.destroyed]));
          process.send("listening");
        });
        process.send("ready");`,
    });
    using child = fork(`${dir}/${file}`, { env: bunEnv, timeout: deadline, serialization });
    const server = net.createServer().listen(0, "127.0.0.1");
    const client = new net.Socket();
    try {
      await unlessClosed(child, Promise.all([once(child, "message"), once(server, "listening")]));
      client.connect(server.address().port, "127.0.0.1");
      const [socket] = await once(server, "connection");
      await new Promise(resolve => child.send("socket", socket, resolve));
      expect(await new Promise(resolve => server.getConnections((error, count) => resolve(error ?? count)))).toBe(1);
      client.end();
      await once(server.close(), "close");

      const { promise, resolve } = Promise.withResolvers();
      child
        .on("message", message => (message === "listening" ? child.send("later", () => {}) : resolve(message)))
        .send(marker);
      expect(await unlessClosed(child, promise)).toEqual(["socket", true]);
    } finally {
      client.destroy();
      server.close();
    }
  });
});

describe.each([
  ["a parent", `receive(fork(__filename, ["sender"]))`],
  ["a child", `send(fork(__filename, ["receiver"]))`],
  ["a child with a 'disconnect' listener", `send(fork(__filename, ["receiver", "disconnect"]))`],
])("the waiting messages of %s", (_, start) => {
  test.concurrent.each([
    ["are emitted in one go", `peer.once("message", log)`, "1,4,5"],
    ["outlast a listener that is removed at once", `peer.on("message", log).off("message", log)`, "1,2,3,4,5"],
    ["outlast removeAllListeners('message')", `peer.removeAllListeners("message")`, "1,2,3,4,5"],
    [
      "are dropped by removeAllListeners()",
      `peer.once("message", log); await turn(); peer.removeAllListeners()`,
      "1,5",
    ],
    [
      "are dropped by disconnect()",
      `peer.once("message", log); await ask(); await ask(4); return peer.on("message", log).disconnect()`,
      "1",
    ],
  ])("%s", async (_, action, expected) => {
    using dir = tempDir("ipc-pending", {
      "main.cjs": `
        const { fork } = require("child_process");
        const { once } = require("events");
        const turn = () => new Promise(resolve => setImmediate(resolve));
        function send(peer) {
          peer.on("message", messages => [...messages, { cmd: "NODE_MARKER" }].forEach(message => peer.send(message)));
        }
        async function receive(peer) {
          const messages = [];
          const log = message => messages.push(message);
          const ask = (...wanted) => (peer.send(wanted), once(peer, "internalMessage").then(turn));
          process.channel?.ref();
          if (process.argv[3]) process.on("disconnect", () => {});
          await ask(1, 2, 3);
          await (async () => {
            ${action};
            await ask(4);
            peer.on("message", log);
            await ask(5);
            peer.disconnect();
          })();
          process.on("exit", () => console.log(messages.join()));
        }
        if (process.argv[2] === "sender") send(process);
        else if (process.argv[2] === "receiver") receive(process);
        else ${start};`,
    });
    expect(await run([`${dir}/main.cjs`])).toEqual([expected + "\n", "", 0]);
  });
});

// On Windows, the two messages need not come in one read.
test.concurrent.skipIf(isWindows).each(["parent", "child"])(
  "messages that arrive before an immediate of the %s are emitted in one go",
  async receiver => {
    using dir = tempDir("ipc-pending", {
      "main.cjs": `
        const fs = require("fs");
        const side = process.argv[2] ?? "parent";
        const peer = side === "child" ? process : require("child_process").fork(__filename, ["child"]);
        if (side === "${receiver}") {
          process.channel?.ref();
          ${blockUntil(`fs.existsSync(__dirname + "/sent")`)}
          setImmediate(() => peer.once("message", message => (console.log(message), peer.send("more"))));
          peer.once("internalMessage", () => {
            peer.once("message", message => (console.log(message), setImmediate(() => peer.disconnect())));
          });
        } else {
          peer.send("first");
          peer.send("unheard", () => fs.writeFileSync(__dirname + "/sent", ""));
          peer.on("message", () => (peer.send("waiting"), peer.send({ cmd: "NODE_MARKER" })));
        }`,
    });
    expect(await run([`${dir}/main.cjs`])).toEqual(["first\nwaiting\n", "", 0]);
  },
);

test.concurrent("no message waits in a cluster worker that never loads node:cluster", async () => {
  using dir = tempDir("ipc-pending", {
    "primary.cjs": `
      const cluster = require("cluster");
      cluster.setupPrimary({ exec: __dirname + "/worker.cjs" });
      const worker = cluster.fork().on("message", messages => messages.forEach(message => worker.send(message)));`,
    "worker.cjs": `
      process.on("disconnect", () => {});
      process.on("internalMessage", ({ cmd }) => {
        if (cmd !== "NODE_MARKER") return;
        process.once("message", message => (console.log(message), process.disconnect()));
        process.send(["heard"]);
      });
      process.send(["unheard", { cmd: "NODE_MARKER" }]);`,
  });
  expect(await run([`${dir}/primary.cjs`])).toEqual(["heard\n", "", 0]);
});

test.concurrent.each([
  ["ref", "unref"],
  ["refCounted", "unrefCounted"],
])("child.channel.%s() keeps the parent alive until %s()", async (ref, unref) => {
  using dir = tempDir("ipc-channel-ref", { "child.cjs": `process.on("message", () => {}).send("hello");` });
  const script = `
    const child = require("child_process").fork(${JSON.stringify(`${dir}/child.cjs`)}, { execArgv: [] });
    child.channel.${ref}();
    child.unref();
    child.on("message", message => {
      console.log(message);
      child.channel.${unref}();
    });`;
  expect(await run(["-e", script])).toEqual(["hello\n", "", 0]);
});

test.concurrent("process.channel.refCounted() and unrefCounted() count together with the listeners", async () => {
  using dir = tempDir("ipc-channel-ref", {
    "child.cjs": `
      process.on("message", code => {
        process.exitCode = code;
        process.channel.unrefCounted();
      });
      process.channel.unrefCounted();
      process.channel.refCounted();
      process.send("ready");`,
  });
  using child = fork(`${dir}/child.cjs`, { env: bunEnv, timeout: deadline });
  child.on("message", () => child.send(7));
  expect(await once(child, "exit")).toEqual([7, null]);
});

test.concurrent("a listener gets messages after process.channel.unrefCounted()", async () => {
  using dir = tempDir("ipc-channel-ref", {
    "child.cjs": `
      const keepAlive = setTimeout(() => {}, ${deadline});
      process.channel.unrefCounted();
      process.on("message", code => {
        process.exitCode = code;
        clearTimeout(keepAlive);
      });`,
  });
  using child = fork(`${dir}/child.cjs`, { env: bunEnv, timeout: deadline });
  child.send(7);
  expect(await once(child, "exit")).toEqual([7, null]);
});

test.concurrent.each(["", `require("cluster");`])("a cluster worker starts with two references: %s", async first => {
  using dir = tempDir("ipc-channel-ref", {
    "primary.cjs": `
      const cluster = require("cluster");
      cluster.setupPrimary({ exec: __dirname + "/worker.cjs" });
      const worker = cluster.fork().on("message", message => worker.send(message));`,
    "worker.cjs": `
      ${first}
      process.on("message", message => {
        console.log(message);
        process.channel.unrefCounted();
        if (message === 1) process.send(2);
      });
      process.channel.unrefCounted();
      process.send(1);`,
  });
  expect(await run([`${dir}/primary.cjs`])).toEqual(["1\n2\n", "", 0]);
});

describe.each(["", `require("cluster");`])("the child of a cluster worker is no worker: %s", first => {
  const withFork = `const child = require("child_process").fork(file).on("message", ipc).on("exit", onExit);`;
  const withSpawn = args =>
    `const child = Bun.spawn([process.execPath, ${args}], { cwd: __dirname, stdout: "inherit", ipc }); child.exited.then(onExit);`;

  test.concurrent.each([
    ["fork()", withFork],
    ["Bun.spawn()", withSpawn("file")],
    // On Windows, a package script does not get the channel.
    ...(isWindows ? [] : [["a package script", withSpawn(`"run", "--silent", "start"`)]]),
  ])("%s", async (_, start) => {
    using dir = tempDir("ipc-cluster-child", {
      "package.json": JSON.stringify({ scripts: { start: `"${bunExe()}" child.cjs` } }),
      "primary.cjs": `
        const cluster = require("cluster");
        cluster.setupPrimary({ exec: __dirname + "/worker.cjs" });
        cluster.fork();`,
      "worker.cjs": `
        ${first}
        const file = __dirname + "/child.cjs";
        const ipc = messages => messages.forEach(message => child.send(message));
        const onExit = code => (console.log("exit " + code), process.exit());
        process.on("disconnect", () => process.exit());
        ${start}`,
      "child.cjs": `
        process.on("disconnect", () => {});
        process.once("internalMessage", () => {
          process.once("message", message => {
            console.log([message, ...Object.keys(process.env).filter(name => name.startsWith("BUN_CHANNEL"))].join());
          });
          process.channel.unrefCounted();
        });
        process.send(["waiting", { cmd: "NODE_MARKER" }]);`,
    });
    expect(await run([`${dir}/primary.cjs`])).toEqual(["waiting\nexit 0\n", "", 0]);
  });
});

test.concurrent.each(["parent", "child"])(
  "messages that arrive turns after an immediate of the %s wait",
  async receiver => {
    using dir = tempDir("ipc-pending", {
      "main.cjs": `
      const fs = require("fs");
      const { once } = require("events");
      const side = process.argv[2] ?? "parent";
      const peer = side === "child" ? process : require("child_process").fork(__filename, ["child"]);
      if (side === "${receiver}") {
        peer.once("internalMessage", () => peer.send("go", () => {
          ${blockUntil(`fs.existsSync(__dirname + "/sent")`)}
        }));
        setImmediate(async () => {
          setImmediate(() => peer.send("ping"));
          console.log((await once(peer, "message"))[0]);
          peer.send("last");
          console.log((await once(peer, "message"))[0]);
          peer.on("message", () => {}).send("bye");
        });
      } else {
        peer.on("message", message => {
          if (message === "ping") return peer.send({ cmd: "NODE_MARKER" });
          if (message === "last") return peer.send("last");
          if (message === "bye") return peer.disconnect();
          peer.send("first");
          peer.send("second", () => fs.writeFileSync(__dirname + "/sent", ""));
        });
      }`,
    });
    expect(await run([`${dir}/main.cjs`])).toEqual(["first\nsecond\n", "", 0]);
  },
);

// The waiter thread reaps the child while the parent is busy, and only Linux can be told to use one.
test.concurrent.skipIf(!isLinux)("the last messages wait when the exit is seen before them", async () => {
  using dir = tempDir("ipc-pending", {
    "child.cjs": `process.send("first"); process.send("second");`,
    "main.cjs": `
      const { once } = require("events");
      const { fork, spawn } = require("child_process");
      const child = fork(__dirname + "/child.cjs").on("disconnect", () => console.log("disconnect"));
      ${blockUntil(`!require("fs").existsSync("/proc/" + child.pid)`)}
      // By the time it reaps another process, it has posted the first exit.
      const { pid } = spawn("true", { stdio: "ignore" });
      ${blockUntil(`!require("fs").existsSync("/proc/" + pid)`)}
      (async () => {
        for (let i = 0; i < 2; i++) console.log((await once(child, "message"))[0]);
      })();`,
  });
  const env = { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1", BUN_GARBAGE_COLLECTOR_LEVEL: "0" };
  expect(await run([`${dir}/main.cjs`], env)).toEqual(["first\nsecond\ndisconnect\n", "", 0]);
});
