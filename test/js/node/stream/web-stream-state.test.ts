import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error isDisturbed is missing
import { compose, Duplex, getDefaultHighWaterMark, isDisturbed, isErrored, isReadable, Readable } from "node:stream";
import { finished } from "node:stream/promises";

test("node:stream observes ReadableStream state", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });

  expect(isReadable(stream)).toBe(true);
  expect(isErrored(stream)).toBe(false);
  expect(isDisturbed(stream)).toBe(false);

  controller.enqueue(new Uint8Array([1]));
  const reader = stream.getReader();
  await reader.read();
  expect(isReadable(stream)).toBe(true);
  expect(isDisturbed(stream)).toBe(true);

  controller.close();
  await reader.closed;
  expect(isReadable(stream)).toBe(false);
  expect(isErrored(stream)).toBe(false);
});

test("node:stream observes errored ReadableStreams", () => {
  let controller!: ReadableStreamDefaultController;
  const stream = new ReadableStream({
    start(value) {
      controller = value;
    },
  });

  controller.error(new Error("fixture stream error"));

  expect(isReadable(stream)).toBe(false);
  expect(isErrored(stream)).toBe(true);
});

// fetch(), Bun.write(), Bun.serve(), Bun.spawn() and HTMLRewriter read a fetch() body or a
// Bun.file() stream in native code, without a reader. The stream stays locked to the consumer.
// It must leave the readable state when the consumer is done with it.
describe.concurrent("a stream that a native consumer takes", () => {
  const state = (stream: ReadableStream) => ({
    readable: isReadable(stream),
    errored: isErrored(stream),
    disturbed: isDisturbed(stream),
    locked: stream.locked,
    inspect: /state: '(\w+)'/.exec(Bun.inspect(stream))?.[1],
  });
  const open = { readable: true, errored: false, disturbed: true, locked: true, inspect: "readable" };
  const closed = { readable: false, errored: false, disturbed: true, locked: true, inspect: "closed" };
  const errored = { readable: false, errored: true, disturbed: true, locked: true, inspect: "errored" };

  // Serves "first last". "last" leaves only after finish(), so the body is still in flight when
  // the client attaches its consumer: the consumer streams it instead of taking a finished buffer.
  function heldUpstream() {
    const { promise: released, resolve: finish } = Promise.withResolvers<void>();
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              controller.enqueue(new TextEncoder().encode("first "));
              await released;
              controller.enqueue(new TextEncoder().encode("last"));
              controller.close();
            },
          }),
        ),
    });
    return { url: server.url, finish, [Symbol.asyncDispose]: () => server.stop(true) };
  }

  // Each consumer attaches to `response`, calls finish() once it is attached, and resolves when
  // it has taken the whole body.
  const consumers: Record<string, (response: Response, finish: () => void) => Promise<void>> = {
    "a fetch() request body": async (response, finish) => {
      await using sink = Bun.serve({
        port: 0,
        async fetch(request) {
          let length = 0;
          // The upload is attached once its first bytes arrive here.
          for await (const chunk of request.body!) {
            length += chunk.length;
            finish();
          }
          return new Response(String(length));
        },
      });
      const upload = await fetch(sink.url, { method: "POST", body: response.body });
      expect(await upload.text()).toBe("10");
    },
    "Bun.write()": async (response, finish) => {
      using dir = tempDir("web-stream-state", {});
      const written = Bun.write(join(dir, "out"), response);
      finish();
      expect(await written).toBe(10);
    },
    "a Bun.serve() response body": async (response, finish) => {
      await using proxy = Bun.serve({ port: 0, fetch: () => new Response(response.body) });
      const proxied = await fetch(proxy.url);
      finish();
      expect(await proxied.text()).toBe("first last");
    },
    "Bun.spawn() stdin": async (response, finish) => {
      await using child = Bun.spawn({
        cmd: [bunExe(), "-e", "process.stdout.write(String((await Bun.stdin.bytes()).length))"],
        env: bunEnv,
        stdin: response,
        stdout: "pipe",
        stderr: "inherit",
      });
      finish();
      const [stdout, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
      expect({ stdout, exitCode }).toEqual({ stdout: "10", exitCode: 0 });
    },
    "HTMLRewriter": async (response, finish) => {
      const rewritten = new HTMLRewriter()
        .on("b", { element() {} })
        .transform(response)
        .text();
      finish();
      expect(await rewritten).toBe("first last");
    },
  };

  test.each(Object.entries(consumers))("closes after %s takes it to the end", async (_name, consume) => {
    await using upstream = heldUpstream();
    const response = await fetch(upstream.url);
    const body = response.body!;
    await consume(response, upstream.finish);
    expect(state(body)).toEqual(closed);
    await finished(body);
  });

  // A stream with no native source to attach to goes through a pump in C++. The pump reads through
  // a reader, or hands the sink to the pull() of a type: "direct" stream. The consumers are the
  // same and take the stream as a body, so the stream must end up the same: closed, and still
  // locked once the pump lets go. Each stream yields "first ", waits for finish(), then yields "last".
  const encode = (text: string) => new TextEncoder().encode(text);
  function held(make: (released: Promise<void>) => ReadableStream) {
    const { promise: released, resolve: finish } = Promise.withResolvers<void>();
    return { stream: make(released), finish, async [Symbol.asyncDispose]() {} };
  }
  const pumped: Record<string, () => { stream: ReadableStream; finish(): void } & AsyncDisposable> = {
    "a JS stream": () =>
      held(
        released =>
          new ReadableStream({
            async pull(controller) {
              controller.enqueue(encode("first "));
              await released;
              controller.enqueue(encode("last"));
              controller.close();
            },
          }),
      ),
    'a type: "direct" stream': () =>
      held(
        released =>
          new ReadableStream({
            type: "direct",
            async pull(controller) {
              controller.write("first ");
              await controller.flush();
              await released;
              controller.write("last");
              controller.close();
            },
          }),
      ),
    // An async iterable body is a type: "direct" stream underneath.
    "the stream of an async generator body": () =>
      held(released => {
        const body = (async function* () {
          yield encode("first ");
          await released;
          yield encode("last");
        })();
        return new Response(body as unknown as Bun.BodyInit).body!;
      }),
    "the stream of a node:stream Readable body": () =>
      held(released => {
        const body = new Readable({ read() {} });
        body.push("first ");
        released.then(() => {
          body.push("last");
          body.push(null);
        });
        return new Response(body as unknown as Bun.BodyInit).body!;
      }),
    // The pump attaches the sink to a native byte transform and lets it write there directly.
    "the readable of a TextEncoderStream": () =>
      held(released => {
        const { readable, writable } = new TextEncoderStream();
        const writer = writable.getWriter();
        writer.write("first ").catch(() => {});
        released.then(() => writer.write("last").then(() => writer.close())).catch(() => {});
        return readable;
      }),
    // The child still runs, so its stdout is a pipe: no consumer can take it as a finished buffer.
    "the stdout of a running child": () => {
      const child = Bun.spawn({
        cmd: [bunExe(), "-e", `process.stdout.write("first "); await Bun.stdin.bytes(); process.stdout.write("last");`],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      return {
        stream: child.stdout,
        finish: () => void child.stdin.end(),
        async [Symbol.asyncDispose]() {
          child.kill();
          await child.exited;
        },
      };
    },
  };

  describe.each(Object.entries(pumped))("%s", (_kind, make) => {
    test.each(Object.entries(consumers))("closes after %s takes it to the end", async (_name, consume) => {
      await using source = make();
      await consume(new Response(source.stream), source.finish);
      expect(state(source.stream)).toEqual(closed);
      await finished(source.stream);
    });
  });

  const failing: Record<string, (failure: Error) => ReadableStream> = {
    "a JS stream": failure =>
      new ReadableStream({
        pull(controller) {
          controller.error(failure);
        },
      }),
    'a type: "direct" stream': failure =>
      new ReadableStream({
        type: "direct",
        async pull(controller) {
          controller.write("first ");
          await controller.flush();
          throw failure;
        },
      }),
  };

  test.each(Object.entries(failing))("%s errors with the failure of its producer", async (_kind, make) => {
    using dir = tempDir("web-stream-state", {});
    const failure = new Error("the producer failed");
    const stream = make(failure);
    expect(await Bun.write(join(dir, "out"), new Response(stream)).catch(error => error)).toBe(failure);
    expect(state(stream)).toEqual(errored);
    expect(await finished(stream).catch(error => error)).toBe(failure);
  });

  // pull() yields "first " and then stays pending until the stream is cancelled.
  const endless: Record<string, (cancelled: Promise<void>, onCancel: () => void) => ReadableStream> = {
    "a JS stream": (cancelled, onCancel) =>
      new ReadableStream({
        async pull(controller) {
          controller.enqueue(encode("first "));
          await cancelled;
        },
        cancel: onCancel,
      }),
    'a type: "direct" stream': (cancelled, onCancel) =>
      new ReadableStream({
        type: "direct",
        async pull(controller) {
          controller.write("first ");
          await controller.flush();
          await cancelled;
        },
        cancel: onCancel,
      }),
  };

  test.each(Object.entries(endless))("%s closes when its consumer stops early", async (_kind, make) => {
    const { promise: cancelled, resolve: onCancel } = Promise.withResolvers<void>();
    const stream = make(cancelled, onCancel);
    const abort = new AbortController();
    await using sink = Bun.serve({
      port: 0,
      async fetch(request) {
        // The upload is attached once its first bytes arrive here.
        await request.body!.getReader().read();
        abort.abort();
        return new Response();
      },
    });
    const upload = fetch(sink.url, { method: "POST", body: stream, signal: abort.signal });
    expect(await upload.catch(error => error.name)).toBe("AbortError");
    await cancelled;
    expect(state(stream)).toEqual(closed);
    await finished(stream);
  });

  test("a JS stream closes when the client of its Bun.serve() response goes away", async () => {
    const { promise: cancelled, resolve: onCancel } = Promise.withResolvers<void>();
    const stream = endless["a JS stream"](cancelled, onCancel);
    await using server = Bun.serve({ port: 0, fetch: () => new Response(stream) });
    const abort = new AbortController();
    const response = await fetch(server.url, { signal: abort.signal });
    expect(new TextDecoder().decode((await response.body!.getReader().read()).value)).toBe("first ");
    abort.abort();
    await cancelled;
    expect(state(stream)).toEqual(closed);
    await finished(stream);
  });

  test("errors with the failure of its producer", async () => {
    // Serves a chunked body and drops the connection in the middle of it.
    const connections: { end(): void }[] = [];
    using upstream = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket) {
          socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n6\r\nfirst \r\n");
          connections.push(socket);
        },
      },
    });
    using dir = tempDir("web-stream-state", {});
    const response = await fetch(`http://127.0.0.1:${upstream.port}/`);
    const body = response.body!;
    const written = Bun.write(join(dir, "out"), response);
    for (const connection of connections) connection.end();
    const error = await written.catch(error => error);
    expect(error.code).toBe("ECONNRESET");
    expect(state(body)).toEqual(errored);
    expect(await finished(body).catch(error => error)).toBe(error);
  });

  test("closes when its consumer stops early", async () => {
    await using upstream = heldUpstream();
    const response = await fetch(upstream.url);
    const body = response.body!;
    const abort = new AbortController();
    await using sink = Bun.serve({
      port: 0,
      async fetch(request) {
        // The upload is attached once its first bytes arrive here.
        await request.body!.getReader().read();
        abort.abort();
        return new Response();
      },
    });
    const upload = fetch(sink.url, { method: "POST", body, signal: abort.signal });
    expect(await upload.catch(error => error.name)).toBe("AbortError");
    expect(state(body)).toEqual(closed);
    await finished(body);
  });

  test("closes a Bun.file() stream after a fetch() request body takes it to the end", async () => {
    using dir = tempDir("web-stream-state", { "in.txt": "first last" });
    const stream = Bun.file(join(dir, "in.txt")).stream();
    await using sink = Bun.serve({ port: 0, fetch: async request => new Response(await request.text()) });
    const upload = await fetch(sink.url, { method: "POST", body: stream });
    expect(await upload.text()).toBe("first last");
    expect(state(stream)).toEqual(closed);
    await finished(stream);
  });

  test("errors a Bun.file() stream whose file does not open", async () => {
    using dir = tempDir("web-stream-state", {});
    const stream = Bun.file(join(dir, "missing")).stream();
    const error = await Bun.write(join(dir, "out"), stream).catch(error => error);
    expect(error.code).toBe("ENOENT");
    expect(state(stream)).toEqual(errored);
    expect(await finished(stream).catch(error => error)).toBe(error);
  });

  // node:stream takes such a stream too: Readable.fromWeb() reads its native source without a reader, and
  // Duplex.from() and compose() go through Readable.fromWeb(). Only the source can end the stream then.
  type Held = { stream: ReadableStream; finish(): void } & AsyncDisposable;
  type Take = (stream: ReadableStream, options?: { signal: AbortSignal }) => Readable;
  const takers: Record<string, Take> = {
    "Readable.fromWeb(stream)": (stream, options) => Readable.fromWeb(stream, options),
    "Duplex.from(stream)": stream => Duplex.from(stream),
    "Duplex.from({ readable: stream })": stream => Duplex.from({ readable: stream } as ReadableWritablePair),
    "compose(stream)": stream => compose(stream),
  };

  // One server for every fetch() body of the rows below. It answers like heldUpstream(), and the "last" of a
  // response leaves after the finish() of its own request.
  const releases = new Map<string, Promise<void>>();
  let shared: Bun.Server<undefined>;
  beforeAll(() => {
    shared = Bun.serve({
      port: 0,
      fetch: request =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              controller.enqueue(encode("first "));
              await releases.get(new URL(request.url).pathname);
              controller.enqueue(encode("last"));
              controller.close();
            },
          }),
        ),
    });
  });
  afterAll(() => shared.stop(true));

  // Each yields "first last" unless it is given a body. A body in flight and a pipe yield "first ", wait for
  // finish(), then yield "last".
  const taken: Record<string, (body?: Uint8Array) => Held | Promise<Held>> = {
    "new Blob().stream()": (body = encode("first last")) => held(() => new Blob([body]).stream()),
    "new Response(bytes).body": (body = encode("first last")) => held(() => new Response(body).body!),
    "Bun.file().stream()": (body = encode("first last")) => {
      const dir = tempDir("web-stream-state", { "in.txt": Buffer.from(body) });
      const stream = Bun.file(join(dir, "in.txt")).stream();
      return { stream, finish() {}, [Symbol.asyncDispose]: () => dir[Symbol.asyncDispose]() };
    },
    "a fetch() body": async () => {
      const { promise: released, resolve: finish } = Promise.withResolvers<void>();
      const path = `/${releases.size}`;
      releases.set(path, released);
      const { body } = await fetch(new URL(path, shared.url));
      return { stream: body!, finish, async [Symbol.asyncDispose]() {} };
    },
    "the stdout of a running child": pumped["the stdout of a running child"],
  };

  // Each returns the state of the stream at the moment from which it has to be closed. One that stops at the first
  // chunk calls atFirstChunk() just before it does.
  const stops: Record<string, (take: Take, source: Held, atFirstChunk?: () => void) => Promise<unknown>> = {
    "by the time 'end' is emitted": async (take, { stream, finish }) => {
      const consumer = take(stream);
      let atEnd: unknown;
      consumer.on("end", () => (atEnd = state(stream)));
      let text = "";
      for await (const chunk of consumer) {
        text += chunk;
        // The rest leaves only now, so the read that waits for it is the one that finds the end.
        finish();
      }
      expect(text).toBe("first last");
      return atEnd;
    },
    "while its last chunk waits in a paused Readable": async (take, { stream, finish }) => {
      const consumer = take(stream);
      // 'readable' is emitted when data arrives, and once more when the end does.
      await new Promise<void>((resolve, reject) =>
        consumer.on("error", reject).on("readable", () => {
          finish();
          if ((consumer as Readable & { _readableState: { ended: boolean } })._readableState.ended) resolve();
        }),
      );
      // Nothing has read it, so it has emitted no 'end'.
      expect({ buffered: consumer.readableLength, ended: consumer.readableEnded }).toEqual({
        buffered: 10,
        ended: false,
      });
      return state(stream);
    },
    "by destroy() before the first read": async (take, { stream }) => {
      const errors: string[] = [];
      const consumer = take(stream).on("error", error => errors.push(error.name));
      const closing = new Promise(resolve => consumer.once("close", resolve));
      consumer.destroy();
      const atReturn = state(stream);
      await closing;
      // Duplex.from() and compose() report their own destroy() as an AbortError.
      expect(errors).toEqual(take === takers["Readable.fromWeb(stream)"] ? [] : ["AbortError"]);
      return atReturn;
    },
    "by destroy(error) at the first chunk": async (take, { stream }, atFirstChunk) => {
      const consumer = take(stream);
      const closing = new Promise(resolve => consumer.once("close", resolve));
      const atReturn = await new Promise((resolve, reject) =>
        consumer.once("error", reject).once("data", () => {
          atFirstChunk?.();
          consumer.destroy(new Error("the consumer failed"));
          resolve(state(stream));
        }),
      );
      await closing;
      return atReturn;
    },
    "by a break out of for await": async (take, { stream }, atFirstChunk) => {
      for await (const _ of take(stream)) {
        atFirstChunk?.();
        break;
      }
      return state(stream);
    },
    "by a signal that is already aborted": async (take, { stream }) => {
      const consumer = take(stream, { signal: AbortSignal.abort() });
      const atReturn = state(stream);
      expect(await finished(consumer).catch(error => error.name)).toBe("AbortError");
      return atReturn;
    },
    "by a signal that is aborted at the first chunk": async (take, { stream }, atFirstChunk) => {
      const abort = new AbortController();
      const consumer = take(stream, { signal: abort.signal });
      const failed = finished(consumer).catch(error => error.name);
      const atReturn = await new Promise((resolve, reject) =>
        consumer.once("error", reject).once("data", () => {
          atFirstChunk?.();
          abort.abort();
          resolve(state(stream));
        }),
      );
      expect(await failed).toBe("AbortError");
      return atReturn;
    },
  };

  describe.each(Object.entries(takers))("%s", (taker, take) => {
    describe.each(Object.entries(taken))("%s", (kind, make) => {
      // Readable.fromWeb() takes every stream through every stop. The others go through it and take no options:
      // they read every stream to the end, and take a fetch() body through the other stops.
      const direct = taker === "Readable.fromWeb(stream)";
      const covered = Object.entries(stops).filter(
        ([stop]) => direct || (!stop.includes("signal") && (stop.includes("'end'") || kind === "a fetch() body")),
      );
      test.each(covered)("is closed %s", async (_stop, run) => {
        await using source = await make();
        // Asked for while the stream is readable, so it is the stream that has to settle it.
        const early = finished(source.stream).catch(error => error);
        expect(await run(take, source)).toEqual(closed);
        expect(await early).toBeUndefined();
        await finished(source.stream);
      });
    });

    test("errors a Bun.file() stream whose file does not open", async () => {
      using dir = tempDir("web-stream-state", {});
      const stream = Bun.file(join(dir, "missing")).stream();
      const early = finished(stream).catch(error => error);
      const error = await finished(take(stream).resume()).catch(error => error);
      expect(error.code).toBe("ENOENT");
      expect(state(stream)).toEqual(errored);
      expect(await early).toBe(error);
      expect(await finished(stream).catch(error => error)).toBe(error);
    });

    // Opened for writing only, so the file opens and its first read fails: the read that the Readable makes reports
    // the failure itself, with no read waiting for it.
    test("errors a Bun.file() stream whose read fails", async () => {
      using dir = tempDir("web-stream-state", { "in.txt": "first last" });
      const fd = openSync(join(dir, "in.txt"), "a");
      try {
        const stream = Bun.file(fd).stream();
        const early = finished(stream).catch(error => error);
        const error = await finished(take(stream).resume()).catch(error => error);
        expect(error.code).toBe("EBADF");
        expect(state(stream)).toEqual(errored);
        expect(await early).toBe(error);
        expect(await finished(stream).catch(error => error)).toBe(error);
      } finally {
        closeSync(fd);
      }
    });

    test("errors a fetch() body whose connection drops", async () => {
      // Serves a chunked body and drops the connection in the middle of it.
      const connections: { end(): void }[] = [];
      using upstream = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket) {
            socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n6\r\nfirst \r\n");
            connections.push(socket);
          },
        },
      });
      const stream = (await fetch(`http://127.0.0.1:${upstream.port}/`)).body!;
      const early = finished(stream).catch(error => error);
      const consumer = take(stream);
      expect(String((await once(consumer, "data"))[0])).toBe("first ");
      for (const connection of connections) connection.end();
      const error = await finished(consumer).catch(error => error);
      expect(error.code).toBe("ECONNRESET");
      expect(state(stream)).toEqual(errored);
      expect(await early).toBe(error);
      expect(await finished(stream).catch(error => error)).toBe(error);
    });
  });

  // Above, the first chunk of these is the whole stream. Here the source still holds most of it: the stream is open
  // at the first chunk, and it is the stop that closes it.
  describe.each(["new Blob().stream()", "new Response(bytes).body", "Bun.file().stream()"])(
    "%s of many chunks",
    kind => {
      test.each([
        "by destroy(error) at the first chunk",
        "by a break out of for await",
        "by a signal that is aborted at the first chunk",
      ])("is closed %s", async stop => {
        await using source = await taken[kind](new Uint8Array(8 * getDefaultHighWaterMark(false)));
        const take = takers["Readable.fromWeb(stream)"];
        let atFirstChunk: unknown;
        const atReturn = await stops[stop](take, source, () => (atFirstChunk = state(source.stream)));
        expect({ atFirstChunk, atReturn }).toEqual({ atFirstChunk: open, atReturn: closed });
        await finished(source.stream);
      });
    },
  );

  // Exactly the highWaterMark: the Readable holds all of it after one read and does not read again, so the read that
  // took the last chunk is the one that has to end the stream. Node's Blob stream is still readable here: it learns
  // of its end with the next pull.
  test.each(["new Blob().stream()", "new Response(bytes).body"])(
    "%s is closed while a paused Readable holds all of it at its highWaterMark",
    async kind => {
      const body = new Uint8Array(getDefaultHighWaterMark(false));
      await using source = await taken[kind](body);
      const consumer = Readable.fromWeb(source.stream);
      await once(consumer, "readable");
      expect({ buffered: consumer.readableLength, ...state(source.stream) }).toEqual({
        buffered: body.length,
        ...closed,
      });
      await finished(source.stream);
    },
  );

  // The body and its end reach the source in one piece while a read waits with a buffer for half of it. The rest
  // stays in the source, and the stream is open as long as it does.
  test("a fetch() body closes with the read that takes the rest of its last chunk", async () => {
    const highWaterMark = 1024;
    const { promise: accepted, resolve: accept } = Promise.withResolvers<{ write(data: Uint8Array): number }>();
    using upstream = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket) {
          socket.write(`HTTP/1.1 200 OK\r\nContent-Length: ${2 * highWaterMark}\r\n\r\n`);
          accept(socket);
        },
      },
    });
    const stream = (await fetch(`http://127.0.0.1:${upstream.port}/`)).body!;
    const consumer = Readable.fromWeb(stream, { highWaterMark });
    // Starts the read that waits.
    consumer.read(0);
    (await accepted).write(new Uint8Array(2 * highWaterMark));
    await once(consumer, "readable");
    expect({ buffered: consumer.readableLength, ...state(stream) }).toEqual({ buffered: highWaterMark, ...open });
    // Hands out the first half and takes the second. The Readable is at its highWaterMark again and reads no more.
    expect(consumer.read()).toHaveLength(highWaterMark);
    expect({ buffered: consumer.readableLength, ...state(stream) }).toEqual({ buffered: highWaterMark, ...closed });
    await finished(stream);
  });

  // The stream stays locked, and no Readable is left to end it. Node leaves such a stream readable for good.
  test("is closed when Readable.fromWeb() throws after it took the stream", () => {
    const stream = new Blob(["first last"]).stream();
    // Passes for a signal until the Readable listens to it.
    const signal = { aborted: false } as AbortSignal;
    expect(() => Readable.fromWeb(stream, { signal })).toThrow(TypeError);
    expect(state(stream)).toEqual(closed);
  });
});
