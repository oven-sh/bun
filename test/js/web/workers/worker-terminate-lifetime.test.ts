import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isMacOS, isWindows, tempDir, tls } from "harness";
import { join } from "path";

// Worker VM startup/teardown is much slower under debug and/or ASAN; these
// tests spawn many workers, so scale iteration counts and timeouts down.
// ASAN catches the underlying UAF deterministically, so fewer iterations
// are still sufficient regression coverage.
const slow = isDebug || isASAN;
const rounds = slow ? 4 : 8;
const perRound = slow ? 12 : 32;
const timeout = slow ? 60_000 : 20_000;

// Regression: `new Worker(url, { ref: false })` was silently ignored — the
// Zig-side `user_keep_alive` field was set from it but never read, and the
// parent keep-alive was taken unconditionally in `create()`. `.unref()` after
// construction worked; the constructor option did not.
test("new Worker with { ref: false } does not keep the parent alive", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        // The worker never exits on its own; if ref:false is honoured the
        // parent process exits immediately after spawning it.
        new Worker("data:text/javascript,setInterval(() => {}, 100000)", { ref: false });
        console.log("spawned");
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("spawned\n");
  expect(exitCode).toBe(0);
});

// Regression: the Zig WebWorker struct was freed by the worker thread in
// exitAndDeinit while the C++ Worker still held a raw impl_ pointer, so a
// terminate()/ref()/unref() that landed after natural exit dereferenced freed
// memory (ASAN use-after-poison in setRefInternal).
test(
  "terminate/ref/unref after worker exits naturally does not UAF",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        for (let round = 0; round < ${rounds}; round++) {
          const workers = [];
          for (let i = 0; i < ${perRound}; i++) {
            // Empty body: worker thread exits as soon as the event loop drains.
            workers.push(new Worker("data:text/javascript,"));
          }
          await Promise.all(workers.map(w => new Promise(r => w.addEventListener("close", r, { once: true }))));
          // All workers have exited; previously the Zig struct was freed here,
          // so every call below dereferenced freed memory via Worker::impl_.
          for (const w of workers) {
            w.ref();
            w.unref();
            w.terminate();
            w.terminate();
            w.ref();
            w.unref();
          }
        }
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// Regression: WebWorker__dispatchExit deref'd the C++ Worker on the worker
// thread; if that was the last ref, ~Worker → ~EventTarget ran there and
// EventListenerMap::releaseAssertOrSetThreadUID tripped because the listener
// map was populated on the parent thread.
test(
  "nested worker whose grandchild outlives the middle worker's JSWorker does not assert",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        for (let i = 0; i < ${rounds}; i++) {
          const middle = new Worker(
            'data:text/javascript,' +
            // Middle worker creates an inner worker, registers a listener (so the
            // inner Worker's EventListenerMap is tagged with the middle thread),
            // then lets its own event loop drain.
            'const w = new Worker("data:text/javascript,"); w.addEventListener("message", () => {});'
          );
          middle.addEventListener("message", () => {});
          await new Promise(r => middle.addEventListener("close", r, { once: true }));
        }
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// Regression: the per-VM DNS client was closed in deinit_runtime_state
// (RuntimeState drop) AFTER JSC teardown and RareData.file_polls drop.
// Closing it fails its queries with EDESTRUCTION and drops its polls, which
// then dereferenced the freed JSGlobalObject and the
// freed FilePoll hive. ASAN-only: release builds read freed memory without
// crashing. Upstream Node test-worker-dns-terminate.js.
test.skipIf(!isASAN)(
  "terminate() while dns.lookup() is in flight does not UAF on DNS client teardown",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("worker_threads");
        let done = 0;
        for (let i = 0; i < 4; i++) {
          const w = new Worker(
            // Hermetic: point the global resolver at a local
            // UDP socket that never replies, so both queries are guaranteed
            // in-flight (socket registered, no completion) when terminate()
            // lands. node:dns.lookup() uses the getaddrinfo backend, so opt
            // into "c-ares" explicitly to put a lookup in flight alongside
            // resolve4's query.
            'const dgram = require("dgram");' +
            'const dns = require("dns");' +
            'const s = dgram.createSocket("udp4");' +
            's.bind(0, "127.0.0.1", () => {' +
            '  dns.setServers(["127.0.0.1:" + s.address().port]);' +
            '  Bun.dns.lookup("example.org", { backend: "c-ares" }).catch(() => {});' +
            '  dns.resolve4("example.org", () => {});' +
            '  require("worker_threads").parentPort.postMessage(0);' +
            '});',
            { eval: true },
          );
          w.on("message", () => w.terminate().then(() => {
            if (++done === 4) console.log("ok");
          }));
        }
      `,
      ],
      env: {
        ...bunEnv,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  },
  timeout,
);

// Regression: Bun.serve() inside a worker, streaming a JS ReadableStream body,
// then worker.terminate() mid-stream. Worker shutdown stops the server which
// tears down the in-flight HTTP(S)ResponseSink and fires its JS onClose hook
// via AsyncContextFrame::call while the VM's sticky TerminationException is
// still pending, tripping Interpreter::executeCallImpl's
// scope.assertNoException() and SIGABRTing the whole process. Release WebKit
// compiles that ASSERT out, so this is debug/ASAN only. Two cells cover
// HTTPResponseSink and HTTPSResponseSink; the type:"direct" shape hits a
// separate pre-existing VMTraps::deferTerminationSlow assert and is tracked
// separately.
describe.skipIf(!isDebug)(
  "terminate() while Bun.serve is streaming a ReadableStream body does not trip assertNoException()",
  () => {
    async function runCell(
      workerBody: string,
      scheme: "http" | "https",
      fetchOpts: string,
      workerData?: Record<string, string>,
    ) {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          const { Worker } = require("node:worker_threads");
          const workerData = ${JSON.stringify(workerData ?? {})};
          const src = ${JSON.stringify(workerBody)};
          for (let i = 0; i < ${rounds}; i++) {
            const w = new Worker(src, { eval: true, workerData });
            const port = await new Promise(r => w.once("message", r));
            const res = await fetch("${scheme}://127.0.0.1:" + port + "/", ${fetchOpts});
            const rd = res.body.getReader();
            await rd.read();
            const done = new Promise(r => w.once("exit", r));
            w.terminate();
            await done;
            await rd.cancel().catch(() => {});
          }
          console.log("survived");
        `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe("survived\n");
      expect(exitCode).toBe(0);
    }

    const pullBody =
      "let i = 0;" +
      "return new Response(new ReadableStream({ async pull(c) {" +
      "  c.enqueue(new Uint8Array(8192).fill(i++));" +
      "  if (i > 20000) c.close();" +
      "  await Bun.sleep(0);" +
      "} }));";
    const httpWorker =
      "const server = Bun.serve({ port: 0, fetch() {" +
      pullBody +
      "} });" +
      "require('node:worker_threads').parentPort.postMessage(server.port);";
    const httpsWorker =
      "const { workerData } = require('node:worker_threads');" +
      "const server = Bun.serve({ port: 0, tls: { cert: workerData.cert, key: workerData.key }, fetch() {" +
      pullBody +
      "} });" +
      "require('node:worker_threads').parentPort.postMessage(server.port);";

    test.concurrent("http (HTTPResponseSink)", () => runCell(httpWorker, "http", "{}"), timeout);
    test.concurrent(
      "https (HTTPSResponseSink)",
      () =>
        runCell(httpsWorker, "https", "{ tls: { rejectUnauthorized: false } }", {
          cert: tls.cert,
          key: tls.key,
        }),
      timeout,
    );
  },
);

// Regression: NewSocket::on_open was the only socket dispatch missing the
// shutdown guard. It resolves the Bun.connect() promise (entering JS, where
// the worker's termination trap fires and leaves the TerminationException
// pending) and then calls the JS `open` handler, which trips
// Interpreter::executeCallImpl's scope.assertNoException() and SIGABRTs the
// whole process. Hits from Bun.connect, net.connect, and tls.connect alike
// (they share on_open). Release WebKit compiles that ASSERT out, so this is
// debug-only; the exception-scope verifier makes it fire on the first hit.
test.skipIf(!isDebug)(
  "terminate() while a worker's Bun.connect() open is firing does not trip assertNoException()",
  async () => {
    // Each round keeps LANES loopback connects in flight per worker and
    // terminates once the worker reports steady state, so terminate() lands
    // while on_open is hot. Debug+ASAN makes each round ~5s, so the pass
    // time is ~60s; the unpatched build aborts in the first few rounds.
    const ROUNDS = 12;
    const WORKERS = 4;
    const LANES = 32;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const net = require("node:net");
        const srv = net.createServer((c) => { c.on("error", () => {}); c.end(); });
        await new Promise((r) => srv.listen(0, "127.0.0.1", r));
        const port = srv.address().port;
        const src =
          "const { parentPort, workerData: d } = require('node:worker_threads');" +
          "let opens = 0;" +
          "function lane() {" +
          "  Bun.connect({ hostname: '127.0.0.1', port: d.port, socket: {" +
          "    open(s) { if (++opens === ${LANES}) parentPort.postMessage('hot'); s.end(); }," +
          "    data() {}, close() { setImmediate(lane); }," +
          "    connectError() { setImmediate(lane); }, error() {} } })" +
          "    .catch(() => setImmediate(lane));" +
          "}" +
          "for (let i = 0; i < ${LANES}; i++) lane();";
        function ready(w) {
          return new Promise((res, rej) => {
            w.once("message", res);
            w.once("error", rej);
            w.once("exit", (c) => rej(new Error("worker exited " + c + " before ready")));
          });
        }
        for (let r = 0; r < ${ROUNDS}; r++) {
          const ws = [];
          for (let i = 0; i < ${WORKERS}; i++) {
            const w = new Worker(src, { eval: true, workerData: { port } });
            ws.push(w);
          }
          await Promise.all(ws.map(ready));
          for (const w of ws) w.on("error", () => {});
          await Bun.sleep(r % 3);
          await Promise.all(ws.map((w) => w.terminate()));
        }
        srv.close();
        console.log("PASS");
      `,
      ],
      env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  120_000,
);

// Regression: terminate() during a synchronous require() of a deep CJS graph.
// finishRequireWithError (and JSCommonJSModule::load's error branch) did
// tryClearException() then requireMap()->remove() with the sticky
// TerminationException still pending, so JSMap::remove bailed and
// ASSERT(wasRemoved) SIGABRTed the process. Release builds compile the assert
// out and leave the throwing module cached for a dying VM, so debug-only.
test.skipIf(!isDebug)(
  "terminate() while a worker is inside require() does not trip ASSERT(wasRemoved)",
  async () => {
    // Build the CJS graph in the outer test so cleanup is guaranteed even when
    // the subprocess SIGABRTs (the fail-before behavior) or is SIGKILLed by
    // the outer timeout; process.on('exit') inside the subprocess would not
    // run on either path.
    const N = 200;
    const files: Record<string, string> = {
      "w.mjs":
        `postMessage('ready');\n` +
        `while (true) {\n` +
        `  for (const k of Object.keys(require.cache)) delete require.cache[k];\n` +
        `  require('./c0.cjs');\n` +
        `}\n`,
    };
    for (let i = 0; i < N; i++) {
      const a = (i + 1) % N;
      const b = (i * 13 + 5) % N;
      files[`c${i}.cjs`] = `require('./c${a}.cjs');\nrequire('./c${b}.cjs');\nexports.id = ${i};\n`;
    }
    using dir = tempDir("cjsreq", files);

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        // Three lanes, each terminates its worker at a sweep of offsets so at
        // least one lands mid-require. The worker spends ~all its time inside
        // require(), so the unpatched build aborts within the first few
        // iterations.
        async function lane(offset) {
          for (let i = 0; i < 25; i++) {
            const w = new Worker("./w.mjs");
            await new Promise((res, rej) => {
              w.onmessage = () => res();
              w.onerror = (e) => rej(e.error ?? e);
            });
            w.onerror = () => {};
            await Bun.sleep(offset + (i % 10) * 5);
            await w.terminate();
          }
        }
        await Promise.all([lane(0), lane(20), lane(60)]);
        console.log("PASS");
      `,
      ],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  120_000,
);

// Regression: Bun__handleUncaughtException probed process._fatalException (a
// JS get(), where the worker's termination trap fires) and then called
// wrapped.emit("uncaughtException") with the sticky TerminationException
// still pending after tryClearException(), tripping
// Interpreter::executeCallImpl's scope.assertNoException(). The sibling
// rejectionHandled / unhandledRejection emit paths share the guard.
test.skipIf(!isDebug)(
  "terminate() while a worker is emitting process 'uncaughtException' does not trip assertNoException()",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const src =
          "const { parentPort } = require('node:worker_threads');" +
          "let first = true;" +
          "process.on('uncaughtException', () => { if (first) { first = false; parentPort.postMessage('hot'); } });" +
          "setInterval(() => { for (let i = 0; i < 50; i++) setTimeout(() => { throw new Error('e'); }, 0); }, 1);";
        function ready(w) {
          return new Promise((res, rej) => {
            w.once("message", res);
            w.once("error", rej);
            w.once("exit", (c) => rej(new Error("worker exited " + c + " before ready")));
          });
        }
        for (let r = 0; r < 15; r++) {
          const ws = [];
          for (let i = 0; i < 6; i++) {
            const w = new Worker(src, { eval: true });
            ws.push(w);
          }
          await Promise.all(ws.map(ready));
          for (const w of ws) w.on("error", () => {});
          await Bun.sleep((r * 37) % 250);
          await Promise.all(ws.map((w) => w.terminate()));
        }
        console.log("PASS");
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  120_000,
);

// Regression: terminating a worker with in-flight fs.readFile calls whose
// result is zero bytes (empty file, or a FIFO/pipe hitting EOF) wild-freed the
// dangling empty-buffer pointer when the dead VM refused the completed
// thread-pool job: MarkedArrayBuffer::from_bytes claimed ownership of an empty
// Box<[u8]> (no backing allocation), and dropping the undelivered result
// called free(0x1). ASAN catches it as a SEGV in the allocator on the pool or
// worker thread.
test(
  "terminate with in-flight zero-length fs.readFile results does not wild-free",
  async () => {
    const cellRounds = slow ? 4 : 10;
    using dir = tempDir("worker-terminate-empty-readfile", {
      "empty.txt": "",
      "main.cjs": `
        const { Worker, isMainThread, parentPort } = require("node:worker_threads");
        const fs = require("node:fs");
        const path = require("node:path");
        const empty = path.join(__dirname, "empty.txt");
        if (isMainThread) {
          let n = 0;
          const again = () => {
            const w = new Worker(__filename);
            w.on("message", () =>
              w.terminate().then(() => {
                if (++n < ${cellRounds}) again();
                else {
                  console.log("survived", n);
                  process.exit(0);
                }
              }),
            );
          };
          again();
        } else {
          // 64 concurrent chains of zero-byte reads; signal once completions
          // are churning so terminate() lands with results still in flight.
          let signaled = false;
          const go = () =>
            fs.readFile(empty, () => {
              if (!signaled) {
                signaled = true;
                parentPort.postMessage("busy");
              }
              go();
            });
          for (let i = 0; i < 64; i++) go();
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.cjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: `survived ${cellRounds}`,
      stderr: "",
      exitCode: 0,
    });
  },
  timeout,
);

// A worker's own Bun.serve() listener kept dispatching requests
// into the fetch handler for the rest of the loop tick after process.exit()
// had stopped the VM. Building the Request for a VM whose termination had
// already unwound script initialised JSRequestStructure under a pending
// TerminationException, tripping VMTraps::deferTerminationSlow's
// ASSERT(vm.hasTerminationRequest()). A stopped VM's server now answers 503
// natively, as it already did for node:http.
test.skipIf(!isDebug)(
  "process.exit() with requests arriving at the worker's own Bun.serve() does not build them for a stopped VM",
  async () => {
    const workers = slow ? 8 : 24;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const src =
          "const s = Bun.serve({ port: 0, fetch: () => new Response('x') });" +
          "for (let i = 0; i < 8; i++) fetch(s.url).then(r => r.text()).catch(() => {});" +
          "setImmediate(() => process.exit(0));";
        let started = 0, exited = 0;
        function again() {
          if (started >= ${workers}) {
            if (exited === ${workers}) console.log("PASS");
            return;
          }
          started++;
          const w = new Worker(src, { eval: true });
          w.on("error", (e) => { console.error(e); process.exit(1); });
          w.on("exit", (code) => {
            if (code !== 0) { console.error("worker exited " + code); process.exit(1); }
            exited++;
            again();
          });
        }
        again();
        again();
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// ASAN builds do not allocate through mimalloc.
test.skipIf(isASAN)(
  "a worker's end frees the pool of request contexts its Bun.serve() made",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const { once } = require("node:events");
        const held = () => require("bun:jsc").heapStats().mimalloc.malloc_huge.current / 1024 / 1024;
        const src = "const s = Bun.serve({ port: 0, fetch: () => new Response('x') }); await fetch(s.url); await s.stop();";
        await once(new Worker(src, { eval: true }), "exit");
        const before = held();
        for (let i = 0; i < 16; i++) await once(new Worker(src, { eval: true }), "exit");
        console.log(held() - before);
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    // Unfixed: 16 MiB.
    expect(parseFloat(stdout)).toBeLessThan(8);
    expect(exitCode).toBe(0);
  },
  timeout,
);

test.skipIf(!isASAN)(
  "terminate() while formData() waits for a fetch() body does not leak its boundary",
  async () => {
    using server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(new ReadableStream({ start: c => c.enqueue(new Uint8Array(1)) }), {
          headers: { "content-type": "multipart/form-data; boundary=abcdefgh" },
        }),
    });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        // leaksan.supp hides what module evaluation allocates.
        const w = new Worker(
          'const { parentPort, workerData } = require("worker_threads");' +
          'setImmediate(async () => {' +
          '  (await fetch(workerData)).formData().catch(() => {});' +
          '  parentPort.postMessage(0);' +
          '});',
          { eval: true, workerData: "${server.url}" },
        );
        w.on("message", () => w.terminate().then(() => console.log("ok")));
      `,
      ],
      env: {
        ...bunEnv,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  },
  timeout,
);

// WebCore-style callbacks (PerformanceObserver, abort algorithms)
// were still invoked from the task queue after terminate() had stopped the
// worker's VM mid-tick, entering JS with the TerminationException a previous
// task left pending and tripping executeCallImpl's assertNoException(). They
// now refuse once script is forbidden, like event listeners already did.
test.skipIf(!isDebug)(
  "terminate() while PerformanceObserver deliveries are queued does not invoke the observer on a stopped VM",
  async () => {
    const workers = slow ? 24 : 60;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const src =
          "const { PerformanceObserver, performance } = require('node:perf_hooks');" +
          "new PerformanceObserver(() => {}).observe({ entryTypes: ['mark', 'measure'] });" +
          "self.onmessage = () => { performance.mark('x'); performance.measure('mx', 'x'); };" +
          "for (let i = 0; i < 50; i++) { performance.mark('a' + i); performance.measure('m' + i, 'a' + i); }" +
          "postMessage('go');" +
          "Bun.sleepSync(20);";
        const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
        let started = 0, closed = 0;
        function again() {
          if (started >= ${workers}) {
            if (closed === ${workers}) console.log("PASS");
            return;
          }
          started++;
          const w = new Worker(url, { smol: true });
          for (let i = 0; i < 500; i++) {
            const ab = new ArrayBuffer(64);
            w.postMessage({ i, ab }, [ab]);
          }
          w.onmessage = () => w.terminate();
          w.onerror = () => {};
          w.addEventListener("close", () => { closed++; again(); });
        }
        again(); again(); again();
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// A nested worker's parent that is itself being terminated still
// tried to settle the getHeapSnapshot()/getHeapStatistics() promises it had
// pending against its child when the child's exit was processed in the same
// tick, building the ERR_WORKER_NOT_RUNNING error under its own pending
// TerminationException — which yields no object — and rejecting with a null
// cell (UBSan null member call in debug, SEGV in JSCell::validateIsNotSweeping
// under ASAN). A stopped parent VM now settles nothing and just drops them.
test(
  "terminate() of a worker with cross-VM requests pending against its own child does not settle them on the stopped VM",
  async () => {
    const workers = slow ? 12 : 60;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const inner = "setImmediate(() => process.exit(0)); require('node:worker_threads').parentPort.postMessage('x');";
        const middle =
          "const { Worker, parentPort } = require('node:worker_threads');" +
          "const w2 = new Worker(" + JSON.stringify(inner) + ", { eval: true });" +
          "w2.on('error', () => {});" +
          "w2.getHeapSnapshot().then(() => {}, () => {});" +
          "const iv = setInterval(() => { w2.getHeapSnapshot().then(() => {}, () => {}); w2.getHeapStatistics().then(() => {}, () => {}); }, 1);" +
          "w2.on('exit', () => clearInterval(iv));" +
          "w2.terminate(); w2.terminate();" +
          "parentPort.postMessage('up');";
        let started = 0, exited = 0;
        function again() {
          if (started >= ${workers}) {
            if (exited === ${workers}) console.log("PASS");
            return;
          }
          started++;
          const w1 = new Worker(middle, { eval: true });
          w1.on("online", () => w1.terminate());
          w1.on("error", () => {});
          w1.on("exit", () => { exited++; again(); });
        }
        again(); again();
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// worker.terminate() landing while the worker was re-running its event loop for
// process.on('beforeExit') listeners (they scheduled more work) was never acted
// on: that inner drain only watched for the loop to go idle, and with the stop
// requested the in-flight work's completion is no longer delivered, so the
// worker slept in its loop forever and terminate() never settled.
test(
  "terminate() while the worker drains work scheduled by 'beforeExit' stops it",
  async () => {
    using server = Bun.serve({ port: 0, fetch: () => new Promise<Response>(() => {}) });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
      const { Worker } = require("node:worker_threads");
      const w = new Worker(
        "const { parentPort } = require('node:worker_threads');" +
        "process.on('beforeExit', () => { fetch(process.env.HANG_URL).catch(() => {}); parentPort.postMessage('draining'); });" +
        "process.on('exit', (c) => parentPort.postMessage('exit ' + c));",
        { eval: true },
      );
      w.on("message", async (m) => {
        if (m !== "draining") { console.log("unexpected", m); return; }
        const code = await w.terminate();
        console.log("terminated", code);
      });
      w.on("exit", (c) => console.log("exit", c));
    `,
      ],
      env: { ...bunEnv, HANG_URL: server.url.href },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim().split("\n").sort()).toEqual(["exit 1", "terminated 1"]);
    expect(exitCode).toBe(0);
  },
  timeout,
);

// Spawns workers that each start `connectExpr` in one immediate and call
// process.exit(0) in the next, so whatever that connect attempt left behind is
// still pending when the worker's VM tears down.
async function exitRightAfterConnecting(connectExpr: string) {
  const workers = slow ? 8 : 24;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const { Worker } = require("node:worker_threads");
      const src =
        "const { parentPort } = require('node:worker_threads');" +
        "Bun.file(process.execPath).slice(0, 100).json().catch(() => {});" +
        ${JSON.stringify(`setImmediate(() => ${connectExpr}.catch(() => {}));`)} +
        "parentPort.postMessage('up');" +
        "setImmediate(() => process.exit(0));";
      let started = 0, exited = 0;
      function again() {
        if (started >= ${workers}) {
          if (exited === ${workers}) console.log("PASS");
          return;
        }
        started++;
        const w = new Worker(src, { eval: true });
        w.on("error", (e) => { console.error(e); process.exit(1); });
        w.on("exit", () => { exited++; again(); });
      }
      again(); again();
    `,
    ],
    env: { ...bunEnv, UV_THREADPOOL_SIZE: "4" },
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("PASS\n");
  expect(exitCode).toBe(0);
}

// For a debug build: host code that runs after the worker's own process.exit()
// unwound script — here a redis connect started in the same immediate tick as
// the exit, whose ECONNREFUSED then lands in that loop tick — builds JS error
// objects, initialising lazy structures under the TerminationException Bun keeps
// pending. JSC had already reset its termination-request flag when the entry the
// exception unwound exited, so DeferTermination asserted `vm.hasTerminationRequest()`
// (and dropped the pending termination in release); Bun now keeps the flag set
// for as long as it keeps the exception.
test.skipIf(!isDebug)(
  "process.exit() with native error completions landing in the same tick does not trip DeferTermination",
  () =>
    exitRightAfterConnecting(
      "new Bun.RedisClient('redis://127.0.0.1:9', { connectionTimeout: 100, autoReconnect: false }).connect()",
    ),
  timeout,
);

// A TLS context that cannot be built fails the dial before there is a socket;
// the redis client then settles that from a task it queues on the event loop,
// holding a ref to itself and the loop. The exit in the next immediate tears
// the VM down with that task still queued, so it has to be released without
// running (a debug build asserts on the refcount if either ref is mishandled;
// the ASAN build reports the leak).
test.skipIf(!isDebug && !isASAN)(
  "process.exit() with a redis client's deferred close still queued releases it cleanly",
  () =>
    exitRightAfterConnecting(
      "new Bun.RedisClient('rediss://127.0.0.1:9', { tls: { key: 'x', cert: 'x' }, autoReconnect: false }).connect()",
    ),
  timeout,
);

// The same task, queued by a first command whose dial failed outright (a unix
// socket path nobody listens on), with the command itself still queued behind it.
test.skipIf((!isDebug && !isASAN) || isWindows)(
  "process.exit() with a redis client's deferred close and a queued command releases both cleanly",
  () => exitRightAfterConnecting("new Bun.RedisClient('redis+unix:///nonexistent/redis.sock').ping()"),
  timeout,
);

// The same deferred close on the main thread, left to run: it settles the
// connect and drops its refs, so nothing keeps the event loop alive and the
// process exits on its own.
test(
  "a redis client whose TLS context cannot be built does not keep the process alive",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        new Bun.RedisClient("rediss://127.0.0.1:1", { tls: { key: "x", cert: "x" }, autoReconnect: false })
          .connect()
          .catch(err => console.log("connect rejected", err.code));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "connect rejected ERR_REDIS_CONNECTION_CLOSED\n",
      stderr: "",
      exitCode: 0,
    });
  },
  timeout,
);

// worker.terminate() never stopped a worker parked in
// Atomics.wait() (sync-over-async worker pools park exactly there). JSC wakes
// the parked thread when termination is requested, but the wake-up predicate
// only looked at a flag the parked thread itself would have had to set, so it
// went back to sleep and terminate()'s promise never settled.
test(
  "terminate() stops a worker blocked in Atomics.wait()",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
      const { Worker } = require("node:worker_threads");
      const w = new Worker(
        "const { parentPort } = require('node:worker_threads');" +
        "const i32 = new Int32Array(new SharedArrayBuffer(4));" +
        "parentPort.postMessage('parking');" +
        "Atomics.wait(i32, 0, 0);" +
        "parentPort.postMessage('woke ' + Atomics.load(i32, 0));",
        { eval: true },
      );
      w.on("message", async (m) => {
        if (m !== "parking") { console.log("unexpected", m); process.exit(1); }
        // The case of interest is terminate() landing once the worker is parked, for which there
        // is no observable signal, so give it a moment; landing before it parks must pass too.
        await Bun.sleep(100);
        const code = await w.terminate();
        console.log("terminated", code);
      });
      w.on("exit", (c) => console.log("exit", c));
    `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim().split("\n").sort()).toEqual(["exit 1", "terminated 1"]);
    expect(exitCode).toBe(0);
  },
  timeout,
);

// crypto.generatePrime()/generatePrimeSync()/checkPrime() with `safe: true` (or awkward add/rem
// constraints) can grind for minutes. The worker's teardown waits for its pool job, and the sync
// form cannot observe the termination at all, so terminate() used to hang for as long as BoringSSL
// took. The generation's progress callback now gives up once the worker has been asked to stop.
test(
  "terminate() does not wait for a prime generation the worker no longer needs",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        async function run(body) {
          const w = new Worker('require("node:worker_threads").parentPort.postMessage("go");' + body, { eval: true });
          w.on("error", (e) => { console.error(e); process.exit(1); });
          await new Promise((r) => w.once("message", r));
          await Bun.sleep(100);
          return await w.terminate();
        }
        (async () => {
          const t = performance.now();
          const codes = await Promise.all([
            run('for (;;) require("node:crypto").generatePrimeSync(2048, { safe: true });'),
            run('require("node:crypto").generatePrime(2048, { safe: true }, () => {}); setInterval(() => {}, 1000);'),
            run('require("node:crypto").checkPrime((1n << 4423n) - 1n, { checks: 200 }, () => {}); setInterval(() => {}, 1000);'),
          ]);
          console.log(codes.join(","), performance.now() - t < 20000 ? "promptly" : "after " + Math.round(performance.now() - t) + "ms");
        })();
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("1,1,1 promptly\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// A worker exiting while a Bun.spawn() child still has a pending pipe-backed stdin (a Blob the child
// never reads; the default stdin path on Windows, BUN_FEATURE_FLAG_DISABLE_MEMFD elsewhere): the
// Subprocess finalizer closed that writer, whose close path re-evaluated pending activity and tried to
// re-root the wrapper it had just marked finalized (debug assert).
test(
  "worker exit with a spawned child's Blob stdin still pending",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const w = new Worker(\`
          const p = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 3000)"], { stdin: new Blob([new Uint8Array(4 << 20)]), stdout: "ignore" });
          globalThis.keep = p;
          setTimeout(() => process.exit(0), 50);
        \`, { eval: true });
        w.on("error", (e) => { console.error(e); process.exit(1); });
        w.on("exit", (c) => { console.log("worker exit", c); process.exit(0); });
      `,
      ],
      env: { ...bunEnv, BUN_FEATURE_FLAG_DISABLE_MEMFD: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("worker exit 0\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// A worker torn down while a Bun.spawn() child with `stdin: "pipe"` is alive and script never read
// `.stdin`: the Subprocess then holds the only ref on the stdin FileSink. On Windows the stop phase
// closes that pipe, and the close notifies the Subprocess, which drops its ref: the sink was freed
// while FileSink::on_close still used it (debug build: "misaligned pointer dereference ... 0xdfdfdfdfdfdf").
// Only a Windows debug build fails here without the fix: a release build reads the freed sink
// silently, and no other platform closes the pipe in the stop phase. filesink.test.ts has the same
// close through a testing hook, which ASAN catches on every platform.
test(
  "worker terminate with a live spawned child whose stdin pipe was never read from script",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const w = new Worker(\`
          // The child lives until its stdin reaches EOF, so it is alive when the worker is torn down.
          globalThis.keep = Bun.spawn({
            cmd: [process.execPath, "-e", "process.stdin.on('data', () => {}).on('end', () => process.exit(0))"],
            stdin: "pipe",
            stdout: "ignore",
            stderr: "ignore",
          });
          require("node:worker_threads").parentPort.postMessage("spawned");
        \`, { eval: true });
        w.on("error", (e) => { console.error(e); process.exit(1); });
        w.once("message", async () => {
          await w.terminate();
          console.log("terminated");
        });
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "terminated\n", stderr: "", exitCode: 0 });
  },
  timeout,
);

// A worker exiting with fetches that have both a streaming request body (whose sink cell holds the
// FetchTasklet) and a JS-touched response.body (a ByteStream source owned by another cell): the VM's
// last sweep destroys cells in no particular order, and the tasklet's teardown unhooked itself as the
// response stream's producer by writing through the stream's wrapper into a source that sweep had
// already freed (heap-use-after-free WRITE under ASAN). The tasklet now holds a counted ref on the
// source for as long as it is its producer.
test(
  "worker exit with streaming-request-body fetches whose response.body was touched",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const server = Bun.serve({ port: 0, fetch(req) { return new Response(req.body); } });
        const N = 6;
        let done = 0;
        for (let i = 0; i < N; i++) {
          const w = new Worker(\`
            const keep = [];
            const fetches = 8;
            let touched = 0;
            for (let j = 0; j < fetches; j++) {
              let ctrl;
              const body = new ReadableStream({ start(c) { ctrl = c; c.enqueue(new Uint8Array(1024)); } });
              const p = fetch("\${server.url}", { method: "POST", body, duplex: "half" })
                .then((r) => {
                  keep.push(r.body); const rd = r.body.getReader(); rd.read(); keep.push(rd);
                  // Every fetch has that state. The streams then run on, for a different time in each
                  // worker, so the exits land at arbitrary points of a transfer: no event marks those.
                  if (++touched === fetches) setTimeout(() => process.exit(0), 150 + \${(i * 13) % 60});
                })
                .catch((e) => { console.error(e); process.exit(3); });
              keep.push(p, ctrl);
              setInterval(() => { try { ctrl.enqueue(new Uint8Array(512)); } catch {} }, 5);
            }
          \`, { eval: true });
          w.on("error", (e) => { console.error(e); process.exit(1); });
          w.on("exit", (code) => {
            if (code !== 0) { console.error("worker exited " + code); process.exit(1); }
            if (++done === N) { console.log("all exited"); server.stop(true); process.exit(0); }
          });
        }
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("all exited\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// A worker's Bun.serve() rendering a body whose microtask checkpoint meets the worker's termination
// (a promise/stream body that spins in a microtask when terminate() lands): the render used to go on
// and attach its continuation with the TerminationException pending (JSC assertNoException in the
// promise `then`). The context's checkpoint now lands the termination and the render stands down.
test(
  "terminate() while the worker's Bun.serve() renders a promise/stream body stuck in a microtask",
  async () => {
    const workers = slow ? 6 : 12;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const src =
          "const { parentPort } = require('worker_threads');" +
          "const s = Bun.serve({ port: 0, fetch(req) {" +
          "  if (new URL(req.url).pathname === '/stream') return new Response(new ReadableStream({ async pull(c) { await 1; c.enqueue(new TextEncoder().encode('x')); await 1; for (;;) {} } }));" +
          "  return (async () => { await 1; for (;;) {} })();" +
          "}});" +
          "parentPort.postMessage(s.url.href);";
        (async () => {
          for (let i = 0; i < ${workers}; i++) {
            const w = new Worker(src, { eval: true });
            const url = await new Promise(r => w.once("message", r));
            fetch(url + (i % 2 ? "stream" : "promise")).then(r => r.text()).catch(() => {});
            await Bun.sleep(30);
            await w.terminate();
          }
          console.log("PASS");
          process.exit(0);
        })();
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// A worker terminated while HTMLRewriter transforms with async element handlers are in flight: a
// handler's promise reaction resumes the rewrite (more handlers, sink writes, stream delivery) beneath a
// microtask, and the reaction returned a value with the termination it met still pending ("host fn
// return/exception state mismatch"). It now reports the pending exception instead.
test(
  "terminate() while HTMLRewriter async element handlers resume beneath a microtask",
  async () => {
    const workers = slow ? 10 : 40;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const src =
          "const { parentPort } = require('worker_threads');" +
          "const T = f => { try { const x = f(); if (x && x.then) x.then(()=>{},()=>{}); } catch {} };" +
          "const once = () => T(() => new HTMLRewriter().on('*', { async element(e) { await Bun.sleep(Math.random() * 3); T(() => e.setAttribute('y', '1')); } })" +
          "  .transform(new Response('<p><a>x</a></p>'.repeat(50))).text().then(() => {}, () => {}));" +
          "setInterval(() => { for (let i = 0; i < 4; i++) once(); }, 1);" +
          "parentPort.postMessage('go');";
        (async () => {
          for (let i = 0; i < ${workers}; i++) {
            const w = new Worker(src, { eval: true });
            await new Promise(r => w.once("message", r));
            await Bun.sleep(8 + (i % 8) * 3);
            await w.terminate();
          }
          console.log("PASS");
          process.exit(0);
        })();
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// A worker terminated while async-iterable bodies are being driven (a `Bun.serve` handler returning
// `new Response(asyncGenerator())`, a `fetch()` with an async-iterable request body): the pump met the
// termination as the abrupt completion of `iterator.next()` and went on to notify the iterator —
// `iterator.throw(undefined)` and error-code lookups with the TerminationException pending — walking
// objects mid-teardown (JSC "object->structure() == this" assert). It now stands down instead.
test(
  "terminate() while async-iterable Response/request bodies are being pumped",
  async () => {
    const workers = slow ? 10 : 30;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const src =
          "const { parentPort } = require('worker_threads');" +
          "const T = f => { try { const x = f(); if (x && x.then) x.then(()=>{},()=>{}); } catch {} };" +
          "async function* gen() { for (;;) { await Bun.sleep(Math.random() * 2); yield new TextEncoder().encode('chunk'); } }" +
          "const s = Bun.serve({ port: 0, fetch: () => new Response(gen()) });" +
          "setInterval(() => { T(() => fetch(s.url).then(r => r.body.getReader().read())); T(() => fetch(s.url, { method: 'POST', body: gen(), duplex: 'half' }).then(r => r.text())); }, 1);" +
          "parentPort.postMessage('go');";
        (async () => {
          for (let i = 0; i < ${workers}; i++) {
            const w = new Worker(src, { eval: true });
            await new Promise(r => w.once("message", r));
            await Bun.sleep(10 + (i % 6) * 5);
            await w.terminate();
          }
          console.log("PASS");
          process.exit(0);
        })();
      `,
      ],
      // Every fetch here is deliberately still in flight when its worker is terminated, and an
      // in-flight fetch's tasklet is not reclaimed at worker teardown (pre-existing; not what this
      // test is about), so leak checking is off for this child — the test guards the pump's
      // termination handling, which aborts the child (no PASS) when it regresses.
      env: { ...bunEnv, ASAN_OPTIONS: "detect_leaks=0:allow_user_segv_handler=1:disable_coredump=0" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // A worker terminated mid-fetch of its own streaming response can report one rejection with an
    // empty reason natively (its handlers can no longer run) — a bare "error" line, seen on main as
    // well and unrelated to what this test guards; anything else on stderr fails the test.
    expect(stderr.split("\n").filter(l => l.trim() !== "" && l.trim() !== "error")).toEqual([]);
    expect(stdout).toBe("PASS\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// A worker that ends while a stream is still being piped into a FileSink (Bun.write(file, body), a
// Bun.spawn() stdin). The pipe's controller cell holds no ref on the sink and dies attached only in
// the VM's last sweep, where its destructor ran the JS wrapper's teardown: that releases
// the keep-alive ref and then a ref of its own. For a native source (a fetch() body, a child's
// stdout) the keep-alive ref was the last one, so the rest of it ran on the freed sink (ASAN
// heap-use-after-free), and for every source the freed sink's Drop detached
// the cell being destroyed (debug JSC "ASSERTION FAILED: decontaminate()").
test(
  "a worker ends while a stream is still being piped into a FileSink",
  async () => {
    const cells = [
      ["Bun.write(path, response)", "terminate()"],
      ["Bun.write(path, response)", "process.exit()"],
      ["Bun.write(path, response)", "uncaught throw"],
      ["Bun.file(path).write(response)", "terminate()"],
      ["Bun.write(path, new Response(response.body))", "terminate()"],
      ["Bun.write(path, new Response(child.stdout))", "terminate()"],
      ["Bun.write(path, new Response(jsStream))", "terminate()"],
      ["Bun.spawn({ stdin: response.body })", "terminate()"],
      ["Bun.spawn({ stdin: jsStream })", "terminate()"],
    ];
    using dir = tempDir("worker-ends-mid-pipe", {
      "worker.js": `
        const { parentPort, workerData } = require("node:worker_threads");
        const { url, out, door, end } = workerData;
        // One chunk, then the source stays open: the pipe is live when this worker ends.
        const stalled = () => new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1024)); return new Promise(() => {}); } });
        // This child exits when its stdin closes: with this worker's sink, or with the process.
        const drainStdin = "for await (const _ of Bun.stdin.stream()) {}";
        const doors = {
          "Bun.write(path, response)": async () => void Bun.write(out, await fetch(url)),
          "Bun.file(path).write(response)": async () => void Bun.file(out).write(await fetch(url)),
          "Bun.write(path, new Response(response.body))": async () => void Bun.write(out, new Response((await fetch(url)).body)),
          "Bun.write(path, new Response(child.stdout))": async () => {
            // The child outlives this worker, like the Blob stdin test's child above.
            const child = Bun.spawn({ cmd: [process.execPath, "-e", "process.stdout.write(Buffer.alloc(65536)); setTimeout(() => {}, 3000)"], stdin: "ignore", stdout: "pipe", stderr: "ignore" });
            void Bun.write(out, new Response(child.stdout));
          },
          "Bun.write(path, new Response(jsStream))": async () => void Bun.write(out, new Response(stalled())),
          "Bun.spawn({ stdin: response.body })": async () => void Bun.spawn({ cmd: [process.execPath, "-e", drainStdin], stdin: (await fetch(url)).body, stdout: "ignore", stderr: "ignore" }),
          "Bun.spawn({ stdin: jsStream })": async () => void Bun.spawn({ cmd: [process.execPath, "-e", drainStdin], stdin: stalled(), stdout: "ignore", stderr: "ignore" }),
        };
        const ends = {
          "terminate()": () => parentPort.postMessage("piping"),
          "process.exit()": () => process.exit(0),
          "uncaught throw": () => setTimeout(() => { throw new Error("uncaught"); }, 0),
        };
        doors[door]().then(ends[end]);
      `,
      "main.js": `
        const { Worker } = require("node:worker_threads");
        const { fileSinkInternals } = require("bun:internal-for-testing");
        const { join } = require("node:path");
        const server = Bun.serve({
          port: 0,
          idleTimeout: 0,
          fetch: () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(65536)); return new Promise(() => {}); } })),
        });
        const cells = JSON.parse(process.argv[2]);
        (async () => {
          const baseline = fileSinkInternals.liveCount();
          const failures = [];
          await Promise.all(cells.map(async ([door, end], i) => {
            const w = new Worker(join(__dirname, "worker.js"), { workerData: { url: server.url.href, out: join(__dirname, "out-" + i + ".bin"), door, end } });
            // The exit event follows the worker's VM teardown, where the sink is released.
            const exited = new Promise(resolve => w.once("exit", resolve));
            w.on("error", error => { if (end !== "uncaught throw") failures.push(door + ": " + error); });
            if (end === "terminate()") {
              const piping = await Promise.race([new Promise(resolve => w.once("message", resolve)), exited]);
              if (piping === "piping") await w.terminate();
              else failures.push(door + ": exited before the pipe was live");
            }
            await exited;
          }));
          server.stop(true);
          console.log(JSON.stringify({ failures, leakedFileSinks: fileSinkInternals.liveCount() - baseline }));
          process.exit(0);
        })();
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js", JSON.stringify(cells)],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe(JSON.stringify({ failures: [], leakedFileSinks: 0 }) + "\n");
    expect(exitCode).toBe(0);
  },
  timeout,
);

// The servers start after a tick because leaksan.supp suppresses everything allocated under
// JSModuleLoader::evaluateNonVirtual, which is on the stack during module evaluation.
describe.skipIf(!isASAN || isWindows)("Bun.serve request pools", () => {
  const suppressions = join(import.meta.dirname, "../../../leaksan.supp");
  const asanOptions = (option: string) => [bunEnv.ASAN_OPTIONS, option].filter(Boolean).join(":");

  async function run(files: Record<string, string>, env: Record<string, string>) {
    using dir = tempDir("worker-serve-pool", files);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.ts"],
      cwd: String(dir),
      env: { ...bunEnv, BUN_DESTRUCT_VM_ON_EXIT: "1", ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  }

  const runWorker = `
    const worker = new Worker(new URL("./worker.ts", import.meta.url).href);
    const closed = new Promise((resolve, reject) => {
      worker.addEventListener("close", resolve);
      worker.addEventListener("error", e => reject(e.message));
    });
  `;

  test.concurrent.each([
    ["http", `{}`],
    ["https and http3", `{ tls: ${JSON.stringify({ cert: tls.cert, key: tls.key })}, http3: true }`],
  ])(
    "are freed when a Worker that served %s exits",
    (_, options) =>
      run(
        {
          "main.ts": `${runWorker} await closed; console.log("ok");`,
          "worker.ts": `
            await Bun.sleep(0);
            const server = Bun.serve({ ...${options}, port: 0, fetch: () => new Response("ok") });
            await (await fetch(server.url, { tls: { rejectUnauthorized: false } })).text();
            await server.stop(true);
          `,
        },
        {
          ASAN_OPTIONS: asanOptions("detect_leaks=1"),
          LSAN_OPTIONS: `print_suppressions=0:suppressions=${suppressions}`,
        },
      ),
    timeout,
  );

  const parkedServer = (onRequest: string) => `
    await Bun.sleep(0);
    const server = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch() {
        ${onRequest}
        return new Promise(() => {});
      },
    });
    fetch(server.url).catch(() => {});
  `;

  // Malloc=1 lets ASAN see a destructor touch the dead JSC VM. It needs leak detection off.
  test.concurrent(
    "keep a request that is in flight when the Worker is terminated",
    () =>
      run(
        {
          "main.ts": `
            ${runWorker}
            await new Promise(resolve => (worker.onmessage = resolve));
            worker.terminate();
            await closed;
            console.log("ok");
          `,
          "worker.ts": parkedServer(`postMessage("in flight");`),
        },
        { Malloc: "1", ASAN_OPTIONS: asanOptions("detect_leaks=0") },
      ),
    timeout,
  );

  // Only the parked request still references the server, so this runs without the entries that hide a server.
  test.concurrent(
    "keep a request that is in flight when the main thread exits",
    async () =>
      run(
        {
          "lsan.supp": (await Bun.file(suppressions).text())
            .split("\n")
            .filter(line => !/uws|ServerAllConnectionsClosedTask/.test(line))
            .join("\n"),
          "main.ts": parkedServer(`setImmediate(() => { console.log("ok"); process.exit(0); });`),
        },
        { ASAN_OPTIONS: asanOptions("detect_leaks=1"), LSAN_OPTIONS: "print_suppressions=0:suppressions=lsan.supp" },
      ),
    timeout,
  );
});

// On macOS every event loop allocates a mach port as its cross-thread wakeup channel. The child
// counts its own receive rights with mach_port_names across Worker create/terminate cycles.
test.skipIf(!isMacOS)(
  "terminated Workers do not leak mach receive rights",
  async () => {
    const cycles = slow ? 6 : 10;
    using dir = tempDir("worker-machport-leak", {
      "worker.js": `postMessage("ready");\nsetInterval(() => {}, 1e9);\n`,
      "main.js": `
        import { dlopen, ptr, toArrayBuffer } from "bun:ffi";

        const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
          task_self_trap: { args: [], returns: "u32" },
          mach_port_names: { args: ["u32", "ptr", "ptr", "ptr", "ptr"], returns: "i32" },
        });

        const task = symbols.task_self_trap();
        const MACH_PORT_TYPE_RECEIVE = 1 << 17;

        function countReceiveRights() {
          const names = new BigUint64Array(1);
          const namesCnt = new Uint32Array(1);
          const types = new BigUint64Array(1);
          const typesCnt = new Uint32Array(1);
          const kr = symbols.mach_port_names(task, ptr(names), ptr(namesCnt), ptr(types), ptr(typesCnt));
          if (kr !== 0) throw new Error("mach_port_names failed: " + kr);
          const cnt = typesCnt[0];
          const arr = new Uint32Array(toArrayBuffer(Number(types[0]), 0, cnt * 4));
          let n = 0;
          for (let i = 0; i < cnt; i++) {
            if (arr[i] & MACH_PORT_TYPE_RECEIVE) n++;
          }
          return n;
        }

        const workerUrl = new URL("./worker.js", import.meta.url).href;

        async function cycle() {
          const w = new Worker(workerUrl);
          await new Promise((resolve, reject) => {
            w.onmessage = resolve;
            w.onerror = e => reject(new Error("worker error: " + (e && e.message)));
          });
          await w.terminate();
        }

        // Warm up lazy one-time allocations (thread pools, dispatch state).
        for (let i = 0; i < 3; i++) await cycle();

        const CYCLES = ${cycles};
        const baseline = countReceiveRights();
        for (let i = 0; i < CYCLES; i++) await cycle();

        // The worker thread releases the port on its exit path, which can lag terminate().
        const deadline = Date.now() + 15_000;
        let current = countReceiveRights();
        while (current - baseline > CYCLES / 2 && Date.now() < deadline) {
          await Bun.sleep(50);
          current = countReceiveRights();
        }

        if (current - baseline > CYCLES / 2) {
          console.log("LEAK baseline=" + baseline + " final=" + current + " cycles=" + CYCLES);
          process.exit(1);
        }
        console.log("OK baseline=" + baseline + " final=" + current);
      `,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    expect(stdout).toStartWith("OK ");
    expect(exitCode).toBe(0);
  },
  timeout,
);

test.skipIf(!isASAN).concurrent.each([
  [
    "the strings its FileSystemRouter interned",
    `new Bun.FileSystemRouter({ dir: __dirname + "/pages", style: "nextjs" })`,
  ],
  ["its require.extensions", `require.extensions[".foo"] = () => {}`],
])(
  "a worker's end frees %s",
  async (_, code) => {
    using dir = tempDir("worker-end-frees", {
      "pages/index.js": "",
      "main.js": `
        const { Worker, isMainThread } = require("node:worker_threads");
        if (isMainThread) new Worker(__filename).on("exit", () => console.log("ok"));
        // leaksan.supp hides what module evaluation allocates.
        else setImmediate(() => { ${code} });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      cwd: String(dir),
      env: {
        ...bunEnv,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "ok\n",
      stderr: "",
      exitCode: 0,
    });
  },
  timeout,
);

test.concurrent.each(["Bun.TOML.parse('a = 1')", "new Bun.Transpiler({ macro: { a: { b: 'c' } } })"])(
  "a worker's end frees the heap that %s keeps",
  async code => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { Worker } = require("node:worker_threads");
        const { once } = require("node:events");
        const heaps = () => require("bun:jsc").heapStats().mimalloc.heaps.current;
        const run = () => once(new Worker(${JSON.stringify(code)}, { eval: true }), "exit");
        await run();
        const before = heaps();
        for (let i = 0; i < 8; i++) await run();
        console.log(heaps() - before);
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    // Unfixed: 8.
    expect(parseInt(stdout)).toBeLessThan(4);
    expect(exitCode).toBe(0);
  },
  timeout,
);

// More lookups than there are threads for them, so that the worker's end finds some not yet started.
test("a worker can end while system lookups wait for a thread", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const { Worker } = require("node:worker_threads");
      new Worker(
        'for (let port = 1; port <= 32; port++) Bun.dns.lookup("localhost", { port, backend: "libc" }); process.exit(0);',
        { eval: true },
      ).on("exit", code => console.log("exit", code));
    `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "exit 0\n", stderr: "", exitCode: 0 });
});

async function run(parent: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", parent], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("a worker that ends in a listener", () => {
  const places = [
    ["the listener", `const listen = (target, type, end) => target.addEventListener(type, end);`],
    [
      "the handler of what an observer throws in it",
      `const listen = (target, type, end) => {
         process.on("uncaughtException", end);
         const observer = new PerformanceObserver(() => {
           throw new Error("thrown");
         });
         performance.mark("a");
         target.addEventListener(type, () => observer.observe({ type: "mark", buffered: true }));
       };`,
    ],
  ];
  const ways = [
    [
      "dispatchEvent()",
      `const it = new EventTarget(), target = it, fire = () => it.dispatchEvent(new Event("abort"));`,
    ],
    ["abort()", `const it = new AbortController(), target = it.signal, fire = () => it.abort();`],
  ];
  const runWorkerToExit = (setup: string) => {
    const worker = `
      const ran = require("node:worker_threads").workerData;
      ${setup}
      listen(target, "abort", () => (ran[0]++, process.exit(3)));
      target.addEventListener("abort", () => ran[1]++);
      fire();
      ran[2]++;`;
    return run(`
      const workerData = new Int32Array(new SharedArrayBuffer(12));
      new (require("node:worker_threads").Worker)(${JSON.stringify(worker)}, { eval: true, workerData })
        .on("exit", code => console.log("exit", code, workerData.join()));`);
  };

  test.each(places)(
    "terminate() in %s ends a loop around dispatchEvent()",
    async (_, listen) => {
      const worker = `
        ${listen}
        const target = new EventTarget();
        listen(target, "a", () => {
          require("node:worker_threads").parentPort.postMessage("listening");
          for (;;);
        });
        for (;;) target.dispatchEvent(new Event("a"));`;
      const result = await run(`
        const worker = new (require("node:worker_threads").Worker)(${JSON.stringify(worker)}, { eval: true });
        worker.once("message", async () => console.log("exit", await worker.terminate()));`);
      expect(result).toEqual({ stdout: "exit 1\n", stderr: "", exitCode: 0 });
    },
    timeout,
  );

  test.each(ways.flatMap(([name, setup]) => places.map(([place, listen]) => [place, name, listen + setup])))(
    "process.exit() in %s ends the script that called %s",
    async (_, __, setup) => {
      expect(await runWorkerToExit(setup)).toEqual({ stdout: "exit 3 1,0,0\n", stderr: "", exitCode: 0 });
    },
    timeout,
  );

  test.each(ways)(
    "process.exit() in the handler of what it throws comes after the script that called %s",
    async (_, setup) => {
      const listen = `const listen = (target, type, end) => {
        process.on("uncaughtException", end);
        target.addEventListener(type, () => {
          throw new Error("thrown");
        });
      };`;
      expect(await runWorkerToExit(listen + setup)).toEqual({ stdout: "exit 3 1,1,1\n", stderr: "", exitCode: 0 });
    },
    timeout,
  );

  test.each([
    ["an abort listener", "exit", "undefined"],
    ["the close handler", "null", "exit"],
  ])(
    "process.exit() in %s of a ServerWebSocket still aborts the signals of the others",
    async (_, onabort, close) => {
      const worker = `
        const exit = () => process.exit(3);
        const cmd = [process.execPath, "-e", "setTimeout(console.log, 3000, 'alive')"];
        let opened = 0;
        const server = Bun.serve({
          port: 0,
          fetch(request) {
            request.signal.onabort = ${onabort};
            Bun.spawn({ cmd, signal: request.signal, stdout: "inherit" });
            server.upgrade(request);
          },
          websocket: { open: () => ++opened === 2 && setImmediate(() => server.stop(true)), message() {}, close: ${close} },
        });
        for (let i = 0; i < 2; i++) new WebSocket(server.url.href.replace("http", "ws"));`;
      const result = await run(`
        new (require("node:worker_threads").Worker)(${JSON.stringify(worker)}, { eval: true })
          .on("exit", code => console.log("exit", code));`);
      expect(result).toEqual({ stdout: "exit 3\n", stderr: "", exitCode: 0 });
    },
    timeout,
  );

  // `end` never returns if it is called a second time.
  async function callsOfEnd(worker: string) {
    const prelude = `
      const calls = require("node:worker_threads").workerData;
      const end = () => {
        if (calls[0]++ === 0) process.exit(3);
        for (;;);
      };
      const upload = (url, signal) =>
        fetch(url, {
          method: "POST",
          signal,
          body: new ReadableStream({ pull: () => new Promise(() => {}), cancel: end }),
          tls: { rejectUnauthorized: false },
        }).catch(() => {});`;
    return await run(`
      const workerData = new Int32Array(new SharedArrayBuffer(4));
      new (require("node:worker_threads").Worker)(${JSON.stringify(prelude + worker)}, { eval: true, workerData })
        .on("exit", code => console.log("exit", code, workerData[0]));`);
  }

  test.each([
    ["a listener of the signal", `signal.onabort = end;`],
    ["cancel() of a body that fetch() uploads", `upload(url, signal);`],
  ])(
    "process.exit() in %s keeps what follows a dependent signal from calling script",
    async (_, first) => {
      const result = await callsOfEnd(`
        const controller = new AbortController();
        const [{ url }, { signal }] = [Bun.serve({ port: 0, fetch() {} }), controller];
        ${first}
        upload(url, AbortSignal.any([signal]));
        controller.abort();`);
      expect(result).toEqual({ stdout: "exit 3 1\n", stderr: "", exitCode: 0 });
    },
    timeout,
  );

  test(
    "process.exit() in cancel() of a body keeps the next upload with the signal of a request from calling script",
    async () => {
      const result = await callsOfEnd(`
        const net = require("node:net");
        let client;
        let handshakes = 0;
        const mute = net.createServer(socket => {
          socket.on("error", () => {}).once("data", () => ++handshakes === 2 && client.destroy());
        });
        mute.listen(0, "127.0.0.1", () => {
          const server = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            fetch({ signal }) {
              for (let i = 0; i < 2; i++) upload("https://127.0.0.1:" + mute.address().port, signal);
              return new Promise(() => {});
            },
          });
          client = net.connect(server.port, "127.0.0.1");
          client.write("GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
        });`);
      expect(result).toEqual({ stdout: "exit 3 1\n", stderr: "", exitCode: 0 });
    },
    timeout,
  );
});

// Optimized code does not look, so a loop around one of these that does not either is hard to stop.
test(
  "functions of the web platform do not return to a worker that has been asked to stop",
  async () => {
    const calls = {
      "new Event()": `Reflect.construct.bind(null, Event, ["a"])`,
      "new EventTarget()": `Reflect.construct.bind(null, EventTarget, [])`,
      "new AbortController()": `Reflect.construct.bind(null, AbortController, [])`,
      "new DOMException()": `Reflect.construct.bind(null, DOMException, [])`,
      "new MessageChannel()": `Reflect.construct.bind(null, MessageChannel, [])`,
      "addEventListener()": `method(new EventTarget(), "addEventListener", "a", Object)`,
      "removeEventListener()": `method(new EventTarget(), "removeEventListener", "a", Object)`,
      "dispatchEvent()": `method(new EventTarget(), "dispatchEvent", new Event("a"))`,
      "globalThis.dispatchEvent()": `method(globalThis, "dispatchEvent", new Event("a"))`,
      "abort()": `method(new AbortController(), "abort")`,
      "AbortSignal.abort()": `method(AbortSignal, "abort")`,
      "AbortSignal.any()": `method(AbortSignal, "any", [])`,
      "postMessage()": `method(globalThis, "postMessage", 1)`,
      "MessagePort.postMessage()": `method(new MessageChannel().port1, "postMessage", 1)`,
      "BroadcastChannel.postMessage()": `method(new BroadcastChannel("a").unref(), "postMessage", 1)`,
      "receiveMessageOnPort()": `method(require("node:worker_threads"), "receiveMessageOnPort", new MessageChannel().port1)`,
      "structuredClone()": `method(globalThis, "structuredClone", 1)`,
      "serialize()": `method(require("bun:jsc"), "serialize", 1)`,
      "deserialize()": `method(require("bun:jsc"), "deserialize", require("bun:jsc").serialize(1))`,
      "performance.clearMarks()": `method(performance, "clearMarks")`,
      "performance.toJSON()": `method(performance, "toJSON")`,
      // It does not look, so nothing else between the two lines does.
      "Math.abs()": `method(Math, "abs", 1)`,
    };
    const result = await run(`
      const returned = [];
      for (const [name, call] of Object.entries(${JSON.stringify(calls)})) {
        const workerData = new Int32Array(new SharedArrayBuffer(4));
        const source = \`
          const { workerData } = require("node:worker_threads");
          const method = (object, name, ...args) => object[name].bind(object, ...args);
          const [call, stop] = [\${call}, reportError.bind(null, 1)];
          call();
          stop();
          call();
          workerData[0] = 1;\`;
        new (require("node:worker_threads").Worker)(source, { eval: true, workerData })
          .on("error", () => {})
          .on("exit", () => workerData[0] && returned.push(name));
      }
      process.on("exit", () => console.log(returned.join()));`);
    expect(result).toEqual({ stdout: "Math.abs()\n", stderr: "", exitCode: 0 });
  },
  timeout,
);

test("the error event of a worker has what was thrown while its uncaught value was inspected", async () => {
  using dir = tempDir("worker-inspect-throws", {
    "main.js": `
      const worker = new Worker("./worker.js");
      worker.onmessage = event => console.log("worker", event.data);
      worker.onerror = () => console.log("parent");`,
    "worker.js": `
      addEventListener("error", event => postMessage(event.error.message));
      throw {
        [Bun.inspect.custom]() {
          throw new Error("from inspect");
        },
      };`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ lines: stdout.split("\n").sort(), stderr, exitCode }).toEqual({
    lines: ["", "parent", "worker from inspect"],
    stderr: "",
    exitCode: 0,
  });
});
