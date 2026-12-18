import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { writeSync } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFifo } from "./fifo-helpers";

// kqueue on macOS doesn't report that the last writer of a named pipe has closed it.
describe.skipIf(isWindows).concurrent("the end of a named pipe", () => {
  const isEnd = { done: true, value: undefined };
  const textOf = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

  test("ends a stream that has read all bytes before", async () => {
    using dir = tempDir("named-pipe-end", {});
    using fifo = openFifo(String(dir));
    const reader = Bun.file(fifo.path).stream().getReader();
    for (const text of ["first", "second"]) {
      const read = reader.read();
      writeSync(fifo.writer, text);
      expect(textOf((await read).value)).toBe(text);
    }
    const last = reader.read();
    fifo.close(fifo.writer);
    expect(await last).toEqual(isEnd);
  });

  test("ends a stream that has read nothing", async () => {
    using dir = tempDir("named-pipe-end", {});
    using fifo = openFifo(String(dir));
    const first = Bun.file(fifo.path).stream().getReader().read();
    fifo.close(fifo.writer);
    expect(await first).toEqual(isEnd);
  });

  test("ends a stream of a file descriptor", async () => {
    using dir = tempDir("named-pipe-end", {});
    using fifo = openFifo(String(dir));
    const reader = Bun.file(fifo.reader).stream().getReader();
    writeSync(fifo.writer, "text");
    expect(textOf((await reader.read()).value)).toBe("text");
    const last = reader.read();
    fifo.close(fifo.writer);
    expect(await last).toEqual(isEnd);
  });

  test("resolves text()", async () => {
    using dir = tempDir("named-pipe-end", {});
    const path = join(String(dir), "fifo");
    mkfifo(path);
    const text = Bun.file(path).text();
    {
      // Waits until text() has opened the pipe.
      await using writer = await open(path, "w");
      await writer.write("first ");
      await writer.write("second");
    }
    expect(await text).toBe("first second");
  });

  test("ends cat in Bun's shell", async () => {
    using dir = tempDir("named-pipe-end", {});
    using fifo = openFifo(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", "await Bun.$`cat < ${process.argv.at(-1)}`", fifo.path],
      // Without it, the shell starts the cat of the system.
      env: { ...bunEnv, BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS: "1" },
      stderr: "inherit",
    });
    writeSync(fifo.writer, "text");
    const reader = proc.stdout.getReader();
    expect(textOf((await reader.read()).value)).toBe("text");
    fifo.close(fifo.writer);
    expect(await reader.read()).toEqual(isEnd);
    expect(await proc.exited).toBe(0);
  });

  test("is not there before it has a writer", async () => {
    using dir = tempDir("named-pipe-end", {});
    using fifo = openFifo(String(dir));
    const file = join(String(dir), "unused");
    mkfifo(file);
    const read = Bun.file(file).stream().getReader().read();
    // Goes the same way, and has to wait for its bytes too.
    const other = Bun.file(fifo.path).stream().getReader().read();
    writeSync(fifo.writer, "other");
    expect(textOf((await other).value)).toBe("other");
    await writeFile(file, "late");
    expect(textOf((await read).value)).toBe("late");
  });

  test("a stream that is cancelled lets go of the pipe", async () => {
    using dir = tempDir("named-pipe-end", {});
    using fifo = openFifo(String(dir));
    const reader = Bun.file(fifo.path).stream().getReader();
    const read = reader.read();
    writeSync(fifo.writer, "text");
    expect(textOf((await read).value)).toBe("text");
    await reader.cancel();
    fifo.close(fifo.reader);
    // EPIPE once nobody has it open for reading.
    const deadline = Date.now() + 30_000;
    let error;
    while (!error && Date.now() < deadline) {
      try {
        writeSync(fifo.writer, "x");
        await Bun.sleep(1);
      } catch (e) {
        error = e;
      }
    }
    expect(error).toMatchObject({ code: "EPIPE" });
  });
});
