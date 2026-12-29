import { describe, expect, mock, test } from "bun:test";
import { closeSync, constants, createReadStream, openSync } from "fs";
import { open, readFile, stat, writeFile } from "fs/promises";
import { bunEnv, bunExe, isLinux, isWindows, libcPathForDlopen, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { join } from "path";
import { Readable } from "stream";
import { buffer } from "stream/consumers";
import { pathToFileURL } from "url";
test("fs.promises.writeFile async iterator", async () => {
  await using dir = tempDir("fs-promises-writeFile-async-iterator", {
    "file1.txt": "0 Hello, world!",
  });
  const path = dir + "/file2.txt";

  const stream = async function* () {
    yield "1 ";
    yield "Hello, ";
    yield "world!";
  };

  await writeFile(path, stream());
  expect(await Bun.file(path).text()).toBe("1 Hello, world!");

  const bufStream = async function* () {
    yield Buffer.from("2 ");
    yield Buffer.from("Hello, ");
    yield Buffer.from("world!");
  };

  await writeFile(path, bufStream());

  expect(await Bun.file(path).text()).toBe("2 Hello, world!");
});

test("fs.promises.writeFile async iterator throws on invalid input", async () => {
  await using dir = tempDir("fs-promises-writeFile-async-iterator", {
    "file1.txt": "0 Hello, world!",
  });
  const symbolStream = async function* () {
    yield Symbol("lolwhat");
  };

  await expect(() => writeFile(dir + "/file2.txt", symbolStream() as any)).toThrow();
  await expect(() =>
    writeFile(
      dir + "/file3.txt",
      (async function* () {
        yield "once";
        throw new Error("good");
      })(),
    ),
  ).toThrow("good");
  const fn = {
    [Symbol.asyncIterator]: mock(() => {}),
  };
  await expect(() => writeFile(String(dir), fn as any)).toThrow();
  expect(fn[Symbol.asyncIterator]).not.toBeCalled();
});

// https://github.com/oven-sh/bun/issues/47817
// The chunks start small and add up to more than 16 KiB, the most that a FileSink buffers on any platform.
describe.concurrent("fs.promises.writeFile of an iterable writes the chunks and nothing else", () => {
  async function expectFile(path: string, expected: Buffer) {
    const actual = await readFile(path);
    expect({ length: actual.length, equal: actual.equals(expected) }).toEqual({ length: expected.length, equal: true });
  }

  const lines = Array.from({ length: 1000 }, (_, i) => `${i},user${i}@example.com,active\n`);

  test.each<[string, () => unknown]>([
    ["an array", () => lines],
    [
      "a generator",
      function* () {
        yield* lines;
      },
    ],
    [
      "an async generator",
      async function* () {
        yield* lines;
      },
    ],
    ["a Readable", () => Readable.from(lines)],
    [
      "a ReadableStream",
      () =>
        new ReadableStream({
          start(controller) {
            for (const line of lines) controller.enqueue(Buffer.from(line));
            controller.close();
          },
        }),
    ],
  ])("small chunks from %s", async (_, source) => {
    await using dir = tempDir("fs-promises-writeFile-small-chunks", {});
    const path = join(String(dir), "out.csv");
    await writeFile(path, source() as any);
    await expectFile(path, Buffer.from(lines.join("")));
  });

  test.each<[string, string, BufferEncoding]>([
    ["Latin-1", "h\xe9llo\n", "utf8"],
    ["UTF-16", "\u{1F600}!\n", "utf8"],
    ["Latin-1", "h\xe9llo\n", "latin1"],
    ["UTF-16", "\u{1F600}!\n", "utf16le"],
  ])("small %s strings %j as %s", async (_, text, encoding) => {
    await using dir = tempDir("fs-promises-writeFile-small-strings", {});
    const path = join(String(dir), "out.txt");
    const chunks = Array(3000).fill(text);
    await writeFile(path, chunks, encoding);
    await expectFile(path, Buffer.from(chunks.join(""), encoding));
  });

  const chunks = [new Uint8Array(100).fill(1), new Uint8Array(40000).fill(2)];

  test.each([undefined, "w", "w+", "wx", "wx+", "xw", "xw+"])("a new file with flag %p", async flag => {
    await using dir = tempDir("fs-promises-writeFile-new-file", {});
    const path = join(String(dir), "out.bin");
    await writeFile(path, chunks, { flag });
    await expectFile(path, Buffer.concat(chunks));
  });

  const longer = Buffer.alloc(100_000, 3);

  describe.each<[string, (path: string) => string | Buffer | URL]>([
    ["string", path => path],
    ["Buffer", path => Buffer.from(path)],
    ["URL", pathToFileURL],
  ])("at a %s path", (_, toPath) => {
    test.each<[string | number | undefined, Buffer]>([
      [undefined, Buffer.concat(chunks)],
      ["", Buffer.concat(chunks)],
      [0, Buffer.concat(chunks)],
      ["w", Buffer.concat(chunks)],
      ["w+", Buffer.concat(chunks)],
      [constants.O_WRONLY | constants.O_TRUNC, Buffer.concat(chunks)],
      ["a", Buffer.concat([longer, ...chunks])],
      ["r+", Buffer.concat([...chunks, longer.subarray(40100)])],
    ])("over a longer file with flag %p", async (flag, expected) => {
      await using dir = tempDir("fs-promises-writeFile-longer-file", { "out.bin": longer });
      const path = join(String(dir), "out.bin");
      await writeFile(toPath(path), chunks, { flag });
      await expectFile(path, expected);
    });

    test("no chunks empty the file", async () => {
      await using dir = tempDir("fs-promises-writeFile-no-chunks", { "out.bin": longer });
      const path = join(String(dir), "out.bin");
      await writeFile(toPath(path), []);
      await expectFile(path, Buffer.alloc(0));
    });

    test("flag 'wx' leaves an existing file alone", async () => {
      await using dir = tempDir("fs-promises-writeFile-exclusive", { "out.bin": longer });
      const path = join(String(dir), "out.bin");
      await expect(writeFile(toPath(path), chunks, { flag: "wx" })).rejects.toMatchObject({ code: "EEXIST" });
      await expectFile(path, longer);
    });

    test("a new file gets the mode", async () => {
      await using dir = tempDir("fs-promises-writeFile-mode", {});
      const path = join(String(dir), "out.bin");
      await writeFile(toPath(path), chunks, { mode: 0o400 });
      expect((await stat(path)).mode & 0o777).toBe(isWindows ? 0o444 : 0o400);
      await expectFile(path, Buffer.concat(chunks));
    });
  });

  test("to a FileHandle, which stays open", async () => {
    await using dir = tempDir("fs-promises-writeFile-handle", { "out.bin": longer });
    const path = join(String(dir), "out.bin");
    {
      await using handle = await open(path, "w");
      await writeFile(handle, chunks);
      await handle.writeFile(chunks as any);
    }
    await expectFile(path, Buffer.concat([...chunks, ...chunks]));
  });

  test.skipIf(isWindows)("to a FIFO, one backed-up chunk at a time", async () => {
    await using dir = tempDir("fs-promises-writeFile-fifo", {});
    const path = join(String(dir), "fifo");
    mkfifo(path);
    // Far more than a pipe holds, so the reader has most of a chunk by the time the write of it settles.
    const big = Buffer.alloc(4 * 1024 * 1024, 1);
    // While both ends are held, no open() blocks.
    let bothEnds: number | undefined = openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
    function releaseBothEnds() {
      if (bothEnds !== undefined) closeSync(bothEnds);
      bothEnds = undefined;
    }
    const reader = createReadStream(path, { fd: openSync(path, "r") });
    let readBeforeSecondChunk = 0;
    function* source() {
      yield big;
      readBeforeSecondChunk = reader.bytesRead;
      yield big;
    }
    const [received] = await Promise.all([
      buffer(reader).finally(releaseBothEnds),
      writeFile(path, source()).finally(releaseBothEnds),
    ]);
    expect(readBeforeSecondChunk).toBeGreaterThan(big.length / 2);
    expect(received.equals(Buffer.concat([big, big]))).toBe(true);
  });

  // As in Node, the chunks that came before the failure stay in the file.
  test.each<[string, (controller: AbortController) => unknown, object]>([
    [
      "the source throws",
      () => {
        throw new Error("source failed");
      },
      { message: "source failed" },
    ],
    ["a chunk is invalid", () => null, { code: "ERR_INVALID_ARG_TYPE" }],
    ["the signal aborts", controller => (controller.abort(), "dropped"), { code: "ABORT_ERR" }],
  ])("until %s", async (_, lastChunk, error) => {
    await using dir = tempDir("fs-promises-writeFile-failure", { "out.bin": longer });
    const path = join(String(dir), "out.bin");
    const controller = new AbortController();
    function* source() {
      yield* chunks;
      yield "buffered";
      yield lastChunk(controller);
    }
    await expect(writeFile(path, source() as any, { signal: controller.signal })).rejects.toMatchObject(error);
    await expectFile(path, Buffer.concat([...chunks, Buffer.from("buffered")]));
  });

  test.each([undefined, null, false, 0, ""])("until the source throws %p", async reason => {
    await using dir = tempDir("fs-promises-writeFile-falsy-failure", {});
    const path = join(String(dir), "out.bin");
    function* source() {
      yield* chunks;
      throw reason;
    }
    expect(await Promise.allSettled([writeFile(path, source())])).toEqual([{ status: "rejected", reason }]);
    await expectFile(path, Buffer.concat(chunks));
  });

  test("if the program has wrapped Blob.prototype.writer", async () => {
    await using dir = tempDir("fs-promises-writeFile-wrapped-writer", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { writer } = Blob.prototype;
          Blob.prototype.writer = function () {
            const sink = writer.call(this);
            console.log("wrapped");
            return { write: chunk => sink.write(chunk), flush: () => sink.flush(), end: () => sink.end() };
          };
          await require("fs").promises.writeFile("out.bin", ["a", "b"]);
          console.log(require("fs").readFileSync("out.bin", "utf8"));
        `,
      ],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "wrapped\nab\n", stderr: "", exitCode: 0 });
  });

  // A small chunk is buffered, and written while the source is being waited for.
  describe("and rejects if a chunk fails between two turns of the event loop", () => {
    const nextTurn = () => new Promise(resolve => setImmediate(resolve));
    async function* slowly(count: number) {
      for (let i = 0; i < count; i++) {
        yield "small";
        await nextTurn();
      }
    }

    test.each<[string, (dir: string) => unknown]>([
      ["the last chunk of an async generator", () => slowly(1)],
      ["an earlier chunk of an async generator", () => slowly(3)],
      ["a Readable", dir => createReadStream(join(dir, "source"))],
      ["a ReadableStream", () => ReadableStream.from(slowly(1))],
    ])("%s", async (_, source) => {
      await using dir = tempDir("fs-promises-writeFile-deferred-error", { source: "small", "out.bin": "" });
      const path = join(String(dir), "out.bin");
      await expect(writeFile(path, source(String(dir)) as any, { flag: "r" })).rejects.toMatchObject({
        code: "EBADF",
        syscall: "write",
      });
    });

    test("to a FileHandle", async () => {
      await using dir = tempDir("fs-promises-writeFile-deferred-error-handle", { "out.bin": "" });
      await using handle = await open(join(String(dir), "out.bin"), "r");
      await expect(handle.writeFile(slowly(1) as any)).rejects.toMatchObject({ code: "EBADF" });
    });

    test("without reading the rest of the source", async () => {
      await using dir = tempDir("fs-promises-writeFile-deferred-error-stops", { "out.bin": "" });
      const events: string[] = [];
      async function* source() {
        try {
          for (const chunk of ["fails", "finds out", "unread"]) {
            events.push(chunk);
            yield chunk;
            await nextTurn();
          }
        } finally {
          events.push("closed");
        }
      }
      await expect(writeFile(join(String(dir), "out.bin"), source(), { flag: "r" })).rejects.toMatchObject({
        code: "EBADF",
      });
      expect(events).toEqual(["fails", "finds out", "closed"]);
    });

    // In a process of its own: the children of the other tests hold a copy of the reader until they exec.
    test.skipIf(isWindows)("to a FIFO whose reader has left", async () => {
      await using dir = tempDir("fs-promises-writeFile-deferred-error-fifo", {});
      mkfifo(join(String(dir), "fifo"));
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
            const fs = require("fs");
            const reader = fs.openSync("fifo", fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
            async function* source() {
              fs.closeSync(reader);
              yield "small";
              await new Promise(resolve => setImmediate(resolve));
            }
            console.log(await fs.promises.writeFile("fifo", source()).then(() => "resolved", error => error.code));
          `,
        ],
        cwd: String(dir),
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "EPIPE\n", stderr: "", exitCode: 0 });
    });
  });

  // Linux writes up to RLIMIT_FSIZE and fails the next write with EFBIG. BSD kernels refuse the whole write.
  // The limit is lifted after the failure, so whatever is sent again lands in the file.
  test.skipIf(!isLinux).each([
    ["in a lone buffer", `[Buffer.alloc(40000, "b")]`, 20000, 20000],
    ["in a buffer after a small one", `[Buffer.alloc(100, "a"), Buffer.alloc(40000, "b")]`, 20000, 20000],
    ["in a Latin-1 string", `[Buffer.alloc(20000, 0xe9).toString("latin1")]`, 20000, 20000],
    ["in a UTF-16 string", `[Buffer.alloc(40000, "\u{1F600}").toString()]`, 20000, 20000],
    ["in a small chunk that was buffered", `["0123456789", Buffer.alloc(40000, "b")]`, 4, 10],
  ])("until a write fails part way, %s", async (_, chunks, limit, length) => {
    await using dir = tempDir("fs-promises-writeFile-short-write", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const { dlopen, ptr } = require("bun:ffi");
          const { promises, readFileSync } = require("fs");
          const { symbols } = dlopen(${JSON.stringify(libcPathForDlopen())}, {
            getrlimit: { args: ["int", "ptr"], returns: "int" },
            setrlimit: { args: ["int", "ptr"], returns: "int" },
          });
          const RLIMIT_FSIZE = 1;
          const limit = new BigUint64Array(2);
          symbols.getrlimit(RLIMIT_FSIZE, ptr(limit));
          const [soft] = limit;
          function setSoftLimit(bytes) {
            limit[0] = bytes;
            symbols.setrlimit(RLIMIT_FSIZE, ptr(limit));
          }
          const chunks = ${chunks};
          function* source() {
            setSoftLimit(${limit}n);
            try {
              yield* chunks;
            } finally {
              setSoftLimit(soft);
            }
          }
          const code = await promises.writeFile("out.bin", source()).catch(error => error.code);
          const file = readFileSync("out.bin");
          const whole = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)));
          const isPrefix = file.equals(whole.subarray(0, file.length));
          console.log(JSON.stringify({ code, isPrefix, length: file.length }));
        `,
      ],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: JSON.stringify({ code: "EFBIG", isPrefix: true, length }) + "\n",
      stderr: "",
      exitCode: 0,
    });
  });
});
