import { spawnSync } from "bun";
import { getEventLoopStats, timerInternals } from "bun:internal-for-testing";
import { heapStats } from "bun:jsc";
import { describe, expect, it } from "bun:test";
import {
  bunEnv,
  bunExe,
  bunRun,
  isDebug,
  isLinux,
  isWindows,
  tempDir,
  tempDirWithFiles,
  withoutAsanQuarantine,
} from "harness";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import path from "node:path";
import timersPromises from "node:timers/promises";

it("setTimeout", async () => {
  var lastID = -1;
  const result = await new Promise((resolve, reject) => {
    var numbers = [];

    for (let i = 0; i < 10; i++) {
      const id = setTimeout(
        (...args) => {
          numbers.push(i);
          if (i === 9) {
            resolve(numbers);
          }
          try {
            expect(args).toStrictEqual(["foo"]);
          } catch (err) {
            reject(err);
          }
        },
        i,
        "foo",
      );
      expect(+id > lastID).toBe(true);
      lastID = id;
    }
  });

  for (let j = 0; j < result.length; j++) {
    expect(result[j]).toBe(j);
  }
  expect(result.length).toBe(10);
});

it("clearTimeout", async () => {
  var called = false;

  // as object
  {
    const id = setTimeout(() => {
      called = true;
      expect.unreachable();
    }, 0);
    clearTimeout(id);

    // assert it doesn't crash if you call clearTimeout twice
    clearTimeout(id);
  }

  // as number
  {
    const id = setTimeout(() => {
      called = true;
      expect.unreachable();
    }, 0);
    clearTimeout(+id);

    // assert it doesn't crash if you call clearTimeout twice
    clearTimeout(+id);
  }

  await new Promise((resolve, reject) => {
    setTimeout(resolve, 10);
  });
  expect(called).toBe(false);
});

it("clearTimeout and clearInterval look a numeric id up by value, whichever way JSC boxes the number", async () => {
  // The same integer as a double-boxed JSValue: a Float64Array element never
  // comes back as an int32, and -0 cannot be one.
  const asDouble = n => new Float64Array([n])[0];
  const fired = [];

  const timeoutViaClearTimeout = setTimeout(() => fired.push("timeoutViaClearTimeout"), 0);
  const timeoutViaClearInterval = setTimeout(() => fired.push("timeoutViaClearInterval"), 0);
  const intervalViaClearInterval = setInterval(() => fired.push("intervalViaClearInterval"), 1);
  const intervalViaClearTimeout = setInterval(() => fired.push("intervalViaClearTimeout"), 1);
  const kept = setTimeout(() => fired.push("kept"), 0);
  const timers = [
    timeoutViaClearTimeout,
    timeoutViaClearInterval,
    intervalViaClearInterval,
    intervalViaClearTimeout,
    kept,
  ];

  try {
    expect(asDouble(+timeoutViaClearTimeout)).toBe(+timeoutViaClearTimeout);
    clearTimeout(asDouble(+timeoutViaClearTimeout));
    clearInterval(asDouble(+timeoutViaClearInterval));
    clearInterval(asDouble(+intervalViaClearInterval));
    clearTimeout(asDouble(+intervalViaClearTimeout));

    // Numbers that do not name a timer clear nothing and do not throw. The last one
    // would hit `kept` if the value were wrapped into an int32 (ToInt32) instead of compared.
    clearTimeout(+kept + 0.5);
    clearTimeout(-0);
    clearTimeout(NaN);
    clearTimeout(Infinity);
    clearTimeout(2 ** 31);
    clearTimeout(-(2 ** 31) - 1);
    clearTimeout(+kept + 2 ** 32);

    expect(timers.map(t => t._destroyed)).toEqual([true, true, true, true, false]);

    // This timer is due after every timer above, so once it fires each cleared
    // timer would have fired too had it still been armed.
    await new Promise(resolve => setTimeout(resolve, 2));
    expect(fired).toEqual(["kept"]);
  } finally {
    timers.forEach(t => clearTimeout(t));
  }
});

it.todo("setImmediate runs after setTimeout cb", async () => {
  var ranFirst = -1;
  setTimeout(() => {
    if (ranFirst === -1) ranFirst = 1;
  }, 0);
  setImmediate(() => {
    if (ranFirst === -1) ranFirst = 0;
  });

  await Bun.sleep(5);

  expect(ranFirst).toBe(1);
});

it("setTimeout(() => {}, 0)", async () => {
  var called = false;
  setTimeout(() => {
    called = true;
  }, 0);
  await new Promise((resolve, reject) => {
    setTimeout(() => {
      resolve();
    }, 10);
  });
  expect(called).toBe(true);
  var ranFirst = -1;
  setTimeout(() => {
    if (ranFirst === -1) ranFirst = 0;
  }, 1);
  setTimeout(() => {
    if (ranFirst === -1) ranFirst = 1;
  }, 0);

  await new Promise((resolve, reject) => {
    setTimeout(() => {
      resolve();
    }, 10);
  });
  expect(ranFirst).toBe(0);

  ranFirst = -1;

  const id = setTimeout(() => {
    ranFirst = 0;
  }, 0);
  clearTimeout(id);
  await new Promise((resolve, reject) => {
    setTimeout(() => {
      resolve();
    }, 10);
  });
  expect(ranFirst).toBe(-1);
});

it("Bun.sleep", async () => {
  var sleeps = 0;
  await Bun.sleep(0);
  const start = performance.now();
  sleeps++;
  await Bun.sleep(1);
  sleeps++;
  await Bun.sleep(2);
  sleeps++;
  const end = performance.now();
  expect((end - start) * 1000).toBeGreaterThan(2);

  expect(sleeps).toBe(3);
});

it("Bun.sleep propagates exceptions", async () => {
  try {
    await Bun.sleep(1).then(a => {
      throw new Error("TestPassed");
    });
    throw "Should not reach here";
  } catch (err) {
    expect(err.message).toBe("TestPassed");
  }
});

const tolerance = 8;
it("Bun.sleep works with a Date object", async () => {
  const offset = isWindows ? 100 : 10;
  const init = performance.now();
  var ten_ms = new Date();
  ten_ms.setMilliseconds(ten_ms.getMilliseconds() + offset);
  await Bun.sleep(ten_ms);
  expect(Math.ceil(performance.now() - init + tolerance)).toBeGreaterThanOrEqual(offset);
});

it("Bun.sleep(Date) fulfills after Date", async () => {
  const offset = isWindows ? 100 : 50;
  const init = performance.now();
  let ten_ms = new Date();
  ten_ms.setMilliseconds(ten_ms.getMilliseconds() + offset);
  await Bun.sleep(ten_ms);
  expect(Math.ceil(performance.now() - init + tolerance)).toBeGreaterThanOrEqual(offset);
});

it("node.js timers/promises setTimeout propagates exceptions", async () => {
  const { setTimeout } = require("timers/promises");
  try {
    await setTimeout(1).then(a => {
      throw new Error("TestPassed");
    });
    throw "Should not reach here";
  } catch (err) {
    expect(err.message).toBe("TestPassed");
  }
});

it("order of setTimeouts", done => {
  var nums = [];
  var maybeDone = cb => {
    return () => {
      cb();
      if (nums.length === 4) {
        try {
          expect(nums).toEqual([1, 2, 3, 4]);
          done();
        } catch (e) {
          done(e);
        }
      }
    };
  };
  setTimeout(maybeDone(() => nums.push(2)));
  setTimeout(maybeDone(() => nums.push(3), 0));
  setTimeout(maybeDone(() => nums.push(4), 1));
  Promise.resolve().then(maybeDone(() => nums.push(1)));
});

it("setTimeout -> refresh", () => {
  const { exitCode, stdout } = spawnSync({
    cmd: [bunExe(), path.join(import.meta.dir, "setTimeout-unref-fixture.js")],
    env: bunEnv,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString()).toBe("SUCCESS\n");
});

it("setTimeout -> unref -> ref works", () => {
  const { exitCode, stdout } = spawnSync({
    cmd: [bunExe(), path.join(import.meta.dir, "setTimeout-unref-fixture-4.js")],
    env: bunEnv,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString()).toBe("TEST PASSED!\n");
});

it("setTimeout -> ref -> unref works, even if there is another timer", () => {
  const { exitCode, stdout } = spawnSync({
    cmd: [bunExe(), path.join(import.meta.dir, "setTimeout-unref-fixture-2.js")],
    env: bunEnv,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString()).toBe("");
});

it("setTimeout -> ref -> unref works", () => {
  const { exitCode, stdout } = spawnSync({
    cmd: [bunExe(), path.join(import.meta.dir, "setTimeout-unref-fixture-5.js")],
    env: bunEnv,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString()).toBe("");
});

it("setTimeout -> unref doesn't keep event loop alive forever", () => {
  const { exitCode, stdout } = spawnSync({
    cmd: [bunExe(), path.join(import.meta.dir, "setTimeout-unref-fixture-3.js")],
    env: bunEnv,
  });
  expect(exitCode).toBe(0);
  expect(stdout.toString()).toBe("");
});

it("setTimeout -> fire -> unref -> ref does not keep the event loop alive", async () => {
  // After a one-shot timer has fired it is destroyed; calling .unref() then .ref()
  // must not leak an event-loop ref. Previously this would hang forever.
  const src = `
    const t = setTimeout(() => {}, 1);
    setTimeout(() => {
      t.unref();
      t.ref();
      console.log("destroyed=" + t._destroyed);
    }, 20);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 4_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("destroyed=true\n");
  expect(proc.signalCode).toBeNull();
  expect(exitCode).toBe(0);
});

it("setImmediate -> fire -> unref -> ref does not keep the event loop alive", async () => {
  const src = `
    const im = setImmediate(() => {});
    setTimeout(() => {
      im.unref();
      im.ref();
      console.log("destroyed=" + im._destroyed);
    }, 20);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 4_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("destroyed=true\n");
  expect(proc.signalCode).toBeNull();
  expect(exitCode).toBe(0);
});

it("setTimeout should refresh N times", done => {
  const rounds = [];
  let timer = setTimeout(() => {
    rounds.at(-1)?.push("refreshed");
    if (rounds.length === 5) return;
    // Timers run in the order of their deadlines, however late that is.
    const round = [];
    rounds.push(round);
    setTimeout(() => round.push("sooner"), 9);
    expect(timer.refresh()).toBe(timer);
    setTimeout(() => {
      round.push("later");
      if (rounds[4]?.length !== 3) return;
      expect(rounds).toEqual(Array(5).fill(["sooner", "refreshed", "later"]));
      done();
    }, 11);
  }, 10);
});

it("setTimeout if refreshed before run, should reschedule to run later", done => {
  let start = Date.now();
  let timer = setTimeout(() => {
    let end = Date.now();
    expect(end - start).toBeGreaterThan(120);
    done();
  }, 100);

  setTimeout(() => {
    timer.refresh();
  }, 50);
});

it("setTimeout should refresh after already been run", done => {
  let count = 0;
  let timer = setTimeout(() => {
    count++;
  }, 50);

  setTimeout(() => {
    timer.refresh();
    // Long enough for a third run to show.
    setTimeout(() => {
      expect(count).toBe(2);
      done();
    }, 200);
  }, 100);
});

it("setTimeout should not refresh after clearTimeout", done => {
  let count = 0;
  let timer = setTimeout(() => {
    count++;
  }, 50);

  clearTimeout(timer);

  timer.refresh();

  setTimeout(() => {
    expect(count).toBe(0);
    done();
  }, 100);
});

it("setTimeout Timeout objects are unprotected after called", async () => {
  let { promise, resolve } = Promise.withResolvers();

  const initial = heapStats().protectedObjectTypeCounts;
  let remaining = 2;
  setTimeout(() => {
    remaining--;
    if (remaining === 0) resolve();
  }, 0);
  setTimeout(() => {
    remaining--;
    if (remaining === 0) resolve();
  }, 0);
  expect(heapStats().protectedObjectTypeCounts.Timeout || 0).toEqual((initial.Timeout || 0) + 2);

  // Assert it's unprotected.
  await promise;

  expect(heapStats().protectedObjectTypeCounts.Timeout || 0).toEqual(initial.Timeout || 0);

  Bun.gc(true);
  remaining = 5;
  ({ promise, resolve } = Promise.withResolvers());
  setInterval(function () {
    remaining--;
    if (remaining === 0) {
      clearInterval(this);
      queueMicrotask(resolve);
    }
  });
  Bun.gc(true);
  await promise;
  expect(heapStats().protectedObjectTypeCounts.Timeout || 0).toEqual(initial.Timeout || 0);
});

it("setTimeout CPU usage #7790", async () => {
  const process = Bun.spawn({
    cmd: [bunExe(), "run", path.join(import.meta.dir, "setTimeout-cpu-fixture.js")],
    env: bunEnv,
    stdout: "inherit",
  });
  const code = await process.exited;
  expect(code).toBe(0);
  const stats = process.resourceUsage();
  expect(stats.cpuTime.total / BigInt(1e6)).toBeLessThan(1);
});

// The epoll_pwait(2) fallback (kernels <5.11, gVisor, seccomp-blocked
// environments) used to truncate the ns-resolution timespec to ms, so any
// sub-ms timer deadline became a 0 ms timeout and the loop busy-spun at
// 100% CPU until the deadline passed. Force the fallback and assert
// setInterval(1) spends most of the window asleep.
// https://man7.org/linux/man-pages/man2/epoll_wait.2.html
it.skipIf(!isLinux)("epoll_pwait fallback does not busy-spin on sub-ms timers", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const wall0 = process.hrtime.bigint();
       const cpu0 = process.cpuUsage();
       let ticks = 0;
       const id = setInterval(() => {
         ticks++;
         if (process.hrtime.bigint() - wall0 >= 300_000_000n) {
           clearInterval(id);
           const cpu = process.cpuUsage(cpu0);
           const cpuUs = cpu.user + cpu.system;
           const wallUs = Number((process.hrtime.bigint() - wall0) / 1000n);
           console.log(JSON.stringify({ ticks, cpuUs, wallUs }));
         }
       }, 1);`,
    ],
    env: { ...bunEnv, BUN_FEATURE_FLAG_DISABLE_EPOLL_PWAIT2: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const filteredStderr = stderr
    .split("\n")
    .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
    .join("\n");
  expect(filteredStderr).toBe("");
  const { ticks, cpuUs, wallUs } = JSON.parse(stdout);
  const cpuPercent = (cpuUs / wallUs) * 100;
  // Busy-spinning puts cpuUs ~= wallUs (100%). Sleeping properly it is a
  // small fraction (~5% release). 50% gives wide headroom for ASAN/debug.
  expect(cpuPercent, `ticks=${ticks} cpuUs=${cpuUs} wallUs=${wallUs}`).toBeLessThan(50);
  expect(ticks).toBeGreaterThan(0);
  expect(exitCode).toBe(0);
});

// EINTR retry used to re-issue the full timeout (on both epoll_pwait and
// epoll_pwait2), so a signal stream faster than the timer period could
// delay the timer far past its deadline. We LD_PRELOAD a constructor that
// installs a no-op SIGALRM handler and a 20 ms ITIMER_REAL (not via
// process.on(), which wakes the loop via eventfd and masks the bug), and
// assert a 200 ms setTimeout still fires roughly on time.
// https://man7.org/linux/man-pages/man7/signal.7.html (epoll_*wait is never
// restarted by SA_RESTART). The handler has SA_RESTART for LeakSanitizer, which
// forks at exit and reads the status of a waitpid() it does not check for EINTR.
describe.skipIf(!isLinux)("epoll EINTR retry accounts for elapsed time", () => {
  const src = `
#include <signal.h>
#include <string.h>
#include <sys/time.h>
static void noop(int s) { (void) s; }
__attribute__((constructor)) static void arm(void) {
    struct sigaction sa; memset(&sa, 0, sizeof sa);
    sa.sa_handler = noop; sigemptyset(&sa.sa_mask); sa.sa_flags = SA_RESTART;
    sigaction(SIGALRM, &sa, 0);
    struct itimerval itv;
    itv.it_interval.tv_sec = 0; itv.it_interval.tv_usec = 20000;
    itv.it_value = itv.it_interval;
    setitimer(ITIMER_REAL, &itv, 0);
}`;
  let soPath = "";
  let built = false;
  if (isLinux) {
    const dir = tempDirWithFiles("epoll-eintr", { "itimer.c": src });
    soPath = path.join(dir, "itimer.so");
    try {
      const cc = spawnSync({
        cmd: ["cc", "-shared", "-fPIC", "-O0", "-o", soPath, path.join(dir, "itimer.c")],
        stdout: "pipe",
        stderr: "pipe",
      });
      built = cc.exitCode === 0;
    } catch {}
  }

  it.skipIf(!built).each([
    ["epoll_pwait2", {}],
    ["epoll_pwait fallback", { BUN_FEATURE_FLAG_DISABLE_EPOLL_PWAIT2: "1" }],
  ])("%s: setTimeout fires on time under signal storm", async (_name, extraEnv) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const s = process.hrtime.bigint();
         setTimeout(() => {
           console.log(JSON.stringify({ ms: Number((process.hrtime.bigint() - s) / 1_000_000n) }));
           process.exit(0);
         }, 200);`,
      ],
      env: { ...bunEnv, ...extraEnv, LD_PRELOAD: soPath },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const filteredStderr = stderr
      .split("\n")
      .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
      .join("\n");
    expect(filteredStderr).toBe("");
    const { ms } = JSON.parse(stdout);
    // Without the fix this lands ~900-1000 ms; with it, ~200-210 ms.
    expect(ms).toBeWithin(200, 500);
    expect(exitCode).toBe(0);
  });
});

it.concurrent("Returning a Promise in setTimeout doesnt keep the event loop alive forever", async () => {
  expect(await bunRun(path.join(import.meta.dir, "setTimeout-unref-fixture-6.js"))).toSpawn();
});

it.concurrent("Returning a Promise in setTimeout (unref'd) doesnt keep the event loop alive forever", async () => {
  expect(await bunRun(path.join(import.meta.dir, "setTimeout-unref-fixture-7.js"))).toSpawn();
});

it.concurrent("setTimeout canceling with unref, close, _idleTimeout, and _onTimeout", async () => {
  expect(await bunRun([path.join(import.meta.dir, "timers-fixture-unref.js"), "setTimeout"])).toSpawn();
});

for (const mode of ["clear", "refresh", "repeat"]) {
  it(`setTimeout doesn't leak when ${mode} is called inside its own callback`, async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(import.meta.dir, "setTimeout-clear-in-callback-leak-fixture.js"), mode],
      env: withoutAsanQuarantine(bunEnv),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const filteredStderr = stderr
      .split("\n")
      .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
      .join("\n");
    expect(filteredStderr).toBe("");
    expect(stdout).toContain("delta:");
    expect(exitCode).toBe(0);
  }, 90_000);
}

it("setTimeout propagates an error thrown while emitting a timeout warning", async () => {
  // The out-of-range timeout warning queues a process.nextTick, which reads process._exiting.
  // If that read throws, setTimeout throws it (as in Node) rather than leaving it pending on
  // the VM or swallowing it.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        process.nextTick(() => {});
        Object.defineProperty(process, "_exiting", {
          get() { throw new TypeError("boom"); },
          configurable: true,
        });
        try {
          setTimeout(() => {}, 1e100);
          console.log("no throw");
        } catch (e) {
          console.log("threw " + e.message);
        }
        delete process._exiting;
        console.log("survived");
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout.trim()).toBe("threw boom\nsurvived");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

it("clearTimeout with a numeric id is a no-op after a timeout promoted to an interval is cleared and collected", async () => {
  // A setTimeout whose numeric id has been observed via `+timer` registers itself in the
  // setTimeout id map. Assigning `_repeat` promotes it to a setInterval after its first
  // fire. Once the timer is cleared and its wrapper is collected, the id-map entry must be
  // gone from whichever map it was inserted into, so that a later clearTimeout(id) with the
  // raw number is a harmless no-op instead of resolving to the freed timer.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        async function main() {
          let fires = 0;
          let resolveSecondFire;
          const secondFire = new Promise(resolve => {
            resolveSecondFire = resolve;
          });
          let t = setTimeout(() => {
            fires++;
            if (fires === 2) resolveSecondFire();
          }, 1);
          const id = +t; // register the numeric id in the setTimeout id map
          t._repeat = 1; // promoted to an interval after the first fire

          // The second fire only happens because the timer became an interval.
          await secondFire;
          console.log("converted:", fires >= 2 ? "ok" : fires);

          clearInterval(t);
          t = null;
          Bun.gc(true);
          await new Promise(resolve => setImmediate(resolve));
          Bun.gc(true);

          // The numeric id must no longer resolve to the collected timer.
          clearTimeout(id);
          clearTimeout(id);
          clearInterval(id);
          console.log("survived");
        }
        main().then(
          () => {},
          err => {
            console.error(err);
            process.exit(1);
          },
        );
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  const stderrLines = stderr
    .split("\n")
    .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
    .join("\n");
  expect(stderrLines).toBe("");
  expect(stdout).toBe("converted: ok\nsurvived\n");
  expect(exitCode).toBe(0);
});

it.concurrent("timer ids past 2^31 and 2^32 are positive and unique", async () => {
  const src = `
    import { timerInternals } from "bun:internal-for-testing";
    const result = {};

    {
      timerInternals.setNextTimerId(2 ** 31 - 1);
      const timers = [0, 1, 2].map(() => setTimeout(() => {}, 1e6));
      const ids = timers.map(Number);
      clearTimeout(String(ids[0]));
      clearTimeout(String(ids[1]));
      clearTimeout(ids[2]);
      result.pastInt32 = { ids, destroyed: timers.map(t => t._destroyed) };
    }

    {
      const first = setInterval(() => {}, 1e6);
      const id = +first;
      timerInternals.setNextTimerId(2 ** 32 + id);
      const second = setInterval(() => {}, 1e6);
      const idDistance = +second - id;
      clearInterval(id);
      result.pastUint32 = { idDistance, destroyed: [first._destroyed, second._destroyed] };
      clearInterval(second);
    }

    // A timeout that _repeat turned into an interval is still tracked in the timeout id map.
    {
      let other;
      const id = await (async () => {
        let fires = 0;
        const { promise: secondFire, resolve } = Promise.withResolvers();
        const timer = setTimeout(() => {
          if (++fires === 2) resolve();
        }, 1);
        const id = +timer;
        timer._repeat = 1;
        await secondFire;
        timerInternals.setNextTimerId(2 ** 32 + id);
        other = setInterval(() => {}, 1e6);
        +other;
        clearInterval(timer);
        return id;
      })();
      for (let i = 0; i < 3; i++) {
        Bun.gc(true);
        await new Promise(resolve => setImmediate(resolve));
      }
      clearTimeout(id);
      clearInterval(id);
      result.promotedTimeout = { otherIsAlive: !other._destroyed };
      clearInterval(other);
    }

    console.log(JSON.stringify(result));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual({
    pastInt32: { ids: [2147483647, 2147483648, 2147483649], destroyed: [true, true, true] },
    pastUint32: { idDistance: 2 ** 32, destroyed: [true, false] },
    promotedTimeout: { otherIsAlive: true },
  });
  expect(exitCode).toBe(0);
});

it("setTimeout(1) is not quantized to the ~15.6ms Windows system tick", async () => {
  // Subprocess so no other in-process work has raised the Windows tick
  // resolution; median of 50 so a single scheduler hiccup on a busy CI
  // runner does not fail the assertion.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const samples = [];
        for (let i = 0; i < 50; i++) {
          const t0 = process.hrtime.bigint();
          await new Promise(r => setTimeout(r, 1));
          samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
        }
        samples.sort((a, b) => a - b);
        const median = samples[samples.length >> 1];
        process.stdout.write(JSON.stringify({ median, min: samples[0] }));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const filteredStderr = stderr
    .split("\n")
    .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
    .join("\n");
  expect(filteredStderr).toBe("");
  const { median, min } = JSON.parse(stdout);
  // Before: median ~15.6ms. After: median ~1-2ms. 8ms splits the two with
  // plenty of headroom for CI jitter. Also assert we never fire early.
  expect(median).toBeLessThan(8);
  expect(min).toBeGreaterThanOrEqual(1);
  expect(exitCode).toBe(0);
});

// Not concurrent: some cases keep two threads busy, which would delay the timers of the others.
it.skipIf(!isWindows).each([
  ["the event loop is idle", ""],
  [
    "MessageChannel messages wake the event loop",
    `const { port1, port2 } = new MessageChannel(); port2.onmessage = () => port1.postMessage(0); port1.postMessage(0);`,
  ],
  ["fs calls keep completing", `(async () => { for (;;) await require("fs").promises.stat("."); })();`],
  ["an immediate is always queued", `setImmediate(function reschedule() { setImmediate(reschedule); });`],
  ["a long timer is scheduled first", `setTimeout(() => {}, 1e6);`],
  ["the thread blocks before each timer is scheduled", `globalThis.beforeTimer = () => Bun.sleepSync(3);`],
])("timers fire neither early nor a system tick late when %s", async (_, setup) => {
  const measureSource = `
    ${setup}
    (async () => {
      const latenessMs = [];
      for (const ms of [1, 2, 3, 5, 7, 15, 16, 17, 1, 2, 3, 5, 7, 31]) {
        globalThis.beforeTimer?.();
        const start = process.hrtime.bigint();
        await new Promise(resolve => setTimeout(resolve, ms));
        latenessMs.push(Number(process.hrtime.bigint() - start) / 1e6 - ms);
      }
      latenessMs.sort((a, b) => a - b);
      report({ min: latenessMs[0], median: latenessMs[latenessMs.length >> 1] });
    })();
  `;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { Worker } = require("worker_threads");
       const worker = new Worker("const report = r => require('worker_threads').parentPort.postMessage(r);" + ${JSON.stringify(measureSource)}, { eval: true });
       const workerResult = new Promise(resolve => worker.once("message", resolve));
       const report = async mainResult => { console.log(JSON.stringify([mainResult, await workerResult])); process.exit(0); };
       ${measureSource}`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  for (const { min, median } of JSON.parse(stdout)) {
    expect(min).toBeGreaterThanOrEqual(0);
    expect(median).toBeLessThan(isDebug ? 500 : 8);
  }
});

describe.concurrent.skipIf(!isWindows)("the event loop does not busy-wait", () => {
  const prelude = `
    const fs = require("fs"), net = require("net"), { once } = require("events");
    const pipePath = "\\\\\\\\.\\\\pipe\\\\bun-test-" + crypto.randomUUID(), tcpAddress = { port: 0, host: "127.0.0.1" };
    const idleCmd = [process.execPath, "-e", "setTimeout(() => {}, 30_000)"], largeBuffer = Buffer.alloc(8 << 20);
    async function connectPair(address) {
      const server = net.createServer({ pauseOnConnect: true, allowHalfOpen: true });
      await once(server.listen(address), "listening");
      const client = net.connect({ ...(address === tcpAddress ? server.address() : { path: address }), host: "127.0.0.1", allowHalfOpen: true });
      const [[accepted]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
      return [client.on("error", () => {}), accepted.on("error", () => {})];
    }
  `;
  it.each([
    ["pending timer", ``],
    ["reading TCP sockets", `(await connectPair(tcpAddress)).forEach(socket => socket.resume())`],
    ["paused TCP socket with unread data", `(await connectPair(tcpAddress))[0].write("data")`],
    ["paused TCP socket after peer FIN", `(await connectPair(tcpAddress))[0].end()`],
    ["paused TCP socket with unread data after peer FIN", `(await connectPair(tcpAddress))[0].end("data")`],
    [
      "half-open TCP socket after EOF",
      `const [client, server] = await connectPair(tcpAddress); client.end(); await once(server.resume(), "end")`,
    ],
    [
      "half-open TCP socket after EOF and peer close",
      `const [client, server] = await connectPair(tcpAddress); client.end(); await once(server.resume(), "end"); client.destroy()`,
    ],
    [
      "TCP socket with a blocked write",
      `const [client] = await connectPair(tcpAddress); client.write(largeBuffer); client.write(largeBuffer); client.write(largeBuffer)`,
    ],
    [
      "TCP socket with a blocked write after peer FIN",
      `const [client, server] = await connectPair(tcpAddress); client.write(largeBuffer); client.write(largeBuffer); client.write(largeBuffer); server.end()`,
    ],
    [
      "UDP socket after sending to a closed port",
      `const closedSocket = await Bun.udpSocket({}), port = closedSocket.port; closedSocket.close(); (globalThis.udp = await Bun.udpSocket({ socket: { data() {}, error() {} } })).send("x", port, "127.0.0.1")`,
    ],
    ["reading named pipes", `(await connectPair(pipePath)).forEach(socket => socket.resume())`],
    ["paused named pipe with unread data", `(await connectPair(pipePath))[0].write(largeBuffer)`],
    ["paused named pipe with unread data after peer end()", `(await connectPair(pipePath))[0].end("data")`],
    [
      "subprocess with stdio pipes and IPC",
      `const child = Bun.spawn(idleCmd, { stdio: ["pipe", "pipe", "pipe"], ipc() {} }); child.stdout.text(); child.stdin.write(largeBuffer); child.stdin.flush()`,
    ],
    ["reading stdin", `process.stdin.resume()`],
    ["paused stdin", `process.stdin.resume(); await Bun.sleep(1); process.stdin.pause()`],
    ["recursive fs.watch()", `fs.watch(".", { recursive: true }, () => {})`],
    ["signal listeners", `process.on("SIGINT", () => {}).on("SIGWINCH", () => {})`],
    ["after a Worker exits", `await once(new (require("worker_threads").Worker)("0", { eval: true }), "exit")`],
    ["after spawnSync() with a timeout", `Bun.spawnSync(idleCmd, { timeout: 1 })`],
  ])("%s", async (_, setup) => {
    using dir = tempDir("event-loop-idle", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `${prelude}
         ${setup};
         await Bun.sleep(20);
         const startUsage = process.threadCpuUsage();
         // Measures the CPU time the thread uses over an idle window.
         await Bun.sleep(400);
         const { user, system } = process.threadCpuUsage(startUsage);
         console.log((user + system) / 1000);
         process.exit(0);`,
      ],
      cwd: String(dir),
      env: bunEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    // Windows accounts CPU time in 15.6 ms ticks.
    expect(Number(stdout)).toBeLessThan(100);
  });
});

// Reading a timer's numeric id (`+t`, `${t}`, obj[t]=x, any Symbol.toPrimitive
// use) registers it in the id->timer map. Finalize removed that entry with the
// ordered ArrayHashMap.remove(), which is three O(n) vec shifts plus a full
// hash-index rebuild per timer, so a GC sweep of n id-accessed timers was
// O(n^2). 20k such timers froze the loop for ~2-3 s on release, tens of
// seconds at 30k+. Node: ~5 ms for 200k. With swap_remove() the sweep is O(n).
it("GC of many id-accessed timers is not quadratic", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
          const N = 20000;
          for (let i = 0; i < N; i++) {
            const t = setTimeout(() => {}, 3_600_000);
            Number(t);          // mint the id-map entry via Symbol.toPrimitive
            clearTimeout(t);
          }
          const t0 = performance.now();
          Bun.gc(true);
          const ms = performance.now() - t0;
          process.stdout.write(JSON.stringify({ ms: Math.round(ms) }));
        `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const filteredStderr = stderr
    .split("\n")
    .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
    .join("\n");
  expect(filteredStderr).toBe("");
  const { ms } = JSON.parse(stdout);
  // Before: ~2100-3400 ms release, far more on debug+ASAN (quadratic in N).
  // After: <10 ms release, ~100-170 ms debug+ASAN (linear). 1500 ms splits
  // the two with ~9x headroom over the fixed debug+ASAN number.
  expect(ms).toBeLessThan(1500);
  expect(exitCode).toBe(0);
}, 30_000);

it("timer heap clock is monotonic, not wall-clock", () => {
  // The clock that schedules setTimeout/setInterval deadlines must be monotonic
  // (boot-relative) on every platform so NTP steps / user clock changes can't
  // stall or mass-fire timers. A wall-clock reading here would be ~= Date.now().
  const t0 = timerInternals.timerClockMs();
  const t1 = timerInternals.timerClockMs();
  const wallNow = Date.now();
  expect(t0).toBeGreaterThan(0);
  expect(t1).toBeGreaterThanOrEqual(t0);
  expect(t1).toBeLessThan(wallNow / 2);
});

describe("a delay of 0", () => {
  it("does not wait for Node's minimum of 1 ms in bun test", async () => {
    // The fastest, not the sum: a busy machine stretches some of them, and the minimum stretches all of them.
    let fastest = Infinity;
    for (let i = 0; i < 100; i++) {
      const start = performance.now();
      await new Promise(resolve => setTimeout(resolve, 0));
      fastest = Math.min(fastest, performance.now() - start);
    }
    expect(fastest).toBeLessThan(1);
  });

  // Tests start a request or a write, wait for a few delays of 0, and expect it to have ended by then.
  it.each([
    [
      "a listening server",
      async () => {
        const server = createServer().listen(0, "127.0.0.1");
        await once(server, "listening");
        return () => once(server.close(), "close");
      },
    ],
    [
      "a request",
      async () => {
        const server = Bun.serve({ port: 0, fetch: () => new Promise(() => {}) });
        const controller = new AbortController();
        fetch(server.url, { signal: controller.signal }).catch(() => {});
        return () => (controller.abort(), server.stop(true));
      },
    ],
    [
      "a child process",
      async () => {
        const child = spawn(bunExe(), ["-e", "process.stdin.resume()"], {
          env: bunEnv,
          stdio: ["pipe", "ignore", "ignore"],
        });
        await once(child, "spawn");
        return () => (child.kill(), once(child, "exit"));
      },
    ],
  ])("waits for Node's minimum of 1 ms while %s keeps the event loop alive", async (_, start) => {
    const stop = await start();
    const begin = performance.now();
    for (let i = 0; i < 50; i++) await new Promise(resolve => setTimeout(resolve, 0));
    const elapsed = performance.now() - begin;
    await stop();
    expect(elapsed).toBeGreaterThanOrEqual(49);
  });

  it("still lets what was queued before it run first", async () => {
    const seen = [];
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => seen.push("message");
    await new Promise(resolve =>
      setTimeout(() => {
        port2.postMessage(0);
        setImmediate(() => seen.push("immediate"));
        setTimeout(() => {
          seen.push("timer");
          resolve();
        }, 0);
      }, 0),
    );
    port1.close();
    expect(seen).toEqual(["message", "immediate", "timer"]);
  });

  // React's scheduler works in immediates, and Testing Library awaits a delay of 0 to let it finish.
  it.each([
    ["an immediate", run => void setImmediate(run)],
    [
      "a socket's callback",
      run => {
        const server = createServer(socket => socket.end("x")).listen(0, "127.0.0.1", () =>
          connect(server.address().port, "127.0.0.1").once("data", run),
        );
        return () => server.close();
      },
    ],
    ["a child process's exit", run => void spawn(bunExe(), ["--version"], { env: bunEnv }).once("exit", run)],
  ])("set in %s, it still lets what was queued before it run first", async (_, from) => {
    const seen = [];
    const { port1, port2 } = new MessageChannel();
    const { promise, resolve } = Promise.withResolvers();
    const see = name => seen.push(name) === 3 && resolve();
    let waited;
    port1.onmessage = () => see("message");
    const close = from(() => {
      port2.postMessage(0);
      setImmediate(see, "immediate");
      const start = performance.now();
      setTimeout(() => {
        waited = performance.now() - start;
        see("timer");
      }, 0);
    });
    await promise;
    port1.close();
    close?.();
    // After its 1 ms the timer is due, as in Node. A slow machine may take that long to get to the timers.
    if (waited < 1) expect(seen).toEqual(["message", "immediate", "timer"]);
    else expect(seen.toSorted()).toEqual(["immediate", "message", "timer"]);
  });

  it("set in an immediate, it does not wait", async () => {
    let fastest = Infinity;
    for (let i = 0; i < 100; i++) {
      const start = await new Promise(resolve => setImmediate(() => setTimeout(resolve, 0, performance.now())));
      fastest = Math.min(fastest, performance.now() - start);
    }
    expect(fastest).toBeLessThan(1);
  });

  it("set in an immediate, it does not wait, and still runs after the next immediate", async () => {
    const orders = new Set();
    let fastest = Infinity;
    for (let i = 0; i < 100; i++) {
      await new Promise(resolve =>
        setImmediate(() => {
          const order = [];
          const see = name => order.push(name) === 2 && (orders.add(order.join(" < ")), resolve());
          const start = performance.now();
          setTimeout(() => {
            const waited = performance.now() - start;
            fastest = Math.min(fastest, waited);
            see(waited < 1 ? "timer" : "due timer");
          }, 0);
          setImmediate(see, "immediate");
        }),
      );
    }
    // After its 1 ms the timer is due, on a slow machine also before the immediate.
    expect(orders).not.toContain("timer < immediate");
    expect(fastest).toBeLessThan(1);
  });

  it("runs with the timers that were set with it, before an immediate that the first of them queues", async () => {
    const seen = [];
    const { promise, resolve } = Promise.withResolvers();
    setTimeout(() => {
      seen.push("first");
      setTimeout(() => (seen.push("set by the first"), resolve()), 0);
      setImmediate(() => seen.push("immediate"));
    }, 0);
    setTimeout(() => seen.push("second"), 0);
    setTimeout(() => seen.push("third"), 0);
    await promise;
    expect(seen).toEqual(["first", "second", "third", "immediate", "set by the first"]);
  });

  it("sleeps until the deadline that _idleStart has moved", async () => {
    const { promise, resolve } = Promise.withResolvers();
    const begin = performance.now();
    const before = getEventLoopStats().iteration;
    setTimeout(resolve, 0)._idleStart += 20;
    await promise;
    // `_idleStart` is in whole milliseconds. A loop that polls for the deadline turns thousands of times.
    expect(performance.now() - begin).toBeGreaterThanOrEqual(19);
    expect(getEventLoopStats().iteration - before).toBeLessThan(50);
  });

  it("runs with the timer whose _idleStart it was given, as Next.js groups timers", async () => {
    const seen = [];
    const { promise, resolve } = Promise.withResolvers();
    const first = setTimeout(() => {
      seen.push("first");
      setImmediate(() => (seen.push("immediate"), resolve()));
    }, 0);
    setTimeout(() => seen.push("second"), 0)._idleStart = first._idleStart;
    await promise;
    expect(seen).toEqual(["first", "second", "immediate"]);
  });

  it("keeps its place among the timers, as in Node", async () => {
    const seen = [];
    setTimeout(() => seen.push("1 ms, set first"), 1);
    setTimeout(() => seen.push("0 ms"), 0);
    await new Promise(resolve => setTimeout(resolve, 1));
    expect(seen).toEqual(["1 ms, set first", "0 ms"]);
  });

  it("is 1 ms for setInterval", async () => {
    const start = performance.now();
    let ticks = 0;
    await new Promise(resolve => {
      const interval = setInterval(() => {
        if (++ticks < 20) return;
        clearInterval(interval);
        resolve();
      }, 0);
    });
    expect(performance.now() - start).toBeGreaterThanOrEqual(19);
  });

  it("waits for the new interval after _repeat turns the timeout into an interval", async () => {
    const start = performance.now();
    let ticks = 0;
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        if (++ticks < 4) return;
        clearInterval(timer);
        resolve();
      }, 0);
      timer._repeat = 10;
    });
    expect(performance.now() - start).toBeGreaterThanOrEqual(29);
  });

  it("is 1 ms outside bun test", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const start = performance.now();
         for (let i = 0; i < 50; i++) await new Promise(resolve => setTimeout(resolve, 0));
         console.log(performance.now() - start >= 49);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("true\n");
    expect(exitCode).toBe(0);
  });

  // The median of 100 waits, in ms. A busy machine stretches some of them, and the minimum stretches all of them.
  const medianWait = async set => {
    const waits = [];
    for (let i = 0; i < 100; i++) {
      const start = performance.now();
      await new Promise(set);
      waits.push(performance.now() - start);
    }
    return waits.sort((a, b) => a - b)[50];
  };

  it.each([
    // happy-dom's setTimeout() passes a delay of 0 on like this.
    ["a delay that is left out", resolve => setTimeout(resolve)],
    ["a delay under 1 ms", resolve => setTimeout(resolve, 0.5)],
    ["the setTimeout() of node:timers/promises", resolve => void timersPromises.setTimeout(0).then(resolve)],
  ])("%s does not wait either", async (_, set) => {
    expect(await medianWait(set)).toBeLessThan(1);
  });

  it("a delay of 1 ms still waits", async () => {
    expect(await medianWait(resolve => setTimeout(resolve, 1))).toBeGreaterThanOrEqual(1);
  });

  // --isolate gives each file its own global object. --parallel runs the files in worker processes.
  it.concurrent.each([
    ["--isolate", false],
    ["--parallel=2", true],
  ])("does not wait for the minimum in bun test %s", async (flag, inWorker) => {
    const file = `
      import { test } from "bun:test";
      test("waits", async () => {
        const median = await (${medianWait})(resolve => setTimeout(resolve, 0));
        console.log(JSON.stringify({ file: import.meta.file, pid: process.pid, median }));
      });
    `;
    const dir = tempDirWithFiles("set-timeout-0", { "a.test.js": file, "b.test.js": file });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", flag],
      cwd: dir,
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // With --parallel, what a test logs is on stderr.
    const waits = (stdout + stderr)
      .split(/\r?\n/)
      .filter(line => line.startsWith("{"))
      .map(line => JSON.parse(line))
      .sort((a, b) => a.file.localeCompare(b.file))
      .map(({ file, pid, median }) => ({
        file,
        inWorker: pid !== proc.pid,
        median: median < 1 ? "under 1 ms" : median,
      }));
    expect({ waits, counts: stderr.match(/^ \d+ (pass|fail)$/gm), exitCode }).toEqual({
      waits: [
        { file: "a.test.js", inWorker, median: "under 1 ms" },
        { file: "b.test.js", inWorker, median: "under 1 ms" },
      ],
      counts: [" 2 pass", " 0 fail"],
      exitCode: 0,
    });
  });
});

it.skipIf(!isWindows)("one clock reading that is too high holds up at most the timer that it arms", async () => {
  using dir = tempDir("timers-clock", {
    "clock.c": `
      static int (*query_counter)(long long *);
      static unsigned (*current_thread)(void);
      static unsigned main_thread;
      static int countdown;
      static int query_counter_with_fault(long long *counter) {
        int result = query_counter(counter);
        if (current_thread() == main_thread && --countdown == 0) *counter += 1LL << 35;
        return result;
      }
      void install(void **slot, void *get_current_thread) {
        current_thread = get_current_thread;
        main_thread = current_thread();
        query_counter = *slot;
        *slot = query_counter_with_fault;
      }
      void fail_reading(int nth) { countdown = nth; }
    `,
    "main.js": `
      const { cc, dlopen, read, CString } = require("bun:ffi");
      const k32 = dlopen("kernel32.dll", {
        GetModuleHandleW: { args: ["ptr"], returns: "ptr" },
        VirtualProtect: { args: ["ptr", "usize", "u32", "ptr"], returns: "i32" },
        GetCurrentThreadId: { returns: "u32" },
      }).symbols;
      const clock = cc({
        source: "clock.c",
        symbols: { install: { args: ["ptr", "ptr"] }, fail_reading: { args: ["i32"] } },
      }).symbols;
      const image = k32.GetModuleHandleW(null);
      const importDirectory = image + read.u32(image + read.u32(image, 0x3c) + 24 + 112 + 8);
      for (let library = importDirectory; read.u32(library, 16); library += 20) {
        for (let i = 0, name; (name = read.u64(image + read.u32(library), i)); i += 8) {
          if (name >> 63n || String(new CString(image + Number(name) + 2)) !== "QueryPerformanceCounter") continue;
          const slot = image + read.u32(library, 16) + i;
          k32.VirtualProtect(slot, 8, 4 /* PAGE_READWRITE */, new Uint32Array(1));
          clock.install(slot, k32.GetCurrentThreadId.ptr);
        }
      }
      (async () => {
        for (let nth = 1; nth <= 30; nth++) {
          const { promise, resolve } = Promise.withResolvers();
          const timers = [0, 1].map(i => {
            let ticks = 0;
            return setTimeout(function tick() {
              if (++ticks === 8) return resolve();
              timers[i] = setTimeout(tick, 2);
            }, 2);
          });
          let isDrained = false;
          setImmediate(() => (isDrained = true));
          clock.fail_reading(nth);
          await promise;
          timers.forEach(clearTimeout);
          if (!isDrained) console.log("reading", nth);
        }
        console.log("done");
      })();
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe("done\n");
  expect(exitCode).toBe(0);
});
