import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { once } from "node:events";
import fs from "node:fs";
import { join } from "node:path";

// @types/node doesn't have it yet.
const { Utf8Stream } = fs as any;

const ways: Record<string, (stream: any) => Promise<unknown>> = {
  "end()": async stream => {
    stream.end();
    await once(stream, "close");
  },
  "flush() and end()": async stream => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    stream.flush((error?: Error) => (error ? reject(error) : resolve()));
    await promise;
    stream.end();
    await once(stream, "close");
  },
  "flushSync() and end()": async stream => {
    if (stream.writing) await once(stream, "drain");
    stream.flushSync();
    stream.end();
    await once(stream, "close");
  },
};

// Closes the descriptor when the test ends, unless a stream has it by then.
function descriptor(fd: number) {
  let owned = true;
  return {
    fd,
    handOver() {
      owned = false;
      return fd;
    },
    [Symbol.dispose]() {
      if (owned) fs.closeSync(fd);
    },
  };
}

async function written(options: object, chunks: (string | Buffer)[], finish: (stream: any) => Promise<unknown>) {
  using dir = tempDir("utf8-stream", {});
  const dest = join(String(dir), "file");
  const stream = new Utf8Stream({ dest, ...options });
  await once(stream, "ready");
  for (const chunk of chunks) stream.write(chunk);
  await finish(stream);
  return fs.readFileSync(dest, "utf8");
}

describe.each(Object.keys(ways))("Utf8Stream with Buffers writes all of them before %s", way => {
  test.each([
    { sync: true, minLength: 0 },
    { sync: true, minLength: 50 },
    { sync: false, minLength: 0 },
    { sync: false, minLength: 50 },
  ])("%j", async options => {
    const finish = ways[way];
    const long = ["a", "b", "c", "d"].map(letter => Buffer.alloc(60, letter).toString());
    for (const texts of [["one;"], ["one;", "two;"], long]) {
      const all = { ...options, contentMode: "buffer", maxWrite: 100 };
      const chunks = texts.map(text => Buffer.from(text));
      expect(await written(all, chunks, finish)).toBe(texts.join(""));
    }
  });
});

test("Utf8Stream.flushSync() writes what a failed write left and all that came after it", () => {
  using dir = tempDir("utf8-stream-failed", {});
  const dest = join(String(dir), "file");
  let fails = true;
  const writeSync = (fd: number, data: Buffer) => {
    if (fails) throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return fs.writeSync(fd, data);
  };
  const stream = new Utf8Stream({ dest, sync: true, contentMode: "buffer", maxWrite: 8, fs: { writeSync } });
  stream.on("error", () => {});
  const texts = ["first;", "ab", "cd", "efghijk"];
  for (const text of texts) stream.write(Buffer.from(text));
  fails = false;
  stream.flushSync();
  stream.destroy();
  expect(fs.readFileSync(dest, "utf8")).toBe(texts.join(""));
});

test.each([true, false])("Utf8Stream writes all characters of more than one byte, sync: %p", async sync => {
  const chunks = Array.from({ length: 50 }, (_, i) => `${i}: ` + "\u20ac\u{1f600}".repeat(1000));
  for (const minLength of [0, 5000]) {
    const result = await written({ sync, minLength }, chunks, ways["end()"]);
    expect(result === chunks.join("")).toBe(true);
  }
});

test("Utf8Stream.destroy() closes the file when the write that runs is done", async () => {
  using dir = tempDir("utf8-stream-destroy", {});
  const dest = join(String(dir), "file");
  const calls: string[] = [];
  const write = (
    fd: number,
    data: string,
    encoding: string,
    callback: (error: Error | null, written: number) => void,
  ) => {
    // Two parts: the rest of the first one is still written.
    fs.write(fd, data.slice(0, 5), null, encoding as BufferEncoding, (error, written) => {
      calls.push("written");
      callback(error, written);
    });
  };
  const close = (fd: number, callback: (error?: Error | null) => void) => {
    calls.push("close");
    fs.close(fd, callback);
  };
  const stream = new Utf8Stream({ dest, sync: false, fs: { write, close } });
  await once(stream, "ready");
  stream.write("0123456789");
  stream.write("never written");
  stream.destroy();
  await once(stream, "close");
  expect(calls).toEqual(["written", "written", "close"]);
  expect(fs.readFileSync(dest, "utf8")).toBe("0123456789");
});

test("Utf8Stream.destroy() from a 'write' listener closes the file after the rest of that write", async () => {
  using dir = tempDir("utf8-stream-listener", {});
  const dest = join(String(dir), "file");
  let unfinished = 0;
  const write = (
    fd: number,
    data: string,
    encoding: string,
    callback: (error: Error | null, written: number) => void,
  ) => {
    unfinished++;
    fs.write(fd, data.slice(0, 5), null, encoding as BufferEncoding, (error, written) => {
      unfinished--;
      callback(error, written);
    });
  };
  const close = (fd: number, callback: (error?: Error | null) => void) => {
    expect(unfinished).toBe(0);
    fs.close(fd, callback);
  };
  const stream = new Utf8Stream({ dest, sync: false, fs: { write, close } });
  await once(stream, "ready");
  stream.once("write", () => stream.destroy());
  stream.write("0123456789");
  await once(stream, "close");
  expect(fs.readFileSync(dest, "utf8")).toBe("0123456789");
});

// Each one calls destroy() or end() while the stream goes through what follows a write.
const closers: Record<string, { before?: (stream: any) => void; after?: (stream: any) => void }> = {
  "destroy() in a 'write' listener": { before: stream => stream.once("write", () => stream.destroy()) },
  "end() in a 'write' listener": { before: stream => stream.once("write", () => stream.end()) },
  "destroy() in a 'drain' listener": { before: stream => stream.once("drain", () => stream.destroy()) },
  "end() in a 'drain' listener": { before: stream => stream.once("drain", () => stream.end()) },
  "destroy() in a callback of flush()": { after: stream => stream.flush(() => stream.destroy()) },
  "end() in a callback of flush()": { after: stream => stream.flush(() => stream.end()) },
  "reopen() in a 'write' listener": {
    before: stream => {
      stream.once("write", () => stream.reopen());
      stream.once("drain", () => stream.end());
    },
  },
};

describe.each([false, true])("Utf8Stream closes the file after the rest of a partial write, sync: %p", sync => {
  test.each(Object.keys(closers))("%s", async name => {
    using dir = tempDir("utf8-stream-rest", {});
    const dest = join(String(dir), "file");
    const { before, after } = closers[name];
    const closed = new Set<number>();
    const faults: string[] = [];
    let unfinished = 0;
    const part = (fd: number, data: string) => {
      if (closed.has(fd)) faults.push("a write after close()");
      return data.slice(0, 5);
    };
    const stream = new Utf8Stream({
      dest,
      sync,
      fs: {
        write(fd: number, data: string, _: string, callback: (error: Error | null, written: number) => void) {
          const text = part(fd, data);
          unfinished++;
          fs.write(fd, text, null, "utf8", (error, written) => {
            unfinished--;
            callback(error, written);
          });
        },
        writeSync: (fd: number, data: string) => fs.writeSync(fd, part(fd, data)),
        // Quicker than any write.
        fsync: (_: number, callback: () => void) => callback(),
        close(fd: number, callback: (error?: Error | null) => void) {
          if (unfinished > 0) faults.push("close() during a write");
          closed.add(fd);
          fs.close(fd, callback);
        },
      },
    });
    await once(stream, "ready");
    const close = once(stream, "close");
    before?.(stream);
    stream.write("0123456789");
    after?.(stream);
    await close;
    expect(faults).toEqual([]);
    expect(fs.readFileSync(dest, "utf8")).toBe("0123456789");
  });
});

test("Utf8Stream makes no attempt after retryEAGAIN() has called destroy()", async () => {
  using dir = tempDir("utf8-stream-again", {});
  let attempts = 0;
  const { promise: refused, resolve } = Promise.withResolvers<void>();
  const stream = new Utf8Stream({
    dest: join(String(dir), "file"),
    sync: false,
    retryEAGAIN() {
      stream.destroy();
      resolve();
      return true;
    },
    fs: {
      write(_fd: number, _data: string, _encoding: string, callback: (error: Error | null, written: number) => void) {
        attempts++;
        setImmediate(callback, Object.assign(new Error("again"), { code: "EAGAIN" }), 0);
      },
    },
  });
  await once(stream, "ready");
  const close = once(stream, "close");
  stream.write("0123456789");
  await refused;
  await close;
  // Longer than the stream waits before it tries again.
  await Bun.sleep(300);
  expect(attempts).toBe(1);
});

// `failures` counts the calls of open() that fail.
const reopenings: Record<string, (stream: any, failures: { left: number }) => unknown> = {
  "destroy() while it opens": stream => {
    stream.reopen();
    stream.destroy();
  },
  "destroy() after it has opened": async stream => {
    stream.reopen();
    await once(stream, "ready");
    stream.destroy();
  },
  "two calls, destroy() while the first opens": stream => {
    stream.reopen();
    stream.reopen();
    stream.destroy();
  },
  "two calls, destroy() after the first": async stream => {
    stream.reopen();
    stream.reopen();
    await once(stream, "ready");
    stream.destroy();
  },
  "two calls, destroy() after both": async stream => {
    stream.reopen();
    stream.reopen();
    await once(stream, "ready");
    await once(stream, "ready");
    stream.destroy();
  },
  "destroy() while one opens that fails": (stream, failures) => {
    stream.on("error", () => {});
    failures.left = 1;
    stream.reopen();
    stream.destroy();
  },
  "one that fails and one that doesn't": async (stream, failures) => {
    const failed = once(stream, "error");
    failures.left = 1;
    stream.reopen();
    await failed;
    stream.reopen();
    await once(stream, "ready");
    stream.end();
  },
};

describe.each(["open", "fsync"])("Utf8Stream closes each file that reopen() opens once, with a slow %s()", slow => {
  test.each(Object.keys(reopenings))("%s", async name => {
    using dir = tempDir("utf8-stream-reopen", {});
    const failures = { left: 0 };
    const opened: number[] = [];
    using _ = {
      [Symbol.dispose]() {
        for (const fd of opened) fs.closeSync(fd);
      },
    };
    const closed: number[] = [];
    const later = (is: string, callback: (...args: any[]) => void, ...args: any[]) =>
      setTimeout(callback, slow === is ? 5 : 0, ...args);
    const stream = new Utf8Stream({
      dest: join(String(dir), "file"),
      sync: false,
      fs: {
        open(path: string, flags: string, mode: number, callback: (error: Error | null, fd?: number) => void) {
          if (failures.left > 0) {
            failures.left--;
            return later("open", callback, new Error("no such file"));
          }
          fs.open(path, flags, mode, (error, fd) => {
            opened.push(fd);
            later("open", callback, error, fd);
          });
        },
        // The files stay open until the end, so that no number comes twice.
        close(fd: number, callback: (error?: Error | null) => void) {
          closed.push(fd);
          setImmediate(callback, null);
        },
        fsync: (_: number, callback: () => void) => later("fsync", callback),
      },
    });
    await once(stream, "ready");
    const close = new Promise(resolve => stream.once("close", resolve));
    await reopenings[name](stream, failures);
    await close;
    // A second close() of a file would come with the next 'ready'.
    await Bun.sleep(20);
    expect(closed.toSorted()).toEqual(opened.toSorted());
  });
});

const waits: Record<string, (stream: any, flush: () => void, write: (text: string) => void) => unknown> = {
  "flush() while the file opens": (_, flush) => flush(),
  "two calls while the file opens": (_, flush) => {
    flush();
    flush();
  },
  "flush() while reopen() opens a file": async (stream, flush) => {
    await once(stream, "ready");
    stream.reopen();
    flush();
  },
  "flush() in a 'ready' listener": (stream, flush) => stream.once("ready", flush),
  "flush() of an open file": async (stream, flush) => {
    await once(stream, "ready");
    flush();
  },
  "flush() while the file opens, then write()": (_, flush, write) => {
    flush();
    write("text");
  },
  "flush() and end() while the file opens": (stream, flush) => {
    flush();
    stream.end();
  },
};

describe.each(["utf8", "buffer"])("Utf8Stream.flush() with nothing to write, contentMode: %p", contentMode => {
  describe.each([false, true])("sync: %p", sync => {
    test.each(Object.keys(waits).flatMap(name => [0, 10].map(minLength => [name, minLength] as const)))(
      "%s, minLength: %d",
      async (name, minLength) => {
        using dir = tempDir("utf8-stream-flush", {});
        const dest = join(String(dir), "file");
        const sizes: number[] = [];
        const calls: number[] = [];
        const stream = new Utf8Stream({
          dest,
          sync,
          contentMode,
          minLength,
          fs: {
            write(fd: number, data: any, ...rest: any[]) {
              sizes.push(data.length);
              return (fs.write as any)(fd, data, ...rest);
            },
            writeSync(fd: number, data: any, ...rest: any[]) {
              sizes.push(data.length);
              return (fs.writeSync as any)(fd, data, ...rest);
            },
          },
        });
        const close = once(stream, "close");
        const flushed: Promise<unknown>[] = [];
        const flush = () => {
          const call = calls.push(0) - 1;
          const { promise, resolve, reject } = Promise.withResolvers<void>();
          flushed.push(promise);
          stream.flush((error?: Error) => {
            calls[call]++;
            error ? reject(error) : resolve();
          });
        };
        let text = "";
        await waits[name](stream, flush, part => {
          text += part;
          stream.write(contentMode === "buffer" ? Buffer.from(part) : part);
        });
        if (flushed.length === 0) await once(stream, "ready");
        await Promise.all(flushed);
        if (!name.includes("end()")) stream.end();
        await close;
        expect(calls).toEqual(calls.map(() => 1));
        expect(sizes).not.toContain(0);
        expect(fs.readFileSync(dest, "utf8")).toBe(text);
      },
    );
  });
});

describe.each(["utf8", "buffer"])("Utf8Stream.flushSync() while a write runs, contentMode: %p", contentMode => {
  test("writes the data in order", async () => {
    using dir = tempDir("utf8-stream-flush-sync-order", {});
    const streams = Array.from({ length: 20 }, (_, i) => {
      const dest = join(String(dir), `file-${i}`);
      return { dest, text: "", stream: new Utf8Stream({ dest, sync: false, contentMode }) };
    });
    await Promise.all(streams.map(({ stream }) => once(stream, "ready")));
    for (let line = 0; line < 100; line++) {
      for (const [i, each] of streams.entries()) {
        const text = `${line} ${"é".repeat((line * 7 + i) % 60)}\n`;
        each.text += text;
        each.stream.write(contentMode === "buffer" ? Buffer.from(text) : text);
        if ((line + i) % 7 === 0) {
          each.stream.flushSync();
          expect(fs.readFileSync(each.dest, "utf8")).toBe(each.text);
        }
      }
      if (line % 10 === 0) await new Promise(resolve => setImmediate(resolve));
    }
    await Promise.all(
      streams.map(({ stream }) => {
        const close = once(stream, "close");
        stream.end();
        return close;
      }),
    );
    for (const { dest, text } of streams) expect(fs.readFileSync(dest, "utf8")).toBe(text);
  });

  test("emits 'write' once for each write that was begun", async () => {
    using dir = tempDir("utf8-stream-flush-sync-event", {});
    const dest = join(String(dir), "file");
    const stream = new Utf8Stream({ dest, sync: false, contentMode });
    await once(stream, "ready");
    const sizes: number[] = [];
    stream.on("write", (size: number) => sizes.push(size));
    stream.write(contentMode === "buffer" ? Buffer.from("text") : "text");
    stream.flushSync();
    expect(sizes).toEqual([]);
    const close = once(stream, "close");
    stream.end();
    await close;
    // flushSync() took the write back, or waited for it.
    expect([[], [4]]).toContainEqual(sizes);
    expect(fs.readFileSync(dest, "utf8")).toBe("text");
  });

  test("calls a write function that the program has put on node:fs", async () => {
    using dir = tempDir("utf8-stream-replaced-write", {});
    const dest = join(String(dir), "file");
    const { write } = fs;
    let calls = 0;
    let stream;
    try {
      (fs as any).write = (...args: any[]) => {
        calls++;
        return (write as any)(...args);
      };
      stream = new Utf8Stream({ dest, sync: false, contentMode });
    } finally {
      (fs as any).write = write;
    }
    await once(stream, "ready");
    stream.write(contentMode === "buffer" ? Buffer.from("text") : "text");
    stream.end();
    await once(stream, "close");
    expect(calls).toBe(1);
    expect(fs.readFileSync(dest, "utf8")).toBe("text");
  });
});

test.each([0, 10])("Utf8Stream.flush() can be called many times at once, minLength: %d", async minLength => {
  using dir = tempDir("utf8-stream-many-flushes", {});
  const dest = join(String(dir), "file");
  const stream = new Utf8Stream({ dest, sync: false, minLength });
  await once(stream, "ready");
  const warnings: Error[] = [];
  const receivers: unknown[] = [];
  const onWarning = (warning: Error) => warnings.push(warning);
  process.on("warning", onWarning);
  try {
    const flushed: Promise<void>[] = [];
    for (let i = 0; i < 12; i++) {
      stream.write("line\n");
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      flushed.push(promise);
      stream.flush(function (this: unknown, error?: Error) {
        receivers.push(this);
        error ? reject(error) : resolve();
      });
    }
    await Promise.all(flushed);
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    process.off("warning", onWarning);
  }
  expect(warnings).toEqual([]);
  expect(receivers).toEqual(Array(12).fill(undefined));
  expect(stream.listenerCount("error")).toBe(0);
  expect(fs.readFileSync(dest, "utf8")).toBe("line\n".repeat(12));
  stream.end();
  await once(stream, "close");
});

test("an error reaches the callback of each flush() that waits for Utf8Stream", async () => {
  using dir = tempDir("utf8-stream-failed-flushes", {});
  const refuse = Object.assign(new Error("no space left"), { code: "ENOSPC" });
  const stream = new Utf8Stream({
    dest: join(String(dir), "file"),
    sync: false,
    fs: { write: (...args: any[]) => setImmediate(args.at(-1), refuse) },
  });
  await once(stream, "ready");
  stream.write("line\n");
  const errors = await Promise.all(
    Array.from({ length: 12 }, () => new Promise(resolve => stream.flush((error?: Error) => resolve(error)))),
  );
  expect(errors).toEqual(Array(12).fill(refuse));
  expect(stream.listenerCount("error")).toBe(0);
});

test("Utf8Stream calls the callback of flush() if a 'ready' listener destroys it", async () => {
  using dir = tempDir("utf8-stream-flush-destroy", {});
  const stream = new Utf8Stream({ dest: join(String(dir), "file"), sync: false });
  stream.on("error", () => {});
  const close = new Promise(resolve => stream.once("close", resolve));
  stream.once("ready", () => stream.destroy());
  let calls = 0;
  await new Promise<void>(resolve => {
    stream.flush(() => {
      calls++;
      resolve();
    });
  });
  await close;
  expect(calls).toBe(1);
});

test.each(["utf8", "buffer"])(
  "Utf8Stream.flushSync() writes what it holds if retryEAGAIN() destroys the stream, contentMode: %p",
  async contentMode => {
    using dir = tempDir("utf8-stream-flush-sync-retry-destroy", {});
    const dest = join(String(dir), "file");
    let writes = 0;
    const stream = new Utf8Stream({
      dest,
      sync: false,
      minLength: 10,
      contentMode,
      retryEAGAIN() {
        stream.destroy();
        return true;
      },
      fs: {
        writeSync(...args: Parameters<typeof fs.writeSync>) {
          if (++writes === 1) throw Object.assign(new Error("try again"), { code: "EAGAIN" });
          return fs.writeSync(...args);
        },
      },
    });
    await once(stream, "ready");
    const close = new Promise(resolve => stream.once("close", resolve));
    stream.write(contentMode === "buffer" ? Buffer.from("text") : "text");
    stream.flushSync();
    await close;
    expect(fs.readFileSync(dest, "utf8")).toBe("text");
    expect(writes).toBe(2);
  },
);

test.each(["utf8", "buffer"])(
  "Utf8Stream.flushSync() doesn't write to a file that destroy() closed in retryEAGAIN(), contentMode: %p",
  async contentMode => {
    using dir = tempDir("utf8-stream-flush-sync-retry-closed", {});
    const busy = Object.assign(new Error("try again"), { code: "EAGAIN" });
    const calls: string[] = [];
    const stream = new Utf8Stream({
      dest: join(String(dir), "file"),
      sync: false,
      minLength: 10,
      contentMode,
      retryEAGAIN() {
        stream.destroy();
        return true;
      },
      fs: {
        writeSync(_fd: number, data: string | Uint8Array) {
          calls.push("writeSync");
          if (calls.length === 1) throw busy;
          return Buffer.byteLength(data);
        },
        fsync(_fd: number, callback: () => void) {
          calls.push("fsync");
          callback();
        },
        close(fd: number, callback: (err: Error | null) => void) {
          calls.push("close");
          fs.close(fd, callback);
        },
      },
    });
    await once(stream, "ready");
    const close = new Promise(resolve => stream.once("close", resolve));
    stream.write(contentMode === "buffer" ? Buffer.from("text") : "text");
    expect(() => stream.flushSync()).toThrow(busy);
    await close;
    expect(calls).toEqual(["writeSync", "fsync", "close"]);
  },
);

// In a process of its own, because a wait for the write would never end.
test.skipIf(isWindows).each(["utf8", "buffer"])(
  "Utf8Stream.flushSync() doesn't wait for a write to a pipe that this process reads, contentMode: %p",
  async contentMode => {
    using dir = tempDir("utf8-stream-flush-sync-own-pipe", {
      "index.js": `
        const fs = require("node:fs");
        const fd = fs.openSync("pipe", "r+");
        const contentMode = process.argv[2];
        const stream = new fs.Utf8Stream({ fd, sync: false, contentMode });
        const text = Buffer.alloc(1024 * 1024, "x").toString();
        stream.write(contentMode === "buffer" ? Buffer.from(text) : text);
        stream.flushSync();
        const chunk = Buffer.alloc(64 * 1024);
        let read = 0;
        (function next() {
          fs.read(fd, chunk, 0, chunk.length, null, (err, count) => {
            if (err) throw err;
            read += count;
            if (read < text.length) return next();
            console.log(read);
            process.exit();
          });
        })();
      `,
    });
    mkfifo(join(String(dir), "pipe"));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js", contentMode],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 10_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${1024 * 1024}\n`, stderr: "", exitCode: 0 });
  },
);

test.each([true, false])(
  "Utf8Stream closes after flush() and end() in a write from a callback of flush(), sync: %p",
  async sync => {
    using dir = tempDir("utf8-stream-nested-flush-end", {});
    const dest = join(String(dir), "file");
    const stream = new Utf8Stream({ dest, sync, minLength: 1, fsync: true });
    const flushed = Promise.withResolvers<unknown>();
    const closed = new Promise(resolve => stream.once("close", resolve));
    stream.once("write", () => {
      stream.flush(flushed.resolve);
      stream.end();
    });
    stream.flush(() => stream.write("text"));
    expect(await flushed.promise).toBeFalsy();
    await closed;
    expect(fs.readFileSync(dest, "utf8")).toBe("text");
  },
);

test.each(["utf8", "buffer"])(
  "Utf8Stream.flushSync() leaves all that was written in the file, in order, at any moment of a write, contentMode: %p",
  async contentMode => {
    using dir = tempDir("utf8-stream-flush-sync-any-moment", {});
    // The file is read right after each flushSync(), so nothing has to reach the disk.
    const options = { sync: false, contentMode, fs: { fsyncSync() {} } };
    const streams = Array.from({ length: 4 }, (_, i) => {
      const dest = join(String(dir), `file-${i}`);
      return { dest, stream: new Utf8Stream({ dest, ...options }), written: "" };
    });
    await Promise.all(streams.map(({ stream }) => once(stream, "ready")));
    let random = 1;
    const next = (limit: number) => (random = (random * 48271) % 2147483647) % limit;
    for (let i = 0; i < 500; i++) {
      const one = streams[next(streams.length)];
      const text = `${i}:${Buffer.alloc(next(300), "x")}\n`;
      one.stream.write(contentMode === "buffer" ? Buffer.from(text) : text);
      one.written += text;
      const moment = next(4);
      if (moment === 1) await null;
      else if (moment === 2) await new Promise(resolve => setImmediate(resolve));
      else if (moment === 3) {
        const end = performance.now() + next(50) / 1000;
        while (performance.now() < end) {}
      }
      if (next(3) === 0) continue;
      one.stream.flushSync();
      const content = fs.readFileSync(one.dest, "utf8");
      if (content !== one.written) expect({ call: i, content }).toEqual({ call: i, content: one.written });
    }
    for (const { stream, dest, written } of streams) {
      stream.end();
      await once(stream, "close");
      expect(fs.readFileSync(dest, "utf8")).toBe(written);
    }
  },
);

test("Utf8Stream calls the callback of flush() if destroy() follows flushSync()", async () => {
  using dir = tempDir("utf8-stream-flush-sync-destroy", {});
  const dest = join(String(dir), "file");
  const { promise: refused, resolve: refuse } = Promise.withResolvers<void>();
  const stream = new Utf8Stream({
    dest,
    sync: false,
    fs: {
      write(...args: any[]) {
        setImmediate(() => {
          args.at(-1)(Object.assign(new Error("try again"), { code: "EAGAIN" }));
          refuse();
        });
      },
    },
  });
  await once(stream, "ready");
  const close = new Promise(resolve => stream.once("close", resolve));
  stream.write("text");
  let calls = 0;
  const flushed = new Promise<void>(resolve => {
    stream.flush(() => {
      calls++;
      resolve();
    });
  });
  await refused;
  stream.flushSync();
  stream.destroy();
  await Promise.all([flushed, close]);
  expect(calls).toBe(1);
  expect(fs.readFileSync(dest, "utf8")).toBe("text");
});

describe.each([false, true])("Utf8Stream.end() after reopen(), sync: %p", sync => {
  test.each(["while a write runs", "in a 'write' listener", "while the file opens", "while a file opens that fails"])(
    "%s",
    async when => {
      using dir = tempDir("utf8-stream-reopen-end", {});
      const dest = join(String(dir), "file");
      let fails = false;
      const refuse = () => Object.assign(new Error("no such file"), { code: "ENOENT" });
      const stream = new Utf8Stream({
        dest,
        sync,
        fs: {
          open: (path: string, flags: string, mode: number, callback: (error: Error | null, fd?: number) => void) =>
            fails ? setImmediate(callback, refuse()) : fs.open(path, flags, mode, callback),
          openSync(path: string, flags: string, mode: number) {
            if (fails) throw refuse();
            return fs.openSync(path, flags, mode);
          },
        },
      });
      stream.on("error", () => {});
      await once(stream, "ready");
      const close = new Promise(resolve => stream.once("close", resolve));
      const reopenAndEnd = () => {
        try {
          stream.reopen();
        } catch {
          // With sync: true reopen() itself throws.
        }
        stream.end();
      };
      fails = when.endsWith("fails");
      if (when === "in a 'write' listener") stream.once("write", reopenAndEnd);
      if (!when.startsWith("while a file") && when !== "while the file opens") stream.write("text");
      if (when !== "in a 'write' listener") reopenAndEnd();
      await close;
      expect(fs.readFileSync(dest, "utf8")).toBe(when.includes("write") ? "text" : "");
    },
  );
});

test("Utf8Stream.reopen() keeps the file open if open() gives its number again", async () => {
  using dir = tempDir("utf8-stream-same-number", {});
  const dest = join(String(dir), "file");
  const fd = fs.openSync(dest, "a");
  const closed: number[] = [];
  const stream = new Utf8Stream({
    dest,
    sync: false,
    fs: {
      open: (..._: any[]) => setImmediate(_.at(-1), null, fd),
      close(fd: number, callback: (error?: Error | null) => void) {
        closed.push(fd);
        fs.close(fd, callback);
      },
    },
  });
  await once(stream, "ready");
  stream.reopen();
  await once(stream, "ready");
  stream.write("text");
  await once(stream, "drain");
  expect(closed).toEqual([]);
  stream.end();
  await once(stream, "close");
  expect(closed).toEqual([fd]);
  expect(fs.readFileSync(dest, "utf8")).toBe("text");
});

test.skipIf(isWindows)("Utf8Stream.destroy() gives up a write that waits for a full pipe", async () => {
  using dir = tempDir("utf8-stream-pipe", {});
  const path = join(String(dir), "pipe");
  mkfifo(path);
  const { O_RDONLY, O_WRONLY, O_NONBLOCK } = fs.constants;
  using _reader = descriptor(fs.openSync(path, O_RDONLY | O_NONBLOCK));
  using writer = descriptor(fs.openSync(path, O_WRONLY | O_NONBLOCK));
  for (const size of [4096, 1]) {
    expect(() => {
      while (true) fs.writeSync(writer.fd, Buffer.alloc(size));
    }).toThrow("EAGAIN");
  }
  const refused = Promise.withResolvers<void>();
  let attempts = 0;
  const write = (...args: any[]) => {
    attempts++;
    const callback = args.pop();
    (fs.write as any)(...args, (error: Error | null, written: number) => {
      callback(error, written);
      refused.resolve();
    });
  };
  using stream = new Utf8Stream({ fd: writer.handOver(), sync: false, fs: { write } });
  await once(stream, "ready");
  stream.write("for the pipe");
  await refused.promise;
  stream.destroy();
  await once(stream, "close");
  // Longer than the stream waits before it tries again.
  await Bun.sleep(300);
  expect(attempts).toBe(1);
});

test.each(["utf8", "buffer"] as const)(
  "Utf8Stream.destroy() after flush() calls its callback, %s",
  async contentMode => {
    using dir = tempDir("utf8-stream-flush-destroy", {});
    const dest = join(String(dir), "file");
    const data = (text: string) => (contentMode === "buffer" ? Buffer.from(text) : text) as string;
    const stream = new Utf8Stream({ dest, sync: false, minLength: 100, contentMode });
    await once(stream, "ready");
    stream.write(data("0123456789"));
    const flushed = Promise.withResolvers<Error | null | undefined>();
    stream.flush(flushed.resolve);
    stream.destroy();
    expect(await flushed.promise).toBeFalsy();
    await once(stream, "close");
    expect(fs.readFileSync(dest, "utf8")).toBe("0123456789");
  },
);

test("Utf8Stream.destroy() gives the callback of flush() an error if the data isn't written", async () => {
  using dir = tempDir("utf8-stream-flush-given-up", {});
  const dest = join(String(dir), "file");
  const refused = Promise.withResolvers<void>();
  const write = (...args: any[]) => {
    const callback = args.pop();
    setImmediate(() => {
      callback(Object.assign(new Error("busy"), { code: "EAGAIN" }));
      refused.resolve();
    });
  };
  for (const waits of [true, false]) {
    const stream = new Utf8Stream({ dest, sync: false, minLength: 100, fs: { write } });
    await once(stream, "ready");
    stream.write("0123456789");
    const errors: any[] = [];
    stream.flush(error => void errors.push(error));
    if (waits) await refused.promise;
    // once() of node:events would reject: the stream emits the error too.
    const closed = new Promise(resolve => stream.once("close", resolve));
    stream.destroy();
    await closed;
    expect(errors.map(error => error?.code)).toEqual(["ERR_INVALID_STATE"]);
  }
});

test.skipIf(isWindows).each([
  [true, []],
  [false, []],
  // The stream doesn't call the function that the program replaces.
  [true, ["write"]],
  [false, ["writeSync"]],
] as [boolean, ("write" | "writeSync")[]][])(
  "Utf8Stream writes a character once if a full pipe takes a part of it, sync: %p, options.fs: %p",
  async (sync, replaced) => {
    using dir = tempDir("utf8-stream-cut", {});
    const path = join(String(dir), "pipe");
    mkfifo(path);
    const { O_RDONLY, O_WRONLY, O_NONBLOCK } = fs.constants;
    using reader = descriptor(fs.openSync(path, O_RDONLY | O_NONBLOCK));
    using writer = descriptor(fs.openSync(path, O_WRONLY | O_NONBLOCK));
    const received: Buffer[] = [];
    const read = () => {
      const chunk = Buffer.alloc(1 << 20);
      try {
        const size = fs.readSync(reader.fd, chunk);
        received.push(chunk.subarray(0, size));
      } catch (error: any) {
        if (error.code !== "EAGAIN") throw error;
      }
    };
    // Reads when the pipe is full.
    const retryEAGAIN = () => (read(), true);
    const ownFs = Object.fromEntries(replaced.map(name => [name, (...args: any[]) => (fs[name] as any)(...args)]));
    using stream = new Utf8Stream({ fd: writer.handOver(), sync, retryEAGAIN, fs: ownFs });
    await once(stream, "ready");
    let given = "";
    for (let i = 0; i < 2; i++) {
      // More than a pipe holds.
      const text = "\u6f22".repeat(30_000 + i) + i;
      given += text;
      stream.write(text);
    }
    stream.end();
    await once(stream, "close");
    read();
    expect(Buffer.concat(received).equals(Buffer.from(given))).toBe(true);
  },
);

test("Utf8Stream.flushSync() writes the rest of a character that options.fs.write() cut", async () => {
  using dir = tempDir("utf8-stream-own-write", {});
  const dest = join(String(dir), "file");
  const given: unknown[] = [];
  const write = (fd: number, text: string, encoding: BufferEncoding, done: (error: unknown, size?: number) => void) => {
    given.push(text);
    fs.write(fd, Buffer.from(text, encoding).subarray(0, 2), done);
  };
  const stream = new Utf8Stream({ dest, sync: false, fs: { write } });
  await once(stream, "ready");
  stream.once("write", () => stream.flushSync());
  stream.write("\u6f22\u5b57");
  stream.end();
  await once(stream, "close");
  expect(given).toEqual(["\u6f22\u5b57"]);
  expect(fs.readFileSync(dest, "utf8")).toBe("\u6f22\u5b57");
});

test("Utf8Stream.reopen() with a flush() that waits and nothing to write, buffer", async () => {
  using dir = tempDir("utf8-stream-reopen", {});
  const dest = join(String(dir), "file");
  const stream = new Utf8Stream({ dest, sync: true, minLength: 4096, contentMode: "buffer" });
  (stream as any).write(Buffer.from("0123456789"));
  const flushed = [Promise.withResolvers<unknown>(), Promise.withResolvers<unknown>()];
  for (const { resolve } of flushed) stream.flush(resolve);
  stream.reopen();
  const closed = once(stream, "close");
  stream.end();
  await closed;
  for (const { promise } of flushed) expect(await promise).toBeFalsy();
  expect(fs.readFileSync(dest, "utf8")).toBe("0123456789");
});
