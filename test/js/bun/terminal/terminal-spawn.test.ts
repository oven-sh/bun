import { dlopen, FFIType, type Library } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isMusl, isWindows, tempDir } from "harness";
import fs from "node:fs";
import { join } from "node:path";

describe("Bun.Terminal output backpressure", () => {
  // ConPTY renders a screen, so only a POSIX PTY forwards the exact sequence of bytes.
  test.skipIf(isWindows)("pausing in data blocks the writer but leaves input live", async () => {
    using dir = tempDir("terminal-flow", { progress: "" });
    const progress = join(String(dir), "progress");
    const blocks = 256;
    const ready = Promise.withResolvers<void>();
    const eof = Promise.withResolvers<void>();
    const chunks: Uint8Array[] = [];
    let chunksBeforeSecondResume = 0;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const fs = require("node:fs");
        const fd = fs.openSync(${JSON.stringify(progress)}, "a");
        process.stdin.once("data", input => {
          fs.writeSync(fd, input);
          for (let i = 0; i < ${blocks}; i++) {
            const block = Buffer.alloc(4096, 65 + i % 26);
            for (let n = 0; n < block.length;) n += fs.writeSync(1, block.subarray(n));
            fs.writeSync(fd, ".");
          }
          process.exit(0);
        });
        fs.writeSync(1, ">");
        `,
      ],
      env: bunEnv,
      terminal: {
        data(term, data) {
          chunks.push(data);
          if (chunks.length === 1) {
            term.pause();
            ready.resolve();
          } else if (chunks.length === 2) {
            term.pause();
            setImmediate(() => {
              term.resume();
              chunksBeforeSecondResume = chunks.length;
            });
          }
        },
        exit() {
          ready.reject(new Error("PTY closed before the prompt"));
          eof.resolve();
        },
      },
    });
    await using terminal = proc.terminal!;
    expect(typeof terminal.pause).toBe("function");
    await ready.promise;
    terminal.pause();
    terminal.setRawMode(true);
    expect(terminal.write("g")).toBe(1);

    // A blocked write has no notification. Count completed writes over a bounded quiet window.
    const deadline = performance.now() + 3000;
    let size = 0;
    let changed = performance.now();
    while (!size || performance.now() - changed < 50) {
      expect(performance.now()).toBeLessThan(deadline);
      expect(proc.exitCode).toBeNull();
      const current = fs.statSync(progress).size;
      if (current !== size) {
        size = current;
        changed = performance.now();
      }
      await Bun.sleep(1);
    }
    expect(fs.readFileSync(progress, "utf8")[0]).toBe("g");
    expect(size).toBeLessThan(blocks / 2);
    expect(chunks).toHaveLength(1);
    terminal.resume();
    terminal.resume();
    expect(chunks).toHaveLength(1);
    await eof.promise;
    expect(chunksBeforeSecondResume).toBe(2);
    const expected = Array.from({ length: blocks }, (_, i) => Buffer.alloc(4096, 65 + (i % 26)));
    expect(Buffer.concat(chunks).equals(Buffer.concat([Buffer.from(">"), ...expected]))).toBe(true);
    expect(await proc.exited).toBe(0);
  });

  test.concurrent("resume delivers the child's tail asynchronously before PTY exit", async () => {
    using dir = tempDir("terminal-tail", {});
    const written = join(String(dir), "written");
    const tail = Promise.withResolvers<void>();
    const eof = Promise.withResolvers<void>();
    let sawTail = false;
    let output = "";
    let exits = 0;
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const fs = require("node:fs"); fs.writeSync(1, "TAIL"); fs.writeFileSync(${JSON.stringify(written)}, "");`,
      ],
      env: bunEnv,
      terminal: {
        data(term, data) {
          output += Buffer.from(data).toString();
          if (!sawTail && output.includes("TAIL")) {
            sawTail = true;
            term.pause();
            tail.resolve();
          }
        },
        exit() {
          exits++;
          tail.reject(new Error("PTY closed before the tail: " + output));
          eof.resolve();
        },
      },
    });
    await using terminal = proc.terminal!;
    terminal.pause();
    terminal.resume();
    terminal.pause();
    // On macOS the child itself may be waiting for the PTY to drain in exit().
    if (isLinux) {
      expect(await proc.exited).toBe(0);
    } else {
      const deadline = performance.now() + 3000;
      while (!fs.existsSync(written)) {
        expect(performance.now()).toBeLessThan(deadline);
        if (proc.exitCode !== null) expect(proc.exitCode).toBe(0);
        await Bun.sleep(1);
      }
    }
    expect(output).toBe("");
    expect(exits).toBe(0);
    terminal.resume();
    expect(output).toBe("");
    await tail.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(exits).toBe(0);
    terminal.resume();
    expect(exits).toBe(0);
    await eof.promise;
    expect(isWindows ? Bun.stripANSI(output).trim() : output).toBe("TAIL");
    expect(exits).toBe(1);
    expect(terminal.pause()).toBeUndefined();
    expect(terminal.resume()).toBeUndefined();
    expect(await proc.exited).toBe(0);
  });

  // An unreferenced timer runs only if the paused terminal still holds the loop open.
  const checkRef = 'setTimeout(() => { console.log("alive"); t.close(); }, 20).unref();';
  test.concurrent.each([
    ["close while paused", "t.pause(); t.close(); t.pause(); t.resume(); if (!t.closed) throw Error();", "exit\n"],
    ["dispose while paused", "t.pause(); await t[Symbol.asyncDispose](); console.log(t.closed);", "true\n"],
    [
      "dispose with a queued resume",
      "t.pause(); t.resume(); await t[Symbol.asyncDispose](); console.log(t.closed);",
      "true\n",
    ],
    ["unref before pause", "t.unref(); t.pause();", ""],
    ["unref while paused", "t.pause(); t.unref();", ""],
    ["pause keeps the default ref", "t.pause();" + checkRef, "alive\nexit\n"],
    ["ref while paused", "t.pause(); t.unref(); t.ref();" + checkRef, "alive\nexit\n"],
  ])("%s", async (_, script, expected) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `const t = new Bun.Terminal({ exit() { console.log("exit"); } }); ${script}`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 3000,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signal: proc.signalCode }).toEqual({
      stdout: expected,
      stderr: "",
      exitCode: 0,
      signal: null,
    });
  });
});

// Cross-platform Bun.Terminal + Bun.spawn integration tests that don't rely
// on POSIX-only behaviour (termios echo, SIGWINCH, cat/echo binaries). The
// remaining POSIX-specific coverage lives in terminal.test.ts.
describe("Bun.Terminal subprocess integration", () => {
  test("constructor creates a PTY", async () => {
    await using terminal = new Bun.Terminal({});
    expect(terminal.closed).toBe(false);
  });

  test("constructor with custom size", async () => {
    await using terminal = new Bun.Terminal({ cols: 120, rows: 40 });
    expect(terminal.closed).toBe(false);
  });

  test("write returns byte count", async () => {
    await using terminal = new Bun.Terminal({});
    expect(terminal.write("hello")).toBe(5);
    expect(terminal.write("")).toBe(0);
    expect(terminal.write(new TextEncoder().encode("abc"))).toBe(3);
  });

  // The streaming writer buffers whatever it can't flush synchronously, so
  // write() must report the full input as accepted. Before the fix it returned
  // the synchronously-flushed count (~12-14KB on a PTY), and a caller that
  // re-sent the "unwritten" tail duplicated stdin on the child. ConPTY injects
  // escape sequences into the byte stream so exact counting is POSIX-only.
  test.skipIf(isWindows)("write returns the full input length when the PTY buffer fills", async () => {
    const N = 128 * 1024;
    const childSrc = `
      let buf = Buffer.alloc(0);
      process.stdin.on("data", d => {
        buf = Buffer.concat([buf, d]);
        const idx = buf.indexOf(0);
        if (idx >= 0) {
          process.stdout.write("CHILD_READ " + idx + "\\n");
          process.exit(0);
        }
      });
      process.stdout.write("READY\\n");
    `;

    let output = "";
    let drainCount = 0;
    const ready = Promise.withResolvers<void>();
    const done = Promise.withResolvers<string>();
    const drained = Promise.withResolvers<void>();

    const proc = Bun.spawn({
      cmd: [bunExe(), "-e", childSrc],
      env: bunEnv,
      terminal: {
        data(_t, chunk) {
          output += new TextDecoder().decode(chunk);
          if (output.includes("READY")) ready.resolve();
          const m = output.match(/CHILD_READ (\d+)/);
          if (m) done.resolve(m[1]);
        },
        drain() {
          drainCount++;
          drained.resolve();
        },
        exit() {
          const err = new Error("terminal exit; output=" + JSON.stringify(output));
          ready.reject(err);
          done.reject(err);
          drained.reject(err);
        },
      },
    });
    const terminal = proc.terminal!;
    terminal.setRawMode(true);

    await ready.promise;

    // A single write that overflows the kernel PTY buffer: the writer accepts
    // everything (buffering the tail), so the return must be the input length.
    const payload = Buffer.alloc(N, 65);
    const r1 = terminal.write(payload);
    expect(r1).toBe(N);

    // Second write while the first is still buffered: must also return its own
    // input length (previously could include bytes drained from the first).
    const r2 = terminal.write(Buffer.alloc(64, 66));
    expect(r2).toBe(64);

    // Terminator so the child can report without a timeout.
    terminal.write(new Uint8Array([0]));

    // Child must receive exactly N + 64 bytes before the terminator.
    const childRead = Number(await done.promise);
    expect(childRead).toBe(N + 64);

    // Buffered data was drained to reach the child, so drain must have fired.
    await drained.promise;
    expect(drainCount).toBeGreaterThan(0);

    await proc.exited;
    terminal.close();
  });

  test("resize succeeds", async () => {
    await using terminal = new Bun.Terminal({ cols: 80, rows: 24 });
    expect(() => terminal.resize(100, 30)).not.toThrow();
    expect(() => terminal.resize(40, 10)).not.toThrow();
  });

  test("close marks terminal closed and write throws", () => {
    const terminal = new Bun.Terminal({});
    terminal.close();
    expect(terminal.closed).toBe(true);
    expect(() => terminal.write("x")).toThrow();
    expect(() => terminal.resize(10, 10)).toThrow();
  });

  test.skipIf(!isWindows)("termios flag accessors return 0 on Windows", async () => {
    await using terminal = new Bun.Terminal({});
    expect(terminal.inputFlags).toBe(0);
    expect(terminal.outputFlags).toBe(0);
    expect(terminal.localFlags).toBe(0);
    expect(terminal.controlFlags).toBe(0);
  });

  test("data callback receives output from spawned process", async () => {
    let output = "";
    let callbackTerminal: Bun.Terminal | undefined;
    const { promise, resolve } = Promise.withResolvers<void>();

    const terminal = new Bun.Terminal({
      cols: 80,
      rows: 24,
      data(term, chunk: Uint8Array) {
        callbackTerminal = term;
        output += new TextDecoder().decode(chunk);
        if (output.includes("hello-from-conpty")) resolve();
      },
    });

    const proc = Bun.spawn({
      cmd: [bunExe(), "-e", "console.log('hello-from-conpty')"],
      env: bunEnv,
      terminal,
    });

    await promise;
    await proc.exited;
    terminal.close();

    expect(callbackTerminal).toBe(terminal);
    expect(output).toContain("hello-from-conpty");
  });

  test("subprocess sees a TTY on stdout", async () => {
    let output = "";
    const { promise, resolve } = Promise.withResolvers<void>();

    const terminal = new Bun.Terminal({
      cols: 80,
      rows: 24,
      data(_term, chunk: Uint8Array) {
        output += new TextDecoder().decode(chunk);
        if (output.includes("isTTY=")) resolve();
      },
    });

    const proc = Bun.spawn({
      cmd: [bunExe(), "-e", "process.stdout.write('isTTY=' + process.stdout.isTTY)"],
      env: bunEnv,
      terminal,
    });

    await promise;
    await proc.exited;
    terminal.close();

    expect(output).toContain("isTTY=true");
  });

  test("Bun.spawn with inline terminal option", async () => {
    let output = "";
    const { promise, resolve } = Promise.withResolvers<void>();

    const proc = Bun.spawn({
      cmd: [bunExe(), "-e", "console.log('inline-terminal')"],
      env: bunEnv,
      terminal: {
        cols: 80,
        rows: 24,
        data(_term, chunk: Uint8Array) {
          output += new TextDecoder().decode(chunk);
          if (output.includes("inline-terminal")) resolve();
        },
      },
    });

    expect(proc.terminal).toBeDefined();
    expect(proc.stdin).toBeNull();
    expect(proc.stdout).toBeNull();
    expect(proc.stderr).toBeNull();

    await promise;
    await proc.exited;
    proc.terminal?.close();

    expect(output).toContain("inline-terminal");
  });

  test("terminal.write reaches subprocess stdin", async () => {
    let output = "";
    const { promise, resolve } = Promise.withResolvers<void>();

    const terminal = new Bun.Terminal({
      cols: 80,
      rows: 24,
      data(_term, chunk: Uint8Array) {
        output += new TextDecoder().decode(chunk);
        if (output.includes("ECHO:abc")) resolve();
      },
    });

    const proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.stdin.setEncoding('utf8');
         process.stdin.on('data', d => { process.stdout.write('ECHO:' + d); process.exit(0); });`,
      ],
      env: bunEnv,
      terminal,
    });

    terminal.write("abc\r");
    await promise;
    await proc.exited;
    terminal.close();

    expect(output).toContain("ECHO:abc");
  });

  test("subprocess sees correct terminal dimensions", async () => {
    let output = "";
    const { promise, resolve } = Promise.withResolvers<void>();

    const terminal = new Bun.Terminal({
      cols: 123,
      rows: 45,
      data(_term, chunk: Uint8Array) {
        output += new TextDecoder().decode(chunk);
        if (output.includes("cols=")) resolve();
      },
    });

    const proc = Bun.spawn({
      cmd: [bunExe(), "-e", "process.stdout.write('cols=' + process.stdout.columns + ' rows=' + process.stdout.rows)"],
      env: bunEnv,
      terminal,
    });

    await promise;
    await proc.exited;
    terminal.close();

    expect(output).toContain("cols=123");
    expect(output).toContain("rows=45");
  });

  test("exit callback fires after close", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const terminal = new Bun.Terminal({
      exit() {
        resolve();
      },
    });
    terminal.close();
    await promise;
  });

  test("can create and close many terminals", () => {
    for (let i = 0; i < 20; i++) {
      const t = new Bun.Terminal({ cols: 80, rows: 24 });
      t.close();
      expect(t.closed).toBe(true);
    }
  });

  // termios c_lflag bit layout is platform-specific. These match sys/termios.h:
  // Linux uses the "System V" layout; Darwin/BSD share the "4.3BSD" layout.
  const ICANON = process.platform === "darwin" ? 0x100 : 0x2;
  const ECHO = 0x8; // same on both

  // Regression: a Bun pipeline producer (stdout is a pipe, stdin/stderr are
  // TTYs) that never calls setRawMode must not write its startup termios
  // snapshot back to the terminal device at exit. The bug scenario is
  // literally `bun foo.js | less`: termios is a property of the /dev/pts/*
  // device, not the fd, so restoring here clobbers raw mode set on the same
  // device by the downstream consumer. See #29592.
  //
  // openpty via bun:ffi so we can wire stdin/stderr to the slave but keep
  // stdout as a pipe — exactly the `bun foo.js | less` shape that triggers
  // the bug.
  //
  //   glibc: openpty in libutil.so.1, termios in libc.so.6.
  //   musl:  everything in libc.musl-{x86_64,aarch64}.so.1.
  //   macOS: everything in libc.dylib; tcflag_t is `unsigned long` (8 bytes
  //          on LP64), so c_lflag sits at offset 24 instead of 12. The flag
  //          bits all fit in the low u32 on both platforms, so reading a
  //          u32 at the right offset round-trips cleanly.
  test.skipIf(isWindows)("pipeline producer exit does not clobber raw mode on shared tty device", async () => {
    const LFLAG_OFFSET = process.platform === "darwin" ? 24 : 12;

    const openptyDecl = {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    } as const;
    const termiosDecls = {
      tcgetattr: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
      tcsetattr: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
      close: { args: [FFIType.i32], returns: FFIType.i32 },
    } as const;

    // Musl and macOS both keep openpty + termios in a single libc. Only
    // glibc splits openpty out into libutil.
    const lib =
      process.platform === "darwin"
        ? dlopen("libc.dylib", { openpty: openptyDecl, ...termiosDecls })
        : isMusl
          ? dlopen(process.arch === "arm64" ? "libc.musl-aarch64.so.1" : "libc.musl-x86_64.so.1", {
              openpty: openptyDecl,
              ...termiosDecls,
            })
          : dlopen("libutil.so.1", { openpty: openptyDecl });
    const libc: Library<typeof termiosDecls> =
      process.platform === "darwin" || isMusl ? (lib as any) : dlopen("libc.so.6", termiosDecls);

    const masterBuf = new Int32Array(1);
    const slaveBuf = new Int32Array(1);
    expect(lib.symbols.openpty(masterBuf, slaveBuf, null, null, null)).toBe(0);
    const master = masterBuf[0];
    const slave = slaveBuf[0];

    // termios struct size:
    //   Linux  = 60 (4× u32 flags + u8 c_line + 32 cc + 3 pad + 2× u32 speed)
    //   Darwin = 72 (4× u64 flags + 20 cc + pad + 2× u64 speed)
    // 128 is generous on both platforms.
    const termiosBuf = new Uint8Array(128);

    function getLflag(): number {
      expect(libc.symbols.tcgetattr(master, termiosBuf)).toBe(0);
      return new DataView(termiosBuf.buffer).getUint32(LFLAG_OFFSET, true);
    }

    function setLflag(value: number) {
      expect(libc.symbols.tcgetattr(master, termiosBuf)).toBe(0);
      new DataView(termiosBuf.buffer).setUint32(LFLAG_OFFSET, value, true);
      expect(libc.symbols.tcsetattr(master, 0, termiosBuf)).toBe(0);
    }

    try {
      // Assert the PTY starts cooked so the test can't pass vacuously.
      expect(getLflag() & ICANON).not.toBe(0);
      expect(getLflag() & ECHO).not.toBe(0);

      const proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          // Child: stdout is a pipe (pipeline producer), stdin/stderr are
          // the PTY slave. Writes READY to stdout, then blocks on stdin
          // until the parent flips termios and tells us to exit.
          `process.stdout.write("READY\\n"); process.stdin.once("data", () => process.exit(0));`,
        ],
        env: bunEnv,
        stdin: slave,
        stdout: "pipe",
        stderr: slave,
      });

      // Wait for READY so we know the child is up and has finished
      // `bun_initialize_process` (the termios snapshot).
      const decoder = new TextDecoder();
      let buffer = "";
      const reader = proc.stdout.getReader();
      while (!buffer.includes("READY")) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
      reader.releaseLock();

      // Simulate `less` flipping the shared device to raw mode.
      setLflag(getLflag() & ~(ICANON | ECHO));
      expect(getLflag() & ICANON).toBe(0);
      expect(getLflag() & ECHO).toBe(0);

      // Release the child.
      fs.writeSync(master, "\n");
      const exitCode = await proc.exited;

      // Termios bits first: these are the regression.
      expect(getLflag() & ICANON).toBe(0);
      expect(getLflag() & ECHO).toBe(0);
      expect(exitCode).toBe(0);
    } finally {
      libc.symbols.close(master);
      libc.symbols.close(slave);
    }
  });

  // Companion: an interactive-wrapper case (stdout IS a TTY, like `bun run
  // vim` where the child may have taken termios raw and crashed) keeps the
  // unconditional restore. That's the `bun_restore_stdio` branch the
  // pipeline-producer gate does not apply to: after the child exits, the
  // parent's startup snapshot is written back so the shell comes back cooked.
  test.skipIf(isWindows)("interactive wrapper (stdout tty) restores cooked termios on child exit", async () => {
    const ready = Promise.withResolvers<void>();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawReady = false;
    await using terminal = new Bun.Terminal({
      data(_, chunk: Uint8Array) {
        if (sawReady) return;
        buffer += decoder.decode(chunk, { stream: true });
        if (buffer.includes("READY")) {
          sawReady = true;
          ready.resolve();
        }
      },
    });

    expect(terminal.localFlags & ICANON).not.toBe(0);
    expect(terminal.localFlags & ECHO).not.toBe(0);

    const proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        // Interactive wrapper: all three stdio are the PTY. The child
        // itself does not call setRawMode — but we flip termios from the
        // parent before the child exits, to simulate a TUI that set raw
        // mode via FFI/ioctl rather than through Bun__ttySetMode.
        `process.stdout.write("READY\\n"); process.stdin.once("data", () => process.exit(0));`,
      ],
      env: bunEnv,
      terminal,
    });

    await ready.promise;

    // Child took termios raw externally (simulated by the parent here).
    terminal.localFlags = terminal.localFlags & ~(ICANON | ECHO);
    expect(terminal.localFlags & ICANON).toBe(0);
    expect(terminal.localFlags & ECHO).toBe(0);

    terminal.write("\n");
    const exitCode = await proc.exited;

    // Because stdout is a TTY (interactive wrapper, not a pipeline
    // producer), bun_restore_stdio keeps the unconditional restore and
    // writes the cooked startup snapshot back. This matches the pre-PR
    // safety net for `bun run <tui>` after the TUI crashes.
    expect(terminal.localFlags & ICANON).not.toBe(0);
    expect(terminal.localFlags & ECHO).not.toBe(0);
    expect(exitCode).toBe(0);
  });

  // Companion to the regression test above: setRawMode still has its own
  // restore path via uv_tty_reset_mode's atexit hook. A child that actually
  // modifies termios must leave the device in its pre-setRawMode state.
  //
  // Handshake with the child across its entire lifetime so the assertions
  // distinguish the three cases we care about:
  //   1. child wrote raw → assert cooked before, raw while live, cooked after
  //   2. setRawMode became a no-op → "raw while live" assertion fails
  //   3. our bookkeeping skipped the restore → "cooked after" assertion fails
  test.skipIf(isWindows)("child that called setRawMode restores termios on exit", async () => {
    const raw = Promise.withResolvers<void>();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawRaw = false;
    await using terminal = new Bun.Terminal({
      data(_, chunk: Uint8Array) {
        if (sawRaw) return;
        buffer += decoder.decode(chunk, { stream: true });
        if (buffer.includes("RAW")) {
          sawRaw = true;
          raw.resolve();
        }
      },
    });

    expect(terminal.localFlags & ICANON).not.toBe(0);
    expect(terminal.localFlags & ECHO).not.toBe(0);

    // Child enters raw mode, announces it, then blocks on stdin so the
    // parent can observe termios state while the child is still alive.
    const proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.stdin.setRawMode(true); process.stdout.write("RAW\\n"); process.stdin.once("data", () => process.exit(0));`,
      ],
      env: bunEnv,
      terminal,
    });

    await raw.promise;
    expect(terminal.localFlags & ICANON).toBe(0);
    expect(terminal.localFlags & ECHO).toBe(0);

    terminal.write("\n");
    const exitCode = await proc.exited;
    expect(terminal.localFlags & ICANON).not.toBe(0);
    expect(terminal.localFlags & ECHO).not.toBe(0);
    expect(exitCode).toBe(0);
  });

  // A line read blocks a thread in ReadConsoleW and can outlive the stream
  // that started it. The child cancels the stream, fills the heap with
  // ArrayBuffer probes and reports any mutation.
  test.skipIf(!isWindows)("cancelling a parked console stdin read does not corrupt the heap", async () => {
    using dir = tempDir("conpty-stdin-read-cancel", {
      "child-fixture.ts": `
        const reader = Bun.stdin.stream().getReader();
        // Warm-up round-trip: arm a cooked-mode console line read and await
        // the line the parent writes once it sees CHILD-READY. Resolving
        // proves the whole line-read machinery (worker thread
        // included) works end to end before cancellation is tested.
        const warmup = reader.read();
        console.log("CHILD-READY");
        await warmup;
        // Arm the read under test; no more input arrives, so the
        // worker parks.
        reader.read().catch(() => {});
        // The park itself is unobservable from JS; there is no condition to
        // await. With the machinery proven warm above, a short delay makes
        // it overwhelmingly likely the worker is waiting for input. If it
        // is not yet, cancellation traps the read before any write and the
        // run is vacuous rather than wrong.
        await Bun.sleep(150);
        await reader.cancel();
        // Immediately adopt the 8 KiB block the buggy teardown just freed;
        // mimalloc serves freshly freed blocks of a size class first.
        const probes: Uint8Array[] = [];
        for (let i = 0; i < 32; i++) {
          const probe = new Uint8Array(new ArrayBuffer(8192));
          probe.fill(0xaa);
          probes.push(probe);
        }
        // Bounded window for the cancelled console read's late write to land.
        const deadline = Date.now() + 600;
        let corrupted = false;
        while (Date.now() < deadline && !corrupted) {
          for (const probe of probes) {
            for (let i = 0; i < 64; i++) {
              if (probe[i] !== 0xaa) corrupted = true;
            }
          }
          Bun.gc(true);
          await Bun.sleep(20);
        }
        console.log(corrupted ? "PROBE-CORRUPTED" : "PROBE-CLEAN");
        process.exit(corrupted ? 42 : 0);
      `,
    });

    const ready = Promise.withResolvers<void>();
    const probeReported = Promise.withResolvers<void>();
    const decoder = new TextDecoder();
    let output = "";
    await using terminal = new Bun.Terminal({
      data(_, chunk: Uint8Array) {
        output += decoder.decode(chunk, { stream: true });
        if (output.includes("CHILD-READY")) ready.resolve();
        if (output.includes("PROBE-")) probeReported.resolve();
      },
    });

    const proc = Bun.spawn({
      cmd: [bunExe(), "child-fixture.ts"],
      env: bunEnv,
      cwd: String(dir),
      terminal,
    });
    // Fail fast with the child's output if it dies before the handshake.
    proc.exited.then(code => ready.reject(new Error(`child exited before handshake: ${code}\n${output}`)));

    await ready.promise;
    terminal.write("warmup\r");

    const exitCode = await proc.exited;
    // The exit IOCP and the final ConPTY pipe-data IOCP are independent, so
    // the verdict line can arrive after proc.exited resolves. The child
    // prints PROBE-* before exit(0)/exit(42) on both paths, so the marker is
    // guaranteed to arrive for those codes; on any other exit (crash) the
    // marker may never come, so don't wait for it.
    if (exitCode === 0 || exitCode === 42) await probeReported.promise;
    expect(output).toContain("PROBE-CLEAN");
    expect(output).not.toContain("PROBE-CORRUPTED");
    expect(exitCode).toBe(0);
  });
});
