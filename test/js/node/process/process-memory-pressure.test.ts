import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows } from "harness";
import { closeSync, constants, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";

// process.on("memoryPressure") is a Bun extension. These tests drive the
// emit path synthetically via bun:internal-for-testing since real OS memory
// pressure cannot be induced reliably (and PSI trigger creation requires
// CAP_SYS_RESOURCE on Linux kernels before 6.6, which CI containers lack).
// The one test that arms a real PSI trigger first checks that this process
// is allowed to create one, and is skipped otherwise.

async function run(src: string, env = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: { ...bunEnv, ...env },
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function canArmPsiTriggerAt(path: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
  } catch {
    return false;
  }
  try {
    // The trigger format from Documentation/accounting/psi.rst. The kernel
    // sample writes strlen + 1 bytes, so the NUL is part of the write.
    writeSync(fd, Buffer.from("some 150000 2000000\0"));
    return true;
  } catch {
    return false;
  } finally {
    closeSync(fd);
  }
}

// The same two files, in the same order, that Bun tries when a listener is
// added: the system-wide PSI file, then this process's own cgroup v2 file.
function canArmPsiTrigger(): boolean {
  if (!isLinux) return false;
  if (canArmPsiTriggerAt("/proc/pressure/memory")) return true;
  let cgroup: string;
  try {
    cgroup = readFileSync("/proc/self/cgroup", "utf8");
  } catch {
    return false;
  }
  const entry = cgroup.split("\n").find(line => line.startsWith("0::"));
  if (entry === undefined) return false;
  const rest = entry.slice("0::".length).replace(/^\//, "");
  return canArmPsiTriggerAt(`/sys/fs/cgroup/${rest}${rest ? "/" : ""}memory.pressure`);
}

describe.concurrent("process.on('memoryPressure')", () => {
  test("listener receives level argument", async () => {
    const { stdout, stderr, exitCode } = await run(/* js */ `
      const { emitMemoryPressure } = require("bun:internal-for-testing");
      const seen = [];
      process.on("memoryPressure", level => seen.push(level));
      emitMemoryPressure("warning");
      emitMemoryPressure("critical");
      process.stdout.write(JSON.stringify(seen));
    `);
    expect({ stdout, stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify(["warning", "critical"]),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  test("arms on first listener and disarms on last removal", async () => {
    const { stdout, stderr, exitCode } = await run(/* js */ `
      const { emitMemoryPressure, isMemoryPressureWatcherInstalled } = require("bun:internal-for-testing");
      const seen = [];
      const installed = [];
      const a = level => seen.push("a:" + level);
      const b = level => seen.push("b:" + level);
      installed.push(isMemoryPressureWatcherInstalled()); // false: no listeners yet
      process.on("memoryPressure", a);
      installed.push(isMemoryPressureWatcherInstalled()); // true: first listener armed it
      process.on("memoryPressure", b);
      installed.push(isMemoryPressureWatcherInstalled()); // true: still armed
      emitMemoryPressure("warning");
      process.off("memoryPressure", a);
      installed.push(isMemoryPressureWatcherInstalled()); // true: one listener left
      emitMemoryPressure("critical");
      process.off("memoryPressure", b);
      installed.push(isMemoryPressureWatcherInstalled()); // false: last listener removed
      // No listeners registered; emit should be a no-op.
      emitMemoryPressure("critical");
      // Re-arm and emit again to prove the watcher can be reinstalled.
      process.on("memoryPressure", a);
      installed.push(isMemoryPressureWatcherInstalled()); // true: re-armed
      emitMemoryPressure("warning");
      process.off("memoryPressure", a);
      installed.push(isMemoryPressureWatcherInstalled()); // false: disarmed again
      process.stdout.write(JSON.stringify({ seen, installed }));
    `);
    expect({ stdout, stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({
        seen: ["a:warning", "b:warning", "b:critical", "a:warning"],
        installed: [false, true, true, true, false, true, false],
      }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  test("process.once works", async () => {
    const { stdout, exitCode } = await run(/* js */ `
      const { emitMemoryPressure } = require("bun:internal-for-testing");
      const seen = [];
      process.once("memoryPressure", level => seen.push(level));
      emitMemoryPressure("critical");
      emitMemoryPressure("critical");
      process.stdout.write(JSON.stringify(seen));
    `);
    expect(stdout).toBe(JSON.stringify(["critical"]));
    expect(exitCode).toBe(0);
  });

  test("listener does not keep the event loop alive", async () => {
    const { stdout, exitCode } = await run(/* js */ `
      process.on("memoryPressure", () => {});
      process.stdout.write("done");
    `);
    expect(stdout).toBe("done");
    expect(exitCode).toBe(0);
  });

  test("the watcher is released when the VM is destroyed with a listener", async () => {
    const result = await run(`process.on("memoryPressure", () => {}); process.stdout.write("done");`, {
      BUN_DESTRUCT_VM_ON_EXIT: "1",
      ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
      LSAN_OPTIONS: `print_suppressions=0:suppressions=${join(import.meta.dirname, "../../../leaksan.supp")}`,
    });
    expect(result).toEqual({ stdout: "done", stderr: "", exitCode: 0 });
  });

  // psi_write() in kernel/sched/psi.c overwrites the last byte of the write
  // with NUL before it parses the trigger. A write without its own NUL loses
  // the last digit of the window, and the kernel rejects the trigger.
  test.skipIf(!isLinux)("the PSI trigger write ends in NUL", async () => {
    const { stdout, stderr, exitCode } = await run(/* js */ `
      const { memoryPressurePsiTrigger } = require("bun:internal-for-testing");
      process.stdout.write(memoryPressurePsiTrigger());
    `);
    expect(stderr.trim()).toBe("");
    expect(stdout).toMatch(/^(some|full) \d+ \d+\0$/);
    // The other two rules psi_trigger_create() applies to an unprivileged
    // writer: the threshold fits in the window, and the window is N * 2 s.
    const [, thresholdUs, windowUs] = stdout.slice(0, -1).split(" ").map(Number);
    expect({
      thresholdFitsWindow: thresholdUs <= windowUs,
      windowRemainderUs: windowUs % 2_000_000,
    }).toEqual({ thresholdFitsWindow: true, windowRemainderUs: 0 });
    expect(exitCode).toBe(0);
  });

  // psi_trigger_create() seeds the trigger window from the rtpoll total, but
  // an unprivileged trigger is evaluated against the avgs total. The rtpoll
  // total only moves while a privileged trigger exists, so on most hosts the
  // first stall after arming counts all stall since boot as growth and fires
  // the trigger (#42783). Bun reads `some total=` at arm time and on each
  // POLLPRI, and emits only once the growth reaches the trigger's threshold.
  test.skipIf(!isLinux)("a PSI event is dropped until the stall grows by the trigger threshold", async () => {
    const { stdout, stderr, exitCode } = await run(/* js */ `
      const { memoryPressurePsiFilter, memoryPressurePsiTrigger } = require("bun:internal-for-testing");
      const thresholdUs = Number(memoryPressurePsiTrigger().toString().split(" ")[1]);
      const psi = someTotalUs =>
        "some avg10=0.00 avg60=0.00 avg300=0.00 total=" + someTotalUs + "\\n" +
        "full avg10=0.00 avg60=0.00 avg300=0.00 total=0\\n";
      // Stall accumulated since boot when the trigger is armed, far above the threshold.
      const armedUs = 3_911_888_025;
      const emitted = memoryPressurePsiFilter(
        psi(armedUs),
        psi(armedUs + 115), // first stall after arming: the false event
        psi(armedUs + 687), // second stall inside the next window: still false
        psi(armedUs + thresholdUs - 1), // one microsecond short of the threshold
        psi(armedUs + thresholdUs), // reached the threshold since arming: real
        psi(armedUs + thresholdUs + 500), // 500 us since the last emitted event
        psi(armedUs + 2 * thresholdUs), // the threshold again since the last emitted event
        "", // unreadable file: keep the kernel's verdict
      );
      process.stdout.write(JSON.stringify({ thresholdUs, emitted }));
    `);
    expect({ stdout, stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({
        thresholdUs: 150_000,
        emitted: [false, false, false, true, false, true, true],
      }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  test.skipIf(!canArmPsiTrigger())("first listener arms a PSI trigger on Linux", async () => {
    const { stdout, stderr, exitCode } = await run(/* js */ `
      const { memoryPressureWatcherHasOsBackend } = require("bun:internal-for-testing");
      const h = () => {};
      const before = memoryPressureWatcherHasOsBackend();
      process.on("memoryPressure", h);
      const armed = memoryPressureWatcherHasOsBackend();
      process.off("memoryPressure", h);
      const after = memoryPressureWatcherHasOsBackend();
      process.stdout.write(JSON.stringify({ before, armed, after }));
    `);
    expect({ stdout, stderr: stderr.trim() }).toEqual({
      stdout: JSON.stringify({ before: false, armed: true, after: false }),
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // The watcher waits on events of the test in place of the kernel's, which are
  // shared by every process. An auto-reset event does what the kernel's pulse
  // does: it wakes the watcher, which then finds it unset.
  describe.skipIf(!isWindows)("Windows", () => {
    const watch = (lowMemory: string, highCommit: string, body: string) =>
      run(/* js */ `
        const { dlopen } = require("bun:ffi");
        const { memoryPressureWatchEvents } = require("bun:internal-for-testing");
        const { CreateEventW, SetEvent, ResetEvent, QueryMemoryResourceNotification } = dlopen("kernel32.dll", {
          CreateEventW: { args: ["ptr", "i32", "i32", "ptr"], returns: "ptr" },
          SetEvent: { args: ["ptr"], returns: "i32" },
          ResetEvent: { args: ["ptr"], returns: "i32" },
          QueryMemoryResourceNotification: { args: ["ptr", "ptr"], returns: "i32" },
        }).symbols;
        const autoReset = () => CreateEventW(null, 0, 0, null);
        const manualReset = () => CreateEventW(null, 1, 0, null);
        const none = () => 0;
        const state = new Int32Array(1);
        const isSet = event => QueryMemoryResourceNotification(event, state) && state[0];

        const seen = [];
        const until = async condition => {
          while (!condition()) await Bun.sleep(1);
        };
        // The watcher takes the signal only in its wait for all the events: not
        // in the holdoff, and not before it has decided on the previous wake.
        const wake = event => {
          SetEvent(event);
          return until(() => !isSet(event) || seen.length);
        };

        const lowMemory = ${lowMemory}();
        const highCommit = ${highCommit}();
        process.on("memoryPressure", level => seen.push(level));
        if (!memoryPressureWatchEvents(lowMemory, highCommit)) throw new Error("the watcher was not replaced");
        // On a machine that is short of memory, the watcher that was replaced has posted already.
        await Bun.sleep(1);
        seen.length = 0;
        ${body}
        process.stdout.write(JSON.stringify(seen));
      `);

    test("a wake that finds the event unset emits nothing and starts no holdoff", async () => {
      const result = await watch(
        "autoReset",
        "autoReset",
        /* js */ `
          await wake(lowMemory);
          await wake(highCommit);
          await wake(lowMemory);
        `,
      );
      expect(result).toEqual({ stdout: "[]", stderr: "", exitCode: 0 });
    });

    test("high commit that ends while the page file grows emits nothing", async () => {
      const result = await watch(
        "autoReset",
        "manualReset",
        /* js */ `
          SetEvent(highCommit);
          // As long as the kernel takes. Nothing tells that a manual-reset event has woken its waiter.
          Bun.sleepSync(20);
          ResetEvent(highCommit);
          await wake(lowMemory);
        `,
      );
      expect(result).toEqual({ stdout: "[]", stderr: "", exitCode: 0 });
    });

    test.each([
      ["lowMemory", "highCommit", "manualReset", "autoReset"],
      ["highCommit", "lowMemory", "autoReset", "manualReset"],
    ])("%s that stays set emits once, also right after a wake by %s", async (set, woken, lowMemory, highCommit) => {
      const result = await watch(
        lowMemory,
        highCommit,
        /* js */ `
          await wake(${woken});
          seen.push("set");
          SetEvent(${set});
          await until(() => seen.length > 1);
          // Without the holdoff the event, which is still set, emits again in this window.
          for (let i = 0; i < 20; i++) await Bun.sleep(1);
        `,
      );
      expect(result).toEqual({ stdout: JSON.stringify(["set", "critical"]), stderr: "", exitCode: 0 });
    });

    test("low memory emits where there is no high commit event", async () => {
      const result = await watch(
        "manualReset",
        "none",
        /* js */ `
          SetEvent(lowMemory);
          await until(() => seen.length);
        `,
      );
      expect(result).toEqual({ stdout: JSON.stringify(["critical"]), stderr: "", exitCode: 0 });
    });

    test.each(["LowMemoryCondition", "HighCommitCondition"])("a listener holds the kernel's %s", async name => {
      const result = await run(/* js */ `
        const { dlopen, ptr } = require("bun:ffi");
        const { NtOpenEvent, NtCompareObjects } = dlopen("ntdll.dll", {
          NtOpenEvent: { args: ["ptr", "u32", "ptr"], returns: "i32" },
          NtCompareObjects: { args: ["u64", "u64"], returns: "i32" },
        }).symbols;
        const name = Buffer.from("\\\\KernelObjects\\\\${name}", "utf16le");
        const unicodeString = new BigUint64Array([BigInt(name.length * 0x10001), BigInt(ptr(name))]);
        const objectAttributes = new BigUint64Array([48n, 0n, BigInt(ptr(unicodeString)), 0n, 0n, 0n]);
        const opened = new BigUint64Array(1);
        const SYNCHRONIZE = 0x100000;
        const status = NtOpenEvent(opened, SYNCHRONIZE, objectAttributes);
        const otherHandles = () => {
          let count = 0;
          for (let handle = 4n; handle < 0x4000n; handle += 4n)
            if (handle !== opened[0] && NtCompareObjects(handle, opened[0]) === 0) count++;
          return count;
        };
        const h = () => {};
        const before = otherHandles();
        process.on("memoryPressure", h);
        const armed = otherHandles() - before;
        process.off("memoryPressure", h);
        const after = otherHandles() - before;
        process.stdout.write(JSON.stringify({ status, armed, after }));
      `);
      expect(result).toEqual({ stdout: JSON.stringify({ status: 0, armed: 1, after: 0 }), stderr: "", exitCode: 0 });
    });
  });

  test("removing on exit does not crash", async () => {
    const { stdout, exitCode } = await run(/* js */ `
      const h = () => {};
      process.on("memoryPressure", h);
      process.on("exit", () => {
        process.off("memoryPressure", h);
        process.stdout.write("exit");
      });
      process.stdout.write("done ");
    `);
    expect(stdout).toBe("done exit");
    expect(exitCode).toBe(0);
  });
});
