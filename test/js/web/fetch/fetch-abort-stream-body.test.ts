import { setSocketOptions } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isAndroid, isASAN, isLinux, isMacOS, tempDir, tls as tlsCert } from "harness";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import net from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import tls from "node:tls";

// Aborting a fetch whose request body stream is still uploading must also
// settle the response side. The failure callback used to return right after
// cancelling the request-body sink, so a buffered body promise
// (arrayBuffer/text/json) never rejected and awaiting it hung forever.
// Runs in a subprocess because the buggy build leaves zombie requests behind
// that keep the process from exiting.
test.concurrent(
  "abort mid-response rejects buffered body promises while the request body stream is active",
  async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "fetch-abort-buffered-body-fixture.ts")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe("arrayBuffer rejected AbortError\ntext rejected AbortError\n");
    expect(exitCode).toBe(0);
  },
);

// The stream's native NewSource box is owned by a PreciseAllocation source cell
// that GC sweeps synchronously; the Response wrapper (MarkedBlock) is swept
// lazily, so its BodyAbortListener can fire between the two and read the body
// stream through the downgraded `Locked.readable` handle. The fix stores that
// handle as a real JSC::Weak so it reads as empty once reaped. Full details in
// the fixture.
test
  .skipIf(!isASAN)
  .concurrent("abort after reader.cancel() + eden GC does not use a freed response-body source", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "fetch-abort-after-cancel-gc-fixture.ts")],
      env: {
        ...bunEnv,
        ITER: "20",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "fast_unwind_on_fatal=1"].filter(Boolean).join(":"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).not.toContain("AddressSanitizer");
    expect(stdout).toBe("done 20\n");
    expect(exitCode).toBe(0);
  });

// A native ByteStream request body (an upstream response body piped into
// fetch) that errors or finishes between fetch() and the can_stream tick is
// ended inline by wire_native_sink. That path released the request-stream ref
// but left the sink installed as live, so the terminal
// cancel_request_body_sink released the same ref again and freed the
// FetchTasklet while the completion path was still using it. ASAN-only: the
// release build corrupts silently. Details in the fixture.
test
  .skipIf(!isASAN)
  .concurrent("piping an erroring upstream body into fetch does not double-release the tasklet", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "fetch-stream-body-ended-inline-fixture.ts")],
      env: { ...bunEnv, ITER: "100" },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).not.toContain("AddressSanitizer");
    expect(stdout).toBe("done 100 rejected=100\n");
    expect(exitCode).toBe(0);
  });

// A direct stream's pull() runs synchronously inside start_request_stream, and
// that only happens once the HTTP thread has sent the headers and asked for the
// body. Writing and then throwing from it tears the request down (clear_sink)
// while the HTTP thread is still flushing the bytes just written and reporting
// the buffer drained, so the JS side clears the buffer's drain callback at the
// same moment the HTTP thread reads it; both have to go through the buffer's
// mutex. Every iteration has to reject with pull's own error, and clearing the
// callback must not deadlock against the HTTP thread holding the buffer.
test.concurrent(
  "request body pull() that writes and then throws rejects the fetch while the upload is in flight",
  async () => {
    await using server = Bun.serve({
      port: 0,
      async fetch(req) {
        // Only answer once the client has torn the upload down, so the rejection
        // below can only come from pull()'s error, never from a response.
        await req.arrayBuffer().catch(() => {});
        return new Response("unreachable");
      },
    });

    const iterations = 50;
    // Several chunks over the sink's 16 KiB high water mark, so the HTTP thread
    // is woken and has something to flush (and report drained) while pull()
    // throws on the JS thread.
    const chunk = Buffer.alloc(64 * 1024, "x");
    let pulls = 0;

    for (let i = 0; i < iterations; i++) {
      const error = new Error(`pull ${i}`);
      const body = new ReadableStream({
        type: "direct",
        pull(controller) {
          pulls++;
          for (let j = 0; j < 4; j++) controller.write(chunk);
          throw error;
        },
      });
      await expect(fetch(server.url, { method: "POST", body })).rejects.toBe(error);
    }

    expect(pulls).toBe(iterations);
  },
);

test.concurrent("aborting from inside a direct request body's pull() rejects with an AbortError", async () => {
  await using server = Bun.serve({
    port: 0,
    async fetch(req) {
      await req.text().catch(() => {});
      return new Response("ok");
    },
  });

  const iterations = 100;
  let pulls = 0;

  for (let i = 0; i < iterations; i++) {
    const controller = new AbortController();
    const body = new ReadableStream({
      type: "direct",
      async pull(sink) {
        pulls++;
        controller.abort();
        sink.close();
      },
    });
    const request = new Request(server.url.href, { method: "POST", body, signal: controller.signal });
    await expect(fetch(request)).rejects.toHaveProperty("name", "AbortError");
  }

  expect(pulls).toBe(iterations);
});

// The rejection is the same whether the upstream error reaches the body before or after the upload starts.
test.concurrent("piping a truncated upstream body into fetch rejects with the upstream error", async () => {
  const closed = Promise.withResolvers<void>();
  using upstream = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open() {},
      data(sock) {
        // Closes before sending content-length bytes, so the client errors the response body.
        sock.write("HTTP/1.1 200 OK\r\ncontent-length: 1000\r\nconnection: close\r\n\r\npartial-body");
        sock.end();
        closed.resolve();
      },
    },
  });
  await using postServer = Bun.serve({
    port: 0,
    async fetch(req) {
      await req.arrayBuffer().catch(() => {});
      return new Response("ok");
    },
  });

  const upRes = await fetch(`http://127.0.0.1:${upstream.port}/`);
  await closed.promise;

  const err = await fetch(postServer.url, { method: "POST", body: upRes.body }).then(
    () => null,
    e => e,
  );
  expect(err).toBeInstanceOf(TypeError);
  expect(err).toMatchObject({ code: "ECONNRESET" });
});

test("aborting fetch with a ReadableStream request body does not double-cancel the sink", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "fetch-abort-stream-body-fixture.ts")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toBe("done 50\n");
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["res.body", (res: Response) => res.body!.getReader().read()],
  ["res.clone()", (res: Response) => res.clone().text()],
])("%s fails with the error of an upload that failed just before", async (_, read) => {
  await using server = net.createServer(socket =>
    socket.on("error", () => {}).once("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\n")),
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  let upload!: ReadableStreamDefaultController;
  const body = new ReadableStream({ start: controller => (upload = controller).enqueue(new Uint8Array(1)) });
  const res = await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, { method: "POST", body });
  const error = new Error("upload failed");
  upload.error(error);
  // Microtasks only: the request is given up, and its end has not been reported yet.
  for (let i = 0; i < 20; i++) await null;
  expect(await read(res).catch(e => e)).toBe(error);
});

// Fetch spec "abort a fetch" step 4: if response's body is non-null and
// readable, error the stream with the abort reason. When the body is fully
// received before .body is touched, the stream is backed by a ByteBlobLoader
// and abort() used to be a no-op on it (FetchTasklet had already detached its
// listener), so the reader drained the full body and the off-heap store was
// only released by GC. https://github.com/oven-sh/bun/issues/32659
test.concurrent("abort() errors a fully-buffered fetch response body", async () => {
  await using server = Bun.serve({
    port: 0,
    fetch: () => new Response(new Uint8Array(1024)),
  });
  // Small body with Content-Length arrives with the headers, so by the time
  // the fetch promise resolves the body is an InternalBlob (ByteBlobLoader
  // path) rather than a still-streaming ByteStream.
  const wait = () => new Promise(r => setImmediate(() => setImmediate(r)));

  // abort() before .body: reader rejects, store not drainable.
  {
    const ac = new AbortController();
    const res = await fetch(server.url, { signal: ac.signal });
    await wait();
    ac.abort();
    const reader = res.body!.getReader();
    const result = await reader.read().then(
      r => ({ rejected: false, bytes: r.value?.byteLength ?? 0 }),
      e => ({ rejected: true, name: (e as Error).name }),
    );
    expect(result).toEqual({ rejected: true, name: "AbortError" });
  }

  // abort() after .body.getReader().read(): next read rejects.
  {
    const ac = new AbortController();
    const res = await fetch(server.url, { signal: ac.signal });
    await wait();
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(first).toEqual({ done: false, value: new Uint8Array(1024) });
    ac.abort();
    const second = await reader.read().then(
      r => ({ rejected: false, done: r.done }),
      e => ({ rejected: true, name: (e as Error).name }),
    );
    expect(second).toEqual({ rejected: true, name: "AbortError" });
    // Held up to here, see the next test.
    expect(res.status).toBe(200);
  }

  // abort() before a body consumer: arrayBuffer() rejects.
  {
    const ac = new AbortController();
    const res = await fetch(server.url, { signal: ac.signal });
    await wait();
    ac.abort();
    const result = await res.arrayBuffer().then(
      buf => ({ rejected: false, bytes: buf.byteLength }),
      e => ({ rejected: true, name: (e as Error).name }),
    );
    expect(result).toEqual({ rejected: true, name: "AbortError" });
  }

  // Custom abort reason propagates.
  {
    const ac = new AbortController();
    const res = await fetch(server.url, { signal: ac.signal });
    await wait();
    const reader = res.body!.getReader();
    const reason = new Error("boom");
    ac.abort(reason);
    await expect(reader.read()).rejects.toBe(reason);
    expect(res.status).toBe(200);
  }
});

// The listener belongs to the Response and is collected with it.
test.failing("abort() errors a fully-buffered fetch response body whose Response nothing holds", async () => {
  await using server = Bun.serve({ port: 0, fetch: () => new Response("hello") });
  const controller = new AbortController();
  const streams: ReadableStream[] = [];
  for (let i = 0; i < 20; i++) streams.push((await fetch(server.url, { signal: controller.signal })).body!);
  for (let i = 0; i < 2; i++) {
    await new Promise(resolve => setImmediate(resolve));
    Bun.gc(true);
  }
  controller.abort();
  const reads = await Promise.allSettled(streams.map(stream => stream.getReader().read()));
  expect(reads.map(read => read.status)).toEqual(Array(20).fill("rejected"));
});

// Fetch spec "abort a fetch" step 4 errors the body with the signal's abort reason, so every
// reader of the body rejects with `signal.reason` itself. The readers that take `res.body`
// natively (`new Response(res.body).text()` and `Bun.readableStreamTo*()` buffer it without a
// reader, `Bun.write()`, a fetch() upload, HTMLRewriter and a Bun.serve response wire it to their
// sink, `Readable.fromWeb()` pulls from it) got a fresh "AbortError: The operation was aborted."
// or a clean end when they had already started, and an empty body that ended cleanly when they
// started after the abort.
describe("aborting mid-body fails every reader of res.body with signal.reason", () => {
  // A head, 40 of 100 body bytes, then nothing: the body is still arriving when the signal fires.
  async function stalledBodyServer() {
    const sockets = new Set<net.Socket>();
    const server = net.createServer(socket => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.once("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n" + Buffer.alloc(40, "x")));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    return {
      url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`,
      [Symbol.dispose]() {
        for (const socket of sockets) socket.destroy();
        server.close();
      },
    };
  }

  // Each returns once the headers arrived; `abort()` then fires the signal (the timer does it alone).
  const signals: Record<string, (url: string) => Promise<{ res: Response; signal: AbortSignal; abort(): void }>> = {
    "AbortSignal.timeout()": async url => {
      // A timer that beats the headers rejects fetch() itself: try again with a longer one.
      for (let ms = 100; ; ms *= 2) {
        const signal = AbortSignal.timeout(ms);
        try {
          return { res: await fetch(url, { signal }), signal, abort() {} };
        } catch (error) {
          if (error !== signal.reason) throw error;
        }
      }
    },
    "abort(new Error())": async url => {
      const controller = new AbortController();
      const res = await fetch(url, { signal: controller.signal });
      return { res, signal: controller.signal, abort: () => controller.abort(new Error("custom")) };
    },
    "abort()": async url => {
      const controller = new AbortController();
      const res = await fetch(url, { signal: controller.signal });
      return { res, signal: controller.signal, abort: () => controller.abort() };
    },
  };

  // Each starts to read before it returns its promise.
  const consumers: Record<string, (res: Response) => Promise<unknown>> = {
    "res.text()": res => res.text(),
    "res.body reader": async res => {
      const reader = res.body!.getReader();
      while (!(await reader.read()).done);
    },
    "res.body.pipeTo()": res => res.body!.pipeTo(new WritableStream({})),
    "new Response(res.body).text()": res => new Response(res.body).text(),
    "new Response(res.body).json()": res => new Response(res.body).json(),
    "new Response(res.body).bytes()": res => new Response(res.body).bytes(),
    "new Response(res.body).blob()": res => new Response(res.body).blob(),
    "new Response(res.body).arrayBuffer()": res => new Response(res.body).arrayBuffer(),
    "new Request(url, { body: res.body }).text()": res =>
      new Request("http://localhost/", { method: "POST", body: res.body }).text(),
    "Bun.readableStreamToText(res.body)": res => Bun.readableStreamToText(res.body!),
    "Bun.readableStreamToBytes(res.body)": async res => await Bun.readableStreamToBytes(res.body!),
    "res.body.text()": res => res.body!.text(),
    "Bun.write(path, new Response(res.body))": async res => {
      using dir = tempDir("fetch-abort-reason", {});
      await Bun.write(join(String(dir), "body"), new Response(res.body));
    },
    "new HTMLRewriter().transform(new Response(res.body)).text()": res =>
      new HTMLRewriter().transform(new Response(res.body)).text(),
  };

  const settle = (promise: Promise<unknown>) =>
    promise.then(
      () => "resolved",
      error => error,
    );

  describe.each(Object.keys(signals))("%s after the reader started", kind => {
    test.concurrent.each(Object.keys(consumers))("%s", async name => {
      using server = await stalledBodyServer();
      const { res, signal, abort } = await signals[kind](server.url);
      const settled = settle(consumers[name](res));
      abort();
      expect(await settled).toBe(signal.reason);
    });
  });

  describe("abort(new Error()) before the reader starts", () => {
    test.concurrent.each(Object.keys(consumers))("%s", async name => {
      using server = await stalledBodyServer();
      const { res, signal, abort } = await signals["abort(new Error())"](server.url);
      // The stream exists when the signal fires. Nothing reads it yet.
      expect(res.body).toBeInstanceOf(ReadableStream);
      abort();
      expect(await settle(consumers[name](res))).toBe(signal.reason);
    });
  });

  // A reason does not have to be an Error.
  test.concurrent.each([[null], [42], ["str"], [Symbol("reason")]])(
    "abort(%p) reaches a native reader unchanged",
    async reason => {
      for (const timing of ["after the reader started", "before the reader starts"]) {
        using server = await stalledBodyServer();
        const controller = new AbortController();
        const res = await fetch(server.url, { signal: controller.signal });
        expect(res.body).toBeInstanceOf(ReadableStream);
        if (timing === "before the reader starts") controller.abort(reason);
        const settled = settle(new Response(res.body).text());
        if (timing === "after the reader started") controller.abort(reason);
        expect(await settled).toBe(reason);
      }
    },
  );

  test.concurrent.each(["after the upload started", "before the upload starts"])(
    "fetch(url, { body: res.body }), abort %s",
    async timing => {
      using server = await stalledBodyServer();
      const uploading = Promise.withResolvers<void>();
      await using target = Bun.serve({
        port: 0,
        async fetch(req) {
          const reader = req.body!.getReader();
          // The first body bytes: the upload has wired `res.body` to its sink.
          await reader.read();
          uploading.resolve();
          try {
            while (!(await reader.read()).done);
          } catch {}
          return new Response("ok");
        },
      });

      const controller = new AbortController();
      const reason = new Error("custom");
      const res = await fetch(server.url, { signal: controller.signal });
      const body = res.body;
      if (timing === "before the upload starts") controller.abort(reason);
      const upload = fetch(target.url, { method: "POST", body });
      if (timing === "after the upload started") {
        await uploading.promise;
        controller.abort(reason);
      }
      expect(await settle(upload)).toBe(reason);
    },
  );

  // Readable.fromWeb() takes the native source away from the stream and pulls from it on demand.
  test.concurrent.each(["while it waits for more", "before Readable.fromWeb()"])(
    "Readable.fromWeb(res.body), abort %s",
    async timing => {
      using server = await stalledBodyServer();
      const controller = new AbortController();
      const reason = new Error("custom");
      const res = await fetch(server.url, { signal: controller.signal });
      expect(res.body).toBeInstanceOf(ReadableStream);
      if (timing === "before Readable.fromWeb()") controller.abort(reason);
      const readable = Readable.fromWeb(res.body as any);
      const settled = new Promise(resolve => readable.on("error", resolve).on("end", () => resolve("ended")));
      if (timing === "while it waits for more") {
        // The 40 bytes arrived, and one turn later the next pull is parked.
        await once(readable, "data");
        await new Promise(resolve => setImmediate(resolve));
        controller.abort(reason);
      } else {
        readable.resume();
      }
      expect(await settled).toBe(reason);
    },
  );

  // Nothing waits, so nothing can take the reason, and to keep it natively would root it. The
  // source still has to fail: main ended such a stream as if the body were complete.
  test.concurrent("Readable.fromWeb(res.body) that has not read yet fails with an AbortError", async () => {
    using server = await stalledBodyServer();
    const controller = new AbortController();
    const res = await fetch(server.url, { signal: controller.signal });
    const readable = Readable.fromWeb(res.body as any);
    const settled = new Promise<any>(resolve => readable.on("error", resolve).on("end", () => resolve("ended")));
    controller.abort(new Error("custom"));
    readable.resume();
    expect((await settled)?.name).toBe("AbortError");
  });

  // The reason is not kept natively: a Strong there would root reason -> Response -> stream.
  test.concurrent("an abort reason that references its Response is collected after the body is read", async () => {
    const script = `
      const { heapStats } = require("bun:jsc");
      const net = require("node:net");
      const sockets = new Set();
      const upstream = net.createServer(socket => {
        sockets.add(socket);
        socket.on("error", () => {});
        socket.on("close", () => sockets.delete(socket));
        socket.once("data", () =>
          socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 100\\r\\n\\r\\n" + Buffer.alloc(40, "x")),
        );
      });
      await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
      const url = "http://127.0.0.1:" + upstream.address().port;
      async function once() {
        const controller = new AbortController();
        const res = await fetch(url, { signal: controller.signal });
        void res.body;
        controller.abort(new Error("custom", { cause: res }));
        await res.text().catch(() => {});
      }
      const count = async () => {
        for (let i = 0; i < 3; i++) {
          Bun.gc(true);
          await new Promise(resolve => setImmediate(resolve));
        }
        return heapStats().objectTypeCounts.Response || 0;
      };
      for (let i = 0; i < 4; i++) await once();
      const baseline = await count();
      for (let i = 0; i < 24; i++) await once();
      const after = await count();
      for (const socket of sockets) socket.destroy();
      console.log(JSON.stringify({ leaked: after > baseline + 8 }));
      process.exit(0);
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout).toBe('{"leaked":false}\n');
    expect(exitCode).toBe(0);
  });

  // The server reports the failure itself (stderr) and cuts the connection, as for any stream
  // that errors. Before this it answered an aborted body with a complete, empty 200.
  test.concurrent.each([
    ["before the response starts", '{"rejected":true}'],
    ["after the response started", '{"status":200,"first":40}'],
  ])("Bun.serve response of new Response(res.body), abort %s", async (timing, seen) => {
    const script = `
      import net from "node:net";
      const upstream = net.createServer(socket => {
        socket.on("error", () => {});
        socket.once("data", () =>
          socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 100\\r\\n\\r\\n" + Buffer.alloc(40, "x")),
        );
      });
      await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
      let abort;
      const proxy = Bun.serve({
        port: 0,
        async fetch() {
          const controller = new AbortController();
          abort = () => controller.abort(new Error("custom reason"));
          const res = await fetch("http://127.0.0.1:" + upstream.address().port, { signal: controller.signal });
          const body = res.body;
          if (process.env.ABORT_TIMING === "before the response starts") abort();
          return new Response(body);
        },
      });
      let seen;
      try {
        const res = await fetch(proxy.url);
        const reader = res.body.getReader();
        let first = 0;
        while (first < 40) {
          const { value, done } = await reader.read();
          if (done) break;
          first += value.length;
        }
        abort();
        await reader.read().catch(() => {});
        seen = { status: res.status, first };
      } catch {
        seen = { rejected: true };
      }
      console.log(JSON.stringify(seen));
      process.exit(0);
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, ABORT_TIMING: timing },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toContain("error: custom reason");
    expect(stdout).toBe(seen + "\n");
    expect(exitCode).toBe(0);
  });
});

test.concurrent("abort reaches an in-flight fetch whose signal nothing else references, after GC", async () => {
  const response = Promise.withResolvers<Response>();
  await using server = Bun.serve({ port: 0, fetch: () => response.promise });
  const name = (promise: Promise<unknown>) =>
    promise.then(
      () => "resolved",
      error => (error as Error).name,
    );
  // Both routes need a JS wrapper to survive the collections: the timeout source of any() is held
  // by nothing native, and a listener lives on its signal's wrapper.
  let listenerRan = 0;
  const results = [
    name(fetch(server.url, { signal: AbortSignal.any([AbortSignal.timeout(100)]) })),
    (() => {
      const signal = AbortSignal.timeout(100);
      signal.addEventListener("abort", () => listenerRan++);
      return name(fetch(server.url, { signal }));
    })(),
  ];
  for (let i = 0; i < 5; i++) {
    Bun.gc(true);
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  expect(await Promise.all(results)).toEqual(["TimeoutError", "TimeoutError"]);
  expect(listenerRan).toBe(1);
  response.resolve(new Response());
});

// Aborting a fetch that is uploading a large body must close the connection
// in a way the server can observe from its read side. Bun aborts with an
// SO_LINGER{1,0} RST; on macOS that RST's sequence number (snd_nxt, with body
// bytes still in the kernel send buffer) can land past the peer's receive
// window and be dropped, so the server's socket stayed ESTABLISHED and never
// emitted 'end'/'error'/'close'. On macOS close_and_fail now FINs instead, so
// the server drains what was buffered and sees end-of-stream. Linux and
// Windows deliver the RST in window, and a FIN would put every aborted upload
// into TIME_WAIT (ephemeral-port exhaustion under abort churn), so they keep
// the RST mid-body and this test is macOS-only.
test.skipIf(!isMacOS)("server socket sees 'end' when a fetch upload is aborted mid-body", async () => {
  const events: string[][] = [];
  const sockets: net.Socket[] = [];
  let gotBody = Promise.withResolvers<void>();
  let socketClosed = Promise.withResolvers<void>();

  const server = net.createServer(s => {
    sockets.push(s);
    const ev: string[] = [];
    events.push(ev);
    let received = 0;
    s.on("data", d => {
      received += d.length;
      if (received >= 256 * 1024) gotBody.resolve();
    });
    s.on("end", () => ev.push("end"));
    s.on("error", (e: NodeJS.ErrnoException) => ev.push(`error:${e.code}`));
    s.once("close", () => {
      ev.push("close");
      socketClosed.resolve();
    });
  });
  server.on("error", e => gotBody.reject(e));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const port = (server.address() as net.AddressInfo).port;

  try {
    // An SO_LINGER{1,0} RST surfaces to the server as either ECONNRESET or,
    // when the read loop drains the final data and the error on the same
    // hangup event, as an orderly end-of-stream. Several connections make the
    // former reliably observable on a build that still resets.
    const body = new Uint8Array(16 * 1024 * 1024).fill(83);
    for (let i = 0; i < 8; i++) {
      gotBody = Promise.withResolvers<void>();
      socketClosed = Promise.withResolvers<void>();

      const ac = new AbortController();
      const req = fetch(`http://127.0.0.1:${port}/upload`, {
        method: "POST",
        body,
        signal: ac.signal,
      }).catch(e => e);

      // The server is reading, so the client's write side is making progress
      // and has body bytes in flight when the abort fires.
      await gotBody.promise;
      ac.abort();
      expect((await req).name).toBe("AbortError");

      // The server must observe the connection closing from its read side,
      // without having to write to provoke a fresh RST. With the HTTP client
      // aborting via a graceful FIN, the server drains what the kernel had
      // buffered and then sees end-of-stream.
      await socketClosed.promise;
    }
    expect(events).toEqual(Array(8).fill(["end", "close"]));
  } finally {
    for (const s of sockets) s.destroy();
    server.close();
  }
});

// A proxy that has the whole request may have stopped reading. Envoy then polls for EPOLLRDHUP
// alone: it cancels the upstream request on a FIN, and learns of an RST at its next write.
describe.skipIf(!isLinux && !isAndroid)("how the peer sees an aborted fetch close", () => {
  const body = Buffer.alloc(2 * 1024 * 1024, "x");

  /** `closedWith` is "end" or the error code, as the first connection sees it. */
  async function listen(server: net.Server, event = "connection") {
    const sockets = new Set<net.Socket>();
    const closedWith = Promise.withResolvers<string>();
    server.on("error", closedWith.reject).on(event, (socket: net.Socket) => {
      sockets.add(socket);
      socket.on("end", () => closedWith.resolve("end"));
      socket.on("error", (error: NodeJS.ErrnoException) => closedWith.resolve(error.code!));
      socket.on("close", () => closedWith.resolve("closed from this side"));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    return {
      port: (server.address() as net.AddressInfo).port,
      closedWith: closedWith.promise,
      [Symbol.dispose]() {
        for (const socket of sockets) socket.destroy();
        server.close();
      },
    };
  }

  /** Reads one request and writes `reply` after its last byte. */
  async function origin({ reply = "", secure = false } = {}) {
    const request = Promise.withResolvers<void>();
    const onSocket = (socket: net.Socket) => {
      let head = "";
      let left = NaN;
      let tail = "";
      socket.on("close", () => request.reject(new Error("closed before the request was complete")));
      socket.on("data", (data: Buffer) => {
        if (Number.isNaN(left)) {
          head += data.toString("latin1");
          const end = head.indexOf("\r\n\r\n");
          if (end === -1) return;
          data = Buffer.from(head.slice(end + 4), "latin1");
          head = head.slice(0, end).toLowerCase();
          left = head.includes("transfer-encoding: chunked")
            ? Infinity
            : Number(/content-length: (\d+)/.exec(head)?.[1] ?? 0);
        }
        left -= data.length;
        tail = (tail + data.subarray(-7).toString("latin1")).slice(-7);
        if (left !== 0 && tail !== "\r\n0\r\n\r\n") return;
        if (reply) socket.write(reply);
        request.resolve();
      });
    };
    const server = secure
      ? await listen(tls.createServer(tlsCert, onSocket), "secureConnection")
      : await listen(net.createServer(onSocket));
    return { ...server, request: request.promise, url: `${secure ? "https" : "http"}://127.0.0.1:${server.port}/` };
  }

  /** Shows the close at the TCP level, below TLS. */
  function relay(port: number, { connect = false } = {}) {
    return listen(
      net.createServer(client => {
        const upstream = net.connect(port, "127.0.0.1").on("error", () => client.destroy());
        client.on("close", () => upstream.destroy());
        if (!connect) return void client.pipe(upstream).pipe(client);
        client.once("data", () => {
          client.write("HTTP/1.1 200 Connection established\r\n\r\n");
          client.pipe(upstream).pipe(client);
        });
      }),
    );
  }

  /** Aborts once `ready` has resolved, and returns when the request is over. */
  async function abortAfter(ready: Promise<unknown>, url: string, init: BunFetchRequestInit) {
    const controller = new AbortController();
    const response = fetch(url, { method: "POST", ...init, signal: controller.signal });
    await Promise.race([ready, response]);
    controller.abort();
    await expect(response).rejects.toHaveProperty("name", "AbortError");
  }

  describe("FIN once all of the request has left", () => {
    test.concurrent.each<[string, () => BodyInit]>([
      ["whole", () => body],
      ["one byte", () => "x"],
      [
        "streamed",
        () => {
          let offset = 0;
          return new ReadableStream({
            pull(controller) {
              controller.enqueue(body.subarray(offset, (offset += 256 * 1024)));
              if (offset === body.length) controller.close();
            },
          });
        },
      ],
    ])("%s", async (_, makeBody) => {
      using server = await origin();
      await abortAfter(server.request, server.url, { body: makeBody() });
      expect(await server.closedWith).toBe("end");
    });

    test.concurrent("Bun.file()", async () => {
      using dir = tempDir("fetch-abort-fin", { body });
      using server = await origin();
      await abortAfter(server.request, server.url, { body: Bun.file(join(String(dir), "body")) });
      expect(await server.closedWith).toBe("end");
    });

    test.concurrent("to an http:// proxy", async () => {
      using proxy = await origin();
      await abortAfter(proxy.request, "http://example.invalid/", { body, proxy: proxy.url });
      expect(await proxy.closedWith).toBe("end");
    });

    test.concurrent.each(["abort()", "body.cancel()"])("%s while the response is idle", async how => {
      using server = await origin({ reply: "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n1" });
      const controller = new AbortController();
      const response = await fetch(server.url, { method: "POST", body, signal: controller.signal });
      if (how === "abort()") controller.abort();
      else await response.body!.cancel();
      expect(await server.closedWith).toBe("end");
    });
  });

  describe("RST", () => {
    test.concurrent("no body", async () => {
      using server = await origin();
      await abortAfter(server.request, server.url, { method: "GET" });
      expect(await server.closedWith).toBe("ECONNRESET");
    });

    test.concurrent("a body that has not ended", async () => {
      const chunk = Promise.withResolvers<void>();
      let received = "";
      using server = await listen(
        net.createServer(socket =>
          socket.on("data", data => {
            if ((received += data).endsWith("\r\n1\r\nx\r\n")) chunk.resolve();
          }),
        ),
      );
      await abortAfter(chunk.promise, `http://127.0.0.1:${server.port}/`, {
        body: new ReadableStream({ start: controller => controller.enqueue(Buffer.from("x")) }),
      });
      expect(await server.closedWith).toBe("ECONNRESET");
    });

    test.concurrent("TLS", async () => {
      using server = await origin({ secure: true });
      using tcp = await relay(server.port);
      await abortAfter(server.request, `https://127.0.0.1:${tcp.port}/`, { body, tls: { ca: tlsCert.cert } });
      expect(await tcp.closedWith).toBe("ECONNRESET");
    });

    test.concurrent("a CONNECT tunnel", async () => {
      using server = await origin({ secure: true });
      using proxy = await relay(server.port, { connect: true });
      await abortAfter(server.request, "https://example.invalid/", {
        body,
        tls: { rejectUnauthorized: false },
        proxy: `http://127.0.0.1:${proxy.port}`,
      });
      expect(await proxy.closedWith).toBe("ECONNRESET");
    });

    // There a FIN ends one direction.
    test.concurrent("an upgraded connection", async () => {
      using server = await origin({
        reply: "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n",
      });
      const controller = new AbortController();
      const response = await fetch(server.url, {
        method: "POST",
        body,
        headers: { Connection: "Upgrade", Upgrade: "tcp" },
        signal: controller.signal,
      });
      expect(response.status).toBe(101);
      controller.abort();
      expect(await server.closedWith).toBe("ECONNRESET");
    });

    // The server may have switched already.
    test.concurrent("an upgrade that has no answer yet", async () => {
      using server = await origin();
      await abortAfter(server.request, server.url, { body, headers: { Connection: "Upgrade", Upgrade: "tcp" } });
      expect(await server.closedWith).toBe("ECONNRESET");
    });

    test.concurrent("an error that is not an abort", async () => {
      using server = await origin({ reply: "this is not an HTTP response\r\n\r\n" });
      await expect(fetch(server.url, { method: "POST", body })).rejects.toHaveProperty(
        "code",
        "Malformed_HTTP_Response",
      );
      expect(await server.closedWith).toBe("ECONNRESET");
    });

    // A FIN would wait behind those bytes, and the peer would get the whole request when it reads again.
    // Not concurrent: a subscriber turns tracing on for every fetch() of the process.
    test("a body that the kernel has yet to send", async () => {
      const accepted = Promise.withResolvers<net.Socket>();
      using server = await listen(
        net.createServer({ pauseOnConnect: true }, socket => {
          setSocketOptions(socket, 2, 65536);
          accepted.resolve(socket);
        }),
      );
      const url = `http://127.0.0.1:${server.port}`;
      const written = Promise.withResolvers<void>();
      const onBodySent = ({ request }: any) => request.origin === url && written.resolve();
      subscribe("undici:request:bodySent", onBodySent);
      using _ = { [Symbol.dispose]: () => unsubscribe("undici:request:bodySent", onBodySent) };

      // More than that receive buffer takes, less than the send buffer does.
      const size = 512 * 1024;
      await abortAfter(written.promise, url, {
        body: new ReadableStream({
          async pull(controller) {
            await accepted.promise;
            controller.enqueue(body.subarray(0, size));
            controller.close();
          },
        }),
      });
      const socket = (await accepted.promise).resume();
      expect(await server.closedWith).toBe("ECONNRESET");
      expect(socket.bytesRead).toBeLessThan(size);
    });
  });
});
