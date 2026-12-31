import {
  ArrayBufferSink,
  file,
  readableStreamToArray,
  readableStreamToArrayBuffer,
  readableStreamToBytes,
  readableStreamToText,
} from "bun";
import { heapStats } from "bun:jsc";
import { describe, expect, it, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isWindows,
  libcPathForDlopen,
  tempDir,
  tmpdirSync,
} from "harness";
import { mkfifo } from "mkfifo";
import { once } from "node:events";
import {
  closeSync,
  createReadStream,
  write as fsWrite,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import net from "node:net";
import { join } from "node:path";
import { Duplex, PassThrough, Readable, Writable, addAbortSignal, finished, isErrored, pipeline } from "node:stream";
import {
  consumers as directConsumers,
  expected as directExpected,
  observe as directObserve,
  readerConsumers as directReaderConsumers,
  shapes as directShapes,
} from "./direct-stream-contract";

it("TransformStream", async () => {
  // https://developer.mozilla.org/en-US/docs/Web/API/TransformStream
  const TextEncoderStreamInterface = {
    start() {
      this.encoder = new TextEncoder();
    },
    transform(chunk, controller) {
      controller.enqueue(this.encoder.encode(chunk));
    },
  };

  let instances = new WeakMap();
  class JSTextEncoderStream extends TransformStream {
    constructor() {
      super(TextEncoderStreamInterface);
      instances.set(this, TextEncoderStreamInterface);
    }
    get encoding() {
      return instances.get(this).encoder.encoding;
    }
  }

  const stream = new JSTextEncoderStream();
  const { writable, readable } = stream;

  const writer = writable.getWriter();
  writer.write("hello");
  writer.write("world");
  writer.close();

  const reader = readable.getReader();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  reader.cancel();

  expect(Buffer.concat(chunks).toString()).toEqual("helloworld");
});

describe("readableStreamToFormData", () => {
  const fixtures = {
    withTextFile: [
      [
        "--WebKitFormBoundary7MA4YWxkTrZu0gW\r\n",
        'Content-Disposition: form-data; name="file"; filename="test.txt"\r\n',
        "Content-Type: text/plain\r\n",
        "\r\n",
        "hello world",
        "\r\n",
        "--WebKitFormBoundary7MA4YWxkTrZu0gW--\r\n",
        "\r\n",
      ],
      (() => {
        const fd = new FormData();
        fd.append("file", new Blob(["hello world"]), "test.txt");
        return fd;
      })(),
    ],
    withTextFileAndField: [
      [
        "--WebKitFormBoundary7MA4YWxkTrZu0gW\r\n",
        'Content-Disposition: form-data; name="field"\r\n',
        "\r\n",
        "value",
        "\r\n",
        "--WebKitFormBoundary7MA4YWxkTrZu0gW\r\n",
        'Content-Disposition: form-data; name="file"; filename="test.txt"\r\n',
        "Content-Type: text/plain\r\n",
        "\r\n",
        "hello world",
        "\r\n",
        "--WebKitFormBoundary7MA4YWxkTrZu0gW--\r\n",
        "\r\n",
      ],
      (() => {
        const fd = new FormData();
        fd.append("file", new Blob(["hello world"]), "test.txt");
        fd.append("field", "value");
        return fd;
      })(),
    ],

    with1Field: [
      [
        "--WebKitFormBoundary7MA4YWxkTrZu0gW\r\n",
        'Content-Disposition: form-data; name="field"\r\n',
        "\r\n",
        "value",
        "\r\n",
        "--WebKitFormBoundary7MA4YWxkTrZu0gW--\r\n",
        "\r\n",
      ],
      (() => {
        const fd = new FormData();
        fd.append("field", "value");
        return fd;
      })(),
    ],

    empty: [["--WebKitFormBoundary7MA4YWxkTrZu0gW--\r\n", "\r\n"], new FormData()],
  };
  for (let name in fixtures) {
    const [chunks, expected] = fixtures[name];
    function responseWithStart(start) {
      return new Response(
        new ReadableStream({
          start(controller) {
            for (let chunk of chunks) {
              controller.enqueue(chunk);
            }
            controller.close();
          },
        }),
        {
          headers: {
            "content-type": "multipart/form-data; boundary=WebKitFormBoundary7MA4YWxkTrZu0gW",
          },
        },
      );
    }

    function responseWithPull(start) {
      return new Response(
        new ReadableStream({
          pull(controller) {
            for (let chunk of chunks) {
              controller.enqueue(chunk);
            }
            controller.close();
          },
        }),
        {
          headers: {
            "content-type": "multipart/form-data; boundary=WebKitFormBoundary7MA4YWxkTrZu0gW",
          },
        },
      );
    }

    function responseWithPullAsync(start) {
      return new Response(
        new ReadableStream({
          async pull(controller) {
            for (let chunk of chunks) {
              await Bun.sleep(0);
              controller.enqueue(chunk);
            }
            controller.close();
          },
        }),
        {
          headers: {
            "content-type": "multipart/form-data; boundary=WebKitFormBoundary7MA4YWxkTrZu0gW",
          },
        },
      );
    }

    test("response.formData()", async () => {
      expect((await responseWithPull().formData()).toJSON()).toEqual(expected.toJSON());
      expect((await responseWithStart().formData()).toJSON()).toEqual(expected.toJSON());
      expect((await responseWithPullAsync().formData()).toJSON()).toEqual(expected.toJSON());
    });

    test("Bun.readableStreamToFormData", async () => {
      expect(
        (
          await Bun.readableStreamToFormData(await responseWithPull().body, "WebKitFormBoundary7MA4YWxkTrZu0gW")
        ).toJSON(),
      ).toEqual(expected.toJSON());
    });

    test("FormData.from", async () => {
      expect(FormData.from(await responseWithPull().text(), "WebKitFormBoundary7MA4YWxkTrZu0gW").toJSON()).toEqual(
        expected.toJSON(),
      );

      expect(FormData.from(await responseWithPull().blob(), "WebKitFormBoundary7MA4YWxkTrZu0gW").toJSON()).toEqual(
        expected.toJSON(),
      );

      expect(
        FormData.from(
          await (await responseWithPull().blob()).arrayBuffer(),
          "WebKitFormBoundary7MA4YWxkTrZu0gW",
        ).toJSON(),
      ).toEqual(expected.toJSON());
    });
  }

  test("URL-encoded example", async () => {
    const stream = new Response("hello=123").body;
    const formData = await Bun.readableStreamToFormData(stream);
    expect(formData.get("hello")).toBe("123");
  });
});

describe("WritableStream", () => {
  it("works", async () => {
    try {
      var chunks = [];
      var writable = new WritableStream({
        write(chunk, controller) {
          chunks.push(chunk);
        },
        close(er) {},
        abort(reason) {
          console.log("aborted!");
          console.log(reason);
        },
      });

      var writer = writable.getWriter();

      writer.write(new Uint8Array([1, 2, 3]));

      writer.write(new Uint8Array([4, 5, 6]));

      await writer.close();

      expect(JSON.stringify(Array.from(Buffer.concat(chunks)))).toBe(JSON.stringify([1, 2, 3, 4, 5, 6]));
    } catch (e) {
      console.log(e);
      console.log(e.stack);
      throw e;
    }
  });

  it("pipeTo", async () => {
    const rs = new ReadableStream({
      start(controller) {
        controller.enqueue("hello world");
        controller.close();
      },
    });

    let received;
    const ws = new WritableStream({
      write(chunk, controller) {
        received = chunk;
      },
    });
    await rs.pipeTo(ws);
    expect(received).toBe("hello world");
  });
});

describe("ReadableStream.prototype.tee", () => {
  it("class", () => {
    const [a, b] = new ReadableStream().tee();
    expect(a instanceof ReadableStream).toBe(true);
    expect(b instanceof ReadableStream).toBe(true);
  });

  describe("default stream", () => {
    it("works", async () => {
      var [a, b] = new ReadableStream({
        start(controller) {
          controller.enqueue("a");
          controller.enqueue("b");
          controller.enqueue("c");
          controller.close();
        },
      }).tee();

      expect(await readableStreamToText(a)).toBe("abc");
      expect(await readableStreamToText(b)).toBe("abc");
    });
  });

  describe("direct stream", () => {
    it("works", async () => {
      try {
        var [a, b] = new ReadableStream({
          pull(controller) {
            controller.write("a");
            controller.write("b");
            controller.write("c");
            controller.close();
          },
          type: "direct",
        }).tee();

        expect(await readableStreamToText(a)).toBe("abc");
        expect(await readableStreamToText(b)).toBe("abc");
      } catch (e) {
        console.log(e.message);
        console.log(e.stack);
        throw e;
      }
    });
  });
});

// Repeating tee() on a branch or textStream() on a text stream builds a chain of streams that call each other natively.
describe("addAbortSignal() on a ReadableStream that Bun drives", () => {
  it.skipIf(isWindows)("closes the file of a native source", async () => {
    using dir = tempDir("abort-native-source", {});
    const path = join(String(dir), "fifo");
    mkfifo(path, 0o666);
    // Keeps the FIFO open for writing, so that no read of it ends.
    const writer = openSync(path, "r+");
    try {
      const reads = [];
      const sources = () => heapStats().objectTypeCounts.FileInternalReadableStreamSource ?? 0;
      Bun.gc(true);
      const before = sources();
      for (let i = 0; i < 30; i++) {
        const controller = new AbortController();
        const stream = file(path).stream();
        addAbortSignal(controller.signal, stream);
        const read = stream.getReader().read();
        controller.abort();
        reads.push(
          await read.then(
            () => "fulfilled",
            e => e.name,
          ),
        );
      }
      expect(reads).toEqual(Array(30).fill("AbortError"));
      for (let i = 0; i < 20 && sources() - before > 5; i++) {
        Bun.gc(true);
        await new Promise(resolve => setImmediate(resolve));
      }
      expect(sources() - before).toBeLessThanOrEqual(5);
    } finally {
      closeSync(writer);
    }
  });

  it.each(["unread", "read"])("ends the request of a fetch() body that is %s", async state => {
    const aborted = Promise.withResolvers();
    await using server = Bun.serve({
      port: 0,
      fetch(request) {
        request.signal.addEventListener("abort", () => aborted.resolve("aborted"));
        return new Response(
          new ReadableStream({
            type: "direct",
            async pull(controller) {
              controller.write("x");
              await controller.flush();
              await aborted.promise;
            },
          }),
        );
      },
    });
    const { body } = await fetch(server.url);
    const controller = new AbortController();
    addAbortSignal(controller.signal, body);
    let read;
    if (state === "read") {
      const reader = body.getReader();
      expect((await reader.read()).value).toEqual(new Uint8Array([120]));
      read = expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
    }
    controller.abort();
    expect(await aborted.promise).toBe("aborted");
    await (read ?? expect(body.getReader().read()).rejects.toMatchObject({ name: "AbortError" }));
  });

  // Only a stream that nothing has started gives its native source away; a started one keeps it, behind the reader that
  // Readable.fromWeb() takes, and is stopped like any other started source.
  it("leaves a native source alone that Readable.fromWeb() took over", async () => {
    using dir = tempDir("abort-transferred-source", { "file.txt": Buffer.alloc(2_000_000, "x").toString() + "end" });
    const stream = file(join(String(dir), "file.txt")).stream();
    const controller = new AbortController();
    const readable = Readable.fromWeb(addAbortSignal(controller.signal, stream));
    let last;
    for await (const chunk of readable) {
      if (!last) controller.abort();
      last = chunk;
    }
    expect(last.subarray(-3).toString()).toBe("end");
  });

  it("cancels the stream under a textStream()", async () => {
    const cancelled = [];
    const source = new ReadableStream({
      pull() {
        return new Promise(() => {});
      },
      cancel(reason) {
        cancelled.push(reason);
      },
    });
    const stream = new Response(source).textStream();
    const controller = new AbortController();
    addAbortSignal(controller.signal, stream);
    const read = stream.getReader().read();
    controller.abort();
    const error = await read.then(
      () => undefined,
      e => e,
    );
    expect(error).toMatchObject({ name: "AbortError" });
    expect(cancelled).toEqual([error]);
  });

  it("errors the writable side of a TransformStream", async () => {
    const cancelled = [];
    const source = new ReadableStream({
      pull(c) {
        c.enqueue("x");
      },
      cancel(reason) {
        cancelled.push(reason);
      },
    });
    const transform = new TransformStream();
    const piped = source.pipeTo(transform.writable);
    const controller = new AbortController();
    addAbortSignal(controller.signal, transform.readable);
    const reader = transform.readable.getReader();
    expect(await reader.read()).toEqual({ value: "x", done: false });
    controller.abort();
    const error = await piped.then(
      () => undefined,
      e => e,
    );
    expect(error).toMatchObject({ name: "AbortError" });
    await expect(reader.closed).rejects.toBe(error);
    expect(cancelled).toEqual([error]);
  });

  it.each(["resolves", "rejects", "throws"])("calls the cancel() of a transformer once, which %s", async how => {
    const reasons = [];
    const rejection = new Error("cancel() failed");
    const transform = new TransformStream({
      cancel(reason) {
        reasons.push(reason);
        if (how === "throws") throw rejection;
        return how === "rejects" ? Promise.reject(rejection) : undefined;
      },
    });
    const controller = new AbortController();
    addAbortSignal(controller.signal, transform.readable);
    const reader = transform.readable.getReader();
    const writer = transform.writable.getWriter();
    const write = writer.write("x").then(
      () => undefined,
      e => e,
    );
    const queued = writer.write("y").then(
      () => undefined,
      e => e,
    );
    expect(await reader.read()).toEqual({ value: "x", done: false });
    controller.abort();
    const error = await reader.closed.catch(e => e);
    expect(error).toMatchObject({ name: "AbortError" });
    expect(reasons).toEqual([error]);
    expect(await write).toBeUndefined();
    expect(await queued).toBe(how === "resolves" ? error : rejection);
    await writer.abort().catch(() => {});
    await writer.closed.catch(() => {});
    expect(reasons).toEqual([error]);
  });

  it("leaves a JavaScript source and the other branch of a tee() alone, as controller.error() does", async () => {
    const cancelled = [];
    let sourceController;
    const source = new ReadableStream({
      start(c) {
        sourceController = c;
      },
      cancel(reason) {
        cancelled.push(reason);
      },
    });
    const [aborted, other] = source.tee();
    const controller = new AbortController();
    addAbortSignal(controller.signal, aborted);
    controller.abort();
    await expect(aborted.getReader().read()).rejects.toMatchObject({ name: "AbortError" });
    sourceController.enqueue("x");
    expect(await other.getReader().read()).toEqual({ value: "x", done: false });
    expect(cancelled).toEqual([]);
  });
});

describe("a deep chain of natively linked streams doesn't overflow the stack", () => {
  // Gives every link a tick to start, do its initial pull, and queue a read on its parent.
  const settle = `await new Promise(resolve => setImmediate(resolve));`;

  // Each returns code that adds one link to the chain. `tee` also runs `side` on `b`, its second branch.
  const tee = side => `const [a, b] = stream.tee(); ${side} stream = a;`;
  const textStream = () => `stream = new Response(stream).textStream();`;
  const kinds = {
    "tee()": { type: undefined, link: tee },
    "tee() of a byte stream": { type: "bytes", link: tee },
    "Response.textStream()": { type: undefined, link: textStream },
  };

  // Deep enough to overflow the native stack. About 29,000 links fill a release build's 8 MB main thread stack,
  // and about 3,000 fill a debug build's. macOS and Windows have 18 MB.
  const depth = (isDebug ? 4_000 : isASAN ? 30_000 : 50_000) * (isMacOS || isWindows ? 2 : 1);

  // Reads from the end of the chain and, for a tee, from four second branches along the way.
  const settleAllScript = ({ type, link }, act) => `
    let controller;
    let stream = new ReadableStream({ type: ${JSON.stringify(type)}, start(c) { controller = c; } });
    const ends = [];
    for (let i = 0; i < ${depth}; i++) { ${link(`if (i % ${depth / 4} === 0) ends.push(b);`)} }
    ends.push(stream);
    const reads = ends.map(end => end.getReader().read().then(result => result, error => error.message));
    ${settle}
    controller.${act};
    console.log(JSON.stringify(await Promise.all(reads)));
  `;

  // A tee cancels its source only after both branches are canceled, so cancel every second branch too.
  // Each tee wraps the reason from the link below it: [[["a", "b"], "b"], "b"] and so on.
  const cancelScript = ({ type, link }) => `
    let reason;
    let stream = new ReadableStream({ type: ${JSON.stringify(type)}, cancel(r) { reason = r; } });
    for (let i = 0; i < ${depth}; i++) { ${link(`b.cancel("b");`)} }
    ${settle}
    await stream.cancel("a");
    let nesting = 0;
    for (; Array.isArray(reason); reason = reason[0]) nesting++;
    console.log(JSON.stringify({ nesting, innermost: reason }));
  `;

  // The source closes in its first pull.
  const readScript = ({ type, link }, readerOptions, view) => `
    let pulls = 0;
    let stream = new ReadableStream(
      { type: ${JSON.stringify(type)}, pull(c) { pulls++; c.close(); c.byobRequest?.respond(0); } },
      { highWaterMark: 0 },
    );
    for (let i = 0; i < ${depth}; i++) { ${link("")} }
    ${settle}
    const { done } = await stream.getReader(${readerOptions}).read(${view});
    console.log(JSON.stringify({ pulls, done }));
  `;

  const cases = [];
  for (const [name, kind] of Object.entries(kinds)) {
    const ends = kind.link === tee ? 5 : 1;
    cases.push(
      [
        `${name} ${depth} deep when the source closes`,
        settleAllScript(kind, `close()`),
        Array(ends).fill({ done: true }),
      ],
      [
        `${name} ${depth} deep when the end is canceled`,
        cancelScript(kind),
        { nesting: kind.link === tee ? depth : 0, innermost: "a" },
      ],
    );
  }
  // A tee forwards an error through reader.closed, one microtask per link, so it doesn't recurse.
  cases.push([
    `Response.textStream() ${depth} deep when the source errors`,
    settleAllScript(kinds["Response.textStream()"], `error(new Error("boom"))`),
    ["boom"],
  ]);
  const pulled = { pulls: 1, done: true };
  cases.push(
    [
      `tee() of a byte stream ${depth} deep when the end is read`,
      readScript(kinds["tee() of a byte stream"], "", ""),
      pulled,
    ],
    [
      `tee() of a byte stream ${depth} deep when the end is read into a view`,
      readScript(kinds["tee() of a byte stream"], `{ mode: "byob" }`, "new Uint8Array(4)"),
      pulled,
    ],
    [
      `Response.textStream() ${depth} deep when the end is read`,
      readScript(kinds["Response.textStream()"], "", ""),
      pulled,
    ],
  );

  test.concurrent.each(cases)("%s", async (_name, script, expected) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: JSON.stringify(expected) + "\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});

it("ReadableStream.prototype[Symbol.asyncIterator]", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
      controller.close();
    },
    cancel(reason) {},
  });

  const chunks = [];
  try {
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
  } catch (e) {
    console.log(e.message);
    console.log(e.stack);
  }

  expect(chunks.join("")).toBe("helloworld");
});

it("ReadableStream.prototype[Symbol.asyncIterator] pull", async () => {
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
      controller.close();
    },
    cancel(reason) {},
  });

  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  expect(chunks.join("")).toBe("helloworld");
});

it("ReadableStream.prototype[Symbol.asyncIterator] direct", async () => {
  const stream = new ReadableStream({
    pull(controller) {
      controller.write("hello");
      controller.write("world");
      controller.close();
    },
    type: "direct",
    cancel(reason) {},
  });

  const chunks = [];
  try {
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
  } catch (e) {
    console.log(e.message);
    console.log(e.stack);
  }

  expect(Buffer.concat(chunks).toString()).toBe("helloworld");
});

it("ReadableStream.prototype.values() cancel", async () => {
  var cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
    },
    cancel(reason) {
      cancelled = true;
    },
  });

  for await (const chunk of stream.values({ preventCancel: false })) {
    break;
  }
  expect(cancelled).toBe(true);
});

it("ReadableStream.prototype.values() preventCancel", async () => {
  var cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
    },
    cancel(reason) {
      cancelled = true;
    },
  });

  for await (const chunk of stream.values({ preventCancel: true })) {
    break;
  }
  expect(cancelled).toBe(false);
});

it("ReadableStream.prototype.values", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
      controller.close();
    },
  });

  const chunks = [];
  for await (const chunk of stream.values()) {
    chunks.push(chunk);
  }
  expect(chunks.join("")).toBe("helloworld");
});

it.todoIf(isWindows || isMacOS)("Bun.file() read text from pipe", async () => {
  const fifoPath = join(tmpdirSync(), "bun-streams-test-fifo");
  try {
    unlinkSync(fifoPath);
  } catch {}

  console.log("here");
  mkfifo(fifoPath, 0o666);

  // 65k so its less than the max on linux
  const large = "HELLO!".repeat((((1024 * 65) / "HELLO!".length) | 0) + 1);

  const chunks = [];

  const proc = Bun.spawn({
    cmd: ["bash", join(import.meta.dir + "/", "bun-streams-test-fifo.sh"), fifoPath],
    stderr: "inherit",
    stdout: "pipe",
    stdin: null,
    env: {
      ...bunEnv,
      FIFO_TEST: large,
    },
  });
  const exited = proc.exited;
  proc.ref();

  const prom = (async function () {
    while (chunks.length === 0) {
      var out = Bun.file(fifoPath).stream();
      for await (const chunk of out) {
        chunks.push(chunk);
      }
    }
    return Buffer.concat(chunks).toString();
  })();

  const [status, output] = await Promise.all([exited, prom]);
  expect(output.length).toBe(large.length + 1);
  expect(output).toBe(large + "\n");
  expect(status).toBe(0);
});

it("exists globally", () => {
  expect(typeof ReadableStream).toBe("function");
  expect(typeof ReadableStreamBYOBReader).toBe("function");
  expect(typeof ReadableStreamBYOBRequest).toBe("function");
  expect(typeof ReadableStreamDefaultController).toBe("function");
  expect(typeof ReadableStreamDefaultReader).toBe("function");
  expect(typeof TransformStream).toBe("function");
  expect(typeof TransformStreamDefaultController).toBe("function");
  expect(typeof WritableStream).toBe("function");
  expect(typeof WritableStreamDefaultController).toBe("function");
  expect(typeof WritableStreamDefaultWriter).toBe("function");
  expect(typeof ByteLengthQueuingStrategy).toBe("function");
  expect(typeof CountQueuingStrategy).toBe("function");
});

it("new Response(stream).body", async () => {
  var stream = new ReadableStream({
    pull(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
      controller.close();
    },
    cancel() {},
  });
  var response = new Response(stream);
  expect(response.body).toBe(stream);
  expect(await response.text()).toBe("helloworld");
});

it("new Request({body: stream}).body", async () => {
  var stream = new ReadableStream({
    pull(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
      controller.close();
    },
    cancel() {},
  });
  var response = new Request({ body: stream, url: "https://example.com" });
  expect(response.body).toBe(stream);
  expect(await response.text()).toBe("helloworld");
});

it("ReadableStream (readMany)", async () => {
  var stream = new ReadableStream({
    pull(controller) {
      controller.enqueue("hello");
      controller.enqueue("world");
      controller.close();
    },
    cancel() {},
  });
  var reader = stream.getReader();
  const chunk = await reader.readMany();
  expect(chunk.value.join("")).toBe("helloworld");
  expect((await reader.read()).done).toBe(true);
});

it("ReadableStream (direct)", async () => {
  var stream = new ReadableStream({
    pull(controller) {
      controller.write("hello");
      controller.write("world");
      controller.close();
    },
    cancel() {},
    type: "direct",
  });
  var reader = stream.getReader();
  const chunk = await reader.read();
  expect(chunk.value.join("")).toBe(Buffer.from("helloworld").join(""));
  expect((await reader.read()).done).toBe(true);
  expect((await reader.read()).done).toBe(true);
});

it("ReadableStream (direct): an underlyingSource close() hook that throws is not swallowed", async () => {
  // close() runs when the controller closes; its exception propagates out of controller.close()
  // (here: out of pull), which errors the stream like any other pull() throw.
  const stream = new ReadableStream({
    type: "direct",
    pull(controller) {
      controller.write("hello");
      controller.close();
    },
    close() {
      throw new Error("close hook threw");
    },
  });
  await expect(new Response(stream).text()).rejects.toThrow("close hook threw");

  // Same through a reader: pull() (and so read()) fails with the hook's error.
  const stream2 = new ReadableStream({
    type: "direct",
    pull(controller) {
      controller.write("hello");
      controller.close();
    },
    close() {
      throw new Error("close hook threw");
    },
  });
  await expect(stream2.getReader().read()).rejects.toThrow("close hook threw");
});

it("ReadableStream (direct): controller.close() outside pull with a throwing close() hook settles the pending read and throws to the closer", async () => {
  let controller;
  const pulled = Promise.withResolvers();
  const stream = new ReadableStream({
    type: "direct",
    pull(c) {
      controller = c;
      pulled.resolve();
    },
    close() {
      throw new Error("close hook threw");
    },
  });
  const reader = stream.getReader();
  const pending = reader.read();
  await pulled.promise;
  controller.write("late");
  expect(() => controller.close()).toThrow("close hook threw");
  const first = await pending;
  expect(first.done).toBe(false);
  expect(new TextDecoder().decode(first.value)).toBe("late");
  expect((await reader.read()).done).toBe(true);
});

it("ReadableStream (bytes)", async () => {
  var stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from("abdefgh"));
    },
    pull(controller) {},
    cancel() {},
    type: "bytes",
  });
  const chunks = [];
  const chunk = await stream.getReader().read();
  chunks.push(chunk.value);
  expect(chunks[0].join("")).toBe(Buffer.from("abdefgh").join(""));
});

it("ReadableStream (default)", async () => {
  var stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from("abdefgh"));
      controller.close();
    },
    pull(controller) {},
    cancel() {},
  });
  const chunks = [];
  const chunk = await stream.getReader().read();
  chunks.push(chunk.value);
  expect(chunks[0].join("")).toBe(Buffer.from("abdefgh").join(""));
});

describe("multi-chunk consumers produce exactly the concatenated bytes", () => {
  const source = chunks =>
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
  const base = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const cases = {
    "many typed-array views with offsets": {
      chunks: () => [base.subarray(1, 4), base.subarray(0, 0), base.subarray(4, 9), base.subarray(9)],
      expected: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    },
    "mixed ArrayBuffer, Uint8Array, and DataView": {
      chunks: () => [base.slice(0, 3).buffer, base.subarray(3, 6), new DataView(base.buffer, 6, 4)],
      expected: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    },
    "strings mixed with bytes": {
      chunks: () => ["ab", new Uint8Array([1, 2]), "cd"],
      expected: [...Buffer.from("ab"), 1, 2, ...Buffer.from("cd")],
    },
    "only strings": {
      chunks: () => ["hé", "llo"],
      expected: [...Buffer.from("héllo")],
    },
  };
  for (const [name, { chunks, expected }] of Object.entries(cases)) {
    it(name, async () => {
      expect(Array.from(await Bun.readableStreamToBytes(source(chunks())))).toEqual(expected);
      expect(Array.from(new Uint8Array(await Bun.readableStreamToArrayBuffer(source(chunks()))))).toEqual(expected);
      expect(Array.from(await new Response(source(chunks())).bytes())).toEqual(expected);
      expect(Array.from(new Uint8Array(await new Response(source(chunks())).arrayBuffer()))).toEqual(expected);
    });
  }

  const textCases = {
    "only strings": { chunks: () => ["hé", "llo"], text: "héllo" },
    "strings mixed with bytes": { chunks: () => ["ab", new Uint8Array([49, 50]), "cd"], text: "ab12cd" },
    "many typed-array views": {
      chunks: () => [new TextEncoder().encode("a\u00e9"), new TextEncoder().encode("b")],
      text: "aéb",
    },
    "single string with a BOM": { chunks: () => ["\uFEFFabc"], text: "abc" },
    "two BOMs in string chunks": { chunks: () => ["\uFEFF", "\uFEFFabc"], text: "\uFEFFabc" },
    "two BOMs in one string": { chunks: () => ["\uFEFF\uFEFFabc"], text: "\uFEFFabc" },
    "a BOM string chunk before bytes": { chunks: () => ["\uFEFF", new TextEncoder().encode("abc")], text: "abc" },
    "lone surrogate in a string chunk": { chunks: () => ["a\uD800b"], text: "a\uD800b" },
    "a BOM string chunk after bytes": {
      chunks: () => [new TextEncoder().encode("ab"), "\uFEFFcd"],
      text: "ab\uFEFFcd",
    },
    "a surrogate pair split across string chunks after bytes": {
      chunks: () => [new TextEncoder().encode("x"), "\uD83D", "\uDE00"],
      text: "x\u{1F600}",
    },
    "invalid UTF-8 bytes": { chunks: () => [new Uint8Array([0x61, 0xff, 0x62])], text: "a\uFFFDb" },
  };
  for (const [name, { chunks, text }] of Object.entries(textCases)) {
    it(`text: ${name}`, async () => {
      expect(await Bun.readableStreamToText(source(chunks()))).toBe(text);
      expect(await new Response(source(chunks())).text()).toBe(text);
    });
  }

  it.each([
    ["a BOM string after bytes", () => [new TextEncoder().encode("ab"), "\uFEFFcd"], "ab\uFEFFcd"],
    ["a BOM string, bytes, a BOM string", () => ["\uFEFFa", new Uint8Array([98]), "\uFEFFc"], "ab\uFEFFc"],
    ["two BOM strings", () => ["\uFEFF", "\uFEFFa"], "\uFEFFa"],
  ])("text of a direct stream: %s", async (_name, chunks, text) => {
    const direct = () =>
      new ReadableStream({
        type: "direct",
        pull(c) {
          for (const chunk of chunks()) c.write(chunk);
          c.end();
        },
      });
    expect(await Bun.readableStreamToText(direct())).toBe(text);
    expect(await new Response(direct()).text()).toBe(text);
  });

  it("a direct stream's buffered write reaches a waiting reader at the end of the tick", async () => {
    // No explicit flush() and pull never returns: only the controller's end-of-tick
    // flush can deliver the chunk.
    const rs = new ReadableStream({
      type: "direct",
      pull(c) {
        c.write("tick");
        return new Promise(() => {});
      },
    });
    const reader = rs.getReader();
    const result = await Promise.race([reader.read(), Bun.sleep(1000).then(() => "TIMEOUT")]);
    expect(result).not.toBe("TIMEOUT");
    expect(new TextDecoder().decode(result.value)).toBe("tick");
  });

  it("the per-global Web Streams state is not a GC cell", async () => {
    // JSStreamsRuntime is a plain struct held by value on Zig::GlobalObject; it should
    // never appear as a JSCell in a heap snapshot. Do one direct read first so every
    // streams path that would have materialized it has run.
    const rs = new ReadableStream({
      type: "direct",
      pull(c) {
        c.write("x");
        return new Promise(() => {});
      },
    });
    const reader = rs.getReader();
    await reader.read();
    const snap = Bun.generateHeapSnapshot();
    expect(snap.nodeClassNames).toBeArray();
    expect(snap.nodeClassNames).toContain("DirectStreamController");
    expect(snap.nodeClassNames).not.toContain("StreamsRuntime");
    reader.cancel();
  });

  it("many direct controllers armed in one tick each deliver their own byte", async () => {
    // Functional coverage of the nextTick-scheduled auto-flush: 64 controllers armed in the
    // same tick, a full GC, and every read must still resolve with the byte its own pull
    // wrote (not a sibling's).
    const N = 64;
    const readers = [];
    const reads = [];
    for (let i = 0; i < N; i++) {
      const rs = new ReadableStream({
        type: "direct",
        pull(c) {
          c.write(new Uint8Array([i]));
          return new Promise(() => {});
        },
      });
      const reader = rs.getReader();
      readers.push(reader);
      reads.push(reader.read());
    }
    Bun.gc(true);
    const results = await Promise.all(reads);
    expect(results.map(r => r.value[0])).toEqual([...Array(N).keys()]);
    for (const r of readers) r.cancel();
  });

  it("an async generator Response body delivers each yield to a JS reader as it is produced", async () => {
    async function* gen() {
      for (let i = 0; i < 3; i++) {
        yield `c${i};`;
        await Bun.sleep(30);
      }
    }
    const reader = new Response(gen()).body.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(new TextDecoder().decode(value));
    }
    // Batched-to-one delivery means the end-of-tick flush regressed.
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.join("")).toBe("c0;c1;c2;");
  });

  it("canceling a direct stream's reader settles its pending read", async () => {
    const rs = new ReadableStream({
      type: "direct",
      async pull() {
        await new Promise(() => {});
      },
    });
    const reader = rs.getReader();
    const read = reader.read();
    await reader.cancel("bye");
    // https://github.com/oven-sh/bun/pull/33193: this read hung forever.
    const result = await read;
    expect(result.done).toBe(true);
  });

  it("releasing a direct stream's reader during an async pull does not crash close", async () => {
    const rs = new ReadableStream({
      type: "direct",
      async pull(c) {
        await Promise.resolve();
        c.write(new Uint8Array(10));
        c.end();
      },
    });
    const reader = rs.getReader();
    const read = reader.read().catch(e => e);
    reader.releaseLock();
    await read;
    await Bun.sleep(0);
    // The flushed final chunk is delivered to the NEXT reader.
    const { value } = await rs.getReader().read();
    expect(value.byteLength).toBe(10);
  });

  // Once the bytes a JS reader has not taken reach the highWaterMark, write() returns a
  // pending promise that a draining read resolves: the same contract as a native sink.
  describe("a direct stream's controller.write() signals backpressure to a JS reader", () => {
    const macrotask = () => new Promise(resolve => setImmediate(resolve));
    const CHUNKS = 40;

    const makeSource = (chunkSize, counters) => ({
      type: "direct",
      async pull(c) {
        for (let i = 0; i < CHUNKS; i++) {
          const wrote = c.write(new Uint8Array(chunkSize).fill(i));
          counters.writes++;
          if (wrote instanceof Promise) {
            counters.promises++;
            counters.resolved.push(await wrote);
          } else {
            counters.resolved.push(wrote);
          }
        }
        c.end();
      },
    });

    for (const [label, chunkSize, strategy] of [
      ["default highWaterMark", 64 * 1024, undefined],
      ["explicit highWaterMark", 1024, { highWaterMark: 4096 }],
    ]) {
      it(`getReader(): ${label}`, async () => {
        const counters = { writes: 0, promises: 0, resolved: [] };
        const rs = new ReadableStream(makeSource(chunkSize, counters), strategy);
        const reader = rs.getReader();
        const first = await reader.read();
        expect(first.done).toBe(false);
        // Give the producer every chance to run ahead while the reader is idle.
        await macrotask();
        await macrotask();
        const hwm = strategy?.highWaterMark ?? 64 * 1024;
        const writesPerDrain = Math.ceil(hwm / chunkSize);
        // One drain's worth was delivered, at most one more is parked in the buffer.
        expect(counters.writes).toBeLessThanOrEqual(2 * writesPerDrain);
        expect(counters.promises).toBeGreaterThan(0);

        let total = first.value.byteLength;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
        }
        expect(total).toBe(CHUNKS * chunkSize);
        expect(counters.writes).toBe(CHUNKS);
        // A parked write resolves with its own byte count once the reader drains.
        expect(counters.resolved).toEqual(Array(CHUNKS).fill(chunkSize));
      });
    }

    it("for await: the producer stays at most one highWaterMark ahead", async () => {
      const counters = { writes: 0, promises: 0, resolved: [] };
      const rs = new ReadableStream(makeSource(16 * 1024, counters), { highWaterMark: 16 * 1024 });
      let n = 0;
      for await (const chunk of rs) {
        expect(chunk.byteLength).toBe(16 * 1024);
        n++;
        await macrotask();
        expect(counters.writes - n).toBeLessThanOrEqual(1);
      }
      expect(n).toBe(CHUNKS);
    });

    it("pipeTo(): a stalled WritableStream parks the producer", async () => {
      const counters = { writes: 0, promises: 0, resolved: [] };
      const rs = new ReadableStream(makeSource(64 * 1024, counters));
      const received = [];
      const { promise: stalled, resolve: stall } = Promise.withResolvers();
      const { promise: gate, resolve: open } = Promise.withResolvers();
      let gated = true;
      const piped = rs.pipeTo(
        new WritableStream(
          {
            write(chunk) {
              received.push(chunk.byteLength);
              if (!gated) return;
              stall();
              return gate;
            },
          },
          { highWaterMark: 1 },
        ),
      );
      await stalled;
      await macrotask();
      await macrotask();
      expect(received).toEqual([64 * 1024]);
      expect(counters.writes).toBeLessThanOrEqual(3);
      expect(counters.promises).toBeGreaterThan(0);
      gated = false;
      open();
      await piped;
      expect(received.reduce((a, b) => a + b, 0)).toBe(CHUNKS * 64 * 1024);
      expect(counters.writes).toBe(CHUNKS);
    });

    it("flush(true) waits for the same drain", async () => {
      const events = [];
      const { promise: parked, resolve: park } = Promise.withResolvers();
      const rs = new ReadableStream(
        {
          type: "direct",
          async pull(c) {
            // At the highWaterMark, but the first read() is waiting: drained at the end of the tick.
            events.push(await c.write(new Uint8Array(16)));
            // Nobody is reading now.
            events.push(typeof c.write(new Uint8Array(8)));
            const write = c.write(new Uint8Array(8));
            const flushed = c.flush(true);
            events.push(flushed instanceof Promise, flushed === write);
            park();
            events.push(await flushed);
            c.end();
          },
        },
        { highWaterMark: 16 },
      );
      const reader = rs.getReader();
      const first = await reader.read();
      await parked;
      const second = await reader.read();
      const third = await reader.read();
      expect(events).toEqual([16, "number", true, true, 8]);
      expect([first.value.byteLength, second.value.byteLength, third.done]).toEqual([16, 16, true]);
    });

    it("cancel() wakes a parked producer with false", async () => {
      const results = [];
      const { promise: parked, resolve: park } = Promise.withResolvers();
      const { promise: pullDone, resolve: finishPull } = Promise.withResolvers();
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          // Drained by the first read.
          results.push(await c.write(new Uint8Array(64 * 1024)));
          // Nobody reads: parked until the cancel.
          const second = c.write(new Uint8Array(64 * 1024));
          park();
          results.push(await second);
          // The controller is closed.
          results.push(c.write(new Uint8Array(8)));
          finishPull();
        },
      });
      const reader = rs.getReader();
      await reader.read();
      await parked;
      await reader.cancel();
      await pullDone;
      expect(results).toEqual([64 * 1024, false, 0]);
    });

    // A pull() that parks on each write (>= highWaterMark, written synchronously, so no
    // end-of-tick job) must still reach reads that were queued before it wrote.
    for (const [label, chunk, strategy] of [
      ["default highWaterMark", 64 * 1024, undefined],
      ["explicit highWaterMark", 4096, { highWaterMark: 1024 }],
    ]) {
      it(`a pull() parked on await write() feeds queued reads one chunk at a time: ${label}`, async () => {
        let pulls = 0;
        let writes = 0;
        const rs = new ReadableStream(
          {
            type: "direct",
            async pull(c) {
              pulls++;
              while (writes < 4) await c.write(new Uint8Array(chunk).fill(++writes));
            },
          },
          strategy,
        );
        const reader = rs.getReader();
        const reads = [reader.read(), reader.read(), reader.read()];
        const got = [];
        for (const read of reads) {
          const { value } = await read;
          got.push([value.byteLength, value[0]]);
        }
        expect(got).toEqual([
          [chunk, 1],
          [chunk, 2],
          [chunk, 3],
        ]);
        expect(pulls).toBe(1);
        await reader.cancel();
      });
    }

    it("a producer writing outside pull() and parking is drained by the next read", async () => {
      let ctrl;
      const rs = new ReadableStream({
        type: "direct",
        pull(c) {
          ctrl ??= c;
        },
      });
      const reader = rs.getReader();
      const first = reader.read();
      const results = [];
      const producer = (async () => {
        for (let i = 0; i < 10; i++) results.push(await ctrl.write(new Uint8Array(100 * 1024)));
        ctrl.close();
      })();
      let total = (await first).value.byteLength;
      while (true) {
        await macrotask();
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
      }
      await producer;
      expect(total).toBe(10 * 100 * 1024);
      expect(results).toEqual(Array(10).fill(100 * 1024));
    });

    it("writes parked on one drain resolve with the bytes written since it armed", async () => {
      const { promise: parked, resolve: park } = Promise.withResolvers();
      let writes;
      const rs = new ReadableStream(
        {
          type: "direct",
          async pull(c) {
            await c.write(new Uint8Array(4));
            writes = [c.write(new Uint8Array(4)), c.write(new Uint8Array(3)), c.write(new Uint8Array(0))];
            park();
            await writes[0];
            c.end();
          },
        },
        // A fractional highWaterMark still counts whole bytes.
        { highWaterMark: 3.5 },
      );
      const reader = rs.getReader();
      expect((await reader.read()).value.byteLength).toBe(4);
      await parked;
      expect(writes[0]).toBe(writes[1]);
      expect(writes[1]).toBe(writes[2]);
      expect((await reader.read()).value.byteLength).toBe(7);
      expect(await Promise.all(writes)).toEqual([7, 7, 7]);
      expect((await reader.read()).done).toBe(true);
    });

    it("a read drained inside pull() leaves no end-of-tick job pinning the controller", async () => {
      // Nothing here yields to a macrotask, so a queued process.nextTick job would still be
      // holding every controller when the GC runs.
      const { heapStats } = require("bun:jsc");
      const live = () => heapStats().objectTypeCounts.DirectStreamController ?? 0;
      Bun.gc(true);
      const before = live();
      for (let i = 0; i < 500; i++) {
        const reader = new ReadableStream({
          type: "direct",
          pull(c) {
            c.write("x");
          },
        }).getReader();
        expect((await reader.read()).value.byteLength).toBe(1);
        reader.releaseLock();
      }
      Bun.gc(true);
      expect(live() - before).toBeLessThan(50);
    });

    it("write() validates its chunk like a native sink", async () => {
      const errors = [];
      const rs = new ReadableStream({
        type: "direct",
        pull(c) {
          for (const chunk of [null, undefined, 1, {}]) {
            try {
              c.write(chunk);
            } catch (e) {
              errors.push(e.code);
            }
          }
          expect(c.write("")).toBe(0);
          expect(c.write(new Uint8Array(0))).toBe(0);
          // UTF-8 encoded, like every other sink.
          expect(c.write("héllo")).toBe(6);
          expect(c.write(new Uint16Array([0x2c20]))).toBe(2);
          c.end();
        },
      });
      let text = "";
      for await (const chunk of rs) {
        expect(chunk).toBeInstanceOf(Uint8Array);
        text += new TextDecoder().decode(chunk);
      }
      expect(text).toBe("héllo ,");
      expect(errors).toEqual([
        "ERR_STREAM_NULL_VALUES",
        "ERR_STREAM_NULL_VALUES",
        "ERR_INVALID_ARG_TYPE",
        "ERR_INVALID_ARG_TYPE",
      ]);
    });
  });

  // The buffered consumers (text / array) never park a write, so flush(true) has nothing to
  // wait for there: it must not hand back their closing promise, which only settles at end().
  it("flush(true) inside pull() does not stall readableStreamToText / readableStreamToArray", async () => {
    const source = () => ({
      type: "direct",
      async pull(c) {
        c.write("a");
        expect(await c.flush(true)).toBeUndefined();
        c.write("b");
        c.end();
      },
    });
    expect(await readableStreamToText(new ReadableStream(source()))).toBe("ab");
    const chunks = await readableStreamToArray(new ReadableStream(source()));
    expect(Buffer.concat(chunks.map(c => Buffer.from(c))).toString()).toBe("ab");
  });

  // https://github.com/oven-sh/bun/issues/18315
  describe("cancel() reaches a direct source's cancel(reason) hook", () => {
    it("after a read", async () => {
      const events = [];
      const source = {
        type: "direct",
        async pull(c) {
          c.write("x");
          await new Promise(() => {});
        },
        cancel(reason) {
          events.push(["cancel", reason, this === source]);
        },
      };
      const reader = new ReadableStream(source).getReader();
      await reader.read();
      expect(await reader.cancel("bye")).toBeUndefined();
      expect(events).toEqual([["cancel", "bye", true]]);
    });

    it("before the first read", async () => {
      const events = [];
      const rs = new ReadableStream({
        type: "direct",
        pull() {
          events.push(["pull"]);
        },
        cancel(reason) {
          events.push(["cancel", reason]);
        },
      });
      expect(await rs.cancel("early")).toBeUndefined();
      expect(events).toEqual([["cancel", "early"]]);
    });

    it("through for await ... break", async () => {
      const events = [];
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          c.write("x");
          await new Promise(() => {});
        },
        cancel(reason) {
          events.push(["cancel", reason]);
        },
      });
      for await (const chunk of rs) {
        events.push(["chunk", new TextDecoder().decode(chunk)]);
        break;
      }
      expect(events).toEqual([
        ["chunk", "x"],
        ["cancel", undefined],
      ]);
    });

    it("a throwing or rejecting hook rejects cancel()", async () => {
      for (const cancel of [
        () => {
          throw new Error("nope");
        },
        async () => {
          throw new Error("nope");
        },
      ]) {
        const rs = new ReadableStream({
          type: "direct",
          pull(c) {
            c.write("x");
          },
          cancel,
        });
        const reader = rs.getReader();
        await reader.read();
        await expect(reader.cancel()).rejects.toThrow("nope");
      }
    });

    it("waits for an async hook, before and after the first read", async () => {
      for (const readFirst of [false, true]) {
        const events = [];
        const rs = new ReadableStream({
          type: "direct",
          pull(c) {
            c.write("x");
          },
          async cancel(reason) {
            await Promise.resolve();
            await Promise.resolve();
            events.push(["cancel", reason]);
          },
        });
        if (readFirst) {
          const reader = rs.getReader();
          await reader.read();
          expect(await reader.cancel("bye")).toBeUndefined();
        } else {
          expect(await rs.cancel("bye")).toBeUndefined();
        }
        events.push(["settled", readFirst]);
        expect(events).toEqual([
          ["cancel", "bye"],
          ["settled", readFirst],
        ]);
      }
    });

    it("not after end(): the source already saw close()", async () => {
      const events = [];
      let ctrl;
      const rs = new ReadableStream({
        type: "direct",
        pull(c) {
          ctrl = c;
          c.write("a");
        },
        cancel(reason) {
          events.push(["cancel", reason]);
        },
        close() {
          events.push(["close"]);
        },
      });
      const reader = rs.getReader();
      await reader.read();
      // end() with nobody reading arms the final chunk: the stream stays readable.
      ctrl.write("b");
      ctrl.end();
      expect(await reader.cancel("late")).toBeUndefined();
      expect(events).toEqual([["close"]]);
    });

    it("the source's methods are read once, at construction", async () => {
      const reads = [];
      const source = {
        type: "direct",
        get pull() {
          reads.push("pull");
          return c => {
            c.write("x");
          };
        },
        get cancel() {
          reads.push("cancel");
          return () => {};
        },
        get close() {
          reads.push("close");
          return () => {};
        },
      };
      const rs = new ReadableStream(source);
      const readsAtConstruction = [...reads];
      const reader = rs.getReader();
      await reader.read();
      await reader.cancel();
      expect(reads).toEqual(readsAtConstruction);
      expect(reads.toSorted()).toEqual(["cancel", "close", "pull"]);
      expect(() => new ReadableStream({ type: "direct", pull() {}, close: 1 })).toThrow(TypeError);
    });
  });

  // A type:"direct" pull() is re-invoked per read as a demand signal, but never while a
  // previous async pull() is still pending and never after end(). A pull that writes the
  // whole body and ends therefore runs exactly once.
  describe("a direct stream's async pull() is not re-entered while pending", () => {
    const N = 30000;
    const CS = 4096;
    const body = new Uint8Array(N);
    for (let i = 0; i < N; i++) body[i] = (i * 131) & 0xff;
    const makeSource = counter => ({
      type: "direct",
      async pull(c) {
        counter.pulls++;
        for (let o = 0; o < N; o += CS) {
          c.write(body.subarray(o, Math.min(o + CS, N)));
          await c.flush();
        }
        c.end();
      },
    });
    const readAll = async rs => {
      const reader = rs.getReader();
      const parts = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        total += value.length;
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    };

    it("via getReader()", async () => {
      const counter = { pulls: 0 };
      const bytes = await readAll(new ReadableStream(makeSource(counter)));
      expect(counter.pulls).toBe(1);
      expect(bytes.length).toBe(N);
      expect(bytes).toEqual(body);
    });

    it("via tee()", async () => {
      const counter = { pulls: 0 };
      const [a, b] = new ReadableStream(makeSource(counter)).tee();
      const [ba, bb] = await Promise.all([readAll(a), readAll(b)]);
      expect(counter.pulls).toBe(1);
      expect(ba.length).toBe(N);
      expect(bb.length).toBe(N);
      expect(ba).toEqual(body);
      expect(bb).toEqual(body);
    });

    it("via for-await", async () => {
      const counter = { pulls: 0 };
      let total = 0;
      for await (const chunk of new ReadableStream(makeSource(counter))) total += chunk.length;
      expect(counter.pulls).toBe(1);
      expect(total).toBe(N);
    });

    it("for-await receives the final chunk when end() follows a write without a flush", async () => {
      // end() runs while no reader is waiting, so onClose arms m_finalChunk; the next
      // for-await/tee read must receive it via its readRequest, not a dropped promise.
      const mk = () =>
        new ReadableStream({
          type: "direct",
          async pull(c) {
            c.write(new Uint8Array(10));
            await c.flush();
            c.write(new Uint8Array(20));
            c.end();
          },
        });
      let total = 0;
      for await (const chunk of mk()) total += chunk.byteLength;
      expect(total).toBe(30);
      const [a, b] = mk().tee();
      const [na, nb] = await Promise.all([readAll(a), readAll(b)]);
      expect({ a: na.length, b: nb.length }).toEqual({ a: 30, b: 30 });
    });

    it("via readMany()", async () => {
      const counter = { pulls: 0 };
      const reader = new ReadableStream(makeSource(counter)).getReader();
      let total = 0;
      while (true) {
        const r = await reader.readMany();
        if (r.done) break;
        for (const v of r.value) total += v.length;
      }
      expect(counter.pulls).toBe(1);
      expect(total).toBe(N);
    });

    it("a write buffered while no reader is waiting is delivered on the next read", async () => {
      const { promise: readerIdle, resolve: markReaderIdle } = Promise.withResolvers();
      const { promise: gate, resolve: openGate } = Promise.withResolvers();
      const { promise: wrote, resolve: markWrote } = Promise.withResolvers();
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          c.write(new Uint8Array(10));
          await c.flush();
          await readerIdle;
          c.write(new Uint8Array(20));
          markWrote();
          await gate;
          c.end();
        },
      });
      const reader = rs.getReader();
      expect((await reader.read()).value.byteLength).toBe(10);
      markReaderIdle();
      await wrote;
      // Yield one macrotask so the end-of-tick auto-flush has already run (and found no
      // waiting reader). The NEXT read must still drain the buffered 20 bytes from the sink.
      await new Promise(resolve => setImmediate(resolve));
      expect((await reader.read()).value.byteLength).toBe(20);
      openGate();
      expect((await reader.read()).done).toBe(true);
    });

    it("a per-call pull() that writes one chunk and returns is re-invoked on each read", async () => {
      let pulls = 0;
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          pulls++;
          if (pulls > 3) return c.end();
          await Promise.resolve();
          c.write(new Uint8Array([pulls]));
          c.flush();
        },
      });
      const reader = rs.getReader();
      const out = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const b of value) out.push(b);
      }
      expect({ pulls, out }).toEqual({ pulls: 4, out: [1, 2, 3] });
    });

    it("reads issued while pull() is suspended are each serviced by a subsequent pull", async () => {
      let pulls = 0;
      const gates = [];
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          pulls++;
          if (pulls > 3) return c.end();
          const { promise, resolve } = Promise.withResolvers();
          gates.push(resolve);
          await promise;
          c.write(new Uint8Array([pulls]));
          c.flush();
        },
      });
      const reader = rs.getReader();
      const p1 = reader.read();
      // These arrive while pull #1 is suspended: must NOT re-enter pull() concurrently,
      // and each must be serviced by a subsequent pull once the previous one settles.
      const p2 = reader.read();
      const p3 = reader.read();
      expect(pulls).toBe(1);
      gates.shift()();
      expect((await p1).value[0]).toBe(1);
      await new Promise(resolve => setImmediate(resolve));
      gates.shift()();
      expect((await p2).value[0]).toBe(2);
      await new Promise(resolve => setImmediate(resolve));
      gates.shift()();
      expect((await p3).value[0]).toBe(3);
      expect((await reader.read()).done).toBe(true);
    });

    // Three concurrent reads must each be serviced regardless of where the per-call
    // producer's write/flush sits relative to its first await.
    const perCallShapes = {
      "write without flush": () => {
        let n = 0;
        return async c => {
          n++;
          await Promise.resolve();
          c.write(new Uint8Array([n]));
        };
      },
      "write and flush before the first await": () => {
        let n = 0;
        return async c => {
          n++;
          c.write(new Uint8Array([n]));
          c.flush();
          await Promise.resolve();
        };
      },
      "first call async, later calls sync": () => {
        let n = 0;
        return c => {
          n++;
          if (n === 1)
            return Promise.resolve().then(() => {
              c.write(new Uint8Array([1]));
              c.flush();
            });
          c.write(new Uint8Array([n]));
          c.flush();
        };
      },
      "first call async, later calls sync without flush": () => {
        let n = 0;
        return c => {
          n++;
          if (n === 1)
            return Promise.resolve().then(() => {
              c.write(new Uint8Array([1]));
              c.flush();
            });
          c.write(new Uint8Array([n]));
        };
      },
    };
    it.each(Object.keys(perCallShapes))(
      "three concurrent reads are each serviced by a per-call pull (%s)",
      async shape => {
        const rs = new ReadableStream({ type: "direct", pull: perCallShapes[shape]() });
        const reader = rs.getReader();
        const reads = [reader.read(), reader.read(), reader.read()];
        const [r1, r2, r3] = await Promise.all(reads);
        expect({ r1: r1.value[0], r2: r2.value[0], r3: r3.value[0] }).toEqual({ r1: 1, r2: 2, r3: 3 });
      },
    );

    it("an async pull() that returns without writing is not re-invoked from its own fulfillment", async () => {
      // Edge-triggered re-pull: a do-nothing pull must not livelock the microtask queue.
      let pulls = 0;
      const rs = new ReadableStream({
        type: "direct",
        async pull() {
          pulls++;
        },
      });
      rs.getReader().read();
      await new Promise(resolve => setImmediate(resolve));
      expect(pulls).toBe(1);
    });

    it("a read whose demand was already satisfied does not cause a spurious re-pull", async () => {
      let pulls = 0;
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          pulls++;
          c.write(new Uint8Array([1]));
          await c.flush();
          c.write(new Uint8Array([2]));
          await c.flush();
        },
      });
      const reader = rs.getReader();
      await Promise.all([reader.read(), reader.read()]);
      await new Promise(resolve => setImmediate(resolve));
      // Both reads were satisfied by pull #1's two flushes; m_pullAgain set by the second
      // read() must not trigger a demand-less re-pull.
      expect(pulls).toBe(1);
    });
  });

  // pipeTo / tee / for-await / textStream() read a direct stream through read requests, not
  // reader.read() promises. A flush() inside a synchronous pull() satisfies that request on
  // the spot; whatever the pull writes afterwards must still reach the consumer's next read.
  describe("a sync direct pull() that flush()es mid-pull delivers the bytes written after the flush", () => {
    const decoder = new TextDecoder();
    const readerText = async rs => {
      const reader = rs.getReader();
      const parts = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) return parts.join("");
        parts.push(decoder.decode(value));
      }
    };
    const pipeToText = async rs => {
      const parts = [];
      await rs.pipeTo(
        new WritableStream({
          write(chunk) {
            parts.push(decoder.decode(chunk));
          },
        }),
      );
      return parts.join("");
    };
    const forAwaitText = async rs => {
      const parts = [];
      for await (const chunk of rs) parts.push(decoder.decode(chunk));
      return parts.join("");
    };
    const textStreamText = async rs => {
      const parts = [];
      for await (const chunk of new Response(rs).textStream()) parts.push(chunk);
      return parts.join("");
    };

    describe.each(["end", "close"])("finishing with %s()", finish => {
      const mk = () =>
        new ReadableStream({
          type: "direct",
          pull(c) {
            c.write("hello");
            c.flush();
            c.write("world");
            c[finish]();
          },
        });

      it("getReader()", async () => {
        expect(await readerText(mk())).toBe("helloworld");
      });

      it("pipeTo()", async () => {
        expect(await pipeToText(mk())).toBe("helloworld");
      });

      it("pipeThrough()", async () => {
        expect(await readableStreamToText(mk().pipeThrough(new TransformStream()))).toBe("helloworld");
      });

      it("tee()", async () => {
        const [a, b] = mk().tee();
        expect(await Promise.all([readableStreamToText(a), readableStreamToText(b)])).toEqual([
          "helloworld",
          "helloworld",
        ]);
      });

      it("for await", async () => {
        expect(await forAwaitText(mk())).toBe("helloworld");
      });

      it("Response.textStream()", async () => {
        expect(await textStreamText(mk())).toBe("helloworld");
      });
    });

    it("a second flush() in the same pull() is delivered to the consumer's next read", async () => {
      const mk = () => {
        let pulls = 0;
        return new ReadableStream({
          type: "direct",
          pull(c) {
            pulls++;
            c.write("a");
            c.flush();
            c.write("b");
            c.flush();
            c.end();
          },
        });
      };
      const [a, b] = mk().tee();
      expect({
        reader: await readerText(mk()),
        pipeTo: await pipeToText(mk()),
        tee: await Promise.all([readableStreamToText(a), readableStreamToText(b)]),
        forAwait: await forAwaitText(mk()),
      }).toEqual({ reader: "ab", pipeTo: "ab", tee: ["ab", "ab"], forAwait: "ab" });
    });

    it("a pull() that throws rejects only the consumer, with no stray unhandled rejection", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          let unhandled = 0;
          process.on("unhandledRejection", () => unhandled++);
          const settle = promise => promise.then(() => "fulfilled", e => e.message);
          const mk = () => new ReadableStream({ type: "direct", pull() { throw new Error("boom"); } });
          const out = {};
          out.pipeTo = await settle(mk().pipeTo(new WritableStream()));
          out.tee = await settle(Bun.readableStreamToText(mk().tee()[0]));
          out.forAwait = await settle((async () => { for await (const _ of mk()); })());
          // An async pull() that rejects errors every queued read with its reason.
          const reader = new ReadableStream({ type: "direct", async pull() { await 1; throw new Error("boom"); } }).getReader();
          out.rejected = await Promise.all([settle(reader.read()), settle(reader.read())]);
          // Unhandled rejections are reported once the current turn's microtasks drain.
          await new Promise(resolve => setTimeout(resolve, 0));
          out.unhandled = unhandled;
          console.log(JSON.stringify(out));
          `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(JSON.parse(stdout)).toEqual({
        pipeTo: "boom",
        tee: "boom",
        forAwait: "boom",
        rejected: ["boom", "boom"],
        unhandled: 0,
      });
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
    });
  });

  // A whole-body consumer (.text(), .bytes(), Bun.readableStreamTo*(), a native sink) calls pull() once; a reader calls it again per read.
  describe("an async direct pull() that resolves without close() completes a whole-body consumer", () => {
    const nextTask = () => new Promise(resolve => setImmediate(resolve));
    const mk = (hooks = {}) =>
      new ReadableStream({
        type: "direct",
        async pull(c) {
          c.write("hello");
          await nextTask();
          c.write(new TextEncoder().encode("wor"));
          c.write("ld");
        },
        ...hooks,
      });
    const decode = bytes => new TextDecoder().decode(bytes);

    it("Response and Request body methods", async () => {
      expect(await new Response(mk()).text()).toBe("helloworld");
      expect(decode(await new Response(mk()).bytes())).toBe("helloworld");
      expect(decode(new Uint8Array(await new Response(mk()).arrayBuffer()))).toBe("helloworld");
      expect(await (await new Response(mk()).blob()).text()).toBe("helloworld");
      expect(await new Request("http://example.com/", { method: "POST", body: mk() }).text()).toBe("helloworld");
      const json = new ReadableStream({
        type: "direct",
        async pull(c) {
          c.write('{"hello":');
          await nextTask();
          c.write('"world"}');
        },
      });
      expect(await new Response(json).json()).toEqual({ hello: "world" });
    });

    it("ReadableStream methods", async () => {
      expect(await mk().text()).toBe("helloworld");
      expect(decode(await mk().bytes())).toBe("helloworld");
      expect(await (await mk().blob()).text()).toBe("helloworld");
    });

    it("Bun.readableStreamTo*()", async () => {
      expect(await readableStreamToText(mk())).toBe("helloworld");
      expect(decode(await readableStreamToBytes(mk()))).toBe("helloworld");
      expect(decode(new Uint8Array(await readableStreamToArrayBuffer(mk())))).toBe("helloworld");
      const chunks = await readableStreamToArray(mk());
      expect(chunks.map(chunk => (typeof chunk === "string" ? chunk : decode(chunk))).join("")).toBe("helloworld");
    });

    it("runs the source's close() hook once, as an explicit close() does", async () => {
      let textCloses = 0;
      expect(await new Response(mk({ close: () => textCloses++ })).text()).toBe("helloworld");
      let bytesCloses = 0;
      expect(decode(await new Response(mk({ close: () => bytesCloses++ })).bytes())).toBe("helloworld");
      expect([textCloses, bytesCloses]).toEqual([1, 1]);
    });

    it("a sync pull() that returns without close() still waits for close()", async () => {
      let controller;
      const text = new Response(
        new ReadableStream({
          type: "direct",
          pull(c) {
            controller = c;
            c.write("hello");
          },
        }),
      ).text();
      let settled = false;
      text.finally(() => (settled = true));
      await nextTask();
      expect(settled).toBe(false);
      controller.write("world");
      controller.close();
      expect(await text).toBe("helloworld");
    });

    it("a reader still pulls again after each pull() resolves", async () => {
      let pulls = 0;
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          pulls++;
          await nextTask();
          c.write("x");
          if (pulls === 3) c.close();
        },
      });
      const chunks = [];
      for await (const chunk of rs) chunks.push(decode(chunk));
      expect(pulls).toBe(3);
      expect(chunks.join("")).toBe("xxx");
    });
  });

  it("a patched Object.prototype.then that releases the reader mid-resolution does not crash", async () => {
    let releaseNow = null;
    Object.defineProperty(Object.prototype, "then", {
      configurable: true,
      get() {
        if (releaseNow) {
          const release = releaseNow;
          releaseNow = null;
          try {
            release();
          } catch {}
        }
        return undefined;
      },
    });
    try {
      let ctrl;
      const rs = new ReadableStream({
        type: "bytes",
        start(c) {
          ctrl = c;
        },
      });
      const reader = rs.getReader();
      const read = reader.read().catch(() => {});
      releaseNow = () => reader.releaseLock();
      ctrl.enqueue(new Uint8Array(8));
      await read;

      let ctrl2;
      const rs2 = new ReadableStream({
        type: "bytes",
        start(c) {
          ctrl2 = c;
        },
      });
      const byobReader = rs2.getReader({ mode: "byob" });
      const a = byobReader.read(new Uint8Array(4)).catch(() => {});
      const b = byobReader.read(new Uint8Array(4)).catch(() => {});
      ctrl2.close();
      releaseNow = () => byobReader.releaseLock();
      ctrl2.byobRequest?.respond(0);
      await Promise.all([a, b]);
    } finally {
      delete Object.prototype.then;
    }
    expect(true).toBe(true);
  });

  it("new ReadableStreamDefaultReader(lazyNativeStream) materializes it like getReader()", async () => {
    using dir = tempDir("reader-ctor", { "data.txt": "reader-ctor-data" });
    const reader = new ReadableStreamDefaultReader(Bun.file(join(String(dir), "data.txt")).stream());
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    expect(Buffer.concat(chunks).toString()).toBe("reader-ctor-data");
  });

  it("a queuing strategy size() result is coerced like Node (valueOf)", async () => {
    let calls = 0;
    const rs = new ReadableStream(
      {
        start(c) {
          c.enqueue("a");
          c.close();
        },
      },
      { highWaterMark: 5, size: () => ({ valueOf: () => (calls++, 2) }) },
    );
    expect(await Bun.readableStreamToText(rs)).toBe("a");
    expect(calls).toBe(1);
    const written = [];
    const ws = new WritableStream(
      {
        write(c) {
          written.push(c);
        },
      },
      { highWaterMark: 5, size: () => ({ valueOf: () => 3 }) },
    );
    const writer = ws.getWriter();
    await writer.write("z");
    expect(written).toEqual(["z"]);
  });

  it.each([
    ["Text", "text"],
    ["Bytes", "bytes"],
    ["ArrayBuffer", "arrayBuffer"],
  ])("%s: an invalid chunk rejects rather than throwing", async (kind, method) => {
    for (const chunks of [[42], ["a", 42]]) {
      for (const p of [
        Bun[`readableStreamTo${kind}`](source(chunks)),
        new Response(source(chunks))[method](),
        new Request("http://example.com", { method: "POST", body: source(chunks) })[method](),
      ]) {
        expect(p).toBeInstanceOf(Promise);
        await expect(p).rejects.toThrow(expect.objectContaining({ name: "TypeError" }));
      }
    }
  });

  const unresolvedRopes = () => {
    const part = Buffer.alloc(40, "p").toString();
    return [1, 2, 3].map(i => part + i + (i === 2 ? "\u20AC" : "\u00E9") + part);
  };
  it.each([
    ["Latin-1 chunks", () => ["caf\u00E9", "", " au lait"], "caf\u00E9 au lait"],
    ["a 16-bit chunk after Latin-1 chunks", () => ["abc", "d\u00E9", "\u20AC"], "abcd\u00E9\u20AC"],
    ["a Latin-1 chunk after a 16-bit chunk", () => ["\u4F60\u597D", "abc"], "\u4F60\u597Dabc"],
    ["only empty chunks", () => ["", ""], ""],
    ["rope chunks", unresolvedRopes, unresolvedRopes().join("")],
    ["two BOMs before the text", () => ["\uFEFF", "\uFEFFabc"], "\uFEFFabc"],
    ["three BOMs before the text", () => ["\uFEFF\uFEFF", "\uFEFFabc"], "\uFEFF\uFEFFabc"],
  ])("text: joins string chunks in order (%s)", async (_name, chunks, text) => {
    expect(await Bun.readableStreamToText(source(chunks()))).toBe(text);
    expect(await new Response(source(chunks())).text()).toBe(text);
  });

  it("a detached chunk rejects", async () => {
    const chunk = new Uint8Array([1, 2, 3]);
    structuredClone(chunk.buffer, { transfer: [chunk.buffer] });
    const error = expect.objectContaining({
      code: "ERR_INVALID_STATE",
      message: "Invalid state: Cannot validate on a detached buffer",
    });
    const chunks = [new Uint8Array([9]), chunk];
    expect(await Bun.readableStreamToBytes(source(chunks)).catch(e => e)).toEqual(error);
    expect(await Bun.readableStreamToArrayBuffer(source(chunks)).catch(e => e)).toEqual(error);
    expect(await new Response(source(chunks)).bytes().catch(e => e)).toEqual(error);
    expect(await new Response(source(chunks)).arrayBuffer().catch(e => e)).toEqual(error);
  });
});

it("readableStreamToArray", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });

  const chunks = await readableStreamToArray(stream);

  expect(chunks[0].join("")).toBe(Buffer.from("abdefgh").join(""));
});

it("readableStreamToArrayBuffer (bytes)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });
  const buffer = await readableStreamToArrayBuffer(stream);
  expect(new TextDecoder().decode(new Uint8Array(buffer))).toBe("abdefgh");
});

it("readableStreamToArrayBuffer (default)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
  });

  const buffer = await readableStreamToArrayBuffer(stream);
  expect(new TextDecoder().decode(new Uint8Array(buffer))).toBe("abdefgh");
});

it("readableStreamToBytes (bytes)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });
  const buffer = await readableStreamToBytes(stream);
  expect(new TextDecoder().decode(new Uint8Array(buffer))).toBe("abdefgh");
});

it("readableStreamToBytes (default)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
  });

  const buffer = await readableStreamToBytes(stream);
  expect(new TextDecoder().decode(new Uint8Array(buffer))).toBe("abdefgh");
});

describe("consuming an already-errored stream rejects instead of throwing", () => {
  const erroredStream = error =>
    new ReadableStream({
      start(controller) {
        controller.error(error);
      },
    });

  test.each([
    "readableStreamToArrayBuffer",
    "readableStreamToBytes",
    "readableStreamToBlob",
    "readableStreamToArray",
    "readableStreamToFormData",
    "readableStreamToText",
    "readableStreamToJSON",
  ])("Bun.%s", async name => {
    const error = new Error("boom");
    let promise;
    expect(() => {
      promise = Bun[name](erroredStream(error));
    }).not.toThrow();
    expect(promise).toBeInstanceOf(Promise);
    await expect(promise).rejects.toBe(error);
  });

  test.each(["arrayBuffer", "bytes", "blob", "formData", "text", "json"])("Response.prototype.%s", async name => {
    const error = new Error("boom");
    const response = new Response(erroredStream(error), {
      headers: { "content-type": "multipart/form-data; boundary=x" },
    });
    let promise;
    expect(() => {
      promise = response[name]();
    }).not.toThrow();
    expect(promise).toBeInstanceOf(Promise);
    await expect(promise).rejects.toBe(error);
  });

  test.each(["arrayBuffer", "bytes", "blob", "formData", "text", "json"])("Request.prototype.%s", async name => {
    const error = new Error("boom");
    const request = new Request("http://localhost/", {
      method: "POST",
      body: erroredStream(error),
      headers: { "content-type": "multipart/form-data; boundary=x" },
    });
    let promise;
    expect(() => {
      promise = request[name]();
    }).not.toThrow();
    expect(promise).toBeInstanceOf(Promise);
    await expect(promise).rejects.toBe(error);
  });
});

it("ReadableStream for Blob", async () => {
  var blob = new Blob(["abdefgh", "ijklmnop"]);
  expect(await blob.text()).toBe("abdefghijklmnop");
  var stream;
  try {
    stream = blob.stream();
    stream = blob.stream();
  } catch (e) {
    console.error(e);
    console.error(e.stack);
  }
  const chunks = [];
  var reader;
  reader = stream.getReader();

  while (true) {
    var chunk;
    try {
      chunk = await reader.read();
    } catch (e) {
      console.error(e);
      console.error(e.stack);
    }
    if (chunk.done) break;
    chunks.push(new TextDecoder().decode(chunk.value));
  }
  expect(chunks.join("")).toBe(new TextDecoder().decode(Buffer.from("abdefghijklmnop")));
});

it("ReadableStream for File", async () => {
  var blob = file(import.meta.dir + "/fetch.js.txt");
  var stream = blob.stream();
  const chunks = [];
  var reader = stream.getReader();
  stream = undefined;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    chunks.push(chunk.value);
  }
  reader = undefined;
  const output = new Uint8Array(await blob.arrayBuffer()).join("");
  const input = chunks.map(a => a.join("")).join("");
  expect(output).toBe(input);
});

it("ReadableStream for File errors", async () => {
  try {
    var blob = file(import.meta.dir + "/fetch.js.txt.notfound");
    blob.stream().getReader();
    throw new Error("should not reach here");
  } catch (e) {
    expect(e.code).toBe("ENOENT");
    expect(e.syscall).toBe("open");
  }
});

describe("ReadableStream for a File that fails to open", () => {
  // The file opens when the stream is first consumed. A failure there is recorded on the stream,
  // so a later consumer gets the same error instead of a read that never settles.
  const missing = join(import.meta.dir, "fetch.js.txt.notfound");
  const enoent = expect.objectContaining({ code: "ENOENT", syscall: "open" });
  // label => [makeStream, expected error]
  const sources = {
    "Bun.file(missing).stream()": [() => file(missing).stream(), enoent],
    "Bun.file(missing).slice().stream()": [() => file(missing).slice(0, 10).stream(), enoent],
    "new Response(Bun.file(missing)).body": [() => new Response(file(missing)).body, enoent],
    "new Request({ body: Bun.file(missing) }).body": [
      () => new Request("http://example.com/", { method: "POST", body: file(missing) }).body,
      enoent,
    ],
    "file removed after .stream()": [
      () => {
        using dir = tempDir("file-stream-open-fail", { "gone.txt": "gone before the first read" });
        return file(join(String(dir), "gone.txt")).stream();
      },
      enoent,
    ],
    // open() succeeds, the fstat() after it reports a directory. POSIX only: that check in open_file_blob is #[cfg(unix)].
    ...(isWindows
      ? {}
      : {
          directory: [
            () => file(import.meta.dir).stream(),
            expect.objectContaining({ code: "EISDIR", syscall: "fstat" }),
          ],
        }),
  };
  // These throw the open error at the call. A Bun.serve handler reaches error() through that throw.
  // values() returned up to 1.3.14, and its next() rejected. The others have thrown on every release.
  const throwingConsumers = {
    "getReader()": stream => stream.getReader(),
    "tee()": stream => stream.tee(),
    "pipeThrough()": stream => stream.pipeThrough(new TransformStream()),
    "values()": stream => stream.values(),
    "new ReadableStreamDefaultReader()": stream => new ReadableStreamDefaultReader(stream),
    "new Response(stream).textStream()": stream => new Response(stream).textStream(),
  };
  // Bun.readableStreamToText(), ToJSON(), stream.text() and stream.json() rejected up to 1.3.14 and threw at the call from 1.4.0.
  const promiseConsumers = {
    "stream.text()": stream => stream.text(),
    "stream.json()": stream => stream.json(),
    "stream.bytes()": stream => stream.bytes(),
    "stream.blob()": stream => stream.blob(),
    "Bun.readableStreamToText()": stream => readableStreamToText(stream),
    "Bun.readableStreamToJSON()": stream => Bun.readableStreamToJSON(stream),
    "Bun.readableStreamToBlob()": stream => Bun.readableStreamToBlob(stream),
    "Bun.readableStreamToBytes()": stream => readableStreamToBytes(stream),
    "Bun.readableStreamToArrayBuffer()": stream => readableStreamToArrayBuffer(stream),
    "Bun.readableStreamToArray()": stream => readableStreamToArray(stream),
    "Bun.readableStreamToFormData()": stream => Bun.readableStreamToFormData(stream),
    "stream.pipeTo()": stream => stream.pipeTo(new WritableStream()),
  };

  describe.each(Object.entries(sources))("%s", (_label, [makeStream, expected]) => {
    it.each(Object.entries(throwingConsumers))("%s throws and leaves the stream errored", async (_name, consume) => {
      const stream = makeStream();
      let thrown;
      try {
        consume(stream);
      } catch (e) {
        thrown = e;
      }
      // Checked before any read: without the fix the stream stays readable and the reads below never settle.
      expect({ thrown, errored: isErrored(stream), locked: stream.locked }).toEqual({
        thrown: expected,
        errored: true,
        locked: false,
      });

      const reader = stream.getReader();
      const read = await reader.read().catch(e => e);
      const closed = await reader.closed.catch(e => e);
      reader.releaseLock();
      const { promise: fromWeb, resolve } = Promise.withResolvers();
      Readable.fromWeb(stream).on("error", resolve).on("end", resolve).on("close", resolve).resume();
      expect({
        read: read === thrown,
        closed: closed === thrown,
        // Not the Streams standard: the consumer already got the error as a throw, so cancel() fulfills, as on every release.
        cancel: await stream.cancel().then(
          value => (value === undefined ? "fulfilled" : value),
          error => error,
        ),
        finished: (await new Promise(done => finished(stream, done))) === thrown,
        "Readable.fromWeb": (await fromWeb) === thrown,
        "tee()":
          (await stream
            .tee()[1]
            .getReader()
            .read()
            .catch(e => e)) === thrown,
      }).toEqual({
        read: true,
        closed: true,
        cancel: "fulfilled",
        finished: true,
        "Readable.fromWeb": true,
        "tee()": true,
      });
    });

    it("promise-returning consumers reject instead of throwing", async () => {
      const outcomes = {};
      for (const [name, consume] of Object.entries(promiseConsumers)) {
        let promise;
        try {
          promise = consume(makeStream());
        } catch (e) {
          outcomes[name] = `threw at the call: ${e.code ?? e.message}`;
          continue;
        }
        outcomes[name] = await promise.then(
          () => "resolved",
          error => error,
        );
      }
      expect(outcomes).toEqual(Object.fromEntries(Object.keys(promiseConsumers).map(name => [name, expected])));
    });

    it("pipeTo() aborts its destination unless preventAbort, and leaves the stream errored", async () => {
      async function pipe(options) {
        const stream = makeStream();
        const written = [];
        const aborts = [];
        const destination = new WritableStream({
          write(chunk) {
            written.push(chunk);
          },
          abort(reason) {
            aborts.push(reason);
          },
        });
        const error = await stream.pipeTo(destination, options).catch(e => e);
        // Only a destination that was not aborted takes a later write.
        const later = await destination
          .getWriter()
          .write("footer")
          .then(
            () => "written",
            e => (e === error ? "rejects with the open error" : e),
          );
        // Read only from an errored stream: a stream that the failed open left readable never settles this read.
        const read = isErrored(stream)
          ? await stream
              .getReader()
              .read()
              .catch(e => e)
          : "not errored";
        return { error, aborted: aborts.length === 1 && aborts[0] === error, later, written, read: read === error };
      }
      expect({ default: await pipe(), preventAbort: await pipe({ preventAbort: true }) }).toEqual({
        default: { error: expected, aborted: true, later: "rejects with the open error", written: [], read: true },
        preventAbort: { error: expected, aborted: false, later: "written", written: ["footer"], read: true },
      });
    });

    it("pipeTo() waits for the destination's abort(), and errors the readable side of a TransformStream", async () => {
      // The Streams standard: the pipe settles after abort(), with the reason of an abort() that fails.
      const rollback = new Error("rollback failed");
      const aborts = [];
      const failed = await makeStream()
        .pipeTo(
          new WritableStream({
            abort(reason) {
              aborts.push(reason);
              throw rollback;
            },
          }),
        )
        .catch(e => e);
      // A consumer of the readable side learns of the failure. Without the abort it waits for a chunk that never comes.
      const { readable, writable } = new TransformStream();
      const error = await makeStream()
        .pipeTo(writable)
        .catch(e => e);
      const read = isErrored(readable)
        ? await readable
            .getReader()
            .read()
            .catch(e => e)
        : "not errored";
      expect({ failed: failed === rollback, aborts, error, read: read === error }).toEqual({
        failed: true,
        aborts: [expected],
        error: expected,
        read: true,
      });
    });

    it("pipeTo() with an aborted signal rejects with its reason and leaves the stream errored", async () => {
      async function pipe(options) {
        const stream = makeStream();
        const reason = new Error("aborted before the pipe");
        const aborts = [];
        const destination = new WritableStream({
          abort(r) {
            aborts.push(r);
          },
        });
        const error = await stream.pipeTo(destination, { ...options, signal: AbortSignal.abort(reason) }).catch(e => e);
        // Read only from an errored stream: a stream that the failed open left readable never settles this read.
        const read = isErrored(stream)
          ? await stream
              .getReader()
              .read()
              .catch(e => e)
          : "not errored";
        return { reason: error === reason, aborts: aborts.map(r => r === reason), read };
      }
      expect({ default: await pipe(), preventAbort: await pipe({ preventAbort: true }) }).toEqual({
        default: { reason: true, aborts: [true], read: expected },
        preventAbort: { reason: true, aborts: [], read: expected },
      });
    });
  });

  // clone() and the Request copy tee a body whose file is not a regular file, and tee() starts the stream.
  // POSIX only, as the directory source above.
  it.skipIf(isWindows)("a clone of a Response or a Request over a directory stream throws and errors it", () => {
    const request = stream => new Request("http://example.com/", { method: "POST", body: stream });
    const copies = {
      "Response.clone()": stream => new Response(stream).clone(),
      "Request.clone()": stream => request(stream).clone(),
      "new Request(request)": stream => new Request(request(stream)),
    };
    const outcomes = {};
    for (const [name, copy] of Object.entries(copies)) {
      const stream = file(import.meta.dir).stream();
      let thrown;
      try {
        copy(stream);
      } catch (e) {
        thrown = e;
      }
      outcomes[name] = { thrown, errored: isErrored(stream), locked: stream.locked };
    }
    const eisdir = expect.objectContaining({ code: "EISDIR", syscall: "fstat" });
    expect(outcomes).toEqual(
      Object.fromEntries(Object.keys(copies).map(name => [name, { thrown: eisdir, errored: true, locked: false }])),
    );
  });

  // The first consumer already got the error as a throw, so the cancel() in its cleanup fulfills.
  // A stream that failed in another way still rejects: cancel() fulfills only after a failed start.
  it("cancel() fulfills after the failed start, and only then", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { addAbortSignal } = require("node:stream");
          const unhandled = [];
          process.on("unhandledRejection", error => unhandled.push(error.code ?? error.message));
          const missing = () => Bun.file(${JSON.stringify(missing)}).stream();

          const stream = missing();
          try {
            stream.getReader();
          } catch {
            stream.cancel();
          }
          const chained = missing();
          try {
            chained.tee();
          } catch {
            chained.cancel().then(() => {});
          }
          const text = missing();
          await text.text().catch(() => {});
          text.cancel();

          new ReadableStream({
            start(controller) {
              controller.error(new Error("own source"));
            },
          }).cancel();
          // Errored before its first use: the file never opens, so this is not a failed start.
          const aborted = missing();
          addAbortSignal(AbortSignal.abort(), aborted);
          aborted.getReader().releaseLock();
          aborted.cancel();

          await new Promise(resolve => setImmediate(resolve));
          console.log(JSON.stringify(unhandled));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify(["own source", "ABORT_ERR"]),
      stderr: "",
      exitCode: 0,
    });
  });
});

it("ReadableStream for empty blob closes immediately", async () => {
  var blob = new Blob([]);
  var stream = blob.stream();
  const chunks = [];
  var reader = stream.getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    chunks.push(chunk.value);
  }

  expect(chunks.length).toBe(0);
});

it("ReadableStream for empty file closes immediately", async () => {
  const emptyFile = join(tmpdirSync(), "empty");
  writeFileSync(emptyFile, "");
  var blob = file(emptyFile);
  var stream;
  try {
    stream = blob.stream();
  } catch (e) {
    console.error(e.stack);
  }
  const chunks = [];
  var reader = stream.getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    chunks.push(chunk.value);
  }

  expect(chunks.length).toBe(0);
});

it("ReadableStream errors the stream on pull rejection", async () => {
  let stream = new ReadableStream({
    pull(controller) {
      return Promise.reject("pull rejected");
    },
  });

  let reader = stream.getReader();
  let closed = reader.closed.catch(err => `closed: ${err}`);
  let read = reader.read().catch(err => `read: ${err}`);
  expect(await Promise.race([closed, read])).toBe("closed: pull rejected");
  expect(await read).toBe("read: pull rejected");
});

it("ReadableStream rejects pending reads when the lock is released", async () => {
  let { resolve, promise } = Promise.withResolvers();
  let stream = new ReadableStream({
    async pull(controller) {
      controller.enqueue("123");
      await promise;
      controller.enqueue("456");
      controller.close();
    },
  });

  let reader = stream.getReader();
  expect((await reader.read()).value).toBe("123");

  let read = reader.read();
  reader.releaseLock();
  // Released locks reject pending reads and `closed` with a TypeError (WHATWG),
  // carrying Node's ERR_INVALID_STATE code and messages (node compatibility).
  await expect(read).rejects.toThrow(
    expect.objectContaining({
      name: "TypeError",
      code: "ERR_INVALID_STATE",
      message: "Invalid state: Releasing reader",
    }),
  );
  await expect(reader.closed).rejects.toThrow(
    expect.objectContaining({
      name: "TypeError",
      code: "ERR_INVALID_STATE",
      message: "Invalid state: Reader released",
    }),
  );

  resolve();

  reader = stream.getReader();
  expect((await reader.read()).value).toBe("456");
});

it.concurrent.each([undefined, "byob"])("releaseLock() only makes the error of `closed` (mode %p)", async mode => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const stream = new ReadableStream({ type: "bytes" });
      for (let i = 0; i < 10; i++) stream.getReader({ mode: ${JSON.stringify(mode)} }).releaseLock();
      console.log(require("bun:jsc").heapStats().objectTypeCounts.Error);`,
    ],
    env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1", BUN_JSC_useGC: "0" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "10\n", stderr: "", exitCode: 0 });
});

// A locked stream fails these with a TypeError (WHATWG) that carries Node's
// ERR_INVALID_STATE code and message (node compatibility).
const invalidState = message => expect.objectContaining({ name: "TypeError", code: "ERR_INVALID_STATE", message });

it("a locked ReadableStream fails cancel, pipeTo, pipeThrough, tee and getReader with ERR_INVALID_STATE", async () => {
  const stream = new ReadableStream();
  stream.getReader();

  await expect(stream.cancel()).rejects.toThrow(invalidState("Invalid state: ReadableStream is locked"));
  await expect(stream.pipeTo(new WritableStream())).rejects.toThrow(
    invalidState("Invalid state: The ReadableStream is locked"),
  );
  expect(() => stream.pipeThrough(new TransformStream())).toThrow(
    invalidState("Invalid state: The ReadableStream is locked"),
  );
  expect(() => stream.tee()).toThrow(invalidState("Invalid state: ReadableStream is locked"));
  expect(() => stream.getReader()).toThrow(invalidState("Invalid state: ReadableStream is locked"));
});

it("pipeTo and pipeThrough into a locked WritableStream fail with ERR_INVALID_STATE", async () => {
  const destination = new WritableStream();
  destination.getWriter();

  await expect(new ReadableStream().pipeTo(destination)).rejects.toThrow(
    invalidState("Invalid state: The WritableStream is locked"),
  );
  expect(() => new ReadableStream().pipeThrough({ readable: new ReadableStream(), writable: destination })).toThrow(
    invalidState("Invalid state: The WritableStream is locked"),
  );
});

it("new Response(stream).arrayBuffer() (bytes)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });
  const buffer = await new Response(stream).arrayBuffer();
  expect(new TextDecoder().decode(buffer)).toBe("abdefgh");
});

it("new Response(stream).arrayBuffer() (default)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
  });
  const buffer = await new Response(stream).arrayBuffer();
  expect(new TextDecoder().decode(buffer)).toBe("abdefgh");
});

it("new Response(stream).arrayBuffer() (direct)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      controller.write(chunk);
      controller.close();
    },
    cancel() {},
    type: "direct",
  });
  const buffer = await new Response(stream).arrayBuffer();
  expect(new TextDecoder().decode(new Uint8Array(buffer))).toBe("abdefgh");
});

it("new Response(stream).bytes() (bytes)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });
  const buffer = await new Response(stream).bytes();
  expect(new TextDecoder().decode(buffer)).toBe("abdefgh");
});

it("new Response(stream).bytes() (default)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
  });
  const buffer = await new Response(stream).bytes();
  expect(new TextDecoder().decode(buffer)).toBe("abdefgh");
});

it("new Response(stream).bytes() (direct)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      controller.write(chunk);
      controller.close();
    },
    cancel() {},
    type: "direct",
  });
  const buffer = await new Response(stream).bytes();
  expect(new TextDecoder().decode(buffer)).toBe("abdefgh");
});

it("new Response(stream).text() (bytes)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });
  const text = await new Response(stream).text();
  expect(text).toBe("abdefgh");
});

it("new Response(stream).text() (default)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
  });
  const text = await new Response(stream).text();
  expect(text).toBe("abdefgh");
});

it("new Response(stream).text() (direct)", async () => {
  var queue = [Buffer.from("abdefgh")];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      controller.write(chunk);
      controller.close();
    },
    cancel() {},
    type: "direct",
  });
  const text = await new Response(stream).text();
  expect(text).toBe("abdefgh");
});

it("new Response(stream).json() (bytes)", async () => {
  var queue = [Buffer.from(JSON.stringify({ hello: true }))];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });
  const json = await new Response(stream).json();
  expect(json.hello).toBe(true);
});

it("new Response(stream).json() (default)", async () => {
  var queue = [Buffer.from(JSON.stringify({ hello: true }))];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
  });
  const json = await new Response(stream).json();
  expect(json.hello).toBe(true);
});

it("new Response(stream).json() (direct)", async () => {
  var queue = [Buffer.from(JSON.stringify({ hello: true }))];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      controller.write(chunk);
      controller.close();
    },
    cancel() {},
    type: "direct",
  });
  const json = await new Response(stream).json();
  expect(json.hello).toBe(true);
});

it("new Response(stream).blob() (bytes)", async () => {
  var queue = [Buffer.from(JSON.stringify({ hello: true }))];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
    type: "bytes",
  });
  const response = new Response(stream);
  const blob = await response.blob();
  expect(await blob.text()).toBe('{"hello":true}');
});

it("new Response(stream).blob() (default)", async () => {
  var queue = [Buffer.from(JSON.stringify({ hello: true }))];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      if (chunk) {
        controller.enqueue(chunk);
      } else {
        controller.close();
      }
    },
    cancel() {},
  });
  const response = new Response(stream);
  const blob = await response.blob();
  expect(await blob.text()).toBe('{"hello":true}');
});

it("new Response(stream).blob() (direct)", async () => {
  var queue = [Buffer.from(JSON.stringify({ hello: true }))];
  var stream = new ReadableStream({
    pull(controller) {
      var chunk = queue.shift();
      controller.write(chunk);
      controller.close();
    },
    cancel() {},
    type: "direct",
  });
  const response = new Response(stream);
  const blob = await response.blob();
  expect(await blob.text()).toBe('{"hello":true}');
});

it("Blob.stream(undefined) does not crash", () => {
  var blob = new Blob(["abdefgh"]);
  var stream = blob.stream(undefined);
  expect(stream instanceof ReadableStream).toBeTrue();
  stream = blob.stream(null);
  expect(stream instanceof ReadableStream).toBeTrue();
});

it("Blob.stream() -> new Response(stream).text()", async () => {
  var blob = new Blob(["abdefgh"]);
  var stream = blob.stream();
  const text = await new Response(stream).text();
  expect(text).toBe("abdefgh");
});

// A reader pulls the bytes of a blob into a buffer no larger than what the blob has left. What it
// reads is what it read out of a larger one.
describe("a stream over bytes in memory", () => {
  const MB = 1024 * 1024;
  // The first chunk holds at most this much.
  const FIRST_CHUNK = 16384;
  // A period of 37 bytes, which no chunk size here is a multiple of, so that a chunk at the wrong offset shows.
  const bytesOf = size => Buffer.alloc(size, "0123456789abcdefghijklmnopqrstuvwxyz_");
  const sources = {
    "Response.body": bytes => new Response(bytes).body,
    "Request.body": bytes => new Request("http://localhost/", { method: "POST", body: bytes }).body,
    "Blob.stream()": bytes => new Blob([bytes]).stream(),
    "Blob.slice().stream()": bytes => new Blob(["abc", bytes, "def"]).slice(3, 3 + bytes.length).stream(),
  };
  const sizes = [1, 100, FIRST_CHUNK - 1, FIRST_CHUNK, FIRST_CHUNK + 1, 3 * FIRST_CHUNK, 300_000];
  const cases = Object.keys(sources).flatMap(source => sizes.map(size => [source, size]));

  async function chunksOf(stream) {
    const reader = stream.getReader();
    const chunks = [];
    for (let result = await reader.read(); !result.done; result = await reader.read()) chunks.push(result.value);
    await reader.closed;
    return chunks;
  }

  test.each(cases)("%s of %d bytes is its first 16384 bytes, then the rest", async (source, size) => {
    const bytes = bytesOf(size);
    const chunks = await chunksOf(sources[source](bytes));
    expect({
      sizes: chunks.map(chunk => chunk.byteLength),
      content: Buffer.concat(chunks).equals(bytes),
    }).toEqual({
      sizes: size <= FIRST_CHUNK ? [size] : [FIRST_CHUNK, size - FIRST_CHUNK],
      content: true,
    });
  });

  // The buffer starts at 256 KiB, or at the chunk size asked for when that is more, doubles once when a pull
  // fills it, and holds 2 MiB at most.
  test.each([
    [300_000, 1000, [16384, 262144, 21472]],
    [300_000, MB, [16384, 283616]],
    [16384 + 262144, 1000, [16384, 262144]],
    [16384 + 262144 + 1, 1000, [16384, 262144, 1]],
    [3 * MB, undefined, [16384, 2097152, 1032192]],
    [3 * MB, 1000, [16384, 262144, 524288, 524288, 524288, 524288, 524288, 245760]],
    [3 * MB, MB, [16384, 1048576, 2080768]],
    [5 * MB + 7, 4 * MB, [16384, 2097152, 2097152, 1032199]],
  ])("a Blob of %d bytes .stream(%p) reads as the chunks it always did", async (size, chunkSize, expected) => {
    const bytes = bytesOf(size);
    const chunks = await chunksOf(new Blob([bytes]).stream(chunkSize));
    expect({
      sizes: chunks.map(chunk => chunk.byteLength),
      // A chunk is a buffer of its own, not a view of a larger one.
      whole: chunks.every(chunk => chunk.byteOffset === 0 && chunk.buffer.byteLength === chunk.byteLength),
      content: Buffer.concat(chunks).equals(bytes),
    }).toEqual({ sizes: expected, whole: true, content: true });
  });

  test.each(cases)("%s of %d bytes gives the same bytes to every consumer", async (source, size) => {
    const bytes = bytesOf(size);
    const stream = () => sources[source](bytes);
    const iterated = [];
    for await (const chunk of stream()) iterated.push(chunk);
    const [left, right] = stream().tee();
    const piped = [];
    await stream().pipeTo(new WritableStream({ write: chunk => void piped.push(chunk) }));
    const cancelled = stream().getReader();
    await cancelled.read();
    await cancelled.cancel();
    expect({
      iterated: Buffer.concat(iterated).equals(bytes),
      response: Buffer.from(await new Response(stream()).arrayBuffer()).equals(bytes),
      tee: [
        Buffer.from(await new Response(left).bytes()).equals(bytes),
        Buffer.from(await new Response(right).bytes()).equals(bytes),
      ],
      piped: Buffer.concat(piped).equals(bytes),
      afterCancel: await cancelled.read(),
    }).toEqual({
      iterated: true,
      response: true,
      tee: [true, true],
      piped: true,
      afterCancel: { done: true, value: undefined },
    });
  });

  // The string, its copy in the Response, and no 256 KiB buffer on top. An ASAN build does not allocate through mimalloc.
  test.skipIf(isASAN).concurrent.each([100, 100_000])(
    "reading a body of %d bytes asks the allocator for little more than the body",
    async size => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const { heapStats } = require("bun:jsc");
           const body = Buffer.alloc(${size}, "a").toString();
           async function read() {
             const reader = new Response(body).body.getReader();
             for (let result = await reader.read(); !result.done; result = await reader.read());
           }
           await read();
           const before = heapStats().mimalloc.malloc_requested;
           for (let i = 0; i < 50; i++) await read();
           console.log(Math.round((heapStats().mimalloc.malloc_requested - before) / 50));`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(Number(stdout)).toBeLessThan(2 * size + 64 * 1024);
      expect(exitCode).toBe(0);
    },
  );
});

it("Bun.file().stream() of a small file does not double-close the controller", async () => {
  // When the first pull returns data + EOF synchronously, both the native onClose
  // callback and the pull-result handler enqueue callClose for the same controller.
  // The second callClose must be a no-op rather than throwing ERR_INVALID_STATE
  // through reportError → process.on("uncaughtException").
  using dir = tempDir("file-stream-double-close", { "x.txt": "x" });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.on("uncaughtException", e => {
         console.log(e?.code ?? e?.name, e?.message);
         process.exitCode = 1;
       });
       Bun.file(process.argv[1]).stream().getReader().releaseLock();`,
      join(String(dir), "x.txt"),
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("");
  expect(exitCode).toBe(0);
});

it("Bun.file().stream() read text from large file", async () => {
  // Guard against reading the same repeating chunks
  // There were bugs previously where the stream would
  // repeat the same chunk over and over again
  // Debug+ASAN makes the ~260k SHA1 calls below ~50x slower; 1MB still spans
  // multiple stream chunks so the repeating-chunk guard holds.
  const targetSize = 1024 * 1024 * (isDebug || isASAN ? 1 : 10);
  var sink = new ArrayBufferSink();
  sink.start({ highWaterMark: targetSize });
  var written = 0;
  var i = 0;
  while (written < targetSize) {
    written += sink.write(Bun.SHA1.hash((i++).toString(10), "hex"));
  }
  const hugely = Buffer.from(sink.end()).toString();
  const tmpfile = join(realpathSync(tmpdirSync()), "bun-streams-test.txt");
  writeFileSync(tmpfile, hugely);
  try {
    const chunks = [];
    for await (const chunk of Bun.file(tmpfile).stream()) {
      chunks.push(chunk);
    }
    const output = Buffer.concat(chunks).toString();
    expect(output).toHaveLength(hugely.length);
    expect(output).toBe(hugely);
  } finally {
    unlinkSync(tmpfile);
  }
});

// A file is read synchronously inside the stream's pull, so a failing
// read(2) arrives with no pending read to reject.
describe("Bun.file().stream() surfaces read() errors", () => {
  // read(2) on /proc/self/mem fails with EIO: nothing is mapped at address 0.
  const eioPath = "/proc/self/mem";
  const itEIO = isLinux ? it : it.skip;

  async function expectReadError(promise, code) {
    const err = await promise.then(
      () => null,
      e => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe(code);
    return err;
  }

  itEIO("for await rejects with the read error", async () => {
    const chunks = [];
    await expectReadError(
      (async () => {
        for await (const chunk of Bun.file(eioPath).stream()) chunks.push(chunk);
      })(),
      "EIO",
    );
    expect(chunks).toHaveLength(0);
  });

  itEIO("getReader().read() rejects with the read error", async () => {
    await expectReadError(Bun.file(eioPath).stream().getReader().read(), "EIO");
  });

  itEIO("pipeTo() rejects with the read error", async () => {
    await expectReadError(
      Bun.file(eioPath)
        .stream()
        .pipeTo(new WritableStream({ write() {} })),
      "EIO",
    );
  });

  itEIO("Bun.file().text() reports the same read error", async () => {
    const err = await expectReadError(Bun.file(eioPath).text(), "EIO");
    expect(err.syscall).toBe("read");
  });

  it("a stream over a write-only fd rejects with EBADF", async () => {
    using dir = tempDir("file-stream-read-error", { "x.bin": "hello" });
    const fd = openSync(join(String(dir), "x.bin"), "w");
    try {
      await expectReadError(Bun.file(fd).stream().getReader().read(), "EBADF");
    } finally {
      closeSync(fd);
    }
  });

  // A pollable fd (here a non-blocking pty master, as node-pty sets it up) is
  // read when its poll fires. A read error must release that poll, or the
  // process never exits. The slave hangup fails the master read with EIO on
  // Linux and ends it on macOS.
  it.skipIf(isWindows)("a read error on a pollable fd releases the poll so the process can exit", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const { CString, dlopen } = require("bun:ffi");
        const { closeSync, constants, openSync, writeSync } = require("node:fs");
        const arch = process.arch === "x64" ? "x86_64" : process.arch === "arm64" ? "aarch64" : process.arch;
        const candidates = process.platform === "darwin" ? ["libSystem.B.dylib"] : ["libc.so.6", "libc.musl-" + arch + ".so.1"];
        let libc, lastError;
        for (const lib of candidates) {
          try {
            libc = dlopen(lib, {
              posix_openpt: { args: ["int"], returns: "int" },
              grantpt: { args: ["int"], returns: "int" },
              unlockpt: { args: ["int"], returns: "int" },
              ptsname: { args: ["int"], returns: "ptr" },
            }).symbols;
            break;
          } catch (err) {
            lastError = err;
          }
        }
        if (!libc) throw lastError;
        const master = libc.posix_openpt(constants.O_RDWR | constants.O_NOCTTY | constants.O_NONBLOCK);
        if (master < 0 || libc.grantpt(master) !== 0 || libc.unlockpt(master) !== 0) throw new Error("pty setup failed");
        const slave = openSync(new CString(libc.ptsname(master)).toString(), constants.O_RDWR | constants.O_NOCTTY);
        const reader = Bun.file(master).stream().getReader();
        writeSync(slave, "x");
        const first = await reader.read();
        console.log("first", Buffer.from(first.value).toString());
        // This read finds no data and waits on the poll. The hangup fires it.
        const pending = reader.read();
        closeSync(slave);
        const result = await pending.then(r => (r.done ? "done" : "data"), e => e.code);
        console.log("settled", result);
        `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toMatch(/^first x\nsettled (EIO|done)\n$/);
    expect(exitCode).toBe(0);
  });
});

// Each read returns at most 256 KiB, so the first read doesn't drain everything the closed peer sent.
it.skipIf(!isLinux)(
  "Bun.write(file, stream) writes every byte when the peer hung up with more than one read's worth buffered",
  async () => {
    const { dlopen, ptr } = require("bun:ffi");
    const libc = dlopen(libcPathForDlopen(), {
      socketpair: { args: ["i32", "i32", "i32", "ptr"], returns: "i32" },
      setsockopt: { args: ["i32", "i32", "i32", "ptr", "u32"], returns: "i32" },
      send: { args: ["i32", "ptr", "usize", "i32"], returns: "i64" },
    }).symbols;
    const [AF_UNIX, SOCK_STREAM, SOL_SOCKET, SO_SNDBUF, MSG_DONTWAIT] = [1, 1, 1, 7, 0x40];
    const fds = new Int32Array(2);
    expect(libc.socketpair(AF_UNIX, SOCK_STREAM, 0, ptr(fds))).toBe(0);
    const [source, peer] = fds;
    using dir = tempDir("native-sink-hung-up", {});
    const out = join(String(dir), "out.bin");
    const body = Buffer.alloc(270_000, "0123456789abcdefghijklmnopqrstuvwxyz");
    try {
      libc.setsockopt(peer, SOL_SOCKET, SO_SNDBUF, ptr(new Int32Array([212_992])), 4);
      expect(Number(libc.send(peer, ptr(body), body.length, MSG_DONTWAIT))).toBe(body.length);
    } finally {
      closeSync(peer);
    }
    try {
      expect(await Bun.write(out, Bun.file(source).stream())).toBe(body.length);
    } finally {
      closeSync(source);
    }
    expect(readFileSync(out).equals(body)).toBe(true);
  },
);

it("fs.createReadStream(filename) should be able to break inside async loop", async () => {
  for (let i = 0; i < 10; i++) {
    const fileStream = createReadStream(join(import.meta.dir, "..", "fetch", "fixture.png"));
    for await (const chunk of fileStream) {
      expect(chunk).toBeDefined();
      break;
    }
    expect(true).toBe(true);
  }
});

it("pipeTo doesn't cause unhandled rejections on readable errors", async () => {
  // https://github.com/WebKit/WebKit/blob/3a75b5d2de94aa396a99b454ac47f3be9e0dc726/LayoutTests/streams/pipeTo-unhandled-promise.html
  let unhandledRejectionCaught = false;

  const catchUnhandledRejection = () => {
    unhandledRejectionCaught = true;
  };
  process.on("unhandledRejection", catchUnhandledRejection);

  const writable = new WritableStream();
  const readable = new ReadableStream({ start: c => c.error("error") });
  readable.pipeTo(writable).catch(() => {});

  await Bun.sleep(15);

  process.off("unhandledRejection", catchUnhandledRejection);

  expect(unhandledRejectionCaught).toBe(false);
});

it("pipeThrough doesn't cause unhandled rejections on readable errors", async () => {
  let unhandledRejectionCaught = false;

  const catchUnhandledRejection = () => {
    unhandledRejectionCaught = true;
  };
  process.on("unhandledRejection", catchUnhandledRejection);

  const readable = new ReadableStream({ start: c => c.error("error") });
  const ts = new TransformStream();
  readable.pipeThrough(ts);

  await Bun.sleep(15);

  process.off("unhandledRejection", catchUnhandledRejection);

  expect(unhandledRejectionCaught).toBe(false);
});

it("Handles exception during ReadableStream creation from Response.body", async () => {
  const dir = tmpdirSync();
  const testFile = join(dir, "test-fixture.js");
  writeFileSync(
    testFile,
    `
function recursiveFunction() {
  const url = new URL("https://example.com/path");
  const response = new Response("test");

  // Access Response.body which creates a ReadableStream
  const body = response.body;

  // Set up infinite recursion via URL.pathname setter
  url[Symbol.toPrimitive] = recursiveFunction;
  try {
    url.pathname = url; // Triggers toString() → toPrimitive → recursiveFunction()
  } catch (e) {
    // Stack overflow expected
    if (e instanceof RangeError || e.message?.includes("stack")) {
      process.exit(0);
    }
    throw e;
  }
}
recursiveFunction();
`,
  );

  await using proc = Bun.spawn({
    cmd: [bunExe(), testFile],
    env: bunEnv,
    cwd: dir,
    stderr: "pipe",
  });

  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(exitCode).toBe(0);
});

it("handles exceptions during empty stream creation", () => {
  expect(() => {
    // Only the unwind frames nearest the stack limit exercise the
    // ReadableStream__empty exception path this test covers; the remaining
    // thousands of frames re-run the trivially-succeeding case and push
    // debug+ASAN past the per-test timeout.
    let unwound = 0;
    function foo() {
      try {
        foo();
      } catch (e) {}
      if (unwound++ > 256) return;
      const v8 = new Blob();
      v8.stream();
    }
    foo();
    throw new Error("not stack overflow");
  }).toThrow("not stack overflow");
});

it("auto-allocated byte stream chunks are zero-filled before being exposed to the source", async () => {
  const CHUNK_SIZE = 4096;

  // Populate the allocator's free lists with same-sized blocks full of a
  // non-zero pattern so a recycled, non-zeroed allocation would be visible.
  for (let i = 0; i < 256; i++) {
    new Uint8Array(CHUNK_SIZE).fill(0xaa);
  }
  Bun.gc(true);

  let nonZeroIndex = -1;
  const stream = new ReadableStream({
    type: "bytes",
    autoAllocateChunkSize: CHUNK_SIZE,
    pull(controller) {
      const request = controller.byobRequest;
      if (!request) return;
      const view = request.view;
      // Per the Streams spec the auto-allocated chunk is `new
      // ArrayBuffer(autoAllocateChunkSize)`, which is zero-filled. A source
      // that under-writes and over-reports must hand the reader zeros, not
      // recycled heap contents.
      for (let i = 0; i < view.byteLength; i++) {
        if (view[i] !== 0) {
          nonZeroIndex = i;
          break;
        }
      }
      view[0] = 1;
      request.respond(view.byteLength);
    },
  });

  const reader = stream.getReader();
  const { done, value } = await reader.read();
  expect(done).toBe(false);
  expect(nonZeroIndex).toBe(-1);
  expect(value.byteLength).toBe(CHUNK_SIZE);
  // The byte the source actually wrote survives...
  expect(value[0]).toBe(1);
  // ...and every byte it did not write is zero.
  expect(value.subarray(1).every(b => b === 0)).toBe(true);
  reader.cancel();
});

it("ReadableStream BYOB read pending at close() + respond(0) returns a zero-length view of the caller's buffer", async () => {
  // Spec EOF pattern for byte sources: controller.close() leaves the pending
  // BYOB read unsettled; byobRequest.respond(0) then resolves it with a
  // zero-length view over the caller's (transferred) buffer, returning the
  // buffer for reuse. Only cancel() resolves pending reads with undefined.
  let ctrl;
  const rs = new ReadableStream({
    type: "bytes",
    start(c) {
      ctrl = c;
    },
  });
  const reader = rs.getReader({ mode: "byob" });
  const pending = reader.read(new Uint8Array(new ArrayBuffer(16)));
  ctrl.close();
  ctrl.byobRequest.respond(0);
  const { value, done } = await pending;
  expect(done).toBe(true);
  expect(value).toBeInstanceOf(Uint8Array);
  expect(value.byteLength).toBe(0);
  // The caller's 16-byte buffer comes back (transferred) for reuse.
  expect(value.buffer.byteLength).toBe(16);
  await reader.closed;
});

it("ReadableStream BYOB read pending at cancel() resolves with undefined", async () => {
  // Spec (ReadableStreamCancel step 6): pending readIntoRequests get their
  // close steps with undefined - { value: undefined, done: true }.
  const rs = new ReadableStream({
    type: "bytes",
    start() {},
  });
  const reader = rs.getReader({ mode: "byob" });
  const pending = reader.read(new Uint8Array(16));
  await reader.cancel("bye");
  const { value, done } = await pending;
  expect(done).toBe(true);
  expect(value).toBeUndefined();
  await reader.closed;
});

describe("pipeTo from a byte source", () => {
  it("delivers the enqueued chunks and resolves", async () => {
    const rs = new ReadableStream({
      type: "bytes",
      start(c) {
        c.enqueue(new Uint8Array([1, 2, 3]));
        c.enqueue(new Uint8Array([4, 5]));
        c.close();
      },
    });
    const chunks = [];
    await rs.pipeTo(
      new WritableStream({
        write(chunk) {
          chunks.push(Array.from(chunk));
        },
      }),
    );
    expect(chunks).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
  });

  it("pipeThrough an identity TransformStream forwards the chunks", async () => {
    const rs = new ReadableStream({
      type: "bytes",
      start(c) {
        c.enqueue(new Uint8Array([1, 2, 3]));
        c.enqueue(new Uint8Array([4, 5]));
        c.close();
      },
    });
    const reader = rs.pipeThrough(new TransformStream()).getReader();
    const chunks = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(Array.from(value));
    }
    expect(chunks).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
  });

  it("a pull-based byte source responding via byobRequest delivers its bytes", async () => {
    let written = 0;
    const rs = new ReadableStream({
      type: "bytes",
      autoAllocateChunkSize: 4,
      pull(controller) {
        if (written >= 8) {
          controller.close();
          return;
        }
        const view = controller.byobRequest.view;
        // respond() detaches `view`'s buffer, so its byteLength reads 0 afterwards.
        const byteLength = view.byteLength;
        for (let i = 0; i < byteLength; i++) {
          view[i] = written + i;
        }
        controller.byobRequest?.respond(byteLength);
        written += byteLength;
      },
    });
    const received = [];
    await rs.pipeTo(
      new WritableStream({
        write(chunk) {
          received.push(...chunk);
        },
      }),
    );
    expect(received).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("preventClose: false closes the destination when the byte source closes", async () => {
    const rs = new ReadableStream({
      type: "bytes",
      start(c) {
        c.enqueue(new Uint8Array([9]));
        c.close();
      },
    });
    const chunks = [];
    let closed = false;
    await rs.pipeTo(
      new WritableStream({
        write(chunk) {
          chunks.push(Array.from(chunk));
        },
        close() {
          closed = true;
        },
      }),
      { preventClose: false },
    );
    expect(chunks).toEqual([[9]]);
    expect(closed).toBe(true);
  });
});

// Async stack frames on stream errors created inside native reactions (no JS frames of
// their own): the `for await` and `pipeTo` awaiters must get the awaiting function's frames.
function serveStalledBody() {
  // One flushed chunk, then the body stalls until the test releases it (a pull left
  // parked at process exit would leave the aborted request's native sink alive).
  const { promise: parked, resolve: unpark } = Promise.withResolvers();
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch() {
      return new Response(
        new ReadableStream({
          type: "direct",
          async pull(c) {
            c.write("part1");
            await c.flush();
            await parked;
            c.end();
          },
        }),
        { headers: { "Content-Length": "100000" } },
      );
    },
  });
  return { server, unpark };
}

test("for await over a stream that errors natively includes async stack frames", async () => {
  const { server, unpark } = serveStalledBody();
  async function level2() {
    const res = await fetch(server.url);
    const iterator = res.body[Symbol.asyncIterator]();
    await iterator.next();
    // The connection dies while the loop below is awaiting the next chunk, so the
    // error is created from a native callback with no JavaScript frames of its own.
    server.stop(true);
    while (!(await iterator.next()).done) {}
  }
  async function level1() {
    await level2();
  }
  let caught;
  try {
    await level1();
  } catch (e) {
    caught = e;
  } finally {
    unpark();
    await Bun.sleep(0);
    server.stop(true);
  }
  expect(caught).toBeDefined();
  expect(caught.stack).toContain("at async level2");
  expect(caught.stack).toContain("at async level1");
});

test("pipeTo from a stream that errors natively includes async stack frames", async () => {
  const { server, unpark } = serveStalledBody();
  async function level2() {
    const res = await fetch(server.url);
    await res.body.pipeTo(
      new WritableStream({
        write() {
          server.stop(true);
        },
      }),
    );
  }
  async function level1() {
    await level2();
  }
  let caught;
  try {
    await level1();
  } catch (e) {
    caught = e;
  } finally {
    unpark();
    await Bun.sleep(0);
    server.stop(true);
  }
  expect(caught).toBeDefined();
  expect(caught.stack).toContain("at async level2");
  expect(caught.stack).toContain("at async level1");
});

// https://github.com/oven-sh/bun/issues/6860
describe("Bun.readableStreamTo* on an already used stream", () => {
  const consumers = [
    "readableStreamToText",
    "readableStreamToArrayBuffer",
    "readableStreamToBytes",
    "readableStreamToJSON",
    "readableStreamToArray",
    "readableStreamToBlob",
  ];
  const makeStream = () =>
    new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('"hello"'));
        c.close();
      },
    });

  for (const consumer of consumers) {
    test(`${consumer} rejects after the stream was consumed by a Bun helper`, async () => {
      const stream = makeStream();
      await Bun.readableStreamToText(stream);
      await expect(Bun[consumer](stream)).rejects.toThrow("ReadableStream has already been used");
    });
  }

  test("rejects after the stream was consumed through a reader", async () => {
    const stream = makeStream();
    const reader = stream.getReader();
    while (!(await reader.read()).done) {}
    reader.releaseLock();
    await expect(Bun.readableStreamToText(stream)).rejects.toThrow("ReadableStream has already been used");
  });

  test("rejects after the stream was cancelled", async () => {
    const stream = makeStream();
    await stream.cancel();
    await expect(Bun.readableStreamToArrayBuffer(stream)).rejects.toThrow("ReadableStream has already been used");
  });

  test("still reports a locked stream as locked", async () => {
    const stream = makeStream();
    const reader = stream.getReader();
    await expect(Bun.readableStreamToText(stream)).rejects.toThrow("ReadableStream is locked");
    reader.releaseLock();
  });

  test("new Response(stream) after consumption still throws", async () => {
    const stream = makeStream();
    await Bun.readableStreamToText(stream);
    expect(() => new Response(stream).arrayBuffer()).toThrow();
  });
});

// Text assembly past the string limit must throw a catchable out-of-memory error, never
// abort the process. The synthetic allocation limit makes the path testable without
// multi-gigabyte inputs; a subprocess isolates the lowered limit.
describe("text consumers reject strings over the string allocation limit", () => {
  const runInSubprocess = async source => {
    const script = `
      import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
      setSyntheticAllocationLimitForTesting(32 * 1024 * 1024);
      const big = "x".repeat(8 * 1024 * 1024);
      let caught;
      try {
        ${source}
      } catch (e) {
        caught = e;
      }
      if (!caught) throw new Error("expected an out-of-memory error");
      console.log(caught.message);
    `;
    const proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  };

  test("Bun.readableStreamToText", async () => {
    const { stdout, stderr, exitCode } = await runInSubprocess(`
      const stream = new ReadableStream({
        start(c) {
          for (let i = 0; i < 6; i++) c.enqueue(big);
          c.close();
        },
      });
      await Bun.readableStreamToText(stream);
    `);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "Out of memory", exitCode: 0 });
  });

  test("direct stream text sink", async () => {
    const { stdout, stderr, exitCode } = await runInSubprocess(`
      const stream = new ReadableStream({
        type: "direct",
        pull(c) {
          for (let i = 0; i < 6; i++) c.write(big);
          c.end();
        },
      });
      await Bun.readableStreamToText(stream);
    `);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "Out of memory", exitCode: 0 });
  });

  test("mixed string and binary chunks", async () => {
    const { stdout, stderr, exitCode } = await runInSubprocess(`
      const stream = new ReadableStream({
        start(c) {
          for (let i = 0; i < 6; i++) {
            c.enqueue(big);
            c.enqueue(new Uint8Array(1));
          }
          c.close();
        },
      });
      await Bun.readableStreamToText(stream);
    `);
    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "Out of memory", exitCode: 0 });
  });
});

// Script grows a stream queue by one entry per enqueue() or write(). A text consumer keeps one
// slot per binary chunk, and arrayBuffer() and bytes() keep one entry per chunk. A container
// that cannot grow must throw a catchable out-of-memory error, never abort the process. The
// real bounds need 67 million entries (1.1 GB) or more. The child runs with a 64 KiB synthetic
// allocation limit, which brings every bound down to a few thousand.
describe("script-sized stream containers throw when they cannot grow", () => {
  const LIMIT_BYTES = 64 * 1024;
  // A queue entry is 16 bytes. The queue's capacity is a power of two, one slot stays empty,
  // and one slot is kept for the WritableStream close sentinel.
  const MAX_QUEUED = LIMIT_BYTES / 16 - 2;
  // A piece is an 8-byte slot.
  const MAX_PIECES = LIMIT_BYTES / 8;
  const outOfMemory = "RangeError: Out of memory";

  const runInSubprocess = async source => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `const describeError = e => e.name + ": " + e.message;\n${source}`],
      env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(LIMIT_BYTES) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: JSON.parse(stdout || "null"), stderr, exitCode };
  };

  test.concurrent("ReadableStreamDefaultController.enqueue()", async () => {
    const result = await runInSubprocess(`
      let controller;
      const stream = new ReadableStream({ start(c) { controller = c; } }, { highWaterMark: Infinity });
      let queued = 0;
      let enqueueError = null;
      try {
        for (; queued < ${MAX_QUEUED} + 100; queued++) controller.enqueue(queued);
      } catch (e) {
        enqueueError = describeError(e);
      }
      // An enqueue that throws errors the stream, as the spec says.
      const readError = await stream.getReader().read().then(() => null, describeError);
      console.log(JSON.stringify({ queued, enqueueError, readError }));
    `);
    expect(result).toEqual({
      stdout: { queued: MAX_QUEUED, enqueueError: outOfMemory, readError: outOfMemory },
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("TransformStreamDefaultController.enqueue()", async () => {
    const result = await runInSubprocess(`
      let controller;
      const { readable } = new TransformStream({ start(c) { controller = c; } });
      let queued = 0;
      let enqueueError = null;
      try {
        for (; queued < ${MAX_QUEUED} + 100; queued++) controller.enqueue(queued);
      } catch (e) {
        enqueueError = describeError(e);
      }
      const readError = await readable.getReader().read().then(() => null, describeError);
      console.log(JSON.stringify({ queued, enqueueError, readError }));
    `);
    expect(result).toEqual({
      stdout: { queued: MAX_QUEUED, enqueueError: outOfMemory, readError: outOfMemory },
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("WritableStreamDefaultWriter.write()", async () => {
    const result = await runInSubprocess(`
      // start() settles in a microtask, so every write in a synchronous loop waits in the queue.
      const fill = (writer, count) => {
        const writes = [];
        for (let i = 0; i < count; i++) writes.push(writer.write(i).then(() => null, describeError));
        return writes;
      };
      const outcomes = async writes => [...new Set(await Promise.all(writes))];

      // A queue that is exactly full still takes the close sentinel, then drains.
      let fullSinkWrites = 0;
      const full = new WritableStream({ write() { fullSinkWrites++; } }).getWriter();
      const fullWrites = fill(full, ${MAX_QUEUED});
      const fullCloseError = await full.close().then(() => null, describeError);
      const fullOutcomes = await outcomes(fullWrites);

      // One write more than fits errors the stream: every pending write rejects, and no chunk
      // reaches the sink.
      let overSinkWrites = 0;
      const over = new WritableStream({ write() { overSinkWrites++; } }).getWriter();
      const overOutcomes = await outcomes(fill(over, ${MAX_QUEUED} + 1));

      console.log(JSON.stringify({ fullSinkWrites, fullCloseError, fullOutcomes, overSinkWrites, overOutcomes }));
    `);
    expect(result).toEqual({
      stdout: {
        fullSinkWrites: MAX_QUEUED,
        fullCloseError: null,
        fullOutcomes: [null],
        overSinkWrites: 0,
        overOutcomes: [outOfMemory],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("a direct stream's controller.write() under text()", async () => {
    const result = await runInSubprocess(`
      const chunk = new Uint8Array([97]);
      let written = 0;
      let writeError = null;
      const stream = new ReadableStream({
        type: "direct",
        pull(c) {
          try {
            for (; written < ${MAX_PIECES} + 100; written++) c.write(chunk);
          } catch (e) {
            writeError = describeError(e);
          }
          c.end();
        },
      });
      // The refused chunk is not stored. The text holds every chunk before it.
      const text = await stream.text();
      console.log(JSON.stringify({ written, writeError, length: text.length, allA: /^a*$/.test(text) }));
    `);
    expect(result).toEqual({
      stdout: { written: MAX_PIECES, writeError: outOfMemory, length: MAX_PIECES, allA: true },
      stderr: "",
      exitCode: 0,
    });
  });

  // A stream of `total` chunks: `first`, then `rest` again and again. pull() refills in batches,
  // because the queue itself holds at most MAX_QUEUED chunks here.
  const batchedStream = `
    const batchedStream = (total, first, rest) => {
      let sent = 0;
      return new ReadableStream({
        pull(c) {
          for (let i = 0; i < 1024 && sent < total; i++, sent++) c.enqueue(sent ? rest : first);
          if (sent === total) c.close();
        },
      });
    };
  `;

  test.concurrent("Bun.readableStreamToText() over binary chunks", async () => {
    const result = await runInSubprocess(`
      ${batchedStream}
      const chunk = new Uint8Array([97]);
      const consume = total => Bun.readableStreamToText(batchedStream(total, chunk, chunk)).then(text => text.length, describeError);
      console.log(JSON.stringify({ fits: await consume(${MAX_PIECES}), tooMany: await consume(${MAX_PIECES} + 1) }));
    `);
    expect(result).toEqual({
      stdout: { fits: MAX_PIECES, tooMany: outOfMemory },
      stderr: "",
      exitCode: 0,
    });
  });

  // A string chunk takes arrayBuffer() and bytes() off the all-binary path. The mixed path
  // keeps a 16-byte entry per chunk.
  describe.each(["readableStreamToArrayBuffer", "readableStreamToBytes"])(
    "Bun.%s() over string and binary chunks",
    consumer => {
      test.concurrent("throws when the chunk list cannot grow", async () => {
        const MAX_CHUNKS = LIMIT_BYTES / 16;
        const result = await runInSubprocess(`
          ${batchedStream}
          const chunk = new Uint8Array([97]);
          const consume = total => Bun.${consumer}(batchedStream(total, "a", chunk)).then(bytes => bytes.byteLength, describeError);
          console.log(JSON.stringify({ fits: await consume(${MAX_CHUNKS}), tooMany: await consume(${MAX_CHUNKS} + 1) }));
        `);
        expect(result).toEqual({
          stdout: { fits: MAX_CHUNKS, tooMany: outOfMemory },
          stderr: "",
          exitCode: 0,
        });
      });
    },
  );

  // A reader keeps one 8-byte slot per pending read() or read(view), and a byte stream keeps
  // one pull-into descriptor per pending read. A read that the deque refuses rejects, and the
  // stream stays readable: the reads before it still settle.
  const MAX_PENDING_READS = LIMIT_BYTES / 8 - 1;

  // Issues `count` reads, then one chunk. Reports how many reads rejected and why, and what
  // the first read resolved with.
  const pendingReads = `
    const pendingReads = async (stream, read, feed) => {
      const reader = read === "read(view)" ? stream.getReader({ mode: "byob" }) : stream.getReader();
      const reads = [];
      let rejected = 0;
      const errors = new Set();
      for (let i = 0; i < ${MAX_PENDING_READS} + 100; i++) {
        const view = new Uint8Array(1);
        const promise = read === "read(view)" ? reader.read(view) : reader.read();
        reads.push(promise);
        promise.then(
          () => {},
          e => {
            rejected++;
            errors.add(describeError(e));
            if (read === "read(view)") errors.add("view byteLength " + view.byteLength);
          },
        );
      }
      // A refused read rejects at once, so every rejection handler above runs before this tick.
      await Promise.resolve();
      feed();
      const first = await reads[0].then(r => ({ done: r.done, value: r.value && r.value.length }), describeError);
      return { rejected, errors: [...errors], first };
    };
  `;

  test.concurrent("ReadableStreamDefaultReader.read()", async () => {
    const result = await runInSubprocess(`
      ${pendingReads}
      let controller;
      const stream = new ReadableStream({ start(c) { controller = c; } });
      console.log(JSON.stringify(await pendingReads(stream, "read()", () => controller.enqueue("ab"))));
    `);
    expect(result).toEqual({
      stdout: { rejected: 100, errors: [outOfMemory], first: { done: false, value: 2 } },
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("ReadableStreamDefaultReader.read() on a byte stream with autoAllocateChunkSize", async () => {
    const result = await runInSubprocess(`
      ${pendingReads}
      let controller;
      const stream = new ReadableStream({ type: "bytes", autoAllocateChunkSize: 4, start(c) { controller = c; } });
      console.log(JSON.stringify(await pendingReads(stream, "read()", () => controller.enqueue(new Uint8Array(2)))));
    `);
    expect(result).toEqual({
      stdout: { rejected: 100, errors: [outOfMemory], first: { done: false, value: 2 } },
      stderr: "",
      exitCode: 0,
    });
  });

  // A refused read(view) keeps the caller's view: its buffer is not transferred.
  test.concurrent("ReadableStreamBYOBReader.read(view)", async () => {
    const result = await runInSubprocess(`
      ${pendingReads}
      let controller;
      const stream = new ReadableStream({ type: "bytes", start(c) { controller = c; } });
      console.log(JSON.stringify(await pendingReads(stream, "read(view)", () => controller.enqueue(new Uint8Array(1)))));
    `);
    expect(result).toEqual({
      stdout: { rejected: 100, errors: [outOfMemory, "view byteLength 1"], first: { done: false, value: 1 } },
      stderr: "",
      exitCode: 0,
    });
  });

  // A direct stream runs pull() for each read. A read that the deque refuses must not run it,
  // or a close() that pull() defers is lost. The first read is the controller's own pending
  // read, so one more read than MAX_PENDING_READS is accepted.
  test.concurrent("a direct stream's reader.read()", async () => {
    const result = await runInSubprocess(`
      let pulls = 0;
      let controller;
      const stream = new ReadableStream({ type: "direct", pull(c) { pulls++; controller = c; } });
      const reader = stream.getReader();
      const reads = [];
      for (let i = 0; i < ${MAX_PENDING_READS} + 100; i++) reads.push(reader.read().then(r => r.done, describeError));
      await Promise.resolve();
      controller.close();
      const outcomes = await Promise.all(reads);
      const count = outcome => outcomes.filter(o => o === outcome).length;
      console.log(JSON.stringify({ pulls, done: count(true), refused: count("${outOfMemory}") }));
    `);
    expect(result).toEqual({
      stdout: { pulls: MAX_PENDING_READS + 1, done: MAX_PENDING_READS + 1, refused: 99 },
      stderr: "",
      exitCode: 0,
    });
  });

  // A byte queue entry is 24 bytes, and the capacity is a power of two with one slot empty.
  const MAX_BYTE_CHUNKS = 2 ** Math.floor(Math.log2(LIMIT_BYTES / 24)) - 1;

  test.concurrent("ReadableByteStreamController.enqueue()", async () => {
    const result = await runInSubprocess(`
      let controller;
      const stream = new ReadableStream({ type: "bytes", start(c) { controller = c; } });
      let queued = 0;
      let enqueueError = null;
      try {
        for (; queued < ${MAX_BYTE_CHUNKS} + 100; queued++) controller.enqueue(new Uint8Array(1));
      } catch (e) {
        enqueueError = describeError(e);
      }
      // The refused chunk's buffer was already transferred, so the stream is errored.
      const readError = await stream.getReader().read().then(() => null, describeError);
      console.log(JSON.stringify({ queued, enqueueError, readError }));
    `);
    expect(result).toEqual({
      stdout: { queued: MAX_BYTE_CHUNKS, enqueueError: outOfMemory, readError: outOfMemory },
      stderr: "",
      exitCode: 0,
    });
  });

  // A tee gives every chunk to both branches. When a branch that nothing reads cannot queue the
  // next chunk, the tee ends as it does when a clone fails: both branches error and the source
  // is canceled with the error.
  describe.each([
    ["default", "", "sent++", MAX_QUEUED],
    ["byte", `type: "bytes",`, "new Uint8Array(1)", MAX_BYTE_CHUNKS],
  ])("tee() of a %s stream with an unread branch", (_, type, chunk, maxQueued) => {
    test.concurrent("errors both branches and cancels the source", async () => {
      const result = await runInSubprocess(`
        let sent = 0;
        let cancelReason = null;
        const source = new ReadableStream({
          ${type}
          pull(c) { c.enqueue(${chunk}); },
          cancel(reason) { cancelReason = describeError(reason); },
        });
        const [unread, read] = source.tee();
        const reader = read.getReader();
        let reads = 0;
        let readError = null;
        for (; readError === null && reads <= ${maxQueued}; reads++) {
          readError = await reader.read().then(() => null, describeError);
        }
        const unreadError = await unread.getReader().read().then(() => null, describeError);
        console.log(JSON.stringify({ reads: reads - 1, readError, unreadError, cancelReason }));
      `);
      expect(result).toEqual({
        stdout: { reads: maxQueued, readError: outOfMemory, unreadError: outOfMemory, cancelReason: outOfMemory },
        stderr: "",
        exitCode: 0,
      });
    });
  });
});
// The child runs with a 64 KiB synthetic allocation limit, so text can't be longer than 64 KiB.
describe("a direct stream's text sink rejects a write that would make the text too long", () => {
  const LIMIT_BYTES = 64 * 1024;
  const CHUNK = LIMIT_BYTES / 4;
  const runInSubprocess = async source => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const describeError = e => e.name + ": " + e.message;
        const chunk = letter => Buffer.alloc(${CHUNK}, letter).toString();
        const settle = promise => promise.then(text => ({ length: text.length }), e => ({ rejected: describeError(e) }));
        ${source}`,
      ],
      env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(LIMIT_BYTES) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: JSON.parse(stdout || "null"), stderr, exitCode };
  };

  test.concurrent("pull() can catch the error, and the text written so far is kept", async () => {
    const result = await runInSubprocess(`
      let refused;
      const stream = new ReadableStream({
        type: "direct",
        pull(controller) {
          for (const letter of "abc") controller.write(chunk(letter));
          try {
            controller.write(chunk("z") + chunk("z"));
          } catch (e) {
            refused = describeError(e);
          }
          controller.end();
        },
      });
      console.log(JSON.stringify({ ...(await settle(stream.text())), refused }));
    `);
    expect(result).toEqual({
      stdout: { length: 3 * CHUNK, refused: "RangeError: Out of memory" },
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("an error that pull() doesn't catch rejects the consumer", async () => {
    const result = await runInSubprocess(`
      const stream = new ReadableStream({
        type: "direct",
        pull(controller) {
          for (const letter of "abc") controller.write(chunk(letter));
          controller.write(chunk("z") + chunk("z"));
        },
      });
      console.log(JSON.stringify(await settle(stream.text())));
    `);
    expect(result).toEqual({ stdout: { rejected: "RangeError: Out of memory" }, stderr: "", exitCode: 0 });
  });

  test.concurrent("a stream that errors with its sink over the limit rejects with its own error", async () => {
    const result = await runInSubprocess(`
      const bytes = new Uint8Array(${CHUNK}).fill(97);
      let closedWith = "close() not called";
      const stream = new ReadableStream({
        type: "direct",
        pull(controller) {
          for (let i = 0; i < 6; i++) controller.write(bytes);
          controller.error(new Error("boom"));
        },
        close(reason) {
          closedWith = describeError(reason);
        },
      });
      console.log(JSON.stringify({ ...(await settle(Bun.readableStreamToText(stream))), closedWith }));
    `);
    expect(result).toEqual({
      stdout: { rejected: "Error: boom", closedWith: "Error: boom" },
      stderr: "",
      exitCode: 0,
    });
  });
});

// A source pull() that runs inside the pipe's in-place drain and synchronously errors the
// destination and aborts the pipe's signal must not touch the released writer afterwards.
// https://github.com/oven-sh/bun/pull/33193
it("pipeTo survives a pull() that errors the destination and aborts mid-drain", async () => {
  const ac = new AbortController();
  let sinkController;
  let pulls = 0;
  const readable = new ReadableStream({
    start(c) {
      c.enqueue("a");
      c.enqueue("b");
      c.enqueue("c");
    },
    pull(c) {
      pulls++;
      if (pulls === 1) {
        sinkController.error(new Error("dest dead"));
        ac.abort(new Error("stop"));
        return;
      }
      c.enqueue("d");
    },
  });
  const writable = new WritableStream(
    {
      start(c) {
        sinkController = c;
      },
      write() {},
    },
    new CountQueuingStrategy({ highWaterMark: 16 }),
  );
  expect(
    await readable.pipeTo(writable, { signal: ac.signal, preventAbort: true, preventCancel: true }).then(
      () => "fulfilled",
      e => `rejected:${e.constructor.name}`,
    ),
  ).toBe("rejected:Error");
});

// For a pull-driven source, readMany must return chunks the pull pipeline enqueued while the
// previous wake settled (the drain runs after the controller's follow-up pull, not before).
it("readMany batches the pipelined pull's chunk with the delivered one", async () => {
  let pulls = 0;
  const rs = new ReadableStream({
    pull(c) {
      pulls++;
      if (pulls <= 6) c.enqueue("c" + pulls);
      else c.close();
    },
  });
  const reader = rs.getReader();
  const wakes = [];
  while (true) {
    const r = await reader.readMany();
    if (r.done) break;
    wakes.push(r.value.join(","));
  }
  expect(wakes).toEqual(["c1", "c2", "c3,c4", "c5,c6"]);
});

// A chunk the pipe has already dequeued when a shutdown begins must still be written to the
// destination (the shutdown waits for pending writes); it must not vanish.
// https://github.com/oven-sh/bun/pull/33329
it("pipeTo writes an already-dequeued chunk when the signal aborts mid-drain", async () => {
  const ac = new AbortController();
  let pulls = 0;
  const written = [];
  const rs = new ReadableStream({
    start(c) {
      c.enqueue("a");
      c.enqueue("b");
      c.enqueue("c");
    },
    pull() {
      if (++pulls === 1) ac.abort(new Error("stop"));
    },
  });
  const ws = new WritableStream(
    {
      write(chunk) {
        written.push(chunk);
      },
    },
    new CountQueuingStrategy({ highWaterMark: 16 }),
  );
  const outcome = await rs.pipeTo(ws, { signal: ac.signal }).then(
    () => "fulfilled",
    e => "rejected:" + e.message,
  );
  // Node 26 agrees byte-for-byte: every dequeued chunk is written before the abort finishes.
  expect({ outcome, written }).toEqual({ outcome: "rejected:stop", written: ["a", "b", "c"] });
});

// When a Bun native sink (spawn stdin, Bun.serve response body) consumes a TransformStream's
// readable and then tears it down on abort, the transform controller API must not segfault.
it("TransformStreamDefaultController survives after a native sink tears down its readable", async () => {
  const script = `
    const { finished } = require("node:stream/promises");
    process.on("unhandledRejection", () => {});
    const actions = {
      desiredSize: c => c.desiredSize,
      enqueue: c => c.enqueue(new Uint8Array([1])),
      terminate: c => c.terminate(),
      error: c => c.error(new Error("bad payload")),
    };
    for (const [name, fn] of Object.entries(actions)) {
      let ctrl;
      const ts = new TransformStream({ start(c) { ctrl = c; } });
      const child = Bun.spawn({
        cmd: [process.execPath, "-e", "setInterval(()=>{},1e5)"],
        stdin: ts.readable, stdout: "ignore", stderr: "ignore",
      });
      child.kill();
      await child.exited;
      // The stdin sink cancels the readable once the child is gone, which closes it and queues
      // the sink's finally step. That step clears the readable's controller slot. The readable
      // stays locked, so the close is the observable condition: the step has run one turn later.
      await finished(ts.readable);
      await new Promise(r => setImmediate(r));
      let outcome;
      try { outcome = "returned:" + fn(ctrl); } catch (e) { outcome = "threw:" + e?.constructor?.name; }
      console.log(name, outcome);
    }
    console.log("SURVIVED");
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  void stderr;
  expect({ stdout: stdout.trim().split("\n"), exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: [
      "desiredSize returned:null",
      "enqueue threw:TypeError",
      "terminate returned:undefined",
      "error returned:undefined",
      "SURVIVED",
    ],
    exitCode: 0,
    signalCode: null,
  });
});

// https://github.com/oven-sh/bun/pull/33193 — constructing any stream class with a newTarget
// from a non-Zig realm (a node:vm context) must not downcast that realm's global object.
test("streams constructors survive a foreign-realm (node:vm) newTarget", async () => {
  const script = `
    const vm = require("node:vm");
    const context = vm.createContext({});
    const foreign = vm.runInContext("(function F(){})", context);
    const byteStream = () => new ReadableStream({ type: "bytes" });
    const readerCtor = Object.getPrototypeOf(new ReadableStream().getReader()).constructor;
    const byobCtor = Object.getPrototypeOf(byteStream().getReader({ mode: "byob" })).constructor;
    const writerCtor = Object.getPrototypeOf(new WritableStream().getWriter()).constructor;
    const cases = [
      [CountQueuingStrategy, [{ highWaterMark: 1 }]],
      [ByteLengthQueuingStrategy, [{ highWaterMark: 1 }]],
      [ReadableStream, []],
      [WritableStream, []],
      [TransformStream, []],
      [TextEncoderStream, []],
      [TextDecoderStream, []],
      [readerCtor, [new ReadableStream()]],
      [byobCtor, [byteStream()]],
      [writerCtor, [new WritableStream()]],
    ];
    for (const [C, args] of cases) {
      const constructed = Reflect.construct(C, args, foreign);
      if (Object.getPrototypeOf(constructed) !== foreign.prototype) throw new Error(C.name + ": wrong prototype");
    }
    // A non-object foreign prototype falls back to the constructor realm's structure.
    const bare = vm.runInContext("(function G(){})", context);
    bare.prototype = 5;
    const fallback = Reflect.construct(CountQueuingStrategy, [{ highWaterMark: 2 }], bare);
    if (!(fallback instanceof CountQueuingStrategy)) throw new Error("fallback: wrong prototype");
    if (fallback.highWaterMark !== 2) throw new Error("fallback: object broken");
    console.log("OK");
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: "OK",
    exitCode: 0,
    signalCode: null,
  });
});

// https://github.com/oven-sh/bun/pull/33193 — TransferArrayBuffer must produce a
// fixed-length buffer, or user resize() invalidates the byte controller's recorded sizes.
test("byte streams transfer resizable ArrayBuffers to fixed-length", async () => {
  const script = `
    // BYOB read: the pull-into descriptor's transferred buffer must be fixed-length.
    {
      let resizeError = null;
      const rs = new ReadableStream({
        type: "bytes",
        pull(c) {
          const view = c.byobRequest.view;
          if (view.buffer.resizable) throw new Error("byobRequest view buffer is resizable");
          try { view.buffer.resize(0); } catch (e) { resizeError = e; }
          c.byobRequest.respond(view.byteLength);
        },
      });
      const rab = new ArrayBuffer(8, { maxByteLength: 64 });
      const { value } = await rs.getReader({ mode: "byob" }).read(new Uint8Array(rab));
      if (!(resizeError instanceof TypeError)) throw new Error("resize() unexpectedly succeeded");
      if (value.byteLength !== 8) throw new Error("wrong read length: " + value.byteLength);
      if (rab.byteLength !== 0) throw new Error("source buffer not detached");
    }
    // enqueue: a resizable-backed chunk is delivered over a fixed-length buffer.
    {
      const rab = new ArrayBuffer(8, { maxByteLength: 64 });
      new Uint8Array(rab).set([1, 2, 3, 4, 5, 6, 7, 8]);
      const rs = new ReadableStream({ type: "bytes", start(c) { c.enqueue(new Uint8Array(rab)); } });
      const { value } = await rs.getReader().read();
      if (value.buffer.resizable) throw new Error("delivered chunk buffer is resizable");
      if (String(new Uint8Array(value.buffer)) !== "1,2,3,4,5,6,7,8") throw new Error("wrong bytes");
      if (rab.byteLength !== 0) throw new Error("chunk buffer not detached");
    }
    // resize-then-enqueue inside pull must reject the read, not abort the process.
    {
      const rs = new ReadableStream({
        type: "bytes",
        pull(c) {
          c.byobRequest.view.buffer.resize(0);
          c.enqueue(new Uint8Array(10));
        },
      });
      let rejection = null;
      try {
        await rs.getReader({ mode: "byob" }).read(new Uint8Array(new ArrayBuffer(64, { maxByteLength: 1024 })));
      } catch (e) {
        rejection = e;
      }
      if (!(rejection instanceof TypeError)) throw new Error("expected read() to reject with TypeError");
    }
    console.log("OK");
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: "OK",
    exitCode: 0,
    signalCode: null,
  });
});

// https://github.com/oven-sh/bun/pull/33193 — the bulk drain must reset the queue BEFORE
// the user pull(): reentrant enqueues must survive and a reentrant close() must take effect.
describe("bulk drain runs the user pull() against the already-reset queue", () => {
  const makeSource = enqueue => {
    let pulls = 0;
    return {
      start(c) {
        c.enqueue(enqueue("A"));
      },
      pull(c) {
        if (++pulls >= 2) {
          c.enqueue(enqueue("B"));
          c.close();
        }
      },
    };
  };

  test("text() keeps a chunk enqueued during the drain and settles on close()", async () => {
    const rs = new ReadableStream(
      makeSource(s => s),
      { highWaterMark: 2 },
    );
    await Bun.sleep(0); // let start + the initial pull settle so pull #2 fires inside the drain
    expect(await rs.text()).toBe("AB");
  });

  test("text() on a byte stream keeps a chunk enqueued during the drain", async () => {
    const encoder = new TextEncoder();
    const rs = new ReadableStream({ type: "bytes", ...makeSource(s => encoder.encode(s)) }, { highWaterMark: 2 });
    await Bun.sleep(0);
    expect(await rs.text()).toBe("AB");
  });

  test("readMany() leaves the reentrantly-enqueued chunk readable and the stream closable", async () => {
    const rs = new ReadableStream(
      makeSource(s => s),
      { highWaterMark: 2 },
    );
    await Bun.sleep(0);
    const reader = rs.getReader();
    const first = await reader.readMany();
    expect(first).toEqual({ value: ["A"], size: 1, done: false });
    expect(await reader.read()).toEqual({ value: "B", done: false });
    expect(await reader.read()).toEqual({ value: undefined, done: true });
    await reader.closed;
  });
});

// https://github.com/oven-sh/bun/pull/33193 — a reentrant next()/return() from a
// synchronous pull() must chain onto the in-flight iteration instead of racing it.
describe("ReadableStream async iterator reentrancy", () => {
  test("return() from inside a synchronous pull() does not crash", async () => {
    const script = `
      let it, phase = 0;
      const rs = new ReadableStream(
        {
          pull(c) {
            if (++phase === 2) {
              it.return("bye");
              return new Promise(() => {});
            }
          },
        },
        { highWaterMark: 1 },
      );
      it = rs.values();
      await null; await null; await null; // let start + the initial pull settle
      it.next(); // fires pull #2 synchronously, which reenters via it.return()
      await Bun.sleep(10);
      console.log("SURVIVED");
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "SURVIVED",
      exitCode: 0,
      signalCode: null,
    });
  });

  test("return() from inside a dequeueing pull() settles after the ongoing next()", async () => {
    let it,
      phase = 0,
      returnPromise;
    const rs = new ReadableStream(
      {
        pull(c) {
          if (++phase === 2) {
            returnPromise = it.return("bye");
            c.enqueue("x");
          } else {
            c.enqueue("first");
          }
        },
      },
      { highWaterMark: 1 },
    );
    it = rs.values();
    const r1 = await it.next(); // pull #2 fires inside this next()'s dequeue
    expect(r1).toEqual({ value: "first", done: false });
    expect(await returnPromise).toEqual({ value: "bye", done: true });
    expect(await it.next()).toEqual({ value: undefined, done: true });
  });

  test("queued next() calls resolve in call order as chunks arrive", async () => {
    let controller;
    const rs = new ReadableStream({
      start(c) {
        controller = c;
      },
    });
    const it = rs.values();
    const p1 = it.next();
    const p2 = it.next();
    const p3 = it.next();
    controller.enqueue("a");
    controller.enqueue("b");
    controller.enqueue("c");
    const p4 = it.next(); // must chain after p3, not after whichever promise settled last
    controller.enqueue("d");
    controller.close();
    expect(await Promise.all([p1, p2, p3, p4])).toEqual([
      { value: "a", done: false },
      { value: "b", done: false },
      { value: "c", done: false },
      { value: "d", done: false },
    ]);
    expect(await it.next()).toEqual({ value: undefined, done: true });
  });
});

// Every native consumer of an iterator result ({value, done} from read()/next()) or of a
// readMany() result ({value, size, done}). Results Bun itself produced, and the ones from
// generators and the built-in iterators, are plain data objects; a custom next() can hand back
// accessors instead, and those must still run exactly as often and in the same order as before.
describe("iterator result consumers", () => {
  const decode = chunks => chunks.map(c => (typeof c === "string" ? c : new TextDecoder().decode(c)));

  test("readMany() continuing a pending read", async () => {
    let controller;
    const stream = new ReadableStream({
      start(c) {
        controller = c;
      },
    });
    const reader = stream.getReader();
    const pending = reader.readMany();
    controller.enqueue("a");
    controller.enqueue("b");
    const first = await pending;
    controller.close();
    const last = await reader.readMany();
    expect({ first: { value: first.value, done: first.done }, last }).toEqual({
      first: { value: ["a", "b"], done: false },
      last: { value: [], size: 0, done: true },
    });
  });

  test("readMany() on a direct stream", async () => {
    // The second write waits for the first readMany() to settle, so each call sees one chunk.
    const secondWrite = Promise.withResolvers();
    const stream = new ReadableStream({
      type: "direct",
      async pull(c) {
        c.write("x");
        await secondWrite.promise;
        c.write("y");
        c.close();
      },
    });
    const reader = stream.getReader();
    const first = await reader.readMany();
    secondWrite.resolve();
    const second = await reader.readMany();
    const last = await reader.readMany();
    expect({
      first: decode(first.value),
      firstDone: first.done,
      second: decode(second.value),
      secondDone: second.done,
      last: { value: last.value, done: last.done },
    }).toEqual({
      first: ["x"],
      firstDone: false,
      second: ["y"],
      secondDone: false,
      last: { value: [], done: true },
    });
  });

  test("readableStreamToArray over pending reads and over a direct stream", async () => {
    // Each pull() runs when the consumer's pending read drained the queue.
    let pulls = 0;
    const queued = new ReadableStream({
      pull(c) {
        if (++pulls <= 2) c.enqueue(pulls);
        else c.close();
      },
    });
    const direct = new ReadableStream({
      type: "direct",
      pull(c) {
        c.write("1");
        c.write("2");
        c.close();
      },
    });
    expect({
      queued: await readableStreamToArray(queued),
      pulls,
      direct: decode(await readableStreamToArray(direct)),
    }).toEqual({
      queued: [1, 2],
      pulls: 3,
      direct: ["1", "2"],
    });
  });

  test("readableStreamToText over a direct stream", async () => {
    const stream = new ReadableStream({
      type: "direct",
      pull(c) {
        c.write("he");
        c.write("llo");
        c.close();
      },
    });
    expect(await readableStreamToText(stream)).toBe("hello");
  });

  test("Response body from an async generator", async () => {
    async function* gen() {
      yield "g1";
      yield "g2";
    }
    expect(await new Response(gen()).text()).toBe("g1g2");
  });

  test("Response body from an async iterator whose results have accessors", async () => {
    const reads = [];
    let i = 0;
    const iterable = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            const n = i++;
            return Promise.resolve({
              get done() {
                reads.push(`done${n}`);
                return n >= 2;
              },
              get value() {
                reads.push(`value${n}`);
                return n >= 2 ? undefined : `chunk${n}`;
              },
            });
          },
        };
      },
    };
    const text = await new Response(iterable).text();
    // IteratorStepValue: the value of a done result is never read.
    expect({ text, reads }).toEqual({
      text: "chunk0chunk1",
      reads: ["done0", "value0", "done1", "value1", "done2"],
    });
  });

  test("Response body from a {value, done} result given a done accessor afterwards", async () => {
    let i = 0;
    const iterable = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            const n = i++;
            const result = { value: `m${n}`, done: false };
            Object.defineProperty(result, "done", { get: () => n >= 1 });
            return Promise.resolve(result);
          },
        };
      },
    };
    // The value of a done result is the iterator's return value, not a chunk.
    expect(await new Response(iterable).text()).toBe("m0");
  });

  test("ReadableStream.from over generators", async () => {
    async function* asyncGen() {
      yield 1;
      yield 2;
      yield 3;
    }
    function* syncGen() {
      yield "s1";
      yield "s2";
    }
    expect({
      async: await readableStreamToArray(ReadableStream.from(asyncGen())),
      sync: await readableStreamToArray(ReadableStream.from(syncGen())),
    }).toEqual({ async: [1, 2, 3], sync: ["s1", "s2"] });
  });

  test("ReadableStream.from over a sync generator, pipe aborted during the first read", async () => {
    let finished = false;
    function* gen() {
      try {
        yield 1;
        yield 2;
      } finally {
        finished = true;
      }
    }
    const controller = new AbortController();
    const piped = ReadableStream.from(gen()).pipeTo(new WritableStream(), { signal: controller.signal });
    controller.abort();
    expect(await piped.catch(e => e.name)).toBe("AbortError");
    expect(finished).toBe(true);
  });

  test("ReadableStream.from over an async iterator whose results have accessors", async () => {
    const reads = [];
    let i = 0;
    const iterable = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            const n = i++;
            return Promise.resolve({
              get done() {
                reads.push(`done${n}`);
                return n >= 3;
              },
              get value() {
                reads.push(`value${n}`);
                // IteratorStepValue: the value of a done result is never read.
                if (n >= 3) throw new Error("value read on a done result");
                return n * 10;
              },
            });
          },
        };
      },
    };
    const chunks = await readableStreamToArray(ReadableStream.from(iterable));
    expect({ chunks, reads }).toEqual({
      chunks: [0, 10, 20],
      reads: ["done0", "value0", "done1", "value1", "done2", "value2", "done3"],
    });
  });

  test("a ReadableStream response body is pumped into the HTTP sink", async () => {
    // Each pull() runs when the sink drained the queue, so the body arrives in three batches.
    let pulls = 0;
    using server = Bun.serve({
      port: 0,
      fetch() {
        const stream = new ReadableStream({
          start(c) {
            c.enqueue("part1-");
          },
          pull(c) {
            if (++pulls === 1) {
              c.enqueue("part2-");
              c.enqueue("part3");
            } else {
              c.close();
            }
          },
        });
        return new Response(stream);
      },
    });
    expect({ text: await (await fetch(server.url)).text(), pulls }).toEqual({ text: "part1-part2-part3", pulls: 2 });
  });
});

describe("direct stream contract", () => {
  // Consumers that need a file or a child process live here; Bun.serve / fetch cells are in serve-direct-readable-stream.test.ts.
  const consumers = {
    ...directConsumers,
    "Bun.write(file, new Response(s))": async s => {
      using dir = tempDir("direct-contract", {});
      const file = join(String(dir), "out.txt");
      await Bun.write(file, new Response(s));
      // Read before `dir` is disposed at the end of this scope.
      return await Bun.file(file).text();
    },
    "Bun.spawn({ stdin: s })": async s => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", "for await (const c of process.stdin) process.stdout.write(c)"],
        env: bunEnv,
        stdin: s,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [out] = await Promise.all([proc.stdout.text(), proc.exited]);
      return out;
    },
  };
  // A child's stdin has nowhere to report the source's error: the child sees EOF. Only pulls/cancels are pinned there.
  const cannotSurfaceErrors = new Set(["Bun.spawn({ stdin: s })"]);
  describe.each(Object.keys(directShapes))("%s", shapeName => {
    const shape = directShapes[shapeName];
    const cells = Object.keys(consumers).filter(name => !(shape.oneShotOnly && directReaderConsumers.has(name)));
    test.concurrent.each(cells)("%s", async consumerName => {
      const got = await directObserve(shape, consumers[consumerName]);
      if ("error" in shape.expect && cannotSurfaceErrors.has(consumerName)) {
        expect({ pulls: got.pulls, cancels: got.cancels }).toEqual({ pulls: 1, cancels: 0 });
        return;
      }
      expect(got).toEqual(directExpected(shape));
    });
  });
});

describe("direct stream edge cases", () => {
  const later = () => new Promise(r => setImmediate(r));
  const dec = new TextDecoder();
  const txt = v => (typeof v === "string" ? v : dec.decode(v));
  const tally = () => ({ pulls: 0, cancels: [], closes: [] });
  const direct = (t, pull, extra = {}) =>
    new ReadableStream({
      type: "direct",
      pull(c) {
        t.pulls++;
        return pull(c);
      },
      cancel(reason) {
        t.cancels.push(reason);
      },
      ...extra,
    });
  const settle = p =>
    p.then(
      v => ({ ok: v }),
      e => ({ err: e?.message ?? String(e) }),
    );

  describe("re-entrancy", () => {
    test("cancel() hook that writes and closes the controller it was given is a no-op, not a crash", async () => {
      let controller;
      const t = tally();
      const rs = new ReadableStream({
        type: "direct",
        async pull(c) {
          t.pulls++;
          controller = c;
          c.write("a");
          await c.flush();
          await new Promise(() => {}); // park forever
        },
        cancel(reason) {
          t.cancels.push(reason?.message ?? reason);
          controller.write("after-cancel");
          controller.close();
        },
      });
      const reader = rs.getReader();
      expect(txt((await reader.read()).value)).toBe("a");
      await reader.cancel(new Error("bye"));
      expect({ pulls: t.pulls, cancels: t.cancels }).toEqual({ pulls: 1, cancels: ["bye"] });
    });

    test("the source's close(reason) hook throwing surfaces to the consumer and does not leave the stream half-closed", async () => {
      const t = tally();
      const rs = new ReadableStream({
        type: "direct",
        pull(c) {
          t.pulls++;
          c.write("a");
          c.close();
        },
        close(reason) {
          t.closes.push(reason);
          throw new Error("close hook");
        },
      });
      const result = await settle(Bun.readableStreamToText(rs));
      expect({ pulls: t.pulls, closes: t.closes.length, result }).toEqual({
        pulls: 1,
        closes: 1,
        result: { err: "close hook" },
      });
    });

    test("the source's close() hook calling controller.close() again does not recurse", async () => {
      let controller;
      const t = tally();
      const rs = new ReadableStream({
        type: "direct",
        pull(c) {
          t.pulls++;
          controller = c;
          c.write("a");
          c.close();
        },
        close() {
          t.closes.push(1);
          controller.close();
          controller.end();
        },
      });
      expect({ text: await Bun.readableStreamToText(rs), pulls: t.pulls, closes: t.closes.length }).toEqual({
        text: "a",
        pulls: 1,
        closes: 1,
      });
    });

    test("a pending flush() promise settles when close() runs before the reader drains", async () => {
      let flushed;
      const t = tally();
      const rs = direct(t, c => {
        c.write("a");
        flushed = c.flush();
        c.close();
      });
      const text = await Bun.readableStreamToText(rs);
      expect({ text, flushed: "ok" in (await settle(Promise.resolve(flushed))) }).toEqual({ text: "a", flushed: true });
    });

    test("a pending backpressured write() settles when the consumer cancels", async () => {
      let pendingWrite;
      const t = tally();
      const rs = direct(t, async c => {
        c.write("a");
        await c.flush();
        pendingWrite = c.write(new Uint8Array(256 * 1024));
        await pendingWrite;
        c.close();
      });
      const reader = rs.getReader();
      expect(txt((await reader.read()).value)).toBe("a");
      await later();
      expect(pendingWrite).toBeInstanceOf(Promise);
      await reader.cancel(new Error("gone"));
      expect({ settled: await settle(pendingWrite), cancels: t.cancels.length }).toEqual({
        settled: expect.anything(),
        cancels: 1,
      });
    });

    test("write()/flush() after close(): the reader path reports 0 bytes, a native sink throws", async () => {
      const after = {};
      const mk = key =>
        direct(tally(), async c => {
          c.write("a");
          await c.flush();
          c.close();
          const r = {};
          for (const m of ["write", "flush", "end"]) {
            try {
              const v = m === "write" ? c.write("late") : c[m]();
              r[m] = v instanceof Promise ? "promise" : v;
            } catch (e) {
              r[m] = "throws";
            }
          }
          after[key] = r;
        });
      await Bun.readableStreamToText(mk("reader"));
      using dir = tempDir("direct-write-after-close", {});
      await Bun.write(join(String(dir), "out.txt"), new Response(mk("fileSink")));
      await later();
      expect(after).toEqual({
        reader: { write: 0, flush: undefined, end: undefined },
        fileSink: { write: "throws", flush: "throws", end: undefined },
      });
    });

    // close() inside the synchronous part of pull() completes when pull() returns. The calls
    // that follow it in the same pull() must already see a closed controller.
    test.each(["close", "end"])(
      "after %s() in the same pull() call: write() reports 0 bytes, flush()/end()/close(error)/error() are no-ops",
      async how => {
        const after = {};
        const t = tally();
        const rs = direct(t, c => {
          c.write("a");
          c[how]();
          const late = {
            write: () => c.write("late"),
            flush: () => c.flush(),
            end: () => c.end(),
            "close(error)": () => c.close(new Error("late")),
            error: () => c.error(new Error("late")),
          };
          for (const [name, call] of Object.entries(late)) {
            try {
              const v = call();
              after[name] = v instanceof Promise ? "promise" : v;
            } catch (e) {
              after[name] = "throws: " + e?.message;
            }
          }
        });
        const reader = rs.getReader();
        const reads = [];
        for (let r; !(r = await reader.read()).done;) reads.push(txt(r.value));
        expect({ reads, after, pulls: t.pulls, cancels: t.cancels.length }).toEqual({
          reads: ["a"],
          after: { write: 0, flush: undefined, end: undefined, "close(error)": undefined, error: undefined },
          pulls: 1,
          cancels: 0,
        });
      },
    );
  });

  describe("ordering", () => {
    test("an async pull() with no await ends after its writes are committed and before the next macrotask", async () => {
      const events = [];
      const t = tally();
      const rs = direct(t, async c => {
        c.write("a");
        events.push("wrote");
      });
      const done = Bun.readableStreamToText(rs).then(v => events.push("text:" + v));
      setImmediate(() => events.push("immediate"));
      await done;
      await later();
      expect(events).toEqual(["wrote", "text:a", "immediate"]);
    });

    test("close() from queueMicrotask, process.nextTick, setImmediate and setTimeout(0) all deliver the same bytes", async () => {
      const schedulers = {
        queueMicrotask: f => queueMicrotask(f),
        nextTick: f => process.nextTick(f),
        setImmediate: f => setImmediate(f),
        setTimeout0: f => setTimeout(f, 0),
      };
      const out = {};
      for (const [name, schedule] of Object.entries(schedulers)) {
        const t = tally();
        out[name] = await Bun.readableStreamToText(
          direct(t, c => {
            c.write("a");
            schedule(() => {
              c.write("b");
              c.close();
            });
          }),
        );
      }
      expect(out).toEqual({ queueMicrotask: "ab", nextTick: "ab", setImmediate: "ab", setTimeout0: "ab" });
    });

    // A consumer that tears down when reader.closed settles (Duplex.fromWeb, Node's adapters) drops a chunk
    // whose read() settles after it.
    test.each([
      [
        "flushed inside pull(), close(error) after an await",
        async c => {
          c.write("a");
          await c.flush();
          c.close(new Error("source failed"));
        },
        "closed: source failed",
      ],
      [
        "flushed after an await, close(error) in the same tick",
        async c => {
          await later();
          c.write("a");
          c.flush();
          c.close(new Error("source failed"));
        },
        "closed: source failed",
      ],
      [
        "flushed inside pull(), error() after an await",
        async c => {
          c.write("a");
          await c.flush();
          c.error(new Error("source failed"));
        },
        "closed: source failed",
      ],
      [
        "flushed inside pull(), then pull() rejects",
        async c => {
          c.write("a");
          await c.flush();
          throw new Error("source failed");
        },
        "closed: source failed",
      ],
      [
        "flushed after an await, close() in the same tick",
        async c => {
          await later();
          c.write("a");
          c.flush();
          c.close();
        },
        "closed",
      ],
      [
        "end() hands its final chunk to the pending read",
        async c => {
          await later();
          c.write("a");
          c.end();
        },
        "closed",
      ],
    ])("a read() that received a chunk is observed before reader.closed settles: %s", async (_, pull, closed) => {
      const log = [];
      const reader = direct(tally(), pull).getReader();
      reader.closed.then(
        () => log.push("closed"),
        e => log.push("closed: " + e.message),
      );
      await reader.read().then(r => log.push("read: " + txt(r.value)));
      await later();
      expect(log).toEqual(["read: a", closed]);
    });

    describe("overlapping read()s are observed in the order they were issued", () => {
      const observe = async (reader, log = []) => {
        const show = r => (r.done ? "done" : txt(r.value));
        await Promise.all([1, 2].map(i => reader.read().then(r => log.push(`read ${i}: ` + show(r)))));
        await later();
        return log;
      };

      // Read 2 waits in the reader's read requests until the flush for read 1 makes it the pending read.
      test("each receives a chunk, then close(error)", async () => {
        const t = tally();
        const reader = direct(t, async c => {
          await later();
          for (const part of ["a", "b"]) {
            c.write(part);
            c.flush();
          }
          c.close(new Error("source failed"));
        }).getReader();
        const log = [];
        reader.closed.catch(e => log.push("closed: " + e.message));
        expect({ log: await observe(reader, log), pulls: t.pulls }).toEqual({
          log: ["read 1: a", "read 2: b", "closed: source failed"],
          pulls: 1,
        });
      });

      test("a sync pull() writes and closes: read 2 finds the stream closed", async () => {
        const reader = direct(tally(), c => {
          c.write("a");
          c.close();
        }).getReader();
        expect(await observe(reader)).toEqual(["read 1: a", "read 2: done"]);
      });

      test("end() with nobody reading keeps the final chunk for read 1", async () => {
        let controller;
        const reader = direct(tally(), async c => {
          controller = c;
          c.write("first");
          await c.flush();
          await new Promise(() => {});
        }).getReader();
        expect(txt((await reader.read()).value)).toBe("first");
        controller.write("a");
        controller.end();
        expect(await observe(reader)).toEqual(["read 1: a", "read 2: done"]);
      });
    });

    test("a pull() that rejects after close() ran is not an unhandled rejection and does not fail the consumer", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          let unhandled = 0;
          process.on("unhandledRejection", () => unhandled++);
          const text = await new Response(new ReadableStream({
            type: "direct",
            async pull(c) { c.write("ok"); c.close(); await 1; throw new Error("late"); },
          })).text();
          await new Promise(r => setTimeout(r, 0));
          console.log(JSON.stringify({ text, unhandled }));
          `,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(JSON.parse(stdout)).toEqual({ text: "ok", unhandled: 0 });
      expect(exitCode).toBe(0);
    });

    test("cancel() rejecting is marked handled", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          let unhandled = 0;
          process.on("unhandledRejection", () => unhandled++);
          const rs = new ReadableStream({
            type: "direct",
            async pull(c) { c.write("a"); await c.flush(); await new Promise(() => {}); },
            async cancel() { throw new Error("cancel failed"); },
          });
          const reader = rs.getReader();
          await reader.read();
          await reader.cancel("bye").catch(() => {});
          await new Promise(r => setTimeout(r, 0));
          console.log(JSON.stringify({ unhandled }));
          `,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(JSON.parse(stdout)).toEqual({ unhandled: 0 });
      expect(exitCode).toBe(0);
    });
  });

  // The buffer consumers call pull() once with a throwaway controller. Its end()/close() is the end of the
  // stream: they settle there, not when pull() settles. The contract matrix runs the "never returns" shapes for
  // every consumer.
  describe("an async pull() that outlives its own end()/close()", () => {
    const never = () => new Promise(() => {});
    const bufferConsumers = [
      ["readableStreamToBytes", readableStreamToBytes],
      ["readableStreamToArrayBuffer", readableStreamToArrayBuffer],
    ];

    test.each(bufferConsumers)("%s leaves the stream closed and unlocked once it settles", async (_, consume) => {
      for (const when of ["before the first await", "after an await"]) {
        for (const tail of ["returns", "never returns"]) {
          const t = tally();
          const rs = direct(t, async c => {
            c.write("hello");
            if (when === "after an await") await later();
            c.end();
            if (tail === "never returns") await never();
          });
          const body = txt(new Uint8Array(await consume(rs)));
          // Read the state before anything else gets a turn: this is what the caller sees when its await resumes.
          const locked = rs.locked;
          expect({ when, tail, body, locked, next: await rs.getReader().read(), pulls: t.pulls }).toEqual({
            when,
            tail,
            body: "hello",
            locked: false,
            next: { done: true, value: undefined },
            pulls: 1,
          });
        }
      }
    });

    // The exception: end() inside the pull() call itself does not close the stream yet. A throw that follows it
    // is the result, and it errors the stream.
    test.each(bufferConsumers)(
      "%s: a sync pull() that throws after end() rejects with the throw and errors the stream",
      async (_, consume) => {
        const t = tally();
        const rs = direct(t, c => {
          c.write("hello");
          c.end();
          throw new Error("thrown after end()");
        });
        const result = await settle(consume(rs));
        expect({ result, next: await settle(rs.getReader().read()), pulls: t.pulls }).toEqual({
          result: { err: "thrown after end()" },
          next: { err: "thrown after end()" },
          pulls: 1,
        });
      },
    );

    // A source reports its failure with close(error). The caller catches the rejection, so nothing else may report
    // it: the process used to print the error and exit with code 1.
    test.concurrent.each([
      [
        "an async pull() that closes in catch and cleans up in finally",
        `async pull(c) {
          try {
            c.write("partial");
            await later();
            throw new Error("source failed");
          } catch (e) {
            c.close(e);
          } finally {
            await later();
          }
        }`,
        "source failed",
      ],
      [
        "a sync pull() that closes and then throws",
        `pull(c) {
          c.write("partial");
          c.close(new Error("source failed"));
          throw new Error("thrown after close(error)");
        }`,
        "thrown after close(error)",
      ],
    ])("close(error) from %s: the caller's try/catch is the only report", async (_, pull, message) => {
      using dir = tempDir("direct-close-error-report", {});
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          const later = () => new Promise(r => setImmediate(r));
          const make = () => new ReadableStream({ type: "direct", ${pull} });
          const consumers = {
            "new Response(s).bytes()": s => new Response(s).bytes(),
            "new Response(s).arrayBuffer()": s => new Response(s).arrayBuffer(),
            "Bun.readableStreamToBytes": s => Bun.readableStreamToBytes(s),
            "Bun.readableStreamToArrayBuffer": s => Bun.readableStreamToArrayBuffer(s),
            "Bun.write(file, new Response(s))": s => Bun.write(${JSON.stringify(join(String(dir), "out.txt"))}, new Response(s)),
          };
          const out = {};
          for (const [name, consume] of Object.entries(consumers)) {
            try {
              await consume(make());
              out[name] = "resolved";
            } catch (e) {
              out[name] = "caught: " + e?.message;
            }
            await later();
          }
          console.log(JSON.stringify(out));
          `,
        ],
        env: bunEnv,
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(JSON.parse(stdout)).toEqual({
        "new Response(s).bytes()": "caught: " + message,
        "new Response(s).arrayBuffer()": "caught: " + message,
        "Bun.readableStreamToBytes": "caught: " + message,
        "Bun.readableStreamToArrayBuffer": "caught: " + message,
        "Bun.write(file, new Response(s))": "caught: " + message,
      });
      expect(exitCode).toBe(0);
    });

    // Bun.write() rejects with the throw, so a caller that ignores the rejection gets that one report.
    test.concurrent(
      "Bun.write: close(error) from a sync pull() that then throws is reported once when the caller ignores the rejection",
      async () => {
        using dir = tempDir("direct-close-error-ignored", {});
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `
          const unhandled = [];
          process.on("unhandledRejection", e => unhandled.push(e?.message));
          process.on("exit", () => console.log(JSON.stringify(unhandled)));
          const s = new ReadableStream({
            type: "direct",
            pull(c) {
              c.write("partial");
              c.close(new Error("source failed"));
              throw new Error("thrown after close(error)");
            },
          });
          Bun.write(${JSON.stringify(join(String(dir), "out.txt"))}, new Response(s));
          `,
          ],
          env: bunEnv,
          stderr: "inherit",
        });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        expect({ unhandled: JSON.parse(stdout), exitCode }).toEqual({
          unhandled: ["thrown after close(error)"],
          exitCode: 0,
        });
      },
    );

    // close(error) rejects the promise the caller holds, so the caller decides whether the rejection is handled.
    test.concurrent(
      "close(error) is reported as unhandled only when the caller ignores the rejection, and then once",
      async () => {
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `
          const later = () => new Promise(r => setImmediate(r));
          const unhandled = [];
          process.on("unhandledRejection", e => unhandled.push(e?.message));
          const make = when => new ReadableStream({
            type: "direct",
            async pull(c) {
              c.write("partial");
              if (when === "after an await") await later();
              c.close(new Error("source failed"));
              await new Promise(() => {});
            },
          });
          const consumers = {
            "new Response(s).bytes()": s => new Response(s).bytes(),
            "new Response(s).arrayBuffer()": s => new Response(s).arrayBuffer(),
            "Bun.readableStreamToBytes": s => Bun.readableStreamToBytes(s),
            "Bun.readableStreamToArrayBuffer": s => Bun.readableStreamToArrayBuffer(s),
          };
          const out = {};
          for (const when of ["before the first await", "after an await"]) {
            out[when] = {};
            for (const [name, consume] of Object.entries(consumers)) {
              // Event loop turns, not an await on the consumer: a consumer that stays pending must not park this process.
              let handled = "pending";
              consume(make(when)).then(() => (handled = "resolved"), e => (handled = "rejected: " + e?.message));
              for (let i = 0; i < 3; i++) await later();
              const strayWhenHandled = unhandled.splice(0);
              consume(make(when));
              for (let i = 0; i < 3; i++) await later();
              out[when][name] = { handled, strayWhenHandled, reportedWhenIgnored: unhandled.splice(0) };
            }
          }
          console.log(JSON.stringify(out));
          process.exit(0);
          `,
          ],
          env: bunEnv,
          stderr: "inherit",
        });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        const each = {
          handled: "rejected: source failed",
          strayWhenHandled: [],
          reportedWhenIgnored: ["source failed"],
        };
        const everyConsumer = {
          "new Response(s).bytes()": each,
          "new Response(s).arrayBuffer()": each,
          "Bun.readableStreamToBytes": each,
          "Bun.readableStreamToArrayBuffer": each,
        };
        expect(JSON.parse(stdout)).toEqual({
          "before the first await": everyConsumer,
          "after an await": everyConsumer,
        });
        expect(exitCode).toBe(0);
      },
    );
  });

  describe("pipes", () => {
    test("pipeTo a WritableStream whose write() rejects on the second chunk: cancel(reason) once, the parked write settles, pipeTo rejects", async () => {
      const t = tally();
      let secondWrite;
      const rs = direct(t, async c => {
        c.write("one");
        await c.flush();
        secondWrite = c.write("two");
        await c.flush();
        await new Promise(() => {}); // still open when the sink fails
      });
      let n = 0;
      const ws = new WritableStream({
        write() {
          if (++n === 2) throw new Error("sink refused");
        },
      });
      const result = await settle(rs.pipeTo(ws));
      await later();
      expect({
        result,
        pulls: t.pulls,
        cancels: t.cancels.map(e => e?.message ?? e),
        secondWriteSettled: "ok" in (await settle(Promise.resolve(secondWrite))),
      }).toEqual({
        result: { err: "sink refused" },
        pulls: 1,
        cancels: ["sink refused"],
        secondWriteSettled: true,
      });
    });

    test("pipeTo with an AbortSignal aborted mid-body cancels the source once with the abort reason", async () => {
      const t = tally();
      const ac = new AbortController();
      const rs = direct(t, async c => {
        c.write("one");
        await c.flush();
        ac.abort(new Error("stop"));
        await later();
        c.write("two");
        c.close();
      });
      const chunks = [];
      const result = await settle(
        rs.pipeTo(new WritableStream({ write: v => void chunks.push(txt(v)) }), { signal: ac.signal }),
      );
      await later();
      expect({ result, pulls: t.pulls, cancels: t.cancels.map(e => e?.message ?? e), chunks }).toEqual({
        result: { err: "stop" },
        pulls: 1,
        cancels: ["stop"],
        chunks: ["one"],
      });
    });

    test("pipeTo with preventCancel: the writable failing does not call the source's cancel()", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        c.write("one");
        await c.flush();
        c.write("two");
        await c.flush();
        c.close();
      });
      const ws = new WritableStream({
        write() {
          throw new Error("sink refused");
        },
      });
      const result = await settle(rs.pipeTo(ws, { preventCancel: true }));
      await later();
      expect({ result, cancels: t.cancels.length }).toEqual({ result: { err: "sink refused" }, cancels: 0 });
    });

    test("pipeThrough a TransformStream whose transform() throws errors the readable side and cancels the source", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        c.write("one");
        await c.flush();
        c.write("two");
        await c.flush();
        await new Promise(() => {}); // still open when the transform fails
      });
      let n = 0;
      const ts = new TransformStream({
        transform(chunk, controller) {
          if (++n === 2) throw new Error("transform failed");
          controller.enqueue(chunk);
        },
      });
      const result = await settle(Bun.readableStreamToText(rs.pipeThrough(ts)));
      await later();
      expect({ result, pulls: t.pulls, cancels: t.cancels.map(e => e?.message ?? e) }).toEqual({
        result: { err: "transform failed" },
        pulls: 1,
        cancels: ["transform failed"],
      });
    });

    test("tee(): cancelling one branch immediately still lets the other read the whole body", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        for (const part of ["a", "b", "c"]) {
          c.write(part);
          await c.flush();
        }
        c.close();
      });
      const [a, b] = rs.tee();
      // a.cancel() resolves once the source is done (both branches settled), so it must not be awaited before b is read.
      const cancelled = a.cancel("not interested");
      expect({ b: await Bun.readableStreamToText(b), pulls: t.pulls, cancels: t.cancels.length }).toEqual({
        b: "abc",
        pulls: 1,
        cancels: 0,
      });
      await cancelled;
    });

    test("tee(): cancelling both branches cancels the source once with both reasons", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        c.write("a");
        await c.flush();
        await new Promise(() => {});
      });
      const [a, b] = rs.tee();
      const ra = a.getReader();
      await ra.read();
      await Promise.all([ra.cancel("ra"), b.cancel("rb")]);
      await later();
      expect({ pulls: t.pulls, cancels: t.cancels }).toEqual({ pulls: 1, cancels: [["ra", "rb"]] });
    });
  });

  describe("async generator bodies", () => {
    test("a generator that yields then throws rejects text() with its error and runs finally once", async () => {
      const events = [];
      async function* gen() {
        try {
          yield "a";
          await later();
          throw new Error("gen failed");
        } finally {
          events.push("finally");
        }
      }
      expect({ result: await settle(new Response(gen()).text()), events }).toEqual({
        result: { err: "gen failed" },
        events: ["finally"],
      });
    });

    test("breaking out of for-await over a generator-backed Response body calls return() once", async () => {
      const events = [];
      async function* gen() {
        try {
          yield "a";
          await later();
          yield "b";
          await later();
          yield "c";
        } finally {
          events.push("return");
          await later();
          events.push("after await in finally");
        }
      }
      const body = new Response(gen()).body;
      for await (const chunk of body) {
        events.push("chunk:" + txt(chunk));
        break;
      }
      await later();
      await later();
      expect(events).toEqual(["chunk:a", "return", "after await in finally"]);
    });

    test("a generator yielding an empty chunk, a string, a Uint8Array and an ArrayBuffer produces their concatenation", async () => {
      async function* gen() {
        yield new Uint8Array(0);
        yield "str ";
        yield new TextEncoder().encode("bytes ");
        yield new TextEncoder().encode("buffer").buffer;
      }
      expect(await new Response(gen()).text()).toBe("str bytes buffer");
    });

    test("a generator yielding an unsupported value (a Blob) rejects the body with a TypeError", async () => {
      async function* gen() {
        yield "a";
        yield new Blob(["blob"]);
      }
      const result = await settle(new Response(gen()).text());
      expect("err" in result).toBe(true);
    });
  });

  describe("node:stream interop", () => {
    test("Readable.fromWeb(direct): pull() once, data in order, 'end' after close()", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        for (const part of ["a", "b", "c"]) {
          c.write(part);
          await c.flush();
        }
        c.close();
      });
      const readable = Readable.fromWeb(rs);
      const events = [];
      readable.on("data", d => events.push("data:" + txt(d)));
      await new Promise((resolve, reject) => {
        readable.on("end", () => (events.push("end"), resolve()));
        readable.on("error", reject);
      });
      const data = events
        .filter(e => e.startsWith("data:"))
        .map(e => e.slice(5))
        .join("");
      expect({ data, last: events.at(-1), pulls: t.pulls, cancels: t.cancels.length }).toEqual({
        data: "abc",
        last: "end",
        pulls: 1,
        cancels: 0,
      });
    });

    test("Readable.fromWeb(direct): close(error) becomes 'error' with that error, no 'end'", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        c.write("a");
        await c.flush();
        c.close(new Error("source failed"));
      });
      const readable = Readable.fromWeb(rs);
      const events = [];
      readable.on("data", d => events.push("data:" + txt(d)));
      readable.on("end", () => events.push("end"));
      const err = await new Promise(resolve => readable.on("error", resolve));
      expect({ events, err: err.message, pulls: t.pulls }).toEqual({
        events: ["data:a"],
        err: "source failed",
        pulls: 1,
      });
    });

    test("Duplex.fromWeb(direct): close(error) after a flushed chunk emits 'data' with it, then 'error'", async () => {
      const t = tally();
      const readable = direct(t, async c => {
        c.write("a");
        await c.flush();
        c.close(new Error("source failed"));
      });
      const duplex = Duplex.fromWeb({ readable, writable: new WritableStream() });
      const events = [];
      duplex.on("data", d => events.push("data:" + txt(d)));
      duplex.on("end", () => events.push("end"));
      duplex.on("error", e => events.push("error:" + e.message));
      // 'close' follows 'error' and a clean 'end' alike, so a missing 'error' fails the assertion.
      await new Promise(resolve => duplex.on("close", resolve));
      expect({ events, pulls: t.pulls }).toEqual({ events: ["data:a", "error:source failed"], pulls: 1 });
    });

    test("Readable.fromWeb(direct).destroy(err) cancels the source once", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        c.write("a");
        await c.flush();
        await new Promise(() => {});
      });
      const readable = Readable.fromWeb(rs);
      const errored = new Promise(resolve => readable.once("error", resolve));
      await new Promise(resolve => readable.once("data", resolve));
      readable.destroy(new Error("torn down"));
      expect((await errored).message).toBe("torn down");
      await later();
      expect({ pulls: t.pulls, cancels: t.cancels.map(e => e?.message ?? e) }).toEqual({
        pulls: 1,
        cancels: ["torn down"],
      });
    });

    test("direct.pipeTo(Writable.toWeb(nodeWritable)) with highWaterMark 1 delivers everything in order", async () => {
      const t = tally();
      const parts = Array.from({ length: 20 }, (_, i) => "chunk" + i + ";");
      const rs = direct(t, async c => {
        for (const p of parts) await c.write(p);
        c.close();
      });
      const seen = [];
      const nodeWritable = new Writable({
        highWaterMark: 1,
        write(chunk, _enc, cb) {
          seen.push(txt(chunk));
          setImmediate(cb);
        },
      });
      await rs.pipeTo(Writable.toWeb(nodeWritable));
      expect({ body: seen.join(""), pulls: t.pulls }).toEqual({ body: parts.join(""), pulls: 1 });
    });

    test("stream.pipeline(Readable.fromWeb(direct), throwing transform, sink) reports the error once and cancels the source once", async () => {
      const t = tally();
      const rs = direct(t, async c => {
        for (const p of ["a", "b", "c"]) {
          c.write(p);
          await c.flush();
        }
        await new Promise(() => {}); // still open when the transform fails
      });
      let n = 0;
      const transform = new PassThrough({
        transform(chunk, _enc, cb) {
          if (++n === 2) return cb(new Error("transform failed"));
          cb(null, chunk);
        },
      });
      const sink = new Writable({ write: (_c, _e, cb) => cb() });
      const errors = [];
      await new Promise(resolve =>
        pipeline(Readable.fromWeb(rs), transform, sink, err => (errors.push(err?.message), resolve())),
      );
      await later();
      expect({ errors, pulls: t.pulls, cancels: t.cancels.map(e => e?.message ?? e) }).toEqual({
        errors: ["transform failed"],
        pulls: 1,
        cancels: ["transform failed"],
      });
    });

    test("finished(Readable.fromWeb(direct)) resolves after close() and rejects after close(error)", async () => {
      const ok = Readable.fromWeb(direct(tally(), async c => (c.write("a"), await c.flush(), c.close())));
      ok.resume();
      const bad = Readable.fromWeb(
        direct(tally(), async c => (c.write("a"), await c.flush(), c.close(new Error("source failed")))),
      );
      bad.resume();
      const results = await Promise.all([
        settle(new Promise((res, rej) => finished(ok, e => (e ? rej(e) : res("finished"))))),
        settle(new Promise((res, rej) => finished(bad, e => (e ? rej(e) : res("finished"))))),
      ]);
      expect(results).toEqual([{ ok: "finished" }, { err: "source failed" }]);
    });

    test("Readable.toWeb(nodeReadable) → Response.text() with destroy(err) mid-stream rejects with that error", async () => {
      const readable = new Readable({ read() {} });
      const text = settle(new Response(Readable.toWeb(readable)).text());
      readable.push("a");
      await later();
      readable.destroy(new Error("node source failed"));
      expect(await text).toEqual({ err: "node source failed" });
    });
  });
});

// node:vm's `timeout` stops a run with a termination request, and the process keeps running. Each loop spins
// on one operation under a timeout, so some rounds terminate in the middle of it.
describe.concurrent("a node:vm timeout inside a streams operation", () => {
  test.each([
    [
      "getWriter() on an erroring stream",
      `for (;;) {
        let controller;
        const stream = new WritableStream({ start(c) { controller = c; } });
        controller.error(new Error("boom"));
        stream.getWriter();
      }`,
    ],
    ["a writer's releaseLock()", `for (;;) new WritableStream({}).getWriter().releaseLock();`],
  ])("doesn't crash during %s", async (_name, loop) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const vm = require("node:vm");
        globalThis.spin = () => { ${loop} };
        let timeouts = 0;
        for (let i = 0; i < 100; i++) {
          try {
            vm.runInThisContext("spin()", { timeout: 2 });
          } catch (e) {
            if (e?.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw e;
            timeouts++;
          }
          await new Promise(resolve => setImmediate(resolve));
          await new Promise(resolve => setImmediate(resolve));
        }
        console.log("timeouts", timeouts);
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "timeouts 100\n", stderr: "" });
    expect(exitCode).toBe(0);
  });
});

describe("a byte stream gets a chunk that fs.write() is reading", () => {
  const content = size => Uint8Array.from({ length: size }, (_, i) => i * 7 + (i >> 8));

  function write(fd, chunk, position) {
    const { promise, resolve, reject } = Promise.withResolvers();
    fsWrite(fd, chunk, 0, chunk.byteLength, position, error => (error ? reject(error) : resolve()));
    return promise;
  }

  // Saves each chunk of `source` and passes it on at the same time.
  async function saveAndPassOn(source, path) {
    let controller;
    const stream = new ReadableStream({ type: "bytes", start: c => void (controller = c) });
    const passedOn = new Response(stream).bytes();
    const fd = openSync(path, "w");
    const writes = [];
    let position = 0;
    try {
      for await (const chunk of source) {
        const { byteLength } = chunk;
        writes.push(write(fd, chunk, position));
        controller.enqueue(chunk);
        position += byteLength;
      }
      controller.close();
    } catch (error) {
      controller.error(error);
      await passedOn.catch(() => {});
      throw error;
    } finally {
      await Promise.all(writes);
      closeSync(fd);
    }
    return { passedOn: Bun.hash(await passedOn), saved: Bun.hash(readFileSync(path)) };
  }

  async function overSocket(bytes, path) {
    await using server = net.createServer(socket => socket.end(bytes)).listen(0, "127.0.0.1");
    await once(server, "listening");
    return await saveAndPassOn(net.connect(server.address().port, "127.0.0.1"), path);
  }

  async function asRequestBody(bytes, path) {
    const result = Promise.withResolvers();
    await using server = http.createServer(async (request, response) => {
      await saveAndPassOn(request, path).then(result.resolve, result.reject);
      response.end();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, { method: "POST", body: bytes });
    await response.arrayBuffer();
    return await result.promise;
  }

  async function asBodyForServe(bytes, path) {
    const result = Promise.withResolvers();
    await using server = Bun.serve({
      port: 0,
      async fetch(request) {
        await saveAndPassOn(request.body, path).then(result.resolve, result.reject);
        return new Response();
      },
    });
    await (await fetch(server.url, { method: "POST", body: bytes })).arrayBuffer();
    return await result.promise;
  }

  const sources = {
    "new Uint8Array()": (bytes, path) => saveAndPassOn([new Uint8Array(bytes)], path),
    "Buffer.alloc()": (bytes, path) => saveAndPassOn([Buffer.alloc(bytes.length, bytes)], path),
    "Bun.file().stream()": (bytes, path, input) => saveAndPassOn(file(input).stream(), path),
    "fs.createReadStream()": (bytes, path, input) => saveAndPassOn(createReadStream(input), path),
    "a node:net socket": overSocket,
    "a request of node:http": asRequestBody,
    "a request of Bun.serve()": asBodyForServe,
  };
  for (const [name, run] of Object.entries(sources)) {
    test.each([3000, 1024 * 1024])(`${name}, %d bytes`, async size => {
      const bytes = content(size);
      using dir = tempDir("byte-stream-chunk", {});
      const input = join(String(dir), "input");
      writeFileSync(input, bytes);
      const hash = Bun.hash(bytes);
      expect(await run(bytes, join(String(dir), "saved"), input)).toEqual({ passedOn: hash, saved: hash });
    });
  }

  async function duringWrite(run) {
    using dir = tempDir("byte-stream-pinned", {});
    const path = join(String(dir), "saved");
    const fd = openSync(path, "w");
    const writes = [];
    try {
      await run(chunk => void writes.push(write(fd, chunk, 0)));
    } finally {
      await Promise.all(writes);
      closeSync(fd);
    }
    return new Uint8Array(readFileSync(path));
  }

  test("the stream has bytes of its own", async () => {
    const chunk = content(3000);
    const saved = await duringWrite(async startWrite => {
      let controller;
      const stream = new ReadableStream({ type: "bytes", start: c => void (controller = c) });
      startWrite(chunk);
      controller.enqueue(chunk);
      const { value } = await stream.getReader().read();
      expect(value).toEqual(content(3000));
      expect(value.buffer).not.toBe(chunk.buffer);
    });
    expect(saved).toEqual(content(3000));
    expect(chunk).toEqual(content(3000));
  });

  test("read(view) and respondWithNewView() take such a view", async () => {
    const view = content(3000);
    const saved = await duringWrite(async startWrite => {
      const stream = new ReadableStream({
        type: "bytes",
        pull(controller) {
          const answer = new Uint8Array(3000).fill(5);
          startWrite(answer);
          controller.byobRequest.respondWithNewView(answer);
        },
      });
      const { value } = await stream.getReader({ mode: "byob" }).read(view);
      expect(value).toEqual(new Uint8Array(3000).fill(5));
    });
    expect(saved).toEqual(new Uint8Array(3000).fill(5));

    expect(
      await duringWrite(async startWrite => {
        const other = content(3000);
        startWrite(other);
        const stream = new ReadableStream({ type: "bytes", start: c => c.enqueue(new Uint8Array(10).fill(9)) });
        const { value } = await stream.getReader({ mode: "byob" }).read(other);
        expect(value).toEqual(new Uint8Array(10).fill(9));
      }),
    ).toEqual(content(3000));
  });

  test("a chunk that can't be transferred is still refused", () => {
    let controller;
    new ReadableStream({ type: "bytes", start: c => void (controller = c) });
    const memory = new WebAssembly.Memory({ initial: 1 });
    expect(() => controller.enqueue(new Uint8Array(memory.buffer))).toThrow(TypeError);
    expect(memory.buffer.byteLength).toBe(65536);
    expect(() => controller.enqueue(new Uint8Array(new SharedArrayBuffer(8)))).toThrow(TypeError);
    expect(() => controller.enqueue(new Uint8Array(0))).toThrow(TypeError);
  });
});
