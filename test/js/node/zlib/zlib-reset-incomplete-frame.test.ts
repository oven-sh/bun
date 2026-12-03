// reset() of a gzip compressor whose open member has already given output.
// Node.js refuses it since v26.11.0 (nodejs/node#66179), because the bytes that
// are already out cannot be taken back. All tests in this file run in both Bun and Node.js:
// `bun test` runs them here, and the last test runs this same file under Node.js.
import assert from "node:assert";
import { finished } from "node:stream/promises";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const { Z_BUF_ERROR, Z_DEFAULT_STRATEGY, Z_FINISH, Z_NO_FLUSH, Z_STREAM_ERROR, Z_SYNC_FLUSH } = zlib.constants;

// The tests reach `_handle`, `_writeState` and `_processChunk`, and the types have no `reset()` for Gzip.
type Stream = any;
type Handle = any;
type Report = { message: string; errno: number; code: string };

const refusal: Report = {
  message: "Cannot reset a gzip stream with an incomplete member; end the stream or start a new gzip compressor",
  errno: Z_STREAM_ERROR,
  code: "ERR_ZLIB_INCOMPLETE_FRAME",
};

// Without an 'error' listener, a stream that reset() destroys throws its error from process.nextTick,
// into the test that runs by then. Each test reads the error from finished().
function quiet(stream: Stream): Stream {
  return stream.on("error", () => {});
}

// A write that fails destroys the stream and does not call its callback, so 'error' and 'close'
// settle the promise too.
function settled(stream: Stream, start: (callback: (error?: Error | null) => void) => void) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const onError = (error: Error) => reject(error);
  const onClose = () => reject(new Error("the stream closed before the callback ran"));
  stream.once("error", onError);
  stream.once("close", onClose);
  start(error => (error ? reject(error) : resolve()));
  return promise.finally(() => {
    stream.off("error", onError);
    stream.off("close", onClose);
  });
}

function flushed(stream: Stream, kind?: number) {
  return settled(stream, callback => (kind === undefined ? stream.flush(callback) : stream.flush(kind, callback)));
}

function written(stream: Stream, chunk: string | Buffer) {
  return settled(stream, callback => stream.write(chunk, callback));
}

function collect(stream: Stream): Buffer[] {
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  return chunks;
}

function reportsOf(handle: Handle, onReport?: (error: Error) => void): Report[] {
  const reports: Report[] = [];
  handle.onerror = (message: string, errno: number, code: string) => {
    reports.push({ message, errno, code });
    onReport?.(Object.assign(new Error(message), { errno, code }));
  };
  return reports;
}

function init(handle: Handle, writeState: Uint32Array, callback: () => void) {
  handle.init(15, 6, 8, Z_DEFAULT_STRATEGY, writeState, callback, undefined);
}

describe("Gzip: reset() in an open member", () => {
  test("after output and then a write that gives none", async () => {
    const stream = quiet(zlib.createGzip());
    const chunks = collect(stream);
    stream.write("hello");
    await flushed(stream);
    const given = Buffer.concat(chunks).length;
    assert.ok(given > 0);
    // This write stays in the compressor. The member is still open, and part of it is out.
    await written(stream, "world");
    assert.strictEqual(Buffer.concat(chunks).length, given);

    // It returns as an allowed reset() does. The stream is destroyed by then, and 'error' follows.
    assert.strictEqual(stream.reset(), undefined);
    assert.strictEqual(stream.destroyed, true);
    await assert.rejects(finished(stream), { name: "Error", ...refusal });
  });

  test("is allowed once a finish flush completed it, and the next one is guarded again", async () => {
    const stream = quiet(zlib.createGzip());
    const chunks = collect(stream);
    stream.write("hello");
    // This output makes the member open. The finish flush then completes it.
    await flushed(stream);
    assert.ok(Buffer.concat(chunks).length > 0);
    await flushed(stream, Z_FINISH);
    stream.reset();
    assert.strictEqual(stream.destroyed, false);
    stream.write("world");
    await flushed(stream, Z_FINISH);
    // Two complete members decode as one.
    assert.strictEqual(zlib.gunzipSync(Buffer.concat(chunks)).toString(), "helloworld");

    stream.reset();
    stream.write("again");
    await flushed(stream);
    stream.reset();
    assert.strictEqual(stream.destroyed, true);
    await assert.rejects(finished(stream), { code: "ERR_ZLIB_INCOMPLETE_FRAME" });
  });

  test("inside a 'data' listener", async () => {
    const stream = quiet(zlib.createGzip());
    const done = finished(stream);
    const { promise: destroyed, resolve } = Promise.withResolvers<boolean>();
    stream.once("data", () => {
      stream.reset();
      resolve(stream.destroyed);
    });
    stream.write("hello");
    stream.flush();
    // A stream that ends before its first 'data' settles `done`, and 'data' never comes.
    const early = done.then(() => Promise.reject(new Error("the stream finished before 'data'")));
    assert.strictEqual(await Promise.race([destroyed, early]), true);
    await assert.rejects(done, { code: "ERR_ZLIB_INCOMPLETE_FRAME" });
  });

  test("inside a 'data' listener, when a long finish write has one more chunk to give", async () => {
    // The 5,000 bytes wait for the first write. So they are the last chunk, and one native write takes them with
    // Z_FINISH. At level 0 that write fills the output buffer of 64 bytes about 80 times.
    async function run(resetAt: number) {
      const stream = quiet(zlib.createGzip({ level: 0, chunkSize: 64 }));
      const done = finished(stream);
      let chunks = 0;
      let destroyed: boolean | undefined;
      stream.on("data", () => {
        if (++chunks === resetAt) {
          stream.reset();
          destroyed = stream.destroyed;
        }
      });
      stream.write("a");
      stream.end(Buffer.alloc(5000, "a"));
      const error = await done.then(
        () => undefined,
        (error: NodeJS.ErrnoException) => error,
      );
      return { chunks, destroyed, code: error?.code };
    }
    const whole = await run(0);
    assert.deepStrictEqual(
      { ...whole, chunks: whole.chunks > 70 },
      { chunks: true, destroyed: undefined, code: undefined },
    );
    // At the chunk before the last one, the end of the member is not out yet.
    assert.deepStrictEqual(await run(whole.chunks - 1), {
      chunks: whole.chunks - 1,
      destroyed: true,
      code: "ERR_ZLIB_INCOMPLETE_FRAME",
    });
  });

  test("while nobody reads, when a long finish write has more chunks to give", async () => {
    // The stream takes the options of a Transform too. Their types are not in ZlibOptions.
    const options = { level: 0, chunkSize: 2048, readableHighWaterMark: 1 } as zlib.ZlibOptions;
    const stream = quiet(zlib.createGzip(options));
    const done = finished(stream);
    stream.end(Buffer.alloc(5000, "a"));
    // With its first chunk unread, the stream puts the next write off until something reads: it replaces _read().
    const deadline = Date.now() + 30_000;
    while (!Object.hasOwn(stream, "_read")) {
      assert.ok(Date.now() < deadline, "the stream never waited for a reader");
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.strictEqual(stream.readableLength, 2048);

    stream.reset();
    assert.strictEqual(stream.destroyed, true);
    await assert.rejects(done, { code: "ERR_ZLIB_INCOMPLETE_FRAME" });
  });

  test("after a synchronous _processChunk()", async () => {
    const stream = quiet(zlib.createGzip());
    const handle = stream._handle;
    // A synchronous _processChunk() closes the handle when it returns. minizlib keeps it open this way.
    const close = handle.close;
    handle.close = () => {};
    const output = stream._processChunk(Buffer.from("hello"), Z_SYNC_FLUSH);
    stream._handle = handle;
    handle.close = close;
    assert.ok(output.length > 0);

    stream.reset();
    assert.strictEqual(stream.destroyed, true);
    await assert.rejects(finished(stream), { code: "ERR_ZLIB_INCOMPLETE_FRAME" });
  });

  test("on the native handle, reports to onerror and keeps what is open", () => {
    const stream = quiet(zlib.createGzip());
    const handle = stream._handle;
    const reports = reportsOf(handle);
    const input = Buffer.from("hello hello hello hello");
    const output = Buffer.alloc(4096);
    try {
      // 4 bytes of room: the output starts, and its end does not fit.
      handle.writeSync(Z_FINISH, input, 0, input.length, output, 0, 4);
      handle.reset();
      assert.deepStrictEqual(reports, [refusal]);

      // The refused reset() dropped nothing: the rest arrives, and all of it decodes.
      const unread = stream._writeState[1];
      handle.writeSync(Z_FINISH, input, input.length - unread, unread, output, 4, output.length - 4);
      const length = output.length - stream._writeState[0];
      assert.strictEqual(zlib.gunzipSync(output.subarray(0, length)).toString(), input.toString());

      // The member is complete now, so reset() is allowed.
      handle.reset();
      assert.strictEqual(reports.length, 1);
    } finally {
      stream.destroy();
    }
  });

  test("on the native handle, after output and then a write that gives none", () => {
    const stream = quiet(zlib.createGzip());
    const handle = stream._handle;
    const reports = reportsOf(handle);
    const input = Buffer.from("hello");
    const output = Buffer.alloc(4096);
    try {
      handle.writeSync(Z_SYNC_FLUSH, input, 0, input.length, output, 0, output.length);
      assert.ok(stream._writeState[0] < output.length);
      handle.writeSync(Z_NO_FLUSH, input, 0, input.length, output, 0, output.length);
      assert.deepStrictEqual([...stream._writeState], [output.length, 0]);
      handle.reset();
      assert.deepStrictEqual(reports, [refusal]);
      // The refusal leaves the member open, so the next one is refused too.
      handle.reset();
      assert.deepStrictEqual(reports, [refusal, refusal]);
    } finally {
      stream.destroy();
    }
  });

  // Node.js does each asynchronous write on its thread pool. Bun does a write of up to 4,096 bytes at once.
  for (const size of [5, 1 << 16]) {
    test(`on the native handle, after an asynchronous write() of ${size} bytes`, async () => {
      const stream = quiet(zlib.createGzip());
      const handle = new stream._handle.constructor(zlib.constants.GZIP);
      stream.destroy();
      const { promise: wrote, resolve, reject } = Promise.withResolvers<void>();
      // Node.js writes the result of a write through a pointer to this array, so the array has to stay referenced.
      const writeState = new Uint32Array(2);
      init(handle, writeState, resolve);
      const reports = reportsOf(handle, reject);
      const input = Buffer.alloc(size, "a");
      const output = Buffer.alloc(4096);
      try {
        handle.write(Z_SYNC_FLUSH, input, 0, input.length, output, 0, output.length);
        await wrote;
        assert.ok(writeState[0] < output.length);
        handle.reset();
        assert.deepStrictEqual(reports, [refusal]);
      } finally {
        handle.close();
      }
    });
  }

  test("on the native handle, a second init() forgets the output of the first one", () => {
    const stream = quiet(zlib.createGzip());
    const handle = stream._handle;
    const reports = reportsOf(handle);
    const input = Buffer.from("hello");
    const output = Buffer.alloc(4096);
    try {
      handle.writeSync(Z_SYNC_FLUSH, input, 0, input.length, output, 0, output.length);
      assert.ok(stream._writeState[0] < output.length);

      init(handle, stream._writeState, () => {});
      handle.reset();
      assert.deepStrictEqual(reports, []);

      handle.writeSync(Z_FINISH, input, 0, input.length, output, 0, output.length);
      const length = output.length - stream._writeState[0];
      assert.strictEqual(zlib.gunzipSync(output.subarray(0, length)).toString(), input.toString());
    } finally {
      stream.destroy();
    }
  });
});

describe("Gzip: the first deflate() call puts out the header", () => {
  const input = Buffer.from("hello");

  test("reset() after params() is refused, because params() flushes", async () => {
    const stream = quiet(zlib.createGzip());
    await settled(stream, callback => stream.params(1, Z_DEFAULT_STRATEGY, callback));
    stream.reset();
    assert.strictEqual(stream.destroyed, true);
    await assert.rejects(finished(stream), { code: "ERR_ZLIB_INCOMPLETE_FRAME" });
  });

  test("a finish write completes the member only if its end fits in the output", () => {
    // At level 0 a member is 10 bytes of header, one stored block of 5 + n bytes, and 8 bytes of trailer.
    for (const [length, expected] of [
      [64 - 23, []],
      [64 - 22, [refusal]],
    ] as const) {
      const stream = quiet(zlib.createGzip({ level: 0 }));
      const handle = stream._handle;
      const reports = reportsOf(handle);
      const output = Buffer.alloc(64);
      try {
        handle.writeSync(Z_FINISH, Buffer.alloc(length, "a"), 0, length, output, 0, output.length);
        // The output is full in both cases.
        assert.deepStrictEqual([...stream._writeState], [0, 0]);
        handle.reset();
        assert.deepStrictEqual(reports, expected);
      } finally {
        stream.destroy();
      }
    }
  });

  test("a write with no room for the header gives no output, and reset() is allowed", () => {
    const stream = quiet(zlib.createGzip());
    const handle = stream._handle;
    const reports = reportsOf(handle);
    try {
      handle.writeSync(Z_NO_FLUSH, input, 0, input.length, Buffer.alloc(64), 0, 0);
      assert.deepStrictEqual([...stream._writeState], [0, input.length]);
      handle.reset();
      assert.deepStrictEqual(reports, []);
    } finally {
      stream.destroy();
    }
  });

  test("a write after the end of the member fails and gives no output, and reset() is allowed", () => {
    const stream = quiet(zlib.createGzip());
    const handle = stream._handle;
    const reports = reportsOf(handle);
    const output = Buffer.alloc(64);
    try {
      handle.writeSync(Z_FINISH, input, 0, input.length, output, 0, output.length);
      assert.deepStrictEqual(reports, []);
      handle.writeSync(Z_NO_FLUSH, input, 0, input.length, output, 0, output.length);
      assert.deepStrictEqual(reports, [{ message: "stream error", errno: Z_STREAM_ERROR, code: "Z_STREAM_ERROR" }]);
      handle.reset();
      assert.strictEqual(reports.length, 1);
    } finally {
      stream.destroy();
    }
  });
});

describe("Gzip: a deflate() result that is not the end of the member leaves it open", () => {
  const input = Buffer.from("hello");
  const member = zlib.gzipSync(input, { level: 0 });
  // A finish write into this much room stops 7 bytes before the end of the trailer.
  const room = member.length - 7;

  test("a finish write with new input gives the pending end and then fails (Z_BUF_ERROR with output)", () => {
    const stream = quiet(zlib.createGzip({ level: 0 }));
    const handle = stream._handle;
    const reports = reportsOf(handle);
    const output = Buffer.alloc(64);
    try {
      handle.writeSync(Z_FINISH, input, 0, input.length, output, 0, room);
      assert.deepStrictEqual(reports, []);

      handle.writeSync(Z_FINISH, input, 0, input.length, output, room, output.length - room);
      assert.deepStrictEqual(reports, [{ message: "buffer error", errno: Z_BUF_ERROR, code: "Z_BUF_ERROR" }]);
      // The write that failed gave the 7 bytes. Each byte of the member is out now.
      assert.deepStrictEqual(output.subarray(0, member.length), member);

      // deflate() has not returned Z_STREAM_END, so the member is still open.
      handle.reset();
      assert.deepStrictEqual(reports.slice(1), [refusal]);

      // A finish write with no input returns Z_STREAM_END and gives no output.
      handle.writeSync(Z_FINISH, input, 0, 0, output, member.length, output.length - member.length);
      assert.deepStrictEqual([...stream._writeState], [output.length - member.length, 0]);
      handle.reset();
      assert.strictEqual(reports.length, 2);
    } finally {
      stream.destroy();
    }
  });

  test("a finish write whose room is exactly the pending end (Z_OK, not Z_STREAM_END)", () => {
    const stream = quiet(zlib.createGzip({ level: 0 }));
    const handle = stream._handle;
    const reports = reportsOf(handle);
    const output = Buffer.alloc(64);
    try {
      handle.writeSync(Z_FINISH, input, 0, input.length, output, 0, room);
      handle.writeSync(Z_FINISH, input, 0, 0, output, room, 7);
      assert.deepStrictEqual([...stream._writeState], [0, 0]);
      assert.deepStrictEqual(reports, []);
      assert.deepStrictEqual(output.subarray(0, member.length), member);

      handle.reset();
      assert.deepStrictEqual(reports, [refusal]);
    } finally {
      stream.destroy();
    }
  });

  test("a write that is not a finish write, after a finish write that did not fit (Z_STREAM_ERROR, no output)", () => {
    const stream = quiet(zlib.createGzip({ level: 0 }));
    const handle = stream._handle;
    const reports = reportsOf(handle);
    const output = Buffer.alloc(64, 0xee);
    try {
      handle.writeSync(Z_FINISH, input, 0, input.length, output, 0, room);
      handle.writeSync(Z_NO_FLUSH, input, 0, input.length, output, room, output.length - room);
      assert.deepStrictEqual(reports, [{ message: "stream error", errno: Z_STREAM_ERROR, code: "Z_STREAM_ERROR" }]);
      // Z_STREAM_ERROR is decided before deflate() writes: the 7 bytes are still pending.
      assert.deepStrictEqual(output.subarray(room), Buffer.alloc(output.length - room, 0xee));

      handle.reset();
      assert.deepStrictEqual(reports.slice(1), [refusal]);
    } finally {
      stream.destroy();
    }
  });
});

// Node.js refuses none of these, also in the middle of a long write. Bun has made the next chunks of that write by then.
const plain = Buffer.alloc(60_000, 0xff);
const neverRefused: [name: string, input: Buffer, unpack?: (packed: Buffer) => Buffer][] = [
  ["Deflate", plain, zlib.inflateSync],
  ["DeflateRaw", plain, zlib.inflateRawSync],
  ["Inflate", zlib.deflateSync(plain, { level: 0 })],
  ["InflateRaw", zlib.deflateRawSync(plain, { level: 0 })],
  ["Gunzip", zlib.gzipSync(plain, { level: 0 })],
  ["Unzip", zlib.gzipSync(plain, { level: 0 })],
];

for (const [name, input, unpack] of neverRefused) {
  test(`${name}: reset() inside a 'data' listener of a long write is allowed`, async () => {
    async function run(resetAt: number) {
      const stream = quiet(new (zlib as any)[name]({ level: 0, chunkSize: 1024 }));
      const done = finished(stream);
      const afterReset: Buffer[] = [];
      let chunks = 0;
      let destroyed: boolean | undefined;
      let read = 0;
      stream.on("data", (chunk: Buffer) => {
        if (chunks >= resetAt) afterReset.push(chunk);
        if (++chunks === resetAt) {
          stream.reset();
          [destroyed, read] = [stream.destroyed, stream.bytesWritten];
        }
      });
      stream.end(input);
      const error = await done.then(
        () => undefined,
        (error: NodeJS.ErrnoException) => error,
      );
      return { chunks, destroyed, read, code: error?.code, afterReset: Buffer.concat(afterReset) };
    }
    const whole = await run(0);
    assert.deepStrictEqual([whole.chunks > 50, whole.destroyed, whole.code], [true, undefined, undefined]);

    const { chunks, destroyed, read, code, afterReset } = await run(2);
    assert.strictEqual(destroyed, false);
    if (unpack) {
      // A new stream starts at the reset: what follows is the rest of the input, packed on its own.
      assert.deepStrictEqual([code, read > 0], [undefined, true]);
      assert.deepStrictEqual(unpack(afterReset), input.subarray(read));
    } else {
      // The decoder takes the middle of the input for the start of a stream.
      assert.deepStrictEqual([chunks, code], [2, "Z_DATA_ERROR"]);
    }
  });
}

// Only in Bun: when Node.js runs this file it must not spawn itself again.
if (typeof Bun !== "undefined") {
  const { bunEnv, nodeExeAtLeast } = await import("harness");
  // Node.js refuses these resets since v26.11.0.
  const node = nodeExeAtLeast("26.11.0");

  describe("Node.js compatibility", () => {
    (node ? test : test.skip)("all tests pass in Node.js", async () => {
      // A direct run, not `node --test`: the runner mode forks a second node
      // process per file. node:test still exits non-zero on any failure.
      await using proc = Bun.spawn({
        cmd: [node!, "--v8-pool-size=1", fileURLToPath(import.meta.url)],
        env: { ...bunEnv, UV_THREADPOOL_SIZE: "2" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      assert.deepStrictEqual({ exitCode, output: exitCode === 0 ? "" : stdout + stderr }, { exitCode: 0, output: "" });
    });
  });
}
