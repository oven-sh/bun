import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isArm64, isFreeBSD, isLinux, isMacOS, isWindows, tempDir, tempDirWithFiles } from "harness";
import { existsSync, readFileSync } from "node:fs";
import os, { constants } from "node:os";
import path from "node:path";
import { npmAtOneMoment } from "../_util/npm-at-one-moment";
import source from "./uv-stub-stuff/uv_impl.c";

// On Windows libuv defines its own error numbers, while os.constants.errno holds the C runtime's.
const UV_EAFNOSUPPORT = isWindows ? -4089 : -constants.errno.EAFNOSUPPORT;
const UV_EBUSY = isWindows ? -4082 : -constants.errno.EBUSY;
const UV_ECANCELED = isWindows ? -4081 : -constants.errno.ECANCELED;
const UV_EFAULT = isWindows ? -4074 : -constants.errno.EFAULT;
const UV_EINVAL = isWindows ? -4071 : -constants.errno.EINVAL;
const UV_ENOBUFS = isWindows ? -4060 : -constants.errno.ENOBUFS;
const UV_ENOENT = isWindows ? -4058 : -constants.errno.ENOENT;
const UV_ENOSPC = isWindows ? -4055 : -constants.errno.ENOSPC;
const UV_ESRCH = isWindows ? -4040 : -constants.errno.ESRCH;
const UV_ETIMEDOUT = isWindows ? -4039 : -constants.errno.ETIMEDOUT;

describe("uv stubs", () => {
  const cwd = process.cwd();
  let tempdir: string = "";
  let outdir: string = "";
  let addonPath: string = "";
  let nativeModule: any;

  beforeAll(async () => {
    const files = {
      "uv_impl.c": await Bun.file(source).text(),
      "package.json": JSON.stringify({
        "name": "fake-plugin",
        "module": "index.ts",
        "type": "module",
        "devDependencies": {
          "@types/bun": "latest",
        },
        "peerDependencies": {
          "typescript": "^5.0.0",
        },
        "scripts": {
          "build:napi": "node-gyp configure && node-gyp build",
        },
        "dependencies": {
          "node-gyp": "11.2.0",
        },
      }),
      "binding.gyp": `{
        "targets": [
          {
            "target_name": "uv_test",
            "sources": [ "uv_impl.c" ],
            "include_dirs": [ ".", "./libuv" ],
            "cflags": ["-fPIC"],
            "ldflags": ["-Wl,--export-dynamic"]
          },
        ]
      }`,
    };

    tempdir = tempDirWithFiles("uv-tests", files);
    outdir = path.join(tempdir, "dist");

    process.chdir(tempdir);

    const libuvDir = path.join(__dirname, "../../src/jsc/bindings/libuv");
    await Bun.$`cp -R ${libuvDir} ${path.join(tempdir, "libuv")}`;
    // node-gyp copies the flags that node was built with, and MSVC rejects the ones for clang-cl.
    const flags = isWindows ? ["--bun"] : [];
    // --ignore-scripts skips the implicit `node-gyp rebuild` bun install runs for a
    // root binding.gyp package; build:napi below is the single, explicit gyp build.
    await Bun.$`${bunExe()} i --ignore-scripts && ${bunExe()} ${flags} build:napi`
      .env({ ...bunEnv, ...npmAtOneMoment() })
      .cwd(tempdir);

    // Forward slashes, because some scripts embed the path in a nested template literal.
    addonPath = path.join(tempdir, "./build/Release/uv_test.node").replaceAll("\\", "/");
    nativeModule = require(addonPath);
  });

  afterEach(() => {
    process.chdir(cwd);
  });

  test("mutex init and destroy", () => {
    expect(() => nativeModule.testMutexInitDestroy()).not.toThrow();
  });

  test("recursive mutex", () => {
    expect(() => nativeModule.testMutexRecursive()).not.toThrow();
  });

  test("mutex trylock", () => {
    expect(() => nativeModule.testMutexTrylock()).not.toThrow();
  });

  test.each([
    // On Windows uv_mutex_t is a CRITICAL_SECTION, which is always recursive.
    ["uv_mutex_init", false, isWindows ? 0 : UV_EBUSY],
    ["uv_mutex_init_recursive", true, 0],
  ])("uv_mutex_trylock fails on another thread while the mutex is locked (%s)", (_, isRecursive, ownerResult) => {
    expect(nativeModule.testMutexContended(isRecursive)).toEqual([ownerResult, UV_EBUSY, 0]);
  });

  test("process IDs", () => {
    const result = nativeModule.testProcessIds();
    expect(result).toHaveProperty("pid");
    expect(result).toHaveProperty("ppid");
    expect(result.pid).toBeGreaterThan(0);
    expect(result.ppid).toBeGreaterThan(0);
    // The process ID should match Node's process.pid
    expect(result.pid).toBe(process.pid);
    expect(result.ppid).toBe(process.ppid);
  });

  test("uv_once", () => {
    expect(nativeModule.testUvOnce()).toBe(1);
    expect(nativeModule.testUvOnce()).toBe(1);
    expect(nativeModule.testUvOnce()).toBe(1);
  });

  test("uv_once blocks concurrent callers until the callback returns", () => {
    expect(nativeModule.testOnceRace()).toEqual([1, 8]);
  });

  test("uv_cwd measures UTF-8 bytes and requires space for the NUL terminator", () => {
    using dir = tempDir("uv-cwd", { "é中😀": { "file": "" } });
    process.chdir(path.join(String(dir), "é中😀"));
    try {
      const cwd = process.cwd();
      const size = Buffer.byteLength(cwd);
      for (const capacity of [1, size - 1, size]) {
        expect(nativeModule.testCwdCapacity(capacity)).toEqual({
          rc: UV_ENOBUFS,
          size: size + 1,
          isSentinelModified: false,
        });
      }
      expect(nativeModule.testCwdCapacity(size + 1)).toEqual({ rc: 0, size, cwd, isSentinelModified: false });
    } finally {
      // Windows can't remove the current directory.
      process.chdir(tempdir);
    }
  });

  test("uv_cwd keeps the trailing separator of a root directory", () => {
    const { root } = path.parse(tempdir);
    process.chdir(root);
    expect(nativeModule.testCwdCapacity(16)).toEqual({
      rc: 0,
      size: root.length,
      cwd: root,
      isSentinelModified: false,
    });
  });

  test("uv_cwd returns the cwd and rejects a missing or too-small buffer", () => {
    const result = nativeModule.testCwd();
    const cwdBytes = Buffer.byteLength(process.cwd());
    expect(result.rc).toBe(0);
    expect(result.cwd).toBe(process.cwd());
    expect(result.size).toBe(cwdBytes);

    expect(result.nullBuffer).toBe(result.UV_EINVAL);
    expect(result.nullSize).toBe(result.UV_EINVAL);
    expect(result.zeroSize).toBe(result.UV_EINVAL);

    expect(result.smallRc).toBe(result.UV_ENOBUFS);
    expect(result.smallRequired).toBe(cwdBytes + 1);
  });

  test("hrtime", () => {
    const before = process.hrtime.bigint();
    const result = nativeModule.testHrtime();
    const elapsed = process.hrtime.bigint() - before;

    // Reconstruct the 64-bit values
    const time1 = (BigInt(result.time1High) << 32n) | BigInt(result.time1Low >>> 0);
    const time2 = (BigInt(result.time2High) << 32n) | BigInt(result.time2Low >>> 0);

    // Verify that:
    // 1. time2 is greater than time1 (time passed)
    expect(time2 > time1).toBe(true);

    // 2. The difference should be at least 1ms (we slept for 1ms)
    // hrtime is in nanoseconds, so 1ms = 1,000,000 ns
    const diff = time2 - time1;
    expect(diff >= 1_000_000n).toBe(true);

    // 3. The difference is no more than the call took
    expect(diff).toBeLessThanOrEqual(elapsed);
  });

  test("uv_tty_reset_mode", async () => {
    // Returns 0 because nothing put a tty into raw mode, so there is nothing to
    // restore. Runs in a child process because when bun does not export the
    // symbol, the lazily bound call kills the process on Linux (on macOS the
    // require() throws), and that should fail this test, not the test runner.
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", `console.log(require(${JSON.stringify(addonPath)}).testTtyResetMode())`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("0\n");
    expect(exitCode).toBe(0);
  });

  test("uv_tty_reset_mode after setRawMode", async () => {
    // The child runs in a pty so that setRawMode() takes the termios snapshot
    // uv_tty_reset_mode() restores. Restoring it succeeds (0); two threads
    // restoring it at once see UV_EBUSY (thousands of times per run on a
    // multi-core machine, possibly never on a single core, so only the absence
    // of any other code is asserted); once the fd the snapshot was taken on is
    // closed, the failure comes back libuv-style, as -errno. Closing fd 0 does
    // nothing on Windows.
    // The child reports through a file because all of its stdio is the pty.
    const resultPath = path.join(tempdir, "tty-reset-result.json");
    const decoder = new TextDecoder();
    let output = "";
    const proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const fs = require("node:fs");
          const addon = require(${JSON.stringify(addonPath)});
          const isTTY = process.stdin.isTTY;
          process.stdin.setRawMode(true);
          const rawStates = [addon.isStdinRaw()];
          const afterRaw = addon.testTtyResetMode();
          rawStates.push(addon.isStdinRaw());
          const concurrent = addon.testTtyResetModeConcurrent();
          fs.closeSync(0);
          const afterClose = addon.testTtyResetMode();
          fs.writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify({ isTTY, rawStates, afterRaw, concurrent, afterClose }));
        `,
      ],
      env: bunEnv,
      terminal: {
        data(_terminal, chunk: Uint8Array) {
          output += decoder.decode(chunk, { stream: true });
        },
      },
    });
    const exitCode = await proc.exited;
    proc.terminal?.close();
    if (!existsSync(resultPath)) {
      throw new Error(
        `child exited with ${exitCode} without writing a result; terminal output: ${JSON.stringify(output)}`,
      );
    }
    expect(JSON.parse(readFileSync(resultPath, "utf8"))).toEqual({
      isTTY: true,
      rawStates: [true, false],
      afterRaw: 0,
      concurrent: { busy: expect.any(Number), unexpected: 0 },
      afterClose: isWindows ? 0 : -constants.errno.EBADF,
    });
    expect(exitCode).toBe(0);
  });

  // The loop-backed functions (uv_default_loop, uv_queue_work, and the async,
  // idle, prepare, check and timer handles) and their header-only helpers run in
  // a child process. The child's exit is part of the test: a ref'd handle or a
  // queued request must keep it alive, and an unref'd handle must not. `script`
  // can use `addon` and `report`, which prints one line per event from the addon.
  async function runInChild(script: string, env: Record<string, string> = {}) {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const addon = require(${JSON.stringify(addonPath)});
          const report = (event, a, b) => console.log(event, a, b);
          ${script}
        `,
      ],
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The addon's printf writes CRLF on Windows.
    return { stdout: stdout.replaceAll("\r\n", "\n"), stderr, exitCode };
  }

  test.concurrent("uv_version and uv_version_string agree", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      console.log(JSON.stringify(addon.testVersion()));
    `);
    expect(stderr).toBe("");
    const { version, versionString } = JSON.parse(stdout);
    expect(versionString).toMatch(/^\d+\.\d+\.\d+$/);
    const [major, minor, patch] = versionString.split(".").map(Number);
    expect(version).toBe((major << 16) | (minor << 8) | patch);
    expect(exitCode).toBe(0);
  });

  const ERROR_INVALID_PARAMETER = 87;
  const unknownErrorText = "Unknown system error -2147483648";
  test.concurrent.each([
    [isWindows ? ERROR_INVALID_PARAMETER : constants.errno.EINVAL, 64, UV_EINVAL, "EINVAL", "invalid argument"],
    [UV_EBUSY, 4, UV_EBUSY, "EBUSY", "resource busy or locked"],
    [-4095, 64, -4095, "EOF", "end of file"],
    [-3008, 64, -3008, "EAI_NONAME", "unknown node or service"],
    [-(2 ** 31), 64, -(2 ** 31), unknownErrorText, unknownErrorText],
  ])("uv_err_name and uv_strerror describe error %d", async (systemError, bufferSize, code, name, message) => {
    const { stdout, stderr, exitCode } = await runInChild(
      `console.log(JSON.stringify(addon.describeError(${systemError}, ${bufferSize})));`,
    );
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      code,
      name,
      message,
      nameInBuffer: name.slice(0, bufferSize - 1),
      messageInBuffer: message.slice(0, bufferSize - 1),
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_handle_size, uv_req_size and the type names match the headers", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testSizesAndNames()));`);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      asyncSizeMatches: true,
      timerSizeMatches: true,
      unknownHandleSizeIsMinusOne: true,
      workSizeMatches: true,
      unknownReqSizeIsMinusOne: true,
      // sizeof(uv_async_t) on 64-bit systems. Bun's private fields must fit in it.
      asyncSize: isWindows ? 224 : 128,
      asyncName: "async",
      pipeName: "pipe",
      workName: "work",
      unknownHandleNameIsNull: true,
      unknownReqNameIsNull: true,
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_get_osfhandle and uv_open_osfhandle interoperate with node:fs", async () => {
    using dir = tempDir("uv-osfhandle", {});
    const { stdout, stderr, exitCode } = await runInChild(`
      const fs = require("node:fs");
      const file = ${JSON.stringify(path.join(String(dir), "file"))};
      const writeFd = fs.openSync(file, "w");
      console.log(addon.testOsfhandleWrite(writeFd));
      fs.closeSync(writeFd);
      const readFd = addon.testOsfhandleOpen(file);
      console.log(fs.readFileSync(readFd, "utf8"));
      fs.closeSync(readFd);
      console.log(addon.testOsfhandleWrite(readFd), addon.testOsfhandleWrite(99999), addon.testOsfhandleOpen(file + "x"));
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("5\nhello\n-1 -1 -1\n");
    expect(exitCode).toBe(0);
  });

  // A uv_os_fd_t is a HANDLE on Windows.
  test.concurrent.skipIf(isWindows)("uv_get_osfhandle and uv_open_osfhandle return the fd unchanged", async () => {
    const { stdout, stderr, exitCode } = await runInChild(
      `console.log(addon.testOsfhandle(2), addon.testOsfhandle(41));`,
    );
    expect(stderr).toBe("");
    expect(stdout).toBe("2 41\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_default_loop is the main thread's napi_get_uv_event_loop", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testLoops()));`);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      napiLoopIsSet: true,
      napiLoopIsDefaultLoop: true,
      defaultLoopIsSameFromThread: true,
      loopDataRoundTrips: true,
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("returns UV_EINVAL for a missing loop, a missing callback or the wrong handle type", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testErrors()));`);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([
      UV_EINVAL, // uv_async_init without a loop
      UV_EINVAL, // uv_check_init without a loop
      UV_EINVAL, // uv_timer_init without a loop
      UV_EINVAL, // uv_queue_work without a work_cb
      UV_EINVAL, // uv_cancel on a request that isn't a work request
      UV_EINVAL, // uv_idle_start without a callback
      UV_EINVAL, // uv_timer_start without a callback
      UV_EINVAL, // uv_timer_again on a timer that was never started
      UV_EINVAL, // uv_prepare_start on an idle handle
      UV_EINVAL, // uv_prepare_stop on an idle handle
      UV_EINVAL, // uv_idle_start on a timer
      UV_EINVAL, // uv_timer_start on an idle handle
      UV_EINVAL, // uv_timer_stop on an idle handle
      UV_EINVAL, // uv_timer_again on an idle handle
      UV_EINVAL, // uv_async_send on a timer
    ]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("an uninitialized handle is inactive", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testZeroedHandle()));`);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([0, 0, 0, UV_EINVAL]);
    expect(exitCode).toBe(0);
  });

  // Three sends before the loop iterates coalesce into one callback, and a send
  // from inside the callback triggers another. uv_close stops the handle
  // immediately and runs close_cb on a later iteration. The script returns right
  // after the call, so only the ref'd handle keeps the process alive.
  const asyncEvents = ["async 1 1", "async 2 1", "closing 1 0", "close 1 1", ""].join("\n");

  test.concurrent.each([
    ["napi_get_uv_event_loop", "false"],
    ["uv_default_loop", "true"],
  ])("uv_async_t on the loop from %s fires when sent from the JS thread", async (_, useDefaultLoop) => {
    const { stdout, stderr, exitCode } = await runInChild(`
      const observed = addon.testAsync(${useDefaultLoop}, false, report);
      console.log("after init", JSON.stringify(observed));
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("after init [1,0,1]\n" + asyncEvents);
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_async_t fires when sent from another thread after the script has returned", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`addon.testAsync(false, true, report);`);
    expect(stderr).toBe("");
    expect(stdout).toBe(asyncEvents);
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_async_t in a Worker uses the Worker's own loop", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      const { Worker } = require("node:worker_threads");
      const worker = new Worker(
        \`
          const { parentPort } = require("node:worker_threads");
          const addon = require(${JSON.stringify(addonPath)});
          parentPort.postMessage(JSON.stringify(addon.testLoops()));
          addon.testAsync(false, true, (event, a, b) => parentPort.postMessage([event, a, b].join(" ")));
        \`,
        { eval: true },
      );
      worker.on("message", message => console.log(message));
      worker.on("exit", code => console.log("worker exited", code));
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe(
      JSON.stringify({
        napiLoopIsSet: true,
        napiLoopIsDefaultLoop: false,
        defaultLoopIsSameFromThread: true,
        loopDataRoundTrips: true,
      }) +
        "\n" +
        asyncEvents +
        "worker exited 0\n",
    );
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_async_send from another thread never loses a wakeup, and a burst can race uv_close", async () => {
    // A lost wakeup makes the sender thread wait forever, so the child hangs
    // and this times out. 201 is STRESS_ROUNDS + 1 in uv_impl.c.
    const { stdout, stderr, exitCode } = await runInChild(`addon.testAsyncStress(report);`);
    expect(stderr).toBe("");
    expect(stdout).toBe("done 201 1\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("a thread that calls uv_async_send in a tight loop doesn't starve JS timers", async () => {
    // The child hangs if the timer never fires, and this times out.
    const { stdout, stderr, exitCode } = await runInChild(`
      addon.startAsyncFlood();
      setTimeout(() => {
        addon.stopAsyncFlood();
        console.log("timer fired");
      }, 1);
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("timer fired\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_close with a send pending only runs close_cb, and a later close or send is a no-op", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      console.log("after close", JSON.stringify(addon.testAsyncCloseWithSendPending(report)));
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("after close [0,1,0]\nclose 1 1\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_ref and uv_unref toggle uv_has_ref, and an unref'd handle lets the process exit", async () => {
    // The handle is still open but unref'd, so the test fails if the child hangs.
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testAsyncRef()));`);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([1, 0, 0, 1, 1, 0]);
    expect(exitCode).toBe(0);
  });

  test.concurrent("an exception thrown by JS called from async_cb is reported as uncaught", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      addon.testAsync(false, false, () => { throw new Error("thrown from inside async_cb"); });
    `);
    expect(stdout).toBe("");
    expect(stderr).toContain("thrown from inside async_cb");
    expect(exitCode).toBe(1);
  });

  test.concurrent("uv_queue_work runs work_cb on the pool and after_work_cb on the loop thread", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`addon.testQueueWork(report);`);
    expect(stderr).toBe("");
    // 127 means every check in work_test_after_work_cb (uv_impl.c) passed.
    expect(stdout).toBe("after 0 127\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_cancel either cancels queued work or returns UV_EBUSY", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log("cancel", addon.testCancelWork(report));`);
    expect(stderr).toBe("");
    // uv_cancel races with the pool picking up the request, so either outcome
    // is valid. 124 is 127 without the two work_cb bits.
    const cancelled = `cancel 0\nafter ${UV_ECANCELED} 124\n`;
    const tooLate = `cancel ${UV_EBUSY}\nafter 0 127\n`;
    expect([cancelled, tooLate]).toContain(stdout);
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    ["async_cb", true],
    ["after_work_cb", false],
  ])("uv_check_t runs after %s without another event", async (_, usesAsync) => {
    const { stdout, stderr, exitCode } = await runInChild(`addon.testCheckAfterCallback(${usesAsync});`, {
      BUN_GC_TIMER_DISABLE: "1",
    });
    expect(stderr).toBe("");
    expect(stdout).toBe("check\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_cancel cancels work that waits for a thread", async () => {
    const { stdout, stderr, exitCode } = await runInChild(
      `addon.queueBlockingWorks();
       console.log(JSON.stringify(addon.queueReleasingWork(true)));
       addon.releaseBlockingWorks();`,
      { UV_THREADPOOL_SIZE: "2" },
    );
    expect(stderr).toBe("");
    expect(stdout).toBe(`[0,0]\nafter ${UV_ECANCELED}\n`);
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(!isWindows).each([
    [
      "is queued",
      `addon.queueBlockingWorks(); addon.queueReleasingWork(false); process.on("exit", addon.releaseBlockingWorks);`,
      "work\nafter 0\n",
    ],
    ["waits for an async callback", `addon.queueBlockingWorks(); addon.sendReleasingAsync();`, "async\n"],
  ])("a Worker that exits completes work that %s", async (_, setup, expected) => {
    const script = `const addon = require(${JSON.stringify(addonPath)}); ${setup} process.exit();`;
    const { stdout, stderr, exitCode } = await runInChild(
      `const { Worker } = require("node:worker_threads");
       new Worker(${JSON.stringify(script)}, { eval: true }).on("exit", () => console.log("exit"));`,
      { UV_THREADPOOL_SIZE: "2" },
    );
    expect(stderr).toBe("");
    expect(stdout).toBe(expected + "exit\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    ["uv_queue_work", "testDefaultLoopWork"],
    ["uv_timer_t", "testDefaultLoopTimer"],
  ])("%s on uv_default_loop calls back in the Worker that started it", async (_, name) => {
    const { stdout, stderr, exitCode } = await runInChild(`
      const { Worker } = require("node:worker_threads");
      new Worker(${JSON.stringify(`require(${JSON.stringify(addonPath)}).${name}();`)}, { eval: true });
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("on the calling thread: 1\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_queue_work from an addon thread calls back on the loop's thread", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      console.log(JSON.stringify(addon.testQueueWorkFromThread()));
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("[0]\non the calling thread: 1\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    ["uv_async_init on an addon thread", "addon.testFromWaitedThread(0)", "async\n"],
    ["uv_timer_start on an addon thread", "addon.testFromWaitedThread(1)", "timer\n"],
    ["uv_unref on an addon thread", "addon.testFromWaitedThread(2)", ""],
    ["uv_close on an addon thread", "addon.testFromWaitedThread(3)", "close\nclose\n"],
    ["uv_ref and uv_unref in work_cb", "addon.testRefAroundSend()", "async\n"],
    ["uv_timer_init right after uv_close", "addon.testInitAfterClose()", "close\nclose\n"],
    ["uv_async_send and uv_close while the loop runs", "addon.testSendAndCloseOnThread()", "async\n"],
    [
      "uv_close in close_cb",
      "addon.testCloseInCloseCb()",
      isWindows ? "second\nthird\nfirst\n" : "second\nfirst\nthird\n",
    ],
    [
      "uv_async_send on three handles",
      "addon.testAsyncOrder()",
      isWindows ? "async 2\nasync 1\nasync 0\n" : "async 0\nasync 1\nasync 2\n",
    ],
    [
      "uv_async_send in work_cb while another async callback runs",
      "addon.testProgressBeforeAfterWork()",
      "progress\nafter work\n",
    ],
    [
      "uv_async_init on uv_default_loop in a Worker",
      `startWorker("addon.testDefaultLoopAsync()").on("exit", () => clearInterval(keepAlive))`,
      "async\n",
    ],
    [
      "uv_timer_start on a timer that a terminated Worker started",
      `const worker = startWorker("addon.startDefaultLoopTimer(); postMessage(0)").on("message", async () => {
         await worker.terminate();
         clearInterval(keepAlive);
         addon.restartDefaultLoopTimer();
       })`,
      "timer\n",
    ],
  ])("%s", async (_, script, expected) => {
    const { stdout, stderr, exitCode } = await runInChild(`
      let keepAlive;
      function startWorker(script) {
        keepAlive = setInterval(() => {}, 1e6);
        const { Worker } = require("node:worker_threads");
        return new Worker(${JSON.stringify(`const addon = require(${JSON.stringify(addonPath)});`)} + script, { eval: true });
      }
      ${script};
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe(expected);
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(!isWindows)("uv_close at exit does not wait for a thread that has ended", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`addon.testCloseAtExitWithSenderInside(); process.exit(0);`);
    expect(stderr).toBe("");
    expect(stdout).toBe("returned\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(!isWindows)("after_work_cb runs after Bun.ModuleGraph#dispose()", async () => {
    using dir = tempDir("uv-module-graph", {
      "tenant.mjs": `export const start = addon => addon.testDefaultLoopWork();`,
    });
    const { stdout, stderr, exitCode } = await runInChild(`
      const graph = new Bun.ModuleGraph({});
      graph.import(${JSON.stringify(path.join(String(dir), "tenant.mjs"))}).then(({ start }) => {
        graph.run(() => start(addon));
        graph.dispose();
      });
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("on the calling thread: 1\n");
    expect(exitCode).toBe(0);
  });

  // The handle tests below print the addon's returned state as one JSON line,
  // then one line per event.
  function stateAndEvents(stdout: string) {
    const [state, ...events] = stdout.split("\n");
    return { state: JSON.parse(state), events: events.join("\n") };
  }

  const loopWatcherEvents = [
    "idle 1 1",
    "prepare 1 1",
    "check 1 1",
    "idle 2 1",
    "prepare 2 1",
    "check 2 1",
    "closing 1 0",
    "close check 1 0",
    "close prepare 1 0",
    "close idle 1 0",
    "",
  ].join("\n");

  test.concurrent("idle, prepare and check handles run once per loop iteration, in that order", async () => {
    // Only the idle handle keeps the loop iterating. If it let the poll block,
    // the child would hang here. See test_loop_watchers in uv_impl.c.
    const { stdout, stderr, exitCode } = await runInChild(`addon.testLoopWatchers(report);`);
    expect(stderr).toBe("");
    expect(stdout).toBe(loopWatcherEvents);
    expect(exitCode).toBe(0);
  });

  test.concurrent("a Worker's watchers run on the Worker's loop", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      const { Worker } = require("node:worker_threads");
      const worker = new Worker(
        \`
          const { parentPort } = require("node:worker_threads");
          require(${JSON.stringify(addonPath)}).testLoopWatchers((event, a, b) => parentPort.postMessage([event, a, b].join(" ")));
        \`,
        { eval: true },
      );
      worker.on("message", message => console.log(message));
      worker.on("exit", code => console.log("worker exited", code));
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe(loopWatcherEvents + "worker exited 0\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("prepare runs before the poll and check runs after it", async () => {
    // The server's data callback runs inside the poll, and the addon closes both
    // handles from that iteration's check callback. The number of iterations
    // before the data arrives varies.
    const { stdout, stderr, exitCode } = await runInChild(`
      addon.testPrepareAndCheckAroundIo(report);
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          data(socket) {
            console.log("io");
            addon.requestClose();
            socket.end();
            server.stop(true);
          },
        },
      });
      Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        socket: {
          open(socket) {
            socket.write("x");
          },
          data() {},
        },
      });
    `);
    expect(stderr).toBe("");
    const lines = stdout.split("\n");
    const io = lines.indexOf("io");
    expect(io).toBeGreaterThan(0);
    const iteration = (io + 1) / 2;
    const expected: string[] = [];
    for (let i = 1; i < iteration; i++) {
      expected.push(`prepare ${i} 1`, `check ${i} 1`);
    }
    expected.push(
      `prepare ${iteration} 1`,
      "io",
      `check ${iteration} 1`,
      "closing 1 0",
      "close check 1 0",
      "close prepare 1 0",
      "",
    );
    expect(lines).toEqual(expected);
    expect(exitCode).toBe(0);
  });

  test.concurrent("check handles run in reverse start order", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`addon.testWatcherOrder(report);`);
    expect(stderr).toBe("");
    expect(stdout).toBe([2, 1, 0, 3, 2, 1, 0].map((index, i) => `check ${index} ${i + 1}\n`).join(""));
    expect(exitCode).toBe(0);
  });

  test.concurrent("a watcher's start/stop state machine matches libuv", async () => {
    // The addon closes the handles before the script returns. The child must
    // exit, because a started idle handle would otherwise spin forever.
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testWatcherStates()));`);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      init: 0,
      activeAfterInit: 0,
      refAfterInit: 1,
      typeIsIdle: 1,
      typeIsCheck: 1,
      loopIsSet: 1,
      start: 0,
      activeAfterStart: 1,
      startAgain: 0,
      stop: 0,
      activeAfterStop: 0,
      stopAgain: 0,
      restart: 0,
      activeAfterRestart: 1,
      refAfterUnref: 0,
      activeAfterUnref: 1,
      refAfterRef: 1,
      checkStart: 0,
      activeAfterClose: 0,
      closingAfterClose: 1,
      // The ref flag is independent of closing, as in libuv.
      refAfterClose: 1,
      // Starting a closing handle is a no-op that reports success, as in libuv.
      startAfterClose: 0,
      activeAfterStartAfterClose: 0,
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("an exception thrown by JS called from a watcher callback is reported as uncaught", async () => {
    // All six callbacks throw. The loop must still reach the check callback that
    // closes the handles, or the child never exits.
    const { stdout, stderr, exitCode } = await runInChild(`
      addon.testLoopWatchers(() => { throw new Error("thrown from inside a watcher callback"); });
    `);
    expect(stdout).toBe("");
    expect(stderr).toContain("thrown from inside a watcher callback");
    expect(exitCode).toBe(1);
  });

  const oneShotTimerEvents = "timer 0 0\nclose timer 1 0\n";
  // The third callback stops and closes the timer (timer_repeat_cb in uv_impl.c).
  const repeatingTimerEvents = "repeat 1 1\nrepeat 2 1\nrepeat 3 1\nstopped 0 1\nclose timer 1 0\n";
  const HOUR = 60 * 60 * 1000;

  test.concurrent("a one-shot uv_timer_t keeps the process alive and fires once", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testTimer(report)));`);
    expect(stderr).toBe("");
    const { state, events } = stateAndEvents(stdout);
    expect(state).toEqual({ typeIsTimer: 1, isActive: 1, hasRef: 1, dueIn: expect.any(Number), repeat: 0 });
    expect(state.dueIn).toBeGreaterThanOrEqual(0);
    expect(state.dueIn).toBeLessThanOrEqual(10);
    expect(events).toBe(oneShotTimerEvents);
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_timer_t fires when started from inside a JS timer callback, alongside a JS timer", async () => {
    // The addon arms its timers while the timer heap is being drained, like an
    // addon constructor called from a setTimeout callback. The order in which
    // the three timers fire depends on the scheduler, so compare sorted events.
    const { stdout, stderr, exitCode } = await runInChild(`
      setTimeout(() => {
        console.log(JSON.stringify(addon.testTimer(report)));
        addon.testTimerRepeat(report);
        setTimeout(() => console.log("js timer"), 10);
      }, 1);
    `);
    expect(stderr).toBe("");
    const { state, events } = stateAndEvents(stdout);
    expect(state).toEqual({ typeIsTimer: 1, isActive: 1, hasRef: 1, dueIn: expect.any(Number), repeat: 0 });
    const lines = (s: string) => s.trimEnd().split("\n");
    expect(lines(events).sort()).toEqual(
      [...lines(oneShotTimerEvents), ...lines(repeatingTimerEvents), "js timer"].sort(),
    );
    expect(exitCode).toBe(0);
  });

  test.concurrent("a uv_timer_t without a timeout does not wait for the next millisecond", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`addon.testTimerChain(report);`);
    expect(stderr).toBe("");
    expect(stdout).toBe("chain 10 0\nclose timer 1 0\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("a uv_timer_t in a Worker fires on the Worker's loop", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      const { Worker } = require("node:worker_threads");
      const worker = new Worker(
        \`
          const { parentPort } = require("node:worker_threads");
          const state = require(${JSON.stringify(addonPath)}).testTimer((event, a, b) => parentPort.postMessage([event, a, b].join(" ")));
          parentPort.postMessage("started " + state.isActive);
        \`,
        { eval: true },
      );
      worker.on("message", message => console.log(message));
      worker.on("exit", code => console.log("worker exited", code));
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("started 1\n" + oneShotTimerEvents + "worker exited 0\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("a repeating uv_timer_t fires until it is stopped", async () => {
    const { stdout, stderr, exitCode } = await runInChild(
      `console.log(JSON.stringify(addon.testTimerRepeat(report)));`,
    );
    expect(stderr).toBe("");
    const { state, events } = stateAndEvents(stdout);
    expect(state).toEqual({ typeIsTimer: 1, isActive: 1, hasRef: 1, dueIn: expect.any(Number), repeat: 1 });
    expect(state.dueIn).toBeLessThanOrEqual(1);
    expect(events).toBe(repeatingTimerEvents);
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_timer_set_repeat and uv_timer_again restart a timer with its repeat", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testTimerAgain(report)));`);
    expect(stderr).toBe("");
    const { state, events } = stateAndEvents(stdout);
    expect(state).toEqual({ dueInBefore: expect.any(Number), again: 0, dueInAfter: expect.any(Number), repeat: 1 });
    expect(state.dueInBefore).toBeGreaterThan(HOUR / 2);
    expect(state.dueInBefore).toBeLessThanOrEqual(HOUR);
    expect(state.dueInAfter).toBeLessThanOrEqual(1);
    expect(events).toBe(repeatingTimerEvents);
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_timer_start on a started timer reschedules it", async () => {
    const { stdout, stderr, exitCode } = await runInChild(
      `console.log(JSON.stringify(addon.testTimerRestart(report)));`,
    );
    expect(stderr).toBe("");
    const { state, events } = stateAndEvents(stdout);
    expect(state).toEqual({ typeIsTimer: 1, isActive: 1, hasRef: 1, dueIn: expect.any(Number), repeat: 0 });
    expect(state.dueIn).toBeLessThanOrEqual(10);
    expect(events).toBe(oneShotTimerEvents);
    expect(exitCode).toBe(0);
  });

  test.concurrent("uv_close on a started timer only runs close_cb, and the process exits", async () => {
    const { stdout, stderr, exitCode } = await runInChild(
      `console.log(JSON.stringify(addon.testTimerClosedBeforeItFires(report)));`,
    );
    expect(stderr).toBe("");
    expect(stateAndEvents(stdout)).toEqual({
      state: { typeIsTimer: 1, isActive: 0, hasRef: 1, dueIn: 0, repeat: 0 },
      events: "close timer 1 0\n",
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent("an unref'd timer lets the process exit", async () => {
    // The timer is never stopped. If unref didn't work, the child would hang for an hour.
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testTimerUnref(report)));`);
    expect(stderr).toBe("");
    const { state, events } = stateAndEvents(stdout);
    expect(state).toEqual({ typeIsTimer: 1, isActive: 1, hasRef: 0, dueIn: expect.any(Number), repeat: 0 });
    expect(state.dueIn).toBeGreaterThan(HOUR / 2);
    expect(events).toBe("");
    expect(exitCode).toBe(0);
  });

  test.concurrent("an exception thrown by JS called from timer_cb is reported as uncaught", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`
      addon.testTimer(() => { throw new Error("thrown from inside timer_cb"); });
    `);
    expect(stdout).toBe("");
    expect(stderr).toContain("thrown from inside timer_cb");
    expect(exitCode).toBe(1);
  });

  test.concurrent("uv_now advances", async () => {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(addon.testNow()));`);
    expect(stderr).toBe("");
    const result = JSON.parse(stdout);
    expect(result).toEqual({ nowIsPositive: 1, advancedMs: expect.any(Number) });
    // The addon spins for 5ms between the two readings.
    expect(result.advancedMs).toBeGreaterThanOrEqual(4);
    expect(exitCode).toBe(0);
  });

  // Evaluates `expression` in a child process, because a stubbed uv_* function aborts.
  async function evaluate(expression: string) {
    const { stdout, stderr, exitCode } = await runInChild(`console.log(JSON.stringify(${expression}));`);
    expect(stderr).toBe("");
    const result = JSON.parse(stdout);
    expect(exitCode).toBe(0);
    return result;
  }

  // Calls `addon[method]` with each row of arguments.
  function callEach(method: string, rows: unknown[][]) {
    return evaluate(`${JSON.stringify(rows)}.map(args => addon.${method}(...args))`);
  }

  test.concurrent("uv_rwlock_t admits many readers or one writer", async () => {
    expect(await evaluate("addon.testRwlock()")).toEqual([0, 0, UV_EBUSY, UV_EBUSY, UV_EBUSY, 0, 0]);
  });

  test.concurrent.each([
    ["an hour", 3600n * 10n ** 9n],
    ["2 ** 32 ms", 2n ** 32n * 10n ** 6n],
    ["2 ** 64 - 1 ns", 2n ** 64n - 1n],
  ])("uv_cond_t times out, broadcasts, and signals a wait of %s", async (_, longestTimeout) => {
    const result = await evaluate(`addon.testCond(50, ${longestTimeout}n)`);
    expect(result).toEqual({
      init: 0,
      unsignaled: UV_ETIMEDOUT,
      waitedMs: expect.any(Number),
      signaled: 0,
      released: 4,
    });
    // Windows counts timer ticks of 15.6ms, so the wait can be that much shorter.
    expect(result.waitedMs).toBeGreaterThan(25);
  });

  test.concurrent("uv_key_t holds one value for each thread", async () => {
    expect(await evaluate("addon.testKey()")).toEqual({ create: 0, threadBeforeSet: 0, threadAfterSet: 2, main: 1 });
  });

  test.concurrent("uv_inet_pton parses the text of one family", async () => {
    const rows = [
      [4, "127.0.0.1", "7f000001"],
      [4, "255.255.255.255", "ffffffff"],
      [4, "256.0.0.1", UV_EINVAL],
      [4, "01.2.3.4", UV_EINVAL],
      [4, "1.2.3", UV_EINVAL],
      [4, "1.2.3.4%1", UV_EINVAL],
      [4, "::1", UV_EINVAL],
      [4, null, UV_EINVAL],
      [6, "::", "00000000000000000000000000000000"],
      [6, "FE80::2acf:daff:fedd:342a", "fe800000000000002acfdafffedd342a"],
      [6, "::ffff:1.2.3.4", "00000000000000000000ffff01020304"],
      [6, "fe80::1%anything", "fe800000000000000000000000000001"],
      [6, "1::2::3", UV_EINVAL],
      [6, "12345::", UV_EINVAL],
      [6, "1:2:3:4:5:6:7:8:9", UV_EINVAL],
      [6, "1.2.3.4", UV_EINVAL],
      [6, "", UV_EINVAL],
      [0, "1.2.3.4", UV_EAFNOSUPPORT],
    ];
    expect(await callEach("inetPton", rows)).toEqual(rows.map(row => row[2]));
  });

  test.concurrent("uv_inet_ntop shortens the longest run of zeros and requires space for the NUL", async () => {
    const rows = [
      [4, "7f000001", 10, "127.0.0.1"],
      [4, "7f000001", 9, UV_ENOSPC],
      [6, "00000000000000000000000000000001", 4, "::1"],
      [6, "00000000000000000000000000000001", 3, UV_ENOSPC],
      [6, "00010000000000020000000000000003", 64, "1:0:0:2::3"],
      [6, "00010000000200030004000500060007", 64, "1:0:2:3:4:5:6:7"],
      [6, "00000000000000000000ffff01020304", 64, "::ffff:1.2.3.4"],
      [6, "00000000000000000000000001020304", 64, "::1.2.3.4"],
      [0, "7f000001", 64, UV_EAFNOSUPPORT],
    ];
    const results = await evaluate(
      `${JSON.stringify(rows)}.map(([family, hex, size]) => addon.inetNtop(family, Buffer.from(hex, "hex"), size))`,
    );
    expect(results).toEqual(rows.map(row => row[3]));
  });

  test.concurrent("uv_ip4_addr and uv_ip6_addr fill a sockaddr that the uv_ip*_name functions read", async () => {
    const named = (name: string) => ({ name, genericName: name, port: "1f90", otherFamily: UV_EAFNOSUPPORT });
    // A zone is the index of an interface on Windows, and its name elsewhere.
    const [{ text: zone }] = await callEach("fillBuffer", [["uv_if_indextoiid", 256, "1"]]);
    expect(
      await callEach("ipAddr", [
        [4, "10.1.2.3", 8080],
        [4, "10.1.2", 8080],
        [6, "2001:db8::1", 8080],
        [6, `fe80::1%${zone}`, 8080],
        [6, "fe80::1%no-such-interface", 8080],
        [6, `1111:2222:3333:4444:5555:6666:123.123.123.123%${zone}`, 8080],
        [6, `1111:2222:3333:4444:5555:6666:7777:8888:9999%${zone}`, 8080],
      ]),
    ).toEqual([
      { rc: 0, ...named("10.1.2.3") },
      { rc: UV_EINVAL, ...named("0.0.0.0") },
      { rc: 0, scope: 0, ...named("2001:db8::1") },
      { rc: 0, scope: 1, ...named("fe80::1") },
      { rc: 0, scope: 0, ...named("fe80::1") },
      { rc: 0, scope: 1, ...named("1111:2222:3333:4444:5555:6666:7b7b:7b7b") },
      { rc: UV_EINVAL, scope: 1, ...named("::") },
    ]);
  });

  test.concurrent.each([
    ["uv_os_gethostname", null, os.hostname()],
    ["uv_if_indextoiid", "1", isWindows ? "1" : isMacOS ? "lo0" : undefined],
    ["uv_if_indextoname", "1", isMacOS ? "lo0" : undefined],
  ])("%s requires space for the NUL", async (name, arg, expected) => {
    const [full, ...others] = await evaluate(
      `(() => {
        const call = capacity => addon.fillBuffer(${JSON.stringify(name)}, capacity, ${JSON.stringify(arg)});
        const full = call(4096);
        return [full, call(full.size + 1), call(full.size), call(1), call(0)];
      })()`,
    );
    const size = Buffer.byteLength(full.text);
    expect(full).toEqual({ rc: 0, size, text: expected ?? expect.stringMatching(/./) });
    const tooSmall = { rc: UV_ENOBUFS, size: size + 1 };
    expect(others).toEqual([full, tooSmall, tooSmall, { rc: UV_EINVAL, size: 0 }]);
  });

  test.concurrent("uv_if_indextoname fails for an unknown index", async () => {
    expect(await callEach("fillBuffer", [["uv_if_indextoname", 64, "999999"]])).toEqual([
      { rc: isWindows ? UV_ENOENT : -constants.errno.ENXIO, size: 64 },
    ]);
  });

  test.concurrent("uv_os_setpriority and uv_os_getpriority agree with node:os", async () => {
    await using idle = Bun.spawn({ cmd: [bunExe(), "-e", "console.log(); setInterval(() => {}, 1e6)"], env: bunEnv });
    // At the lowest priority it could take long to start.
    await idle.stdout.getReader().read();
    const result = await evaluate(`{
      own: [addon.getPriority(0), require("os").getPriority()],
      set: addon.setPriority(${idle.pid}, 19),
      get: addon.getPriority(${idle.pid}),
      outOfRange: [addon.setPriority(0, 20), addon.setPriority(0, -21)],
      noProcess: [addon.getPriority(0x7ffffffc)[0], addon.setPriority(0x7ffffffc, 0)],
    }`);
    expect(result).toEqual({
      own: [[0, result.own[1]], expect.any(Number)],
      set: 0,
      get: [0, 19],
      outOfRange: [UV_EINVAL, UV_EINVAL],
      noProcess: [UV_ESRCH, UV_ESRCH],
    });
    expect(os.getPriority(idle.pid)).toBe(19);
  });

  test.concurrent("uv_guess_handle knows the descriptors of node:fs", async () => {
    const result = await evaluate(`[
      require("fs").openSync(process.execPath),
      require("fs").openSync(require("os").devNull),
      1,
      -1,
      99999,
    ].map(fd => addon.guessHandle(fd))`);
    expect(result).toEqual(["file", "file", "pipe", "unknown", "unknown"]);
  });

  test.concurrent("uv_guess_handle recognizes a terminal", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `process.exitCode = require(${JSON.stringify(addonPath)}).guessHandle(0) === "tty" ? 42 : 1`,
      ],
      env: bunEnv,
      terminal: { data() {} },
    });
    const exitCode = await proc.exited;
    proc.terminal?.close();
    expect(exitCode).toBe(42);
  });

  // A socket has no descriptor of the C runtime on Windows.
  test.concurrent.skipIf(isWindows)("uv_guess_handle tells sockets apart", async () => {
    const result = await evaluate(`await (async () => {
      using tcp = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      const udp = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
      const names = [tcp.fd, udp.fd].map(fd => addon.guessHandle(fd));
      udp.close();
      return names;
    })()`);
    expect(result).toEqual(["tcp", "udp"]);
  });

  test.concurrent("uv_clock_gettime, uv_gettimeofday and uv_sleep", async () => {
    const [before, result, after] = await evaluate("[Date.now(), addon.testClocks(), Date.now()]");
    expect(result).toMatchObject({
      monotonic: 0,
      realtime: 0,
      timeofday: 0,
      unknownClock: UV_EINVAL,
      nullTimespec: UV_EFAULT,
      nullTimeval: UV_EINVAL,
    });
    // The addon sleeps for 50ms. The margins are for the timer ticks of Windows.
    expect(result.sleptMs).toBeWithin(25, after - before + 50);
    expect(result.realtimeMs).toBeWithin(before, after + 50);
    expect(result.timeofdayMs).toBeWithin(before, after + 50);
  });

  test.concurrent.if(isLinux)("uv_sleep(0) gives up the processor", async () => {
    expect(await evaluate("addon.testSleepZero(100)")).toBeGreaterThan(10);
  });

  test.concurrent("uv_os_uname and uv_get_free_memory agree with node:os", async () => {
    const result = await evaluate("addon.testSystem()");
    expect(result).toEqual({
      rc: 0,
      nullUname: UV_EINVAL,
      sysname: os.type(),
      release: os.release(),
      // uname() reformats the text of the sysctl that os.version() reads.
      version: isMacOS || isFreeBSD ? expect.stringContaining(os.type()) : os.version(),
      machine: isLinux && isArm64 ? "aarch64" : os.machine(),
      freeMemory: expect.any(Number),
    });
    expect(result.freeMemory).toBeWithin(1024 * 1024, os.totalmem());
  });

  test.concurrent("uv_os_uname copies nothing from after the end of the strings", async () => {
    expect(await evaluate("addon.testUnameJunk()")).toEqual({ rc: 0, sysname: 0, release: 0, version: 0, machine: 0 });
  });

  test.concurrent("uv_getrusage and uv_getrusage_thread agree with process.resourceUsage", async () => {
    const [, before, result, after] = await evaluate(
      "[addon.testRusage(100_000), process.resourceUsage(), addon.testRusage(0), process.resourceUsage()]",
    );
    expect(result.rc).toBe(0);
    expect(result.userCPUTime + result.systemCPUTime).toBeGreaterThanOrEqual(100_000);
    expect(result.newThreadUs).toBeWithin(0, 50_000);
    expect(result.maxRSS).toBeWithin(1024, os.totalmem() / 1024);
    const fields = ["userCPUTime", "systemCPUTime", "minorPageFault", "majorPageFault", "swappedOut"];
    fields.push("fsRead", "fsWrite", "voluntaryContextSwitches", "involuntaryContextSwitches");
    // On macOS JS gets the peak of the physical footprint.
    if (!isMacOS) fields.push("maxRSS");
    for (const field of fields) {
      expect({ field, isWithin: before[field] <= result[field] && result[field] <= after[field] }).toEqual({
        field,
        isWithin: true,
      });
    }
  });

  test.concurrent("uv_buf_init, uv_loop_size, uv_setup_args and uv_library_shutdown", async () => {
    // The thread pool outlives uv_library_shutdown.
    const result = await evaluate(`[addon.testSmallHelpers(), (await require("fs").promises.stat(".")).isDirectory()]`);
    expect(result).toEqual([{ isBaseKept: 1, len: 4000000000, isLoopSizeRight: 1, argv0: "program" }, true]);
  });
});
