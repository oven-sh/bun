import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir, tempDirWithFiles } from "harness";
import { existsSync, readFileSync } from "node:fs";
import { constants } from "node:os";
import path from "node:path";
import { npmAtOneMoment } from "../_util/npm-at-one-moment";
import source from "./uv-stub-stuff/uv_impl.c";

// On Windows libuv defines its own error numbers, while os.constants.errno holds the C runtime's.
const UV_EBUSY = isWindows ? -4082 : -constants.errno.EBUSY;
const UV_ECANCELED = isWindows ? -4081 : -constants.errno.ECANCELED;
const UV_EINVAL = isWindows ? -4071 : -constants.errno.EINVAL;
const UV_ENOBUFS = isWindows ? -4060 : -constants.errno.ENOBUFS;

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

  describe("uv_poll_t", () => {
    // `await next()` is the next poll_cb. One that nothing awaits is printed.
    const withPoll = (script: string) => `
      const [READABLE, WRITABLE, DISCONNECT, PRIORITIZED] = [1, 2, 4, 8];
      const unexpected = (...args) => console.log("unexpected", ...args);
      let onPoll = unexpected;
      const uv = addon.getPollBindings((...args) => onPoll(...args));
      const next = () => new Promise(resolve => {
        onPoll = (status, handle, events) => {
          onPoll = unexpected;
          resolve(status + " " + events);
        };
      });
      const turn = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));
      const errorName = code => require("node:util").getSystemErrorName(code);
      const [socket, peer] = uv.socketPair();
      (async () => { ${script} })();
    `;

    async function expectLines(script: string, ...lines: string[]) {
      expect(await runInChild(script)).toEqual({ stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0 });
    }

    test.concurrent("calls back for as long as the socket is readable", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          console.log("non-blocking", uv.recv(socket), "active", uv.isActive(poll));
          console.log("start", uv.start(poll, READABLE), "active", uv.isActive(poll));
          await turn();
          uv.send(peer);
          console.log(await next());
          console.log(await next());
          console.log("recv", uv.recv(socket));
          await turn();
          uv.close(poll);
          console.log("active", uv.isActive(poll));
        `),
        "non-blocking -1 active 0",
        "start 0 active 1",
        "ready 1",
        "ready 1",
        "recv 1",
        "active 0",
      ),
    );

    test.concurrent("uv_poll_start replaces the events", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          uv.start(poll, READABLE | WRITABLE);
          console.log(await next());
          uv.start(poll, READABLE);
          await turn();
          uv.send(peer);
          console.log(await next());
          uv.start(poll, WRITABLE);
          console.log(await next());
          uv.start(poll, READABLE | WRITABLE);
          // kqueue reports one direction at a time.
          let seen = 0;
          onPoll = (status, handle, events) => {
            if ((seen |= events) !== (READABLE | WRITABLE)) return;
            console.log("both");
            uv.close(poll);
          };
        `),
        "ready 2",
        "ready 1",
        "ready 2",
        "both",
      ),
    );

    test.concurrent.each([
      ["uv_poll_stop", "uv.stop(poll)"],
      ["uv_poll_start without events", "uv.start(poll, 0)"],
      ["uv_poll_stop on an addon thread", "uv.stop(poll, 0, true)"],
    ])("%s stops the handle until it is started again", (_, stop) =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          for (let i = 0; i < 2; i++) {
            uv.start(poll, WRITABLE);
            console.log(await next(), "stop", ${stop}, ${stop}, "active", uv.isActive(poll));
            await turn();
          }
        `),
        "ready 2 stop 0 0 active 0",
        "ready 2 stop 0 0 active 0",
      ),
    );

    test.concurrent("can be initialized, started and closed on an addon thread", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket, 0, true);
          console.log("start", uv.start(poll, WRITABLE, true));
          console.log(await next());
          uv.close(poll, 0, true);
          await turn();
        `),
        "start 0",
        "ready 2",
      ),
    );

    test.concurrent("keeps the process alive until it is unref'd", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          uv.start(poll, READABLE);
          await turn();
          setTimeout(() => uv.send(peer), 20).unref();
          console.log(await next(), "recv", uv.recv(socket));
          uv.unref(poll);
        `),
        "ready 1 recv 1",
      ),
    );

    test.concurrent.each(["stop", "close"])("poll_cb can %s another handle that is ready", method =>
      expectLines(
        withPoll(`
          const polls = [uv.init(socket), uv.init(peer)];
          for (const poll of polls) uv.start(poll, WRITABLE);
          onPoll = status => {
            console.log(status);
            for (const poll of polls) uv.${method}(poll);
          };
        `),
        "ready",
      ),
    );

    test.concurrent("a new handle doesn't get the event of the socket's last handle", () =>
      expectLines(
        withPoll(`
          const sockets = [socket, peer];
          for (const each of sockets) uv.send(each);
          for (const each of sockets) uv.waitReadable(each);
          for (const each of sockets) uv.start(uv.init(each), READABLE);
          const first = await new Promise(resolve => (onPoll = (status, handle) => resolve(handle)));
          onPoll = unexpected;
          const second = 1 - first;
          uv.close(second);
          uv.recv(sockets[second]);
          const poll = uv.init(sockets[second]);
          uv.start(poll, READABLE);
          uv.close(first);
          await turn();
          uv.send(sockets[first]);
          console.log(await next());
          uv.close(poll);
        `),
        "ready 1",
      ),
    );

    test.concurrent("only one handle of a socket can be started", () =>
      expectLines(
        withPoll(`
          const [reader, writer] = [uv.init(socket), uv.init(socket)];
          uv.start(reader, READABLE);
          console.log(errorName(uv.start(writer, WRITABLE)), "active", uv.isActive(writer));
          const third = uv.init(socket);
          console.log(third < 0 ? errorName(third) : "initialized");
          uv.stop(writer);
          uv.send(peer);
          console.log(await next());
          uv.close(reader);
          console.log("start", uv.start(writer, WRITABLE), await next());
          uv.close(writer);
        `),
        "EEXIST active 0",
        isWindows ? "initialized" : "EEXIST",
        "ready 1",
        "start 0 ready 2",
      ),
    );

    test.concurrent.each([
      ["READABLE", "ready 1"],
      ["READABLE | DISCONNECT", "ready 5"],
      // kqueue reports a disconnect as a part of a read event.
      ...(isLinux || isWindows ? [["DISCONNECT", "ready 4"]] : []),
    ])("reports the peer's shutdown to a handle that waits for %s", (events, expected) =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          uv.start(poll, ${events});
          await turn();
          uv.shutdown(peer);
          console.log(await next());
          uv.close(poll);
        `),
        expected,
      ),
    );

    // Only epoll reports UV_PRIORITIZED.
    test.concurrent.skipIf(!isLinux)("reports urgent data as UV_PRIORITIZED", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          uv.start(poll, PRIORITIZED);
          uv.send(peer);
          await turn();
          uv.send(peer, 1);
          console.log(await next());
          uv.close(poll);
        `),
        "ready 8",
      ),
    );

    // Only epoll reports UV_PRIORITIZED.
    test.concurrent.skipIf(!isLinux)("an error alone doesn't stop a handle that waits for UV_PRIORITIZED", () =>
      expectLines(
        withPoll(`
          const [reader, writer] = uv.pipe();
          uv.closeSocket(reader);
          const poll = uv.init(writer);
          for (const events of [READABLE | PRIORITIZED, READABLE]) {
            uv.start(poll, events);
            console.log(await next(), "active", uv.isActive(poll));
          }
        `),
        "ready 9 active 1",
        "EBADF 0 active 0",
      ),
    );

    test.concurrent("reports a reset connection", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          uv.start(poll, READABLE);
          uv.closeSocket(peer, 1);
          console.log(await next(), "active", uv.isActive(poll));
          uv.close(poll);
        `),
        isLinux ? "EBADF 0 active 0" : "ready 1 active 1",
      ),
    );

    // Windows can only poll sockets.
    test.concurrent.skipIf(isWindows)("uv_poll_init watches a pipe and reports its hangup", () =>
      expectLines(
        withPoll(`
          const fs = require("node:fs");
          const [reader, writer] = uv.pipe();
          const poll = uv.init(reader, 1);
          uv.start(poll, READABLE);
          fs.writeSync(writer, "x");
          console.log(await next(), "read", fs.readSync(reader, Buffer.alloc(1)));
          fs.closeSync(writer);
          console.log(await next(), "read", fs.readSync(reader, Buffer.alloc(1)));
          uv.close(poll);
        `),
        "ready 1 read 1",
        "ready 1 read 0",
      ),
    );

    // Windows can only poll sockets.
    test.concurrent.skipIf(isWindows)("watches an epoll or kqueue fd", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(uv.createEventQueue(socket), 1);
          uv.start(poll, READABLE);
          await turn();
          uv.send(peer);
          console.log(await next());
          uv.close(poll);
        `),
        "ready 1",
      ),
    );

    // Windows has no dup2() for sockets.
    test.concurrent.skipIf(isWindows)("watches an fd that was closed before its last handle, and restored", () =>
      expectLines(
        withPoll(`
          const [fd] = uv.pipe();
          uv.dup2(socket, fd);
          const last = uv.init(fd);
          uv.start(last, READABLE);
          await turn();
          uv.closeSocket(fd);
          uv.close(last);
          uv.dup2(socket, fd);
          const poll = uv.init(fd);
          console.log("handle", poll);
          uv.start(poll, WRITABLE);
          console.log(await next());
          uv.close(poll);
        `),
        "handle 1",
        "ready 2",
      ),
    );

    // epoll and kqueue don't report that an fd was closed.
    test.concurrent.skipIf(!isWindows)("closing the socket stops the handle", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          uv.start(poll, READABLE);
          await turn();
          uv.closeSocket(socket);
          process.on("exit", () => console.log("active", uv.isActive(poll)));
        `),
        "active 0",
      ),
    );

    // A net.Socket has no fd on Windows.
    test.concurrent.skipIf(isWindows)("watches a paused net.Socket, which still reads afterwards", () =>
      expectLines(
        withPoll(`
          const net = require("node:net");
          const { once } = require("node:events");
          const server = net.createServer({ pauseOnConnect: true }).listen(0, "127.0.0.1");
          await once(server, "listening");
          const client = net.connect(server.address().port, "127.0.0.1");
          const [paused] = await once(server, "connection");
          const poll = uv.init(paused._handle.fd);
          uv.start(poll, READABLE);
          client.write("hello");
          console.log(await next());
          uv.close(poll);
          console.log(String(await once(paused.resume(), "data")));
          client.end();
          server.close();
        `),
        "ready 1",
        "hello",
      ),
    );

    test.concurrent("returns an error for what can't be watched", () =>
      expectLines(
        withPoll(`
          console.log(errorName(uv.init(-1)));
          console.log(errorName(uv.init(require("node:fs").openSync(process.execPath), 1)));
          const poll = uv.init(socket);
          // On Windows a restart doesn't look at the socket.
          if (process.platform !== "win32") uv.start(poll, READABLE);
          uv.closeSocket(socket);
          // libuv aborts on both.
          console.log(errorName(uv.start(poll, 16)));
          console.log(uv.start(poll, WRITABLE) < 0, "active", uv.isActive(poll));
        `),
        isWindows ? "ENOTSOCK" : "EBADF",
        isWindows ? "ENOTSOCK" : isLinux ? "EPERM" : "EINVAL",
        "EINVAL",
        "true active 0",
      ),
    );

    test.concurrent("an exception thrown by JS called from poll_cb is reported as uncaught", () =>
      expectLines(
        withPoll(`
          const poll = uv.init(socket);
          uv.start(poll, WRITABLE);
          onPoll = () => {
            throw new Error("thrown from inside poll_cb");
          };
          process.once("uncaughtException", async error => {
            console.log(error.message, await next());
            uv.close(poll);
          });
        `),
        "thrown from inside poll_cb ready 2",
      ),
    );

    test.concurrent("a Worker's handle on uv_default_loop calls back on the main thread, and outlives it", () => {
      const script = `
        const { parentPort, workerData: [socket, events] } = require("node:worker_threads");
        const uv = require(${JSON.stringify(addonPath)}).getPollBindings();
        const poll = uv.init(socket);
        uv.start(poll, events);
        parentPort.postMessage(poll);
        setInterval(() => {}, 1e6);
      `;
      return expectLines(
        withPoll(`
          const { Worker } = require("node:worker_threads");
          const worker = new Worker(${JSON.stringify(script)}, { eval: true, workerData: [socket, READABLE] });
          const [poll] = await require("node:events").once(worker, "message");
          await worker.terminate();
          uv.send(peer);
          console.log(await next());
          uv.close(poll);
        `),
        "ready 1",
      );
    });

    test.concurrent.each([
      ["closes the handle", "uv.close(poll)", "exit 0"],
      ["leaves it to a cleanup hook", "uv.closeAtCleanup(poll); uv.unref(poll)", "exit 0"],
      ["leaves it started", "uv.unref(poll)", "exit 0"],
      ["calls process.exit() in poll_cb", "uv.closeAtCleanup(poll); onPoll = () => process.exit(2)", "exit 2"],
      ["is terminated", `uv.closeAtCleanup(poll); parentPort.postMessage("terminate")`, "exit 1"],
    ])("calls back in a Worker that then %s", (_, end, expected) => {
      const script =
        `const addon = require(${JSON.stringify(addonPath)});` +
        withPoll(`
          const { parentPort } = require("node:worker_threads");
          const poll = uv.init(socket);
          uv.start(poll, WRITABLE);
          parentPort.postMessage(await next());
          onPoll = () => {};
          ${end};
        `);
      return expectLines(
        `const { Worker } = require("node:worker_threads");
         const worker = new Worker(${JSON.stringify(script)}, { eval: true });
         worker.on("message", message => (message === "terminate" ? worker.terminate() : console.log(message)));
         worker.on("exit", code => console.log("exit", code));`,
        "ready 2",
        expected,
      );
    });
  });
});
