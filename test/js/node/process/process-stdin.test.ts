import { createSocketPair } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isPosix, isWindows, nodeExeAtLeast, tempDir } from "harness";
import { exec, spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, readSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { Writable } from "node:stream";

test.concurrent("pipe does the right thing", async () => {
  // Note: Bun.spawnSync uses memfd_create on Linux for pipe, which means we see
  // it as a file instead of a tty
  const result = Bun.spawn({
    cmd: [bunExe(), "-e", "console.log(typeof process.stdin.ref)"],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
    env: bunEnv,
  });

  expect((await new Response(result.stdout).text()).trim()).toBe("function");
  expect(await result.exited).toBe(0);
});

test.concurrent("file does the right thing", async () => {
  const result = Bun.spawn({
    cmd: [bunExe(), "-e", "console.log(typeof process.stdin.ref)"],
    stdin: Bun.file(import.meta.path),
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect(await result.stdout.text()).toMatchInlineSnapshot(`
    "undefined
    "
  `);
  expect(await result.stderr.text()).toMatchInlineSnapshot(`""`);
  expect(await result.exited).toBe(0);
});

test.concurrent("reading a file stdin to the end leaves fd 0 open", async () => {
  // Bun destroys stdin after 'end'. That must not close the process's fd 0, or
  // the next open() reuses it and children no longer inherit the real stdin.
  const script = `
    const fs = require("fs");
    process.stdin.on("data", () => {});
    process.stdin.on("close", () => {
      setTimeout(() => {
        fs.fstatSync(0);
        const fd = fs.openSync(process.execPath, "r");
        console.log(fd === 0 ? "fd 0 reused" : "fd 0 kept");
      }, 10);
    });
  `;
  const result = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    stdin: Bun.file(import.meta.path),
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  const [stdout, stderr, exitCode] = await Promise.all([result.stdout.text(), result.stderr.text(), result.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "fd 0 kept", stderr: "" });
  expect(exitCode).toBe(0);
});

// fd 0 is a directory, so the stream of Bun.stdin fails to open. The first use throws the error, and the stream is left errored.
// process.stdin then ends with that error, where a stream that the failed open left readable emits nothing.
// POSIX only: the directory check that fails the open (open_file_blob) is #[cfg(unix)].
test.concurrent.skipIf(isWindows).each([
  [
    "process.stdin first",
    [],
    { web: "skipped", again: "skipped", attach: "threw EISDIR/fstat", events: ["error EISDIR/fstat", "close"] },
  ],
  // An errored stream has no native handle for process.stdin, and it still attaches.
  [
    "a Bun.stdin.stream() reader first",
    ["web-first"],
    {
      web: "threw EISDIR/fstat",
      again: "rejects EISDIR/fstat",
      attach: "attached",
      events: ["error EISDIR/fstat", "close"],
    },
  ],
])("a directory on fd 0 ends process.stdin with the open error: %s", async (_label, args, expected) => {
  const script = `
    const { isErrored } = require("node:stream");
    let web = "skipped";
    let again = "skipped";
    if (process.argv.includes("web-first")) {
      try {
        Bun.stdin.stream().getReader();
        web = "returned";
      } catch (e) {
        web = "threw " + e.code + "/" + e.syscall;
      }
      // Read only from an errored stream. A stream that the failed open left readable never settles this read.
      again = "not read";
      if (isErrored(Bun.stdin.stream())) {
        const reader = Bun.stdin.stream().getReader();
        again = await reader.read().then(
          () => "resolved",
          e => "rejects " + e.code + "/" + e.syscall,
        );
        reader.releaseLock();
      }
    }
    const events = [];
    for (const name of ["error", "end", "close"]) {
      process.stdin.on(name, e => events.push(name === "error" ? "error " + e.code + "/" + e.syscall : name));
    }
    const closed = new Promise(resolve => process.stdin.on("close", resolve));
    let attach;
    try {
      process.stdin.on("data", () => {});
      attach = "attached";
    } catch (e) {
      attach = "threw " + (e.code ?? e.name) + "/" + e.syscall;
    }
    // When on("data") threw, resume() reads the stream again.
    process.stdin.resume();
    // Wait only on an errored stream. A stream that the failed open left readable emits nothing.
    if (isErrored(Bun.stdin.stream())) await closed;
    console.log(JSON.stringify({ web, again, attach, events }));
    process.exit(0);
  `;
  using dir = tempDir("stdin-directory", {});
  const fd = openSync(String(dir), "r");
  try {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script, ...args],
      stdin: fd,
      stdout: "pipe",
      stderr: "pipe",
      env: bunEnv,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: JSON.stringify(expected), stderr: "" });
    expect(exitCode).toBe(0);
  } finally {
    closeSync(fd);
  }
});

test.concurrent("stdin with 'readable' event handler should receive data when paused", async () => {
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const chunks = [];
      const handleReadable = () => {
        let chunk;
        while ((chunk = process.stdin.read())) {
          chunks.push(chunk);
        }
      };
      
      process.stdin.on("readable", handleReadable);
      process.stdin.pause();
      
      setTimeout(() => {
        console.log("got", JSON.stringify(Buffer.concat(chunks)));
        process.exit(1);
      }, 1000);
      `,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  proc.stdin.write("abc\n");
  proc.stdin.write("def\n");
  proc.stdin.end();

  await proc.exited;

  expect(await proc.stdout.text()).toMatchInlineSnapshot(`
    "got {"type":"Buffer","data":[97,98,99,10,100,101,102,10]}
    "
  `);
  expect(await proc.stderr.text()).toMatchInlineSnapshot(`""`);
  expect(proc.exitCode).toBe(1);
});

test.concurrent("stdin with 'data' event handler should NOT receive data when paused", async () => {
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const handleData = chunk => {
        console.log("got chunk");
      };
      
      process.stdin.on("data", handleData);
      process.stdin.pause();
      
      setTimeout(() => {
        process.exit(1);
      }, 1000);
      `,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  proc.stdin.write("abc\n");
  proc.stdin.write("def\n");
  proc.stdin.end();

  const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);

  expect(stdout).toMatchInlineSnapshot(`""`);
  expect(await proc.stderr.text()).toMatchInlineSnapshot(`""`);
  // Reusing the already-consumed stdout stream now rejects (the stream is disturbed).
  await expect(proc.stdout.text()).rejects.toThrow("ReadableStream has already been used");
  expect(exitCode).toBe(1);
});

// Drains the child; its stderr joins the comparison only when it failed, so a
// crash shows up in the diff without asserting stderr empty on success (debug
// builds write benign noise there).
type StdioResult = { stdout: string; exitCode: number; stderr?: string };
async function stdioResult(proc: Bun.Subprocess<"pipe", "pipe", "pipe">): Promise<StdioResult> {
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, exitCode, stderr: exitCode === 0 ? undefined : stderr };
}

test.concurrent("paused mode read(n) returns the buffered remainder at EOF", async () => {
  // 8 bytes pulled 3 at a time: the final read(3) must return the 2 byte tail
  // once EOF is reached, and 'end' must mark readableEnded.
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const chunks = [];
      process.stdin.on("readable", () => {
        let chunk;
        while ((chunk = process.stdin.read(3)) !== null) chunks.push(chunk.toString());
      });
      process.stdin.on("end", () => {
        console.log(JSON.stringify({ chunks, readableEnded: process.stdin.readableEnded }));
      });`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("abcdefgh");
  proc.stdin.end();

  expect(await stdioResult(proc)).toEqual({
    stdout: JSON.stringify({ chunks: ["abc", "def", "gh"], readableEnded: true }) + "\n",
    exitCode: 0,
  });
});

test.concurrent("explicit read(n) with no 'readable' listener still pulls from stdin", async () => {
  // read() must start the underlying stdin reader even when no 'readable'
  // listener or resume() ever ran.
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const chunks = [];
      process.stdin.on("end", () => {
        console.log(JSON.stringify({ chunks, readableEnded: process.stdin.readableEnded }));
      });
      const deadline = Date.now() + 4000;
      function poll() {
        let chunk;
        while ((chunk = process.stdin.read(3)) !== null) chunks.push(chunk.toString());
        if (process.stdin.readableEnded) return;
        // Bounded so a regression fails with output instead of spinning forever.
        if (Date.now() > deadline) {
          console.log(JSON.stringify({ chunks, readableEnded: false }));
          process.exit(1);
        }
        setImmediate(poll);
      }
      poll();`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("abcdefgh");
  proc.stdin.end();

  expect(await stdioResult(proc)).toEqual({
    stdout: JSON.stringify({ chunks: ["abc", "def", "gh"], readableEnded: true }) + "\n",
    exitCode: 0,
  });
});

test.concurrent("a read() that throws does not keep the process alive", async () => {
  // stdin stays open for the child's whole lifetime: it only exits if the
  // failed read did not start (and ref) the native stdin reader.
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `let code = "";
      try {
        process.stdin.read(2 ** 31);
      } catch (err) {
        code = err.code;
      }
      process.on("exit", () => console.log(code));`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  const result = await stdioResult(proc);
  proc.stdin.end();
  expect(result).toEqual({ stdout: "ERR_OUT_OF_RANGE\n", exitCode: 0 });
});

test.concurrent("touching stdin again after 'end' does not keep the process alive", async () => {
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.stdin.on("data", () => {});
      process.stdin.on("end", () => {
        console.log("END");
        process.stdin.resume();
        process.stdin.ref();
        process.stdin.on("readable", () => {});
      });
      process.on("exit", () => console.log("EXIT"));`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("abcdefgh");
  proc.stdin.end();

  expect(await stdioResult(proc)).toEqual({ stdout: "END\nEXIT\n", exitCode: 0 });
});

test.concurrent("resume() after 'end' does not reset readableEnded", async () => {
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const stdin = process.stdin;
      let ends = 0;
      stdin.on("data", () => {});
      stdin.on("end", () => {
        ends++;
        stdin.pause();
        stdin.resume();
        // One macrotask later the 'resume' event has run.
        setImmediate(() => {
          console.log(JSON.stringify({ ends, readableEnded: stdin.readableEnded, destroyed: stdin.destroyed }));
        });
      });`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("abcdefgh");
  proc.stdin.end();

  expect(await stdioResult(proc)).toEqual({
    stdout: JSON.stringify({ ends: 1, readableEnded: true, destroyed: true }) + "\n",
    exitCode: 0,
  });
});

test.concurrent("'end' is not emitted when the buffer is never drained, and the process still exits", async () => {
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `process.stdin.on("readable", () => {});
      process.stdin.on("end", () => console.log("END"));
      process.on("exit", () => console.log("EXIT " + process.stdin.readableLength));`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("abcdefgh");
  proc.stdin.end();

  expect(await stdioResult(proc)).toEqual({ stdout: "EXIT 8\n", exitCode: 0 });
});

test.concurrent("resuming after EOF is buffered behind unread data still delivers the data and 'end'", async () => {
  // The child reads nothing until push(null) has run, then switches to flowing mode.
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const stdin = process.stdin;
      const result = { buffered: 0, data: "", end: false };
      stdin.on("readable", function onReadable() {
        // EOF always emits 'readable'.
        if (!stdin._readableState.ended) return;
        result.buffered = stdin.readableLength;
        stdin.removeListener("readable", onReadable);
        stdin.on("data", chunk => (result.data += chunk));
        stdin.on("end", () => (result.end = true));
      });
      process.on("exit", () => console.log(JSON.stringify({ ...result, readableEnded: stdin.readableEnded })));`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("abcdefgh");
  proc.stdin.end();

  expect(await stdioResult(proc)).toEqual({
    stdout: JSON.stringify({ buffered: 8, data: "abcdefgh", end: true, readableEnded: true }) + "\n",
    exitCode: 0,
  });
});

// The same state as a consumer that pauses in 'data' reaches it, in flowing mode only.
// The chunk and EOF arrive together, 'data' pauses with a part of the chunk unread, and
// resume() comes after EOF was pushed (endedAtResume). Bun 1.3.14 emits 'end' here.
describe.skipIf(isWindows)("pause() in 'data', EOF, then resume()", () => {
  test.concurrent.each(["process.nextTick", "setImmediate"])("from %s still emits 'end'", async schedule => {
    using dir = tempDir("stdin-pause-eof", {});
    const gate = join(String(dir), "gate");
    const [childEnd, parentEnd] = createSocketPair();
    // A close() of parentEnd is not EOF while the child of a concurrent test, between fork and
    // exec, holds a copy of the descriptor. shutdown() is. The socket owns parentEnd.
    const writer = await Bun.connect({ fd: parentEnd, socket: { data() {} } } as any);
    let sent = false;
    try {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const fs = require("node:fs");
          const stdin = process.stdin;
          const result = { data: "", endedAtResume: false, end: false };
          let first = true;
          stdin.on("data", chunk => {
            if (!first) return void (result.data += chunk);
            first = false;
            result.data += chunk.subarray(0, 4);
            stdin.pause();
            stdin.unshift(chunk.subarray(4));
            ${schedule}(() => {
              result.endedAtResume = stdin._readableState.ended;
              stdin.resume();
            });
          });
          stdin.on("end", () => (result.end = true));
          setImmediate(() => {
            // A 'resume' event leaves a second read in flight, so the chunk and EOF
            // are pushed back to back.
            stdin.pause();
            stdin.resume();
            setImmediate(() => {
              fs.writeSync(1, "READY\\n");
              // Blocks this thread until the chunk and EOF are both in the socket.
              while (!fs.existsSync(${JSON.stringify(gate)})) {}
            });
          });
          process.on("exit", () => fs.writeSync(1, JSON.stringify(result) + "\\n"));`,
        ],
        stdin: childEnd,
        stdout: "pipe",
        stderr: "pipe",
        env: bunEnv,
      });
      const stderr = proc.stderr.text();
      const decoder = new TextDecoder();
      let stdout = "";
      for await (const chunk of proc.stdout) {
        stdout += decoder.decode(chunk, { stream: true });
        if (!sent && stdout.includes("READY\n")) {
          sent = true;
          expect(writer.write("abcdefgh")).toBe(8);
          writer.shutdown();
          writeFileSync(gate, "");
        }
      }
      const exitCode = await proc.exited;
      const result: StdioResult = { stdout, exitCode, stderr: exitCode === 0 ? undefined : await stderr };
      expect(result).toEqual({
        stdout: "READY\n" + JSON.stringify({ data: "abcdefgh", endedAtResume: true, end: true }) + "\n",
        exitCode: 0,
      });
    } finally {
      closeSync(childEnd);
      writer.end();
    }
  });
});

// `bun filter.js < file | reader`: stdin is a file and the reader of stdout is slow. The
// reader here takes nothing until the child reports a write that met backpressure, then
// exactly what was written, so each large chunk pauses stdin. On Linux the last pause
// falls between the final chunk and EOF, and EOF is pushed behind a byte that is still
// buffered.
describe.skipIf(isWindows)("a file on stdin piped to a stdout under backpressure", () => {
  test.concurrent("pipeline() to process.stdout still emits 'end' and calls back", async () => {
    const size = 1024 * 1024 + 1;
    using dir = tempDir("stdin-file-backpressure", { "in.bin": Buffer.alloc(size, "x") });
    const [childEnd, parentEnd] = createSocketPair();
    let childEndOpen = true;
    try {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const fs = require("node:fs");
          const { pipeline } = require("node:stream");
          const result = { callback: null, end: false };
          let written = 0;
          const write = process.stdout.write;
          process.stdout.write = function (chunk, ...rest) {
            written += chunk.length;
            const ok = write.call(this, chunk, ...rest);
            if (!ok) fs.writeSync(2, "full " + written + "\\n");
            return ok;
          };
          process.stdin.on("end", () => (result.end = true));
          pipeline(process.stdin, process.stdout, err => (result.callback = err ? err.code : "ok"));
          process.on("exit", () => fs.writeSync(2, "result " + JSON.stringify(result) + "\\n"));`,
        ],
        stdin: Bun.file(join(String(dir), "in.bin")),
        stdout: childEnd,
        stderr: "pipe",
        env: bunEnv,
      });
      closeSync(childEnd);
      childEndOpen = false;

      const buffer = Buffer.alloc(64 * 1024);
      let bytes = 0;
      // Reads the child's stdout up to `target` bytes in total, or to its end.
      async function take(target: number) {
        while (bytes < target) {
          let n: number;
          try {
            n = readSync(parentEnd, buffer, 0, Math.min(buffer.length, target - bytes), null);
          } catch (err) {
            // The socket is non-blocking: the child has not written the rest yet.
            if ((err as NodeJS.ErrnoException).code !== "EAGAIN") throw err;
            await new Promise<void>(resolve => setImmediate(resolve));
            continue;
          }
          if (n === 0) return;
          bytes += n;
        }
      }

      const decoder = new TextDecoder();
      let pending = "";
      let result: unknown;
      for await (const chunk of proc.stderr) {
        pending += decoder.decode(chunk, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          if (line.startsWith("full ")) await take(Number(line.slice(5)));
          else if (line.startsWith("result ")) result = JSON.parse(line.slice(7));
        }
      }
      await take(Infinity);

      expect({ bytes, result, exitCode: await proc.exited }).toEqual({
        bytes: size,
        result: { callback: "ok", end: true },
        exitCode: 0,
      });
    } finally {
      if (childEndOpen) closeSync(childEnd);
      closeSync(parentEnd);
    }
  });
});

// As node, destroy() of a pipe, socket or TTY stdin releases the native reader whatever listeners
// exist, and nothing takes the reader back. Unless a case sends EOF, the parent holds the
// writer of fd 0 open until the child is gone, so a child that exits did so because stdin
// let go of the event loop and not because of EOF.
describe("destroy()", () => {
  // "pipe" is what Bun.spawn gives: a socket pair on POSIX. "shell pipe" is an anonymous
  // pipe, as in `cmd | bun`.
  type Kind = "pipe" | "shell pipe" | "tty" | "file";
  const kinds: Kind[] = ["pipe", "file", "tty", ...(isPosix ? ["shell pipe" as const] : [])];
  // gate() tells the child that what was fed before it is written.
  type Io = { feed: (data: string) => void; end: () => void; gate: () => void; proc: Bun.Subprocess };
  // When the child prints the marker, the parent runs the action. The steps run in order.
  type Step = [marker: string, action: (io: Io) => void];
  type Report = { events: string[]; destroyed: boolean; fd0: boolean; exitCode: number | null; signalCode: unknown };

  // The child reports once, when it exits. It calls done() after the last step of its case.
  function child(body: string) {
    return `
      const stdin = process.stdin;
      const events = [];
      const onData = () => events.push("data");
      const onReadable = () => events.push("readable");
      // A net.Socket passes hadError to 'close'. A file stream passes nothing.
      const onClose = hadError => events.push(hadError === undefined ? "close" : "close " + hadError);
      process.on("uncaughtException", err => events.push("uncaught " + err.message));
      process.on("exit", () => {
        let fd0 = true;
        try {
          require("node:fs").fstatSync(0);
        } catch {
          fd0 = false;
        }
        console.log("RESULT " + JSON.stringify({ events, destroyed: stdin.destroyed, fd0 }));
      });
      // From here the child must exit by itself. A timer that is due runs even when it is
      // unref'd, so only a loop that something still holds counts as alive.
      function done() {
        setTimeout(() => {
          if (typeof Bun === "object" && !require("bun:internal-for-testing").getEventLoopStats().loopActive) return;
          events.push("STILL_ALIVE");
          process.exit(1);
        }, 1500).unref();
      }
      // Calls back when the parent has written its input: a child that is gone before that proves nothing about the input.
      function fed(callback) {
        if (require("node:fs").existsSync(process.env.STDIN_GATE)) callback();
        else setImmediate(fed, callback);
      }
      ${body}
    `;
  }

  function report(output: string, stderr: string, exitCode: number | null, signalCode: unknown): Report {
    const result = output.match(/RESULT (\{[^}]*\})/);
    // A child that did not report shows its raw output in the diff.
    return { ...(result ? JSON.parse(result[1]) : { output, stderr }), exitCode, signalCode };
  }

  function ignoreEpipe(err: any) {
    if (err?.code !== "EPIPE") throw err;
  }

  async function run(kind: Kind, body: string, steps: Step[] = [], exe = bunExe(), argv0 = "node"): Promise<Report> {
    const script = child(body);
    let next = 0;
    const advance = (output: string, io: Io) => {
      while (next < steps.length && output.includes(steps[next][0])) steps[next++][1](io);
    };
    const decoder = new TextDecoder();
    let output = "";
    using dir = tempDir("stdin-destroy", { "input.txt": "hello\n" });
    const gate = join(String(dir), "gate");
    const env = { ...bunEnv, STDIN_GATE: gate };
    const openGate = () => {
      try {
        writeFileSync(gate, "");
      } catch (err) {
        // The directory is gone when the child ended before the step.
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
    };

    if (kind === "tty") {
      const reported = Promise.withResolvers<void>();
      await using proc = Bun.spawn({
        cmd: [exe, "-e", script],
        argv0,
        env,
        terminal: {
          // Wide enough that ConPTY does not wrap the RESULT line.
          cols: 200,
          rows: 24,
          data(terminal, chunk) {
            output += decoder.decode(chunk, { stream: true });
            const write = (data: string) => {
              try {
                terminal.write(data);
              } catch (err) {
                ignoreEpipe(err);
              }
            };
            // Ctrl-D at the start of a line is EOF on a POSIX terminal.
            advance(output, { feed: write, end: () => write("\x04"), gate: openGate, proc });
            if (/RESULT \{[^}]*\}/.test(Bun.stripANSI(output))) reported.resolve();
          },
          exit() {
            reported.resolve();
          },
        },
      });
      await Promise.all([reported.promise, proc.exited]);
      proc.terminal?.close();
      // The terminal puts CR LF, and on Windows VT sequences, around the line.
      return report(Bun.stripANSI(output).replace(/[\r\n]/g, ""), "", proc.exitCode, proc.signalCode);
    }

    const link = join(String(dir), argv0);
    if (kind === "shell pipe") symlinkSync(exe, link);
    // The shell waits for dd, and dd waits for the parent to close its end. BusyBox's cat blocks the reader of the pipe while it waits.
    const cmd =
      kind === "shell pipe"
        ? ["sh", "-c", `dd bs=4096 2>/dev/null | { "$0" -e "$1"; echo "EXIT $?"; }`, link, script]
        : [exe, "-e", script];
    await using proc = Bun.spawn({
      cmd,
      argv0: kind === "shell pipe" ? undefined : argv0,
      stdin: kind === "file" ? Bun.file(join(String(dir), "input.txt")) : "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    const sink = kind === "file" ? undefined : (proc.stdin as Bun.FileSink);
    let ended = false;
    const io: Io = {
      feed(data) {
        try {
          Promise.resolve(sink?.write(data)).catch(ignoreEpipe);
          Promise.resolve(sink?.flush()).catch(ignoreEpipe);
        } catch (err) {
          ignoreEpipe(err);
        }
      },
      end() {
        if (ended) return;
        ended = true;
        try {
          Promise.resolve(sink?.end()).catch(ignoreEpipe);
        } catch (err) {
          ignoreEpipe(err);
        }
      },
      gate() {
        // Behind the flush of what feed() wrote.
        Promise.resolve(sink?.flush()).catch(ignoreEpipe).finally(openGate);
      },
      proc,
    };
    const drain = async () => {
      for await (const chunk of proc.stdout) {
        output += decoder.decode(chunk, { stream: true });
        advance(output, io);
        if (kind === "shell pipe" && /EXIT \d+/.test(output)) io.end();
      }
    };
    const [stderr] = await Promise.all([proc.stderr.text(), drain(), proc.exited]);
    const shellExit = output.match(/EXIT (\d+)/);
    return report(output, stderr, shellExit ? Number(shellExit[1]) : proc.exitCode, proc.signalCode);
  }

  const arming = {
    "on('data')": `stdin.on("data", onData);`,
    "on('readable')": `stdin.on("readable", onReadable);`,
    "resume()": `stdin.resume();`,
    "ref()": `stdin.ref();`,
    "read(n)": `stdin.read(1);`,
  };
  const held = kinds.filter(kind => kind !== "file");
  // [title, stdin kinds, code, events, the events on Node where they differ]
  const releases: [string, readonly Kind[], string, string[], string[]?][] = [
    [
      "on('data') then destroy()",
      held,
      `stdin.on("close", onClose); stdin.on("data", onData); stdin.destroy(); done();`,
      ["close false"],
    ],
    [
      "on('data') then destroy()",
      ["file"],
      `stdin.on("close", onClose); stdin.on("data", onData); stdin.destroy(); done();`,
      ["close"],
    ],
  ];
  for (const [name, arm] of Object.entries(arming)) {
    // Each way to take the reader runs on a pipe. The other kinds share that JavaScript.
    const armKinds = name === "on('data')" ? kinds : (["pipe"] as const);
    releases.push([
      `${name} then destroy(err)`,
      armKinds,
      `${arm} stdin.destroy(new Error("mine")); done();`,
      ["uncaught mine"],
    ]);
  }
  releases.push(
    [
      "on('data'), then removeAllListeners() and destroy() in a later turn",
      held,
      `stdin.on("data", onData); setImmediate(() => { stdin.removeAllListeners(); stdin.destroy(); done(); });`,
      [],
    ],
    [
      "on('data'), destroy() then removeAllListeners()",
      held,
      `stdin.on("data", onData); stdin.destroy(); stdin.removeAllListeners(); done();`,
      [],
    ],
    [
      "destroy(err) with an 'error' listener and a 'close' listener",
      held,
      `stdin.on("error", err => events.push("error " + err.message));
       stdin.on("close", onClose);
       stdin.on("data", onData);
       stdin.destroy(new Error("mine"));
       done();`,
      ["error mine", "close true"],
    ],
    // A net.Socket emits 'close' from its handle, also after an 'error' that only an uncaughtException
    // listener took. Bun emits the two in one tick, so no 'close' listener runs after a fatal error.
    [
      "destroy(err) that nothing handles, with a 'close' listener",
      held,
      `stdin.on("close", onClose); stdin.on("data", onData); stdin.destroy(new Error("mine")); done();`,
      ["uncaught mine"],
      ["uncaught mine", "close true"],
    ],
    [
      "destroy(err) with an 'error' listener that throws",
      ["pipe"],
      `stdin.on("error", () => { throw new Error("from error listener"); });
       stdin.on("data", onData);
       stdin.destroy(new Error("mine"));
       done();`,
      ["uncaught from error listener"],
    ],
    [
      "destroy() with a 'close' listener that throws",
      ["pipe"],
      `stdin.prependListener("close", () => { throw new Error("from close listener"); });
       stdin.on("data", onData);
       stdin.destroy();
       done();`,
      ["uncaught from close listener"],
    ],
    [
      "destroy(err) in a later turn",
      ["pipe"],
      `stdin.on("data", onData); setImmediate(() => { stdin.destroy(new Error("mine")); done(); });`,
      ["uncaught mine"],
    ],
    // The stream layer keeps the process.nextTick that it read when it loaded, so its tick runs ahead of the tick of _destroy.
    [
      "destroy(err) while process.nextTick is replaced",
      ["pipe"],
      `stdin.on("error", err => events.push("error " + err.message));
       stdin.on("close", onClose);
       stdin.on("data", onData);
       const { nextTick } = process;
       const late = [];
       process.nextTick = (callback, ...args) => void late.push(() => callback(...args));
       stdin.destroy(new Error("mine"));
       process.nextTick = nextTick;
       setImmediate(() => { for (const tick of late) tick(); done(); });`,
      ["error mine", "close true"],
    ],
    [
      "on('data'), removeAllListeners('end') then push(null)",
      ["pipe"],
      `stdin.on("data", onData); stdin.removeAllListeners("end"); stdin.push(null); done();`,
      [],
    ],
    [
      "push(null) then push(chunk)",
      ["pipe"],
      `stdin.on("data", onData); stdin.push(null); stdin.push("x"); done();`,
      ["uncaught stream.push() after EOF"],
    ],
    // The listener that starts the flow, and the four ways to take the native reader.
    [
      "destroy(), then on('data'), resume(), ref(), read(n) and on('readable')",
      ["pipe"],
      `stdin.on("resume", () => events.push("resume"));
       stdin.destroy();
       stdin.on("data", onData);
       events.push("flowing=" + stdin.readableFlowing);
       setImmediate(() => { stdin.resume(); stdin.ref(); stdin.read(5); stdin.on("readable", onReadable); done(); });`,
      ["flowing=null"],
    ],
  );
  const rows = releases.flatMap(([title, rowKinds, body, events, nodeEvents = events]) =>
    rowKinds.map(kind => [kind, title, body, events, nodeEvents] as const),
  );
  const released = (events: readonly string[]): Report => ({
    events: [...events],
    destroyed: true,
    fd0: true,
    exitCode: 0,
    signalCode: null,
  });

  test.concurrent.each(rows)("%s stdin: %s lets the process exit", async (kind, _title, body, events) => {
    expect(await run(kind, body)).toEqual(released(events));
  });

  // destroy() is final, in the turn that first touches stdin and in every later one: nothing takes the reader back.
  // [title, stdin kinds, code, steps, events]
  const destroyCases: [string, readonly Kind[], string, Step[], string[]][] = [
    [
      "a prompt that destroys stdin after its answer, then a second prompt in a later turn",
      ["pipe"],
      `const readline = require("node:readline");
       async function ask(tag) {
         const rl = readline.createInterface({ input: stdin });
         console.log("READY" + tag);
         const [line] = await require("node:events").once(rl, "line");
         rl.close();
         stdin.destroy();
         return line;
       }
       (async () => {
         events.push("first " + (await ask(1)));
         await new Promise(resolve => setImmediate(resolve));
         ask(2).then(line => events.push("second " + line));
         fed(done);
       })();`,
      [
        ["READY1", io => io.feed("one\n")],
        ["READY2", io => (io.feed("two\n"), io.gate())],
      ],
      ["first one"],
    ],
    [
      "pause(), removeAllListeners() and destroy(), then resume(), on('data'), pipe() and readline a tick later",
      held,
      `stdin.on("data", onData);
       stdin.pause();
       stdin.removeAllListeners();
       stdin.destroy();
       process.nextTick(() => {
         const { Writable } = require("node:stream");
         stdin.resume();
         stdin.on("data", onData);
         stdin.pipe(new Writable({ write(chunk, encoding, callback) { events.push("piped"); callback(); } }));
         require("node:readline").createInterface({ input: stdin }).on("line", () => events.push("line"));
         console.log("READY");
         fed(done);
       });`,
      [["READY", io => (io.feed("hello\n"), io.gate())]],
      [],
    ],
    [
      "pause(), destroy() in a later turn, then on('data') and resume()",
      ["pipe"],
      `stdin.pause();
       setImmediate(() => {
         stdin.destroy();
         setImmediate(() => { stdin.on("data", onData); stdin.resume(); console.log("READY"); fed(done); });
       });`,
      [["READY", io => (io.feed("hello"), io.gate())]],
      [],
    ],
    [
      "destroy() of a stdin that never read, in a later turn, then on('data') and resume()",
      ["pipe"],
      `setImmediate(() => {
         stdin.destroy();
         setImmediate(() => { stdin.on("data", onData); stdin.resume(); console.log("READY"); fed(done); });
       });`,
      [["READY", io => (io.feed("hello"), io.gate())]],
      [],
    ],
  ];
  const destroyRows = destroyCases.flatMap(([title, rowKinds, body, steps, events]) =>
    rowKinds.map(kind => [kind, title, body, steps, events] as const),
  );

  test.concurrent.each(destroyRows)("%s stdin: %s reads nothing more", async (kind, _title, body, steps, events) => {
    expect(await run(kind, body, steps)).toEqual(released(events));
  });

  const typedInputKinds = isPosix ? held : (["pipe"] as const);
  test.concurrent.each(typedInputKinds)(
    "%s stdin: as bun, two prompts that each destroy it get both answers",
    async kind => {
      const body = `
      (async () => {
        for (const tag of [1, 2]) {
          const rl = require("node:readline").createInterface({ input: stdin });
          console.log("READY" + tag);
          events.push(...(await require("node:events").once(rl, "line")));
          rl.close();
          stdin.destroy();
          await new Promise(resolve => setImmediate(resolve));
        }
        done();
      })();
    `;
      const steps: Step[] = [
        ["READY1", io => io.feed("one\n")],
        ["READY2", io => io.feed("two\n")],
      ];
      expect(await run(kind, body, steps, bunExe(), "bun")).toEqual(released(["one", "two"]));
    },
  );

  test.concurrent.each([
    [
      "readline after push(null)",
      `stdin.push("a\\n");
       stdin.push(null);
       const rl = require("node:readline").createInterface({ input: stdin });
       rl.on("line", line => events.push(line)).on("close", () => events.push("close"));
       done();`,
      ["a", "close"],
    ],
    [
      "resume() after _handle.close()",
      `stdin.once("error", err => events.push(err.code));
       setImmediate(() => { stdin._handle.close(); stdin.resume(); done(); });`,
      ["EINVAL"],
    ],
    [
      "_handle.ref() after destroy()",
      `stdin.on("data", onData);
       setImmediate(() => { stdin.destroy(); setImmediate(() => { stdin._handle.ref(); done(); }); });`,
      [],
    ],
  ])("pipe stdin: as bun, %s lets the process exit", async (_title, body, events) => {
    expect(await run("pipe", body, [], bunExe(), "bun")).toEqual(released(events));
  });

  // Node's resume() returns for a destroyed stream since v26.1.
  const node = nodeExeAtLeast("26.1.0");
  test.skipIf(!node)("node gives the same reports", async () => {
    // Newer versions of Node close fd 0 when a file stream is destroyed.
    const cases = [
      ...rows.map(([kind, , body, , events]) => [kind, body, [], events] as const),
      ...destroyRows.map(([kind, , body, steps, events]) => [kind, body, steps, events] as const),
    ];
    const reports = await Promise.all(cases.map(([kind, body, steps]) => run(kind, body, steps, node!)));
    expect(reports.map(({ fd0: _fd0, ...rest }) => rest)).toEqual(
      cases.map(([, , , events]) => {
        const { fd0: _fd0, ...rest } = released(events);
        return rest;
      }),
    );
  });

  // Node exits at a fatal error. A 'close' listener that ran after it could turn exit code 1 into 0.
  test.concurrent.each([
    ["in the first turn", `process.stdin.destroy(new Error("mine"));`],
    ["in a later turn", `setImmediate(() => process.stdin.destroy(new Error("mine")));`],
  ])("destroy(err) %s with no 'error' listener and no uncaughtException handler is fatal", async (_turn, destroy) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.stdin.on("data", () => {});
        process.stdin.on("close", () => { console.log("close"); process.exit(0); });
        ${destroy}
        process.on("exit", code => console.log("exit " + code));`,
      ],
      argv0: "node",
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: bunEnv,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("exit 1\n");
    expect(stderr).toContain("Error: mine");
    expect(exitCode).toBe(1);
    expect(proc.signalCode).toBeNull();
  });

  test.concurrent("emit('close') by the user does not destroy stdin", async () => {
    const body = `
      stdin.on("data", chunk => {
        events.push("data " + chunk + " destroyed=" + stdin.destroyed);
        stdin.destroy();
        done();
      });
      stdin.emit("close");
      console.log("READY");
    `;
    expect(await run("pipe", body, [["READY", io => io.feed("hello")]])).toEqual(
      released(["data hello destroyed=false"]),
    );
  });

  // A prompt that ends on Ctrl-D emits 'end' by hand, and the next prompt reads again.
  test.concurrent.skipIf(!isPosix)("emit('end') by the user does not destroy stdin", async () => {
    const body = `
      function prompt(tag) {
        return new Promise(resolve => {
          stdin.setRawMode(true);
          stdin.resume();
          let line = "";
          const onData = chunk => {
            const end = chunk.indexOf(4);
            line += chunk.subarray(0, end === -1 ? chunk.length : end);
            if (end !== -1) stdin.emit("end");
          };
          stdin.on("data", onData);
          stdin.once("end", () => {
            stdin.removeListener("data", onData);
            stdin.setRawMode(false);
            stdin.pause();
            resolve(line);
          });
          console.log("READY" + tag);
        });
      }
      (async () => {
        events.push("first " + (await prompt(1)));
        await new Promise(resolve => setImmediate(resolve));
        events.push("second " + (await prompt(2)));
        done();
      })();
    `;
    const steps: Step[] = [
      ["READY1", io => io.feed("abc\x04")],
      ["READY2", io => io.feed("def\x04")],
    ];
    expect(await run("tty", body, steps)).toEqual({ ...released(["first abc", "second def"]), destroyed: false });
  });

  // Bun destroys a file stdin after 'end', but only after an 'end' that the stream itself emitted.
  test.concurrent("emit('end') by the user does not destroy a file stdin", async () => {
    const body = `
      stdin.on("close", onClose);
      stdin.emit("end");
      setImmediate(() => {
        events.push("destroyed=" + stdin.destroyed);
        stdin.on("data", chunk => events.push("data " + String(chunk).trim()));
        stdin.on("end", () => events.push("end"));
      });
    `;
    expect(await run("file", body)).toEqual(released(["destroyed=false", "data hello", "end", "close"]));
  });

  // With a construct step, the first read waits on a listener that removeAllListeners() drops.
  test.concurrent.each([
    ["pipe", "on('data')", `stdin.on("data", chunk => events.push("data " + chunk));`],
    [
      "pipe",
      "on('readable')",
      `stdin.on("readable", () => { const chunk = stdin.read(); if (chunk) events.push("data " + chunk); });`,
    ],
    ...(isPosix ? ([["tty", "on('data')", `stdin.on("data", chunk => events.push("data " + chunk));`]] as const) : []),
  ] as const)("%s stdin: removeAllListeners() in the first turn, then %s, still reads", async (kind, _arm, arm) => {
    const body = `
      stdin.removeAllListeners();
      ${arm}
      stdin.on("end", () => events.push("end"));
      console.log("READY");
    `;
    // A terminal in cooked mode gives the line with its newline, and echoes it.
    const line = kind === "tty" ? "hello\n" : "hello";
    const steps: Step[] = [
      ["READY", io => io.feed(line)],
      // The echo of the line shows that the terminal has taken it.
      [kind === "tty" ? "hello\r\n" : "READY", io => io.end()],
    ];
    expect(await run(kind, body, steps)).toEqual(released(["data " + line, "end"]));
  });

  // finished() and pipeline() settle on 'end', before stdin is destroyed, and do not depend on 'close'.
  test.concurrent.each(["pipe", "file"] as const)(
    "%s stdin: finished() and pipeline() settle at EOF when a later 'end' listener throws",
    async kind => {
      const body = `
        const { finished, pipeline, Writable } = require("node:stream");
        const sink = new Writable({ write(chunk, encoding, callback) { callback(); } });
        finished(stdin, err => events.push("finished destroyed=" + stdin.destroyed + " error=" + (err?.code ?? null)));
        pipeline(stdin, sink, err => events.push("pipeline error=" + (err?.code ?? null)));
        let closed = false;
        stdin.on("close", () => { closed = true; });
        stdin.on("end", () => { throw new Error("from end listener"); });
        events.push("autoClose=" + stdin.autoClose);
        process.prependListener("exit", () => events.push("close=" + closed));
        console.log("READY");
      `;
      const steps: Step[] = [["READY", io => (io.feed("hello"), io.end())]];
      // The throw keeps autoDestroy from running on a pipe. Bun destroys file stdin from a
      // listener of its own, which Node does not have, and 'close' follows.
      const file = kind === "file";
      expect(await run(kind, body, steps)).toEqual({
        ...released([
          "autoClose=" + !file,
          "finished destroyed=false error=null",
          "uncaught from end listener",
          "pipeline error=null",
          "close=" + file,
        ]),
        destroyed: file,
      });
    },
  );

  test.concurrent("EOF destroys stdin after removeAllListeners('end')", async () => {
    const body = `
      stdin.on("close", onClose);
      stdin.on("data", onData);
      stdin.removeAllListeners("end");
      console.log("READY");
    `;
    expect(await run("pipe", body, [["READY", io => (io.feed("hello"), io.end())]])).toEqual(
      released(["data", "close false"]),
    );
  });

  test.concurrent("destroy() after a read leaves Bun.stdin.stream() unlocked", async () => {
    const body = `
      stdin.on("data", () => {
        stdin.destroy();
        events.push("locked=" + Bun.stdin.stream().locked);
        done();
      });
      console.log("READY");
    `;
    expect(await run("pipe", body, [["READY", io => io.feed("hello")]])).toEqual(released(["locked=false"]));
  });

  // process.stdin and Bun.stdin.stream() read through one native source. A stdin that never
  // read holds nothing of it, so the next reader gets all of stdin and holds the event loop
  // for it. pause() and destroy() once stopped a source that had not started, and a Readable
  // over it then read before the source had its descriptor. pause() lets go a tick later: a
  // reader taken in the turn of pause() was taken for one that held the source before.
  const doors = {
    "pause()": [`stdin.pause();`, false, []],
    "destroy()": [`stdin.destroy();`, true, []],
    "removeAllListeners() and destroy()": [`stdin.removeAllListeners(); stdin.destroy();`, true, []],
    "destroy(err)": [`stdin.destroy(new Error("mine"));`, true, ["uncaught mine"]],
  } as const;
  const nextReaders = {
    "a reader of Bun.stdin.stream()": `
      const reader = Bun.stdin.stream().getReader();
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += Buffer.from(chunk.value);`,
    "Readable.fromWeb(Bun.stdin.stream())": `
      for await (const chunk of require("node:stream").Readable.fromWeb(Bun.stdin.stream())) text += chunk;`,
    "the console iterator": `
      for await (const line of console) text += line;`,
  };
  const turns = {
    "in the same turn": (code: string) => code,
    // process.stdin has let go of all that it lets go of.
    "two turns later": (code: string) => `setImmediate(() => setImmediate(() => { ${code} }));`,
  };
  test.concurrent.each(
    Object.entries(doors).flatMap(([door, [code, destroyed, events]]) =>
      Object.entries(nextReaders).flatMap(([reader, read]) =>
        Object.entries(turns).map(([turn, wrap]) => [reader, turn, door, code, wrap, read, destroyed, events] as const),
      ),
    ),
  )(
    "%s taken %s after %s reads stdin to its end",
    async (_reader, _turn, _door, code, wrap, read, destroyed, events) => {
      const body = `
        ${code}
        ${wrap(`
          (async () => {
            let text = "";
            ${read}
            events.push("read " + text);
          })();
          // Nothing is written yet. Only the pending read holds the event loop.
          setImmediate(() => {
            events.push("held=" + require("bun:internal-for-testing").getEventLoopStats().loopActive);
            console.log("READY");
          });
        `)}
      `;
      expect(await run("pipe", body, [["READY", io => (io.feed("one"), io.end())]])).toEqual({
        ...released([...events, "held=true", "read one"]),
        destroyed,
      });
    },
  );

  // destroy() is final for process.stdin. A program that reads fd 0 after it takes a reader of its own.
  test.concurrent.each([
    [
      "pipe",
      "Bun.file(0).stream()",
      `const reader = Bun.file(0).stream().getReader();
       reader.read().then(({ value }) => { events.push("fresh " + Buffer.from(value).toString().trim()); reader.cancel(); done(); });`,
    ],
    ...(isPosix
      ? ([
          [
            "tty",
            "new tty.ReadStream(0)",
            `const fresh = new (require("node:tty").ReadStream)(0);
             fresh.once("data", chunk => { events.push("fresh " + String(chunk).trim()); fresh.destroy(); done(); });`,
          ],
        ] as const)
      : []),
  ] as const)("%s stdin: %s reads fd 0 after removeAllListeners() and destroy()", async (kind, _name, fresh) => {
    const body = `
      stdin.once("data", chunk => {
        events.push("data " + String(chunk).trim());
        stdin.removeAllListeners();
        stdin.destroy();
        setImmediate(() => {
          ${fresh}
          console.log("READY2");
        });
      });
      console.log("READY1");
    `;
    const steps: Step[] = [
      ["READY1", io => io.feed("one\n")],
      ["READY2", io => io.feed("two\n")],
    ];
    expect(await run(kind, body, steps)).toEqual(released(["data one", "fresh two"]));
  });

  // A reader of Bun.stdin.stream() holds the source when process.stdin, which never read, is
  // destroyed. destroy() stops the source, as pause() does: the read does not settle, and the
  // program can exit while the writer is open.
  const forms = {
    "removeAllListeners() and destroy()": [`stdin.removeAllListeners(); stdin.destroy();`, []],
    "destroy(err)": [`stdin.destroy(new Error("mine"));`, ["uncaught mine"]],
  } as const;
  const holders: Record<string, [body: string, events: string[], steps: Step[]]> = {
    "a reader that never read": [`globalThis.reader = Bun.stdin.stream().getReader(); FORM done();`, [], []],
    "a reader with a read pending": [
      `const reader = (globalThis.reader = Bun.stdin.stream().getReader());
       reader.read().then(({ value }) => {
         events.push("read " + Buffer.from(value));
         reader.read().then(() => events.push("second read"));
         FORM
         done();
       });
       console.log("READY");`,
      ["read hello"],
      [["READY", io => io.feed("hello")]],
    ],
    "the console iterator": [
      `(async () => {
         for await (const line of console) { events.push("line " + line); FORM done(); }
         events.push("loop done");
       })();
       console.log("READY");`,
      ["line hello"],
      [["READY", io => io.feed("hello\n")]],
    ],
  };
  test.concurrent.each(
    Object.entries(holders).flatMap(([holder, [body, before, steps]]) =>
      Object.entries(forms).map(
        ([form, [code, after]]) => [form, holder, body.replace("FORM", code), [...before, ...after], steps] as const,
      ),
    ),
  )("%s lets a program exit that holds %s", async (_form, _holder, body, events, steps) => {
    expect(await run("pipe", body, steps)).toEqual(released(events));
  });

  // The stream layer destroys stdin when a for await loop is left. A second loop cannot take the reader back.
  test.concurrent("for await with a break, then a second loop, lets the process exit", async () => {
    const body = `
      (async () => {
        console.log("READY");
        for await (const chunk of stdin) break;
        await new Promise(resolve => setImmediate(resolve));
        try {
          for await (const chunk of stdin) events.push("second " + chunk);
        } catch (err) {
          events.push("second " + err.code);
        }
        done();
      })();
    `;
    expect(await run("pipe", body, [["READY", io => io.feed("hello\n")]])).toEqual(released(["second ABORT_ERR"]));
  });

  // Node's test/pseudo-tty/test-readable-tty-keepalive.js: it ends stdin with push(null) and must then exit.
  test.concurrent("test-readable-tty-keepalive.js exits", async () => {
    const exited = Promise.withResolvers<void>();
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "..", "test", "pseudo-tty", "test-readable-tty-keepalive.js")],
      argv0: "node",
      env: bunEnv,
      terminal: {
        data() {},
        exit() {
          exited.resolve();
        },
      },
    });
    await Promise.all([exited.promise, proc.exited]);
    proc.terminal?.close();
    expect({ exitCode: proc.exitCode, signalCode: proc.signalCode }).toEqual({ exitCode: 0, signalCode: null });
  });

  describe.skipIf(!isPosix)("bytes written after destroy() stay in the socket", () => {
    // The child stays for two turns of the loop after the bytes were written: a reader that
    // still watched fd 0 has taken them by then. The parent holds a copy of the child's end,
    // and reads what is left when the child is gone.
    const wait = `
      // The process outlives its stdin, as a server does. It gives up if the signal never comes.
      const alive = setTimeout(() => process.exit(2), 20_000);
      process.on("SIGUSR2", () => {
        setImmediate(() => setImmediate(() => {
          clearTimeout(alive);
          done();
        }));
      });
    `;
    test.concurrent.each([
      [
        "destroy(err) of a stdin that read",
        `stdin.on("data", chunk => {
          events.push("data " + chunk);
          stdin.destroy(new Error("mine"));
          console.log("READY2");
        });`,
        ["data first", "uncaught mine"],
      ],
      [
        "removeAllListeners() and destroy() of a stdin that read",
        `stdin.on("data", chunk => {
          events.push("data " + chunk);
          stdin.removeAllListeners();
          stdin.destroy();
          console.log("READY2");
        });`,
        ["data first"],
      ],
      // The reader is released, and its source reads on until process.stdin stops it.
      [
        "destroy() of a stdin that never read, after a read through Bun.stdin.stream()",
        `const reader = Bun.stdin.stream().getReader();
        reader.read().then(({ value }) => {
          events.push("read " + Buffer.from(value));
          reader.releaseLock();
          stdin.destroy();
          console.log("READY2");
        });`,
        ["read first"],
      ],
    ] as const)("%s", async (_title, body, events) => {
      const [childEnd, parentEnd] = createSocketPair();
      let writerOpen = true;
      try {
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", child(`${wait} ${body} console.log("READY1");`)],
          argv0: "node",
          stdin: childEnd,
          stdout: "pipe",
          stderr: "pipe",
          env: bunEnv,
        });
        const stderr = proc.stderr.text();
        const decoder = new TextDecoder();
        let output = "";
        let step = 0;
        for await (const chunk of proc.stdout) {
          output += decoder.decode(chunk, { stream: true });
          if (step === 0 && output.includes("READY1")) {
            step = 1;
            writeSync(parentEnd, "first");
          }
          if (step === 1 && output.includes("READY2")) {
            step = 2;
            writeSync(parentEnd, "later");
            proc.kill("SIGUSR2");
          }
        }
        await proc.exited;
        // The child is gone and the writer is closed: the read gives what is left, and then 0.
        closeSync(parentEnd);
        writerOpen = false;
        const buffer = Buffer.alloc(16);
        const left = buffer.toString("utf8", 0, readSync(childEnd, buffer, 0, buffer.length, null));
        expect({ ...report(output, await stderr, proc.exitCode, proc.signalCode), left }).toEqual({
          ...released(events),
          left: "later",
        });
      } finally {
        closeSync(childEnd);
        if (writerOpen) closeSync(parentEnd);
      }
    });
  });

  // The terminal stays in cooked mode: a line is readable when its newline is typed, and its
  // echo shows that the terminal has taken it. Two turns later the program starts a child that
  // reads one line from the terminal that it inherits. A reader that still watched fd 0 has
  // taken the line by then.
  test.concurrent.skipIf(!isPosix).each([
    ["removeAllListeners() and destroy()", `stdin.removeAllListeners(); stdin.destroy();`, []],
    ["destroy(err)", `stdin.destroy(new Error("mine"));`, ["uncaught mine"]],
  ] as const)(
    "tty stdin: a line typed after %s goes to a child that inherits stdin",
    async (_title, release, extra) => {
      const body = `
      const { execFileSync } = require("node:child_process");
      // It gives up if the signal never comes.
      const alive = setTimeout(() => process.exit(2), 20_000);
      process.on("SIGUSR2", () => {
        setImmediate(() => setImmediate(() => {
          try {
            const read = 'IFS= read -r line; printf %s "$line"';
            events.push("child " + execFileSync("sh", ["-c", read], { stdio: ["inherit", "pipe", "inherit"], timeout: 3000 }));
          } catch (err) {
            events.push("child " + err.code);
          }
          clearTimeout(alive);
          done();
        }));
      });
      stdin.on("data", chunk => {
        events.push("parent " + String(chunk).trim());
        ${release}
        console.log("READY2");
      });
      console.log("READY1");
    `;
      const steps: Step[] = [
        ["READY1", io => io.feed("first\n")],
        ["READY2", io => io.feed("later\n")],
        ["later\r\n", io => io.proc.kill("SIGUSR2")],
      ];
      expect(await run("tty", body, steps)).toEqual(released(["parent first", ...extra, "child later"]));
    },
  );
});

test.concurrent("stdin should allow process to exit when paused", async () => {
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        process.stdin.on("data", () => {});
        process.stdin.pause();
      `,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  await proc.exited;
  expect(await proc.stdout.text()).toMatchInlineSnapshot(`""`);
  expect(await proc.stderr.text()).toMatchInlineSnapshot(`""`);
  expect(proc.exitCode).toBe(0);
});

test.concurrent("stdin should not allow process to exit when not paused", async () => {
  const proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      process.stdin.on("data", () => {});
      `,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  await Bun.sleep(1000);
  expect(proc.exitCode).toBe(null);
  proc.kill();
  await proc.exited;
  expect(await proc.stdout.text()).toMatchInlineSnapshot(`""`);
  expect(await proc.stderr.text()).toMatchInlineSnapshot(`""`);
});

// unref() drops stdin's hold on the event loop and ref() takes it back: after
// the pair the child has nothing else pending and must still receive every
// later byte up to EOF.
test.concurrent("stdin.ref() after unref() keeps the process alive until EOF", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      let total = 0;
      process.stdin.on("data", chunk => {
        if (total === 0) {
          process.stdin.unref();
          process.stdin.ref();
          process.stdout.write("ready\\n");
        }
        total += chunk.length;
      });
      process.stdin.on("end", () => {
        process.stdout.write("TOTAL " + total + "\\n");
      });
      `,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let stdout = "";
  proc.stdin.write("x");
  while (!stdout.includes("ready\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    stdout += decoder.decode(value);
  }
  // The child is idle again with only stdin to wait for; these bytes must still reach it.
  const rest = Buffer.alloc(64 * 1024, "y");
  proc.stdin.write(rest);
  await proc.stdin.end();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    stdout += decoder.decode(value);
  }
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe(`ready\nTOTAL ${1 + rest.length}\n`);
  expect(exitCode).toBe(0);
});

test.concurrent("a throw from a 'data' listener is an uncaughtException, and stdin keeps reading", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const seen = [];
      process.on("uncaughtException", (e, origin) => seen.push("uncaughtException:" + e.message + ":" + origin));
      process.stdin.on("error", e => seen.push("stream-error:" + e.message));
      let n = 0;
      process.stdin.on("data", d => {
        seen.push("data:" + d.toString());
        if (++n === 1) { console.log("GOT1"); throw new Error("handler-throw"); }
      });
      process.stdin.on("end", () => {
        console.log(JSON.stringify({ seen, destroyed: process.stdin.destroyed }));
      });`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("one");
  await proc.stdin.flush();
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let stdout = "";
  for (let r; !(r = await reader.read()).done;) {
    stdout += decoder.decode(r.value, { stream: true });
    if (stdout.includes("GOT1")) break;
  }
  proc.stdin.write("two");
  await proc.stdin.end();
  for (let r; !(r = await reader.read()).done;) stdout += decoder.decode(r.value, { stream: true });

  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect({ stdout, exitCode, ...(exitCode === 0 ? {} : { stderr }) }).toEqual({
    stdout:
      "GOT1\n" +
      JSON.stringify({
        seen: ["data:one", "uncaughtException:handler-throw:uncaughtException", "data:two"],
        destroyed: false,
      }) +
      "\n",
    exitCode: 0,
  });
});

test.concurrent("a throw from a 'readable' listener is an uncaughtException, including the EOF emission", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const seen = [];
      process.on("uncaughtException", e => seen.push("uncaughtException:" + e.message));
      process.stdin.on("error", e => seen.push("stream-error:" + e.message));
      let n = 0;
      process.stdin.on("readable", () => {
        n++;
        let chunk;
        while ((chunk = process.stdin.read()) !== null) seen.push("readable:" + chunk.toString());
        throw new Error("readable-throw-" + n);
      });
      process.stdin.on("end", () => seen.push("end"));
      process.on("exit", () => console.log(JSON.stringify(seen)));`,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  proc.stdin.write("hello");
  await proc.stdin.end();

  expect(await stdioResult(proc)).toEqual({
    stdout:
      JSON.stringify([
        "readable:hello",
        "uncaughtException:readable-throw-1",
        "end",
        "uncaughtException:readable-throw-2",
      ]) + "\n",
    exitCode: 0,
  });
});

test.concurrent("pause() and resume() churn while data is in flight never destroys stdin", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      let total = 0;
      process.stdin.on("data", d => { total += d.length; });
      process.stdin.on("error", err => { console.log("ERROR " + (err?.code || err?.message)); process.exit(1); });
      process.stdin.on("end", () => { console.log("TOTAL " + total); });
      const churn = setInterval(() => { process.stdin.pause(); process.stdin.resume(); }, 5);
      churn.unref();
      `,
    ],
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });
  for (let i = 0; i < 20; i++) {
    proc.stdin.write("x".repeat(1024));
    await Bun.sleep(10);
  }
  await proc.stdin.end();
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.trim()).toBe(`TOTAL ${20 * 1024}`);
  expect(exitCode).toBe(0);
});

// process.stdin reads from the stream that Bun.stdin.stream() returns, and pauses its source when it lets go of it.
describe.each([
  ["pause()", `process.stdin.pause();`],
  ["resume() and pause()", `process.stdin.resume(); process.stdin.pause();`],
  [
    "one 'data' event and pause()",
    `await new Promise(resolve => process.stdin.once("data", chunk => { head = chunk.length; process.stdin.pause(); resolve(); }));`,
  ],
])("Bun.stdin.stream() after process.stdin's %s", (_, before) => {
  // Not concurrent: tests above depend on how soon this process writes to their children, and these keep it busy.
  test.each([
    ["for await", `for await (const chunk of Bun.stdin.stream()) rest += chunk.length;`],
    ["pipeTo()", `await Bun.stdin.stream().pipeTo(new WritableStream({ write(chunk) { rest += chunk.length; } }));`],
    ["tee()", `for await (const chunk of Bun.stdin.stream().tee()[0]) rest += chunk.length;`],
  ])("%s reads the rest of stdin", async (_, consume) => {
    // More than the pipe and the reader can buffer, so most of it is still unread when process.stdin pauses.
    const size = 4 * 1024 * 1024;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let head = 0, rest = 0;
        ${before}
        // process.stdin lets go of the stream a tick after pause().
        await new Promise(resolve => setImmediate(resolve));
        ${consume}
        // What process.stdin read before it let go is in its own buffer.
        console.log(head + process.stdin.readableLength + rest);
        `,
      ],
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: bunEnv,
    });
    proc.stdin.write(Buffer.alloc(size, "x"));
    await proc.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: size + "\n", stderr: "", exitCode: 0 });
  });
});

// The children above have a top-level await, which keeps them alive. These do not: the next reader has to
// keep the process alive until stdin ends, and it has to stop when it lets go of stdin too.
describe("the next reader of stdin after process.stdin lets go of it", () => {
  // Not concurrent, for the same reason as the tests above.
  const doors = {
    "pause()": { first: "", seen: [], door: `process.stdin.pause();` },
    "rl.close()": {
      first: "one\n",
      seen: ["rl:one"],
      door: `
        const rl = require("node:readline").createInterface({ input: process.stdin });
        got.push("rl:" + (await new Promise(resolve => rl.once("line", resolve))));
        rl.close();
      `,
    },
    "destroy()": { first: "", seen: [], door: `process.stdin.destroy();` },
    "a break out of for await (process.stdin)": {
      first: "one\n",
      seen: ["iter:one"],
      door: `
        for await (const chunk of process.stdin) {
          got.push("iter:" + chunk.toString().trim());
          break;
        }
      `,
    },
  };

  // `all` reads stdin to its end. `one` reads one chunk and lets go.
  const consumers = {
    "the console iterator": {
      all: `for await (const line of console) got.push(line);`,
      one: `for await (const line of console) { got.push(line); break; }`,
    },
    "a Bun.stdin.stream() reader": {
      all: `
        const reader = Bun.stdin.stream().getReader();
        let text = "";
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          text += Buffer.from(chunk.value).toString();
        }
        got.push(...text.split("\\n"));
      `,
      one: `
        const reader = Bun.stdin.stream().getReader();
        got.push(Buffer.from((await reader.read()).value).toString().trim());
        reader.releaseLock();
      `,
    },
    "Readable.fromWeb(Bun.stdin.stream())": {
      all: `
        let text = "";
        for await (const chunk of require("node:stream").Readable.fromWeb(Bun.stdin.stream())) text += chunk;
        got.push(...text.split("\\n"));
      `,
      one: `
        const readable = require("node:stream").Readable.fromWeb(Bun.stdin.stream());
        got.push(String(await new Promise(resolve => readable.once("data", resolve))).trim());
        readable.destroy();
      `,
    },
  };

  const child = (door: string, consumer: string) => `
    const got = [];
    (async () => {
      ${door}
      // process.stdin lets go of the stream a tick after 'pause' or 'close'.
      await new Promise(resolve => setImmediate(resolve));
      // An unref'd timer fires only while something else keeps the process alive.
      setTimeout(() => console.log("READY"), 50).unref();
      ${consumer}
      console.log(JSON.stringify(got));
    })();
  `;

  // Each step waits for `marker` on the child's stdout (if any), then writes `input`.
  // With `end: false` stdin stays open, so the child has to exit by itself.
  // With `shellPipe` the child's stdin is an anonymous pipe, not a socket. The writer is not `cat`:
  // busybox `cat` uses sendfile(), which locks the pipe while it waits for input and stalls the reader.
  async function run(
    script: string,
    steps: [marker: string | null, input: string][],
    { end = true, shellPipe = false } = {},
  ) {
    await using proc = Bun.spawn({
      cmd: shellPipe
        ? ["sh", "-c", '"$0" -e "$2" | "$0" -e "$1"', bunExe(), script, "process.stdin.pipe(process.stdout)"]
        : [bunExe(), "-e", script],
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: bunEnv,
    });
    // Drained from the start, so a child that fails before its marker shows why.
    const stderr = proc.stderr.text();
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let stdout = "";
    for (const [marker, input] of steps) {
      while (marker && !stdout.includes(marker)) {
        const { value, done } = await reader.read();
        if (done) {
          const output = JSON.stringify({ stdout, stderr: await stderr });
          throw new Error(`stdout ended before ${JSON.stringify(marker)}: ${output}`);
        }
        stdout += decoder.decode(value, { stream: true });
      }
      proc.stdin.write(input);
      proc.stdin.flush();
    }
    if (end) await proc.stdin.end();
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      stdout += decoder.decode(chunk.value, { stream: true });
    }
    return { stdout, stderr: await stderr, exitCode: await proc.exited, signalCode: proc.signalCode };
  }

  describe.each(Object.entries(doors))("%s", (_, { first, seen, door }) => {
    const steps: [string | null, string][] = first ? [[null, first]] : [];

    test.each(Object.entries(consumers))("%s reads the rest of stdin", async (_, { all }) => {
      expect(await run(child(door, all), [...steps, ["READY\n", "two\nthree"]])).toEqual({
        stdout: "READY\n" + JSON.stringify([...seen, "two", "three"]) + "\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });

    test.each(Object.entries(consumers))("%s lets the process exit after one chunk", async (_, { one }) => {
      expect(await run(child(door, one), [...steps, ["READY\n", "two\n"]], { end: false })).toEqual({
        stdout: "READY\n" + JSON.stringify([...seen, "two"]) + "\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });

    test("the process exits when nothing reads stdin again", async () => {
      const script = `
        const got = [];
        (async () => {
          ${door}
          console.log(JSON.stringify(got));
        })();
      `;
      expect(await run(script, steps, { end: false })).toEqual({
        stdout: JSON.stringify(seen) + "\n",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });
  });

  test("a reader taken in the tick of pause() reads stdin", async () => {
    const script = `
      process.stdin.pause();
      const reader = Bun.stdin.stream().getReader();
      console.log("READY");
      (async () => {
        let text = "";
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += Buffer.from(chunk.value);
        console.log(JSON.stringify(text));
      })();
    `;
    expect(await run(script, [["READY\n", "one\ntwo"]])).toEqual({
      stdout: 'READY\n"one\\ntwo"\n',
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  test.skipIf(isWindows)("the console iterator reads the rest of stdin over a shell pipe", async () => {
    const { first, seen, door } = doors["rl.close()"];
    const steps: [string | null, string][] = [
      [null, first],
      ["READY\n", "two\nthree"],
    ];
    expect(await run(child(door, consumers["the console iterator"].all), steps, { shellPipe: true })).toEqual({
      stdout: "READY\n" + JSON.stringify([...seen, "two", "three"]) + "\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  test("after process.stdin.unref(), the next reader does not keep the process alive", async () => {
    const script = `
      (async () => {
        await new Promise(resolve =>
          process.stdin.once("data", () => {
            process.stdin.unref();
            process.stdin.pause();
            resolve();
          }),
        );
        await new Promise(resolve => setImmediate(resolve));
        const reader = Bun.stdin.stream().getReader();
        // Stands in for the other work of a program that does not wait for stdin.
        const work = setInterval(() => {}, 60_000);
        console.log("READY");
        console.log(JSON.stringify(Buffer.from((await reader.read()).value).toString()));
        clearInterval(work);
        reader.read();
      })();
    `;
    expect(
      await run(
        script,
        [
          [null, "one\n"],
          ["READY\n", "two"],
        ],
        { end: false },
      ),
    ).toEqual({ stdout: 'READY\n"two"\n', stderr: "", exitCode: 0, signalCode: null });
  });

  describe.each([
    ["the console iterator", "for await (const line of console) break;"],
    [
      "a reader of Bun.stdin.stream()",
      "const reader = Bun.stdin.stream().getReader(); await reader.read(); reader.releaseLock();",
    ],
  ])("process.stdin.pause() after %s let go of stdin", (_, first) => {
    test("lets the process exit", async () => {
      expect(await run(`${first} process.stdin.pause();`, [[null, "one\n"]], { end: false })).toEqual({
        stdout: "",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });

    test.skipIf(isWindows)("leaves the rest of stdin to a child that inherits it", async () => {
      const script = `
        ${first}
        process.stdin.pause();
        process.on("message", message => {
          if (message === "ping") return process.send("pong");
          const cat = require("node:child_process").spawn("cat", [], { stdio: ["inherit", "pipe", "inherit"] });
          let length = 0;
          cat.stdout.on("data", chunk => (length += chunk.length));
          cat.on("close", () => {
            console.log(length);
            process.disconnect();
          });
        });
        process.send("paused");
      `;
      const paused = Promise.withResolvers<void>();
      const pong = Promise.withResolvers<void>();
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: bunEnv,
        ipc: message => (message === "paused" ? paused : pong).resolve(),
      });
      proc.stdin.write("one\n");
      proc.stdin.flush();
      await paused.promise;
      // It fits the kernel's buffer, and it has been there for a turn of the parent's loop when cat starts.
      const rest = Buffer.alloc(40_000, "r");
      proc.stdin.write(rest);
      await proc.stdin.flush();
      proc.send("ping");
      await pong.promise;
      proc.send("cat");
      await proc.stdin.end();
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${rest.length}\n`, stderr: "", exitCode: 0 });
    });
  });

  describe.each([
    "process.stdin.pause()",
    "process.stdin.destroy()",
    "require('node:stream').Readable.prototype.destroy.call(process.stdin)",
  ])("%s lets a program exit that holds a reader", call => {
    test.each([
      ["it never read from", ""],
      ["it read one chunk from", "await reader.read();"],
      ["with a read pending", "await reader.read(); reader.read();"],
    ])("%s", async (_, reads) => {
      const script = `const reader = (globalThis.reader = Bun.stdin.stream().getReader()); ${reads} ${call};`;
      // A program that reads nothing can be gone by the time of a write.
      expect(await run(script, reads ? [[null, "one\n"]] : [], { end: false })).toEqual({
        stdout: "",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });
  });

  test("process.stdin takes stdin back after the next reader releases it", async () => {
    const script = `
      const got = [];
      (async () => {
        process.stdin.once("data", chunk => {
          got.push("data:" + chunk.toString().trim());
          process.stdin.pause();
        });
        await new Promise(resolve => process.stdin.once("pause", resolve));
        await new Promise(resolve => setImmediate(resolve));
        const reader = Bun.stdin.stream().getReader();
        setTimeout(() => console.log("READY"), 50).unref();
        got.push("web:" + Buffer.from((await reader.read()).value).toString().trim());
        reader.releaseLock();
        process.stdin.on("data", chunk => got.push("data:" + chunk.toString().trim()));
        process.stdin.on("end", () => console.log(JSON.stringify(got)));
        process.stdin.resume();
        console.log("AGAIN");
      })();
    `;
    expect(
      await run(script, [
        [null, "one\n"],
        ["READY\n", "two\n"],
        ["AGAIN\n", "three\n"],
      ]),
    ).toEqual({
      stdout: "READY\nAGAIN\n" + JSON.stringify(["data:one", "web:two", "data:three"]) + "\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  // readline puts the terminal in raw mode for the prompt, and close() restores it and pauses stdin.
  test.skipIf(isWindows)("the console iterator after a readline prompt on a terminal", async () => {
    const script = `
      const got = [];
      (async () => {
        const rl = require("node:readline").createInterface({ input: process.stdin, output: process.stdout });
        got.push("rl:" + (await new Promise(resolve => rl.question("name? ", resolve))));
        rl.close();
        await new Promise(resolve => setImmediate(resolve));
        setTimeout(() => console.log("READY"), 50).unref();
        for await (const line of console) {
          got.push(line);
          if (got.length === 3) break;
        }
        console.log("GOT " + JSON.stringify(got));
      })();
    `;
    const decoder = new TextDecoder();
    let output = "";
    let waiting: { marker: string; resolve: () => void } | undefined;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      terminal: {
        data(_terminal, chunk) {
          output += decoder.decode(chunk, { stream: true });
          if (waiting && output.includes(waiting.marker)) waiting.resolve();
        },
      },
    });
    await using terminal = proc.terminal!;
    function waitFor(marker: string) {
      return new Promise<void>((resolve, reject) => {
        waiting = { marker, resolve };
        proc.exited.then(code =>
          reject(new Error(`child exited with ${code} before ${marker}; output=${JSON.stringify(output)}`)),
        );
        if (output.includes(marker)) resolve();
      });
    }
    await waitFor("name? ");
    terminal.write("one\r");
    await waitFor("READY");
    terminal.write("two\nthree\n");
    await waitFor("GOT ");
    expect(output).toContain('GOT ["rl:one","two","three"]');
    expect(await proc.exited).toBe(0);
  });
});

// Not concurrent: this also keeps the 40 MB feeds below out of the concurrent batch above.
test("process.stdin over an anonymous pipe delivers each byte exactly once", async () => {
  const total = 10 * 1024 * 1024;
  using dir = tempDir("stdin-pipe-exactly-once", {
    "writer.js": `const chunk = Buffer.alloc(65536); let left = ${total}; (function pump() { while (left > 0) { left -= chunk.length; if (!process.stdout.write(chunk)) return process.stdout.once("drain", pump); } })();`,
    "reader.js": `const h = new Bun.CryptoHasher("sha1"); let n = 0; process.stdin.on("data", d => { n += d.length; h.update(d); }); process.stdin.on("close", () => process.stdout.write(n + " " + h.digest("hex")));`,
  });
  const { promise, resolve } = Promise.withResolvers<{ err: Error | null; stdout: string; stderr: string }>();
  exec(`"${bunExe()}" writer.js | "${bunExe()}" reader.js`, { cwd: String(dir), env: bunEnv }, (err, stdout, stderr) =>
    resolve({ err, stdout, stderr }),
  );
  const { err, stdout, stderr } = await promise;
  expect(stderr).toBe("");
  const expected = new Bun.CryptoHasher("sha1").update(Buffer.alloc(total)).digest("hex");
  expect(stdout).toBe(`${total} ${expected}`);
  expect(err).toBeNull();
});

// The native FileReader source over a pollable pipe used to drain the fd to
// EAGAIN regardless of JS demand, so an idle consumer still ingested the whole
// pipe into an internal buffer. The kernel pipe buffer filling up is the
// backpressure signal; these tests feed far more than that and check the
// child's resident set does not grow to match.
describe("pipe backpressure", () => {
  const feedMB = 40;
  // With no backpressure the child buffers the whole feed (Vec growth roughly
  // doubles that in RSS). With backpressure only the highwater mark plus the
  // kernel pipe buffer are resident in the child.
  const maxDeltaMB = isASAN || isDebug ? 24 : 16;

  async function run(consumer: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", consumer],
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: bunEnv,
    });
    // The child exits under backpressure having accepted only a few KB, so
    // the queued writes here fail with EPIPE; that is the expected outcome.
    const chunk = Buffer.alloc(1024 * 1024, 0x78);
    const ignoreEpipe = (e: any) => {
      if (e?.code !== "EPIPE") throw e;
    };
    for (let i = 0; i < feedMB; i++) {
      const r = proc.stdin.write(chunk);
      if (r && typeof (r as any).then === "function") (r as Promise<number>).catch(ignoreEpipe);
    }
    Promise.resolve(proc.stdin.flush()).catch(ignoreEpipe);
    Promise.resolve(proc.stdin.end()).catch(ignoreEpipe);
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    const result = JSON.parse(stdout.trim());
    expect(exitCode).toBe(0);
    return result;
  }

  test.concurrent("Bun.stdin.stream(): a single read does not ingest the whole pipe", async () => {
    const { first, deltaMB } = await run(`
      const rss = process.memoryUsage.rss;
      const rd = Bun.stdin.stream().getReader();
      const c = await rd.read();
      const base = rss();
      // Give the event loop time to (incorrectly) drain the pipe. The loop is
      // native (no JS on the no-pending path), so debug/ASAN overhead is small.
      await new Promise(r => setTimeout(r, 1500));
      const deltaMB = Math.round((rss() - base) / 1048576);
      process.stdout.write(JSON.stringify({ first: c.value?.length ?? 0, deltaMB }));
      process.exit(0);
    `);
    expect(first).toBeGreaterThan(0);
    expect(deltaMB).toBeLessThan(maxDeltaMB);
  });

  test.concurrent("process.stdin.pause() stops the fd from being read", async () => {
    const { bytesAfter, deltaMB } = await run(`
      const rss = process.memoryUsage.rss;
      let bytes = 0, pausedAt = 0;
      process.stdin.on("data", chunk => {
        bytes += chunk.length;
        if (!pausedAt && bytes >= 1 << 20) {
          pausedAt = bytes;
          process.stdin.pause();
          const base = rss();
          setTimeout(() => {
            const deltaMB = Math.round((rss() - base) / 1048576);
            process.stdout.write(JSON.stringify({ bytesAtPause: pausedAt, bytesAfter: bytes, deltaMB }));
            process.exit(0);
          }, 1500);
        }
      });
    `);
    expect(bytesAfter).toBeLessThan(feedMB * 1024 * 1024);
    expect(deltaMB).toBeLessThan(maxDeltaMB);
  });

  // Stopped at the backstop, the reader's one-shot poll is left unarmed until
  // the next read, so it can observe nothing (not even the writer going away)
  // and must not keep the event loop alive on its own. Node behaves the same:
  // readStop() at the highWaterMark leaves the handle inactive.
  test.concurrent("a reader stopped at the highwater backstop does not keep the process alive", async () => {
    const { first } = await run(`
      const rd = Bun.stdin.stream().getReader();
      const c = await rd.read();
      process.stdout.write(JSON.stringify({ first: (c.value?.length ?? 0) > 0 }));
      // No further read and no exit(): once the backstop engages nothing is pending.
    `);
    expect(first).toBe(true);
  });

  // The same over an anonymous pipe (the blocking-pipe read path; Bun.spawn
  // stdio above is a socketpair). The writer keeps the pipe full until the
  // reader is gone, so EOF can never be what lets the reader exit.
  test.concurrent("over a shell pipe, a reader stopped at the backstop does not keep the process alive", async () => {
    using dir = tempDir("stdin-backstop-pipe", {
      "writer.js": `
        const chunk = Buffer.alloc(65536, 0x78);
        process.stdout.on("error", () => process.exit(0));
        (function pump() {
          while (process.stdout.write(chunk)) {}
          process.stdout.once("drain", pump);
        })();
      `,
      "reader.js": `
        const reader = Bun.stdin.stream().getReader();
        const { value } = await reader.read();
        process.on("exit", () => console.log("EXIT"));
        console.log("FIRST " + (value.byteLength > 0));
      `,
    });
    const { promise, resolve } = Promise.withResolvers<{ err: Error | null; stdout: string; stderr: string }>();
    exec(
      `"${bunExe()}" writer.js | "${bunExe()}" reader.js`,
      { cwd: String(dir), env: bunEnv },
      (err, stdout, stderr) => resolve({ err, stdout, stderr }),
    );
    expect(await promise).toEqual({ err: null, stdout: "FIRST true\nEXIT\n", stderr: "" });
  });

  // Stopping unregisters a fired one-shot poll without a syscall, which leaves
  // its disarmed registration in the kernel. Cancelling the stream must still
  // take it out: fd 0 stays open, and the next poll on it would hit EEXIST.
  test.concurrent("a reader cancelled at the highwater backstop frees fd 0 for the next reader", async () => {
    const { second } = await run(`
      const { getEventLoopStats } = require("bun:internal-for-testing");
      // Not top-level await: an unsettled entry-module promise would keep the process alive by itself.
      (async () => {
        const reader = Bun.stdin.stream().getReader();
        await reader.read();
        // The parent keeps the pipe full, so the reader soon stops and lets go of the loop.
        while (getEventLoopStats().loopActive) await new Promise(resolve => setImmediate(resolve));
        await reader.cancel();
        const next = await Bun.file(0).stream().getReader().read();
        process.stdout.write(JSON.stringify({ second: (next.value?.length ?? 0) > 0 }));
        process.exit(0);
      })();
    `);
    expect(second).toBe(true);
  });

  test.concurrent("reading resumes after the highwater backstop", async () => {
    // Stop reading long enough for the backstop to engage, then drain to EOF
    // and make sure every byte written by the parent is delivered.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const rd = Bun.stdin.stream().getReader();
        await rd.read().then(c => { globalThis.total = c.value?.length ?? 0; });
        await new Promise(r => setTimeout(r, 200));
        while (true) {
          const { value, done } = await rd.read();
          if (value) total += value.length;
          if (done) break;
        }
        process.stdout.write(String(total));
        `,
      ],
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: bunEnv,
    });
    const chunk = Buffer.alloc(64 * 1024, 0x79);
    const n = 64;
    for (let i = 0; i < n; i++) proc.stdin.write(chunk);
    await proc.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe(String(n * chunk.length));
    expect(exitCode).toBe(0);
  });
});

// On Windows these are a synchronous named pipe, a CreatePipe() pipe, an overlapped named pipe, and an
// overlapped named pipe that the intermediate process has already passed to net.connect().
const pipeKinds = ["spawn", "shell", ...(isWindows ? ["fd 3", "fd 3 after net.connect()"] : [])];
describe.concurrent.each(pipeKinds)("stdin pipe from %s", kind => {
  function spawnChild(files: Record<string, string>) {
    const dir = tempDir("stdin-kinds", {
      ...files,
      "relay.js": `
        const fs = require("fs");
        const buffer = Buffer.alloc(65536);
        for (let n; (n = fs.readSync(0, buffer)); )
          for (let offset = 0; offset < n; ) offset += fs.writeSync(1, buffer, offset, n - offset);
      `,
      "forward-fd.js": `
        if (process.argv[2]) require("net").connect({ fd: 3, pauseOnConnect: true }).unref();
        Bun.spawn([process.execPath, "main.js"], { stdio: [3, "inherit", "inherit"], onExit: (_, code) => process.exit(code) });
      `,
    });
    const options = { cwd: String(dir), env: bunEnv };
    const child =
      kind === "spawn"
        ? spawn(bunExe(), ["main.js"], options)
        : kind === "shell"
          ? spawn(`"${bunExe()}" relay.js | "${bunExe()}" main.js`, { ...options, shell: true })
          : spawn(bunExe(), ["forward-fd.js", ...(kind === "fd 3" ? [] : ["connect"])], {
              ...options,
              stdio: ["ignore", "pipe", "pipe", "pipe"],
            });
    const input = (child.stdin ?? child.stdio[3]) as Writable;
    input.on("error", () => {});
    let stdout = "";
    let stderr = "";
    let wake = () => {};
    child.stdout!.setEncoding("utf8").on("data", chunk => {
      stdout += chunk;
      wake();
    });
    child.stderr!.setEncoding("utf8").on("data", chunk => (stderr += chunk));
    // The child's 'close' event would also wait for fd 3.
    const finished = Promise.all([once(child, "exit"), once(child.stdout!, "end"), once(child.stderr!, "end")]);
    let isFinished = false;
    finished.finally(() => {
      isFinished = true;
      wake();
    });
    return {
      dir,
      input,
      async waitForStdout(text: string) {
        while (!stdout.includes(text)) {
          if (isFinished) throw new Error(`exited before printing ${JSON.stringify(text)}:\n${stdout}\n${stderr}`);
          await new Promise<void>(resolve => (wake = resolve));
        }
      },
      async result() {
        const [[exitCode, signal]] = await finished;
        return { stdout, stderr, exitCode, signal };
      },
      async [Symbol.asyncDispose]() {
        input.destroy();
        child.kill();
        await finished;
        dir[Symbol.dispose]();
      },
    };
  }
  const successResult = (stdout: string) => ({ stdout, stderr: "", exitCode: 0, signal: null });

  test.each([
    ["process.stdin 'data'", `process.stdin.on("data", onData).on("end", onEnd)`],
    ["for await (process.stdin)", `for await (const chunk of process.stdin) onData(chunk); onEnd()`],
    ["Bun.stdin.stream()", `for await (const chunk of Bun.stdin.stream()) onData(chunk); onEnd()`],
    ["fs.readFileSync(0)", `onData(fs.readFileSync(0)); onEnd()`],
    ["fs.createReadStream", `fs.createReadStream(null, { fd: 0 }).on("data", onData).on("end", onEnd)`],
  ])("%s receives every byte once, in order", (_, readScript) => expectAllBytesInOrder(readScript));

  test.skipIf(!isWindows)("process.stdin paused after every chunk receives every byte once, in order", () =>
    expectAllBytesInOrder(
      `process.stdin.on("data", chunk => { onData(chunk); process.stdin.pause(); setImmediate(() => process.stdin.resume()); }).on("end", onEnd)`,
    ),
  );

  async function expectAllBytesInOrder(readScript: string) {
    await using child = spawnChild({
      "main.js": `
        import fs from "fs";
        const hash = new Bun.CryptoHasher("sha1");
        let length = 0;
        const onData = chunk => { length += chunk.length; hash.update(chunk); };
        const onEnd = () => console.log(length, hash.digest("hex"));
        // The test writes after "ready", so the first read finds the pipe empty.
        ${readScript.includes("Sync") ? `console.log("ready")` : `setImmediate(() => console.log("ready"))`};
        ${readScript};
      `,
    });
    await child.waitForStdout("ready\n");
    const hash = new Bun.CryptoHasher("sha1");
    let length = 0;
    for (const size of [1, 7, 65535, 65536, 65537, 0, 300_000, 1, 700_000]) {
      const chunk = Buffer.alloc(size, `${length}|`);
      length += size;
      hash.update(chunk);
      child.input.write(chunk);
    }
    child.input.end();
    expect(await child.result()).toEqual(successResult(`ready\n${length} ${hash.digest("hex")}\n`));
  }

  test("readline yields each line as it arrives", async () => {
    await using child = spawnChild({
      "main.js": `for await (const line of require("readline").createInterface({ input: process.stdin })) console.log("<" + line + ">")`,
    });
    let expected = "";
    for (let i = 0; i < 50; i++) {
      child.input.write(`${i}\n`);
      await child.waitForStdout(`<${i}>\n`);
      expected += `<${i}>\n`;
    }
    child.input.end();
    expect(await child.result()).toEqual(successResult(expected));
  });

  test("emits 'end' without 'data' for empty input", async () => {
    await using child = spawnChild({
      "main.js": `process.stdin.on("data", () => console.log("data")).on("end", () => console.log("end")); console.log("ready")`,
    });
    await child.waitForStdout("ready\n");
    child.input.write("");
    child.input.end();
    expect(await child.result()).toEqual(successResult("ready\nend\n"));
  });

  test.each(["Bun.spawn", "Bun.spawnSync"])("is read by a %s subprocess while paused, then resumes", async api => {
    await using child = spawnChild({
      "grandchild.js": `
        console.log("grandchild ready");
        process.stdin.once("data", chunk => { console.log("grandchild " + chunk); process.exit(0); });
      `,
      "main.js": `
        process.stdin.once("data", async chunk => {
          process.stdin.pause();
          console.log("child " + chunk);
          await ${api}([process.execPath, "grandchild.js"], { stdio: ["inherit", "inherit", "inherit"] }).exited;
          process.stdin.on("data", chunk => console.log("child " + chunk)).resume();
          console.log("resumed");
        });
      `,
    });
    child.input.write("one");
    await child.waitForStdout("grandchild ready\n");
    child.input.write("two");
    await child.waitForStdout("resumed\n");
    child.input.end("three");
    expect(await child.result()).toEqual(
      successResult("child one\ngrandchild ready\ngrandchild two\nresumed\nchild three\n"),
    );
  });

  test("leaves data that arrives while paused for a subprocess spawned afterwards", async () => {
    await using child = spawnChild({
      "main.js": `
        process.stdin.once("data", async () => {
          process.stdin.pause();
          console.log("paused");
          for (const deadline = Date.now() + 30_000; !require("fs").existsSync("written") && Date.now() < deadline; ) await Bun.sleep(1);
          Bun.spawn([process.execPath, "-e", "process.stdin.on('data', chunk => console.log(String(chunk)))"], {
            stdio: ["inherit", "inherit", "inherit"],
          });
        });
      `,
    });
    child.input.write("one");
    await child.waitForStdout("paused\n");
    child.input.end("two");
    await once(child.input, "finish");
    await Bun.write(`${child.dir}/written`, "");
    expect(await child.result()).toEqual(successResult("paused\ntwo\n"));
  });

  test.skipIf(!isWindows)("does not block the event loop while a subprocess reads concurrently", async () => {
    await using child = spawnChild({
      "grandchild.js": `
        console.log("grandchild ready");
        while (require("fs").readSync(0, Buffer.alloc(8)));
      `,
      "main.js": `
        process.stdin.on("data", () => {});
        Bun.spawn([process.execPath, "grandchild.js"], { stdio: ["inherit", "inherit", "inherit"], onExit: () => process.exit(0) });
        const fs = require("fs");
        let round = 0;
        setInterval(() => fs.existsSync("round" + round) && console.log("round " + round++), 1);
      `,
    });
    await child.waitForStdout("grandchild ready\n");
    for (let round = 0; round < 40; round++) {
      await new Promise(resolve => child.input.write("x", resolve));
      await Bun.write(`${child.dir}/round${round}`, "");
      await child.waitForStdout(`round ${round}\n`);
    }
    child.input.end();
    expect(await child.result()).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test.each([
    ["pause()", "process.stdin.pause()"],
    ["unref()", "process.stdin.unref()"],
    ["destroy()", "process.stdin.destroy()"],
    ["process.exit()", "process.exit(0)"],
  ])("%s lets the process exit while a read is pending", async (_, exitScript) => {
    await using child = spawnChild({
      "main.js": `
        process.on("exit", () => console.log("exited"));
        process.stdin.on("data", () => setImmediate(() => setImmediate(() => ${exitScript})));
      `,
    });
    child.input.write("one");
    await child.waitForStdout("exited\n");
    child.input.end();
    expect(await child.result()).toEqual(successResult("exited\n"));
  });

  test("is readable by fs.createReadStream after Bun.stdin.stream() is cancelled", async () => {
    await using child = spawnChild({
      "main.js": `
        const reader = Bun.stdin.stream().getReader();
        console.log("first " + Buffer.from((await reader.read()).value));
        const pendingRead = reader.read();
        await new Promise(setImmediate);
        await reader.cancel();
        await pendingRead;
        require("fs").createReadStream(null, { fd: 0 }).on("data", chunk => console.log("second " + chunk));
        console.log("switched");
      `,
    });
    child.input.write("one");
    await child.waitForStdout("switched\n");
    child.input.end("two");
    expect(await child.result()).toEqual(successResult("first one\nswitched\nsecond two\n"));
  });

  test("fstat reports a FIFO or socket and isatty() is false", async () => {
    await using child = spawnChild({
      "main.js": `const stat = require("fs").fstatSync(0); console.log(stat.isFIFO() || stat.isSocket(), require("tty").isatty(0))`,
    });
    child.input.end();
    expect(await child.result()).toEqual(successResult("true false\n"));
  });
});

test("file stdin is read to EOF when paused after every chunk", async () => {
  using dir = tempDir("stdin-file-pauses", { input: Buffer.alloc(1 << 20, "x") });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `let n = 0;
       process.stdin.on("end", () => console.log(n)).on("data", chunk => {
         n += chunk.length;
         process.stdin.pause();
         setTimeout(() => process.stdin.resume(), 1);
       });`,
    ],
    env: bunEnv,
    stdin: Bun.file(`${dir}/input`),
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe(`${1 << 20}\n`);
  expect(await proc.exited).toBe(0);
});

test.skipIf(!isWindows)("timers run between the chunks of a shell pipe that is refilled at once", async () => {
  using dir = tempDir("stdin-fast-writer", {
    "writer.js": `for (const block = Buffer.alloc(4096); ; ) require("fs").writeSync(1, block);`,
    "reader.js": `
      let chunkCount = 0;
      process.stdin.on("data", () => {
        if (++chunkCount === 10) setTimeout(() => (console.log(chunkCount < 20 || chunkCount), process.exit()), 1);
        Bun.sleepSync(2);
      });
    `,
    "pipe.cmd": `@"${bunExe()}" writer.js 2>nul | "${bunExe()}" reader.js`,
  });
  await using proc = Bun.spawn({
    cmd: ["cmd.exe", "/d", "/c", "pipe.cmd"],
    env: bunEnv,
    cwd: String(dir),
    stdin: "ignore",
  });
  expect(await proc.stdout.text()).toBe("true\n");
  expect(await proc.exited).toBe(0);
});

test.skipIf(!isWindows)("timers run after a data listener has started another read of stdin", async () => {
  const script = `
    const fs = require("fs");
    let count = 0;
    process.stdin.on("data", () => {
      if (++count < 5) return console.log("more");
      setTimeout(() => console.log("timer"), 1);
      fs.read(0, Buffer.alloc(1), 0, 1, null, () => {});
    });
    fs.read(fs.openSync("\\\\\\\\.\\\\NUL"), Buffer.alloc(1), 0, 1, null, () => console.log("more"));
  `;
  async function waitForTimer() {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdin: "pipe" });
    for await (const chunk of proc.stdout) {
      if (Buffer.from(chunk).includes("timer")) return;
      proc.stdin.write("x");
      proc.stdin.flush();
    }
    throw new Error("exited before the timer");
  }
  await Promise.all(
    [0, 1].map(async () => {
      for (let i = 0; i < 20; i++) await waitForTimer();
    }),
  );
});

test.skipIf(!isWindows).each([
  ["Bun.spawn", `Bun.spawn(reader, { stdio: ["inherit", "inherit", "inherit"] }).exited`],
  ["Bun.$", "Bun.$`${reader}`"],
])("a %s subprocess that waits in a read gets the input, though stdin was not paused", async (_, start) => {
  using dir = tempDir("stdin-unpaused", {
    "reader.js": `
      const buffer = Buffer.alloc(8);
      require("fs").read(0, buffer, 0, 8, null, (error, length) => console.log("got " + buffer.subarray(0, length)));
      // Nothing reports that the other thread has entered its read.
      setTimeout(() => console.log("ready"), 50).unref();
    `,
    "main.js": `
      const reader = [process.execPath, "reader.js"];
      process.stdin.once("data", () => ${start}.then(() => process.exit()));
    `,
  });
  let receivedCount = 0;
  for (let i = 0; i < 60 && receivedCount < 10; i++) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], env: bunEnv, cwd: String(dir), stdin: "pipe" });
    proc.stdin.write("one");
    proc.stdin.flush();
    let stdout = "";
    for await (const chunk of proc.stdout) {
      stdout += Buffer.from(chunk);
      if (stdout !== "ready\n") continue;
      proc.stdin.write("two");
      proc.stdin.end();
    }
    if (stdout === "ready\ngot two\n") receivedCount++;
  }
  // As in Node.js, the order is not certain: one in three on a busy machine. If the parent does not hold back, it is one in 15 at most.
  expect(receivedCount).toBe(10);
});

test("a piped stdin and a tty.ReadStream have the default highWaterMark of streams", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `require("stream").setDefaultHighWaterMark(false, 1234);
       console.log(process.stdin.readableHighWaterMark, new (require("tty").ReadStream)(0).readableHighWaterMark);
       process.exit(0);`,
    ],
    env: bunEnv,
    stdin: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("1234 1234\n");
  expect(exitCode).toBe(0);
});

describe("a stdin that stands in the middle of a file is read from there", () => {
  const file = "first line\nsecond line\nthird line";
  const printLines = (lines: string) =>
    `const lines = []; for await (const line of ${lines}) lines.push(line); process.stdout.write(lines.join("\\n"))`;
  const scripts = {
    "process.stdin": `process.stdin.pipe(process.stdout)`,
    "readline": printLines(`require("readline").createInterface({ input: process.stdin })`),
    "readFileSync(0)": `process.stdout.write(require("fs").readFileSync(0))`,
    "Bun.stdin.stream()": `for await (const chunk of Bun.stdin.stream()) process.stdout.write(chunk)`,
    "Bun.stdin.text()": `process.stdout.write(await Bun.stdin.text())`,
    "console": printLines("console"),
  };
  test.concurrent.each(Object.entries(scripts))("%s", async (name, script) => {
    using dir = tempDir("stdin-position", { "input.txt": file });
    const read = async (position: number) => {
      const fd = openSync(join(String(dir), "input.txt"), "r");
      try {
        if (position > 0) readSync(fd, Buffer.alloc(position));
        await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdin: fd, stderr: "inherit" });
        return await proc.stdout.text();
      } finally {
        closeSync(fd);
      }
    };
    const positions = [0, "first line\n".length, file.length];
    // On Windows, text() reads a file from its start, wherever the descriptor stands.
    const readsAll = isWindows && name === "Bun.stdin.text()";
    const expected = positions.map(position => (readsAll ? file : file.slice(position)));
    expect(await Promise.all(positions.map(read))).toEqual(expected);
  });
});
