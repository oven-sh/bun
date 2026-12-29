import { dlopen } from "bun:ffi";
import { createSocketPair, fileSinkInternals } from "bun:internal-for-testing";
import { describe, expect, it } from "bun:test";
import {
  bunEnv,
  bunExe,
  getMaxFD,
  isLinux,
  isMacOS,
  isPosix,
  isWindows,
  libcPathForDlopen,
  tempDir,
  tmpdirSync,
} from "harness";
import { mkfifo } from "mkfifo";
import { join } from "node:path";
import { fill, openFifo } from "../io/fifo-helpers";

const descriptorsOfProcess = isLinux ? "/proc/self/fd" : isMacOS ? "/dev/fd" : undefined;

// How many descriptors of this process are open on the file, whatever else the process opens meanwhile. Where they are
// not listed: the lowest number that is free.
function openDescriptors(path: string) {
  if (!descriptorsOfProcess) return getMaxFD();
  const { dev, ino } = fs.statSync(path, { bigint: true });
  return fs.readdirSync(descriptorsOfProcess).filter(fd => {
    try {
      const file = fs.fstatSync(Number(fd), { bigint: true });
      return file.dev === dev && file.ino === ino;
    } catch {
      // Closed since, like the one that the list was read from.
      return false;
    }
  }).length;
}

// end() does not wait for the descriptor of the sink, which another thread closes.
function fileDescriptorLeakChecker(path: string) {
  const initial = descriptorsOfProcess ? 0 : getMaxFD();
  return {
    async [Symbol.asyncDispose]() {
      const start = performance.now();
      while (openDescriptors(path) > initial) {
        if (performance.now() - start > 4000) throw new Error(`${path} is still open 4 seconds after the test.`);
        await Bun.sleep(1);
      }
    },
  };
}

describe("FileSink", () => {
  const fixturesInput = [
    [["abcdefghijklmnopqrstuvwxyz"], "abcdefghijklmnopqrstuvwxyz"],
    [
      ["abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ"],
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
    ],
    [["😋 Get Emoji — All Emojis to ✂️ Copy and 📋 Paste 👌"], "😋 Get Emoji — All Emojis to ✂️ Copy and 📋 Paste 👌"],
    [
      ["abcdefghijklmnopqrstuvwxyz", "😋 Get Emoji — All Emojis to ✂️ Copy and 📋 Paste 👌"],
      "abcdefghijklmnopqrstuvwxyz" + "😋 Get Emoji — All Emojis to ✂️ Copy and 📋 Paste 👌",
    ],
    [
      ["abcdefghijklmnopqrstuvwxyz", "😋", " Get Emoji — All Emojis", " to ✂️ Copy and 📋 Paste 👌"],
      "(rope) " + "abcdefghijklmnopqrstuvwxyz" + "😋 Get Emoji — All Emojis to ✂️ Copy and 📋 Paste 👌",
    ],
    [
      [
        new TextEncoder().encode("abcdefghijklmnopqrstuvwxyz"),
        "😋",
        " Get Emoji — All Emojis",
        " to ✂️ Copy and 📋 Paste 👌",
      ],
      "(array) " + "abcdefghijklmnopqrstuvwxyz" + "😋 Get Emoji — All Emojis to ✂️ Copy and 📋 Paste 👌",
    ],
  ] as const;

  const fixtures = fixturesInput.map(([input, label]) => {
    let expected;

    if (Array.isArray(input)) {
      expected = Buffer.concat(input.map(str => Buffer.from(str)));
    } else {
      expected = Buffer.from(input as any);
    }

    return [input, expected, label] as const;
  });

  function getPath(label: string) {
    const path = join(tmpdirSync(), `${Bun.hash(label).toString(10)}.txt`);
    try {
      require("fs").unlinkSync(path);
    } catch (e) {}
    return path;
  }

  var activeFIFO: Promise<string>;
  var decoder = new TextDecoder();

  function getFd(label: string, byteLength = 0) {
    const path = join(tmpdirSync(), `${Bun.hash(label).toString(10)}.txt`);
    try {
      require("fs").unlinkSync(path);
    } catch (e) {}
    mkfifo(path, 0o666);
    activeFIFO = (async function (stream: ReadableStream<Uint8Array>, byteLength = 0) {
      var chunks: Uint8Array[] = [];
      const original = byteLength;
      var got = 0;
      for await (const chunk of stream) {
        chunks.push(chunk);
        got += chunk.byteLength;
      }
      if (got !== original) throw new Error(`Expected ${original} bytes, got ${got} (${label})`);
      return Buffer.concat(chunks).toString();
      // test it on a small chunk size
    })((Bun.file(path) as any).stream(64), byteLength);
    return path;
  }

  for (let isPipe of [true, false] as const) {
    // TODO: fix the `mkfifo` function for windows. They do have an API but calling it from bun:ffi didn't get great results.
    // once #8166 is merged, this can be written using it's 'bun:iternals-for-testing' feature
    describe.skipIf(isPipe && isWindows)(isPipe ? "pipe" : "file", () => {
      fixtures.forEach(([input, expected, label]) => {
        const getPathOrFd = () => (isPipe ? getFd(label, expected.byteLength) : getPath(label));

        it(`${JSON.stringify(label)}`, async () => {
          const path = getPathOrFd();
          await using _ = fileDescriptorLeakChecker(path);
          const sink = Bun.file(path).writer();
          for (let i = 0; i < input.length; i++) {
            sink.write(input[i]);
          }
          await sink.end();

          if (!isPipe) {
            const output = new Uint8Array(await Bun.file(path).arrayBuffer());
            for (let i = 0; i < expected.length; i++) {
              expect(output[i]).toBe(expected[i]);
            }
            expect(output.byteLength).toBe(expected.byteLength);
          } else {
            console.log("reading");
            const output = await activeFIFO;
            expect(output).toBe(decoder.decode(expected));
          }
        });

        it(`flushing -> ${JSON.stringify(label)}`, async () => {
          const path = getPathOrFd();
          await using _ = fileDescriptorLeakChecker(path);
          const sink = Bun.file(path).writer();
          for (let i = 0; i < input.length; i++) {
            sink.write(input[i]);
            await sink.flush();
          }
          await sink.end();

          if (!isPipe) {
            const output = new Uint8Array(await Bun.file(path).arrayBuffer());
            for (let i = 0; i < expected.length; i++) {
              expect(output[i]).toBe(expected[i]);
            }
            expect(output.byteLength).toBe(expected.byteLength);
          } else {
            const output = await activeFIFO;
            expect(output).toBe(decoder.decode(expected));
          }
        });

        it(`highWaterMark -> ${JSON.stringify(label)}`, async () => {
          const path = getPathOrFd();
          await using _ = fileDescriptorLeakChecker(path);
          const sink = Bun.file(path).writer({ highWaterMark: 1 });
          for (let i = 0; i < input.length; i++) {
            sink.write(input[i]);
            await sink.flush();
          }
          await sink.end();

          if (!isPipe) {
            const output = new Uint8Array(await Bun.file(path).arrayBuffer());
            for (let i = 0; i < expected.length; i++) {
              expect(output[i]).toBe(expected[i]);
            }
            expect(output.byteLength).toBe(expected.byteLength);
          } else {
            const output = await activeFIFO;
            expect(output).toBe(decoder.decode(expected));
          }
        });
      });
    });
  }
});

import { spawn, type SpawnOptions } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import tty from "node:tty";
import util from "node:util";

it("end doesn't close when backed by a file descriptor", async () => {
  const x = path.join(tmpdirSync(), "test.txt");
  await using _ = fileDescriptorLeakChecker(x);
  const fd = await util.promisify(fs.open)(x, "w");
  const chunk = Buffer.from("1 Hello, world!");
  const file = Bun.file(fd);
  const writer = file.writer();
  const written = await writer.write(chunk);
  await writer.end();
  await util.promisify(fs.ftruncate)(fd, written);
  await util.promisify(fs.close)(fd);
});

it("end does close when not backed by a file descriptor", async () => {
  const x = path.join(tmpdirSync(), "test.txt");
  await using _ = fileDescriptorLeakChecker(x);
  const file = Bun.file(x);
  const writer = file.writer();
  await writer.write(Buffer.from("1 Hello, world!"));
  await writer.end();
});

it("write result is not cumulative", async () => {
  const x = path.join(tmpdirSync(), "test.txt");
  await using _ = fileDescriptorLeakChecker(x);
  const fd = await util.promisify(fs.open)(x, "w");
  const file = Bun.file(fd);
  const writer = file.writer();
  expect(await writer.write("1 ")).toBe(2);
  expect(await writer.write("Hello, ")).toBe(7);
  expect(await writer.write("world!")).toBe(6);
  await writer.end();
  await util.promisify(fs.close)(fd);
});

// https://github.com/oven-sh/bun/issues/47817
it.each<[string, string | Buffer]>([
  ["bytes", Buffer.alloc(40000, "b")],
  ["an ASCII string", Buffer.alloc(40000, "b").toString()],
  ["a latin1 string", Buffer.alloc(20000, 0xe9).toString("latin1")],
  ["a UTF-16 string", Buffer.alloc(40000, "\u{1F600}").toString()],
])("write result is not cumulative when %s flushes what was buffered", async (_, chunk) => {
  using dir = tempDir("filesink-flush-through", {});
  const file = join(String(dir), "file");
  const writer = Bun.file(file).writer();
  const results = [writer.write("buffered"), writer.write(chunk)];
  await writer.end();
  expect({ results, size: fs.statSync(file).size }).toEqual({ results: [8, 40000], size: 40008 });
});

// A backpressured write buffers everything `write(2)` would not take, so the
// Promise it returns has to resolve with the chunk's own byte count. It used to
// resolve with the partial `write(2)` return instead.
it.skipIf(!isPosix)("a backpressured write() resolves to the chunk's byte count", async () => {
  const [readFd, writeFd] = createSocketPair();
  const sink = Bun.file(writeFd).writer();
  const size = 4 * 1024 * 1024;
  const chunk = Buffer.alloc(size, 0x61);

  // Nothing drains `readFd` yet, so the socket buffers fill up and only part of
  // the chunk reaches the fd.
  const first = sink.write(chunk);

  let received = 0;
  const reader = (async () => {
    for await (const part of Bun.file(readFd).stream()) received += part.byteLength;
  })();

  try {
    expect(first).toBeInstanceOf(Promise);
    expect(await first).toBe(size);

    // The next backpressured write starts its own accounting.
    const second = sink.write(chunk);
    expect(second).toBeInstanceOf(Promise);
    expect(await second).toBe(size);
  } finally {
    await Promise.resolve(sink.end()).catch(() => {});
    fs.closeSync(writeFd);
    await reader;
    fs.closeSync(readFd);
  }

  expect(received).toBe(size * 2);
});

// Strings are buffered as UTF-8, so the count the Promise reports is the
// encoded byte count, which is what a non-pending write() returns too.
// `bun repl -e` protects the value of the script until the event loop is empty.
it.skipIf(!isPosix)("settling a backpressured write() leaves another holder's protection of its promise", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "repl",
      "-e",
      `const [readFd, writeFd] = require("bun:internal-for-testing").createSocketPair();
       const write = Bun.file(writeFd).writer().write(Buffer.alloc(4 * 1024 * 1024));
       write.catch(() => console.log(require("bun:jsc").heapStats().protectedObjectTypeCounts.Promise));
       require("fs").closeSync(readFd);
       write`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("1\n");
  expect(exitCode).toBe(0);
});

it.skipIf(!isPosix)("a backpressured string write() resolves to its encoded byte count", async () => {
  const [readFd, writeFd] = createSocketPair();
  const sink = Bun.file(writeFd).writer();
  // Latin-1 in JSC, two bytes per character once encoded.
  const text = Buffer.alloc(2 * 1024 * 1024, "é").toString();
  const size = Buffer.byteLength(text);
  expect(size).toBe(text.length * 2);

  const written = sink.write(text);

  let received = 0;
  const reader = (async () => {
    for await (const part of Bun.file(readFd).stream()) received += part.byteLength;
  })();

  try {
    expect(written).toBeInstanceOf(Promise);
    expect(await written).toBe(size);
  } finally {
    await Promise.resolve(sink.end()).catch(() => {});
    fs.closeSync(writeFd);
    await reader;
    fs.closeSync(readFd);
  }

  expect(received).toBe(size);
});

// end() called after a backpressured write() with the reader already gone:
// end_from_js's own flush() sees EPIPE synchronously. Throwing it would leave
// the write()'s outstanding promise orphaned (never settled here; in the spawn
// path on_attached_process_exit rejected it a second time as an unhandled
// rejection). Instead end() latches the error into that pending promise and
// returns it, so write()'s promise and end()'s return are the same object and
// the failure is reported exactly once.
it.skipIf(!isPosix)(
  "end() after a backpressured write() with the reader gone returns the write's promise, rejecting with EPIPE",
  async () => {
    const [readFd, writeFd] = createSocketPair();
    let readFdOpen = true;
    const sink = Bun.file(writeFd).writer();
    try {
      const writePromise = sink.write(Buffer.alloc(4 * 1024 * 1024, 0x61));
      expect(writePromise).toBeInstanceOf(Promise);

      fs.closeSync(readFd);
      readFdOpen = false;

      // end()'s flush() hits EPIPE synchronously. It must not throw and strand
      // writePromise; it hands back the same promise with the error latched.
      const endResult = sink.end();
      expect(endResult).toBe(writePromise);

      let caught: any;
      try {
        await endResult;
      } catch (e) {
        caught = e;
      }
      expect(caught?.code).toBe("EPIPE");

      // The pending slot is now settled; a follow-up end() short-circuits to
      // the written byte count, not another promise.
      expect(typeof sink.end()).toBe("number");
    } finally {
      try {
        fs.closeSync(writeFd);
      } catch {}
      if (readFdOpen) fs.closeSync(readFd);
    }
  },
);

// Sibling of the end() test above for sink.close() (js_close -> FileSink::end()).
// end()'s Err arm set done=true and tore down the writer without scheduling
// run_pending, so a backpressured write()'s promise was left pending forever
// while close() threw. Now close() routes the error to that promise and
// returns undefined.
it.skipIf(!isPosix)(
  "close() after a backpressured write() with the reader gone rejects the write's promise with EPIPE",
  async () => {
    const src = `
      const { createSocketPair } = require("bun:internal-for-testing");
      const fs = require("node:fs");
      const [readFd, writeFd] = createSocketPair();
      const sink = Bun.file(writeFd).writer();
      const p = sink.write(Buffer.alloc(4 * 1024 * 1024, 0x61));
      if (!(p instanceof Promise)) { console.log("not-backpressured"); process.exit(0); }
      fs.closeSync(readFd);
      let threw = false;
      try { sink.close(); } catch { threw = true; }
      if (threw) { console.log("close-threw"); process.exit(0); }
      try { await p; console.log("resolved"); }
      catch (e) { console.log(e?.code ?? "unknown"); }
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("EPIPE");
    expect(exitCode).toBe(0);
  },
);

// end()'s and end_from_js()'s Done/Wrote arms had the same orphan: when the
// reader drains between write() and end(), flush() pushes the whole remaining
// buffer through in one shot and returns Done/Wrote, and writer.end() only
// fires on_close (which never touches pending). Linux-only because the
// drain-flush-drain shape needs the AF_UNIX send buffer to hold the remainder
// (Linux default ~200KB; macOS is ~8KB, so flush() returns Pending there and
// the promise was already settled via on_write).
it.skipIf(!isLinux)(
  "end() after a backpressured write() with the reader drained returns the write's promise and resolves it",
  async () => {
    const [readFd, writeFd] = createSocketPair();
    const sink = Bun.file(writeFd).writer();
    const size = 300 * 1024;
    try {
      const writePromise = sink.write(Buffer.alloc(size, 0x61));
      expect(writePromise).toBeInstanceOf(Promise);

      const buf = Buffer.alloc(64 * 1024);
      const drain = () => {
        while (true)
          try {
            if (!fs.readSync(readFd, buf)) break;
          } catch {
            break;
          }
      };
      drain();

      // flush() now drains the sink's remaining buffer in one write; the
      // Done/Wrote arm hands back the write()'s promise and schedules
      // run_pending to resolve it with the bytes write() accepted.
      const endResult = sink.end();
      expect(endResult).toBe(writePromise);
      drain();
      expect(await writePromise).toBe(size);
    } finally {
      try {
        await Promise.resolve(sink.end()).catch(() => {});
      } catch {}
      try {
        fs.closeSync(writeFd);
      } catch {}
      fs.closeSync(readFd);
    }
  },
);

// The deferred auto-flush microtask runs at the first microtask checkpoint
// after write() backpressures. If its flush() hit EPIPE, it discarded the
// error and then let `run_pending_later()` resolve the pending write() promise
// with the `Owned(consumed)` result `to_result` had seeded, so `await write()`
// + `await end()` both succeeded even though the reader was already gone and
// nearly the whole chunk was still sitting in the sink's buffer.
it.skipIf(!isPosix)(
  "a backpressured write() rejects with EPIPE when the reader closes before the deferred flush",
  async () => {
    const [readFd, writeFd] = createSocketPair();
    let readFdOpen = true;
    const sink = Bun.file(writeFd).writer();
    const size = 4 * 1024 * 1024;

    try {
      const writePromise = sink.write(Buffer.alloc(size, 0x61));
      expect(writePromise).toBeInstanceOf(Promise);

      // Close the reader before the first await: the deferred auto-flush fires
      // as part of that await's microtask drain, and its flush() now sees EPIPE.
      fs.closeSync(readFd);
      readFdOpen = false;

      let caught: any;
      try {
        await writePromise;
      } catch (e) {
        caught = e;
      }
      expect(caught?.code).toBe("EPIPE");

      // The Err arm also moves the sink to its terminal state: further writes
      // short-circuit to Writable::Done (=> true).
      expect(sink.write("x")).toBe<unknown>(true);

      // end() after the error reports the bytes that actually reached the fd;
      // the point is it doesn't claim the full chunk was delivered.
      const endRes = await sink.end();
      expect(typeof endRes).toBe("number");
      expect(endRes).toBeLessThan(size);
    } finally {
      try {
        await sink.end();
      } catch {}
      try {
        fs.closeSync(writeFd);
      } catch {}
      if (readFdOpen) fs.closeSync(readFd);
    }
  },
);

if (isWindows) {
  it("ENOENT, Windows", () => {
    expect(() => Bun.file("A:\\this-does-not-exist.txt").writer()).toThrow(
      expect.objectContaining({
        code: "ENOENT",
        path: "A:\\this-does-not-exist.txt",
        syscall: "open",
      }),
    );
  });
}

// When a write to a pollable fd returns `.pending`, FileSink takes a
// `keep_alive_ref` on itself so it survives until the
// buffered data is drained. If the write later fails (e.g. EPIPE because the
// reader closed), neither `onError` nor `onClose` released that ref, so the
// native FileSink (and its buffers) leaked for the rest of the process even
// after the JS wrapper was garbage-collected. `heapStats()` only counts JS
// wrappers, so we check the native live counter directly.
it.skipIf(!isPosix)("does not leak native FileSink when a pending write fails (EPIPE)", async () => {
  async function once() {
    const [readFd, writeFd] = createSocketPair();
    const sink = Bun.file(writeFd).writer();

    // Large enough to overflow the socket send buffer so the write returns
    // `.pending` and the keep-alive ref is taken.
    const writePromise = sink.write(Buffer.alloc(4 * 1024 * 1024, 0x61));
    expect(writePromise).toBeInstanceOf(Promise);

    // Close the reader so the buffered write fails with EPIPE.
    fs.closeSync(readFd);

    await Promise.resolve(writePromise).catch(() => {});
    await Promise.resolve(sink.end()).catch(() => {});

    // The writer may have already closed the fd after the error.
    try {
      fs.closeSync(writeFd);
    } catch {}
  }

  const baseline = fileSinkInternals.liveCount();
  const iterations = 8;

  for (let i = 0; i < iterations; i++) {
    await once();
  }

  // Allow finalizers to run.
  for (let i = 0; i < 50; i++) {
    Bun.gc(true);
    if (fileSinkInternals.liveCount() <= baseline) break;
    await Bun.sleep(10);
  }

  // Before the fix, every iteration leaked one native FileSink because the
  // `keep_alive_ref` was never released on error/close.
  // One straggler whose JS wrapper has not yet been finalized is acceptable;
  // more than that indicates a native leak.
  expect(fileSinkInternals.liveCount()).toBeLessThanOrEqual(baseline + 1);
});

// close() takes the sink from the JS object, whose destructor then has none to
// finalize, so close() itself has to release the object's +1 on the native FileSink.
it("close() does not leak the native FileSink", async () => {
  const dir = tmpdirSync();
  const baseline = fileSinkInternals.liveCount();
  const iterations = 8;
  for (let i = 0; i < iterations; i++) {
    const writer = Bun.file(join(dir, `close-leak-${i}.txt`)).writer();
    writer.write("hi");
    (writer as any).close();
  }
  for (let i = 0; i < 50; i++) {
    Bun.gc(true);
    if (fileSinkInternals.liveCount() <= baseline) break;
    await Bun.sleep(10);
  }
  expect(fileSinkInternals.liveCount()).toBeLessThanOrEqual(baseline + 1);
});

// close() drops the wrapper's ref, which must not tear down state an
// in-flight write still needs: clearing `pending` here would drop the
// backpressure promise's Strong before on_write can settle it.
it.skipIf(isWindows)("close() while a write() promise is pending still settles it", async () => {
  await using child = Bun.spawn({
    cmd: [bunExe(), "-e", "for await (const _ of process.stdin) {}"],
    env: bunEnv,
    stdin: "pipe",
    stdout: "ignore",
    stderr: "pipe",
  });
  const writer = child.stdin;
  // 4 MiB overflows the default pipe capacity on Linux/macOS so write()
  // returns a promise.
  const p = writer.write(Buffer.alloc(4 * 1024 * 1024, 0x61));
  expect(p).toBeInstanceOf(Promise);
  (writer as any).close();
  await expect(p).resolves.toBeGreaterThanOrEqual(0);
  const [stderr, exitCode] = await Promise.all([child.stderr.text(), child.exited]);
  if (exitCode !== 0) expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

// A worker runs its "exit" listeners with the VM already shutting down, and then releases the tasks that are queued.
it.skipIf(!isPosix)("close() in a worker's exit listener leaves the sink to the task that it queued", async () => {
  using dir = tempDir("filesink-worker-exit", {
    "main.mjs": `
      import { createSocketPair, fileSinkInternals } from "bun:internal-for-testing";
      import fs from "node:fs";
      import { Worker, isMainThread } from "node:worker_threads";
      const before = fileSinkInternals.liveCount();
      const report = when => fs.writeSync(1, when + ": " + (fileSinkInternals.liveCount() - before) + "\\n");
      if (isMainThread) {
        new Worker(import.meta.filename).on("exit", () => report("after the worker"));
      } else {
        const [readFd, writeFd] = createSocketPair();
        const writer = Bun.file(writeFd).writer();
        process.on("exit", () => {
          writer.write(Buffer.alloc(4 * 1024 * 1024));
          fs.closeSync(readFd);
          writer.close();
          report("after close()");
        });
      }
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("after close(): 1\nafter the worker: 0\n");
  expect(exitCode).toBe(0);
});

// A "beforeExit" listener is not inside the event loop, so the reaction runs before the write() that settles it returns.
// Linux only: `page` has to reach the writer's CHUNK_SIZE, which is 16 KiB on Apple Silicon.
it.concurrent.skipIf(!isLinux).each([
  ["bytes", `Buffer.from("x")`, 1],
  ["a latin1 string", `"\\xe9"`, 2],
  ["a UTF-16 string", `"\\u{1F600}"`, 4],
])("a write() of %s survives a close() by the reaction to an earlier write()", async (_, chunk, length) => {
  using dir = tempDir("filesink-close-inside-write", {});
  mkfifo(join(String(dir), "fifo"), 0o666);
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { openSync, readSync, writeSync, constants } = require("node:fs");
        const untilItWouldBlock = io => {
          let total = 0;
          try {
            for (let n; (n = io()) > 0; ) total += n;
          } catch (e) {
            if (e.code !== "EAGAIN") throw e;
          }
          return total;
        };
        const page = Buffer.alloc(4096);
        const reader = openSync("fifo", constants.O_RDONLY | constants.O_NONBLOCK);
        const filler = openSync("fifo", constants.O_WRONLY | constants.O_NONBLOCK);
        process.once("beforeExit", () => {
          const sink = Bun.file("fifo").writer();
          untilItWouldBlock(() => writeSync(filler, page));
          sink.write(page).then(() => {
            sink.close();
            console.log("closed");
          });
          untilItWouldBlock(() => readSync(reader, page));
          console.log("wrote", sink.write(${chunk}));
          console.log("read", untilItWouldBlock(() => readSync(reader, page)));
        });
      `,
    ],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe(`closed\nwrote ${length}\nread ${4096 + length}\n`);
  expect(exitCode).toBe(0);
});

it("start() without path/fd on an already-open writer does not crash", async () => {
  const path = join(tmpdirSync(), "filesink-restart.txt");
  const writer = Bun.file(path).writer();
  expect(() => writer.start({})).not.toThrow();
  expect(() => writer.start({ highWaterMark: 1024 })).not.toThrow();
  writer.write("hello");
  await writer.end();
  expect(await Bun.file(path).text()).toBe("hello");
});

it("start() with a path/fd getter that closes the writer throws instead of crashing", async () => {
  const dir = tmpdirSync();
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const { join } = require("node:path");
      for (const key of ["path", "fd"]) {
        const p = join(process.argv[1], "start-reentrant-" + key + ".txt");
        const w = Bun.file(p).writer();
        w.write("hello");
        let err;
        try {
          w.start({ get [key]() { w.close(); return key === "path" ? p : 1; } });
        } catch (e) { err = e; }
        console.log(key, /already been closed/.test(err?.message));
        try { w.write("x"); console.log("write ok"); } catch (e) { console.log("write", /already been closed/.test(e.message)); }
      }
      `,
      dir,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("path true\nwrite true\nfd true\nwrite true\n");
  if (exitCode !== 0) expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

it("writing after end() fails during flush does not crash", async () => {
  const dir = tmpdirSync();
  const target = join(dir, "ro.txt");
  fs.writeFileSync(target, "");
  const writer = Bun.file(target).writer();
  // Re-point the writer at a read-only fd so the buffered flush in end() fails.
  const fd = fs.openSync(target, "r");
  try {
    writer.start({ fd } as any);
  } finally {
    fs.closeSync(fd);
  }
  writer.write("x");
  let endErr: unknown;
  try {
    await writer.end();
  } catch (e) {
    endErr = e;
  }
  expect(endErr).toBeDefined();
  // Previously this would attempt to write to an invalid fd and crash with a
  // debug assertion; now it should behave as if the sink is closed.
  expect(() => writer.write("y")).not.toThrow();
  expect(() => writer.start({})).not.toThrow();
  expect(() => writer.write("z")).not.toThrow();
  expect(() => writer.flush()).not.toThrow();
  await Promise.resolve(writer.end()).catch(() => {});
  await 1;
});

// On Windows a write completion runs JS that can end the sink. A subprocess makes a crash a non-zero exit code.
it("Bun.file(fd).writer() write/end under GC pressure does not crash", async () => {
  const dir = tmpdirSync();
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const fs = require("fs");
        const fd = fs.openSync(${JSON.stringify(join(dir, "out.txt"))}, "w");
        const buf = Buffer.alloc(64 * 1024, 0x61);
        // A synchronous Bun.gc() costs ~18ms under debug+ASAN; 50 rounds keeps
        // this inside the default timeout there, and still reproduced the crash.
        for (let i = 0; i < 50; i++) {
          const w = Bun.file(fd).writer();
          const p = w.write(buf);
          if (p && typeof p.then === "function") await p;
          await w.end();
          Bun.gc(true);
        }
        fs.closeSync(fd);
        console.log("ok");
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "ok", stderr: "", exitCode: 0 });
});

// Bun.file(fd).writer() dups the fd and registers the dup with the event loop.
// When that registration fails, FileSink::setup closed the dup, but the writer
// still held it in its poll, so tearing the sink down queued a second close of
// the same fd number on the thread pool. By the time it ran the number usually
// belonged to someone else (here: the /dev/null fd opened right after), and in
// debug builds it tripped the EBADF assertion in Closer.
//
// Linux-only: the registration failure is provoked through epoll keying its
// entries on (open file, fd number), so a registration whose fd number is
// closed from under it survives as long as the file does and the next dup that
// lands on that number fails with EEXIST. kqueue drops the registration with
// the fd, so this cannot be set up on macOS.
it.skipIf(!isLinux)("Bun.file(fd).writer() whose registration fails closes the dup exactly once", async () => {
  const fifoPath = join(tmpdirSync(), "parking.fifo");
  mkfifo(fifoPath, 0o666);
  const src = `
    const { createSocketPair } = require("bun:internal-for-testing");
    const fs = require("node:fs");
    const fifoPath = ${JSON.stringify(fifoPath)};
    const [sock] = createSocketPair();

    function fdsOf(target) {
      const { dev, ino } = typeof target === "number" ? fs.fstatSync(target) : fs.statSync(target);
      const out = [];
      for (let fd = 0; fd < 64; fd++) {
        try {
          const st = fs.fstatSync(fd);
          if (st.dev === dev && st.ino === ino) out.push(fd);
        } catch {}
      }
      return out;
    }

    // Park both thread-pool threads (UV_THREADPOOL_SIZE=2): each readFile opens
    // the FIFO and blocks in read() until the write side is closed below, so a
    // close queued on the pool by the failing writer() cannot run before we
    // have reused its fd number. Holding the FIFO open read-write keeps the
    // opens themselves from blocking; the loop waits for both to have opened.
    const fifoWriter = fs.openSync(fifoPath, "r+");
    const parked = [1, 2].map(() => fs.promises.readFile(fifoPath));
    const parkedBy = performance.now() + 2000;
    while (fdsOf(fifoPath).length < 3) {
      if (performance.now() > parkedBy) throw new Error("the two readFile() calls never opened the FIFO");
      await Bun.sleep(1);
    }

    const before = fdsOf(sock);
    const first = Bun.file(sock).writer();
    const [n, ...extra] = fdsOf(sock).filter(fd => !before.includes(fd));
    if (n === undefined || extra.length) throw new Error("expected exactly one new dup of the socket");

    // Close the first sink's dup behind its back. sock keeps the socket alive,
    // so its epoll registration for n outlives the fd number and the next dup
    // to land on n fails to register.
    fs.closeSync(n);

    let code;
    try {
      Bun.file(sock).writer();
    } catch (e) {
      code = e.code;
    }
    // The failed writer() closed n; this unrelated fd gets the number back.
    const reused = fs.openSync("/dev/null", "r");

    fs.closeSync(fifoWriter);
    const parkedBytes = (await Promise.all(parked)).map(buf => buf.length);
    // One more round trip through the now-free pool: whatever the failed
    // writer() queued there has run by the time this resolves.
    await fs.promises.stat("/dev/null");

    let reusedStillOpen = true;
    try {
      fs.fstatSync(reused);
    } catch {
      reusedStillOpen = false;
    }
    console.log(JSON.stringify({ code, reusedIsN: reused === n, parkedBytes, reusedStillOpen }));
    // first must outlive the check: ending or collecting it closes n as well.
    first.unref();
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: { ...bunEnv, UV_THREADPOOL_SIZE: "2" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ code: "EEXIST", reusedIsN: true, parkedBytes: [0, 0], reusedStillOpen: true }),
    stderr: "",
    exitCode: 0,
  });
});

it("flush() resolves once the bytes are in the file", async () => {
  using dir = tempDir("filesink-flush", {});
  const sizes = new Set<number>();
  for (let i = 0; i < 100; i++) {
    const path = join(String(dir), String(i));
    const writer = Bun.file(path).writer();
    writer.write("123456");
    await writer.flush();
    sizes.add(fs.statSync(path).size);
    await writer.end();
  }
  expect([...sizes]).toEqual([6]);
});

describe("FileSink buffered data is flushed on process exit", () => {
  const line = "LAST-LOG-LINE:fatal error, exiting\n";
  async function check(tail: string, expected: string) {
    const dir = tmpdirSync();
    const out = join(dir, "sink.log");
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const path = ${JSON.stringify(out)};
          const w = Bun.file(path).writer();
          w.write(${JSON.stringify(line)});
          ${tail}
        `,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    const contents = await Bun.file(out).text();
    expect({ stderr, contents, exitCode }).toEqual({ stderr: "", contents: expected, exitCode: 0 });
  }

  // write() then process.exit() in the same synchronous tick: the write is
  // buffered (below the auto-flush threshold) and the deferred auto-flush
  // task hasn't run yet. Previously this produced a 0-byte file.
  it.concurrent("same-tick process.exit()", () => check(`process.exit(0);`, line));
  // Control cases that already worked: after a tick, via process.exitCode,
  // and natural fall-through. Kept so a future change doesn't regress them.
  it.concurrent("next-tick process.exit()", () => check(`await Bun.sleep(0); process.exit(0);`, line));
  it.concurrent("process.exitCode then fall-through", () => check(`process.exitCode = 0;`, line));
  it.concurrent("natural fall-through", () => check(``, line));
  // A FileSink write performed inside a process.on('exit') listener should
  // also reach the file.
  it.concurrent("write inside 'exit' listener", () =>
    check(`process.on("exit", () => { w.write(${JSON.stringify(line)}); }); process.exit(0);`, line + line),
  );
});

// On a pipe or socket, a small write() parks the bytes in the sink's buffer and
// marks the event loop alive until they are flushed; the deferred auto-flush
// clears that once it has drained them. An explicit flush() that drained them
// itself (console.write is write()+flush()) used to leave the mark in place
// until that deferred task ran. 'beforeExit' is where this shows: it is
// re-emitted whenever a listener left the loop alive, so a listener doing
// write()+flush() got it a second time, and one writing on every emit kept the
// process alive forever. The fixtures below write on the first emit only and
// report on stderr, from 'exit', how many emits they saw.
describe("FileSink flush() from a 'beforeExit' listener", () => {
  const marker = "from beforeExit\n";

  function fixture(stream: "stdout" | "stderr") {
    return `
      let count = 0;
      let code = null;
      process.on("beforeExit", () => {
        count++;
        if (count !== 1) return;
        const sink = Bun.${stream}.writer();
        sink.write(${JSON.stringify(marker)});
        try {
          sink.flush();
        } catch (e) {
          code = e.code;
        }
      });
      process.on("exit", () => console.error(JSON.stringify({ count, code })));
    `;
  }

  // `stdio` replaces the child's stdin/stdout with raw fds; stdout is then not
  // captured and comes back as null.
  async function run(script: string, stdio: { stdin?: number; stdout?: number } = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      ...stdio,
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      stdio.stdout === undefined ? (proc.stdout as ReadableStream).text() : null,
      (proc.stderr as ReadableStream).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  const once = JSON.stringify({ count: 1, code: null }) + "\n";

  it.concurrent("Bun.stdout.writer() write()+flush() on a pipe emits 'beforeExit' once", async () => {
    expect(await run(fixture("stdout"))).toEqual({ stdout: marker, stderr: once, exitCode: 0 });
  });

  it.concurrent("Bun.stderr.writer() write()+flush() on a pipe emits 'beforeExit' once", async () => {
    expect(await run(fixture("stderr"))).toEqual({ stdout: "", stderr: marker + once, exitCode: 0 });
  });

  // flush() can also fail outright: the writer drops the buffered bytes and
  // flush() throws. Nothing is pending after that either, so this path must not
  // leave the loop marked alive any more than the success path does. The
  // child's stdout is a socket whose peer is already closed.
  it.concurrent.skipIf(!isPosix)("a flush() that fails with EPIPE emits 'beforeExit' once", async () => {
    const [readFd, writeFd] = createSocketPair();
    fs.closeSync(readFd);
    try {
      expect(await run(fixture("stdout"), { stdout: writeFd })).toEqual({
        stdout: null,
        stderr: JSON.stringify({ count: 1, code: "EPIPE" }) + "\n",
        exitCode: 0,
      });
    } finally {
      fs.closeSync(writeFd);
    }
  });

  // The other direction has to keep working: when flush() cannot drain the
  // buffer, the bytes are still pending and the process has to stay alive until
  // they go out. The child's stdout is a socket whose send buffer is already
  // full; its stdin is the other end. The unref'd timer that drains it does not
  // hold the process open by itself, it only gets to run because the pending
  // bytes do, so releasing the loop on this path would exit the child before
  // the timer fires and before flush()'s promise settles.
  it.concurrent.skipIf(!isPosix)("a flush() that could not drain keeps the process alive until it does", async () => {
    const [readFd, writeFd] = createSocketPair();
    try {
      // createSocketPair() hands out non-blocking fds: write until the kernel
      // refuses more.
      const filler = Buffer.alloc(64 * 1024, 0x61);
      let filled = 0;
      try {
        while (true) filled += fs.writeSync(writeFd, filler);
      } catch (e: any) {
        if (e.code !== "EAGAIN") throw e;
      }

      const result = await run(
        `
          const fs = require("node:fs");
          const sink = Bun.stdout.writer();
          const wrote = sink.write(${JSON.stringify(marker)});
          const flushed = sink.flush();
          let settled = "pending";
          Promise.resolve(flushed).then(
            () => { settled = "resolved"; },
            e => { settled = "rejected: " + e.code; },
          );

          setTimeout(() => {
            const buf = Buffer.alloc(64 * 1024);
            let drained = 0;
            while (drained < ${filled}) drained += fs.readSync(0, buf);
          }, 0).unref();

          let count = 0;
          process.on("beforeExit", () => { count++; });
          process.on("exit", () =>
            console.error(JSON.stringify({ wrote, flushReturnedPromise: flushed instanceof Promise, settled, count })),
          );
        `,
        { stdin: readFd, stdout: writeFd },
      );
      expect(result).toEqual({
        stdout: null,
        stderr:
          JSON.stringify({ wrote: marker.length, flushReturnedPromise: true, settled: "resolved", count: 1 }) + "\n",
        exitCode: 0,
      });
    } finally {
      fs.closeSync(readFd);
      fs.closeSync(writeFd);
    }
  });
});

// A chunk larger than the pipe buffer leaves its tail in the sink's buffer
// and write() returns a promise. end() after that takes a short flush and
// hands back the same promise. The writable poll drains the tail over the
// next loop ticks, so the process must stay alive until it is empty, with or
// without an await on that promise. It used to exit on the next deferred
// tick with the tail unwritten.
describe("FileSink on a pipe stays alive until end() has drained the buffer", () => {
  const size = 4 * 1024 * 1024;

  // The parent reads stdout only after the child reports on stderr that
  // end() returned, so the child's first write has already filled the pipe.
  async function run(body: string) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          let settled = "pending";
          process.on("exit", code => console.error(JSON.stringify({ settled, code })));
          ${body}
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const decoder = new TextDecoder();
    const reader = proc.stderr.getReader();
    let stderr = "";
    while (!stderr.startsWith("ended\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      stderr += decoder.decode(value, { stream: true });
    }
    const rest = (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        stderr += decoder.decode(value, { stream: true });
      }
    })();
    const [stdout, , exitCode] = await Promise.all([proc.stdout.bytes(), rest, proc.exited]);
    return { stdoutLength: stdout.length, stderr, exitCode };
  }

  // On Windows the writer takes the whole chunk at once and end() can return a
  // plain number, hence Promise.resolve().
  it.concurrent("end() without await", async () => {
    expect(
      await run(`
        const w = Bun.stdout.writer();
        w.write(Buffer.alloc(${size}, 46));
        Promise.resolve(w.end()).then(() => { settled = "resolved"; }, e => { settled = "rejected: " + e.code; });
        console.error("ended");
      `),
    ).toEqual({
      stdoutLength: size,
      stderr: "ended\n" + JSON.stringify({ settled: "resolved", code: 0 }) + "\n",
      exitCode: 0,
    });
  });

  it.concurrent("await end() inside an async function", async () => {
    expect(
      await run(`
        async function main() {
          const w = Bun.stdout.writer();
          w.write(Buffer.alloc(${size}, 46));
          const p = w.end();
          console.error("ended");
          await p;
          settled = "resolved";
        }
        main();
      `),
    ).toEqual({
      stdoutLength: size,
      stderr: "ended\n" + JSON.stringify({ settled: "resolved", code: 0 }) + "\n",
      exitCode: 0,
    });
  });

  // The unref'd child does not hold the loop. The bytes still owed to its
  // stdin must. The child starts to read only once end() has been called, so
  // the first write has filled the pipe by then. It inherits stdout, so its
  // count arrives on the parent's stdout after it has read everything.
  it.concurrent("Bun.spawn stdin pipe with an unref'd child", async () => {
    const flag = join(tmpdirSync(), "ended");
    // Polls for the flag with a deadline so that it cannot outlive a parent
    // that died before writing it.
    const reader = `
      const fs = require("fs");
      const deadline = Date.now() + 60_000;
      while (!fs.existsSync(process.argv[1])) {
        if (Date.now() > deadline) {
          console.error("gave up waiting for " + process.argv[1]);
          process.exit(3);
        }
        Bun.sleepSync(1);
      }
      console.log((await Bun.stdin.bytes()).length);
    `;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const child = Bun.spawn(
            [process.execPath, "-e", ${JSON.stringify(reader)}, ${JSON.stringify(flag)}],
            // On Windows a non-detached child is killed with its parent, before it prints its count.
            { stdin: "pipe", stdout: "inherit", stderr: "inherit", detached: ${isWindows} },
          );
          try {
            child.stdin.write(Buffer.alloc(${size}, 65));
            child.stdin.end();
            child.unref();
          } finally {
            require("fs").writeFileSync(${JSON.stringify(flag)}, "");
          }
        `,
      ],
      // The CI runner sets BUN_FEATURE_FLAG_NO_ORPHANS on ASAN lanes. It kills the child, which prints its count after
      // its parent is gone.
      env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${size}\n`, stderr: "", exitCode: 0 });
  });
});

// `Bun.write(dest, new Response(stream))` pumps a JS stream into the sink, and each step of
// the pump arrives as a microtask: the next chunk, the stream's close, its error. A short
// write parks the pump. When the reader drains the pipe, the sink's writable callback
// resumes it or closes the sink, and that callback comes from the event loop, not from
// script: the microtasks it queues are its own to run. It did not run them, and with
// nothing else alive the process exited with them queued. The rest of the stream was
// never written and the promise never settled.
//
// The fixtures have no timer, and only one has a 'beforeExit' listener. Either gives the
// loop one more turn, which runs the queued step and hides the bug.
describe("a stream piped into a FileSink on a pipe is pumped to its end", () => {
  // Larger than a pipe, so the first write is short and the pump parks on it.
  const first = 2 * 1024 * 1024;
  const chunk = 64 * 1024;
  const chunks = 16;
  // The whole stream as it must arrive. A stream that ends after the first chunk is a prefix.
  const expected = Buffer.concat([Buffer.alloc(first, 97), Buffer.alloc(chunks * chunk, 98)]);

  // "parked" goes out on the second pull(), which runs once the pump has taken the first
  // chunk. The test reads only after that, so the first drain finds the pump parked.
  const sources = {
    chunks: `{
      pull(c) {
        if (++pulls === 1) return c.enqueue(first);
        if (pulls === 2) console.error("parked");
        if (pulls <= 1 + ${chunks}) return c.enqueue(chunk);
        c.close();
      },
    }`,
    close: `{
      pull(c) {
        if (++pulls === 1) return c.enqueue(first);
        console.error("parked");
        c.close();
      },
    }`,
    error: `{
      pull(c) {
        if (++pulls === 1) return c.enqueue(first);
        console.error("parked");
        c.error(new Error("boom"));
      },
    }`,
    // Nothing parks here: the sink is ended with the tail of the chunk still buffered, so
    // its close comes later, from the callback that drains the tail.
    directClose: `{
      type: "direct",
      pull(c) {
        c.write(first);
        console.error("parked");
        c.close();
      },
    }`,
  };

  function fixture(source: string, dest: string, countBeforeExit = false) {
    return `
      const first = new Uint8Array(${first}).fill(97);
      const chunk = new Uint8Array(${chunk}).fill(98);
      let pulls = 0;
      let settled = "pending";
      let beforeExit = ${countBeforeExit ? 0 : undefined};
      if (beforeExit === 0) process.on("beforeExit", () => { beforeExit++; });
      process.on("exit", code => console.error(JSON.stringify({ settled, code, beforeExit })));
      Bun.write(${dest}, new Response(new ReadableStream(${source}))).then(
        n => { settled = "resolved " + n; },
        e => { settled = "rejected " + e.message; },
      );
    `;
  }

  // Returns once the child has printed "parked"; `rest()` collects stderr to its end.
  async function parked(stderr: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    const reader = stderr.getReader();
    let text = "";
    while (!text.startsWith("parked\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    return async function rest() {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return text;
        text += decoder.decode(value, { stream: true });
      }
    };
  }

  // read(2) in a poll on the non-blocking read end the test holds: it returns 0 once the
  // writer is gone, on every POSIX, and needs no readiness notification.
  async function drain(fd: number) {
    const buffer = Buffer.alloc(64 * 1024);
    const parts: Buffer[] = [];
    let total = 0;
    let progressAt = performance.now();
    while (true) {
      let n: number;
      try {
        n = fs.readSync(fd, buffer);
      } catch (e: any) {
        if (e.code !== "EAGAIN") throw e;
        if (performance.now() - progressAt > 10_000) {
          throw new Error(`the writer holds the FIFO open and wrote nothing for 10 s, after ${total} bytes`);
        }
        await Bun.sleep(1);
        continue;
      }
      if (n === 0) return Buffer.concat(parts);
      parts.push(Buffer.from(buffer.subarray(0, n)));
      total += n;
      progressAt = performance.now();
    }
  }

  async function run(
    source: keyof typeof sources,
    { fifo, countBeforeExit }: { fifo?: { path: string; fd: number }; countBeforeExit?: boolean } = {},
  ) {
    const dest = fifo ? `Bun.file(${JSON.stringify(fifo.path)})` : "Bun.stdout";
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture(sources[source], dest, countBeforeExit)],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const rest = await parked(proc.stderr);
    const [received, stderr, exitCode] = await Promise.all([
      fifo ? drain(fifo.fd) : proc.stdout.bytes(),
      rest(),
      proc.exited,
    ]);
    // `intact` is about the bytes that arrived: each one is the byte the stream has there.
    const intact = expected.subarray(0, received.length).equals(received);
    return { received: received.length, intact, stderr, exitCode };
  }

  const total = first + chunks * chunk;

  it.concurrent("chunks that arrive after the pump parked are written", async () => {
    expect(await run("chunks")).toEqual({
      received: total,
      intact: true,
      stderr: "parked\n" + JSON.stringify({ settled: `resolved ${total}`, code: 0 }) + "\n",
      exitCode: 0,
    });
  });

  // The test holds the read end from before the child opens the FIFO to write.
  it.concurrent.skipIf(!isPosix)("the same into a FIFO the sink opened itself", async () => {
    using dir = tempDir("filesink-piped-fifo", {});
    const path = join(String(dir), "piped.fifo");
    mkfifo(path, 0o666);
    const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
      expect(await run("chunks", { fifo: { path, fd } })).toEqual({
        received: total,
        intact: true,
        stderr: "parked\n" + JSON.stringify({ settled: `resolved ${total}`, code: 0 }) + "\n",
        exitCode: 0,
      });
    } finally {
      fs.closeSync(fd);
    }
  });

  // With a listener the stream arrives on unfixed code too: the loop goes back to work each
  // time the listener has run. It comes to the edge of its exit after each drain, though,
  // and the listener hears of each one.
  it.concurrent("'beforeExit' is emitted once while the stream is pumped", async () => {
    expect(await run("chunks", { countBeforeExit: true })).toEqual({
      received: total,
      intact: true,
      stderr: "parked\n" + JSON.stringify({ settled: `resolved ${total}`, code: 0, beforeExit: 1 }) + "\n",
      exitCode: 0,
    });
  });

  it.concurrent("a stream that closes while the pump is parked settles the promise", async () => {
    expect(await run("close")).toEqual({
      received: first,
      intact: true,
      stderr: "parked\n" + JSON.stringify({ settled: `resolved ${first}`, code: 0 }) + "\n",
      exitCode: 0,
    });
  });

  it.concurrent("a stream that fails while the pump is parked rejects the promise", async () => {
    expect(await run("error")).toEqual({
      received: first,
      intact: true,
      stderr: "parked\n" + JSON.stringify({ settled: "rejected boom", code: 0 }) + "\n",
      exitCode: 0,
    });
  });

  it.concurrent("a sink that is closed once its buffer drains settles the promise", async () => {
    expect(await run("directClose")).toEqual({
      received: first,
      intact: true,
      stderr: "parked\n" + JSON.stringify({ settled: `resolved ${first}`, code: 0 }) + "\n",
      exitCode: 0,
    });
  });

  // No write is short here and nothing parks: the chunk is small and the sink buffers it.
  // The child's stdout is a socket whose send buffer is already full, so the end() that
  // follows the stream's close cannot flush. The sink closes from the callback that
  // drains it, which resumes no source and has only the close to run.
  it.concurrent.skipIf(!isPosix)("a sink that is closed with no source parked settles the promise", async () => {
    const tail = "the only chunk\n";
    const [readFd, writeFd] = createSocketPair();
    let writeFdOpen = true;
    try {
      const filler = Buffer.alloc(64 * 1024, 0x61);
      let filled = 0;
      try {
        while (true) filled += fs.writeSync(writeFd, filler);
      } catch (e: any) {
        if (e.code !== "EAGAIN") throw e;
      }

      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          fixture(
            `{
              start(c) {
                c.enqueue(new TextEncoder().encode(${JSON.stringify(tail)}));
                c.close();
              },
            }`,
            "Bun.stdout",
          ) + `console.error("parked");`,
        ],
        env: bunEnv,
        stdout: writeFd,
        stderr: "pipe",
      });
      // The child holds the only write end now: its exit is the end of the data.
      fs.closeSync(writeFd);
      writeFdOpen = false;

      const rest = await parked(proc.stderr);
      const [received, stderr, exitCode] = await Promise.all([Bun.file(readFd).bytes(), rest(), proc.exited]);
      expect({
        filler: received.length - tail.length,
        tail: new TextDecoder().decode(received.subarray(filled)),
        stderr,
        exitCode,
      }).toEqual({
        filler: filled,
        tail,
        stderr: "parked\n" + JSON.stringify({ settled: `resolved ${tail.length}`, code: 0 }) + "\n",
        exitCode: 0,
      });
    } finally {
      if (writeFdOpen) fs.closeSync(writeFd);
      fs.closeSync(readFd);
    }
  });
});

// Linux only: the first chunk is more than the 64 KiB the pipe holds, and one read makes room for the rest.
it.skipIf(!isLinux)("the flush at the end of a tick covers what a resumed pull() writes to another file", async () => {
  using dir = tempDir("filesink-write-in-pull", {});
  const fifo = join(String(dir), "fifo");
  mkfifo(fifo, 0o666);
  const readFd = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  const log = Bun.file(join(String(dir), "log")).writer();
  let pulls = 0;
  const stream = new ReadableStream(
    {
      pull(controller) {
        if (pulls++ === 0) return controller.enqueue(new Uint8Array(70000));
        log.write("done");
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  try {
    const written = Bun.write(Bun.file(fifo), stream);
    setImmediate(() => fs.readSync(readFd, Buffer.alloc(65536)));
    await written;
    await new Promise(setImmediate);
    expect(fs.readFileSync(join(String(dir), "log"), "utf8")).toBe("done");
  } finally {
    fs.closeSync(readFd);
    await log.end();
  }
});

// FileSink::on_close tells the owner of the sink that it closed, and a Subprocess then drops its ref
// on its stdin sink. That is the only ref when script never read `proc.stdin`, and on_close used the
// sink after it (ASAN: heap-use-after-free in settle_stream_done). Outside tests only the stop phase
// of a Windows worker closes the writer in this state (see worker-terminate-lifetime.test.ts), so the
// hook does that close here, on every platform.
it("a Bun.spawn stdin pipe that closes before script reads proc.stdin does not use the freed sink", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { subprocessInternals } = require("bun:internal-for-testing");
        // The child lives until its stdin reaches EOF.
        const child = Bun.spawn({
          cmd: [process.execPath, "-e", "process.stdin.on('data', () => {}).on('end', () => process.exit(0))"],
          stdin: "pipe",
          stdout: "ignore",
          stderr: "ignore",
        });
        const closed = subprocessInternals.closeStdinWriter(child);
        console.log(JSON.stringify({ closed, stdin: typeof child.stdin, exitCode: await child.exited }));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ closed: true, stdin: "undefined", exitCode: 0 }) + "\n",
    stderr: "",
    exitCode: 0,
  });
});

it("fs.promises.writeFile with iterables under GC pressure does not crash", async () => {
  const dir = tmpdirSync();
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { writeFile } = require("fs/promises");
        const dest = ${JSON.stringify(join(dir, "out.txt"))};
        const big = { *[Symbol.iterator]() { yield Buffer.alloc(512 * 1024, 0x61); } };
        for (let i = 0; i < 50; i++) {
          await writeFile(dest, big);
          Bun.gc(true);
        }
        console.log("ok");
      `,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "ok", stderr: "", exitCode: 0 });
});

it.skipIf(!isLinux)("Bun.write() of a stream rejects when a write fails right after the pipe drained", async () => {
  const { socketpair } = dlopen(libcPathForDlopen(), {
    socketpair: { args: ["i32", "i32", "i32", "ptr"], returns: "i32" },
  }).symbols;
  // AF_UNIX, SOCK_SEQPACKET | SOCK_NONBLOCK: a packet that is larger than the send buffer fails with EMSGSIZE.
  const fds = new Int32Array(2);
  expect(socketpair(1, 5 | 2048, 0, fds)).toBe(0);
  const untilEAGAIN = (io: (fd: number, buffer: Buffer) => number, fd: number) => {
    let packets = 0;
    try {
      for (const buffer = Buffer.alloc(50000); ; packets++) io(fd, buffer);
    } catch (error: any) {
      if (error.code !== "EAGAIN") throw error;
    }
    return packets;
  };
  try {
    expect(untilEAGAIN(fs.writeSync, fds[1])).toBeGreaterThan(0);
    const cancelled = Promise.withResolvers<string>();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(50000));
        controller.enqueue(new Uint8Array(16 * 1024 * 1024));
      },
      cancel: reason => cancelled.resolve(reason.code),
    });
    const written = Bun.write(Bun.file(fds[1]), stream).catch(e => e.code);
    await new Promise(setImmediate);
    untilEAGAIN(fs.readSync, fds[0]);
    expect(await written).toBe("EMSGSIZE");
    expect(await cancelled.promise).toBe("EMSGSIZE");
  } finally {
    fs.closeSync(fds[0]);
    fs.closeSync(fds[1]);
  }
});

describe.skipIf(!isLinux)("when the flush at the end of a tick fails", () => {
  it.each(["flush", "end", "close"])("the next %s() throws its error", async method => {
    const sink = Bun.file("/dev/full").writer() as any;
    expect(sink.write("x")).toBe(1);
    await new Promise(setImmediate);
    expect(() => sink[method]()).toThrow(expect.objectContaining({ code: "ENOSPC", syscall: "write" }));
    expect(() => sink[method]()).not.toThrow();
  });

  it("fs.promises.writeFile() of an async iterable rejects", async () => {
    async function* chunks() {
      yield "a";
      await new Promise(setImmediate);
      yield "b";
    }
    expect(await fs.promises.writeFile("/dev/full", chunks()).catch(error => error.code)).toBe("ENOSPC");
  });

  it("fs.promises.writeFile() reports it even if the iterable throws afterwards", async () => {
    async function* chunks() {
      yield "a";
      await new Promise(setImmediate);
      throw new Error("iterable");
    }
    expect(await fs.promises.writeFile("/dev/full", chunks()).catch(error => error.code)).toBe("ENOSPC");
  });

  it.each([
    ["ENOSPC", undefined],
    ["ERR_REASON", Object.assign(new Error("destroyed"), { code: "ERR_REASON" })],
  ])("destroy() of a stream on the sink emits %s and releases the fd", async (code, reason) => {
    const fd = fs.openSync("/dev/full", "w");
    try {
      const stream = new tty.WriteStream(fd);
      stream.write("x");
      await new Promise(setImmediate);
      const { promise, resolve, reject } = Promise.withResolvers();
      stream.on("error", resolve).on("close", () => reject(new Error("closed without an error")));
      stream.destroy(reason);
      expect(await promise).toHaveProperty("code", code);
      expect(stream).toHaveProperty("fd", null);
    } finally {
      fs.closeSync(fd);
    }
  });

  it("end() does not throw for a pipe whose reader has left", async () => {
    using dir = tempDir("filesink-reader-left", {});
    const fifo = join(String(dir), "fifo");
    mkfifo(fifo, 0o666);
    const readFd = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const sink = Bun.file(fifo).writer();
    sink.write("x");
    fs.closeSync(readFd);
    await new Promise(setImmediate);
    expect(await sink.end()).toBeNumber();
  });
});

it("end() reports the error if a write() could not flush what was buffered", async () => {
  using dir = tempDir("filesink-read-only", { file: "" });
  const fd = fs.openSync(join(String(dir), "file"), "r");
  try {
    const writer = Bun.file(fd).writer();
    const codeOf = (call: () => unknown) => Promise.try(call).then(String, error => error.code);
    expect(writer.write("buffered")).toBe(8);
    expect(await Promise.all([codeOf(() => writer.write(Buffer.alloc(65536))), codeOf(() => writer.end())])).toEqual([
      "EBADF",
      "EBADF",
    ]);
  } finally {
    fs.closeSync(fd);
  }
});

it.each<[string, string, string | Buffer]>([
  ["bytes", "buffered", Buffer.alloc(40000, "b")],
  ["a latin1 string", "buffered", Buffer.alloc(20000, 0xe9).toString("latin1")],
  ["a latin1 string", "", Buffer.alloc(20000, 0xe9).toString("latin1")],
  ["a UTF-16 string", "buffered", Buffer.alloc(40000, "\u{1F600}").toString()],
  ["a UTF-16 string", "", Buffer.alloc(40000, "\u{1F600}").toString()],
])("a rejected write() of %s after %j is not sent later", async (_, buffered, chunk) => {
  using dir = tempDir("filesink-rejected-write", { "read-only": "" });
  const target = join(String(dir), "target");
  const fd = fs.openSync(join(String(dir), "read-only"), "r");
  try {
    const writer = Bun.file(fd).writer();
    writer.write(buffered);
    const rejected = writer.write(chunk);
    writer.start({ path: target } as any);
    await expect(rejected).rejects.toMatchObject({ code: "EBADF" });
    await writer.end();
    expect(fs.readFileSync(target, "utf8")).toBe(buffered);
  } finally {
    fs.closeSync(fd);
  }
});

describe("a buffered write that fails after write() has returned", () => {
  const nextTurn = () => new Promise(resolve => setImmediate(resolve));
  const outcomeOf = (call: () => unknown) =>
    Promise.try(call).then(
      () => "ok",
      error => error.code,
    );

  function spawnScript(script: string, stdin: "pipe" | "ignore" | number, ...args: string[]) {
    const proc = Bun.spawn({ cmd: [bunExe(), "-e", script, ...args], env: bunEnv, stdin, stdout: "pipe" });
    const output = proc.stdout.pipeThrough(new TextDecoderStream()).getReader();
    return Object.assign(proc, {
      async says(line: string) {
        let said = "";
        for (let chunk; !said.endsWith("\n") && !(chunk = await output.read()).done;) said += chunk.value;
        expect(said).toBe(line + "\n");
      },
    });
  }

  async function run(dir: string, script: string) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const fs = require("node:fs");
         const outcomeOf = call => Promise.try(call).then(() => "ok", error => error.code);
         ${script}`,
      ],
      cwd: dir,
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  it.concurrent.each(["flush", "end", "close", "start"])("is thrown once, by %s()", async method => {
    using dir = tempDir("filesink-deferred-error", { "read-only": "" });
    const fd = fs.openSync(join(String(dir), "read-only"), "r");
    try {
      const writer: any = Bun.file(fd).writer();
      expect(writer.write("buffered")).toBe(8);
      await nextTurn();
      // Not a rejection, which would be unhandled for the callers that do not await write().
      expect(writer.write("more")).toBe(true);
      expect(await outcomeOf(() => writer[method]())).toBe("EBADF");
      expect(await outcomeOf(() => writer[method]())).toBe("ok");
    } finally {
      fs.closeSync(fd);
    }
  });

  it.concurrent("is thrown by start({ path }) before it creates the file", async () => {
    using dir = tempDir("filesink-deferred-error-start", { "read-only": "" });
    const path = join(String(dir), "next.txt");
    const fd = fs.openSync(join(String(dir), "read-only"), "r");
    try {
      const writer: any = Bun.file(fd).writer();
      writer.write("buffered");
      await nextTurn();
      expect(await outcomeOf(() => writer.start({ path }))).toBe("EBADF");
      expect(fs.existsSync(path)).toBe(false);
    } finally {
      fs.closeSync(fd);
    }
  });

  // Not concurrent: the poll finds out only if this process is idle. The flush that follows every script would be first.
  it.skipIf(!isPosix)("rejects fs.promises.writeFile() if a full pipe delayed it", async () => {
    using dir = tempDir("filesink-deferred-poll-error", {});
    using fifo = openFifo(String(dir));
    await using reader = spawnScript(
      `process.on("SIGHUP", () => (require("fs").closeSync(0), console.log("closed")));
       console.log("ready");
       setInterval(() => {}, 1e9);`,
      fifo.reader,
    );
    await reader.says("ready");
    fifo.close(fifo.reader);
    fill(fifo.writer);
    async function* source() {
      yield "buffered";
      await nextTurn();
      reader.kill("SIGHUP");
      await reader.says("closed");
      await nextTurn();
    }
    expect(await outcomeOf(() => fs.promises.writeFile(fifo.path, source()))).toBe("EPIPE");
  });

  it.concurrent("cancels a stream that Bun.write() pipes in, and is reported only by Bun.write()", async () => {
    using dir = tempDir("filesink-deferred-error-piped", { "read-only": "" });
    const result = await run(
      String(dir),
      `const stream = new ReadableStream({
         type: "direct",
         pull(controller) {
           controller.write("buffered");
           return new Promise(() => {});
         },
         cancel(reason) {
           console.log("cancel", reason.code);
         },
       });
       console.log(await outcomeOf(() => Bun.write(Bun.file(fs.openSync("read-only", "r")), stream)));`,
    );
    expect(result).toEqual({ stdout: "cancel EBADF\nEBADF\n", stderr: "", exitCode: 0 });
  });

  describe.concurrent.skipIf(!isLinux)("when no poll can be armed", () => {
    async function runWithFifos(script: string) {
      using dir = tempDir("filesink-cannot-poll", {});
      mkfifo(join(String(dir), "first"));
      mkfifo(join(String(dir), "second"));
      return await run(
        String(dir),
        `const open = path => fs.openSync(path, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
         const fd = open("first");
         // Another FIFO takes the number of the sink's descriptor, for which epoll has no entry.
         function replaceDescriptor() {
           const copy = fs.readdirSync("/proc/self/fd").map(Number).find(other => {
             try {
               return other !== fd && fs.readlinkSync("/proc/self/fd/" + other).endsWith("/first");
             } catch {}
           });
           fs.closeSync(copy);
           if (open("second") !== copy) throw new Error("the number was not reused");
           // Or the entry of the first FIFO would outlive the poll that it points to.
           fs.closeSync(fd);
         }
         ${script}`,
      );
    }

    it.each([
      ["is buffered", 0, 8, { shared: false, write: "ok", end: "ENOENT" }],
      ["backs up", 0, 1024 * 1024, { shared: false, write: "ENOENT", end: "ok" }],
      ["is queued behind another", 1024 * 1024, 8, { shared: true, write: "ENOENT", end: "ok" }],
    ])("is reported once for a write that %s", async (_, earlierSize, size, expected) => {
      const result = await runWithFifos(
        `const writer = Bun.file(fd).writer();
         const earlier = writer.write(Buffer.alloc(${earlierSize}));
         replaceDescriptor();
         const written = writer.write(Buffer.alloc(${size}));
         const write = await outcomeOf(() => written);
         const end = await outcomeOf(() => writer.end());
         writer.start({ path: "next.txt" });
         writer.write("next");
         await writer.end();
         const next = fs.readFileSync("next.txt", "utf8").slice(0, 16);
         console.log(JSON.stringify({ shared: written === earlier, write, end, next }));`,
      );
      expect(result).toEqual({ stdout: JSON.stringify({ ...expected, next: "next" }) + "\n", stderr: "", exitCode: 0 });
    });

    it("rejects the pending write() even if start() comes first", async () => {
      const result = await runWithFifos(
        `const writer = Bun.file(fd).writer();
         const earlier = outcomeOf(() => writer.write(Buffer.alloc(1024 * 1024)));
         replaceDescriptor();
         writer.write("queued");
         writer.start({ path: "next.txt" });
         writer.write("next");
         await writer.end();
         console.log(await earlier, fs.readFileSync("next.txt", "utf8").slice(0, 16));`,
      );
      expect(result).toEqual({ stdout: "ENOENT next\n", stderr: "", exitCode: 0 });
    });

    it("is reported by the Bun.write() of a stream that a flush has resumed", async () => {
      const result = await runWithFifos(
        `const { liveCount } = require("bun:internal-for-testing").fileSinkInternals;
         const before = liveCount();
         const cancelled = Promise.withResolvers();
         const source = new ReadableStream({
           start(controller) {
             controller.enqueue(new Uint8Array(70000));
             controller.enqueue(new Uint8Array(1024 * 1024));
           },
           cancel: reason => cancelled.resolve(reason.code),
         });
         const written = outcomeOf(() => Bun.write(Bun.file(fd), source));
         await new Promise(resolve => setImmediate(resolve));
         // The second FIFO has room for the rest of the first chunk.
         replaceDescriptor();
         const outcomes = [await written, await cancelled.promise];
         await new Promise(resolve => setImmediate(resolve));
         console.log(...outcomes, "leaked", liveCount() - before);`,
      );
      expect(result).toEqual({ stdout: "ENOENT ENOENT leaked 0\n", stderr: "", exitCode: 0 });
    });

    // `send()` makes the source deliver more than a FIFO holds.
    it.each([
      [
        "a response body",
        `let controller;
         using server = Bun.serve({
           port: 0,
           fetch: () => new Response(new ReadableStream({ start: c => void (controller = c).enqueue(new Uint8Array(1)) })),
         });
         const source = await fetch(server.url);
         const send = () => controller.enqueue(new Uint8Array(1024 * 1024));`,
      ],
      [
        "the stdout of a process",
        `await using child = Bun.spawn(["sh", "-c", "read _; exec head -c 1048576 /dev/zero"], { stdin: "pipe", stderr: "ignore" });
         const source = new Response(child.stdout);
         const send = () => (child.stdin.write("\\n"), child.stdin.end());`,
      ],
      [
        "a direct stream",
        `const { promise, resolve: send } = Promise.withResolvers();
         const source = new ReadableStream({
           type: "direct",
           async pull(controller) {
             await promise;
             await controller.write(new Uint8Array(1024 * 1024));
             controller.close();
           },
         });`,
      ],
    ])("is reported by the Bun.write() that pipes in %s", async (_, source) => {
      const result = await runWithFifos(
        `${source}
         const written = outcomeOf(() => Bun.write(Bun.file(fd), source));
         replaceDescriptor();
         const full = open("second");
         try {
           for (;;) fs.writeSync(full, Buffer.alloc(4096));
         } catch {}
         send();
         console.log(await written);`,
      );
      expect(result).toEqual({ stdout: "ENOENT\n", stderr: "", exitCode: 0 });
    });
  });

  describe.concurrent.skipIf(!isWindows)("on a named pipe", () => {
    // Accepts and never reads.
    function spawnServer() {
      const path = `\\\\.\\pipe\\filesink-${crypto.randomUUID()}`;
      const server = spawnScript(
        `require("net")
           .createServer({ pauseOnConnect: true }, () => console.log("accepted"))
           .listen(process.argv[1], () => console.log("listening"))`,
        "ignore",
        path,
      );
      return Object.assign(server, {
        async connect() {
          await server.says("listening");
          const writer = Bun.file(path).writer();
          await server.says("accepted");
          return writer;
        },
      });
    }

    it("does not leave the end() that follows a rejected write() pending", async () => {
      await using server = spawnServer();
      const writer = await server.connect();
      writer.write(Buffer.alloc(1024 * 1024));
      const queued = writer.write("queued");
      expect(queued).toBeInstanceOf(Promise);
      const outcomes = outcomeOf(() => queued).then(async write => [write, await outcomeOf(() => writer.end())]);
      server.kill();
      expect(await outcomes).toEqual(["EPIPE", "ok"]);
    });

    it("does not send a rejected chunk to the file that start() opens", async () => {
      using dir = tempDir("filesink-pipe-restart", {});
      const path = join(String(dir), "next.txt");
      await using server = spawnServer();
      const writer: any = await server.connect();
      writer.write(Buffer.alloc(1024 * 1024));
      const queued = outcomeOf(() => writer.write("queued"));
      server.kill();
      expect(await queued).toBe("EPIPE");
      writer.start({ path });
      writer.write("next");
      await writer.end();
      expect(fs.readFileSync(path, "utf8")).toBe("next");
    });

    // An overlapped write to a pipe with no reader fails before it is queued.
    it.each([
      [
        "start()",
        "has left",
        `const writer = Bun.file("first.txt").writer();
         writer.write("buffered");
         console.log(await outcomeOf(() => writer.start({ fd })), await outcomeOf(() => writer.end()));`,
        "EPIPE ok",
      ],
      [
        "write()",
        "has left",
        `const writer = Bun.file(fd).writer();
         console.log(await outcomeOf(() => writer.write("refused")), await outcomeOf(() => writer.end()));`,
        "EPIPE ok",
      ],
      [
        "write()",
        "has yet to connect",
        `const writer = Bun.file(fd).writer();
         const write = await outcomeOf(() => writer.write("refused"));
         console.log(["ok", "EPIPE"].includes(write) ? write : "failed", await outcomeOf(() => writer.end()));`,
        "failed ok",
      ],
      [
        "Bun.write()",
        "has left",
        `await using child = Bun.spawn([process.execPath, "-e", "process.stdin.pipe(process.stdout)"], { stdin: "pipe" });
         const written = outcomeOf(() => Bun.write(Bun.file(fd), new Response(child.stdout)));
         child.stdin.write("refused");
         console.log(await written);`,
        "EPIPE",
      ],
    ])("is reported once, by %s, if the reader %s", async (_, reader, script, expected) => {
      using dir = tempDir("filesink-broken-pipe", {});
      const result = await run(
        String(dir),
        String.raw`
          const { CreateNamedPipeW } = require("bun:ffi").dlopen("kernel32.dll", {
            CreateNamedPipeW: { args: ["ptr", "u32", "u32", "u32", "u32", "u32", "u32", "ptr"], returns: "i64" },
          }).symbols;
          const PIPE_ACCESS_DUPLEX = 3;
          const FILE_FLAG_OVERLAPPED = 0x40000000;
          const path = "\\\\.\\pipe\\filesink-" + crypto.randomUUID();
          const name = Buffer.from(path + "\0", "utf16le");
          const windowsHandle = CreateNamedPipeW(name, PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED, 0, 1, 0, 0, 0, null);
          if (${reader === "has left"}) fs.closeSync(fs.openSync(path, "r"));
          const { fd } = fs.createReadStream(null, { windowsHandle, autoClose: false });
          ${script}
        `,
      );
      expect(result).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
    });
  });

  // A write to a device is still in flight when the call returns.
  it.concurrent.skipIf(!isWindows)("is reported for a device", async () => {
    using dir = tempDir("filesink-deferred-error-device", {});
    const result = await run(
      String(dir),
      String.raw`
        const device = () => Bun.file(fs.openSync("\\\\.\\NUL", "r"));
        const ignored = device().writer();
        console.log(ignored.write("refused"));

        const restarted = device().writer();
        restarted.write("refused");
        console.log(await outcomeOf(() => restarted.flush()));
        restarted.start({ path: "next.txt" });
        await new Promise(resolve => setImmediate(resolve));
        restarted.write("next");
        await restarted.end();
        console.log(fs.readFileSync("next.txt", "utf8"));

        console.log(await outcomeOf(() => Bun.write(device(), new Blob(["refused"]).stream())));
        console.log(await outcomeOf(() => ignored.end()), await outcomeOf(() => ignored.end()));
      `,
    );
    expect(result).toEqual({ stdout: "7\nEBADF\nnext\nEBADF\nEBADF ok\n", stderr: "", exitCode: 0 });
  });

  // A write cannot tell that from an exit, and the stdin of a process that has exited throws nothing.
  // On Windows closeSync(0) leaves the handle open.
  it.concurrent.skipIf(!isPosix)("is not thrown by the stdin of a process that has stopped reading", async () => {
    await using proc = spawnScript(
      `require("fs").closeSync(0); console.log("closed"); setInterval(() => {}, 1e9)`,
      "pipe",
    );
    await proc.says("closed");
    const stdin: any = proc.stdin;
    expect(stdin.write("buffered")).toBe(8);
    await nextTurn();
    expect(stdin.write("more")).toBe(true);
    expect(await outcomeOf(() => stdin.end())).toBe("ok");
  });
});

it("throws on invalid writer options instead of crashing", async () => {
  const stderr = Bun.stderr;
  const baseline = fileSinkInternals.liveCount();
  const iterations = 8;
  for (let i = 0; i < iterations; i++) {
    expect(() => stderr.writer({ path: 123 } as any)).toThrow(
      expect.objectContaining({
        code: "EINVAL",
        syscall: "write",
      }),
    );
    expect(() => stderr.writer({ fd: "not a number" } as any)).toThrow(
      expect.objectContaining({
        code: "EBADF",
        syscall: "write",
      }),
    );
    expect(() =>
      stderr.writer({
        get path() {
          throw new Error("boom");
        },
      } as any),
    ).toThrow("boom");
  }
  for (let i = 0; i < 50; i++) {
    Bun.gc(true);
    if (fileSinkInternals.liveCount() <= baseline) break;
    await Bun.sleep(10);
  }
  // Each early return in Blob::writer must release the sink's +1 ref; a missing
  // deref leaks one native FileSink per failed call.
  expect(fileSinkInternals.liveCount()).toBeLessThanOrEqual(baseline + 1);
});

it("start() with invalid options throws instead of silently ignoring them", async () => {
  const dir = tmpdirSync();
  const writer = Bun.file(join(dir, "start-invalid.txt")).writer();
  expect(() => writer.start({ path: 123 } as any)).toThrow(
    expect.objectContaining({
      code: "EINVAL",
      syscall: "write",
    }),
  );
  expect(() => writer.start({ fd: "not a number" } as any)).toThrow(
    expect.objectContaining({
      code: "EBADF",
      syscall: "write",
    }),
  );
  // Valid usage on the same writer still works after the failed start calls.
  writer.write("ok");
  await writer.end();
  expect(await Bun.file(join(dir, "start-invalid.txt")).text()).toBe("ok");
});

// A write() to a backed-up sink returns the sink's one outstanding promise. A later write() that fails on the
// spot, because the reader has hung up, used to return a second, already rejected promise: a script awaiting the
// first one caught the error and still died of an unhandled rejection.
//
// The hang-up and the second write() share one tick, so no event-loop turn can tell the sink about the hang-up
// first: the second write() is the one that finds out, with the first still pending.
it.skipIf(!isPosix)("a write() that fails while another is pending rejects the pending promise once", async () => {
  const [readFd, writeFd] = createSocketPair();
  let readFdOpen = true;
  const sink = Bun.file(writeFd).writer();
  try {
    // Nothing drains `readFd`, so the socket buffers fill up.
    const first = sink.write(Buffer.alloc(8 * 1024 * 1024, "x").toString());
    expect(Bun.peek.status(first)).toBe("pending");
    fs.closeSync(readFd);
    readFdOpen = false;
    const second = sink.write("tail");
    expect(second).toBe(first);
    await expect(first).rejects.toMatchObject({ code: "EPIPE" });
  } finally {
    await Promise.resolve(sink.end()).catch(() => {});
    fs.closeSync(writeFd);
    if (readFdOpen) fs.closeSync(readFd);
  }
});

describe.concurrent("start() on an open writer", () => {
  // `closed()` checks that every handle to a file in `dir` has been closed. Windows won't rename
  // a directory while a file inside it is open, and on Linux it scans /proc/self/fd.
  const prelude = `
    const fs = require("node:fs");
    const { join } = require("node:path");
    const dir = join(process.argv[1], "files");
    fs.mkdirSync(dir);
    function openFiles() {
      if (process.platform !== "linux") return 0;
      return fs.readdirSync("/proc/self/fd").filter(fd => {
        try {
          const path = fs.readlinkSync("/proc/self/fd/" + fd);
          return path.includes(dir) || path.endsWith("/ptmx");
        } catch {
          return false;
        }
      }).length;
    }
    async function closed() {
      const deadline = Date.now() + 10_000;
      for (;;) {
        try {
          fs.renameSync(dir, dir + ".closed");
          break;
        } catch (e) {
          if (e.code !== "EPERM" || Date.now() > deadline) return "rename: " + e.code;
          await Bun.sleep(1);
        }
      }
      while (openFiles() > 0 && Date.now() < deadline) await Bun.sleep(1);
      return openFiles() === 0 ? "all" : "open: " + openFiles();
    }
    function read(path) {
      return fs.readFileSync(path, "utf8");
    }
  `;

  async function run(script: string) {
    using dir = tempDir("filesink-restart", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", prelude + script, String(dir)],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toMatchObject({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout);
  }

  it("start({ path }) writes to the new path and closes the old file", async () => {
    const result = await run(`
      const initial = join(dir, "initial.txt");
      const target = join(dir, "target.txt");
      const writer = Bun.file(initial).writer();
      writer.start({ path: target });
      writer.write("short");
      await writer.end();
      const out = { target: read(target), initial: read(initial) };
      console.log(JSON.stringify({ ...out, closed: await closed() }));
    `);
    expect(result).toEqual({ target: "short", initial: "", closed: "all" });
  });

  // A write to a device is still in flight when the call returns.
  it.skipIf(!isWindows).each([
    ["flush()", `writer.flush()`, ""],
    ["end()", `writer.end()`, ""],
    ["write()", `writer.write("queued")`, "queued"],
  ])("start({ path }) on a device settles a pending %s", async (_, call, queued) => {
    const result = await run(String.raw`
      const target = join(dir, "target.txt");
      const writer = Bun.file("\\\\.\\NUL").writer();
      writer.write("first");
      const pending = ${call};
      const status = Bun.peek.status(pending);
      writer.start({ path: target });
      await pending;
      writer.write("second");
      await writer.end();
      console.log(JSON.stringify({ status, target: read(target), closed: await closed() }));
    `);
    expect(result).toEqual({ status: "pending", target: queued + "second", closed: "all" });
  });

  it.skipIf(!isLinux)("start({ path }) moves a writer from a regular file to a FIFO and closes the file", async () => {
    const result = await run(`
      const target = join(dir, "fifo");
      Bun.spawnSync(["mkfifo", target]);
      const reader = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      const writer = Bun.file(join(dir, "initial.txt")).writer();
      writer.start({ path: target });
      writer.write("short");
      await writer.end();
      const received = fs.readSync(reader, Buffer.alloc(16));
      fs.closeSync(reader);
      console.log(JSON.stringify({ received, closed: await closed() }));
    `);
    expect(result).toEqual({ received: 5, closed: "all" });
  });

  // /dev/ptmx is a TTY that opens by path with no terminal attached, and `closed()` sees it on Linux.
  it.skipIf(!isLinux)("start({ path }) moves a writer from a TTY to a regular file", async () => {
    const result = await run(`
      const target = join(dir, "target.txt");
      const writer = Bun.file("/dev/ptmx").writer();
      writer.start({ path: target });
      writer.write("short");
      const buffered = read(target);
      await writer.end();
      const out = { buffered, target: read(target) };
      console.log(JSON.stringify({ ...out, closed: await closed() }));
    `);
    expect(result).toEqual({ buffered: "", target: "short", closed: "all" });
  });

  it.skipIf(!isLinux).each([
    ["open", `const path = join(dir, "missing", "target.txt");`],
    [
      "epoll_ctl",
      // A FIFO with a reader opens for writing, but cannot take over the TTY's poll.
      `const path = join(dir, "fifo");
      Bun.spawnSync(["mkfifo", path]);
      const reader = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);`,
    ],
  ])("a TTY writer still writes synchronously after start({ path }) fails in %s", async (syscall, setup) => {
    const result = await run(`
      ${setup}
      const writer = Bun.file("/dev/ptmx").writer();
      let failed;
      try {
        writer.start({ path });
      } catch (e) {
        failed = e.syscall;
      }
      writer.write("short");
      const buffered = writer.flush();
      await writer.end();
      if (typeof reader === "number") fs.closeSync(reader);
      console.log(JSON.stringify({ failed, buffered, closed: await closed() }));
    `);
    expect(result).toEqual({ failed: syscall, buffered: 0, closed: "all" });
  });

  it.skipIf(isWindows)("start({ path }) to a second FIFO closes it and keeps writing to the first", async () => {
    const result = await run(`
      const paths = [join(dir, "a"), join(dir, "b")];
      Bun.spawnSync(["mkfifo", ...paths]);
      const readers = paths.map(path => fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK));
      const writer = Bun.file(paths[0]).writer();
      const out = {};
      try {
        writer.start({ path: paths[1] });
      } catch (e) {
        out.code = e.code;
      }
      writer.write("short");
      await writer.end();
      // Reading an empty FIFO throws EAGAIN while a write end is open.
      out.read = readers.map(fd => fs.readSync(fd, Buffer.alloc(16)));
      console.log(JSON.stringify(out));
    `);
    expect(result).toEqual({ code: isLinux ? "ENOENT" : undefined, read: [5, 0] });
  });

  it("start({ path }) settles a queued write and flushes it to the new path", async () => {
    const result = await run(`
      const a = join(dir, "a.txt");
      const b = join(dir, "b.txt");
      const writer = Bun.file(a).writer();
      writer.write("first");
      const queued = writer.write("second");
      writer.start({ path: b });
      const settled = typeof (await queued) === "number";
      writer.write("third");
      await writer.end();
      const deadline = Date.now() + 10_000;
      while (read(a) + read(b) !== "firstsecondthird" && Date.now() < deadline) await Bun.sleep(1);
      const out = { settled, combined: read(a) + read(b), bEndsWithQueued: read(b).endsWith("secondthird") };
      console.log(JSON.stringify({ ...out, closed: await closed() }));
    `);
    expect(result).toEqual({ settled: true, combined: "firstsecondthird", bEndsWithQueued: true, closed: "all" });
  });

  it.skipIf(!isWindows)("start({ path }) while a pipe write is in flight throws EBUSY and keeps the pipe", async () => {
    using dir = tempDir("filesink-restart-pipe", {});
    const script = `
      const writer = Bun.file(3).writer();
      writer.write("x");
      let code = null;
      try {
        writer.start({ path: ${JSON.stringify(join(String(dir), "target.txt"))} });
      } catch (e) {
        code = e.code;
      }
      writer.write("y");
      await writer.end();
      console.log(JSON.stringify({ code }));
    `;
    const options: SpawnOptions = { stdio: ["ignore", "pipe", "pipe", "pipe"], env: bunEnv as NodeJS.ProcessEnv };
    const child = spawn(bunExe(), ["-e", script], options);
    let stdout = "";
    let stderr = "";
    let pipe = "";
    child.stdout!.on("data", d => (stdout += d));
    child.stderr!.on("data", d => (stderr += d));
    (child.stdio[3] as Readable).on("data", d => (pipe += d));
    const { promise: closed, resolve, reject } = Promise.withResolvers<number | null>();
    child.on("close", resolve);
    child.on("error", reject);
    const exitCode = await closed;
    expect({ stdout: stdout.trim(), stderr, pipe, exitCode }).toEqual({
      stdout: '{"code":"EBUSY"}',
      stderr: "",
      pipe: "xy",
      exitCode: 0,
    });
  });
});

it("a writer's FileSink class can't be constructed from JS", async () => {
  using dir = tempDir("filesink-constructor", {});
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
const writer = Bun.file("out.txt").writer();
const FileSink = writer.constructor;
for (const make of [() => new FileSink(), () => FileSink(), () => Reflect.construct(FileSink, [], class {})]) {
  try {
    make().write("x");
    console.log("returned");
  } catch (e) {
    console.log(e.code);
  }
}
writer.write("written");
await writer.end();
console.log(await Bun.file("out.txt").text());
`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
    stdout: ["ERR_ILLEGAL_CONSTRUCTOR", "ERR_ILLEGAL_CONSTRUCTOR", "ERR_ILLEGAL_CONSTRUCTOR", "written"],
    stderr: "",
    exitCode: 0,
  });
});

it("Bun.file(fd).writer() holds nothing open after end() and closeSync()", async () => {
  using dir = tempDir("filesink-fd-end", {});
  for (let i = 0; i < 20; i++) {
    const folder = join(String(dir), String(i));
    fs.mkdirSync(folder);
    const fd = fs.openSync(join(folder, "file"), "w");
    const writer = Bun.file(fd).writer();
    writer.write("data");
    await writer.end();
    fs.closeSync(fd);
    fs.renameSync(folder, folder + "-moved");
  }
  expect(fs.readdirSync(String(dir)).filter(name => !name.endsWith("-moved"))).toEqual([]);
});

it.skipIf(!isWindows).each([
  ["writer().end()", `const writer = Bun.file("a/file").writer(); writer.write("x"); await writer.end();`],
  ["stream()", `for await (const chunk of Bun.file("a/file").stream());`],
  [
    "a response",
    `const server = Bun.serve({ port: 0, fetch: () => new Response(Bun.file("a/file")) });
     await (await fetch(server.url)).text();
     server.stop(true);`,
  ],
])("the file is closed before exit listeners run after %s", async (_, use) => {
  using dir = tempDir("filesink-closed-at-exit", { "a/file": "data" });
  // On one CPU the thread that closes the file runs only if the main thread waits for it.
  const script = `
    require("bun:ffi")
      .dlopen("kernel32.dll", { SetProcessAffinityMask: { args: ["i64", "u64"], returns: "i32" } })
      .symbols.SetProcessAffinityMask(-1n, 1n);
    process.on("exit", () => require("fs").renameSync("a", "b"));
    ${use}`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  expect(await proc.stderr.text()).toBe("");
  expect(await proc.exited).toBe(0);
});

it.skipIf(!isWindows)("a writer that is collected before its flush writes what it has buffered", async () => {
  using dir = tempDir("filesink-collected", {});
  const paths = Array.from({ length: 50 }, (_, i) => join(String(dir), String(i)));
  Bun.gc(true);
  const liveBefore = fileSinkInternals.liveCount();
  for (const path of paths) Bun.file(path).writer().write("x");
  Bun.gc(true);
  expect(fileSinkInternals.liveCount()).toBeLessThan(liveBefore + paths.length);
  await new Promise(setImmediate);
  expect(paths.filter(path => fs.readFileSync(path, "utf8") !== "x")).toEqual([]);
});

it.skipIf(!isWindows)("start() works on a writer that was closed with queued data", async () => {
  using dir = tempDir("filesink-restart", {
    "writer.mjs": `export const writer = Bun.file("first").writer();`,
    "main.mjs": `
      const graph = new Bun.ModuleGraph({});
      const { writer } = await graph.import(process.cwd() + "/writer.mjs");
      writer.write("0");
      await writer.write("1");
      await writer.flush();
      writer.write("a");
      await writer.write("b");
      writer.write("c");
      Promise.allSettled([writer.write("d")]);
      graph.dispose();
      await new Promise(setImmediate);
      writer.start({ path: "second" });
      await writer.write("e");
      await writer.end();
      console.log((await Bun.file("second").text()).endsWith("e"));
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  expect(await proc.stdout.text()).toBe("true\n");
  expect(await proc.exited).toBe(0);
});

it("a writer that is collected still writes what it has buffered", async () => {
  using dir = tempDir("filesink-collected", {});
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `for (let i = 0; i < 20; i++) Bun.file("out" + i).writer().write("data");
       Bun.gc(true);
       await new Promise(setImmediate);
       let missing = 0;
       for (let i = 0; i < 20; i++) missing += (await Bun.file("out" + i).text()) !== "data";
       console.log(missing);`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});

it.skipIf(!isPosix)("a writer that is collected waits for room in a pipe", async () => {
  using dir = tempDir("filesink-collected-fifo", {});
  mkfifo(join(String(dir), "fifo"), 0o666);
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { openSync, readSync, writeSync, constants } = require("node:fs");
       const untilItWouldBlock = io => {
         let total = 0;
         try {
           for (let n; (n = io()) > 0; ) total += n;
         } catch (e) {
           if (e.code !== "EAGAIN") throw e;
         }
         return total;
       };
       const page = Buffer.alloc(512);
       const reader = openSync("fifo", constants.O_RDONLY | constants.O_NONBLOCK);
       const filler = openSync("fifo", constants.O_WRONLY | constants.O_NONBLOCK);
       let left = untilItWouldBlock(() => writeSync(filler, page)) + untilItWouldBlock(() => writeSync(filler, "x"));
       for (let i = 0; i < 20; i++) left += Bun.file("fifo").writer().write("data");
       Bun.gc(true);
       for (let i = 0; i < 2; i++) await new Promise(setImmediate);
       while (left > 0) {
         left -= untilItWouldBlock(() => readSync(reader, page));
         await new Promise(setImmediate);
       }
       console.log(left);`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});
