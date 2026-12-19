import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isPosix, isWindows } from "harness";
import { execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

const CHILD_PROCESS_FILE = import.meta.dir + "/spawned-child.js";
const OUT_FILE = import.meta.dir + "/stdio-test-out.txt";

describe("process.stdout", () => {
  it("should allow us to write to it", done => {
    const child = spawn(bunExe(), [CHILD_PROCESS_FILE, "STDOUT"], {
      env: bunEnv,
      stdio: ["inherit", "pipe", "inherit"],
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", data => {
      try {
        expect(data).toBe("stdout_test");
        done();
      } catch (err) {
        done(err);
      }
    });
  });
});

describe("process.stdin", () => {
  it("should allow us to read from stdin in readable mode", done => {
    const input = "hello there\n";
    // Child should read from stdin and write it back
    const child = spawn(bunExe(), [CHILD_PROCESS_FILE, "STDIN", "READABLE"], {
      env: bunEnv,
      stdio: ["pipe", "pipe", "inherit"],
    });
    let data = "";
    child.stdout.setEncoding("utf8");
    child.stdout
      .on("data", chunk => {
        data += chunk;
      })
      .on("end", function () {
        try {
          expect(data).toBe(`data: ${input}`);
          done();
        } catch (err) {
          done(err);
        }
      });
    child.stdin.write(input, function () {
      child.stdin.end(...arguments);
    });
  });

  it("should allow us to read from stdin via flowing mode", done => {
    const input = "hello\n";
    // Child should read from stdin and write it back
    const child = spawn(bunExe(), [CHILD_PROCESS_FILE, "STDIN", "FLOWING"], {
      env: bunEnv,
      stdio: ["pipe", "pipe", "inherit"],
    });
    let data = "";
    child.stdout.setEncoding("utf8");
    child.stdout
      .on("readable", () => {
        let chunk;
        while ((chunk = child.stdout.read()) !== null) {
          data += chunk;
        }
      })
      .on("end", function () {
        try {
          expect(data).toBe(`data: ${input}`);
          done();
        } catch (err) {
          done(err);
        }
      });
    child.stdin.end(input);
  });

  it("should allow us to read > 65kb from stdin", done => {
    const numReps = Math.ceil((1024 * 1024) / 5);
    const input = Buffer.alloc("hello".length * numReps)
      .fill("hello")
      .toString();
    // Child should read from stdin and write it back
    const child = spawn(bunExe(), [CHILD_PROCESS_FILE, "STDIN", "FLOWING"], {
      env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: "1" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    let data = "";
    child.stdout.setEncoding("utf8");
    child.stdout
      .on("readable", () => {
        let chunk;
        while ((chunk = child.stdout.read()) !== null) {
          data += chunk;
        }
      })
      .on("end", function () {
        try {
          const expected = "data: " + input;
          expect(data.length).toBe(expected.length);
          expect(data).toBe(expected);
          done();
        } catch (err) {
          done(err);
        }
      });
    child.stdin.end(input);
  });

  it("should allow us to read from a file", () => {
    const result = execSync(`${bunExe()} ${CHILD_PROCESS_FILE} STDIN FLOWING < ${import.meta.dir}/readFileSync.txt`, {
      encoding: "utf8",
      env: bunEnv,
    });
    expect(result).toEqual("data: File read successfully");
  });
});

describe("child.stdin", () => {
  it("write() after child 'close' returns false and calls back with ERR_STREAM_DESTROYED", async () => {
    const child = spawn(bunExe(), ["-e", ""], {
      env: bunEnv,
      stdio: ["pipe", "ignore", "ignore"],
    });
    await once(child, "close");

    const { promise, resolve } = Promise.withResolvers();
    const ret = child.stdin.write("dropped", resolve);
    const cbErr = await promise;

    expect({
      ret,
      cbCode: cbErr?.code,
      destroyed: child.stdin.destroyed,
      writable: child.stdin.writable,
    }).toEqual({
      ret: false,
      cbCode: "ERR_STREAM_DESTROYED",
      destroyed: true,
      writable: false,
    });
  });

  it("write() after child 'exit' (before 'close') returns false and calls back with ERR_STREAM_DESTROYED", async () => {
    const child = spawn(bunExe(), ["-e", "process.stdin.once('data', () => process.exit(0))"], {
      env: bunEnv,
      stdio: ["pipe", "ignore", "ignore"],
    });
    child.stdin.on("error", () => {});
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.stdin.write("go\n", err => (err ? reject(err) : resolve()));
    });
    await once(child, "exit");

    const { promise, resolve } = Promise.withResolvers();
    const ret = child.stdin.write("late", resolve);
    const cbErr = await promise;

    expect({ ret, cbCode: cbErr?.code }).toEqual({
      ret: false,
      cbCode: "ERR_STREAM_DESTROYED",
    });
  });
});

describe.skipIf(!isPosix)("stdio handed to the child", () => {
  // Prints whether O_NONBLOCK is set on each fd number given in argv.
  const probe = join(import.meta.dir, "..", "..", "bun", "spawn", "fixtures", "fd-nonblock-probe.js");

  it.concurrent("the ipc fd is blocking", async () => {
    // A child that is not bun or node does a plain write(2) on NODE_CHANNEL_FD.
    // On an O_NONBLOCK socket a large message is cut short and lost.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { spawn } = require("node:child_process");
         const child = spawn(process.execPath, [${JSON.stringify(probe)}, "3"], { stdio: ["inherit", "inherit", "inherit", "ipc"] });
         child.on("exit", code => process.exit(code ?? 1));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("3:blocking\n");
    expect(exitCode).toBe(0);
  });

  it.concurrent("a pipe slot after many ignore slots", async () => {
    // Run in a fresh process so the pipe's source fd is a low number, below
    // the slot it is dup2'd to. The close of each "ignore" slot used to hit it,
    // and spawn() then threw EBADF synchronously.
    const slots = 60;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { spawn, spawnSync } = require("node:child_process");
         const stdio = ["ignore", "ignore", "ignore", ...Array(${slots - 3}).fill("ignore"), "pipe"];
         const sync = spawnSync("true", [], { stdio });
         console.log("spawnSync:", sync.error?.code ?? "ok", sync.status);
         const child = spawn("true", [], { stdio });
         child.on("error", e => console.log("error event", e.code));
         child.on("exit", code => console.log("spawn:", code));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("spawnSync: ok 0\nspawn: 0\n");
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("extra stdio pipe at fd 3", () => {
  function spawnChild(script) {
    const child = spawn(bunExe(), ["-e", script], { env: bunEnv, stdio: ["ignore", "pipe", "pipe", "pipe"] });
    const readText = async stream => Buffer.concat(await Array.fromAsync(stream)).toString();
    const finished = Promise.all([readText(child.stdout), readText(child.stderr), once(child, "exit")]);
    return {
      pipe: child.stdio[3],
      result: () => finished.then(([stdout, stderr, [exitCode]]) => ({ stdout, stderr, exitCode })),
      async [Symbol.asyncDispose]() {
        child.stdio[3].destroy();
        child.kill();
        await finished;
      },
    };
  }
  function readBytes(stream, remaining) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const chunks = [];
    stream.on("data", chunk => {
      chunks.push(chunk);
      if ((remaining -= chunk.length) <= 0) resolve(Buffer.concat(chunks));
    });
    stream.on("error", reject).on("close", () => reject(new Error(`closed with ${remaining} bytes remaining`)));
    return promise;
  }

  it("transfers data in both directions concurrently", async () => {
    const size = 2 * 1024 * 1024;
    await using child = spawnChild(`
      const pipe = require("net").connect({ fd: 3 });
      const hash = new Bun.CryptoHasher("sha1");
      let remaining = ${size};
      pipe.on("data", chunk => {
        hash.update(chunk);
        if ((remaining -= chunk.length) === 0) console.log(hash.digest("hex"));
      });
      pipe.write(Buffer.alloc(${size}, "from child|"));
    `);
    const payload = Buffer.alloc(size, "from parent|");
    const written = new Promise(resolve => child.pipe.write(payload, resolve));
    expect((await readBytes(child.pipe, size)).equals(Buffer.alloc(size, "from child|"))).toBe(true);
    await written;
    child.pipe.end();
    expect(await child.result()).toEqual({ stdout: Bun.SHA1.hash(payload, "hex") + "\n", stderr: "", exitCode: 0 });
  });

  it.each([
    ["net.connect()", `const pipe = require("net").connect({ fd: 3 }); pipe.on("data", chunk => pipe.write(chunk))`],
    [
      "fs streams",
      `fs.createReadStream(null, { fd: 3, autoClose: false }).on("data", chunk => fs.writeSync(3, chunk)).on("error", () => {})`,
    ],
    ["Bun.file(3)", `for await (const chunk of Bun.file(3).stream()) await Bun.write(Bun.file(3), chunk)`],
  ])("echoes each message through %s", async (_, echoScript) => {
    await using child = spawnChild(`import fs from "fs"; ${echoScript}`);
    for (let i = 0; i < 50; i++) {
      child.pipe.write(`message ${i}`);
      expect(String((await once(child.pipe, "data"))[0])).toBe(`message ${i}`);
    }
    child.pipe.end();
    expect(await child.result()).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  });

  it.each([
    ["exits", "process.exit(0)"],
    ["closes the fd", "fs.closeSync(3); setInterval(() => {}, 1e6)"],
    ["is killed", "process.kill(process.pid, 'SIGKILL')"],
  ])("delivers buffered data and EOF after the child %s", async (_, closeScript) => {
    await using child = spawnChild(
      `const fs = require("fs"); fs.writeSync(3, Buffer.alloc(8000, "x")); ${closeScript}`,
    );
    expect(Buffer.concat(await Array.fromAsync(child.pipe)).toString()).toBe(Buffer.alloc(8000, "x").toString());
  });
});

describe.concurrent.skipIf(!isWindows)("child output written while the parent's event loop is blocked", () => {
  it.each([
    ["is fully read before 'exit'", 1, 20_000, 100_000, 1, `child.on("exit", report)`],
    ["is fully read when a write to the same pipe fails", 3, 1, 60_000, 4_000_000, `output.on("close", report)`],
  ])("%s", async (_, fd, firstWriteSize, lastWriteSize, parentWriteSize, reportScript) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { OpenProcess, WaitForSingleObject } = require("bun:ffi").dlopen("kernel32.dll", {
           OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
           WaitForSingleObject: { args: ["ptr", "u32"], returns: "u32" },
         }).symbols;
         const SYNCHRONIZE = 0x100000;
         const child = child_process.spawn(process.execPath, ["-e", process.argv[1]], { stdio: ["ignore", "pipe", "inherit", "pipe"] });
         const output = child.stdio[${fd}];
         const report = () => console.log(waitResult, bytesRead);
         let bytesRead = 0;
         let waitResult;
         child.stdio[3].on("error", () => {});
         output.on("data", chunk => {
           if ((bytesRead += chunk.length) !== ${firstWriteSize}) return;
           setImmediate(() => {
             child.stdio[3].write(Buffer.alloc(${parentWriteSize}));
             waitResult = WaitForSingleObject(OpenProcess(SYNCHRONIZE, 0, child.pid), 3000);
           });
         });
         ${reportScript};`,
        `fs.writeSync(${fd}, Buffer.alloc(${firstWriteSize})); fs.readSync(3, Buffer.alloc(1)); fs.writeSync(${fd}, Buffer.alloc(${lastWriteSize}));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: `0 ${firstWriteSize + lastWriteSize}\n`,
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent.skipIf(!isWindows)("large write completes while the writer's event loop is blocked", () => {
  const size = 12 * 1024 * 1024;
  const readStdinScript = `for (let n = 0, chunk = Buffer.alloc(65536); n < ${size}; ) n += fs.readSync(0, chunk);`;
  it.each([
    ["stdin.write()", `(child = child_process.spawn(cmd[0], cmd.slice(1))).stdin.write(bytes)`, readStdinScript],
    ["Buffer as stdin", `child = Bun.spawn(cmd, { stdin: bytes })`, readStdinScript],
    [
      "send()",
      `(child = Bun.spawn(cmd, { ipc() {}, serialization: "json" })).send(bytes.toString())`,
      `process.on("message", () => process.exit())`,
    ],
  ])("%s", async (_, writeScript, readScript) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { OpenProcess, WaitForSingleObject } = require("bun:ffi").dlopen("kernel32.dll", {
           OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
           WaitForSingleObject: { args: ["ptr", "u32"], returns: "u32" },
         }).symbols;
         const SYNCHRONIZE = 0x100000;
         const cmd = [process.execPath, "-e", process.argv[1]];
         const bytes = Buffer.alloc(${size}, "x");
         let child;
         ${writeScript};
         console.log(WaitForSingleObject(OpenProcess(SYNCHRONIZE, 0, child.pid), 30_000));
         child.kill();`,
        readScript,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  });
});

describe.concurrent("pending writes to a child's stdin", () => {
  const megabyte = 1024 * 1024;
  // The child does not read stdin until it receives an IPC message.
  function spawnChild(onMessageScript) {
    const child = spawn(
      bunExe(),
      ["-e", `process.once("message", () => { process.disconnect(); ${onMessageScript} }); console.log("ready");`],
      { env: bunEnv, stdio: ["pipe", "pipe", "inherit", "ipc"] },
    );
    child.stdout.setEncoding("utf8");
    child[Symbol.asyncDispose] = async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill("SIGKILL");
      await once(child, "exit");
    };
    return child;
  }
  const readStdout = async child => (await Array.fromAsync(child.stdout)).join("");
  const countBytesScript = `let n = 0; process.stdin.on("data", chunk => (n += chunk.length)).on("end", () => console.log(n));`;

  it("are delivered in order and call back in order", async () => {
    await using child = spawnChild(`Bun.stdin.bytes().then(bytes => console.log(Bun.SHA1.hash(bytes, "hex")))`);
    await once(child.stdout, "data");
    const chunks = Array.from({ length: 8 }, (_, i) => Buffer.alloc(i % 2 ? 3 : megabyte / 2, `${i}|`));
    const order = [];
    chunks.forEach((chunk, i) => child.stdin.write(chunk, error => order.push(error ?? i)));
    child.stdin.end();
    child.send("read");
    expect(await readStdout(child)).toBe(Bun.SHA1.hash(Buffer.concat(chunks), "hex") + "\n");
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it.todoIf(isWindows).each([
    ["is killed", child => child.kill("SIGKILL")],
    ["exits", child => child.send("exit")],
  ])("fail with at most one 'error' event when the child %s", async (_, stopChild) => {
    await using child = spawnChild("process.exit(0)");
    await once(child.stdout, "data");
    const errors = [];
    child.stdin.on("error", error => errors.push(error.code));
    const { promise, resolve } = Promise.withResolvers();
    child.stdin.write(Buffer.alloc(4 * megabyte), resolve);
    const closed = once(child, "close");
    stopChild(child);
    expect(await promise).toBeInstanceOf(Error);
    await closed;
    expect(errors.length).toBeLessThanOrEqual(1);
    expect(child.stdin.destroyed).toBe(true);
  });

  it("do not block EOF after destroy()", async () => {
    await using child = spawnChild(countBytesScript);
    await once(child.stdout, "data");
    child.stdin.on("error", () => {});
    child.stdin.write(Buffer.alloc(4 * megabyte));
    child.stdin.destroy();
    child.send("read");
    expect(await readStdout(child)).toMatch(/^\d+\n$/);
  });

  it("are flushed by end() before EOF", async () => {
    await using child = spawnChild(countBytesScript);
    await once(child.stdout, "data");
    child.stdin.end(Buffer.alloc(4 * megabyte));
    child.send("read");
    expect(await readStdout(child)).toBe(`${4 * megabyte}\n`);
  });

  it.each(["process.exit(0)", "child.kill()", "child.stdin.end(); child.kill()"])(
    "do not prevent the parent from exiting after %s",
    async exitScript => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 20_000)"], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
           process.on("exit", () => child.kill());
           Promise.resolve(child.stdin.write(Buffer.alloc(${4 * megabyte}))).catch(() => {});
           process.on("unhandledRejection", () => {});
           setImmediate(() => { console.log("exiting"); ${exitScript}; });`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
        stdout: "exiting\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    },
  );
});

// Node.js reads a pipe above stderr as it reads stdout and stderr, and returns the bytes in `output`:
// https://github.com/nodejs/node/blob/v26.3.0/src/spawn_sync.cc#L765-L786
describe("a pipe at stdio index >= 3 of a sync spawn", () => {
  const stdio = ["ignore", "pipe", "pipe", "pipe"];
  // More than a pipe holds on any platform: the child blocks if nothing reads it.
  const size = 1_000_000;
  // The call only returns at its timeout when the child is blocked.
  const timeout = 4000;

  // A child that writes `count` times `byte` to each `fd`, in order, then exits with `code`.
  function writer(writes, code = 0) {
    if (isWindows) {
      const script = writes.map(
        ([fd, byte, count]) =>
          `for (let b = Buffer.alloc(${count}, "${byte}"), n = 0; n < b.length; ) n += fs.writeSync(${fd}, b, n);`,
      );
      return [bunExe(), ["-e", `const fs = require("node:fs"); ${script.join(" ")} process.exit(${code});`]];
    }
    const script = writes.map(([fd, byte, count]) => `head -c ${count} /dev/zero | tr '\\0' ${byte} >&${fd}; `);
    return ["/bin/sh", ["-c", `${script.join("")}exit ${code}`]];
  }
  const lengths = output => output?.map(entry => entry?.length ?? null);

  it("spawnSync returns what the child writes, also when it is more than the pipe holds", () => {
    const { status, signal, error, output } = spawnSync(
      ...writer([
        [3, "c", size],
        [1, "a", 4],
      ]),
      { stdio, env: bunEnv, timeout },
    );
    expect({
      status,
      signal,
      error,
      lengths: lengths(output),
      intact: Buffer.alloc(size, "c").equals(output?.[3]),
    }).toEqual({
      status: 0,
      signal: null,
      error: undefined,
      lengths: [null, 4, 0, size],
      intact: true,
    });
  });

  // The child writes to the pipes at 3 and 6 and leaves the pipe at 5 alone.
  const slots = ["ignore", "pipe", "pipe", "pipe", "ignore", "pipe", "pipe"];
  const toSlots = writer([
    [3, "c", 3],
    [6, "f", 6],
    [1, "a", 1],
    [2, "b", 2],
  ]);

  it("output has an entry for each stdio slot", () => {
    const { output } = spawnSync(...toSlots, { stdio: slots, env: bunEnv });
    expect(output).toEqual([
      null,
      Buffer.from("a"),
      Buffer.from("bb"),
      Buffer.from("ccc"),
      null,
      Buffer.alloc(0),
      Buffer.from("ffffff"),
    ]);
  });

  it("encoding applies to every entry of output", () => {
    const { output } = spawnSync(...toSlots, { stdio: slots, env: bunEnv, encoding: "utf8" });
    expect(output).toEqual([null, "a", "bb", "ccc", null, "", "ffffff"]);
  });

  it("an entry above stderr that is not a pipe is null in output", () => {
    const { output } = spawnSync(...writer([[1, "a", 1]]), {
      stdio: ["ignore", "pipe", "pipe", "ignore", null, undefined],
      env: bunEnv,
      encoding: "utf8",
    });
    expect(output).toEqual([null, "a", "", null, null, null]);
  });

  it("execFileSync returns when the child writes more than the pipe holds", () => {
    const [file, args] = writer([
      [3, "c", size],
      [1, "a", 4],
    ]);
    expect(execFileSync(file, args, { stdio, env: bunEnv, encoding: "utf8", timeout })).toBe("aaaa");
  });

  it("the error that execFileSync throws has what the child wrote to the pipe", () => {
    const [file, args] = writer([[3, "c", 3]], 1);
    let error;
    try {
      execFileSync(file, args, { stdio, env: bunEnv, encoding: "utf8" });
    } catch (e) {
      error = e;
    }
    expect({ status: error?.status, output: error?.output }).toEqual({ status: 1, output: [null, "", "", "ccc"] });
  });

  // The pipe is not one of the descriptors that cmd.exe gives to the process it starts.
  it.skipIf(isWindows)("the error that execSync throws has what the child wrote to the pipe", () => {
    let error;
    try {
      execSync("printf ccc >&3; exit 1", { stdio, env: bunEnv, encoding: "utf8" });
    } catch (e) {
      error = e;
    }
    expect({ status: error?.status, output: error?.output }).toEqual({ status: 1, output: [null, "", "", "ccc"] });
  });

  // What jest-image-snapshot does: the child gets its input on stdin and answers on the pipe.
  it("spawnSync writes `input` to the child while it reads the pipe", () => {
    const input = Buffer.alloc(size, "i");
    // Copies stdin to the pipe. The end of a stdin pipe is an EOF error on Windows.
    const copy =
      `const fs = require("node:fs"); const chunk = Buffer.alloc(65536); for (;;) { let n = 0; ` +
      `try { n = fs.readSync(0, chunk); } catch (e) { if (e.code !== "EOF") throw e; } if (n === 0) break; ` +
      `for (let at = 0; at < n; ) at += fs.writeSync(3, chunk, at, n - at); }`;
    const [file, args] = isWindows ? [bunExe(), ["-e", copy]] : ["/bin/sh", ["-c", "cat >&3"]];
    const { status, signal, error, output } = spawnSync(file, args, {
      input,
      stdio: ["pipe", "ignore", "ignore", "pipe"],
      env: bunEnv,
      maxBuffer: 2 * size,
      timeout,
    });
    expect({
      status,
      signal,
      error,
      output: output?.map((entry, fd) => (fd === 3 ? input.equals(entry) : entry)),
    }).toEqual({
      status: 0,
      signal: null,
      error: undefined,
      output: [null, null, null, true],
    });
  });

  // Node.js has one maxBuffer for every output pipe of the call:
  // https://github.com/nodejs/node/blob/v26.3.0/src/spawn_sync.cc#L648-L655
  describe("maxBuffer", () => {
    const maxBuffer = 1000;
    const shapes = [
      ["stdout and the pipe", ["ignore", "pipe", "ignore", "pipe"], 500, 0],
      ["stderr and the pipe", ["ignore", "ignore", "pipe", "pipe"], 0, 500],
      ["the pipe when it is the only one", ["ignore", "ignore", "ignore", "pipe"], 0, 0],
    ];
    for (const [counted, stdio, out, err] of shapes) {
      for (const over of [0, 1]) {
        it(`counts ${counted}: ${over ? "one byte over the limit is ENOBUFS" : "at the limit"}`, () => {
          const three = maxBuffer - out - err + over;
          const writes = [[3, "c", three]];
          if (out) writes.push([1, "a", out]);
          if (err) writes.push([2, "b", err]);
          const result = spawnSync(...writer(writes), { stdio, env: bunEnv, maxBuffer });
          expect({ error: result.error?.code, lengths: lengths(result.output) }).toEqual({
            error: over ? "ENOBUFS" : undefined,
            lengths: [null, stdio[1] === "pipe" ? out : null, stdio[2] === "pipe" ? err : null, three],
          });
          // A child that goes over the limit is killed, unless it exits first.
          if (!over) expect([result.status, result.signal]).toEqual([0, null]);
        });
      }
    }

    // The read that crosses the limit ends every read of the call: what the other pipes hold by then is not read.
    // A read is 64 KiB at most.
    it.skipIf(isWindows)("the call keeps at most one read above the limit when the child floods every pipe", () => {
      const flood = [1, 2, 3].map(fd => `head -c 50000000 /dev/zero >&${fd} & `).join("");
      const { error, output } = spawnSync("/bin/sh", ["-c", `${flood}wait`], { stdio, env: bunEnv, maxBuffer });
      const kept = lengths(output).reduce((sum, length) => sum + (length ?? 0), 0);
      expect({
        error: error?.code,
        over: kept > maxBuffer,
        oneRead: kept <= maxBuffer + 64 * 1024,
      }).toEqual({
        error: "ENOBUFS",
        over: true,
        oneRead: true,
      });
    });
  });

  // The descendant has nothing of the call but the pipe. It reads the pipe, which never has a byte for it, so it
  // exits when the call closes its end.
  describe.skipIf(isWindows)("a descendant of the child holds the pipe", () => {
    it("the call waits for the end of the pipe, as it does for stdout", () => {
      // The descendant writes once the child is gone: `kill -0` fails when the call has seen the child exit.
      const script = "printf early >&3; (while kill -0 $$; do :; done; printf late >&3) >/dev/null 2>&1 & exit 0";
      const { status, signal, error, output } = spawnSync("/bin/sh", ["-c", script], {
        stdio,
        env: bunEnv,
        encoding: "utf8",
      });
      expect({ status, signal, error, output }).toEqual({
        status: 0,
        signal: null,
        error: undefined,
        output: [null, "", "", "earlylate"],
      });
    });

    it("timeout ends the wait", () => {
      const script = "printf early >&3; (read _ <&3) >/dev/null 2>&1 & exit 0";
      const { status, signal, error, output } = spawnSync("/bin/sh", ["-c", script], {
        stdio,
        env: bunEnv,
        encoding: "utf8",
        timeout: 500,
      });
      expect({ status, signal, error: error?.code, output }).toEqual({
        status: 0,
        signal: null,
        error: "ETIMEDOUT",
        output: [null, "", "", "early"],
      });
    });
  });

  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/child_process.js#L1035-L1043
  describe("an 'ipc' entry throws ERR_IPC_SYNC_FORK", () => {
    const ipc = ["ignore", "pipe", "pipe", "ipc"];
    it.each([
      ["spawnSync", () => spawnSync(bunExe(), ["-e", ""], { stdio: ipc, env: bunEnv })],
      ["spawnSync, at index 0", () => spawnSync(bunExe(), ["-e", ""], { stdio: ["ipc", "pipe", "pipe"], env: bunEnv })],
      ["execFileSync", () => execFileSync(bunExe(), ["-e", ""], { stdio: ipc, env: bunEnv })],
      ["execSync", () => execSync("exit 0", { stdio: ipc, env: bunEnv })],
    ])("%s", (_, call) => {
      expect(call).toThrow(
        expect.objectContaining({ code: "ERR_IPC_SYNC_FORK", message: "IPC cannot be used with synchronous forks" }),
      );
    });
  });
});
