// fetch(): the JSResponse Weak finalizer (WeakBlock::sweep) reaches
// FetchTasklet::abandon_response_body. That path used to call
// ResumableSink::detach_js(), which writes the wrapper's cached ondrain/
// oncancel/stream slots via generated *SetCachedValue helpers. Those helpers
// uncheckedDowncast<JSResumableFetchSink>(...) -> JSCell::classInfo(), and
// touching any JSCell while MutatorState == Sweeping trips
// validateIsNotSweeping() (assert builds) or silently corrupts the heap
// (release builds).
//
// Scenario: POST with a user-constructed ReadableStream body (so the sink
// takes the JS route and holds a Strong js_this), server replies with headers
// but leaves the body open (response body = Locked with no promise), drop the
// Response unconsumed, force a synchronous sweep.

import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows } from "harness";

const fixture = /* js */ `
  const net = require("node:net");

  let sockets = [];
  const server = net.createServer(socket => {
    sockets.push(socket);
    socket.on("error", () => {});
    // Reply once request headers (and the first body chunk) have arrived so
    // the client has already entered start_request_stream() and created the
    // ResumableSink. Then send response headers + one partial chunk so
    // fetch() resolves with is_waiting_body = true (BodyValue::Locked).
    let replied = false;
    socket.on("data", () => {
      if (replied) return;
      replied = true;
      socket.write(
        "HTTP/1.1 200 OK\\r\\n" +
          "Transfer-Encoding: chunked\\r\\n" +
          "Connection: close\\r\\n" +
          "\\r\\n" +
          "5\\r\\nhello\\r\\n",
      );
      // Do NOT send the terminating 0-chunk; keep the body pending.
    });
  });
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;

  async function once() {
    let pullAgain;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode("abc"));
      },
      pull() {
        // Never resolve: keep the upload sink alive with a Strong js_this
        // so detach_js() has a live wrapper to downcast.
        return new Promise(r => { pullAgain = r; });
      },
    });
    const res = await fetch("http://127.0.0.1:" + port + "/", {
      method: "POST",
      body,
      duplex: "half",
    });
    if (res.status !== 200) throw new Error("status " + res.status);
    // Drop the Response without touching .body / .text() etc.
    return pullAgain;
  }

  // A few iterations so at least one Response lands in a block that the
  // allocation slow-path sweeps while the collector thread is running.
  const keep = [];
  for (let i = 0; i < 12; i++) {
    keep.push(await once());
    // Allocation between Bun.gc calls gives LocalAllocator::allocateSlowCase
    // a reason to sweep the block the dead Response sits in.
    new Error("alloc");
    Bun.gc(true);
    new Error("alloc");
    Bun.gc(true);
  }

  for (const s of sockets) s.destroy();
  server.close();
  console.log("ok");
`;

// collectContinuously is slow under Windows CI and the code path is identical
// across platforms; the assertion this guards is platform-independent.
describe.skipIf(isWindows)("fetch Response Weak finalizer during GC sweep", () => {
  test("dropping an unconsumed streaming-upload Response does not touch JSCells in the finalizer", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: {
        ...bunEnv,
        BUN_JSC_collectContinuously: "1",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // On failure the process aborts inside WeakBlock::sweep before reaching
    // the print; asserting the combined shape gives a readable diff. stderr
    // is included for diagnostics only (debug/ASAN builds emit benign
    // warnings there, so it is not required to be empty).
    expect({ stdout: stdout.trim(), exitCode, stderr }).toEqual({
      stdout: "ok",
      exitCode: 0,
      stderr: expect.any(String),
    });
  }, 120_000);
});

// With the system's malloc, ASAN sees a read of a freed global object. The first few are never freed, only reused.
test.skipIf(!isASAN)("a body that is still arriving outlives the realm that fetched it", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      /* js */ `
        using server = Bun.serve({
          port: 0,
          fetch: () => new Response(new ReadableStream({ start: controller => controller.enqueue("part") })),
        });
        const fetchInRealm = "(url, done) => void fetch(url).then(() => done())";
        const inNewRealm = () => new Promise(done => new ShadowRealm().evaluate(fetchInRealm)(server.url.href, done));
        await Promise.all(Array.from({ length: 16 }, inNewRealm));
        while (server.pendingRequests > 0) {
          await new Promise(setImmediate);
          Bun.gc(true);
        }
        console.log("ok");
      `,
    ],
    env: {
      ...bunEnv,
      Malloc: "1",
      ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "symbolize=0", "detect_leaks=0"].filter(Boolean).join(":"),
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

test("a Response that is collected while its failing body aborts a pipeTo() destination leaves others alone", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      /* js */ `
        let upstream;
        const server = require("node:net").createServer(socket => {
          upstream = socket;
          socket.once("data", () => socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 100\\r\\n\\r\\n"));
        });
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

        const held = {};
        const untouched = [];
        const aborted = Promise.withResolvers();
        async function pipe() {
          held.response = await fetch("http://127.0.0.1:" + server.address().port);
          held.clone = held.response.clone();
          // start() never settles, so error() leaves it "erroring", and the pipe aborts it without a microtask.
          const destination = new WritableStream({
            start(controller) {
              held.controller = controller;
              return new Promise(() => {});
            },
          });
          held.response.body.pipeTo(destination).catch(() => {});
          held.controller.error(new Error("destination"));
          held.controller.signal.addEventListener("abort", () => {
            lockBodyAgainAndDrop();
            Bun.gc(true);
            for (let i = 0; i < 2000; i++) untouched.push(new Response("body"));
            aborted.resolve();
          });
        }
        function lockBodyAgainAndDrop() {
          held.response.clone();
          held.response.body;
          held.response = null;
        }
        await pipe();
        await new Promise(setImmediate);
        upstream.destroy();
        server.close();
        await aborted.promise;
        console.log(untouched.filter(response => response.bodyUsed).length);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});
