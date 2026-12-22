import { spawn } from "bun";
import { fileSinkInternals } from "bun:internal-for-testing";
import { describe, expect, mock, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  emptyProcessMaxRSS,
  expectMaxObjectTypeCount,
  isASAN,
  isDebug,
  isWindows,
  runFixtureMaxRSS,
  tempDir,
} from "harness";
import { existsSync } from "node:fs";
import path, { join } from "node:path";
import { asyncIterableBodyShapes, settled } from "../../web/streams/async-iterable-body-shapes";

describe("spawn stdin ReadableStream", () => {
  test("basic ReadableStream as stdin", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue("hello from stream");
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe("hello from stream");
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with multiple chunks", async () => {
    const chunks = ["chunk1\n", "chunk2\n", "chunk3\n"];
    const stream = new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe(chunks.join(""));
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with Uint8Array chunks", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode("binary "));
        controller.enqueue(encoder.encode("data "));
        controller.enqueue(encoder.encode("stream"));
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe("binary data stream");
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with delays between chunks", async () => {
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue("first\n");
        await Bun.sleep(50);
        controller.enqueue("second\n");
        await Bun.sleep(50);
        controller.enqueue("third\n");
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe("first\nsecond\nthird\n");
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with pull method", async () => {
    let pullCount = 0;
    const stream = new ReadableStream({
      pull(controller) {
        pullCount++;
        if (pullCount <= 3) {
          controller.enqueue(`pull ${pullCount}\n`);
        } else {
          controller.close();
        }
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe("pull 1\npull 2\npull 3\n");
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with async pull and delays", async () => {
    let pullCount = 0;
    const stream = new ReadableStream({
      async pull(controller) {
        pullCount++;
        if (pullCount <= 3) {
          await Bun.sleep(30);
          controller.enqueue(`async pull ${pullCount}\n`);
        } else {
          controller.close();
        }
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe("async pull 1\nasync pull 2\nasync pull 3\n");
    expect(await proc.exited).toBe(0);
  });

  // A direct stream's pull() runs once; its promise resolving without close() is the end of
  // stdin. Before, the pipe was closed without flushing what the sink had buffered since its
  // last flush, so the child saw a truncated stdin with no error anywhere.
  test("direct ReadableStream whose pull() resolves without close()", async () => {
    const stream = new ReadableStream({
      type: "direct",
      async pull(controller) {
        controller.write("hello");
        // The sink flushes "hello" to the pipe before this resolves.
        await new Promise(resolve => setImmediate(resolve));
        controller.write(" ");
        controller.write(new TextEncoder().encode("world"));
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    expect(await proc.stdout.text()).toBe("hello world");
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with large data", async () => {
    const largeData = "x".repeat(1024 * 1024); // 1MB
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(largeData);
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe(largeData);
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with very large chunked data", async () => {
    const chunkSize = 64 * 1024; // 64KB chunks
    const numChunks = 16; // 1MB total
    let pushedChunks = 0;
    const chunk = Buffer.alloc(chunkSize, "x");

    const stream = new ReadableStream({
      pull(controller) {
        if (pushedChunks < numChunks) {
          controller.enqueue(chunk);
          pushedChunks++;
        } else {
          controller.close();
        }
      },
    });

    await using proc = spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let length = 0;
        process.stdin.on('data', (data) => length += data.length);
        process.once('beforeExit', () => console.error(length));
        process.stdin.pipe(process.stdout)
`,
      ],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text.length).toBe(chunkSize * numChunks);
    expect(text).toBe(chunk.toString().repeat(numChunks));
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream cancellation when process exits early", async () => {
    const { promise: cancelledPromise, resolve: onCancelled } = Promise.withResolvers<void>();
    let cancelled = false;
    let chunksEnqueued = 0;

    const stream = new ReadableStream({
      async pull(controller) {
        // Keep enqueueing data slowly
        await Bun.sleep(50);
        chunksEnqueued++;
        controller.enqueue(`chunk ${chunksEnqueued}\n`);
      },
      cancel(_reason) {
        cancelled = true;
        onCancelled();
      },
    });

    await using proc = spawn({
      cmd: [
        bunExe(),
        "-e",
        `const readline = require('readline');
         const rl = readline.createInterface({
           input: process.stdin,
           output: process.stdout,
           terminal: false
         });
         let lines = 0;
         rl.on('line', (line) => {
           console.log(line);
           lines++;
           if (lines >= 2) process.exit(0);
         });`,
      ],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    await proc.exited;

    // Wait for the sink to propagate cancellation back to the source.
    await cancelledPromise;

    expect(cancelled).toBe(true);
    expect(chunksEnqueued).toBeGreaterThanOrEqual(2);
    // head -n 2 should only output 2 lines
    expect(text.trim().split("\n").length).toBe(2);
  });

  test("ReadableStream error handling", async () => {
    const stream = new ReadableStream({
      async start(controller) {
        controller.enqueue("before error\n");
        // Give time for the data to be consumed
        await Bun.sleep(10);
        controller.error(new Error("Stream error"));
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    // Process should receive data before the error
    expect(text).toBe("before error\n");

    // Process should exit normally (the stream error happens after data is sent)
    expect(await proc.exited).toBe(0);
  });

  test("erroring the stdin ReadableStream does not surface an unhandled rejection", async () => {
    // Regression: once ReadableStream locked-state detection works, the FileSink
    // teardown's stream.cancel() reaches readableStreamCancel, which returns a
    // rejected promise for an already-errored stream. That promise must be marked
    // handled, otherwise the stored error surfaces as an uncaught rejection in the
    // parent process. Run it in a child so a stray rejection lands on its stderr.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let uncaught = 0;
        process.on("unhandledRejection", () => { uncaught++; });
        const stream = new ReadableStream({
          async start(controller) {
            controller.enqueue("hi\\n");
            await Bun.sleep(10);
            controller.error(new Error("stdin stream boom"));
          },
        });
        const child = Bun.spawn({
          cmd: [process.execPath, "-e", "process.stdin.pipe(process.stdout)"],
          stdin: stream,
          stdout: "ignore",
        });
        await child.exited;
        await Bun.sleep(50);
        console.log("uncaught=" + uncaught);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("stdin stream boom");
    expect(stdout.trim()).toBe("uncaught=0");
    expect(exitCode).toBe(0);
  });

  // The ReadableStream -> stdin FileSink pump intentionally does not await the
  // Promise FileSink.write() returns for writes it cannot complete synchronously
  // (a full pipe on POSIX, every pipe write on Windows). When the child dies
  // while one is in flight, the sink rejects that Promise with EPIPE; the pump
  // must mark it handled or it surfaces as an unhandled rejection in the parent.
  // Run in a child process so a stray rejection lands on its counter.
  async function expectNoUnhandledRejectionWhenChildDies(useIterator: boolean) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let uncaught = 0;
        process.on("unhandledRejection", () => { uncaught++; });
        process.on("exit", () => console.log("uncaught=" + uncaught));

        const chunk = Buffer.alloc(256 * 1024, "x");
        async function* iterate(producedOne) {
          while (true) {
            await Bun.sleep(0);
            producedOne();
            yield chunk;
          }
        }
        function readable(producedOne) {
          return new ReadableStream({
            async pull(controller) {
              await Bun.sleep(0);
              producedOne();
              controller.enqueue(chunk);
            },
          });
        }

        // The child never reads its stdin, so a 256 KiB write can never
        // finish and the sink always holds an in-flight write. The pump
        // suspends on backpressure after the first chunk; kill the child
        // once that write is in flight. Run several rounds to cover timing.
        function round() {
          let firstProduced;
          const onFirst = new Promise(r => { firstProduced = r; });
          const child = Bun.spawn({
            cmd: [process.execPath, "-e", "setTimeout(() => {}, 1e9)"],
            stdin: (${useIterator} ? iterate : readable)(firstProduced),
            stdout: "ignore",
            stderr: "ignore",
          });
          return onFirst.then(() => { child.kill(); return child.exited; });
        }
        await Promise.all(Array.from({ length: 8 }, round));

        // Unhandled rejections are only reported after a microtask drain; give
        // the tracker a turn so rejections from the last exits are counted.
        await Bun.sleep(0);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("EPIPE");
    expect(stdout.trim()).toBe("uncaught=0");
    expect(exitCode).toBe(0);
  }

  test("in-flight write when the child dies does not surface an unhandled rejection", async () => {
    await expectNoUnhandledRejectionWhenChildDies(false);
  });

  test("in-flight write from an async iterator stdin when the child dies does not surface an unhandled rejection", async () => {
    await expectNoUnhandledRejectionWhenChildDies(true);
  });

  // The queue takes longer to write than the child to end, so the write fails inside Bun.spawn(): at the end for a short queue, and before it for a long one.
  test.skipIf(isWindows).each([1000, 50000])(
    "a child that ends while Bun.spawn() writes %d chunks gives the program no error",
    async chunks => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
        let uncaught = 0;
        process.on("unhandledRejection", () => { uncaught++; });
        for (let i = 0; i < 10; i++) {
          const stdin = new ReadableStream({
            start(controller) {
              for (let i = 0; i < ${chunks}; i++) controller.enqueue("a");
              controller.close();
            },
          });
          const child = Bun.spawn({ cmd: ["true"], stdin, stdout: "ignore" });
          if ((await child.exited) !== 0) console.log("exited with", child.exitCode);
        }
        await Bun.sleep(0);
        console.log("uncaught=" + uncaught);
        `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "uncaught=0\n", stderr: "", exitCode: 0 });
    },
  );

  describe.skipIf(isWindows)("a direct stream that writes to a child that has closed its stdin", () => {
    // The child creates the file once its stdin is closed, and pull() waits for that.
    function spawnWithClosedStdin(dir: string, write: (controller: any) => void) {
      const closed = join(dir, "closed");
      return spawn({
        cmd: ["sh", "-c", 'exec 0<&-; : > "$1"', "sh", closed],
        stdin: new ReadableStream({
          type: "direct",
          pull(controller: any) {
            while (!existsSync(closed)) {}
            write(controller);
          },
        } as any),
        stdout: "ignore",
      });
    }

    test("gives the program no error", async () => {
      using dir = tempDir("direct-stream-closed-stdin", {});
      await using proc = spawnWithClosedStdin(String(dir), controller => {
        controller.write("a");
        controller.flush();
      });
      expect(await proc.exited).toBe(0);
    });

    test("makes Bun.spawn() throw what it throws itself", () => {
      using dir = tempDir("direct-stream-own-error", {});
      let writeError: any;
      expect(() =>
        spawnWithClosedStdin(String(dir), controller => {
          try {
            controller.write("a");
            controller.flush();
          } catch (error) {
            writeError = error;
          }
          throw new TypeError("from pull");
        }),
      ).toThrow(new TypeError("from pull"));
      expect(writeError?.code).toBe("EPIPE");
    });
  });

  // When the child dies mid-write the sink's close path must tear down the
  // ReadableStream feeding it (for an async iterable, return the generator),
  // or the still-running pull keeps the parent's event loop alive forever.
  // https://github.com/oven-sh/bun/issues/33020
  async function expectParentExitsAfterChildDies(useIterator: boolean) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const chunk = Buffer.alloc(256 * 1024, "x");
        let firstProduced;
        const onFirst = new Promise(r => { firstProduced = r; });
        async function* iterate() {
          while (true) {
            await Bun.sleep(1);
            firstProduced();
            yield chunk;
          }
        }
        function readable() {
          return new ReadableStream({
            async pull(controller) {
              await Bun.sleep(1);
              firstProduced();
              controller.enqueue(chunk);
            },
          });
        }

        // The child never reads its stdin, so a 256 KiB write can never
        // finish and the sink holds an in-flight write when the child is
        // killed (the pump suspends on backpressure after the first chunk).
        const child = Bun.spawn({
          cmd: [process.execPath, "-e", "setTimeout(() => {}, 1e9)"],
          stdin: (${useIterator} ? iterate : readable)(),
          stdout: "ignore",
          stderr: "ignore",
        });

        await onFirst;
        child.kill();
        await child.exited;
        console.log("child exited");
        // No process.exit(): the point is that the event loop drains on its own.
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).not.toContain("EPIPE");
    expect(stdout.trim()).toBe("child exited");
    // The parent reached the natural end of its event loop; it was not killed.
    expect(proc.signalCode).toBe(null);
    expect(exitCode).toBe(0);
  }

  test("parent exits after the child dies when stdin is an async iterable", async () => {
    await expectParentExitsAfterChildDies(true);
  });

  test("parent exits after the child dies when stdin is a ReadableStream", async () => {
    await expectParentExitsAfterChildDies(false);
  });

  // The child closes its stdin and lives on. Then the body gives its first chunk, and that write
  // fails. The sink hands the error to the body, which is closed the way `for await` leaves an
  // iterator: return(). The error is not thrown into it.
  // Not on Windows: fs.closeSync(0) does nothing there (as in Node.js), so the child
  // cannot close its stdin and live on.
  describe.skipIf(isWindows).each(asyncIterableBodyShapes)(
    "%s as stdin is closed with return() when the child closed its stdin before a chunk",
    (_, make) => {
      test.concurrent.each([
        // A small write is buffered. Its failure comes back when the sink closes.
        ["of 6 bytes", "chunk\n"],
        // A large write goes straight to the pipe and fails at once.
        ["of 64 KiB", Buffer.alloc(64 * 1024, "x")],
      ])("%s", async (_, chunk) => {
        const childClosedStdin = Promise.withResolvers<void>();
        const shape = make({ chunk, start: childClosedStdin.promise });
        await using proc = spawn({
          cmd: [
            bunExe(),
            "-e",
            `require("fs").closeSync(0);
             console.log("closed");
             setTimeout(() => {}, 30_000);`,
          ],
          stdin: new Response(shape.body),
          stdout: "pipe",
          stderr: "inherit",
          env: bunEnv,
        });
        let stdout = "";
        for await (const bytes of proc.stdout) {
          stdout += new TextDecoder().decode(bytes);
          if (stdout.includes("closed")) break;
        }
        expect(stdout).toContain("closed");
        childClosedStdin.resolve();
        expect(await settled(shape)).toEqual(shape.expected);
      });
    },
  );

  test("ReadableStream with process that exits immediately", async () => {
    const stream = new ReadableStream({
      start(controller) {
        // Enqueue a lot of data
        for (let i = 0; i < 1000; i++) {
          controller.enqueue(`line ${i}\n`);
        }
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.exit(0)"], // exits immediately
      stdin: stream,
      env: bunEnv,
    });

    expect(await proc.exited).toBe(0);

    // Give time for any pending operations
    await Bun.sleep(50);

    // The stream might be cancelled since the process exits before reading
    // This is implementation-dependent behavior
  });

  test("ReadableStream with process that fails", async () => {
    const stream = new ReadableStream({
      async pull(controller) {
        await Bun.sleep(0);
        controller.enqueue("data for failing process\n");
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.exit(1)"],
      stdin: stream,
      env: bunEnv,
    });

    expect(await proc.exited).toBe(1);
  });

  test("already disturbed ReadableStream throws error", async () => {
    const stream = new ReadableStream({
      async pull(controller) {
        await Bun.sleep(0);
        controller.enqueue("data");
        controller.close();
      },
    });

    // Disturb the stream by reading from it
    const reader = stream.getReader();
    await reader.read();
    reader.releaseLock();

    expect(() => {
      const proc = spawn({
        cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
        stdin: stream,
        env: bunEnv,
      });
    }).toThrow("'stdin' ReadableStream has already been used");
  });

  test.each([
    ["a stream script made", () => new ReadableStream({ pull: controller => controller.close() })],
    ["a Blob's stream", () => new Blob(["data"]).stream()],
  ])("a locked ReadableStream throws error: %s", (_, make) => {
    const stream = make();
    stream.getReader();
    const cmd = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];
    expect(() => spawn({ cmd, stdin: stream, env: bunEnv })).toThrow("'stdin' ReadableStream has already been used");

    const response = new Response(make());
    response.body!.getReader();
    expect(() => spawn({ cmd, stdin: response, env: bunEnv })).toThrow("ReadableStream has already been used");
  });

  test("ReadableStream with abort signal calls cancel", async () => {
    const controller = new AbortController();
    const cancel = mock();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue("data before abort\n");
      },
      async pull(controller) {
        // Keep the stream open
        // but don't block the event loop.
        await Bun.sleep(1);
        controller.enqueue("more data\n");
      },
      cancel,
    });
    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      signal: controller.signal,
      env: bunEnv,
    });

    // Give it some time to start
    await Bun.sleep(10);

    // Abort the process
    controller.abort();

    try {
      await proc.exited;
    } catch (e) {
      // Process was aborted
    }

    // The process should have been killed
    expect(proc.killed).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test("ReadableStream with backpressure", async () => {
    let pullCalls = 0;
    const maxChunks = 5;

    const stream = new ReadableStream({
      async pull(controller) {
        pullCalls++;
        if (pullCalls <= maxChunks) {
          // Add async to prevent optimization to blob
          await Bun.sleep(0);
          controller.enqueue(`chunk ${pullCalls}\n`);
        } else {
          controller.close();
        }
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    await proc.exited;

    // The pull method should have been called multiple times
    expect(pullCalls).toBeGreaterThan(1);
    expect(pullCalls).toBeLessThanOrEqual(maxChunks + 1); // +1 for the close pull
    expect(text).toContain("chunk 1\n");
    expect(text).toContain(`chunk ${maxChunks}\n`);
  });

  test("ReadableStream with multiple processes", async () => {
    const stream1 = new ReadableStream({
      start(controller) {
        controller.enqueue("stream1 data");
        controller.close();
      },
    });

    const stream2 = new ReadableStream({
      start(controller) {
        controller.enqueue("stream2 data");
        controller.close();
      },
    });

    await using proc1 = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream1,
      stdout: "pipe",
      env: bunEnv,
    });

    await using proc2 = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream2,
      stdout: "pipe",
      env: bunEnv,
    });

    const [text1, text2] = await Promise.all([new Response(proc1.stdout).text(), new Response(proc2.stdout).text()]);

    expect(text1).toBe("stream1 data");
    expect(text2).toBe("stream2 data");
    expect(await proc1.exited).toBe(0);
    expect(await proc2.exited).toBe(0);
  });

  test("ReadableStream with empty stream", async () => {
    const stream = new ReadableStream({
      start(controller) {
        // Close immediately without enqueueing anything
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe("");
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with null bytes", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([72, 101, 108, 108, 111, 0, 87, 111, 114, 108, 100])); // "Hello\0World"
        controller.close();
      },
    });

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream,
      stdout: "pipe",
      env: bunEnv,
    });

    const buffer = await new Response(proc.stdout).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    expect(bytes).toEqual(new Uint8Array([72, 101, 108, 108, 111, 0, 87, 111, 114, 108, 100]));
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with transform stream", async () => {
    // Create a transform stream that uppercases text
    const upperCaseTransform = new TransformStream({
      transform(chunk, controller) {
        controller.enqueue(chunk.toUpperCase());
      },
    });

    const originalStream = new ReadableStream({
      start(controller) {
        controller.enqueue("hello ");
        controller.enqueue("world");
        controller.close();
      },
    });

    const transformedStream = originalStream.pipeThrough(upperCaseTransform);

    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: transformedStream,
      stdout: "pipe",
      env: bunEnv,
    });

    const text = await proc.stdout.text();
    expect(text).toBe("HELLO WORLD");
    expect(await proc.exited).toBe(0);
  });

  test("ReadableStream with tee", async () => {
    const originalStream = new ReadableStream({
      start(controller) {
        controller.enqueue("shared data");
        controller.close();
      },
    });

    const [stream1, stream2] = originalStream.tee();

    // Use the first branch for the process
    await using proc = spawn({
      cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
      stdin: stream1,
      stdout: "pipe",
      env: bunEnv,
    });

    // Read from the second branch independently
    const text2 = await new Response(stream2).text();

    const text1 = await proc.stdout.text();
    expect(text1).toBe("shared data");
    expect(text2).toBe("shared data");
    expect(await proc.exited).toBe(0);
  });

  // The native-sink pump's finally step clears the consumed tee branch's controller slot;
  // a tee reaction queued for the source's later error/close must skip that branch instead
  // of RELEASE_ASSERT'ing on the mismatched controller kind.
  test.each([
    { streamType: "bytes", finish: "error", result: "rejected upstream failed" },
    { streamType: "bytes", finish: "close", result: "resolved done=true" },
    { streamType: "default", finish: "error", result: "rejected upstream failed" },
  ] as const)(
    "tee()d $streamType stream: source $finish after stdin consumer exits does not crash",
    async ({ streamType, finish, result }) => {
      const script = `
        let ctrl;
        const src = new ReadableStream({
          ${streamType === "bytes" ? 'type: "bytes",' : ""}
          start(c) { ctrl = c; },
        });
        const [a, b] = src.tee();
        const bRead = b.getReader().read();
        bRead.catch(() => {});
        const child = Bun.spawn({ cmd: [process.execPath, "-e", ""], stdin: a, stdout: "ignore", stderr: "ignore" });
        await child.exited;
        ${finish === "error" ? 'ctrl.error(new Error("upstream failed"));' : "ctrl.close();"}
        const settled = await bRead.then(
          v => "resolved done=" + v.done,
          e => "rejected " + e.message,
        );
        console.log("SURVIVED", ${JSON.stringify(streamType)}, ${JSON.stringify(finish)}, settled);
      `;

      await using proc = spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
        stdout: `SURVIVED ${streamType} ${finish} ${result}`,
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    },
  );

  // Bun.spawn fails if the stdin stream is already locked, and it must not consume or modify that stream.
  describe("a locked stdin stream is still readable by the consumer that locked it", () => {
    const prelude = `
      const bytes = new TextEncoder().encode("hello");
      const decode = chunk => new TextDecoder().decode(chunk);
      // For a locked stream, either Bun.spawn throws or its stdin pump rejects. The last printed line shows which.
      const refusals = [];
      const threw = error => refusals.push("threw " + error?.code);
      process.on("unhandledRejection", error => refusals.push("unhandledRejection " + error?.code));
      process.on("exit", () => console.log(refusals.join(", ") || "not refused"));
      const exe = process.execPath;
      const cmd = [exe, "-e", ""];
      const count = [exe, "-e", "console.log((await Bun.stdin.bytes()).length)"];
      const pulled = () => new ReadableStream({ type: "bytes", pull(c) { c.enqueue(bytes.slice()); c.close(); } });
      const spawnWithStdin = stream => {
        try { Bun.spawn({ cmd, stdin: stream, stdout: "ignore", stderr: "ignore" }); } catch (error) { threw(error); }
      };
    `;
    // These don't use top-level await, so the child still exits if a read never settles.
    const owners: [owner: string, read: string, script: string][] = [
      [
        "a BYOB reader",
        "hello",
        `
          const stream = pulled();
          const reader = stream.getReader({ mode: "byob" });
          spawnWithStdin(stream);
          reader.read(new Uint8Array(16)).then(({ value }) => console.log(decode(value)));
        `,
      ],
      [
        "a default reader",
        "hello",
        `
          const stream = new ReadableStream({ start(c) { c.enqueue(bytes.slice()); c.close(); } });
          const reader = stream.getReader();
          spawnWithStdin(stream);
          reader.read().then(({ value }) => console.log(decode(value)));
        `,
      ],
      [
        // The stream is unlocked when the stdin option is validated. The getter locks it before the pump starts.
        "text() called from a later option getter",
        "hello",
        `
          const stream = pulled();
          let text;
          try {
            Bun.spawn({ cmd, stdin: stream, get stdout() { text ??= stream.text(); return "ignore"; }, stderr: "ignore" });
          } catch (error) { threw(error); }
          text.then(value => console.log(value));
        `,
      ],
      [
        // The stream is another child's stdout, so attaching it would steal the native source from the reader.
        // That child waits for its stdin to end: the bytes of a child that has ended are taken ahead of the getter.
        "a reader that a later option getter acquires on a child's stdout",
        "hello 0",
        `
          const writes = "await Bun.stdin.bytes(); await Bun.write(Bun.stdout, 'hello')";
          const source = Bun.spawn({ cmd: [exe, "-e", writes], stdin: "pipe", stdout: "pipe", stderr: "inherit" });
          const stream = source.stdout;
          let reader, refused;
          try {
            refused = Bun.spawn({ cmd: count, stdin: stream, get stdout() { reader ??= stream.getReader(); return "pipe"; }, stderr: "inherit" });
          } catch (error) { threw(error); }
          source.stdin.end();
          (async () => {
            let text = "";
            for (let chunk; !(chunk = await reader.read()).done; ) text += decode(chunk.value);
            console.log(text, refused ? (await refused.stdout.text()).trim() : 0);
          })();
        `,
      ],
    ];

    test.concurrent.each(owners)("locked by %s", async (_owner, read, script) => {
      await using proc = spawn({
        cmd: [bunExe(), "-e", prelude + script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      const lines = stdout.trim().split("\n");
      expect({
        read: lines.slice(0, -1).join("\n"),
        refusal: lines.at(-1),
        stderr,
        exitCode,
        signalCode: proc.signalCode,
      }).toEqual({
        read,
        refusal: expect.stringMatching(/^(threw|unhandledRejection) ERR_INVALID_STATE$/),
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });
  });

  // Bun.write() locks the process's stdin stream without starting its lazy source. A call that fails on that lock
  // must not start the source either. Nothing reads the child's stdout until the child reports, so its write is
  // still paused at that point.
  test("process.stdin throws when Bun.write() has locked the stdin stream, and doesn't consume any bytes", async () => {
    using dir = tempDir("spawn-stdin-lazy", { "in": Buffer.alloc(1 << 20, "a").toString() });
    await using proc = spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const written = Bun.write(Bun.stdout, Bun.stdin.stream());
        let code;
        try { process.stdin.resume(); } catch (error) { code = error.code; }
        await Bun.write(Bun.stderr, String(code));
        await written;
      `,
      ],
      env: bunEnv,
      stdin: Bun.file(path.join(String(dir), "in")),
      stdout: "pipe",
      stderr: "pipe",
    });
    const report = await proc.stderr.getReader().read();
    const [stdout, exitCode] = await Promise.all([proc.stdout.bytes(), proc.exited]);
    expect({ report: new TextDecoder().decode(report.value), length: stdout.length, exitCode }).toEqual({
      report: "ERR_INVALID_STATE",
      length: 1 << 20,
      exitCode: 0,
    });
  });

  test("ReadableStream object type count", async () => {
    const iterations = isASAN
      ? // With ASAN, entire process gets killed. Likely an OOM or out of file
        // descriptors. 50 concurrent ASAN subprocesses also overrun the
        // per-test timeout.
        10
      : 50;

    async function main() {
      async function iterate(i: number) {
        const stream = new ReadableStream({
          async pull(controller) {
            await Bun.sleep(0);
            controller.enqueue(`iteration ${i}`);
            controller.close();
          },
        });

        await using proc = spawn({
          cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
          stdin: stream,
          stdout: "pipe",
          stderr: "inherit",
          env: bunEnv,
        });

        await Promise.all([proc.stdout.text(), proc.exited]);
      }

      const promises = Array.from({ length: iterations }, (_, i) => iterate(i));
      await Promise.all(promises);
    }

    await main();

    await Bun.sleep(1);
    Bun.gc(true);
    await Bun.sleep(1);

    // Check that we're not leaking objects
    await expectMaxObjectTypeCount(expect, "ReadableStream", 10);
    await expectMaxObjectTypeCount(expect, "Subprocess", 5);
  });

  test("does not leak native FileSink when ReadableStream is used as stdin", async () => {
    async function once(i: number) {
      const stream = new ReadableStream({
        async pull(controller) {
          await Bun.sleep(0);
          controller.enqueue(`iteration ${i}`);
          controller.close();
        },
      });

      const proc = spawn({
        cmd: [bunExe(), "-e", "process.stdin.pipe(process.stdout)"],
        stdin: stream,
        stdout: "pipe",
        stderr: "ignore",
        env: bunEnv,
      });

      // Touch `.stdin` so `Writable.toJS` runs (the path that creates the JS
      // wrapper around the already-stored pipe).
      void proc.stdin;

      const [text] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(text).toBe(`iteration ${i}`);
    }

    // Warm up so any lazily-created sinks (and their JS wrappers) are present
    // in the baseline.
    await once(-1);
    Bun.gc(true);
    await Bun.sleep(1);

    const baseline = fileSinkInternals.liveCount();
    const iterations = 8;

    await Promise.all(Array.from({ length: iterations }, (_, i) => once(i)));

    // Allow controller/sink JS wrappers to be collected so their finalizers
    // release the refs they legitimately hold.
    for (let i = 0; i < 50; i++) {
      Bun.gc(true);
      if (fileSinkInternals.liveCount() <= baseline + 1) break;
      await Bun.sleep(10);
    }

    // With correct ref-transfer semantics every native FileSink reaches rc=0
    // and is freed once GC reclaims the wrappers. With an over-ref, every
    // iteration leaks one native FileSink (delta == iterations). Allow one
    // straggler whose wrapper has not yet been finalized.
    expect(fileSinkInternals.liveCount()).toBeLessThanOrEqual(baseline + 1);
  });

  // An HTMLRewriter body piped into a child's stdin is a native ByteStream →
  // FileSink pump with a synchronous producer: the FileSink's drain callback
  // resumes the ByteStream, which makes the rewriter feed the next file chunk
  // and, at EOF, end the sink, all before the drain callback returns. The
  // child reads slowly, so each chunk's output overfills the pipe and its
  // tail stays buffered in the sink when the sink is ended from inside that
  // callback. Every byte must still reach the child before its stdin closes:
  // the buffered tail, and whatever the document-end handler emits after the
  // last chunk's write reported backpressure.
  describe("HTMLRewriter body as stdin while the child reads slowly", () => {
    // Two file reads (256 KiB + the rest); each element's output grows by
    // `appended`, so each chunk's output is about 1 MiB, more than a stdin
    // pipe holds on any platform.
    const piece = `<p>${Buffer.alloc(8192, "a").toString()}</p>`;
    const count = 56;
    const input = Buffer.alloc(piece.length * count, piece).toString();
    const appended = Buffer.alloc(32 * 1024, "b").toString();
    const footer = "<!-- end -->";

    const slowChild = `
      const fs = require("node:fs");
      const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
      let total = 0;
      for (;;) {
        const n = fs.readSync(0, buf);
        if (n === 0) break;
        total += n;
        Bun.sleepSync(10);
      }
      process.stdout.write(String(total));
    `;

    test.each([
      ["no document-end output", false],
      ["output appended at document end", true],
    ])("every byte reaches the child: %s", async (_, appendAtEnd) => {
      using dir = tempDir("hr-stdin-slow-child", { "in.html": input });
      let rewriter = new HTMLRewriter().on("p", { element: e => void e.append(appended) });
      if (appendAtEnd) rewriter = rewriter.onDocument({ end: e => void e.append(footer, { html: true }) });
      const res = rewriter.transform(new Response(Bun.file(path.join(String(dir), "in.html"))));

      await using proc = spawn({
        cmd: [bunExe(), "-e", slowChild],
        env: bunEnv,
        stdin: res,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(Number(stdout)).toBe(input.length + count * appended.length + (appendAtEnd ? footer.length : 0));
      expect(exitCode).toBe(0);
    });
  });

  // A fetch response body piped into a child's stdin is a native ByteStream →
  // FileSink pump. While the child stalls before reading, the pipe fills and
  // the FileSink backpressures; that must pause the upstream response socket
  // instead of buffering the payload in-process. The child then drains all
  // of it, so the awaited condition is completion of the whole transfer.
  test("fetch response.body as stdin bounds memory while the child stalls", async () => {
    const fixture = `
      const net = require("node:net");
      const CHUNK = Buffer.alloc(64 * 1024, 0x47), COUNT = 2048; // 128 MB
      const source = net.createServer(sock => {
        sock.write("HTTP/1.1 200 OK\\r\\ncontent-length: " + CHUNK.length * COUNT + "\\r\\nconnection: close\\r\\n\\r\\n");
        let n = 0;
        const pump = () => { while (n < COUNT) { n++; if (!sock.write(CHUNK)) return sock.once("drain", pump); } sock.end(); };
        pump();
      });
      await new Promise(r => source.listen(0, "127.0.0.1", r));

      const up = await fetch(\`http://127.0.0.1:\${source.address().port}/\`);
      // Child stalls before reading, then drains stdin to EOF.
      const child = Bun.spawn({
        cmd: [
          ${JSON.stringify(bunExe())},
          "-e",
          "await Bun.sleep(500); let total = 0; for await (const c of process.stdin) total += c.length; console.log(total);",
        ],
        env: process.env,
        stdin: up.body,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [received, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
      source.close();
      console.log(JSON.stringify({ received: Number(received), exitCode }));
      process.exit(0);
    `;
    const [fixtureMaxRSS, baselineMaxRSS] = await Promise.all([
      runFixtureMaxRSS(fixture, { received: 128 * 1024 * 1024, exitCode: 0 }),
      emptyProcessMaxRSS(),
    ]);
    // Without source-side backpressure the whole payload lands in the
    // pumping process while the child stalls.
    expect((fixtureMaxRSS - baselineMaxRSS) / 1024 / 1024).toBeLessThan(isASAN || isDebug ? 256 : 96);
  }, 20_000);

  // Same stalled-then-draining child, but the source is a JS pull() stream.
  // The readStreamIntoSink pump must suspend on the sink's backpressure
  // instead of pulling every chunk into memory while the child stalls.
  test("JS pull() source as stdin bounds memory while the child stalls", async () => {
    const fixture = `
      const CHUNK = Buffer.alloc(64 * 1024, 0x47), COUNT = 2048; // 128 MB
      let n = 0;
      const stdin = new ReadableStream({ pull(c) { if (n < COUNT) { n++; c.enqueue(CHUNK); } else c.close(); } });

      const child = Bun.spawn({
        cmd: [
          ${JSON.stringify(bunExe())},
          "-e",
          "await Bun.sleep(500); let total = 0; for await (const c of process.stdin) total += c.length; console.log(total);",
        ],
        env: process.env,
        stdin,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [received, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
      console.log(JSON.stringify({ received: Number(received), exitCode }));
      process.exit(0);
    `;
    const [fixtureMaxRSS, baselineMaxRSS] = await Promise.all([
      runFixtureMaxRSS(fixture, { received: 128 * 1024 * 1024, exitCode: 0 }),
      emptyProcessMaxRSS(),
    ]);
    expect((fixtureMaxRSS - baselineMaxRSS) / 1024 / 1024).toBeLessThan(isASAN || isDebug ? 256 : 96);
  }, 20_000);

  // Handing a ReadableStream to a native sink (spawn stdin) must mark it
  // locked + disturbed so a second consumer errors instead of hanging.
  test("using a fetch response.body as stdin locks the stream", async () => {
    await using source = Bun.serve({
      port: 0,
      fetch: () => new Response(new ReadableStream({ pull: c => c.enqueue(new Uint8Array(64 * 1024)) })),
    });
    const res = await fetch(source.url);
    await using child = spawn({
      cmd: [bunExe(), "-e", "await Bun.sleep(60000)"],
      env: bunEnv,
      stdin: res.body!,
      stdout: "ignore",
      stderr: "ignore",
    });

    expect(res.body!.locked).toBe(true);
    expect(res.bodyUsed).toBe(true);
    expect(() => res.body!.getReader()).toThrow(expect.objectContaining({ code: "ERR_INVALID_STATE" }));

    child.kill();
    await child.exited;
  });

  // for-await over a subprocess stderr pipe is pull-driven: when the consumer
  // stalls, the OS pipe fills and the child's write() blocks on drain, so the
  // child cannot race to completion while the reader is slow. The child reports
  // each stderr write's index on stdout (tiny, never fills its pipe); the parent
  // drains stdout concurrently and samples the child's progress while the
  // stderr reader is deliberately stalled.
  test("spawn stderr for-await applies backpressure to the writer", async () => {
    const chunkSize = 64 * 1024;
    const chunkCount = 128; // 8 MB — well above the OS pipe + ByteStream buffers
    const totalBytes = chunkSize * chunkCount;

    const writer = `
      const chunk = Buffer.alloc(${chunkSize}, 66);
      function write(i) {
        if (i >= ${chunkCount}) {
          process.stdout.write("done\\n");
          return;
        }
        process.stdout.write(i + "\\n");
        if (!process.stderr.write(chunk)) {
          process.stderr.once("drain", () => write(i + 1));
        } else {
          setImmediate(() => write(i + 1));
        }
      }
      write(0);
    `;

    await using proc = spawn({
      cmd: [bunExe(), "-e", writer],
      stdout: "pipe",
      stderr: "pipe",
      env: bunEnv,
    });

    let writerProgress = 0;
    let writerDone = false;
    const stdoutDrain = (async () => {
      let buf = "";
      for await (const c of proc.stdout) {
        buf += Buffer.from(c).toString();
        const lines = buf.split("\n");
        buf = lines.pop()!;
        for (const line of lines) {
          if (line === "done") writerDone = true;
          else if (line) writerProgress = parseInt(line) + 1;
        }
      }
    })();

    let received = 0;
    let progressWhileStalled = -1;
    let doneWhileStalled: boolean | null = null;
    for await (const chunk of proc.stderr) {
      received += chunk.length;
      // Once a quarter of the payload has arrived, stall the reader and sample
      // the writer's progress. With backpressure the writer is parked on drain;
      // without it, 8 MB of writes complete in well under 50 ms.
      if (progressWhileStalled < 0 && received >= totalBytes / 4) {
        await Bun.sleep(50);
        progressWhileStalled = writerProgress;
        doneWhileStalled = writerDone;
      }
      if (progressWhileStalled < 0) await Bun.sleep(10);
    }

    await stdoutDrain;
    const exitCode = await proc.exited;

    expect(received).toBe(totalBytes);
    expect(progressWhileStalled).toBeGreaterThan(0);
    expect(progressWhileStalled).toBeLessThan(chunkCount);
    expect(doneWhileStalled).toBe(false);
    expect(writerDone).toBe(true);
    expect(exitCode).toBe(0);
  });
});

test.concurrent.skipIf(!isWindows).each([
  ["a stream", `spawn(new ReadableStream({ async pull(c) { await 1; c.enqueue(chunk); c.close(); } }))`],
  ["a generator", `spawn(new Response((async function* () { yield chunk; })()))`],
  ["close()", `const { stdin } = spawn("pipe"); stdin.write(chunk); stdin.write(chunk); stdin.close();`],
])("a Worker that ends with a blocked write closes the stdin of its child (%s)", async (_, start) => {
  using dir = tempDir("worker-blocked-stdin", {
    "child.js": `
      const socket = require("net").connect(+process.argv[2], "127.0.0.1");
      socket.on("close", () => process.exit());
      socket.once("data", () => process.stdin.on("end", () => socket.end("end")).resume());
    `,
    "main.js": `
      const { Worker, isMainThread, workerData, parentPort } = require("worker_threads");
      const { once } = require("events");
      if (isMainThread) {
        const server = require("net").createServer().listen(0, "127.0.0.1", async () => {
          const worker = new Worker(__filename, { workerData: server.address().port });
          const [[socket]] = await Promise.all([once(server, "connection"), once(worker, "message")]);
          await worker.terminate();
          socket.write("read");
          console.log(String(await once(socket, "data")));
          server.close();
        });
      } else {
        const chunk = Buffer.alloc(1 << 20);
        const spawn = stdin => Bun.spawn([process.execPath, "child.js", String(workerData)], { stdin });
        ${start};
        setImmediate(() => setImmediate(() => parentPort.postMessage(0)));
        setInterval(() => {}, 1e6);
      }
    `,
  });
  await using proc = spawn({ cmd: [bunExe(), "main.js"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  expect(await proc.stdout.text()).toBe("end\n");
  expect(await proc.exited).toBe(0);
});
