import { dlopen, ptr } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { closeSync, existsSync, constants as fsConstants, openSync, readSync, renameSync, writeSync } from "fs";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, libcPathForDlopen, tempDir } from "harness";
import { constants } from "os";
import { join } from "path";
import { openFifo, untilReading, untilWatched } from "../io/fifo-helpers";

// Reading a Bun.file() backed by a file descriptor goes through
// ReadFile::open, which derives the expected size from fstat. That
// computation previously used @intCast to u52 guarded by a dead @truncate,
// so an abnormal fstat size could trip integerOutOfBounds. Triggering that
// directly requires fstat to report > 4.5 PB which is not achievable here,
// but these tests lock in the fd-backed ReadFile path that the fuzzer hit.
describe("Bun.file(fd) read", () => {
  async function withFd<T>(path: string, fn: (fd: number) => Promise<T>): Promise<T> {
    const fd = openSync(path, "r");
    try {
      return await fn(fd);
    } finally {
      closeSync(fd);
    }
  }

  test("text() and arrayBuffer() on a regular-file fd return file contents", async () => {
    using dir = tempDir("bun-file-fd-read", { "fd-read.txt": "hello from fd" });
    const path = join(String(dir), "fd-read.txt");

    // Each read needs a fresh fd because Bun.file(fd) does not own or rewind
    // the descriptor, and a completed read leaves it positioned at EOF.
    expect(await withFd(path, fd => Bun.file(fd).text())).toBe("hello from fd");

    const buf = await withFd(path, fd => Bun.file(fd).arrayBuffer());
    expect(new Uint8Array(buf)).toEqual(new TextEncoder().encode("hello from fd"));
  });

  test("slice() with an end beyond the real size reads the actual file contents", async () => {
    using dir = tempDir("bun-file-fd-read", { "fd-slice.txt": "0123456789" });
    const path = join(String(dir), "fd-slice.txt");

    // The expected size should come from fstat (10), not from the requested slice
    // end, so the initial buffer allocation stays small.
    expect(await withFd(path, fd => Bun.file(fd).slice(0, Number.MAX_SAFE_INTEGER).text())).toBe("0123456789");
    expect(await withFd(path, fd => Bun.file(fd).slice(2, 5).text())).toBe("234");
  });

  test("empty regular file via fd resolves with empty content", async () => {
    using dir = tempDir("bun-file-fd-read", { "fd-empty.txt": "" });
    const path = join(String(dir), "fd-empty.txt");

    expect(await withFd(path, fd => Bun.file(fd).text())).toBe("");
    expect((await withFd(path, fd => Bun.file(fd).arrayBuffer())).byteLength).toBe(0);
  });
});

test.skipIf(isWindows)("an empty slice of a pipe that nobody writes to resolves", async () => {
  using dir = tempDir("bun-file-fd-read", {});
  using fifo = openFifo(String(dir));
  expect(await Bun.file(fifo.reader).slice(0, 0).text()).toBe("");
});

test.skipIf(!isLinux || !existsSync("/dev/ptmx"))("an empty slice of a silent terminal resolves", async () => {
  expect(await Bun.file("/dev/ptmx").slice(0, 0).text()).toBe("");
});

test.skipIf(!isLinux)("an empty read of a FIFO by path stays open until its writer has written", async () => {
  using dir = tempDir("bun-file-fd-read", {});
  using fifo = openFifo(String(dir));
  const text = Bun.file(fifo.path).slice(0, 0).text();
  await untilWatched(fifo.reader);
  fifo.close(fifo.reader);
  expect(writeSync(fifo.writer, "x")).toBe(1);
  expect(await text).toBe("");
});

test.skipIf(isWindows)("a file that was empty and is a silent FIFO now reads as empty", async () => {
  using dir = tempDir("bun-file-fd-read", { file: "" });
  using fifo = openFifo(String(dir));
  const file = Bun.file(join(String(dir), "file"));
  expect(file.size).toBe(0);
  renameSync(fifo.path, file.name!);
  expect(await file.text()).toBe("");
});

const reads: Record<string, (file: Blob) => Promise<string>> = {
  "text()": file => file.text(),
  "for await (const chunk of stream())": async file => Buffer.concat(await Array.fromAsync(file.stream())).toString(),
  "new Response(file.stream())": file => new Response(file.stream()).text(),
  "new Response(file)": file => new Response(file).text(),
};
test.skipIf(isWindows).each(Object.entries(reads))(
  "%s: a file that is a FIFO now is read up to the size that it had",
  async (_, read) => {
    for (const before of ["", "1234"]) {
      using dir = tempDir("bun-file-fd-read", { file: before });
      using fifo = openFifo(String(dir));
      const file = Bun.file(join(String(dir), "file"));
      expect(file.size).toBe(before.length);
      renameSync(fifo.path, file.name!);
      writeSync(fifo.writer, "abcdefgh");
      expect(await read(file)).toBe("abcdefgh".slice(0, before.length));
    }
  },
);

test.skipIf(isWindows)("a read of a pipe waits again after each chunk", async () => {
  using dir = tempDir("bun-file-fd-read", {});
  using fifo = openFifo(String(dir));
  const text = Bun.file(fifo.reader).slice(0, 30).text();
  for (let i = 0; i < 30; i++) {
    // A writer that keeps up, and one that does not.
    await Bun.sleep(i % 4);
    writeSync(fifo.writer, "x");
  }
  expect(await text).toBe(Buffer.alloc(30, "x").toString());
});

// More than the thread that waits takes from the kernel at once.
describe.skipIf(isWindows).concurrent("300 reads wait", () => {
  async function run(script: string) {
    using dir = tempDir("bun-file-fd-read", {});
    const prelude = `
      import { openFifo, untilKqueueHas } from ${JSON.stringify(join(import.meta.dir, "..", "io", "fifo-helpers.ts"))};
      import { closeSync, constants, mkdirSync, openSync, writeSync } from "node:fs";
      const open = dir => (mkdirSync(dir), openFifo(dir));
      using shared = open("shared");
      const readers = Array.from({ length: 300 }, () => openSync(shared.path, constants.O_RDONLY | constants.O_NONBLOCK));
      // Behind the others on the pool, so most of them wait by then.
      const fence = () => Bun.file(${JSON.stringify(import.meta.path)}).text();
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", prelude + script],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test("and get ready together", async () => {
    const result = await run(`
      const texts = readers.map(fd => Bun.file(fd).slice(0, 1).text());
      await fence();
      writeSync(shared.writer, Buffer.alloc(300, "x"));
      console.log((await Promise.all(texts)).join("").length);
    `);
    expect(result).toEqual({ stdout: "300\n", stderr: "", exitCode: 0 });
  });

  test.each([false, true])("and are cancelled beside one that is not, fds closed: %p", async closed => {
    const result = await run(`
      using own = open("own");
      const graph = new Bun.ModuleGraph();
      for (const fd of readers) graph.run(() => void Bun.file(fd).text().catch(() => {}));
      for (const byte of "ab") {
        const text = Bun.file(own.reader).slice(0, 1).text();
        await fence();
        // close() never returns if another thread adds the fd to a kqueue meanwhile. The waker has an entry too.
        if (${isMacOS && closed} && byte === "a") await untilKqueueHas(readers.length + 2);
        if (${closed}) readers.splice(0).forEach(fd => closeSync(fd));
        if (byte === "a") graph.dispose();
        await fence();
        writeSync(own.writer, byte);
        console.log(await text);
      }
    `);
    expect(result).toEqual({ stdout: "a\nb\n", stderr: "", exitCode: 0 });
  });
});

describe.skipIf(!isLinux)("EPOLLERR while Bun.file(fd).text() waits for a socket", () => {
  const [AF_INET, SOCK_STREAM, SOCK_DGRAM, SOL_SOCKET, SO_TIMESTAMPING] = [2, 1, 2, 1, 37];
  const libc = () =>
    dlopen(libcPathForDlopen(), {
      socket: { args: ["i32", "i32", "i32"], returns: "i32" },
      setsockopt: { args: ["i32", "i32", "i32", "ptr", "u32"], returns: "i32" },
      connect: { args: ["i32", "ptr", "u32"], returns: "i32" },
      dup: { args: ["i32"], returns: "i32" },
      dup2: { args: ["i32", "i32"], returns: "i32" },
    }).symbols;
  const owned = (fd: number) => ({ fd, [Symbol.dispose]: () => closeSync(fd) });

  /** A socket that the event loop does not know. */
  function connectTo(port: number, type: number) {
    const fd = libc().socket(AF_INET, type, 0);
    const address = new Uint8Array([AF_INET, 0, port >> 8, port & 255, 127, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(libc().connect(fd, ptr(address), address.length)).toBe(0);
    return owned(fd);
  }

  // read() has nothing to report here, and epoll never stops reporting it.
  test("rejects when it stands for a message in the error queue", async () => {
    const peer = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
    try {
      using socket = connectTo(peer.port, SOCK_DGRAM);
      const timestampWhatIsSent = new Int32Array([(1 << 1) | (1 << 4)]);
      expect(libc().setsockopt(socket.fd, SOL_SOCKET, SO_TIMESTAMPING, ptr(timestampWhatIsSent), 4)).toBe(0);
      const text = Bun.file(socket.fd).text();
      await untilWatched(socket.fd);
      writeSync(socket.fd, "x");
      await expect(text).rejects.toMatchObject({ syscall: "epoll_ctl" });
    } finally {
      peer.close();
    }
  });

  test("leaves the pending error on the socket", async () => {
    const accepted = Promise.withResolvers<Bun.Socket>();
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: accepted.resolve, data() {} } });
    using socket = connectTo(server.port, SOCK_STREAM);
    const text = Bun.file(socket.fd).text();
    await untilWatched(socket.fd);
    (await accepted.promise).terminate();
    await expect(text).rejects.toMatchObject({ syscall: "epoll_ctl" });
    expect(() => readSync(socket.fd, Buffer.alloc(1))).toThrow(expect.objectContaining({ code: "ECONNRESET" }));
  });

  // A terminal that has hung up ends the read, and /dev/null is a character device too. The event
  // comes from a reset, which reports EPOLLERR and EPOLLHUP together. The close of a pty master
  // wakes the waiters before the hangup, so they can see EPOLLHUP alone, which is not an error.
  test("rejects when a character device has taken the number of the socket", async () => {
    const accepted = Promise.withResolvers<Bun.Socket>();
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: accepted.resolve, data() {} } });
    using socket = connectTo(server.port, SOCK_STREAM);
    const text = Bun.file(socket.fd).text();
    await untilWatched(socket.fd);
    // Keeps the socket open, and with it the entry that epoll has for the wait.
    using duplicate = owned(libc().dup(socket.fd));
    using other = owned(openSync("/dev/null", "r"));
    expect(libc().dup2(other.fd, socket.fd)).toBe(socket.fd);
    (await accepted.promise).terminate();
    expect(await text.catch(error => `rejected: ${error.syscall}`)).toBe("rejected: epoll_ctl");
  });
});

describe.skipIf(!isLinux || !existsSync("/dev/pts/ptmx"))("a terminal that hangs up", () => {
  const libc = () =>
    dlopen(libcPathForDlopen(), {
      unlockpt: { args: ["i32"], returns: "i32" },
      ptsname: { args: ["i32"], returns: "cstring" },
    }).symbols;

  function openTerminal() {
    const flags = fsConstants.O_RDWR | fsConstants.O_NOCTTY;
    const master = openSync("/dev/ptmx", flags);
    expect(libc().unlockpt(master)).toBe(0);
    const fd = openSync(String(libc().ptsname(master)), flags);
    return { fd, master, [Symbol.dispose]: () => closeSync(fd) };
  }

  test("ends the read that waits", async () => {
    const results = new Set<string>();
    for (let i = 0; i < 20; i++) {
      using terminal = openTerminal();
      writeSync(terminal.master, "typed\n");
      const text = Bun.file(terminal.fd).text();
      await untilWatched(terminal.fd);
      closeSync(terminal.master);
      results.add(await text.catch(error => `rejected: ${error.code}`));
    }
    expect([...results]).toEqual(["typed\n"]);
  });

  // Where read() fails with EIO from then on. On the other side it does so only for a moment, which the test above
  // can miss.
  test("ends a read of the side that a terminal emulator has", async () => {
    const terminal = openTerminal();
    try {
      const text = Bun.file(terminal.master).text();
      await untilWatched(terminal.master);
      writeSync(terminal.fd, "printed");
      closeSync(terminal.fd);
      expect(await text).toBe("printed");
    } finally {
      closeSync(terminal.master);
    }
  });

  // Both sides are open without O_NONBLOCK, as the terminal of a program is.
  test.each(["program", "terminal emulator"])("ends a stream of the side that the %s has", async side => {
    const terminal = openTerminal();
    const [fd, other] = side === "program" ? [terminal.fd, terminal.master] : [terminal.master, terminal.fd];
    using _ = { [Symbol.dispose]: () => closeSync(fd) };
    const reader = Bun.file(fd).stream().getReader();
    const first = reader.read();
    // A read() that waits would keep the timer from firing.
    await Bun.sleep(1);
    writeSync(other, "first\n");
    expect(new TextDecoder().decode((await first).value).trim()).toBe("first");
    const end = reader.read();
    closeSync(other);
    expect(await end).toEqual({ value: undefined, done: true });
  });

  // Both are told of a line, and one of them gets it. A read() of the other one would wait for the next line.
  test("is read by two programs, and both go on", async () => {
    using terminal = openTerminal();
    const start = () =>
      Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `process.stdin.on("data", () => console.log("still here"));
           console.log("ready");
           for await (const chunk of Bun.file(3).stream()) console.log("line");
           process.exit();`,
        ],
        env: bunEnv,
        stdio: ["pipe", "pipe", "inherit", terminal.fd],
        timeout: 15_000,
        killSignal: "SIGKILL",
      });
    await using one = start();
    await using other = start();
    const programs = [one, other];
    const said = programs.map(() => ({ ready: 0, line: 0, "still here": 0 }));
    let changed = Promise.withResolvers<void>();
    const reading = programs.map(async ({ stdout }, index) => {
      let rest = "";
      for await (const chunk of stdout.pipeThrough(new TextDecoderStream())) {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop()!;
        for (const line of lines) said[index][line as keyof (typeof said)[number]]++;
        changed.resolve();
      }
    });
    const exited = Promise.race(programs.map(({ exited }) => exited)).then(() => "exited");
    async function until(condition: () => boolean) {
      while (!condition()) {
        changed = Promise.withResolvers();
        if ((await Promise.race([changed.promise, exited])) === "exited") throw new Error("a program has stopped");
      }
    }

    await until(() => said.every(({ ready }) => ready === 1));
    let questions = 0;
    for (let line = 1; line <= 20; line++) {
      writeSync(terminal.master, "line\n");
      await until(() => said[0].line + said[1].line === line);
      for (let i = 0; i < 2; i++) {
        questions++;
        for (const { stdin } of programs) {
          stdin.write("?");
          stdin.flush();
        }
        await until(() => said.every(answers => answers["still here"] === questions));
      }
    }
    closeSync(terminal.master);
    expect(await Promise.all(programs.map(({ exited }) => exited))).toEqual([0, 0]);
    await Promise.all(reading);
  }, 30_000);

  test("gives a slice of its input as a stream", async () => {
    using terminal = openTerminal();
    writeSync(terminal.master, "typed\n");
    expect(await new Response(Bun.file(terminal.fd).slice(0, 3).stream()).text()).toBe("typ");
    closeSync(terminal.master);
  });

  /** Closes `fd` once: when the test does, or else at the end of its scope. */
  function owned(fd: number) {
    let open = true;
    const close = () => void (open && ((open = false), closeSync(fd)));
    return { fd, close, [Symbol.dispose]: close };
  }

  // On the side of the program, a read() that sleeps in the kernel when the terminal emulator closes fails with EIO
  // every time, also after the hangup.
  test("ends the read that is inside read()", async () => {
    const { dup, dup2 } = dlopen(libcPathForDlopen(), {
      dup: { args: ["i32"], returns: "i32" },
      dup2: { args: ["i32", "i32"], returns: "i32" },
    }).symbols;
    using dir = tempDir("bun-file-fd-read", {});
    using fifo = openFifo(String(dir));
    using terminal = openTerminal();
    using master = owned(terminal.master);
    writeSync(fifo.writer, "kept");
    const text = Bun.file(fifo.reader).text();
    await untilWatched(fifo.reader);
    // Keeps the pipe open, and with it the entry that epoll has for the wait. Its number is the terminal's now.
    using pipe = owned(dup(fifo.reader));
    expect(dup2(terminal.fd, fifo.reader)).toBe(fifo.reader);
    // The wait ends, and nothing asks the terminal if it has input.
    writeSync(fifo.writer, "x");
    await untilReading(fifo.reader);
    master.close();
    expect(await text.catch(error => `rejected: ${error.code}`)).toBe("kept");
  });

  // A program in the background that ignores SIGTTIN gets EIO from a read of its controlling terminal.
  test("does not end a read that fails with EIO on a terminal that is still there", async () => {
    using terminal = openTerminal();
    using master = owned(terminal.master);
    // With input, the read does not wait.
    writeSync(master.fd, "typed\n");
    const reader = `
      import { dlopen } from "bun:ffi";
      const { setpgid, signal } = dlopen(${JSON.stringify(libcPathForDlopen())}, {
        setpgid: { args: ["i32", "i32"], returns: "i32" },
        signal: { args: ["i32", "ptr"], returns: "ptr" },
      }).symbols;
      const SIGTTIN = 21, SIG_IGN = 1;
      // A process group of its own, which is not the one in the foreground of the terminal.
      if (setpgid(0, 0) !== 0) throw new Error("setpgid failed");
      signal(SIGTTIN, SIG_IGN);
      console.log(await Bun.stdin.text().then(JSON.stringify, error => "rejected: " + error.syscall + " " + error.code));
    `;
    // The leader of a session gets the terminal that it opens for its controlling terminal.
    const leader = `
      import { openSync } from "fs";
      const terminal = openSync(process.argv[1], "r+");
      const reader = Bun.spawn({ cmd: [process.execPath, "-e", ${JSON.stringify(reader)}], stdio: [terminal, "inherit", "inherit"] });
      process.exitCode = await reader.exited;
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", leader, String(libc().ptsname(master.fd))],
      env: bunEnv,
      detached: true,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "rejected: read EIO\n", stderr: "", exitCode: 0 });
  });
});

// Devices that never make a read() wait.
test.skipIf(isWindows).each([
  ["/dev/null", 0],
  ["/dev/zero", 200_000],
  ["/dev/urandom", 200_000],
])("a stream of a descriptor of %s gives %d bytes", async (path, size) => {
  const fd = openSync(path, "r");
  try {
    const stream = Bun.file(fd).slice(0, 200_000).stream();
    expect((await new Response(stream).bytes()).length).toBe(size);
  } finally {
    closeSync(fd);
  }
});

// epoll keeps the entry while the pipe is open elsewhere, and only the closed number could remove it.
test.skipIf(!isLinux)(
  "a pipe gets ready after the read that waited for it was cancelled and its fd closed",
  async () => {
    using dir = tempDir("bun-file-fd-read", {});
    const script = `
    import { openFifo, untilWatched } from ${JSON.stringify(join(import.meta.dir, "..", "io", "fifo-helpers.ts"))};
    import { mkdirSync, writeSync } from "node:fs";
    const open = dir => (mkdirSync(dir), openFifo(dir));
    // The thread that waits handles everything in order.
    async function fence(dir) {
      using fifo = open(dir);
      const text = Bun.file(fifo.reader).slice(0, 1).text();
      await untilWatched(fifo.reader);
      writeSync(fifo.writer, "y");
      console.log(await text);
    }

    const stale = Array.from({ length: 8 }, (_, i) => open("stale-" + i));
    await using holder = Bun.spawn({ cmd: ["cat"], stdio: ["pipe", "ignore", "ignore", ...stale.map(fifo => fifo.reader)] });
    const graph = new Bun.ModuleGraph();
    for (const fifo of stale) graph.run(() => void Bun.file(fifo.reader).text());
    for (const fifo of stale) await untilWatched(fifo.reader);
    for (const fifo of stale) fifo.close(fifo.reader);
    graph.dispose();
    await fence("cancelled");
    // Takes over the memory of the jobs.
    const junk = Array.from({ length: 1000 }, (_, i) => new Blob([Buffer.alloc(64 + (i % 60) * 16, 2)]));
    for (const fifo of stale) writeSync(fifo.writer, "x");
    await fence("reported");
  `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "y\ny\n", stderr: "", exitCode: 0 });
  },
);

const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");

// FUSE, /proc/kmsg and trace_pipe do this, and need root.
test.skipIf(!isLinux || !cc)("read() is called again after EAGAIN from a regular file", async () => {
  using dir = tempDir("bun-file-fd-read", { "file.txt": "hello" });
  const file = join(String(dir), "file.txt");
  const supervisor = join(String(dir), "fail-nth-read");
  const source = join(import.meta.dir, "..", "io", "fail-nth-read.c");
  await using compile = Bun.spawn({ cmd: [cc!, "-O0", "-o", supervisor, source], env: bunEnv, stderr: "inherit" });
  expect(await compile.exited).toBe(0);

  // The second read() is the one that finds the end of the file, so no bytes are lost.
  const failSecondRead = [supervisor, file, "2", String(constants.errno.EAGAIN), "--"];
  await using proc = Bun.spawn({
    cmd: [...failSecondRead, bunExe(), "-e", "console.log(await Bun.file(process.argv[1]).text())", file],
    // LeakSanitizer does not work under ptrace.
    env: {
      ...bunEnv,
      ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
      LSAN_OPTIONS: "detect_leaks=0",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("hello\n");
  expect(stderr).toContain("matched read() calls on target: 3\n");
  expect(exitCode).toBe(0);
});

test.skipIf(!isLinux)("a write that has waited ends while other jobs hold every pool thread", async () => {
  using dir = tempDir("bun-file-fd-read", {});
  const script = `
    import { fill, openFifo, untilWatched } from ${JSON.stringify(join(import.meta.dir, "..", "io", "fifo-helpers.ts"))};
    import { mkdirSync, openSync, read, readSync, writeSync } from "node:fs";
    const open = dir => (mkdirSync(dir), openFifo(dir));
    using full = open("full");
    using silent = open("silent");
    const [writer, reader] = [openSync(full.path, "w"), openSync(silent.path, "r")]; // They block.
    const buffer = Buffer.alloc(fill(full.writer));
    function take(length) {
      for (;;) {
        try {
          return readSync(full.reader, buffer, 0, length);
        } catch (e) {
          if (e.code !== "EAGAIN") throw e;
        }
      }
    }

    const file = Bun.file(writer);
    file.size;
    const written = Bun.write(file, new Blob([Buffer.alloc(buffer.length + 1)]));
    await untilWatched(writer);
    take(buffer.length);
    // The job is in write(), with one byte that does not fit.
    take(1);
    for (let i = 0; i < 8; i++) read(reader, Buffer.alloc(1), () => {});
    take(buffer.length);
    console.log((await written) - buffer.length);
    writeSync(silent.writer, "12345678");
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    cwd: String(dir),
    env: { ...bunEnv, UV_THREADPOOL_SIZE: "2" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
});
