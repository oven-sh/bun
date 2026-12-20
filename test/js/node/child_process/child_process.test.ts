import { semver, write } from "bun";
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import fs from "fs";
import {
  bunEnv,
  bunExe,
  bunRun,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isPosix,
  isRoot,
  isWindows,
  nodeExe,
  runBunInstall,
  shellExe,
  tempDir,
  tls as tlsCert,
  tmpdirSync,
} from "harness";
import {
  ChildProcess,
  exec,
  execFile,
  execFileSync,
  execSync,
  fork,
  spawn,
  spawnSync,
  type StdioOptions,
} from "node:child_process";
import { getEventListeners, once, setMaxListeners } from "node:events";
import net from "node:net";
import os from "node:os";
import { createInterface } from "node:readline";
import tls from "node:tls";
import { promisify } from "node:util";
import path from "path";
import { npmAtOneMoment } from "../../../_util/npm-at-one-moment";
const debug = process.env.DEBUG ? console.log : () => {};

const originalProcessEnv = process.env;
beforeEach(() => {
  process.env = { ...bunEnv };
  // Github actions might filter these out
  for (const key in process.env) {
    if (key.toUpperCase().startsWith("TLS_")) {
      delete process.env[key];
    }
  }
});

afterAll(() => {
  process.env = originalProcessEnv;
});

function isValidSemver(string: string): boolean {
  const cmp = string.replaceAll("-debug", "").trim();
  const valid = semver.satisfies(cmp, "*");

  if (!valid) {
    console.error(`Invalid semver: ${JSON.stringify(cmp)}`);
  }

  return valid;
}

describe("ChildProcess.spawn()", () => {
  it("should emit `spawn` on spawn", async () => {
    const proc = new ChildProcess();
    const result = await new Promise(resolve => {
      proc.on("spawn", () => {
        resolve(true);
      });
      // @ts-ignore
      proc.spawn({ file: bunExe(), args: [bunExe(), "-v"] });
    });
    expect(result).toBe(true);
  });

  it("should emit `exit` when killed", async () => {
    const proc = new ChildProcess();
    const result = await new Promise(resolve => {
      proc.on("exit", () => {
        resolve(true);
      });
      // @ts-ignore
      proc.spawn({ file: bunExe(), args: [bunExe(), "-v"] });
      proc.kill();
    });
    expect(result).toBe(true);
  });

  // `errors` collects every "error" the child emits, including ones emitted by
  // kill() after the awaited lifecycle events, and is asserted empty.
  it("kill() on a running process returns true and sets .killed", async () => {
    const child = spawn(bunExe(), ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", env: bunEnv });
    const errors: unknown[] = [];
    child.on("error", err => errors.push(err));
    await once(child, "spawn");
    const closed = once(child, "close");
    try {
      expect(child.killed).toBe(false);
      expect(child.kill(0)).toBe(true);
      expect(child.kill()).toBe(true);
      expect(child.killed).toBe(true);
    } finally {
      child.kill("SIGKILL");
    }
    await closed;
    expect(errors).toEqual([]);
  });

  it("kill() after the process has exited returns false and does not set .killed", async () => {
    const child = spawn(bunExe(), ["-e", ""], { stdio: "ignore", env: bunEnv });
    const errors: unknown[] = [];
    child.on("error", err => errors.push(err));
    await once(child, "close");

    expect({
      exitCode: child.exitCode,
      "kill()": child.kill(),
      "kill(0)": child.kill(0),
      "kill('SIGTERM')": child.kill("SIGTERM"),
      killed: child.killed,
      errors,
    }).toEqual({
      exitCode: 0,
      "kill()": false,
      "kill(0)": false,
      "kill('SIGTERM')": false,
      killed: false,
      errors: [],
    });
  });

  it("kill() after the process was killed returns false but .killed stays true", async () => {
    const child = spawn(bunExe(), ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", env: bunEnv });
    const errors: unknown[] = [];
    child.on("error", err => errors.push(err));
    await once(child, "spawn");
    const closed = once(child, "close");
    expect(child.kill()).toBe(true);
    expect(child.killed).toBe(true);
    await closed;

    expect({
      "kill()": child.kill(),
      "kill(0)": child.kill(0),
      killed: child.killed,
      errors,
    }).toEqual({
      "kill()": false,
      "kill(0)": false,
      killed: true,
      errors: [],
    });
  });
});

it("fork() takes the path of a module in a Buffer", async () => {
  using dir = tempDir("fork-buffer", { "child.js": `process.send("from the child", () => process.disconnect());` });
  const modulePath: any = Buffer.from(path.join(String(dir), "child.js"));
  const child = fork(modulePath, [], { execPath: process.execPath, env: bunEnv });
  const [[message], [code]] = await Promise.all([once(child, "message"), once(child, "exit")]);
  expect({ message, code }).toEqual({ message: "from the child", code: 0 });
});

describe("fork() IPC", () => {
  it("routes a NODE_-prefixed cmd from parent to the child's internalMessage", async () => {
    const dir = tmpdirSync();
    const child_path = path.join(dir, "internal-message-fixture.js");
    await write(
      child_path,
      `process.on("message", m => console.log("message:" + JSON.stringify(m)));
       process.on("internalMessage", m => console.log("internalMessage:" + JSON.stringify(m)));
       process.on("disconnect", () => process.exit(0));`,
    );

    const child = fork(child_path, { stdio: ["ignore", "pipe", "inherit", "ipc"] });
    try {
      child.send({ cmd: "NODE_foo" });
      // The prefix only counts at position 0, and must be longer than "NODE_".
      child.send({ cmd: "fooNODE_" });
      child.send({ cmd: "NODE_" });

      let out = "";
      for await (const chunk of child.stdout!) {
        out += chunk;
        if (out.split("\n").length > 3) break;
      }

      expect(out.split("\n").filter(Boolean)).toEqual([
        'internalMessage:{"cmd":"NODE_foo"}',
        'message:{"cmd":"fooNODE_"}',
        'message:{"cmd":"NODE_"}',
      ]);
    } finally {
      if (child.connected) child.disconnect();
      child.kill();
    }
  });

  // libuv maps an inherited stdio slot the parent has closed to /dev/null. Registering a plain
  // inherit instead captured whichever fd was created next: the ipc socketpair's parent end, which the
  // child then held open as its stdin, so the parent's disconnect() never reached it.
  it.skipIf(isWindows)("inherits a closed stdin as /dev/null, so disconnect() still reaches the child", async () => {
    const dir = tmpdirSync();
    await write(
      path.join(dir, "parent.js"),
      `require("fs").closeSync(0);
       const child = require("child_process").fork(require("path").join(__dirname, "child.js"));
       child.on("message", m => { console.log(JSON.stringify(m)); child.disconnect(); });
       child.on("exit", code => console.log("child exit " + code));`,
    );
    await write(
      path.join(dir, "child.js"),
      `const s = require("fs").fstatSync(0);
       process.on("disconnect", () => process.exit(0));
       process.send({ stdin: s.isCharacterDevice() ? "chardev" : s.isSocket() ? "socket" : "other" });`,
    );
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      cwd: dir,
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.split("\n").filter(Boolean), stderr }).toEqual({
      stdout: ['{"stdin":"chardev"}', "child exit 0"],
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  describe("every 'message', then 'disconnect', then 'exit', then 'close'", () => {
    async function eventsOf(env: { LEAVE: string; MESSAGES: number; BUSY: boolean; CHILDREN: number }) {
      using dir = tempDir("fork-event-order", {
        "parent.js": `
          const { readFileSync } = require("node:fs");
          const { LEAVE, MESSAGES, BUSY, CHILDREN } = JSON.parse(process.env.ORDER);
          for (let i = 0; i < CHILDREN; i++) {
            const child = require("node:child_process").fork(__dirname + "/child.js");
            const events = [];
            child.on("message", message => {
              if (message !== "ready") return events.push("message");
              child.send({ leave: LEAVE, messages: MESSAGES });
              // A zombie with one thread left: the channel has ended and the exit has been reported.
              while (BUSY && !/^\\d+ \\(.*\\) Z (?:-?\\d+ ){16}1 /s.test(readFileSync("/proc/" + child.pid + "/stat", "utf8")));
            });
            child.on("disconnect", () => events.push("disconnect"));
            child.on("exit", (code, signal) => events.push("exit " + (signal ?? code)));
            child.on("close", () => console.log([...events, "close"].join(", ")));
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
        env: { ...bunEnv, ORDER: JSON.stringify(env) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout.trim().split("\n"), stderr, exitCode };
    }
    const leaves = ["process.disconnect()", "process.exit()", "SIGKILL"];

    // Node emits 'exit' before 'disconnect' here.
    it.skipIf(!isLinux).concurrent.each(leaves)(
      "when a busy parent finds unread messages, the end of the channel and the exit all waiting: %s",
      async LEAVE => {
        expect(await eventsOf({ LEAVE, MESSAGES: 2, BUSY: true, CHILDREN: 1 })).toEqual({
          stdout: [`message, message, disconnect, exit ${LEAVE === "SIGKILL" ? LEAVE : 0}, close`],
          stderr: "",
          exitCode: 0,
        });
      },
    );

    it.skipIf(!isLinux).concurrent.each(leaves)(
      "when a busy parent finds the end of the channel and the exit both waiting: %s",
      async LEAVE => {
        expect(await eventsOf({ LEAVE, MESSAGES: 0, BUSY: true, CHILDREN: 1 })).toEqual({
          stdout: [`disconnect, exit ${LEAVE === "SIGKILL" ? LEAVE : 0}, close`],
          stderr: "",
          exitCode: 0,
        });
      },
    );

    it.concurrent("when children of an idle parent exit right after their last message", async () => {
      expect(await eventsOf({ LEAVE: "process.exit()", MESSAGES: 1, BUSY: false, CHILDREN: 8 })).toEqual({
        stdout: Array(8).fill("message, disconnect, exit 0, close"),
        stderr: "",
        exitCode: 0,
      });
    });
  });

  describe.skipIf(isWindows)("a send() that the other end never took", () => {
    // Each side logs to stdout. The sender stays busy until the file says that the other end is closed, then sends in the same turn.
    const shared = `
      const fs = require("node:fs");
      const log = line => fs.writeSync(1, line + "\\n");
      const deadline = Date.now() + 120_000;
      const waitFor = file => { while (!fs.existsSync(file)) if (Date.now() > deadline) throw new Error("gave up waiting for " + file); };
      const callback = name => err => log(name + ": " + (err && [err.message, err.code, err.errno, err.syscall].join(", ")));`;
    const parent = (send: string, listensForErrors = true) => `${shared}
      const child = require("node:child_process").fork(__dirname + "/child.js");
      ${listensForErrors ? `child.on("error", err => log("error: " + err.code));` : ""}
      child.on("disconnect", () => log("disconnect"));
      child.on("exit", code => log("exit " + code));
      child.once("message", () => {
        child.send("leave");
        waitFor("left");
        ${send}
        log("sent");
      });`;
    const closes = `
      process.once("disconnect", () => require("node:fs").writeFileSync("left", ""));
      process.once("message", () => process.disconnect());
      process.send("ready");`;
    const EPIPE = "write EPIPE, EPIPE, -32, write";

    async function run(files: Record<string, string>) {
      using dir = tempDir("send-never-taken", files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout.trim().split("\n"), stderr, exitCode };
    }

    it.concurrent("calls each callback once with EPIPE, in order, before 'disconnect'", async () => {
      const files = {
        "parent.js": parent(`for (const name of ["first", "second", "third"]) log(child.send(name, callback(name)));`),
        "child.js": closes,
      };
      expect(await run(files)).toEqual({
        stdout: [
          "true",
          "true",
          "true",
          "sent",
          `first: ${EPIPE}`,
          `second: ${EPIPE}`,
          `third: ${EPIPE}`,
          "disconnect",
          "exit 0",
        ],
        stderr: "",
        exitCode: 0,
      });
    });

    const someWithoutACallback = `child.send("first"); child.send("second", callback("second")); child.send("third");`;

    it.concurrent("emits 'error' for a send() without a callback, in order", async () => {
      const files = { "parent.js": parent(someWithoutACallback), "child.js": closes };
      expect(await run(files)).toEqual({
        stdout: ["sent", "error: EPIPE", `second: ${EPIPE}`, "error: EPIPE", "disconnect", "exit 0"],
        stderr: "",
        exitCode: 0,
      });
    });

    // Node emits it all the same, which ends the program.
    it.concurrent("emits no 'error' for a send() without a callback if nobody listens for it", async () => {
      const files = { "parent.js": parent(someWithoutACallback, false), "child.js": closes };
      expect(await run(files)).toEqual({
        stdout: ["sent", `second: ${EPIPE}`, "disconnect", "exit 0"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent("still answers ERR_IPC_CHANNEL_CLOSED once this side knows that the channel is closed", async () => {
      const files = {
        "parent.js": parent(`child.once("disconnect", () => log(child.send("late", callback("late"))));`),
        "child.js": closes,
      };
      expect(await run(files)).toEqual({
        stdout: ["sent", "disconnect", "false", "late: Channel closed, ERR_IPC_CHANNEL_CLOSED, , ", "exit 0"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent("reports no error for the messages that wait for room in the channel, like Node", async () => {
      const files = {
        "parent.js": parent(`
          child.send(Buffer.alloc(8 << 20, "x").toString(), callback("large"));
          child.send("small", callback("small"));
          child.send("without a callback");
          fs.writeFileSync("go", "");`),
        // Reads nothing more, and exits once the large message is stuck in the channel.
        "child.js": `${shared}
          process.once("message", () => {
            fs.writeFileSync("left", "");
            waitFor("go");
            process.exit(0);
          });
          process.send("ready");`,
      };
      expect(await run(files)).toEqual({
        stdout: ["sent", "large: null", "small: null", "disconnect", "exit 0"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent("reports no error for a message that arrived ahead of one that did not", async () => {
      const files = {
        "parent.js": parent(`
          child.send(Buffer.alloc(4 << 20, "x").toString(), callback("first"));
          child.send("arrives", callback("arrives"));
          child.send(Buffer.alloc(8 << 20, "x").toString(), callback("last"));
          fs.writeFileSync("go", "");`),
        // Reads on once all three wait: beside a reader that keeps up, one write can take 4 MB.
        "child.js": `${shared}
          process.on("message", message => {
            if (message === "leave") {
              fs.writeFileSync("left", "");
              waitFor("go");
            }
            if (message === "arrives") process.exit(0);
          });
          process.send("ready");`,
      };
      expect(await run(files)).toEqual({
        stdout: ["sent", "first: null", "arrives: null", "last: null", "disconnect", "exit 0"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent.each([
      ["a message", `child.send("late", callback("late"));`, `late: ${EPIPE}`],
      ["a handle", `child.send("late", server, callback("late"));`, "late: null"],
    ])("still delivers what the other end sent last, after %s", async (_, send, answer) => {
      const files = {
        "parent.js": `
          const server = require("node:net").createServer().listen(0, "127.0.0.1", () => {
            ${parent(`child.on("message", message => log(message)); ${send}`)}
            child.on("close", () => server.close());
          });`,
        "child.js": `${closes} process.prependOnceListener("message", () => process.send("last words"));`,
      };
      const { stdout, stderr, exitCode } = await run(files);
      expect({ stdout: stdout.sort(), stderr, exitCode }).toEqual({
        stdout: ["disconnect", "exit 0", "last words", answer, "sent"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent.each(["net.Server", "net.Socket", "dgram.Socket"])(
      "calls the callback of a message that carries a %s without an error, like Node, and leaks no descriptor",
      async kind => {
        const files = {
          "parent.js": `
            const net = require("node:net");
            const openDescriptors = () => require("node:fs").readdirSync("/dev/fd").length;
            const before = openDescriptors();
            const withHandle = {
              "net.Server": use => {
                const server = net.createServer().listen(0, "127.0.0.1", () => use(server, () => "listening: " + server.listening, () => server.close()));
              },
              "net.Socket": use => {
                const server = net.createServer(socket => use(socket, () => "handle: " + socket._handle, () => (client.destroy(), server.close())));
                const client = server.listen(0, "127.0.0.1", () => client.connect(server.address().port, "127.0.0.1")) && new net.Socket();
              },
              "dgram.Socket": use => {
                const socket = require("node:dgram").createSocket("udp4");
                socket.bind(0, "127.0.0.1", () => use(socket, () => "port: " + typeof socket.address().port, () => socket.close()));
              },
            }[${JSON.stringify(kind)}];
            withHandle((handle, state, close) => {
              ${parent(`child.send("with a handle", handle, callback("with a handle"));`)}
              child.on("close", () => {
                log(state());
                close();
                setImmediate(function check() {
                  if (openDescriptors() > before) return setImmediate(check);
                  log("descriptors: " + (openDescriptors() - before));
                });
              });
            });`,
          "child.js": closes,
        };
        expect(await run(files)).toEqual({
          stdout: [
            "sent",
            "with a handle: null",
            "disconnect",
            "exit 0",
            { "net.Server": "listening: true", "net.Socket": "handle: null", "dgram.Socket": "port: number" }[kind],
            "descriptors: 0",
          ],
          stderr: "",
          exitCode: 0,
        });
      },
    );

    it.concurrent("gives no answer for a message that is held back until an earlier handle is acked", async () => {
      const files = {
        "parent.js": `
          const server = require("node:net").createServer().listen(0, "127.0.0.1", () => {
            ${parent(`
              child.send("first", callback("first"));
              child.send("second", server, callback("second"));
              child.send("third", callback("third"));`)}
            child.on("close", () => server.close());
          });`,
        "child.js": closes,
      };
      expect(await run(files)).toEqual({
        stdout: ["sent", `first: ${EPIPE}`, "second: null", "disconnect", "exit 0"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent("calls the callbacks of process.send() when the parent has closed the channel", async () => {
      const files = {
        "parent.js": `
          const child = require("node:child_process").fork(__dirname + "/child.js");
          child.once("disconnect", () => require("node:fs").writeFileSync("left", ""));
          child.once("message", () => {
            child.send("go");
            child.disconnect();
          });`,
        "child.js": `${shared}
          process.on("error", err => log("error: " + err.code));
          process.on("disconnect", () => log("disconnect"));
          process.once("message", () => {
            waitFor("left");
            for (const name of ["first", "second"]) log(process.send(name, callback(name)));
            process.send("third");
            log("sent");
          });
          process.send("ready");`,
      };
      expect(await run(files)).toEqual({
        stdout: ["true", "true", "sent", `first: ${EPIPE}`, `second: ${EPIPE}`, "disconnect"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent.each(["json", "advanced"])(
      "calls the callback of the process.send() that opens the channel: %s",
      async serialization => {
        const files = {
          "parent.js": `
            const child = require("node:child_process").fork(__dirname + "/child.js", { serialization: "${serialization}" });
            child.once("disconnect", () => require("node:fs").writeFileSync("left", ""));
            child.disconnect();`,
          "child.js": `${shared}
            waitFor("left");
            process.send("first", callback("first"));`,
        };
        expect(await run(files)).toEqual({ stdout: [`first: ${EPIPE}`], stderr: "", exitCode: 0 });
      },
    );
  });
});

describe("spawn()", () => {
  it.each(["no-such-program", "./no-such-program"])("has Node's message for the missing %s", async file => {
    const [error] = await once(spawn(file), "error");
    expect(error.message).toBe(`spawn ${file} ENOENT`);
    expect(error.stack.split("\n")[0]).toBe(`Error: spawn ${file} ENOENT`);
  });

  it.skipIf(isWindows)("has Node's messages for a file that can't be run", async () => {
    using dir = tempDir("spawn-message", { file: "" });
    const file = path.join(String(dir), "file");
    const [error] = await once(spawn(file), "error");
    expect(error.message).toBe(`spawn ${file} EACCES`);
    expect(() => spawn(path.join(file, "below"))).toThrow(/^spawn ENOTDIR$/);
  });

  it("should spawn a process", () => {
    const child = spawn("bun", ["-v"]);
    expect(!!child).toBe(true);
  });

  // Node's spawn() has no encoding option and ignores unknown option keys.
  // execa passes its own { encoding: "buffer" } option straight to spawn().
  // https://github.com/oven-sh/bun/issues/36049
  it.concurrent.each(["buffer", "utf8", "not-a-real-encoding"])(
    "should ignore options.encoding %j like Node does",
    async encoding => {
      const child = spawn(bunExe(), ["-e", "console.log('hi')"], { env: bunEnv, encoding } as any);
      const chunks: Buffer[] = [];
      child.stdout!.on("data", chunk => chunks.push(chunk));
      await once(child, "close");
      expect(chunks.length).toBeGreaterThan(0);
      for (const chunk of chunks) {
        expect(chunk).toBeInstanceOf(Buffer);
      }
      expect(Buffer.concat(chunks).toString()).toBe("hi\n");
      expect(child.exitCode).toBe(0);
    },
  );

  it("should use cwd from options to search for executables", async () => {
    const tmpdir = tmpdirSync();
    await Promise.all([
      write(
        path.join(tmpdir, "package.json"),
        JSON.stringify({
          name: "foo",
          dependencies: {
            foo: "file:foo-1.2.3.tgz",
          },
        }),
      ),
      fs.promises.cp(path.join(import.meta.dir, "fixtures", "foo-1.2.3.tgz"), path.join(tmpdir, "foo-1.2.3.tgz")),
    ]);
    await runBunInstall(bunEnv, tmpdir);

    console.error({ tmpdir });
    const { exitCode, out } = await new Promise<any>(resolve => {
      const child = spawn("./node_modules/.bin/foo", { cwd: tmpdir, env: bunEnv });
      child.on("exit", async exitCode => {
        const out = await new Response(child.stdout).text();
        resolve({ exitCode, out });
      });
    });
    expect(out).toBe("hello bun!\n");
    expect(exitCode).toBe(0);
  });

  it("should disallow invalid filename", () => {
    // @ts-ignore
    expect(() => spawn(123)).toThrow({
      message: 'The "file" argument must be of type string. Received type number (123)',
      code: "ERR_INVALID_ARG_TYPE",
    });
  });

  it("should allow stdout to be read via Node stream.Readable `data` events", async () => {
    const child = spawn(bunExe(), ["-v"]);
    const result: string = await new Promise(resolve => {
      child.stdout.on("error", e => {
        console.error(e);
      });
      child.stdout.on("data", data => {
        debug(`stdout: ${data}`);
        resolve(data.toString());
      });
      child.stderr.on("data", data => {
        debug(`stderr: ${data}`);
      });
    });
    expect(isValidSemver(result.trim().replace("-debug", ""))).toBe(true);
  });

  it("should allow stdout to be read via .read() API", async () => {
    const child = spawn(bunExe(), ["-v"]);
    const result: string = await new Promise((resolve, reject) => {
      let finalData = "";
      child.stdout.on("error", e => {
        reject(e);
      });
      child.stdout.on("readable", () => {
        let data;

        while ((data = child.stdout.read()) !== null) {
          finalData += data.toString();
        }
        resolve(finalData);
      });
    });
    expect(isValidSemver(result.trim())).toBe(true);
  });

  it("should accept stdio option with 'ignore' for no stdio fds", async () => {
    const child1 = spawn(bunExe(), ["-v"], {
      stdio: "ignore",
    });
    const child2 = spawn(bunExe(), ["-v"], {
      stdio: ["ignore", "ignore", "ignore"],
    });

    expect(!!child1).toBe(true);
    expect(child1.stdin).toBe(null);
    expect(child1.stdout).toBe(null);
    expect(child1.stderr).toBe(null);

    expect(!!child2).toBe(true);
    expect(child2.stdin).toBe(null);
    expect(child2.stdout).toBe(null);
    expect(child2.stderr).toBe(null);
  });

  describe("stdin for non-pipe stdio[0] stays null after exit", () => {
    it.each([
      ["ignore", ["ignore", "ignore", "ignore"]],
      ["inherit", ["inherit", "ignore", "ignore"]],
      ["fd 0", [0, "ignore", "ignore"]],
    ] as const)("spawn stdio[0]=%s", async (_, stdio) => {
      const child: ChildProcess = spawn(bunExe(), ["-e", "0"], { env: bunEnv, stdio: stdio as any });
      await once(child, "close");
      expect(child.stdin).toBe(null);
      expect(child.stdout).toBe(null);
      expect(child.stderr).toBe(null);
    });

    it("fork() default stdio", async () => {
      const dir = tmpdirSync();
      const kid = path.join(dir, "kid.cjs");
      fs.writeFileSync(kid, "process.exit(0)");
      const child = fork(kid, [], { execPath: bunExe(), env: bunEnv });
      await once(child, "close");
      expect(child.stdin).toBe(null);
    });

    it("stdio[0]='pipe' still yields a destroyed Writable after exit", async () => {
      const child = spawn(bunExe(), ["-e", "0"], { env: bunEnv, stdio: ["pipe", "ignore", "ignore"] });
      await once(child, "close");
      expect(child.stdin).not.toBe(null);
      expect(child.stdin!.destroyed).toBe(true);
    });
  });

  it("should allow us to set cwd", async () => {
    const tmpdir = tmpdirSync();
    const result: string = await new Promise(resolve => {
      const child = spawn(bunExe(), ["-e", "console.log(process.cwd())"], { cwd: tmpdir, env: bunEnv });
      child.stdout.on("data", data => {
        resolve(data.toString());
      });
    });
    expect(result.trim()).toBe(tmpdir);
  });

  it("cwd can be a URL of another implementation", () => {
    using dir = tempDir("child-process-cwd-url", {});
    const { href, protocol, hostname, pathname } = Bun.pathToFileURL(String(dir));
    const { stdout } = spawnSync(bunExe(), ["-e", "console.log(process.cwd())"], {
      cwd: { href, protocol, hostname, pathname } as URL,
      env: bunEnv,
      encoding: "utf8",
    });
    expect(stdout.trim()).toBe(String(dir));
  });

  it("should allow us to write to stdin", async () => {
    const result: string = await new Promise(resolve => {
      const child = spawn(bunExe(), ["-e", "process.stdin.pipe(process.stdout)"], { env: bunEnv });
      child.stdin.write("hello");
      child.stdout.on("data", data => {
        resolve(data.toString());
      });
    });
    expect(result.trim()).toBe("hello");
  });

  it.concurrent.each([
    `Object.defineProperty(WriteStream, Symbol.hasInstance, { value: o => Object.getPrototypeOf(o) === WriteStream.prototype })`,
    `WriteStream.prototype = Object.create(WriteStream.prototype)`,
  ])("stdin works after %s", async change => {
    const script = `
      const { spawn } = require("child_process");
      const { WriteStream } = require("fs");
      spawn(process.execPath, ["--version"]).stdin.end();
      ${change};
      const { stdin } = spawn(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { stdio: ["pipe", "inherit", "inherit"] });
      stdin.end(typeof stdin.unref);`;
    expect(await bunRun(["-e", script])).toSpawn("function");
  });

  // The child does not read stdin until the parent tells it to over IPC, so
  // every write past the pipe buffer sits in the parent's sink when end() runs.
  it("stdin.end(cb) and 'finish' wait for the backlog to drain", async () => {
    const child = spawn(
      bunExe(),
      [
        "-e",
        `let n = 0;
         process.on("message", () => {
           process.stdin.on("data", d => { n += d.length; });
           process.stdin.on("end", () => { process.stdout.write(String(n)); process.disconnect(); });
         });`,
      ],
      { env: bunEnv, stdio: ["pipe", "pipe", "pipe", "ipc"] },
    );
    const collect = (stream: NodeJS.ReadableStream) =>
      new Promise<string>(resolve => {
        let out = "";
        stream.on("data", d => (out += d));
        stream.on("end", () => resolve(out));
      });
    const stdout = collect(child.stdout!);
    const stderr = collect(child.stderr!);
    const exited = new Promise<number | null>(resolve => child.on("exit", resolve));

    // Node emits no 'drain' once end() has been called.
    const order: string[] = [];
    const chunk = Buffer.alloc(256 * 1024, 1);
    for (let i = 0; i < 3; i++) child.stdin!.write(chunk);
    child.stdin!.write(chunk, () => order.push("write"));
    child.stdin!.on("drain", () => order.push("drain"));
    child.stdin!.on("finish", () => order.push("finish"));
    const { promise: ended, resolve: onEnd, reject } = Promise.withResolvers<void>();
    child.stdin!.end(() => {
      order.push("end");
      onEnd();
    });
    child.on("exit", code => reject(new Error(`child exited with ${code} before end(cb) ran`)));
    child.send("go");

    await ended;
    expect(await stderr).toBe("");
    expect(await stdout).toBe(String(4 * chunk.length));
    expect(order).toEqual(["write", "end", "finish"]);
    expect(await exited).toBe(0);
  });

  it("should allow us to timeout hanging processes", async () => {
    const child = spawn(shellExe(), ["-c", "sleep", "2"], { timeout: 3 });
    const start = performance.now();
    let end: number;
    await new Promise(resolve => {
      child.on("exit", () => {
        end = performance.now();
        resolve(true);
      });
    });
    expect(end!).toBeDefined();
    expect(end! - start < 2000).toBe(true);
  });

  it.skipIf(isWindows).each([0, 1, 1536, 2048, 2049, 30_000])(
    "delivers a write of %d bytes as one chunk, whether it is there before the first read or not",
    async size => {
      for (const readsLate of [false, true]) {
        using dir = tempDir("one-chunk", { data: Buffer.alloc(size, "x").toString() });
        const child = spawn("sh", ["-c", "cat data; echo written >&2; read _; cat data"], { cwd: String(dir) });
        if (readsLate) await once(child.stderr, "data");
        const chunks: Buffer[] = [];
        child.stdout.on("data", chunk => {
          chunks.push(chunk);
          child.stdin.end("\n");
        });
        if (size === 0) child.stdin.end("\n");
        await once(child, "close");
        expect(chunks.map(chunk => [Buffer.isBuffer(chunk), chunk.toString()])).toEqual(
          size === 0 ? [] : Array(2).fill([true, Buffer.alloc(size, "x").toString()]),
        );
      }
    },
  );

  it("should allow us to set env", async () => {
    async function getChildEnv(env: any): Promise<object> {
      const result: string = await new Promise(resolve => {
        const child = spawn(bunExe(), ["-e", "process.stderr.write(JSON.stringify(process.env))"], { env });
        let text = "";
        child.stderr.setEncoding("utf8").on("data", data => (text += data));
        child.on("close", () => resolve(text));
      });
      return JSON.parse(result);
    }

    // on Windows, there's a set of environment variables which are always set
    if (isWindows) {
      expect(await getChildEnv({ TEST: "test" })).toMatchObject({ TEST: "test" });
      expect(await getChildEnv({})).toMatchObject({});
      expect(await getChildEnv(undefined)).not.toStrictEqual({});
      expect(await getChildEnv(null)).not.toStrictEqual({});
    } else {
      expect(await getChildEnv({ TEST: "test" })).toStrictEqual({ TEST: "test" });
      expect(await getChildEnv({})).toStrictEqual({});
      expect(await getChildEnv(undefined)).toStrictEqual(process.env);
      expect(await getChildEnv(null)).toStrictEqual(process.env);
    }
  });

  it("should allow explicit setting of argv0", async () => {
    var resolve: (_?: any) => void;
    const promise = new Promise<string>(resolve1 => {
      resolve = resolve1;
    });
    process.env.NO_COLOR = "1";
    const node = nodeExe();
    const bun = bunExe();
    const child = spawn(
      node || bun,
      ["-e", "console.log(JSON.stringify([process.argv0, fs.realpathSync(process.argv[0])]))"],
      {
        argv0: bun,
        stdio: ["inherit", "pipe", "inherit"],
        env: bunEnv,
      },
    );
    delete process.env.NO_COLOR;
    let msg = "";

    child.stdout.on("data", data => {
      msg += data.toString();
    });

    child.stdout.on("close", () => {
      resolve(msg);
    });

    const result = await promise;
    expect(JSON.parse(result)).toStrictEqual([bun, fs.realpathSync(node || bun)]);
  });

  it("should allow us to spawn in the default shell", async () => {
    const shellPath: string = await new Promise(resolve => {
      const child = spawn("echo", [isWindows ? "$PSHOME" : "$SHELL"], { shell: true });
      child.stdout.on("data", data => {
        resolve(data.toString().trim());
      });
    });

    // On Windows, the default shell is cmd.exe, which does not support this
    if (isWindows) {
      expect(shellPath).not.toBeEmpty();
    } else {
      expect(fs.existsSync(shellPath), `${shellPath} does not exist`).toBe(true);
    }
  });

  it("should allow us to spawn in a specified shell", async () => {
    const shell = shellExe();
    const shellPath: string = await new Promise(resolve => {
      const child = spawn("echo", [isWindows ? "$PSHOME" : "$SHELL"], { shell });
      child.stdout.on("data", data => {
        resolve(data.toString().trim());
      });
    });
    expect(fs.existsSync(shellPath), `${shellPath} does not exist`).toBe(true);
  });

  it("should spawn a process synchronously", () => {
    const { stdout } = spawnSync("bun", ["-v"], { encoding: "utf8" });
    expect(isValidSemver(stdout.trim())).toBe(true);
  });

  describe("stdio", () => {
    it("ignore", () => {
      const child = spawn(bunExe(), ["-v"], { stdio: "ignore" });
      expect(!!child).toBe(true);
      expect(child.stdout).toBeNull();
      expect(child.stderr).toBeNull();
    });
    it("inherit", () => {
      const child = spawn(bunExe(), ["-v"], { stdio: "inherit" });
      expect(!!child).toBe(true);
      expect(child.stdout).toBeNull();
      expect(child.stderr).toBeNull();
    });
    it("pipe", () => {
      const child = spawn(bunExe(), ["-v"], { stdio: "pipe" });
      expect(!!child).toBe(true);
      expect(child.stdout).not.toBeNull();
      expect(child.stderr).not.toBeNull();
    });
    it("overlapped", () => {
      const child = spawn(bunExe(), ["-v"], { stdio: "overlapped" });
      expect(!!child).toBe(true);
      expect(child.stdout).not.toBeNull();
      expect(child.stderr).not.toBeNull();
    });

    it.skipIf(isWindows)("accepts another subprocess's stdin as a stdio target", async () => {
      // (cat [p1] ; cat [p2]) | cat [p3]
      let p1, p2;
      const p3 = spawn("cat", { stdio: ["pipe", "pipe", "inherit"] });
      try {
        p1 = spawn("cat", { stdio: ["pipe", p3.stdin, "inherit"] });
        p2 = spawn("cat", { stdio: ["pipe", p3.stdin, "inherit"] });

        p3.stdout.setEncoding("utf8");

        const firstChunk = once(p3.stdout, "data");
        p1.stdin.end("hello\n");
        expect((await firstChunk)[0]).toBe("hello\n");

        const secondChunk = once(p3.stdout, "data");
        p2.stdin.end("world\n");
        expect((await secondChunk)[0]).toBe("world\n");

        const thirdChunk = once(p3.stdout, "data");
        p3.stdin.end("foobar\n");
        expect((await thirdChunk)[0]).toBe("foobar\n");
      } finally {
        for (const p of [p1, p2, p3]) p?.kill();
      }
    });

    // The test above passes only because 6-byte writes never fill the buffer.
    const itTodoPosix = isWindows ? it.skip : it.todo;
    itTodoPosix("a child inheriting another subprocess's stdin survives a large write", async () => {
      const size = 4 * 1024 * 1024;
      const dir = tmpdirSync();
      const bigPath = path.join(dir, "big.txt");
      await write(bigPath, Buffer.alloc(size, "x"));

      let writer;
      const p3 = spawn("cat", { stdio: ["pipe", "pipe", "inherit"] });
      try {
        let received = 0;
        p3.stdout.on("data", chunk => (received += chunk.length));

        writer = spawn("cat", [bigPath], { stdio: ["ignore", p3.stdin, "pipe"] });
        let stderr = "";
        writer.stderr.setEncoding("utf8");
        writer.stderr.on("data", chunk => (stderr += chunk));

        const [code] = await once(writer, "close");
        p3.stdin.end();
        await once(p3.stdout, "end");

        expect({ code, stderr, received }).toEqual({ code: 0, stderr: "", received: size });
      } finally {
        for (const p of [writer, p3]) p?.kill();
      }
    });

    // Windows: spawn() rejects a socket handle (EBADF from uv_spawn).
    describe.skipIf(isWindows)("a net.Socket as the child's stdin", () => {
      const size = 200_000;
      const payload = Buffer.alloc(size, "a");
      const countStdin = `let n = 0; process.stdin.on("data", d => (n += d.length)).on("end", () => console.log(n));`;

      // Call this from the listener that receives the socket. Resolves once the child has read to EOF.
      async function handOff(socket: net.Socket) {
        const child = spawn(bunExe(), ["-e", countStdin], { env: bunEnv, stdio: [socket, "pipe", "inherit"] });
        try {
          let stdout = "";
          child.stdout!.setEncoding("utf8").on("data", chunk => (stdout += chunk));
          const [exitCode] = await once(child, "close");
          return { childRead: Number(stdout), parentRead: socket.bytesRead, exitCode };
        } finally {
          socket.destroy();
        }
      }

      it.concurrent("the child reads every byte of an accepted socket", async () => {
        const handedOff = Promise.withResolvers<Awaited<ReturnType<typeof handOff>>>();
        const server = net.createServer(socket => {
          socket.on("error", handedOff.reject);
          handOff(socket).then(handedOff.resolve, handedOff.reject);
        });
        server.on("error", handedOff.reject).listen(0, "127.0.0.1");
        await once(server, "listening");
        const peer = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
        try {
          peer.on("error", handedOff.reject).end(payload);
          expect(await handedOff.promise).toEqual({ childRead: size, parentRead: 0, exitCode: 0 });
        } finally {
          peer.destroy();
          server.close();
        }
      });

      it.concurrent("the child reads every byte of a client socket", async () => {
        const handedOff = Promise.withResolvers<Awaited<ReturnType<typeof handOff>>>();
        const server = net.createServer(peer => peer.on("error", handedOff.reject).end(payload));
        server.on("error", handedOff.reject).listen(0, "127.0.0.1");
        await once(server, "listening");
        try {
          const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1", () =>
            handOff(socket).then(handedOff.resolve, handedOff.reject),
          );
          socket.on("error", handedOff.reject);
          expect(await handedOff.promise).toEqual({ childRead: size, parentRead: 0, exitCode: 0 });
        } finally {
          server.close();
        }
      });

      // Serial: bun:test only kills a timed-out test's child processes when the test is serial.
      it("the parent reads the rest with resume() after the child exits", async () => {
        const done = Promise.withResolvers<{ childRead: number; parentRead: number }>();
        const readFirstChunk = `process.stdin.once("data", d => { console.log(d.length); process.exit(0); });`;
        const server = net.createServer(socket => {
          socket.on("error", done.reject);
          let parentRead = 0;
          const child = spawn(bunExe(), ["-e", readFirstChunk], { env: bunEnv, stdio: [socket, "pipe", "inherit"] });
          let stdout = "";
          child.stdout!.setEncoding("utf8").on("data", chunk => (stdout += chunk));
          child.on("close", () => {
            socket.on("end", () => done.resolve({ childRead: Number(stdout), parentRead }));
            socket.on("data", chunk => (parentRead += chunk.length)).resume();
            peer.end(payload);
          });
        });
        server.on("error", done.reject).listen(0, "127.0.0.1");
        await once(server, "listening");
        const peer = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
        try {
          peer.on("error", done.reject).write("head");
          expect(await done.promise).toEqual({ childRead: 4, parentRead: size });
        } finally {
          peer.destroy();
          server.close();
        }
      });

      // The peer never closes, so a parent that still reads the socket never exits. Serial for the same reason.
      it("the socket doesn't keep the parent alive after the child exits", async () => {
        const parentSource = `
          const net = require("net");
          const { spawn } = require("child_process");
          const server = net.createServer(socket => {
            const child = spawn("sh", ["-c", "exit 0"], { stdio: [socket, "inherit", "inherit"] });
            child.on("close", code => console.log("child closed", code));
            server.close();
          });
          server.listen(0, "127.0.0.1", () => net.connect(server.address().port, "127.0.0.1").unref());
        `;
        await using parent = Bun.spawn({
          cmd: [bunExe(), "-e", parentSource],
          env: bunEnv,
          stdout: "pipe",
          stderr: "inherit",
        });
        const [stdout, exitCode] = await Promise.all([parent.stdout.text(), parent.exited]);
        expect(stdout).toBe("child closed 0\n");
        expect(exitCode).toBe(0);
      });
    });

    it("overlapped string shorthand behaves like pipe", async () => {
      const child = spawn(bunExe(), ["-e", "process.stdin.on('data', d => process.stdout.write('out:' + d))"], {
        env: bunEnv,
        stdio: "overlapped",
      });
      expect(child.stdin).not.toBeNull();
      expect(child.stdout).not.toBeNull();
      expect(child.stderr).not.toBeNull();
      child.stderr!.resume();
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      let out = "";
      const closed = new Promise<number | null>(r => child.on("close", r));
      child.on("error", reject);
      child.on("close", code => reject(new Error(`child closed (${code}) before echoing; out=${JSON.stringify(out)}`)));
      child.stdout!.on("data", d => {
        out += d;
        if (out.includes("\n")) resolve(out);
      });
      child.stdin!.end("hi\n");
      expect(await promise).toBe("out:hi\n");
      expect(await closed).toBe(0);
    });
    it("overlapped string shorthand works with spawnSync", () => {
      const { stdout, status } = spawnSync(bunExe(), ["-e", "console.log('ok')"], {
        env: bunEnv,
        stdio: "overlapped",
        encoding: "utf8",
      });
      expect(stdout).toBe("ok\n");
      expect(status).toBe(0);
    });

    // child_process wraps each extra pipe in net.connect({ fd }), which adopts the descriptor synchronously.
    describe.concurrent("extra pipes (stdio[3+])", () => {
      // The children read with blocking fs.readSync loops. The parent's sockets are under test.
      function spawnWithExtraPipes(script: string, count: number) {
        const child = spawn(bunExe(), ["-e", script], {
          env: bunEnv,
          stdio: ["ignore", "ignore", "inherit", ...Array(count).fill("pipe")],
        });
        return { child, exited: once(child, "exit"), [Symbol.dispose]: () => void child.kill() };
      }
      const readLines = (socket: net.Socket) => createInterface({ input: socket })[Symbol.asyncIterator]();
      const connectionState = ({ connecting, pending, readyState }: net.Socket) => ({
        connecting,
        pending,
        readyState,
      });
      const connected = { connecting: false, pending: false, readyState: "open" };

      // Playwright's --remote-debugging-pipe sends requests to the browser's fd 3 and reads replies from fd 4.
      it("are connected when spawn() returns and carry requests on stdio[3] and replies on stdio[4]", async () => {
        using spawned = spawnWithExtraPipes(
          `const fs = require("fs"), buf = Buffer.alloc(1024);
           for (let n; (n = fs.readSync(3, buf)) > 0; ) fs.writeSync(4, "reply:" + buf.toString("utf8", 0, n) + "\\n");
           fs.writeSync(4, "eof\\n");`,
          2,
        );
        const [requests, replies] = spawned.child.stdio.slice(3) as net.Socket[];
        expect([connectionState(requests), connectionState(replies)]).toEqual([connected, connected]);

        const lines = readLines(replies);
        // Wait for each reply before the next request so the child reads one chunk per write.
        for (const request of ["Target.getTargets", "Browser.close"]) {
          const written = Promise.withResolvers<Error | null>();
          requests.write(request, err => written.resolve(err ?? null));
          expect(await lines.next()).toEqual({ value: "reply:" + request, done: false });
          expect(await written.promise).toBeNull();
        }
        requests.end();
        expect(await lines.next()).toEqual({ value: "eof", done: false });
        expect((await lines.next()).done).toBe(true);
        expect((await spawned.exited)[0]).toBe(0);
      });

      it("carry both directions over a single pipe", async () => {
        using spawned = spawnWithExtraPipes(
          `const fs = require("fs"), buf = Buffer.alloc(1024);
           fs.writeSync(3, "ready\\n");
           for (let n; (n = fs.readSync(3, buf)) > 0; ) {
             const request = buf.toString("utf8", 0, n);
             fs.writeSync(3, "reply:" + request + "\\n");
             if (request === "bye") break;
           }`,
          1,
        );
        const pipe = spawned.child.stdio[3] as net.Socket;
        expect(connectionState(pipe)).toEqual(connected);

        const lines = readLines(pipe);
        expect(await lines.next()).toEqual({ value: "ready", done: false });
        for (const request of ["hello", "bye"]) {
          pipe.write(request);
          expect(await lines.next()).toEqual({ value: "reply:" + request, done: false });
        }
        expect((await spawned.exited)[0]).toBe(0);
      });

      // macOS gives a socket pair 8 KiB, and libuv raises that to 64 KiB.
      it.if(isMacOS || isLinux)("take 64 KiB that the child doesn't read", async () => {
        using spawned = spawnWithExtraPipes(`setInterval(() => {}, 1e9)`, 1);
        const pipe = spawned.child.stdio[3] as net.Socket;
        pipe.write(Buffer.alloc(64 * 1024));
        expect(pipe.writableLength).toBe(0);
      });

      it("deliver a write larger than the pipe buffer", async () => {
        using spawned = spawnWithExtraPipes(
          `const fs = require("fs"), buf = Buffer.alloc(65536);
           let bytes = 0;
           for (let n; (n = fs.readSync(3, buf)) > 0; ) bytes += n;
           fs.writeSync(4, bytes + "\\n");`,
          2,
        );
        const [input, output] = spawned.child.stdio.slice(3) as net.Socket[];
        const lines = readLines(output);
        const size = 1024 * 1024;
        const written = Promise.withResolvers<Error | null>();
        input.write(Buffer.alloc(size, "x"), err => written.resolve(err ?? null));
        input.end();
        expect(await lines.next()).toEqual({ value: String(size), done: false });
        expect(await written.promise).toBeNull();
        expect((await spawned.exited)[0]).toBe(0);
      });
    });

    describe("a socket as a stdio entry", () => {
      // Both ends of an established loopback connection: the socket `connect` returns and the one `server`
      // accepts for it.
      async function bothEnds(server: net.Server, connect: (port: number) => net.Socket) {
        const secure = server instanceof tls.Server;
        const sockets: net.Socket[] = [];
        const ends = {
          sockets,
          [Symbol.dispose]() {
            for (const socket of sockets) socket.destroy();
            server.close();
          },
        };
        try {
          server.listen(0, "127.0.0.1");
          await once(server, "listening");
          const connected = connect((server.address() as net.AddressInfo).port);
          sockets.push(connected);
          const [[accepted]] = await Promise.all([
            once(server, secure ? "secureConnection" : "connection"),
            once(connected, secure ? "secureConnect" : "connect"),
          ]);
          sockets.push(accepted);
          return ends;
        } catch (error) {
          ends[Symbol.dispose]();
          throw error;
        }
      }

      // The descriptor under a TLS session carries TLS records: a child that reads it gets ciphertext, and
      // what a child writes to it reaches the peer as a broken record. Node throws the same error.
      // The message names the socket's class and nothing more: an inspected TLSSocket reaches the key and
      // the passphrase of its server or of its connect options.
      it("rejects a tls.TLSSocket", async () => {
        using ends = await bothEnds(tls.createServer(tlsCert), port =>
          tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false }),
        );
        const rejection = expect.objectContaining({
          name: "TypeError",
          code: "ERR_INVALID_ARG_VALUE",
          message: "The argument 'stdio' is invalid. Received '[TLSSocket]'",
        });
        for (const socket of ends.sockets) {
          for (const stdio of [
            [socket, "ignore", "ignore"],
            ["ignore", socket, "ignore"],
          ] satisfies StdioOptions[]) {
            const options = { env: bunEnv, stdio };
            expect(() => spawn(bunExe(), ["-e", ""], options)).toThrow(rejection);
            expect(() => spawnSync(bunExe(), ["-e", ""], options)).toThrow(rejection);
          }
        }
      });

      // Windows cannot give a child a socket as stdio: node throws ENOTSUP, Bun throws EBADF.
      it.skipIf(isWindows)("accepts a net.Socket", async () => {
        using ends = await bothEnds(net.createServer(), port => net.connect(port, "127.0.0.1"));
        const closed = ends.sockets.map(socket =>
          once(spawn(bunExe(), ["-e", ""], { env: bunEnv, stdio: [socket, "ignore", "inherit"] }), "close"),
        );
        expect(await Promise.all(closed)).toEqual([
          [0, null],
          [0, null],
        ]);
      });
    });
  });

  it.skipIf(isWindows)(
    "stdin write failure (EPIPE) emits 'error' and destroys even with a write callback",
    async () => {
      // Child closes its own stdin fd, signals ready on stdout, then stays alive.
      const child = spawn(
        bunExe(),
        ["-e", `require("fs").closeSync(0); process.stdout.write("ready\\n"); setInterval(() => {}, 1e5);`],
        { env: bunEnv, stdio: ["pipe", "pipe", "ignore"] },
      );
      try {
        await new Promise<void>((resolve, reject) => {
          child.on("error", reject);
          child.on("exit", () => reject(new Error("child exited before ready")));
          child.stdout!.once("data", () => resolve());
        });
        child.removeAllListeners("error");
        child.removeAllListeners("exit");

        const errEv = Promise.withResolvers<any>();
        const cb1 = Promise.withResolvers<any>();
        child.stdin!.on("error", e => errEv.resolve(e));
        child.stdin!.write(Buffer.alloc(65536, 0x41), e => cb1.resolve(e));

        const [cb1Err, errEvErr] = await Promise.all([cb1.promise, errEv.promise]);

        // Node names the syscall "write" even though the stdio pipe is a
        // socketpair underneath.
        expect({
          cb1: cb1Err?.code,
          errEv: errEvErr?.code,
          syscall: errEvErr?.syscall,
          destroyed: child.stdin!.destroyed,
          writable: child.stdin!.writable,
        }).toEqual({
          cb1: "EPIPE",
          errEv: "EPIPE",
          syscall: "write",
          destroyed: true,
          writable: false,
        });

        const cb2 = Promise.withResolvers<any>();
        const r2 = child.stdin!.write("more-bytes", e => cb2.resolve(e));
        const cb2Err = await cb2.promise;

        expect({ r2, cb2: cb2Err?.code }).toEqual({ r2: false, cb2: "ERR_STREAM_DESTROYED" });
      } finally {
        child.kill("SIGKILL");
      }
    },
  );

  it.skipIf(isWindows)("stdin write to a child that exits before draining it fails with EPIPE", async () => {
    // The child exits with most of the 16 MiB (more than any socket buffer
    // holds) unread. Whether the kernel fails the next send or the exit handler
    // settles the pending write first, the stream reports EPIPE from "write".
    const child = spawn(bunExe(), ["-e", `require("fs").readSync(0, Buffer.alloc(1)); process.exit(0);`], {
      env: bunEnv,
      stdio: ["pipe", "ignore", "ignore"],
    });
    const closed = new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", () => resolve());
    });
    // A stream emits "error" before "close", so a close without an error rejects.
    const stdinError = new Promise<any>((resolve, reject) => {
      child.stdin!.on("error", resolve);
      child.stdin!.on("close", () => reject(new Error("stdin closed without an error")));
    });
    child.stdin!.end(Buffer.alloc(16 * 1024 * 1024, 0x61));
    const [err] = await Promise.all([stdinError, closed]);
    expect({ code: err.code, syscall: err.syscall, errno: err.errno }).toEqual({
      code: "EPIPE",
      syscall: "write",
      errno: -os.constants.errno.EPIPE,
    });
  });
});

// What fails is an assertion.
it.skipIf(isWindows || !(isASAN || isDebug))(
  "a listener can exit while the end of a pipe is being reported",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const child = require("child_process").spawn("cat", { stdio: ["pipe", "pipe", "ignore"] });
       child.stdout.once("data", () => child.stdin.end()).on("close", () => process.exit(7));
       child.stdin.write("x");`,
      ],
      env: { ...bunEnv, BUN_DESTRUCT_VM_ON_EXIT: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 7 });
  },
);

describe("execFile()", () => {
  it("should execute a file", async () => {
    const result: Buffer = await new Promise((resolve, reject) => {
      execFile(bunExe(), ["-v"], { encoding: "buffer" }, (error, stdout, stderr) => {
        if (error) {
          reject(error);
        }
        resolve(stdout);
      });
    });
    expect(isValidSemver(result.toString().trim())).toBe(true);
  });
});

describe("exec()", () => {
  it("should execute a command in a shell", async () => {
    const result: Buffer = await new Promise((resolve, reject) => {
      exec("bun -v", { encoding: "buffer" }, (error, stdout, stderr) => {
        if (error) {
          reject(error);
        }
        resolve(stdout);
      });
    });
    expect(isValidSemver(result.toString().trim())).toBe(true);
  });

  it("should return an object w/ stdout and stderr when promisified", async () => {
    const result = await promisify(exec)("bun -v");
    expect(typeof result).toBe("object");
    expect(typeof result.stdout).toBe("string");
    expect(typeof result.stderr).toBe("string");

    const { stdout, stderr } = result;
    expect(isValidSemver(stdout.trim())).toBe(true);
    expect(stderr.trim()).toBe("");
  });
});

describe("spawnSync()", () => {
  it.skipIf(isWindows).each([{}, { input: "" }, { input: Buffer.alloc(0) }])(
    "stdin is a pipe that has ended: %j",
    options => {
      const source = `const fs = require("fs"); console.log(fs.fstatSync(0).isSocket(), fs.readFileSync(0).length)`;
      expect(spawnSync(bunExe(), ["-e", source], { ...options, env: bunEnv, encoding: "utf8" }).stdout).toBe(
        "true 0\n",
      );
    },
  );

  it("should spawn a process synchronously", () => {
    const { stdout } = spawnSync("bun", ["-v"], { encoding: "utf8" });
    expect(isValidSemver(stdout.trim())).toBe(true);
  });

  it.if(isLinux)("detached: true starts the child in a new process group", () => {
    // /proc/self/stat field 5 is pgrp; parse after the last ')' since comm may contain spaces.
    const pgrp = (stat: string) => stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2];
    const childPgid = (detached: boolean) =>
      pgrp(spawnSync("cat", ["/proc/self/stat"], { detached, encoding: "utf8" } as { encoding: "utf8" }).stdout);
    const parentPgid = pgrp(fs.readFileSync("/proc/self/stat", "utf8"));

    expect(parentPgid).toMatch(/^\d+$/);
    expect(childPgid(false)).toBe(parentPgid);
    const detachedPgid = childPgid(true);
    expect(detachedPgid).toMatch(/^\d+$/);
    expect(detachedPgid).not.toBe(parentPgid);
  });

  it.skipIf(isWindows)("drains piped stdio to EOF after the direct child exits", () => {
    // Node.js documents spawnSync as not returning until the child process has
    // fully closed, i.e. every pipe has been read to EOF even when a grandchild
    // that inherited the pipe is still writing after the direct child exited.
    const cmd = ["-c", `printf A; printf C >&2; ( sleep 0.3; printf B; printf D >&2 ) & exit 0`];
    const { stdout, stderr, status, signal } = spawnSync("/bin/sh", cmd, { stdio: ["ignore", "pipe", "pipe"] });
    expect({ stdout: String(stdout), stderr: String(stderr), status, signal }).toEqual({
      stdout: "AB",
      stderr: "CD",
      status: 0,
      signal: null,
    });
  });
});

describe("execFileSync()", () => {
  it("should execute a file synchronously", () => {
    const result = execFileSync(bunExe(), ["-v"], { encoding: "utf8", env: process.env });
    expect(isValidSemver(result.trim())).toBe(true);
  });

  it("should allow us to pass input to the command", () => {
    const result = execFileSync("node", [import.meta.dir + "/spawned-child.js", "STDIN"], {
      input: "hello world!",
      encoding: "utf8",
      env: process.env,
    });
    expect(result.trim()).toBe("data: hello world!");
  });

  // chcp.com is a PE executable with a .com extension and no .exe sibling.
  // child_process always passes an env object, so the lookup runs in Bun's
  // which, and it has to accept the extension as spelled. A PE
  // named by path runs whatever its extension, as CreateProcessW only reads
  // the file header.
  it.if(isWindows)("runs a .com executable by absolute path or bare name", () => {
    const chcp = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "chcp.com");
    expect(chcp).toContain("\\");
    using dir = tempDir("child-process-com", {});
    const custom = path.join(String(dir), "chcp-copy.bin");
    fs.copyFileSync(chcp, custom);
    const run = (file: string) => execFileSync(file, [], { encoding: "utf8" }).trim();
    // The label is localized ("Active code page", "Aktive Codepage", ...).
    // Only the number is stable.
    const codePage = expect.stringMatching(/\d+$/);
    expect({
      absolute: run(chcp),
      bare: run("chcp"),
      spelled: run("chcp.com"),
      custom_extension: run(custom),
    }).toEqual({
      absolute: codePage,
      bare: codePage,
      spelled: codePage,
      custom_extension: codePage,
    });
  });
});

describe("execSync()", () => {
  it("should execute a command in the shell synchronously", () => {
    const result = execSync(bunExe() + " -v", { encoding: "utf8", env: bunEnv });
    expect(isValidSemver(result.trim())).toBe(true);
  });
});

it("should call close and exit before process exits", async () => {
  const proc = Bun.spawn({
    cmd: [bunExe(), path.join("fixtures", "child-process-exit-event.js")],
    cwd: import.meta.dir,
    env: bunEnv,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "inherit",
  });
  const data = await proc.stdout.text();
  expect(data).toContain("closeHandler called");
  expect(data).toContain("exithHandler called");
  expect(await proc.exited).toBe(0);
});

it("it accepts stdio passthrough", async () => {
  const package_dir = tmpdirSync();

  await fs.promises.writeFile(
    path.join(package_dir, "package.json"),
    JSON.stringify({
      "name": "npm-run-all-test",
      "version": "1.0.0",
      "type": "module",
      "scripts": {
        "all": "run-p echo-hello echo-world",
        "echo-hello": "echo hello",
        "echo-world": "echo world",
      },
      "devDependencies": {
        "npm-run-all": "4.1.5",
      },
    }),
  );

  await using installProc = Bun.spawn({
    cmd: [bunExe(), "install"],
    cwd: package_dir,
    stdio: ["inherit", "pipe", "pipe"],
    env: { ...bunEnv, ...npmAtOneMoment() },
  });
  const [installStderr, installExitCode] = await Promise.all([installProc.stderr.text(), installProc.exited]);
  if (installExitCode !== 0) {
    throw new Error(`bun install failed with exit code ${installExitCode}:\n${installStderr}`);
  }

  await using runProc = Bun.spawn({
    cmd: [bunExe(), "--bun", "run", "all"],
    cwd: package_dir,
    stdio: ["ignore", "pipe", "pipe"],
    env: bunEnv,
  });
  const [err, out, exitCode] = await Promise.all([runProc.stderr.text(), runProc.stdout.text(), runProc.exited]);
  try {
    // This command outputs in either `["hello", "world"]` or `["world", "hello"]` order.
    expect([err.split("\n")[0], ...err.split("\n").slice(1, -1).sort(), err.split("\n").at(-1)]).toEqual([
      "$ run-p echo-hello echo-world",
      "$ echo hello",
      "$ echo world",
      "",
    ]);
    expect(out.split("\n").slice(0, -1).sort()).toStrictEqual(["hello", "world"].sort());
    expect(exitCode).toBe(0);
  } catch (e) {
    console.error({ exitCode, err, out });
    throw e;
  }
}, 30_000);

it.if(!isWindows)("spawnSync correctly reports signal codes", () => {
  const trapCode = `
    process.kill(process.pid, "SIGTRAP");
  `;

  // The child dies via SIG_DFL, which dumps core; the coredump upload CI lane
  // flags a leftover core file as a failure, so turn it off in a shell wrapper.
  const { signal } = spawnSync("/bin/sh", ["-c", `ulimit -c 0 && exec "$@"`, "--", bunExe(), "-e", trapCode], {
    env: bunEnv,
  });

  expect(signal).toBe("SIGTRAP");
});

// Signal numbers differ between Linux and macOS (SIGUSR1 is 10 on Linux and 30
// on macOS), and SIGSTKFLT exists only on Linux. The reported name must be the
// OS's name for the number the child died from, as in node.
const platformSignals = (["SIGUSR1", "SIGUSR2", "SIGSTKFLT"] as const).filter(name => name in os.constants.signals);

describe.skipIf(!isPosix)("exit signals are named with the OS's own numbering", () => {
  it.concurrent.each(platformSignals)("child.kill(%s) exits with that signal", async name => {
    const child = spawn("sleep", ["1000"], { stdio: "ignore" });
    try {
      await once(child, "spawn");
      const exit = once(child, "exit");
      expect(child.kill(name)).toBe(true);
      expect(await exit).toEqual([null, name]);
      expect(child.signalCode).toBe(name);
    } finally {
      child.kill("SIGKILL");
    }
  });

  it.concurrent.each(platformSignals)("spawnSync({ killSignal: %s }) reports that signal", name => {
    const { status, signal } = spawnSync("sleep", ["1000"], { stdio: "ignore", timeout: 1, killSignal: name });
    expect({ status, signal }).toEqual({ status: null, signal: name });
  });
});

describe.skipIf(!isWindows)("a signal that Windows can't send", () => {
  const idle = ["-e", "setTimeout(() => {}, 30_000)"];

  it("spawnSync({ killSignal }) ends the process", () => {
    const options = { env: bunEnv, stdio: "ignore", timeout: 1, killSignal: "SIGHUP" } as const;
    expect(spawnSync(bunExe(), idle, options)).toMatchObject({
      status: null,
      signal: "SIGKILL",
      error: { code: "ETIMEDOUT" },
    });
  });

  it("child.kill('SIGWINCH') throws", async () => {
    const child = spawn(bunExe(), idle, { env: bunEnv, stdio: "ignore" }).on("error", () => {});
    expect(() => child.kill("SIGWINCH")).toThrow(expect.objectContaining({ code: "ENOSYS", syscall: "kill" }));
    child.kill("SIGBREAK");
    expect(await once(child, "exit")).toEqual([null, "SIGKILL"]);
  });
});

// A Linux real-time signal has no name. Bun.spawn reports it as its number, but
// node:child_process has only names, and it reports this death exactly as node
// does (v26.3.0): 'exit' and 'close' get (0, null) because libuv's exit status
// of a signaled process is 0, and spawnSync gives `signal: ""`.
describe.skipIf(!isLinux)("an exit signal with no name is reported as node reports it", () => {
  it.concurrent.each([40, 64])("spawn: 'exit' and 'close' after signal %d", async signal => {
    const child = spawn("sh", ["-c", `kill -${signal} $$`], { stdio: "ignore" });
    const [exit, close] = await Promise.all([once(child, "exit"), once(child, "close")]);
    expect({ exit, close, exitCode: child.exitCode, signalCode: child.signalCode }).toEqual({
      exit: [0, null],
      close: [0, null],
      exitCode: 0,
      signalCode: null,
    });
  });

  it.concurrent.each([40, 64])("spawnSync: signal after signal %d", signal => {
    const { status, signal: reported } = spawnSync("sh", ["-c", `kill -${signal} $$`], { stdio: "ignore" });
    expect({ status, signal: reported as string | null }).toEqual({ status: null, signal: "" });
  });
});

it("spawnSync(does-not-exist)", () => {
  const x = spawnSync("does-not-exist");
  expect((x.error as NodeJS.ErrnoException | undefined)?.code).toEqual("ENOENT");
  expect((x.error as NodeJS.ErrnoException).path).toEqual("does-not-exist");
  // The rest of the result is what node returns when the process could not be spawned.
  expect({
    status: x.status,
    signal: x.signal,
    output: x.output,
    pid: x.pid,
    stdout: x.stdout,
    stderr: x.stderr,
  }).toEqual<unknown>({
    status: null,
    signal: null,
    output: null,
    pid: 0,
    stdout: undefined,
    stderr: undefined,
  });
});

// https://github.com/oven-sh/bun/issues/32067
// Darwin's posix_spawn file actions reject any fd number >= OPEN_MAX (10240)
// with EBADF at registration time, before checking whether the fd is open.
// Bun used to swallow that error and spawn anyway with the action silently
// dropped, so the child ran with closed stdio and looked like a successful
// run that produced no output. The spawn must fail with EBADF, matching
// node. On other POSIX platforms the child-side dup2 of an fd that is not
// open fails with EBADF, so the observable behavior is the same.
it.if(!isWindows)("spawn with an fd number at Darwin OPEN_MAX in stdio reports EBADF", () => {
  // Precondition: fd 10240 is not open in this process, so the fd is
  // invalid on every platform (on Darwin it is invalid by number alone).
  expect(() => fs.fstatSync(10240)).toThrow();

  const r = spawnSync("echo", ["hi"], { stdio: ["ignore", "pipe", "pipe", 10240] });
  expect({
    status: r.status ?? null,
    stdout: r.stdout?.toString() ?? null,
    error: (r.error as NodeJS.ErrnoException | undefined)?.code ?? null,
  }).toEqual<unknown>({ status: null, stdout: null, error: "EBADF" });

  // Async spawn throws synchronously: EBADF is not in node's delayed-error
  // list (EACCES/EAGAIN/EMFILE/ENFILE/ENOENT), so node throws here too.
  let asyncCode: string | undefined;
  try {
    spawn("echo", ["hi"], { stdio: ["ignore", "pipe", "pipe", 10240] });
  } catch (err: any) {
    asyncCode = err.code;
  }
  expect(asyncCode).toBe("EBADF");
});

// https://github.com/oven-sh/bun/issues/32067
// The fd-pressure variant of the case above: with more than 10240 fds open,
// freshly created stdio pipes get numbers past OPEN_MAX. Linux has no such
// cap, so spawning must keep working. The test is Linux-only because default
// macOS installs cap RLIMIT_NOFILE at kern.maxfilesperproc = 10240, which
// makes it impossible to open this many fds there (the Darwin EBADF surface
// is covered by the test above, which needs no fd pressure).
it.if(isLinux)("spawn still works with more than 10240 fds open", async () => {
  const script = /* js */ `
      const fs = require("fs");
      const { spawn, spawnSync } = require("child_process");

      let opened = 0;
      let setup = "ok";
      try {
        for (; opened < 11000; opened++) fs.openSync("/dev/null", "r");
      } catch (err) {
        setup = err.code + " after " + opened + " fds";
      }

      const r = spawnSync("echo", ["hi"], { stdio: ["ignore", "pipe", "pipe"] });
      const sync = {
        status: r.status ?? null,
        stdout: r.stdout?.toString() ?? null,
        error: r.error?.code ?? null,
      };

      let asyncResult;
      try {
        const child = spawn("echo", ["hi"], { stdio: ["ignore", "pipe", "pipe"] });
        asyncResult = await new Promise(resolve => {
          child.on("error", err => resolve({ outcome: "error-event", code: err.code }));
          child.on("exit", code => resolve({ outcome: "exit", code }));
        });
      } catch (err) {
        asyncResult = { outcome: "throw", code: err.code };
      }

      console.log(JSON.stringify({ setup, sync, async: asyncResult }));
    `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  let result: any;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw new Error(`child did not produce a result; stdout: ${JSON.stringify(stdout)} stderr: ${stderr}`);
  }

  expect(result).toEqual({
    setup: "ok",
    sync: { status: 0, stdout: "hi\n", error: null },
    async: { outcome: "exit", code: 0 },
  });
  expect(exitCode).toBe(0);
});

// Extra-stdio "pipe" slots are wrapped in net.Socket by child_process, which
// hands the fd to usockets. The Subprocess's stdio_pipes slot must be
// downgraded from OwnedFd to UnownedFd so that when the JS Subprocess is
// GC'd, finalize_streams does not close the fd a second time (EBADF, or
// worse, closing a reused fd number). Before the fix, Fd::close()'s
// debug_assert!(err.is_none()) panicked under debug_assertions builds.
it("extra stdio pipes are not double-closed on GC", async () => {
  // Run in a subprocess so GC/finalize timing is isolated from the test
  // runner's own state, and so the assert abort surfaces as a non-zero
  // exit rather than taking the whole test runner down.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { spawn } = require("node:child_process");
        async function once() {
          const child = spawn(process.execPath, ["-e", ""], {
            stdio: ["ignore", "ignore", "ignore", "pipe", "pipe", "pipe"],
          });
          const sockets = child.stdio.slice(3);
          if (sockets.length !== 3) throw new Error("expected 3 extra sockets");
          await new Promise(r => child.on("exit", r));
          for (const s of sockets) s.destroy();
          await new Promise(r => setTimeout(r, 10));
        }
        for (let i = 0; i < 20; i++) {
          await once();
          Bun.gc(true);
          await new Promise(r => setTimeout(r, 0));
          Bun.gc(true);
        }
        console.log("OK");
      `,
    ],
    env: { ...bunEnv, BUN_GARBAGE_COLLECTOR_LEVEL: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "OK", stderr: "", exitCode: 0 });
});

// Windows: the extra "pipe" slots are HANDLE values that child_process wraps
// in net.Sockets (net.connect({fd})); each socket closes its handle. The
// Subprocess used to keep its own pipe on the same HANDLE and close the
// value again when it was GC'd. Windows reuses a closed handle value at once,
// so that second close destroyed whatever owned the value by then (here the
// files opened right after the sockets closed, in the crash reports a worker
// thread's handle). test/js/bun/spawn/spawn.test.ts pins the exact handle
// value down; this checks the child_process wiring on top of it.
it.if(isWindows)("extra stdio 'pipe' sockets deliver data and GC of the ChildProcess closes nothing else", async () => {
  const fixture = /* js */ `
    const { spawn } = require("node:child_process");
    const fs = require("node:fs");

    // The ChildProcess is unreachable once this returns; only the files
    // opened into the freed handle values are kept.
    async function spawnAndReadThenOpenFiles(files) {
      const child = spawn(
        process.execPath,
        ["-e", "const fs = require('fs'); for (const fd of [3, 4, 5]) fs.writeSync(fd, 'fd' + fd);"],
        { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe", "pipe"] },
      );
      const sockets = child.stdio.slice(3);
      if (sockets.length !== 3 || sockets.some(s => s == null)) throw new Error("expected 3 extra sockets");
      // Each socket closes on the EOF it sees once the child exits.
      const received = sockets.map(socket => {
        let data = "";
        socket.on("data", chunk => (data += chunk));
        return new Promise(resolve => socket.once("close", () => resolve(data)));
      });
      await new Promise(resolve => child.once("exit", resolve));
      const data = await Promise.all(received);
      if (data.join(",") !== "fd3,fd4,fd5") throw new Error("bad data: " + JSON.stringify(data));
      for (let i = 0; i < 32; i++) files.push(fs.openSync(process.execPath, "r"));
    }

    const files = [];
    for (let round = 0; round < 3; round++) {
      await spawnAndReadThenOpenFiles(files);
      Bun.gc(true);
      await Bun.sleep(0);
    }
    for (let i = 0; i < 4; i++) {
      Bun.gc(true);
      await Bun.sleep(0);
    }
    let dead = 0;
    for (const fd of files) {
      try {
        fs.fstatSync(fd);
      } catch {
        dead++;
      }
    }
    if (dead) throw new Error("GC of the ChildProcess closed " + dead + " unrelated handles");
    console.log("OK");
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: { ...bunEnv, BUN_GARBAGE_COLLECTOR_LEVEL: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "OK", stderr: "", exitCode: 0 });
});

// For fd 0-2, "ignore" opens /dev/null. For fd >= 3, Node leaves the fd
// closed; Bun used to open /dev/null on the slot, so children probing
// "is fd N open?" observed a different answer than under Node.
it.if(!isWindows)("stdio[i] = 'ignore' for i >= 3 leaves the fd closed in the child", async () => {
  // Portable open/closed probe via shell redirection: redirecting a closed
  // fd fails with EBADF. Uses "true" (not ":") because redirection errors on
  // POSIX special built-ins abort the shell.
  const probe = `
for fd in 0 3 4 5; do
  if { true >&$fd; } 2>/dev/null || { true <&$fd; } 2>/dev/null; then
    echo "fd$fd=OPEN"
  else
    echo "fd$fd=CLOSED"
  fi
done
`;

  // fd 3 and 4 are ignored; fd 5 is a pipe so the close-range floor is
  // above the ignored slots and cannot mask the bug.
  const stdio = ["ignore", "pipe", "pipe", "ignore", "ignore", "pipe"] as const;
  const expected = ["fd0=OPEN", "fd3=CLOSED", "fd4=CLOSED", "fd5=OPEN"];

  const sync = spawnSync("sh", ["-c", probe], { stdio: [...stdio], env: bunEnv });
  expect(sync.stderr?.toString()).toBe("");
  expect(sync.stdout?.toString().trim().split("\n")).toEqual(expected);
  expect(sync.status).toBe(0);

  // Async spawn goes through the same native path.
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const child = spawn("sh", ["-c", probe], { stdio: [...stdio], env: bunEnv });
  let out = "";
  child.stdout!.on("data", d => (out += d));
  child.on("error", reject);
  child.on("close", () => resolve(out));
  const asyncOut = await promise;
  expect(asyncOut.trim().split("\n")).toEqual(expected);
});

describe("uid/gid options", () => {
  // 65534 is "nobody" on every Linux distro and on macOS.
  const NOBODY = 65534;

  it.skipIf(isWindows || !isRoot)("spawnSync applies uid/gid and drops supplementary groups", () => {
    const both = spawnSync("id", [], { uid: NOBODY, gid: NOBODY, encoding: "utf8" });
    expect(both.error).toBeUndefined();
    expect(both.stdout).toContain(`uid=${NOBODY}`);
    expect(both.stdout).toContain(`gid=${NOBODY}`);

    // libuv (and Node) call setgroups(0, NULL) before setgid/setuid, so the
    // child must not retain root's supplementary group 0.
    const groups = spawnSync("id", ["-G"], { uid: NOBODY, gid: NOBODY, encoding: "utf8" });
    expect(groups.error).toBeUndefined();
    expect(groups.stdout.trim()).toBe(`${NOBODY}`);

    const gidOnly = spawnSync("id", [], { gid: NOBODY, encoding: "utf8" });
    expect(gidOnly.error).toBeUndefined();
    expect(gidOnly.stdout).toContain("uid=0");
    expect(gidOnly.stdout).toContain(`gid=${NOBODY}`);
  });

  it.skipIf(isWindows || !isRoot)("spawn applies uid/gid (async)", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<{ out: string; code: number | null }>();
    const child = spawn("id", ["-u"], { uid: NOBODY, gid: NOBODY });
    let out = "";
    child.stdout.on("data", d => (out += d));
    child.on("error", reject);
    child.on("close", code => resolve({ out, code }));
    const { out: stdout, code } = await promise;
    expect(stdout.trim()).toBe(`${NOBODY}`);
    expect(code).toBe(0);
  });

  it.skipIf(isWindows || isRoot)("spawn with a uid the process cannot set throws EPERM synchronously", () => {
    // Node defers only EACCES/EAGAIN/EMFILE/ENFILE/ENOENT to the 'error'
    // event; EPERM is thrown synchronously from spawn().
    let thrown: any;
    try {
      spawn("id", [], { uid: 0 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown?.code).toBe("EPERM");
    expect(thrown?.errno).toBe(-1);
    expect(thrown?.syscall).toBe("spawn");

    const r = spawnSync("id", [], { uid: 0, encoding: "utf8" });
    expect((r.error as NodeJS.ErrnoException | undefined)?.code).toBe("EPERM");
    expect((r.error as NodeJS.ErrnoException | undefined)?.errno).toBe(-1);
    expect((r.error as NodeJS.ErrnoException | undefined)?.syscall).toBe("spawnSync id");
    expect(r.stdout == null).toBe(true);
  });

  it.skipIf(isWindows || !isRoot)("spawn reports EPERM after dropping privileges", async () => {
    const fixture = `const cp = require("node:child_process");
let thrown = null;
try { cp.spawn("id", [], { uid: 0 }); } catch (e) { thrown = e; }
const r = cp.spawnSync("id", [], { uid: 0 });
console.log(JSON.stringify({ uid: process.getuid(), threwCode: thrown?.code, threwErrno: thrown?.errno, threwSyscall: thrown?.syscall, syncCode: r.error?.code, gotStdout: r.stdout != null }));`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      // The de-privileged child re-spawns from its cwd, so the cwd must be
      // traversable by uid 65534 (the harness tmpdir is mode 0700, root-owned).
      cwd: "/",
      uid: NOBODY,
      gid: NOBODY,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ result: JSON.parse(stdout), exitCode }).toEqual({
      result: {
        uid: NOBODY,
        threwCode: "EPERM",
        threwErrno: -1,
        threwSyscall: "spawn",
        syncCode: "EPERM",
        gotStdout: false,
      },
      exitCode: 0,
    });
  });

  it.if(isWindows)("spawn with uid/gid fails with ENOTSUP on Windows", () => {
    let thrown: any;
    try {
      spawn("cmd.exe", ["/c", "exit 0"], { uid: 0 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown?.code).toBe("ENOTSUP");

    const r = spawnSync("cmd.exe", ["/c", "exit 0"], { gid: 0 });
    expect((r.error as NodeJS.ErrnoException | undefined)?.code).toBe("ENOTSUP");
  });
});

// Regression: Bun registered the stdout/stderr poll immediately, so the native
// reader drained the child's output into an unbounded in-memory buffer before
// any JS consumer attached. The child never blocked on a full pipe, and once
// 'exit' fired the autoResume path discarded the entire buffered output, so a
// late reader received 0 bytes. With kernel backpressure the child blocks at
// the pipe buffer until JS starts reading, matching Node.
describe.skipIf(!isPosix)("stdout pipe backpressure", () => {
  it("blocks the child until a reader attaches and delivers every byte", async () => {
    const SIZE = 1024 * 1024;
    const c = spawn("sh", ["-c", `head -c ${SIZE} /dev/zero`], {
      stdio: ["ignore", "pipe", "ignore"],
      env: bunEnv,
    });
    try {
      // Give the event loop time to do whatever eager draining it would do
      // without backpressure. Deadline-polled: breaks early if the child
      // manages to exit.
      const deadline = Date.now() + 1000;
      while (c.exitCode === null && Date.now() < deadline) {
        await new Promise(r => setImmediate(r));
      }

      // SIZE is larger than the kernel socket buffer, so the child cannot
      // have finished writing without the parent reading.
      expect(c.exitCode).toBeNull();

      // Attach late and count every byte. Previously this reported 0.
      let got = 0;
      c.stdout!.on("data", chunk => {
        got += chunk.length;
      });
      await once(c.stdout!, "end");
      expect(got).toBe(SIZE);

      await once(c, "close");
      expect(c.exitCode).toBe(0);
    } finally {
      c.kill();
    }
  });

  it("still drains a paused stdout to 'close' after the child exits", async () => {
    const c = spawn("sh", ["-c", "echo hello"], {
      stdio: ["ignore", "pipe", "ignore"],
      env: bunEnv,
    });
    c.stdout!.pause();
    await once(c, "close");
    expect(c.exitCode).toBe(0);
  });
});

// The stderr pipe closes without any data before JS touches child.stderr, so the exit path creates its stream
// without a native handle.
it.skipIf(!isPosix)("emits 'close' when an unread stdio pipe closed without any data", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { spawn } = require("child_process");
      const c = spawn("/bin/sh", ["-c", "echo hello"], { stdio: ["inherit", "pipe"] });
      c.stdout.on("data", d => process.stdout.write("OUT:" + d));
      c.on("close", () => {
        c.stderr.unref();
        c.stderr.ref();
        console.log("closed", c.stderr.readableEnded, c.stderr.destroyed);
      });`,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("OUT:hello\nclosed true true\n");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

// The pipes outlive the child, so the end of the last one is what emits 'close'.
it.skipIf(isWindows)("process.exit() from 'close' destroys the VM at a pipe's end of file", async () => {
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
  expect({ stdout, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: "closed\n",
    exitCode: 0,
    signalCode: null,
  });
});

// child.stdout.pause() must stop the native reader so the kernel pipe fills
// and the child blocks on write. Previously, once the stream had flowed even
// once the native FileReader kept the poll armed (or a read pending on
// Windows) regardless of JS state, so the child wrote its entire output into
// the parent's heap and 'data' kept firing after #handleOnExit resumed it.
it("child.stdout.pause() after flowing stops native reads and blocks the child", async () => {
  // 20 MB: well above any kernel socket buffer, small enough to drain fast
  // once resumed on ASAN.
  const SIZE = 20 * 1024 * 1024;
  const writer = `const c=Buffer.alloc(1<<20,97);let w=0;(function f(){while(w<${SIZE}){const n=Math.min(c.length,${SIZE}-w);w+=n;if(!process.stdout.write(c.subarray(0,n))){process.stdout.once('drain',f);return}}})()`;
  const c = spawn(bunExe(), ["-e", writer], {
    stdio: ["ignore", "pipe", "ignore"],
    env: bunEnv,
  });
  try {
    let events = 0;
    let bytes = 0;
    let eventsAfterPause = 0;
    const { promise: firstData, resolve: gotFirst, reject: failFirst } = Promise.withResolvers<void>();
    c.on("error", failFirst);
    c.on("close", () => failFirst(new Error("child closed before first 'data'")));
    c.stdout!.on("data", (d: Buffer) => {
      events++;
      bytes += d.length;
      if (events === 1) {
        c.stdout!.pause();
        gotFirst();
      } else {
        eventsAfterPause++;
      }
    });
    await firstData;

    expect(c.stdout!.isPaused()).toBe(true);

    // Give the eager-read path every chance to over-buffer: without the fix
    // the native reader has already drained most of SIZE and the child is
    // racing to exit. Deadline-polled; breaks early if the bug is present.
    const deadline = Date.now() + 1000;
    while (c.exitCode === null && Date.now() < deadline) {
      await new Promise(r => setImmediate(r));
    }

    // Core assertion: pause() applied backpressure, so the child cannot have
    // finished writing SIZE bytes and is blocked on a full pipe.
    expect(c.exitCode).toBeNull();
    expect(eventsAfterPause).toBe(0);
    expect(c.stdout!.isPaused()).toBe(true);
    // At most a few pipe-buffer-sized chunks were delivered before pause took
    // effect, never the whole output.
    expect(bytes).toBeLessThan(SIZE);

    // Resuming delivers every byte and the child exits cleanly.
    c.stdout!.resume();
    await once(c, "close");
    expect(bytes).toBe(SIZE);
    expect(c.exitCode).toBe(0);
  } finally {
    c.kill();
  }
});

// child.stdout and child.stderr read ahead: `_read()` pushes each native pull
// result synchronously, so while the stream flows Readable holds the next chunk
// in its buffer when a 'data' listener runs. destroy() left that chunk there and
// flow() emitted it after destroy() returned, with `destroyed === true`. Node's
// child stdio is a net.Socket that pushes asynchronously, so no 'data' follows
// destroy() there.
it.concurrent.each(["stdout", "stderr"] as const)(
  "child.%s.destroy() inside a 'data' listener stops 'data' and 'end'",
  async name => {
    const SIZE = 8 * 1024 * 1024;
    const writer = `const s=process.${name};s.on('error',()=>process.exit(0));const c=Buffer.alloc(1<<16,97);let w=0;(function f(){while(w<${SIZE}){w+=c.length;if(!s.write(c)){s.once('drain',f);return}}})()`;
    const c = spawn(bunExe(), ["-e", writer], {
      stdio: ["ignore", name === "stdout" ? "pipe" : "ignore", name === "stderr" ? "pipe" : "ignore"],
      env: bunEnv,
    });
    try {
      const stream = c[name]!;
      let bytes = 0;
      let destroyed = false;
      const afterDestroy: string[] = [];
      stream.on("data", (d: Buffer) => {
        if (destroyed) {
          afterDestroy.push(`data(${d.length}) destroyed=${stream.destroyed}`);
          return;
        }
        bytes += d.length;
        // Destroy as soon as another chunk is already buffered behind this
        // one: that is the chunk that used to follow destroy(). If the reader
        // never gets ahead of this listener, destroy half way instead.
        if (stream.readableLength > 0 || bytes >= SIZE / 2) {
          destroyed = true;
          stream.destroy();
          c.kill();
        }
      });
      stream.on("end", () => afterDestroy.push("end"));
      await once(c, "close");
      expect(afterDestroy).toEqual([]);
      expect(destroyed).toBe(true);
    } finally {
      c.kill();
    }
  },
);

// The exec()/execFile() 'data' listener is a port of Node's: at the chunk that
// crosses maxBuffer it destroys the stream, and it relies on no 'data' following
// destroy(). The chunk that used to follow made `maxBuffer - (totalLen - length)`
// negative, and slice(0, negative) appended most of it, so the callback got up
// to a chunk more than maxBuffer. Whether a chunk is buffered at the crossing is
// a race (about 1 run in 3 without the fix), so several run at once.
describe.concurrent("execFile() maxBuffer against a fast writer", () => {
  const maxBuffer = 1024 * 1024;
  // 3 MiB in 64 KiB blocks, each block filled with its own letter. ASCII on
  // purpose: the handler, like Node's, counts bytes but slices a string chunk by
  // code units, so multi-byte output is over maxBuffer in bytes in Node too
  // (Node v26.3.0, maxBuffer 1000000, 2-byte characters: 1016960 bytes).
  const writer = `const s=process.stdout;s.on('error',()=>process.exit(0));let k=0;(function f(){while(k<48){if(!s.write(Buffer.alloc(1<<16,65+(k++%26)))){s.once('drain',f);return}}})()`;
  const expected = Buffer.concat(
    Array.from({ length: maxBuffer >> 16 }, (_, k) => Buffer.alloc(1 << 16, 65 + (k % 26))),
  );

  it.each(["buffer", "utf8"] as const)("truncates at exactly maxBuffer (encoding: %s)", async encoding => {
    const runs = Array.from({ length: 4 }, () => {
      const { promise, resolve } = Promise.withResolvers();
      execFile(bunExe(), ["-e", writer], { maxBuffer, encoding, env: bunEnv }, (err, stdout) => {
        resolve({ code: err?.code, length: stdout.length, isPrefix: expected.equals(Buffer.from(stdout)) });
      });
      return promise;
    });
    expect(await Promise.all(runs)).toEqual(
      Array(4).fill({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", length: maxBuffer, isPrefix: true }),
    );
  });
});

// When spawn fails (ENOENT, bad cwd, etc.) the ChildProcess emits 'error' and
// 'close' but never 'exit'. The abort listener on options.signal was only
// removed on 'exit', so every failed spawn against a shared AbortSignal leaked
// one listener (and the retained ChildProcess) for the signal's lifetime.
describe("spawn/execFile({signal}) does not leak abort listeners on spawn failure", () => {
  const N = 50;

  async function failN(make: (signal: AbortSignal) => ChildProcess) {
    const ac = new AbortController();
    setMaxListeners(0, ac.signal);
    for (let i = 0; i < N; i++) {
      const child = make(ac.signal);
      const { promise, resolve } = Promise.withResolvers<void>();
      child.on("error", () => {});
      child.on("close", () => resolve());
      await promise;
    }
    return getEventListeners(ac.signal, "abort").length;
  }

  it.concurrent("spawn ENOENT", async () => {
    const leaked = await failN(signal => spawn("/nonexistent-binary-xyz", [], { signal }));
    expect(leaked).toBe(0);
  });

  it.concurrent("spawn with nonexistent cwd", async () => {
    const leaked = await failN(signal =>
      spawn(bunExe(), ["-e", "1"], { signal, cwd: "/nonexistent-dir-xyz", env: bunEnv }),
    );
    expect(leaked).toBe(0);
  });

  it.concurrent("execFile ENOENT", async () => {
    const leaked = await failN(signal => execFile("/nonexistent-binary-xyz", [], { signal }, () => {}));
    expect(leaked).toBe(0);
  });

  it.concurrent("successful spawn (control)", async () => {
    const ac = new AbortController();
    setMaxListeners(0, ac.signal);
    for (let i = 0; i < 5; i++) {
      const child = spawn(bunExe(), ["-e", "1"], { signal: ac.signal, env: bunEnv, stdio: "ignore" });
      await once(child, "close");
    }
    expect(getEventListeners(ac.signal, "abort").length).toBe(0);
  });

  it("abort() after a failed spawn still cleans up and is a no-op kill", async () => {
    const ac = new AbortController();
    const child = spawn("/nonexistent-binary-xyz", [], { signal: ac.signal });
    const errors: any[] = [];
    const { promise: closed, resolve } = Promise.withResolvers<void>();
    child.on("error", e => errors.push(e));
    child.on("close", () => resolve());
    await closed;
    expect(getEventListeners(ac.signal, "abort").length).toBe(0);
    ac.abort();
    expect(errors.map(e => e.code)).toEqual(["ENOENT"]);
  });
});

// `timeout` is one timer per call, and it calls child.kill(): spawn() arms it
// for spawn and fork, execFile() for execFile and exec. As in Node, it keeps the
// parent alive until it fires or the child is gone, child.unref() or not.
describe("options.timeout", () => {
  const fixture = path.join(import.meta.dir, "fixtures", "child-process-timeout-fixture.js");

  // What the parent in the fixture reports as it exits, and whether the child
  // it started is still there afterwards.
  type Expected = { killed?: boolean; kills: number; events?: string[]; callback?: unknown; alive?: boolean };
  const cases: Record<string, Expected> = {
    // Only the deadline keeps the parent alive. It waits, signals once, and then reaps the child.
    "spawn": { killed: true, kills: 1, events: ["exit", "close"], alive: false },
    // Node emits no 'close' once the parent has called disconnect(), so the events are not part of this case.
    "fork": { killed: true, kills: 1, alive: false },
    "execFile": { killed: true, kills: 1, events: ["exit", "close"], callback: { killed: true }, alive: false },
    "exec": { killed: true, kills: 1, events: ["exit", "close"], callback: { killed: true }, alive: false },
    "execFile, pipes open at the deadline": {
      killed: true,
      kills: 1,
      events: ["exit", "close"],
      callback: { killed: true },
    },
    // The callback has its error, so the deadline is over. The child ends by itself.
    "execFile, 'error' before the deadline": {
      killed: false,
      kills: 0,
      events: ["error", "exit", "close"],
      callback: { killed: false },
    },
    // The child is gone before the deadline. The parent hears of it, and the timer does not keep it.
    "spawn, child exits first": { kills: 0, events: ["exit", "close"] },
    "fork, child exits first": { kills: 0, events: ["exit", "close"] },
    "execFile, child exits first": { kills: 0, events: ["exit", "close"], callback: "no error" },
    // No 'close' comes after these 'exit's (Node emits one), so the events are not part of the cases.
    "spawn, 'exit' listener pauses stdout": { killed: false, kills: 0 },
    "execFile, 'exit' listener pauses the pipes": { killed: false, kills: 0 },
    "spawn of a missing file": { kills: 0, events: ["error", "close"] },
    // The timers are not the globals, which a fake-timers library replaces. A fake setTimeout would
    // arm nothing, and the parent would be gone before the 'exit'. A fake clearTimeout would clear
    // nothing, and the parent would wait for the deadline.
    "spawn, timers replaced after the module loaded": { kills: 0, events: ["exit", "close"] },
    "execFile, timers replaced after the module loaded": { kills: 0, events: ["exit", "close"], callback: "no error" },
    // execFile()'s timer stops holding the parent at 'exit'. No 'exit' comes here, so only the clear releases it.
    "execFile of a missing file, timers replaced after the module loaded": {
      kills: 0,
      events: ["error", "close"],
      callback: { killed: false },
    },
    "timers replaced while the module loads, then restored": {
      killed: true,
      kills: 1,
      events: ["exit", "close"],
      alive: false,
    },
    // No timeout, no timer: the parent leaves at once and the child stays.
    "no timeout": { killed: false, kills: 0, events: [], alive: true },
    // The graph ends its child and its timers. No 'close' comes to clear the deadline.
    "spawn in a Bun.ModuleGraph that is disposed": { killed: false, kills: 0 },
  };

  const isAlive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  // One at a time: a case is two processes, and a debug build that starts
  // them all together needs the whole test timeout for the slowest.
  it.each(Object.entries(cases))("%s", async (mode, expected) => {
    await using parent = Bun.spawn({
      cmd: [bunExe(), fixture, mode],
      // The runner sets this flag on ASAN lanes. With it the parent kills its
      // child as it exits, whether or not the deadline was reached.
      env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([parent.stdout.text(), parent.stderr.text(), parent.exited]);
    const report = stdout ? JSON.parse(stdout) : {};
    // A child whose 'exit' the parent saw is reaped, and its pid can be another process by now.
    const pid: number | undefined = report.events?.includes("exit") ? undefined : report.pid;
    try {
      const alive = pid !== undefined && isAlive(pid);
      const reported = Object.fromEntries(
        Object.keys(expected).map(key => [key, key === "alive" ? alive : report[key]]),
      );
      expect({ stderr, ...reported, exitCode, signalCode: parent.signalCode }).toEqual({
        stderr: "",
        ...expected,
        exitCode: 0,
        signalCode: null,
      });
    } finally {
      if (pid !== undefined) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
    }
  });
});

// A 'data' handler runs inside the native read loop that delivered its chunk,
// and node streams pull again from there, so that pull reads synchronously,
// nested in the outer loop, and can run all the way to EOF. The reader used to
// collect a nested read in a heap buffer it freed as soon as the chunk was
// handed over, while FileReader kept pointing at a tail that did not fit the
// pull buffer (heap-use-after-free under ASAN, corrupt or short output
// otherwise).
//
// Pinned down with two markers: the head is bigger than half of the reader's
// 256 KiB scratch, so it is flushed to JS from the middle of the outer loop,
// and the 'data' handler does not return until the tail and EOF are in the
// socket. The tail is bigger than the 64 KiB pull buffer.
describe.skipIf(!isPosix)("child.stdout pull nested in a 'data' event", () => {
  it("delivers a tail read to EOF that does not fit the pull buffer", async () => {
    const HEAD = 136 * 1024;
    const TAIL = 96 * 1024;
    using dir = tempDir("child-stdout-nested-pull", {
      "producer.js": `
        const fs = require("node:fs");
        const [headMarker, headDone, tailMarker, tailDone] = process.argv.slice(2);
        const deadline = Date.now() + 15_000;
        function waitFor(file) {
          while (!fs.existsSync(file)) {
            if (Date.now() > deadline) throw new Error("producer timed out waiting for " + file);
            Bun.sleepSync(1);
          }
        }
        function writeAll(buf) {
          for (let off = 0; off < buf.length; ) off += fs.writeSync(1, buf, off);
        }
        waitFor(headMarker);
        writeAll(Buffer.alloc(${HEAD}, "h"));
        fs.writeFileSync(headDone, "");
        waitFor(tailMarker);
        writeAll(Buffer.alloc(${TAIL}, "t"));
        fs.closeSync(1);
        fs.writeFileSync(tailDone, "");
      `,
      "reader.js": `
        const { spawn } = require("node:child_process");
        const fs = require("node:fs");
        const path = require("node:path");
        const file = name => path.join(__dirname, name);
        const deadline = Date.now() + 15_000;
        function waitFor(name) {
          while (!fs.existsSync(file(name))) {
            if (Date.now() > deadline) throw new Error("reader timed out waiting for " + name);
            Bun.sleepSync(1);
          }
        }
        const child = spawn(
          process.execPath,
          [file("producer.js"), file("head"), file("head-done"), file("tail"), file("tail-done")],
          { stdio: ["ignore", "pipe", "inherit"] },
        );
        const chunks = [];
        // 'resume' is emitted after the stream's first read() has been issued
        // and found the socket empty, so the head written now is picked up by
        // the poll it armed and arrives in one wake.
        child.stdout.once("resume", () => {
          fs.writeFileSync(file("head"), "");
          waitFor("head-done");
        });
        child.stdout.on("data", chunk => {
          chunks.push(chunk);
          if (chunks.length === 1) {
            fs.writeFileSync(file("tail"), "");
            waitFor("tail-done");
          }
        });
        child.on("close", exitCode => {
          const out = Buffer.concat(chunks);
          console.log(
            JSON.stringify({
              exitCode,
              firstChunkOverHalfScratch: chunks[0].length > 128 * 1024,
              length: out.length,
              head: out.subarray(0, ${HEAD}).equals(Buffer.alloc(${HEAD}, "h")),
              tail: out.subarray(${HEAD}).equals(Buffer.alloc(${TAIL}, "t")),
            }),
          );
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "reader.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout:
        JSON.stringify({ exitCode: 0, firstChunkOverHalfScratch: true, length: HEAD + TAIL, head: true, tail: true }) +
        "\n",
      stderr: "",
      exitCode: 0,
    });
    // The budget covers the failure modes: a symbolized ASAN report takes
    // several seconds, and the fixtures give up on their markers after 15 s so
    // their own error, not a test timeout, is what gets reported.
  }, 30_000);
});

describe.skipIf(isWindows)("a child that stays ahead of the reader of its stderr", () => {
  const files = {
    "flood.cjs": `const fs = require("fs");
const pad = Buffer.alloc(+process.argv[2], "x").toString();
for (let i = 0; ; i++) for (let b = Buffer.from(i + pad + "\\n"); b.length; ) b = b.subarray(fs.writeSync(2, b));
`,
    "bytes.cjs": `const fs = require("fs");
// Four writers, so that together they are faster than the kernel hands their bytes to the reader.
if (!process.argv[2]) for (let i = 0; i < 3; i++) require("child_process").spawn(process.execPath, [__filename, "more"], { stdio: "inherit" });
for (let i = 0, b = Buffer.from("x"); i < 100_000; ) i += fs.writeSync(2, b);
`,
  };
  type Reader = (
    cwd: string,
    args: string[],
    onChunk: (chunk: Uint8Array) => void,
  ) => { kill(): void; ended: Promise<unknown> };
  const nodeChild = (cwd: string, args: string[]) => {
    const child = spawn(bunExe(), args, { cwd, env: bunEnv, stdio: ["ignore", "ignore", "pipe"] });
    const closed = new Promise((resolve, reject) => child.on("close", resolve).on("error", reject));
    return { stderr: child.stderr, kill: () => void child.kill("SIGKILL"), closed };
  };
  const readers: Record<string, Reader> = {
    "a 'data' listener"(cwd, args, onChunk) {
      const { stderr, kill, closed } = nodeChild(cwd, args);
      stderr.on("data", onChunk);
      return { kill, ended: closed };
    },
    "a 'data' listener that pauses for a tick"(cwd, args, onChunk) {
      const { stderr, kill, closed } = nodeChild(cwd, args);
      stderr.on("data", chunk => {
        onChunk(chunk);
        stderr.pause();
        process.nextTick(() => stderr.resume());
      });
      return { kill, ended: closed };
    },
    "for await over a Node stream"(cwd, args, onChunk) {
      const { stderr, kill, closed } = nodeChild(cwd, args);
      const read = (async () => {
        for await (const chunk of stderr) onChunk(chunk);
      })();
      return { kill, ended: Promise.all([read, closed]) };
    },
    "for await over a web stream"(cwd, args, onChunk) {
      const child = Bun.spawn([bunExe(), ...args], { cwd, env: bunEnv, stdio: ["ignore", "ignore", "pipe"] });
      const read = (async () => {
        for await (const chunk of child.stderr) onChunk(chunk);
      })();
      return { kill: () => child.kill("SIGKILL"), ended: Promise.all([read, child.exited]) };
    },
  };

  it.each(Object.entries(readers))("%s lets the event loop turn", async (_name, reader) => {
    using dir = tempDir("stdio-flood", files);
    const total = 300;
    const pad = Buffer.alloc(20_000, "x").toString();
    const chunks: Buffer[] = [];
    let inThisTurn = 0;
    let mostInOneTurn = 0;
    let immediate = setImmediate(function turn() {
      inThisTurn = 0;
      immediate = setImmediate(turn);
    });
    const { kill, ended } = reader(String(dir), ["flood.cjs", String(pad.length)], chunk => {
      if (chunks.push(Buffer.from(chunk)) >= total) return kill();
      mostInOneTurn = Math.max(mostInOneTurn, ++inThisTurn);
      // A listener slower than the child, so that the next read finds the socket filled again.
      Bun.sleepSync(1);
    });
    try {
      await ended;
    } finally {
      kill();
      clearImmediate(immediate);
    }

    expect(chunks.length).toBeGreaterThanOrEqual(total);
    // Twice (the pulls that a turn starts with, and its poll event) 32 reads and what was queued behind them.
    expect(mostInOneTurn).toBeLessThan(total / 2);
    const lines = Buffer.concat(chunks).toString().split("\n").slice(0, -1);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.findIndex((line, i) => line !== i + pad)).toBe(-1);
  });

  // Linux queues a few hundred writes of one byte, so a long chunk of them is a read that followed the writer.
  it.skipIf(!isLinux).each(Object.entries(readers))(
    "%s follows writes of one byte no more than once",
    async (_name, reader) => {
      using dir = tempDir("stdio-bytes", files);
      const lengths: number[] = [];
      await reader(String(dir), ["bytes.cjs"], chunk => void lengths.push(chunk.length)).ended;
      expect(lengths.reduce((sum, length) => sum + length, 0)).toBe(400_000);
      expect(lengths.filter(length => length >= 32 * 1024).length).toBeLessThanOrEqual(1);
    },
  );

  // Where in the output a turn ends depends on its length, so each of these meets the exit at another point.
  it.skipIf(!isLinux && !isMacOS).each([30, 34, 38, 42, 46, 50, 54, 58])(
    "has all %d blocks read at 'exit', with the socket held open by its own child",
    async blocks => {
      const child = spawn("sh", ["-c", `cat <&3 & exec head -c ${blocks * 65536} /dev/zero >&2`], {
        stdio: ["ignore", "ignore", "pipe", "pipe"],
      });
      let read = 0;
      child.stderr!.on("data", chunk => {
        read += chunk.length;
        Bun.sleepSync(1);
      });
      const closed = new Promise((resolve, reject) => child.on("close", resolve).on("error", reject));
      const readAtExit = await new Promise((resolve, reject) =>
        child.on("exit", () => resolve(read)).on("error", reject),
      );
      (child.stdio[3] as import("node:stream").Writable).end();
      await closed;
      expect(readAtExit).toBe(blocks * 65536);
    },
  );

  it.skipIf(!isLinux)("has all lines read at 'exit' when a thread waits for the child", async () => {
    const script = `const { spawn } = require("child_process");
let short = 0;
for (let i = 0; i < 20; i++) {
  const child = spawn("sh", ["-c", "cat <&3 & i=0; while [ $i -lt 1500 ]; do echo line >&2; i=$((i+1)); done"], {
    stdio: ["ignore", "ignore", "pipe", "pipe"],
  });
  let read = 0;
  child.stderr.on("data", chunk => { read += chunk.length; Bun.sleepSync(1); });
  const closed = new Promise(resolve => child.on("close", resolve));
  await new Promise(resolve => child.on("exit", resolve));
  if (read !== 7500) short++;
  child.stdio[3].end();
  await closed;
}
console.log(short);`;
    const parent = Bun.spawn([bunExe(), "-e", script], {
      env: { ...bunEnv, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1", BUN_GARBAGE_COLLECTOR_LEVEL: "0" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [stdout, exitCode] = await Promise.all([parent.stdout.text(), parent.exited]);
    expect({ stdout, exitCode }).toEqual({ stdout: "0\n", exitCode: 0 });
  });

  it("runs afterEach() before a timer when the last of a child's output ends the test", async () => {
    using dir = tempDir("stdio-test-step", {
      "order.test.ts": `import { afterAll, afterEach, test } from "bun:test";
let late = 0, hasEnded = false;
const timer = setInterval(() => { if (hasEnded) late++; }, 1);
afterEach(() => { hasEnded = false; });
afterAll(() => { clearInterval(timer); console.log("late: " + late); });
for (let i = 0; i < 60; i++) test("test " + i, async () => {
  const child = Bun.spawn(["head", "-c", "3000000", "/dev/zero"], { stdio: ["ignore", "pipe", "ignore"] });
  for await (const chunk of child.stdout) Bun.sleepSync(1);
  hasEnded = true;
});
`,
    });
    await using parent = Bun.spawn([bunExe(), "test", "order.test.ts"], {
      cwd: String(dir),
      env: bunEnv,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const [stdout, exitCode] = await Promise.all([parent.stdout.text(), parent.exited]);
    expect(stdout).toContain("late: 0\n");
    expect(exitCode).toBe(0);
  }, 30_000);
});

it("a child calls a replaced process.disconnect() once when its parent disconnects", async () => {
  using dir = tempDir("replaced-disconnect", {
    "parent.js": `
      const child = require("node:child_process").fork(__dirname + "/child.js");
      child.on("exit", code => console.log("exit", code));
      child.once("message", () => child.disconnect());`,
    "child.js": `
      const { disconnect } = process;
      process.disconnect = function () {
        console.log("disconnect()", this === process);
        disconnect.call(this);
        process.once("disconnect", () => console.log("'disconnect'", process.connected));
      };
      process.on("message", () => {});
      process.send("ready");`,
  });
  expect(await bunRun(path.join(String(dir), "parent.js"))).toSpawn("disconnect() true\n'disconnect' false\nexit 0");
});

it("child.stdin has a readable side that has ended", async () => {
  const child = spawn(bunExe(), ["-e", "process.stdin.pipe(process.stdout)"], { env: bunEnv });
  const stdin = child.stdin as unknown as net.Socket;
  const closed = once(child, "close");
  expect(stdin.setEncoding("utf8")).toBe(stdin);
  expect([stdin.unref(), stdin.ref(), stdin.pause(), stdin.resume()]).toEqual([stdin, stdin, stdin, stdin]);
  expect({ readable: stdin.readable, writable: stdin.writable, read: stdin.read() }).toEqual({
    readable: false,
    writable: true,
    read: null,
  });
  let stdout = "";
  child.stdout.on("data", chunk => (stdout += chunk));
  stdin.end("written");
  expect(await closed).toEqual([0, null]);
  expect(stdout).toBe("written");
});

it("spawn() works with Object.prototype.writable", async () => {
  const script = `const { spawn } = require("child_process");
      require("fs").WriteStream, require("net");
      Object.prototype.writable = true;
      try {
        spawn(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { stdio: ["pipe", "inherit", "inherit"] }).stdin.end("written");
      } catch (error) {
        console.log(error.message);
        process.exit(1);
      }`;
  expect(await bunRun(["-e", script])).toSpawn("written");
});

it.each([[[, "pipe", "pipe"]], [[, , "pipe"]], [new Array(3)]])("spawnSync() takes input with stdio %p", stdio => {
  const args = ["-e", "process.stdin.pipe(process.stdout)"];
  const options = { env: bunEnv, input: "written", encoding: "utf8", stdio: stdio as any } as const;
  expect(spawnSync(bunExe(), args, options)).toMatchObject({ stdout: "written", status: 0 });
  expect(execFileSync(bunExe(), args, options)).toBe("written");
});

describe.concurrent("code that wraps the start of a process changes its environment", () => {
  const print = `[process.execPath, ["-p", "process.env.ADDED + process.env.GIVEN"], { env: { ...process.env, GIVEN: "given" }, stdio: "inherit" }]`;
  const wrap = (holder: string) => `
    const holder = ${holder}, { spawn } = holder;
    holder.spawn = function (options) {
      options.envPairs.push("ADDED=added ");
      return spawn.call(this, options);
    };`;
  it.each([
    ["spawnSync", `process.binding("spawn_sync")`],
    ["spawn", `require("child_process").ChildProcess.prototype`],
  ])("%s()", async (method, holder) => {
    const script = `${wrap(holder)} require("child_process").${method}(...${print});`;
    expect(await bunRun(["-e", script])).toSpawn("added given");
  });
});

it("spawnSync() does not read its input from Object.prototype", async () => {
  const script = `Object.prototype.input = 1;
    console.log(require("child_process").spawnSync(process.execPath, ["-p", "2"], { encoding: "utf8" }).stdout.trim());`;
  expect(await bunRun(["-e", script])).toSpawn("2");
});

it("takes a FileHandle as stdio", async () => {
  using dir = tempDir("stdio-filehandle", { input: "ab" });
  await using input = await fs.promises.open(`${dir}/input`);
  await using output = await fs.promises.open(`${dir}/output`, "w");
  const args = ["-e", `const byte = Buffer.alloc(1); fs.readSync(0, byte); fs.writeSync(1, byte);`];
  const options = { env: bunEnv, stdio: [input, output, "inherit"] as StdioOptions };
  expect(spawnSync(bunExe(), args, options).status).toBe(0);
  expect(await once(spawn(bunExe(), args, options), "close")).toEqual([0, null]);
  expect(fs.readFileSync(`${dir}/output`, "utf8")).toBe("ab");
});

describe.concurrent("a 'data' listener of child.stdout", () => {
  async function run(script: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const recordErrors = `
    const errors = [];
    process.on("uncaughtException", (error, origin) => errors.push(origin));
    process.on("unhandledRejection", () => errors.push("unhandledRejection"));
  `;

  it.each([
    ["calls read()", "child.stdout.read()", "012"],
    ["throws", "throw new Error('boom')", "012 uncaughtException uncaughtException uncaughtException"],
  ])("that %s gets every chunk that it waits for", async (_, statement, expected) => {
    const result = await run(`
      ${recordErrors}
      const child = require("child_process").spawn(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"]);
      const chunks = [];
      child.stdin.write("0");
      child.stdout.on("data", chunk => {
        if (chunks.push(chunk) < 3) child.stdin.write(String(chunks.length));
        else child.stdin.end();
        ${statement};
      });
      process.on("unhandledRejection", () => child.kill());
      child.on("close", () => console.log([chunks.join(""), ...errors].join(" ")));
    `);
    expect(result).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  });

  // Output that is in the pipe already is emitted by read(), and output that was waited for by push().
  // Windows has no /bin/sh or head.
  describe.skipIf(isWindows).each([
    ["is there before the first read", `child.stdin.end(); child.stderr.once("data", listen);`],
    ["comes after the first read", `listen(); setImmediate(() => child.stdin.end());`],
  ])("that throws at a flood that %s", (_, start) => {
    const flood = (onData: string) => `
      const command = "read _; printf a; echo >&2; exec head -c 2000000 /dev/zero";
      const child = require("child_process").spawn("/bin/sh", ["-c", command]);
      function listen() {
        child.stdout.on("data", chunk => {
          ${onData};
          throw new Error("boom");
        });
      }
      ${start}
    `;

    it("gets all of it, with one 'uncaughtException' for each chunk", async () => {
      const result = await run(`
        ${recordErrors}
        let bytes = 0, calls = 0;
        ${flood("bytes += chunk.length, calls++")}
        process.on("unhandledRejection", () => child.kill());
        child.on("close", () => console.log([bytes, calls - errors.length, ...new Set(errors)].join(" ")));
      `);
      expect(result).toEqual({ stdout: "2000001 0 uncaughtException\n", stderr: "", exitCode: 0 });
    });

    it("is not called again if that is fatal", async () => {
      const result = await run(`
        const { writeSync } = require("fs");
        process.on("uncaughtExceptionMonitor", (error, origin) => writeSync(1, origin));
        ${flood(`writeSync(1, "data ")`)}
      `);
      expect(result).toEqual({
        stdout: "data uncaughtException",
        stderr: expect.stringContaining("boom"),
        exitCode: 1,
      });
    });
  });
});

// Windows has no head.
it.skipIf(isWindows).each([false, true])(
  "a read() loop in an 'exit' listener returns the whole output ('readable' listener: %p)",
  async listens => {
    const size = isLinux ? 60000 : 4000;
    const child = spawn("head", ["-c", String(size), "/dev/zero"], { stdio: ["ignore", "pipe"] });
    let bytes = 0;
    child.on("exit", () => {
      if (listens) child.stdout!.on("readable", () => {});
      for (let chunk; (chunk = child.stdout!.read());) bytes += chunk.length;
      child.stdout!.destroy();
    });
    await once(child, "close");
    expect(bytes).toBe(size);
  },
);

// Windows has no /bin/sh.
describe.skipIf(isWindows)("output that is in the pipe in the turn of spawn()", () => {
  // Blocks until the child has written and run `also`. Then it runs `rest`, which by default waits for its stdin to end.
  function spawnAndBlock({ stdio = "pipe" as StdioOptions, also = ":", rest = "read _" } = {}) {
    using dir = tempDir("child-two-readers", {});
    const marker = path.join(String(dir), "written");
    const command = `printf hello; printf hello >&2; ${also}; : > "$0"; ${rest}`;
    const child = spawn("/bin/sh", ["-c", command, marker], { stdio });
    const deadline = Date.now() + 3000;
    while (!fs.existsSync(marker)) {
      if (Date.now() > deadline) {
        child.kill("SIGKILL");
        throw new Error("The child did not write in time");
      }
      Bun.sleepSync(1);
    }
    return child;
  }
  // From a callback, ticks run ahead of microtasks. From a test's body they may not.
  const fromCallback = <T>(run: () => Promise<T>) => new Promise<T>(resolve => setTimeout(() => resolve(run())));
  const readers = {
    async data(stream) {
      let text = "";
      stream.on("data", chunk => (text += chunk));
      if (!stream.readableEnded) await once(stream, "end");
      return text;
    },
    async iterator(stream) {
      let text = "";
      for await (const chunk of stream) text += chunk;
      return text;
    },
    toArray: async stream => (await stream.toArray()).join(""),
  };

  describe.each([
    ["data", "iterator"],
    ["iterator", "data"],
    ["data", "toArray"],
    ["toArray", "data"],
  ] as const)("reaches %s and then %s", (first, second) => {
    it.each([
      ["stdout", 0, 3],
      ["stderr", 0, 3],
      ["stdout", 0, 2],
      ["stdout", 10, 3],
    ] as const)("of %s, %d ticks apart, with %d stdio entries", async (name, ticks, count) => {
      const texts = await fromCallback(async () => {
        using child = spawnAndBlock({ stdio: Array(count).fill("pipe") });
        const one = readers[first](child[name]);
        for (let i = 0; i < ticks; i++) await new Promise(resolve => process.nextTick(resolve));
        const other = readers[second](child[name]);
        child.stdin!.end();
        return await Promise.all([one, other]);
      });
      expect(texts).toEqual(["hello", "hello"]);
    });
  });

  it("comes before 'exit', and what awaits it goes on before 'end'", async () => {
    using child = spawnAndBlock({ rest: "exit" });
    const closed = once(child, "close");
    const [chunk] = await once(child.stdout!, "data");
    expect([String(chunk), child.stdout!.readableEnded, child.exitCode]).toEqual(["hello", false, null]);
    await closed;
  });

  it("comes before an immediate", async () => {
    const text = await fromCallback(async () => {
      using child = spawnAndBlock();
      let text = "";
      child.stdout!.on("data", chunk => (text += chunk));
      await new Promise(resolve => setImmediate(resolve));
      return text;
    });
    expect(text).toBe("hello");
  });

  it("comes before a 'message' that was sent after it", async () => {
    using child = spawnAndBlock({ stdio: ["pipe", "pipe", "pipe", "ipc"], also: "echo 1 >&3" });
    let text = "";
    child.stdout!.on("data", chunk => (text += chunk));
    const { promise, resolve, reject } = Promise.withResolvers();
    child.on("message", () => resolve(text));
    child.on("error", reject);
    child.stdout!.on("error", reject);
    child.on("disconnect", () => reject(new Error("The channel closed without a message")));
    child.on("exit", (code, signal) => reject(new Error(`The child exited without a message: ${code ?? signal}`)));
    expect(await promise).toBe("hello");
  });

  it("comes before 'exit' while ticks throw", async () => {
    using dir = tempDir("child-ticks-throw", {});
    const script = `
      process.on("uncaughtException", () => {});
      const child = require("child_process").spawn("/bin/sh", ["-c", "printf hello; : > written"]);
      for (const deadline = Date.now() + 3000; !require("fs").existsSync("written") && Date.now() < deadline; ) Bun.sleepSync(1);
      let text = "";
      child.stdout.on("data", chunk => (text += chunk));
      child.on("exit", () => console.log(text));
      for (let i = 0; i < 50; i++) process.nextTick(() => { throw i; });
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "hello\n", stderr: "", exitCode: 0 });
  });

  it("is returned by a first read() from an immediate", async () => {
    const text = await fromCallback(async () => {
      using child = spawnAndBlock();
      await new Promise(resolve => setImmediate(resolve));
      return String(child.stdout!.read());
    });
    expect(text).toBe("hello");
  });

  describe.each([
    ["no listener", stream => stream.read()],
    ["a 'readable' listener", stream => stream.on("readable", () => {}).read()],
  ])("is returned by a first read() with %s", (_, read) => {
    it.each(["its", "another child's"])("after 'data' of %s stderr", async whose => {
      await new Promise(resolve => setImmediate(resolve));
      using child = spawnAndBlock();
      using other = spawnAndBlock();
      await once((whose === "its" ? child : other).stderr!, "data");
      expect(String(read(child.stdout))).toBe("hello");
    });
  });

  it.each(["stdin", "stderr"] as const)("is returned by a first read() after 'close' of %s", async name => {
    const text = await fromCallback(async () => {
      using child = spawnAndBlock({ rest: "exec sleep 30" });
      await once(name === "stdin" ? child.stdin!.end() : child.stderr!.destroy(), "close");
      return String(child.stdout!.read());
    });
    expect(text).toBe("hello");
  });

  it("comes from stdout first when stderr got its reader first", async () => {
    const text = await fromCallback(async () => {
      using child = spawnAndBlock();
      let text = "";
      const done = once(child.stderr!, "data");
      child.stdout!.on("data", chunk => (text += chunk));
      await done;
      return text;
    });
    expect(text).toBe("hello");
  });

  it("goes to another child that is given the pipe after a read()", async () => {
    using child = spawnAndBlock();
    await once(child.stdout!.resume(), "resume");
    child.stdout!.read();
    using cat = spawn("cat", { stdio: [child.stdout, "pipe", "ignore"] });
    child.stdin!.end();
    const text = await readers.data(cat.stdout);
    child.stdout!.destroy();
    expect(text).toBe("hello");
  });
});

// Windows has no /bin/sh.
describe.skipIf(isWindows).concurrent("a child's stdout with replaced built-ins", () => {
  async function expectOutput(body: string, expected: string) {
    using dir = tempDir("child-replaced-built-ins", {});
    const script = `
      const { once } = require("events");
      const { nextTick } = process;
      const sh = command => require("child_process").spawn("/bin/sh", ["-c", command]);
      const turn = () => new Promise(resolve => setImmediate(resolve));
      function blockUntilWritten() {
        for (const deadline = Date.now() + 3000; !require("fs").existsSync("written"); ) {
          if (Date.now() > deadline) throw new Error("The child did not write in time");
        }
      }
      let text = "";
      const onChunk = chunk => (text += chunk);
      require("fs").stat(".", async () => { ${body} });
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  }

  describe.each([
    ["a 'data' listener", `child.stdout.on("data", onChunk)`],
    [
      "a 'readable' listener",
      `child.stdout.on("readable", () => { for (let c; (c = child.stdout.read()); ) onChunk(c); })`,
    ],
  ])("%s", (_, listen) => {
    it("gets the rest after fake timers discarded a chunk's ticks", () =>
      expectOutput(
        `const child = sh("read _; printf a; read _; printf b");
        ${listen};
        child.on("close", () => console.log(text));
        const { push } = child.stdout;
        child.stdout.push = function (chunk) {
          this.push = push;
          process.nextTick = () => {};
          setImmediate(() => {
            process.nextTick = nextTick;
            child.stdin.end();
          });
          return this.push(chunk);
        };
        setImmediate(() => child.stdin.write("\\n"));`,
        "ab\n",
      ));

    it.each([false, true])("gets early output when fake timers follow the spawn (init hook: %p)", hasHook =>
      expectOutput(
        `if (${hasHook}) require("async_hooks").createHook({ init() {} }).enable();
        const child = sh("printf a; : > written; read _; printf b");
        blockUntilWritten();
        ${listen};
        await once(child, "spawn");
        process.nextTick = () => {};
        await turn();
        process.nextTick = nextTick;
        await turn();
        console.log(text);
        child.stdin.end();
        await once(child, "close");
        console.log(text);`,
        "a\nab\n",
      ),
    );

    it("sees an early end when fake timers follow the spawn", () =>
      expectOutput(
        `const child = sh("printf a; exec >&-; : > written; read _");
        blockUntilWritten();
        ${listen};
        child.on("close", () => console.log(text));
        await once(child, "spawn");
        process.nextTick = () => {};
        await turn();
        process.nextTick = nextTick;
        child.stdin.end();`,
        "a\n",
      ));
  });

  it("ends after it was paused while fake timers discarded ticks", () =>
    expectOutput(
      `const child = sh("printf a; read _; printf b; exec >&-; : > written; read _");
      await once(child.stdout, "data");
      child.stdout.pause();
      await turn();
      await new Promise(resolve => child.stdin.write("\\n", resolve));
      process.nextTick = () => {};
      while (!require("fs").existsSync("written") || child.stdout.readableLength === 0) await turn();
      await turn();
      process.nextTick = nextTick;
      child.stdin.end();
      for await (const chunk of child.stdout) onChunk(chunk);
      console.log(text);`,
      "b\n",
    ));

  it.each([
    ["early", "printf a; : > written; read _"],
    ["later", ": > written; read _; printf a"],
  ])("emits 'readable' once for %s output when fake timers hold ticks", (_, command) =>
    expectOutput(
      `const child = sh("${command}; read _");
      blockUntilWritten();
      let count = 0;
      child.stdout.on("readable", () => count++);
      await once(child, "spawn");
      const held = [];
      process.nextTick = (...args) => held.push(args);
      child.stdin.write("\\n");
      do await turn();
      while (child.stdout.readableLength === 0);
      process.nextTick = nextTick;
      for (const args of held) nextTick(...args);
      await turn();
      console.log(count);
      child.stdin.end();`,
      "1\n",
    ),
  );

  it("delivers early output when then() returns its own kind of promise", () =>
    expectOutput(
      `const { then } = Promise.prototype;
      Promise.prototype.then = function (...args) {
        return { then: then.bind(then.apply(this, args)) };
      };
      const child = sh("printf a; : > written");
      blockUntilWritten();
      child.stdout.on("data", onChunk);
      child.on("exit", () => console.log(text));`,
      "a\n",
    ));
});
