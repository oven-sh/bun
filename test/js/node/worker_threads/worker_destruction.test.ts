import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isASAN, isCI, isWindows, tempDir } from "harness";
import { once } from "node:events";
import { closeSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { join } from "path";

describe("Worker destruction", () => {
  const method = ["Bun.connect", "Bun.listen", "fetch"];
  describe.each(method)("bun when %s is used in a Worker that is terminating", method => {
    test.concurrent("exits cleanly", async () => {
      expect(await bunRun([join(import.meta.dir, "worker_thread_check.ts"), method])).toSpawn();
    });
  });

  test("trackUnmanagedFds: what fs.open() returned is closed when the Worker exits", async () => {
    const worker = new Worker(
      `require("worker_threads").parentPort.postMessage(require("fs").openSync(process.execPath))`,
      {
        eval: true,
      },
    );
    const [[fd]] = await Promise.all([once(worker, "message"), once(worker, "exit")]);
    expect(() => closeSync(fd)).toThrow(expect.objectContaining({ code: "EBADF" }));
  });

  // The worker owns a child process whose stdin pipe has a large write in flight that can never
  // complete (the child never reads). Terminating the worker must close that pipe through its owner
  // rather than wait for the write; otherwise the worker thread never finishes and terminate() hangs.
  test.concurrent("terminate() a Worker with a child process and a pending stdin write", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("worker_threads");
        const w = new Worker(\`
          const { parentPort } = require("worker_threads");
          const p = Bun.spawn({ cmd: [process.execPath, "-e", "setInterval(() => {}, 1000)"], stdin: "pipe", stdout: "ignore", stderr: "ignore" });
          p.stdin.write(Buffer.alloc(4 << 20));
          p.stdin.flush();
          parentPort.postMessage(p.pid);
        \`, { eval: true });
        w.on("error", e => { console.error(e); process.exit(2); });
        w.on("message", async pid => {
          const code = await w.terminate();
          try { process.kill(pid); } catch {}
          console.log("terminated " + code);
          process.exit(0);
        });
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("terminated 1");
    expect(exitCode).toBe(0);
  });

  // two private mimalloc heaps on one thread, then thread exit: mimalloc's teardown used to read a freed per-thread heap-slot array (debug builds abort with `threadlocal.c: "tls!=NULL"`)
  test.concurrent("a Worker that used several allocator heaps exits cleanly", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("worker_threads");
        const w = new Worker(\`
          Bun.TOML.parse("a = 1");
          new Bun.Transpiler().transformSync("export const b = 2;");
        \`, { eval: true });
        w.on("error", e => { console.error(e); process.exit(2); });
        w.on("exit", code => console.log("worker exit " + code));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("worker exit 0\n");
    expect(exitCode).toBe(0);
  });

  describe.skipIf(!isASAN || isWindows)("a Worker frees what its thread and its realms allocated", () => {
    test.concurrent.each([
      ["event names", `new AbortController().signal.addEventListener("abort", () => {});`],
      ["crypto.subtle with a pending promise", `crypto.subtle.digest("SHA-256", new Uint8Array(1)); process.exit();`],
      ["a ShadowRealm", `new ShadowRealm().evaluate("1");`],
      [
        "a spy that was not restored",
        `const key = "key" + Math.random(); require("bun:test").spyOn({ [key]() {} }, key);`,
      ],
      [
        "request trailers",
        `const server = require("http").createServer((req, res) => req.resume().on("end", () => res.end()));
         server.listen(0, "127.0.0.1", () => {
           require("net")
             .connect(server.address().port, "127.0.0.1")
             .end("POST / HTTP/1.1\\r\\nHost: a\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n0\\r\\nx: " + Buffer.alloc(100, "a") + "\\r\\n\\r\\n")
             .resume()
             .on("close", () => server.close());
         });`,
      ],
    ])("%s", async (_, code) => {
      // leaksan.supp hides what is allocated while a module is evaluated, so the code runs from an immediate.
      const worker = `setImmediate(() => { ${code} });`;
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}])))
             .addEventListener("close", ({ code }) => console.log("worker exit " + code));`,
        ],
        env: {
          ...bunEnv,
          // Makes WTF allocate with the system malloc, which LeakSanitizer tracks.
          Malloc: "1",
          BUN_DESTRUCT_VM_ON_EXIT: "1",
          ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
          LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "worker exit 0\n", stderr: "", exitCode: 0 });
    });
  });
});

// The process that the tests below run a fixture in, where nothing else opens a descriptor. A number that was closed can
// name another file by now, so each Worker opens a file of its own, and isOpen() asks whether the number still names that file.
const descriptorFixture = (body: string) => `
  const { Worker } = require("node:worker_threads");
  const fs = require("node:fs");
  const path = require("node:path");
  let files = 0;
  function newFile() {
    const file = path.join(__dirname, "file" + files);
    fs.writeFileSync(file, Buffer.alloc(++files, "x"));
    return file;
  }
  function isOpen(fd, file) {
    try {
      const opened = fs.fstatSync(fd, { bigint: true });
      const named = fs.statSync(file, { bigint: true });
      return opened.ino === named.ino && opened.dev === named.dev && opened.size === named.size;
    } catch {
      return false;
    }
  }
  // -2 is the descriptor of a Worker that cannot say which one it has: whichever names the file.
  function stateOf(fd, file) {
    if (fd === -1) throw new Error("the Worker opened nothing");
    const open = (fd === -2 ? Array.from({ length: 1024 }, (_, fd) => fd) : [fd]).filter(fd => isOpen(fd, file));
    for (const fd of open) fs.closeSync(fd);
    return open.length === 0 ? "closed" : "open";
  }
  // Runs source in a Worker, which gives report() the descriptor that it opened. Answers with the state of that descriptor
  // after the "exit" event of the Worker, and with the exit code.
  async function run(source, options = {}, terminate = false) {
    const file = newFile();
    const shared = new Int32Array(new SharedArrayBuffer(4)).fill(-1);
    const worker = new Worker(
      'const { parentPort, workerData: { file, shared } } = require("node:worker_threads"); const fs = require("node:fs");' +
        "const report = fd => { Atomics.store(shared, 0, fd); parentPort.postMessage(fd); };" +
        source,
      Object.assign(options, { eval: true, workerData: { file, shared } }),
    );
    worker.on("error", error => error.message === "expected" || console.error(error));
    if (terminate) worker.once("message", () => worker.terminate());
    const exitCode = await new Promise(resolve => worker.on("exit", resolve));
    return [stateOf(Atomics.load(shared, 0), file), exitCode];
  }
  (async () => {
    ${body}
  })();
`;

async function runDescriptorFixture(body: string, files: Record<string, string> = {}) {
  using dir = tempDir("worker-descriptors", { ...files, "main.js": descriptorFixture(body) });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return JSON.parse(stdout);
}

// What a Worker of node:worker_threads closes when it exits, and what it leaves open. Node.js v26.3.0 gives the same answers.
describe.concurrent("trackUnmanagedFds", () => {
  test("the option is read as Node.js reads it: !!(options.trackUnmanagedFds ?? true), once", async () => {
    const result = await runDescriptorFixture(`
      let getterCalls = 0;
      const options = {
        "omitted": {},
        "undefined": { trackUnmanagedFds: undefined },
        "null": { trackUnmanagedFds: null },
        "true": { trackUnmanagedFds: true },
        "1": { trackUnmanagedFds: 1 },
        "'false'": { trackUnmanagedFds: "false" },
        "{}": { trackUnmanagedFds: {} },
        "false": { trackUnmanagedFds: false },
        "0": { trackUnmanagedFds: 0 },
        "''": { trackUnmanagedFds: "" },
        "NaN": { trackUnmanagedFds: NaN },
        "inherited false": Object.create({ trackUnmanagedFds: false }),
        "false that is not enumerable": Object.defineProperty({}, "trackUnmanagedFds", { value: false }),
        "getter of false": { get trackUnmanagedFds() { getterCalls++; return false; } },
      };
      const result = {};
      await Promise.all(
        Object.entries(options).map(async ([name, value]) => {
          result[name] = (await run("report(fs.openSync(file));", value))[0];
        }),
      );
      console.log(JSON.stringify({ ...result, getterCalls }));
    `);
    expect(result).toEqual({
      "omitted": "closed",
      "undefined": "closed",
      "null": "closed",
      "true": "closed",
      "1": "closed",
      "'false'": "closed",
      "{}": "closed",
      "false": "open",
      "0": "open",
      "''": "open",
      "NaN": "open",
      "inherited false": "open",
      "false that is not enumerable": "open",
      "getter of false": "open",
      getterCalls: 1,
    });
  });

  test("what every form of fs.open() gave is closed however the Worker exits, and left open with `false`", async () => {
    const result = await runDescriptorFixture(`
      const open = "report(fs.openSync(file));";
      const idle = "setInterval(() => {}, 1000);";
      const scenarios = {
        "openSync, the loop drains": [open],
        "openSync, process.exit()": [open + "process.exit(3);"],
        "openSync, an uncaught exception": [open + "setImmediate(() => { throw new Error('expected'); });"],
        "openSync, terminate()": [open + idle, true],
        "open": ["fs.open(file, (error, fd) => report(fd));"],
        "promisified open": ["require('node:util').promisify(fs.open)(file).then(report);"],
        "read stream, terminate()": [
          "const stream = fs.createReadStream(file, { highWaterMark: 1 }).on('open', fd => { stream.pause(); report(fd); });" + idle,
          true,
        ],
        "write stream, terminate()": ["fs.createWriteStream(file).on('open', report);" + idle, true],
        "openSync in an 'exit' listener": ["process.on('exit', () => Atomics.store(shared, 0, fs.openSync(file)));"],
      };
      const result = {};
      await Promise.all(
        Object.entries(scenarios).map(async ([name, [source, terminate]]) => {
          result[name] = {
            default: await run(source, {}, terminate),
            false: await run(source, { trackUnmanagedFds: false }, terminate),
          };
        }),
      );
      console.log(JSON.stringify(result));
    `);
    const exitsWith = (exitCode: number) => ({ default: ["closed", exitCode], false: ["open", exitCode] });
    expect(result).toEqual({
      "openSync, the loop drains": exitsWith(0),
      "openSync, process.exit()": exitsWith(3),
      "openSync, an uncaught exception": exitsWith(1),
      "openSync, terminate()": exitsWith(1),
      "open": exitsWith(0),
      "promisified open": exitsWith(0),
      "read stream, terminate()": exitsWith(1),
      "write stream, terminate()": exitsWith(1),
      "openSync in an 'exit' listener": exitsWith(0),
    });
  });

  test("fs.close() takes the number back: the exit of the Worker leaves the next file of that number open", async () => {
    const result = await runDescriptorFixture(`
      const result = { "never closed": (await run("report(fs.openSync(file));"))[0] };
      const closes = {
        closeSync: "fs.closeSync(fd); parentPort.postMessage(fd);",
        close: "fs.close(fd, () => parentPort.postMessage(fd));",
      };
      for (const [name, close] of Object.entries(closes)) {
        const file = newFile();
        const worker = new Worker(
          'const { parentPort, workerData } = require("node:worker_threads"); const fs = require("node:fs");' +
            "const fd = fs.openSync(workerData);" + close + 'parentPort.once("message", () => {});',
          { eval: true, workerData: file },
        );
        const fd = await new Promise(resolve => worker.once("message", resolve));
        // The lowest free number, which is the one the Worker has just closed.
        const reopened = fs.openSync(file);
        worker.postMessage("exit");
        await new Promise(resolve => worker.on("exit", resolve));
        result[name] = { sameNumber: reopened === fd, state: stateOf(reopened, file) };
      }
      console.log(JSON.stringify(result));
    `);
    expect(result).toEqual({
      "never closed": "closed",
      closeSync: { sameNumber: true, state: "open" },
      close: { sameNumber: true, state: "open" },
    });
  });

  test("a Worker that a tracking Worker makes tracks, whatever its own option says", async () => {
    const result = await runDescriptorFixture(`
      // The outer Worker stores the state of the descriptor of the inner one at the "exit" event of the inner one.
      async function nested(outerOptions, innerOptions) {
        const file = newFile();
        const shared = new Int32Array(new SharedArrayBuffer(8)).fill(-1);
        const inner =
          'const { file, shared } = require("node:worker_threads").workerData; Atomics.store(shared, 0, require("node:fs").openSync(file));';
        const outer = new Worker(
          'const { Worker, workerData } = require("node:worker_threads"); const fs = require("node:fs");' +
            isOpen +
            "const inner = new Worker(" + JSON.stringify(inner) + ", { eval: true, workerData, ..." + JSON.stringify(innerOptions) + " });" +
            'inner.on("exit", () => Atomics.store(workerData.shared, 1, +isOpen(Atomics.load(workerData.shared, 0), workerData.file)));',
          { eval: true, workerData: { file, shared }, ...outerOptions },
        );
        outer.on("error", console.error);
        await new Promise(resolve => outer.on("exit", resolve));
        return { atExitOfInner: ["closed", "open"][Atomics.load(shared, 1)], atExitOfOuter: stateOf(Atomics.load(shared, 0), file) };
      }
      const [defaultInDefault, falseInDefault, defaultInFalse, falseInFalse] = await Promise.all([
        nested({}, {}),
        nested({}, { trackUnmanagedFds: false }),
        nested({ trackUnmanagedFds: false }, {}),
        nested({ trackUnmanagedFds: false }, { trackUnmanagedFds: false }),
      ]);
      console.log(JSON.stringify({ defaultInDefault, falseInDefault, defaultInFalse, falseInFalse }));
    `);
    const closed = { atExitOfInner: "closed", atExitOfOuter: "closed" };
    expect(result).toEqual({
      defaultInDefault: closed,
      falseInDefault: closed,
      defaultInFalse: closed,
      falseInFalse: { atExitOfInner: "open", atExitOfOuter: "open" },
    });
  });

  // Node.js has no global Worker. Bun's tracks only when `trackUnmanagedFds` is set.
  test("the global Worker closes what fs.open() gave only with `trackUnmanagedFds: true`", async () => {
    const result = await runDescriptorFixture(
      `
      const result = {};
      await Promise.all(
        [["default", {}], ["true", { trackUnmanagedFds: true }], ["false", { trackUnmanagedFds: false }]].map(async ([name, options]) => {
          const file = newFile();
          const shared = new Int32Array(new SharedArrayBuffer(4)).fill(-1);
          const worker = new globalThis.Worker(path.join(__dirname, "worker.js"), options);
          worker.addEventListener("error", console.error);
          const opened = new Promise(resolve => worker.addEventListener("message", resolve, { once: true }));
          worker.postMessage({ file, shared });
          await opened;
          const closed = new Promise(resolve => worker.addEventListener("close", resolve, { once: true }));
          worker.terminate();
          await closed;
          result[name] = stateOf(Atomics.load(shared, 0), file);
        }),
      );
      console.log(JSON.stringify(result));
    `,
      {
        "worker.js": `
          self.onmessage = ({ data: { file, shared } }) => {
            Atomics.store(shared, 0, require("node:fs").openSync(file));
            postMessage("opened");
          };
        `,
      },
    );
    expect(result).toEqual({ default: "open", true: "closed", false: "open" });
  });
});

// Node.js closes a FileHandle when the thread that has it ends, whatever `trackUnmanagedFds` says: the FileHandle owns its
// descriptor. Node.js v26.3.0 gives the same answers.
describe.concurrent("a FileHandle of a Worker", () => {
  test("is closed however the Worker exits, with and without `trackUnmanagedFds`", async () => {
    const result = await runDescriptorFixture(`
      const keep = "fs.promises.open(file).then(handle => { globalThis.handle = handle; report(handle.fd); ";
      const idle = "setInterval(() => {}, 1000);";
      const scenarios = {
        "the loop drains": [keep + "});"],
        "process.exit()": [keep + "process.exit(3); });"],
        "an uncaught exception": [keep + "setImmediate(() => { throw new Error('expected'); }); });"],
        "terminate()": [keep + "});" + idle, true],
        // What writes the file is a FileHandle that script never sees.
        "terminate(), writeFile() of an iterable that has not ended": [
          "fs.promises.writeFile(file, (async function* () { yield 'x'; report(-2); await new Promise(() => {}); })());" + idle,
          true,
        ],
      };
      const result = {};
      await Promise.all(
        Object.entries(scenarios).map(async ([name, [source, terminate]]) => {
          result[name] = {
            default: await run(source, {}, terminate),
            false: await run(source, { trackUnmanagedFds: false }, terminate),
          };
        }),
      );
      console.log(JSON.stringify(result));
    `);
    const exitsWith = (exitCode: number) => ({ default: ["closed", exitCode], false: ["closed", exitCode] });
    expect(result).toEqual({
      "the loop drains": exitsWith(0),
      "process.exit()": exitsWith(3),
      "an uncaught exception": exitsWith(1),
      "terminate()": exitsWith(1),
      "terminate(), writeFile() of an iterable that has not ended": exitsWith(1),
    });
  });

  test("in a transferList is the Worker's from the start: its exit closes it, and the sender closes nothing", async () => {
    const result = await runDescriptorFixture(`
      async function transfer(source, { workerData = handle => ({ handle }), terminate = false } = {}) {
        const file = newFile();
        const handle = await fs.promises.open(file);
        const fd = handle.fd;
        const worker = new Worker('const { parentPort, workerData } = require("node:worker_threads");' + source, {
          eval: true,
          trackUnmanagedFds: false,
          workerData: workerData(handle),
          transferList: [handle],
        });
        worker.on("error", console.error);
        const messages = [];
        worker.on("message", message => messages.push(message));
        const exited = new Promise(resolve => worker.on("exit", resolve));
        const ofSender = handle.fd;
        if (terminate) worker.terminate();
        await handle.close();
        await exited;
        return { ofSender, messages, state: stateOf(fd, file) };
      }
      const result = {
        "terminate() at once": await transfer("", { terminate: true }),
        "never read": await transfer(""),
        "read, and left open": await transfer('workerData.handle.readFile("utf8").then(text => parentPort.postMessage(text));'),
        "not in workerData": await transfer("", { workerData: () => ({}) }),
      };
      console.log(JSON.stringify(result));
    `);
    const closed = { ofSender: -1, messages: [], state: "closed" };
    expect(result).toEqual({
      "terminate() at once": closed,
      "never read": closed,
      "read, and left open": { ...closed, messages: ["xxx"] },
      "not in workerData": closed,
    });
  });

  // Node.js has no global Worker.
  test("of the global Worker is closed when the Worker is terminated", async () => {
    const result = await runDescriptorFixture(
      `
      const file = newFile();
      const shared = new Int32Array(new SharedArrayBuffer(4)).fill(-1);
      const worker = new globalThis.Worker(path.join(__dirname, "worker.js"));
      worker.addEventListener("error", console.error);
      const opened = new Promise(resolve => worker.addEventListener("message", resolve, { once: true }));
      worker.postMessage({ file, shared });
      await opened;
      const closed = new Promise(resolve => worker.addEventListener("close", resolve, { once: true }));
      worker.terminate();
      await closed;
      console.log(JSON.stringify(stateOf(Atomics.load(shared, 0), file)));
    `,
      {
        "worker.js": `
          self.onmessage = async ({ data: { file, shared } }) => {
            globalThis.handle = await require("node:fs/promises").open(file);
            Atomics.store(shared, 0, globalThis.handle.fd);
            postMessage("opened");
          };
        `,
      },
    );
    expect(result).toBe("closed");
  });
});

describe.concurrent.skipIf(!isWindows)("Worker exit closes the handles of open resources", () => {
  const prelude = `
    const fs = require("fs");
    const net = require("net");
    const { once } = require("events");
    const { parentPort, workerData } = require("worker_threads");
    const pipeName = suffix => "\\\\\\\\.\\\\pipe\\\\" + workerData + suffix;
    const idleCmd = [process.execPath, "-e", "setTimeout(() => {}, 30_000)"];
    const childPids = [];
    const strongRefs = [];
    const payload = Buffer.alloc(4 << 20);
    const spawn = (cmd, options) => {
      const child = Bun.spawn(cmd, options);
      childPids.push(child.pid);
      strongRefs.push(child);
      return child;
    };
    async function connectPair(address) {
      const server = net.createServer({ pauseOnConnect: true });
      await once(server.listen(address), "listening");
      const client = net.connect(server.address()).on("error", () => {});
      const [[accepted]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
      strongRefs.push(server);
      return [client, accepted.on("error", () => {})];
    }
    const tcpAddress = { port: 0, host: "127.0.0.1" };
  `;
  const resources: [string, string][] = [
    [
      "timers",
      `setInterval(() => {}, 1); setTimeout(() => {}, 1e6); setImmediate(function reschedule() { setImmediate(reschedule); })`,
    ],
    ["listening TCP socket", `await once(net.createServer().listen(tcpAddress), "listening")`],
    ["reading TCP socket", `(await connectPair(tcpAddress)).forEach(socket => socket.resume())`],
    [
      "TCP socket with a pending write",
      `const [client] = await connectPair(tcpAddress); client.write(payload); client.write(payload); client.write(payload)`,
    ],
    ["TCP socket after peer FIN", `const [client] = await connectPair(tcpAddress); client.end("bye")`],
    [
      "connecting TCP socket",
      `const server = net.createServer(); await once(server.listen(tcpAddress), "listening"); net.connect(server.address())`,
    ],
    ["UDP socket", `strongRefs.push(await Bun.udpSocket({ hostname: "127.0.0.1", socket: { data() {} } }))`],
    [
      "in-flight fetch()",
      `const requestReceived = Promise.withResolvers(); const server = Bun.serve({ port: 0, fetch: () => { requestReceived.resolve(); return new Promise(() => {}); } }); fetch(server.url).catch(() => {}); await requestReceived.promise`,
    ],
    ["listening named pipe", `await once(net.createServer().listen(pipeName("a")), "listening")`],
    ["reading named pipe", `(await connectPair(pipeName("b"))).forEach(socket => socket.resume())`],
    ["named pipe with a pending write", `(await connectPair(pipeName("c")))[0].write(payload)`],
    [
      "connecting named pipes",
      `await once(net.createServer().listen(pipeName("d")), "listening"); for (let i = 0; i < 24; i++) net.connect(pipeName("d")).on("error", () => {})`,
    ],
    ["subprocess", `spawn(idleCmd, { stdio: ["ignore", "ignore", "ignore"] })`],
    [
      "subprocess with pending stdout and stderr reads",
      `const child = spawn(idleCmd, { stdio: ["ignore", "pipe", "pipe"] }); child.stdout.text(); child.stderr.text()`,
    ],
    [
      "subprocess with a pending stdin write",
      `const child = spawn(idleCmd, { stdio: ["pipe", "ignore", "ignore"] }); child.stdin.write(payload); child.stdin.flush()`,
    ],
    ["subprocess with Buffer stdin", `spawn(idleCmd, { stdio: [payload, "ignore", "ignore"] })`],
    [
      "subprocess with an IPC channel",
      `spawn(idleCmd, { stdio: ["ignore", "ignore", "ignore"], ipc() {} }).send(payload.toString())`,
    ],
    [
      "subprocess with an extra stdio pipe",
      `const child = require("child_process").spawn(idleCmd[0], idleCmd.slice(1), { stdio: ["ignore", "ignore", "ignore", "pipe"] }); childPids.push(child.pid); child.stdio[3].resume().write(payload)`,
    ],
    ["subprocess in a terminal", `spawn(idleCmd, { terminal: { data() {} } })`],
    ["killed subprocess", `spawn(idleCmd, { stdio: ["pipe", "pipe", "pipe"] }).kill()`],
    ["spawnSync event loop", `Bun.spawnSync([process.execPath, "-e", "0"], { timeout: 30_000 })`],
    [
      "fs.watch watchers",
      `fs.watch(".", () => {}); fs.watch("main.js", () => {}); fs.watch(".", { recursive: true }, () => {})`,
    ],
    ["fs.watch with a pending event", `fs.watch(".", () => {}); fs.writeFileSync("touched", "x")`],
    [
      "in-flight file operations",
      `fs.writeFileSync("payload", payload); for (let i = 0; i < 20; i++) { fs.promises.readFile("payload"); Bun.file("payload").bytes(); Bun.write("copy" + i, payload); }`,
    ],
    [
      "file streams",
      `fs.writeFileSync("payload", payload); strongRefs.push(Bun.file("payload").stream().getReader().read(), fs.createReadStream("payload").resume()); const sink = Bun.file("sink").writer(); sink.write(payload); sink.flush()`,
    ],
    ["pending stdin read", `Bun.stdin.stream().getReader().read()`],
    [
      "nested Worker",
      `const nested = new (require("worker_threads").Worker)("setInterval(() => {}, 1)", { eval: true }); await once(nested, "online")`,
    ],
  ];

  describe.each([
    ["terminate()", "", 1],
    ["process.exit()", "process.exit(7)", 7],
    ["an uncaught exception", "throw new Error('expected')", 1],
  ])("after %s", (_, exitScript, expectedExitCode) => {
    test.each(resources)("%s", async (name, openScript) => {
      using dir = tempDir("worker-handles", {
        "worker.js": `
          ${prelude}
          (async () => {
            ${openScript};
            parentPort.postMessage(childPids);
            setImmediate(() => { ${exitScript} });
            parentPort.on("message", () => {});
          })();
        `,
        "main.js": `
          const { Worker } = require("worker_threads");
          const { once } = require("events");
          const net = require("net");
          const ntdll = require("bun:ffi").dlopen("ntdll.dll", {
            NtQueryInformationProcess: { args: ["i64", "u32", "ptr", "u32", "ptr"], returns: "i32" },
            NtQueryObject: { args: ["i64", "u32", "ptr", "u32", "ptr"], returns: "i32" },
          }).symbols;
          const snapshot = Buffer.alloc(1 << 20);
          const info = Buffer.alloc(1024);
          // Up to Windows Server 2022, ClosePseudoConsole() leaves this handle open. A console that is not closed has files too.
          const isConsoleHost = handle =>
            // ProcessImageFileName
            ntdll.NtQueryInformationProcess(handle, 27, info, info.length, null) >= 0 &&
            /\\\\conhost\\.exe$/i.test(info.toString("utf16le", 16, 16 + info.readUInt16LE(0)));
          const countHandles = () => {
            // PROCESS_HANDLE_SNAPSHOT_INFORMATION
            const status = ntdll.NtQueryInformationProcess(-1n, 51, snapshot, snapshot.length, null);
            if (status < 0) throw new Error("NtQueryInformationProcess: " + status);
            const counts = {};
            for (let i = 0, length = Number(snapshot.readBigUInt64LE(0)); i < length; i++) {
              const handle = snapshot.readBigInt64LE(16 + i * 40);
              // OBJECT_TYPE_INFORMATION. Fails for a handle that is closed by now.
              if (ntdll.NtQueryObject(handle, 2, info, info.length, null) < 0) continue;
              const name = info.toString("utf16le", 104, 104 + info.readUInt16LE(0));
              if (name === "Process" && isConsoleHost(handle)) continue;
              counts[name] = (counts[name] ?? 0) + 1;
            }
            return counts;
          };
          (async () => {
            // The first connect() of a process starts a helper in Winsock that stays.
            const server = net.createServer(socket => socket.destroy());
            await once(server.listen(0, "127.0.0.1"), "listening");
            await once(net.connect(server.address()).on("error", () => {}).resume(), "close");
            const exitCodes = [];
            const round = async () => {
              // Every round reuses the pipe names, so the previous round must have released them.
              const worker = new Worker(__dirname + "/worker.js", { workerData: "bun-test-" + process.pid });
              worker.on("error", error => error.message === "expected" || console.error(error));
              const exited = new Promise(resolve => worker.once("exit", resolve));
              const [childPids] = await once(worker, "message");
              if (${!exitScript}) worker.terminate();
              exitCodes.push(await exited);
              for (const pid of childPids) try { process.kill(pid, "SIGKILL"); } catch {}
            };
            await round();
            await round();
            const before = countHandles();
            for (let i = 0; i < 6; i++) await round();
            // Each of the two pool threads keeps a Thread and an Event from its first call to Winsock, and an Event
            // from its first read. The collector of this thread starts when it is needed.
            const allowed = { Thread: 3, Event: 4 };
            const leaks = () =>
              Object.entries(countHandles())
                .map(([name, count]) => [name, count - (before[name] ?? 0)])
                .filter(([name, growth]) => growth > (allowed[name] ?? 0));
            // Handles in use by another thread are closed when its task finishes.
            for (const deadline = Date.now() + ${isCI ? 20_000 : 2000}; leaks().length && Date.now() < deadline; ) await Bun.sleep(5);
            console.log(JSON.stringify({ exitCodes: [...new Set(exitCodes)], counted: before.File > 0, leaks: leaks() }));
            server.close();
          })();
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), join(String(dir), "main.js")],
        // The console host inherits it, and on Windows Server 2019 can stay after its terminal is closed.
        cwd: name === "subprocess in a terminal" ? import.meta.dir : String(dir),
        // Few threads that start on their own: they hold handles too.
        env: { ...bunEnv, UV_THREADPOOL_SIZE: "2", BUN_JSC_useConcurrentJIT: "0", BUN_JSC_numberOfGCMarkers: "1" },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      expect(JSON.parse(stdout)).toEqual({ exitCodes: [expectedExitCode], counted: true, leaks: [] });
    });
  });
});
