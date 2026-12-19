import { describe, expect, it } from "bun:test";
import {
  bunEnv,
  bunExe,
  bunRun,
  emptyProcessMaxRSS,
  isASAN,
  isDebug,
  isLinux,
  isMusl,
  isPosix,
  isRoot,
  isWindows,
  runFixtureMaxRSS,
  tempDir,
} from "harness";
import { totalmem } from "os";
import { join } from "path";
describe("spawnSync", () => {
  it("should throw a RangeError if timeout is less than 0", () => {
    expect(() =>
      Bun.spawnSync({
        cmd: [bunExe()],
        env: bunEnv,
        timeout: -1,
      }),
    ).toThrowErrorMatchingInlineSnapshot(
      `"The value of "timeout" is out of range. It must be >= 0 and <= 9007199254740991. Received -1"`,
    );
  });

  for (const ioOption of ["ignore", "pipe", "inherit"] as const) {
    it(`should not set a timeout if timeout is 0 and ${ioOption} is used for stdout`, () => {
      const start = performance.now();
      const result = Bun.spawnSync({
        cmd: [bunExe(), "-e", "setTimeout(() => {}, 5)"],
        env: bunEnv,
        stdin: "ignore",
        stdout: ioOption,
        stderr: ioOption,
        timeout: 0,
        maxBuffer: 0,
      });
      const end = performance.now();
      expect(end - start).toBeLessThan(1000);
      expect(!!result.exitedDueToTimeout).toBe(false);
      expect(result.exitCode).toBe(0);
    });
  }

  it.each([2 ** 31, 2 ** 32 + 1])("a timeout of %d ms does not expire immediately", timeout => {
    const result = Bun.spawnSync({ cmd: [bunExe(), "-e", "setTimeout(() => {}, 5)"], env: bunEnv, timeout });
    expect(result.exitedDueToTimeout).toBe(false);
    expect(result.exitCode).toBe(0);
  });

  // https://github.com/oven-sh/bun/issues/33932
  // Windows-only: it runs cmd.exe.
  it.skipIf(!isWindows)("timeout is measured from the current call, not from the previous spawnSync", async () => {
    const echo = (s: string) => ["cmd", "/c", `echo ${s}`];
    // Populate the cached isolated event loop, then leave it idle
    // for longer than the next call's timeout.
    const first = Bun.spawnSync({ cmd: echo("first"), stdout: "pipe", stderr: "pipe" });
    expect(first.exitCode).toBe(0);

    await Bun.sleep(2000);

    const result = Bun.spawnSync({ cmd: echo("ok"), stdout: "pipe", stderr: "pipe", timeout: 1500 });
    expect({
      stdout: result.stdout.toString().trim(),
      exitedDueToTimeout: result.exitedDueToTimeout,
      exitCode: result.exitCode,
    }).toEqual({ stdout: "ok", exitedDueToTimeout: false, exitCode: 0 });
  });

  it.skipIf(process.platform !== "linux")("should use memfd when possible", async () => {
    expect(await bunRun(join(import.meta.dir, "spawnSync-memfd-fixture.ts"))).toSpawn();
  });

  it("should use spawnSync optimizations when possible", async () => {
    expect(await bunRun(join(import.meta.dir, "spawnSync-counters-fixture.ts"))).toSpawn();
  });

  describe.skipIf(!isPosix)("drains piped stdio to EOF after the direct child exits", () => {
    // Grandchild inherits the pipe and writes after the direct child has exited.
    const sh = (fd: number) => [
      "/bin/sh",
      "-c",
      `printf A >&${fd}; ( sleep 0.3; printf B >&${fd}; sleep 0.1; printf C >&${fd} ) & exit 0`,
    ];
    for (const maxBuffer of [undefined, 1024 * 1024]) {
      it(`stdout (maxBuffer=${maxBuffer})`, () => {
        const { stdout, exitCode } = Bun.spawnSync({
          cmd: sh(1),
          stdio: ["ignore", "pipe", "ignore"],
          maxBuffer,
        });
        expect({ stdout: stdout.toString(), exitCode }).toEqual({ stdout: "ABC", exitCode: 0 });
      });
      it(`stderr (maxBuffer=${maxBuffer})`, () => {
        const { stderr, exitCode } = Bun.spawnSync({
          cmd: sh(2),
          stdio: ["ignore", "ignore", "pipe"],
          maxBuffer,
        });
        expect({ stderr: stderr.toString(), exitCode }).toEqual({ stderr: "ABC", exitCode: 0 });
      });
    }

    it("timeout still bounds the wait when a grandchild never closes the pipe", () => {
      const { stdout, exitedDueToTimeout } = Bun.spawnSync({
        cmd: ["/bin/sh", "-c", "printf A; sleep 5 & exit 0"],
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 500,
      });
      // The grandchild holds the pipe open and writes nothing; timeout must fire.
      expect({ stdout: stdout.toString(), exitedDueToTimeout }).toEqual({ stdout: "A", exitedDueToTimeout: true });
    });
  });

  // The result object is created from native code. It used to get a structure
  // with zero inline capacity, which trips ASSERT(hasInlineStorage()) in JSC's
  // object spread fast path on debug builds.
  it("result object can be spread", async () => {
    const fixture = `
      const result = Bun.spawnSync({ cmd: [process.execPath, "--version"] });
      const copy = { ...result };
      console.log(JSON.stringify({ success: copy.success, exitCode: copy.exitCode, pid: copy.pid === result.pid }));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: '{"success":true,"exitCode":0,"pid":true}',
      stderr: "",
      exitCode: 0,
    });
  });
});

// A Buffer holds at most kMaxLength (2^32) bytes. spawnSync hands the captured
// output to JSC without a copy, and a larger output used to kill the process at
// that hand-off instead of throwing the RangeError an allocation of that size
// throws. An output of exactly 2^32 bytes used to die in a length cast on the
// same path. Each case makes the child hold 4 GiB of zeros (the read buffer
// doubles to 8 GiB on the way), so the cases run one at a time, in a child
// process, with a long timeout, and only on machines with room.
describe.skipIf(!isPosix || totalmem() < 16 * 1024 ** 3)("spawnSync output at the Buffer length limit", () => {
  async function captureZeros(size: number) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        let result;
        try {
          const { stdout, exitCode } = Bun.spawnSync({
            cmd: ["head", "-c", ${JSON.stringify(String(size))}, "/dev/zero"],
            stdout: "pipe",
            stderr: "pipe",
          });
          result = { isBuffer: Buffer.isBuffer(stdout), length: stdout.length, exitCode };
        } catch (e) {
          result = { isRangeError: e instanceof RangeError, message: e.message };
        }
        console.log(JSON.stringify(result));
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { result: JSON.parse(stdout.trim() || "null"), stderr, exitCode, signalCode: proc.signalCode };
  }

  it("an output of 2^32 + 1 bytes throws the RangeError that new ArrayBuffer(2 ** 32 + 1) throws", async () => {
    expect(await captureZeros(2 ** 32 + 1)).toEqual({
      result: { isRangeError: true, message: "Out of memory" },
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  }, 120_000);

  it("an output of exactly 2^32 bytes is returned whole", async () => {
    expect(await captureZeros(2 ** 32)).toEqual({
      result: { isBuffer: true, length: 2 ** 32, exitCode: 0 },
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  }, 120_000);
});

it("a test timeout doesn't kill the child of a spawnSync running in a Worker", async () => {
  // The child is told to stop right after the deadline and then sleeps 200 ms, so a signal sent at the deadline
  // would kill it first.
  const untilStopped = `
    for (let i = 0; i < 2000 && !require("node:fs").existsSync("stop"); i++) Bun.sleepSync(5);
    Bun.sleepSync(200);
  `;
  using dir = tempDir("spawnsync-worker-test-timeout", {
    "timeout.test.ts": `
      import { afterAll, expect, test } from "bun:test";
      import { writeFileSync } from "node:fs";

      const worker = new Worker(new URL("worker.ts", import.meta.url).href);
      afterAll(() => worker.terminate());
      const ended = new Promise(resolve => {
        worker.onmessage = event => resolve(event.data);
      });

      test("times out", async () => {
        await new Promise(() => {});
      }, 1000);

      test("the worker's child exited on its own", async () => {
        writeFileSync("stop", "");
        expect(await ended).toEqual({ exitCode: 0, signalCode: null });
      });
    `,
    // With a pipe, spawnSync waits in its own event loop, which checks bun:test's deadlines.
    "worker.ts": `
      const { exitCode, signalCode = null } = Bun.spawnSync({
        cmd: [process.execPath, "-e", ${JSON.stringify(untilStopped)}],
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
      });
      postMessage({ exitCode, signalCode });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "timeout.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout + stderr).toContain("(pass) the worker's child exited on its own");
  expect(exitCode).toBe(1);
});

describe("uid/gid", () => {
  it("rejects a non-integer uid", () => {
    expect(() => Bun.spawnSync({ cmd: [bunExe()], env: bunEnv, uid: 1.5 })).toThrow();
    expect(() => Bun.spawnSync({ cmd: [bunExe()], env: bunEnv, gid: 1.5 })).toThrow();
  });

  it.if(isPosix && isRoot)("applies uid/gid and drops supplementary groups", () => {
    const result = Bun.spawnSync({ cmd: ["id"], uid: 65534, gid: 65534 });
    const out = result.stdout.toString();
    expect(out).toContain("uid=65534");
    expect(out).toContain("gid=65534");
    expect(result.exitCode).toBe(0);

    const groups = Bun.spawnSync({ cmd: ["id", "-G"], uid: 65534, gid: 65534 });
    expect(groups.stdout.toString().trim()).toBe("65534");
  });

  // The vfork child shares the parent's mm, and set*id resets the mm-wide
  // "dumpable" flag (prctl(2)); the spawn must restore it in the parent.
  it.if(isLinux && isRoot)("does not clear the parent's dumpable flag", async () => {
    const libc = isMusl ? (process.arch === "arm64" ? "libc.musl-aarch64.so.1" : "libc.musl-x86_64.so.1") : "libc.so.6";
    const fixture = `
      const { dlopen, FFIType } = require("bun:ffi");
      const { prctl } = dlopen(${JSON.stringify(libc)}, {
        prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
      }).symbols;
      const PR_GET_DUMPABLE = 3;
      const before = prctl(PR_GET_DUMPABLE, 0, 0, 0, 0);
      const child = Bun.spawnSync({ cmd: ["id", "-u"], uid: 65534, gid: 65534 });
      const after = prctl(PR_GET_DUMPABLE, 0, 0, 0, 0);
      console.log(JSON.stringify({ before, after, childUid: child.stdout.toString().trim() }));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ result: JSON.parse(stdout), exitCode }).toEqual({
      result: { before: 1, after: 1, childUid: "65534" },
      exitCode: 0,
    });
  });

  it.if(isPosix && !isRoot)("throws EPERM for a uid the process cannot set", () => {
    let thrown: any;
    try {
      Bun.spawnSync({ cmd: ["id"], uid: 0 });
    } catch (e) {
      thrown = e;
    }
    expect(thrown?.code).toBe("EPERM");
  });
});

// A writer that is finalized while spawnSync waits has to leave the epoll it registered with. Its EPOLL_CTL_DEL went to
// the loop spawnSync waits on, and the kernel keeps an entry for as long as the open file lives, which for a dup of
// stderr is the whole process: the next dup to get that number failed to register with EEXIST.
// BUN_JSC_slowPathAllocsBetweenGCs collects every few slow-path allocations. maxBuffer is the last option spawnSync
// reads, so the collection that follows the drop runs once it is past them. Bun.gc() leaves every free list empty,
// so what it allocates from there on takes the slow path, whatever ran before.
it.skipIf(!isLinux)("a writer finalized during spawnSync leaves its fd number usable", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      // On globalThis: a binding that is only written after the await is dead across it.
      globalThis.writers = [];
      const refs = [];
      for (let i = 0; i < 4; i++) {
        const writer = Bun.file(2).writer();
        writer.write("");
        globalThis.writers.push(writer);
        refs.push(new WeakRef(writer));
      }
      // A WeakRef keeps its target alive until the job that made it ends.
      await Bun.sleep(0);
      // Through a child: loading node:fs under that GC setting takes a debug build many seconds.
      const list = { cmd: ["ls", "-l", "/proc/" + process.pid + "/fd"], stdout: "pipe", stderr: "ignore" };
      const dupsOfStderr = ({ stdout }) => {
        const links = stdout.toString().split("\\n").map(line => line.match(/ (\\d+) -> (.+)$/)).filter(Boolean);
        const stderr = links.find(([, fd]) => fd === "2")[2];
        return links.filter(([, fd, target]) => fd !== "2" && target === stderr).length;
      };
      const heldBeforeCall = dupsOfStderr(Bun.spawnSync(list));
      let listing = Bun.spawnSync({ ...list, get maxBuffer() { Bun.gc(true); globalThis.writers = null; } });
      let collectedDuringCall = 0;
      for (const ref of refs) if (ref.deref() === undefined) collectedDuringCall++;
      // The fds are closed on the work pool. Once they are, dup() hands their numbers out again.
      const deadline = performance.now() + 3000;
      while (dupsOfStderr(listing) > 0 && performance.now() < deadline) listing = Bun.spawnSync(list);
      const stillOpen = dupsOfStderr(listing);
      const writer = Bun.file(2).writer();
      writer.write("registered");
      writer.flush();
      console.log(JSON.stringify({ heldBeforeCall, collectedDuringCall, stillOpen }));
    `,
    ],
    env: { ...bunEnv, BUN_JSC_slowPathAllocsBetweenGCs: "3" },
    stdout: "pipe",
    stderr: "pipe", // pollable, so a writer registers its dup
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ heldBeforeCall: 4, collectedDuringCall: 4, stillOpen: 0 }),
    stderr: "registered",
    exitCode: 0,
  });
});

// Nobody can read a pipe above stderr of a sync spawn but the call itself: it reads and drops what the child writes.
describe("a pipe at stdio index >= 3", () => {
  // More than a pipe holds on any platform: the child blocks if nothing reads it.
  const size = 1_000_000;

  it("spawnSync returns when the child writes more than the pipe holds", () => {
    const fill =
      `const fs = require("node:fs"); for (let b = Buffer.alloc(${size}), n = 0; n < b.length; ) ` +
      `n += fs.writeSync(3, b, n); fs.writeSync(1, "done");`;
    const cmd = isWindows ? [bunExe(), "-e", fill] : ["/bin/sh", "-c", `head -c ${size} /dev/zero >&3; printf done`];
    // The call only returns at its timeout when the child is blocked.
    const result = Bun.spawnSync({ cmd, stdio: ["ignore", "pipe", "pipe", "pipe"], env: bunEnv, timeout: 4000 });
    expect({
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
      exitedDueToTimeout: result.exitedDueToTimeout,
      keys: Object.keys(result).sort(),
    }).toEqual({
      exitCode: 0,
      stdout: "done",
      stderr: "",
      exitedDueToTimeout: false,
      keys: ["exitCode", "exitedDueToTimeout", "pid", "resourceUsage", "stderr", "stdout", "success"],
    });
  });

  // The descendant reads the pipe, which never has a byte for it, so it exits when the call closes its end.
  it.skipIf(isWindows)("spawnSync does not wait for a descendant of the child that holds the pipe", () => {
    const result = Bun.spawnSync({
      cmd: ["/bin/sh", "-c", "(read _ <&3) >/dev/null 2>&1 & printf done"],
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      env: bunEnv,
      timeout: 4000,
    });
    expect({
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      exitedDueToTimeout: result.exitedDueToTimeout,
    }).toEqual({ exitCode: 0, stdout: "done", exitedDueToTimeout: false });
  });

  // The call waits for the descendant, which holds stdout. It must not close the pipe that the descendant writes to
  // first: `kill -0` fails when the call has seen the child exit.
  it.skipIf(isWindows)("spawnSync leaves the pipe open for a descendant that it waits for on stdout", () => {
    const result = Bun.spawnSync({
      cmd: ["/bin/sh", "-c", "(while kill -0 $$; do :; done; echo ready >&3; echo result) 2>/dev/null & exit 0"],
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      env: bunEnv,
      timeout: 4000,
    });
    expect({
      exitCode: result.exitCode,
      stdout: result.stdout.toString(),
      exitedDueToTimeout: result.exitedDueToTimeout,
    }).toEqual({ exitCode: 0, stdout: "result\n", exitedDueToTimeout: false });
  });

  // Windows: what one turn of the loop reads from a pipe has no bound that this test could name.
  it.skipIf(isWindows)("spawnSync does not keep what the child writes to the pipe", async () => {
    const payload = 128 * 1024 * 1024;
    // The call only returns at its timeout when the child is blocked.
    const fixture = `
      const { exitCode, stdout, exitedDueToTimeout } = Bun.spawnSync({
        cmd: ["/bin/sh", "-c", "head -c ${payload} /dev/zero >&3; printf done"],
        stdio: ["ignore", "pipe", "ignore", "pipe"],
        timeout: 4000,
      });
      console.log(JSON.stringify({ exitCode, stdout: stdout.toString(), exitedDueToTimeout }));
    `;
    const [fixtureMaxRSS, baselineMaxRSS] = await Promise.all([
      runFixtureMaxRSS(fixture, { exitCode: 0, stdout: "done", exitedDueToTimeout: false }),
      emptyProcessMaxRSS(),
    ]);
    // A call that keeps the bytes holds all of the payload when the child exits.
    expect((fixtureMaxRSS - baselineMaxRSS) / 1024 / 1024).toBeLessThan(isASAN || isDebug ? 96 : 64);
  });
});
