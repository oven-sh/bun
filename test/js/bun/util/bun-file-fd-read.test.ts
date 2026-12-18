import { dlopen, ptr } from "bun:ffi";
import { describe, expect, test } from "bun:test";
import { closeSync, existsSync, constants as fsConstants, openSync, readSync, renameSync, writeSync } from "fs";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, libcPathForDlopen, tempDir } from "harness";
import { constants } from "os";
import { join } from "path";
import { openFifo, untilWatched } from "../io/fifo-helpers";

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

describe.concurrent("where a read of Bun.file(fd) starts", () => {
  const contents = "1234567890";
  const cmd = [bunExe(), "-e", "process.stdin.pipe(process.stdout)"];
  const env = bunEnv;
  const consumers: Record<string, (file: Blob, out: string) => Promise<string>> = {
    "text()": file => file.text(),
    "json()": async file => String(await file.json()),
    "bytes()": async file => Buffer.from(await file.bytes()).toString(),
    "arrayBuffer()": async file => Buffer.from(await file.arrayBuffer()).toString(),
    "stream()": async file => Buffer.concat(await Array.fromAsync(file.stream())).toString(),
    "Bun.write(path)": async (file, out) => {
      await Bun.write(out, file);
      return await Bun.file(out).text();
    },
    "Bun.spawn()": async file => {
      await using proc = Bun.spawn({ cmd, env, stdin: file, stderr: "inherit" });
      return await proc.stdout.text();
    },
    "Bun.spawnSync()": async file => Bun.spawnSync({ cmd, env, stdin: file, stderr: "inherit" }).stdout.toString(),
  };
  const sliceConsumers: typeof consumers = {
    ...consumers,
    ...Object.fromEntries(
      ["w", "a"].map(flags => [
        `Bun.write(fd), opened with "${flags}"`,
        async (file: Blob, out: string) => {
          const fd = openSync(out, flags);
          try {
            await Bun.write(Bun.file(fd), file);
          } finally {
            closeSync(fd);
          }
          return await Bun.file(out).text();
        },
      ]),
    ),
    "a FormData": async file => {
      const form = new FormData();
      form.append("file", file, "part.txt");
      const received = await new Response(form).formData();
      return await (received.get("file") as File).text();
    },
    "fetch()": async file => {
      await using server = Bun.serve({ port: 0, fetch: async req => new Response(await req.text()) });
      return await (await fetch(server.url, { method: "POST", body: file })).text();
    },
  };

  test.each(Object.entries(sliceConsumers))("%s: a slice has its own place, and moves nothing", async (_, read) => {
    using dir = tempDir("bun-file-fd-slice", { "in.txt": contents });
    const fd = openSync(join(String(dir), "in.txt"), "r");
    try {
      const next = Buffer.alloc(3);
      expect([readSync(fd, next), next.toString()]).toEqual([3, "123"]);
      const parts = [Bun.file(fd).slice(0, 4), Bun.file(fd).slice(5, 8)];
      const atOnce = await Promise.all(parts.map((part, i) => read(part, join(String(dir), `${i}.txt`))));
      expect(atOnce).toEqual(["1234", "678"]);
      expect([readSync(fd, next), next.toString()]).toEqual([3, "456"]);
    } finally {
      closeSync(fd);
    }
  });

  // Windows reads it from the start: see bun-file-windows.test.ts.
  test.skipIf(isWindows).each(["text()", "bytes()"])("%s: a whole file goes on from the position", async name => {
    using dir = tempDir("bun-file-fd-whole", { "in.txt": contents });
    const fd = openSync(join(String(dir), "in.txt"), "r");
    try {
      const next = Buffer.alloc(3);
      expect([readSync(fd, next), next.toString()]).toEqual([3, "123"]);
      expect(await consumers[name](Bun.file(fd), "")).toBe("4567890");
      expect(readSync(fd, next)).toBe(0);
      expect(await consumers[name](Bun.file(fd), "")).toBe("");
    } finally {
      closeSync(fd);
    }
  });

  const responses: Record<string, (file: Blob) => Response> = {
    "new Response(file)": file => new Response(file),
    "new Response(file.stream())": file => new Response(file.stream()),
    "new Response(response.body)": file => new Response(new Response(file).body),
    "response.clone()": file => new Response(file).clone(),
    "new Response(file.slice())": file => new Response(file.slice(2, 6)),
  };
  test.each(Object.entries(responses))("%s: a server sends the same for each request", async (name, respond) => {
    using dir = tempDir("bun-file-fd-serve", { "in.txt": contents });
    const fd = openSync(join(String(dir), "in.txt"), "r");
    try {
      const next = Buffer.alloc(3);
      expect([readSync(fd, next), next.toString()]).toEqual([3, "123"]);
      await using server = Bun.serve({ port: 0, fetch: () => respond(Bun.file(fd)) });
      const sent = name.includes("slice") ? contents.slice(2, 6) : contents;
      for (let i = 0; i < 2; i++) expect(await (await fetch(server.url)).text()).toBe(sent);
      expect([readSync(fd, next), next.toString()]).toEqual([3, "456"]);
    } finally {
      closeSync(fd);
    }
  });

  // Bun.write() cannot copy a pipe into a file on Linux, and reads a file that is stdin from its start on Windows.
  const fromPipe = Object.entries(consumers).filter(([name]) => name !== "Bun.write(path)");
  const pieces = [
    ...Object.entries(consumers)
      .filter(([name]) => !isWindows || name !== "Bun.write(path)")
      .map(([name, read]) => ["a file", name, read] as const),
    ...fromPipe.map(([name, read]) => ["a pipe", name, read] as const),
  ];
  test.each(pieces)("stdin from %s in two pieces, with %s", async (input, _, read) => {
    using dir = tempDir("bun-stdin-pieces", { "in.txt": contents });
    const script = `
      const cmd = ${JSON.stringify(cmd)}, env = process.env;
      const read = ${read};
      const first = await read(Bun.stdin.slice(0, 4), "0.txt");
      console.log(JSON.stringify([first, await read(Bun.file(0).slice(0, 3), "1.txt")]));
    `;
    const fd = openSync(join(String(dir), "in.txt"), "r");
    try {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env,
        cwd: String(dir),
        stdin: input === "a file" ? fd : "pipe",
        stderr: "inherit",
      });
      const { stdin } = proc;
      if (typeof stdin === "object") {
        stdin.write(contents);
        await stdin.end();
      }
      expect(await proc.stdout.json()).toEqual(["1234", "567"]);
    } finally {
      closeSync(fd);
    }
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
    // What read() returns in the moment between close() and the hangup.
    results.delete("rejected: EIO");
    expect([...results]).toEqual(["typed\n"]);
  });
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
