import { dlopen, read } from "bun:ffi";
import { socketFaultInjection } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isASAN,
  isLinux,
  isMacOS,
  isMacOSVersionAtLeast,
  libcPathForDlopen,
  tempDir,
  tls as tlsCert,
} from "harness";
import { once } from "node:events";
import { readFileSync, readSync, truncateSync } from "node:fs";
import { readFile } from "node:fs/promises";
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

test.concurrent.each([
  ["a string", () => "x"],
  ["a stream", () => new ReadableStream({ start: controller => controller.enqueue(new Uint8Array(1)) })],
])("a response and its clone reject with separate errors after a reset (request body: %s)", async (_, body) => {
  let peer!: net.Socket;
  await using server = net.createServer(socket =>
    socket
      .on("error", () => {})
      .once("data", data => {
        if (data.includes("GET")) return socket.end("HTTP/1.1 204 No Content\r\n\r\n");
        (peer = socket).write("HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\n");
      }),
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  const res = await fetch(url, { method: "POST", body: body() });
  await once(peer.destroy(), "close");
  // This response arrives after the first request's failure is reported.
  await fetch(url);
  const errors = await Promise.all([res.clone(), res].map(response => response.text().catch(e => e)));
  expect(errors).toMatchObject([{ code: "ECONNRESET" }, { code: "ECONNRESET" }]);
  expect(errors[0]).not.toBe(errors[1]);
});

// It relies on Linux's limits for loopback socket buffers, which are below the size of the file.
test.skipIf(!isLinux)("a response and its clone reject with separate errors if the uploaded file shrinks", async () => {
  using dir = tempDir("fetch-shrinking-upload", { body: Buffer.alloc(32 * 1024 * 1024, "a") });
  let peer!: net.Socket;
  await using server = net.createServer(socket =>
    socket
      .on("error", () => {})
      .once("data", data => {
        if (data.includes("GET")) return socket.end("HTTP/1.1 204 No Content\r\n\r\n");
        (peer = socket.pause()).write("HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\n");
      }),
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  const res = await fetch(url, { method: "POST", body: Bun.file(join(String(dir), "body")) });
  truncateSync(join(String(dir), "body"), 1);
  await new Promise(resolve => peer.once("close", resolve).resume());
  // This response arrives after the first request's failure is reported.
  await fetch(url);
  const errors = await Promise.all([res.clone(), res].map(response => response.text().catch(e => e)));
  const code = "ERR_HTTP_CONTENT_LENGTH_MISMATCH";
  expect(errors).toMatchObject([{ code }, { code }]);
  expect(errors[0]).not.toBe(errors[1]);
});

// The peer answers at once and reads nothing until `resume()`, so this request's head is still being written.
function peerThatAnswersFirst() {
  const received = Promise.withResolvers<string>();
  let accepted!: Bun.Socket;
  let tail = "";
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        accepted = socket;
        socket.pause();
        socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n");
      },
      data(socket, data) {
        tail = (tail + data.subarray(-16).toString("latin1")).slice(-16);
        if (tail.endsWith("\r\n0\r\n\r\n")) received.resolve(tail);
      },
      close: () => received.resolve(tail),
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    headers: { "x-large": Buffer.alloc(32 * 1024 * 1024, "a").toString() },
    received: received.promise,
    resume: () => accepted.resume(),
    end: () => accepted.end("0\r\n\r\n"),
    [Symbol.dispose]: () => server.stop(true),
  };
}

// It relies on Linux's limits for loopback socket buffers, which are below the size of `headers`.
test.skipIf(!isLinux)(
  "a request body is still sent when the response head arrives before the request head is written",
  async () => {
    using peer = peerThatAnswersFirst();
    const events: string[] = [];
    const body = new ReadableStream(
      {
        pull(controller) {
          events.push("pull");
          controller.enqueue(Buffer.from("body"));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const res = await fetch(peer.url, { method: "POST", body, headers: peer.headers });
    events.push("head");
    peer.resume();
    expect(await peer.received).toEndWith("4\r\nbody\r\n0\r\n\r\n");
    expect(events).toEqual(["head", "pull"]);
    peer.end();
    expect(await res.text()).toBe("");
  },
);

describe("a file or incoming request used as a fetch request body fails", () => {
  const readers = {
    "res.text()": (res: Response) => res.text(),
    "res.body": (res: Response) => res.body!.getReader().read(),
  };

  // `/proc/self/mem` opens, and reading offset 0 fails with EIO.
  const unreadableFile = () => Bun.file("/proc/self/mem").stream();

  test.skipIf(!isLinux)("a file read error before the response head rejects fetch()", async () => {
    await using server = net.createServer(socket => socket.on("error", () => {}).resume());
    await once(server.listen(0, "127.0.0.1"), "listening");
    const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    const error = await fetch(url, { method: "POST", body: unreadableFile() }).catch(e => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ code: "EIO" });
  });

  test.skipIf(!isLinux).each(Object.entries(readers))(
    "a file read error after the response head rejects %s",
    async (_, read) => {
      using peer = peerThatAnswersFirst();
      const body = unreadableFile();
      const res = await fetch(peer.url, { method: "POST", body, headers: peer.headers });
      const result = read(res).catch(e => e);
      peer.resume();
      expect(await result).toBeInstanceOf(Error);
      expect(await result).toMatchObject({ code: "EIO" });
    },
  );

  // A server passes on the body of a request whose client goes away.
  async function proxyUntilClientCloses(
    read: ((res: Response) => Promise<unknown>) | undefined,
    onClientClosed: (abort: () => void) => void,
  ) {
    const uploading = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<string[]>();
    await using upstream = net.createServer(socket => {
      socket.on("error", () => {}).on("data", data => data.includes("part") && uploading.resolve());
      if (read) socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n");
    });
    await once(upstream.listen(0, "127.0.0.1"), "listening");
    await using proxy = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const events: string[] = [];
        const controller = new AbortController();
        req.signal.addEventListener("abort", () => {
          events.push("client closed");
          onClientClosed(() => controller.abort(new RangeError("aborted by the handler")));
        });
        try {
          const url = `http://127.0.0.1:${(upstream.address() as net.AddressInfo).port}`;
          const pending = fetch(url, { method: "POST", body: req.body, signal: controller.signal });
          if (!read) reading.resolve();
          const res = await pending;
          events.push("head");
          const result = read!(res);
          reading.resolve();
          await result;
          events.push("read");
        } catch (e: any) {
          events.push(`${e.name} ${e.code} ${e.message}`);
        }
        finished.resolve(events);
        return new Response();
      },
    });
    const client = net.connect(proxy.port!, "127.0.0.1").on("error", () => {});
    client.write("POST / HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n4\r\npart\r\n");
    await Promise.all([uploading.promise, reading.promise]);
    client.destroy();
    return await finished.promise;
  }

  describe.each([
    ["the AbortError of a client that disconnects", () => {}, "AbortError 20 The connection was closed."],
    [
      "the reason of an abort() just before the request body fails",
      abort => abort(),
      "RangeError undefined aborted by the handler",
    ],
    [
      "the reason of an abort() just after the request body fails",
      queueMicrotask,
      "RangeError undefined aborted by the handler",
    ],
  ] as [string, (abort: () => void) => void, string][])("%s", (_, onClientClosed, error) => {
    test.concurrent("rejects fetch() before the response head", async () => {
      expect(await proxyUntilClientCloses(undefined, onClientClosed)).toEqual(["client closed", error]);
    });

    test.concurrent.each(Object.entries(readers))("rejects %s after the response head", async (_, read) => {
      expect(await proxyUntilClientCloses(read, onClientClosed)).toEqual(["head", "client closed", error]);
    });
  });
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

  test("Readable.fromWeb(res.body) does not end short if aborted with the tail of the last chunk buffered", async () => {
    const { promise: release, resolve } = Promise.withResolvers<void>();
    const wire = Bun.gzipSync(Buffer.alloc(200_000, "a"));
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        async data(socket) {
          socket.write(`HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: ${wire.length}\r\n\r\n`);
          await release;
          socket.write(wire);
        },
      },
    });
    const controller = new AbortController();
    const res = await fetch(`http://127.0.0.1:${server.port}/`, { signal: controller.signal });
    const readable = Readable.fromWeb(res.body as any);
    const settled = new Promise<any>(resolve => readable.on("error", resolve).on("end", () => resolve("ended")));
    readable.read();
    resolve();
    await once(readable, "readable");
    controller.abort();
    let bytes = 0;
    readable.on("data", chunk => (bytes += chunk.length)).resume();
    // One read may have taken the whole body already. A part of it never ends cleanly.
    const result = await settled;
    expect(result === "ended" ? bytes : result.name).toBeOneOf([200_000, "AbortError"]);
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
// the RST and this test is macOS-only.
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

// A load balancer that allows half-closed clients notices only an RST.
describe.skipIf(!isMacOS).each(["http", "https"])("aborting a fully sent %s request on macOS", protocol => {
  async function sendRequest(keepalive: boolean) {
    const received = Promise.withResolvers<Bun.Socket>();
    let request = "";
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: protocol === "https" ? tlsCert : undefined,
      socket: {
        data(socket, chunk) {
          if ((request += chunk).endsWith("END")) received.resolve(socket);
        },
      },
    });
    const controller = new AbortController();
    fetch(`${protocol}://127.0.0.1:${server.port}/`, {
      method: "POST",
      body: "END",
      keepalive,
      signal: controller.signal,
      tls: { ca: tlsCert.cert },
    }).catch(received.reject);
    return { controller, received: received.promise, [Symbol.dispose]: () => server.stop(true) };
  }

  // Blocks, because the event loop would close the socket at the FIN.
  function readUntilReset(fd: number) {
    const events = new Set<string>();
    const buffer = Buffer.alloc(1024);
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline) {
      try {
        if (readSync(fd, buffer) === 0) events.add("FIN");
      } catch (error: any) {
        if (error.code !== "EAGAIN") return [...events, error.code];
      }
      Bun.sleepSync(1);
    }
    return [...events];
  }

  test.each([true, false])("sends a FIN, then an RST (keepalive: %p)", async keepalive => {
    let events: string[];
    let attempts = 0;
    // The RST hides the FIN from a reader that was not scheduled between the two.
    do {
      using request = await sendRequest(keepalive);
      const { fd } = (await request.received) as Bun.Socket & { fd: number };
      request.controller.abort();
      events = readUntilReset(fd);
    } while (events[0] === "ECONNRESET" && ++attempts < 5);
    expect(events).toEqual(["FIN", "ECONNRESET"]);
  });

  // Since macOS 27, netstat lists no sockets unless it runs as root.
  test.skipIf(isMacOSVersionAtLeast(27))("leaves no TIME_WAIT when the server closes too", async () => {
    using request = await sendRequest(true);
    const { remotePort, localPort } = await request.received;
    const clientRow = new RegExp(`127.0.0.1.${remotePort} +127.0.0.1.${localPort} +(\\S+)`);
    const clientState = async () => clientRow.exec(await Bun.$`/usr/sbin/netstat -anp tcp`.text())?.[1];
    expect(await clientState()).toBe("ESTABLISHED");
    request.controller.abort();
    const deadline = performance.now() + 3000;
    while ((await clientState()) && performance.now() < deadline) await Bun.sleep(5);
    expect(await clientState()).toBeUndefined();
  });
});

// A proxy that has paused reading notices a FIN at once, but an RST only at its next write.
describe.skipIf(!isLinux)("how a fetch that gives up closes its connection", () => {
  const body = Buffer.concat([Buffer.alloc(2 * 1024 * 1024, "x"), Buffer.from("END")]);
  const post = { method: "POST", body, tls: { ca: tlsCert.cert } };
  const TIME_WAIT = "06";
  const ZERO_WINDOW_PROBE = "04";

  // Takes one connection and never answers.
  async function silentServer(protocol = "http") {
    const accepted = Promise.withResolvers<net.Socket>();
    const closedBy = Promise.withResolvers<string | undefined>();
    let socket: net.Socket | undefined;
    let clientRow: RegExp;
    const onConnection = (s: net.Socket) => {
      const address = (port?: number) => "0100007F:" + port!.toString(16).padStart(4, "0");
      clientRow = new RegExp(`${address(s.remotePort)} ${address(s.localPort)} (?<state>..) \\S+ (?<timer>..):`, "i");
      s.on("end", () => closedBy.resolve("end"));
      s.on("error", (error: NodeJS.ErrnoException) => closedBy.resolve(error.code));
      s.on("close", () => closedBy.resolve("close"));
      accepted.resolve((socket = s));
    };
    // allowHalfOpen: a close_notify in answer to the FIN would free the client's port without TCP_LINGER2.
    const server =
      protocol === "https"
        ? tls.createServer({ ...tlsCert, allowHalfOpen: true }, onConnection).on("tlsClientError", accepted.reject)
        : net.createServer({ pauseOnConnect: true }, onConnection);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as net.AddressInfo;
    const url = `${protocol}://127.0.0.1:${port}/`;
    return {
      port,
      url,
      accepted: accepted.promise,
      closedBy: closedBy.promise,
      request(init: BunFetchRequestInit) {
        const controller = new AbortController();
        const result = fetch(url, { ...init, signal: controller.signal }).catch(error => error);
        result.then(accepted.reject);
        return {
          result,
          controller,
          async abort() {
            controller.abort();
            expect(await result).toBe(controller.signal.reason);
          },
        };
      },
      spawnClient(script: string) {
        const proc = Bun.spawn({ cmd: [bunExe(), "-e", script, url], env: bunEnv, stdin: "pipe", stderr: "pipe" });
        const result = Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]).then(
          ([stdout, stderr, exitCode]) => ({ stdout, stderr, exitCode }),
        );
        result.then(({ stderr }) => accepted.reject(new Error(`the client never connected: ${stderr}`)));
        return { result, stdin: proc.stdin, [Symbol.asyncDispose]: () => proc[Symbol.asyncDispose]() };
      },
      async readUntil(suffix: string) {
        const socket = await accepted.promise;
        const { promise, resolve, reject } = Promise.withResolvers<net.Socket>();
        let tail = "";
        const onData = (chunk: Buffer) => {
          tail = (tail + chunk.subarray(-suffix.length).toString("latin1")).slice(-suffix.length);
          if (tail === suffix) resolve(socket.off("data", onData));
        };
        socket.on("data", onData).resume();
        closedBy.promise.then(event => reject(new Error(`${event} before ${JSON.stringify(suffix)}`)));
        return promise;
      },
      // Polls the kernel's entry for the client's end of the connection, which is undefined once its port is free.
      async waitForClient(condition: (entry?: Record<string, string>) => boolean) {
        await accepted.promise;
        const deadline = performance.now() + 4000;
        while (true) {
          const expired = performance.now() > deadline;
          const entry = clientRow.exec(await readFile("/proc/net/tcp", "latin1"))?.groups;
          if (condition(entry)) return;
          if (expired) throw new Error(`the client's socket is still ${JSON.stringify(entry)}`);
          await Bun.sleep(5);
        }
      },
      [Symbol.dispose]() {
        socket?.destroy();
        server.close();
      },
    };
  }

  describe.each(["http", "https"])("%s", protocol => {
    test.concurrent.each(["whole", "streamed", "file"])("FIN and no TIME_WAIT after a %s body was sent", async kind => {
      using server = await silentServer(protocol);
      using dir = tempDir("fetch-abort-fin", { body });
      const stream = new ReadableStream({
        pull(controller) {
          controller.enqueue(body);
          controller.close();
        },
      });
      const bodies = { whole: body, streamed: stream, file: Bun.file(join(String(dir), "body")) };
      const { abort } = server.request({ ...post, body: bodies[kind] });
      await server.readUntil(kind === "streamed" ? "END\r\n0\r\n\r\n" : "END");
      await server.waitForClient(entry => entry !== undefined);
      await abort();
      expect(await server.closedBy).toBe("end");
      await server.waitForClient(entry => entry === undefined);
    });

    test("FIN while the ACK of the body is delayed", async () => {
      using server = await silentServer(protocol);
      // Linux delays its ACKs once a connection has answered a request promptly.
      const first = server.request({ ...post, body: "first" });
      const socket = await server.readUntil("first");
      socket.write("HTTP/1.1 204 No Content\r\n\r\n");
      expect((await first.result).status).toBe(204);
      const { abort } = server.request({ ...post, body: "second" });
      await server.readUntil("second");
      await abort();
      expect(await server.closedBy).toBe("end");
    });

    test("FIN after the response has started", async () => {
      using server = await silentServer(protocol);
      const { result, controller } = server.request(post);
      const socket = await server.readUntil("END");
      socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nx");
      const reader = (await result).body.getReader();
      expect((await reader.read()).value).toEqual(new TextEncoder().encode("x"));
      controller.abort();
      expect(await server.closedBy).toBe("end");
    });

    test("RST while a streamed body is still open", async () => {
      using server = await silentServer(protocol);
      const stream = new ReadableStream({ start: controller => controller.enqueue(body) });
      const { abort } = server.request({ ...post, body: stream });
      await server.readUntil("END\r\n");
      await abort();
      expect(await server.closedBy).toBe("ECONNRESET");
    });

    test("RST without a body", async () => {
      using server = await silentServer(protocol);
      const { abort } = server.request({ tls: post.tls });
      await server.readUntil("\r\n\r\n");
      await abort();
      expect(await server.closedBy).toBe("ECONNRESET");
    });

    test("RST for a malformed response", async () => {
      using server = await silentServer(protocol);
      const { result } = server.request(post);
      const socket = await server.readUntil("END");
      socket.write("this is not an HTTP response\r\n\r\n");
      expect((await result).code).toBe("Malformed_HTTP_Response");
      expect(await server.closedBy).toBe("ECONNRESET");
    });
  });

  // By default more than the receive buffer of a loopback socket takes, and less than its send buffer.
  const stalledBody = body.subarray(0, 1024 * 1024);
  const receiveBufferTakesIt =
    isLinux && Number(readFileSync("/proc/sys/net/ipv4/tcp_rmem", "latin1").split(/\s+/)[1]) >= stalledBody.length;

  test.skipIf(receiveBufferTakesIt)("RST while the kernel holds unsent bytes of the body", async () => {
    using server = await silentServer();
    const { abort } = server.request({ ...post, body: stalledBody });
    await server.waitForClient(entry => entry?.timer === ZERO_WINDOW_PROBE);
    await abort();
    await server.waitForClient(entry => entry === undefined);
    (await server.accepted).resume();
    expect(await server.closedBy).toBe("ECONNRESET");
  });

  test("RST for a CONNECT tunnel", async () => {
    using origin = await silentServer("https");
    using proxy = await silentServer();
    const { abort } = origin.request({ ...post, proxy: { url: proxy.url, respectNoProxy: false } });
    // `origin.accepted` rejects if the request fails first.
    await Promise.race([proxy.accepted, origin.accepted]);
    const socket = await proxy.readUntil("\r\n\r\n");
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    const upstream = net.connect(origin.port, "127.0.0.1").on("error", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
    socket.pipe(upstream).pipe(socket);
    await origin.readUntil("END");
    await abort();
    expect(await proxy.closedBy).toBe("ECONNRESET");
  });

  const noFaultInjection = !socketFaultInjection.available();

  test.concurrent.skipIf(noFaultInjection)("RST while the kernel refuses the last TLS record", async () => {
    using server = await silentServer("https");
    await using client = server.spawnClient(`
      import { socketFaultInjection } from "bun:internal-for-testing";
      const controller = new AbortController();
      let upload;
      const body = new ReadableStream({ start: c => (upload = c).enqueue(Buffer.from("END")) });
      const init = { method: "POST", body, signal: controller.signal, tls: { rejectUnauthorized: false } };
      const result = fetch(process.argv[1], init).catch(error => error.name);
      await Bun.stdin.text();
      socketFaultInjection.set({ syscall: "send", action: "errno", errno: "EAGAIN", repeat: -1 });
      upload.close();
      // A round trip to the HTTP thread, which takes the end of the body first.
      await new Promise(setImmediate);
      await fetch("http://localhost/", { unix: "/dev/null" }).catch(() => {});
      controller.abort();
      console.log(await result);
    `);
    await server.readUntil("END\r\n");
    client.stdin.end();
    expect(await client.result).toEqual({ stdout: "AbortError\n", stderr: "", exitCode: 0 });
    expect(await server.closedBy).toBe("ECONNRESET");
  });

  // Only a host that allows seccomp filters gets as far as reading the null one.
  function hasSeccomp() {
    if (!isLinux) return false;
    const [PR_SET_SECCOMP, SECCOMP_MODE_FILTER, EFAULT] = [22, 2, 14];
    const libc = dlopen(libcPathForDlopen(), {
      prctl: { args: ["i32", "u64", "ptr"], returns: "i32" },
      __errno_location: { returns: "ptr" },
    });
    const errno = libc.symbols.__errno_location()!;
    const allowed = libc.symbols.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, null) === -1 && read.i32(errno) === EFAULT;
    libc.close();
    return allowed;
  }

  test.concurrent.skipIf(!hasSeccomp())("FIN when a sandbox refuses SIOCOUTQNSD and TCP_LINGER2", async () => {
    using server = await silentServer();
    await using client = server.spawnClient(`
      import { cc } from "bun:ffi";
      const source = ${JSON.stringify(join(import.meta.dir, "fetch-abort-sandboxed-fixture.c"))};
      const library = cc({ source, symbols: { enter_sandbox: { returns: "i32" } } });
      if (library.symbols.enter_sandbox() !== 0) throw new Error("the seccomp filter was refused");
      library.close();
      const controller = new AbortController();
      const init = { method: "POST", body: "END", signal: controller.signal };
      const result = fetch(process.argv[1], init).catch(error => error.name);
      // Exiting sends a FIN too, so stay until the end of stdin.
      for await (const _ of Bun.stdin.stream()) controller.abort();
      console.log(await result);
    `);
    await server.readUntil("END");
    client.stdin.write("abort");
    await client.stdin.flush();
    expect(await server.closedBy).toBe("end");
    // Shows that the filter reached the HTTP thread.
    await server.waitForClient(entry => entry?.state === TIME_WAIT);
    client.stdin.end();
    expect(await client.result).toEqual({ stdout: "AbortError\n", stderr: "", exitCode: 0 });
  });
});
