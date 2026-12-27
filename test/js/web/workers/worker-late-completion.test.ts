// A worker VM is destroyed only after everything it sent to another thread has
// come back (src/jsc/VmHandle.rs): work out on the thread pool / HTTP thread /
// bundle thread holds a *ticket* on the VM, and the worker's teardown waits
// for every ticket — releasing whatever arrives meanwhile on its own thread,
// heap alive — before the JSC VM goes. Something that merely refers to the
// worker from elsewhere (another thread's MessagePort, the child-process
// waiter thread) holds no ticket; its post is delivered-and-released while the
// worker drains, or refused once it has closed, and it frees its own payload.
//
// Here each of those paths runs deterministically for one producer at a time:
// with BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE the other thread's post is held
// until the worker's teardown is already waiting, so it always lands *during*
// the wait, and the runtime names it on stderr. A row passes only if the named
// line appeared (the work really was on another thread, really came back
// during teardown, and — for ticketed work — was taken through the door at
// the expected site) and the process exited cleanly; on the ASAN build the
// release paths are also checked for use-after-free and leaks. Builds with
// debug assertions only (debug, ASAN): the gate does not exist in release.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isAndroid,
  isASAN,
  isDebug,
  isGlibcVersionAtLeast,
  isLinux,
  isMacOS,
  isWindows,
  tempDir,
} from "harness";
import { mkfifo } from "mkfifo";
import fs from "node:fs";
import path from "node:path";
import type { ReadableStreamDefaultReader } from "node:stream/web";

type Row = {
  name: string;
  // Runs in the worker before it exits; starts exactly one piece of off-thread work.
  worker: string;
  // Runs in the parent before the worker is created; may add to `data` (workerData).
  prelude?: string;
  // Runs in the parent once the worker says it is set up (for producers on the parent's side).
  parent?: string;
  // Runs in the worker after that, and returns once the teardown can no longer call the post off.
  untilPosted?: string;
  // Runs in the parent when the worker has exited (release what the prelude holds).
  onExit?: string;
  env?: Record<string, string>;
  files?: Record<string, string>;
  skip?: boolean;
} & (Ticketed | Weak);
// Ticketed work: substring of the site (file) the ticket was taken at, as
// logged by "[vm] late completion from <file>:<line>".
type Ticketed = { ticket: string; weak?: never };
// Weak posters: the task tag logged by "[vm] late post: <tag> (...)".
type Weak = { weak: string; ticket?: never };

const ROWS: Row[] = [
  // ── thread pool: bun_jsc::Job ────────────────────────────────────────────
  { name: "fs.readFile", worker: `require("node:fs").readFile(process.execPath, () => {});`, ticket: "node_fs.rs" },
  { name: "fs.promises.stat", worker: `require("node:fs").promises.stat(process.execPath);`, ticket: "node_fs.rs" },
  { name: "fs.realpath", worker: `require("node:fs").realpath(process.execPath, () => {});`, ticket: "node_fs.rs" },
  {
    // The pool thread reads the JS buffer's bytes in place.
    name: "fs.writeFile from a Buffer",
    worker: `require("node:fs").writeFile(require("node:path").join(workerData.dir, "out.bin"), Buffer.alloc(1 << 20, 7), () => {});`,
    ticket: "node_fs.rs",
    files: {},
  },
  {
    // The pool thread writes into the JS buffer's bytes in place.
    name: "fs.read into a Buffer",
    worker: `const fs = require("node:fs"); fs.read(fs.openSync(process.execPath, "r"), Buffer.alloc(1 << 20), 0, 1 << 20, 0, () => {});`,
    ticket: "node_fs.rs",
  },
  { name: "Bun.file().text()", worker: `Bun.file(process.execPath).slice(0, 65536).text();`, ticket: "read_file.rs" },
  {
    name: "Bun.write from a Buffer",
    worker: `Bun.write(workerData.dir + "/out.bin", Buffer.alloc(1 << 20, 7));`,
    ticket: "write_file.rs",
  },
  {
    name: "Bun.write from a Bun.file()",
    worker: `Bun.write(workerData.dir + "/out.bin", Bun.file(workerData.dir + "/in.bin"));`,
    ticket: "copy_file.rs",
    files: { "in.bin": "x" },
  },
  {
    // Same read job, different completion: the image's read chain is handed
    // ECANCELED at teardown and has to free itself.
    name: "Bun.Image(Bun.file()).metadata()",
    worker: `new Bun.Image(Bun.file(process.execPath).slice(0, 65536)).metadata().catch(() => {});`,
    ticket: "read_file.rs",
  },
  {
    name: "crypto.pbkdf2",
    worker: `require("node:crypto").pbkdf2("p", "s", 1000, 32, "sha256", () => {});`,
    ticket: "PBKDF2.rs",
  },
  {
    name: "crypto.scrypt",
    worker: `require("node:crypto").scrypt("p", "s", 32, () => {});`,
    ticket: "node_crypto_binding.rs",
  },
  {
    name: "crypto.randomFill",
    worker: `require("node:crypto").randomFill(Buffer.alloc(65536), () => {});`,
    ticket: "node_crypto_binding.rs",
  },
  {
    name: "crypto.generateKeyPair",
    worker: `require("node:crypto").generateKeyPair("ec", { namedCurve: "P-256" }, () => {});`,
    ticket: "node_crypto_binding.rs",
  },
  {
    name: "crypto.subtle.digest",
    worker: `crypto.subtle.digest("SHA-256", Buffer.alloc(65536));`,
    ticket: "settle.rs",
  },
  {
    name: "Bun.password.hash",
    worker: `Bun.password.hash("x", { algorithm: "bcrypt", cost: 4 });`,
    ticket: "PasswordObject.rs",
  },
  {
    name: "Bun.Glob scan",
    worker: `new Bun.Glob("**/*").scan({ cwd: workerData.dir })[Symbol.asyncIterator]().next();`,
    ticket: "glob.rs",
    files: { "a/b/c/d.txt": "x", "a/e.txt": "y", "f/g/h.txt": "z" },
  },
  {
    name: "dns lookup on the thread pool",
    worker: `Bun.dns.lookup("localhost", { backend: "libc" });`,
    ticket: "dns.rs",
  },
  {
    name: "Bun.Transpiler.transform",
    worker: `new Bun.Transpiler().transform("export const a: number = 1");`,
    ticket: "JSTranspiler.rs",
  },
  {
    name: "CompressionStream",
    worker: `new Response(new Blob([Buffer.alloc(1 << 20, 9)]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();`,
    ticket: "CompressionStreamCoder.rs",
  },
  {
    // A Job whose subtasks fan out across the pool and finish it from whichever ends last.
    name: "fs.promises.readdir recursive",
    worker: `require("node:fs").promises.readdir(workerData.dir, { recursive: true });`,
    ticket: "node_fs.rs",
    files: { "a/b/c/d.txt": "x", "a/e.txt": "y", "f/g/h.txt": "z" },
  },
  {
    // The completion is posted by the last of the copy's pool subtasks.
    name: "fs.cp recursive",
    worker: `require("node:fs").cp(require("node:path").join(workerData.dir, "src"), require("node:path").join(workerData.dir, "dst"), { recursive: true }, () => {});`,
    ticket: "node_fs.rs",
    files: { "src/a/b/c.txt": "x", "src/d.txt": "y", "src/e/f.txt": "z" },
  },
  {
    // The input and the output are JS buffers.
    name: "zlib.gzip",
    worker: `require("node:zlib").gzip(Buffer.alloc(1 << 20, 3), () => {});`,
    ticket: "node_zlib_binding.rs",
  },
  // ── thread pool: Bun.$ builtins (interpreter state a JS wrapper owns) ────
  {
    // Subtasks created on the pool inherit the parent's ticket (new_child).
    name: "$ ls -R",
    worker: `Bun.$\`ls -R \${workerData.dir}\`.quiet().catch(() => {});`,
    ticket: "interpreter.rs",
    files: { "a/b/c/d.txt": "x", "a/e.txt": "y", "f/g/h.txt": "z" },
  },
  {
    // The builtin's pool task hands itself and its poster to an fs.cp task;
    // that task's last subtask posts the completion.
    name: "$ cp -R",
    worker: `Bun.$\`cp -R \${workerData.dir}/src \${workerData.dir}/dst\`.quiet().catch(() => {});`,
    ticket: "cp.rs",
    files: { "src/a/b/c.txt": "x", "src/d.txt": "y", "src/e/f.txt": "z" },
    // The cp builtin is Windows-only unless opted into (POSIX spawns cp(1)).
    env: { BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: "1" },
  },
  {
    name: "$ rm -rf",
    worker: `Bun.$\`rm -rfv \${workerData.dir}/gone\`.quiet().catch(() => {});`,
    ticket: "rm.rs",
    files: { "gone/a/b/c.txt": "x", "gone/d.txt": "y", "gone/e/f/g.txt": "z" },
  },
  // ── thread pool: storage inside the VM ───────────────────────────────────
  {
    // The transpile job is a slot inside the VM itself.
    name: "import() of a TypeScript module",
    worker: `import(require("node:path").join(workerData.dir, "mod.ts"));`,
    ticket: "RuntimeTranspilerStore.rs",
    files: { "mod.ts": `export const x: number = ${Date.now()};\n` },
  },
  // ── HTTP thread ──────────────────────────────────────────────────────────
  {
    // Parked on a peer that never answers: the stop phase aborts it and the
    // HTTP thread hands it back during the wait.
    name: "fetch in flight",
    prelude: `const server = Bun.serve({ port: 0, fetch: () => new Promise(() => {}) }); data.url = server.url.href;`,
    worker: `fetch(workerData.url).catch(() => {});`,
    onExit: `server.stop(true);`,
    ticket: "FetchTasklet.rs",
  },
  // ── bundle thread ────────────────────────────────────────────────────────
  {
    name: "Bun.build",
    worker: `Bun.build({ entrypoints: [workerData.dir + "/entry.ts"], outdir: workerData.dir + "/out" });`,
    // The teardown takes back a build that has not started.
    untilPosted: `while (!require("node:fs").existsSync(workerData.dir + "/out/entry.js")) Bun.sleepSync(1);`,
    ticket: "bundle_thread.rs",
    files: { "entry.ts": `export default 1;\n` },
  },
  // ── weak posters (no ticket): delivered while draining, or refused ───────
  {
    name: "child exit reported by the waiter thread",
    worker: `const child = require("node:child_process").execFile(process.execPath, ["-e", "0"], () => {});`,
    untilPosted: `try { while (process.kill(child.pid, 0)) Bun.sleepSync(1); } catch {}`,
    // Nothing else waits for that thread. It reports this exit after the other.
    onExit: `require("node:child_process").execFile(process.execPath, ["-e", "0"], () => {});`,
    weak: "ProcessWaiterThreadTask",
    // The waiter thread is a POSIX fallback path, opted into here the way the runtime's own tests do.
    env: { BUN_GARBAGE_COLLECTOR_LEVEL: "0", BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" },
    // The flag is honoured on Linux/Android only (kqueue platforms always have EVFILT_PROC).
    skip: !isLinux && !isAndroid,
  },
  {
    name: "exit of a child with an IPC channel, which the waiter thread leaves to the loop",
    worker: `const child = Bun.spawn({ cmd: ["true"], ipc() {} });`,
    untilPosted: `while (!require("node:fs").readFileSync("/proc/" + child.pid + "/stat", "latin1").includes(") Z ")) Bun.sleepSync(1);`,
    onExit: `require("node:child_process").execFile(process.execPath, ["-e", "0"], () => {});`,
    weak: "ProcessZombieTask",
    env: { BUN_GARBAGE_COLLECTOR_LEVEL: "0", BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" },
    skip: !isLinux && !isAndroid,
  },
  {
    name: "threadsafe JSCallback called by another thread",
    prelude: `data.thread = new BigUint64Array(new SharedArrayBuffer(8));
      require("node:child_process").execFileSync("mkfifo", [data.dir + "/fifo"]);`,
    // The read holds a ticket, so the callback's code is not freed before the thread has returned from it.
    worker: `require("node:fs").readFile(workerData.dir + "/fifo", () => {});
      const { dlopen, JSCallback } = require("bun:ffi");
      const libc = dlopen("libc.so.6", { pthread_create: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "int" } });
      globalThis.callback = new JSCallback(() => {}, { threadsafe: true });
      libc.symbols.pthread_create(workerData.thread, null, callback.ptr, null);`,
    parent: `const libc = require("bun:ffi").dlopen("libc.so.6", { pthread_join: { args: ["u64", "ptr"], returns: "int" } });
      libc.symbols.pthread_join(data.thread[0], null);
      require("node:fs").writeFileSync(data.dir + "/fifo", "x");`,
    // A context that is going takes no post. The thread is awake from its start until the gate holds it.
    untilPosted: `const fs = require("node:fs");
      const isAwake = id => { try { return !fs.readFileSync("/proc/self/task/" + id + "/stat", "utf8").includes(") S "); } catch {} };
      while (fs.readdirSync("/proc/self/task").filter(isAwake).length > 1) Bun.sleepSync(1);`,
    weak: "CppTask",
    // It reads /proc, and libc.so.6 has had the pthread functions since 2.34.
    skip: !isGlibcVersionAtLeast("2.34.0"),
  },
  {
    name: "BroadcastChannel message from another thread",
    // The oldest channel gets a message first, and the gate does not hold what is for the parent.
    prelude: `data.posted = new Int32Array(new SharedArrayBuffer(4));
      const oldest = new BroadcastChannel("wlc");
      oldest.onmessage = () => { oldest.close(); Atomics.store(data.posted, 0, 1); Atomics.notify(data.posted, 0); };`,
    worker: `const bc = new BroadcastChannel("wlc"); bc.onmessage = () => {};`,
    // An open channel keeps its loop alive (as in Node); close it once posted.
    parent: `new Worker('const pc = new BroadcastChannel("wlc"); pc.postMessage("late"); pc.close();', options);`,
    untilPosted: `Atomics.wait(workerData.posted, 0, 0);`,
    weak: "BroadcastMessage",
  },
  {
    name: "MessagePort message from another thread",
    worker: `workerData.port.on("message", () => {});`,
    parent: `port1.postMessage("late");`,
    // The message is in the port ahead of the news of it, which is what the gate holds.
    untilPosted: `while (!require("node:worker_threads").receiveMessageOnPort(workerData.port)) Bun.sleepSync(1);`,
    weak: "MessagePipe",
  },
];

// The host: one worker, armed gate. The worker starts its work, reports
// "armed" and exits by itself two turns later; the parent never posts anything
// the worker waits for (with the gate armed, a parent→worker post is itself a
// cross-thread post that waits for the worker's teardown). Rows with a parent
// side post in response to "armed". A parent that pipes the worker's output
// posts to ask for it, so this one does not.
function host(row: Row, dir: string) {
  const worker = `
    const { parentPort, workerData } = require("node:worker_threads");
    parentPort.on("message", () => {});
    ${row.worker}
    parentPort.postMessage("armed");
    ${row.untilPosted ?? ""}
    setImmediate(() => setImmediate(() => process.exit(0)));
  `;
  return `
    const { Worker, MessageChannel } = require("node:worker_threads");
    const { port1, port2 } = new MessageChannel();
    const data = { port: port2, dir: ${JSON.stringify(dir)} };
    const options = { eval: true, stdout: true, stderr: true };
    ${row.prelude ?? ""}
    const w = new Worker(${JSON.stringify(worker)}, { ...options, workerData: data, transferList: [port2] });
    w.on("error", e => { console.error("worker error:", e && e.message); process.exitCode = 1; });
    w.once("message", () => { ${row.parent ?? ""} });
    w.on("exit", code => { port1.close(); ${row.onExit ?? ""} if (code !== 0) { console.error("worker exit code", code); process.exitCode = 1; } });
  `;
}

describe.skipIf(!isDebug && !isASAN)("work that comes back after its worker began tearing down", () => {
  for (const row of ROWS) {
    test.concurrent.skipIf(!!row.skip)(row.name, async () => {
      using dir = tempDir("worker-late-completion", row.files ?? {});
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", host(row, String(dir))],
        env: { ...bunEnv, ...row.env, BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE: "1" },
        stdout: "pipe",
        stderr: "pipe",
        // If the post never comes, what the host printed is still shown.
        timeout: 60_000,
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const lines = stderr.split("\n").filter(l => l.startsWith("[vm] "));
      const seen =
        "ticket" in row && row.ticket
          ? lines.some(l => l.startsWith("[vm] late completion from ") && l.includes(row.ticket))
          : lines.some(l => l.startsWith(`[vm] late post: ${row.weak} (`));
      expect({
        exitCode,
        seen,
        // On a failure, everything the host printed.
        detail: exitCode === 0 && seen ? "" : stdout + stderr,
      }).toEqual({ exitCode: 0, seen: true, detail: "" });
    });
  }
});

const cc = isWindows ? null : process.env.CC || Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
describe.skipIf(!cc)("native addon", () => {
  let dir: ReturnType<typeof tempDir>;
  let addon: string;
  beforeAll(async () => {
    dir = tempDir("worker-late-napi", {});
    addon = path.join(String(dir), "addon.node");
    await using build = Bun.spawn({
      cmd: [
        cc!,
        "-shared",
        "-fPIC",
        ...(isMacOS ? ["-undefined", "dynamic_lookup"] : []),
        `-I${path.resolve(import.meta.dir, "../../../../src/runtime/napi")}`,
        `-I${path.resolve(import.meta.dir, "../../../../src/jsc/bindings/libuv")}`,
        path.join(import.meta.dir, "worker-late-completion-napi-fixture.c"),
        "-o",
        addon,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    expect(await build.exited).toBe(0);
  });
  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each([
    // 23 is napi_cannot_run_js.
    ["napi_queue_async_work", "queueFromFinalizer", "queued from finalizer: 23\n"],
    ["uv_queue_work", "queueUvWorkFromFinalizer", "cancelled: 1\n"],
  ])("%s fails in a finalizer during a worker's final GC", async (_, makeExternal, expected) => {
    // The worker keeps the external reachable, so it's only finalized when the worker's heap is destroyed.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `new (require("node:worker_threads").Worker)(
          "globalThis.keep = require(" + JSON.stringify(process.argv[1]) + ").${makeExternal}();",
          { eval: true },
        );`,
        addon,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
  });
});

// A `Bun.file()` / `Bun.stdin` read of a pipe or tty that has no data yet
// parks on the io loop instead of blocking a pool thread, so terminate() can
// and does cancel it: the worker goes away promptly and the read never settles.
describe.skipIf(isWindows)("terminate() cancels a read or write parked on the io loop", () => {
  const moreThanFits = `new Uint8Array(4 << 20)`;
  // `.size` makes the file find out that it is not a regular one.
  const knownPipe = `(file => (file.size, file))(Bun.file(fs.openSync(workerData, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK)))`;
  test.concurrent.each([
    ["Bun.stdin.text()", [`Bun.stdin.text()`]],
    ["Bun.file(fifo).text()", [`Bun.file(workerData).text()`]],
    ["Bun.file(fifo).bytes() twice", [`Bun.file(workerData).bytes()`, `Bun.file(workerData).bytes()`]],
    ["Bun.write(Bun.file(fd))", [`Bun.write(${knownPipe}, ${moreThanFits})`]],
  ])("%s", async (name, reads) => {
    const worker = `
      const fs = require("node:fs");
      const { parentPort, workerData } = require("node:worker_threads");
      const settled = w => v => parentPort.postMessage(w);
      for (const p of [${reads.join(",")}]) p.then(settled("resolved"), settled("rejected"));
      parentPort.postMessage("reading");
    `;
    using dir = tempDir("worker-terminate-cancels", {});
    const fifo = path.join(String(dir), "fifo");
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const { execFileSync } = require("node:child_process");
        const fifo = ${JSON.stringify(fifo)};
        execFileSync("mkfifo", [fifo]);
        // Hold the FIFO open read-write (does not block, unlike a write-only
        // open) so the worker's open() succeeds and its read parks waiting for
        // data that never comes.
        const writer = require("node:fs").openSync(fifo, "r+");
        const w = new Worker(${JSON.stringify(worker)}, { eval: true, workerData: fifo });
        const seen = [];
        w.on("message", async m => {
          seen.push(m);
          if (m !== "reading") return;
          // Blocks until the write has begun.
          if (${name.startsWith("Bun.write")}) require("node:fs").readSync(writer, Buffer.alloc(1));
          const code = await w.terminate();
          console.log(JSON.stringify({ code, seen }));
          require("node:fs").closeSync(writer);
        });
      `,
      ],
      env: bunEnv,
      // The parent's stdin is the worker's Bun.stdin: a pipe nobody writes to.
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ code: 1, seen: ["reading"] }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});

// The wait is unbounded by design: a job that cannot be cancelled makes
// terminate() take as long as the job (as Node's environment cleanup does),
// and then complete cleanly. Here the job is a read() blocking a pool thread on
// a FIFO nobody has written to yet (node:fs reads that way), so its duration is
// entirely the test's to decide — no timing thresholds. Debug builds also name
// what the wait is waiting for.
describe.skipIf(isWindows)("terminate() waits for work that cannot be cancelled", () => {
  test("Bun.write() to the path of a FIFO delivers every byte", async () => {
    using dir = tempDir("worker-terminate-waits", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const fs = require("node:fs");
        require("node:child_process").execFileSync("mkfifo", ["fifo"]);
        const reader = fs.openSync("fifo", fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
        const page = Buffer.alloc(65536);
        const read = () => {
          try {
            return fs.readSync(reader, page);
          } catch (e) {
            if (e.code !== "EAGAIN") throw e;
            return 0;
          }
        };
        const w = new (require("node:worker_threads").Worker)('Bun.write("fifo", new Uint8Array(1 << 20))', { eval: true });
        let total = 0, gone = false;
        while (!(total = read())) await Bun.sleep(1);
        w.terminate().then(() => (gone = true));
        for (let n; (n = read()) || !gone; total += n) await Bun.sleep(1);
        console.log(total);
      `,
      ],
      cwd: String(dir),
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe(`${1 << 20}\n`);
    expect(exitCode).toBe(0);
  });

  test("a pool thread parked in read() holds the worker's teardown until it returns", async () => {
    using dir = tempDir("worker-terminate-waits", {});
    const fifo = path.join(String(dir), "fifo");
    mkfifo(fifo);
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const w = new Worker(
          'require("node:fs").readFile(require("node:worker_threads").workerData, () => {});',
          { eval: true, stdout: true, stderr: true, workerData: ${JSON.stringify(fifo)} },
        );
        w.on("error", e => { console.error("worker error:", e); process.exitCode = 1; });
        Bun.stdin.text().then(() => {
          w.terminate().then(code => console.log("exit code:", code));
          console.log("terminating");
        });
      `,
      ],
      // The gate env also brings the debug build's outstanding-ticket report
      // forward (2s instead of 10s).
      env: { ...bunEnv, BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE: "1" },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    // A read that no thread has started yet is cancelled. This open fails until the other end is being opened.
    let writer: number | undefined;
    const deadline = Date.now() + 60_000;
    while (writer === undefined && proc.exitCode === null) {
      try {
        writer = fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
      } catch (error: any) {
        if (error.code !== "ENXIO" || Date.now() > deadline) throw error;
        await Bun.sleep(1);
      }
    }
    proc.stdin.end();
    let stdout = "";
    let stderr = "";
    const out = proc.stdout.getReader();
    const err = proc.stderr.getReader();
    const pump = async (
      r: ReadableStreamDefaultReader<Uint8Array>,
      sink: (s: string) => void,
      until: () => boolean,
    ) => {
      const dec = new TextDecoder();
      while (!until()) {
        const { value, done } = await r.read();
        if (done) break;
        sink(dec.decode(value, { stream: true }));
      }
    };
    // terminate() has been called...
    await pump(
      out,
      s => (stdout += s),
      () => stdout.includes("terminating\n"),
    );
    if (isDebug || isASAN) {
      // ...and the wait names what it is waiting for (deterministic: no window)...
      await pump(
        err,
        s => (stderr += s),
        () => /taken at .*node_fs\.rs:\d+/.test(stderr),
      );
      expect(stderr).toContain("ticket(s) still held off-thread");
    } else {
      // ...and long after an idle worker would have gone (milliseconds)...
      await Bun.sleep(500);
    }
    // ...it has not resolved, because the read has not returned.
    expect(stdout).toBe("terminating\n");
    expect(proc.exitCode).toBeNull();
    // Release the read (EOF).
    fs.closeSync(writer!);
    await Promise.all([
      pump(
        out,
        s => (stdout += s),
        () => false,
      ),
      pump(
        err,
        s => (stderr += s),
        () => false,
      ),
    ]);
    expect(stdout).toBe("terminating\nexit code: 1\n");
    expect(await proc.exited).toBe(0);
  });
});

// The upload has a ref on the fetch. Destroying the heap drops it for a JS-pumped body, but the stop phase has to
// drop it for a body streamed from a native source. Otherwise LeakSanitizer reports the leaked request.
describe.skipIf(!isASAN || isWindows)("terminating a worker while a request body is still uploading", () => {
  const host = (body: string, fifo: string) => `
    const { Worker } = require("node:worker_threads");
    const fs = require("node:fs");
    const fifo = ${JSON.stringify(fifo)};
    const fifoFd = fs.openSync(fifo, "r+");
    fs.writeSync(fifoFd, Buffer.alloc(64, 1));
    const firstChunk = Promise.withResolvers();
    const target = Bun.serve({
      port: 0,
      async fetch(req) {
        await req.body.getReader().read();
        firstChunk.resolve();
        return new Promise(() => {});
      },
    });
    const upstream = Bun.serve({
      port: 0,
      fetch: () => new Response(new ReadableStream({
        start(c) { c.enqueue(new Uint8Array(1024)); },
        pull() { return new Promise(() => {}); },
      })),
    });
    const worker = new Worker(
      'const { workerData } = require("node:worker_threads");' +
      '(async () => { const body = ' + ${JSON.stringify(body)} + '; fetch(workerData.target, { method: "POST", body }).catch(() => {}); })();',
      { eval: true, workerData: { target: target.url.href, upstream: upstream.url.href, fifo } },
    );
    const exited = new Promise(resolve => worker.on("exit", resolve));
    await firstChunk.promise;
    worker.terminate();
    console.log("worker exit code:", await exited);
    fs.closeSync(fifoFd);
    target.stop(true);
    upstream.stop(true);
  `;

  test.concurrent.each([
    [
      "a JS pull stream",
      `new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(16)); return new Promise(() => {}); } })`,
    ],
    ["another response's body", `(await fetch(workerData.upstream)).body`],
    ["Bun.file(fifo).stream()", `Bun.file(workerData.fifo).stream()`],
  ])("doesn't leak the request when the body is %s", async (_, body) => {
    using dir = tempDir("worker-upload-teardown", {});
    const fifo = path.join(String(dir), "fifo");
    mkfifo(fifo);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", host(body, fifo)],
      env: {
        ...bunEnv,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${path.join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, leak: stderr.includes("LeakSanitizer") ? stderr : "" }).toEqual({
      stdout: "worker exit code: 1\n",
      leak: "",
    });
    expect(exitCode).toBe(0);
  });
});

// When body bytes and the failure after them reach the JS thread together, one task delivers the bytes and a second
// task, which owns the fetch's ref, rejects the next read. Here the thread ends between the two tasks.
describe.skipIf(!isASAN)("ending a thread between a fetch body's last chunk and its error", () => {
  const fixture = `
    const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
    const [clientThread, end] = isMainThread ? process.argv.slice(2) : workerData.argv;
    const closed = isMainThread ? new Int32Array(new SharedArrayBuffer(4)) : workerData.closed;
    const peer = isMainThread ? new Worker(__filename, { workerData: { argv: [clientThread, end], closed } }) : parentPort;

    function serve() {
      const server = require("node:net").createServer(socket => {
        socket.on("error", () => {});
        socket.once("data", () => socket.write("HTTP/1.1 200 OK\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n"));
        peer.once("message", () => {
          socket.on("close", () => {
            Atomics.store(closed, 0, 1);
            Atomics.notify(closed, 0);
          });
          socket.end("5\\r\\nhello\\r\\n");
        });
      });
      server.listen(0, "127.0.0.1", () => peer.postMessage(server.address().port));
      if (!isMainThread) return;
      peer.on("message", message => message === "terminate" && peer.terminate());
      peer.on("exit", code => {
        console.log("worker exit code:", code);
        server.close();
      });
    }

    async function client() {
      const port = await new Promise(resolve => peer.once("message", resolve));
      const reader = (await fetch("http://127.0.0.1:" + port)).body.getReader();
      const read = reader.read();
      peer.postMessage("reading");
      // Block until the connection is gone, so the HTTP thread reports the chunk and the failure before this thread runs again.
      Atomics.wait(closed, 0, 0);
      require("node:fs").writeSync(1, "read: " + Buffer.from((await read).value) + "\\n");
      if (end === "exit") process.exit(0);
      peer.postMessage("terminate");
      Atomics.wait(closed, 0, 1);
    }

    if ((clientThread === "main") === isMainThread) client();
    else serve();
  `;

  test.concurrent.each([
    ["process.exit() on the main thread", "main", "exit", "read: hello\n"],
    ["process.exit() in a worker", "worker", "exit", "read: hello\nworker exit code: 0\n"],
    ["worker.terminate()", "worker", "terminate", "read: hello\nworker exit code: 1\n"],
  ])("releases the fetch after %s", async (_, clientThread, end, expected) => {
    using dir = tempDir("fetch-teardown-before-body-error", { "fixture.js": fixture });
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "fixture.js"), clientThread, end],
      env: {
        ...bunEnv,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${path.join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: expected, stderr: "" });
    expect(exitCode).toBe(0);
  });
});
