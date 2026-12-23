import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const { isWindows } = require("../../node/test/common");

async function toUtf8(out: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<string> {
  const stream = new TextDecoderStream();
  out.pipeTo(stream.writable);
  let result = "";
  for await (const chunk of stream.readable) {
    result += chunk;
  }
  return result;
}

describe("yes is killed", () => {
  test("Bun.spawn", async () => {
    const proc = Bun.spawn([bunExe(), "exec", "yes"], {
      maxBuffer: 256,
      killSignal: isWindows ? "SIGKILL" : "SIGHUP",
      stdio: ["pipe", "pipe", "pipe"],
    });
    await proc.exited;
    expect(proc.exitCode).toBe(null);
    expect(proc.signalCode).toBe(isWindows ? "SIGKILL" : "SIGHUP");
    const result = await toUtf8(proc.stdout);
    expect(result).toStartWith("y\n".repeat(128));
    const stderr = await toUtf8(proc.stderr);
    expect(stderr).toBe("");
  });

  test("Bun.spawnSync", () => {
    const proc = Bun.spawnSync([bunExe(), "exec", "yes"], {
      maxBuffer: 256,
      killSignal: isWindows ? "SIGKILL" : "SIGHUP",
      stdio: ["pipe", "pipe", "pipe"],
    });
    expect(proc.exitedDueToMaxBuffer).toBe(true);
    expect(proc.exitCode as number | null).toBe(null);
    expect(proc.signalCode).toBe(isWindows ? "SIGKILL" : "SIGHUP");
    const result = proc.stdout.toString("utf-8");
    expect(result).toStartWith("y\n".repeat(128));
    const stderr = proc.stderr.toString("utf-8");
    expect(stderr).toBe("");
  });
});

// The child records how long it ran. How long it takes to start and to be torn down is up to the machine.
test.each([
  ["Bun.spawn", "maxBuffer", { maxBuffer: 256 }, 100],
  ["Bun.spawn", "timeout", { timeout: 100 }, 200],
  ["Bun.spawnSync", "maxBuffer", { maxBuffer: 256 }, 100],
  ["Bun.spawnSync", "timeout", { timeout: 100 }, 200],
])("%s kills at once for %s", async (api, _, limit, window) => {
  using dir = tempDir("spawn-kills-at-once", { ran: "0" });
  const cmd = [
    bunExe(),
    "-e",
    `const fd = fs.openSync("ran", "r+");
     const start = Date.now();
     fs.writeSync(1, Buffer.alloc(257, "y"));
     for (;;) fs.writeSync(fd, String(Date.now() - start), 0);`,
  ];
  const options = { ...limit, cwd: String(dir), env: bunEnv, killSignal: "SIGKILL", stdout: "pipe" } as const;
  const proc = api === "Bun.spawn" ? Bun.spawn(cmd, options) : Bun.spawnSync(cmd, options);
  if ("exited" in proc) await proc.exited;
  expect(proc.signalCode).toBe("SIGKILL");
  // On a busy Windows Server a thread waits for up to 190 ms for each turn.
  expect(Number(readFileSync(join(String(dir), "ran"), "utf8"))).toBeLessThan(isWindows ? 500 : window);
});

describe("Bun.spawnSync kills a child that it is told to kill before it waits", () => {
  // sh is quick enough to have written by the time of the first read, in about one run of ten.
  test.skipIf(isWindows).each([
    ["stdout", ""],
    ["stderr", " >&2"],
  ])("%s is over maxBuffer at the first read", (_, redirect) => {
    for (let i = 0; i < 50; i++) {
      const { signalCode, exitedDueToMaxBuffer } = Bun.spawnSync(
        ["sh", "-c", `printf %04096d 0${redirect}; exec sleep 30`],
        { maxBuffer: 256, stdio: ["ignore", "pipe", "pipe"] },
      );
      expect({ signalCode, exitedDueToMaxBuffer }).toEqual({ signalCode: "SIGTERM", exitedDueToMaxBuffer: true });
    }
  });

  test("the signal is aborted while the options are read", () => {
    const controller = new AbortController();
    const { signalCode } = Bun.spawnSync([bunExe(), "-e", "setTimeout(() => {}, 30_000)"], {
      env: bunEnv,
      signal: controller.signal,
      get killSignal() {
        controller.abort();
        return "SIGKILL" as const;
      },
    });
    expect(signalCode).toBe("SIGKILL");
  });
});

describe("maxBuffer caps the buffer while the child is still writing", () => {
  const maxBuffer = 1024;
  // The result can only overshoot by the read that tripped the limit, and reads
  // are clamped to the remaining budget plus Node's 64 KB stdio read size. That
  // is the same bound Node gives spawnSync.
  const bound = maxBuffer + 64 * 1024;

  // The child traps SIGTERM so it outlives the maxBuffer kill and keeps
  // writing for as long as Bun keeps reading. On Windows SIGTERM maps to
  // TerminateProcess (untrappable), so the child dies; the cap assertion still
  // holds, it just doesn't exercise the "writer survives" path there.
  const firehose = `
    process.on("SIGTERM", () => {});
    const { writeSync } = require("fs");
    const chunk = Buffer.alloc(1024 * 1024, 97);
    for (let i = 0; i < 8; i++) {
      // Throws EPIPE once Bun has stopped reading.
      try { writeSync(1, chunk); } catch { break; }
    }
  `;

  test.concurrent("Bun.spawnSync", () => {
    const proc = Bun.spawnSync([bunExe(), "-e", firehose], {
      maxBuffer,
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(proc.exitedDueToMaxBuffer).toBe(true);
    // Above maxBuffer: the read that trips the limit is still buffered.
    expect(proc.stdout.length).toBeGreaterThan(maxBuffer);
    expect(proc.stdout.length).toBeLessThanOrEqual(bound);
    expect(proc.stderr.length).toBe(0);
  });

  test.concurrent("Bun.spawn", async () => {
    await using proc = Bun.spawn([bunExe(), "-e", firehose], {
      maxBuffer,
      stdio: ["ignore", "pipe", "pipe"],
    });
    await proc.exited;
    const stdout = await proc.stdout.bytes();
    expect(stdout.length).toBeGreaterThan(maxBuffer);
    expect(stdout.length).toBeLessThanOrEqual(bound);
  });
});

// Touching `proc.stdout`/`proc.stderr` hands the buffered reader to a
// `FileReader`; `maxBuffer` must still kill the child via the `MaxBuf` → `Subprocess`
// owner link (it does not go through the reader's parent vtable).
describe.each(["stdout", "stderr"] as const)("maxBuffer kills the process after .%s was accessed", fd => {
  // The child writes well past `maxBuffer` and then blocks forever. Without the
  // kill, `proc.exited` never resolves and the test times out.
  const firehose = `process.${fd}.write(Buffer.alloc(300000, 65).toString()); setInterval(() => {}, 1e9);`;
  const killSignal = isWindows ? "SIGKILL" : "SIGHUP";

  test.concurrent("Bun.spawn (getter before exit)", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", firehose],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      maxBuffer: 1000,
      killSignal,
    });
    const stream = proc[fd];
    expect(stream).toBeInstanceOf(ReadableStream);
    await proc.exited;
    expect({ exitCode: proc.exitCode, signalCode: proc.signalCode }).toEqual({
      exitCode: null,
      signalCode: killSignal,
    });
  });

  test.concurrent("Bun.spawn (stream consumed before exit)", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", firehose],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      maxBuffer: 1000,
      killSignal,
    });
    const [bytes] = await Promise.all([proc[fd].bytes(), proc.exited]);
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.length).toBeLessThanOrEqual(1000 + 64 * 1024);
    expect({ exitCode: proc.exitCode, signalCode: proc.signalCode }).toEqual({
      exitCode: null,
      signalCode: killSignal,
    });
  });
});

// `lazy: true` leaves a pipe unread until JS first reads it, and `maxBuffer`
// only counts the bytes that are read. A pipe whose `maxBuffer` sets a limit is
// read from the start, so the limit also holds for output that nothing reads.
describe.each(["stdout", "stderr"] as const)("maxBuffer kills the process with lazy: true and .%s unread", fd => {
  const killSignal = isWindows ? "SIGKILL" : "SIGHUP";
  const killed = { exitCode: null, signalCode: killSignal };
  // The child writes past `maxBuffer` and then waits. Without the kill it
  // outlives the test, which times out. It does not wait forever, so that a
  // failed run leaves no process behind.
  const spawnLazy = (bytes: number) =>
    Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.${fd}.write(Buffer.alloc(${bytes}, 65).toString()); setTimeout(() => {}, 30_000);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      lazy: true,
      maxBuffer: 1000,
      killSignal,
    });

  test.concurrent("Bun.spawn (nothing reads)", async () => {
    await using proc = spawnLazy(300000);
    await proc.exited;
    // A late reader still gets what was read up to the limit.
    const bytes = await proc[fd].bytes();
    expect(bytes.length).toBeGreaterThan(1000);
    expect(bytes.length).toBeLessThanOrEqual(1000 + 64 * 1024);
    expect({ exitCode: proc.exitCode, signalCode: proc.signalCode }).toEqual(killed);
  });

  test.concurrent("Bun.spawn (getter only)", async () => {
    await using proc = spawnLazy(300000);
    expect(proc[fd]).toBeInstanceOf(ReadableStream);
    await proc.exited;
    expect({ exitCode: proc.exitCode, signalCode: proc.signalCode }).toEqual(killed);
  });

  // All of the output fits in the pipe, so the child is not blocked on a write.
  test.concurrent("Bun.spawn (output smaller than the pipe)", async () => {
    await using proc = spawnLazy(2000);
    await proc.exited;
    expect({ exitCode: proc.exitCode, signalCode: proc.signalCode }).toEqual(killed);
  });
});

describe("lazy: true", () => {
  // More than a pipe holds, so the child ends only if the parent reads.
  const size = 4 * 1024 * 1024;
  const spawnLazy = (options: { maxBuffer?: number }) =>
    Bun.spawn({
      cmd: [bunExe(), "-e", `process.stdout.write(Buffer.alloc(${size}, 65).toString());`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      lazy: true,
      ...options,
    });

  test.concurrent.each([
    ["no maxBuffer", {}],
    ["maxBuffer: Infinity", { maxBuffer: Infinity }],
  ])("waits for the first read with %s, but not with a maxBuffer that sets a limit", async (_, unlimited) => {
    await using waiting = spawnLazy(unlimited);
    await using counted = spawnLazy({ maxBuffer: size * 2 });
    // `counted` is read from the start, so it ends with no reader.
    expect(await counted.exited).toBe(0);
    // `waiting` is blocked on its pipe, so a child that starts only now ends first.
    await using later = spawnLazy({ maxBuffer: size * 2 });
    const first = await Promise.race([waiting.exited.then(() => "waiting"), later.exited.then(() => "later")]);
    expect(first).toBe("later");
    const [waitingBytes, countedBytes] = await Promise.all([waiting.stdout.bytes(), counted.stdout.bytes()]);
    expect({ waiting: waitingBytes.length, counted: countedBytes.length }).toEqual({ waiting: size, counted: size });
    expect(await waiting.exited).toBe(0);
  });
});

// With a `maxBuffer` that sets a limit, `lazy: true` is read like `lazy: false`.
// So the same things keep the process alive, and the pipe is closed at its end.
describe.each([false, true])("Bun.spawn with a maxBuffer and lazy: %p", lazy => {
  // The child ends when the stdin that it inherits ends. It shares its stderr with the parent.
  const spawnParent = (afterSpawn: string, atChildEnd = "") =>
    Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const child = Bun.spawn({
          cmd: [process.execPath, "-e", ${JSON.stringify(`await Bun.stdin.text(); ${atChildEnd}`)}],
          stdin: "inherit",
          stdout: "pipe",
          stderr: "inherit",
          lazy: ${lazy},
          maxBuffer: 1000,
        });
        ${afterSpawn}
        process.on("exit", () => console.error("parent ended"));`,
      ],
      env: bunEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

  test.concurrent("unref() lets the process end before the child", async () => {
    await using parent = spawnParent("child.unref();");
    // The child still waits for the end of stdin, so the parent did not wait for the child.
    const exitCode = await parent.exited;
    parent.stdin.end();
    const [stdout, stderr] = await Promise.all([parent.stdout.text(), parent.stderr.text()]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "parent ended\n", exitCode: 0 });
  });

  test.concurrent("a stream that was taken keeps the process alive until its pipe closes", async () => {
    // The order of the two lines on the shared stderr shows which process ended first.
    await using parent = spawnParent("void child.stdout; child.unref();", 'console.error("child ended");');
    // The child can end at once. The parent still has to wait for the end of its pipe.
    parent.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([parent.stdout.text(), parent.stderr.text(), parent.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "child ended\nparent ended\n", exitCode: 0 });
  });

  test.concurrent.skipIf(isWindows)("a stream that was taken and never read releases its fd", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { fstatSync, readdirSync } = require("fs");
        // A "pipe" stdio is a socket. Other fds, which can close later than the pipe, are not counted.
        const isSocket = fd => {
          try {
            return fstatSync(Number(fd)).isSocket();
          } catch {
            return false;
          }
        };
        const openSockets = () =>
          readdirSync(process.platform === "darwin" ? "/dev/fd" : "/proc/self/fd").filter(isSocket).length;
        const before = openSockets();
        let counted = false;
        for (let i = 0; i < 20; i++) {
          const child = Bun.spawn({
            cmd: ["sh", "-c", "echo hi"],
            stdin: "ignore",
            stdout: "pipe",
            stderr: "ignore",
            lazy: ${lazy},
            maxBuffer: 1000,
          });
          counted ||= openSockets() > before;
          void child.stdout;
          await child.exited;
        }
        // A pipe can reach its end after the exit of its child.
        for (let i = 0; i < 200 && openSockets() > before; i++) await Bun.sleep(10);
        console.log(JSON.stringify({ counted, leaked: openSockets() - before }));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // One socket for each of the 20 spawns stays open when the end of its pipe is not read.
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: '{"counted":true,"leaked":0}\n', stderr: "", exitCode: 0 });
  });
});

describe("maxBuffer infinity does not limit the number of bytes", () => {
  const sample = "this is a long example string\n";
  const sample_repeat_count = 10000;
  test("Bun.spawn", async () => {
    const proc = Bun.spawn([bunExe(), "-e", `console.log(${JSON.stringify(sample)}.repeat(${sample_repeat_count}))`], {
      maxBuffer: Infinity,
    });
    await proc.exited;
    expect(proc.exitCode).toBe(0);
    const result = await toUtf8(proc.stdout);
    expect(result).toBe(sample.repeat(sample_repeat_count) + "\n");
  });

  test("Bun.spawnSync", () => {
    const proc = Bun.spawnSync(
      [bunExe(), "-e", `console.log(${JSON.stringify(sample)}.repeat(${sample_repeat_count}))`],
      {
        maxBuffer: Infinity,
      },
    );
    expect(proc.exitCode).toBe(0);
    const result = proc.stdout.toString("utf-8");
    expect(result).toBe(sample.repeat(sample_repeat_count) + "\n");
  });
});

describe("timeout kills the process", () => {
  test("Bun.spawn", async () => {
    const proc = Bun.spawn([bunExe(), "exec", "sleep 5"], {
      timeout: 100,
      killSignal: isWindows ? "SIGKILL" : "SIGHUP",
      stdio: ["pipe", "pipe", "pipe"],
    });
    await proc.exited;
    expect(proc.exitCode).toBe(null);
    expect(proc.signalCode).toBe(isWindows ? "SIGKILL" : "SIGHUP");
    const result = await toUtf8(proc.stdout);
    expect(result).toBe("");
    const stderr = await toUtf8(proc.stderr);
    expect(stderr).toBe("");
  });

  // A grandchild that inherited the pipe may still hold the write end after
  // Bun kills the child. Reading stdout/stderr after `proc.exited` must
  // deliver what was buffered instead of waiting for that grandchild to exit.
  describe.each([
    ["timeout", () => ({ timeout: 200 })],
    ["AbortSignal", () => ({ signal: AbortSignal.timeout(200) })],
  ] as const)("via %s", (_, opt) => {
    test.skipIf(isWindows)("Bun.spawn stdout does not hang when a grandchild outlives the kill", async () => {
      // `sh` spawns `sleep` before the stdout marker so the assertion proves a
      // grandchild holds the pipe's write end when the kill signal reaches `sh`.
      await using proc = Bun.spawn({
        cmd: ["sh", "-c", "sleep 60 & echo $! >&2; echo from-child; read _"],
        env: bunEnv,
        ...opt(),
        killSignal: "SIGTERM",
        stdio: ["pipe", "pipe", "pipe"],
      });
      await proc.exited;
      const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
      const grandchild = parseInt(stderr.trim(), 10);
      if (Number.isInteger(grandchild))
        try {
          process.kill(grandchild);
        } catch {}
      expect({ stdout, exitCode: proc.exitCode, signalCode: proc.signalCode }).toEqual({
        stdout: "from-child\n",
        exitCode: null,
        signalCode: "SIGTERM",
      });
      expect(stderr).toMatch(/^\d+\n$/);
    });
  });

  test("Bun.spawnSync", () => {
    const timeStart = Date.now();
    const proc = Bun.spawnSync([bunExe(), "exec", "sleep 5"], {
      timeout: 100,
      killSignal: isWindows ? "SIGKILL" : "SIGHUP",
      stdio: ["pipe", "pipe", "pipe"],
    });
    expect(proc.exitedDueToTimeout).toBe(true);
    expect(proc.exitCode as number | null).toBe(null);
    expect(proc.signalCode).toBe(isWindows ? "SIGKILL" : "SIGHUP");
    const timeEnd = Date.now();
    // The timeout deadline is CLOCK_MONOTONIC at nanosecond precision, so by the
    // time spawnSync returns at least 100ms have elapsed. Date.now() truncates to
    // whole milliseconds, so floor(end) - floor(start) can equal exactly 100.
    expect(timeEnd - timeStart).toBeGreaterThanOrEqual(100); // make sure it actually waits
    const result = proc.stdout.toString("utf-8");
    expect(result).toBe("");
    const stderr = proc.stderr.toString("utf-8");
    expect(stderr).toBe("");
  });
});

describe("timeout Infinity does not kill the process", () => {
  test("Bun.spawn", async () => {
    const timeStart = Date.now();
    const proc = Bun.spawn([bunExe(), "exec", "sleep 1"], {
      timeout: Infinity,
      killSignal: isWindows ? "SIGKILL" : "SIGHUP",
      stdio: ["pipe", "pipe", "pipe"],
    });
    await proc.exited;
    expect(proc.exitCode).toBe(0);
    const timeEnd = Date.now();
    expect(timeEnd - timeStart).toBeGreaterThan(1000); // make sure it actually waits
    const result = await toUtf8(proc.stdout);
    expect(result).toBe("");
    const stderr = await toUtf8(proc.stderr);
    expect(stderr).toBe("");
  });

  test("Bun.spawnSync", () => {
    const timeStart = Date.now();
    const proc = Bun.spawnSync([bunExe(), "exec", "sleep 1"], {
      timeout: Infinity,
      killSignal: isWindows ? "SIGKILL" : "SIGHUP",
      stdio: ["pipe", "pipe", "pipe"],
    });
    expect(proc.exitCode).toBe(0);
    const timeEnd = Date.now();
    expect(timeEnd - timeStart).toBeGreaterThan(1000); // make sure it actually waits
    const result = proc.stdout.toString("utf-8");
    expect(result).toBe("");
    const stderr = proc.stderr.toString("utf-8");
    expect(stderr).toBe("");
  });
});
